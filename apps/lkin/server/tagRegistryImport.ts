/**
 * Импорт реестра проектировщика (Excel или XML) пакетом: план → решения по строкам →
 * применение одной транзакцией → откат (specs/tagging-design.md, «Импорт тегов проектировщика»;
 * specs/tagging-design-part2.md, «Пакет импорта: реестры, ревизии, права, история, откат»).
 *
 *  • проектный тег не перезаписывает внутренний: он добавляется к той же позиции обозначением
 *    (TagDesignation, scheme PROJECT) и становится основным; прежний — «заменён», для поиска;
 *  • реестр — поток ревизий одного источника (TagRegistry); пакет сравнивается с позициями и с
 *    последней применённой ревизией того же реестра: «без изменений», «новый», «переименован»,
 *    «перенос», «снят», «нет пары», «спорный»;
 *  • уникальность действующих проектных тегов держит база (uniqueKey «P:…»), проверка —
 *    в конце пакета: заказчик может поменять местами _KN01 и _KN02;
 *  • на один реестр открыт один пакет (блокировка — строка в базе: holderId, lastActionAt);
 *    разные реестры ведут параллельно; через 8 часов без действий — «Продолжить за него»;
 *  • снимок «до» хранится в пакете (snapshotJson), откат — по порядку внутри реестра, с комментарием;
 *  • старые пакеты (до ревизий: registryId пуст, снимка нет) открываются и откатываются как раньше.
 */
import { randomUUID } from 'node:crypto';
import * as XLSX from 'xlsx';
import { XMLParser } from 'fast-xml-parser';
import { AppError } from './context.js';
import { addHistory, createPositionTx, loadClasses, positionOut, projectCodeOf, projectTagFlags, sha256, type Actor } from './tagRegistry.js';
import {
  LOCK_HOURS, MASK_MIN_SHARE, classifyRow, compareKey, compareRevision, detectHeader, guessColumns, inScope, maskFromTags, maskShare, matchRegistry,
  needsDecision, numberOf, readRegistryRows, revisionFromFileName, rowsFromXmlObject, scopeFromFileName, withdrawPolicy,
  type ColumnGuess, type MatchPosition, type RegistryRow,
} from '../src/tagging/internal/index.js';

const parse = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};
const MAX_ROWS = 20000;
const OPEN = ['planned', 'waiting-xml'];
const TX = { timeout: 120000, maxWait: 15000 };

/** Листы книги как строки текста — так, как их видит человек (raw: false), объединения раскрыты */
export function sheetsOf(buf: Buffer): Array<{ name: string; rows: string[][] }> {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, blankrows: false, defval: '', raw: false }).map((r) => (r || []).map((c: any) => (c === null || c === undefined ? '' : String(c))));
    // Объединённые ячейки: значение левой верхней — во все клетки объединения
    for (const m of (ws['!merges'] || []) as any[]) {
      const v = rows[m.s.r]?.[m.s.c] ?? '';
      for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) { (rows[r] ||= [])[c] = rows[r][c] || v; }
    }
    return { name, rows };
  });
}

/** Строки файла: Excel по листу (лучший — где больше всего похожих на теги), XML — по элементам с тегом */
export function fileRows(fileName: string, buf: Buffer, sheet?: string): { sheet: string; rows: string[][]; sheets: string[] } {
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (ext === 'xml') {
    let obj: unknown;
    try { obj = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, parseAttributeValue: false }).parse(buf.toString('utf8')); } catch (e: any) { throw new AppError(422, `XML не читается: ${e?.message || 'ошибка разбора'}`); }
    const rows = rowsFromXmlObject(obj);
    if (rows.length < 2) throw new AppError(422, 'В XML не нашлось элементов с тегом (атрибут или поле Tag, TagNo, KKS, Обозначение)');
    return { sheet: 'XML', rows, sheets: ['XML'] };
  }
  if (!['xlsx', 'xlsm', 'xls'].includes(String(ext))) throw new AppError(415, 'Принимаются только Excel и XML. PDF, Word и CSV попросите прислать в Excel');
  let sheets: Array<{ name: string; rows: string[][] }>;
  try { sheets = sheetsOf(buf); } catch { throw new AppError(422, 'Файл Excel не читается'); }
  if (!sheets.length) throw new AppError(422, 'В книге нет листов');
  const tagLike = (rows: string[][]) => rows.slice(0, 300).reduce((n, r) => n + r.filter((c) => /^[A-Z0-9]+([-_.][A-Z0-9]+)+$/i.test(String(c).trim())).length, 0);
  const pick = sheet ? sheets.find((s) => s.name === sheet) : [...sheets].sort((a, b) => tagLike(b.rows) - tagLike(a.rows))[0];
  if (!pick) throw new AppError(404, `Листа «${sheet}» нет в книге`);
  return { sheet: pick.name, rows: pick.rows, sheets: sheets.map((s) => s.name) };
}

/** Позиция АЭС, которую подтверждают только по одной и с комментарием (решено 20.12: ЭЦП не нужна) */
export function nuclearCritical(attrs: Record<string, any> | null | undefined): boolean {
  const a = attrs || {};
  const cls = String(a.safetyClass ?? '').trim();
  return /^[123]$/.test(cls) || (!!cls && !/^\d+$/.test(cls) && !/^нет$/i.test(cls)) || /^I$/i.test(String(a.seismic ?? '').trim()) || !!String(a.safetyChannel ?? a.channel ?? '').trim().replace(/^нет$/i, '');
}

async function matchPositions(db: any, projectId: string): Promise<{ positions: MatchPosition[]; raw: any[] }> {
  const projectCode = await projectCodeOf(db, projectId);
  const rows = await db.tagPosition.findMany({ where: { projectId, status: { not: 'void' } } });
  const units = new Map<number, any>(rows.filter((r: any) => r.level === 'unit').map((r: any) => [r.unitNo, r]));
  const elIds = rows.map((r: any) => r.elementId).filter(Boolean);
  const els = elIds.length ? await db.componentElement.findMany({ where: { id: { in: elIds } }, select: { id: true, specs: true } }) : [];
  const flowOf = new Map<string, number | null>();
  for (const e of els) {
    let groups: any[] = [];
    try { groups = JSON.parse(e.specs || '{}').groups || []; } catch { /* без параметров */ }
    const p = groups.flatMap((g: any) => g.params || []).find((x: any) => /расход/i.test(String(x.key)));
    flowOf.set(e.id, p ? numberOf(String(p.value)) : null);
  }
  const positions: MatchPosition[] = rows.map((r: any) => {
    const attrs = parse<Record<string, string>>(r.attrsJson, {});
    return {
      id: r.id, level: r.level, classCode: r.classCode, code: r.code, fullCode: positionOut(r, projectCode).fullCode,
      unitName: units.get(r.unitNo)?.name, name: r.name, projectTag: r.projectTag || '', flow: r.elementId ? flowOf.get(r.elementId) ?? null : null,
      safetyClass: attrs.safetyClass,
    };
  });
  return { positions, raw: rows };
}

// ── Реестры и маска ──────────────────────────────────────────────────────

export const DEFAULT_REGISTRY = 'Реестр проектировщика';

export async function registryOf(db: any, projectId: string, registryId: string | undefined | null, actor: Actor): Promise<any> {
  if (registryId) {
    const r = await db.tagRegistry.findUnique({ where: { id: String(registryId) } });
    if (!r || r.projectId !== projectId) throw new AppError(404, 'Реестр не найден');
    return r;
  }
  // Без выбора (старый клиент, набор проверок) — реестр по умолчанию, один на проект
  const found = await db.tagRegistry.findFirst({ where: { projectId, name: DEFAULT_REGISTRY }, orderBy: { createdAt: 'asc' } });
  return found || db.tagRegistry.create({ data: { projectId, name: DEFAULT_REGISTRY, createdById: actor.id || null, createdByName: actor.name } });
}

export async function activeMask(db: any, projectId: string): Promise<any | null> {
  return db.tagRegistryMask.findFirst({ where: { projectId }, orderBy: { version: 'desc' } });
}

export async function createMask(db: any, projectId: string, tags: string[], note: string, actor: Actor): Promise<any> {
  const shapes = maskFromTags(tags);
  if (!shapes.length) throw new AppError(422, 'В файле нет тегов, по которым можно завести маску');
  const last = await activeMask(db, projectId);
  return db.tagRegistryMask.create({ data: { projectId, version: (last?.version || 0) + 1, shapesJson: JSON.stringify(shapes), sampleJson: JSON.stringify(tags.filter(Boolean).slice(0, 5)), note: String(note || ''), createdById: actor.id || null, createdByName: actor.name } });
}

