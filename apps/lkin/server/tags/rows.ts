/**
 * Теги проекта в базе: чтение в строки `TagRow` и запись разницы.
 *
 * Тег лежит в общей таблице `Tag`: её читают «Менеджмент», «Документооборот», «Конструктор», «Бланки».
 * Для них полный тег стоит в `identifier`, марка в `brand`, наименование в `metadata.mainName`, а всё, что
 * нужно только «Тегам», в `positionId`, `tagStatus`, `innerCode`, `projectCode` и JSON `tagInfo`.
 *
 * Пишется только разница и пачками: загрузка приносит тысячи позиций, а база на другом компьютере.
 * `metadata` целиком не переписывается никогда: рядом в ней живут этапы закупки, и правят их без нашего замка.
 */
import { getDialect, type Dialect } from '../ddl.js';
import { clientDialect } from '../schemaRuntime.js';
import { tagCodeKey } from '../tagCodeKey.js';
import { parseMetadata, recordChangeSets, TAG_CHANGE_KIND, TAG_SOURCE, type TagChangeEntry, type TagChangeSet } from '../tagHistory.js';
import { className } from '../../shared/tags/classes.js';
import { fullTag, NO_TAG, STATE_NAMES } from '../../shared/tags/model.js';
import { nameOf } from '../../shared/tags/names.js';
import type { TagSettings } from '../../shared/tags/settings.js';
import type { Actuality, TagRow, TagState } from '../../shared/tags/types.js';

const COLUMNS = { id: true, version: true, brand: true, metadata: true, positionId: true, tagStatus: true, innerCode: true, projectCode: true, tagInfo: true } as const;
const ACTS = new Set<string>(['actual', 'info', 'warning', 'critical', 'draft']);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Короткие имена: строк тысячи, и каждая ездит в базу целиком */
interface Info { n?: string; s?: string; k?: string; f?: string; i?: string; b?: string; o?: number; g?: string; rk?: string; rp?: string; rn?: number; q?: string; qt?: string; kp?: string; was?: string; iss?: 1 }
const infoOf = (r: TagRow): Info => ({
  n: r.name || undefined, s: r.spec || undefined, k: r.kind || undefined, f: r.file || undefined, i: r.nick || undefined, b: r.brought || undefined, o: r.order || undefined,
  g: r.origin || undefined, rk: r.ruleKind || undefined, rp: r.rulePrefix || undefined, rn: r.ruleNumber || undefined,
  q: r.question || undefined, qt: r.questionTo || undefined, kp: r.kept || undefined, was: r.old || undefined, iss: r.issued ? 1 : undefined,
});
export function rowOf(t: any): TagRow {
  const meta = parseMetadata(t.metadata), x = parseMetadata(t.tagInfo) as Info;
  return {
    id: String(t.id), version: Number(t.version) || 1, pos: str(t.positionId), code: str(t.innerCode), state: str(t.tagStatus) as TagState, proj: str(t.projectCode),
    origin: str(x.g) as TagRow['origin'], ruleKind: str(x.rk), rulePrefix: str(x.rp), ruleNumber: Number(x.rn) || 0, order: Number(x.o) || 0,
    question: str(x.q) as TagRow['question'], questionTo: str(x.qt), kept: str(x.kp), issued: !!x.iss, old: str(x.was),
    act: ACTS.has(meta.actuality) ? meta.actuality as Actuality : 'none', comments: Array.isArray(meta.descriptions) ? meta.descriptions.length : 0,
    name: str(x.n), brand: str(t.brand), spec: str(x.s), nick: str(x.i), file: str(x.f), kind: str(x.k), brought: str(x.b),
  };
}

