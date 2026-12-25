/**
 * Документы по шаблону: проверить, сделать, узнать, что с тех пор изменилось, обновить.
 *
 * Сделанный файл принадлежит человеку и сам не меняется никогда. Программа помнит,
 * из чего он вышел, и по просьбе сравнивает с нынешними данными. Обновляет так:
 *   - файл после создания не трогали — собирается заново;
 *   - правили руками — меняются только сами значения, и только там, где человек их
 *     не переписал; если изменился состав строк, рядом делается новый файл;
 *   - помечен «Выдан» — не меняется вовсе, только новый рядом.
 */
import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { checkExpr, fileNameOf, knownNames, labelOf, listOf, parse, questionsOf, readChip, test, toneOf, valueOf, type Ctx, type OnEmpty } from '../../office/blank/lang.js';
import { chipsOfText } from '../../office/blank/script.js';
import type {
  BlankChange, BlankCheck, BlankDocRef, BlankInspect, BlankMadeRow, BlankMadeView, BlankMissing, BlankPlanRow, BlankPosition, BlankProblem, BlankQuestion, BlankTried, BlankValue, BlankWorld,
} from '../../office/blank/types.js';
import { AppError, getPrisma } from '../context.js';
import { listDocxFields, updateDocxFields } from '../officeFields.js';
import { createInFolder } from '../diskOffice/routes.js';
import { resolveDisk } from '../diskOffice/resolve.js';
import { outsideLock, busyText, readDisk, saveDisk } from '../diskOffice/store.js';
import { fillDocx, refreshProps, scanDocx, type FillResult, type TemplateScan } from './docx.js';
import { announce, bodyOf, extOf, sha256, templateRow, viewOf, type Actor, type TemplateView } from './store.js';
import { fillXlsx, scanXlsx } from './xlsx.js';

export type Answers = Record<string, string>;
export interface Job { world: BlankWorld; view: TemplateView; bytes: Buffer; answers: Answers; onEmpty: OnEmpty; actor: Actor }

export async function openTemplate(projectId: string, id: string): Promise<{ view: TemplateView; bytes: Buffer }> {
  const row = await templateRow(projectId, id);
  return { view: viewOf(row), bytes: await bodyOf(id, row.rev) };
}
const scan = (v: TemplateView, bytes: Buffer): Promise<TemplateScan> => (v.format === 'excel' ? scanXlsx(bytes) : scanDocx(bytes));

const two = (n: number) => String(n).padStart(2, '0');
function docFields(job: Job, index: number, count: number): Record<string, string> {
  const d = new Date();
  return {
    date: `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`, time: `${two(d.getHours())}:${two(d.getMinutes())}`, year: String(d.getFullYear()),
    author: job.actor.name, name: job.view.name, page: '1', pages: '1', index: String(index + 1), count: String(count),
  };
}
const ctxOf = (job: Job, pos: BlankPosition | null, items: BlankPosition[], index: number, count: number, miss?: (m: BlankMissing) => void): Ctx => ({
  world: job.world, it: pos, items, doc: docFields(job, index, count), miss,
  ask: (q, byDefault) => (job.answers[q] ?? '') || byDefault,
});

interface Target { key: string; title: string; name: string; pos: BlankPosition | null; items: BlankPosition[] }
/** На что делать документы: на каждую позицию или один на все */
export function targetsOf(job: Job, keys: string[]): Target[] {
  const items = [...new Set(keys)].map((k) => job.world.positions.get(k)).filter((p): p is BlankPosition => !!p);
  if (job.view.rules.mode === 'one') return items.length ? [{ key: '', title: `Все выбранные: ${items.length}`, name: '', pos: null, items }] : [];
  return items.map((p) => ({ key: p.key, title: p.tag || p.name, name: p.tag ? p.name : '', pos: p, items: [p] }));
}
const once = (list: BlankMissing[]): BlankMissing[] => { const seen = new Set<string>(); return list.filter((m) => !seen.has(m.text) && seen.add(m.text)); };

