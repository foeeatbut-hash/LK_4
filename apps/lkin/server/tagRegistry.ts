/**
 * Внутренний реестр тегов LKIN: база. Логика правил — в чистом модуле src/tagging/internal,
 * здесь только чтение, запись и транзакции (specs/tagging-design.md).
 *
 * Главное:
 *  • номер выдаёт только сервер: счётчик TagCounter области «LK|установка|владелец|класс» в той же
 *    транзакции, что и запись позиции; уникальный ключ TagPosition(projectId, codeKey) по всем
 *    статусам ловит гонку двух инженеров — транзакция повторяется, номер не задваивается;
 *  • счётчик не уменьшается и при чтении берёт максимум по всем позициям области, снятые и
 *    прежние внутренние обозначения (псевдонимы) тоже: снятый номер не выдаётся снова;
 *  • выдача наружу замораживает номер навсегда (issuedAt), JSON для Екуба выдачей не считается;
 *  • настоящие теги раздела «Теги» (Tag) этот модуль не меняет (флаг LKIN_TAGGING_REGISTRY_APPLY
 *    — на пилот, см. отчёт TAG).
 */
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from './context.js';
import { heldText, unitsHeldByPackages } from './tagRegistryHold.js';
import {
  EKUB_SCHEMA, STARTER_CLASSES, checkPositions, classCodeProblems, diffSnapshot, ekubUnitFiles, expectedCode, fullTagOf, internalKeyOf,
  paramsSnapshot, planCompaction, planUnitPositions, similarity, snapshotPrint, summarize, unitCode,
  type CheckIssue, type ClassDef, type ClassRule, type PositionLike,
} from '../src/tagging/internal/index.js';

export interface Actor { id: string; name: string }

const parse = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};
const isUnique = (e: any) => e?.code === 'P2002' || /UNIQUE|unique constraint|Duplicate entry/i.test(String(e?.message || ''));

// ── Справочник кодов ─────────────────────────────────────────────────────

export function classOfRow(r: any): ClassDef {
  return {
    code: r.code, rule: r.rule as ClassRule, name: r.name, level: r.level, tagged: !!r.tagged, status: r.status, replacedBy: r.replacedBy || undefined,
    match: parse(r.matchJson, {}), map: parse(r.mapJson, {}),
  };
}

/** Справочник классов; пустой заполняется стартовым набором (три правила) */
export async function loadClasses(db: any): Promise<{ rows: any[]; classes: ClassDef[] }> {
  let rows = await db.tagClassCode.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  if (!rows.length) {
    for (const [i, c] of STARTER_CLASSES.entries()) {
      try {
        await db.tagClassCode.create({ data: { code: c.code, rule: c.rule, name: c.name, level: c.level, tagged: c.tagged, matchJson: JSON.stringify(c.match || {}), mapJson: JSON.stringify(c.map || {}), sort: i } });
      } catch (e) { if (!isUnique(e)) throw e; }
    }
    rows = await db.tagClassCode.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  } else {
    // Код, добавленный в стартовый набор позже (MS — G2), дописывается в уже заведённый справочник.
    // Удалить код нельзя (только вывести), поэтому отсутствие значит «ещё не было»; прежние записи не трогаются
    const have = new Set(rows.map((r: any) => r.code));
    const late = STARTER_CLASSES.map((c, i) => ({ c, i })).filter(({ c }) => !have.has(c.code));
    for (const { c, i } of late) {
      try {
        await db.tagClassCode.create({ data: { code: c.code, rule: c.rule, name: c.name, level: c.level, tagged: c.tagged, matchJson: JSON.stringify(c.match || {}), mapJson: JSON.stringify(c.map || {}), sort: i } });
      } catch (e) { if (!isUnique(e)) throw e; }
    }
    if (late.length) rows = await db.tagClassCode.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  }
  return { rows, classes: rows.map(classOfRow) };
}

export async function addClass(db: any, b: any, actor: Actor): Promise<any> {
  const { classes } = await loadClasses(db);
  const code = String(b?.code || '').trim();
  const rule = String(b?.rule || '') as ClassRule;
  if (!['ov', 'el', 'kip'].includes(rule)) throw new AppError(400, 'Выберите правило кода: агрегат ОВ, электрика или КИП');
  const problems = classCodeProblems(code, rule, classes.map((c) => c.code));
  if (problems.length) throw Object.assign(new AppError(422, problems[0].message), { problems });
  const name = String(b?.name || '').trim();
  if (!name) throw new AppError(400, 'У класса должно быть название');
  const level = ['unit', 'aggregate', 'component'].includes(b?.level) ? b.level : rule === 'ov' ? 'aggregate' : 'component';
  try {
    return await db.tagClassCode.create({
      data: { code, rule, name, level, tagged: b?.tagged !== false, matchJson: JSON.stringify(b?.match || {}), mapJson: JSON.stringify(b?.map || {}), note: String(b?.note || ''), sort: 1000 + classes.length, createdById: actor.id || null },
    });
  } catch (e) {
    if (isUnique(e)) throw new AppError(409, `Код ${code} уже есть в справочнике`);
    throw e;
  }
}

