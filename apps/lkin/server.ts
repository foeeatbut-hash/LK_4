import { setSecretDataDir } from './server/mail/secret.js';
import { buildDatabaseClient } from './server/databaseClient.js';
import { classifyDbError } from './server/dbError.js';
import { withDbLock } from './server/dbLock.js';
import { withDbRetry } from './server/dbRetry.js';
import { createMysqlRuntime, databaseGate } from './server/mysqlStartup.js';
import { createLiveRelay } from './server/liveRelay.js';
import { emitProjectEvent, setProjectRelay } from './server/projectEvents.js';
import { appDataDir } from './server/dataDir.js';
import 'express-async-errors';
import { ensureUserProfileSchema } from './server/userProfileSchema.js';
import { withVersionBump } from './server/versionBump.js';
import { prepareChangeFeed, runWithActor, withChangeFeed } from './server/changeFeed.js';
import { journalRequest, traceRequest, traceDatabase, traceSockets, recordServerError } from './server/diagnostics.js';
import express, { Request, Response } from 'express';
import path from 'path';
import { PrismaClient } from '@prisma/client-sqlite';
import { parseEquipmentExcel, parseEquipmentXML } from './server/equipmentParser.js';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { onDatabaseSwapped, runDatabaseReady, sendError, setPrisma, setNotifier, setBroadcaster, setUserPush, upsertSetting, setSessionForget } from './server/context.js';
import { setDialect, getDialect, dialectOf, ensureTables as ensureDbTables } from './server/ddl.js';
import { readAppVersion } from './server/presence.js';
import { registerSockets } from './server/sockets.js';
import { registerLimitRoutes } from './server/limits.js';
import { registerJournalRoutes } from './server/moduleJournal.js';
import { MODULE_ROOT_KEY_HEX } from './server/moduleStore.js';
import { registerFeedbackRoutes } from './server/routes/feedback.js';
import { registerPolicyRoutes } from './server/routes/policy.js';
import { registerServiceRoutes } from './server/service/routes.js';
import { registerServiceStorageRoutes } from './server/routes/serviceStorage.js';
import { attachE3BridgeHub } from './server/e3bridge/hub.js';
import { registerE3BridgeRoutes } from './server/e3bridge/routes.js';
import { createPortalClient } from './server/portal/client.js';
import { registerPortalRoutes } from './server/portal/routes.js';
import { resolvePortalPermissions } from './server/portal/permissions.js';

import { createPortalEventDispatcher } from './server/portal/events.js';
import { createPortalProjectHandler } from './server/portalProjects.js';
import { createCatalogSnapshotManager, registerCatalogSnapshotRoutes } from './server/catalogSnapshot.js';
import { cleanOrphanChatFiles } from './server/services/chatFiles.js';
import { registerFileChunkRoutes } from './server/routes/fileChunks.js';
import { registerArchiveRoutes } from './server/routes/archives.js';
import { registerOfficeFileRoutes } from './server/routes/officeFiles.js';
import { registerOfficeConvertRoutes } from './server/routes/officeConvert.js';
import { registerOfficeVersionRoutes } from './server/routes/officeVersions.js';
import { registerOfficeRevisionRoutes } from './server/routes/officeRevisions.js';
import { ensureOfficeRevisionTable, isIssuedOfficeFile, immutableOfficeFileError, reportOfficeRevisionDuplicates } from './server/officeRevisions.js';
import { registerOfficeEnglishRoutes } from './server/routes/officeEnglish.js';
import { registerProjectDataRoutes } from './server/routes/projectData.js';
import { ensureDiskProject } from './server/systemFolders.js';
import { canWriteFile, FILE_NOT_FOUND } from './server/fileAccess.js';
import { projectWriteRefusal } from './server/fileWriteGuard.js';
import { registerActionLog } from './server/actionLog.js';
import { opReceiptMiddleware, startOpReceiptCleanup } from './server/opReceipt.js';
import { officeHub } from './server/officeRooms.js';
import { registerEquipmentRoutes } from './server/routes/equipment.js';
import { registerProjectTagRoutes } from './server/routes/projectTags.js';
import { registerBlankRoutes } from './server/routes/blanks.js';
import { setupTemplatePlaces } from './server/blank/place.js';
import { registerDiskOfficeRoutes } from './server/diskOffice/routes.js';
import { startDiskOffice } from './server/diskOffice/store.js';
import { ensureRemoteSchema } from './server/schema-sync.js';
import { preparePostgresSchema } from './server/postgresSchema.js';
import { ensureSchemaColumns as ensureLocalSchema } from './server/localSchema.js';
import { registerNoteRoutes } from './server/routes/notes.js';
import { registerChatRoutes } from './server/routes/chat.js';
import { registerDictionaryRoutes } from './server/routes/dictionaries.js';
import { registerTagRoutes } from './server/routes/tags.js';
import { registerTagPassportRoutes } from './server/routes/tagPassport.js';
import { registerTagProcurementRoutes } from './server/routes/tagProcurement.js';
import { registerProjectRoutes } from './server/routes/projects.js';
import { registerNotificationRoutes } from './server/routes/notifications.js';
import { registerEquipmentCatalogRoutes } from './server/routes/equipmentCatalog.js';
import { registerEquipmentCoreRoutes } from './server/routes/equipmentCore.js';
import { registerEquipmentXmlSourceRoutes } from './server/routes/equipmentXmlSources.js';
import { registerEquipmentDocumentBindingRoutes } from './server/routes/equipmentDocumentBindings.js';
import { registerEquipmentSourceImportRoutes } from './server/routes/equipmentSourceImport.js';
import { registerTableTemplateRoutes } from './server/routes/tableTemplates.js';
import { registerCatalogRoutes } from './server/routes/catalog.js';
import { registerProductRoutes } from './server/routes/products.js';
import { registerE3AttributeRoutes } from './server/routes/e3Attributes.js';
import { registerE3SolutionRoutes } from './server/routes/e3Solutions.js';
import { registerE3AttributeUploadRoutes } from './server/routes/e3AttributeUpload.js';
import { registerE3ExportRoutes } from './server/routes/e3Exports.js';
import { permAllowsAt, userMayAt } from './server/featurePermissions.js';
import { registerBuilderRoutes } from './server/routes/builder.js';
import { registerTaggingRoutes } from './server/routes/tagging.js';
import { registerTaggingExtraRoutes } from './server/routes/taggingExtra.js';
import { registerTaggingItemRoutes } from './server/routes/taggingItems.js';
import { registerTaggingMigrationRoutes } from './server/routes/taggingMigrations.js';
import { seedTaggingDemoOnce } from './server/taggingSeed.js';
import { registerEquipmentViewRoutes } from './server/routes/equipmentViews.js';
import { registerImportJobRoutes } from './server/routes/importJobs.js';
import { startImportJobs } from './server/importJobs.js';
import { registerEquipmentEditRoutes } from './server/routes/equipmentEdit.js';
import { registerOpenRecordRoutes } from './server/routes/openRecords.js';
import { registerRecordOriginRoutes } from './server/routes/recordOrigin.js';
import { registerVdrRoutes } from './server/routes/vdr.js';
import { registerDocflowRoutes } from './server/routes/docflow.js';
import { registerEquipmentClassRoutes } from './server/routes/equipmentClasses.js';
import { registerDocflowKitRoutes } from './server/routes/docflowKits.js';
import { registerDocflowCreateFileRoutes } from './server/routes/docflowCreateFiles.js';
import { registerDocflowLinkRoutes } from './server/routes/docflowLinks.js';
import { registerDocflowIssueRoutes } from './server/routes/docflowIssue.js';
import { registerLogRoutes } from './server/routes/logs.js';
import { registerSettingsRoutes } from './server/routes/settings.js';
import { registerEntityIdMigrationRoutes } from './server/routes/entityIdMigration.js';
import { registerImportDictRoutes } from './server/routes/importDict.js';
import { registerEquipmentDraftRoutes } from './server/routes/equipmentDraft.js';
import { registerExplorerRoutes } from './server/routes/explorer.js';
import { registerExplorerRpcRoutes } from './server/routes/explorerRpc.js';
import { registerDiskRoutes } from './server/disk/routes.js';
import { setDiskEmitter } from './server/disk/watch.js';
import { isLocalRequest } from './server/disk/guard.js';
import { warmUpPlaces } from './server/disk/places.js';
import { registerExplorerUploadRoutes } from './server/routes/explorerUpload.js';
import { registerExplorerDownloadRoutes } from './server/routes/explorerDownload.js';
import { registerExplorerSettingsRoutes } from './server/routes/explorerSettings.js';
import { ensureAllProjectFolders, purgeExpiredTrash } from './server/projectFolders.js';
import { registerModuleAttachRoutes } from './server/routes/moduleAttach.js';
import { registerProjectFolderBindingRoutes } from './server/routes/projectFolderBindings.js';
import { registerFileSharingRoutes } from './server/routes/fileSharing.js';
import { registerDesktopRoutes } from './server/routes/desktop.js';
import { registerShellStateRoutes } from './server/routes/shellState.js';
import { registerMailRoutes } from './server/routes/mail.js';
import { registerMailSharedRoutes } from './server/routes/mailShared.js';
import { registerMailComposeRoutes, signatureFile } from './server/routes/mailCompose.js';
import { registerMailLinkRoutes } from './server/routes/mailLink.js';
import { stopAll as stopMailWatch, watchAll as watchAllMail } from './server/mail/idle.js';
import { resetUndo } from './server/explorerUndo.js';
import { registerInsightRoutes } from './server/routes/insight.js';
import { registerGuideRoutes } from './server/routes/guide.js';
import { registerTranslateRoutes } from './server/routes/translate.js';
import { registerCalendarRoutes } from './server/routes/calendar.js';
import { registerMemberRoutes } from './server/routes/members.js';
import { registerDepartmentRoutes } from './server/routes/departments.js';
import { registerEquipmentUndoRoutes } from './server/routes/equipmentUndo.js';
import { registerTagPolicyRoutes } from './server/routes/tagPolicy.js';
import { registerUserRoutes, seedRoles, backfillNameParts } from './server/routes/users.js';
import { positionPermissions } from './server/positionPermissions.js';
import { extraPositionCodes, mergePositionPermissions, primaryPositionCode } from './shared/positions.js';
import { registerSystemRoutes } from './server/routes/system.js';
import { registerReleaseRoutes } from './server/routes/releases.js';
import { schemaInDb } from './server/release/schema.js';
import { SCHEMA_VERSION } from './server/schemaVersion.js';
import { registerAuthRoutes } from './server/routes/auth.js';
import { hashPassword, isLegacyPassword, verifyPassword } from './server/passwords.js';
import { readFirstAdmins, seedFirstAdmins } from './server/firstAdmins.js';
import { initBackups } from './server/backup.js';
import { assertHealthySqlite } from './server/sqliteSafety.js';
import { bootstrapLocalDatabase, createEmptyLocalDatabase } from './server/databaseBootstrap.js';
import { requiresOwner, requiresAdministrator, isPrivilegedUser, administratorPermission } from './server/accessPolicy.js';
import { createAuthSessions, mustChangePasswordFirst, PASSWORD_CHANGE_REQUIRED, registerSessionRoutes } from './server/authSessions.js';
import { registerOwnerRoutes } from './server/routes/owner.js';
import { registerTestProfileRoutes, seedTestProfiles, testProfilesEnabled, isTestProfileSymbol } from './server/testProfiles.js';
import { registerProjectEntityGuard } from './server/projectEntityAccess.js';
import { protectSessionSockets } from './server/sessionSockets.js';
import { authTokenFromRequest, createCookieAuth } from './server/authCookies.js';
import { gateVerdict, DENY_BY_DEFAULT_ERROR } from './server/permRoutes.js';
import { describeApiError, isClientAbort } from './server/apiErrors.js';
import { createTrustedTime, registerTimeAnchorRoutes } from './server/trustedTime.js';
import { corsMiddleware, socketAllowRequest, blockPrivateBuildFiles, earlyBodyGate, staticUploadOptions, pwaStaticOptions, PWA_APP_CSP, chatFileGate, setLinkSecret, hashLegacyPasswords, listenHost, dropRevokedSockets, distDirectory, spaFallbackAllowed } from './server/security.js';

