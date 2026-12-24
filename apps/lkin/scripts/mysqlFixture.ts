/**
 * Временные базы MySQL/MariaDB для проверок. Рабочие адреса сюда не попадают:
 * принимается только сервер на этой же машине, а базы создаются и стираются
 * с приставкой lkin_fixture_.
 *
 *   LKIN_TEST_MYSQL="mysql://root:пароль@127.0.0.1:3401,mysql://…:3402" npx tsx scripts/test-mysql-….ts
 */
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(__filename);

export interface Fixture { label: string; url: string; name: string; admin: any; exec: (sql: string) => Promise<any>; drop: () => Promise<void> }

export function fixtureServers(): string[] {
  const list = String(process.env.LKIN_TEST_MYSQL || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const raw of list) {
    const u = new URL(raw);
    if (!['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('Проверки базы идут только на сервере этой машины.');
  }
  return list;
}

export function skipWithoutMysql(): boolean {
  if (fixtureServers().length) return false;
  console.log('FLUX_VERIFY_SKIP: не задан LKIN_TEST_MYSQL — нужен временный сервер MySQL или MariaDB на этой машине');
  return true;
}

export async function makeFixture(server: string, opts: { charset?: string } = {}): Promise<Fixture> {
  const u = new URL(server);
  const conn = await require('mariadb').createConnection({
    host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), multipleStatements: true, allowPublicKeyRetrieval: true,
  });
  const name = `lkin_fixture_${randomBytes(5).toString('hex')}`;
  await conn.query(`CREATE DATABASE \`${name}\` ${opts.charset || 'CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'}`);
  await conn.query(`USE \`${name}\``);
  const [{ v, l }] = await conn.query('SELECT VERSION() AS v, @@lower_case_table_names AS l');
  const url = new URL(server); url.pathname = `/${name}`;
  return {
    label: `${/maria/i.test(v) ? 'MariaDB' : 'MySQL'} ${String(v).split('-')[0]}${Number(l) ? ', имена таблиц строчными' : ''}`,
    url: url.toString(), name, admin: conn,
    exec: (sql) => conn.query(sql),
    drop: async () => { try { await conn.query(`DROP DATABASE IF EXISTS \`${name}\``); } finally { await conn.end(); } },
  };
}
