import { className, letterOf } from '../../shared/tags/classes.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import type { Express, Request, Response } from 'express';
import { placeTags, readElements } from '../equipment/tree.js';
import { getPrisma } from '../context.js';
import { emitEntitiesChanged } from '../entityChanged.js';
import { canSeeProject, hiddenProjectsOf } from './members.js';
import { writeTags, metadataPatchOf, tagWriteFailure } from '../tagWrite.js';
import { TAG_SOURCE, tagChangeContext, recordChangeSets, updateSet } from '../tagHistory.js';

// Список тегов проекта для соседних программ и этапы закупки. Создаёт и меняет теги программа «Теги»
// (server/routes/projectTags.ts).

// Проект «по умолчанию» (адрес без названного проекта) общий страж по адресу не
// видит: он проверяет только названные проекты. Разрешённое имя проверяем здесь,
// после того как оно определилось, — иначе посторонний получал данные закрытого
// первого проекта.
async function mayUseProject(req: Request, projectId: string): Promise<boolean> {
  const me = (req as any).authUser;
  return canSeeProject(String(me?.id || ''), projectId, isPrivilegedUser(me));
}
const NO_PROJECT = { error: 'Нет доступа к проекту. Попросите добавить вас в состав.' };

/** Снятый тег держит только свой номер: соседним программам его не показывают */
const NOT_VOID = { OR: [{ tagStatus: null }, { tagStatus: { not: 'void' } }] };

export function registerTagRoutes(app: Express): void {
  app.get('/api/projects/:projectId/tags', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    const { projectId } = req.params;
    try {
      let tags;
      if (!projectId || projectId === 'null' || projectId === 'undefined' || projectId === 'default') {
        // «Все теги» без проекта раньше отдавали и закрытые проекты: скрытые от
        // человека проекты исключаем
        const me = (req as any).authUser;
        const hidden = await hiddenProjectsOf(String(me?.id || ''), isPrivilegedUser(me));
        tags = await prisma.tag.findMany({ where: { ...NOT_VOID, ...(hidden.length ? { projectId: { notIn: hidden } } : {}) }, include: { equipment: true } });
      } else {
        if (!(await mayUseProject(req, projectId))) return res.status(403).json(NO_PROJECT);
        // Где стоит тег: по типу и установке Менеджмент подбирает этапы закупки, карточка тега показывает место
        const at = placeTags(await prisma.tag.findMany({ where: { projectId, ...NOT_VOID }, include: { equipment: true } }), await readElements(prisma, projectId));
        tags = at.map((t) => ({ ...t, componentElements: t.componentElements.map(({ id, name, itemCode, equipType, status, monoblock: { system } }) => ({ id, name, itemCode, equipType, status, monoblock: { system: { id: system.id, name: system.name, category: system.category } } })) }));
      }
      // Тип нужен «Менеджменту», чтобы подобрать этапы закупки
      res.json({ tags: tags.map((t: any) => (t.positionId ? { ...t, equipType: className(letterOf(t.innerCode || '')) } : t)) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });
}
