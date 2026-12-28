/**
 * Запись в «Ошибки» с этого компьютера.
 *
 * Сначала строка ложится в файл рядом с данными программы и только потом уходит в
 * базу: пропала сеть, упала база или сама программа — запись дождётся и доедет при
 * следующем запуске. Номер записи назначен сразу, поэтому повторная отправка второй
 * строки не даёт. Запись не ждут и она никогда не бросает.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isProblem, SETTINGS_DEFAULT, type ErrorSettings, type LogEntry } from '../../shared/errorLog/model';
import { scrubText } from '../../shared/errorLog/scrub';
import { classifyDbError } from '../dbError';
import { fingerprintOf } from './fingerprint';

export type NewEntry = Partial<Omit<LogEntry, 'fingerprint' | 'level' | 'kind' | 'section' | 'title'>> & Pick<LogEntry, 'level' | 'kind' | 'section' | 'title'>;

const FLUSH_MS = 400;
const SEND_MS = 3000;
/** Без связи с базой очередь на диске не растёт бесконечно */
const QUEUE_BYTES = 40 * 1024 * 1024;
const BATCH = 200;
/** Одинаковые сбои подряд: столько строк в минуту пишем отдельно, остальные — числом повторов */
const SAME_PER_MINUTE = 8;
const DETAILS_MAX = 60_000;

/** Настоящий console: перехваченный (lines.ts) вернул бы жалобу на запись обратно в запись */
export const plainConsole = { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };

export const clip = (value: unknown, max = 180): string => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function safeDate(value: unknown): string {
  const at = Date.parse(String(value ?? ''));
  // Сбитые часы окна не должны ронять запись в базу
  return new Date(Number.isFinite(at) && at > 1.5e12 && at < Date.now() + 86_400_000 ? at : Date.now()).toISOString();
}

export interface RecorderOptions {
  dir: string;
  version: string;
  computer?: string;
  /** Положить в базу; бросает, если не вышло. null — базы сейчас нет */
  save: (entries: LogEntry[]) => Promise<void> | null;
}

export class Recorder {
  private lines: string[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private sendTimer: ReturnType<typeof setInterval> | null = null;
  private sending: Promise<void> | null = null;
  private file = '';
  private same = new Map<string, { since: number; count: number; held: number; last: LogEntry }>();
  private lost = 0;
  settings: ErrorSettings = SETTINGS_DEFAULT;
  get version(): string { return this.options.version; }

  constructor(private options: RecorderOptions) {}

  start(): void {
    if (this.sendTimer) return;
    this.sendTimer = setInterval(() => { void this.send(); }, SEND_MS);
    this.sendTimer.unref?.();
  }
  stop(): void { if (this.sendTimer) clearInterval(this.sendTimer); this.sendTimer = null; this.flush(); }

  record(input: NewEntry): LogEntry | null {
    try {
      if (!isProblem(input.kind) && !this.settings.everything) return null;
      const entry = this.complete(input);
      if (entry.fingerprint && !this.allowed(entry)) return entry;
      this.push(entry);
      return entry;
    } catch (error: any) { plainConsole.warn('[Ошибки] запись не сделана:', error?.message || error); return null; }
  }

  private complete(input: NewEntry): LogEntry {
    const entry: LogEntry = {
      source: 'server', route: '', status: 0, code: '', durationMs: 0, repeats: 1, userId: '', userName: '', trace: '', details: {},
      computer: this.options.computer || os.hostname(), version: this.options.version,
      ...input, id: input.id || randomUUID(), at: safeDate(input.at || Date.now()), fingerprint: '',
    };
    entry.title = clip(scrubText(entry.title, 400), 300);
    entry.route = clip(scrubText(entry.route, 400)); entry.code = clip(entry.code, 60);
    entry.section = clip(entry.section, 60); entry.userName = clip(entry.userName); entry.computer = clip(entry.computer); entry.version = clip(entry.version, 40);
    entry.trace = clip(entry.trace, 80); entry.userId = clip(entry.userId, 80);
    entry.status = Math.trunc(entry.status) || 0; entry.durationMs = Math.min(2_000_000_000, Math.round(entry.durationMs) || 0);
    entry.repeats = Math.min(1_000_000, Math.max(1, Math.trunc(entry.repeats) || 1));
    if (JSON.stringify(entry.details).length > DETAILS_MAX) {
      const { request, response, steps, ...rest } = entry.details;
      entry.details = { ...rest, stack: rest.stack?.slice(0, 8000), steps: steps?.slice(-20).map((s) => ({ ...s, text: s.text.slice(0, 400) })), note: 'Подробности были слишком большими и сокращены.' };
    }
    if (isProblem(entry.kind)) entry.fingerprint = fingerprintOf(entry);
    return entry;
  }

  /** Сбой в цикле даёт тысячи одинаковых строк в секунду: первые пишем, остальные считаем */
  private allowed(entry: LogEntry): boolean {
    const now = Date.now();
    this.releaseHeld(now);
    const seen = this.same.get(entry.fingerprint);
    if (!seen) { this.same.set(entry.fingerprint, { since: now, count: 1, held: 0, last: entry }); return true; }
    seen.count++;
    if (seen.count <= SAME_PER_MINUTE) return true;
    seen.held += entry.repeats; seen.last = entry;
    return false;
  }
  private releaseHeld(now: number): void {
    for (const [key, seen] of this.same) {
      if (now - seen.since < 60_000) continue;
      this.same.delete(key);
      if (seen.held) this.push({ ...seen.last, repeats: seen.held });
    }
  }

  private push(entry: LogEntry): void {
    this.lines.push(`${JSON.stringify(entry)}\n`);
    if (!this.flushTimer) { this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS); this.flushTimer.unref?.(); }
  }

