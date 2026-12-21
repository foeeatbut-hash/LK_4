import { AppError } from './context.js';

/**
 * «Один тег — одно изделие» внутри транзакции записи связи (E12).
 *
 * Раньше занятость тега читалась до транзакции, а связь ставилась после: два
 * одновременных запроса привязывали один тег к двум позициям. И проект не
 * сверялся: участник двух проектов мог повесить тег проекта А на позицию проекта Б.
 *
 * Здесь всё перечитывается тем же клиентом транзакции, а версия тега растёт
 * условной записью: второй запрос в PostgreSQL ждёт блокировку строки тега и
 * после неё не находит прежнюю версию, в SQLite записи идут по очереди.
 */
export async function assertTagBindable(db: any, tagId: string, componentId: string): Promise<{ tag: any }> {
  const tag = await db.tag.findUnique({
    where: { id: tagId },
    include: { componentElements: { select: { id: true, name: true, itemCode: true } } },
  });
  if (!tag) throw new AppError(404, 'Тег не найден');
  const comp = await db.componentElement.findUnique({
    where: { id: componentId },
    select: { id: true, monoblock: { select: { system: { select: { projectId: true } } } } },
  });
  if (!comp) throw new AppError(404, 'Позиция не найдена');
  const compProject = comp.monoblock?.system?.projectId || '';
  if (compProject && tag.projectId !== compProject) {
    throw new AppError(409, `Тег «${tag.identifier}» из другого проекта: привязать его можно только к оборудованию своего проекта.`);
  }
  const takenBy = (tag.componentElements || []).find((c: any) => c.id !== componentId);
  if (takenBy) {
    throw new AppError(409, `Тег «${tag.identifier}» уже привязан к «${takenBy.name || takenBy.itemCode}». Один тег — одно изделие: сначала отвяжите его там.`);
  }
  if ((tag.componentElements || []).some((c: any) => c.id === componentId)) return { tag };
  const bumped = await db.tag.updateMany({ where: { id: tag.id, version: tag.version }, data: { version: { increment: 1 } } });
  if (bumped.count !== 1) throw new AppError(409, `Тег «${tag.identifier}» только что изменили или привязали. Обновите окно и повторите.`);
  return { tag };
}