// ── Блокировка ───────────────────────────────────────────────────────────

export const holderOf = (b: any) => ({ id: b.holderId ?? b.createdById ?? null, name: b.holderName || b.createdByName || '', since: b.lastActionAt || b.createdAt });
export const lockStale = (b: any, now = Date.now()) => now - new Date(holderOf(b).since).getTime() >= LOCK_HOURS * 3600 * 1000;

/** Пакет ведёт другой: только смотреть (решения, отмена, загрузка следующей ревизии того же реестра) */
export function assertHolder(b: any, actor: Actor): void {
  const h = holderOf(b);
  if (h.id && h.id !== (actor.id || null)) {
    const at = new Date(h.since);
    throw Object.assign(new AppError(423, `Пакет «${b.fileName}»${b.revision ? ` (rev ${b.revision})` : ''} ведёт ${h.name || 'другой инженер'} с ${at.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: можно только смотреть.${lockStale(b) ? ' Он ничего не делал больше 8 часов — нажмите «Продолжить за него».' : ''}`), { code: 'IMPORT_LOCKED', lockedBy: h.name, stale: lockStale(b) });
  }
}

const touch = (db: any, batchId: string, actor: Actor) => db.tagImportBatch.update({ where: { id: batchId }, data: { lastActionAt: new Date(), holderId: actor.id || null, holderName: actor.name } });

// ── План пакета ──────────────────────────────────────────────────────────

export interface PlanInput {
  fileName?: string; contentBase64?: string; sheet?: string; columns?: ColumnGuess[]; force?: boolean;
  registryId?: string; revision?: string; scope?: 'full' | 'partial'; scopeUnits?: number[]; scopeLevels?: string[]; comment?: string;
}

/** Строки файла и что о нём известно ещё до записи: шаги 1–3 мастера и сам план */
export async function readRegistryFile(db: any, projectId: string, b: PlanInput) {
  const fileName = String(b.fileName || '').trim();
  if (!fileName || !b.contentBase64) throw new AppError(400, 'Нет файла реестра');
  const buf = Buffer.from(String(b.contentBase64), 'base64');
  if (buf.length > 25 * 1024 * 1024) throw new AppError(413, 'Файл больше 25 МБ');
  const { sheet, rows, sheets } = fileRows(fileName, buf, b.sheet);
  if (rows.length > MAX_ROWS) throw new AppError(413, `В файле больше ${MAX_ROWS} строк`);
  const { headerRows, headers } = detectHeader(rows);
  const columns = Array.isArray(b.columns) && b.columns.length ? b.columns : guessColumns(headers, rows.slice(headerRows, headerRows + 200));
  if (!columns.some((c) => c.field === 'tag')) throw new AppError(422, 'Не найден столбец с тегом: укажите его вручную');
  const regRows: RegistryRow[] = readRegistryRows(rows, columns, headerRows, sheet);
  const tags = regRows.filter((r) => !r.skip || r.skip === 'dup').map((r) => r.tag.norm);
  const mask = await activeMask(db, projectId);
  const shapes = mask ? parse<string[]>(mask.shapesJson, []) : [];
  const share = mask ? maskShare(tags, shapes) : 1;
  return { fileName, buf, sheet, sheets, headers, headerRows, columns, regRows, tags, mask, maskShare: share, revisionGuess: revisionFromFileName(fileName), scopeGuess: scopeFromFileName(fileName) };
}

export async function planRegistryImport(db: any, projectId: string, b: PlanInput, actor: Actor, opts: { isAdmin?: boolean } = {}): Promise<any> {
  const registry = await registryOf(db, projectId, b.registryId, actor);
  const open = await db.tagImportBatch.findFirst({ where: { projectId, registryId: registry.id, status: { in: OPEN } }, orderBy: { createdAt: 'desc' } });
  const mine = open && holderOf(open).id === (actor.id || null);
  // Чужой незаконченный пакет того же реестра — только смотреть; другие реестры ведутся параллельно
  if (open && !mine && !(b.force && (opts.isAdmin || lockStale(open)))) {
    const h = holderOf(open);
    throw Object.assign(new AppError(409, `Сейчас идёт сверка реестра «${registry.name}» (${open.fileName}${open.revision ? `, rev ${open.revision}` : ''}): ведёт ${h.name || 'другой инженер'}. Дождитесь, пока пакет применят или отменят${lockStale(open) ? ', или нажмите «Продолжить за него»' : ''}.`), { lockedBy: h.name, stale: lockStale(open), batchId: open.id });
  }
  const f = await readRegistryFile(db, projectId, b);
  const hash = sha256(f.buf);
  const revision = String(b.revision ?? f.revisionGuess).trim().toUpperCase();
  const scope: 'full' | 'partial' = b.scope === 'partial' || b.scope === 'full' ? b.scope : f.scopeGuess;
  const all = await db.tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { id: true, createdAt: true } });
  const noOf = (id: string) => all.findIndex((x: any) => x.id === id) + 1;
  const same = await db.tagImportBatch.findFirst({ where: { projectId, sha256: hash, status: 'applied' } });
  const applied = await db.tagImportBatch.findMany({ where: { projectId, registryId: registry.id, status: 'applied' }, orderBy: { appliedAt: 'desc' }, omit: { fileBase64: true, snapshotJson: true } });
  const lastApplied = applied[0] || null;
  // Ревизия старше применённой — отказ: сначала откатить до неё (по порядку, с последнего)
  if (!same && revision && lastApplied?.revision && compareRevision(revision, lastApplied.revision) < 0) {
    const chain = applied.filter((x: any) => !x.revision || compareRevision(x.revision, revision) > 0).map((x: any) => ({ id: x.id, no: noOf(x.id), revision: x.revision, fileName: x.fileName }));
    throw Object.assign(new AppError(409, `Ревизия ${revision} старше применённой rev ${lastApplied.revision} реестра «${registry.name}». Чтобы вернуться к ней, откатите пакеты по порядку: ${chain.map((c: any) => `№${c.no} (rev ${c.revision || '—'})`).join(', ')}.`), { code: 'REVISION_OLDER', rollbackChain: chain });
  }
  let stop: { kind: string; text: string } | null = null;
  const comment = String(b.comment || '').trim();
  const sameLetter = !same && revision && applied.find((x: any) => x.revision === revision && x.sha256 !== hash);
  if (sameLetter && !comment) stop = { kind: 'same-letter', text: `Ревизия ${revision} уже применена (пакет №${noOf(sameLetter.id)}), а содержимое файла другое. Продолжить можно только с комментарием: почему тот же номер ревизии.` };

  // Маска проекта: первый реестр сразу заводит её; меньше 80 % строк по маске — стоп с выбором
  let mask = f.mask;
  let maskShareNow = f.maskShare;
  if (!mask && f.tags.length) { mask = await createMask(db, projectId, f.tags, `из реестра «${registry.name}», ${f.fileName}`, actor); maskShareNow = 1; }
  if (!stop && f.regRows.length > 5 && maskShareNow < MASK_MIN_SHARE) stop = { kind: 'mask', text: `По маске проекта (версия ${mask?.version}) разобрано ${Math.round(maskShareNow * 100)} % строк — меньше 80 %. Это не тот проект или сменилась маска?` };

  if (open && (mine || b.force)) {
    // X1: прежний пакет отменяется, только если его не применили за это время (иначе 409, как у «Отменить»)
    const done = await db.tagImportBatch.updateMany({ where: { id: open.id, status: { in: OPEN } }, data: { status: 'cancelled' } });
    if (!done.count) throw new AppError(409, `Пакет «${open.fileName}» только что применили или отменили: обновите экран и загрузите реестр ещё раз`);
  }
  if (open && !mine && b.force) await addHistory(db, projectId, open.id, 'lk.import-unlock', { holder: holderOf(open).name }, { by: actor.name }, 'чужой пакет отменён новым планом', actor);

  const live = await db.tagPosition.count({ where: { projectId, status: { not: 'void' } } });
  const batchId = randomUUID();
  const scopeJson = JSON.stringify({ units: Array.isArray(b.scopeUnits) ? b.scopeUnits.map(Number).filter((n) => Number.isInteger(n)) : [], levels: Array.isArray(b.scopeLevels) ? b.scopeLevels.map(String) : [] });
  const parsedShare = f.regRows.length ? f.regRows.filter((r) => !r.skip).length / f.regRows.length : 0;
  await db.tagImportBatch.create({
    data: {
      id: batchId, projectId, fileName: f.fileName, sha256: hash, status: live ? 'planned' : 'waiting-xml', summaryJson: '{}', createdById: actor.id || null, createdByName: actor.name,
      registryId: registry.id, revision, scope, scopeJson, maskVersion: mask?.version || 0, holderId: actor.id || null, holderName: actor.name, lastActionAt: new Date(),
      comment, fileBase64: f.buf.length <= 8 * 1024 * 1024 ? f.buf.toString('base64') : '', fileSize: f.buf.length,
    },
  });
  const base = {
    sheet: f.sheet, sheets: f.sheets, headers: f.headers, columns: f.columns, headerRows: f.headerRows, rows: f.regRows.length, parsedShare, maskShare: maskShareNow, maskVersion: mask?.version || 0,
    alreadyApplied: same ? { id: same.id, no: noOf(same.id), appliedAt: same.appliedAt } : null, lowParse: f.regRows.length > 5 && maskShareNow < MASK_MIN_SHARE, stop,
    previous: lastApplied ? { id: lastApplied.id, no: noOf(lastApplied.id), revision: lastApplied.revision } : null, waitingXml: !live,
  };
  await db.tagImportBatch.update({ where: { id: batchId }, data: { summaryJson: JSON.stringify(base) } });
  await writeRows(db, projectId, batchId, f.regRows, actor, { matchNow: !!live, maskChanged: false });
  await addHistory(db, projectId, batchId, 'lk.import-planned', undefined, { fileName: f.fileName, rows: f.regRows.length, registry: registry.name, revision, scope }, '', actor);
  return batchView(db, projectId, batchId);
}