export async function fill(job: Job, t: Target, index: number, count: number): Promise<FillResult & { missing: BlankMissing[]; fileName: string }> {
  const missing: BlankMissing[] = [];
  const ctx = ctxOf(job, t.pos, t.items, index, count, (m) => missing.push(m));
  const r = await (job.view.format === 'excel' ? fillXlsx : fillDocx)(job.bytes, ctx, { onEmpty: job.onEmpty });
  return { ...r, missing: once(missing), fileName: fileNameOf(job.view.rules.fileName || (job.view.rules.mode === 'one' ? '{{doc.name}} {{doc.date}}' : '{{doc.name}} {{it.tag}}'), ctx, extOf(job.view.format)) };
}

export async function planRows(job: Job, keys: string[], from: number, total: number): Promise<BlankPlanRow[]> {
  const out: BlankPlanRow[] = [];
  for (const [i, t] of targetsOf(job, keys).entries()) {
    const r = await fill({ ...job, onEmpty: 'stop' }, t, from + i, total);
    out.push({ key: t.key, title: t.title, name: t.name, fileName: r.fileName, missing: r.missing, count: r.values.length });
  }
  return out;
}

export async function makeRows(job: Job, keys: string[], folder: BlankDocRef, from: number, total: number, answers: Answers): Promise<BlankMadeRow[]> {
  const out: BlankMadeRow[] = [];
  for (const [i, t] of targetsOf(job, keys).entries()) {
    const row: BlankMadeRow = { key: t.key, title: t.title, status: 'failed', name: '', note: '', missing: [], id: '', ref: null };
    out.push(row);
    try {
      const r = await fill(job, t, from + i, total);
      row.missing = r.missing;
      row.name = r.fileName;
      if (r.missing.length && job.onEmpty === 'stop') { row.status = 'skipped'; continue; }
      const file = await createInFolder(folder, r.fileName, r.bytes);
      const place = await resolveDisk(file.ref);
      Object.assign(row, { status: 'made', name: file.name, note: file.note, ref: file.ref });
      row.id = randomUUID();
      await getPrisma().blankMade.create({ data: {
        id: row.id, projectId: job.view.projectId, templateId: job.view.id, templateName: job.view.name, templateSha: job.view.sha, itemKey: t.key, itemTitle: t.title,
        itemKeys: JSON.stringify(t.items.map((p) => p.key)), name: file.name, host: hostname(), path: place.absolutePath, ref: JSON.stringify(file.ref),
        pathHash: hashOf(place.absolutePath), fileSha: file.sha256, answers: JSON.stringify(answers), values: JSON.stringify(r.values), onEmpty: job.onEmpty,
        createdById: job.actor.id, createdByName: job.actor.name, createdAt: new Date(), updatedAt: new Date(),
      } });
    } catch (e: any) { row.note = row.status === 'made' ? 'Файл создан, но запись о нём не сохранилась: программа не сможет его обновить' : String(e?.message || e); }
  }
  if (out.some((r) => r.status === 'made')) announce(job.view.projectId);
  return out;
}
const hashOf = (path: string): string => createHash('sha256').update(`${hostname()}\n${process.platform === 'win32' ? path.toLowerCase() : path}`).digest('hex');

// ── Осмотр шаблона для панели редактора ─────────────────────────────────────