/** Правка класса: код не меняется; вывод из употребления — только статусом и заменой */
export async function updateClass(db: any, code: string, b: any): Promise<any> {
  const row = await db.tagClassCode.findUnique({ where: { code } });
  if (!row) throw new AppError(404, 'Класс не найден');
  if (b?.rev !== undefined && Number(b.rev) !== row.rev) throw new AppError(409, 'Класс изменил другой человек. Обновите список и повторите.');
  const data: any = { rev: { increment: 1 } };
  if (typeof b?.name === 'string' && b.name.trim()) data.name = b.name.trim();
  if (typeof b?.tagged === 'boolean') data.tagged = b.tagged;
  if (typeof b?.note === 'string') data.note = b.note;
  if (b?.match && typeof b.match === 'object') data.matchJson = JSON.stringify(b.match);
  if (b?.map && typeof b.map === 'object') data.mapJson = JSON.stringify(b.map);
  if (b?.status !== undefined) {
    if (!['active', 'deprecated', 'retired'].includes(b.status)) throw new AppError(400, 'Статус класса: действует, устаревает или выведен');
    data.status = b.status;
  }
  if (typeof b?.replacedBy === 'string') {
    const to = b.replacedBy.trim();
    if (to && !(await db.tagClassCode.findUnique({ where: { code: to } }))) throw new AppError(400, `Замены ${to} нет в справочнике`);
    data.replacedBy = to;
  }
  const upd = await db.tagClassCode.updateMany({ where: { code, rev: row.rev }, data });
  if (!upd.count) throw new AppError(409, 'Класс изменил другой человек. Обновите список и повторите.');
  return db.tagClassCode.findUnique({ where: { code } });
}

// ── Позиции ──────────────────────────────────────────────────────────────

export function positionOut(r: any, projectCode: string) {
  return {
    id: r.id, level: r.level, unitNo: r.unitNo, classCode: r.classCode, seq: r.seq, parentId: r.parentId, code: r.code, fullCode: fullTagOf(projectCode, r.code),
    status: r.status, source: r.source, systemId: r.systemId, elementId: r.elementId, tagId: r.tagId, name: r.name, airOrder: r.airOrder, line: r.line,
    attrs: parse(r.attrsJson, {}), projectTag: r.projectTag, approvedAt: r.approvedAt, approvedByName: r.approvedByName, issuedAt: r.issuedAt,
    voidAt: r.voidAt, voidReason: r.voidReason, createdByName: r.createdByName, createdAt: r.createdAt, updatedAt: r.updatedAt, rev: r.rev,
    frozen: !!(r.approvedAt || r.issuedAt),
  };
}

const likeOf = (r: any): PositionLike => ({
  id: r.id, level: r.level, unitNo: r.unitNo, classCode: r.classCode, seq: r.seq, parentId: r.parentId, code: r.code, status: r.status, source: r.source,
  elementId: r.elementId, name: r.name, attrs: parse(r.attrsJson, {}), projectTag: r.projectTag,
  text: Object.values(parse<Record<string, string>>(r.paramsJson, {})).join(' '),
});

export async function projectCodeOf(db: any, projectId: string): Promise<string> {
  const p = await db.project.findUnique({ where: { id: projectId }, select: { code: true } });
  return String(p?.code || '').trim().toUpperCase();
}

/** Счётчик области: следующий номер не ниже максимума по всем позициям и псевдонимам области */
async function nextNumber(tx: any, projectId: string, scope: string, usedMax: number): Promise<number> {
  const scopeKey = `LK|${scope}`;
  const c = await tx.tagCounter.findUnique({ where: { projectId_scopeKey: { projectId, scopeKey } } });
  const n = Math.max(c?.next || 1, usedMax + 1);
  if (c) {
    const upd = await tx.tagCounter.updateMany({ where: { id: c.id, rev: c.rev }, data: { next: n + 1, rev: { increment: 1 } } });
    if (!upd.count) throw Object.assign(new Error('retry'), { retry: true });
  } else await tx.tagCounter.create({ data: { projectId, scopeKey, next: n + 1 } });
  return n;
}

/** Номера, уже занятые в области (все статусы позиций и прежние внутренние обозначения) */
function usedInScope(positions: any[], aliases: any[], unitNo: number, ownerId: string | null, classCode: string, byId: Map<string, any>): number[] {
  const out: number[] = [];
  const ownerCode = ownerId ? byId.get(ownerId)?.code : null;
  for (const p of positions) {
    if (p.level === 'unit' || p.unitNo !== unitNo || p.classCode !== classCode) continue;
    const owner = pathOwnerOf(p, byId);
    if ((owner?.id || null) === (ownerId || null)) out.push(p.seq);
  }
  // псевдоним U001-V03 держит номер 03 в области «установка 1, класс V»
  const prefix = ownerCode ? `${ownerCode}-` : `${unitCode(unitNo)}-`;
  for (const a of aliases) {
    const v = String(a.valueNorm || '');
    if (!v.startsWith(prefix)) continue;
    const rest = v.slice(prefix.length);
    const m = new RegExp(`^${classCode}(\\d{2})$`).exec(rest);
    if (m) out.push(Number(m[1]));
  }
  return out;
}

function pathOwnerOf(p: any, byId: Map<string, any>): any | null {
  if (p.level !== 'component') return null;
  let o = p.parentId ? byId.get(p.parentId) : undefined;
  while (o && o.level === 'component') o = o.parentId ? byId.get(o.parentId) : undefined;
  return o && o.level === 'aggregate' ? o : null;
}

export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 6; i++) {
    try { return await fn(); } catch (e: any) {
      if ((e?.retry || isUnique(e)) && i < 5) continue;
      if (isUnique(e)) throw new AppError(409, 'Номер только что занял другой инженер. Повторите — LKIN выдаст следующий.');
      throw e;
    }
  }
  throw new AppError(409, 'Счётчик занят другими запросами, повторите');
}

export async function addHistory(db: any, projectId: string, itemId: string, kind: string, before: unknown, after: unknown, reason: string, actor: Actor): Promise<void> {
  await db.tagHistory.create({ data: { projectId, itemId, kind, userId: actor.id || null, userName: actor.name, beforeJson: before === undefined ? '' : JSON.stringify(before), afterJson: after === undefined ? '' : JSON.stringify(after), reason } });
}

