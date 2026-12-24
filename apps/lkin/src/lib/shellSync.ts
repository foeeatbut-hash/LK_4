/**
 * Связь рабочего стола с общей базой.
 *
 * Стол принадлежит человеку, а не компьютеру: окна, значки и личные настройки
 * лежат в MySQL (server/routes/shellState.ts). Здесь — всё, что делает это
 * незаметным:
 *
 *   — на своём компьютере стол появляется сразу, из копии в браузере, и только
 *     потом сверяется с базой. Копия — ускорение, а не хранилище;
 *   — правки уходят пачкой через полсекунды тишины, а не на каждое движение окна;
 *   — нет связи — правка ждёт в копии и уходит, когда связь вернётся, даже
 *     после перезапуска;
 *   — на другом компьютере стол тоже меняли — правки складываются (shellMerge).
 *
 * Сеть, память и часы приходят снаружи: scripts/test-shell-sync.ts проверяет
 * обрыв, гонку двух компьютеров и перезапуск без браузера и сервера.
 */
import { merge3, same } from './shellMerge';
import type { ShellPart } from '../../shared/shellState';

export interface Stored { version: number; value: any }
export type PutResult =
  | { kind: 'ok'; version: number }
  | { kind: 'conflict'; current: Stored | null }
  /** Повторять бессмысленно: сервер не примет это никогда */
  | { kind: 'refused' }
  /** Нет связи, базы или сеанса: повторим позже */
  | { kind: 'later' };

export interface ShellTransport {
  load: () => Promise<Partial<Record<string, Stored>> | null>;
  put: (part: ShellPart, version: number, value: any, leaving: boolean) => Promise<PutResult>;
}
export interface ShellStorage { get: (key: string) => string | null; set: (key: string, value: string) => void }

export interface PartOptions {
  /** Показать значение, пришедшее из копии или из базы. null — своего вида ещё нет, взять начальный */
  apply: (value: any | null, from: 'cache' | 'server') => void;
  /**
   * 'merge' — правки двух компьютеров складываются и показываются сразу.
   * 'last'  — раскладка окон: действует та, за которой человек работал последним;
   *           окна с другого компьютера посреди работы не появляются.
   */
  conflict: 'merge' | 'last';
}

interface PartState {
  version: number; base: any | null; value: any | null; dirty: boolean;
  /** Правили уже в этом сеансе, а не осталось с прошлого раза */
  touched?: boolean;
}
const EMPTY: PartState = { version: 0, base: null, value: null, dirty: false };

export const SAVE_DELAY = 500;
const RETRY = [2_000, 5_000, 15_000, 60_000];
const cacheKey = (userId: string, part: string) => `lk_shell_${userId}_${part}`;

export class ShellSync {
  private parts = new Map<ShellPart, PartOptions>();
  private state = new Map<ShellPart, PartState>();
  private userId: string | null = null;
  /** Смена человека посреди запроса: ответ прежнему не должен лечь новому */
  private session = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryAt = 0;
  private sending: Promise<void> | null = null;
  private loaded = false;
  private loading: Promise<void> | null = null;

  constructor(private transport: ShellTransport, private storage: ShellStorage, private delay = SAVE_DELAY) {}

  /** Часть может объявиться и после входа: раздел грузится позже оболочки */
  register(part: ShellPart, options: PartOptions): void {
    this.parts.set(part, options);
    if (!this.userId) return;
    const state = this.readCache(part);
    this.state.set(part, state);
    options.apply(state.value, 'cache');
    if (this.loaded) void this.refresh();
  }
  get user(): string | null { return this.userId; }
  /** Есть ли на этом компьютере копия: без неё стол лучше подождать, чем показать чужим */
  hasCopy(part: ShellPart): boolean { return !!this.state.get(part)?.value; }
  pending(): boolean { return [...this.state.values()].some((s) => s.dirty); }

  /** Вошёл человек: показать его копию и сверить с базой */
  async bind(userId: string): Promise<void> {
    this.unbind();
    this.userId = userId;
    for (const [part, options] of this.parts) {
      const state = this.readCache(part);
      this.state.set(part, state);
      options.apply(state.value, 'cache');
    }
    await this.refresh();
  }

  unbind(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Последнее движение окна могло не успеть в копию
    for (const [part, state] of this.state) if (state.dirty) this.writeCache(part, state);
    this.session++;
    this.userId = null;
    this.loaded = false;
    this.loading = null;
    this.sending = null;
    this.retryAt = 0;
    this.state.clear();
  }

  /** Перечитать базу: при входе, по событию с другого компьютера и при возврате к окну */
  refresh(): Promise<void> {
    if (!this.userId) return Promise.resolve();
    if (this.loading) return this.loading;
    const session = this.session;
    const run = (async () => {
      const rows = await this.transport.load().catch(() => null);
      if (session !== this.session) return;
      if (!rows) { this.schedule(this.nextRetry()); return; }
      const first = !this.loaded;
      this.loaded = true;
      this.retryAt = 0;
      for (const part of this.parts.keys()) this.receive(part, rows[part] || null, first);
      if (this.pending()) this.schedule(0);
    })().finally(() => { if (session === this.session) this.loading = null; });
    this.loading = run;
    return run;
  }