// ── Пароли: хеширование (scrypt) с обратной совместимостью ────────────────────
// Разбор даты и ФИО переехал в server/routes/users.ts вместе с профилями

// Папка данных сервера — переменная LKIN_DATA_DIR, по умолчанию apps/lkin/data (server/dataDir.ts)
const ventAppDataPath = appDataDir();
try { fs.mkdirSync(ventAppDataPath, { recursive: true }); } catch (_) { /* ошибка видна ниже, в журнале запуска */ }
setSecretDataDir(ventAppDataPath);
const logFilePath = path.join(ventAppDataPath, 'backend-init.log');

function logInit(message: string) {
  const timestamp = new Date().toISOString();
  const msg = `[${timestamp}] ${message}\n`;
  console.log(message);
  try {
    fs.appendFileSync(logFilePath, msg, 'utf-8');
  } catch (err) {
    console.error('Failed to write to local log file:', err);
  }
}

// Необработанный отказ промиса не должен ронять сервер у всех пользователей
// (Node с 15-й версии завершает процесс): пишем в журнал запуска и в
// диагностику и продолжаем работу
process.on('unhandledRejection', (reason: any) => {
  try { logInit(`[unhandledRejection] ${reason?.stack || reason?.message || String(reason)}`); } catch (_) { /* журнал недоступен */ }
  try { recordServerError('unhandledRejection', reason); } catch (_) { /* диагностика не обязательна */ }
});

// 1. Создаем изолированную функцию логирования старта бэкенда и пишем все чихи
logInit('«[1] Логирование запущено»');
logInit(`«[2] NODE_ENV = ${process.env.NODE_ENV}, platform = ${process.platform}, данные: ${ventAppDataPath}»`);

const dbPath = path.join(ventAppDataPath, 'database.sqlite');
logInit(`«[3] Путь к БД определен как ${dbPath}»`);

// Ensure the directory exists and write log point 4
try {
  if (!fs.existsSync(ventAppDataPath)) {
    fs.mkdirSync(ventAppDataPath, { recursive: true });
    logInit(`«[4] Директория проверена/создана: ${ventAppDataPath} (успешно создана с нуля)»`);
  } else {
    logInit(`«[4] Директория проверена/создана: ${ventAppDataPath} (уже существовала)»`);
  }
} catch (err: any) {
  logInit(`[Error] «Ошибка при проверке/создании директории ${ventAppDataPath}: ${err.message}»`);
}

// Keep userDataPath referencing ventAppDataPath for general safety and log/chat_files locations
let userDataPath = ventAppDataPath;


type StartupDatabaseFailure = { code: 'LOCAL_DATABASE_UNAVAILABLE' | 'REMOTE_DATABASE_UNAVAILABLE'; message: string };
let startupDatabaseFailure: StartupDatabaseFailure | null = null;
let startupDatabaseReady: Promise<void> = Promise.resolve();
const freshLocalDatabasePaths = new Set<string>();

function ensureSQLiteDatabaseExists(targetPath: string): boolean {
  try {
    const created = createEmptyLocalDatabase(targetPath);
    if (created) {
      freshLocalDatabasePaths.add(path.resolve(targetPath));
      logInit('[SQLite Bootstrap] Создана новая пустая база; таблицы будут созданы из схемы Flux.');
    }
    return true;
  } catch (err: any) {
    logInit(`[SQLite Bootstrap Error] Не удалось создать пустой SQLite-файл: ${err.message}`);
    return false;
  }
}

// Prisma 7: рантайм-клиент больше не читает DATABASE_URL из окружения,
// подключение задается только через driver adapter.
function buildSqliteAdapter(dbUrl: string) {
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  // better-sqlite3 не понимает query-параметры в URL (?connection_limit=...) — отрезаем их
  const cleanUrl = dbUrl.split('?')[0];
  return new PrismaBetterSqlite3({ url: cleanUrl, timeout: 15000 });
}

// Существующая база никогда не заменяется автоматически при ошибке чтения.
function ensureHealthyLocalDb(dbPath: string, schemaReady = false) {
  if (!fs.existsSync(dbPath) && !ensureSQLiteDatabaseExists(dbPath)) {
    throw new Error('Не удалось создать новую локальную базу SQLite. Проверьте доступ к выбранной папке.');
  }
  if (freshLocalDatabasePaths.has(path.resolve(dbPath)) && !schemaReady) {
    return;
  }
  if (schemaReady) freshLocalDatabasePaths.delete(path.resolve(dbPath));
  assertHealthySqlite(dbPath);
  logInit('[DB Health] Проверка целостности локальной базы пройдена успешно.');
  ensureSchemaColumns(dbPath);
}

// Догоняющая миграция для существующих баз: добавляем недостающие колонки,
// появившиеся в новых версиях приложения (db push в продакшене не выполняется)
function ensureSchemaColumns(dbPath: string) {
  ensureLocalSchema(dbPath, logInit);
}

// Находит файл схемы Prisma для активного движка общей базы (для автомиграции).
function findRemoteSchemaFile(dialect: 'postgresql' | 'sqlite'): string {
  const file = dialect === 'sqlite' ? 'schema.prisma' : 'schema.postgresql.prisma';
  const candidates = [
    path.join(process.cwd(), 'prisma', file),
    path.join(__dirname, 'prisma', file),
    path.join(__dirname, '..', 'prisma', file),
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (_) {}
  }
  return '';
}

// Приводит базу к схеме программы. Безопасно (только добавляет недостающее).
// Возвращает список выполненных изменений (пусто = база уже актуальна).
// Работает и для общей базы PostgreSQL, и для локальной SQLite:
// база пользователя, созданная старой версией, догоняет схему сама.
async function syncRemoteSchema(client: any, dbUrl: string, forceDialect?: 'sqlite'): Promise<string[]> {
  try {
    const dialect: 'postgresql' | 'sqlite' = forceDialect || 'postgresql';
    const schemaFile = findRemoteSchemaFile(dialect);
    if (!schemaFile) {
      logInit('[Schema Sync] Файл схемы не найден — автомиграция общей базы пропущена.');
      await prepareChangeFeed(client, logInit);
      return [];
    }
    const schemaText = fs.readFileSync(schemaFile, 'utf-8');
    const applied = await ensureRemoteSchema(client, dialect, schemaText, logInit);
    // Таблица журнала изменений теперь есть (или её нет — тогда журнал выключается с записью в лог)
    await prepareChangeFeed(client, logInit);
    return applied;
  } catch (err: any) {
    logInit(`[Schema Sync] Автомиграция общей базы не выполнена: ${err.message}`);
    return [];
  }
}

// Клиент базы отдаётся с ростом версии записей (server/versionBump.ts: один
// слой на все пути записи, в том числе внутри транзакций), с журналом изменений
// (server/changeFeed.ts: строка пишется в той же транзакции, что и запись) и под
// наблюдением: операции связываются с запросом, который их вызвал. Журнал стоит
// снаружи всех слоёв — ему нужна метка keepVersion и он один раз направляет
// одиночную запись в транзакцию; наблюдение не меняет ни результата, ни ошибки.
// Все клиенты сервера (запуск и переключение базы) получаются здесь — второго
// места, где версия не росла бы, а журнал не писался, нет
function createPrismaClient(dbType: string, dbUrl: string) {
  return withChangeFeed(buildPrismaClient(dbType, dbUrl), (inner) => traceDatabase(withVersionBump(withDbRetry(inner))));
}

function buildPrismaClient(dbType: string, dbUrl: string) {
  return buildDatabaseClient(dbType, dbUrl, {
    load: require, sqliteAdapter: buildSqliteAdapter, selectDialect: setDialect,
  });
}

interface AppConfig {
  current_db_type: 'LOCAL' | 'REMOTE';
  database_url: string;
  local_db_path?: string;  // Файл SQLite (пусто = database.sqlite в папке данных)
}

/**
 * Выбор базы — только переменными окружения, один раз при запуске:
 *   LKIN_DB=sqlite (по умолчанию) — файл SQLite: LKIN_SQLITE_PATH или
 *     database.sqlite в папке данных;
 *   LKIN_DB=mysql — общая MySQL/MariaDB: DATABASE_URL либо адрес, введённый в окне
 *     входа и сохранённый на этом компьютере;
 *   LKIN_DB=postgres — общий PostgreSQL по DATABASE_URL
 *     (postgresql://ПОЛЬЗОВАТЕЛЬ:ПАРОЛЬ@СЕРВЕР:5432/БАЗА, своя схема — ?schema=ИМЯ).
 * Без LKIN_DB движок определяется по DATABASE_URL: postgresql://… — PostgreSQL.
 */
