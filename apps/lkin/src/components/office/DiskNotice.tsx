/**
 * Полоска поверх редактора: что с файлом и что человек может сделать.
 *
 * Лежит поверх, а не над редактором: появляясь, она ничего не сдвигает. Файл
 * освободился или вернулся — полоска уходит сама.
 */
import React from 'react';
import { Btn } from '../ui';
import type { DiskTrouble } from './useDiskFile';

const clock = (at: number) => new Date(at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export interface DiskNoticeActions {
  /** Сохранить своё отдельным файлом рядом и перейти в него */
  aside: () => void;
  fromDisk: () => void;
  overwrite: () => void;
  take: () => void;
  retry: () => void;
  dismiss: () => void;
  rescueBack: () => void;
  rescueCopy: () => void;
  rescueDrop: () => void;
}

export function diskNoticeText(t: DiskTrouble, dirty: boolean): { title: string; text: string } {
  switch (t.kind) {
    case 'changed': return { title: 'Файл изменили в другом месте', text: 'Ваши правки ещё не записаны. Выберите, что оставить: вторую версию можно сохранить отдельно.' };
    case 'gone': return { title: 'Файл недоступен', text: `${t.text}. ${dirty ? 'Ваши правки остаются в окне.' : 'Окно откроет его само, когда он появится.'}` };
    case 'lock': return { title: t.text, text: dirty ? 'Ваши правки сохранятся сами, когда его там закроют.' : 'Здесь пока только просмотр. Править можно будет, когда его там закроют.' };
    case 'held': return t.free
      ? { title: 'Файл освободился', text: 'Его больше никто не правит.' }
      : { title: t.text, text: 'Здесь пока только просмотр, свежая версия появляется сама.' };
    case 'readonly': return { title: 'Только просмотр', text: `${t.text}. Чтобы править, сохраните копию.` };
    case 'rescue': return { title: `Есть несохранённые правки от ${clock(t.rescue.at)}`, text: `${t.rescue.why || 'Программа закрылась до сохранения'}. Вернуть их в файл?` };
    case 'error': return { title: 'Не сохранено', text: `${t.text}. ${t.rescued ? 'Копия правок лежит в LK-in и не пропадёт.' : 'Правки остаются в окне.'}` };
  }
}

export default function DiskNotice({ trouble, dirty, busy, on }: { trouble: DiskTrouble; dirty: boolean; busy: boolean; on: DiskNoticeActions }) {
  const { title, text } = diskNoticeText(trouble, dirty);
  const aside = <Btn size="sm" onClick={on.aside} disabled={busy}>Сохранить рядом</Btn>;
  return (
    <div role="status" data-disk-notice={trouble.kind}
      className="absolute bottom-10 left-1/2 z-20 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-800 shadow-lg dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">
      <div className="min-w-0 max-w-[46ch]">
        <div className="font-medium">{title}</div>
        <div className="text-slate-600 dark:text-slate-300">{text}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        {trouble.kind === 'changed' && <>
          <Btn size="sm" tone="primary" onClick={on.aside} disabled={busy}>Сохранить моё рядом</Btn>
          <Btn size="sm" onClick={on.fromDisk} disabled={busy}>Взять из файла</Btn>
          <Btn size="sm" tone="danger" onClick={on.overwrite} disabled={busy}>Заменить моим</Btn>
        </>}
        {(trouble.kind === 'gone' || trouble.kind === 'lock') && dirty && aside}
        {trouble.kind === 'readonly' && aside}
        {trouble.kind === 'held' && trouble.free && <Btn size="sm" tone="primary" onClick={on.take} disabled={busy}>Править</Btn>}
        {trouble.kind === 'held' && dirty && aside}
        {trouble.kind === 'error' && <>
          <Btn size="sm" tone="primary" onClick={on.retry} disabled={busy}>Повторить</Btn>
          {aside}
          <Btn size="sm" tone="ghost" onClick={on.dismiss}>Скрыть</Btn>
        </>}
        {trouble.kind === 'rescue' && <>
          <Btn size="sm" tone="primary" onClick={on.rescueBack} disabled={busy}>Вернуть</Btn>
          <Btn size="sm" onClick={on.rescueCopy} disabled={busy}>Открыть отдельно</Btn>
          <Btn size="sm" tone="ghost" onClick={on.rescueDrop} disabled={busy}>Удалить</Btn>
        </>}
      </div>
    </div>
  );
}
