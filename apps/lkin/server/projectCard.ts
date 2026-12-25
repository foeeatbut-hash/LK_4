/**
 * Карточка проекта: прочесть, записать, параметры администратора, кто и когда менял.
 *
 * Перечень полей и их постоянные имена — shared/projectCard.ts. Семь прежних полей лежат
 * колонками Project, остальные — строками ProjectValue. Любая запись карточки поднимает
 * Project.version через guardedWrite: проигравший гонку перечитывает всё заново, поэтому
 * строкам значений своя версия не нужна.
 *
 * Правки сверяются по полям, а не по карточке целиком: двое, что заполняют разные поля
 * одного проекта, друг другу не мешают; отказ получает только тот, кто правил то же поле.
 */
import { randomUUID } from 'node:crypto';
import { guardedWrite } from './versionGuard.js';
import { isDesignerProject, DESIGNER_PROJECT_READONLY_MESSAGE } from './portalProjects.js';
import { CODE_CHANGE_TIME, issuedCount, projectCodeChanged } from './tags/service.js';
import { personName } from './personName.js';
import { templatesUsing } from './blank/usage.js';
import {
  PERSON_PREFIX, PROJECT_CARD, PROJECT_FIELD_TYPE_TITLES, cleanProjectValue, isProjectColumn, ownCodeFrom, projectValueText,
  type ProjectCardChanges, type ProjectCardField, type ProjectFieldConflict, type ProjectFieldSpec, type ProjectFieldType,
} from '../shared/projectCard.js';

export interface CardActor { id: string | null; name: string }

/** Отказ со словами для человека; `body` уходит в ответ как есть */
export class CardRefusal extends Error {
  constructor(public status: number, public code: string, message: string, public body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'CardRefusal';
  }
}

interface OwnField extends ProjectFieldSpec { ownId: string; archived: boolean; sort: number; rev: number }

const optionsOf = (raw: string): string[] => {
  try { const list = JSON.parse(raw || '[]'); return Array.isArray(list) ? list.map(String) : []; } catch { return []; }
};
const ownSpec = (d: any): OwnField => ({
  section: 'own', code: d.code, title: d.title, type: d.type as ProjectFieldType, unit: d.unit || undefined,
  options: optionsOf(d.options), ownId: d.id, archived: !!d.archivedAt, sort: d.sort, rev: d.rev,
});

/** Параметры, которые администратор завёл в этом проекте; убранные тоже, с отметкой */
export async function projectParams(db: any, projectId: string): Promise<OwnField[]> {
  const rows = await db.projectParam.findMany({ where: { projectId }, orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(ownSpec);
}

/** Все поля этого проекта: готовые и его собственные параметры */
export async function projectFieldSpecs(db: any, projectId: string): Promise<Array<ProjectFieldSpec & Partial<OwnField>>> {
  return [...PROJECT_CARD, ...await projectParams(db, projectId)];
}

/** Имена сотрудников, на которых ссылаются значения */
async function peopleOf(db: any, values: Iterable<string>): Promise<Map<string, string>> {
  const ids = [...new Set([...values].filter((v) => v.startsWith(PERSON_PREFIX)).map((v) => v.slice(PERSON_PREFIX.length)))];
  if (!ids.length) return new Map();
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, lastName: true, firstName: true, middleName: true } });
  return new Map(users.map((u: any) => [`${PERSON_PREFIX}${u.id}`, personName(u)]));
}

const textOf = (spec: Pick<ProjectFieldSpec, 'code' | 'type'>, value: string, people: Map<string, string>): string =>
  spec.type === 'person' && value.startsWith(PERSON_PREFIX) ? people.get(value) ?? 'Сотрудник удалён' : projectValueText(spec, value);

async function storedValues(db: any, projectId: string): Promise<Map<string, string>> {
  const rows = await db.projectValue.findMany({ where: { projectId }, select: { code: true, value: true } });
  return new Map(rows.map((r: any) => [r.code, String(r.value ?? '')]));
}
const valueOf = (project: any, stored: Map<string, string>, code: string): string =>
  isProjectColumn(code) ? String(project[code] ?? '') : stored.get(code) ?? '';

/** Карточка со значениями. Убранный параметр отдаётся, пока в нём что-то записано: документы на него ссылаются */
export async function projectCard(db: any, projectId: string): Promise<{ project: any; fields: ProjectCardField[] } | null> {
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project || project.system) return null;
  const [specs, stored, changes] = await Promise.all([
    projectFieldSpecs(db, projectId),
    storedValues(db, projectId),
    db.projectFieldChange.findMany({ where: { projectId }, orderBy: { at: 'desc' }, distinct: ['code'], select: { code: true, userName: true, at: true } }),
  ]);
  const last = new Map<string, any>(changes.map((c: any) => [c.code, c]));
  const people = await peopleOf(db, stored.values());
  const fields = specs.flatMap((spec): ProjectCardField[] => {
    const value = valueOf(project, stored, spec.code);
    if (spec.archived && !value) return [];
    const { rev: _rev, sort: _sort, ...shown } = spec;
    const change = last.get(spec.code);
    return [{
      ...shown, key: `project.${spec.code}`, value, text: textOf(spec, value, people),
      changed: change ? { by: change.userName, at: new Date(change.at).toISOString() } : null,
    }];
  });
  return { project, fields };
}