function readDatabaseEnv(): AppConfig {
  const kind = String(process.env.LKIN_DB || '').trim().toLowerCase();
  // LKIN_DATABASE_URL — имя из общего файла настроек сервера (deploy/env.example), где рядом лежит адрес кабинета
  const url = String(process.env.DATABASE_URL || process.env.LKIN_DATABASE_URL || '').trim();
  const mysql = kind ? ['mysql','mariadb'].includes(kind) : /^(mysql|mariadb):/i.test(url);
  if (mysql) {
    // Адреса может не быть: человек введёт его в окне входа (server/mysqlStartup.ts)
    if (url && !/^(mysql|mariadb):/i.test(url)) throw new Error('В DATABASE_URL не адрес MySQL (mysql://…).');
    return { current_db_type: 'REMOTE', database_url: url, local_db_path: '' };
  }
  const postgres = kind ? ['postgres', 'postgresql', 'pg'].includes(kind) : /^postgres(ql)?:\/\//i.test(url);
  if (kind && !postgres && kind !== 'sqlite') {
    logInit(`[Startup DB] Неизвестное значение LKIN_DB="${kind}" (нужно sqlite или postgres) — выбрана SQLite.`);
  }
  if (postgres) return { current_db_type: 'REMOTE', database_url: url, local_db_path: '' };
  return { current_db_type: 'LOCAL', database_url: '', local_db_path: String(process.env.LKIN_SQLITE_PATH || '').trim() };
}

const databaseEnv = readDatabaseEnv();
function loadAppConfig(): AppConfig { return databaseEnv; }

// Фактический путь к локальной базе: из LKIN_SQLITE_PATH или стандартный в папке данных
function resolveLocalDbPath(config: AppConfig): string {
  const custom = String(config.local_db_path || '').trim();
  if (custom) {
    return path.resolve(custom);
  }
  return path.join(ventAppDataPath, 'database.sqlite');
}

const appConfig = loadAppConfig();
let startupDbUrl = '';

if (appConfig.current_db_type === 'LOCAL') {
  const dbPath = resolveLocalDbPath(appConfig);
  logInit(`[Startup DB] Активный путь локальной базы: ${dbPath}${appConfig.local_db_path ? ' (пользовательский)' : ' (стандартный)'}`);

  // 1. Проверяем, существует ли папка базы, и создаем ее перед PrismaClient
  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  startupDbUrl = `file:${dbPath}?connection_limit=1&busy_timeout=15000`;

  // Новый файл будет инициализирован схемой ниже. Любой существующий файл
  // проходит проверку и сохраняется при отказе.
  try { ensureHealthyLocalDb(dbPath); }
  catch (error: any) {
    startupDatabaseFailure = { code: 'LOCAL_DATABASE_UNAVAILABLE', message: 'Локальная база недоступна. Исходный файл и журналы SQLite сохранены.' };
    logInit(`[SQLite Startup Refusal] ${error?.message || 'Проверка локальной базы не пройдена.'}`);
  }
} else {
  startupDbUrl = appConfig.database_url;
}

// 2. Принудительно переписываем DATABASE_URL
const mysqlMode = appConfig.current_db_type === 'REMOTE' && (!startupDbUrl || dialectOf('REMOTE', startupDbUrl) === 'mysql');
if (mysqlMode) { delete process.env.DATABASE_URL; delete process.env.LKIN_DATABASE_URL; setDialect('mysql'); }
else process.env.DATABASE_URL = startupDbUrl;
logInit(`[Startup DB] Выбран тип базы: ${appConfig.current_db_type}`);

// 3. Создание клиента без shell-команд или неявной потери данных.
let prisma: any = null;
let isPrismaAvailable = false;

// MySQL открывает и держит server/mysqlStartup.ts: на ходу, без перезапуска сервера
const databaseRuntime = mysqlMode ? createMysqlRuntime({
  driver: () => require('mariadb'), dataDir: ventAppDataPath, envUrl: startupDbUrl, log: logInit,
  build: (url) => createPrismaClient('REMOTE', url),
  prepared: (client) => finishDatabasePreparation(client),
  adopt: (client, url) => {
    prisma = client; isPrismaAvailable = true; appConfig.database_url = url;
    useSessionDatabase(url);
    setPrisma(client);
    // Вошедшие остались в прежней базе: их окна вернутся на экран входа
    io.local.disconnectSockets(true); stopMailWatch(); resetUndo();
  },
}) : null;

if (databaseRuntime) setPrisma(null);
else if (startupDatabaseFailure) {
  setPrisma(null);
  logInit('[Prisma Client Init] Клиент не создан: локальная база отказала при проверке.');
} else try {
  logInit(`[Prisma Client Init] Creating PrismaClient instance for mode: ${appConfig.current_db_type}`);
  prisma = createPrismaClient(appConfig.current_db_type, startupDbUrl);
  setPrisma(prisma);
  isPrismaAvailable = true;
  logInit(`[Prisma Client Init] PrismaClient instance constructed successfully.`);
} catch (initErr: any) {
  logInit(`[Prisma Client Init Exception] Critical error constructing PrismaClient: ${initErr.message}\nStack: ${initErr.stack}`);
  try {
    const errorLogPath = path.join(ventAppDataPath, 'database-critical-init-error.log');
    fs.appendFileSync(
      errorLogPath,
      `[${new Date().toISOString()}] CRITICAL CLIENT CONSTRUCTION ERROR:\n${initErr.message || initErr}\nStack:\n${initErr.stack}\n`,
      'utf-8'
    );
  } catch (fsErr) {}
  
  startupDatabaseFailure = {
    code: appConfig.current_db_type === 'LOCAL' ? 'LOCAL_DATABASE_UNAVAILABLE' : 'REMOTE_DATABASE_UNAVAILABLE',
    message: appConfig.current_db_type === 'LOCAL'
      ? 'Локальную базу не удалось открыть. Исходные файлы SQLite сохранены.'
      : 'Не удалось подключиться к общей базе данных.',
  };
  prisma = null;
  setPrisma(null);
  isPrismaAvailable = false;

}

/** Общий конец подготовки любой базы: старые пароли и повторы, оставшиеся от прежних версий */
async function finishDatabasePreparation(client: any): Promise<void> {
  await prepareChangeFeed(client, logInit);
  // Повторы номеров ревизий Office мешают уникальному ключу: только чтение и строка в журнал
  await reportOfficeRevisionDuplicates(client, logInit);
  try { const n = await hashLegacyPasswords(client, hashPassword, isLegacyPassword); if (n) logInit(`[Security] Открытых паролей переведено в хеш: ${n}`); } catch (e: any) { logInit(`[Security] Перевод открытых паролей не выполнен: ${e?.message}`); }
  try {
    const first = process.env.LKIN_PORTABLE === '1' ? readFirstAdmins(process.env.LKIN_RELEASES_DIR) : null;
    const added = first ? await seedFirstAdmins(client, first) : [];
    if (added.length) logInit(`[Setup] Заведены администраторы: ${added.join(', ')}`);
  } catch (e: any) { logInit(`[Setup] Готовые администраторы не заведены: ${e?.message || e}`); }
  if (await client.user.count() === 0) logInit('[Setup] Пустая база: откройте программу в браузере и создайте владельца.');
}

// Auto-seed user and structure if database is empty - securely wrapped to avoid startup crashes
startupDatabaseReady = (async () => {
  if (databaseRuntime) return;
  if (!prisma || !isPrismaAvailable) {
    logInit('[Startup DB Feed Skip] Prisma is not constructed; skipping auto-seed check.');
    return;
  }
  try {
    logInit('[Startup DB Connection Check] Executing test connection with $connect()...');
    await prisma.$connect();
    logInit('[Startup DB Connection Check] Successful connection established.');

    if (appConfig.current_db_type === 'LOCAL') {
      try {
        logInit('[Startup DB Config] Optimizing dynamic SQLite engine WAL journaling mode...');
        await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL;');
        await prisma.$queryRawUnsafe('PRAGMA synchronous=NORMAL;');
        logInit('[Startup DB Config] Local pragmas configured successfully.');
      } catch (pragmaErr: any) {
        logInit(`[Startup DB Config Warning] Skipping SQLite tuning pragmas: ${pragmaErr.message}`);
      }
    }
    
    // До первых запросов приводим схему базы к версии программы.
    // Для нового локального файла создаём пустую структуру из схемы; для
    // существующего сначала проверяем целостность и сохраняем его данные.
    if (appConfig.current_db_type === 'REMOTE') {
      logInit('[Schema Sync] Проверка схемы общей базы при старте...');
      await preparePostgresSchema(prisma, startupDbUrl);
      await syncRemoteSchema(prisma, startupDbUrl);
    } else {
      logInit('[Schema Sync] Проверка схемы локальной базы при старте...');
      const dbPath = resolveLocalDbPath(appConfig);
      const schemaPath = findRemoteSchemaFile('sqlite');
      if (!schemaPath) throw new Error('Файл локальной схемы Prisma не найден.');
      const result = await bootstrapLocalDatabase(
        dbPath,
        prisma,
        fs.readFileSync(schemaPath, 'utf8'),
        logInit,
        { alreadyCreatedEmpty: freshLocalDatabasePaths.has(path.resolve(dbPath)) },
      );
      freshLocalDatabasePaths.delete(path.resolve(dbPath));
      const applied = result.applied;
      if (applied.length) logInit(`[Schema Sync] Локальная база дополнена: ${applied.join('; ')}`);
    }
    await finishDatabasePreparation(prisma);
  } catch (err: any) {
    startupDatabaseFailure = {
      code: appConfig.current_db_type === 'LOCAL' ? 'LOCAL_DATABASE_UNAVAILABLE' : 'REMOTE_DATABASE_UNAVAILABLE',
      message: appConfig.current_db_type === 'LOCAL'
        ? 'Не удалось подготовить локальную базу. Исходные файлы SQLite сохранены.'
        : 'Не удалось подключиться к общей базе данных.',
    };
    logInit(`[Startup DB Seed Exception] Verifying / Seeding skipped or threw exception: ${err.message}\nStack: ${err.stack}`);
    try { await prisma?.$disconnect(); } catch (_) {}
    prisma = null;
    isPrismaAvailable = false;
    setPrisma(null);
  }
})();