export async function inspect(job: Job, keys: string[]): Promise<BlankInspect> {
  const found = await scan(job.view, job.bytes);
  const known = knownNames(job.world);
  const { mode, fileName, filter } = job.view.rules;
  const target = targetsOf(job, keys)[0];
  const filled = target ? await fill({ ...job, onEmpty: 'stop' }, target, 0, 1) : null;
  const values = new Map<string, string>();
  for (const v of filled?.values || []) if (!values.has(v.x)) values.set(v.x, v.v);
  const questions = new Map<string, BlankQuestion>();
  const chips = new Map<string, BlankInspect['chips'][number]>();
  const look = (raw: string, where: string, inRow: boolean, inEach: boolean) => {
    for (const q of questionsOf(raw)) if (!questions.has(q.text)) questions.set(q.text, q);
    const same = chips.get(raw);
    if (same) { same.count++; return; }
    const c = readChip(raw);
    const problems: BlankProblem[] = [];
    if (c.expr) problems.push(...checkExpr(c.expr, { mode, inRow: c.dir === 'show' ? inRow : c.dir ? inRow && c.dir !== 'row' : inRow, inEach }, known));
    if (c.opt.where) problems.push(...checkExpr(c.opt.where, { mode, inRow: true, inEach: true }, known));
    if (c.opt.sort) problems.push(...checkExpr(c.opt.sort.replace(/^\s*-/, ''), { mode, inRow: true, inEach: true }, known));
    chips.set(raw, { raw, label: labelOf(raw, job.world), tone: toneOf(raw), where, count: 1, value: c.dir ? null : values.get(raw) ?? null, missing: '', problems });
  };
  for (const c of found.chips) look(c.raw, c.where, c.inRow, c.inEach);
  for (const raw of chipsOfText(fileName)) look(raw, 'Имя файла', false, false);
  if (filter) for (const p of checkExpr(filter, { mode: 'each', inRow: false, inEach: false }, known)) found.broken.push({ src: filter, text: `Отбор позиций: ${p.text}` });
  const list = [...chips.values()];
  return {
    chips: list, broken: found.broken, questions: [...questions.values()], missing: filled?.missing || [], fileName: filled?.fileName || '',
    problems: found.broken.length + list.filter((c) => c.problems.some((p) => p.level === 'error')).length,
  };
}

/**
 * Посчитать выражения на примере, не сохраняя шаблон. row — отметка повтора строки, где стоит
 * курсор: берётся первая её позиция. Внутри повтора «позиция» — та, что повторяется
 */
export function tryExprs(world: BlankWorld, by: Actor, b: { keys: string[]; exprs: string[]; rowMark: string; mode: 'each' | 'one' }): BlankTried[] {
  const items = b.keys.map((k) => world.positions.get(k)).filter((p): p is BlankPosition => !!p);
  const job = { world, view: { name: 'Название шаблона' }, answers: {}, actor: by } as unknown as Job;
  const ctx = ctxOf(job, items[0] || null, items, 0, 1);
  const mark = readChip(b.rowMark);
  if (mark.dir === 'row' || mark.dir === 'each') { ctx.row = listOf(mark, ctx, 'row')[0] || null; ctx.n = 1; if (mark.dir === 'each') ctx.it = ctx.row; }
  const known = knownNames(world);
  const at = { mode: b.mode, inRow: mark.dir === 'row', inEach: true };
  return b.exprs.map((raw) => {
    const c = readChip(raw);
    const problems = checkExpr(c.expr, at, known);
    // Повтор: сколько получится строк и для чего
    if (c.dir === 'row' || c.dir === 'each') {
      const list = listOf(c, ctx, c.dir === 'row' ? 'row' : 'it');
      return { text: list.length ? `${list.length}: ${list.slice(0, 6).map((p) => p.tag || p.name).join(', ')}${list.length > 6 ? '…' : ''}` : '', empty: !list.length, problems };
    }
    if (c.dir) return { text: test(c.expr, ctx) ? 'да' : 'нет', empty: false, problems };
    const v = parse(c.expr).ast ? valueOf(c, ctx, 'stop') : { text: '', empty: true };
    return { text: v.text, empty: v.empty, problems };
  });
}

export async function questionsIn(view: TemplateView, bytes: Buffer): Promise<BlankQuestion[]> {
  const out = new Map<string, BlankQuestion>();
  for (const raw of [...(await scan(view, bytes)).chips.map((c) => c.raw), ...chipsOfText(view.rules.fileName)]) for (const q of questionsOf(raw)) if (!out.has(q.text)) out.set(q.text, q);
  return [...out.values()];
}

// ── Сделанные документы ─────────────────────────────────────────────────────

const json = <T>(s: string, d: T): T => { try { return JSON.parse(s) as T; } catch { return d; } };

