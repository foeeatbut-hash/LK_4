/**
 * Месяц под уведомлениями — нижняя карточка правой панели, как в Windows 11.
 * Открывается часами: посмотреть, какое сегодня число и на что приходится дата.
 * Складывается до одной строки с датой.
 */
import React from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';
import { WEEKDAYS, inMonth, monthGrid, monthLabel, monthStart, sameDay } from '../../lib/month';

const FOLD_KEY = 'flux_calendar_folded';

/** «вторник, 27 октября» — заголовок карточки */
const todayTitle = (now: number): string =>
  new Date(now).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });

export default function MonthCard() {
  const [month, setMonth] = React.useState(() => monthStart(Date.now()));
  const [folded, setFolded] = React.useState(() => {
    try { return localStorage.getItem(FOLD_KEY) === '1'; } catch (_) { return false; }
  });
  const toggleFold = () => setFolded((v) => {
    try { localStorage.setItem(FOLD_KEY, v ? '0' : '1'); } catch (_) { /* приватный режим */ }
    return !v;
  });
  const shift = (delta: number) => setMonth((m) => monthStart(m, delta));
  const arrow = 'w-7 h-7 rounded-md cursor-pointer text-slate-500 hover:bg-slate-500/15';

  return (
    <section aria-label="Месяц" data-dock-calendar className="fx-glass rounded-xl overflow-hidden shrink-0 flex flex-col">
      <button type="button" onClick={toggleFold} aria-expanded={!folded}
        title={folded ? 'Развернуть месяц' : 'Свернуть месяц'}
        className="flex items-center gap-2 h-10 px-4 cursor-pointer text-left hover:bg-slate-500/10 transition-colors">
        <span className="flex-1 text-sm font-medium text-slate-800 dark:text-slate-100 first-letter:uppercase">{todayTitle(Date.now())}</span>
        {folded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
      </button>
      {!folded && (
        <div className="px-3 pb-3">
          <div className="flex items-center gap-1 pb-1">
            <span className="flex-1 text-xs font-medium text-slate-600 dark:text-slate-300">{monthLabel(month)}</span>
            <button type="button" onClick={() => shift(-1)} aria-label="Прошлый месяц" className={arrow}>‹</button>
            <button type="button" onClick={() => shift(1)} aria-label="Следующий месяц" className={arrow}>›</button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
            {WEEKDAYS.map((d) => <span key={d} className="pb-1 text-2xs text-slate-500 dark:text-slate-400">{d}</span>)}
            {monthGrid(month).map((day) => {
              const now = sameDay(day, Date.now());
              return (
                <span key={day} data-today={now || undefined}
                  className={`h-7 rounded-full flex items-center justify-center ${now ? 'bg-emerald-600 text-white font-semibold'
                    : inMonth(day, month) ? 'text-slate-700 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>
                  {new Date(day).getDate()}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
