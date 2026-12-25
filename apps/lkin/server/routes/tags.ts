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

/** Сколько тегов разрешено изменить одним массовым запросом */
const BULK_TAG_LIMIT = 2000;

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
}