/** Строки пакета: сопоставление, «что поменялось» против прошлой ревизии, снятые теги, повтор решений */
async function writeRows(db: any, projectId: string, batchId: string, regRows: RegistryRow[], actor: Actor, o: { matchNow: boolean; maskChanged: boolean }): Promise<void> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  const registryId: string | null = batch.registryId || null;
  const summary = parse<any>(batch.summaryJson, {});
  const data: any[] = [];
  const counts: Record<string, number> = {};
  if (!o.matchNow) {
    // «Ждёт XML»: строки разобраны и сохранены, но не сопоставлены
    for (const r of regRows) data.push(rowData(batchId, r, { positionId: null, rule: r.skip || 'waiting', why: r.skip ? r.findings[r.findings.length - 1] || '' : 'Ждёт XML: позиций в проекте ещё нет', score: 0, color: r.skip ? 'gray' : 'red', change: r.skip ? 'skipped' : '', decision: 'proposed' }));
  } else {
    const { classes } = await loadClasses(db);
    const kksToClass = new Map<string, string>();
    for (const c of classes) for (const k of c.map?.kks || []) if (!kksToClass.has(k.replace(/^-/, ''))) kksToClass.set(k.replace(/^-/, ''), c.code);
    const { positions, raw } = await matchPositions(db, projectId);
    const rawById = new Map<string, any>(raw.map((p: any) => [p.id, p]));
    const results = matchRegistry(regRows, positions, { kksToClass });
    const designations = await db.tagDesignation.findMany({ where: { projectId, scheme: 'PROJECT', status: 'confirmed' } });
    const holders = new Map<string, any>(designations.map((d: any) => [compareKey(d.valueNorm), d]));
    // «Не наше» запоминается на тег и в следующей ревизии того же реестра не спрашивается
    const prevBatches = registryId ? await db.tagImportBatch.findMany({ where: { projectId, registryId, status: { in: ['applied', 'rolledback'] }, id: { not: batchId } }, select: { id: true, status: true, revision: true, appliedAt: true } }) : [];
    const appliedIds = prevBatches.filter((x: any) => x.status === 'applied').map((x: any) => x.id);
    const prevRows = appliedIds.length ? await db.tagImportRow.findMany({ where: { batchId: { in: appliedIds }, decision: { in: ['foreign', 'question'] } } }) : [];
    const foreign = new Set(prevRows.filter((r: any) => r.decision === 'foreign').map((r: any) => compareKey(r.valueNorm)));
    const questions = new Map<string, any>(prevRows.filter((r: any) => r.decision === 'question' && r.questionState !== 'closed').map((r: any) => [compareKey(r.valueNorm), r]));
    const revOf = new Map<string, string>(prevBatches.map((x: any) => [x.id, x.revision]));
    // Тот же файл после отката или отмены — прежние решения переносятся
    const earlier = await db.tagImportBatch.findFirst({ where: { projectId, registryId, sha256: batch.sha256, status: { in: ['rolledback', 'cancelled'] }, id: { not: batchId } }, orderBy: { createdAt: 'desc' } });
    const earlierRows = earlier ? await db.tagImportRow.findMany({ where: { batchId: earlier.id } }) : [];
    const earlierBy = new Map<string, any>(earlierRows.map((r: any) => [`${r.rowNo}|${compareKey(r.valueNorm)}`, r]));
    const fileKeys = new Set<string>();
    for (const r of regRows) {
      const m = results.find((x) => x.rowNo === r.rowNo)!;
      const key = compareKey(r.tag.norm);
      if (!r.skip) fileKeys.add(key);
      const pos = m.positionId ? rawById.get(m.positionId) : null;
      const h = holders.get(key);
      const merged = r.skip === 'dup' && /склеено/.test(r.findings[r.findings.length - 1] || '');
      const cls = classifyRow({ skip: merged ? 'merged' : r.skip, rule: m.rule, positionId: m.positionId, registryId, holder: h ? { positionId: h.positionId, registryId: h.registryId || null } : null, currentTag: pos?.projectTag || '', tag: r.tag.norm, foreign: foreign.has(key), maskChanged: o.maskChanged });
      let color = cls.color || m.color;
      // Смена маски: автоподтверждения нет, все пары жёлтые
      if (o.maskChanged && color === 'green') color = 'yellow';
      let decision = cls.decision || 'proposed';
      let question = '', questionState = '', reason = '';
      const q = questions.get(key);
      if (q) {
        if (q.positionId && q.positionId === m.positionId) await db.tagImportRow.update({ where: { id: q.id }, data: { questionState: 'closed' } });
        else if (q.answer === 'next-rev') { decision = 'question'; questionState = 'open'; question = `Обещано в rev ${revOf.get(q.batchId) || '—'}, не исправлено: ${q.question || 'см. прошлый запрос'}`; }
      }
      let prev = earlierBy.get(`${r.rowNo}|${key}`);
      let positionId = m.positionId;
      if (prev && prev.decision !== 'proposed' && decision === 'proposed' && !['withdraw', 'keep', 'same'].includes(prev.decision)) {
        decision = prev.decision; reason = prev.reason || ''; question = prev.question || question; questionState = prev.questionState || questionState;
        if (prev.decision === 'accepted' && prev.positionId && rawById.has(prev.positionId)) positionId = prev.positionId;
      } else prev = undefined;
      counts[cls.change] = (counts[cls.change] || 0) + 1;
      data.push(rowData(batchId, r, {
        positionId, rule: m.rule, why: cls.why || m.why, score: m.score, color, change: cls.change, decision, currentTag: pos?.projectTag || '',
        candidates: m.candidates, nuclear: pos ? nuclearCritical(parse<any>(pos.attrsJson, {})) : false, positionRev: pos?.rev || 0,
        question, questionState, reason, decidedById: prev?.decidedById || null, decidedByName: prev?.decidedByName || '',
        ownerId: prev?.ownerId || null, classCode: prev?.classCode || '',
      }));
    }
    // Снятые в реестре: теги этого реестра в объявленном объёме, которых нет в новой ревизии.
    // Смена маски — не снятие: старые теги станут «заменён» (superseded) с псевдонимами
    let withdrawn = 0, owned = 0;
    if (registryId && !o.maskChanged) {
      const scopeDef = parse<any>(batch.scopeJson, {});
      if (batch.scope === 'partial' && !scopeDef.units?.length && !scopeDef.levels?.length) {
        // объём не указан — установки, которые есть в файле (допущение)
        scopeDef.units = [...new Set(data.map((d) => d.positionId && rawById.get(d.positionId)?.unitNo).filter((n) => n !== undefined && n !== null && n !== false))];
      }
      const mineD = designations.filter((d: any) => d.registryId === registryId && rawById.has(d.positionId) && inScope(rawById.get(d.positionId), batch.scope, scopeDef));
      owned = mineD.length;
      // у позиции в файле другой тег — это «переименован», а не «снят»: прежний станет псевдонимом
      const paired = new Set(data.filter((d) => d.positionId && d.change !== 'skipped' && d.change !== 'disputed').map((d) => d.positionId));
      const gone = mineD.filter((d: any) => !fileKeys.has(compareKey(d.valueNorm)) && !paired.has(d.positionId));
      const policy = withdrawPolicy({ scope: batch.scope, withdrawn: gone.length, owned });
      withdrawn = gone.length;
      for (const d of gone) {
        const p = rawById.get(d.positionId);
        data.push({
          id: randomUUID(), batchId, rowNo: 0, sheet: '', rawValue: d.value, valueNorm: d.valueNorm, fieldsJson: JSON.stringify({ name: p?.name || '' }), findingsJson: '[]', candidatesJson: '[]',
          positionId: d.positionId, rule: 'withdrawn', why: 'Тега нет в новой ревизии: позиция остаётся, основным снова станет внутренний тег', score: 0, color: 'red', change: 'withdrawn',
          decision: policy.defaultDecision, currentTag: d.valueNorm, nuclear: p ? nuclearCritical(parse<any>(p.attrsJson, {})) : false, positionRev: p?.rev || 0,
        });
      }
      summary.withdraw = { count: gone.length, owned, share: policy.share, defaultDecision: policy.defaultDecision };
      if (policy.stop && !summary.stop) summary.stop = { kind: 'withdraw', text: `Полный реестр снимает ${gone.length} из ${owned} тегов (${Math.round(policy.share * 100)} %, больше 20 %): похоже, файл не тот или неполный. Продолжить можно только с комментарием.` };
    }
    counts.withdrawn = withdrawn;
  }
  await db.$transaction(async (tx: any) => {
    await tx.tagImportRow.deleteMany({ where: { batchId } });
    for (let i = 0; i < data.length; i += 500) await tx.tagImportRow.createMany({ data: data.slice(i, i + 500) });
  }, TX);
  const color = (c: string) => data.filter((d) => d.color === c && d.change !== 'withdrawn').length;
  Object.assign(summary, { green: color('green'), yellow: color('yellow'), red: color('red'), gray: color('gray'), changes: counts, maskChanged: o.maskChanged || summary.maskChanged || false });
  await db.tagImportBatch.update({ where: { id: batchId }, data: { summaryJson: JSON.stringify(summary) } });
}