/** Создать позицию с номером из счётчика (в транзакции вызывающего); его же зовёт автоподбор КИП (server/tagKip.ts) */
export async function createPositionTx(tx: any, projectId: string, input: {
  level: 'unit' | 'aggregate' | 'component'; unitNo?: number; classCode?: string; parentId?: string | null; source: string; name: string;
  systemId?: string | null; elementId?: string | null; airOrder?: number; attrs?: Record<string, string>; params?: Record<string, string>;
}, actor: Actor): Promise<any> {
  const positions = await tx.tagPosition.findMany({ where: { projectId } });
  const aliases = await tx.tagDesignation.findMany({ where: { projectId, scheme: 'INTERNAL' }, select: { valueNorm: true } });
  const byId = new Map<string, any>(positions.map((p: any) => [p.id, p]));
  let unitNo = input.unitNo ?? 0;
  let seq = 0;
  let code: string;
  if (input.level === 'unit') {
    if (input.unitNo === undefined || input.unitNo === null) {
      const max = Math.max(0, ...positions.filter((p: any) => p.level === 'unit').map((p: any) => p.unitNo));
      unitNo = await nextNumber(tx, projectId, 'U', max);
    } else if (positions.some((p: any) => p.level === 'unit' && p.unitNo === unitNo)) {
      throw new AppError(409, `Номер установки ${unitCode(unitNo)} уже занят`);
    }
    if (unitNo > 999) throw new AppError(409, 'Номера установок исчерпаны (до U999)');
    code = unitCode(unitNo);
  } else {
    const parent = input.parentId ? byId.get(input.parentId) : null;
    if (input.parentId && !parent) throw new AppError(404, 'Владелец позиции не найден');
    if (parent?.status === 'void') throw new AppError(409, `Владелец ${parent.code} снят: под ним новую позицию не завести`);
    unitNo = parent ? parent.unitNo : unitNo;
    if (input.level === 'aggregate' && parent && parent.level !== 'unit') throw new AppError(400, 'Агрегат стоит прямо в установке, а не внутри другой позиции');
    const classCode = String(input.classCode || '');
    const ownerAgg = parent ? (parent.level === 'aggregate' ? parent : parent.level === 'component' ? pathOwnerOf(parent, byId) : null) : null;
    const ownerId = input.level === 'component' ? (ownerAgg?.id || null) : null;
    const used = usedInScope(positions, aliases, unitNo, ownerId, classCode, byId);
    const scope = `${unitNo}|${ownerId || 'unit'}|${classCode}`;
    seq = await nextNumber(tx, projectId, scope, Math.max(0, ...used));
    if (seq > 99) throw new AppError(409, `Номера ${classCode} в этой области исчерпаны (до 99)`);
    code = [unitCode(unitNo), ...(ownerAgg && input.level === 'component' ? [`${ownerAgg.classCode}${String(ownerAgg.seq).padStart(2, '0')}`] : []), `${classCode}${String(seq).padStart(2, '0')}`].join('-');
  }
  const params = input.params || {};
  // Позиция без места в XML (вручную, из опросного листа) встаёт по ходу воздуха в конец установки
  const airOrder = input.airOrder ?? (Math.max(0, ...positions.filter((p: any) => p.unitNo === unitNo).map((p: any) => p.airOrder || 0)) + 1);
  const row = await tx.tagPosition.create({
    data: {
      id: randomUUID(), projectId, level: input.level, unitNo, classCode: input.level === 'unit' ? '' : String(input.classCode || ''), seq,
      parentId: input.level === 'unit' ? null : (input.parentId || null), code, codeKey: internalKeyOf(code), status: 'draft', source: input.source,
      systemId: input.systemId || null, elementId: input.elementId || null, name: input.name || '', airOrder,
      attrsJson: JSON.stringify(input.attrs || {}), paramsJson: JSON.stringify(params), paramsPrint: Object.keys(params).length ? snapshotPrint(params) : '',
      createdById: actor.id || null, createdByName: actor.name,
    },
  });
  await addHistory(tx, projectId, row.id, 'lk.created', undefined, { code, status: 'draft', source: input.source }, '', actor);
  return row;
}

export async function createManual(db: any, projectId: string, b: any, actor: Actor): Promise<any> {
  const level = ['unit', 'aggregate', 'component'].includes(b?.level) ? b.level : '';
  if (!level) throw new AppError(400, 'Уровень позиции: установка, агрегат или компонент');
  const { classes } = await loadClasses(db);
  if (level !== 'unit') {
    const c = classes.find((x) => x.code === String(b?.classCode || ''));
    if (!c) throw new AppError(422, `Кода ${b?.classCode || '(пусто)'} нет в справочнике: выберите тип или добавьте код`);
    if (c.status === 'retired') throw new AppError(422, `Код ${c.code} выведен из употребления${c.replacedBy ? `, замена — ${c.replacedBy}` : ''}`);
    if (level === 'aggregate' && c.level === 'component') throw new AppError(422, `${c.code} — компонент: заведите его внутри агрегата`);
  }
  const unitNo = b?.unitNo === undefined || b?.unitNo === null || b?.unitNo === '' ? undefined : Number(b.unitNo);
  if (unitNo !== undefined && (!Number.isInteger(unitNo) || unitNo < 0 || unitNo > 999)) throw new AppError(400, 'Номер установки — от 0 до 999');
  return withRetry(() => db.$transaction(async (tx: any) => {
    let parentId: string | null = b?.parentId || null;
    // Общепроектная позиция (щит на несколько установок) — в установке U000: заводится сама
    if (level !== 'unit' && !parentId && unitNo === 0) {
      let u0 = await tx.tagPosition.findFirst({ where: { projectId, level: 'unit', unitNo: 0 } });
      if (!u0) u0 = await createPositionTx(tx, projectId, { level: 'unit', unitNo: 0, source: 'manual', name: 'Общепроектное оборудование' }, actor);
      parentId = u0.id;
    }
    if (level !== 'unit' && !parentId) throw new AppError(400, 'Укажите установку или владельца позиции');
    return createPositionTx(tx, projectId, { level, unitNo: level === 'unit' ? unitNo : undefined, classCode: b?.classCode, parentId, source: ['manual', 'questionnaire', 'kip-auto'].includes(b?.source) ? b.source : 'manual', name: String(b?.name || '').trim(), attrs: b?.attrs || {} }, actor);
  }, { timeout: 30000, maxWait: 10000 }));
}

