import { className, letterOf } from '../../shared/tags/classes.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { refuseWithoutEquipment } from '../equipmentPermission.js';
import type { Express, Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { enrichEquipment } from '../equipmentCatalog.js';
import { AppError, broadcast, getPrisma } from '../context.js';
import { assertTagBindable } from '../tagBinding.js';
import { detachXmlSourcesInTransaction, type DetachedSource } from '../equipmentSourceDetach.js';
import { nextProjectId } from '../entityIds.js';
import { emitEntitiesChanged, emitEntityChanged } from '../entityChanged.js';
import { canSeeProject, hiddenProjectsOf } from './members.js';
import { keepVersion } from '../versionBump.js';
import { expectedVersionOf, guardedWrite, guardedDelete, sendRecordGone } from '../versionGuard.js';
import { staleElement, staleSystemDelete, badVersion } from '../equipmentStale.js';
import { sendEquipmentRefusal, systemCascade } from '../equipmentRefusal.js';
import { writeTags, metadataPatchOf, tagWriteFailure } from '../tagWrite.js';
import { TAG_SOURCE, tagChangeContext, recordChangeSets, updateSet } from '../tagHistory.js';

// Список тегов проекта для соседних программ и этапы закупки. Создаёт и меняет теги программа «Теги»
// (server/routes/projectTags.ts), здесь ещё остаются системы и привязки прежнего «Оборудования».
//
// Вынесено из server.ts. Помощники, которыми пользуется и остальной server.ts,
// передаются при подключении, а не импортируются обратно — это был бы круг.

interface TagDeps {
  /** Сокет-сервер живёт в server.ts: конфликты ревизий уходят всем окнам */
  io: SocketIOServer;
  /** Уведомление всей команде (кроме `exceptUserId`); нужно и проектам, поэтому остаётся в server.ts */
  notifyAll: (category: string, title: string, body?: string, targetRoute?: string, exceptUserId?: string) => Promise<void>;
}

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

/** Сколько тегов разрешено изменить одним массовым запросом */
const BULK_TAG_LIMIT = 2000;

export function registerTagRoutes(app: Express, deps: TagDeps): void {
  const { io, notifyAll } = deps;
  app.get('/api/projects/:projectId/tags', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    const { projectId } = req.params;
    try {
      // componentElements: лёгкая проекция для клиента — по ней Менеджмент
      // подбирает шаблон этапов (тип оборудования/категория установки), а экран
      // «Оборудование» показывает занятость тега (один тег = одно изделие)
      const include = {
        equipment: true,
        componentElements: {
          select: {
            id: true, name: true, itemCode: true, equipType: true, status: true,
            monoblock: { select: { system: { select: { id: true, name: true, category: true } } } },
          },
        },
      } as const;
      let tags;
      if (!projectId || projectId === 'null' || projectId === 'undefined' || projectId === 'default') {
        // «Все теги» без проекта раньше отдавали и закрытые проекты: скрытые от
        // человека проекты исключаем
        const me = (req as any).authUser;
        const hidden = await hiddenProjectsOf(String(me?.id || ''), isPrivilegedUser(me));
        tags = await prisma.tag.findMany({ where: { ...NOT_VOID, ...(hidden.length ? { projectId: { notIn: hidden } } : {}) }, include });
      } else {
        if (!(await mayUseProject(req, projectId))) return res.status(403).json(NO_PROJECT);
        tags = await prisma.tag.findMany({ where: { projectId, ...NOT_VOID }, include });
      }
      // Тип нужен «Менеджменту», чтобы подобрать этапы закупки
      res.json({ tags: tags.map((t: any) => (t.positionId ? { ...t, equipType: className(letterOf(t.innerCode || '')) } : t)) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Массовое обновление metadata тегов одним запросом (Менеджмент: этап для N позиций).
  // Раньше клиент слал N последовательных PUT — на больших выборках это заметно тормозило.
  // ВАЖНО: маршрут объявлен раньше '/api/tags/:id', иначе «bulk-metadata» сматчится как id.
  //
  // Как и одиночная запись, сливает присланные верхние ключи с текущими
  // (server/tagWrite.ts): раньше экран «Закупки» присылал metadata целиком, и
  // каждая смена этапа у N позиций заодно стирала чужие комментарии.
  // `source: 'Закупки'` сужает запрос до ключа procurement — остальное он не тронет.
  //
  // Каждая запись несёт `version` (updatedAt, как её видел экран). Хоть одну запись
  // изменили или удалили — 409 `VERSION_CONFLICT` с перечнем `changed: [{ id, current }]` и
  // `gone: [id]`, не записано ничего. Запись без версии не сверяется (слияние её защищает);
  // перенос карточек (x, y, _noPos) версию не сверяет никогда. Больше 2000 записей — 400:
  // молчаливый срез терял хвост пачки.
  app.put('/api/tags/bulk-metadata', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    const { updates, source } = (req.body || {}) as { updates: { id: string; metadata: unknown; version?: unknown }[]; source?: string };
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ error: 'updates[] required' });
    }
    if (updates.length > BULK_TAG_LIMIT) {
      return res.status(400).json({ error: `За один раз можно изменить не больше ${BULK_TAG_LIMIT} тегов, прислано ${updates.length}. Ничего не записано — разбейте действие на части.` });
    }
    const ids = updates.map((u) => String(u?.id ?? ''));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Каждый тег должен быть назван один раз. Ничего не записано.' });
    }
    const procurement = source === TAG_SOURCE.procurement;
    try {
      const { results } = await writeTags(prisma, updates.map(u => ({
        id: String(u.id),
        input: {
          metadata: metadataPatchOf(u.metadata),
          onlyKeys: procurement ? ['procurement'] : undefined,
          version: u.version === undefined ? undefined : (u.version === null ? null : String(u.version)),
        },
      })), {
        // Раскладка карточек сюда тоже приходит, но координаты правкой не считаются.
        // История — в транзакции записи: не записалась она, не записались и теги
        record: (tx, done) => recordChangeSets(tx, tagChangeContext(req, '', procurement ? TAG_SOURCE.procurement : TAG_SOURCE.tags),
          done.filter(r => !r.unchanged).map(r => updateSet(r.before, r.tag))).then(() => undefined),
      });
      emitEntitiesChanged('tag', results.filter(r => !r.unchanged).map(r => r.tag.id), req);
      // Новые версии — чтобы экран не держал устаревшую после собственной записи.
      // `missing` оставлен пустым для прежних клиентов: удалённый тег теперь отказ, а не пропуск
      res.json({ success: true, updated: results.length, missing: [], versions: results.map(r => ({ id: r.tag.id, updatedAt: r.tag.updatedAt })) });
    } catch (err: any) {
      const known = tagWriteFailure(err);
      if (known) return res.status(known.status).json(known.body);
      res.status(500).json({ error: err.message });
    }
  });

  // Старый импорт `POST /api/projects/:projectId/excel/parse-and-import` удалён (E3):
  // окно его не вызывало, а сам он писал реестр без права «Импорт из бланков»
  // и в обход защит нового импорта (план с токеном, сверка версий). Импорт
  // идёт через /api/equipment/import-… и /api/equipment/source-import/….

  // Fetch systems with nested structure for project
  app.get('/api/projects/:projectId/systems', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    let { projectId } = req.params;
    try {
      if (!projectId || projectId === 'null' || projectId === 'undefined' || projectId === 'default') {
        let firstProject = await prisma.project.findFirst();
        if (!firstProject) {
          firstProject = await prisma.project.create({ data: { id: await nextProjectId(prisma), name: 'Общий Проект' } });
        }
        projectId = firstProject.id;
      }
      if (!(await mayUseProject(req, projectId))) return res.status(403).json(NO_PROJECT);
      // Снятые позиции (`REMOVED`) отдаются только тому, кто просит: у остальных
      // потребителей установка — это действующее оборудование. Дерево
      // «Оборудования» просит их за переключателем «показать снятые»
      const withRemoved = req.query.removed === '1';
      const systems = await prisma.equipmentSystem.findMany({
        where: { projectId },
        include: {
          monoblocks: {
            include: {
              components: {
                ...(withRemoved ? {} : { where: { status: { not: 'REMOVED' } } }),
                include: {
                  tags: true
                }
              }
            }
          }
        }
      });
      await enrichEquipment(systems);
      res.json({ systems });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Delete an entire equipment system ("установка")
  app.delete('/api/systems/:id', async (req: Request, res: Response) => {
    // Вторая защита (E1/E2): правило таблицы прав на этот метод было не у всех путей оборудования
    if (await refuseWithoutEquipment(req, res, 'equipment.manage')) return;
    const prisma = getPrisma();
    const { id } = req.params;
    try {
      // Версия установки, которую клиент видел: в строке запроса, у DELETE тела нет
      const expectedVersion = expectedVersionOf(req.query.expectedVersion);
      if (expectedVersion === null) return badVersion(res);
      // Что уйдёт вместе с установкой, узнаём до удаления: после него теги уже
      // свободны, но открытые окна об этом не знают, пока не придёт событие.
      let found: any = null;
      const elementIds: string[] = [];
      const freedTags = new Map<string, string>();
      let detached: DetachedSource[] = [];
      const gone = await guardedDelete(prisma, {
        model: 'equipmentSystem', id, expectedVersion, staleMessage: staleSystemDelete,
        // Установка, её блоки и позиции не должны быть открыты у коллеги
        openCheck: { userId: String((req as any).authUser?.id || ''), cascade: systemCascade },
        // Всё внутри установки снимается в той же транзакции, что и она сама, и по
        // прочитанному в ней: опоздавший с устаревшей версией не снесёт то, что успели поправить
        before: async (db: any) => {
          found = await db.equipmentSystem.findUnique({
            where: { id },
            select: { id: true, name: true, projectId: true, monoblocks: { select: { id: true, components: { select: { id: true, tags: { select: { id: true, identifier: true } } } } } } },
          });
          for (const mono of found.monoblocks || []) for (const component of mono.components || []) {
            elementIds.push(component.id);
            for (const tag of component.tags || []) freedTags.set(tag.id, tag.identifier);
          }
          // Каскада на уровне базы может не быть: в локальной SQLite таблицы заведены
          // без внешних ключей, и прежнее удаление оставляло позиции сиротами — они
          // не показывались в разделе, но продолжали держать свои теги «занятыми».
          // Поэтому всё внутри снимаем явно, как при удалении одной позиции.
          // Привязка XML (и её запись в журнале привязок) не должна пережить
          // установку: иначе повторная загрузка того же XML упирается в 409
          detached = await detachXmlSourcesInTransaction(db, found.projectId, { systemIds: [id], elementIds });
          for (const mono of found.monoblocks || []) for (const component of mono.components || []) {
            if (component.tags?.length) {
              await db.componentElement.update({
                where: { id: component.id },
                data: { tags: { disconnect: component.tags.map((t: any) => ({ id: t.id })) } },
              });
            }
          }
          const monoIds = (found.monoblocks || []).map((m: any) => m.id);
          if (monoIds.length) await db.componentElement.deleteMany({ where: { monoblockId: { in: monoIds } } });
          await db.monoblock.deleteMany({ where: { systemId: id } });
        },
      });
      if (!gone) return res.json({ success: true, alreadyGone: true });
      emitEntitiesChanged('tag', freedTags.keys(), req);
      emitEntitiesChanged('element', elementIds, req);
      for (const source of detached) broadcast('entity:changed', { kind: 'equipment-source', id: source.sourceId, projectId: found.projectId, at: Date.now() });
      // Как и при удалении одной позиции: убранное оборудование должно быть видно в журнале
      try {
        const me = (req as any).authUser;
        await prisma.systemChangeLog.create({
          data: {
            userName: me?.name || 'Неизвестно',
            userSymbol: me?.symbol || '',
            description: `Удалена установка «${found.name}»: позиций ${elementIds.length}`
              + (freedTags.size ? `; освобождены теги: ${[...freedTags.values()].join(', ')}` : ''),
            targetRoute: '/equipment',
          },
        });
      } catch (_) { /* журнал не обязан существовать, удаление уже состоялось */ }
      res.json({ success: true, freedTags: [...freedTags.values()], detachedSources: detached });
    } catch (error: any) {
      // Отказы защиты записи — своими ответами; прочее — 500, как было у этого маршрута
      if (await sendEquipmentRefusal(res, error)) return;
      res.status(500).json({ error: error.message });
    }
  });

  // Bind a tag to a ComponentElement
  app.post('/api/components/:componentId/tags/:tagId', async (req: Request, res: Response) => {
    // Вторая защита (E1/E2): правило таблицы прав на этот метод было не у всех путей оборудования
    if (await refuseWithoutEquipment(req, res, 'equipment.manage')) return;
    const prisma = getPrisma();
    const { componentId, tagId } = req.params;
    try {
      // Один тег — одно изделие: тег, уже привязанный к другому элементу,
      // повторно привязать нельзя (иначе одно обозначение висело бы на двух узлах).
      // E12: занятость и проект тега проверяются внутри транзакции записи связи (assertTagBindable)
      const existing = await prisma.tag.findUnique({ where: { id: tagId }, select: { id: true } });
      if (!existing) return res.status(404).json({ error: 'Тег не найден' });
      const expectedVersion = expectedVersionOf(req.body?.expectedVersion);
      if (expectedVersion === null) return badVersion(res);
      // Версию растит запись под сверкой; связь `updateMany` не умеет и ставится следом
      // в той же транзакции, уже без второго роста версии
      const done = await guardedWrite(prisma, {
        model: 'componentElement', id: componentId, expectedVersion, staleMessage: staleElement, goneNoun: 'position',
        build: () => ({ data: {} }),
        after: async (db: any) => {
          await assertTagBindable(db, tagId, componentId);
          await db.componentElement.update({ where: { id: componentId }, data: keepVersion({ tags: { connect: { id: tagId } } }) });
        },
      });
      if (!done) return sendRecordGone(res, 'position');
      const component = await prisma.componentElement.findUnique({ where: { id: componentId }, include: { tags: true } });
      emitEntityChanged('element', componentId, req);
      emitEntityChanged('tag', tagId, req);
      res.json({ component });
    } catch (error: any) {
      if (await sendEquipmentRefusal(res, error)) return;
      if (error instanceof AppError) return res.status(error.status).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  // Unbind a tag from a ComponentElement
  app.delete('/api/components/:componentId/tags/:tagId', async (req: Request, res: Response) => {
    // Вторая защита (E1/E2): правило таблицы прав на этот метод было не у всех путей оборудования
    if (await refuseWithoutEquipment(req, res, 'equipment.manage')) return;
    const prisma = getPrisma();
    const { componentId, tagId } = req.params;
    try {
      const expectedVersion = expectedVersionOf(req.query.expectedVersion);
      if (expectedVersion === null) return badVersion(res);
      const done = await guardedWrite(prisma, {
        model: 'componentElement', id: componentId, expectedVersion, staleMessage: staleElement, goneNoun: 'position',
        build: () => ({ data: {} }),
        after: async (db: any) => {
          await db.componentElement.update({ where: { id: componentId }, data: keepVersion({ tags: { disconnect: { id: tagId } } }) });
        },
      });
      if (!done) return sendRecordGone(res, 'position');
      const component = await prisma.componentElement.findUnique({ where: { id: componentId }, include: { tags: true } });
      emitEntityChanged('element', componentId, req);
      emitEntityChanged('tag', tagId, req);
      res.json({ component });
    } catch (error: any) {
      if (await sendEquipmentRefusal(res, error)) return;
      res.status(500).json({ error: error.message });
    }
  });

  // GET component element history logs
  app.get('/api/components/:componentId/history', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    const { componentId } = req.params;
    try {
      const history = await prisma.equipmentHistory.findMany({
        where: { elementId: componentId },
        orderBy: { changedAt: 'desc' }
      });
      res.json({ history });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST to resolve a conflict manually
  app.post('/api/components/:componentId/resolve-conflict', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    const { componentId } = req.params;
    try {
      const expectedVersion = expectedVersionOf(req.body?.expectedVersion);
      if (expectedVersion === null) return badVersion(res);
      // Нет позиции — 404, а не P2025 и 500; рост версии — на записи под сверкой
      const done = await guardedWrite(prisma, {
        model: 'componentElement', id: componentId, expectedVersion, staleMessage: staleElement, goneNoun: 'position',
        build: () => ({ data: { hasConflict: false, conflictType: null } }),
      });
      if (!done) return sendRecordGone(res, 'position');
      const component = await prisma.componentElement.findUnique({ where: { id: componentId }, include: { tags: true } });
      res.json({ component });
    } catch (error: any) {
      if (await sendEquipmentRefusal(res, error)) return;
      res.status(500).json({ error: error.message });
    }
  });

}