function rowData(batchId: string, r: RegistryRow, m: any): any {
  return {
    id: randomUUID(), batchId, rowNo: r.rowNo, sheet: r.sheet, rawValue: r.tag.raw, valueNorm: r.tag.norm, fieldsJson: JSON.stringify(r.fields),
    findingsJson: JSON.stringify(r.findings), candidatesJson: JSON.stringify(m.candidates || []), positionId: m.positionId, rule: m.rule, why: m.why || '',
    score: m.score || 0, color: m.color, decision: m.decision || 'proposed', change: m.change || '', currentTag: m.currentTag || '', nuclear: !!m.nuclear, positionRev: m.positionRev || 0,
    question: m.question || '', questionState: m.questionState || '', reason: m.reason || '', decidedById: m.decidedById || null, decidedByName: m.decidedByName || '',
    ownerId: m.ownerId || null, classCode: m.classCode || '',
  };
}

/** Строки пакета обратно в вид разбора (для «Ждёт XML» и пересчёта после смены маски) */
function regRowsOf(rows: any[]): RegistryRow[] {
  return rows.filter((r: any) => r.change !== 'withdrawn').map((r: any) => {
    const findings = parse<string[]>(r.findingsJson, []);
    const twin = findings.map((x) => /^похоже на (\S+)/.exec(x)?.[1]).find(Boolean);
    return {
      rowNo: r.rowNo, sheet: r.sheet, tag: { raw: r.rawValue, norm: r.valueNorm, fixes: [], ...(twin ? { twin } : {}) }, fields: parse(r.fieldsJson, {}), findings,
      ...(['dup', 'junk', 'no-tag', 'multi'].includes(r.rule) ? { skip: r.rule } : {}),
    } as RegistryRow;
  });
}

/** Пересчитать строки пакета: после XML («Ждёт XML» → сверка) или после новой версии маски */
export async function rematchBatch(db: any, projectId: string, batchId: string, actor: Actor, o: { maskChanged?: boolean } = {}): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (!OPEN.includes(batch.status)) throw new AppError(409, 'Пересчитать можно только неприменённый пакет');
  assertHolder(batch, actor);
  const live = await db.tagPosition.count({ where: { projectId, status: { not: 'void' } } });
  if (!live) throw new AppError(409, 'Позиций в проекте ещё нет: загрузите XML ВЕРОСА в «Оборудовании» и присвойте теги');
  const rows = await db.tagImportRow.findMany({ where: { batchId }, orderBy: { rowNo: 'asc' } });
  const summary = parse<any>(batch.summaryJson, {});
  const data: any = { status: 'planned', lastActionAt: new Date() };
  if (o.maskChanged) {
    const mask = await activeMask(db, projectId);
    data.maskVersion = mask?.version || 0;
    summary.maskChanged = true;
    summary.maskShare = mask ? maskShare(rows.filter((r: any) => r.change !== 'withdrawn').map((r: any) => r.valueNorm), parse<string[]>(mask.shapesJson, [])) : 1;
    summary.lowParse = false;
    if (summary.stop?.kind === 'mask') summary.stop = null;
  }
  summary.waitingXml = false;
  data.summaryJson = JSON.stringify(summary);
  await db.tagImportBatch.update({ where: { id: batchId }, data });
  await writeRows(db, projectId, batchId, regRowsOf(rows), actor, { matchNow: true, maskChanged: !!(o.maskChanged || summary.maskChanged) });
  await addHistory(db, projectId, batchId, o.maskChanged ? 'lk.import-mask' : 'lk.import-matched', undefined, { maskVersion: data.maskVersion }, '', actor);
  return batchView(db, projectId, batchId);
}

/** Стоп (не та маска, та же буква ревизии, снимается больше 20 %): дальше только с комментарием */
export async function continueBatch(db: any, projectId: string, batchId: string, comment: string, actor: Actor): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  assertHolder(batch, actor);
  const summary = parse<any>(batch.summaryJson, {});
  if (!summary.stop) return batchView(db, projectId, batchId);
  if (summary.stop.kind === 'mask') throw new AppError(409, 'Не та маска: отмените пакет («не тот проект») или заведите новую версию маски («сменилась маска»)');
  const text = String(comment || '').trim();
  if (!text) throw new AppError(422, 'Продолжить можно только с комментарием');
  const stop = summary.stop;
  summary.stop = null;
  summary.continued = { kind: stop.kind, comment: text, by: actor.name };
  await db.tagImportBatch.update({ where: { id: batchId }, data: { summaryJson: JSON.stringify(summary), comment: [batch.comment, text].filter(Boolean).join('\n'), lastActionAt: new Date() } });
  await addHistory(db, projectId, batchId, 'lk.import-continued', { stop: stop.kind }, undefined, text, actor);
  return batchView(db, projectId, batchId);
}

// ── Вид пакета ───────────────────────────────────────────────────────────

