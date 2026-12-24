import React from 'react';
import { Btn, Dialog } from '../ui';

/**
 * Вопрос и отчёт внутри окна Проводника. Системный `confirm` останавливал всю
 * программу, а длинный список неудач в нём и в исчезающей плашке не прочесть.
 */
export interface Question {
  title: string; text: string;
  /** Поимённо: что не вышло и почему */
  list?: { name: string; message: string }[];
  /** Глагол на кнопке. Без него это отчёт с одной кнопкой «Понятно» */
  action?: string;
  danger?: boolean;
}

export function useAsk() {
  const [question, setQuestion] = React.useState<Question | null>(null);
  const waiting = React.useRef<((yes: boolean) => void) | null>(null);
  const settle = React.useCallback((yes: boolean) => { const answer = waiting.current; waiting.current = null; answer?.(yes); }, []);
  const ask = React.useCallback((next: Question) => new Promise<boolean>((resolve) => { settle(false); waiting.current = resolve; setQuestion(next); }), [settle]);
  React.useEffect(() => () => settle(false), [settle]);
  const close = (yes: boolean) => { setQuestion(null); settle(yes); };
  const element = question && <Dialog title={question.title} onClose={() => close(false)} footer={question.action
    ? <><Btn autoFocus={!!question.danger} onClick={() => close(false)}>Отмена</Btn><Btn autoFocus={!question.danger} tone={question.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{question.action}</Btn></>
    : <Btn autoFocus tone="primary" onClick={() => close(true)}>Понятно</Btn>}>
    <p className="whitespace-pre-line break-words text-sm">{question.text}</p>
    {!!question.list?.length && <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">{question.list.map((row, index) => <li key={index}><span className="block break-words font-medium">{row.name}</span><span className="block break-words text-slate-500 dark:text-slate-400">{row.message}</span></li>)}</ul>}
  </Dialog>;
  return { ask, element, open: !!question };
}