  /** На диск — сразу и синхронно: после этого запись переживёт и падение программы */
  flush(): void {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (!this.lines.length) return;
    const text = this.lines.join('');
    this.lines = [];
    try {
      fs.mkdirSync(this.options.dir, { recursive: true });
      if (!this.file) this.file = path.join(this.options.dir, `${String(Date.now()).padStart(14, '0')}-${process.pid}-${randomUUID().slice(0, 8)}.jsonl`);
      fs.appendFileSync(this.file, text);
      if (fs.statSync(this.file).size > 2 * 1024 * 1024) this.file = '';
    } catch (error: any) { this.lost++; plainConsole.warn('[Ошибки] очередь на диске недоступна:', error?.message || error); }
  }

  private files(): string[] {
    try { return fs.readdirSync(this.options.dir).filter((n) => /^\d+-\d+-\w+\.jsonl$/.test(n)).sort().map((n) => path.join(this.options.dir, n)); } catch { return []; }
  }

  send(): Promise<void> {
    if (!this.sending) this.sending = this.drain().finally(() => { this.sending = null; });
    return this.sending;
  }

  private async drain(): Promise<void> {
    this.releaseHeld(Date.now());
    this.flush();
    this.trim();
    // Дальше дописываем уже в новый файл, а этот отправляем целиком
    const files = this.files();
    if (files.length) this.file = '';
    for (const file of files) {
      const entries = this.read(file);
      for (let i = 0; i < entries.length; i += BATCH) {
        if (!(await this.deliver(entries.slice(i, i + BATCH)))) return;
      }
      try { fs.unlinkSync(file); } catch { /* удалим в следующий раз: повтор второй строки не даст */ }
    }
  }

  /** false — базы нет: файл остаётся, попробуем позже */
  private async deliver(batch: LogEntry[]): Promise<boolean> {
    try {
      const saving = this.options.save(batch);
      if (!saving) return false;
      await saving;
      return true;
    } catch (error: any) {
      if (classifyDbError(error)) return false;
      // Одна негодная строка не должна держать всю очередь
      if (batch.length === 1) { this.lost++; plainConsole.warn('[Ошибки] запись отвергнута базой:', String(error?.message || error).split('\n').pop()); return true; }
      const half = Math.ceil(batch.length / 2);
      return (await this.deliver(batch.slice(0, half))) && this.deliver(batch.slice(half));
    }
  }

  private read(file: string): LogEntry[] {
    const out: LogEntry[] = [];
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
    // Последняя строка бывает оборвана, если компьютер выключили во время записи
    for (const line of text.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { this.lost++; } }
    return out;
  }

  private trim(): void {
    const files = this.files().map((file) => { try { return { file, size: fs.statSync(file).size }; } catch { return { file, size: 0 }; } });
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const { file, size } of files) {
      if (total <= QUEUE_BYTES) break;
      // Сбои важнее обычных действий: из старого файла остаются только они
      const problems = this.read(file).filter((e) => e.kind !== 'action' && e.kind !== 'service').map((e) => `${JSON.stringify(e)}\n`).join('');
      try {
        if (problems && problems.length < size * 0.9) { fs.writeFileSync(file, problems); total -= size - Buffer.byteLength(problems); }
        else { fs.unlinkSync(file); total -= size; }
      } catch { /* файл занят — попробуем в следующий раз */ }
    }
  }

  /** Для окна «Ошибки»: сколько ждёт отправки на этом компьютере */
  status(): { waitingBytes: number; lost: number } {
    return { waitingBytes: this.files().reduce((sum, f) => { try { return sum + fs.statSync(f).size; } catch { return sum; } }, 0), lost: this.lost };
  }
}
