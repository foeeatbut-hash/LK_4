import crypto from 'node:crypto';
import { getPrisma, onDatabaseSwapped } from '../context.js';
import { ensureTables, getDialect, type Col, type Dialect, type TableSpec } from '../ddl.js';
import { clientDialect } from '../schemaRuntime.js';

export type ApplyJournalStatus = 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED' | 'INTERRUPTED';

export interface E3BridgeJournalEntry {
  id: string; commandId: string; userId: string; userName: string; machine: string;
  e3Project: string; lkinNode: string; totalSteps: number; doneSteps: number;
  status: ApplyJournalStatus; outcome: string; startedAt: string; finishedAt: string | null;
}

const txt = (name: string, extra: Partial<Col> = {}): Col => ({ name, kind: 'text', ...extra });
const intCol = (name: string): Col => ({ name, kind: 'int', notNull: true, def: 0 });
const time = (name: string, notNull = true): Col => ({ name, kind: 'time', notNull, ...(notNull ? { def: 'now' as const } : {}) });

export const E3_BRIDGE_JOURNAL_TABLE: TableSpec = {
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
};

const mem = new Map<string, E3BridgeJournalEntry>();
let ready = false;
onDatabaseSwapped(() => { ready = false; });

const q = (d: Dialect, id: string) => (d === 'mysql' ? `\`${id}\`` : `"${id}"`);
const ph = (d: Dialect, i: number) => (d === 'postgresql' ? `$${i}` : '?');
const iso = (v: unknown) => (!v ? '' : v instanceof Date ? v.toISOString() : String(v));

async function ensure(prisma: any): Promise<Dialect> {
  const d = clientDialect(prisma, getDialect());
  if (!ready) {
    const err = await ensureTables(prisma, [E3_BRIDGE_JOURNAL_TABLE]);
    if (err) throw new Error(`Ошибка таблицы E3BridgeJournal: ${err}`);
    ready = true;
  }
  return d;
}

export async function recordApplyStart(input: {
  commandId: string; userId: string; userName: string; machine: string; e3Project: string; lkinNode: string; totalSteps: number;
}): Promise<E3BridgeJournalEntry> {
  const e: E3BridgeJournalEntry = {
    id: crypto.randomUUID(), commandId: input.commandId, userId: input.userId,
    userName: input.userName.slice(0, 200), machine: input.machine.slice(0, 128),
    e3Project: input.e3Project.slice(0, 300), lkinNode: input.lkinNode.slice(0, 200),
    totalSteps: Math.max(0, Math.floor(input.totalSteps)), doneSteps: 0,
    status: 'RUNNING', outcome: 'Выполняется', startedAt: new Date().toISOString(), finishedAt: null,
  };
  const prisma = getPrisma();
  if (prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    const cols = ['id', 'commandId', 'userId', 'userName', 'machine', 'e3Project', 'lkinNode', 'totalSteps', 'doneSteps', 'status', 'outcome', 'startedAt', 'finishedAt'];
    const vals = Array.from({ length: 12 }, (_, i) => ph(d, i + 1)).join(', ') + ', NULL';
    await prisma.$executeRawUnsafe(
      `INSERT INTO ${q(d, 'E3BridgeJournal')} (${cols.map((c) => q(d, c)).join(', ')}) VALUES (${vals})`,
      e.id, e.commandId, e.userId, e.userName, e.machine, e.e3Project, e.lkinNode, e.totalSteps, e.doneSteps, e.status, e.outcome, e.startedAt,
    );
  } else {
    mem.set(e.commandId, e);
  }
  return e;
}