export interface ProjectTagFlags { tagBoxes: boolean; tagLights: boolean; nuclear: boolean; drainage: boolean }
/**
 * Флаги проекта: тегировать ли клеммные коробки (XT) и освещение (EL) — решено 20.12 «по флагу проекта»;
 * признаки «АЭС» и «есть дренаж» для проверок и автоподбора КИП (G2, допущение: у Project их нет)
 */
export async function projectTagFlags(db: any, projectId: string): Promise<ProjectTagFlags> {
  const row = await db.tagSettings.findUnique({ where: { projectId } }).catch(() => null);
  return { tagBoxes: !!row?.tagBoxes, tagLights: !!row?.tagLights, nuclear: !!row?.nuclear, drainage: !!row?.drainage };
}

/**
 * Сколько позиций проекта уже выдано наружу. После первой выдачи код проекта не меняется
 * (specs/tagging-design.md, «Правила записи»): он входит в полный тег, ушедший в документы.
 * Таблицы ещё нет (MariaDB до обновления) — выдач нет.
 */
export async function issuedPositionsCount(db: any, projectId: string): Promise<number> {
  try { return await db.tagPosition.count({ where: { projectId, issuedAt: { not: null } } }); } catch { return 0; }
}

/** Элементы установки оборудования (все блоки всех моноблоков) */
async function elementsOfSystem(db: any, systemId: string): Promise<any[]> {
  const monos = await db.monoblock.findMany({ where: { systemId }, select: { id: true } });
  if (!monos.length) return [];
  return db.componentElement.findMany({ where: { monoblockId: { in: monos.map((m: any) => m.id) } } });
}

/**
 * «Присвоить теги» установке: номер установки и черновые теги позициям, у которых их ещё нет.
 * Повторный вызов ничего не меняет у уже тегированного: дописывает только новое.
 */
export async function assignSystem(db: any, projectId: string, systemId: string, actor: Actor, opts: { unitNo?: number } = {}): Promise<{ created: any[]; already: number; unknown: Array<{ elementId: string; name: string; reason: string }>; unit: any }> {
  const system = await db.equipmentSystem.findUnique({ where: { id: systemId } });
  if (!system || system.projectId !== projectId) throw new AppError(404, 'Установка не найдена в этом проекте');
  const { classes } = await loadClasses(db);
  const elements = await elementsOfSystem(db, systemId);
  const plan = planUnitPositions(elements, classes, await projectTagFlags(db, projectId));
  return withRetry(() => db.$transaction(async (tx: any) => {
    const created: any[] = [];
    let unit = await tx.tagPosition.findFirst({ where: { projectId, systemId, level: 'unit', status: { not: 'void' } } });
    if (!unit) {
      unit = await createPositionTx(tx, projectId, { level: 'unit', unitNo: opts.unitNo, source: 'xml', name: system.name, systemId }, actor);
      created.push(unit);
    }
    const existing = await tx.tagPosition.findMany({ where: { projectId, systemId, status: { not: 'void' } } });
    const byElement = new Map<string, any>(existing.filter((p: any) => p.elementId).map((p: any) => [p.elementId, p]));
    let already = 0;
    for (const pl of plan.planned) {
      if (byElement.has(pl.elementId)) { already++; continue; }
      const parent = pl.parentElementId ? byElement.get(pl.parentElementId) : unit;
      const el = elements.find((e: any) => e.id === pl.elementId);
      const row = await createPositionTx(tx, projectId, {
        level: pl.level, classCode: pl.classCode, parentId: parent?.id || unit.id, source: 'xml', name: pl.name, systemId, elementId: pl.elementId, airOrder: pl.airOrder,
        params: el ? paramsSnapshot(el) : {},
      }, actor);
      byElement.set(pl.elementId, row);
      created.push(row);
    }
    return { created, already, unknown: plan.unknown, unit };
  }, { timeout: 60000, maxWait: 15000 }));
}

// ── Проверка и статусы ──────────────────────────────────────────────────

