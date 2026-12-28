/**
 * Месяц на панели часов: сетка дней с понедельника, как принято у нас.
 * Время считается местным: «сегодня» — это сегодня у человека за компьютером.
 */
export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const startOfDay = (t: number): number => new Date(t).setHours(0, 0, 0, 0);

/** Первое число месяца, на delta месяцев в сторону */
export function monthStart(t: number, delta = 0): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() + delta, 1).getTime();
}

/** 42 дня: месяц целиком и края соседних. Дни складываются датой, а не сутками: на переводе часов сутки не равны 24 часам */
export function monthGrid(t: number): number[] {
  const first = new Date(monthStart(t));
  const lead = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), 1 - lead + i).getTime());
}

export const sameDay = (a: number, b: number): boolean => startOfDay(a) === startOfDay(b);
export const inMonth = (t: number, month: number): boolean => monthStart(t) === monthStart(month);
export const monthLabel = (t: number): string => {
  const label = new Date(t).toLocaleDateString('ru-RU', { month: 'long' });
  return `${label[0].toUpperCase()}${label.slice(1)} ${new Date(t).getFullYear()}`;
};
