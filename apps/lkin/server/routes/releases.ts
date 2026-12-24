/**
 * Версии программы: состояние обновления для каждого, выкладка — для администратора.
 *
 * Все записи принимаются только с этого же компьютера и со своей страницы. Право решает, кто
 * видит кнопку, а защищает подпись: без файла ключа и его пароля версию не выложить никому,
 * даже владельцу и даже напрямую через базу.
 */
import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { administratorPermission } from '../accessPolicy.js';
import { ReleaseUpdater, type UpdaterDeps } from '../release/updater.js';
import { pointTo, publish, type PublishStage } from '../release/publish.js';
import { writePortable } from '../release/portable.js';
import { readLocal, releasesDir, versionDir, writeLocal } from '../release/local.js';
import { createSigningKey, keyCode, lockKey, readLockedKey, unlockKey, verify, type LockedKey, type SigningKey } from '../release/signing.js';
import { listPcs, listReleases, readHead, readPublicKey } from '../release/store.js';
import { errorText, parseHead, parseManifest, ReleaseError, totalSize } from '../release/types.js';

export const PUBLISH_FEATURE = 'admin.updates.publish';
const PRIVATE_KEY = 'key/release-key-private.json';

export interface ReleaseRouteDeps extends Omit<UpdaterDeps, 'user'> { version: string; schemaVersion: number }

interface Job { kind: 'publish' | 'point' | 'portable'; stage: PublishStage | 'copying' | 'failed'; done: number; total: number; error: string; result: string }

