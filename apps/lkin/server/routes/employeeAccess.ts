/**
 * Отдельные действия администратора над профилем: сброс пароля, отключение и
 * увольнение, доступ к проектам. Сама карточка (имя, логин, должность, права) —
 * в server/routes/users.ts.
 *
 * Право проверяется здесь, на сервере: спрятанная кнопка никого не останавливает.
 */
import type { Express, Request, Response } from 'express';
import { getPrisma, notifyUser } from '../context.js';
import { explainDbError } from '../dbError.js';
import { isLegacyBootstrapAdmin } from '../legacyIdentity.js';
import { actorMay } from '../projectAccess.js';
import { expectedVersionOf } from '../versionGuard.js';
import {
  EmployeeConflict, EmployeeRefusal, assertMayManage, assertNotLastAdministrator, safeEmployee,
  sendEmployeeRefusal, temporaryPassword, temporaryPasswordMarks, writeEmployee,
} from '../employeeAccess.js';
import { ensureMemberTables, roleGrantsOf } from './members.js';

interface Deps {
  hashPassword: (plain: string) => string | Promise<string>;
  /** Сбросить кэш профиля и закрыть его сокеты, если вход больше не разрешён */
  invalidateAuthUser: (userId?: string) => void;
}

type Status = 'active' | 'disabled' | 'dismissed';
const STATUSES: readonly string[] = ['active', 'disabled', 'dismissed'];
const SERIALIZABLE = { isolationLevel: 'Serializable' as const };

const idList = (raw: unknown): string[] | null =>
  raw === undefined ? [] : Array.isArray(raw) && raw.length <= 5000 && raw.every((x) => typeof x === 'string' && x) ? [...new Set(raw as string[])] : null;