/** Готовые тексты полей для документов: пустое — пустая строка, незнакомого кода в ответе нет */
export async function projectTexts(db: any, projectId: string): Promise<{ texts: Map<string, string>; units: Map<string, string> } | null> {
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  const [specs, stored] = await Promise.all([projectFieldSpecs(db, projectId), storedValues(db, projectId)]);
  const people = await peopleOf(db, stored.values());
  return {
    texts: new Map(specs.map((s) => [s.code, textOf(s, valueOf(project, stored, s.code), people)])),
    units: new Map(specs.filter((s) => s.type === 'number').map((s) => [s.code, s.unit || ''])),
  };
}

/** Строки «было — стало». Зовётся в той же транзакции, что и запись */
export async function recordFieldChanges(db: any, projectId: string, actor: CardActor, changes: Array<{ code: string; was: string; became: string }>): Promise<void> {
  const real = changes.filter((c) => c.was !== c.became);
  if (!real.length) return;
  await db.projectFieldChange.createMany({
    data: real.map((c) => ({ id: randomUUID(), projectId, ...c, userId: actor.id, userName: actor.name, at: new Date() })),
  });
}

/** Код проекта входит в каждый выданный тег: после первой выдачи наружу он не меняется */
export async function assertCodeMayChange(db: any, project: any, next: string): Promise<void> {
  const plain = (v: unknown) => String(v ?? '').trim().toUpperCase();
  if (plain(next) === plain(project.code)) return;
  const issued = await issuedCount(db, project.id);
  if (!issued) return;
  throw new CardRefusal(409, 'PROJECT_CODE_LOCKED',
    `Код проекта нельзя изменить: теги проекта уже выданы наружу (${issued}). Код «${project.code}» входит в каждый выданный тег, и документы у заказчика разошлись бы с LKIN.`,
    { issued });
}

/** Другой проект с тем же кодом: теги начинаются с кода и у двух проектов совпадут */
export async function projectWithCode(db: any, code: string, exceptId = ''): Promise<{ id: string; name: string } | null> {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return null;
  const all = await db.project.findMany({ where: { system: false }, select: { id: true, name: true, code: true } });
  return all.find((p: any) => p.id !== exceptId && String(p.code || '').trim().toUpperCase() === wanted) ?? null;
}

class NothingChanged extends Error {}

export async function saveProjectCard(prisma: any, input: {
  projectId: string; changes: ProjectCardChanges; actor: CardActor;
  /** Спросить о занятом коде: вернуть текст отказа или пусто */
  codeTaken?: (twin: { id: string; name: string }, code: string) => Promise<string>;
}): Promise<boolean> {
  const { projectId, changes, actor } = input;
  let plan: Array<{ code: string; was: string; became: string }> = [];
  try {
    const done = await guardedWrite(prisma, {
      model: 'project', id: projectId, goneNoun: 'project', staleMessage: () => '', transaction: 'code' in changes ? CODE_CHANGE_TIME : undefined,
      build: async (project, db) => {
        plan = [];
        if (project.system) throw new CardRefusal(400, 'PROJECT_SYSTEM', 'У служебного проекта карточки нет');
        const specs = new Map((await projectFieldSpecs(db, projectId)).map((s) => [s.code, s]));
        const stored = await storedValues(db, projectId);
        const conflicts: Array<{ spec: ProjectFieldSpec; was: string; now: string }> = [];
        for (const [code, change] of Object.entries(changes)) {
          const spec = specs.get(code);
          if (!spec || spec.archived) throw new CardRefusal(400, 'PROJECT_FIELD_UNKNOWN', `Поля «${spec?.title ?? code}» в карточке больше нет. Обновите карточку.`);
          const cleaned = cleanProjectValue(spec, change?.value);
          if ('error' in cleaned) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', cleaned.error, { field: code });
          const now = valueOf(project, stored, code);
          if (cleaned.value === now) continue;
          if (now !== String(change?.was ?? '')) { conflicts.push({ spec, was: String(change?.was ?? ''), now }); continue; }
          if (isProjectColumn(code) && isDesignerProject(project)) throw new CardRefusal(403, 'DESIGNER_PROJECT_READONLY', DESIGNER_PROJECT_READONLY_MESSAGE);
          if (spec.type === 'person' && cleaned.value.startsWith(PERSON_PREFIX) && !(await peopleOf(db, [cleaned.value])).size) {
            throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', `«${spec.title}»: такого сотрудника нет`, { field: code });
          }
          plan.push({ code, was: now, became: cleaned.value });
        }
        if (conflicts.length) throw await conflictRefusal(db, project, conflicts);
        if (!plan.length) throw new NothingChanged();
        const code = plan.find((p) => p.code === 'code');
        if (code) {
          await assertCodeMayChange(db, project, code.became);
          const twin = input.codeTaken ? await projectWithCode(db, code.became, projectId) : null;
          if (twin) throw new CardRefusal(409, 'PROJECT_CODE_TAKEN', await input.codeTaken!(twin, code.became));
        }
        return { data: Object.fromEntries(plan.filter((p) => isProjectColumn(p.code)).map((p) => [p.code, p.became])) };
      },
      after: async (db) => {
        for (const p of plan.filter((x) => !isProjectColumn(x.code))) {
          const where = { projectId, code: p.code };
          const { count } = await db.projectValue.updateMany({ where, data: { value: p.became } });
          if (!count) await db.projectValue.create({ data: { ...where, value: p.became } });
        }
        await recordFieldChanges(db, projectId, actor, plan);
        const code = plan.find((p) => p.code === 'code');
        if (code) await projectCodeChanged(db, projectId, actor, code.was, code.became);
      },
    });
    return !!done;
  } catch (e) {
    if (e instanceof NothingChanged) return true;
    throw e;
  }
}

