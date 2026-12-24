/**
 * Обновление на рабочем месте. Раз в минуту смотрит на указатель в базе; вышла новая версия —
 * проверяет подпись, скачивает и ставит рядом. Работу человека это не прерывает: перейти на
 * новую версию предлагает кнопка, а сам переход занимает секунды.
 */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { cleanup, install } from './install.js';
import { machineId, readLocal, releasesDir, trust, trustedKeys, versionDir, writeLocal, type ActiveFile, type LastSwitch } from './local.js';
import { keyCode, sameCode, verify } from './signing.js';
import { readHead, readPublicKey, readRelease, reportPc, type Db } from './store.js';
import { errorText, parseHead, parseManifest, ReleaseError, totalSize, type ReleaseHead, type ReleaseManifest } from './types.js';

export type Phase = 'off' | 'current' | 'untrusted' | 'blocked' | 'downloading' | 'unpacking' | 'ready' | 'held' | 'switching' | 'error';
export interface UpdaterDeps {
  db: () => Db;
  dialect: () => string;
  /** Номер схемы: сколько в базе, сколько знает эта программа и может ли программа дополнить базу сама */
  schemaInDb: (db: Db) => Promise<number>;
  canUpgradeSchema: () => boolean;
  /** Сервер и имя базы, без пользователя и пароля */
  target: () => string;
  /** Открыта ли программа хоть в одном окне */
  windows: () => number;
  user: () => string;
  log: (text: string) => void;
}
interface Held { id: string; seq: number; reason: string }

const POLL_MS = Number(process.env.LKIN_UPDATE_POLL_MS) || 60000;
const REPORT_MS = 60 * 60 * 1000;
/** Обязательную версию при закрытых окнах ставим сами: прерывать некого */
const ALONE_MS = Number(process.env.LKIN_UPDATE_ALONE_MS) || 90000;

export class ReleaseUpdater {
  phase: Phase = 'off';
  error = '';
  progress = 0;
  head: ReleaseHead | null = null;
  target: ReleaseManifest | null = null;
  private offeredKey = '';
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private aloneSince = 0;
  private reported = '';
  private reportedAt = 0;
  readonly currentId = process.env.LKIN_RELEASE_ID || '';
  readonly currentBuild = Number(process.env.LKIN_RELEASE_BUILD) || 0;

  constructor(private readonly deps: UpdaterDeps, readonly version: string) {}

  /** Обновляется только портабл: рабочую копию разработчика заменяют исходники */
  get enabled() { return process.env.LKIN_PORTABLE === '1' && !!releasesDir() && !!this.currentId && !!process.send; }
  get active() { return readLocal<ActiveFile>('active.json'); }
  get last() { return readLocal<LastSwitch>('last.json'); }
  get code() { return this.offeredKey ? keyCode(this.offeredKey) : ''; }

  /** Номер последней виденной записи — свой у каждой базы: в другой базе счёт начинается заново */
  private seen(): number { return readLocal<Record<string, number>>('seen.json')?.[this.deps.target()] || 0; }
  private setSeen(seq: number): void { writeLocal('seen.json', { ...readLocal<Record<string, number>>('seen.json'), [this.deps.target()]: seq }); }

  start(): void {
    if (!this.enabled) return;
    const loop = () => { void this.check().finally(() => { this.timer = setTimeout(loop, this.phase === 'off' ? Math.min(5000, POLL_MS) : POLL_MS * (0.9 + Math.random() * 0.2)); this.timer.unref(); }); };
    this.timer = setTimeout(loop, 3000); this.timer.unref();
  }

  check(): Promise<void> {
    this.running ??= this.tick()
      .catch((e) => { this.set('error', e instanceof ReleaseError ? e.message : `Нет связи с базой или диском: ${errorText(e).slice(0, 300)}`); this.deps.log(`[Обновление] ${errorText(e)}`); })
      .then(() => this.report().catch(() => {}))
      .finally(() => { this.running = null; });
    return this.running;
  }