export function registerEmployeeAccessRoutes(app: Express, deps: Deps): void {
  const actorOf = (req: Request) => (req as any).authUser;

  /** Общая часть: найти профиль, проверить право и версию, которую видел администратор */
  const loadTarget = async (db: any, req: Request): Promise<any> => {
    const target = await db.user.findUnique({ where: { id: String(req.params.id) } });
    if (!target) throw new EmployeeRefusal(404, 'Сотрудник не найден.');
    assertMayManage(actorOf(req), target);
    const expected = expectedVersionOf(req.body?.expectedVersion);
    if (expected === null) throw new EmployeeRefusal(400, 'Некорректная версия профиля.');
    if (expected !== undefined && expected !== (target.version ?? 1)) throw new EmployeeConflict(target);
    return target;
  };

  const handle = (work: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try { await work(req, res); } catch (e: any) {
      if (sendEmployeeRefusal(res, e)) return;
      console.error('[Сотрудники] Действие не выполнено:', e?.message || e);
      res.status(500).json({ success: false, message: explainDbError(e, 'Сотрудник') });
    }
  };

  /** Новый временный пароль. Показывается один раз: в базе остаётся только хеш. */
  app.post('/api/users/:id/reset-password', handle(async (req, res) => {
    const prisma = getPrisma();
    if (actorOf(req)?.id === req.params.id) throw new EmployeeRefusal(400, 'Свой пароль меняют в настройках, зная текущий.');
    const target = await loadTarget(prisma, req);
    if (isLegacyBootstrapAdmin(target)) throw new EmployeeRefusal(400, 'Сначала перенесите начальный профиль на личный логин.');
    const plain = temporaryPassword();
    const marks = temporaryPasswordMarks();
    // Хеш в профиле меняется — все прежние входы человека закрываются
    const updated = await writeEmployee(prisma, target, { password: await deps.hashPassword(plain), ...marks });
    deps.invalidateAuthUser(target.id);
    res.json({ success: true, user: safeEmployee(updated), temporaryPassword: plain, tempPasswordUntil: marks.tempPasswordUntil });
  }));

  /** Включить, отключить на время или уволить. Записи человека не трогаются ни в одном случае. */
  app.post('/api/users/:id/status', handle(async (req, res) => {
    const status = req.body?.status as Status;
    if (!STATUSES.includes(status)) throw new EmployeeRefusal(400, 'Состояние профиля: работает, отключён или уволен.');
    if (actorOf(req)?.id === req.params.id) throw new EmployeeRefusal(400, 'Свой профиль отключить нельзя: попросите другого администратора или владельца.');
    const updated = await getPrisma().$transaction(async (tx: any) => {
      const target = await loadTarget(tx, req);
      if (status === 'active') {
        if (target.validUntil && new Date(target.validUntil).getTime() < Date.now()) {
          throw new EmployeeRefusal(400, `Срок профиля истёк ${new Date(target.validUntil).toLocaleDateString('ru-RU')}. Укажите в карточке новый срок и включите профиль.`, 'EXPIRED');
        }
        return writeEmployee(tx, target, { isActive: true, dismissedAt: null });
      }
      if (target.role === 'ADMIN') await assertNotLastAdministrator(tx, target.id);
      return writeEmployee(tx, target, { isActive: false, dismissedAt: status === 'dismissed' ? target.dismissedAt ?? new Date() : null });
    }, SERIALIZABLE);
    deps.invalidateAuthUser(updated.id);
    res.json({ success: true, user: safeEmployee(updated) });
  }));

  /** Проекты глазами карточки: какие открыты всем, а какие закрыты и пускают ли сотрудника */
  app.get('/api/users/:id/projects', handle(async (req, res) => {
    const prisma = getPrisma();
    const target = await loadTarget(prisma, req);
    const why = await ensureMemberTables();
    if (why) throw new Error(why);
    const [projects, members] = await Promise.all([
      prisma.project.findMany({ where: { system: false }, select: { id: true, name: true, code: true, status: true }, orderBy: { name: 'asc' } }),
      prisma.projectMember.findMany({ select: { projectId: true, userId: true } }),
    ]);
    const count = new Map<string, number>();
    const mine = new Set<string>();
    for (const m of members as any[]) {
      count.set(m.projectId, (count.get(m.projectId) || 0) + 1);
      if (m.userId === target.id) mine.add(m.projectId);
    }
    res.json({
      // Администратор и владелец видят все проекты: состав на них не действует
      seesAll: target.role === 'ADMIN' || target.role === 'OWNER',
      mayEdit: await actorMay(actorOf(req), roleGrantsOf),
      projects: (projects as any[]).map((p) => ({ ...p, open: !count.get(p.id), members: count.get(p.id) || 0, member: mine.has(p.id) })),
    });
  }));

  /**
   * Добавить в закрытые проекты и убрать из них — всё или ничего.
   *
   * Приходит разница, а не полный список: два администратора, правящие одного
   * человека, не отменяют решения друг друга. Проект без участников открыт всем
   * (server/routes/members.ts), поэтому отсюда нельзя ни закрыть открытый проект
   * первым участником, ни открыть закрытый, убрав последнего.
   */
  app.put('/api/users/:id/projects', handle(async (req, res) => {
    const prisma = getPrisma();
    const actor = actorOf(req);
    const add = idList(req.body?.add);
    const remove = idList(req.body?.remove);
    if (!add || !remove || add.some((id) => remove.includes(id))) throw new EmployeeRefusal(400, 'Список проектов передан неверно.');
    if (!(await actorMay(actor, roleGrantsOf))) throw new EmployeeRefusal(403, 'Нет права менять состав проектов.');
    const why = await ensureMemberTables();
    if (why) throw new Error(why);
    const { target, added } = await prisma.$transaction(async (tx: any) => {
      const user = await loadTarget(tx, req);
      const ids = [...add, ...remove];
      const projects = ids.length ? await tx.project.findMany({ where: { id: { in: ids }, system: false }, select: { id: true, name: true } }) : [];
      const byId = new Map<string, any>((projects as any[]).map((p) => [p.id, p]));
      if (ids.some((id) => !byId.has(id))) throw new EmployeeRefusal(404, 'Проекта из списка уже нет. Откройте карточку заново.');
      const rows = ids.length ? await tx.projectMember.findMany({ where: { projectId: { in: ids } }, select: { projectId: true, userId: true } }) : [];
      const membersOf = (id: string) => (rows as any[]).filter((r) => r.projectId === id).map((r) => String(r.userId));
      const fresh: any[] = [];
      for (const id of add) {
        const members = membersOf(id);
        if (!members.length) throw new EmployeeRefusal(409, `Проект «${byId.get(id).name}» открыт всем. Ограничить его можно в разделе «Проекты».`);
        if (members.includes(user.id)) continue;
        await tx.projectMember.create({ data: { projectId: id, userId: user.id, addedBy: String(actor.id) } });
        fresh.push(byId.get(id));
      }
      for (const id of remove) {
        const members = membersOf(id);
        if (!members.includes(user.id)) continue;
        if (members.length === 1) throw new EmployeeRefusal(409, `В проекте «${byId.get(id).name}» больше никого нет: без участников он откроется всем. Сначала добавьте другого.`);
        await tx.projectMember.deleteMany({ where: { projectId: id, userId: user.id } });
      }
      return { target: user, added: fresh };
    }, SERIALIZABLE);
    for (const p of added) {
      await notifyUser(target.id, 'ПРОЕКТЫ', `Вас добавили в проект «${p.name}»`, `${actor.name || 'Администратор'} открыл вам доступ`, '/projects');
    }
    res.json({ success: true, added: added.length });
  }));
}
