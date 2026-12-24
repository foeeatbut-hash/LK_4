import type { Express, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { registerConnection } from './connection.js';
import { getPrisma, sendError } from '../context.js';
import { classifyDbError, dbFailure } from '../dbError.js';
import type { DbStatus } from '../dbRuntime.js';
import type { MysqlRuntime } from '../mysqlStartup.js';
import { isLoopbackAddress, requireOwnerMiddleware } from '../accessPolicy.js';
import { maskDbUrl } from '../security.js';
import { getDialect } from '../ddl.js';
import { snapshotSqlite } from '../sqliteSafety.js';

// Служебные маршруты: готовность, синхронизация схемы, сведения о базе и её копия.
//
// Локальный профиль применяется после перезапуска сервера.

/** Подключение к базе, как его прочитал server.ts из окружения */
interface AppConfigLike {
  current_db_type: 'LOCAL' | 'REMOTE' | string;
  database_url: string;
  local_db_path?: string;
}

interface SystemDeps {
  /** Версия программы: /api/health отдаёт её, чтобы клиент заметил старый сервер */
  appVersion: string;
  /** Папка данных программы (там база по умолчанию) */
  appDataPath: string;
  loadAppConfig: () => AppConfigLike;
  resolveLocalDbPath: (config: AppConfigLike) => string;
  ensureSchemaColumns: (dbFile: string) => void;
  syncRemoteSchema: (client: any, dbUrl: string, forceDialect?: 'sqlite') => Promise<string[]>;
  /** Подключение MySQL; null — программа работает на другой базе */
  databaseRuntime?: MysqlRuntime | null;
  /** Почему не открылась база другого вида */
  startupFailure?: () => { code: string; message: string } | null;
}

export function registerSystemRoutes(app: Express, deps: SystemDeps): void {
  const {
    appVersion, appDataPath, loadAppConfig, resolveLocalDbPath,
    ensureSchemaColumns, syncRemoteSchema,
  } = deps;

  app.use(['/api/db', '/api/admin/sync-schema'], requireOwnerMiddleware);
  const runtime = deps.databaseRuntime || null;
  registerConnection(app, () => loadAppConfig().database_url, runtime);

  // Жив ли сервер и что с базой. Отвечает 200 всегда, пока сервер работает: окно должно
  // отличать «сервера нет» от «сервер есть, базы нет», — во втором случае оно показывает
  // экран входа с адресом базы. Версия здесь же: по ней программа замечает старый сервер.
  app.get('/api/health', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const databaseMode = loadAppConfig().current_db_type;
    const dialect = getDialect();
    // S11: ключ смены базы и её адрес — только окну на этой же машине, по сети их не отдаём
    const fetchSite = req.headers?.['sec-fetch-site'];
    const local = isLoopbackAddress(String(req.socket?.remoteAddress || '')) && (!fetchSite || fetchSite === 'same-origin' || fetchSite === 'none');
    const failure = deps.startupFailure?.();
    let database: DbStatus = runtime ? runtime.status()
      : failure ? { state: 'unavailable', code: failure.code, message: failure.message, target: '' } : { state: 'ready', code: null, message: '', target: '' };
    let needsSetup: boolean | null = null;
    let dbMs: number | undefined;
    if (database.state === 'ready') {
      try {
        // Время запроса к базе отдельно от дороги до сервера: индикатор связи отличает
        // «медленная сеть» от «медленная база»
        const started = performance.now();
        needsSetup = await getPrisma().user.count() === 0;
        dbMs = Math.round((performance.now() - started) * 10) / 10;
      } catch (error) {
        runtime?.report();
        const known = classifyDbError(error) || dbFailure('DB_UNAVAILABLE');
        database = { ...database, state: 'unavailable', code: known.code, message: known.message };
      }
    }
    res.json({
      ok: database.state === 'ready', version: appVersion, uptime: Math.round(process.uptime()), needsSetup, databaseMode, dialect, dbMs,
      database: { ...database, target: local ? database.target : '' },
      instance: local ? runtime?.instance || process.env.LKIN_SETTINGS_ID : undefined,
      managed: runtime ? runtime.managed : undefined,
    });
  });

  // Ручная проверка/обновление структуры базы (только администратор). Проходит
  // обычную авторизацию (путь НЕ /api/db/, поэтому loopback-исключение не действует).
  app.post('/api/admin/sync-schema', async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!user || user.role !== 'OWNER') {
      return res.status(403).json({ error: 'Доступно только владельцу программы' });
    }
    try {
      const cfg = loadAppConfig();
      if (cfg.current_db_type === 'REMOTE') {
        const prisma = getPrisma();
        if (getDialect() === 'mysql') {
          const done = await runtime!.upgrade(prisma);
          return res.json({
            mode: 'REMOTE', applied: done.applied, warnings: done.warnings,
            message: done.applied.length ? `База дополнена: ${done.applied.join(', ')}` : 'База соответствует программе, изменений нет.',
          });
        }
        const applied = await syncRemoteSchema(prisma, cfg.database_url || process.env.DATABASE_URL || '');
        return res.json({
          mode: 'REMOTE',
          applied,
          message: applied.length
            ? `Структура обновлена: ${applied.join(', ')}`
            : 'Структура общей базы уже соответствует программе — изменений нет.',
        });
      }
      // Локальная база догоняет схему при каждом запуске; повторяем догон колонок
      try { ensureSchemaColumns(resolveLocalDbPath(cfg)); } catch (_) {}
      return res.json({
        mode: 'LOCAL',
        applied: [],
        message: 'Локальная база синхронизируется автоматически при каждом запуске.',
      });
    } catch (e: any) {
      return sendError(res, e);
    }
  });

  // Database Routing
  app.get('/api/db/config', (req: Request, res: Response) => {
    const config = loadAppConfig();
    const dbPath = resolveLocalDbPath(config);
    res.json({
      current_db_type: config.current_db_type,
      // Пароль базы наружу не уходит (server/security.ts)
      database_url: maskDbUrl(config.database_url),
      databasePath: dbPath,
      isConfigured: true,
      displayPath: config.current_db_type === 'LOCAL' ? dbPath : maskDbUrl(config.database_url),
      defaultPath: path.join(appDataPath, 'database.sqlite'),
      local_db_path: config.local_db_path || '',
    });
  });

  app.get('/api/db/download', async (req: Request, res: Response) => {
    const config = loadAppConfig();
    if (config.current_db_type !== 'LOCAL') return res.status(400).json({ error: 'Файловая копия доступна только для локальной базы' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-db-download-'));
    const snapshot = path.join(dir, 'database.sqlite');
    const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} };
    try {
      await snapshotSqlite(resolveLocalDbPath(config), snapshot);
      res.download(snapshot, 'database.sqlite', (error) => {
        cleanup();
        if (error && !res.headersSent) res.status(500).json({ error: 'Не удалось передать копию базы' });
      });
    } catch (_) {
      cleanup();
      res.status(500).json({ error: 'Не удалось создать проверенную копию базы. Исходная база сохранена.' });
    }
  });
}