  private receive(part: ShellPart, row: Stored | null, first: boolean): void {
    const options = this.parts.get(part)!;
    const state = this.state.get(part) || { ...EMPTY };
    const known = row?.value && typeof row.value === 'object' ? row : null;
    if (!known) {
      // Испорченная строка — не повод терять стол: свой вид запишется поверх неё
      this.state.set(part, { ...state, version: row?.version ?? 0, base: null, dirty: !!state.value });
      // Человек впервые за новым столом: раздел подставит начальный вид или прежний, из этого браузера
      if (first && !state.value) options.apply(null, 'server');
      return;
    }
    if (known.version === state.version) return;
    if (!state.dirty || !state.value) {
      const quiet = !first && options.conflict === 'last';
      // Раскладку окон посреди работы не подменяем, но версию запоминаем: следующая
      // своя правка ляжет поверх без спора
      this.keep(part, { version: known.version, base: known.value, value: quiet ? state.value : known.value, dirty: false });
      if (!quiet) options.apply(known.value, 'server');
      return;
    }
    if (options.conflict === 'last') {
      // Правка осталась на этом компьютере с прошлого раза, а работали потом на
      // другом: новее то, что в базе. Посреди работы — наоборот, новее своё.
      // Успели открыть окно, пока база отвечала, — оно добавляется к раскладке из базы
      const value = !first ? state.value : state.touched ? merge3(state.base, state.value, known.value) : known.value;
      this.keep(part, { ...state, version: known.version, base: known.value, value, dirty: !same(value, known.value) });
      if (first) options.apply(value, 'server');
      return;
    }
    const value = merge3(state.base, state.value, known.value);
    this.keep(part, { ...state, version: known.version, base: known.value, value, dirty: !same(value, known.value) });
    if (!same(value, state.value)) options.apply(value, 'server');
  }

  /** Стол изменился: запомнить и отправить, когда человек остановится */
  save(part: ShellPart, value: any): void {
    if (!this.userId) return;
    const state = this.state.get(part) || { ...EMPTY };
    if (state.value && same(state.value, value)) return;
    this.state.set(part, { ...state, value, dirty: true, touched: true });
    if (!this.retryAt) this.schedule(this.delay);
  }

  /** Записать всё, что ждёт. Возвращает, ушло ли */
  async flush(limitMs = 3_000): Promise<boolean> {
    if (!this.userId) return true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, limitMs); });
    await Promise.race([this.send(), limit]);
    clearTimeout(timer);
    return !this.pending();
  }

  /** Страница уходит: ждать ответа нельзя, поэтому копия — сразу, запрос — вдогонку */
  leave(): void {
    if (!this.userId) return;
    for (const [part, state] of this.state) {
      if (!state.dirty) continue;
      this.writeCache(part, state);
      if (this.loaded) void this.transport.put(part, state.version, state.value, true).catch(() => {});
    }
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.send(); }, ms);
    // В проверках под Node ожидание повтора не должно держать процесс
    (this.timer as any)?.unref?.();
  }
  private nextRetry(): number {
    const ms = RETRY[Math.min(this.retryAt, RETRY.length - 1)];
    this.retryAt++;
    return ms;
  }

  private send(): Promise<void> {
    if (this.sending) return this.sending;
    const session = this.session;
    const run = (async () => {
      for (const [part, state] of this.state) if (state.dirty) this.writeCache(part, state);
      // Пока база не прочитана, писать не от чего: затёрли бы стол с другого компьютера
      if (!this.loaded) { await this.refresh(); if (session !== this.session || !this.loaded) return; }
      for (const part of this.parts.keys()) {
        // Правка могла прийти, пока ехала прежняя, — повторяем, но не бесконечно
        for (let turn = 0; turn < 6 && this.state.get(part)?.dirty; turn++) {
          const before = this.state.get(part)!;
          const result = await this.transport.put(part, before.version, before.value, false).catch((): PutResult => ({ kind: 'later' }));
          if (session !== this.session) return;
          const now = this.state.get(part)!;
          if (result.kind === 'later') { this.schedule(this.nextRetry()); return; }
          this.retryAt = 0;
          if (result.kind === 'refused') { this.keep(part, { ...now, dirty: false }); break; }
          if (result.kind === 'ok') {
            this.keep(part, { ...now, version: result.version, base: before.value, value: now.value, dirty: !same(now.value, before.value) });
          } else if (result.current) this.receive(part, result.current, false);
          else this.keep(part, { ...now, version: 0, base: null });
        }
      }
      if (this.pending() && !this.timer) this.schedule(this.nextRetry());
    })().finally(() => { if (session === this.session) this.sending = null; });
    this.sending = run;
    return run;
  }

  /** С другого компьютера пришло «часть изменилась» */
  changed(part: string, version: number): void {
    const state = this.state.get(part as ShellPart);
    if (this.loaded && this.parts.has(part as ShellPart) && version > (state?.version || 0) && !this.sending) void this.refresh();
  }

  private keep(part: ShellPart, state: PartState): void { this.state.set(part, state); this.writeCache(part, state); }
  private writeCache(part: ShellPart, state: PartState): void {
    if (this.userId) this.storage.set(cacheKey(this.userId, part), JSON.stringify({ ...state, touched: undefined }));
  }
  private readCache(part: ShellPart): PartState {
    try {
      const saved = JSON.parse(this.storage.get(cacheKey(this.userId!, part)) || 'null');
      if (!saved || !Number.isInteger(saved.version) || !saved.value || typeof saved.value !== 'object') return { ...EMPTY };
      return { version: saved.version, base: saved.base ?? null, value: saved.value, dirty: !!saved.dirty };
    } catch { return { ...EMPTY }; }
  }
}