// ── Авторизация API: подписанные токены сессии ─────────────────────────────
// Без токена API доступно любому в сети — для сервера компании это недопустимо.
// Токен выдаётся при входе (POST /api/login), подписывается секретом сервера
// (HMAC-SHA256) и проверяется на каждом запросе. На сервере компании секрет
// хранится в папке данных — токены переживают перезапуск, таблиц в БД не требуется.
const AUTH_SECRET_FILE = path.join(userDataPath, 'auth-secret');
let authSecret = '';
try {
  // Рабочее место (ЗАПУСК.cmd, позже переносная папка): секрет только в памяти. Папку
  // программы копируют на другие компьютеры, и ключ сеансов не должен уезжать с ней;
  // после перезапуска человек входит заново — так и задумано
  if (process.env.LKIN_SETTINGS_ID) authSecret = crypto.randomBytes(48).toString('hex');
  else if (fs.existsSync(AUTH_SECRET_FILE)) authSecret = fs.readFileSync(AUTH_SECRET_FILE, 'utf-8').trim();
  if (!authSecret) {
    // Пустой файл секрета заменяется молча только на первом запуске; если файл
    // был, это стоит строки в журнале: все выданные токены перестают действовать
    if (fs.existsSync(AUTH_SECRET_FILE)) logInit('[Security] Файл секрета входа пуст и создан заново: прежние сессии недействительны.');
    authSecret = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(AUTH_SECRET_FILE, authSecret, { encoding: 'utf-8', mode: 0o600 });
  }
} catch (e) {
  // Файл недоступен (readonly-диск): секрет на время процесса — токены
  // перестанут действовать после перезапуска, но авторизация работает
  logInit(`[Security] Файл секрета входа недоступен (${(e as any)?.message}): секрет временный, сессии не переживут перезапуск.`);
  authSecret = crypto.randomBytes(48).toString('hex');
}
// Сессия действует только в той базе, где выдана: тот же номер человека в другой базе — другой человек
let sessionSecret = authSecret;
function useSessionDatabase(url: string) {
  const target = new URL(url);
  sessionSecret = crypto.createHmac('sha256', authSecret).update(JSON.stringify([target.protocol, target.host, target.pathname])).digest('hex');
  setLinkSecret(sessionSecret); // им же подписываются ссылки на вложения
}
setLinkSecret(sessionSecret);

// Необработанные сбои вне запросов (таймеры, события сокетов, `void (async …)`):
// без обработчиков процесс падал без единой строки в журнале. Отказ промиса
// только пишем: сервер продолжает работу, как и раньше. После непойманного
// исключения состояние неизвестно — пишем и завершаемся (процесс поднимает
// оболочка или служба: scripts/lkin-start.cjs перезапускает его, S18).
// Отказ промиса пишет единственный обработчик выше — второй давал двойные строки (S18).
process.on('uncaughtException', (error) => {
  recordServerError('process.uncaughtException', error);
  logInit(`[PROCESS] uncaughtException: ${error?.stack || error}`);
  setTimeout(() => process.exit(1), 300).unref();
});

const APP_VERSION: string = readAppVersion(__dirname);
// Срок профиля в проверке сессии (и у сокетов) — по надёжному времени, как в шлюзе (S13); trustedNowSync объявлен ниже, вызывается позже
const authSessions = createAuthSessions({ get secret() { return sessionSecret; }, now: () => trustedNowSync() });
const issueAuthToken = authSessions.issue;
const verifyAuthToken = authSessions.verify;

// «Надёжное время» (срок профиля не обходится переводом часов) — server/trustedTime.ts.
// Якорь времени лежит в скрытом файле машины и в общей базе; часы клиента
// источником истины для общей базы не служат (см. модуль).
const trustedTime = createTrustedTime({
  prisma: () => prisma,
  dialect: () => getDialect(),
  upsertSetting,
  anchorFile: path.join(ventAppDataPath, 'time-anchor'),
  log: logInit,
});
const trustedNowSync = () => trustedTime.sync();
const trustedNowFull = () => trustedTime.full();

// Кэш профилей на 30 с — для getAuthUser (присутствие, сокеты-комнаты). К проверке
// сессии он не относится: authSessions.validate ходит в базу на каждый запрос
// намеренно, чтобы отзыв прав и выход действовали сразу и на соседних серверах.
const authUserCache = new Map<string, { user: any; at: number }>();
/** Забыть, что помнили о людях и правах, не рассылая ничего: сменилась база или права поменял сосед */
function forgetCachedAccess(userId?: string) {
  authUserCacheGeneration++;
  if (userId) authUserCache.delete(userId); else authUserCache.clear();
  rolePermCache.clear();
}
onDatabaseSwapped(() => forgetCachedAccess());
/** Сброс кэша сессии: снятое право должно действовать сразу, а не через полминуты. */
function invalidateAuthUser(userId?: string) {
  authUserCacheGeneration++;
  if (userId) authUserCache.delete(userId); else authUserCache.clear();
  /**
   * Права поменяли — окно обязано узнать об этом сейчас, а не при следующем
   * входе. Толчок несёт только «перечитай»: сами права окно спрашивает само
   * (`GET /api/me/bootstrap`), и присланному в событии верить не приходится.
   */
  if (userId) void dropRevokedSockets(io, userId, getAuthUser);
  try {
    if (userId) io.to(`user:${userId}`).emit('capabilities:changed', { at: Date.now() });
    else io.emit('capabilities:changed', { at: Date.now() });
  } catch (_) { /* сокета может не быть — окно перечитает при подключении */ }
}
setSessionForget(invalidateAuthUser);
let authUserCacheGeneration = 0;
const getAuthUser = async (userId: string) => {
  const hit = authUserCache.get(userId);
  if (hit && Date.now() - hit.at < 30000) return hit.user;
  await ensureUserProfileSchema(prisma);
  const generation = authUserCacheGeneration;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  // Не кэшируем «профиля нет» (создали секундой позже — и 30 с отказ), и не кладём
  // результат запроса, начатого до сброса кэша: он мог прочитать старую строку
  if (user && generation === authUserCacheGeneration) {
    authUserCache.set(userId, { user, at: Date.now() });
    // Кэш ограничен: сотрудников немного, но записи просроченных не копятся
    if (authUserCache.size > 2000) for (const [k, v] of authUserCache) if (Date.now() - v.at >= 30000) authUserCache.delete(k);
  }
  return user;
};

const app = express();
// HTTPS завершается на локальном прокси; заголовкам удалённых клиентов не доверяем.
// Прокси на другом адресе называется явно: FLUX_TRUST_PROXY="10.0.0.5,10.0.0.6"
// (список адресов или подсетей через запятую). Без этого req.ip за ним был бы
// адресом прокси, у всех клиентов один, и счёт попыток входа шёл бы на всех разом.
const rawTrustProxy = String(process.env.FLUX_TRUST_PROXY ?? process.env.TRUST_PROXY ?? '').trim();
const resolveTrustProxy = (raw: string): boolean | number | string | string[] => {
  if (!raw) return 'loopback';
  const low = raw.toLowerCase();
  if (low === 'false' || low === '0' || low === 'off') return false;
  if (low === 'true' || low === 'on') return 1;
  if (/^\d+$/.test(raw)) return Number(raw);
  if (low === 'loopback' || low === 'linklocal' || low === 'uniquelocal') return low;
  const list = raw.split(',').map(x => x.trim()).filter(Boolean);
  return list.length ? list : 'loopback';
};
app.set('trust proxy', resolveTrustProxy(rawTrustProxy));
// S9: прокси на другом адресе без FLUX_TRUST_PROXY — вход через cookie отказывает
// («вход с другого сайта»), а счёт попыток входа идёт на всех разом. Говорим об этом
// в журнале один раз, при первом таком запросе, вместо тихой поломки
let untrustedProxyWarned = false;
app.use((req: Request, _res: Response, next) => {
  if (!untrustedProxyWarned) {
    const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (forwarded && forwarded !== req.protocol) {
      untrustedProxyWarned = true;
      logInit(`[ПРОКСИ] Пришёл X-Forwarded-Proto: ${forwarded} от ${req.socket.remoteAddress}, но этот адрес не в FLUX_TRUST_PROXY. Если перед LKIN стоит прокси (nginx, Docker), задайте FLUX_TRUST_PROXY=<адрес прокси> и FLUX_COOKIE_SECURE=1 — см. .env.example`);
    }
  }
  next();
});
const cookieAuth = createCookieAuth(authSecret);
app.use(journalRequest);
app.use(cookieAuth.middleware);
app.use(traceRequest);
// Порт из окружения, но по умолчанию тот же: программа и её оболочка ждут
// именно 3000. Настройка нужна затем, чтобы поднять второй сервер на той же
// базе — так проверяется работа отдела, где у каждого свой встроенный сервер,
// а база одна на всех
const PORT = Number(process.env.LKIN_PORT || process.env.PORT) || 3000;

const httpServer = createServer(app);
// Кого пускать, решает то же правило, что и для HTTP (server/security.ts)
const io = new SocketIOServer(httpServer, { cors: { origin: true, methods: ['GET', 'POST', 'DELETE'] }, allowRequest: socketAllowRequest });

traceSockets(io);
// Socket.io пускает только вошедших и годных профилей (server/security.ts)
protectSessionSockets(io, authSessions);

/**
 * Кто скрыл своё присутствие.
 *
 * Список кэшируется: он спрашивается на каждом ударе сердца у каждого
 * сотрудника, а меняется, когда администратор трогает переключатель — то есть
 * почти никогда. Перечитывает его refreshHiddenOnline().
 */
let hiddenOnline: Set<string> = new Set();
export async function refreshHiddenOnline(): Promise<void> {
  try {
    const rows = await prisma.user.findMany({ where: { hideOnline: true }, select: { id: true } });
    hiddenOnline = new Set(rows.map((r: any) => String(r.id)));
  } catch (_) {
    // Колонки может не быть — база старее программы. Скрывать некого
    hiddenOnline = new Set();
  }
}

// События окон доходят и до соседних компьютеров: сервер у каждого свой, общая только база
const liveRelay = createLiveRelay({
  io, log: logInit,
  before: {
    // Права поменяли на другом компьютере: свои кэши тоже устарели
    'capabilities:changed': async (_payload, userId) => {
      forgetCachedAccess(userId || undefined);
      if (userId) await dropRevokedSockets(io, userId, getAuthUser);
    },
  },
  custom: {
    'tag:linked': (p) => emitProjectEvent(io, String(p?.projectId || ''), 'tag:linked', p),
    'tag:updated': (p) => emitProjectEvent(io, String(p?.projectId || ''), 'tag:updated', p),
    'equipment:conflict': (p) => emitProjectEvent(io, String(p?.projectId || ''), 'equipment:conflict', p),
    'portal:changed': (p) => portalEvents.showChanged(p),
  },
});
setProjectRelay(liveRelay.publish);

registerSockets(io, {
  getPrisma: () => prisma,
  getAuthUser,
  mayWriteFile,
  hiddenIds: () => hiddenOnline,
});