export function registerReleaseRoutes(app: Express, deps: ReleaseRouteDeps): ReleaseUpdater {
  let lastUser = '';
  const updater = new ReleaseUpdater({ ...deps, user: () => lastUser }, deps.version);
  if (updater.enabled) updater.noticeFailure();
  updater.start();
  let job: Job | null = null;
  const working = () => !!job && !['done', 'failed'].includes(job.stage);
  /** Собрать версию можно там, где есть исходники и средства сборки */
  const source = process.cwd();
  const canBuild = () => process.env.LKIN_PORTABLE !== '1' && !!releasesDir() && fs.existsSync(path.join(source, 'server.ts')) && fs.existsSync(path.join(source, 'node_modules', 'vite'));
  const lockedKey = () => readLocal<LockedKey>(PRIVATE_KEY);

  const here = (req: Request) => {
    const host = req.headers.host || '';
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')
      && ['127.0.0.1', 'localhost'].some((h) => host === `${h}:${req.socket.localPort}`);
  };
  const mine = (req: Request) => here(req) && req.headers.origin === `http://${req.headers.host}` && !!req.is('application/json');
  const admin = (req: Request) => administratorPermission((req as any).authUser, PUBLISH_FEATURE);
  const author = (req: Request) => String((req as any).authUser?.name || (req as any).authUser?.symbol || 'администратор').slice(0, 100);

  const guarded = (needAdmin: boolean, work: (req: Request, body: any) => Promise<unknown> | unknown) =>
    async (req: Request, res: Response) => {
      if (!mine(req)) return res.status(403).json({ error: 'Доступно только на этом же компьютере.' });
      if (needAdmin && !admin(req)) return res.status(403).json({ error: 'Версии программы выкладывает владелец или администратор, которому владелец дал это право.' });
      try { res.json({ ok: true, ...((await work(req, req.body || {})) as object || {}) }); }
      catch (e) { res.status(e instanceof ReleaseError ? 409 : 500).json({ error: e instanceof ReleaseError ? e.message : `Не удалось: ${errorText(e).slice(0, 300)}` }); }
    };

  app.get('/api/releases/state', (req: Request, res: Response) => {
    if (here(req)) lastUser = author(req);
    res.set('Cache-Control', 'no-store').json({ ...updater.view(), local: here(req), canPublish: admin(req) });
  });

  app.post('/api/releases/check', guarded(false, () => updater.check()));
  app.post('/api/releases/accept', guarded(false, (_req, b) => updater.accept(String(b.code || '').slice(0, 100))));
  app.post('/api/releases/apply', guarded(false, (_req, b) => updater.apply(String(b.id))));
  app.post('/api/releases/back', guarded(false, () => updater.back()));
  app.post('/api/releases/retry', guarded(false, () => updater.retry()));

  app.get('/api/releases/admin', async (req: Request, res: Response) => {
    if (!admin(req) || !here(req)) return res.status(403).json({ error: 'Доступно владельцу и администратору с правом выкладывать версии.' });
    const locked = lockedKey(), mysql = deps.dialect() === 'mysql';
    try {
      const db = deps.db();
      const [rows, head, publicKey, pcs] = mysql ? await Promise.all([listReleases(db), readHead(db), readPublicKey(db), listPcs(db)]) : [[], { signed: null }, null, []];
      const keys = locked ? [locked.publicKey] : publicKey ? [publicKey] : [];
      let current: { releaseId: string; mandatory: boolean; at: string; by: string } | null = null;
      try { if (head.signed && verify('head', head.signed.payload, head.signed.signature, keys)) current = parseHead(head.signed.payload); } catch { /* запись чужая или испорчена */ }
      res.set('Cache-Control', 'no-store').json({
        mysql, canBuild: canBuild(), version: deps.version, job, currentId: current?.releaseId || '', mandatory: current?.mandatory || false,
        key: { here: !!locked, code: keys[0] ? keyCode(keys[0]) : '', other: !!locked && !!publicKey && locked.publicKey !== publicKey },
        portable: readLocal<{ dir: string; at: string }>('portable.json'), published: readLocal('published.json'),
        releases: rows.flatMap((r) => { try { const m = parseManifest(r.fileUrl); return [{ id: m.id, build: m.build, version: m.version, createdAt: m.createdAt, author: m.author, changelog: m.changelog, size: totalSize(m), signed: verify('manifest', r.fileUrl, r.signature, keys) }]; } catch { return []; } }),
        pcs,
      });
    } catch (e) { res.status(503).json({ error: `База не ответила: ${errorText(e).slice(0, 200)}` }); }
  });

  /* ── ключ ── */
  app.post('/api/releases/key-create', guarded(true, async (_req, b) => {
    if (lockedKey()) throw new ReleaseError('Ключ на этом компьютере уже есть.', 'key');
    if (deps.dialect() === 'mysql' && await readPublicKey(deps.db()) && b.replace !== true)
      throw new ReleaseError('Ключ обновлений уже создан на другом компьютере. Загрузите его копию. Новый ключ нужен, только если прежний потерян: тогда на каждом компьютере придётся ввести новый код.', 'key-exists');
    const key = createSigningKey();
    writeLocal(PRIVATE_KEY, await lockKey(key, String(b.password || '')));
    return { code: keyCode(key.publicKey) };
  }));
  app.post('/api/releases/key-import', guarded(true, async (_req, b) => {
    const locked = readLockedKey(b.key);
    await unlockKey(locked, String(b.password || ''));
    writeLocal(PRIVATE_KEY, locked);
    return { code: keyCode(locked.publicKey) };
  }));
  // Копия остаётся зашифрованной тем же паролем: её можно держать на флешке
  app.post('/api/releases/key-export', guarded(true, () => { const key = lockedKey(); if (!key) throw new ReleaseError('Ключа на этом компьютере нет.', 'key'); return { key }; }));
  const unlock = async (password: unknown): Promise<SigningKey> => {
    const locked = lockedKey();
    if (!locked) throw new ReleaseError('На этом компьютере нет ключа обновлений.', 'key');
    return unlockKey(readLockedKey(locked), String(password || '')).catch((e) => { throw new ReleaseError(errorText(e), 'key'); });
  };

  /* ── длинные работы: ответ сразу, ход — в /admin ── */
  const begin = (kind: Job['kind'], work: (on: (stage: any, done?: number, total?: number) => void) => Promise<string>) => {
    if (working()) throw new ReleaseError('Предыдущая работа ещё идёт.', 'busy');
    const mineJob: Job = job = { kind, stage: 'building', done: 0, total: 0, error: '', result: '' };
    const on = (stage: any, done = 0, total = 0) => { Object.assign(mineJob, { stage, done, total }); };
    void work(on).then((result) => { Object.assign(mineJob, { stage: 'done', result }); deps.log(`[Версии] ${kind}: ${result}`); },
      (e) => { Object.assign(mineJob, { stage: 'failed', error: e instanceof ReleaseError ? e.message : errorText(e).slice(0, 1500) }); deps.log(`[Версии] ${kind}: ${errorText(e)}`); });
  };
  const needMysql = () => { if (deps.dialect() !== 'mysql') throw new ReleaseError('Сначала подключите программу к общей базе MySQL.', 'db'); };

  app.post('/api/releases/publish', guarded(true, async (req, b) => {
    needMysql();
    if (!canBuild()) throw new ReleaseError('Новую версию выкладывают с компьютера, где лежит папка с исходниками LK.', 'source');
    if (!String(b.changelog || '').trim()) throw new ReleaseError('Напишите, что изменилось: это увидят сотрудники.', 'input');
    if (working()) throw new ReleaseError('Предыдущая работа ещё идёт.', 'busy');
    const key = await unlock(b.password);
    begin('publish', async (on) => {
      const m = await publish(deps.db(), { key, author: author(req), changelog: String(b.changelog), mandatory: b.mandatory === true, version: deps.version, schema: deps.schemaVersion, app: source, on });
      return `Выложена версия ${m.version}, выпуск ${m.build}`;
    });
  }));
  app.post('/api/releases/point', guarded(true, async (req, b) => {
    needMysql();
    if (working()) throw new ReleaseError('Предыдущая работа ещё идёт.', 'busy');
    const head = await pointTo(deps.db(), String(b.id), await unlock(b.password), author(req), b.mandatory === true);
    return { build: head.build };
  }));
  app.post('/api/releases/portable', guarded(true, () => {
    const made = readLocal<{ id: string }>('published.json');
    if (!canBuild() || !made || !fs.existsSync(versionDir(made.id))) throw new ReleaseError('Сначала выложите версию с этого компьютера: папка собирается из неё.', 'source');
    begin('portable', async (on) => {
      on('copying');
      const dir = path.join(releasesDir(), '..', 'portable', 'LK-in');
      await writePortable(made.id, dir, lockedKey()?.publicKey || null);
      writeLocal('portable.json', { dir: path.resolve(dir), at: new Date().toISOString() });
      return `Папка готова: ${path.resolve(dir)}`;
    });
  }));
  return updater;
}