  private set(phase: Phase, error = ''): void {
    if (this.phase === phase && this.error === error) return;
    this.phase = phase; this.error = error;
  }

  private async tick(): Promise<void> {
    if (!this.enabled || this.phase === 'switching') return;
    if (this.deps.dialect() !== 'mysql') { this.set('off'); return; }
    const db = this.deps.db();
    if (!db) { this.set('off'); return; } // адрес ещё не введён или связи нет
    const { signed } = await readHead(db);
    if (!signed) { this.head = this.target = null; this.set('current'); return; }
    const keys = trustedKeys();
    if (!verify('head', signed.payload, signed.signature, keys)) {
      // Ключ в базе — только предложение: поверить ему можно, лишь введя код, полученный от администратора
      const offered = await readPublicKey(db);
      this.offeredKey = offered && !keys.includes(offered) && verify('head', signed.payload, signed.signature, [offered]) ? offered : '';
      this.target = null;
      if (this.offeredKey) this.set('untrusted'); else this.set('error', 'Подпись обновления не подтверждена, поэтому оно не ставится. Сообщите администратору.');
      return;
    }
    this.offeredKey = '';
    const head = parseHead(signed.payload), seen = this.seen();
    if (head.seq < seen) throw new ReleaseError('В базе лежит старая запись об обновлении вместо новой. Сообщите администратору.', 'replay');
    this.noticeFailure(seen);
    if (head.seq > seen) this.setSeen(head.seq);
    this.head = head;
    if (head.releaseId === this.currentId || (head.action === 'publish' && head.build < this.currentBuild)) { this.target = null; this.set('current'); await this.tidy(); return; }

    const row = await readRelease(db, head.releaseId);
    if (!row) throw new ReleaseError('Версия объявлена, но её файлов в базе нет. Сообщите администратору.', 'missing');
    if (!verify('manifest', row.fileUrl, row.signature, keys)) throw new ReleaseError('Подпись версии не подтверждена, поэтому она не ставится. Сообщите администратору.', 'signature');
    const m = parseManifest(row.fileUrl);
    if (m.id !== head.releaseId || m.build !== head.build) throw new ReleaseError('Запись о версии не сходится с указателем. Сообщите администратору.', 'signature');
    this.target = m;
    const held = readLocal<Held>('held.json');
    if (held?.id === m.id && held.seq === head.seq) { this.set('held', held.reason); return; }
    // Программа дополняет базу сама, если ей дали на это права. Не дали — новая версия в этой базе не заработает
    if (m.schema > await this.deps.schemaInDb(db) && !this.deps.canUpgradeSchema()) {
      this.set('blocked', 'Новая версия ждёт, пока администратор дополнит базу.'); return;
    }
    if (this.phase !== 'ready') {
      this.progress = 0;
      await install(db, m, { payload: row.fileUrl, signature: row.signature }, {
        stage: (s) => this.set(s),
        download: (done, total) => { this.progress = total ? done / total : 1; },
      });
      this.set('ready');
      this.deps.log(`[Обновление] Готова версия ${m.version}, выпуск ${m.build}`);
    } else if (!fs.existsSync(path.join(versionDir(m.id), 'release.json'))) { this.set('downloading'); return this.tick(); }
    // Пока качали, указатель мог смениться: старую версию не предлагаем
    if ((await readHead(db)).signed?.payload !== signed.payload) { this.set('downloading'); return this.tick(); }
    this.applyWhenAlone();
  }

  private applyWhenAlone(): void {
    if (!this.head?.mandatory || this.deps.windows() > 0) { this.aloneSince = 0; return; }
    this.aloneSince ||= Date.now();
    if (Date.now() - this.aloneSince >= ALONE_MS) this.apply(this.target!.id);
  }

