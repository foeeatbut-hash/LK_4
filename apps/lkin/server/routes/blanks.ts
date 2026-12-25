import { createHash } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import { AppError, getPrisma, sendError } from '../context.js';
import { CLASSES } from '../../equipment/classes.js';
import { MASTER_FORMATS, type BlankData, type BlankDocRef, type BlankFormat, type BlankParamInfo } from '../../office/blank/types.js';
import { checkScript, problemsText, promptText, readScript } from '../../office/blank/script.js';
import { blankBytes } from '../../src/lib/blankFiles.js';
import { buildTemplate } from '../blank/build.js';
import { loadWorld } from '../blank/data.js';
import { inspect, madeView, makeBeside, makeRows, openTemplate, planRows, questionsIn, Rechecker, targetsOf, tryExprs, fill, updateMade, type Answers, type Job } from '../blank/make.js';
import { announce, archiveTemplate, bodyOf, cleanRules, createTemplate, listTemplates, MAX_TEMPLATE, revisions, saveBody, saveRules, templateRow, viewOf } from '../blank/store.js';
import { putSample } from '../blank/place.js';
import { sketchOf } from '../blank/sketch.js';
import { scanDocx } from '../blank/docx.js';
import { scanXlsx } from '../blank/xlsx.js';
import { damageOf } from '../diskOffice/store.js';
import { sendDiskError } from '../diskOffice/routes.js';
import { DiskError } from '../diskOffice/resolve.js';
import { DISK_DENIED, isLocalRequest } from '../disk/guard.js';
import { cardActor } from './projectCard.js';

/**
 * Программа «Бланки»: шаблоны проекта, заполнение, сделанные документы, связи
 * «чем управляет». Видимость проекта в адресе проверяет общий страж
 * registerProjectEntityGuard. Шаблоны меняет тот, у кого право «Шаблоны бланков»;
 * делать по ним документы может каждый участник проекта: файлы ложатся на его же компьютер.
 */
export interface BlankDeps { enforce: (req: Request, res: Response, feature: string) => Promise<boolean> }

const strings = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);
const answersOf = (x: any): Answers => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).slice(0, 200).map(([k, v]) => [k, String(v ?? '').slice(0, 2000)])) : {});
const onEmptyOf = (x: unknown) => (x === 'dash' || x === 'line' ? x : 'stop' as const);
const folderOf = (x: any): BlankDocRef => ({ rootId: String(x?.rootId || ''), relativePath: String(x?.relativePath || '') });

