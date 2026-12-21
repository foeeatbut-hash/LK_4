/**
 * Пакет реестра проектировщика: всё вокруг плана и применения (specs/tagging-design-part2.md) —
 * реестры, маска, разбор файла до записи (шаги 1–3 мастера), блокировка («Продолжить за него»,
 * снятие администратором), итог перед применением (шаг 5), «Запрос проектировщику» в Excel и
 * возврат ответов, «откуда этот проектный тег» (значок «i»). Ядро пакета — server/tagRegistryImport.ts.
 */
import ExcelJS from 'exceljs';
import { AppError } from './context.js';
import { addHistory, issue, positionOut, projectCodeOf, type Actor } from './tagRegistry.js';
import {
  activeMask, assertHolder, batchView, createMask, holderOf, lockStale, nuclearCritical, readRegistryFile, registryOf, sheetsOf, type PlanInput,
} from './tagRegistryImport.js';
import { ANSWERS, FIELD_TITLE, answerOf, compareKey, needsDecision, type Field } from '../src/tagging/internal/index.js';

const parse = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};

// ── Реестры ──────────────────────────────────────────────────────────────

export async function listRegistries(db: any, projectId: string): Promise<any[]> {
  const regs = await db.tagRegistry.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  const batches = await db.tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { id: true, registryId: true, status: true, revision: true, appliedAt: true, fileName: true, holderId: true, holderName: true, createdById: true, createdByName: true, lastActionAt: true, createdAt: true } });
  return regs.map((r: any) => {
    const mine = batches.filter((b: any) => b.registryId === r.id);
    const applied = mine.filter((b: any) => b.status === 'applied').sort((a: any, b: any) => +new Date(b.appliedAt) - +new Date(a.appliedAt))[0];
    const open = mine.filter((b: any) => ['planned', 'waiting-xml'].includes(b.status)).pop();
    return {
      id: r.id, name: r.name, designer: r.designer, discipline: r.discipline, scope: parse(r.scopeJson, {}), createdAt: r.createdAt, rev: r.rev,
      lastApplied: applied ? { id: applied.id, revision: applied.revision, appliedAt: applied.appliedAt, fileName: applied.fileName } : null,
      open: open ? { id: open.id, revision: open.revision, status: open.status, holderName: holderOf(open).name, since: holderOf(open).since, stale: lockStale(open) } : null,
      batches: mine.length,
    };
  });
}

export async function createRegistry(db: any, projectId: string, b: any, actor: Actor): Promise<any> {
  const name = String(b?.name || '').trim();
  if (!name) throw new AppError(400, 'Назовите реестр: проектировщик и дисциплина, например «Реестр ОВ, Атомпроект»');
  const units = Array.isArray(b?.units) ? b.units.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 999) : [];
  const same = await db.tagRegistry.findFirst({ where: { projectId, name } });
  if (same) throw new AppError(409, `Реестр «${name}» уже есть`);
  const r = await db.tagRegistry.create({ data: { projectId, name, designer: String(b?.designer || '').trim(), discipline: String(b?.discipline || '').trim(), scopeJson: JSON.stringify(units.length ? { units } : {}), createdById: actor.id || null, createdByName: actor.name } });
  await addHistory(db, projectId, r.id, 'lk.registry-created', undefined, { name, discipline: r.discipline }, '', actor);
  return r;
}

// ── Маска ────────────────────────────────────────────────────────────────

/** «Сменилась маска»: новая версия по тегам пакета (право «Схемы и справочники»), разбор заново */
export async function newMaskFromBatch(db: any, projectId: string, batchId: string, note: string, actor: Actor): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  const rows = await db.tagImportRow.findMany({ where: { batchId, change: { not: 'withdrawn' } }, select: { valueNorm: true, rule: true } });
  const tags = rows.filter((r: any) => !['junk', 'no-tag', 'multi'].includes(r.rule)).map((r: any) => r.valueNorm);
  const mask = await createMask(db, projectId, tags, String(note || '').trim() || `сменилась маска: ${batch.fileName}`, actor);
  await addHistory(db, projectId, mask.id, 'lk.mask', undefined, { version: mask.version, shapes: parse(mask.shapesJson, []) }, String(note || ''), actor);
  return mask;
}