export async function readRows(db: any, projectId: string): Promise<TagRow[]> {
  const rows = await db.tag.findMany({ where: { projectId, positionId: { not: null } }, select: COLUMNS });
  return rows.map(rowOf).sort((a: TagRow, b: TagRow) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

const chunks = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const q = (d: Dialect, id: string): string => (d === 'mysql' ? `\`${id}\`` : `"${id}"`);
const SOME = 200;

type Cell = string | null;
interface Patch { id: string; set: Record<string, Cell>; /** Ключи metadata, которые принадлежат «Тегам» */ meta: Record<string, string> }

/**
 * Разные значения многим тегам одним запросом. Сырой SQL минует общий рост версии (server/versionBump.ts),
 * поэтому версия и время правки ставятся здесь же.
 */
async function patchTags(tx: any, patches: Patch[]): Promise<void> {
  const d = clientDialect(tx, getDialect());
  for (const part of chunks(patches, SOME)) {
    const values: unknown[] = [], sets: string[] = [], cols = new Set(part.flatMap((p) => Object.keys(p.set))), keys = new Set(part.flatMap((p) => Object.keys(p.meta)));
    for (const c of cols) {
      const mine = part.filter((p) => c in p.set);
      sets.push(`${q(d, c)} = CASE ${q(d, 'id')} ${mine.map((p) => { values.push(p.id, p.set[c]); return 'WHEN ? THEN ?'; }).join(' ')} ELSE ${q(d, c)} END`);
    }
    if (keys.size) {
      const m = q(d, 'metadata'), mine = part.filter((p) => Object.keys(p.meta).length);
      const cases = mine.map((p) => {
        values.push(p.id);
        const list = Object.entries(p.meta).map(([k, v]) => { values.push(v); return `'$.${k}', ?`; });
        return `WHEN ? THEN JSON_SET(CASE WHEN JSON_VALID(${m}) = 1 THEN ${m} ELSE '{}' END, ${list.join(', ')})`;
      });
      sets.push(`${m} = CASE ${q(d, 'id')} ${cases.join(' ')} ELSE ${m} END`);
    }
    if (!sets.length) continue;
    sets.push(`${q(d, 'version')} = ${q(d, 'version')} + 1`, `${q(d, 'updatedAt')} = ?`);
    values.push(new Date(), ...part.map((p) => p.id));
    await tx.$executeRawUnsafe(`UPDATE ${q(d, 'Tag')} SET ${sets.join(', ')} WHERE ${q(d, 'id')} IN (${part.map(() => '?').join(', ')})`, ...values);
  }
}

export interface SaveContext { projectId: string; userId: string | null; settings: TagSettings; prefix: string; /** Убранные черновики помнят, к какому тегу вернуться */ keep?: (row: TagRow) => void; /** Прежние настройки и код, если меняются они сами: сравнить надо каждый тег */ from?: { settings: TagSettings; prefix: string } }

/** Записать разницу между прочитанным и рассчитанным. Возвращает изменившиеся строки и id убранных. */
export async function saveRows(tx: any, was: readonly TagRow[], now: readonly TagRow[], c: SaveContext): Promise<{ changed: TagRow[]; removed: string[] }> {
  const { projectId, from } = c, before = new Map(was.map((r) => [r.id, r])), left = new Set(now.map((r) => r.id));
  type Look = { shown: (r: TagRow) => string; named: (r: TagRow) => string };
  const look = (rows: readonly TagRow[], settings: TagSettings, prefix: string): Look => {
    const codes = new Set(rows.map((r) => r.code));
    return { shown: (r) => fullTag(r, settings, prefix), named: (r) => nameOf(r, settings.names, (code) => codes.has(code)) };
  };
  const old = look(was, from?.settings ?? c.settings, from?.prefix ?? c.prefix), cur = look(now, c.settings, c.prefix);
  const key = (r: TagRow, l = cur): Cell => (r.state === 'void' || !l.shown(r) ? null : tagCodeKey(l.shown(r)));
  const columns = (r: TagRow, l = cur): Record<string, Cell> => ({
    identifier: l.shown(r) || NO_TAG, codeKey: key(r, l), brand: r.brand || null, positionId: r.pos, tagStatus: r.state, innerCode: r.code, projectCode: r.proj || null, tagInfo: JSON.stringify(infoOf(r)),
  });
  const removed = was.filter((r) => !left.has(r.id)), changed = now.filter((r) => { const b = before.get(r.id); return b && (from || b !== r); }), added = now.filter((r) => !before.has(r.id));

  // Черновик исчез вместе с позицией. Если к нему уже что-то приложили, строка остаётся без позиции и вернётся вместе с ней
  const ids = removed.map((r) => r.id), busy = new Set<string>();
  for (const part of chunks(ids, 400)) {
    const rows = await tx.tag.findMany({ where: { id: { in: part } }, select: { id: true, metadata: true, _count: { select: { mainFiles: true, additionalFiles: true } } } });
    for (const t of rows) {
      const m = parseMetadata(t.metadata);
      if (t._count.mainFiles || t._count.additionalFiles || m.procurement && Object.keys(m.procurement).length || m.descriptions?.length) busy.add(t.id);
    }
    for (const r of await tx.docRegisterItemTag.findMany({ where: { tagId: { in: part } }, select: { tagId: true } })) busy.add(r.tagId);
  }
  for (const part of chunks(ids.filter((id) => !busy.has(id)), 400)) await tx.tag.deleteMany({ where: { id: { in: part } } });
  await patchTags(tx, [...busy].map((id) => ({ id, set: { positionId: null, codeKey: null, tagStatus: 'void' }, meta: {} })));
  for (const r of removed) if (busy.has(r.id)) c.keep?.(r);

  // Коды могут поменяться местами, поэтому сначала освобождаются все прежние ключи
  const moved = changed.filter((r) => key(r) !== key(before.get(r.id)!, old)).map((r) => r.id);
  for (const part of chunks(moved, 400)) await tx.tag.updateMany({ where: { id: { in: part } }, data: { codeKey: null } });

  // Тот же код уже завели в другой программе: новый тег встаёт на его место вместе с файлами и закупкой
  const taken = new Map<string, string>(), known = new Set<string>(), keys = [...added, ...changed.filter((r) => moved.includes(r.id))].map((r) => key(r)).filter((k): k is string => !!k);
  for (const part of chunks(keys, 400)) for (const t of await tx.tag.findMany({ where: { projectId, codeKey: { in: part } }, select: { id: true, codeKey: true } })) taken.set(t.codeKey, t.id);
  for (const part of chunks(added.map((r) => r.id), 400)) for (const t of await tx.tag.findMany({ where: { projectId, id: { in: part } }, select: { id: true } })) known.add(t.id);
  const adopt = new Map<string, string>();
  for (const r of added) { const id = taken.get(key(r) ?? ''); if (id && !known.has(r.id)) { adopt.set(r.id, id); taken.delete(key(r)!); } }
  // На место занятого кода встал наш прежний тег: чужая строка остаётся со своим кодом, но ключ отдаёт
  for (const part of chunks([...taken.values()], 400)) await tx.tag.updateMany({ where: { id: { in: part } }, data: { codeKey: null } });

  const renamed = new Map<TagRow, TagRow>();
  for (const r of added) { const id = adopt.get(r.id); if (id) renamed.set(r, { ...r, id }); }
  const real = (r: TagRow) => renamed.get(r) ?? r, fresh = added.map(real), exists = new Set([...known, ...adopt.values()]);

  for (const part of chunks(fresh.filter((r) => !exists.has(r.id)), 500)) {
    await tx.tag.createMany({ data: part.map((r) => ({ id: r.id, projectId, ...columns(r), metadata: JSON.stringify({ mainName: cur.named(r) }) })) });
  }
  const patches = fresh.filter((r) => exists.has(r.id)).map((r): Patch => ({ id: r.id, set: columns(r), meta: { mainName: cur.named(r) } }));
  for (const r of changed) {
    const b = before.get(r.id)!, a = columns(b, old), z = columns(r), set: Record<string, Cell> = {}, meta: Record<string, string> = {};
    for (const k of Object.keys(z)) if (a[k] !== z[k]) set[k] = z[k];
    if (moved.includes(r.id)) set.codeKey = z.codeKey;
    if (old.named(b) !== cur.named(r)) meta.mainName = cur.named(r);
    if (b.act !== r.act) meta.actuality = r.act;
    if (Object.keys(set).length || Object.keys(meta).length) patches.push({ id: r.id, set, meta });
  }
  await patchTags(tx, patches);

  const sets: TagChangeSet[] = removed.map((r) => ({ tagId: r.id, entries: [{ kind: TAG_CHANGE_KIND.deleted, field: 'identifier', before: old.shown(r) || NO_TAG, after: null }] }));
  for (const r of fresh) sets.push({ tagId: r.id, entries: [{ kind: TAG_CHANGE_KIND.created, field: 'identifier', before: null, after: cur.shown(r) || NO_TAG }] });
  for (const r of changed) sets.push({ tagId: r.id, entries: diff(before.get(r.id)!, r, old.shown(before.get(r.id)!), cur.shown(r)) });
  await recordChangeSets(tx, { projectId, userId: c.userId, source: TAG_SOURCE.tags }, sets);

  const touched = new Set(patches.map((p) => p.id));
  return { removed: ids, changed: [...fresh, ...changed.filter((r) => touched.has(r.id))].map((r) => (touched.has(r.id) && before.has(r.id) ? { ...r, version: r.version + 1 } : r)) };
}

const asked = (r: TagRow): string | null => (r.question === 'gone' ? 'Позиции больше нет' : r.question === 'brand' ? `Марка ${r.brand} → ${r.questionTo}` : r.question === 'type' ? `Тип: ${className(r.questionTo).toLowerCase()}` : null);
function diff(a: TagRow, b: TagRow, wasTag: string, tag: string): TagChangeEntry[] {
  const out: TagChangeEntry[] = [];
  const put = (field: string, before: string | null, after: string | null) => { if ((before || null) !== (after || null)) out.push({ kind: TAG_CHANGE_KIND.changed, field, before: before || null, after: after || null }); };
  put('identifier', wasTag, tag);
  // Тег компании под тегом проекта тоже видят: его смена не должна пройти молча
  if (a.proj && b.proj) put('innerCode', a.code, b.code);
  put('tagStatus', STATE_NAMES[a.state], STATE_NAMES[b.state]);
  put('question', asked(a), asked(b));
  put('brand', a.brand, b.brand);
  if (a.act !== b.act) put('actuality', a.act, b.act);
  return out;
}
