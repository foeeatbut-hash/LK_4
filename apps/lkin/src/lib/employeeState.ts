import type { User } from '../services/dataService';

/** Через сколько дней доступ считаем истекающим: неделя — успеть продлить */
const SOON_DAYS = 7;

export type EmployeeStateKind = 'dismissed' | 'off' | 'expired' | 'waiting' | 'soon' | 'ok';
export interface EmployeeState { kind: EmployeeStateKind; tone: 'emerald' | 'amber' | 'rose' | 'slate'; label: string }

const day = (value: unknown) => new Date(value as string).toLocaleDateString('ru-RU');

/** Состояние сотрудника одной строкой — им же считаются счётчики, отбор и отметка в карточке */
export function employeeState(u: User, now = Date.now()): EmployeeState {
  if (u.dismissedAt) return { kind: 'dismissed', tone: 'slate', label: `Уволен ${day(u.dismissedAt)}` };
  if (u.isActive === false) return { kind: 'off', tone: 'rose', label: 'Отключён' };
  const until = u.validUntil ? new Date(u.validUntil).getTime() : NaN;
  if (until < now) return { kind: 'expired', tone: 'rose', label: `Истёк ${day(u.validUntil)}` };
  if (u.mustChangePassword) {
    const temp = u.tempPasswordUntil ? new Date(u.tempPasswordUntil).getTime() : NaN;
    if (temp < now) return { kind: 'waiting', tone: 'rose', label: 'Пароль просрочен' };
    return { kind: 'waiting', tone: 'amber', label: temp ? `Ждёт входа до ${day(u.tempPasswordUntil)}` : 'Ждёт входа' };
  }
  if (until) return { kind: until - now < SOON_DAYS * 864e5 ? 'soon' : 'ok', tone: 'amber', label: `до ${day(u.validUntil)}` };
  return { kind: 'ok', tone: 'emerald', label: 'Работает' };
}

export type EmployeePick = 'all' | 'active' | 'waiting' | 'off' | 'soon' | 'nosign' | 'dismissed';

/** Отбор списка. Уволенные видны только в своём отборе: рабочий список они не засоряют */
export function matchesPick(u: User & { hasSignature?: boolean }, pick: EmployeePick): boolean {
  const { kind } = employeeState(u);
  if (pick === 'dismissed') return kind === 'dismissed';
  if (kind === 'dismissed') return false;
  if (pick === 'active') return kind !== 'off' && kind !== 'expired';
  if (pick === 'off') return kind === 'off' || kind === 'expired';
  if (pick === 'soon') return kind === 'soon' || kind === 'expired';
  if (pick === 'waiting') return kind === 'waiting';
  if (pick === 'nosign') return !u.hasSignature;
  return true;
}
