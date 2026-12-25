/**
 * Привязка документа к объекту программы (решение владельца 20.12.2026, п. 9;
 * план кода, п. 3). Панель «Офис» справа в Конструкторе, Тегах и
 * Документообороте спрашивает здесь: какой документ у этого объекта.
 *
 * Документ — строка ДО и её файл: ревизия у документа одна и ведётся в ДО, где
 * бы его ни выпускали. Привязка хранит программу, объект, тип документа и
 * строку ДО; файл берётся из действующей связи строки (DocFileLink текущей
 * ревизии). У объекта может быть несколько документов разных типов (бланк и
 * опросный лист), у каждого своя строка и свои ревизии.
 *
 * Удалённый объект документ не уносит: привязке ставится `objectGoneAt`,
 * строка и её ревизии остаются в реестре с пометкой «объект удалён».
 */
import { toLatinRevision } from '../shared/docflow/revisions.js';
import { readSettings } from './docflowSettings.js';
import { issuesOf, toDto } from './docflowLinks.js';

export const BINDING_PROGRAMS = ['builder', 'tags', 'docflow'] as const;
export type BindingProgram = typeof BINDING_PROGRAMS[number];

export class BindingError extends Error {
  constructor(message: string, readonly status = 400, readonly extra: Record<string, unknown> = {}) { super(message); this.name = 'BindingError'; }
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const programOf = (v: unknown): BindingProgram => {
  if (typeof v !== 'string' || !(BINDING_PROGRAMS as readonly string[]).includes(v)) throw new BindingError('Неизвестная программа документа');
  return v as BindingProgram;
};

/** Объект принадлежит проекту: подбор — ведомость Конструктора; Теги — установка, моноблок или весь проект; ДО — строка. */
async function assertObject(db: any, projectId: string, program: BindingProgram, objectId: string): Promise<void> {
  if (!objectId || objectId.length > 200) throw new BindingError('Не указан объект программы');
  let owner: string | null = null;
  if (program === 'builder') owner = (await db.selectionList.findUnique({ where: { id: objectId }, select: { projectId: true } }).catch(() => null))?.projectId ?? null;
  else if (program === 'docflow') owner = (await db.docRegisterItem.findUnique({ where: { id: objectId }, select: { projectId: true } }))?.projectId ?? null;
  else if (objectId === `project:${projectId}`) owner = projectId;
  else {
    const [system, mono] = await Promise.all([
      db.equipmentSystem.findUnique({ where: { id: objectId }, select: { projectId: true } }).catch(() => null),
      db.monoblock.findUnique({ where: { id: objectId }, select: { projectId: true } }).catch(() => null),
    ]);
    owner = system?.projectId ?? mono?.projectId ?? null;
  }
  if (owner !== projectId) throw new BindingError('Объект не найден в этом проекте', 404);
}

/** Привязка с тем, что о документе нужно панели: строка, файл текущей ревизии, выпуски. */
async function describe(db: any, bindings: any[]) {
  const itemIds = [...new Set(bindings.map((b) => b.itemId))];
  const items: any[] = itemIds.length ? await db.docRegisterItem.findMany({ where: { id: { in: itemIds } } }) : [];
  const links: any[] = itemIds.length ? await db.docFileLink.findMany({ where: { itemId: { in: itemIds }, unlinkedAt: null }, orderBy: { createdAt: 'asc' } }) : [];
  const issues = await issuesOf(db, itemIds, links);
  const byId = new Map(items.map((i) => [i.id, i]));
  return bindings.map((b) => {
    const item = byId.get(b.itemId);
    const file = item ? links.find((l) => l.itemId === item.id && l.role === 'file' && String(l.revision).toUpperCase() === String(item.revision).toUpperCase()) : null;
    return {
      id: b.id, projectId: b.projectId, program: b.program, objectId: b.objectId, docType: b.docType, objectLabel: b.objectLabel,
      itemId: b.itemId, objectGoneAt: b.objectGoneAt ? new Date(b.objectGoneAt).toISOString() : null,
      item: item ? {
        id: item.id, registerId: item.registerId, cipher: item.contractorNo || item.ownerNo || item.vendorNo || '', title: item.titleRu || item.titleEn || '',
        vdrCode: item.vdrCode, revision: item.revision, status: item.status, updatedAt: new Date(item.updatedAt).toISOString(),
      } : null,
      file: file ? toDto(file) : null,
      issues: issues.filter((i) => i.itemId === b.itemId),
      itemGone: !item,
    };
  });
}

export async function listBindings(db: any, input: { projectId: string; program?: unknown; objectId?: unknown; itemId?: unknown }) {
  const where: any = { projectId: input.projectId };
  if (input.itemId) where.itemId = text(input.itemId, 100);
  else {
    where.program = programOf(input.program);
    where.objectId = text(input.objectId, 200);
    if (!where.objectId) throw new BindingError('Не указан объект программы');
  }
  const rows = await db.docObjectBinding.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50 });
  return { bindings: await describe(db, rows) };
}

