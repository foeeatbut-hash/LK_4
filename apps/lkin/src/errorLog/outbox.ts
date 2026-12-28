/**
 * Очередь записей окна. Лежит в хранилище браузера, пока сервер не ответит «принято»:
 * закрытое, упавшее или потерявшее связь окно ничего не теряет. Чужую очередь (окно
 * закрыли раньше, чем оно успело отправить) забирает следующее открытое окно; дважды
 * отправленная запись не удвоится, номер у неё один.
 */
import type { LogEntry } from '../../shared/errorLog/model';

export type WindowEntry = Pick<LogEntry, 'id' | 'at' | 'level' | 'kind' | 'section' | 'title' | 'details'> & Partial<Pick<LogEntry, 'route' | 'status' | 'code' | 'durationMs' | 'repeats' | 'trace' | 'userId'>>;
interface Shelf { beat: number; entries: WindowEntry[] }

const PREFIX = 'lkin_errors:';
const KEEP = 300;
const MAX_CHARS = 1_200_000;
const BATCH = 50;
/** Окно подаёт знак чаще; молчит дольше — его уже нет */
const GONE_MS = 90_000;

export interface OutboxOptions {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
  id: string;
  send: (entries: WindowEntry[]) => Promise<boolean>;
  /** Вошёл ли человек: без сеанса сервер записи не примет */
  ready: () => boolean;
}

export class Outbox {
  private entries: WindowEntry[] = [];
  private sending = false;
  private wait = 0;
  private after = 0;
  constructor(private o: OutboxOptions) {}

  add(entry: WindowEntry): void {
    this.entries.push(entry);
    if (this.entries.length > KEEP) this.entries.splice(0, this.entries.length - KEEP);
    this.keep();
  }
  has(id: string): boolean { return this.entries.some((e) => e.id === id); }
  get size(): number { return this.entries.length; }

  /** Записать в хранилище; не влезло — уступают самые старые */
  keep(): void {
    try {
      if (!this.entries.length) { this.o.storage.removeItem(PREFIX + this.o.id); return; }
      let text = JSON.stringify({ beat: Date.now(), entries: this.entries } satisfies Shelf);
      while (text.length > MAX_CHARS && this.entries.length > 1) {
        this.entries.splice(0, Math.ceil(this.entries.length / 4));
        text = JSON.stringify({ beat: Date.now(), entries: this.entries } satisfies Shelf);
      }
      this.o.storage.setItem(PREFIX + this.o.id, text);
    } catch { /* места нет — записи живут в памяти окна */ }
  }

  adopt(): void {
    try {
      const keys = Array.from({ length: this.o.storage.length }, (_, i) => this.o.storage.key(i) || '').filter((k) => k.startsWith(PREFIX) && k !== PREFIX + this.o.id);
      for (const key of keys) {
        let shelf: Shelf | null = null;
        try { shelf = JSON.parse(this.o.storage.getItem(key) || 'null'); } catch { /* оборвалась на середине */ }
        if (shelf && Date.now() - Number(shelf.beat) < GONE_MS) continue;
        const known = new Set(this.entries.map((e) => e.id));
        if (Array.isArray(shelf?.entries)) this.entries.unshift(...shelf.entries.filter((e) => e?.id && !known.has(e.id)));
        this.keep();
        this.o.storage.removeItem(key);
      }
    } catch { /* хранилище закрыто */ }
  }

  async flush(): Promise<void> {
    if (this.sending || !this.entries.length || !this.o.ready() || Date.now() < this.after) return;
    this.sending = true;
    try {
      while (this.entries.length) {
        const batch = this.entries.slice(0, BATCH);
        if (!await this.o.send(batch)) throw new Error('не принято');
        const taken = new Set(batch.map((e) => e.id));
        this.entries = this.entries.filter((e) => !taken.has(e.id));
        this.keep();
      }
      this.wait = 0;
    } catch {
      this.wait = Math.min(60_000, this.wait * 2 || 3000);
      this.after = Date.now() + this.wait;
    } finally { this.sending = false; }
  }
}