export async function runChecks(db: any, projectId: string): Promise<{ issues: CheckIssue[]; positions: any[]; projectCode: string }> {
  const [positions, { classes }, projectCode, acks, issues, designations] = await Promise.all([
    db.tagPosition.findMany({ where: { projectId }, orderBy: [{ unitNo: 'asc' }, { airOrder: 'asc' }, { code: 'asc' }] }),
    loadClasses(db), projectCodeOf(db, projectId),
    db.tagAck.findMany({ where: { projectId }, select: { fingerprint: true } }),
    db.tagIssue.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { positionId: true, code: true } }),
    db.tagDesignation.findMany({ where: { projectId, scheme: 'PROJECT', status: 'confirmed' }, select: { positionId: true, valueNorm: true } }),
  ]);
  const elementIds = positions.map((p: any) => p.elementId).filter(Boolean);
  const els = elementIds.length ? await db.componentElement.findMany({ where: { id: { in: elementIds } }, select: { id: true, status: true, role: true, sourceKind: true, equipType: true, name: true, specs: true } }) : [];
  const elMap = new Map<string, any>(elementIds.map((id: string) => [id, null]));
  for (const e of els) elMap.set(e.id, e);
  // Несверенные изменения XML: снимок не совпадает с текущим узлом
  const pendingXml = new Set<string>();
  for (const p of positions) {
    if (p.status === 'void' || !p.elementId) continue;
    const e = elMap.get(p.elementId);
    if (e && e.status !== 'REMOVED' && p.paramsPrint && snapshotPrint(paramsSnapshot(e)) !== p.paramsPrint) pendingXml.add(p.id);
  }
  // Узлы XML без позиции — у установки
  const untagged = new Map<string, string[]>();
  const unknown = new Map<string, string[]>();
  const flags = await projectTagFlags(db, projectId);
  for (const u of positions.filter((p: any) => p.level === 'unit' && p.systemId && p.status !== 'void')) {
    const elements = await elementsOfSystem(db, u.systemId);
    const plan = planUnitPositions(elements, classes, flags);
    const have = new Set(positions.filter((p: any) => p.elementId && p.status !== 'void').map((p: any) => p.elementId));
    const miss = plan.planned.filter((x) => !have.has(x.elementId)).map((x) => x.name);
    if (miss.length) untagged.set(u.id, miss);
    // Неизвестный узел, которому человек уже завёл позицию вручную и привязал, — не в счёт
    const unk = plan.unknown.filter((x) => !have.has(x.elementId)).map((x) => x.reason);
    if (unk.length) unknown.set(u.id, unk);
  }
  const lastIssued = new Map<string, string>();
  for (const i of issues) lastIssued.set(i.positionId, i.code);
  const projectTags = new Map<string, string[]>();
  for (const d of designations) { const k = internalKeyOf(d.valueNorm); (projectTags.get(k) || projectTags.set(k, []).get(k)!).push(d.positionId); }
  const found = checkPositions(positions.map(likeOf), { classes, projectCode, elements: elMap, untagged, unknown, pendingXml, lastIssued, projectTags, acks: new Set(acks.map((a: any) => a.fingerprint)), project: { nuclear: flags.nuclear } });
  return { issues: found, positions, projectCode };
}

export async function acknowledge(db: any, projectId: string, list: Array<{ fingerprint: string; comment: string; code?: string; positionId?: string }>, actor: Actor): Promise<number> {
  let n = 0;
  for (const a of list || []) {
    const comment = String(a?.comment || '').trim();
    const fp = String(a?.fingerprint || '');
    if (!fp) continue;
    if (!comment) throw new AppError(422, 'Отметка «видел» — только с комментарием: что проверено и почему так можно');
    const [code, positionId] = fp.split('|');
    await db.tagAck.create({ data: { projectId, positionId: String(a.positionId || positionId || ''), checkCode: String(a.code || code || ''), fingerprint: fp, comment, userId: actor.id || null, userName: actor.name } });
    await addHistory(db, projectId, String(a.positionId || positionId || projectId), 'lk.seen', undefined, { check: code }, comment, actor);
    n++;
  }
  return n;
}

/**
 * Утвердить: ошибки не дают, предупреждения — только с отметкой «видел». Утверждает любой
 * с правом правки «Тегирования» (решено 20.12); правила одни для всех.
 */
export async function approve(db: any, projectId: string, ids: string[], acks: any[], actor: Actor): Promise<{ approved: string[]; blocked: Array<{ id: string; code: string; reasons: string[] }>; needAck: CheckIssue[] }> {
  if (acks?.length) await acknowledge(db, projectId, acks, actor);
  const { issues, positions } = await runChecks(db, projectId);
  const want = new Set(ids);
  const approved: string[] = [];
  const blocked: Array<{ id: string; code: string; reasons: string[] }> = [];
  const needAck: CheckIssue[] = [];
  const now = new Date();
  for (const p of positions.filter((x: any) => want.has(x.id))) {
    if (p.status === 'void') { blocked.push({ id: p.id, code: p.code, reasons: ['Позиция снята'] }); continue; }
    if (p.approvedAt) continue;
    const mine = issues.filter((i) => i.positionId === p.id);
    const errors = mine.filter((i) => i.severity === 'error');
    if (errors.length) { blocked.push({ id: p.id, code: p.code, reasons: errors.map((e) => e.message) }); continue; }
    const open = mine.filter((i) => i.severity === 'warning' && !i.acknowledged);
    if (open.length) { needAck.push(...open); continue; }
    const upd = await db.tagPosition.updateMany({ where: { id: p.id, rev: p.rev, approvedAt: null }, data: { approvedAt: now, approvedById: actor.id || null, approvedByName: actor.name, status: p.issuedAt ? 'issued' : 'approved', rev: { increment: 1 } } });
    if (!upd.count) { blocked.push({ id: p.id, code: p.code, reasons: ['Позицию только что изменил другой человек: обновите и повторите'] }); continue; }
    await addHistory(db, projectId, p.id, 'lk.status', { status: p.status }, { status: p.issuedAt ? 'issued' : 'approved' }, String(acks?.find((a: any) => String(a?.fingerprint || '').includes(p.id))?.comment || ''), actor);
    approved.push(p.id);
  }
  return { approved, blocked, needAck };
}

/** Снять утверждение можно, пока тег не выдан: он снова черновик */
export async function unapprove(db: any, projectId: string, ids: string[], reason: string, actor: Actor): Promise<{ done: string[]; refused: string[] }> {
  const rows = await db.tagPosition.findMany({ where: { projectId, id: { in: ids } } });
  const done: string[] = [], refused: string[] = [];
  for (const p of rows) {
    if (p.issuedAt || p.status !== 'approved') { refused.push(p.code); continue; }
    await db.tagPosition.update({ where: { id: p.id }, data: { approvedAt: null, approvedById: null, approvedByName: '', status: 'draft', rev: { increment: 1 } } });
    await addHistory(db, projectId, p.id, 'lk.status', { status: 'approved' }, { status: 'draft' }, reason, actor);
    done.push(p.id);
  }
  return { done, refused };
}

