/**
 * Таблицы прежней прямой записи в E3. Самой записи в программе больше нет, схемы уходят файлами JSON,
 * но таблицы в базах уже стоят, а данные из общей базы программа не удаляет. Описание нужно сборке SQL
 * (scripts/build-mariadb-sql.ts): без него новая база отличалась бы от обновлённой.
 */
import type { Col, TableSpec } from './ddl.js';

const txt = (name: string, extra: Partial<Col> = {}): Col => ({ name, kind: 'text', ...extra });
const intCol = (name: string): Col => ({ name, kind: 'int', notNull: true, def: 0 });
const time = (name: string, notNull = true): Col => ({ name, kind: 'time', notNull, ...(notNull ? { def: 'now' as const } : {}) });

export const E3_BRIDGE_TABLES: TableSpec[] = [
  {
    table: 'E3BridgeToken',
    cols: [
      txt('id', { pk: true, indexed: true }), txt('userId', { notNull: true, indexed: true }),
      txt('machine', { notNull: true, def: '' }), txt('tokenHash', { notNull: true, indexed: true }),
      time('createdAt', true), time('lastSeenAt', true), time('revokedAt', false),
    ],
    indexes: [
      { name: 'E3BridgeToken_tokenHash_key', cols: ['tokenHash'], unique: true },
      { name: 'E3BridgeToken_userId_idx', cols: ['userId'] },
    ],
  },
  {
    table: 'E3BridgeJournal',
    cols: [
      txt('id', { pk: true, indexed: true }), txt('commandId', { notNull: true, indexed: true }),
      txt('userId', { notNull: true, indexed: true }), txt('userName', { notNull: true, def: '' }),
      txt('machine', { notNull: true, def: '' }), txt('e3Project', { notNull: true, def: '' }),
      txt('lkinNode', { notNull: true, def: '', indexed: true }), intCol('totalSteps'), intCol('doneSteps'),
      txt('status', { notNull: true, def: 'RUNNING', indexed: true }), txt('outcome', { notNull: true, def: '' }),
      time('startedAt', true), time('finishedAt', false),
    ],
    indexes: [
      { name: 'E3BridgeJournal_commandId_key', cols: ['commandId'], unique: true },
      { name: 'E3BridgeJournal_userId_idx', cols: ['userId'] },
      { name: 'E3BridgeJournal_startedAt_idx', cols: ['startedAt'] },
    ],
  },
];
