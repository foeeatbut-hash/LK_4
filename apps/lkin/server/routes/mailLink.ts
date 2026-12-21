import type { Express, Request, Response } from 'express';
import { htmlToMarkdown } from '../../src/lib/htmlToMarkdown.js';
import fs from 'fs';
import { getPrisma, sendError, resolveProjectId } from '../context.js';
import { canReadFile, canAccessFolder, getMainAdminId, hiddenProjectIds, personalScopeWhere } from '../fileAccess.js';
import { readableAccount, readableAccounts } from '../mail/access.js';
import { loadBody } from '../mail/sync.js';
import { attachmentOnDisk } from '../mail/attachments.js';
import { codeCandidates, fileCandidates, caseVariants } from '../mail/mentions.js';

/**
 * Письмо становится частью проекта.
 *
 * Ради этого почта и живёт внутри Flux, а не в соседнем окне браузера. Смета
 * приходит вложением — и должна лечь в папку проекта в Проводнике, а не остаться в
 * почте, откуда её потом никто не найдёт. Договорённость из переписки должна
 * оказаться в Блокноте рядом с остальными записями по проекту.
 *
 * Оба действия делают копию и ничего не удаляют: письмо остаётся письмом.
 */

const str = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);

export interface MailLinkDeps {
  userDataPath: string;
  /** Есть ли у вошедшего право (то же, что в разделе «Сотрудники»); молча */
  mayFeature?: (req: Request, feature: string) => Promise<boolean>;
}

/**
 * Проводник хранит содержимое файла строкой data: — так же, как при загрузке
 * файла человеком. Больше этого в строку класть нельзя: база раздувается, а
 * чертёж всё равно удобнее держать в почте и скачивать по требованию.
 */
const TO_EXPLORER_LIMIT = 25 * 1024 * 1024;

/** Вложение с диска, а если его там ещё нет — с почтового сервера (потоком, с пределом). */
async function attachmentBytes(deps: MailLinkDeps, att: any, msg: any, acc: any): Promise<Buffer | null> {
  const got = await attachmentOnDisk(deps.userDataPath, att, msg, acc, TO_EXPLORER_LIMIT);
  return got.ok ? fs.promises.readFile(got.file) : null;
}

/**
 * Можно ли положить вложение в эту папку (C4).
 *
 * Раньше проверялось только, что папка есть, и файл ложился куда угодно по
 * номеру: в чужую личную папку (и записывался на её владельца), на общий диск
 * без права «Общий диск», в архивный проект. Правила те же, что у выгрузки в
 * папку из Office (officeFiles.ts) и у записи в Проводнике (explorerRpc.ts).
 */
async function folderRefusal(req: Request, deps: MailLinkDeps, me: any, folderId: string): Promise<{ status: number; error: string } | null> {
  const prisma = getPrisma();
  const folder = await prisma.folder.findUnique({ where: { id: folderId }, include: { project: true } });
  // Скрытый проект и чужая личная папка — «не найдена»: ответ «чужая»
  // подтверждал бы, что такой номер есть
  if (!folder || (folder as any).deletedAt || !(await canAccessFolder(prisma, me, folderId))) {
    return { status: 404, error: 'Папка не найдена' };
  }
  if ((folder as any).scope === 'PERSONAL' && (folder as any).ownerId !== me.id) return { status: 404, error: 'Папка не найдена' };
  const project = (folder as any).project;
  if (project?.status === 'ARCHIVED') return { status: 403, error: 'Проект в архиве: класть в него новые файлы нельзя.' };
  if (project?.system && (folder as any).scope !== 'PERSONAL' && !(await may(req, deps, 'disk.write'))) {
    return { status: 403, error: 'Класть файлы на общий диск можно по праву «Общий диск». Его выдаёт администратор в разделе «Сотрудники».' };
  }
  return null;
}

const may = async (req: Request, deps: MailLinkDeps, feature: string) => (deps.mayFeature ? deps.mayFeature(req, feature) : false);

/** Письмо и его ящик с проверкой доступа. */
async function letterOf(req: Request, messageId: string) {
  const prisma = getPrisma();
  const msg = await prisma.mailMessage.findUnique({ where: { id: messageId } });
  if (!msg) return null;
  const access = await readableAccount(req, msg.accountId);
  if (!access) return null;
  return { msg, acc: access.acc };
}

