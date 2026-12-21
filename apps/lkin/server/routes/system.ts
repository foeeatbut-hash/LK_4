import type { Express, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { registerConnection } from './connection.js';
import { getPrisma } from '../context.js';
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
  ensureHealthyLocalDb: (dbFile: string, schemaReady?: boolean) => void;
  ensureSchemaColumns: (dbFile: string) => void;
  syncRemoteSchema: (client: any, dbUrl: string, forceDialect?: 'sqlite') => Promise<string[]>;
  hashPassword: (plain: string) => string | Promise<string>;
  /** Подменить клиента базы: server.ts обновляет свою переменную и вызывает setPrisma() */
  replaceClient: (client: any) => void;
}

export function registerSystemRoutes(app: Express, deps: SystemDeps): void {
  const {
    appVersion, appDataPath, loadAppConfig, resolveLocalDbPath,
    ensureSchemaColumns, syncRemoteSchema,
  } = deps;

  app.use(['/api/db', '/api/admin/sync-schema'], requireOwnerMiddleware);
  registerConnection(app, () => loadAppConfig().database_url);

  // Готовность сервера: порт начинает слушать только после инициализации БД,
  // так что успешный ответ = приложение полностью готово (для стартовой заставки)
  // Готовность сервера и его версия: сервер Flux обновляют отдельно, и
  // программа должна сама заметить, что он старее её (см. server/presence.ts)
  app.get('/api/health', async (req: Request, res: Response) => {
    const databaseMode = loadAppConfig().current_db_type;
    const dialect = getDialect();
    try {
      // Время одного запроса к базе отдельно от дороги до сервера: индикатор
      // связи в трее отличает «медленная сеть» от «медленная база»
      const started = performance.now();
      const needsSetup = await getPrisma().user.count() === 0;
      const dbMs = Math.round((performance.now() - started) * 10) / 10;
      res.setHeader('Cache-Control', 'no-store');
      // S11: секрет смены базы (instance) и адрес общей базы — только окну на этой же машине;
      // по сети /api/health их не отдаёт. Полностью секрет закроет только передача оболочке
      // без HTTP (см. заметки SEC): локальная программа по-прежнему может спросить с 127.0.0.1
      const fetchSite = req.headers?.['sec-fetch-site'];
      const local = isLoopbackAddress(String(req.socket?.remoteAddress || '')) && (!fetchSite || fetchSite === 'same-origin' || fetchSite === 'none');
      const instance = local ? process.env.LKIN_SETTINGS_ID : undefined;
      // V2: адрес общей базы может прийти из DATABASE_URL, а в config быть пустым или кривым —
      // это не повод отвечать «база недоступна»: просто не показываем адрес
      let loginTarget: string | undefined;
      if (instance && dialect === 'mysql') {
        try { const u = new URL(String(loadAppConfig().database_url || process.env.DATABASE_URL || '')); loginTarget = u.host + u.pathname; } catch { loginTarget = undefined; }
      }
      res.json({ ok: true, loginTarget, instance, recovery: process.env.LKIN_DB_RECOVERY === '1', uptime: Math.round(process.uptime()), version: appVersion, needsSetup, databaseMode, dialect, dbMs });
    } catch (_) { res.status(503).json({ ok: false, version: appVersion, needsSetup: null, databaseMode, dialect, error: 'База временно недоступна' }); }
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
          await prisma.$queryRawUnsafe('SELECT origin, externalId FROM Project LIMIT 0');
          await prisma.$queryRawUnsafe('SELECT id FROM ChatTopic LIMIT 0');
          await prisma.$queryRawUnsafe('SELECT id FROM TagHistory LIMIT 0');
          return res.json({mode:'REMOTE',applied:[],message:'Основные таблицы MySQL доступны. Изменения не вносились.'});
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
      return res.status(500).json({ error: e.message });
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