export async function batchView(db: any, projectId: string, batchId: string): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  const rows = await db.tagImportRow.findMany({ where: { batchId }, orderBy: { rowNo: 'asc' } });
  const projectCode = await projectCodeOf(db, projectId);
  const posIds = [...new Set(rows.flatMap((r: any) => [r.positionId, r.ownerId, r.createdPositionId]).filter(Boolean))] as string[];
  const cands = rows.flatMap((r: any) => parse<any[]>(r.candidatesJson, []).map((c) => c.positionId));
  const ids = [...new Set([...posIds, ...cands])];
  const positions = ids.length ? await db.tagPosition.findMany({ where: { id: { in: ids } } }) : [];
  const pos = new Map<string, any>(positions.map((p: any) => [p.id, positionOut(p, projectCode)]));
  const registry = batch.registryId ? await db.tagRegistry.findUnique({ where: { id: batch.registryId } }) : null;
  const all = await db.tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  const h = holderOf(batch);
  const { fileBase64: _file, snapshotJson: _snap, summaryJson: _sum, ...plain } = batch;
  return {
    batch: {
      ...plain, summary: parse(batch.summaryJson, {}), no: all.findIndex((x: any) => x.id === batch.id) + 1, hasSnapshot: !!batch.snapshotJson, hasFile: !!batch.fileBase64,
      registry: registry ? { id: registry.id, name: registry.name, designer: registry.designer, discipline: registry.discipline } : null,
      lock: OPEN.includes(batch.status) ? { holderId: h.id, holderName: h.name, since: h.since, stale: lockStale(batch) } : null,
      remaining: rows.filter((r: any) => needsDecision(r)).length,
    },
    rows: rows.map((r: any) => {
      const p = r.positionId ? pos.get(r.positionId) : null;
      return {
        id: r.id, rowNo: r.rowNo, sheet: r.sheet, raw: r.rawValue, tag: r.valueNorm, fields: parse(r.fieldsJson, {}), findings: parse(r.findingsJson, []),
        candidates: parse<any[]>(r.candidatesJson, []).map((c) => ({ ...c, code: pos.get(c.positionId)?.fullCode || '', name: pos.get(c.positionId)?.name || '' })),
        positionId: r.positionId, position: p || null, unitNo: p ? p.unitNo : null, rule: r.rule, why: r.why, score: r.score, color: r.color,
        decision: r.decision, decidedById: r.decidedById, decidedByName: r.decidedByName, decidedAt: r.decidedAt, reason: r.reason,
        change: r.change, currentTag: r.currentTag, question: r.question, questionState: r.questionState, answer: r.answer, answerNote: r.answerNote,
        nuclear: !!r.nuclear || !!(p && nuclearCritical(p.attrs)), ownerId: r.ownerId, owner: r.ownerId ? pos.get(r.ownerId) || null : null, classCode: r.classCode,
        createdPositionId: r.createdPositionId, twin: parse<string[]>(r.findingsJson, []).some((x) => /^похоже на/.test(x)),
      };
    }),
  };
}

// ── Решения по строкам ───────────────────────────────────────────────────

/**
 * Решение по строке: Принять (в том числе «Другая позиция»), Не наше, Вопрос, Создать кандидата,
 * Снять / Оставить до ответа (снятый тег). «Принять зелёные» — только зелёные без подсказки
 * «похоже на» и без отметки АЭС; можно по одной установке.
 * Право: решает тот, у кого «Стенд проверки» (tagging.edit) — допущение: в документе отдельное
 * право tagging.review дано предложением.
 */
export async function decideRows(db: any, projectId: string, batchId: string, b: { rows?: Array<{ id: string; decision: string; positionId?: string | null; reason?: string; question?: string; ownerId?: string; classCode?: string }>; acceptGreen?: boolean; unitNo?: number | null }, actor: Actor): Promise<number> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (batch.status === 'waiting-xml') throw new AppError(409, 'Пакет ждёт XML: строки ещё не сопоставлены с позициями');
  if (batch.status !== 'planned') throw new AppError(409, 'Пакет уже применён или отменён: решения не меняются');
  assertHolder(batch, actor);
  const summary = parse<any>(batch.summaryJson, {});
  if (summary.stop) throw new AppError(409, summary.stop.text);
  const now = new Date();
  const by = { decidedById: actor.id || null, decidedByName: actor.name, decidedAt: now };
  let n = 0;
  if (b.acceptGreen) {
    const green = await db.tagImportRow.findMany({ where: { batchId, color: 'green', decision: 'proposed', positionId: { not: null } } });
    const ids = green.map((g: any) => g.positionId);
    const live = ids.length ? await db.tagPosition.findMany({ where: { id: { in: ids } } }) : [];
    const byId = new Map<string, any>(live.map((p: any) => [p.id, p]));
    const unitNo = b.unitNo === undefined || b.unitNo === null || (b.unitNo as any) === '' ? null : Number(b.unitNo);
    for (const g of green) {
      const p = byId.get(g.positionId);
      if (!p || nuclearCritical(parse<any>(p.attrsJson, {})) || g.nuclear) continue;
      if (parse<string[]>(g.findingsJson, []).some((x) => /^похоже на/.test(x))) continue;
      if (unitNo !== null && p.unitNo !== unitNo) continue;
      await db.tagImportRow.update({ where: { id: g.id }, data: { decision: 'accepted', ...by } });
      n++;
    }
  }
  const { classes } = (b.rows || []).some((r) => r.decision === 'create') ? await loadClasses(db) : { classes: [] as any[] };
  for (const r of b.rows || []) {
    const row = await db.tagImportRow.findUnique({ where: { id: String(r.id) } });
    if (!row || row.batchId !== batchId) continue;
    const decision = String(r.decision || '');
    if (!['accepted', 'foreign', 'question', 'create', 'withdraw', 'keep', 'proposed', 'rejected', 'disputed', 'deferred'].includes(decision)) throw new AppError(400, 'Неизвестное решение');
    const reason = String(r.reason || '').trim();
    const data: any = { decision, reason, ...by };
    if (row.change === 'withdrawn' && !['withdraw', 'keep', 'proposed'].includes(decision)) throw new AppError(422, `Тег ${row.valueNorm} снят в реестре: решение — «Снять» или «Оставить до ответа»`);
    if (row.change !== 'withdrawn' && ['withdraw', 'keep'].includes(decision)) throw new AppError(422, `Строка ${row.rowNo}: «Снять» — только для тега, которого нет в новой ревизии`);
    if (decision === 'accepted') {
      const positionId = r.positionId === undefined ? row.positionId : (r.positionId || null);
      if (!positionId) throw new AppError(422, `Строка ${row.rowNo}: выберите позицию для пары`);
      if (row.change === 'disputed' && positionId === row.positionId) throw new AppError(422, `Строка ${row.rowNo}: спорная строка не применяется — задайте вопрос проектировщику`);
      const pos = await db.tagPosition.findUnique({ where: { id: positionId } });
      if (!pos || pos.projectId !== projectId || pos.status === 'void') throw new AppError(404, 'Позиция не найдена или снята');
      // «Другая позиция»: другой код — только с причиной
      if (row.positionId && positionId !== row.positionId) {
        const proposed = await db.tagPosition.findUnique({ where: { id: row.positionId }, select: { classCode: true, level: true } });
        if (proposed && (proposed.classCode !== pos.classCode || proposed.level !== pos.level) && !reason) throw new AppError(422, `Строка ${row.rowNo}: у выбранной позиции другой код (${pos.classCode || 'установка'}) — нужна причина`);
      }
      if (nuclearCritical(parse<any>(pos.attrsJson, {})) && !reason) throw new AppError(422, `Строка ${row.rowNo}: позицию АЭС (класс безопасности, сейсмика или канал) подтверждают с комментарием`);
      // «Два реестра — один тег»: тег другого реестра на другой позиции — спорный, без перезаписи
      const held = await db.tagDesignation.findFirst({ where: { projectId, uniqueKey: `P:${compareKey(row.valueNorm)}` } });
      if (held && held.positionId !== positionId && held.registryId && batch.registryId && held.registryId !== batch.registryId) throw new AppError(422, `Строка ${row.rowNo}: тег ${row.valueNorm} уже стоит на другой позиции из другого реестра — спорный, два источника. Задайте вопрос`);
      data.positionId = positionId;
      data.nuclear = nuclearCritical(parse<any>(pos.attrsJson, {}));
    } else if (decision === 'question') {
      data.question = String(r.question ?? row.question ?? '').trim();
      data.questionState = data.question ? 'open' : '';
    } else if (decision === 'create') {
      if (row.positionId && row.change !== 'nopair') throw new AppError(422, `Строка ${row.rowNo}: у строки уже есть пара — «Создать кандидата» только для тега без позиции`);
      const owner = r.ownerId ? await db.tagPosition.findUnique({ where: { id: String(r.ownerId) } }) : null;
      if (!owner || owner.projectId !== projectId || owner.status === 'void') throw new AppError(422, `Строка ${row.rowNo}: выберите владельца кандидата (установку или агрегат)`);
      const code = String(r.classCode || '').trim();
      const c = classes.find((x: any) => x.code === code);
      if (!c) throw new AppError(422, `Строка ${row.rowNo}: выберите код кандидата из справочника`);
      if (c.level === 'aggregate' && owner.level !== 'unit') throw new AppError(422, `${code} — агрегат: его владелец — установка`);
      Object.assign(data, { ownerId: owner.id, classCode: code, positionId: null });
    } else if (decision === 'proposed') {
      Object.assign(data, { decidedById: null, decidedByName: '', decidedAt: null });
    }
    await db.tagImportRow.update({ where: { id: row.id }, data });
    n++;
  }
  await touch(db, batchId, actor);
  return n;
}

// ── Применение ───────────────────────────────────────────────────────────