/** Имя, которого ещё нет в этой папке: «смета.pdf» → «смета (2).pdf». */
async function freeName(name: string, folderId: string | null): Promise<string> {
  const prisma = getPrisma();
  const siblings = await prisma.fileNode.findMany({
    where: { folderId: folderId || null, deletedAt: null }, select: { name: true },
  });
  const taken = new Set(siblings.map((f: any) => f.name));
  if (!taken.has(name)) return name;

  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 500; i++) {
    const next = `${base} (${i})${ext}`;
    if (!taken.has(next)) return next;
  }
  return `${base} (${Date.now()})${ext}`;
}

export function registerMailLinkRoutes(app: Express, deps: MailLinkDeps): void {
  /** Вложение → в Проводник. */
  app.post('/api/mail/attachments/:id/to-explorer', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const att = await prisma.mailAttachment.findUnique({ where: { id: req.params.id } });
      if (!att) return res.status(404).json({ error: 'Вложение не найдено' });
      const letter = await letterOf(req, att.messageId);
      if (!letter) return res.status(404).json({ error: 'Вложение не найдено' });

      // Право «Загрузка файлов» здесь не спрашиваем: нужно ли оно — вопрос
      // владельцу (C6). Доступ к самой папке проверяется ниже (C4)
      const folderId = str(req.body?.folderId, 60) || null;
      if (folderId) {
        const refusal = await folderRefusal(req, deps, me, folderId);
        if (refusal) return res.status(refusal.status).json({ error: refusal.error });
      }

      if (att.size > TO_EXPLORER_LIMIT) {
        return res.status(400).json({
          error: `Вложение больше ${Math.round(TO_EXPLORER_LIMIT / 1024 / 1024)} МБ. Такие лучше скачивать из письма, а не хранить в Проводнике.`,
        });
      }

      const buf = await attachmentBytes(deps, att, letter.msg, letter.acc);
      if (!buf) return res.status(502).json({ error: 'Не удалось получить вложение с почтового сервера' });

      // Папка задаёт раздел: личная папка (только своя, проверено выше) —
      // личный файл, общая — общий
      let scope = 'SHARED';
      let ownerId: string | null = null;
      if (folderId) {
        const parent = await prisma.folder.findUnique({ where: { id: folderId } });
        if (!parent) return res.status(404).json({ error: 'Папка не найдена' });
        scope = (parent as any).scope || 'SHARED';
        ownerId = scope === 'PERSONAL' ? me.id : null;
      }

      const name = await freeName(String(att.fileName || 'файл').replace(/[\\/:*?"<>|]/g, '_'), folderId);
      const file = await prisma.fileNode.create({
        data: {
          name,
          folderId,
          filePath: `/${scope === 'PERSONAL' ? 'personal' : 'shared'}/${name}`,
          size: buf.length,
          type: 'FILE',
          department: 'Из почты',
          scope,
          ownerId,
          content: `data:${att.mimeType || 'application/octet-stream'};base64,${buf.toString('base64')}`,
          createdById: me.id,
          updatedById: me.id,
        },
      });

      // Кто и откуда положил файл — видно в Журнале
      await prisma.systemChangeLog.create({
        data: {
          userName: me.name || '', userSymbol: me.symbol || '',
          description: `Вложение «${name}» из письма «${letter.msg.subject || 'без темы'}» сохранено в Проводник`,
          targetRoute: '/explorer',
        },
      }).catch(() => null);

      res.json({ file: { id: file.id, name: file.name, folderId: file.folderId } });
    } catch (err) { sendError(res, err); }
  });

  /** Письмо → в Блокнот. */
  app.post('/api/mail/messages/:id/to-note', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const letter = await letterOf(req, req.params.id);
      if (!letter) return res.status(404).json({ error: 'Письмо не найдено' });
      const { msg, acc } = letter;

      // Тело могло ещё не скачаться — тогда берём то, что есть в списке
      const body = msg.bodyHtml || (msg.bodyText ? `<p>${escapeHtml(msg.bodyText).replace(/\n/g, '<br>')}</p>` : '')
        || `<p>${escapeHtml(msg.snippet || '')}</p>`;

      const when = new Date(msg.sentAt).toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' });
      const from = msg.fromName ? `${escapeHtml(msg.fromName)} &lt;${escapeHtml(msg.fromAddr)}&gt;` : escapeHtml(msg.fromAddr);
      // Шапка нужна, чтобы через полгода было понятно, откуда взялась запись
      const head =
        `<p><b>Из письма</b><br>От: ${from}<br>Дата: ${when}<br>Ящик: ${escapeHtml(acc.email)}</p><hr>`;

      const note = await prisma.userNote.create({
        data: {
          ownerId: me.id,
          title: (msg.subject || 'Письмо без темы').slice(0, 120),
          // Блокнот хранит Markdown (редактор Flux Office): письмо переводится
          // сразу, чтобы заметка открывалась без перевода и искалась по тексту
          content: htmlToMarkdown(head + body, { imagePolicy: 'inline-only' }),
          groupName: str(req.body?.groupName, 80) || 'Из почты',
          ...(str(req.body?.equipmentId, 60) ? { equipmentId: str(req.body?.equipmentId, 60) } : {}),
        },
      });

      res.json({ note: { id: note.id, title: note.title } });
    } catch (err) { sendError(res, err); }
  });

  /** Папки Проводника, куда можно положить вложение. */
  app.get('/api/mail/link/folders', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.json({ folders: [] });
      const projectId = await resolveProjectId(str(req.query.projectId as string, 60));
      const folders = await prisma.folder.findMany({
        where: {
          projectId,
          deletedAt: null,
          // Личные папки видит только их владелец — здесь то же правило,
          // что и в самом Проводнике
          OR: [{ scope: 'SHARED' }, { scope: 'PERSONAL', ownerId: me.id }],
        },
        select: { id: true, name: true, scope: true, parentId: true },
        orderBy: { name: 'asc' },
        take: 300,
      });
      res.json({ folders });
    } catch (err) { sendError(res, err); }
  });

  registerMailFind(app);

  /**
   * Что из письма уже есть в программе: теги, документы Проводника, книги
   * Конструктора.
   *
   * Ищем по всем проектам сразу, а не только по открытому. Почта — общий
   * раздел: подрядчик пишет про объект, на котором вы сейчас не работаете, и
   * ответ «ничего не нашли» был бы неправдой. Чужой проект помечается в
   * ответе — открывать такое Flux предложит вместе с переключением
   * (см. src/lib/projectScope.ts).
   */
  app.get('/api/mail/messages/:id/mentions', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const letter = await letterOf(req, req.params.id);
      if (!letter) return res.status(404).json({ error: 'Письмо не найдено' });
      const { msg } = letter;

      // Разбираем текст, а не разметку: в HTML между буквами обозначения
      // легко попадает <span>, и «20-PT-001» перестаёт быть одним словом.
      let text = String(msg.bodyText || '');
      if (!text) {
        const body = await loadBody(msg.id).catch(() => null);
        text = body?.text || stripTags(body?.html || msg.bodyHtml || '');
      }
      text = `${msg.subject || ''}\n${text}`.slice(0, 200_000);
      if (!text.trim()) return res.json({ tags: [], files: [], docs: [] });

      // Только видимые сотруднику проекты: закрытый проект не должен
      // раскрываться ни тегом, ни названием (C25)
      const hidden = await hiddenProjectIds(prisma, me);
      const projects = await prisma.project.findMany({
        where: hidden.length ? { id: { notIn: hidden } } : {}, select: { id: true, name: true },
      });
      const projectName = new Map(projects.map((p: any) => [p.id, p.name]));

      // ── Теги ──
      const codes = caseVariants(codeCandidates(text));
      const tags = codes.length
        ? await prisma.tag.findMany({
            where: { identifier: { in: codes }, ...(hidden.length ? { projectId: { notIn: hidden } } : {}) },
            select: { id: true, identifier: true, projectId: true },
            take: 80,
          })
        : [];

      // ── Файлы Проводника ──
      // Личные файлы чужого сотрудника из письма не показываем: правило то же,
      // что и в самом Проводнике. Условие раздела — общее (personalScopeWhere):
      // прежнее «общее или моё» не знало про Главного Администратора, а
      // папку и проект файла не смотрело вовсе, поэтому ниже каждый найденный
      // файл проходит ещё и единую проверку чтения
      const names = caseVariants(fileCandidates(text));
      const mainAdminId = await getMainAdminId(prisma);
      const foundFiles = names.length
        ? await prisma.fileNode.findMany({
            where: {
              name: { in: names },
              deletedAt: null,
              type: { not: 'CHAT_FILE' },
              ...personalScopeWhere(me, mainAdminId),
            },
            select: { id: true, name: true, folderId: true, scope: true, ownerId: true, type: true, folder: { select: { projectId: true } } },
            take: 60,
          })
        : [];
      const rawFiles: any[] = [];
      for (const f of foundFiles) if (await canReadFile(prisma, me, f)) rawFiles.push(f);

      const withProject = (projectId: string | null | undefined) => ({
        projectId: projectId || null,
        projectName: projectId ? (projectName.get(projectId) || '') : '',
      });

      res.json({
        tags: dedupeBy(tags, (t: any) => `${t.identifier}|${t.projectId}`).map((t: any) => ({
          id: t.id, identifier: t.identifier, ...withProject(t.projectId),
        })),
        files: rawFiles.map((f: any) => ({
          id: f.id, name: f.name, folderId: f.folderId, ...withProject(f.folder?.projectId),
        })),
      });
    } catch (err) { sendError(res, err); }
  });
}