async function conflictRefusal(db: any, project: any, found: Array<{ spec: ProjectFieldSpec; was: string; now: string }>): Promise<CardRefusal> {
  const people = await peopleOf(db, found.flatMap((c) => [c.was, c.now]));
  const conflicts: ProjectFieldConflict[] = [];
  for (const { spec, was, now } of found) {
    const last = await db.projectFieldChange.findFirst({ where: { projectId: project.id, code: spec.code }, orderBy: { at: 'desc' }, select: { userName: true } });
    conflicts.push({ code: spec.code, title: spec.title, was: textOf(spec, was, people), now: textOf(spec, now, people), by: last?.userName || '' });
  }
  const who = [...new Set(conflicts.map((c) => c.by).filter(Boolean))].join(', ');
  return new CardRefusal(409, 'PROJECT_FIELDS_CHANGED',
    `Пока вы правили карточку, ${who ? `эти поля изменил другой сотрудник (${who})` : 'эти поля изменил другой сотрудник'}. Ваши значения остались в полях: «Сохранить» запишет их поверх.`,
    { conflicts });
}

const HISTORY_LIMIT = 300;
export interface ProjectHistoryRow { id: string; code: string; title: string; was: string; became: string; by: string; at: string }

export async function projectHistory(db: any, projectId: string): Promise<ProjectHistoryRow[]> {
  const [rows, specs] = await Promise.all([
    db.projectFieldChange.findMany({ where: { projectId }, orderBy: { at: 'desc' }, take: HISTORY_LIMIT }),
    projectFieldSpecs(db, projectId),
  ]);
  const byCode = new Map(specs.map((s) => [s.code, s]));
  const people = await peopleOf(db, rows.flatMap((r: any) => [r.was, r.became]));
  return rows.map((r: any) => {
    const spec = byCode.get(r.code) ?? { code: r.code, title: r.code, type: 'text' as const };
    return { id: r.id, code: r.code, title: spec.title, was: textOf(spec, r.was, people), became: textOf(spec, r.became, people), by: r.userName, at: new Date(r.at).toISOString() };
  });
}

// ── Параметры проекта: у каждого проекта свой набор ──

/** `value` — значение в этом же проекте: `was` — что видел человек, как в карточке */
export interface ParamInput { title?: unknown; type?: unknown; unit?: unknown; options?: unknown; archived?: unknown; value?: { was: string; value: string } }

function cleanParam(input: ParamInput, type: ProjectFieldType): { title: string; unit: string; options: string[] } {
  const title = String(input.title ?? '').trim();
  if (!title) throw new CardRefusal(400, 'PROJECT_FIELD_TITLE', 'Укажите название параметра');
  if (title.length > 120) throw new CardRefusal(400, 'PROJECT_FIELD_TITLE', 'Название параметра: не больше 120 знаков');
  const options = type === 'choice' && Array.isArray(input.options)
    ? [...new Set(input.options.map((o) => String(o ?? '').trim()).filter(Boolean))] : [];
  if (type === 'choice' && !options.length) throw new CardRefusal(400, 'PROJECT_FIELD_OPTIONS', 'Впишите хотя бы один вариант выбора');
  return { title, unit: type === 'number' ? String(input.unit ?? '').trim().slice(0, 40) : '', options };
}

