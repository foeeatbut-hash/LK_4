import type { Express } from 'express';
import { getPrisma, withProjectScope } from './context.js';
import { canSeeProject } from './routes/members.js';
import { isAdminActor, malformedIdField, projectIdsOfRequest } from './projectAccess.js';

/** Проект определяется серверной записью, а не присланным рядом projectId. */
export type ProjectEntity = 'tag' | 'component' | 'system' | 'monoblock' | 'folder' | 'file';
export interface EntityRef { kind: ProjectEntity; id: string }
const SAFE_ID = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 200;

/** Ссылки в маршрутах и массовых операциях. Одновременно проверяется источник и цель. */
export function entityRefsOfRequest(path: string, body: any = {}, query: any = {}): EntityRef[] {
  const refs: EntityRef[] = [];
  const add = (kind: ProjectEntity, id: unknown) => { if (SAFE_ID(id)) refs.push({ kind, id }); };
  const route = path.replace(/\/+$/, '');
  const paths: [RegExp, ProjectEntity][] = [
    [/^\/api\/tags\/([^/]+)(?:\/|$)/i, 'tag'],
    [/^\/api\/folders\/([^/]+)(?:\/|$)/i, 'folder'],
    [/^\/api\/(?:office\/files|files)\/([^/]+)(?:\/|$)/i, 'file'],
  ];
  const reserved = new Set(['new', 'copy', 'chunk-size']);
  for (const [pattern, kind] of paths) {
    const m = pattern.exec(route);
    if (m && !reserved.has(m[1].toLowerCase())) add(kind, decodeURIComponent(m[1]));
  }
  // Ссылки на данные проектов также бывают в составе импорта и копирования.
  for (const source of [body, query]) {
    for (const [key, kind] of Object.entries({ tagId: 'tag', componentId: 'component', elementId: 'component', linkedElementId: 'component', parentElementId: 'component', systemId: 'system', monoblockId: 'monoblock', folderId: 'folder', targetFolderId: 'folder', fileId: 'file', sourceFileId: 'file' }) as [string, ProjectEntity][]) add(kind, source?.[key]);
  }
  if (/^\/api\/files\/copy$/i.test(route) && Array.isArray(body.ids)) for (const id of body.ids) add('file', id);
  // Архивы несут ID внутри массивов: без этого общий слой
  // проверял только выбранный проект и пропускал связанный исходный объект.
  for (const id of Array.isArray(body.fileIds) ? body.fileIds : []) add('file', id);
  for (const id of Array.isArray(body.folderIds) ? body.folderIds : []) add('folder', id);
  for (const key of ['mainTagIds', 'additionalTagIds', 'tagIds']) if (Array.isArray(body[key])) for (const id of body[key]) add('tag', id);
  if (refs.length > 10000) throw new Error('Слишком много связанных записей');
  return [...new Map(refs.map(r => [`${r.kind}:${r.id}`, r])).values()];
}

export async function projectsOfEntity(prisma: any, ref: EntityRef): Promise<string[]> {
  const where = { id: ref.id };
  let rows: any[] = [];
  switch (ref.kind) {
    case 'tag': case 'folder': {
      const row = await prisma[ref.kind].findUnique({ where, select: { projectId: true } });
      rows = row ? [row.projectId] : []; break;
    }
    case 'system': { const row = await prisma.equipmentSystem.findUnique({ where, select: { projectId: true } }); rows = row ? [row.projectId] : []; break; }
    case 'component': { const row = await prisma.componentElement.findUnique({ where, select: { monoblock: { select: { system: { select: { projectId: true } } } } } }); rows = row ? [row.monoblock.system.projectId] : []; break; }
    case 'monoblock': { const row = await prisma.monoblock.findUnique({ where, select: { system: { select: { projectId: true } } } }); rows = row ? [row.system.projectId] : []; break; }
    case 'file': { const row = await prisma.fileNode.findUnique({ where, select: { folder: { select: { projectId: true } } } }); rows = row?.folder ? [row.folder.projectId] : []; break; }
  }
  return [...new Set<string>(rows.filter((id): id is string => typeof id === 'string' && !!id))];
}

/** Ставится после аутентификации, ДО всех обработчиков, в том числе ранних Office. */
export function registerProjectEntityGuard(app: Express): void {
  app.use('/api', async (req: any, res, next) => {
    const actor = req.authUser;
    if (!actor?.id || isAdminActor(actor)) return next();
    const path = req.baseUrl + req.path;
    if (/^\/api\/projects\/[^/]+\/(?:members|access-request)\/?$/i.test(path)) return next();
    try {
      const bad = malformedIdField(req.query, req.body);
      if (bad) return res.status(400).json({ error: `Поле «${bad}»: ожидается номер, а не список.` });
      const projectIds = new Set(projectIdsOfRequest(path, req.query, req.body));
      for (const ref of entityRefsOfRequest(path, req.body, req.query)) for (const pid of await projectsOfEntity(getPrisma(), ref)) projectIds.add(pid);
      for (const pid of projectIds) if (!(await canSeeProject(actor.id, pid, false))) return res.status(403).json({ error: 'Нет доступа к данным проекта. Попросите добавить вас в состав.' });
      // «Проект по умолчанию» выбирает уже обработчик (resolveProjectId): ему нужно знать, кто спрашивает
      withProjectScope((pid) => canSeeProject(actor.id, pid, false), () => next());
    } catch (_) { res.status(403).json({ error: 'Не удалось проверить доступ к данным проекта' }); }
  });
}
