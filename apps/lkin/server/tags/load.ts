/**
 * Загрузка тегов из Excel: проверить, записать, отменить.
 *
 * План считается дважды: для окна и ещё раз под замком. Записывается только то, что человек видел:
 * если за это время данные изменились, отпечаток не сойдётся и окно покажет новый план.
 * Новые элементы и теги пишутся одной транзакцией: не бывает элемента без тега из файла.
 */
import { createHash, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { addElements, removeElements, type MadeElement, type NewElement } from '../../equipment/units/addElement.js';
import type { Change } from '../../equipment/units/docs.js';
import { posId } from '../../equipment/units/ids.js';
import { planLoad, setTags, sheetItems, type LoadChoice, type LoadInput, type LoadNote, type LoadPlan, type LoadReply, type RestRow, type SheetItem, type UndoCount } from '../../shared/tags/excel.js';
import type { TagRow } from '../../shared/tags/types.js';
import { AppError } from '../context.js';
import { readPositions } from '../equipment/positions.js';
import { readRows as readOwners, writeChanges, type Actor } from '../equipment/store.js';
import { buildSheet, readSheet, type ReadSheet } from './loadFile.js';
import { readRows, saveRows } from './rows.js';
import { changeTags, dropTags, giveTags, readBook, syncTags, type TagBook, type TagChanges } from './service.js';

const KIND = 'excel', KEEP = 30;
type Before = Pick<TagRow, 'proj' | 'origin' | 'ruleKind' | 'rulePrefix' | 'ruleNumber' | 'state' | 'old'>;
// Позицию могут удалить, завести заново или вернуть прежний текст тега. Для отмены сверяем и саму запись.
interface Saved { tagMark: string }
interface Snapshot { tags: Array<Saved & { pos: string; was: Before | null; now: string }>; made: Array<MadeElement & Saved> }
export interface LoadDone extends TagChanges { equipment: Change[]; restFile: string; restCount: number }

// На MariaDB весь снимок должен пройти одним пакетом даже для таблицы из 10 000 позиций.
const pack = promisify(gzip), unpack = promisify(gunzip);
async function encodeSnapshot(s: Snapshot): Promise<string> {
  const text = JSON.stringify(s);
  return text.length < 500_000 ? text : JSON.stringify({ gzip: (await pack(text)).toString('base64') });
}
async function decodeSnapshot(text: string): Promise<Snapshot> {
  const data = JSON.parse(text);
  return data.gzip ? JSON.parse((await unpack(Buffer.from(data.gzip, 'base64'))).toString()) : data;
}

const bytesOf = (file: string): Buffer => { const b = Buffer.from(String(file || ''), 'base64'); if (!b.length) throw new AppError(400, 'Файл пустой'); if (b.length > 20_000_000) throw new AppError(413, 'Файл больше 20 МБ'); return b; };
async function state(db: any, projectId: string) {
  const [book, rows, positions, project] = await Promise.all([readBook(db, projectId), readRows(db, projectId), readPositions(db, projectId), db.project.findUnique({ where: { id: projectId }, select: { code: true, name: true } })]);
  return { book, rows, positions, project: { id: projectId, code: String(project?.code || ''), name: String(project?.name || '') } };
}
type State = Awaited<ReturnType<typeof state>>;

export type TemplateScope = 'all' | 'empty' | 'pick';
/** Шаблон с данными проекта: весь, только без тегов или выбранные позиции */
export async function template(db: any, projectId: string, scope: TemplateScope, pick: string[]): Promise<{ name: string; file: string; rows: number }> {
  const s = await state(db, projectId), want = new Set(pick), items = sheetItems(s.rows, s.positions, s.book.settings, s.book.prefix).filter((i) => (scope === 'pick' ? want.has(i.pos) : scope === 'empty' ? !i.tag : true));
  if (!items.length) throw new AppError(409, scope === 'empty' ? 'Теги уже есть у всех позиций' : 'В проекте пока нет позиций: сначала загрузите оборудование');
  const bytes = await buildSheet({ project: s.project, rows: items.map((i) => ({ ...i, id: i.pos, why: '' })), base: baseOf(items), own: !!s.book.settings.project.company, rest: false });
  return { name: `Теги ${s.project.code || s.project.name}.xlsx`, file: bytes.toString('base64'), rows: items.length };
}
const baseOf = (items: readonly SheetItem[]) => Object.fromEntries(items.map((i) => [i.pos, { unit: i.unit, name: i.name, no: i.no, tag: i.tag }]));

async function opened(input: LoadInput, projectId: string): Promise<ReadSheet> {
  const f = await readSheet(bytesOf(input.file), input.columns);
  if (f.projectId && f.projectId !== projectId) throw new AppError(409, `Файл выгружен из другого проекта${f.projectName ? `: ${f.projectName}` : ''}`);
  return f;
}
const work = (f: ReadSheet, s: State, choice: LoadChoice, mayCreate: boolean): LoadPlan => planLoad(f.rows, f.base, s.rows, s.positions, s.book.settings, s.book.prefix, choice, mayCreate);
// У новых элементов pos пуст. Отличать надо и установку, и название, и состояния тегов на момент проверки.
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function markOf(p: LoadPlan, s: State): string {
  const live = new Map(s.rows.filter((r) => r.state !== 'void').map((r) => [r.pos, [r.id, r.version]]));
  return digest([s.project.id, s.book.version, s.book.prefix, p.rows.map((l) => [l, live.get(l.pos), live.get(l.unitPos ?? '')])]);
}

export async function plan(db: any, projectId: string, input: LoadInput, mayCreate: boolean): Promise<LoadReply> {
  const f = await opened(input, projectId), s = await state(db, projectId), p = work(f, s, input.choice, mayCreate);
  return { plan: p, mark: markOf(p, s), ours: f.ours, heads: f.heads, columns: f.columns, sample: f.sample };
}

const before = ({ proj, origin, ruleKind, rulePrefix, ruleNumber, state: st, old }: TagRow): Before => ({ proj, origin, ruleKind, rulePrefix, ruleNumber, state: st, old });
// Новый расчёт меняет порядок и марку изделия, отчего растёт версия. Отменяем только свои поля тега.
const tagMark = (r: TagRow) => digest([r.id, r.issued, before(r)]);
const save = (tx: any, projectId: string, actor: Actor, book: TagBook, was: TagRow[], now: TagRow[]) => saveRows(tx, was, now, { projectId, userId: actor.id, settings: book.settings, prefix: book.prefix });
/** Одну строку за загрузку пишут до трёх раз: окну нужен последний вид */
const merge = (list: Array<{ changed: TagRow[]; removed: string[] }>) => { const m = new Map<string, TagRow>(), gone = new Set<string>(); for (const d of list) { for (const r of d.changed) { m.set(r.id, r); gone.delete(r.id); } for (const id of d.removed) { gone.add(id); m.delete(id); } } return { changed: [...m.values()], removed: [...gone] }; };

export async function apply(db: any, projectId: string, input: LoadInput, mark: string, actor: Actor, mayCreate: boolean): Promise<LoadDone> {
  // Файл разбирается до замка: пока он читается, остальные работают
  const f = await opened(input, projectId);
  return changeTags(db, projectId, async (tx) => {
    const s = await state(tx, projectId), p = work(f, s, input.choice, mayCreate), { book } = s;
    if (markOf(p, s) !== mark) throw new AppError(409, 'Пока вы проверяли, теги в проекте изменились. Показана новая проверка, посмотрите её ещё раз');
    const lines = p.rows.filter((l) => l.kind === 'change' || l.kind === 'clear'), fresh = p.rows.filter((l) => l.kind === 'new');
    if (!lines.length && !fresh.length) throw new AppError(409, 'В файле нет изменений для записи');
    const parts: Array<{ changed: TagRow[]; removed: string[] }> = [], had = new Map(s.rows.filter((r) => r.state !== 'void').map((r) => [r.pos, r]));

    // 1. Теги тех, кто уже есть: освободившийся тег может понадобиться новому элементу
    parts.push(await save(tx, projectId, actor, book, s.rows, setTags(s.rows, lines)));

    // 2. Новые элементы и позиции, которым тег обещали позже
    const place = new Map(s.positions.map((x) => [x.id, x])), waits = new Set(lines.filter((l) => l.kind === 'change' && !had.has(l.pos)).map((l) => l.pos));
    let changes: Change[] = [], made: MadeElement[] = [];
    if (fresh.length) {
      const owners = new Map((await readOwners(tx, projectId)).map((r) => [r.key, r]));
      const list = fresh.map((l): NewElement => ({ owner: place.get(l.unitPos!)?.key ?? '', letter: l.letter!, name: l.name, tag: l.now, file: input.name }));
      if (list.some((e) => !owners.has(e.owner))) throw new AppError(409, 'Состав установки изменился. Проверьте файл ещё раз');
      ({ changes, made } = addElements(owners, list, () => randomBytes(5).toString('hex')));
      if (made.length !== fresh.length) throw new AppError(409, 'Не все новые элементы удалось завести. Ничего не записано');
      await writeChanges(tx, projectId, changes, actor);
      parts.push(await syncTags(tx, projectId, { id: actor.id }));
    }
    if (waits.size) {
      // Деталь ждёт своего агрегата: тег получают оба
      const give = new Set(waits);
      for (const id of waits) for (let up = place.get(id)?.parentId; up && !give.has(up) && place.get(up)?.hold; up = place.get(up)?.parentId) give.add(up);
      parts.push(await giveTags(tx, projectId, [...give], { id: actor.id }));
    }

    // 3. Их теги из файла
    if (fresh.length || waits.size) {
      const now = await readRows(tx, projectId), live = new Map(now.filter((r) => r.state !== 'void').map((r) => [r.pos, r])), born = new Set(made.map((m) => posId(projectId, m.key)));
      const want = [...made.map((m) => ({ ...fresh[m.at], kind: 'change' as const, pos: posId(projectId, m.key) })), ...lines.filter((l) => waits.has(l.pos))];
      const lost = want.find((l) => !live.has(l.pos));
      if (lost) throw new AppError(409, `Не удалось дать тег: ${lost.unit}, ${lost.name}. Ничего не записано`);
      const grown = new Set(changes.flatMap((c) => (c.op === 'new' && c.doc.kind === 'unit' ? [posId(projectId, c.key)] : [])));
      // Изделие стало установкой с составом: марка у него прежняя, спрашивать о ней не о чем
      const next = setTags(now, want).map((r) => (grown.has(r.pos) && r.question === 'brand' && had.get(r.pos)?.question !== 'brand' ? { ...r, brand: r.questionTo, question: '' as const, questionTo: '' } : born.has(r.pos) && r.origin !== 'hand' ? { ...r, origin: 'hand' as const, ruleKind: '', rulePrefix: '', ruleNumber: 0 } : r));
      parts.push(await save(tx, projectId, actor, book, now, next));
    }

    const saved = new Map((await readRows(tx, projectId)).filter((r) => r.state !== 'void').map((r) => [r.pos, r]));
    const written = (pos: string, value: string): Saved => {
      const r = saved.get(pos);
      if (!r || r.proj !== value) throw new AppError(409, 'Теги изменились при записи. Ничего не сохранено, проверьте файл ещё раз');
      return { tagMark: tagMark(r) };
    };
    const snap: Snapshot = {
      tags: lines.map((l) => ({ pos: l.pos, was: had.has(l.pos) ? before(had.get(l.pos)!) : null, now: l.now, ...written(l.pos, l.now) })),
      made: made.map((m) => ({ ...m, ...written(posId(projectId, m.key), fresh[m.at].now) })),
    };
    const n = { changed: lines.filter((l) => l.kind === 'change').length, made: fresh.length, cleared: lines.filter((l) => l.kind === 'clear').length }, at = new Date();
    await tx.tagImportBatch.create({ data: { projectId, kind: KIND, status: 'applied', fileName: input.name.slice(0, 180), sha256: createHash('sha256').update(bytesOf(input.file)).digest('hex'), summaryJson: JSON.stringify(n), snapshotJson: await encodeSnapshot(snap), createdById: actor.id, createdByName: actor.name, appliedById: actor.id, appliedByName: actor.name, appliedAt: at } });
    await trim(tx, projectId);

    // В остатке нужен код найденной позиции, даже если при сортировке скрытые коды сдвинулись.
    // Установка могла сменить тег в принятой части файла. Значение тега при выгрузке сохраняем для сверки.
    const src = new Map(f.rows.map((r) => [r.n, r])), base = { ...f.base };
    const rest: RestRow[] = [];
    for (const l of p.rows) {
      const row = src.get(l.n);
      if (!row || l.follows || (l.kind !== 'ask' && l.kind !== 'error')) continue;
      const id = l.pos || row.id, unit = (l.unitPos && saved.get(l.unitPos)?.proj) || row.unit;
      if (l.pos) {
        const previous = Object.hasOwn(f.base, id) ? f.base[id] : { name: row.name, no: row.no, tag: l.was };
        base[id] = { ...previous, unit };
      }
      rest.push({ ...row, id, unit, why: l.why });
    }
    const restFile = rest.length ? (await buildSheet({ project: s.project, rows: rest, base, own: false, rest: true })).toString('base64') : '';
    const note = [n.changed ? `Изменено тегов: ${n.changed}` : '', n.made ? `Новых элементов: ${n.made}` : '', n.cleared ? `Снято тегов: ${n.cleared}` : '', rest.length ? `Не загружено строк: ${rest.length}` : ''].filter(Boolean).join('. ');
    return { ...merge(parts), note, equipment: changes, restFile, restCount: rest.length };
  });
}
/** Для отмены хватает последних загрузок: у старых остаётся только строка в списке */
async function trim(tx: any, projectId: string): Promise<void> {
  const old = await tx.tagImportBatch.findMany({ where: { projectId, kind: KIND }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: KEEP, select: { id: true } });
  if (old.length) await tx.tagImportBatch.updateMany({ where: { id: { in: old.map((x: any) => x.id) } }, data: { snapshotJson: '' } });
}

export async function history(db: any, projectId: string): Promise<LoadNote[]> {
  const rows = await db.tagImportBatch.findMany({ where: { projectId, kind: KIND }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: KEEP, select: { id: true, fileName: true, status: true, summaryJson: true, appliedAt: true, appliedByName: true } });
  return rows.map((r: any) => { let n: any = {}; try { n = JSON.parse(r.summaryJson); } catch { /* старая запись */ } return { id: r.id, name: r.fileName, at: new Date(r.appliedAt).toISOString(), who: r.appliedByName, changed: n.changed || 0, made: n.made || 0, cleared: n.cleared || 0, undone: r.status === 'rolledback' }; });
}

/** Что вернёт отмена. Своё с тех пор изменённое, утверждённое заново и выданное не трогаем */
async function undoWork(db: any, projectId: string, id: string) {
  const batch = await db.tagImportBatch.findUnique({ where: { id } });
  if (!batch || batch.projectId !== projectId || batch.kind !== KIND) throw new AppError(404, 'Этой загрузки нет в списке');
  if (batch.status === 'rolledback') throw new AppError(409, 'Эта загрузка уже отменена');
  if (!batch.snapshotJson) throw new AppError(409, 'Загрузка слишком старая, отменить её нельзя');
  const snap = await decodeSnapshot(batch.snapshotJson), book = await readBook(db, projectId), rows = await readRows(db, projectId), owners = new Map((await readOwners(db, projectId)).map((r) => [r.key, r]));
  const live = new Map(rows.filter((r) => r.state !== 'void').map((r) => [r.pos, r]));
  const untouched = (r: TagRow | undefined, saved: Saved) => !!r && tagMark(r) === saved.tagMark;
  const free = snap.made.filter((m) => {
    const r = live.get(posId(projectId, m.key));
    return r && untouched(r, m) && r.state === 'draft' && !r.issued && !r.comments && r.act === 'none';
  });
  const { changes, kept } = removeElements(owners, free), stay = new Set(kept);
  const gone = new Set(free.filter((m) => !stay.has(m.key)).map((m) => posId(projectId, m.key)));
  let back = snap.tags.filter((t) => {
    const r = live.get(t.pos);
    return r && untouched(r, t) && r.proj === t.now && (r.state === 'draft' || r.state === 'ok' && t.was?.state === 'ok' && !t.was.proj);
  });
  // Прежний тег успели отдать другому: такая позиция остаётся как есть, а за ней и те, кто ждал её тега
  for (;;) {
    const plan = new Map(back.map((t) => [t.pos, t.was?.proj ?? ''])), who = new Map<string, number>();
    for (const r of rows) if (!gone.has(r.pos)) { const t = r.state !== 'void' && plan.has(r.pos) ? plan.get(r.pos)! : r.proj; if (t) who.set(t, (who.get(t) ?? 0) + 1); }
    const ok = back.filter((t) => !t.was?.proj || who.get(t.was.proj)! < 2);
    if (ok.length === back.length) break;
    back = ok;
  }
  const mark = digest([id, back.map((t) => t.pos), [...gone]]);
  return { book, back, changes, count: { mark, back: back.length + gone.size, kept: snap.tags.length - back.length + snap.made.length - gone.size } satisfies UndoCount };
}
export const undoCount = async (db: any, projectId: string, id: string): Promise<UndoCount> => (await undoWork(db, projectId, id)).count;

export const undo = (db: any, projectId: string, id: string, seen: UndoCount, actor: Actor, mayCreate: boolean): Promise<LoadDone> => changeTags(db, projectId, async (tx) => {
  const w = await undoWork(tx, projectId, id);
  if (w.count.mark !== seen.mark || w.count.back !== seen.back || w.count.kept !== seen.kept) throw new AppError(409, 'Данные только что изменились. Посмотрите, что вернёт отмена, ещё раз');
  if (!w.count.back) throw new AppError(409, 'Возвращать нечего: всё из этой загрузки уже изменили');
  if (w.changes.length && !mayCreate) throw new AppError(403, 'Загрузка завела новые элементы: отменить её может тот, у кого есть право «Правка характеристик»');
  const parts: Array<{ changed: TagRow[]; removed: string[] }> = [];
  if (w.changes.length) { await writeChanges(tx, projectId, w.changes, actor); parts.push(await syncTags(tx, projectId, { id: actor.id })); }
  const rows = await readRows(tx, projectId), want = new Map(w.back.map((t) => [t.pos, t.was]));
  const waiting: string[] = [];
  const parents = new Set(rows.filter((r) => r.state !== 'void' && r.code.includes('-')).map((r) => r.code.slice(0, r.code.lastIndexOf('-'))));
  const restored = rows.map((r): TagRow => {
    if (r.state === 'void' || !want.has(r.pos)) return r;
    const was = want.get(r.pos);
    if (was) return { ...r, ...was };
    // До загрузки тега ещё не было. Не оставляем отменённый тег в памяти снятых черновиков.
    if (!parents.has(r.code)) waiting.push(r.pos);
    return { ...r, proj: '', origin: '', ruleKind: '', rulePrefix: '', ruleNumber: 0, old: '' };
  });
  parts.push(await save(tx, projectId, actor, w.book, rows, restored));
  if (waiting.length) parts.push(await dropTags(tx, projectId, waiting, { id: actor.id }));
  await tx.tagImportBatch.updateMany({ where: { id }, data: { status: 'rolledback', rolledBackAt: new Date(), rolledBackByName: actor.name } });
  return { ...merge(parts), note: `Загрузка отменена. Вернулось: ${w.count.back}${w.count.kept ? `. Осталось как есть: ${w.count.kept}` : ''}`, equipment: w.changes, restFile: '', restCount: 0 };
});