// Чужие сайты, большие тела без входа, файлы сборки — server/security.ts
const SERVICE_STORAGE_BODY_MAX = 20 * 1024 * 1024;
const standardBodyGate = earlyBodyGate(r => isAuthExempt(r), t => !!verifyAuthToken(t));
const serviceStorageBodyGate = earlyBodyGate(r => isAuthExempt(r), t => !!verifyAuthToken(t), SERVICE_STORAGE_BODY_MAX);
app.use(corsMiddleware, blockPrivateBuildFiles, (req, res, next) => {
  const route = req.path.toLowerCase().replace(/\/+$/, '');
  if (route === '/api/service/storage' || route.startsWith('/api/service/storage/')) {
    return serviceStorageBodyGate(req, res, next);
  }
  return standardBodyGate(req, res, next);
});
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use('/chat_files', chatFileGate(), express.static(path.join(userDataPath, 'chat_files'), staticUploadOptions));
// Картинки подписей: показываются в разделе; в отправленном письме они
// уходят вложением с Content-ID, потому что снаружи этот адрес недоступен
const mailSigGate: express.RequestHandler = async (req, res, next) => {
  const token = authTokenFromRequest(req);
  if (!token || !verifyAuthToken(token)) {
    return res.status(401).json({ error: 'Требуется вход в систему' });
  }
  try {
    const user = await authSessions.validate(token);
    if (!user || user.isActive === false) {
      return res.status(401).json({ error: await authSessions.explain(token) });
    }
    if (user.role !== 'OWNER' && user.validUntil && new Date(user.validUntil).getTime() < trustedNowSync()) {
      return res.status(401).json({ error: 'Срок действия профиля истек' });
    }
    return next();
  } catch {
    return res.status(401).json({ error: 'Требуется вход в систему' });
  }
};
// Картинку могли загрузить на другом компьютере: берём её из базы, прежде чем отдавать с диска
const mailSigFetch: express.RequestHandler = async (req, _res, next) => {
  const id = req.path.split('/')[1] || '';
  if (/^[0-9a-f-]{36}$/i.test(id)) await signatureFile(userDataPath, id).catch(() => '');
  next();
};
app.use('/mail_sig', mailSigGate, mailSigFetch, express.static(path.join(userDataPath, 'mail_sig'), staticUploadOptions));

// ── Проверка входа на каждом запросе к API ──────────────────────────────────
// Открыты только вход и проверка готовности. Настройка БД (/api/db/*) целиком
// принадлежит владельцу (requiresOwner + requireOwnerMiddleware в system.ts).
// ── Права по функциям ────────────────────────────────────────────────────────
// Право приходит от роли (общее для должности) и лично (надбавка или запрет);
// личное сильнее. Каталог функций живёт в src/lib/permissions.ts — здесь
// только сопоставление «маршрут → функция». Проверяем одной таблицей, а не в
// каждом обработчике: иначе новый эндпоинт легко забыть закрыть, и выданное
// право окажется украшением.
// Таблица «маршрут → право» живёт в server/permRoutes.ts (проверяется без сервера).

const rolePermCache = new Map<string, { raw: string | null; at: number }>();
/** Права одной должности строкой, как лежат в справочнике; кэш на 30 секунд */
async function rolePermissionsRaw(code: string): Promise<string | null> {
  const hit = rolePermCache.get(code);
  if (hit && Date.now() - hit.at < 30000) return hit.raw;
  let raw: string | null = null;
  try {
    const role = await prisma.role.findUnique({ where: { code } });
    raw = role?.permissions || null;
  } catch (_) { raw = null; }
  rolePermCache.set(code, { raw, at: Date.now() });
  return raw;
}
/** Права, которые сотруднику даёт набор его должностей: основная и дополнительные */
const positionPermissionsOf = (user: any): Promise<Record<string, any>> => positionPermissions(user, rolePermissionsRaw);
function invalidateRolePerms() {
  rolePermCache.clear();
  // У платформы свой кэш прав роли и своя версия политики: без этого снятое
  // право платформы продолжало бы действовать до перезапуска сервера
  try { io.emit('capabilities:changed', { at: Date.now() }); } catch (_) {}
}

async function effectivePermsOf(user: any): Promise<Record<string, any>> {
  let personal: Record<string, any> = {};
  try { personal = user.permissions ? JSON.parse(user.permissions) || {} : {}; } catch (_) {}
  const fromRole = await positionPermissionsOf(user);
  return { ...fromRole, ...personal };   // личное сильнее должностей
}

// S13: срок отдельного права — по надёжному времени, как срок профиля: перевод часов назад его не продлевает
const permAllows = (perms: Record<string, any>, feature: string): boolean => permAllowsAt(perms, feature, trustedNowSync());

// S1: права, посчитанные шлюзом для этого запроса (должности + личные), лежат на
// профиле сессии невидимым полем: userCan синхронный, а читать базу ему нельзя.
const EFFECTIVE_PERMS = Symbol('effectivePerms');
function rememberEffectivePerms(user: any, perms: Record<string, any>): void {
  try { Object.defineProperty(user, EFFECTIVE_PERMS, { value: perms, enumerable: false, configurable: true }); } catch (_) { /* профиль заморожен — userCan посчитает сам */ }
}
/**
 * Права должностей и личные без обращения к базе. Профиль, прошедший шлюз, несёт
 * готовый набор; иначе (сокет, фоновая задача) берётся кэш прав должностей, а
 * промах кэша дочитывается в фоне — до него действуют только личные права.
 */
function effectivePermsSync(user: any): Record<string, any> {
  if (user && user[EFFECTIVE_PERMS]) return user[EFFECTIVE_PERMS];
  let personal: Record<string, any> = {};
  try { personal = user?.permissions ? (typeof user.permissions === 'string' ? JSON.parse(user.permissions) : user.permissions) || {} : {}; } catch (_) {}
  const codes = [primaryPositionCode(user) ?? String(user?.role || ''), ...extraPositionCodes(user)].filter(Boolean);
  const raws: (string | null)[] = [];
  let complete = true;
  for (const code of codes) {
    const hit = rolePermCache.get(code);
    if (hit) raws.push(hit.raw);
    else { complete = false; void rolePermissionsRaw(code).catch(() => null); }
  }
  if (!complete || !raws.length) return { ...personal };
  const [primaryRaw, ...extraRaws] = raws;
  let fromRole: Record<string, any> = {};
  try { fromRole = extraRaws.length ? mergePositionPermissions(primaryRaw, extraRaws) : (primaryRaw ? JSON.parse(primaryRaw) || {} : {}); } catch (_) { fromRole = {}; }
  return { ...fromRole, ...personal };
}

/** Маршруты, закрытые по умолчанию, уже записанные в журнал запуска */
const deniedByDefaultLogged = new Set<string>();
const AUTH_EXEMPT = new Set(['/api/health', '/api/login/database', '/api/login', '/api/owner/setup', '/api/test-profiles', '/api/service/health', '/api/service/events', '/api/service/catalog/snapshot', '/api/service/ping', '/api/service/storage', '/api/e3/pair']);
const isAuthExempt = (route: string): boolean => AUTH_EXEMPT.has(route) || route.startsWith('/api/service/storage/');
app.use('/api', databaseGate(databaseRuntime));
app.use('/api', (req: Request, res: Response, next) => {
  if (!startupDatabaseFailure || req.path.toLowerCase().replace(/\/+$/, '') === '/health') return next();
  return res.status(503).json({
    ok: false,
    code: startupDatabaseFailure.code,
    error: startupDatabaseFailure.message,
  });
});
app.use(async (req: Request, res: Response, next) => {
  // Express принимает другой регистр и хвостовой слеш: защита должна видеть тот же маршрут.
  const route = req.path.toLowerCase().replace(/\/+$/, '');
  if (!route.startsWith('/api/')) return next();
  if (isAuthExempt(route)) return next();

  const token = authTokenFromRequest(req);
  const userId = verifyAuthToken(token);
  if (!userId) return res.status(401).json({ error: token ? 'Сеанс закончился. Войдите заново.' : 'Требуется вход в систему' });

  try {
    const user = await authSessions.validate(token);
    if (!user || user.isActive === false) {
      return res.status(401).json({ error: await authSessions.explain(token) });
    }
    if (user.role !== 'OWNER' && user.validUntil && new Date(user.validUntil).getTime() < trustedNowSync()) {
      return res.status(401).json({ error: 'Срок действия профиля истек' });
    }
    // U7: сессия тестового профиля, выданная, пока режим был включён, после выключения не действует
    if (!TEST_PROFILES_ON && isTestProfileSymbol(user.symbol)) {
      return res.status(401).json({ error: 'Тестовые профили выключены' });
    }

    if (mustChangePasswordFirst(user, route)) return res.status(403).json({ error: 'Сначала смените временный пароль.', code: PASSWORD_CHANGE_REQUIRED });

    if (requiresOwner(route, req.method) && user.role !== 'OWNER') return res.status(403).json({ error: 'Доступно только владельцу Flux' });
    if (requiresAdministrator(route) && !isPrivilegedUser(user)) {
      return res.status(403).json({ error: 'Доступно только администратору' });
    }

    // Управление сотрудниками — только администратор; менять самого себя
    // (имя/пароль) может каждый, но не роль/права/срок
    const isUserRoute = /^\/api\/users\/[^/]+$/.test(route);
    if (!isPrivilegedUser(user)) {
      // Дерево подразделений видят все; менять его и переводить людей — только администратор
      // (в маршруте дополнительно проверяется право admin.users.manage)
      if (/^\/api\/departments(\/|$)/.test(route) && (!['GET', 'HEAD'].includes(req.method) || route.startsWith('/api/departments/legacy'))) {
        return res.status(403).json({ error: 'Доступно только администратору' });
      }
      if ((route === '/api/users' && req.method === 'POST') ||
          (isUserRoute && req.method === 'DELETE')) {
        return res.status(403).json({ error: 'Доступно только администратору' });
      }
      if (isUserRoute && req.method === 'PUT') {
        const targetId = req.path.replace(/\/+$/, '').split('/').pop();
        if (targetId !== user.id) {
          return res.status(403).json({ error: 'Доступно только администратору' });
        }
        // Своё имя, пол и день рождения человек правит сам; роль, права и
        // срок действия — нет, иначе доступ можно было бы выдать себе.
        req.body = {
          name: req.body?.name, password: req.body?.password,
          currentPassword: req.body?.currentPassword,
          lastName: req.body?.lastName, firstName: req.body?.firstName,
          middleName: req.body?.middleName, gender: req.body?.gender,
          birthDate: req.body?.birthDate,
        };
      }
    }

    // Права по функциям: одна таблица маршрутов на всю программу.
    // Запись закрыта по умолчанию: маршрут, которого нет ни в правилах, ни в явных
    // исключениях (server/permRoutes.ts), получает 403 — раньше он был открыт всем.
    if (!isPrivilegedUser(user)) {
      // Права должностей и личные считаются один раз на запрос; их же читает userCan (S1)
      const perms = await effectivePermsOf(user);
      rememberEffectivePerms(user, perms);
      const verdict = gateVerdict(req.method, route, req.body);
      if (verdict.kind === 'deny') {
        // Один раз на маршрут: окно, повторяющее запрос, не должно засорять журнал
        const key = `${req.method} ${route}`;
        if (!deniedByDefaultLogged.has(key) && deniedByDefaultLogged.size < 500) { deniedByDefaultLogged.add(key); logInit(`[права] запись закрыта по умолчанию: ${key} (нет в server/permRoutes.ts)`); }
        return res.status(403).json({ error: DENY_BY_DEFAULT_ERROR, code: 'ROUTE_NOT_IN_PERM_TABLE' });
      }
      if (verdict.kind === 'rule') {
        const rule = verdict.rule;
        for (const requirement of [rule, ...(rule.also || [])]) {
          if (!permAllows(perms, requirement.perm)) {
            return res.status(403).json({
              error: `Недостаточно прав: «${requirement.title}». Обратитесь к администратору.`,
              feature: requirement.perm,
            });
          }
        }
      }
    }

    (req as any).authUser = user;
    // Автор для журнала изменений: все записи этого запроса (и после await) помечаются им
    return runWithActor({ userId: user.id ? String(user.id) : null, userName: String(user.name || '') }, next);
  } catch (e: any) {
    // 503, а не 401: без связи с базой сеанс цел, и окно не должно выбрасывать человека
    if (classifyDbError(e)) return sendError(res, e);
    recordServerError('auth.session', e);
    return res.status(500).json({ error: 'Не удалось проверить сессию' });
  }
});