/**
 * Поиск писем по всем ящикам сразу.
 *
 * Отличается от поиска в самом разделе тем, что не привязан к открытому ящику:
 * человек спрашивает у помощника «все письма про 20-PT-001», а в каком из
 * четырёх ящиков они лежат — вопрос не к нему. Поэтому смотрим во всех,
 * до которых у него есть доступ.
 *
 * Ищем по заранее сложенной строке (тема, отправитель, начало письма) — в
 * SQLite сравнение без учёта регистра работает только для латиницы, поэтому
 * строка складывается заранее в нижнем регистре.
 */
export function registerMailFind(app: Express): void {
  app.get('/api/mail/find', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const q = str(req.query.q as string, 120).toLowerCase();
      const from = str(req.query.from as string, 120).toLowerCase();
      const take = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
      if (!q && !from) return res.json({ messages: [], total: 0 });

      const accounts = await readableAccounts(req);
      if (!accounts.length) return res.json({ messages: [], total: 0 });
      const byId = new Map(accounts.map((a: any) => [a.id, a]));

      const where: any = { accountId: { in: accounts.map((a: any) => a.id) } };
      const and: any[] = [];
      if (q) {
        // Ищем и по сложенной строке (тема, отправитель, начало письма), и по
        // самому тексту письма. Только по первой было мало: тег из середины
        // длинного согласования в неё не попадает, а спрашивают как раз о нём.
        //
        // Текст письма хранится как есть, поэтому регистр перебираем руками:
        // сравнение без учёта регистра в SQLite работает только для латиницы,
        // а обозначения в письмах пишут и «20-PT-001», и «20-pt-001».
        const forms = [...new Set([q, q.toUpperCase(), str(req.query.q as string, 120)])];
        and.push({
          OR: [
            { searchText: { contains: q } },
            ...forms.map((f) => ({ bodyText: { contains: f } })),
          ],
        });
      }
      // Отправителя ищем отдельно: «письма от Иванова» не должны находить
      // письма, где Иванов лишь упомянут в теме.
      //
      // Имя хранится как пришло — «Пётр Петров», — а ищем мы по основе в
      // нижнем регистре. Для кириллицы сравнение без учёта регистра в SQLite
      // не работает, поэтому большую букву подставляем сами.
      if (from) {
        const cap = from.charAt(0).toUpperCase() + from.slice(1);
        const forms = [...new Set([from, cap, from.toUpperCase()])];
        and.push({
          OR: forms.flatMap((f) => [{ fromName: { contains: f } }, { fromAddr: { contains: f } }]),
        });
      }
      if (and.length) where.AND = and;

      const total = await prisma.mailMessage.count({ where });
      const rows = await prisma.mailMessage.findMany({
        where,
        orderBy: { sentAt: 'desc' },
        take,
        select: {
          id: true, accountId: true, threadKey: true, subject: true,
          fromName: true, fromAddr: true, snippet: true, sentAt: true, seen: true,
        },
      });

      res.json({
        total,
        messages: rows.map((m: any) => ({
          ...m,
          accountLabel: (byId.get(m.accountId) as any)?.label || (byId.get(m.accountId) as any)?.email || '',
        })),
      });
    } catch (err) { sendError(res, err); }
  });
}

/** Разметка → текст. Без DOM: на сервере он не нужен ради одного письма. */
function stripTags(html: string): string {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"');
}

function dedupeBy<T>(list: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; });
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
