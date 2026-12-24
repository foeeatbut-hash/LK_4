import { dialectOf, type Dialect } from './ddl';
import { validateDatabaseUri } from '../shared/databaseUri';
import { mariaDatabaseOptions, poolOptions } from '../shared/companyDatabase';
import { postgresOptions, schemaOfUrl } from './postgresSchema';
import { mariaDbNamedLock, mariaDbSchemaCoordinator, postgresNamedLock, postgresSchemaCoordinator, registerSchemaClient } from './schemaRuntime';

interface ClientDependencies {
  load: (name: string) => any;
  sqliteAdapter: (url: string) => any;
  selectDialect: (dialect: Dialect) => void;
}

/** Ошибка общей БД не должна создавать независимую локальную базу под видом подключения к общей базе. */
export function buildDatabaseClient(mode: string, url: string, deps: ClientDependencies): any {
  if (mode !== 'LOCAL' && mode !== 'REMOTE') throw new Error('Неизвестный режим базы данных.');
  if (mode === 'REMOTE' && !validateDatabaseUri(url))
    throw new Error('Проверьте строку подключения к общей базе данных: mysql://… или postgresql://…');
  const dialect = dialectOf(mode, url);
  deps.selectDialect(dialect);
  if (mode === 'REMOTE') {
    if (dialect === 'mysql') {
      const { PrismaClient } = deps.load(process.cwd() + '/prisma-clients/client-mysql');
      const { PrismaMariaDb } = deps.load('@prisma/adapter-mariadb');
      const options = mariaDatabaseOptions(url);
      // База по сети и общая: стандартных 2 и 5 секунд транзакции не хватает, когда работают сразу несколько человек
      // Уровень — как у PostgreSQL: по умолчанию MySQL всю транзакцию читает снимок её начала, и повтор
      // «перечитать и слить ещё раз» снова видел бы старое
      const client = new PrismaClient({ adapter: new PrismaMariaDb(poolOptions(url)), transactionOptions: { maxWait: 10_000, timeout: 60_000, isolationLevel: 'ReadCommitted' } });
      const connect = () => deps.load('mariadb').createConnection(options);
      registerSchemaClient(client, dialect, mariaDbSchemaCoordinator(connect), mariaDbNamedLock(connect));
      return client;
    }
    const { PrismaClient } = deps.load('@prisma/client-pg');
    const { PrismaPg } = deps.load('@prisma/adapter-pg');
    const options = postgresOptions(url);
    const client = new PrismaClient({ adapter: new PrismaPg(options, { schema: schemaOfUrl(url) }) });
    const connect = async () => {
      const connection = new (deps.load('pg').Client)(options);
      try { await connection.connect(); return connection; }
      catch (error) { await connection.end(); throw error; }
    };
    registerSchemaClient(client, dialect, postgresSchemaCoordinator(connect), postgresNamedLock(connect));
    return client;
  }
  const { PrismaClient } = deps.load('@prisma/client-sqlite');
  const client = new PrismaClient({ adapter: deps.sqliteAdapter(url) });
  registerSchemaClient(client, dialect);
  return client;
}
