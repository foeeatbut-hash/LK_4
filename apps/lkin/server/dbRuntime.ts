/**
 * Жизнь подключения к общей базе MySQL, пока программа запущена.
 *
 * Раньше адрес менялся только перезапуском сервера, а недоступная при запуске база
 * оставляла программу стоять до ручного перезапуска. Теперь сервер поднимается
 * всегда: без адреса ждёт его из окна входа, без связи пробует сам каждые несколько
 * секунд, а смена базы проходит на ходу.
 *
 * Клиент подменяется только целиком готовый: адрес проверен, структура дополнена.
 * Не получилось — работает прежняя база, и человек видит причину.
 */
import { addressTarget } from './dbAddress.js';
import { classifyDbError, dbFailure, type DbFailure, type DbFailureCode } from './dbError.js';
import { rememberDatabase } from '../shared/errorLog/scrub.js';
import type { ProbeResult } from './dbProbe.js';

export type DbState = 'ready' | 'not_configured' | 'connecting' | 'unavailable' | 'schema';
export interface DbStatus { state: DbState; code: string | null; message: string; target: string }

export interface DbRuntimeDeps {
  probe: (url: string, timeoutMs?: number) => Promise<ProbeResult>;
  build: (url: string) => any;
  /** Дополнить структуру и подготовить журнал; бросает SchemaError */
  prepare: (client: any) => Promise<void>;
  /** Сделать клиента рабочим: с этого мгновения им пользуются все маршруты */
  adopt: (client: any, url: string) => void;
  /** Последнее перед входом людей (должности, код владельца) и фоновые работы. Бросает — повторим */
  onReady: () => Promise<void>;
  log: (message: string) => void;
}

const RETRY_MS = [1000, 2000, 3000, 5000];
const toFailure = (error: any): DbFailure => (error?.status && error?.code && error?.message && !(error instanceof Error)
  ? error : classifyDbError(error) || dbFailure('DB_UNAVAILABLE', 'Подготовить базу не удалось. Подробности в журнале запуска.'));
const stateFor = (code: DbFailureCode): DbState => (code === 'DB_SCHEMA' || code === 'DB_FOREIGN' ? 'schema' : 'unavailable');

export function createDbRuntime(deps: DbRuntimeDeps) {
  let status: DbStatus = { state: 'not_configured', code: null, message: 'Введите адрес базы MySQL.', target: '' };
  let url = '';
  let client: any = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let checking: Promise<void> | null = null;
  let settled = false;
  // Смена адреса обгоняет незаконченную попытку: её результат уже никому не нужен
  let generation = 0;

  const set = (next: Omit<DbStatus, 'target'>, target = addressTarget(url)) => {
    if (next.state !== status.state || next.message !== status.message) deps.log(`[База] ${next.state}${target ? ` ${target}` : ''}${next.state === 'ready' ? '' : `: ${next.message}`}`);
    status = { ...next, target };
  };
  const fail = (failure: DbFailure) => set({ state: stateFor(failure.code), code: failure.code, message: failure.message });
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void recover(); }, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
    timer.unref?.();
  };

  /** Полностью подготовить клиента по адресу, ничего не меняя в работающем */
  const open = async (address: string): Promise<{ client: any; url: string }> => {
    rememberDatabase(address);
    const found = await deps.probe(address);
    deps.log(`[База] сервер ${found.version}${found.empty ? ', база пустая' : ''}`);
    const fresh = deps.build(found.url);
    try { await deps.prepare(fresh); return { client: fresh, url: found.url }; }
    catch (error: any) {
      deps.log(`[База] подготовка не выполнена: ${error?.message || error}`);
      void Promise.resolve(fresh.$disconnect?.()).catch(() => {});
      throw error;
    }
  };
  /** Пускать людей рано: пока заводятся должности, вошедшего тут же выбросило бы из программы */
  const settle = async (mine: number): Promise<void> => {
    if (!settled) {
      set({ state: 'connecting', code: null, message: 'Готовим программу к работе…' });
      await deps.onReady();
      if (mine !== generation) return;
      settled = true;
    }
    attempt = 0;
    set({ state: 'ready', code: null, message: '' });
  };
  const use = async (next: { client: any; url: string }, mine: number): Promise<void> => {
    const old = client;
    client = next.client; url = next.url; attempt = 0; settled = false;
    if (timer) { clearTimeout(timer); timer = null; }
    deps.adopt(client, url);
    // Запросы, начатые на прежней базе, успевают закончиться
    if (old) setTimeout(() => { void Promise.resolve(old.$disconnect?.()).catch(() => {}); }, 15_000).unref?.();
    await settle(mine);
  };

  /** Связи нет: клиент уже был — ждём её возврата, не было — готовим заново */
  const recover = async (): Promise<void> => {
    const mine = generation;
    try {
      if (client) {
        await deps.probe(url, 4000);
        if (mine !== generation) return;
        await settle(mine);
        return;
      }
      const next = await open(url);
      if (mine !== generation) { void Promise.resolve(next.client.$disconnect?.()).catch(() => {}); return; }
      await use(next, mine);
    } catch (error) {
      if (mine !== generation) return;
      fail(toFailure(error));
      later();
    }
  };

  return {
    status: (): DbStatus => status,
    url: (): string => url,
    ready: (): boolean => status.state === 'ready',

    /** Запуск программы с известным адресом. Не ждёт связи: окно показывает, что происходит. */
    start(address: string): Promise<void> {
      if (!address) return Promise.resolve();
      rememberDatabase(address);
      url = address; generation++;
      set({ state: 'connecting', code: null, message: 'Подключаемся к базе…' });
      return recover();
    },
    /** Адрес не прочитался: человек вводит его заново */
    needAddress(message: string): void { set({ state: 'not_configured', code: null, message }, ''); },

    /** Новый адрес от человека. При отказе бросает DbFailure, прежняя база остаётся. */
    async connect(address: string): Promise<{ url: string }> {
      let next;
      const mine = ++generation;
      try { next = await open(address); }
      catch (error) {
        // Попытку восстановления прежней базы сменили номером поколения — возвращаем её
        if (mine === generation && url && status.state !== 'ready') later();
        throw toFailure(error);
      }
      if (mine !== generation) { void Promise.resolve(next.client.$disconnect?.()).catch(() => {}); throw dbFailure('DB_BUSY', 'Подключение уже меняется в другом окне.'); }
      // База уже сменилась. Не вышла последняя подготовка — повторим сами, вводить адрес заново не нужно
      try { await use(next, mine); }
      catch (error) { if (mine === generation) { fail(toFailure(error)); later(); } }
      return { url: next.url };
    },

    /** Кто-то не достучался до базы. Одиночный сбой связью не считается: проверяем отдельным соединением. */
    report(): void {
      if (status.state !== 'ready' || checking) return;
      const mine = generation;
      checking = deps.probe(url, 4000).then(() => undefined, (error) => {
        if (mine !== generation || status.state !== 'ready') return;
        fail(toFailure(error));
        later();
      }).finally(() => { checking = null; });
    },
    async stop(): Promise<void> {
      generation++;
      if (timer) clearTimeout(timer);
      await client?.$disconnect?.();
    },
  };
}
export type DbRuntime = ReturnType<typeof createDbRuntime>;
