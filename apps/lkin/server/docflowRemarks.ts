/**
 * Лист замечаний строки ВДР (решение владельца 20.12.2026, п. 7).
 *
 * У строки — список замечаний заказчика: номер по порядку, текст, кто внёс и
 * когда, лист или место, наш ответ и состояние: открыто, принято, отклонено,
 * исправлено в ревизии X. Замечания вводят вручную в карточке или вместе с
 * возвратом (тогда у замечания есть файл возврата и ревизия, к которой оно).
 * Импорта нет. Права — как у правки строки (docflow.edit, server/vdrPermissions.ts).
 *
 * Запись — под сверкой целой версии замечания: чужая правка даёт 409 с текущей
 * записью, повтор с устаревшей версией ничего не затирает. Номер выдаётся
 * внутри транзакции, уникальный ключ «строка + номер» не даёт двум людям взять
 * один номер: проигравший берёт следующий.
 */
import { toLatinRevision, revisionScriptProblem } from '../shared/docflow/revisions.js';

export const REMARK_STATUSES = ['OPEN', 'ACCEPTED', 'REJECTED', 'FIXED'] as const;
export type RemarkStatus = typeof REMARK_STATUSES[number];
export const REMARK_STATUS_LABEL: Record<RemarkStatus, string> = {
  OPEN: 'Открыто', ACCEPTED: 'Принято', REJECTED: 'Отклонено', FIXED: 'Исправлено',
};

const MAX_TEXT = 4000;
const MAX_SHEET = 200;
const MAX_BATCH = 200;
const ATTEMPTS = 5;

export class RemarkError extends Error {
  constructor(message: string, readonly status = 400, readonly extra: Record<string, unknown> = {}) { super(message); this.name = 'RemarkError'; }
}

export interface RemarkInput { sheet?: unknown; text?: unknown; answer?: unknown; status?: unknown; fixedIn?: unknown }

const str = (v: unknown, max: number, what: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new RemarkError(`${what}: ожидается текст`);
  const t = v.trim();
  if (t.length > max) throw new RemarkError(`${what}: не длиннее ${max} знаков`);
  return t;
};

export function remarkDto(r: any, names?: Map<string, string>) {
  return {
    id: r.id, itemId: r.itemId, number: r.number, revision: r.revision, returnLinkId: r.returnLinkId || null,
    sheet: r.sheet, text: r.text, answer: r.answer, status: r.status, fixedIn: r.fixedIn,
    authorId: r.authorId || null, author: names?.get(r.authorId) || '', answeredById: r.answeredById || null,
    createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString(), version: r.editVersion,
  };
}
export type RemarkDto = ReturnType<typeof remarkDto>;

/** Ревизия, к которой относится новое замечание: возврата, иначе последняя выпущенная, иначе текущая. */
async function revisionFor(db: any, item: any, returnLink: any): Promise<string> {
  if (returnLink) return returnLink.revision;
  const last = await db.docRegisterItemRevision.findFirst({ where: { itemId: item.id, issuedKey: { not: null } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return String(last?.revision || item.revision || '');
}

/** Состояние и «исправлено в»: исправленное без ревизии не бывает, у прочих ревизия исправления пуста. */
function statusFields(raw: RemarkInput, item: any, before?: any): { status: RemarkStatus; fixedIn: string } {
  const status = (raw.status === undefined ? before?.status || 'OPEN' : raw.status) as RemarkStatus;
  if (!REMARK_STATUSES.includes(status)) throw new RemarkError('Неизвестное состояние замечания');
  if (status !== 'FIXED') return { status, fixedIn: '' };
  const asked = raw.fixedIn === undefined ? (before?.fixedIn || item.revision) : str(raw.fixedIn, 10, 'Ревизия исправления');
  const why = revisionScriptProblem(asked);
  if (why) throw new RemarkError(why);
  const fixedIn = toLatinRevision(asked);
  if (!fixedIn) throw new RemarkError('Укажите ревизию, в которой замечание исправлено');
  return { status, fixedIn };
}

async function namesOf(db: any, rows: any[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => r.authorId).filter(Boolean))];
  const users: any[] = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

export async function listRemarks(db: any, itemId: string): Promise<RemarkDto[]> {
  const rows = await db.docRemark.findMany({ where: { itemId }, orderBy: { number: 'asc' }, take: 5000 });
  const names = await namesOf(db, rows);
  return rows.map((r: any) => remarkDto(r, names));
}

/**
 * Пачка новых замечаний одной строки внутри уже открытой транзакции (её зовёт и
 * назначение возврата). Номера идут подряд за последним.
 */
export async function createRemarksInTx(db: any, item: any, inputs: RemarkInput[], actorId: string, returnLink: any = null): Promise<any[]> {
  if (!Array.isArray(inputs)) throw new RemarkError('Ожидается список замечаний');
  if (inputs.length > MAX_BATCH) throw new RemarkError(`Не больше ${MAX_BATCH} замечаний за раз`);
  if (returnLink && (returnLink.itemId !== item.id || returnLink.role !== 'remarks')) throw new RemarkError('Возврат относится к другой строке', 422);
  const revision = await revisionFor(db, item, returnLink);
  const prepared = inputs.map((raw) => {
    const text = str(raw.text, MAX_TEXT, 'Текст замечания');
    if (!text) throw new RemarkError('Пустое замечание не записывается: напишите его текст');
    const answer = str(raw.answer, MAX_TEXT, 'Ответ');
    return { sheet: str(raw.sheet, MAX_SHEET, 'Лист или место'), text, answer, ...statusFields(raw, item) };
  });
  const last = await db.docRemark.findFirst({ where: { itemId: item.id }, orderBy: { number: 'desc' }, select: { number: true } });
  let number = Number(last?.number || 0);
  const made = [];
  for (const p of prepared) {
    number += 1;
    made.push(await db.docRemark.create({
      data: {
        itemId: item.id, projectId: item.projectId, number, revision, returnLinkId: returnLink?.id || null,
        ...p, authorId: actorId || null, answeredById: p.answer ? actorId || null : null,
      },
    }));
  }
  return made;
}

const isUnique = (e: any) => e?.code === 'P2002' || /unique|duplicate/i.test(String(e?.message || ''));

/** Новые замечания строки. Номер, взятый одновременно коллегой, — повтор со следующим. */
export async function addRemarks(prisma: any, itemId: string, inputs: RemarkInput[], actorId: string, returnLinkId?: string): Promise<RemarkDto[]> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const rows = await prisma.$transaction(async (db: any) => {
        const item = await db.docRegisterItem.findUnique({ where: { id: itemId } });
        if (!item) throw new RemarkError('Строка реестра уже удалена', 404, { code: 'RECORD_GONE' });
        const link = returnLinkId ? await db.docFileLink.findUnique({ where: { id: returnLinkId } }) : null;
        if (returnLinkId && !link) throw new RemarkError('Файл возврата не найден', 404);
        return createRemarksInTx(db, item, inputs, actorId, link);
      });
      const names = await namesOf(prisma, rows);
      return rows.map((r: any) => remarkDto(r, names));
    } catch (e: any) {
      if (attempt < ATTEMPTS && isUnique(e)) continue;
      throw e;
    }
  }
  throw new RemarkError('Номер замечания одновременно заняли. Повторите.', 409);
}