/**
 * Снять позицию. Черновик, который никуда не уходил, удаляется вместе с дочерними черновиками
 * (номер может занять другой черновик только при уплотнении). Утверждённая или выданная —
 * статус «снята», номер занят навсегда, каскад на дочерние.
 */
export async function removePosition(db: any, projectId: string, id: string, reason: string, actor: Actor): Promise<{ deleted: number; voided: number }> {
  return db.$transaction(async (tx: any) => {
    const all = await tx.tagPosition.findMany({ where: { projectId } });
    const root = all.find((p: any) => p.id === id);
    if (!root) throw new AppError(404, 'Позиция не найдена');
    const tree: any[] = [];
    const walk = (pid: string) => { for (const c of all.filter((x: any) => x.parentId === pid)) { tree.push(c); walk(c.id); } };
    tree.push(root); walk(root.id);
    const frozen = tree.some((p: any) => p.approvedAt || p.issuedAt);
    if (frozen && !String(reason || '').trim()) throw new AppError(422, 'Утверждённую или выданную позицию снимают с причиной');
    let deleted = 0, voided = 0;
    for (const p of tree.reverse()) {
      if (p.status === 'void') continue;
      if (!frozen && !p.approvedAt && !p.issuedAt) {
        await tx.tagPosition.delete({ where: { id: p.id } });
        await addHistory(tx, projectId, p.id, 'lk.deleted', { code: p.code }, undefined, reason, actor);
        deleted++;
      } else {
        await tx.tagPosition.update({ where: { id: p.id }, data: { status: 'void', voidAt: new Date(), voidReason: String(reason || ''), rev: { increment: 1 } } });
        // проектный тег снятой позиции освобождается, история остаётся
        await tx.tagDesignation.updateMany({ where: { positionId: p.id, scheme: 'PROJECT', status: 'confirmed' }, data: { status: 'void', uniqueKey: null, validTo: new Date() } });
        await addHistory(tx, projectId, p.id, 'lk.status', { status: p.status }, { status: 'void' }, reason, actor);
        voided++;
      }
    }
    return { deleted, voided };
  }, { timeout: 30000, maxWait: 10000 });
}

/** Уплотнить черновики по ходу воздуха: «было → станет» и применение одной транзакцией */
export async function compact(db: any, projectId: string, unitNo: number | null, apply: boolean, actor: Actor): Promise<Array<{ id: string; from: string; to: string }>> {
  const positions = await db.tagPosition.findMany({ where: { projectId } });
  const scoped = unitNo === null ? positions : positions.filter((p: any) => p.unitNo === unitNo);
  // Черновик с замороженным номером (выгружен с пометкой) уплотнению не подлежит
  const likes = scoped.map((p: any) => ({ ...likeOf(p), status: (p.status === 'draft' && !p.issuedAt && !p.approvedAt) ? 'draft' : (p.status === 'void' ? 'void' : 'approved') } as PositionLike));
  const aliases = await db.tagDesignation.findMany({ where: { projectId, scheme: 'INTERNAL' }, select: { valueNorm: true } });
  const aliasSet = new Set(aliases.map((a: any) => internalKeyOf(a.valueNorm)));
  const moves = planCompaction(likes, new Map(scoped.map((p: any) => [p.id, p.airOrder])));
  const byId = new Map<string, any>(positions.map((p: any) => [p.id, { ...p }]));
  for (const m of moves) byId.get(m.id).seq = m.to;
  const changed: Array<{ id: string; from: string; to: string }> = [];
  for (const p of byId.values()) {
    const want = expectedCode(likeOf(p), new Map([...byId.values()].map((x: any) => [x.id, likeOf(x)])));
    if (want !== p.code) changed.push({ id: p.id, from: p.code, to: want });
  }
  // Номер, который держит прежнее обозначение (псевдоним), не занимается и при уплотнении
  const blockedMove = changed.find((c) => aliasSet.has(internalKeyOf(c.to)) || (byId.get(c.id).approvedAt || byId.get(c.id).issuedAt));
  if (blockedMove) throw new AppError(409, `Уплотнение задело бы ${blockedMove.from}: его номер заморожен или занят прежним обозначением. Уплотните по одной установке или снимите лишнее`);
  if (!apply || !changed.length) return changed;
  // Пакет реестра держит свои установки: уплотнение там ждёт его (part2, «Блокировка»; G3)
  const held = await unitsHeldByPackages(db, projectId);
  const heldUnit = changed.map((c) => byId.get(c.id).unitNo).find((u: number) => held.has(u));
  if (heldUnit !== undefined) throw new AppError(409, heldText(heldUnit, held.get(heldUnit)!, 'Уплотнение номеров'));
  await db.$transaction(async (tx: any) => {
    // Два шага, чтобы обмен номерами не упёрся в уникальный ключ посередине
    for (const c of changed) await tx.tagPosition.update({ where: { id: c.id }, data: { codeKey: `~${c.id}` } });
    for (const c of changed) {
      const p = byId.get(c.id);
      await tx.tagPosition.update({ where: { id: c.id }, data: { code: c.to, codeKey: internalKeyOf(c.to), seq: p.seq, rev: { increment: 1 } } });
      await addHistory(tx, projectId, c.id, 'lk.renumbered', { code: c.from }, { code: c.to }, 'Перенумеровано по ходу воздуха', actor);
    }
  }, { timeout: 30000, maxWait: 10000 });
  return changed;
}

// ── Изменения XML ────────────────────────────────────────────────────────