// Проверяются и адрес проекта, и фактические связи каждой записи — до ранних Office API.
registerProjectEntityGuard(app);
// Ключ повтора записи (X-Flux-Op-Id) — server/opReceipt.ts. Стоит после проверки входа
// (личность из authUser), до всех маршрутов записи
app.use(opReceiptMiddleware({ getPrisma: () => prisma, log: logInit }));

// Журнал действий — server/actionLog.ts. Пишет сервер: запись, которую делает
// окно, обходится закрытием окна. Стоит ДО всех маршрутов: ответ, законченный
// раньше подключённым обработчиком, до позднего журнала не доходил, и вход,
// сотрудники, обновления и файлы в него не попадали
registerActionLog(app, { getPrisma: () => prisma, can: userCan });

registerSystemRoutes(app, {
  appVersion: APP_VERSION,
  appDataPath: ventAppDataPath,
  loadAppConfig, resolveLocalDbPath,
  ensureSchemaColumns, syncRemoteSchema,
  databaseRuntime, startupFailure: () => startupDatabaseFailure,
});

// Версии программы: обновление через общую базу и выкладка (server/release)
registerReleaseRoutes(app, {
  db: () => prisma, dialect: () => getDialect(), version: APP_VERSION, schemaVersion: SCHEMA_VERSION,
  schemaInDb, canUpgradeSchema: () => databaseRuntime?.schema()?.canUpgrade ?? false, target: () => databaseRuntime?.status().target || '', windows: () => io.engine.clientsCount, log: logInit,
});

// ── Надёжное время (анти-обход срока действия профиля переводом часов) ─────────
registerTimeAnchorRoutes(app, trustedTime, () => prisma);

// Вход, проверка сессии и заполнение базы вынесены в server/routes/auth.ts
registerAuthRoutes(app, {
  hashPassword, verifyPassword, issueAuthToken, issueOwnerAuthToken: authSessions.issueOwner, positionPermissionsOf,
  trustedNowFull, trustedNowSync,
  isClockTampered: () => trustedTime.isTampered(),
  invalidateAuthUser,
});

const TEST_PROFILES_ON = testProfilesEnabled();
registerTestProfileRoutes(app, TEST_PROFILES_ON, () => prisma);
const ownerSetup = registerOwnerRoutes(app, { issueOwnerAuthToken: authSessions.issueOwner, hashPassword, invalidateAuthUser, dataDir: ventAppDataPath, log: logInit });
registerSessionRoutes(app, authSessions, cookieAuth);

// Словари импорта (выученные подписи и условные обозначения) вынесены
// в server/routes/importDict.ts
registerImportDictRoutes(app);

// Сотрудники, роли и личные настройки уведомлений вынесены
// в server/routes/users.ts
registerUserRoutes(app, { hashPassword, verifyPassword, invalidateRolePerms, invalidateAuthUser, refreshHiddenOnline });
registerDepartmentRoutes(app);

// Насколько большой файл примет эта база — server/limits.ts. Окно спрашивает
// заранее, чтобы отказ звучал до переноса, а не после получаса ожидания
const limits = registerLimitRoutes(app, () => prisma);
// Журнал встроенных программ (modules/): пишут окна программ, читают владелец и администратор
registerJournalRoutes(app, { getPrisma: () => prisma, can: userCan, rootHex: () => MODULE_ROOT_KEY_HEX });
registerFileSharingRoutes(app, { chunkBytes: limits.chunkBytes });
registerPolicyRoutes(app);
const portalEvents = createPortalEventDispatcher({
  relay: liveRelay.publish,
  io,
  getAuthUser,
  effectivePermsOf,
  notify,
  now: trustedNowSync,
});
const handlePortalProjectEvent = createPortalProjectHandler({
  getPrisma: () => prisma,
  notifyAll: (category, title, body, targetRoute) => notifyAll(category, title, body, targetRoute),
  log: logInit,
});
const serviceRuntime = registerServiceRoutes(app, {
  dataDir: appDataDir(),
  appVersion: () => APP_VERSION,
  onEvent: async (env, actor) => { await handlePortalProjectEvent(env, actor); await portalEvents.handleEvent(env); },
  log: logInit,
});
const portalClient = createPortalClient({
  baseUrl: process.env.LKOUT_INTERNAL_URL || process.env.LKOUT_SERVICE_URL || process.env.LKOUT_URL || 'http://127.0.0.1:3001',
  keyStore: serviceRuntime.keyStore,
});
const catalogSnapshots = createCatalogSnapshotManager({ dataDir: appDataDir(), outbox: serviceRuntime.outbox, log: logInit });
registerCatalogSnapshotRoutes(app, { keyStore: serviceRuntime.keyStore, manager: catalogSnapshots });
registerServiceStorageRoutes(app, { keyStore: serviceRuntime.keyStore, outbox: serviceRuntime.outbox, chunkBytes: limits.chunkBytes });
registerPortalRoutes(app, {
    listEngineers: async () => {
      const nowMs = trustedNowSync();
      const users = await prisma.user.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          position: true,
          positionCode: true,
          extraPositions: true,
          department: true,
          departmentId: true,
          permissions: true,
          validUntil: true,
        },
      });
      const out: Array<{ staffId: string; name: string }> = [];
      for (const u of users) {
        if (u.role !== 'OWNER' && u.validUntil && new Date(u.validUntil).getTime() < nowMs) continue;
        try {
          const perms = await effectivePermsOf(u as any);
          const granted = resolvePortalPermissions(u as any, perms);
          if (granted.includes('requests.work')) out.push({ staffId: String(u.id), name: String(u.name || u.id) });
        } catch {}
      }
      return out.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    },
  client: portalClient,
  effectivePermsOf,
  now: trustedNowSync,
});
registerFeedbackRoutes(app, { can: userCan, feedbackChunkBytes: limits.feedbackChunkBytes, appVersion: () => APP_VERSION });
// Содержимое файла едет кусками: предела на размер больше нет. Право записи на
// общий диск считается тем же способом, что и для остальных действий с файлами
// Право записи файла — одно для кусков Проводника и для сохранения из Flux
// Office: иначе два пути записи одного файла разошлись бы в правилах
async function mayWriteFile(req: any, fileId: string, allowIssuedDraft = false): Promise<string> {
  const user = (req as any).authUser;
  // Единое правило видимости (server/fileAccess.ts). Раньше любой ADMIN обходил проверку
  // и писал в чужие личные файлы, хотя видит их лишь Главный Администратор; отказ — как «нет файла»
  if (!(await canWriteFile(prisma, user, fileId))) return FILE_NOT_FOUND;
  await ensureOfficeRevisionTable();
  if (!allowIssuedDraft && await isIssuedOfficeFile(prisma, fileId)) return immutableOfficeFileError().message;
  const file = await prisma.fileNode.findUnique({ where: { id: fileId }, select: { folderId: true } });
  if (!file?.folderId) return '';
  const folder = await prisma.folder.findUnique({ where: { id: file.folderId }, select: { projectId: true } });
  // Архивный проект — только чтение: одно правило для Проводника, архивов, вложений и Офиса (C-new3)
  const archived = await projectWriteRefusal(prisma, folder?.projectId);
  if (archived) return archived;
  if (folder?.projectId !== (await ensureDiskProject())) return '';
  return userCan(user, 'disk.write') ? ''
    : 'Общий диск открыт всем на чтение, а класть и удалять на нём — по праву «Общий диск». Его выдаёт администратор в разделе «Сотрудники».';
}
registerFileChunkRoutes(app, { chunkBytes: limits.chunkBytes, mayWrite: mayWriteFile });
registerArchiveRoutes(app, { can: userCan, chunkBytes: limits.chunkBytes });
// Сохранение из редакторов Flux Office — целиком, со сверкой версии и откатом
registerOfficeFileRoutes(app, {
  chunkBytes: limits.chunkBytes, mayWrite: mayWriteFile, can: userCan,
  holderOf: (fileId) => officeHub.holderOf(fileId),
});
registerDiskOfficeRoutes(app); // файлы самого компьютера: открыть, записать, создать
registerProjectDataRoutes(app, { mayWrite: mayWriteFile }); // поля, подписи и блоки файлов Офиса
registerOfficeConvertRoutes(app, { chunkBytes: limits.chunkBytes, mayWrite: mayWriteFile }); // .xls/.csv → копия .xlsx
registerOfficeRevisionRoutes(app, { chunkBytes: limits.chunkBytes, holderOf: (fileId) => officeHub.holderOf(fileId), mayWrite: mayWriteFile, mayWriteDraftPermissions: (req, fileId) => mayWriteFile(req, fileId, true) });
registerOfficeVersionRoutes(app, { holderOf: (fileId) => officeHub.holderOf(fileId) }); // откат файла
registerOfficeEnglishRoutes(app, { chunkBytes: limits.chunkBytes, mayWrite: mayWriteFile, holderOf: (fileId) => officeHub.holderOf(fileId) }); // английская версия


