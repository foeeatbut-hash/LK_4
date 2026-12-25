/**
 * Шаблон по описанию через любой чат с ИИ: описать, скопировать задание, вставить ответ —
 * страница собирается на глазах. Программа сама ни к какому ИИ не обращается: текст
 * переносит человек, и данных проекта в задании нет, только названия параметров.
 */
import React from 'react';
import { ClipboardPaste, Copy, Check } from 'lucide-react';
import type { BlankTemplateView } from '../../../office/blank/types';
import { useToastStore } from '../../store/toastStore';
import { Area, Btn, Dialog, Field, Input, Status } from '../ui';
import type { BlanksApi, ScriptAnswer } from './api';
import SketchPage from './SketchPage';

export default function ChatDialog({ api, template, shelves, onClose, onDone }: { api: BlanksApi; /** Переделать этот шаблон; нет — новый */ template?: BlankTemplateView; shelves: string[]; onClose: () => void; onDone: (t: BlankTemplateView) => void }) {
  const addToast = useToastStore((s) => s.addToast);
  const [wish, setWish] = React.useState('');
  const [copied, setCopied] = React.useState('');
  const [task, setTask] = React.useState('');
  const [text, setText] = React.useState('');
  const [answer, setAnswer] = React.useState<ScriptAnswer | null>(null);
  const [reading, setReading] = React.useState(false);
  const [name, setName] = React.useState(template?.name || '');
  const [shelf, setShelf] = React.useState(template?.shelf || '');
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const named = React.useRef(!!template);

  const copy = async (what: string, mark: string) => {
    try { await navigator.clipboard.writeText(what); setCopied(mark); setTask(''); } catch { setTask(what); setCopied(''); }
  };
  const copyTask = async () => { try { await copy(await api.prompt({ template: template?.id, wish }), 'task'); } catch (e: any) { setFailure(e.message); } };
  // Ответ разбирается сам, как только его вставили
  React.useEffect(() => {
    if (!text.trim()) { setAnswer(null); return; }
    let on = true;
    setReading(true);
    const timer = setTimeout(() => {
      api.script(text).then((r) => {
        if (!on) return;
        setAnswer(r);
        setFailure('');
        if (r.script && !named.current) { setName(r.script.name); setShelf(r.script.shelf); }
      }, (e) => { if (on) setFailure(e.message); }).finally(() => { if (on) setReading(false); });
    }, 300);
    return () => { on = false; clearTimeout(timer); };
  }, [api, text]);
  const paste = async () => { try { setText(await navigator.clipboard.readText()); } catch { addToast('Браузер не дал прочитать буфер. Нажмите Ctrl+V в поле ответа', 'info'); } };
  const wrong = answer?.problems.filter((p) => p.level === 'error') || [];
  const doubt = answer?.problems.filter((p) => p.level === 'warn') || [];
  const save = async (replace: boolean) => {
    setBusy(true);
    setFailure('');
    try { onDone(await api.create({ script: text, name: name.trim(), shelf: shelf.trim(), ...(replace && template ? { replace: template.id } : {}) })); }
    catch (e: any) { setFailure(e.message); setBusy(false); }
  };
  const good = !!answer?.script && !wrong.length;
  return (
    <Dialog title={template ? `Переделать по описанию: ${template.name}` : 'Шаблон по описанию'} width="max-w-4xl" busy={busy} onClose={onClose} footer={<>
      {failure && <p role="alert" className="fx-error mr-auto">{failure}</p>}
      <Btn disabled={busy} onClick={onClose}>Отмена</Btn>
      {template && <Btn disabled={!good || busy || !name.trim()} onClick={() => void save(false)}>Сохранить новым</Btn>}
      <Btn tone="primary" disabled={!good || busy || !name.trim()} onClick={() => void save(!!template)}>{template ? 'Заменить шаблон' : 'Сохранить в галерею'}</Btn>
    </>}>
      <div className="flex min-h-[460px] flex-col gap-5 md:flex-row" data-blank-chat>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">1. {template ? 'Что изменить' : 'Опишите документ'}</h4>
            <Area rows={5} value={wish} onChange={(e) => setWish(e.target.value)} aria-label="Описание документа" placeholder={template ? 'Добавь столбец «Мощность» и подпись главного инженера' : 'Паспорт шкафа управления. Сверху проект и дата, потом данные шкафа, ниже таблица клапанов и вентиляторов, которыми он управляет, внизу подписи'} />
            <div className="flex flex-wrap items-center gap-2"><Btn tone={answer?.script ? 'plain' : 'primary'} onClick={() => void copyTask()}>{copied === 'task' ? <Check /> : <Copy />}{copied === 'task' ? 'Скопировано' : 'Скопировать задание'}</Btn><span className="text-xs text-slate-500 dark:text-slate-400">Внутри описание, правила и названия параметров. Значений проекта там нет.</span></div>
            {task && <Field label="Буфер обмена недоступен. Выделите текст и скопируйте"><Area rows={5} readOnly value={task} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" /></Field>}
          </section>
          <section className="flex flex-col gap-2">
            <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">2. Отправьте задание в чат с ИИ и вставьте ответ сюда</h4>
            <Area rows={6} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ответ чата" spellCheck={false} placeholder="Ответ целиком, вместе с пояснениями" className="font-mono text-xs" />
            <div><Btn onClick={() => void paste()}><ClipboardPaste />Вставить ответ</Btn></div>
            {answer?.error && <p role="alert" className="fx-error">{answer.error}</p>}
            {answer?.notes.map((n) => <p key={n} className="text-xs text-slate-500 dark:text-slate-400">{n}</p>)}
            {(wrong.length > 0 || doubt.length > 0) && (
              <div className="flex flex-col gap-1.5" data-blank-problems>
                <Status tone={wrong.length ? 'rose' : 'amber'}>{wrong.length ? `Ошибок в ответе: ${wrong.length}` : `Обратите внимание: ${doubt.length}`}</Status>
                <ul className="max-h-32 overflow-y-auto text-xs text-slate-600 dark:text-slate-300">{[...wrong, ...doubt].slice(0, 30).map((p, i) => <li key={i} className="py-0.5">{p.text}{p.hint?.length ? `. Похоже: ${p.hint.join(', ')}` : ''}</li>)}</ul>
                <div><Btn onClick={() => void copy(answer!.feedback, 'fix')}>{copied === 'fix' ? <Check /> : <Copy />}{copied === 'fix' ? 'Скопировано' : 'Скопировать замечания для чата'}</Btn></div>
              </div>
            )}
          </section>
          {answer?.script && (
            <section className="flex flex-col gap-2">
              <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">3. Назовите шаблон</h4>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Название"><Input value={name} onChange={(e) => { named.current = true; setName(e.target.value); }} /></Field>
                <Field label="Группа в галерее"><Input list="blank-chat-shelves" value={shelf} onChange={(e) => { named.current = true; setShelf(e.target.value); }} placeholder="Шкафы" /></Field>
                <datalist id="blank-chat-shelves">{shelves.map((s) => <option key={s} value={s} />)}</datalist>
              </div>
            </section>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-center gap-2" aria-live="polite">
          <SketchPage sketch={answer?.sketch || null} width={answer?.sketch?.landscape ? 400 : 330} grow />
          <span className="text-xs text-slate-500 dark:text-slate-400">{reading ? 'Собираю страницу…' : answer?.sketch ? `Первая страница, ${answer.script?.format === 'excel' ? 'Excel' : 'Word'}` : 'Здесь появится страница шаблона'}</span>
        </div>
      </div>
    </Dialog>
  );
}