export async function xmlChanges(db: any, projectId: string): Promise<{ changed: any[]; gone: any[]; fresh: any[]; questions: any[] }> {
  const { classes } = await loadClasses(db);
  const projectCode = await projectCodeOf(db, projectId);
  const positions = await db.tagPosition.findMany({ where: { projectId, status: { not: 'void' } } });
  const ids = positions.map((p: any) => p.elementId).filter(Boolean);
  const els = ids.length ? await db.componentElement.findMany({ where: { id: { in: ids } } }) : [];
  const elMap = new Map<string, any>(els.map((e: any) => [e.id, e]));
  const changed: any[] = [], gone: any[] = [], fresh: any[] = [];
  const flags = await projectTagFlags(db, projectId);
  for (const p of positions) {
    if (!p.elementId) continue;
    const e = elMap.get(p.elementId);
    if (!e || e.status === 'REMOVED') { gone.push({ position: positionOut(p, projectCode), reason: e ? 'Позиция снята в последнем расчёте' : 'Узла больше нет в XML' }); continue; }
    const now = paramsSnapshot(e);
    const print = snapshotPrint(now);
    if (p.paramsPrint && print !== p.paramsPrint) changed.push({ position: positionOut(p, projectCode), fingerprint: `xml-change|${p.id}|${print}`, changes: diffSnapshot(parse(p.paramsJson, {}), now) });
  }
  for (const u of positions.filter((p: any) => p.level === 'unit' && p.systemId)) {
    const elements = await elementsOfSystem(db, u.systemId);
    const plan = planUnitPositions(elements, classes, flags);
    const have = new Set(positions.filter((p: any) => p.elementId).map((p: any) => p.elementId));
    for (const pl of plan.planned.filter((x) => !have.has(x.elementId))) {
      const e = elements.find((x: any) => x.id === pl.elementId);
      fresh.push({ unit: positionOut(u, projectCode), elementId: pl.elementId, name: pl.name, classCode: pl.classCode, params: e ? paramsSnapshot(e) : {} });
    }
  }
  // «Это тот же?»: снятая позиция и новый узел того же класса в той же установке
  const questions: any[] = [];
  for (const g of gone) {
    const p = positions.find((x: any) => x.id === g.position.id);
    const before = parse<Record<string, string>>(p.paramsJson, {});
    const cands = fresh.filter((f) => f.unit.systemId === p.systemId && f.classCode === p.classCode).map((f) => ({ ...f, score: similarity(before, f.params) })).sort((a, b) => b.score - a.score);
    if (cands.length) questions.push({ position: g.position, candidate: { elementId: cands[0].elementId, name: cands[0].name, score: Math.round(cands[0].score * 100) / 100 }, changes: diffSnapshot(before, cands[0].params) });
  }
  return { changed, gone, fresh, questions };
}

/** «Видел»: снимок позиции становится текущим, отметка и комментарий — в журнал */
export async function ackXmlChange(db: any, projectId: string, positionId: string, comment: string, actor: Actor): Promise<void> {
  if (!String(comment || '').trim()) throw new AppError(422, 'Отметка «видел» — только с комментарием');
  const p = await db.tagPosition.findUnique({ where: { id: positionId } });
  if (!p || p.projectId !== projectId) throw new AppError(404, 'Позиция не найдена');
  const e = p.elementId ? await db.componentElement.findUnique({ where: { id: p.elementId } }) : null;
  if (!e) throw new AppError(409, 'Узла позиции больше нет в XML: решите, снять позицию или привязать к новому узлу');
  const now = paramsSnapshot(e);
  const print = snapshotPrint(now);
  await db.tagPosition.update({ where: { id: p.id }, data: { paramsJson: JSON.stringify(now), paramsPrint: print, name: e.name || p.name, rev: { increment: 1 } } });
  await db.tagAck.create({ data: { projectId, positionId: p.id, checkCode: 'xml-change', fingerprint: `xml-change|${p.id}|${print}`, comment: String(comment).trim(), userId: actor.id || null, userName: actor.name } });
  await addHistory(db, projectId, p.id, 'lk.xml-seen', { params: parse(p.paramsJson, {}) }, { params: now }, String(comment).trim(), actor);
}

/** «Да, тот же»: позиция (GUID и тег) переходит на новый узел XML */
export async function relinkElement(db: any, projectId: string, positionId: string, elementId: string, actor: Actor): Promise<void> {
  const p = await db.tagPosition.findUnique({ where: { id: positionId } });
  if (!p || p.projectId !== projectId) throw new AppError(404, 'Позиция не найдена');
  const e = await db.componentElement.findUnique({ where: { id: elementId }, include: { monoblock: { select: { systemId: true, system: { select: { projectId: true } } } } } });
  if (!e || e.monoblock?.system?.projectId !== projectId) throw new AppError(404, 'Узел XML не найден в этом проекте');
  if (await db.tagPosition.findFirst({ where: { projectId, elementId, status: { not: 'void' } } })) throw new AppError(409, 'У этого узла уже есть позиция с тегом');
  const held = (await unitsHeldByPackages(db, projectId)).get(p.unitNo);
  if (held) throw new AppError(409, heldText(p.unitNo, held, 'Сверка XML'));
  const now = paramsSnapshot(e);
  await db.tagPosition.update({ where: { id: p.id }, data: { elementId, systemId: e.monoblock.systemId, paramsJson: JSON.stringify(now), paramsPrint: snapshotPrint(now), rev: { increment: 1 } } });
  await addHistory(db, projectId, p.id, 'lk.relinked', { elementId: p.elementId }, { elementId }, 'Тот же узел после переподбора: тег сохранён', actor);
}

// ── Выдача ───────────────────────────────────────────────────────────────

