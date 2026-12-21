import type { Express, Request, Response } from 'express';
import { getPrisma, sendError } from '../context.js';

// Инженерный блокнот: заметки сотрудника (заголовок, текст Markdown, цвет,
// группа, опциональная привязка к оборудованию).
//
// Блокнот личный. Раньше заметки лежали общей кучей: любой сотрудник видел
// и правил чужие черновики, а «Мои заметки» на главном экране показывали
// записи соседа. Теперь у заметки есть владелец, а поделиться ею можно
// осознанно — на просмотр или на совместную правку.
//
// Заметки, созданные до этого разделения, остались без владельца. Их не
// прячем и не раздаём никому в собственность: они видны всем как «общие»,
// и любой может забрать такую заметку себе — данные важнее аккуратности.

type Access = 'owner' | 'edit' | 'read' | 'legacy' | 'none';

async function accessTo(noteId: string, userId: string): Promise<{ note: any; access: Access }> {
  const prisma = getPrisma();
  const note = await prisma.userNote.findUnique({ where: { id: noteId } });
  if (!note) return { note: null, access: 'none' };
  if (!note.ownerId) return { note, access: 'legacy' };
  if (note.ownerId === userId) return { note, access: 'owner' };
  const share = await prisma.noteShare.findFirst({ where: { noteId, userId } }).catch(() => null);
  if (share) return { note, access: share.canEdit ? 'edit' : 'read' };
  return { note, access: 'none' };
}

const canWrite = (a: Access) => a === 'owner' || a === 'edit' || a === 'legacy';

/**
 * Чужая личная заметка — «не найдена», как в остальной программе: ответ «это
 * личная заметка другого сотрудника» подтверждал, что заметка с таким номером
 * есть (C18).
 */
const NOT_FOUND = 'Заметка не найдена';

/** Пределы полей: заметка с картинками внутри текста бывает большой, но не безмерной */
export const NOTE_LIMITS = { title: 300, content: 10_000_000, color: 200, equipmentId: 200, groupName: 200 } as const;
/** Скольким сотрудникам можно открыть одну заметку */
export const NOTE_SHARES_MAX = 200;

/**
 * Поля заметки из тела запроса: только строки (equipmentId и groupName — ещё
 * null) и не длиннее предела. Нет поля — undefined, его не трогаем. Раньше PATCH
 * писал в базу что пришло: число, объект или текст до предела тела запроса (C18).
 */
export function noteFields(body: any): { ok: true; data: Record<string, string | null | undefined> } | { ok: false; error: string } {
  const data: Record<string, string | null | undefined> = {};
  for (const key of Object.keys(NOTE_LIMITS) as (keyof typeof NOTE_LIMITS)[]) {
    const v = body?.[key];
    if (v === undefined) continue;
    const nullable = key === 'equipmentId' || key === 'groupName';
    if (v === null && nullable) { data[key] = null; continue; }
    if (typeof v !== 'string') return { ok: false, error: `Поле «${key}» должно быть текстом` };
    if (v.length > NOTE_LIMITS[key]) return { ok: false, error: `Поле «${key}» длиннее ${NOTE_LIMITS[key]} знаков` };
    data[key] = v;
  }
  return { ok: true, data };
}