  /** Попросить оболочку перейти на готовую версию. Дальше этот сервер остановят. */
  apply(id: string): void {
    if (this.phase !== 'ready' || this.target?.id !== id) throw new ReleaseError('Версия ещё не готова или уже сменилась.', 'state');
    this.send({ type: 'lk-release', action: 'apply', id });
  }
  back(): void {
    const active = this.active;
    if (!active?.previous) throw new ReleaseError('Прежней версии на этом компьютере нет.', 'state');
    // Иначе через минуту программа предложила бы ту же версию снова
    if (this.head?.releaseId === this.currentId) writeLocal('held.json', { id: this.currentId, seq: this.head.seq, reason: 'Вы вернулись к прежней версии.' } satisfies Held);
    this.send({ type: 'lk-release', action: 'back' });
  }
  private send(message: unknown): void {
    if (!process.connected) throw new ReleaseError('Оболочка программы не отвечает. Закройте LK-in (STOP.cmd) и запустите снова.', 'shell');
    this.set('switching');
    process.send!(message);
    // Замена началась — этого сервера через секунду не станет. Он жив — значит, не началась
    setTimeout(() => { if (this.phase === 'switching') { this.set('error', 'Замена версии не началась. Попробуйте ещё раз.'); } }, 30000).unref();
  }
  /** Человек решил попробовать отложенную версию ещё раз */
  async retry(): Promise<void> { writeLocal('held.json', null); this.phase = 'current'; await this.check(); }

  async accept(code: string): Promise<void> {
    if (!this.offeredKey) throw new ReleaseError('Подтверждать нечего.', 'state');
    if (!sameCode(code, this.offeredKey)) throw new ReleaseError('Код не подходит. Проверьте его с администратором: если он верный, а программа его не принимает, обновление подменили.', 'code');
    trust(this.offeredKey); this.setSeen(0);
    await this.check();
  }

  /** Версия не запустилась, и оболочка вернула прежнюю: не предлагать её снова, пока администратор не выложит новую. */
  private noticed = '';
  private noticeFailure(seq: number): void {
    const last = this.last;
    // Каждый итог замены — один раз: после «Попробовать ещё раз» прошлая неудача уже не считается.
    // Не «один раз за запуск»: оболочка пишет итог, когда сервер уже ответил, и первая проверка может его опередить
    if (!last || last.at === this.noticed) return;
    this.noticed = last.at;
    if (last.ok || last.id === this.currentId || readLocal<Held>('held.json')?.id === last.id) return;
    writeLocal('held.json', { id: last.id, seq, reason: last.back ? 'Вы вернулись к прежней версии.' : `Не запустилась на этом компьютере: ${last.reason}.` } satisfies Held);
  }

  private tidied = false;
  /** Прежняя версия остаётся для возврата, остальные лишние. Один раз за запуск. */
  private async tidy(): Promise<void> {
    if (this.tidied) return;
    this.tidied = true;
    await cleanup([this.currentId, this.active?.previous?.id, process.env.LKIN_SHELL_RELEASE].filter((x): x is string => !!x)).catch(() => {});
  }

  private async report(): Promise<void> {
    if (this.phase === 'off') return;
    const now = { name: os.hostname(), user: this.deps.user(), build: this.currentBuild, version: this.version, phase: this.phase, error: this.error };
    const text = JSON.stringify(now);
    if (text === this.reported && Date.now() - this.reportedAt < REPORT_MS) return;
    await reportPc(this.deps.db(), machineId(), { ...now, at: new Date().toISOString() });
    this.reported = text; this.reportedAt = Date.now();
  }

  view() {
    const m = this.target;
    return {
      enabled: this.enabled, phase: this.phase, error: this.error, progress: Math.round(this.progress * 100),
      current: { version: this.version, build: this.currentBuild }, needsCode: this.phase === 'untrusted',
      next: m && this.head ? { id: m.id, version: m.version, build: m.build, changelog: m.changelog, author: m.author, createdAt: m.createdAt, size: totalSize(m), mandatory: this.head.mandatory, rollback: this.head.action === 'rollback' } : null,
      previous: this.active?.previous || null, last: this.last,
    };
  }
}
