/**
 * Запуск программы на MySQL: откуда берётся адрес, как готовится база и что
 * отвечает сервер, пока её нет. Сама жизнь подключения — в server/dbRuntime.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { companyDatabaseUri } from '../shared/companyDatabase.js';
import { loadAddress, saveAddress } from './dbAddress.js';
import { setDbFailureListener } from './context.js';
import { translateDriverText } from './dbError.js';
import { probeDatabase } from './dbProbe.js';
import { createDbRuntime, type DbStatus } from './dbRuntime.js';
import { upgradeMysqlSchema, type SchemaResult } from './mysqlSchema.js';

export interface MysqlStartupDeps {
  driver: () => any;
  dataDir: string;
  /** Адрес из настроек сервера: тогда в окне входа его не меняют */
  envUrl: string;
  log: (message: string) => void;
  build: (url: string) => any;
  prepared: (client: any) => Promise<void>;
  adopt: (client: any, url: string) => void;
}

/** Образец структуры лежит рядом с программой; собирает его scripts/build-mariadb-sql.ts */
export function readSchemaSample(): string {
  for (const dir of [process.cwd(), __dirname, path.join(__dirname, '..')]) {
    const file = path.join(dir, 'prisma', 'mysql-schema.sql');
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  throw new Error('Не найден файл prisma/mysql-schema.sql: программа установлена не полностью.');
}

export function createMysqlRuntime(deps: MysqlStartupDeps) {
  let ready: () => Promise<void> = async () => {};
  let schema: SchemaResult | null = null;
  const probe = (url: string, timeoutMs?: number) => probeDatabase(deps.driver(), url, timeoutMs);
  const upgrade = async (client: any): Promise<SchemaResult> => (schema = await upgradeMysqlSchema(client, readSchemaSample(), deps.log));
  const runtime = createDbRuntime({
    probe, build: deps.build, adopt: deps.adopt, log: deps.log, onReady: () => ready(),
    prepare: async (client) => { await upgrade(client); await deps.prepared(client); },
  });
  setDbFailureListener((code) => { if (code === 'DB_UNAVAILABLE' || code === 'DB_ACCESS') runtime.report(); });

  return {
    status: (): DbStatus => runtime.status(),
    ready: runtime.ready,
    report: runtime.report,
    schema: () => schema,
    /** Дополнить структуру ещё раз: администратор базы только что дал права */
    upgrade,
    /** Адрес задан настройками сервера, а не человеком в окне входа */
    managed: !!deps.envUrl,
    /** Одноразовый ключ запуска: без него чужая страница не сменит базу */
    instance: process.env.LKIN_SETTINGS_ID || randomUUID(),

    /** Сервер уже слушает порт: теперь подключаемся, окно видит ход дела */
    begin(onReady: () => Promise<void>): void {
      ready = onReady;
      void (async () => {
        if (deps.envUrl) {
          const url = companyDatabaseUri(deps.envUrl);
          if (!url) return runtime.needAddress('Адрес базы в настройках сервера (DATABASE_URL) записан с ошибкой.');
          return runtime.start(url);
        }
        const saved = await loadAddress(deps.dataDir);
        if (saved.broken) return runtime.needAddress('Сохранённый адрес базы не читается на этом компьютере. Введите его заново.');
        return runtime.start(saved.url);
      })().catch((e) => deps.log(`[База] запуск: ${e?.message || e}`));
    },
    /** Адрес от человека. Сохранить не вышло — работаем и честно говорим об этом. */
    async connect(url: string, remember: boolean): Promise<{ saved: boolean }> {
      const done = await runtime.connect(url);
      try { await saveAddress(deps.dataDir, remember ? done.url : ''); return { saved: remember }; }
      catch (e: any) { deps.log(`[База] адрес не сохранён: ${e?.message || e}`); return { saved: false }; }
    },
    test: async (url: string) => probe(url),
  };
}
export type MysqlRuntime = ReturnType<typeof createMysqlRuntime>;

const OPEN_WITHOUT_DATABASE = new Set(['/health', '/login/database']);

/**
 * Пока базы нет, запросы не ждут её таймаута: сразу понятный отказ 503. Заодно
 * последняя страховка от сообщений драйвера в ответе — с адресами и текстом запроса.
 */
export function databaseGate(runtime: Pick<MysqlRuntime, 'status' | 'ready' | 'report'> | null) {
  return (req: Request, res: Response, next: NextFunction) => {
    const json = res.json.bind(res);
    res.json = (body: any) => {
      if (res.statusCode >= 500 && body && typeof body === 'object') {
        const known = translateDriverText(body.error ?? body.message);
        if (known) {
          if ('code' in known) { runtime?.report(); body = { ...body, code: known.code }; }
          res.status(known.status);
          body = { ...body, ...(body.error !== undefined ? { error: known.message } : {}), ...(body.message !== undefined ? { message: known.message } : {}) };
        }
      }
      return json(body);
    };
    const route = req.path.toLowerCase().replace(/\/+$/, '');
    if (!runtime || runtime.ready() || OPEN_WITHOUT_DATABASE.has(route)) return next();
    const status = runtime.status();
    const code = status.code || (status.state === 'not_configured' ? 'DB_NOT_CONFIGURED' : 'DB_UNAVAILABLE');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ ok: false, code, error: status.message, message: status.message });
  };
}