export async function issue(db: any, projectId: string, b: { kind?: string; target?: string; docRef?: string; ids?: string[]; drafts?: 'mark' | 'refuse' }, actor: Actor): Promise<{ batch: any; rows: any[]; drafts: number }> {
  const kind = ['kp', 'questionnaire', 'registry', 'request', 'excel', 'json'].includes(String(b.kind)) ? String(b.kind) : 'excel';
  const external = kind !== 'json';
  const projectCode = await projectCodeOf(db, projectId);
  // «XML новее утверждённого или сверка не закончена — утверждать и выдавать нельзя» (проверка до выдачи):
  // документ наружу не уходит, пока изменения XML у его позиций никто не посмотрел. JSON для Екуба — можно.
  if (external) {
    const { issues: found, positions: all } = await runChecks(db, projectId);
    const want = Array.isArray(b.ids) && b.ids.length ? new Set(b.ids.map(String)) : null;
    const pending = found.filter((i) => i.code === 'xml-pending' && (!want || want.has(i.positionId)));
    if (pending.length) {
      const codes = [...new Set(pending.map((i) => all.find((p: any) => p.id === i.positionId)?.code).filter(Boolean))];
      throw Object.assign(new AppError(409, `Выдать нельзя: у ${codes.length} позиций XML новее того, что смотрел человек (${codes.slice(0, 5).join(', ')}${codes.length > 5 ? '…' : ''}). Разберите вкладку «Изменения XML».`), { pending: codes });
    }
    // Проект АЭС: позиция без обязательных атрибутов наружу не уходит (G2, «Требования АЭС»)
    const nuclear = found.filter((i) => i.code === 'nuclear-attrs' && (!want || want.has(i.positionId)));
    if (nuclear.length) {
      const codes = [...new Set(nuclear.map((i) => all.find((p: any) => p.id === i.positionId)?.code).filter(Boolean))];
      throw Object.assign(new AppError(409, `Выдать нельзя: у ${codes.length} позиций АЭС не заполнены обязательные атрибуты (${codes.slice(0, 5).join(', ')}${codes.length > 5 ? '…' : ''}): класс безопасности, сейсмокатегория, канал, здание, помещение. Заполните их в карточке позиции на вкладке «Установки».`), { nuclear: codes });
    }
  }
  return db.$transaction(async (tx: any) => {
    const where: any = { projectId, status: { not: 'void' } };
    if (Array.isArray(b.ids) && b.ids.length) where.id = { in: b.ids };
    const found = await tx.tagPosition.findMany({ where, orderBy: [{ unitNo: 'asc' }, { airOrder: 'asc' }, { code: 'asc' }] });
    // Кандидат «по реестру» в КП и опросный лист (закупку) не идёт, пока его не утвердили (part2; G3)
    const rows = ['kp', 'questionnaire'].includes(kind) ? found.filter((r: any) => !(r.source === 'registry' && !r.approvedAt)) : found;
    if (!rows.length) throw new AppError(400, 'Выдавать нечего: в выборке нет действующих позиций');
    const drafts = rows.filter((r: any) => !r.approvedAt).length;
    if (external && drafts && b.drafts !== 'mark') {
      throw Object.assign(new AppError(409, `В выгрузке ${drafts} неутверждённых тегов. Утвердите их или выгрузите с пометкой «не утверждён».`), { drafts });
    }
    const batch = await tx.tagIssueBatch.create({ data: { projectId, kind, external, target: String(b.target || ''), docRef: String(b.docRef || ''), total: rows.length, drafts, createdById: actor.id || null, createdByName: actor.name } });
    const now = new Date();
    for (const r of rows) {
      await tx.tagIssue.create({ data: { batchId: batch.id, projectId, positionId: r.id, code: r.code, projectTag: r.projectTag || '', statusAt: r.approvedAt ? (r.issuedAt ? 'issued' : 'approved') : 'draft' } });
      // Первая выдача наружу замораживает номер навсегда; черновик остаётся черновиком до утверждения
      if (external && !r.issuedAt) {
        await tx.tagPosition.update({ where: { id: r.id }, data: { issuedAt: now, status: r.approvedAt ? 'issued' : 'draft', rev: { increment: 1 } } });
        await addHistory(tx, projectId, r.id, 'lk.issued', { status: r.status }, { status: r.approvedAt ? 'issued' : 'draft', frozen: true }, `${kind}${b.target ? ` → ${b.target}` : ''}`, actor);
      }
    }
    return { batch, rows: rows.map((r: any) => positionOut(r, projectCode)), drafts };
  }, { timeout: 60000, maxWait: 15000 });
}

/**
 * JSON для Екуба (E3.series, UniTR): файл на установку с именем от GUID (src/tagging/internal/ekub.ts);
 * `json` — те же установки одним списком Units (как раньше, для совместимости).
 * Черновики — с InternalStatus: draft, это не выдача и номера не замораживает.
 */
export async function ekubExport(db: any, projectId: string, revision: number, unitIds?: string[]): Promise<{ json: any; files: Array<{ name: string; unitId: string; json: any }> }> {
  const [rows, { classes }, projectCode, designations] = await Promise.all([
    db.tagPosition.findMany({ where: { projectId }, orderBy: [{ unitNo: 'asc' }, { airOrder: 'asc' }] }),
    loadClasses(db), projectCodeOf(db, projectId),
    db.tagDesignation.findMany({ where: { projectId }, select: { positionId: true, scheme: true, value: true, valueNorm: true, status: true, validTo: true, createdAt: true } }),
  ]);
  const positions = rows.map((r: any) => ({ ...r, text: Object.values(parse<Record<string, string>>(r.paramsJson, {})).join(' ') }));
  const exportedAt = new Date().toISOString();
  let files = ekubUnitFiles(positions, classes, designations, projectCode, revision, exportedAt);
  if (unitIds?.length) files = files.filter((f) => unitIds.includes(f.unitId));
  const json = {
    SchemaVersion: EKUB_SCHEMA, ExportRevision: revision, ExportedAt: exportedAt,
    Units: files.map((f) => { const { SchemaVersion: _s, ExportRevision: _r, ExportedAt: _e, ...unit } = f.json; return unit; }),
  };
  return { json, files };
}

export function sha256(buf: Buffer): string { return createHash('sha256').update(buf).digest('hex'); }
export { summarize };