export async function masks(db: any, projectId: string): Promise<any[]> {
  return (await db.tagRegistryMask.findMany({ where: { projectId }, orderBy: { version: 'desc' } })).map((m: any) => ({ ...m, shapes: parse(m.shapesJson, []), sample: parse(m.sampleJson, []), shapesJson: undefined, sampleJson: undefined }));
}

// ── Разбор файла до записи (шаги 1–3) ────────────────────────────────────

export async function previewRegistry(db: any, projectId: string, b: PlanInput, actor: Actor): Promise<any> {
  let columns = b.columns;
  let sameColumns = false;
  // Для того же реестра шаг «Столбцы» пропускается: берём сопоставление прошлого пакета, если шапка та же
  if (!columns?.length && b.registryId) {
    const last = await db.tagImportBatch.findFirst({ where: { projectId, registryId: String(b.registryId), status: { in: ['applied', 'planned', 'rolledback'] } }, orderBy: { createdAt: 'desc' } });
    const s = parse<any>(last?.summaryJson, {});
    if (Array.isArray(s.columns) && s.columns.length) {
      const probe = await readRegistryFile(db, projectId, { ...b, columns: undefined });
      if (JSON.stringify(probe.headers) === JSON.stringify(s.headers)) { columns = s.columns; sameColumns = true; }
    }
  }
  const f = await readRegistryFile(db, projectId, { ...b, columns });
  const reasons = new Map<string, number>();
  for (const r of f.regRows) if (r.skip) { const k = r.findings[r.findings.length - 1]?.replace(/строк[еа]х? [\d, ]+/g, '…') || r.skip; reasons.set(k, (reasons.get(k) || 0) + 1); }
  const registry = b.registryId ? await registryOf(db, projectId, b.registryId, actor) : null;
  return {
    fileName: f.fileName, sheet: f.sheet, sheets: f.sheets, headers: f.headers, headerRows: f.headerRows, columns: f.columns, sameColumns,
    fields: Object.entries(FIELD_TITLE).map(([value, label]) => ({ value: value as Field, label })),
    rows: f.regRows.length, parsed: f.regRows.filter((r) => !r.skip).length,
    problems: f.regRows.filter((r) => r.skip).slice(0, 200).map((r) => ({ rowNo: r.rowNo, tag: r.tag.raw, skip: r.skip, note: r.findings[r.findings.length - 1] || '' })),
    reasons: [...reasons.entries()].map(([text, count]) => ({ text, count })),
    twins: f.regRows.filter((r) => r.tag.twin).length,
    revision: f.revisionGuess, scope: f.scopeGuess, mask: f.mask ? { version: f.mask.version, share: f.maskShare } : null,
    registry: registry ? { id: registry.id, name: registry.name } : null,
  };
}

// ── Блокировка ───────────────────────────────────────────────────────────

/**
 * «Продолжить за него»: через 8 часов без действий пакет переходит к другому человеку с правом.
 * Администратор может снять блокировку раньше (release) или забрать пакет; всё пишется в журнал.
 */