/**
 * Применение пакета одной транзакцией: принятые пары — подтверждённые проектные теги (основные),
 * снятые — withdrawn (основным снова становится внутренний), кандидаты «по реестру» заводятся.
 * Перед записью — снимок «до» в пакете. Конфликт уникальности или версии — отказ с перечнем.
 */
export async function applyBatch(db: any, projectId: string, batchId: string, actor: Actor, o: { comment?: string } = {}): Promise<{ applied: number; disputed: number; withdrawn: number; created: number }> {
  const pre = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!pre || pre.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (pre.status === 'waiting-xml') throw new AppError(409, 'Пакет ждёт XML: сначала сопоставьте его с позициями');
  const preSummary = parse<any>(pre.summaryJson, {});
  if (preSummary.stop) throw new AppError(409, preSummary.stop.text);
  // Правило четырёх глаз для проекта АЭС: пары АЭС применяет не тот, кто их подтверждал
  if ((await projectTagFlags(db, projectId)).nuclear) {
    const mineNuclear = await db.tagImportRow.count({ where: { batchId, decision: 'accepted', nuclear: true, decidedById: actor.id || '__none__' } });
    if (mineNuclear) throw Object.assign(new AppError(403, `Проект АЭС: вы подтверждали ${mineNuclear} пар АЭС в этом пакете — применяет другой человек (правило четырёх глаз)`), { code: 'FOUR_EYES' });
  }
  const { classes } = await loadClasses(db);
  return db.$transaction(async (tx: any) => {
    const batch = await tx.tagImportBatch.findUnique({ where: { id: batchId } });
    if (batch.status !== 'planned') throw new AppError(409, 'Пакет уже применён или отменён');
    // W1: пакет «занимается» первой записью транзакции (сверка rev): два одновременных «Применить»
    // на PostgreSQL/MariaDB иначе оба видели бы «planned» и писали обозначения дважды
    const claimed = await tx.tagImportBatch.updateMany({ where: { id: batchId, status: 'planned', rev: batch.rev }, data: { rev: { increment: 1 } } });
    if (!claimed.count) throw new AppError(409, 'Пакет уже применяет другой человек или его изменили: обновите экран');
    const rows = await tx.tagImportRow.findMany({ where: { batchId, decision: { in: ['accepted', 'disputed', 'withdraw', 'create'] } } });
    const accepted = rows.filter((r: any) => r.decision === 'accepted' && r.positionId);
    const withdraw = rows.filter((r: any) => r.decision === 'withdraw' && r.positionId);
    const create = rows.filter((r: any) => r.decision === 'create' && r.ownerId);
    // Версии: если позицию изменили после плана — ничего не пишется, экран показывает все такие
    const touchedIds = [...new Set([...accepted, ...withdraw].map((r: any) => r.positionId))];
    const live = touchedIds.length ? await tx.tagPosition.findMany({ where: { id: { in: touchedIds } } }) : [];
    const liveById = new Map<string, any>(live.map((p: any) => [p.id, p]));
    // Конфликт — позиция снята или её проектный тег поменяли после расчёта (утверждение внутреннего
    // тега версию тоже меняет, но пару не задевает — допущение, чтобы утверждение не ломало пакет)
    const conflicts = [...accepted, ...withdraw].filter((r: any) => {
      const p = liveById.get(r.positionId);
      return !p || p.status === 'void' || (r.positionRev && p.rev !== r.positionRev && (p.projectTag || '') !== (r.currentTag || ''));
    });
    if (conflicts.length) throw Object.assign(new AppError(409, `После расчёта пакета изменились позиции: ${conflicts.map((r: any) => liveById.get(r.positionId)?.code).join(', ')}. Нажмите «Пересчитать».`), { code: 'BULK_CONFLICT', conflicts: conflicts.map((r: any) => ({ rowId: r.id, positionId: r.positionId, code: liveById.get(r.positionId)?.code })) });
    // Одна позиция — один проектный тег в пакете, один тег — одна позиция
    const byPos = new Map<string, any>(), byTag = new Map<string, any>();
    for (const r of accepted) {
      if (byPos.has(r.positionId)) throw new AppError(409, `Строки ${byPos.get(r.positionId).rowNo} и ${r.rowNo} ведут на одну позицию`);
      byPos.set(r.positionId, r);
      const k = compareKey(r.valueNorm);
      if (byTag.has(k)) throw new AppError(409, `Тег ${r.valueNorm} принят для двух позиций (строки ${byTag.get(k).rowNo} и ${r.rowNo})`);
      byTag.set(k, r);
    }
    for (const r of create) {
      const k = compareKey(r.valueNorm);
      if (byTag.has(k)) throw new AppError(409, `Тег ${r.valueNorm} принят дважды (строки ${byTag.get(k).rowNo} и ${r.rowNo})`);
      byTag.set(k, r);
    }
    // Снимок «до»: обозначения затронутых позиций и тегов, основной тег, версии
    const prev = await tx.tagDesignation.findMany({ where: { projectId, scheme: 'PROJECT', status: { in: ['confirmed', 'disputed'] } } });
    const affectedPos = new Set<string>([...touchedIds]);
    for (const d of prev) if (byTag.has(compareKey(d.valueNorm))) affectedPos.add(d.positionId);
    const snapPositions = affectedPos.size ? await tx.tagPosition.findMany({ where: { id: { in: [...affectedPos] } } }) : [];
    const snapshot: any = {
      at: new Date().toISOString(),
      positions: snapPositions.map((p: any) => ({ id: p.id, code: p.code, projectTag: p.projectTag, status: p.status, rev: p.rev })),
      designations: prev.filter((d: any) => affectedPos.has(d.positionId) || byTag.has(compareKey(d.valueNorm))).map((d: any) => ({ id: d.id, status: d.status, uniqueKey: d.uniqueKey, validTo: d.validTo, sourcesJson: d.sourcesJson, positionId: d.positionId, valueNorm: d.valueNorm })),
      createdDesignations: [] as string[], createdPositions: [] as string[], after: {} as Record<string, { rev: number; projectTag: string; status: string }>,
    };
    const superseded: string[] = [];
    const secondSource = new Set<string>();
    // Сначала снимаем прежние основные у затронутых позиций и у позиций, чей тег теперь уходит другим
    for (const d of prev.filter((x: any) => x.status === 'confirmed')) {
      const k = compareKey(d.valueNorm);
      const target = byTag.get(k);
      if (target && target.positionId === d.positionId && target.decision === 'accepted') { secondSource.add(d.id); continue; }
      if (byPos.has(d.positionId) || (target && target.positionId !== d.positionId)) {
        await tx.tagDesignation.update({ where: { id: d.id }, data: { status: 'superseded', uniqueKey: null, validTo: new Date() } });
        // W1: версия позиции растёт — иначе пакет другого реестра, рассчитанный до этого, не увидел бы,
        // что позиция потеряла тег (сверка версии при применении — BULK_CONFLICT)
        await tx.tagPosition.update({ where: { id: d.positionId }, data: { projectTag: '', rev: { increment: 1 } } });
        superseded.push(d.id);
      }
    }
    const createdIds: string[] = [];
    const now = new Date();
    for (const r of accepted) {
      const p = await tx.tagPosition.findUnique({ where: { id: r.positionId } });
      if (!p || p.projectId !== projectId || p.status === 'void') throw new AppError(409, `Строка ${r.rowNo}: позиция снята или удалена — пересчитайте пакет`);
      const held = prev.find((d: any) => secondSource.has(d.id) && d.positionId === p.id && compareKey(d.valueNorm) === compareKey(r.valueNorm));
      if (held) {
        // тот же тег у той же позиции: из другого реестра — второй источник, из своего — без изменений
        if (held.registryId && batch.registryId && held.registryId !== batch.registryId) {
          const sources = parse<any[]>(held.sourcesJson, []);
          sources.push({ registryId: batch.registryId, batchId, rowNo: r.rowNo, at: now.toISOString() });
          await tx.tagDesignation.update({ where: { id: held.id }, data: { sourcesJson: JSON.stringify(sources) } });
        }
        continue;
      }
      try {
        const d = await tx.tagDesignation.create({ data: { projectId, positionId: p.id, scheme: 'PROJECT', value: r.rawValue, valueNorm: r.valueNorm, status: 'confirmed', uniqueKey: `P:${compareKey(r.valueNorm)}`, batchId, importRowId: r.id, registryId: batch.registryId || null, createdById: actor.id || null, createdByName: actor.name } });
        snapshot.createdDesignations.push(d.id);
      } catch (e: any) {
        if (/UNIQUE|unique|Duplicate/i.test(String(e?.message || '')) || e?.code === 'P2002') throw new AppError(409, `Проектный тег ${r.valueNorm} уже стоит у другой позиции. Один действующий проектный тег — одна позиция`);
        throw e;
      }
      await tx.tagPosition.update({ where: { id: p.id }, data: { projectTag: r.valueNorm, rev: { increment: 1 } } });
      await addHistory(tx, projectId, p.id, 'lk.project-tag', { projectTag: p.projectTag }, { projectTag: r.valueNorm }, `Реестр «${batch.fileName}»${batch.revision ? ` rev ${batch.revision}` : ''}, строка ${r.rowNo}`, actor);
    }
    // Кандидаты «по реестру»: черновик у выбранного владельца, в КП и закупку не идёт до утверждения
    for (const r of create) {
      const owner = await tx.tagPosition.findUnique({ where: { id: r.ownerId } });
      const c = classes.find((x: any) => x.code === r.classCode);
      if (!owner || owner.status === 'void' || !c) throw new AppError(409, `Строка ${r.rowNo}: владелец кандидата снят или кода нет — пересчитайте пакет`);
      const fields = parse<any>(r.fieldsJson, {});
      const level = c.level === 'unit' ? 'aggregate' : c.level;
      const pos = await createPositionTx(tx, projectId, { level, classCode: c.code, parentId: owner.id, source: 'registry', name: fields.name || `${c.name} по реестру`, attrs: { registryCandidate: '1', registryTag: r.valueNorm } }, actor);
      const d = await tx.tagDesignation.create({ data: { projectId, positionId: pos.id, scheme: 'PROJECT', value: r.rawValue, valueNorm: r.valueNorm, status: 'confirmed', uniqueKey: `P:${compareKey(r.valueNorm)}`, batchId, importRowId: r.id, registryId: batch.registryId || null, createdById: actor.id || null, createdByName: actor.name } });
      await tx.tagPosition.update({ where: { id: pos.id }, data: { projectTag: r.valueNorm } });
      await tx.tagImportRow.update({ where: { id: r.id }, data: { createdPositionId: pos.id, positionId: pos.id } });
      snapshot.createdDesignations.push(d.id);
      snapshot.createdPositions.push(pos.id);
      createdIds.push(pos.id);
    }
    // Снятые в реестре: withdrawn, основным снова становится внутренний тег, выданные документы — к переизданию
    const withdrawnIds: string[] = [];
    for (const r of withdraw) {
      const d = await tx.tagDesignation.findFirst({ where: { projectId, positionId: r.positionId, scheme: 'PROJECT', status: 'confirmed', uniqueKey: `P:${compareKey(r.valueNorm)}` } });
      if (!d) continue;
      await tx.tagDesignation.update({ where: { id: d.id }, data: { status: 'withdrawn', uniqueKey: null, validTo: now } });
      await tx.tagPosition.update({ where: { id: r.positionId }, data: { projectTag: '', rev: { increment: 1 } } });
      await addHistory(tx, projectId, r.positionId, 'lk.project-tag', { projectTag: d.valueNorm }, { projectTag: '' }, `Снят в реестре «${batch.fileName}»${batch.revision ? ` rev ${batch.revision}` : ''}`, actor);
      withdrawnIds.push(d.id);
      await markReissue(tx, projectId, r.positionId, d.valueNorm, `проектный тег ${d.valueNorm} снят в реестре (пакет ${batch.fileName})`);
    }
    const disputed = rows.filter((r: any) => r.decision === 'disputed');
    for (const r of disputed) {
      if (!r.positionId) continue;
      const d = await tx.tagDesignation.create({ data: { projectId, positionId: r.positionId, scheme: 'PROJECT', value: r.rawValue, valueNorm: r.valueNorm, status: 'disputed', uniqueKey: null, batchId, importRowId: r.id, registryId: batch.registryId || null, note: r.reason || '', createdById: actor.id || null, createdByName: actor.name } });
      snapshot.createdDesignations.push(d.id);
    }
    const afterIds = [...new Set([...affectedPos, ...createdIds])];
    const after = afterIds.length ? await tx.tagPosition.findMany({ where: { id: { in: afterIds } }, select: { id: true, rev: true, unitNo: true, projectTag: true, status: true } }) : [];
    for (const p of after) snapshot.after[p.id] = { rev: p.rev, projectTag: p.projectTag || '', status: p.status };
    const staleJsonUnits = [...new Set(after.map((p: any) => p.unitNo))].sort((a: any, b: any) => a - b);
    const summary = { ...parse<any>(batch.summaryJson, {}), superseded, accepted: accepted.length, disputed: disputed.length, withdrawn: withdrawnIds.length, created: createdIds.length, staleJsonUnits };
    await tx.tagImportBatch.update({ where: { id: batchId }, data: { status: 'applied', appliedById: actor.id || null, appliedByName: actor.name, appliedAt: new Date(), summaryJson: JSON.stringify(summary), snapshotJson: JSON.stringify(snapshot), comment: [batch.comment, String(o.comment || '').trim()].filter(Boolean).join('\n'), holderId: null, holderName: '', rev: { increment: 1 } } });
    await addHistory(tx, projectId, batchId, 'lk.import-applied', undefined, { accepted: accepted.length, disputed: disputed.length, withdrawn: withdrawnIds.length, created: createdIds.length }, [batch.fileName, String(o.comment || '').trim()].filter(Boolean).join(' — '), actor);
    return { applied: accepted.length, disputed: disputed.length, withdrawn: withdrawnIds.length, created: createdIds.length };
  }, TX);
}

