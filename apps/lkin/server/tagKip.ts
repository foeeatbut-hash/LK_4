/**
 * Автоподбор КИП по составу установки: база (правила — src/tagging/internal/kip.ts).
 *
 *  • справочник «Шаблоны КИП» — таблица TagKipRule; пустой заполняется стартовым набором;
 *  • предложения считаются заново при каждом чтении: состав установки из позиций внутреннего
 *    реестра, вид агрегата — из названия и снимка параметров XML;
 *  • «Принять» заводит приборы черновиками (источник kip-auto, «подобрано автоматически») одной
 *    транзакцией, по ходу воздуха — номера выдаёт тот же счётчик, что и остальным позициям;
 *  • «Убрать» запоминается отметкой (TagAck, checkCode kip-dismiss) и не спрашивается снова;
 *    «Вернуть» снимает отметку.
 */
import { AppError } from './context.js';
import { addHistory, createPositionTx, loadClasses, positionOut, projectCodeOf, projectTagFlags, withRetry, type Actor } from './tagRegistry.js';
import { STARTER_KIP_RULES, kipDismissPrint, proposeKip, type KipPositionLike, type KipRule } from '../src/tagging/internal/index.js';

const parse = (raw: unknown): Record<string, string> => {
  if (typeof raw !== 'string' || !raw) return {};
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
};
const isUnique = (e: any) => e?.code === 'P2002' || /UNIQUE|unique constraint|Duplicate entry/i.test(String(e?.message || ''));

export function ruleOfRow(r: any): KipRule {
  return {
    code: r.code, ownerClass: r.ownerClass || '', ownerKind: r.ownerKind || '', ownerUnder: r.ownerUnder || '', kipCode: r.kipCode, purpose: r.purpose,
    place: r.place || '', required: !!r.required, requiredWhen: r.requiredWhen || '', projectWhen: r.projectWhen || '', airPos: r.airPos || '', why: r.why || '', status: r.status, sort: r.sort,
  };
}

/**
 * Шаблоны КИП; пустой справочник заполняется стартовым набором. Правило, добавленное в стартовый
 * набор позже (Y-STEAM-MS — G2), дописывается в уже заведённый справочник; прежние записи не
 * меняются (в такой базе у X-LS нет условия «есть дренаж», V-VT и V-ST не обязательны при АЭС —
 * поменять можно записью).
 */
export async function loadKipRules(db: any): Promise<KipRule[]> {
  let rows = await db.tagKipRule.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  const have = new Set(rows.map((r: any) => r.code));
  const missing = STARTER_KIP_RULES.map((r, i) => ({ r, i })).filter(({ r }) => !have.has(r.code));
  if (!rows.length || missing.length) {
    for (const { r, i } of missing) {
      try {
        await db.tagKipRule.create({ data: { code: r.code, ownerClass: r.ownerClass, ownerKind: r.ownerKind || '', ownerUnder: r.ownerUnder || '', kipCode: r.kipCode, purpose: r.purpose, place: r.place || '', required: r.required, requiredWhen: r.requiredWhen || '', projectWhen: r.projectWhen || '', airPos: r.airPos || '', why: r.why, sort: i } });
      } catch (e) { if (!isUnique(e)) throw e; }
    }
    rows = await db.tagKipRule.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  }
  return rows.map(ruleOfRow);
}

/** Позиции установки в виде, который нужен подбору: вид агрегата — из названия и параметров XML */
async function unitPositions(db: any, projectId: string, unitId: string): Promise<{ unit: any; rows: any[]; likes: KipPositionLike[] }> {
  const unit = await db.tagPosition.findUnique({ where: { id: unitId } });
  if (!unit || unit.projectId !== projectId || unit.level !== 'unit') throw new AppError(404, 'Установка не найдена в этом проекте');
  const rows = await db.tagPosition.findMany({ where: { projectId, unitNo: unit.unitNo }, orderBy: [{ airOrder: 'asc' }, { code: 'asc' }] });
  const likes = rows.map((r: any): KipPositionLike => ({
    id: r.id, level: r.level, classCode: r.classCode, parentId: r.parentId, status: r.status, code: r.code, name: r.name, airOrder: r.airOrder, source: r.source,
    attrs: parse(r.attrsJson), text: Object.values(parse(r.paramsJson)).join(' '),
  }));
  return { unit, rows, likes };
}

async function dismissedOf(db: any, projectId: string): Promise<Set<string>> {
  const acks = await db.tagAck.findMany({ where: { projectId, checkCode: 'kip-dismiss' }, select: { fingerprint: true } });
  return new Set(acks.map((a: any) => String(a.fingerprint).replace(/^kip\|/, '')));
}

