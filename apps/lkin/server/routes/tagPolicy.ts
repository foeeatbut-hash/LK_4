/**
 * Правила письма тега для ввоза из бланков и ведомостей: только чтение. Сами теги ставит программа «Теги».
 *
 * Правило одно на всю программу и лежит в общем модуле
 * (`equipment/tagPolicy.ts`). Здесь только чтение — иначе у
 * сервера завелась бы вторая реализация тех же правил, и окно принимало бы
 * тег, который сервер отвергает.
 *
 * Хранение — отдельной таблицей, а не полем проекта: у политики своя версия,
 * и план импорта её запоминает. Поле в `Project` пришлось бы добавлять во все
 * три схемы Prisma ради двух значений, а версию всё равно хранить отдельно.
 */

import { getPrisma, onDatabaseSwapped } from '../context.js';
import { ensureTables, type TableSpec } from '../ddl.js';
import { DEFAULT_TAG_POLICY, tagPolicyOf, type TagPolicy } from '../../equipment/tagPolicy.js';

export const TABLES: TableSpec[] = [{
  table: 'ProjectTagPolicy',
  cols: [
    { name: 'id', kind: 'text', pk: true, indexed: true },
    { name: 'projectId', kind: 'text', notNull: true, def: '', indexed: true },
    { name: 'policyJson', kind: 'longtext', def: '{}' },
    { name: 'version', kind: 'int', notNull: true, def: 1 },
    { name: 'updatedById', kind: 'text', indexed: true },
    { name: 'updatedAt', kind: 'time', notNull: true, def: 'now' },
  ],
  // Одна политика на проект: вторая означала бы, что часть импорта живёт по
  // одним правилам, а часть по другим
  indexes: [{ name: 'ProjectTagPolicy_project_key', cols: ['projectId'], unique: true }],
}];

let ready = false;
onDatabaseSwapped(() => { ready = false; });

async function ensure(): Promise<void> {
  if (ready) return;
  const why = await ensureTables(getPrisma(), TABLES, (m) => console.error('[Теги]', m));
  if (why) throw new Error(why);
  ready = true;
}

/**
 * Политика проекта. Нет записи — значит запрет кириллицы и пустые приставки:
 * умолчание здесь запрет, а не «как-нибудь разберёмся».
 */
export async function policyOfProject(projectId: string): Promise<TagPolicy> {
  if (!projectId) return { ...DEFAULT_TAG_POLICY };
  try {
    await ensure();
    const row = await getPrisma().projectTagPolicy.findFirst({ where: { projectId } });
    if (!row) return { ...DEFAULT_TAG_POLICY };
    return { ...tagPolicyOf(row.policyJson), version: Number(row.version) || 1 };
  } catch (_) {
    // Таблицы ещё нет или база недоступна — работаем по умолчанию, а не падаем
    return { ...DEFAULT_TAG_POLICY };
  }
}

/**
 * Правило для ввоза: то же, что у проекта, плюс код проекта приставкой.
 *
 * Код проекта заводят в его параметрах («3700»), а приставки политики — в
 * отдельном экране, до которого доходят не все. Владелец описал правило так:
 * «тег начинается с кода проекта» — значит, код и есть приставка, пока
 * человек не задал других. В сохранённую политику это НЕ пишется: экран
 * правил показывает то, что задано руками, а не то, что подставлено.
 */
export async function importPolicyOfProject(projectId: string): Promise<TagPolicy> {
  const policy = await policyOfProject(projectId);
  if (policy.prefixes.length || !projectId) return policy;
  try {
    const project = await getPrisma().project.findUnique({ where: { id: projectId }, select: { code: true } });
    const code = String(project?.code || '').trim();
    return code ? { ...policy, prefixes: [code] } : policy;
  } catch (_) {
    return policy;
  }
}