/** Документы наружу, где позиция ушла с этим проектным тегом, — «к переизданию» */
async function markReissue(tx: any, projectId: string, positionId: string, projectTag: string, note: string): Promise<number> {
  const issues = await tx.tagIssue.findMany({ where: { projectId, positionId, projectTag } });
  const ids = [...new Set(issues.map((i: any) => i.batchId))] as string[];
  if (!ids.length) return 0;
  const batches = await tx.tagIssueBatch.findMany({ where: { id: { in: ids }, external: true } });
  for (const b of batches) await tx.tagIssueBatch.update({ where: { id: b.id }, data: { reissue: true, reissueNote: [b.reissueNote, note].filter(Boolean).join('; ').slice(0, 2000) } });
  return batches.length;
}

// ── Откат ────────────────────────────────────────────────────────────────

/** Пакеты реестра откатываются по порядку, с последнего; старые пакеты без реестра — по проекту */
async function laterApplied(db: any, batch: any): Promise<any | null> {
  return db.tagImportBatch.findFirst({ where: { projectId: batch.projectId, registryId: batch.registryId ?? null, status: 'applied', appliedAt: { gt: batch.appliedAt } }, orderBy: { appliedAt: 'desc' } });
}

/**
 * Позицию изменили после применения: её проектный тег уже не тот, что поставил пакет, или её сняли.
 * Утверждение и выдача внутреннего тега версию тоже меняют, но пару не трогают — это не изменение.
 */
function changedSince(after: any, p: any): boolean {
  if (!after || typeof after !== 'object') return false;
  return (p.projectTag || '') !== (after.projectTag || '') || (p.status === 'void' && after.status !== 'void');
}

/** Что сделает откат: «было → станет», позиции, изменённые после применения, документы к переизданию */
export async function rollbackPlan(db: any, projectId: string, batchId: string): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (batch.status !== 'applied') throw new AppError(409, 'Откатить можно только применённый пакет');
  const later = await laterApplied(db, batch);
  const projectCode = await projectCodeOf(db, projectId);
  const snap = parse<any>(batch.snapshotJson, null);
  const mine = await db.tagDesignation.findMany({ where: { batchId } });
  const ids = [...new Set([...(snap?.positions || []).map((p: any) => p.id), ...mine.map((d: any) => d.positionId), ...(snap?.createdPositions || [])])] as string[];
  const live = ids.length ? await db.tagPosition.findMany({ where: { id: { in: ids } } }) : [];
  const before = new Map<string, any>((snap?.positions || []).map((p: any) => [p.id, p]));
  const created = new Set<string>(snap?.createdPositions || []);
  const rows = live.map((p: any) => ({
    positionId: p.id, code: positionOut(p, projectCode).fullCode, name: p.name, now: p.projectTag || '', will: created.has(p.id) ? '(кандидат снимается)' : (before.get(p.id)?.projectTag ?? ''),
    changedAfter: changedSince(snap?.after?.[p.id], p), candidate: created.has(p.id),
  })).filter((r: any) => r.now !== r.will || r.candidate);
  const issued = await db.tagIssueBatch.findMany({ where: { projectId, external: true, createdAt: { gt: batch.appliedAt } }, orderBy: { createdAt: 'desc' } });
  const tagged = issued.length ? await db.tagIssue.findMany({ where: { batchId: { in: issued.map((i: any) => i.id) }, positionId: { in: ids.length ? ids : ['-'] } } }) : [];
  const issuedAfter = issued.filter((i: any) => tagged.some((t: any) => t.batchId === i.id && t.projectTag)).map((i: any) => ({ id: i.id, kind: i.kind, target: i.target, createdAt: i.createdAt, createdByName: i.createdByName }));
  return { batchId, legacy: !snap, later: later ? { id: later.id, fileName: later.fileName, revision: later.revision } : null, rows, changedAfter: rows.filter((r: any) => r.changedAfter), issuedAfter, issuedCount: issued.length };
}