export async function takeOver(db: any, projectId: string, batchId: string, actor: Actor, o: { isAdmin?: boolean; release?: boolean }): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (!['planned', 'waiting-xml'].includes(batch.status)) throw new AppError(409, 'Пакет уже применён или отменён');
  const h = holderOf(batch);
  if (o.release) {
    if (!o.isAdmin) throw Object.assign(new AppError(403, 'Снять чужую блокировку раньше 8 часов может только администратор'), { code: 'PERMISSION_REQUIRED' });
    await db.tagImportBatch.update({ where: { id: batchId }, data: { holderId: null, holderName: '', lastActionAt: new Date(0) } });
    await addHistory(db, projectId, batchId, 'lk.import-unlock', { holder: h.name }, { by: actor.name }, 'блокировку снял администратор', actor);
    return batchView(db, projectId, batchId);
  }
  if (h.id === (actor.id || null)) return batchView(db, projectId, batchId);
  if (!lockStale(batch) && !o.isAdmin) throw new AppError(423, `Пакет ведёт ${h.name || 'другой инженер'}: забрать его можно через 8 часов без действий или у администратора`);
  await db.tagImportBatch.update({ where: { id: batchId }, data: { holderId: actor.id || null, holderName: actor.name, lastActionAt: new Date() } });
  await addHistory(db, projectId, batchId, 'lk.import-takeover', { holder: h.name }, { holder: actor.name }, lockStale(batch) ? 'больше 8 часов без действий' : 'администратор', actor);
  return batchView(db, projectId, batchId);
}

export { unitsHeldByPackages } from './tagRegistryHold.js';

// ── Пересчитать изменённые позиции ───────────────────────────────────────

export async function recalcConflicts(db: any, projectId: string, batchId: string, actor: Actor): Promise<any> {
  const batch = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.projectId !== projectId) throw new AppError(404, 'Пакет не найден');
  if (batch.status !== 'planned') throw new AppError(409, 'Пересчитать можно только неприменённый пакет');
  assertHolder(batch, actor);
  const rows = await db.tagImportRow.findMany({ where: { batchId, positionId: { not: null } } });
  const ids = [...new Set(rows.map((r: any) => r.positionId))] as string[];
  const live = ids.length ? await db.tagPosition.findMany({ where: { id: { in: ids } } }) : [];
  const byId = new Map<string, any>(live.map((p: any) => [p.id, p]));
  let n = 0;
  for (const r of rows) {
    const p = byId.get(r.positionId);
    if (p && p.status !== 'void' && p.rev === r.positionRev) continue;
    if (!p || p.status === 'void') {
      await db.tagImportRow.update({ where: { id: r.id }, data: { positionId: null, color: 'red', change: r.change === 'withdrawn' ? 'withdrawn' : 'nopair', decision: r.change === 'withdrawn' ? 'keep' : 'proposed', why: 'Позицию сняли после расчёта пакета', positionRev: 0 } });
      n++; continue;
    }
    const tagMoved = (p.projectTag || '') !== (r.currentTag || '');
    await db.tagImportRow.update({ where: { id: r.id }, data: { positionRev: p.rev, currentTag: p.projectTag || '', ...(tagMoved ? { decision: r.change === 'withdrawn' ? 'keep' : 'proposed', color: r.color === 'green' ? 'yellow' : r.color, why: `Тег позиции поменялся после расчёта: сейчас ${p.projectTag || 'нет'}` } : {}) } });
    if (tagMoved) n++;
  }
  await db.tagImportBatch.update({ where: { id: batchId }, data: { lastActionAt: new Date() } });
  return { changed: n, ...(await batchView(db, projectId, batchId)) };
}

// ── Итог перед применением (шаг 5) ───────────────────────────────────────