// Projects
// ── Права доступа «по функциям» (зеркало src/lib/permissions.ts) ──────────────
// S1: считает так же, как общий шлюз и enforce — права должностей плюс личные через
// entryOf (открытые по умолчанию и старые имена прав ДО). Раньше смотрел только
// личные права: окно показывало право от должности, а сервер отвечал 403.
// U14: отключённый профиль и истёкший срок проверяются раньше роли администратора.
function userCan(user: any, feature: string): boolean {
  if (!user) return false;
  // Сроки проверяем по надёжному времени (перевод часов назад не продлевает доступ)
  const perms = user.role === 'OWNER' || user.role === 'ADMIN' ? {} : effectivePermsSync(user);
  return userMayAt(user, perms, feature, trustedNowSync(), trustedTime.isTampered());
}

async function loadActor(req: Request): Promise<any> {
  return (req as any).authUser || null;
}

// Страж эндпоинта: при отсутствии прав сам отправляет 401/403 и возвращает false.
// Права считаются так же, как в общей таблице маршрутов: роль + личные поверх,
// иначе один и тот же сотрудник проходил бы одну проверку и не проходил другую.
/**
 * Есть ли у действующего право — без ответа клиенту.
 * enforce() сам пишет 401/403 и годится только там, где отказ прекращает
 * обработку. Когда право лишь меняет вид ответа («можно ли править общий
 * ящик»), нужен молчаливый вопрос.
 */
async function mayFeature(req: Request, feature: string): Promise<boolean> {
  const actor = await loadActor(req);
  if (!actor) return false;
  const perms = actor.role === 'OWNER' || actor.role === 'ADMIN' ? {} : (actor[EFFECTIVE_PERMS] || await effectivePermsOf(actor));
  return userMayAt(actor, perms, feature, trustedNowSync(), trustedTime.isTampered());
}

async function enforce(req: Request, res: Response, feature: string): Promise<boolean> {
  const actor = await loadActor(req);
  if (!actor) { res.status(401).json({ error: 'Требуется вход в систему.' }); return false; }
  if (actor.role === 'OWNER') return true;
  if (actor.isActive === false) { res.status(403).json({ error: 'Профиль отключён администратором.' }); return false; }
  const now = trustedNowSync();
  if (actor.validUntil && (trustedTime.isTampered() || new Date(actor.validUntil).getTime() < now)) {
    res.status(403).json({ error: 'Срок действия профиля истёк.' }); return false;
  }
  if (actor.role === 'ADMIN') {
    // R2S-11: отказ администратору (admin.*, «Управление проектами» — S8) тоже получает ответ, иначе запрос висел бы
    if (userMayAt(actor, {}, feature, now, false)) return true;
    res.status(403).json({ error: 'Это полномочие администратору выдаёт владелец.', feature }); return false;
  }
  const perms = actor[EFFECTIVE_PERMS] || await effectivePermsOf(actor);
  if (!permAllows(perms, feature)) {
    res.status(403).json({ error: 'Недостаточно прав для этого действия.' }); return false;
  }
  return true;
}

registerProjectRoutes(app, { enforce, notifyAll });
registerEquipmentRoutes(app, { enforce }); // «Оборудование»: состав проекта
registerProjectTagRoutes(app, { enforce }); // «Теги»: теги позиций и настройки тегирования
registerBlankRoutes(app, { enforce }); // «Бланки»: шаблоны документов и заполнение
setupTemplatePlaces((user) => userCan(user, 'blanks.manage'));

// ── Личные уведомления ───────────────────────────────────────────────────────
async function notify(userId: string, category: string, title: string, body = '', targetRoute = '') {
  try {
    if (!userId) return;
    const row = await prisma.notification.create({ data: { userId, category, title, body, targetRoute } });
    pushNotification(userId, row);
  } catch (err: any) {
    console.warn('[notify] err:', err?.message);
  }
}

/**
 * Толкнуть уведомление тому, кому оно адресовано.
 *
 * Комната `user:<id>` уже есть — в неё сокет входит при подключении. Без этого
 * толчка новое узнавалось только опросом раз в пятнадцать секунд, и на столько
 * же опаздывало всплывающее окно Windows: оно поднимается из окна программы,
 * а окно узнаёт из того же опроса. Отсюда и «сообщения приходят с огромной
 * задержкой».
 *
 * Опрос при этом остаётся — страховкой на случай, когда связи не было в самый
 * миг события.
 */
function pushNotification(userId: string, row: any) {
  try {
    if (!userId || !row) return;
    io.to(`user:${userId}`).emit('notify:new', row);
  } catch (_) { /* сокет мог ещё не подняться — опрос догонит */ }
}
setNotifier(notify); // вынесенные роуты (ВДР и др.) шлют уведомления через контекст
setBroadcaster((event, payload) => { io.emit(event, payload); });
// Папки компьютера изменились: об этом знают только окна на нём же, чужим адрес ничего не скажет
setDiskEmitter((change) => { for (const socket of io.sockets.sockets.values()) if (socket.data.userId && isLocalRequest(socket.request)) socket.emit('explorer:disk', change); });
warmUpPlaces();
// Событие одному человеку: очередь обращений сама пишет в базу, а сюда отдаёт
// только «посмотри, там изменилось» — чтобы не ждать следующего опроса
setUserPush((userId, event, payload) => { try { io.to(`user:${userId}`).emit(event, payload); } catch (_) {} });

/**
 * Оповестить всех сотрудников, кроме инициатора: события уровня компании —
 * новый проект, опубликованная версия программы. Сам инициатор и так знает,
 * что сделал, и получать об этом уведомление ему незачем.
 */
async function notifyAll(category: string, title: string, body = '', targetRoute = '', exceptUserId = '') {
  try {
    const users = await prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    const rows = (users as any[])
      .filter(u => u.id !== exceptUserId)
      .map(u => ({ userId: u.id, category, title, body, targetRoute }));
    if (!rows.length) return;
    for (const r of rows) {
      const created = await prisma.notification.create({ data: r });
      pushNotification(r.userId, created);
    }
  } catch (err: any) {
    console.warn('[notifyAll] err:', err?.message);
  }
}

registerNotificationRoutes(app);

// Проводник (папки, файлы, корзина) вынесен в server/routes/explorer.ts
registerExplorerRoutes(app, { can: userCan });
// Проводник на серверном хранилище: запросы моста WindowsFilesRequest в браузере идут сюда
const explorerDeps = {
  can: userCan, chunkBytes: limits.chunkBytes,
  // Документы каталога лежат в собранной раздаче, а при запуске из исходников — в public
  catalogDocsDirs: () => [path.join(distDirectory(__dirname), 'catalog-documents'), path.join(process.cwd(), 'public', 'catalog-documents')],
};
registerExplorerRpcRoutes(app, explorerDeps);
registerDiskRoutes(app); // файлы этого компьютера: загрузка и показ; стоит раньше загрузки в базу
registerExplorerUploadRoutes(app, explorerDeps); // загрузка частями с докачкой
registerExplorerDownloadRoutes(app, explorerDeps); // скачивание файла, архив zip, показ в окне
registerExplorerSettingsRoutes(app); // шаблон папки проекта и предел загрузки
// Прикрепление результата программы к проекту (flux.attach): файл в папку проекта «Результаты программ»
registerModuleAttachRoutes(app, { can: userCan });
registerProjectFolderBindingRoutes(app, { mayManage: req => mayFeature(req, 'project.manage') });
registerDesktopRoutes(app, { can: userCan }); // запись на стол — по праву «Загрузка файлов» (вторая защита после шлюза)
registerShellStateRoutes(app); // окна, значки и личные настройки сотрудника в общей базе
registerInsightRoutes(app);
registerGuideRoutes(app, { io });
registerTranslateRoutes(app, { mayFeature });
registerCalendarRoutes(app);
registerMemberRoutes(app);

registerEquipmentUndoRoutes(app);

// Правила тегов проекта: чтение, изменение и проверка на примере
registerTagPolicyRoutes(app);

registerDictionaryRoutes(app);
registerTagRoutes(app, { io, notifyAll });
registerTagPassportRoutes(app);
registerTagProcurementRoutes(app);

// --- USER NOTES & CHANGES LOGS API ---

// 1. Get all notes
// Заметки (/api/notes) и журнал (/api/logs) — вынесены в модули-роуты
registerNoteRoutes(app);
registerLogRoutes(app, { can: userCan }); // чтение — по праву «Журнал действий» (U2)
// Почта: ящики по IMAP/SMTP, синхронизация, чтение (server/routes/mail.ts)
registerMailRoutes(app, { userDataPath, enforce, mayFeature });
registerMailSharedRoutes(app);
registerMailComposeRoutes(app, { userDataPath });
registerMailLinkRoutes(app, { userDataPath, mayFeature });
registerTableTemplateRoutes(app);
// До каталога: его общий PUT /api/catalog/:entity/:id перехватил бы
// /api/catalog/e3-attributes/item как правку записи «e3-attributes»;
// то же для /api/catalog/e3-solutions/*
registerE3AttributeRoutes(app, userCan);
registerE3SolutionRoutes(app, userCan);
registerE3AttributeUploadRoutes(app);
registerE3ExportRoutes(app, userCan);
const e3BridgeHub = attachE3BridgeHub(httpServer);
registerE3BridgeRoutes(app, e3BridgeHub);
registerProductRoutes(app); // до общего POST /api/catalog/*
registerCatalogRoutes(app, userCan);
registerBuilderRoutes(app);
// Тегирование: правила присвоения тегов (docs/lkin/tagging.md)
registerTaggingRoutes(app);
registerTaggingExtraRoutes(app);
registerTaggingItemRoutes(app);
registerTaggingMigrationRoutes(app);
registerEquipmentViewRoutes(app);
registerImportJobRoutes(app);
// Фоновый ввоз расчётов: очередь живёт в базе и переживает закрытое окно
startImportJobs();
registerEquipmentEditRoutes(app);
// Отметки «эти записи у меня открыты» — защита открытой записи от удаления (server/openRecords.ts)
registerOpenRecordRoutes(app);
// «Кто создал запись и когда» — из журнала изменений (server/changeFeedRead.ts)
registerRecordOriginRoutes(app);
registerVdrRoutes(app, { chunkBytes: limits.chunkBytes });
registerDocflowRoutes(app);
registerEquipmentClassRoutes(app);
registerDocflowKitRoutes(app);
registerDocflowCreateFileRoutes(app);
registerDocflowLinkRoutes(app);
registerDocflowIssueRoutes(app);