/**
 * Откат — тоже пакет: «было → станет», одна транзакция, запись в историю. Комментарий обязателен
 * (допущение: в документе — «при откате комментарий обязателен» в таблице прав и «требует комментарий»,
 * если ушли документы). Позиции, изменённые после применения, откатываются только явным решением
 * (includeChanged). Кандидаты «по реестру» получают void, а не удаляются.
 */
export async function rollbackBatch(db: any, projectId: string, batchId: string, confirm: boolean, actor: Actor, o: { comment?: string; includeChanged?: string[] } = {}): Promise<{ restored: number; removed: number; issuedAfter: number; skipped: string[]; voided: number }> {
  const comment = String(o.comment || '').trim();
  if (!comment) throw new AppError(422, 'Откат — только с комментарием: почему откатываете');
  const plan = await rollbackPlan(db, projectId, batchId);
  if (plan.later) throw new AppError(409, `Откат — только в обратном порядке: сначала откатите пакет «${plan.later.fileName}»${plan.later.revision ? ` (rev ${plan.later.revision})` : ''}`);
  return db.$transaction(async (tx: any) => {
    const batch = await tx.tagImportBatch.findUnique({ where: { id: batchId } });
    if (batch.status !== 'applied') throw new AppError(409, 'Откатить можно только применённый пакет');
    // W1: как при применении — двойной одновременный откат не пишет снимок «до» дважды
    const claimed = await tx.tagImportBatch.updateMany({ where: { id: batchId, status: 'applied', rev: batch.rev }, data: { rev: { increment: 1 } } });
    if (!claimed.count) throw new AppError(409, 'Пакет уже откатывает другой человек или его изменили: обновите экран');
    const issuedAfter = await tx.tagIssueBatch.count({ where: { projectId, external: true, createdAt: { gt: batch.appliedAt } } });
    if (issuedAfter && !confirm) throw Object.assign(new AppError(409, `После пакета уже выданы документы с новыми тегами: ${issuedAfter}. Подтвердите откат — эти документы пойдут к переизданию`), { issuedAfter });
    const snap = parse<any>(batch.snapshotJson, null);
    const include = new Set((o.includeChanged || []).map(String));
    const skip = new Set<string>(plan.changedAfter.map((r: any) => r.positionId).filter((id: string) => !include.has(id)));
    const now = new Date();
    const mine = await tx.tagDesignation.findMany({ where: { batchId } });
    let removed = 0, restored = 0, voided = 0;
    for (const d of mine) {
      if (skip.has(d.positionId)) continue;
      await tx.tagDesignation.update({ where: { id: d.id }, data: { status: 'void', uniqueKey: null, validTo: now } });
      if (d.status === 'confirmed') {
        await tx.tagPosition.update({ where: { id: d.positionId }, data: { projectTag: '', rev: { increment: 1 } } });
        await markReissue(tx, projectId, d.positionId, d.valueNorm, `пакет реестра «${batch.fileName}» откачен: ${comment}`);
      }
      removed++;
    }
    if (snap) {
      // Обозначения — как были до пакета (сначала освобождаем, потом ставим: обмен тегами)
      for (const s of snap.designations || []) {
        if (skip.has(s.positionId)) continue;
        const cur = await tx.tagDesignation.findUnique({ where: { id: s.id } });
        if (!cur) continue;
        if (cur.status !== s.status || cur.sourcesJson !== s.sourcesJson) {
          if (s.uniqueKey) {
            const clash = await tx.tagDesignation.findFirst({ where: { projectId, uniqueKey: s.uniqueKey, id: { not: s.id } } });
            if (clash) { skip.add(s.positionId); continue; }
          }
          await tx.tagDesignation.update({ where: { id: s.id }, data: { status: s.status, uniqueKey: s.uniqueKey, validTo: s.validTo ? new Date(s.validTo) : null, sourcesJson: s.sourcesJson ?? '[]' } });
          if (s.status === 'confirmed') restored++;
        }
      }
      for (const p of snap.positions || []) {
        if (skip.has(p.id)) continue;
        // W1: тег вернулся — версия позиции растёт (открытый пакет другого реестра увидит изменение)
        const live = await tx.tagPosition.findUnique({ where: { id: p.id }, select: { projectTag: true } });
        await tx.tagPosition.update({ where: { id: p.id }, data: { projectTag: p.projectTag || '', ...(live && (live.projectTag || '') !== (p.projectTag || '') ? { rev: { increment: 1 } } : {}) } });
        await addHistory(tx, projectId, p.id, 'lk.project-tag', undefined, { projectTag: p.projectTag || '' }, `Откат пакета «${batch.fileName}»: ${comment}`, actor);
      }
      for (const id of snap.createdPositions || []) {
        if (skip.has(id)) continue;
        const p = await tx.tagPosition.findUnique({ where: { id } });
        if (!p || p.status === 'void') continue;
        await tx.tagPosition.update({ where: { id }, data: { status: 'void', voidAt: now, voidReason: `Откат пакета реестра «${batch.fileName}»`, projectTag: '', rev: { increment: 1 } } });
        await addHistory(tx, projectId, id, 'lk.status', { status: p.status }, { status: 'void' }, `Кандидат по реестру: откат пакета — ${comment}`, actor);
        voided++;
      }
    } else {
      // Пакет до снимков: как раньше — вернуть заменённые им обозначения
      for (const id of parse<any>(batch.summaryJson, {}).superseded || []) {
        const d = await tx.tagDesignation.findUnique({ where: { id } });
        if (!d || d.status !== 'superseded') continue;
        const clash = await tx.tagDesignation.findFirst({ where: { projectId, uniqueKey: `P:${compareKey(d.valueNorm)}` } });
        if (clash) continue;
        await tx.tagDesignation.update({ where: { id }, data: { status: 'confirmed', uniqueKey: `P:${compareKey(d.valueNorm)}`, validTo: null } });
        await tx.tagPosition.update({ where: { id: d.positionId }, data: { projectTag: d.valueNorm, rev: { increment: 1 } } });
        restored++;
      }
    }
    await tx.tagImportBatch.update({ where: { id: batchId }, data: { status: 'rolledback', rolledBackAt: now, rollbackComment: comment, rolledBackByName: actor.name, rev: { increment: 1 } } });
    const skipped = [...skip];
    await addHistory(tx, projectId, batchId, 'lk.import-rolledback', undefined, { removed, restored, voided, skipped: skipped.length }, `${batch.fileName} — ${comment}`, actor);
    return { restored, removed, issuedAfter, skipped, voided };
  }, TX);
}

export async function cancelBatch(db: any, projectId: string, batchId: string, actor?: Actor, opts: { isAdmin?: boolean } = {}): Promise<void> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (!OPEN.includes(batch.status)) throw new AppError(409, 'Отменить можно только неприменённый пакет');
  if (actor && !opts.isAdmin) assertHolder(batch, actor);
  // X1: отмена — только неприменённого: «Применить» в другой вкладке мог успеть раньше (на
  // PostgreSQL/MariaDB запись ждёт его транзакцию), и применённый пакет иначе стал бы «отменённым»
  const done = await db.tagImportBatch.updateMany({ where: { id: batchId, status: { in: OPEN } }, data: { status: 'cancelled', holderId: null, holderName: '' } });
  if (!done.count) throw new AppError(409, 'Пакет уже применили или отменили: обновите экран');
  if (actor) await addHistory(db, projectId, batchId, 'lk.import-cancelled', undefined, undefined, batch.fileName, actor);
}
