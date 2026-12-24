/**
 * Черновик карточки сотрудника: что изменили, что отправить и как принять
 * чужую правку, не потеряв свою. Без React — проверяется скриптом.
 *
 * Отправляются только изменённые поля: карточка, открытая полчаса назад, не
 * возвращает на место то, чего администратор не касался.
 */
import type { User } from '../services/dataService';
import type { FieldChange } from './recordChanges';
import { parsePermissions, type PermMap } from './permissions';
import { guessGender } from './declension';
import { cleanUserPermissions } from './userPermissions';
import { extraPositionCodes, primaryPositionCode, type AccessLevel } from '../../shared/positions';

export interface CardForm {
  lastName: string; firstName: string; middleName: string; gender: string; birthDate: string;
  symbol: string;
  primary: string; extras: string[]; level: AccessLevel;
  dept: string;
  validUntil: string;
  perms: PermMap;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Дата для input[type=date] */
export function toDateInput(value: unknown): string {
  if (!value) return '';
  const d = new Date(value as string);
  return isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function cardForm(user: User): CardForm {
  // У профилей, заведённых до раздельного хранения, частей ФИО может не быть — разбираем единую строку
  const words = String(user.name || '').replace(/\s*\(.*\)\s*$/, '').split(/\s+/).filter(Boolean);
  const split = !!(user.lastName || user.firstName);
  const middleName = split ? user.middleName || '' : words.slice(2).join(' ');
  return {
    lastName: split ? user.lastName || '' : words[0] || '',
    firstName: split ? user.firstName || '' : words[1] || '',
    middleName,
    // Форма сама подставляет пол по отчеству; считаем это исходным, а не правкой администратора
    gender: user.gender || guessGender(middleName) || '',
    birthDate: toDateInput(user.birthDate),
    symbol: user.symbol,
    primary: primaryPositionCode(user) || '',
    extras: extraPositionCodes(user),
    level: user.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE',
    dept: user.departmentId || '',
    validUntil: toDateInput(user.validUntil),
    perms: cleanUserPermissions(parsePermissions(user.permissions)),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const samePerms = (a: PermMap, b: PermMap) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));

const NAME_KEYS = ['lastName', 'firstName', 'middleName', 'gender', 'birthDate'] as const;

/** Поля запроса по изменённому; пустой объект — менять нечего */
export function cardChanges(base: CardForm, form: CardForm): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  // Полное имя сервер собирает из частей, поэтому они уходят вместе
  if ((['lastName', 'firstName', 'middleName'] as const).some((k) => form[k].trim() !== base[k])) {
    Object.assign(body, { lastName: form.lastName.trim(), firstName: form.firstName.trim(), middleName: form.middleName.trim(), gender: form.gender });
  }
  if (form.gender !== base.gender) body.gender = form.gender;
  if (form.birthDate !== base.birthDate) body.birthDate = form.birthDate || null;
  if (form.symbol.trim() !== base.symbol) body.symbol = form.symbol.trim();
  if (form.primary !== base.primary || !same(form.extras, base.extras) || form.level !== base.level) {
    Object.assign(body, { positionCode: form.primary, extraPositions: form.extras });
    if (form.level !== base.level) body.accessLevel = form.level;
  }
  if (form.dept !== base.dept) body.departmentId = form.dept || null;
  if (form.validUntil !== base.validUntil) body.validUntil = form.validUntil ? new Date(`${form.validUntil}T23:59:59`).toISOString() : null;
  if (!samePerms(base.perms, form.perms)) {
    const clean = cleanUserPermissions(form.perms);
    body.permissions = Object.keys(clean).length ? JSON.stringify(clean) : null;
  }
  return body;
}

/** Перенести свою правку на свежий профиль: нетронутое берётся новым, тронутое остаётся своим */
export function rebaseCard(base: CardForm, form: CardForm, fresh: CardForm): CardForm {
  const out: CardForm = { ...form };
  for (const key of Object.keys(fresh) as Array<keyof CardForm>) {
    if (key !== 'perms' && same(form[key], base[key])) (out as any)[key] = fresh[key];
  }
  const perms: PermMap = { ...fresh.perms };
  for (const f of new Set([...Object.keys(base.perms), ...Object.keys(form.perms)])) {
    if (same(form.perms[f], base.perms[f])) continue;
    if (form.perms[f]) perms[f] = form.perms[f]; else delete perms[f];
  }
  out.perms = perms;
  return out;
}

/** Что поменял коллега — словами, для полосы отказа */
export function cardDifference(before: User, after: User, names: { position: (code: string) => string; department: (id: string) => string }): FieldChange[] {
  const [a, b] = [cardForm(before), cardForm(after)];
  const out: FieldChange[] = [];
  const row = (label: string, was: string, now: string) => { if (was !== now) out.push({ label, was: was || '—', now: now || '—' } as FieldChange); };
  const state = (u: User) => (u.dismissedAt ? 'уволен' : u.isActive === false ? 'отключён' : 'работает');
  row('ФИО', [a.lastName, a.firstName, a.middleName].filter(Boolean).join(' '), [b.lastName, b.firstName, b.middleName].filter(Boolean).join(' '));
  row('Логин', a.symbol, b.symbol);
  row('Состояние', state(before), state(after));
  row('Должность', [a.primary, ...a.extras].filter(Boolean).map(names.position).join(', '), [b.primary, ...b.extras].filter(Boolean).map(names.position).join(', '));
  row('Уровень доступа', a.level === 'ADMIN' ? 'администратор' : 'сотрудник', b.level === 'ADMIN' ? 'администратор' : 'сотрудник');
  row('Подразделение', a.dept && names.department(a.dept), b.dept && names.department(b.dept));
  row('Доступ действует до', a.validUntil || 'бессрочно', b.validUntil || 'бессрочно');
  if (!samePerms(a.perms, b.perms)) row('Личные права', 'прежние', 'изменены');
  if (NAME_KEYS.slice(3).some((k) => a[k] !== b[k])) row('Пол или дата рождения', 'прежние', 'изменены');
  return out;
}
