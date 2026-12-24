/** Проверка нового пароля до отправки. Последнее слово за сервером (server/passwords.ts), длины — те же. */
export const MIN_PASSWORD_LENGTH = 8;
export const minPasswordLength = (role?: string) => (role === 'OWNER' ? 10 : MIN_PASSWORD_LENGTH);

export type PasswordProblem = { field: 'current' | 'next' | 'repeat' | 'form'; text: string };

/** current === null — прежнего пароля нет (первый запуск) */
export function checkPasswordForm(current: string | null, next: string, repeat: string, min = MIN_PASSWORD_LENGTH): PasswordProblem | null {
  if (current === '') return { field: 'current', text: 'Введите текущий пароль.' };
  if (next.length < min) return { field: 'next', text: `Новый пароль не короче ${min} символов.` };
  if (next === current) return { field: 'next', text: 'Новый пароль совпадает с текущим.' };
  if (repeat !== next) return { field: 'repeat', text: 'Пароли не совпадают.' };
  return null;
}