export async function kipProposals(db: any, projectId: string, unitId: string) {
  const [{ unit, likes }, rules, { classes }, dismissed, flags] = await Promise.all([unitPositions(db, projectId, unitId), loadKipRules(db), loadClasses(db), dismissedOf(db, projectId), projectTagFlags(db, projectId)]);
  // Признаки проекта — условия правил: «АЭС», «есть дренаж» (G2)
  const project = { nuclear: flags.nuclear, drainage: flags.drainage };
  const result = proposeKip(likes, rules, classes, dismissed, project);
  // Убранные в этой установке: их можно вернуть
  const ids = new Set(likes.map((p) => p.id));
  const all = proposeKip(likes, rules, classes, new Set(), project);
  const hidden = all.proposals.filter((p) => dismissed.has(p.key) && ids.has(p.ownerId));
  return { unitId: unit.id, unitCode: unit.code, ...result, dismissed: hidden };
}

/** Сколько предложений ждёт по установкам проекта — для «Входящих» */
export async function kipSummary(db: any, projectId: string): Promise<Array<{ unitId: string; code: string; required: number; optional: number }>> {
  const units = await db.tagPosition.findMany({ where: { projectId, level: 'unit', status: { not: 'void' } }, orderBy: { unitNo: 'asc' } });
  const out: Array<{ unitId: string; code: string; required: number; optional: number }> = [];
  for (const u of units) {
    const r = await kipProposals(db, projectId, u.id);
    const required = r.proposals.filter((p) => p.required).length;
    if (r.proposals.length) out.push({ unitId: u.id, code: u.code, required, optional: r.proposals.length - required });
  }
  return out;
}

/** «Принять»: выбранные предложения становятся черновиками, по ходу воздуха, одной транзакцией */
export async function acceptKip(db: any, projectId: string, unitId: string, keys: string[], actor: Actor) {
  const want = new Set((keys || []).map(String));
  if (!want.size) throw new AppError(400, 'Не выбраны приборы');
  const current = await kipProposals(db, projectId, unitId);
  const chosen = current.proposals.filter((p) => want.has(p.key));
  if (chosen.length !== want.size) throw new AppError(409, 'Предложения изменились: состав установки или приборы уже поменял другой человек. Обновите список и повторите.');
  const created: any[] = await withRetry<any[]>(() => db.$transaction(async (tx: any) => {
    // Владелец не должен измениться между чтением и записью
    const owners = await tx.tagPosition.findMany({ where: { id: { in: [...new Set(chosen.map((c) => c.ownerId))] } } });
    if (owners.some((o: any) => o.status === 'void')) throw new AppError(409, 'Владелец прибора только что снят. Обновите список.');
    const rows: any[] = [];
    for (const c of chosen) {
      const row = await createPositionTx(tx, projectId, {
        level: 'component', classCode: c.kipCode, parentId: c.ownerId, source: 'kip-auto', name: `${c.kipName} — ${c.purpose}`, airOrder: c.airOrder,
        attrs: { purpose: c.purpose, place: c.place, rule: c.rule, auto: 'kip' },
      }, actor);
      rows.push(row);
    }
    return rows;
  }, { timeout: 60000, maxWait: 15000 }));
  const code = await projectCodeOf(db, projectId);
  return { created: created.map((r: any) => positionOut(r, code)) };
}

/** «Убрать» из предложений (запоминается) и «Вернуть» */
export async function dismissKip(db: any, projectId: string, keys: string[], comment: string, actor: Actor): Promise<number> {
  let n = 0;
  for (const key of [...new Set((keys || []).map(String))]) {
    const [ownerId, rule] = key.split('|');
    if (!ownerId || !rule) continue;
    const fingerprint = kipDismissPrint(key);
    if (await db.tagAck.findFirst({ where: { projectId, checkCode: 'kip-dismiss', fingerprint } })) continue;
    await db.tagAck.create({ data: { projectId, positionId: ownerId, checkCode: 'kip-dismiss', fingerprint, comment: String(comment || '').trim() || 'Убрано из предложений КИП', userId: actor.id || null, userName: actor.name } });
    await addHistory(db, projectId, ownerId, 'lk.kip-dismissed', undefined, { rule }, String(comment || ''), actor);
    n++;
  }
  return n;
}

export async function restoreKip(db: any, projectId: string, keys: string[]): Promise<number> {
  const prints = [...new Set((keys || []).map((k) => kipDismissPrint(String(k))))];
  if (!prints.length) return 0;
  const r = await db.tagAck.deleteMany({ where: { projectId, checkCode: 'kip-dismiss', fingerprint: { in: prints } } });
  return r.count;
}