export interface BindingInput {
  projectId: string; program: unknown; objectId: unknown; docType?: unknown; objectLabel?: unknown;
  /** Готовая строка ДО или новая: реестр, тип документа, наименование, шифр */
  itemId?: unknown; registerId?: unknown; titleRu?: unknown; contractorNo?: unknown;
}

/**
 * Привязать документ к объекту: к готовой строке ДО или к новой, которую
 * создаём здесь же (одной транзакцией с привязкой). Файл строке назначают и
 * создают по шаблону прежним путём ДО — с планом, маской имени и замком.
 */
export async function createBinding(prisma: any, input: BindingInput, actorId: string) {
  const program = programOf(input.program);
  const objectId = text(input.objectId, 200);
  const docType = text(input.docType, 40).toUpperCase();
  const objectLabel = text(input.objectLabel, 300);
  await assertObject(prisma, input.projectId, program, objectId);
  try {
    const made = await prisma.$transaction(async (db: any) => {
      let itemId = text(input.itemId, 100);
      if (itemId) {
        const item = await db.docRegisterItem.findUnique({ where: { id: itemId } });
        if (!item || item.projectId !== input.projectId) throw new BindingError('Строка реестра не найдена в этом проекте', 404);
      } else {
        const registerId = text(input.registerId, 100);
        const register = registerId ? await db.docRegister.findUnique({ where: { id: registerId } }) : null;
        if (!register || register.projectId !== input.projectId) throw new BindingError('Выберите реестр этого проекта, в который встанет строка документа', 422);
        const { config } = await readSettings(db, input.projectId);
        const first = config.revisionRules?.letters?.[0] || 'A';
        const item = await db.docRegisterItem.create({
          data: {
            registerId: register.id, projectId: input.projectId, vdrCode: docType, revision: toLatinRevision(first) || 'A', status: 'DRAFT',
            titleRu: text(input.titleRu, 500) || objectLabel, contractorNo: text(input.contractorNo, 200),
          },
        });
        itemId = item.id;
      }
      return db.docObjectBinding.create({ data: { projectId: input.projectId, program, objectId, docType, objectLabel, itemId, createdById: actorId || null } });
    });
    return { binding: (await describe(prisma, [made]))[0] };
  } catch (e: any) {
    if (e?.code === 'P2002' || /unique|duplicate/i.test(String(e?.message || ''))) {
      throw new BindingError(`У этого объекта уже есть документ${docType ? ` типа ${docType}` : ''}. Откройте его в Документообороте.`, 409);
    }
    throw e;
  }
}

/** Объект удалён в своей программе: документы остаются в реестре с пометкой. Повтор ничего не меняет. */
export async function markObjectGone(prisma: any, input: { projectId: string; program: unknown; objectId: unknown }) {
  const program = programOf(input.program);
  const objectId = text(input.objectId, 200);
  const changed = await prisma.docObjectBinding.updateMany({ where: { projectId: input.projectId, program, objectId, objectGoneAt: null }, data: { objectGoneAt: new Date() } });
  return { marked: changed.count };
}