export function registerBlankRoutes(app: Express, deps: BlankDeps): void {
  const base = '/api/projects/:projectId/blanks';
  const route = (work: (req: Request, res: Response, projectId: string) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await work(req, res, req.params.projectId); } catch (e) { if (e instanceof DiskError) sendDiskError(res, e); else sendError(res, e); }
  };
  /** Файлы ложатся на диск этого компьютера: сосед по сети сюда писать не может */
  const local = (req: Request) => { if (!isLocalRequest(req)) throw new AppError(403, DISK_DENIED); };
  const editor = (work: (req: Request, res: Response, projectId: string) => Promise<unknown>) => route(async (req, res, projectId) => { if (await deps.enforce(req, res, 'blanks.manage')) await work(req, res, projectId); });
  const raw = express.raw({ type: () => true, limit: MAX_TEMPLATE });

  const jobOf = async (req: Request, projectId: string): Promise<Job> => {
    const [world, t] = await Promise.all([loadWorld(projectId), openTemplate(projectId, req.params.id)]);
    // Панель редактора показывает имя файла ещё до того, как настройки сохранены
    if (req.body?.rules) t.view.rules = cleanRules({ ...t.view.rules, ...req.body.rules });
    return { world, ...t, answers: answersOf(req.body?.answers), onEmpty: onEmptyOf(req.body?.onEmpty), actor: cardActor(req) };
  };

  // ── Галерея ──
  app.get(`${base}`, route(async (_req, res, projectId) => res.json({ templates: await listTemplates(projectId) })));

  app.get(`${base}/data`, route(async (_req, res, projectId) => {
    const world = await loadWorld(projectId);
    const params = new Map<string, BlankParamInfo>();
    for (const p of world.positions.values()) for (const x of p.params) {
      const at = `${p.cls}\n${x.group}\n${x.key}`;
      const known = params.get(at);
      if (known) { known.total++; if (x.value) known.filled++; if (!known.unit) known.unit = x.unit; } else params.set(at, { cls: p.cls, group: x.group, key: x.key, unit: x.unit, filled: x.value ? 1 : 0, total: 1 });
    }
    /** Установка позиции именем, а не ключом: его читают и по нему ищут */
    const unitOf = (p: { key: string; unit: string }) => { const u = p.unit && p.unit !== p.key ? world.positions.get(p.unit) : undefined; return u ? u.name || u.tag : ''; };
    const data: BlankData = {
      positions: [...world.positions.values()].map((p) => ({ key: p.key, tag: p.tag, name: p.name, brand: p.brand, cls: p.cls, kind: p.kind, system: p.system, unit: unitOf(p), links: p.links.length })),
      classes: CLASSES.map((c) => ({ id: c.id, title: c.title, plural: c.plural })), project: [...world.project.values()], params: [...params.values()],
    };
    res.json(data);
  }));

  app.post(`${base}`, editor(async (req, res, projectId) => {
    const b = req.body || {};
    const actor = cardActor(req);
    const format: BlankFormat = b.format === 'excel' ? 'excel' : 'word';
    if (b.script) {
      const read = readScript(String(b.script));
      if (!read.script) throw new AppError(400, read.error || 'Кода шаблона нет');
      const world = await loadWorld(projectId);
      const wrong = checkScript(read.script, world).filter((p) => p.level === 'error');
      if (wrong.length) throw new AppError(400, `В коде есть ошибки: ${wrong[0].text}`);
      const s = read.script;
      const code = JSON.stringify({ lk: s.lk, name: s.name, group: s.shelf, for: s.rules.forClass, mode: s.rules.mode, format: s.format, page: s.page, filter: s.rules.filter || undefined, file: s.rules.fileName, header: s.header, body: s.body, footer: s.footer });
      const bytes = await buildTemplate(s, world);
      if (b.replace) {
        const row = await templateRow(projectId, String(b.replace));
        if ((row.format === 'excel') !== (s.format === 'excel')) throw new AppError(400, 'Нельзя заменить шаблон Word шаблоном Excel: сохраните его новым');
        if (!(await saveBody(row, bytes, row.sha, actor, true))) throw new AppError(409, 'Шаблон только что изменили. Откройте его заново и повторите');
        await getPrisma().blankDocTemplate.updateMany({ where: { id: row.id }, data: { script: code } });
        res.json({ template: await saveRules(projectId, row.id, row.rulesRev, { rules: s.rules }, actor) });
        return;
      }
      res.json({ template: await createTemplate({ projectId, name: String(b.name || s.name), shelf: String(b.shelf ?? s.shelf), note: s.note, format: s.format, rules: s.rules, script: code, bytes }, actor) });
      return;
    }
    if (b.copyOf) {
      const from = await templateRow(projectId, String(b.copyOf));
      const v = viewOf(from);
      res.json({ template: await createTemplate({ projectId, name: `${v.name} (копия)`, note: v.note, shelf: v.shelf, format: v.format, rules: v.rules, script: from.script, bytes: await bodyOf(from.id, from.rev) }, actor) });
      return;
    }
    const bytes = Buffer.from(await blankBytes(format === 'excel' ? 'sheet' : 'doc'));
    res.json({ template: await createTemplate({ projectId, name: String(b.name || 'Новый шаблон'), shelf: String(b.shelf || ''), format, rules: cleanRules(b.rules), bytes }, actor) });
  }));

  // Готовый файл Word или Excel становится шаблоном. Файл приходит телом запроса
  app.post(`${base}/import`, raw, editor(async (req, res, projectId) => {
    const file = String(req.query.name || '');
    const ext = (/\.[^.]+$/.exec(file)?.[0] || '').toLowerCase();
    const format = MASTER_FORMATS[ext];
    if (!format) throw new AppError(400, ext === '.doc' || ext === '.xls' ? 'Это файл старого вида. Откройте его в Word или Excel и сохраните как .docx или .xlsx' : 'Шаблоном может быть файл .docx или .xlsx');
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const bad = bytes.length ? damageOf(file, bytes) : 'damaged';
    if (bad) throw new AppError(400, bad === 'encrypted' ? 'Файл защищён паролем. Снимите пароль и повторите' : 'Файл повреждён или это не Word и не Excel');
    await (format === 'excel' ? scanXlsx(bytes) : scanDocx(bytes));
    const name = file.replace(/\.[^.]+$/, '');
    res.json({ template: await createTemplate({ projectId, name, format, rules: cleanRules({ mode: 'each', fileName: `${name} {{it.tag}}` }), bytes }, cardActor(req)) });
  }));

  // ── Шаблон с помощью внешнего ИИ. Программа сама к нему не обращается ──
  app.post(`${base}/prompt`, route(async (req, res, projectId) => {
    const script = req.body?.template ? (await templateRow(projectId, String(req.body.template))).script : '';
    res.json({ text: promptText(await loadWorld(projectId), { script, wish: String(req.body?.wish || '').slice(0, 5000) }) });
  }));
  app.post(`${base}/script`, route(async (req, res, projectId) => {
    const read = readScript(String(req.body?.text || ''));
    if (!read.script) { res.json({ error: read.error, cut: read.cut, notes: read.notes, problems: [], script: null, feedback: '', sketch: null }); return; }
    const world = await loadWorld(projectId);
    const problems = checkScript(read.script, world);
    // Вид страницы показывают и при ошибках: видно, что собралось и где не так
    const bytes = await buildTemplate(read.script, world).catch(() => null);
    const sketch = bytes ? await sketchOf(createHash('sha256').update(bytes).digest('hex'), read.script.format, async () => bytes) : null;
    res.json({ error: '', cut: false, notes: read.notes, problems, script: read.script, feedback: problems.length ? problemsText(problems) : '', sketch });
  }));
  // Черновик файла по коду: окно показывает его в настоящем редакторе, пока человек решает
  app.post(`${base}/script/file`, route(async (req, res, projectId) => {
    const read = readScript(String(req.body?.text || ''));
    if (!read.script) throw new AppError(400, read.error);
    await give(req, res, projectId, `${read.script.name}${read.script.format === 'excel' ? '.xlsx' : '.docx'}`, await buildTemplate(read.script, await loadWorld(projectId)));
  }));

  // Панель параметров спрашивает значения для позиции-примера. Ничего не пишет
  app.post(`${base}/try`, route(async (req, res, projectId) => {
    const b = req.body || {};
    res.json({ tried: tryExprs(await loadWorld(projectId), cardActor(req), { keys: strings(b.keys).slice(0, 2000), exprs: strings(b.exprs).slice(0, 600).map((x) => x.slice(0, 4000)), rowMark: String(b.rowMark || ''), mode: b.mode === 'one' ? 'one' : 'each' }) });
  }));

  // ── Связи «чем управляет» ──
  app.get(`${base}/links`, route(async (req, res, projectId) => {
    const world = await loadWorld(projectId);
    const key = String(req.query.key || '');
    const p = world.positions.get(key);
    res.json({ links: (p?.links || []).map((k) => ({ key: k, origin: world.origins.get(`${key}\n${k}`) })) });
  }));
  app.put(`${base}/links`, route(async (req, res, projectId) => {
    if (!(await deps.enforce(req, res, 'tags.manage'))) return;
    const from = String(req.body?.from || '');
    const world = await loadWorld(projectId);
    const p = world.positions.get(from);
    const want = new Set(strings(req.body?.to).filter((k) => k !== from && world.positions.has(k)));
    if (!p) throw new AppError(404, 'Такой позиции в проекте уже нет');
    const now = new Date();
    const by = cardActor(req).name;
    const db = getPrisma();
    await db.$transaction(async (tx: any) => {
      const before = await tx.positionLink.findMany({ where: { projectId, fromKey: from, off: true }, select: { toKey: true } });
      await tx.positionLink.deleteMany({ where: { projectId, fromKey: from } });
      // Связь с холста приходит сама. Внутри установки программа гадает, только пока человек
      // ничего не отметил, поэтому оставленное из её догадки становится отметкой человека
      const drawn = (k: string) => world.origins.get(`${from}\n${k}`) === 'canvas';
      // Что программа находит сама, а человек убрал, запоминаем отдельно: иначе связь вернулась бы.
      // Убранное раньше остаётся убранным, пока его не отметят снова
      const off = new Set([...before.map((r: any) => String(r.toKey)), ...p.links].filter((k) => !want.has(k)));
      await tx.positionLink.createMany({ data: [
        ...[...want].filter((k) => !drawn(k)).map((toKey) => ({ projectId, fromKey: from, toKey, off: false, createdByName: by, createdAt: now })),
        ...[...off].map((toKey) => ({ projectId, fromKey: from, toKey, off: true, createdByName: by, createdAt: now })),
      ] });
    });
    announce(projectId);
    res.json({ ok: true });
  }));

  // ── Сделанные документы ──
  const madeRow = async (projectId: string, id: string): Promise<any> => {
    const row = await getPrisma().blankMade.findUnique({ where: { id } });
    if (!row || row.projectId !== projectId) throw new AppError(404, 'Записи об этом документе нет');
    return row;
  };
  const rechecker = async (req: Request, projectId: string) => new Rechecker(projectId, await loadWorld(projectId), cardActor(req));

  app.get(`${base}/made`, route(async (req, res, projectId) => {
    const rows = await getPrisma().blankMade.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: Math.min(2000, Number(req.query.limit) || 500), omit: { values: true, answers: true, itemKeys: true } });
    res.json({ made: rows.map(madeView) });
  }));
  app.post(`${base}/made/check`, route(async (req, res, projectId) => {
    local(req);
    const rows = await getPrisma().blankMade.findMany({ where: { projectId, id: { in: strings(req.body?.ids).slice(0, 100) } } });
    const re = await rechecker(req, projectId);
    const checks = [];
    for (const row of rows) checks.push(await re.check(row));
    res.json({ checks });
  }));
  app.post(`${base}/made/:id/update`, route(async (req, res, projectId) => { local(req); res.json(await updateMade(await madeRow(projectId, req.params.id), await rechecker(req, projectId))); }));
  app.post(`${base}/made/:id/beside`, route(async (req, res, projectId) => {
    local(req);
    res.json({ row: await makeBeside(await madeRow(projectId, req.params.id), await rechecker(req, projectId), req.body?.folder ? folderOf(req.body.folder) : null) });
  }));
  app.put(`${base}/made/:id/issued`, route(async (req, res, projectId) => {
    const row = await madeRow(projectId, req.params.id);
    await getPrisma().blankMade.updateMany({ where: { id: row.id }, data: { issuedAt: req.body?.on ? new Date() : null } });
    announce(projectId);
    res.json({ ok: true });
  }));
  // Убирается запись программы, сам файл остаётся на месте
  app.delete(`${base}/made/:id`, route(async (req, res, projectId) => {
    await getPrisma().blankMade.deleteMany({ where: { id: (await madeRow(projectId, req.params.id)).id } });
    announce(projectId);
    res.json({ ok: true });
  }));

  // ── Один шаблон. Стоит после именованных адресов: иначе «made» приняли бы за номер ──
  app.get(`${base}/:id`, route(async (req, res, projectId) => {
    const t = await openTemplate(projectId, req.params.id);
    res.json({ template: t.view, questions: await questionsIn(t.view, t.bytes) });
  }));
  app.put(`${base}/:id`, editor(async (req, res, projectId) => {
    const b = req.body || {};
    if (!Number.isInteger(b.rulesRev)) throw new AppError(400, 'Не указано, какие настройки шаблона правят');
    res.json({ template: await saveRules(projectId, req.params.id, b.rulesRev, { name: b.name, note: b.note, shelf: b.shelf, rules: b.rules }, cardActor(req)) });
  }));
  app.delete(`${base}/:id`, editor(async (req, res, projectId) => { await archiveTemplate(projectId, req.params.id, true); res.json({ ok: true }); }));
  app.post(`${base}/:id/restore`, editor(async (req, res, projectId) => { await archiveTemplate(projectId, req.params.id, false); res.json({ ok: true }); }));
  app.get(`${base}/:id/file`, route(async (req, res, projectId) => {
    const row = await templateRow(projectId, req.params.id);
    sendFile(res, `${row.name}${row.format === 'excel' ? '.xlsx' : '.docx'}`, await bodyOf(row.id, Number(req.query.rev) || row.rev));
  }));
  // Вид страницы для карточки галереи: по редакции, поэтому окно может его хранить
  app.get(`${base}/:id/sketch`, route(async (req, res, projectId) => {
    const row = await templateRow(projectId, req.params.id);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.json(await sketchOf(row.sha, row.format === 'excel' ? 'excel' : 'word', () => bodyOf(row.id, row.rev)));
  }));
  app.get(`${base}/:id/revisions`, route(async (req, res, projectId) => res.json({ revisions: await revisions(projectId, req.params.id) })));
  app.post(`${base}/:id/revisions/:rev`, editor(async (req, res, projectId) => {
    const row = await templateRow(projectId, req.params.id);
    const saved = await saveBody(row, await bodyOf(row.id, Number(req.params.rev)), row.sha, cardActor(req));
    if (!saved) throw new AppError(409, 'Шаблон только что изменили. Повторите');
    res.json({ template: saved });
  }));
  app.post(`${base}/:id/inspect`, route(async (req, res, projectId) => res.json(await inspect(await jobOf(req, projectId), strings(req.body?.keys)))));
  // Готовый документ для просмотра: на диск ничего не пишется
  app.post(`${base}/:id/sample`, route(async (req, res, projectId) => {
    const job = await jobOf(req, projectId);
    const target = targetsOf(job, strings(req.body?.keys))[0];
    if (!target) throw new AppError(400, 'Выберите, для чего показать документ');
    const r = await fill({ ...job, onEmpty: job.onEmpty === 'stop' ? 'dash' : job.onEmpty }, target, 0, 1);
    await give(req, res, projectId, r.fileName, r.bytes);
  }));
  app.post(`${base}/:id/plan`, route(async (req, res, projectId) => {
    const job = await jobOf(req, projectId);
    res.json({ rows: await planRows(job, strings(req.body?.keys), Number(req.body?.from) || 0, Number(req.body?.total) || strings(req.body?.keys).length) });
  }));
  app.post(`${base}/:id/make`, route(async (req, res, projectId) => {
    local(req);
    const job = await jobOf(req, projectId);
    if (job.view.archived) throw new AppError(409, 'Шаблон в корзине: сначала верните его');
    res.json({ rows: await makeRows(job, strings(req.body?.keys), folderOf(req.body?.folder), Number(req.body?.from) || 0, Number(req.body?.total) || strings(req.body?.keys).length, job.answers) });
  }));
}

/** Файл для просмотра: окну с редактором — адресом, остальным — самим файлом */
async function give(req: Request, res: Response, projectId: string, name: string, bytes: Buffer): Promise<void> {
  if (!req.body?.show) { sendFile(res, name, bytes); return; }
  if (!isLocalRequest(req)) throw new AppError(403, DISK_DENIED);
  res.json({ ref: await putSample(projectId, cardActor(req).id, name, bytes), name });
}

function sendFile(res: Response, name: string, bytes: Buffer): void {
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-File-Name', encodeURIComponent(name));
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.end(bytes);
}
