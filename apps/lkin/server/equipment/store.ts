/**
 * «Оборудование» в базе: одна запись EquipmentRecord на установку или отдельное изделие.
 * Устройство записи и правила слияния — equipment/units/docs.ts.
 */
import { randomUUID } from 'node:crypto';
import { applyChanges, Clash, joinState, stamp, type Change, type OwnerRow, type ProjectState } from '../../equipment/units/docs.js';
import { positionsOf } from '../../equipment/units/positions.js';
import { boundElements, notifyExporters } from '../e3Impact.js';
import { AppError, broadcast, getPrisma, onDatabaseSwapped } from '../context.js';
import { withDbLock } from '../dbLock.js';
import { dropTags, giveTags, syncTags } from '../tags/service.js';
import { posId } from '../../equipment/units/ids.js';

export interface Actor { id: string | null; name: string }
const CHUNK = 300;
/** Пачка вставки в байтах: MySQL по умолчанию не принимает запрос больше 16 МБ */
const PACK_BYTES = 4_000_000;
export const MAX_BODY = 12_000_000;

function* parts<T>(list: T[], size = CHUNK): Generator<T[]> { for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size); }

/**
 * Разобранные записи последних проектов. Устареть они не могут: сначала читаются
 * отпечатки rev всех записей, а сами записи — только те, чей rev ещё не видели.
 * Откаченная запись в памяти тоже не мешает: её rev в базе больше не встретится.
 */
const seen = new Map<string, Map<string, OwnerRow>>();
const KEEP_PROJECTS = 4;
onDatabaseSwapped(() => seen.clear());

export async function readRows(db: any, projectId: string): Promise<OwnerRow[]> {
  const known = seen.get(projectId) || new Map<string, OwnerRow>();
  const heads: Array<{ id: string; rev: string }> = await db.equipmentRecord.findMany({ where: { projectId }, select: { id: true, rev: true } });
  const fresh = new Map<string, OwnerRow>();
  for (const part of parts(heads.filter((h) => !known.has(h.rev)).map((h) => h.id))) {
    const rows = await db.equipmentRecord.findMany({ where: { id: { in: part } }, select: { key: true, ord: true, rev: true, body: true } });
    for (const r of rows) fresh.set(r.rev, { key: r.key, ord: r.ord, rev: r.rev, doc: JSON.parse(r.body) });
  }
  const out = new Map<string, OwnerRow>();
  // Запись, которую успели изменить между двумя чтениями, пришла уже с новым rev
  for (const h of heads) { const r = known.get(h.rev); if (r) out.set(h.rev, r); }
  for (const [rev, r] of fresh) out.set(rev, r);
  seen.delete(projectId); seen.set(projectId, out);
  while (seen.size > KEEP_PROJECTS) seen.delete(seen.keys().next().value!);
  return [...out.values()].sort((a, b) => a.ord - b.ord || (a.key < b.key ? -1 : 1));
}

export async function readState(db: any, projectId: string): Promise<ProjectState> { return joinState(await readRows(db, projectId)); }

/** Строка, меняющаяся вместе с составом: документы по ней видят, что данные обновились */
export async function equipmentMark(db: any, projectId: string): Promise<string> {
  const heads = await db.equipmentRecord.findMany({ where: { projectId }, select: { rev: true }, orderBy: { key: 'asc' } });
  return `${heads.length}:${stamp(heads.map((h: any) => h.rev))}`;
}

const SECS = new Set(['add', 'ok', 'edits', 'del', 'rep', 'cat', 'hold', 'same']);
const isKey = (x: unknown): x is string => typeof x === 'string' && /^[^\s/#|]{1,150}$/.test(x);
/** Прислано окном программы, но проверяем как чужое: в базу попадает только то, что программа умеет прочитать */
export function cleanChanges(raw: unknown): Change[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100_000) throw new AppError(400, 'Нет изменений');
  const bad = () => new AppError(400, 'Изменение не читается. Обновите окно и повторите');
  return raw.map((c: any): Change => {
    if (!c || !isKey(c.key)) throw bad();
    if (c.op === 'new') {
      const d = c.doc, s = d?.src;
      if ((d?.kind !== 'unit' && d?.kind !== 'solo') || !s || typeof s !== 'object' || !Array.isArray(d.add)) throw bad();
      if (d.kind === 'unit' && !Array.isArray(s.m?.lines) && !Array.isArray(s.o?.els)) throw bad();
      return { op: 'new', key: c.key, ord: Math.trunc(Number(c.ord)) || 0, doc: d };
    }
    if (c.op === 'drop') return { op: 'drop', key: c.key, ord: 0, mark: String(c.mark || '') };
    if (c.op === 'src' && c.src && typeof c.src === 'object') return { op: 'src', key: c.key, was: String(c.was || ''), now: stamp(c.src), src: c.src };
    if (c.op === 'set' && SECS.has(c.sec) && typeof c.at === 'string' && c.at) return { op: 'set', key: c.key, sec: c.sec, at: c.at, was: c.was ?? undefined, now: c.now ?? undefined };
    throw bad();
  });
}

/** Принесены ли данные из файлов: на это отдельное право «Импорт из бланков» */
export const fromFiles = (list: Change[]): boolean => list.some((c) => (c.op === 'new' ? !!(c.doc.src.o || c.doc.src.m) : c.op === 'src' && !!(c.src.o || c.src.m)));