export async function applyPreview(db: any, projectId: string, batchId: string): Promise<any> {
  const view = await batchView(db, projectId, batchId);
  const rows = view.rows;
  const acc = rows.filter((r: any) => r.decision === 'accepted' && r.change !== 'second-source');
  const projectCode = await projectCodeOf(db, projectId);
  const touched = [...new Set(rows.filter((r: any) => ['accepted', 'withdraw'].includes(r.decision) && r.positionId).map((r: any) => r.positionId))] as string[];
  const live = touched.length ? await db.tagPosition.findMany({ where: { id: { in: touched } } }) : [];
  const drafts = live.filter((p: any) => !p.approvedAt && acc.some((r: any) => r.positionId === p.id));
  // Документы с прежним проектным тегом у затронутых позиций уйдут к переизданию
  const changing = rows.filter((r: any) => r.positionId && r.currentTag && ((r.decision === 'accepted' && compareKey(r.currentTag) !== compareKey(r.tag)) || r.decision === 'withdraw'));
  const issues = changing.length ? await db.tagIssue.findMany({ where: { projectId, positionId: { in: changing.map((r: any) => r.positionId) } } }) : [];
  const docIds = [...new Set(issues.filter((i: any) => changing.some((r: any) => r.positionId === i.positionId && compareKey(i.projectTag || '') === compareKey(r.currentTag))).map((i: any) => i.batchId))] as string[];
  const docs = docIds.length ? await db.tagIssueBatch.findMany({ where: { id: { in: docIds }, external: true } }) : [];
  const unitNos = [...new Set(live.map((p: any) => p.unitNo))];
  const jsonSent = await db.tagIssueBatch.count({ where: { projectId, kind: 'json' } });
  const units = unitNos.length ? await db.tagPosition.findMany({ where: { projectId, level: 'unit', unitNo: { in: unitNos } } }) : [];
  return {
    counts: {
      accepted: acc.length, fresh: acc.filter((r: any) => r.change === 'new' || r.change === 'nopair' || !r.change).length, renamed: acc.filter((r: any) => r.change === 'renamed').length,
      moved: acc.filter((r: any) => r.change === 'moved').length, withdrawn: rows.filter((r: any) => r.decision === 'withdraw').length, kept: rows.filter((r: any) => r.decision === 'keep').length,
      created: rows.filter((r: any) => r.decision === 'create').length, secondSource: rows.filter((r: any) => r.change === 'second-source' && r.decision === 'accepted').length,
      questions: rows.filter((r: any) => r.decision === 'question').length, foreign: rows.filter((r: any) => r.decision === 'foreign').length, remaining: view.batch.remaining,
    },
    draftsGettingTag: drafts.map((p: any) => positionOut(p, projectCode).fullCode),
    reissue: docs.map((d: any) => ({ id: d.id, kind: d.kind, target: d.target, createdAt: d.createdAt })),
    staleJson: jsonSent ? units.map((u: any) => positionOut(u, projectCode).fullCode) : [],
    // Обновление схемы «по GUID, без перестройки» — только в версии плагина, которая читает ElementUid
    rebuildWarning: jsonSent && units.length ? 'Схемы этих установок в Екубе придётся перестроить: плагин, который обновляет схему по GUID, ещё не готов' : '',
    nuclear: rows.filter((r: any) => r.decision === 'accepted' && r.nuclear).length,
  };
}

// ── «Запрос проектировщику» (Excel) ──────────────────────────────────────

const MARK_SHEET = 'lkin';

/**
 * Лист «Вопросы»: их тег и номер строки, наш внутренний тег, название, расход и модель, суть вопроса,
 * наш вариант, «Ответ» со списком и комментарий; скрытый столбец — ключ строки. Лист «Без проектного
 * тега» — наши позиции без тега. Выгрузка — выдача (TagIssue, kind request): внутренние теги в ней
 * замораживаются. Цен, закупки и внутренних комментариев нет.
 */
