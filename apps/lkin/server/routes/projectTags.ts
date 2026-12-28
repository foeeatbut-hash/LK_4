/**
 * Программа «Теги»: поле тегов проекта, действия над ними, настройки, комментарии, журнал.
 * Видимость проекта в адресе проверяет общий страж registerProjectEntityGuard, право записи — permRoutes.ts и `enforce`.
 */
import type { Express, Request, Response } from 'express';
import { AppError, broadcast, getPrisma, sendError } from '../context.js';
import { emitProjectDataChanged } from '../entityChanged.js';
import { readPositions } from '../equipment/positions.js';
import { can, type PermUser } from '../../src/lib/permissions.js';
import type { TagAction } from '../../shared/tags/actions.js';
import { ACT_NAMES } from '../../shared/tags/model.js';
import { packRow, type TagBoard, type TagLogLine, type TagReply } from '../../shared/tags/wire.js';
import { changeComments, commentsOf } from '../tags/comments.js';
import { projectLog } from '../tags/log.js';
import { readRows, rowOf } from '../tags/rows.js';
import { act, changeTags, readBook, saveSettings, type TagActor, type TagChanges } from '../tags/service.js';

export interface ProjectTagDeps { enforce: (req: Request, res: Response, feature: string) => Promise<boolean> }
const EDIT = 'tags.manage', RULES = 'tags.rules';

const strings = (v: unknown, max = 50_000): string[] => (Array.isArray(v) ? v.slice(0, max).filter((x): x is string => typeof x === 'string' && x.length < 200) : []);
const bad = (): never => { throw new AppError(400, 'Действие не прочитано. Обновите окно и повторите.'); };
function actionOf(b: any): TagAction {
  const id = typeof b?.id === 'string' ? b.id : '';
  switch (b?.kind) {
    case 'approve': case 'draft': case 'issue': return { kind: b.kind, ids: strings(b.ids), drafts: b.drafts === true };
    case 'answer': return id && ['keep', 'void', 'other'].includes(b.answer) ? { kind: 'answer', id, answer: b.answer } : bad();
    case 'rename': return id && Number.isInteger(b.number) ? { kind: 'rename', id, number: b.number } : bad();
    case 'renumber': return { kind: 'renumber', units: strings(b.units, 5000) };
    case 'mark': return Object.hasOwn(ACT_NAMES, String(b.act)) ? { kind: 'mark', ids: strings(b.ids), act: b.act } : bad();
    case 'undo': return { kind: 'undo' };
    case 'match': return { kind: 'match', pairs: (Array.isArray(b.pairs) ? b.pairs : []).slice(0, 5000).map((p: any) => (typeof p?.id === 'string' && typeof p?.tag === 'string' ? { id: p.id, tag: p.tag.trim().slice(0, 120) } : bad())) };
    default: return bad();
  }
}

export function registerProjectTagRoutes(app: Express, deps: ProjectTagDeps): void {
  const base = '/api/projects/:projectId/tag-board';
  const user = (req: Request) => (req as any).authUser as (PermUser & { id: string; name?: string; symbol?: string }) | undefined;
  const actor = (req: Request): TagActor => ({ id: user(req)?.id ? String(user(req)!.id) : null });
  const route = (work: (req: Request, res: Response, projectId: string) => Promise<unknown>, need?: string) => async (req: Request, res: Response) => {
    try { if (!need || await deps.enforce(req, res, need)) await work(req, res, req.params.projectId); } catch (e) { sendError(res, e); }
  };
  /** Свои окна узнают о записи по событию; окно, которое её сделало, узнаёт своё действие по номеру */
  const announce = (req: Request, projectId: string) => {
    broadcast('tags:changed', { projectId, by: String(req.body?.op || '').slice(0, 60) });
    emitProjectDataChanged('tag', projectId, { userId: actor(req).id });
  };
  const reply = async (req: Request, res: Response, projectId: string, done: TagChanges, withSettings = false) => {
    if (done.changed.length || done.removed.length || withSettings) announce(req, projectId);
    const book = await readBook(getPrisma(), projectId);
    const body: TagReply = { changed: done.changed.map(packRow), removed: done.removed, note: done.note, undo: book.undoUnits, version: book.version, ...(withSettings ? { settings: book.settings } : {}) };
    res.json(body);
  };

  app.get(base, route(async (req, res, projectId) => {
    const db = getPrisma(), [book, rows, positions] = await Promise.all([readBook(db, projectId), readRows(db, projectId), readPositions(db, projectId)]);
    const has = new Set(rows.filter((r) => r.state !== 'void').map((r) => r.pos)), me = user(req);
    const board: TagBoard = {
      rows: rows.map(packRow), settings: book.settings, version: book.version, prefix: book.prefix, undo: book.undoUnits,
      waiting: positions.filter((p) => p.hold && !has.has(p.id)).length, canEdit: can(me, EDIT), canRules: can(me, RULES),
    };
    res.json(board);
  }));
  app.post(`${base}/action`, route(async (req, res, projectId) => reply(req, res, projectId, await act(getPrisma(), projectId, actor(req), actionOf(req.body?.action))), EDIT));
  app.put(`${base}/settings`, route(async (req, res, projectId) => reply(req, res, projectId, await saveSettings(getPrisma(), projectId, actor(req), req.body?.settings, Number(req.body?.version) || 0), true), RULES));

  app.get(`${base}/log`, route(async (req, res, projectId) => { const lines: TagLogLine[] = await projectLog(getPrisma(), projectId, 300, String(req.query.tag || '')); res.json({ lines }); }));

  const comments = async (req: Request, res: Response, projectId: string) => {
    const tag = await getPrisma().tag.findUnique({ where: { id: req.params.tagId } });
    if (!tag || tag.projectId !== projectId) throw new AppError(404, 'Этого тега уже нет');
    res.json({ comments: commentsOf(tag.metadata, String(user(req)?.id || '')), row: tag.positionId ? packRow(rowOf(tag)) : null });
  };
  const change = (what: (req: Request) => Parameters<typeof changeComments>[4]) => route(async (req, res, projectId) => {
    const me = user(req), who = { id: String(me?.id || ''), name: String(me?.name || me?.symbol || '') };
    await changeTags(getPrisma(), projectId, (tx) => changeComments(tx, projectId, req.params.tagId, who, what(req)));
    announce(req, projectId);
    await comments(req, res, projectId);
  }, EDIT);
  app.get(`${base}/tags/:tagId/comments`, route(comments));
  app.post(`${base}/tags/:tagId/comments`, change((req) => ({ add: { text: String(req.body?.text || ''), act: String(req.body?.act || '') } })));
  app.delete(`${base}/tags/:tagId/comments/:commentId`, change((req) => ({ remove: req.params.commentId })));
}