/** Загрузка файла задела позиции, стоящие в схеме E3: об этом узнаёт тот, кто их выгружал */
async function tellExporters(projectId: string, before: ProjectState, after: ProjectState, actorId: string | null): Promise<void> {
  const db = getPrisma();
  if (!(await boundElements(db, projectId)).length) return;
  const marks = (S: ProjectState) => new Map(positionsOf(projectId, S).map((p) => [p.id, stamp([p.name, p.brand, p.groups, p.insideId])]));
  const a = marks(before), b = marks(after);
  await notifyExporters(db, projectId, new Set([...a].filter(([id, m]) => b.get(id) !== m).map(([id]) => id)), actorId);
}

export interface SaveInput { changes: Change[]; give: string[]; drop: string[]; /** Номер правки: своё окно узнаёт по нему себя */ op?: string }

/**
 * Записать изменения состава внутри чужой транзакции, под замком `tags:<проект>`.
 * Теги после этого приводит тот, кто звал. `tell` вызывают, когда транзакция закончилась.
 */
export async function writeChanges(tx: any, projectId: string, changes: Change[], actor: Actor): Promise<{ revs: Record<string, string>; same: Record<string, any>; tell: (() => Promise<unknown>) | null }> {
  const rows = new Map((await readRows(tx, projectId)).map((r) => [r.key, r]));
  let next: Map<string, OwnerRow | null>;
  try { next = applyChanges(rows, changes); } catch (e) {
    if (e instanceof Clash) throw new AppError(409, `Это место уже изменил другой сотрудник: ${e.key}. Показаны свежие данные, повторите правку`);
    throw e;
  }
  const lost = () => new AppError(409, 'Состав только что изменил другой сотрудник. Показаны свежие данные, повторите правку');
  const revs: Record<string, string> = {}, gone: string[] = [], made: any[] = [], now = new Date();
  for (const [key, r] of next) {
    const was = rows.get(key);
    if (!r) { if (was) gone.push(was.rev); continue; }
    const rev = randomUUID(), body = JSON.stringify(r.doc);
    if (Buffer.byteLength(body) > MAX_BODY) throw new AppError(413, `Установка ${key} слишком большая для записи`);
    revs[key] = rev;
    if (!was) { made.push({ projectId, key, ord: r.ord, rev, body, updatedByName: actor.name, createdAt: now, updatedAt: now }); continue; }
    const done = await tx.equipmentRecord.updateMany({ where: { projectId, key, rev: was.rev }, data: { rev, body, updatedByName: actor.name, updatedAt: now } });
    if (done.count !== 1) throw lost();
  }
  for (const part of parts(gone)) if ((await tx.equipmentRecord.deleteMany({ where: { projectId, rev: { in: part } } })).count !== part.length) throw lost();
  let batch: any[] = [], size = 0;
  const flush = async () => { if (!batch.length) return; try { await tx.equipmentRecord.createMany({ data: batch }); } catch (e: any) { if (e?.code === 'P2002') throw lost(); throw e; } batch = []; size = 0; };
  for (const m of made) { if (batch.length >= CHUNK || size + m.body.length * 2 > PACK_BYTES) await flush(); batch.push(m); size += m.body.length * 2; }
  await flush();
  const after = joinState([...new Map<string, OwnerRow | null>([...rows, ...next]).values()].filter((r): r is OwnerRow => !!r)), same = after.same;
  const tell = fromFiles(changes) ? () => tellExporters(projectId, joinState([...rows.values()]), after, actor.id) : null;
  return { revs, same, tell };
}
/** Окна «Оборудования» перечитывают задетое */
export function announceChanges(projectId: string, changes: Change[], actor: Actor, op = ''): void {
  const keys = [...new Set(changes.map((c) => c.key))];
  broadcast('equipment:changed', { projectId, by: actor.name, op, keys: keys.length <= 60 ? keys : [] });
}

/**
 * Записать правку целиком или не записать ничего. Разошлось с коллегой — 409,
 * окно перечитывает состав и говорит, где.
 */
export async function saveChanges(projectId: string, input: SaveInput, actor: Actor): Promise<{ revs: Record<string, string> }> {
  // Замок общий с «Тегами»: номера тегов считаются по составу, и двое сразу дали бы один номер дважды
  const { revs, tell } = await withDbLock<Awaited<ReturnType<typeof writeChanges>>>(`tags:${projectId}`, () => getPrisma().$transaction(async (tx: any) => {
    const done = await writeChanges(tx, projectId, input.changes, actor);
    const ids = (keys: string[]) => keys.map((k) => posId(projectId, done.same[k] || k));
    if (input.drop.length) await dropTags(tx, projectId, ids(input.drop), actor);
    await syncTags(tx, projectId, actor);
    if (input.give.length) await giveTags(tx, projectId, ids(input.give), actor);
    return done;
  }, { timeout: 120_000, maxWait: 20_000 }));
  void tell?.().catch((e) => console.error('[E3] Уведомление о загрузке не отправлено:', e?.message || e));
  announceChanges(projectId, input.changes, actor, input.op);
  broadcast('tags:changed', { projectId });
  return { revs };
}