// Резервные копии: суточный «Архив» (БД + файлы Проводника в родных форматах
// + данные в Excel), страховочные копии базы при старте, API и расписание
initBackups({
  app,
  getPrisma: () => prisma,
  baseDataDir: ventAppDataPath,
  getDbPath: () => {
    const cfg = loadAppConfig();
    return cfg.current_db_type === 'LOCAL' ? resolveLocalDbPath(cfg) : '';
  },
  log: logInit,
});


registerChatRoutes(app, { io, chunkBytes: limits.chunkBytes });



registerEquipmentCoreRoutes(app);
registerEquipmentXmlSourceRoutes(app);
registerEquipmentDocumentBindingRoutes(app);
registerEquipmentSourceImportRoutes(app);
registerEquipmentCatalogRoutes(app);


// Ввоз распознанного документа (план и запись) вынесен
// в server/routes/equipmentDraft.ts
registerEquipmentDraftRoutes(app);

// ── Настройки (глобальные/админ и персональные) ──
// Настройки приложения (/api/settings) — вынесены в server/routes/settings.ts;
// upsertSetting импортируется из server/context.ts (используется и здесь ниже).
registerSettingsRoutes(app);
registerEntityIdMigrationRoutes(app);


/** Готовая база, люди ещё не вошли: после запуска и после каждой смены адреса. Не вышло — бросает */
async function prepareReadyDatabase(): Promise<void> {
  // Один компьютер за раз: двое, запустившиеся вместе, завели бы должности и папки дважды
  await withDbLock('startup', async () => {
    if (TEST_PROFILES_ON) {
      // Тестовый режим: готовые профили, код запуска владельца не нужен
      try {
        await seedTestProfiles(prisma, hashPassword, verifyPassword, logInit);
        logInit('[Тестовые профили] Включены явным LKIN_TEST_PROFILES=1 (docs/test-profiles.md). По умолчанию и при NODE_ENV=production они выключены, и войти ими нельзя.');
      } catch (error: any) {
        logInit(`[Тестовые профили] Не созданы: ${error?.message || error}`);
        await ownerSetup.prepareOwnerSetup();
      }
    } else await ownerSetup.prepareOwnerSetup();
    await seedRoles(logInit).then(backfillNameParts).catch((e) => logInit(`[Права] запуск: ${e?.message || e}`));
    await seedTaggingDemoOnce(logInit).catch((e) => logInit(`[Тегирование] демо не заведено: ${e?.message || e}`));
  }, 120_000);
  runDatabaseReady();
  liveRelay.start();
  // Кто скрыл своё присутствие: дальше список держится в памяти и меняется переключателем
  void refreshHiddenOnline();
  tendExplorer();
  // Подключённые ящики начинают ждать письма: раздел показывает новое сам
  void watchAllMail().then((n) => { if (n) logInit(`[Почта] слежение за ящиками: ${n}`); }).catch(() => {});
}
/** Папки проектов: у проектов без папки по шаблону она заводится при старте; корзина — по сроку */
function tendExplorer(): void {
  if (!prisma) return;
  withDbLock('explorer-tend', async () => {
    await ensureAllProjectFolders(prisma)
      .then((r) => { if (r.folders) logInit(`[Проводник] заведены папки проектов: ${r.folders} в ${r.projects} проектах`); })
      .catch((e) => logInit(`[Проводник] папки проектов не заведены: ${e?.message || e}`));
    await purgeExpiredTrash(prisma)
      .then((r) => { if (r.folders || r.files) logInit(`[Проводник] корзина очищена по сроку: папок ${r.folders}, файлов ${r.files}`); })
      .catch((e) => logInit(`[Проводник] очистка корзины не удалась: ${e?.message || e}`));
  }, 0).catch(() => { /* этим уже занят другой компьютер */ });
}

async function startServer() {
  await startupDatabaseReady;
  // Выводим полный путь к файлу БД, который пытается открыть Prisma при старте
  const defaultLocalDbPath = path.join(ventAppDataPath, 'database.sqlite');
  try {
    logInit('[SQLite Startup Diagnostic] Инициализация Prisma перед стартом сервера...');
    logInit(`[SQLite Startup Diagnostic] Полный абсолютный путь к файлу БД: ${defaultLocalDbPath}`);
  } catch (diagErr: any) {
    console.warn('[SQLite Startup Diagnostic] (ошибка логгирования)', diagErr.message);
  }

  if (databaseRuntime) logInit('[Startup DB] MySQL подключается в фоне: сервер отвечает сразу.');
  else if (!prisma || !isPrismaAvailable || startupDatabaseFailure) {
    logInit('[startServer Warning] Prisma client is unavailable or database startup was refused. Starting the listener in recovery mode.');
  } else {
    // Any failed final connection check enters recovery mode without replacing data.
    try {
      await prisma.$queryRawUnsafe('SELECT 1;');
      logInit('[SQLite] Integrity check: connection successfully verified with SELECT 1.');
    } catch (error: any) {
      const errorMsg = String(error.message || error || '');
      logInit(`[Startup Connection Error] Проверка соединения отказала: ${errorMsg}`);
      startupDatabaseFailure = {
        code: appConfig.current_db_type === 'LOCAL' ? 'LOCAL_DATABASE_UNAVAILABLE' : 'REMOTE_DATABASE_UNAVAILABLE',
        message: appConfig.current_db_type === 'LOCAL'
          ? 'Локальная база повреждена или недоступна. Исходный файл и журналы SQLite сохранены.'
          : 'Соединение с общей базой данных недоступно.',
      };
      try { await prisma.$disconnect(); } catch (_) {}
      prisma = null;
      setPrisma(null);
      isPrismaAvailable = false;
    }

    if (prisma && isPrismaAvailable && appConfig.current_db_type === 'LOCAL') {
      // Enable Write-Ahead Logging (WAL) mode for SQLite to prevent database disk image malformed exceptions during multi-user write operations
      try {
        await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL;');
        await prisma.$queryRawUnsafe('PRAGMA synchronous=NORMAL;');
        logInit('[SQLite] WAL (Write-Ahead Logging) Mode and synchronous=NORMAL successfully enabled.');
      } catch (error: any) {
        logInit(`[SQLite WAL Setting skip] SQLite WAL mode pragma check skipped/failed: ${error.message}`);
      }


    }
  }

  app.use((err: any, req: Request, res: Response, next: any) => {
    // Ответ уже начат (например, соединение оборвано после 413): второй ответ невозможен
    if (res.headersSent) return isClientAbort(err) ? undefined : next(err);
    if (classifyDbError(err)) return sendError(res, err);
    const { status, message: friendly } = describeApiError(err, { databaseReady: !!prisma && isPrismaAvailable });
    logInit(`[API ERROR] ${req.method} ${req.originalUrl}: ${friendly}`);
    if (status >= 500) console.error('Unhandled error:', err);
    res.status(status).json({ error: friendly, message: friendly });
  });

  // Неизвестный маршрут API — честный 404 в JSON.
  //
  // Раньше такой запрос доходил до раздачи одностраничного приложения и
  // возвращал index.html со статусом 200. Клиент вызывал res.json() и получал
  // «Unexpected token '<'» — ошибку, по которой невозможно догадаться, что на
  // самом деле опечатан адрес или маршрут переехал в другой модуль.
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({ error: `Маршрут не найден: ${req.method} /api${req.path}` });
  });

  // Собранный сервер (dist/server.cjs) всегда раздаёт готовый интерфейс; из исходников — Vite
  const serveBuilt = process.env.NODE_ENV === "production" || path.basename(__dirname) === "dist";
  if (!serveBuilt && process.env.FLUX_API_ONLY !== "1") {
    try {
      const viteModule = eval('require')('vite');
      // HMR подключается к тому же HTTP-серверу, чтобы не занимать общий порт
      // Vite 24678. В режиме тестовой фикстуры файловый watcher отключён, но
      // клиент всё равно открывает WebSocket; поэтому транспорт оставляем
      // доступным, иначе браузер получает ложный отказ соединения.
      const watchFiles = process.env.DISABLE_HMR === 'true' ? null : undefined;
      const vite = await viteModule.createServer({
        server: { middlewareMode: true, hmr: { server: httpServer }, watch: watchFiles },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch (viteErr: any) {
      console.error('[Vite Setup] Error initializing dynamic Vite middleware in dev env:', viteErr.message || viteErr);
    }
  } else {
    const distPath = distDirectory(__dirname);
    app.use(express.static(distPath, pwaStaticOptions));
    app.get('*', (req, res) => {
      if (!spaFallbackAllowed(req.path, req.headers.accept)) return res.status(404).end();
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Security-Policy', PWA_APP_CSP);
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Файлы чата, загруженные и так и не отправленные (или оставшиеся без
  // сообщения), — уборка раз в шесть часов, не больше 200 за проход и с записью в журнал
  const sweepChatFiles = () => {
    if (!prisma) return;
    cleanOrphanChatFiles(prisma, { log: logInit })
      .then((r) => { if (r.removed) logInit(`[Чат] уборка файлов-сирот: просмотрено ${r.scanned}, удалено ${r.removed}`); })
      .catch((e) => logInit(`[Чат] уборка файлов-сирот не удалась: ${e?.message || e}`));
  };
  setTimeout(sweepChatFiles, 5 * 60 * 1000).unref();
  setInterval(sweepChatFiles, 6 * 60 * 60 * 1000).unref();
  startOpReceiptCleanup(() => prisma, logInit);
  setInterval(tendExplorer, 6 * 60 * 60 * 1000).unref();

  // Довести записи, прерванные выключением, — до того, как файлы откроют снова.
  // Недоступная сетевая папка отвечает десятки секунд: запуск её не ждёт
  const recovered = startDiskOffice().catch((e) => console.error('[Офис] Незаконченные записи не разобраны:', e?.message || e));
  await Promise.race([recovered, new Promise((r) => setTimeout(r, 3000))]);
  if (!databaseRuntime && prisma && !startupDatabaseFailure) {
    await prepareReadyDatabase().catch((e) => logInit(`[Запуск] подготовка данных не выполнена: ${e?.message || e}`));
  }
  httpServer.listen(PORT, listenHost(), () => {
    logInit(`[Server listener started] Express backend server successfully running on port ${PORT}`);
    if (databaseRuntime) databaseRuntime.begin(prepareReadyDatabase);
  });
}

startServer();