/** Правка замечания: ответ, состояние, текст, лист — под сверкой версии. */
export async function updateRemark(prisma: any, itemId: string, remarkId: string, raw: RemarkInput & { expectedVersion?: unknown }, actorId: string): Promise<RemarkDto> {
  const expected = Number(raw.expectedVersion);
  if (!Number.isSafeInteger(expected) || expected < 1) throw new RemarkError('Не указана версия замечания, которую вы видели', 400);
  const row = await prisma.$transaction(async (db: any) => {
    const before = await db.docRemark.findUnique({ where: { id: remarkId } });
    if (!before || before.itemId !== itemId) throw new RemarkError('Замечание уже удалено или относится к другой строке', 404, { code: 'RECORD_GONE' });
    const item = await db.docRegisterItem.findUnique({ where: { id: itemId } });
    if (!item) throw new RemarkError('Строка реестра уже удалена', 404, { code: 'RECORD_GONE' });
    if (before.editVersion !== expected) {
      const names = await namesOf(db, [before]);
      throw new RemarkError('Замечание уже изменил другой пользователь. Посмотрите текущий ответ и повторите.', 409, { code: 'VERSION_CONFLICT', current: remarkDto(before, names) });
    }
    const data: any = {};
    if (raw.text !== undefined) { data.text = str(raw.text, MAX_TEXT, 'Текст замечания'); if (!data.text) throw new RemarkError('Текст замечания не может быть пустым'); }
    if (raw.sheet !== undefined) data.sheet = str(raw.sheet, MAX_SHEET, 'Лист или место');
    if (raw.answer !== undefined) { data.answer = str(raw.answer, MAX_TEXT, 'Ответ'); if (data.answer !== before.answer) data.answeredById = actorId || null; }
    if (raw.status !== undefined || raw.fixedIn !== undefined) Object.assign(data, statusFields(raw, item, before));
    const swapped = await db.docRemark.updateMany({ where: { id: before.id, editVersion: before.editVersion }, data: { ...data, editVersion: { increment: 1 } } });
    if (swapped.count !== 1) throw new RemarkError('Замечание изменили во время записи. Повторите.', 409, { code: 'VERSION_CONFLICT' });
    return db.docRemark.findUnique({ where: { id: before.id } });
  });
  const names = await namesOf(prisma, [row]);
  return remarkDto(row, names);
}

/** Сводка для выпуска и возврата: сколько замечаний ждут ответа. */
export async function openRemarksCount(db: any, itemId: string): Promise<number> {
  return db.docRemark.count({ where: { itemId, status: 'OPEN' } });
}

/**
 * Замечания без ответа: открытые и с пустым ответом (макет Docflow, лист
 * замечаний: «Пока у замечания нет ответа, ревизию нельзя отправить на
 * проверку. Можно отметить «ответим позже» с причиной»). «Ответим позже» —
 * это ответ с причиной (RemarksSheet), поэтому такое замечание не держит.
 */
export async function unansweredRemarksCount(db: any, itemId: string): Promise<number> {
  return db.docRemark.count({ where: { itemId, status: 'OPEN', answer: '' } });
}

/** Статус «На проверке» по умолчанию (shared/docflow/config.ts). Допущение: держим только его код. */
export const CHECK_STATUS = 'CHECK';
