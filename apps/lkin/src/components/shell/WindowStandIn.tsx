/** Что видно в окне, пока программы в нём нет: открывается, долго открывается, не ответила */
import React from 'react';
import { openedAfter } from '../../errorLog/start';

/** Дольше — человек уже решил, что зависло. Говорим, что происходит, и даём выбор */
const SLOW = 15_000;

export function Opening({ path, onClose }: { path: string; onClose?: () => void }) {
  // Закрыли, не дождавшись, — тоже ждали: время пишется при любом исходе
  React.useEffect(() => { const from = performance.now(); return () => openedAfter(path, performance.now() - from); }, [path]);
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => { const t = setTimeout(() => setSlow(true), SLOW); return () => clearTimeout(t); }, []);
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="w-5 h-5 rounded-full border-2 border-slate-300 dark:border-slate-600 border-t-transparent animate-spin" aria-label="Открывается" />
      {slow && (
        <div role="status" className="absolute top-1/2 mt-8 flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          Открывается дольше обычного. Возможно, пропала связь.
          {onClose && <button type="button" className="fx-btn" onClick={onClose}>Закрыть окно</button>}
        </div>
      )}
    </div>
  );
}

export function NotAnswered({ title, onOpen, onClose }: { title: string; onOpen: () => void; onClose: () => void }) {
  return (
    <div className="fx-empty absolute inset-0">
      <div className="fx-empty-title">«{title}» в прошлый раз не ответила</div>
      <div className="fx-empty-text">Поэтому сама она сейчас не открылась. Остальные окна работают.</div>
      <div className="mt-3 flex gap-2">
        <button type="button" className="fx-btn fx-btn-primary" onClick={onOpen}>Открыть</button>
        <button type="button" className="fx-btn" onClick={onClose}>Закрыть</button>
      </div>
    </div>
  );
}