export async function recordApplyProgress(commandId: string, doneSteps: number, totalSteps?: number): Promise<void> {
  const done = Math.max(0, Math.floor(doneSteps));
  const prisma = getPrisma();
  if (prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    if (totalSteps !== undefined && totalSteps >= 0) {
      await prisma.$executeRawUnsafe(`UPDATE ${q(d, 'E3BridgeJournal')} SET ${q(d, 'doneSteps')} = ${ph(d, 1)}, ${q(d, 'totalSteps')} = ${ph(d, 2)} WHERE ${q(d, 'commandId')} = ${ph(d, 3)}`, done, Math.floor(totalSteps), commandId);
    } else {
      await prisma.$executeRawUnsafe(`UPDATE ${q(d, 'E3BridgeJournal')} SET ${q(d, 'doneSteps')} = ${ph(d, 1)} WHERE ${q(d, 'commandId')} = ${ph(d, 2)}`, done, commandId);
    }
    return;
  }
  const e = mem.get(commandId);
  if (e) { e.doneSteps = done; if (totalSteps !== undefined && totalSteps >= 0) e.totalSteps = Math.floor(totalSteps); }
}

export async function recordApplyFinish(commandId: string, status: Exclude<ApplyJournalStatus, 'RUNNING'>, outcome: string, doneSteps?: number): Promise<void> {
  const finishedAt = new Date().toISOString();
  const text = outcome.slice(0, 1000);
  const prisma = getPrisma();
  if (prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    if (doneSteps !== undefined) {
      await prisma.$executeRawUnsafe(`UPDATE ${q(d, 'E3BridgeJournal')} SET ${q(d, 'status')} = ${ph(d, 1)}, ${q(d, 'outcome')} = ${ph(d, 2)}, ${q(d, 'doneSteps')} = ${ph(d, 3)}, ${q(d, 'finishedAt')} = ${ph(d, 4)} WHERE ${q(d, 'commandId')} = ${ph(d, 5)}`, status, text, Math.max(0, Math.floor(doneSteps)), finishedAt, commandId);
    } else {
      await prisma.$executeRawUnsafe(`UPDATE ${q(d, 'E3BridgeJournal')} SET ${q(d, 'status')} = ${ph(d, 1)}, ${q(d, 'outcome')} = ${ph(d, 2)}, ${q(d, 'finishedAt')} = ${ph(d, 3)} WHERE ${q(d, 'commandId')} = ${ph(d, 4)}`, status, text, finishedAt, commandId);
    }
    return;
  }
  const e = mem.get(commandId);
  if (e) { e.status = status; e.outcome = text; if (doneSteps !== undefined) e.doneSteps = Math.max(0, Math.floor(doneSteps)); e.finishedAt = finishedAt; }
}

export async function listApplyJournal(opts: { userId?: string; lkinNode?: string; limit?: number } = {}): Promise<E3BridgeJournalEntry[]> {
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const prisma = getPrisma();
  if (prisma?.$queryRawUnsafe) {
    const d = await ensure(prisma);
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.userId) { params.push(opts.userId); where.push(`${q(d, 'userId')} = ${ph(d, params.length)}`); }
    if (opts.lkinNode) { params.push(opts.lkinNode); where.push(`${q(d, 'lkinNode')} = ${ph(d, params.length)}`); }
    params.push(limit);
    const cols = ['id', 'commandId', 'userId', 'userName', 'machine', 'e3Project', 'lkinNode', 'totalSteps', 'doneSteps', 'status', 'outcome', 'startedAt', 'finishedAt'];
    const sql = `SELECT ${cols.map((c) => q(d, c)).join(', ')} FROM ${q(d, 'E3BridgeJournal')} ` + (where.length ? `WHERE ${where.join(' AND ')} ` : '') + `ORDER BY ${q(d, 'startedAt')} DESC LIMIT ${ph(d, params.length)}`;
    const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
    return rows.map((r) => ({
      id: String(r.id), commandId: String(r.commandId), userId: String(r.userId),
      userName: String(r.userName || ''), machine: String(r.machine || ''),
      e3Project: String(r.e3Project || ''), lkinNode: String(r.lkinNode || ''),
      totalSteps: Number(r.totalSteps) || 0, doneSteps: Number(r.doneSteps) || 0,
      status: String(r.status) as ApplyJournalStatus, outcome: String(r.outcome || ''),
      startedAt: iso(r.startedAt), finishedAt: r.finishedAt ? iso(r.finishedAt) : null,
    }));
  }
  return [...mem.values()]
    .filter((e) => (!opts.userId || e.userId === opts.userId) && (!opts.lkinNode || e.lkinNode === opts.lkinNode))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit);
}