export const madeView = (r: any): BlankMadeView => ({
  id: r.id, templateId: r.templateId, templateName: r.templateName, title: r.itemTitle, name: r.name, host: r.host, here: r.host === hostname(), path: r.path,
  ref: r.host === hostname() ? json<BlankDocRef | null>(r.ref, null) : null, by: r.createdByName, at: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString(),
  issuedAt: r.issuedAt ? new Date(r.issuedAt).toISOString() : '', format: String(r.name).toLowerCase().endsWith('.xlsx') ? 'excel' : 'word',
});

/** Дата и автор меняются сами по себе: это не «изменились данные» */
const lasting = (v: BlankValue): boolean => { const { ast } = parse(readChip(v.x).expr); return !(ast?.t === 'path' && ast.v[0].w === 'doc'); };

export class Rechecker {
  private templates = new Map<string, Promise<{ view: TemplateView; bytes: Buffer } | null>>();
  constructor(private projectId: string, private world: BlankWorld, private actor: Actor) {}

  private template(id: string) {
    if (!this.templates.has(id)) this.templates.set(id, openTemplate(this.projectId, id).catch((e) => { if (e instanceof AppError) return null; throw e; }));
    return this.templates.get(id)!;
  }
  async refill(row: any): Promise<{ job: Job; target: Target; result: Awaited<ReturnType<typeof fill>> } | null> {
    const t = await this.template(row.templateId);
    if (!t) return null;
    const job: Job = { world: this.world, ...t, answers: json(row.answers, {}), onEmpty: row.onEmpty as OnEmpty, actor: this.actor };
    const target = targetsOf(job, json<string[]>(row.itemKeys, []))[0];
    return target ? { job, target, result: await fill(job, target, 0, 1) } : null;
  }

  async check(row: any): Promise<BlankCheck> {
    const out: BlankCheck = { id: row.id, state: 'ok', changes: [], reshaped: false, touched: false, text: '' };
    const as = (state: BlankCheck['state'], text: string): BlankCheck => ({ ...out, state, text });
    if (row.host !== hostname()) return as('elsewhere', `Файл на компьютере ${row.host}`);
    const now = await stat(row.path).catch(() => null);
    if (!now) return as('gone', 'Файла на месте нет: его перенесли, переименовали или удалили');
    out.touched = sha256(await readDisk(row.path)) !== row.fileSha;
    const again = await this.refill(row);
    if (!again) return as('orphan', 'Шаблон или позиция удалены: сверять не с чем');
    const was = json<BlankValue[]>(row.values, []);
    const is = again.result.values;
    out.reshaped = was.length !== is.length || was.some((v, i) => v.x !== is[i].x || v.row !== is[i].row || v.it !== is[i].it);
    out.changes = diff(was, is, out.reshaped, this.world);
    if (row.issuedAt) return as('issued', out.changes.length ? 'Выдан. С тех пор данные изменились: сделайте новый документ рядом' : 'Выдан');
    if (out.changes.length || out.reshaped) return as('changed', out.reshaped ? 'Изменился состав: строк стало больше или меньше' : `Изменилось значений: ${out.changes.length}`);
    return again.job.view.sha !== row.templateSha ? as('template', 'Шаблон с тех пор изменили') : as('ok', out.touched ? 'Данные те же, файл правили руками' : 'Данные те же');
  }
}

function diff(was: BlankValue[], is: BlankValue[], reshaped: boolean, world: BlankWorld): BlankChange[] {
  const title = (v: BlankValue): string => {
    const who = v.row || v.it;
    const pos = v.row ? world.positions.get(who!) : undefined;
    return `${pos ? `${pos.tag || pos.name}: ` : ''}${labelOf(v.x, world)}`;
  };
  if (!reshaped) return was.flatMap((v, i) => (v.v !== is[i].v && lasting(v) ? [{ label: title(v), from: v.v, to: is[i].v }] : []));
  // Состав другой: сравниваем по смыслу — тот же параметр той же позиции
  const id = (v: BlankValue) => `${v.x}\n${v.it || ''}\n${v.row || ''}`;
  const old = new Map(was.map((v) => [id(v), v]));
  const now = new Map(is.map((v) => [id(v), v]));
  const out: BlankChange[] = [];
  for (const [k, v] of now) { if (!lasting(v) || readChip(v.x).expr === 'n') continue; const o = old.get(k); if (!o) out.push({ label: title(v), from: '', to: v.v }); else if (o.v !== v.v) out.push({ label: title(v), from: o.v, to: v.v }); }
  for (const [k, v] of old) if (!now.has(k) && lasting(v) && readChip(v.x).expr !== 'n') out.push({ label: title(v), from: v.v, to: '' });
  return out;
}