export function registerNoteRoutes(app: Express): void {
  // Список: свои, открытые мне и старые общие (свежие сверху)
  app.get('/api/notes', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.json({ notes: [] });

      const shares = await prisma.noteShare.findMany({ where: { userId: me.id } }).catch(() => [] as any[]);
      const sharedIds = (shares as any[]).map((s) => s.noteId);
      const notes = await prisma.userNote.findMany({
        where: { OR: [{ ownerId: me.id }, { ownerId: null }, { id: { in: sharedIds } }] },
        orderBy: { updatedAt: 'desc' },
      });

      // Кто ещё видит мои заметки — показываем прямо в списке, чтобы человек
      // не гадал, приватная запись или уже открыта половине отдела.
      const mine = (notes as any[]).filter((n) => n.ownerId === me.id).map((n) => n.id);
      const outgoing = mine.length
        ? await prisma.noteShare.findMany({ where: { noteId: { in: mine } } }).catch(() => [] as any[])
        : [];
      const sharedWith: Record<string, { userId: string; canEdit: boolean }[]> = {};
      for (const s of outgoing as any[]) {
        (sharedWith[s.noteId] = sharedWith[s.noteId] || []).push({ userId: s.userId, canEdit: s.canEdit });
      }
      const byId: Record<string, any> = {};
      for (const s of shares as any[]) byId[s.noteId] = s;

      res.json({
        notes: (notes as any[]).map((n) => ({
          ...n,
          mine: n.ownerId === me.id,
          legacy: !n.ownerId,
          canEdit: !n.ownerId || n.ownerId === me.id || !!byId[n.id]?.canEdit,
          sharedWith: sharedWith[n.id] || [],
        })),
      });
    } catch (err: any) { sendError(res, err); }
  });

  // Одна заметка
  app.get('/api/notes/:id', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note || access === 'none') return res.status(404).json({ error: NOT_FOUND });
      res.json({ note: { ...note, mine: access === 'owner', legacy: access === 'legacy', canEdit: canWrite(access) } });
    } catch (err: any) { sendError(res, err); }
  });

  // Создание — всегда своя
  app.post('/api/notes', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      const fields = noteFields(req.body);
      if ('error' in fields) return res.status(400).json({ error: fields.error });
      const { title, content, color, equipmentId, groupName } = fields.data;
      const note = await getPrisma().userNote.create({
        data: {
          // Заголовок из одних пробелов ничем не лучше пустого: в списке
          // заметка выглядела безымянной строкой, найти её было нечем
          title: String(title ?? '').trim() || 'Новая заметка',
          content: content || '',
          // Цвет по умолчанию — первый из набора в разделе «Блокнот». Раньше
          // здесь стоял yellow, которого в наборе нет: у такой заметки не
          // загорался кружок цвета в списке и ни один образец в выборе не
          // отмечался выбранным.
          color: color || 'bg-amber-50 dark:bg-amber-950/20 border-amber-200',
          equipmentId: equipmentId || null,
          groupName: groupName || null,
          ownerId: me?.id || null,
        },
      });
      res.json({ note: { ...note, mine: true, legacy: false, canEdit: true, sharedWith: [] } });
    } catch (err: any) { sendError(res, err); }
  });

  // Правка: владелец, тот, кому открыли на правку, и старые общие
  app.patch('/api/notes/:id', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note || access === 'none') return res.status(404).json({ error: NOT_FOUND });
      if (!canWrite(access)) {
        return res.status(403).json({ error: 'Заметка открыта вам только для чтения' });
      }
      const fields = noteFields(req.body);
      if ('error' in fields) return res.status(400).json({ error: fields.error });
      const { title, content, color, equipmentId, groupName } = fields.data;
      const updated = await getPrisma().userNote.update({
        where: { id: req.params.id },
        data: {
          title, content, color, equipmentId,
          // undefined — поле не меняем; пустая строка/null — убираем из группы
          groupName: groupName === undefined ? undefined : (groupName || null),
        },
      });
      res.json({ note: updated });
    } catch (err: any) { sendError(res, err); }
  });

  // Забрать старую общую заметку себе
  app.post('/api/notes/:id/claim', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note || access === 'none') return res.status(404).json({ error: NOT_FOUND });
      if (access !== 'legacy') return res.status(400).json({ error: 'У этой заметки уже есть владелец' });
      const updated = await getPrisma().userNote.update({ where: { id: note.id }, data: { ownerId: me.id } });
      res.json({ note: updated });
    } catch (err: any) { sendError(res, err); }
  });

  // С кем поделено
  app.get('/api/notes/:id/shares', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note || access === 'none') return res.status(404).json({ error: NOT_FOUND });
      const shares = await getPrisma().noteShare.findMany({ where: { noteId: note.id } });
      res.json({ shares });
    } catch (err: any) { sendError(res, err); }
  });

  // Поделиться: заменяем список целиком — так проще и понятнее, чем
  // добавлять и убирать по одному
  app.put('/api/notes/:id/shares', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note || access === 'none') return res.status(404).json({ error: NOT_FOUND });
      if (access !== 'owner') return res.status(403).json({ error: 'Делиться заметкой может только её владелец' });

      if (req.body?.shares !== undefined && !Array.isArray(req.body.shares)) return res.status(400).json({ error: 'Список «поделиться» должен быть списком' });
      const incoming: any[] = Array.isArray(req.body?.shares) ? req.body.shares : [];
      if (incoming.length > NOTE_SHARES_MAX) return res.status(400).json({ error: `Заметку можно открыть не больше чем ${NOTE_SHARES_MAX} сотрудникам` });
      // Получатели проверяются до записи: раньше несуществующий сотрудник молча
      // пропадал, а сбой посередине оставлял заметку без части доступов (C18)
      const wanted = new Map<string, boolean>();
      for (const s of incoming) {
        if (!s || typeof s.userId !== 'string' || !s.userId) return res.status(400).json({ error: 'У каждого получателя должен быть сотрудник' });
        if (s.userId === me.id) continue;   // с собой делиться незачем
        wanted.set(s.userId, (wanted.get(s.userId) || false) || s.canEdit === true);
      }
      const ids = [...wanted.keys()];
      const found = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } }) : [];
      const known = new Set((found as any[]).map((u) => u.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length) return res.status(400).json({ error: 'Среди получателей есть сотрудник, которого нет', missing });
      // Замена списка одной транзакцией: либо новый список целиком, либо прежний
      await prisma.$transaction([
        prisma.noteShare.deleteMany({ where: { noteId: note.id } }),
        ...ids.map((userId) => prisma.noteShare.create({ data: { noteId: note.id, userId, canEdit: wanted.get(userId)! } })),
      ]);
      const shares = await prisma.noteShare.findMany({ where: { noteId: note.id } });
      res.json({ success: true, shares });
    } catch (err: any) { sendError(res, err); }
  });

  // Удаление — только владелец (и старые общие)
  app.delete('/api/notes/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const { note, access } = await accessTo(req.params.id, String(me?.id || ''));
      if (!note) return res.status(404).json({ error: 'Заметка не найдена' });
      if (access !== 'owner' && access !== 'legacy') {
        // Тому, с кем поделились, удаление не даём: пропажа чужой записи
        // выглядит как потеря данных. Он может только убрать её у себя.
        if (access === 'read' || access === 'edit') {
          await prisma.noteShare.deleteMany({ where: { noteId: note.id, userId: me.id } });
          return res.json({ success: true, removedShare: true });
        }
        return res.status(404).json({ error: NOT_FOUND });
      }
      await prisma.noteShare.deleteMany({ where: { noteId: note.id } }).catch(() => {});
      await prisma.userNote.delete({ where: { id: note.id } });
      res.json({ success: true });
    } catch (err: any) { sendError(res, err); }
  });
}
