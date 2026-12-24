/**
 * Правила доступа сотрудника: временный пароль, отключение и увольнение, защита
 * от правки вслепую. Общие для карточки (server/routes/users.ts) и отдельных
 * действий над профилем (server/routes/employeeAccess.ts).
 */
import { randomInt } from 'node:crypto';
import { administratorPermission } from './accessPolicy.js';

/** Сколько действует временный пароль: дольше — лишний риск, меньше — не переживёт выходных */
export const TEMP_PASSWORD_DAYS = 7;

/** Без похожих знаков (0/o, 1/l/i): пароль диктуют по телефону и переписывают с листка */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Временный пароль вида «k7mf-x4rt-9vqa»: 12 случайных знаков, около 59 бит */
export function temporaryPassword(): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}

/** Признаки временного пароля для записи в профиль */
export function temporaryPasswordMarks(now = Date.now()): { mustChangePassword: true; tempPasswordUntil: Date } {
  return { mustChangePassword: true, tempPasswordUntil: new Date(now + TEMP_PASSWORD_DAYS * 86_400_000) };
}

/** Человек задал пароль сам — временным он больше не считается */
export const OWN_PASSWORD_MARKS = { mustChangePassword: false, tempPasswordUntil: null } as const;

/** Отказ с кодом ответа: бросается внутри транзакции и откатывает её целиком */
export class EmployeeRefusal extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'EmployeeRefusal';
  }
}

/**
 * Можно ли этому человеку управлять этим профилем. Владелец защищён всегда,
 * администратора меняет только владелец, служебная запись — не сотрудник.
 */
export function assertMayManage(actor: any, target: any): void {
  if (!administratorPermission(actor, 'admin.users.manage')) throw new EmployeeRefusal(403, 'Нет права управлять сотрудниками.');
  if (target.role === 'OWNER') throw new EmployeeRefusal(403, 'Профиль владельца защищён.');
  if (target.role === 'SERVICE') throw new EmployeeRefusal(403, 'Это служебная запись программы, а не сотрудник.');
  if (target.role === 'ADMIN' && actor.role !== 'OWNER') throw new EmployeeRefusal(403, 'Администратора меняет только владелец.');
}

/**
 * Останется ли кому управлять программой без этого профиля. Считаются только те,
 * кто на самом деле может войти: владелец, не закончивший первый запуск (без
 * пароля), и администратор с истёкшим сроком не в счёт.
 */
export async function assertNotLastAdministrator(db: any, exceptId: string, now = Date.now()): Promise<void> {
  const rows = await db.user.findMany({
    where: { role: { in: ['ADMIN', 'OWNER'] }, isActive: true, id: { not: exceptId } },
    select: { id: true, role: true, password: true, validUntil: true },
  });
  const working = (rows as any[]).some((u) => u.id !== exceptId && !!u.password
    && (u.role === 'OWNER' || !u.validUntil || new Date(u.validUntil).getTime() > now));
  if (!working) throw new EmployeeRefusal(400, 'Это последний администратор: без него никто не сможет управлять программой. Сначала назначьте другого.');
}

export const VERSION_CONFLICT_TEXT = 'Этот профиль только что изменил другой администратор.';

/** Профиль изменили после того, как его открыли. `current` — какой он сейчас. */
export class EmployeeConflict extends Error {
  constructor(public current: any) {
    super(VERSION_CONFLICT_TEXT);
    this.name = 'EmployeeConflict';
  }
}

/**
 * Запись профиля «сравни и поменяй»: проходит, только если версия та же, что
 * прочли. Проигравший гонку получает отказ, а не затирает чужую правку.
 */
export async function writeEmployee(db: any, target: any, data: Record<string, unknown>): Promise<any> {
  const version = target.version ?? 1;
  const done = await db.user.updateMany({ where: { id: target.id, version }, data: { ...data, version: version + 1 } });
  if (done.count !== 1) throw new EmployeeConflict(await db.user.findUnique({ where: { id: target.id } }));
  return db.user.findUnique({ where: { id: target.id } });
}

/** Профиль без секретов — для любого ответа окну */
export function safeEmployee(user: any): any {
  if (!user) return null;
  const { password: _password, signatureImage: _signature, ...safe } = user;
  return safe;
}

/** Отказы этого модуля — в ответ; `false` — ошибка не наша */
export function sendEmployeeRefusal(res: any, e: any): boolean {
  if (e instanceof EmployeeRefusal) {
    res.status(e.status).json({ success: false, message: e.message, ...(e.code ? { code: e.code } : {}) });
    return true;
  }
  if (e instanceof EmployeeConflict) {
    res.status(409).json({ success: false, code: 'VERSION_CONFLICT', message: e.message, current: safeEmployee(e.current) });
    return true;
  }
  // Две записи встретились в базе (взаимная блокировка): ничего не записано, повтор безопасен
  if (e?.code === 'P2034') {
    res.status(409).json({ success: false, message: 'Профиль в эту же секунду менял кто-то ещё. Повторите действие.' });
    return true;
  }
  return false;
}

/**
 * Что держит профиль от удаления. Удалить можно только заведённый по ошибке:
 * стоит человеку поработать, вместе с профилем пропали бы его переписка и имя
 * под документами, поэтому ушедших увольняют, а не удаляют.
 */
export async function employeeTraces(db: any, user: any): Promise<string[]> {
  const id = user.id;
  const [files, folders, markups, messages, groups, notes, projects] = await Promise.all([
    db.fileNode.count({ where: { OR: [{ createdById: id }, { updatedById: id }, { ownerId: id }] } }),
    db.folder.count({ where: { ownerId: id } }),
    db.pdfMarkup.count({ where: { createdById: id } }),
    db.chatMessage.count({ where: { OR: [{ senderId: id }, { receiverId: id }] } }),
    db.chatGroup.count({ where: { OR: [{ ownerId: id }, { members: { some: { id } } }] } }),
    db.userNote.count({ where: { ownerId: id } }),
    db.projectMember.count({ where: { userId: id } }),
  ]);
  return [
    user.lastLoginAt ? 'входил в программу' : '',
    files + folders + markups > 0 ? 'есть файлы' : '',
    messages + groups > 0 ? 'есть переписка' : '',
    notes > 0 ? 'есть заметки' : '',
    projects > 0 ? 'состоит в проектах' : '',
  ].filter(Boolean);
}