export interface UpdateResult { ok: boolean; text: string; /** Обновить нельзя, но можно сделать новый рядом */ beside: boolean }

export async function updateMade(row: any, re: Rechecker): Promise<UpdateResult> {
  const no = (text: string, beside = false): UpdateResult => ({ ok: false, text, beside });
  if (row.issuedAt) return no('Документ выдан и больше не меняется', true);
  if (row.host !== hostname()) return no(`Файл лежит на компьютере ${row.host}: обновить его можно только там`);
  if (!(await stat(row.path).catch(() => null))) return no('Файла на месте нет', true);
  const lock = await outsideLock(row.path);
  if (lock) return no(`${busyText(lock)}. Закройте его и повторите`);
  const again = await re.refill(row);
  if (!again) return no('Шаблон или позиция удалены');
  const { job, result } = again;
  if (result.missing.length && job.onEmpty === 'stop') return no(`Не хватает данных: ${result.missing[0].text}`);
  const now = await readDisk(row.path);
  let bytes = result.bytes;
  let values = result.values;
  let text = 'Документ собран заново по нынешним данным';
  const edited = sha256(now) !== row.fileSha;
  if (edited) {
    const was = json<BlankValue[]>(row.values, []);
    if (job.view.format === 'excel') return no('Книгу после создания правили руками. Чтобы не потерять правки, сделайте новую рядом', true);
    if (was.length !== values.length || was.some((v, i) => v.x !== values[i].x || v.row !== values[i].row || v.it !== values[i].it)) return no('Файл правили руками, а строк в нём стало бы больше или меньше. Чтобы не потерять правки, сделайте новый рядом', true);
    const inFile = new Map((await listDocxFields(now)).map((f) => [f.key, f.text]));
    const fresh: Record<string, string> = {};
    let kept = 0;
    values = was.map((v, i) => {
      const next = values[i].v;
      if (next === v.v || !lasting(v)) return v;
      if (inFile.get(`@${v.n}`) !== v.v) { kept++; return v; }
      fresh[`@${v.n}`] = next;
      return { ...v, v: next };
    });
    bytes = await refreshProps((await updateDocxFields(now, fresh)).bytes, values);
    text = `Обновлено значений: ${Object.keys(fresh).length}. Ваши правки остались${kept ? `. Переписанное руками не тронуто: ${kept}` : ''}`;
  }
  const saved = await saveDisk(row.path, bytes, sha256(now));
  // Файл с правками человека навсегда остаётся «правленым»: запиши мы его отпечаток, следующее
  // обновление сочло бы его нетронутым и собрало заново поверх правок
  const rebuilt = edited ? {} : { fileSha: saved.sha256, templateSha: job.view.sha, templateName: job.view.name };
  await getPrisma().blankMade.updateMany({ where: { id: row.id }, data: { ...rebuilt, values: JSON.stringify(values), updatedAt: new Date() } });
  announce(row.projectId);
  return { ok: true, text, beside: false };
}

/** Новый документ с теми же ответами рядом с прежним */
export async function makeBeside(row: any, re: Rechecker, folder: BlankDocRef | null): Promise<BlankMadeRow> {
  const again = await re.refill(row);
  if (!again) throw new AppError(409, 'Шаблон или позиция удалены');
  const ref = row.host === hostname() ? json<BlankDocRef | null>(row.ref, null) : null;
  const dir = ref ? { rootId: ref.rootId, relativePath: ref.relativePath.split('/').slice(0, -1).join('/') } : folder || { rootId: 'desktop', relativePath: '' };
  return (await makeRows(again.job, json<string[]>(row.itemKeys, []), dir, 0, 1, again.job.answers))[0];
}