export async function questionsWorkbook(db: any, projectId: string, batchId: string, actor: Actor): Promise<{ fileName: string; contentBase64: string; questions: number; untagged: number; issueBatchId: string }> {
  const view = await batchView(db, projectId, batchId);
  // W1: выгрузка — выдача (номера замораживаются) и пометка строк «отправлено»: у чужого
  // незаконченного пакета её не делают («можно только смотреть»); применённый выгружает любой с правом
  if (['planned', 'waiting-xml'].includes(view.batch.status)) assertHolder(view.batch, actor);
  const qs = view.rows.filter((r: any) => r.decision === 'question' && String(r.question || '').trim() && r.questionState !== 'closed');
  const projectCode = await projectCodeOf(db, projectId);
  const all = await db.tagPosition.findMany({ where: { projectId, status: { not: 'void' } }, orderBy: [{ unitNo: 'asc' }, { airOrder: 'asc' }, { code: 'asc' }] });
  const untagged = all.filter((p: any) => !p.projectTag && !(p.source === 'registry' && !p.approvedAt));
  if (!qs.length && !untagged.length) throw new AppError(400, 'Спрашивать нечего: нет вопросов с текстом и нет позиций без проектного тега');
  const ids = [...new Set([...qs.map((r: any) => r.positionId).filter(Boolean), ...untagged.map((p: any) => p.id)])] as string[];
  // Выдача: пишет TagIssue и замораживает внутренние теги (черновики — с пометкой)
  const iss = await issue(db, projectId, { kind: 'request', target: view.batch.registry?.name || view.batch.fileName, docRef: `Запрос по пакету №${view.batch.no}`, ids, drafts: 'mark' }, actor);
  const flowOf = await flows(db, all);
  const byId = new Map<string, any>(all.map((p: any) => [p.id, p]));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LKIN';
  const ws = wb.addWorksheet('Вопросы');
  ws.columns = [
    { header: 'Ключ', key: 'key', width: 38, hidden: true }, { header: 'Тег проектировщика', key: 'tag', width: 26 }, { header: 'Строка файла', key: 'rowNo', width: 10 },
    { header: 'Наш внутренний тег', key: 'ours', width: 24 }, { header: 'Название', key: 'name', width: 30 }, { header: 'Расход, м³/ч', key: 'flow', width: 12 },
    { header: 'Модель', key: 'model', width: 22 }, { header: 'Вопрос', key: 'question', width: 50 }, { header: 'Наш вариант', key: 'proposal', width: 26 },
    { header: 'Ответ', key: 'answer', width: 30 }, { header: 'Комментарий', key: 'note', width: 40 },
  ];
  for (const r of qs) {
    const p = r.positionId ? byId.get(r.positionId) : null;
    ws.addRow({
      key: r.id, tag: r.tag, rowNo: r.rowNo || '', ours: p ? positionOut(p, projectCode).fullCode : '', name: p?.name || r.fields?.name || '', flow: p ? flowOf.get(p.id) ?? '' : r.fields?.flow || '',
      model: r.fields?.type || '', question: r.question, proposal: p ? `${r.tag} → ${positionOut(p, projectCode).fullCode}` : (r.owner ? `кандидат у ${r.owner.fullCode}` : ''), answer: '', note: '',
    });
  }
  ws.getRow(1).font = { bold: true };
  const list = `"${ANSWERS.map((a) => a.label).join(',')}"`;
  for (let i = 2; i <= qs.length + 1; i++) ws.getCell(`J${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: [list], showErrorMessage: true, errorTitle: 'Ответ', error: 'Выберите из списка' };
  const ws2 = wb.addWorksheet('Без проектного тега');
  ws2.columns = [{ header: 'Наш внутренний тег', key: 'ours', width: 24 }, { header: 'Название', key: 'name', width: 34 }, { header: 'Установка', key: 'unit', width: 24 }, { header: 'Расход, м³/ч', key: 'flow', width: 12 }, { header: 'Ваш тег', key: 'theirs', width: 26 }];
  const unitOf = new Map<number, any>(all.filter((p: any) => p.level === 'unit').map((u: any) => [u.unitNo, u]));
  for (const p of untagged) ws2.addRow({ ours: positionOut(p, projectCode).fullCode, name: p.name, unit: unitOf.get(p.unitNo)?.name || '', flow: flowOf.get(p.id) ?? '', theirs: '' });
  ws2.getRow(1).font = { bold: true };
  const mark = wb.addWorksheet(MARK_SHEET, { state: 'veryHidden' });
  mark.addRow(['batch', batchId]); mark.addRow(['project', projectId]); mark.addRow(['issue', iss.batch.id]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  for (const r of qs) await db.tagImportRow.update({ where: { id: r.id }, data: { questionState: 'sent' } });
  await addHistory(db, projectId, batchId, 'lk.import-questions', undefined, { questions: qs.length, untagged: untagged.length, issueBatchId: iss.batch.id }, '', actor);
  const base = (view.batch.registry?.name || 'реестр').replace(/[\\/:*?"<>|]+/g, '_');
  return { fileName: `Запрос проектировщику — ${base}${view.batch.revision ? ` rev ${view.batch.revision}` : ''}.xlsx`, contentBase64: buf.toString('base64'), questions: qs.length, untagged: untagged.length, issueBatchId: iss.batch.id };
}

async function flows(db: any, positions: any[]): Promise<Map<string, string>> {
  const ids = positions.map((p: any) => p.elementId).filter(Boolean);
  const els = ids.length ? await db.componentElement.findMany({ where: { id: { in: ids } }, select: { id: true, specs: true } }) : [];
  const byEl = new Map<string, string>();
  for (const e of els) {
    const groups = parse<any>(e.specs, {}).groups || [];
    const p = groups.flatMap((g: any) => g.params || []).find((x: any) => /расход/i.test(String(x.key)));
    if (p) byEl.set(e.id, String(p.value));
  }
  return new Map(positions.filter((p: any) => p.elementId && byEl.has(p.elementId)).map((p: any) => [p.id, byEl.get(p.elementId)!]));
}

/**
 * Возврат заполненного «Запроса»: строки узнаются по скрытому ключу, вопросы закрываются,
 * «согласен» становится принятой парой. Пакет ещё не применён — решение пишется в него; уже
 * применён — ответы «согласен» уходят новым пакетом того же реестра (kind answers).
 */
export async function importAnswers(db: any, projectId: string, b: { fileName?: string; contentBase64?: string }, actor: Actor): Promise<any> {
  if (!b.contentBase64) throw new AppError(400, 'Нет файла');
  let sheets: Array<{ name: string; rows: string[][] }>;
  try { sheets = sheetsOf(Buffer.from(String(b.contentBase64), 'base64')); } catch { throw new AppError(422, 'Файл Excel не читается'); }
  const mark = sheets.find((s) => s.name === MARK_SHEET);
  const batchId = mark?.rows.find((r) => r[0] === 'batch')?.[1];
  const qs = sheets.find((s) => s.name === 'Вопросы');
  if (!batchId || !qs) throw new AppError(422, 'Это не «Запрос проектировщику» из LKIN: нет служебного листа или листа «Вопросы»');
  const src = await db.tagImportBatch.findUnique({ where: { id: batchId } });
  if (!src || src.projectId !== projectId) throw new AppError(404, 'Пакет запроса не найден в этом проекте');
  const head = qs.rows[0] || [];
  const col = (title: string) => head.findIndex((h) => String(h).trim() === title);
  const kKey = col('Ключ'), kAns = col('Ответ'), kNote = col('Комментарий');
  if (kKey < 0 || kAns < 0) throw new AppError(422, 'В листе «Вопросы» нет столбцов «Ключ» и «Ответ»');
  // W1: строки чужого незаконченного пакета не меняются — ни ответы, ни решения (раньше ответы
  // записывались, а отказ 423 приходил уже после них)
  if (['planned', 'waiting-xml'].includes(src.status)) assertHolder(src, actor);
  const now = new Date();
  let answered = 0, unknown = 0;
  const agreed: any[] = [];
  for (const line of qs.rows.slice(1)) {
    const id = String(line[kKey] || '').trim();
    const ans = answerOf(line[kAns]);
    if (!id || !ans) { if (id && String(line[kAns] || '').trim()) unknown++; continue; }
    const row = await db.tagImportRow.findUnique({ where: { id } });
    if (!row || row.batchId !== batchId) continue;
    const note = kNote >= 0 ? String(line[kNote] || '').trim() : '';
    await db.tagImportRow.update({ where: { id }, data: { answer: ans, answerNote: note, answeredAt: now, questionState: ans === 'next-rev' ? 'promised' : 'closed' } });
    answered++;
    if (ans === 'agree' && (row.positionId || row.ownerId)) agreed.push({ ...row, answerNote: note });
  }
  let target: string | null = null;
  if (agreed.length && ['planned'].includes(src.status)) {
    assertHolder(src, actor);
    for (const r of agreed) await db.tagImportRow.update({ where: { id: r.id }, data: { decision: r.ownerId && !r.positionId ? 'create' : 'accepted', reason: `Проектировщик согласен${r.answerNote ? `: ${r.answerNote}` : ''}`, decidedById: actor.id || null, decidedByName: actor.name, decidedAt: now } });
    target = src.id;
  } else if (agreed.length) {
    // Пакет уже применён: согласованные пары — новым пакетом того же реестра
    const open = await db.tagImportBatch.findFirst({ where: { projectId, registryId: src.registryId ?? null, status: { in: ['planned', 'waiting-xml'] } } });
    // W1: открытый пакет того же реестра (в том числе свой — например, rev C с решениями) больше не
    // отменяется молча: ответы записаны, а согласованные пары примут, когда тот пакет применят или
    // отменят (повторная загрузка того же файла ответов)
    if (open) {
      const mineOpen = holderOf(open).id === (actor.id || null);
      await addHistory(db, projectId, batchId, 'lk.import-answers', undefined, { answered, agreed: agreed.length, target: null, waitingFor: open.id }, String(b.fileName || ''), actor);
      throw new AppError(409, `Ответы записаны (${answered}), но согласованные пары (${agreed.length}) пока не приняты: по реестру идёт пакет «${open.fileName}»${open.revision ? ` (rev ${open.revision})` : ''}${mineOpen ? ', его ведёте вы' : `, ведёт ${holderOf(open).name || 'другой инженер'}`}. Примените или отмените его и загрузите этот файл ответов ещё раз.`);
    }
    // Версия и тег позиций — нынешние: пакет запроса применён, и сверка версии при применении
    // иначе сразу дала бы «позиция изменилась»
    const liveIds = [...new Set(agreed.map((r: any) => r.positionId).filter(Boolean))] as string[];
    const liveNow = new Map<string, any>((liveIds.length ? await db.tagPosition.findMany({ where: { id: { in: liveIds } }, select: { id: true, rev: true, projectTag: true } }) : []).map((p: any) => [p.id, p]));
    for (const r of agreed) { const p = r.positionId ? liveNow.get(r.positionId) : null; if (p) { r.positionRev = p.rev; r.currentTag = p.projectTag || ''; } }
    const nb = await db.tagImportBatch.create({ data: { projectId, kind: 'answers', fileName: String(b.fileName || 'Ответы проектировщика.xlsx'), sha256: '', status: 'planned', registryId: src.registryId, revision: src.revision, scope: 'partial', maskVersion: src.maskVersion, holderId: actor.id || null, holderName: actor.name, lastActionAt: now, createdById: actor.id || null, createdByName: actor.name, summaryJson: JSON.stringify({ rows: agreed.length, answersOf: src.id, green: 0, yellow: agreed.length, red: 0, gray: 0 }) } });
    for (const r of agreed) {
      const { id: _id, batchId: _b, ...rest } = r;
      await db.tagImportRow.create({ data: { ...rest, batchId: nb.id, decision: r.ownerId && !r.positionId ? 'create' : 'accepted', color: 'yellow', reason: `Проектировщик согласен${r.answerNote ? `: ${r.answerNote}` : ''}`, decidedById: actor.id || null, decidedByName: actor.name, decidedAt: now, createdPositionId: null } });
    }
    target = nb.id;
  }
  await addHistory(db, projectId, batchId, 'lk.import-answers', undefined, { answered, agreed: agreed.length, target }, String(b.fileName || ''), actor);
  return { answered, agreed: agreed.length, unknown, batchId: target, view: target ? await batchView(db, projectId, target) : null };
}

// ── Откуда этот проектный тег (значок «i») ───────────────────────────────

export async function projectTagOrigin(db: any, projectId: string, positionId: string): Promise<any> {
  const pos = await db.tagPosition.findUnique({ where: { id: positionId } });
  if (!pos || pos.projectId !== projectId) throw new AppError(404, 'Позиция не найдена');
  const list = await db.tagDesignation.findMany({ where: { positionId, scheme: 'PROJECT' }, orderBy: { createdAt: 'desc' } });
  const batchIds = [...new Set(list.map((d: any) => d.batchId).filter(Boolean))] as string[];
  const batches = batchIds.length ? await db.tagImportBatch.findMany({ where: { id: { in: batchIds } }, omit: { fileBase64: true, snapshotJson: true } }) : [];
  const rowIds = list.map((d: any) => d.importRowId).filter(Boolean);
  const rows = rowIds.length ? await db.tagImportRow.findMany({ where: { id: { in: rowIds } } }) : [];
  const regIds = [...new Set([...batches.map((b: any) => b.registryId), ...list.flatMap((d: any) => [d.registryId, ...parse<any[]>(d.sourcesJson, []).map((s) => s.registryId)])].filter(Boolean))] as string[];
  const regs = regIds.length ? await db.tagRegistry.findMany({ where: { id: { in: regIds } } }) : [];
  const all = await db.tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  const regName = (id: string | null) => regs.find((r: any) => r.id === id)?.name || '';
  const item = (d: any) => {
    const b = batches.find((x: any) => x.id === d.batchId);
    // старые обозначения без importRowId: строку ищем по пакету и тегу
    const r = rows.find((x: any) => x.id === d.importRowId);
    return {
      value: d.valueNorm, status: d.status, createdAt: d.createdAt, validTo: d.validTo, note: d.note,
      registry: regName(d.registryId || b?.registryId || null), revision: b?.revision || '', fileName: b?.fileName || '', batchNo: b ? all.findIndex((x: any) => x.id === b.id) + 1 : null,
      sheet: r?.sheet || '', rowNo: r?.rowNo || null, why: r?.why || '', reason: r?.reason || '', decidedByName: r?.decidedByName || '', decidedAt: r?.decidedAt || null,
      appliedByName: b?.appliedByName || d.createdByName || '', appliedAt: b?.appliedAt || d.createdAt,
      sources: parse<any[]>(d.sourcesJson, []).map((s) => ({ ...s, registry: regName(s.registryId) })),
    };
  };
  const current = list.find((d: any) => d.status === 'confirmed');
  return { positionId, projectTag: pos.projectTag, current: current ? item(current) : null, chain: list.filter((d: any) => d !== current).map(item) };
}

// ── Реестры, ждущие XML ──────────────────────────────────────────────────

export async function waitingRegistries(db: any, projectId: string): Promise<any[]> {
  const live = await db.tagPosition.count({ where: { projectId, status: { not: 'void' } } });
  const list = await db.tagImportBatch.findMany({ where: { projectId, status: 'waiting-xml' }, orderBy: { createdAt: 'desc' }, omit: { fileBase64: true, snapshotJson: true } });
  return list.map((b: any) => ({ batchId: b.id, fileName: b.fileName, revision: b.revision, holderName: holderOf(b).name, canMatch: live > 0 }));
}

export { activeMask, nuclearCritical, needsDecision };