function assertTitleFree(params: OwnField[], title: string, exceptId: string | null = null): void {
  const same = [...PROJECT_CARD.map((f) => ({ ...f, ownId: '', archived: false })), ...params]
    .find((f) => f.ownId !== exceptId && f.title.toLowerCase() === title.toLowerCase());
  if (same) throw new CardRefusal(409, 'PROJECT_FIELD_EXISTS', same.archived ? `Параметр «${same.title}» в этом проекте уже был и сейчас убран. Верните его, и прежнее значение останется.` : `«${same.title}» уже есть в карточке проекта.`);
}

/** Плохое значение называем до записи самого параметра: иначе он остался бы без значения */
async function assertValueFits(db: any, spec: Pick<ProjectFieldSpec, 'code' | 'title' | 'type' | 'options'>, value: unknown): Promise<void> {
  const cleaned = cleanProjectValue(spec, value);
  if ('error' in cleaned) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', cleaned.error);
  if (spec.type === 'person' && cleaned.value.startsWith(PERSON_PREFIX) && !(await peopleOf(db, [cleaned.value])).size) {
    throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', `«${spec.title}»: такого сотрудника нет`);
  }
}

async function assertProject(db: any, projectId: string): Promise<void> {
  const project = await db.project.findUnique({ where: { id: projectId }, select: { system: true } });
  if (!project || project.system) throw new CardRefusal(404, 'RECORD_GONE', 'Этого проекта уже нет');
}

export async function createParam(prisma: any, projectId: string, input: ParamInput, actor: CardActor): Promise<OwnField> {
  const type = String(input.type || 'text') as ProjectFieldType;
  if (!Object.hasOwn(PROJECT_FIELD_TYPE_TITLES, type)) throw new CardRefusal(400, 'PROJECT_FIELD_TYPE', 'Такого вида параметра нет');
  const clean = cleanParam(input, type);
  await assertProject(prisma, projectId);
  if (input.value) await assertValueFits(prisma, { code: '', type, ...clean }, input.value.value);
  for (let attempt = 0; ; attempt++) {
    const params = await projectParams(prisma, projectId);
    assertTitleFree(params, clean.title);
    try {
      const made = ownSpec(await prisma.projectParam.create({ data: {
        projectId, code: ownCodeFrom(clean.title, params.map((f) => f.code)), title: clean.title, type, unit: clean.unit,
        options: JSON.stringify(clean.options), sort: params.reduce((m, f) => Math.max(m, f.sort), 0) + 1,
      } }));
      if (input.value) await saveProjectCard(prisma, { projectId, actor, changes: { [made.code]: input.value } });
      return made;
    } catch (e: any) {
      // Тот же код в эту же секунду занял другой компьютер: перечитываем и берём следующий
      if (e?.code !== 'P2002' || attempt >= 4) throw e;
    }
  }
}

/** Вид параметра не меняется: записанное значение перестало бы ему соответствовать */
export async function updateParam(prisma: any, projectId: string, id: string, rev: number, input: ParamInput, actor: CardActor): Promise<OwnField> {
  const params = await projectParams(prisma, projectId);
  const current = params.find((f) => f.ownId === id);
  if (!current) throw new CardRefusal(404, 'RECORD_GONE', 'Этого параметра в проекте уже нет');
  const clean = cleanParam({ title: current.title, unit: current.unit, options: current.options, ...input }, current.type);
  assertTitleFree(params, clean.title, id);
  if (input.value) await assertValueFits(prisma, { code: '', type: current.type, ...clean }, input.value.value);
  const archived = input.archived === undefined ? current.archived : !!input.archived;
  if (archived && !current.archived) {
    const where = await templatesUsing(prisma, projectId, current);
    if (where.length) throw new CardRefusal(409, 'PARAM_USED', `«${current.title}» стоит в шаблонах бланков: ${where.slice(0, 5).join(', ')}${where.length > 5 ? ` и ещё ${where.length - 5}` : ''}. Сначала уберите его оттуда.`);
  }
  const { count } = await prisma.projectParam.updateMany({
    where: { id, projectId, rev },
    data: { title: clean.title, unit: clean.unit, options: JSON.stringify(clean.options), rev: { increment: 1 },
      ...(archived === current.archived ? {} : { archivedAt: archived ? new Date() : null }) },
  });
  if (!count) throw new CardRefusal(409, 'PROJECT_FIELD_CHANGED', `Параметр «${current.title}» только что изменил другой сотрудник. Набранное осталось: «Сохранить» запишет его поверх.`);
  if (input.value) await saveProjectCard(prisma, { projectId, actor, changes: { [current.code]: input.value } });
  return ownSpec(await prisma.projectParam.findUnique({ where: { id } }));
}
