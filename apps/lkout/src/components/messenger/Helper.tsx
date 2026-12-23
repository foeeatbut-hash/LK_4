// Помощник LK-out: те же две части, что у Помощника LK-in, — справочник и чат.
// Список слева (HelperNav), статья или чат справа (HelperView). Ответы — из
// src/helper: статьи и данные кабинета, без внешней нейросети.
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, HelpCircle, Send, Trash2 } from 'lucide-react';
import { HELPER_ARTICLES } from '../../helper/articles';
import { answerHelper, searchArticles, type HelperAnswer, type HelperData } from '../../helper/answer';

/** Что открыто справа: чат или статья с этим id. */
export type HelperTarget = 'chat' | (string & {});

interface HelperMessage extends Partial<HelperAnswer> {
  id: string;
  role: 'user' | 'helper';
  text: string;
}

const EXAMPLES = ['Как отправить заявку?', 'Какие заявки ждут меня?', 'Как загрузить новую ревизию файла?', 'Сколько файлов в проекте?'];
const HISTORY_LIMIT = 100;

const itemClass = (active: boolean) =>
  `w-full text-left rounded-[6px] p-2 flex items-start gap-1.5 cursor-pointer transition-colors border ${
    active
      ? 'border-[var(--line)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(16,33,25,0.04)]'
      : 'border-transparent hover:bg-[var(--hover)]'
  }`;

export const HelperNav: React.FC<{
  query: string;
  target: HelperTarget;
  onSelect: (target: HelperTarget) => void;
}> = ({ query, target, onSelect }) => {
  const articles = searchArticles(query);
  return (
    <nav aria-label="Помощник" className="flex-1 overflow-y-auto pane-scroll p-2.5 flex flex-col gap-3">
      <button type="button" onClick={() => onSelect('chat')} aria-current={target === 'chat' ? 'true' : undefined} className={itemClass(target === 'chat')}>
        <HelpCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[13px] leading-snug font-semibold text-[var(--text)]">Чат</span>
          <span className="block text-[12px] leading-4 text-[var(--text-2)]">Спросить своими словами</span>
        </span>
      </button>
      <section aria-label="Справочник" className="flex flex-col gap-1">
        <span className="px-2 text-[11px] font-semibold text-[var(--text-2)]">Справочник</span>
        {articles.length === 0 && <p className="px-2 py-1.5 text-[12px] text-[var(--text-3)]">Статей по этим словам нет.</p>}
        <ul className="flex flex-col gap-1">
          {articles.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onSelect(a.id)} aria-current={target === a.id ? 'true' : undefined} className={itemClass(target === a.id)}>
                <BookOpen className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--text-2)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[13px] leading-snug font-semibold text-[var(--text)]">{a.title}</span>
                  <span className="block text-[12px] leading-4 text-[var(--text-2)]">{a.summary}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </nav>
  );
};

function readHistory(key: string): HelperMessage[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((m) => m && typeof m.text === 'string' && typeof m.id === 'string') : [];
  } catch {
    return [];
  }
}

export const HelperView: React.FC<{
  target: HelperTarget;
  data: HelperData;
  userId: string;
  narrow: boolean;
  onBack: () => void;
  onSelect: (target: HelperTarget) => void;
  onOpenRequest: (requestId: string) => void;
}> = ({ target, data, userId, narrow, onBack, onSelect, onOpenRequest }) => {
  const key = `lkout_helper_chat_${userId}`;
  const [messages, setMessages] = useState<HelperMessage[]>(() => readHistory(key));
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const article = HELPER_ARTICLES.find((a) => a.id === target);

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(messages));
    } catch {
      // Хранилище закрыто или полно: чат живёт до закрытия страницы
    }
  }, [key, messages]);

  useEffect(() => {
    if (!article) endRef.current?.scrollIntoView({ block: 'end' });
  }, [article, messages.length]);

  const ask = (question: string) => {
    const text = question.trim();
    if (!text) return;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setMessages((prev) =>
      [...prev, { id: `${id}-q`, role: 'user' as const, text }, { id: `${id}-a`, role: 'helper' as const, ...answerHelper(text, data) }].slice(-HISTORY_LIMIT),
    );
    setDraft('');
  };

  return (
    <section
      aria-label="Помощник"
      className={`min-h-0 flex flex-col bg-[var(--surface)] ${narrow ? 'col-span-1' : 'md:col-span-8'}`}
    >
      <header className="min-h-[48px] flex items-center gap-2 px-3 sm:px-4 py-2 border-b border-[var(--line)]">
        {narrow && (
          <button type="button" onClick={onBack} aria-label="К списку статей" className="p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer">
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <span className="block text-[11px] leading-[14px] font-semibold text-[var(--text-2)] truncate">
            {article ? 'Помощник › Справочник' : `Помощник › Чат · ${data.project ? data.project.shortName || data.project.name : 'все проекты'}`}
          </span>
          <h2 className="mt-0.5 text-[15px] font-semibold leading-5 truncate">{article ? article.title : 'Чат с помощником'}</h2>
        </div>
        {!article && messages.length > 0 && (
          <button type="button" onClick={() => setMessages([])} title="Очистить чат" aria-label="Очистить чат"
            className="h-7 w-7 grid place-items-center rounded-[6px] border border-[var(--line-2)] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer">
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </header>

      {article ? (
        <div className="flex-1 min-h-0 overflow-y-auto pane-scroll px-4 sm:px-6 py-4">
          <div className="max-w-[640px] flex flex-col gap-4 text-[13px] leading-5 text-[var(--text)]">
            <p className="text-[var(--text-2)]">{article.summary}</p>
            {article.parts.map((p) => (
              <section key={p.title}>
                <h3 className="text-[13px] font-semibold mb-1.5">{p.title}</h3>
                <ul className="list-disc pl-5 flex flex-col gap-1">
                  {p.lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              </section>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div role="log" aria-label="Чат с помощником" className="flex-1 min-h-0 overflow-y-auto pane-scroll px-3 sm:px-4 py-3 flex flex-col gap-2.5">
            {messages.length === 0 && (
              <div className="m-auto max-w-[420px] text-center text-[12px] text-[var(--text-2)]">
                <p className="text-[13px] font-semibold text-[var(--text)]">Спросите о кабинете или о своих проектах</p>
                <p className="mt-1">Помощник отвечает по статьям справочника и данным кабинета. Инженерные вопросы задавайте инженеру ВЕЗА.</p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {EXAMPLES.map((e) => (
                    <button key={e} type="button" onClick={() => ask(e)}
                      className="px-2.5 py-1 rounded-[6px] border border-[var(--line-2)] text-[12px] text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer">
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id}
                className={`max-w-[85%] rounded-[8px] px-3 py-2 text-[13px] leading-5 whitespace-pre-wrap break-words ${
                  m.role === 'user' ? 'self-end bg-[var(--accent-soft)] text-[var(--text)]' : 'self-start bg-[var(--side)] border border-[var(--line)]'
                }`}>
                {m.text}
                {(m.source || m.articleId || m.requestId) && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] leading-4 text-[var(--text-2)]">
                    {m.source && <span>Источник: {m.source}</span>}
                    {m.articleId && HELPER_ARTICLES.some((a) => a.id === m.articleId) && (
                      <button type="button" onClick={() => onSelect(m.articleId!)} className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Открыть статью</button>
                    )}
                    {m.requestId && (
                      <button type="button" onClick={() => onOpenRequest(m.requestId!)} className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Открыть заявку</button>
                    )}
                  </span>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); ask(draft); }}
            className="border-t border-[var(--line)] bg-[var(--side)] px-3 sm:px-4 py-2.5 flex items-center gap-2">
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500}
              aria-label="Вопрос помощнику" placeholder="Спросите о кабинете или данных проекта…"
              className="flex-1 min-w-0 h-9 px-3 text-[13px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)] placeholder:text-[var(--text-3)]" />
            <button type="submit" disabled={!draft.trim()} aria-label="Отправить вопрос" title="Отправить вопрос (Enter)"
              className="h-9 w-9 shrink-0 grid place-items-center rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-[var(--accent-on)] cursor-pointer">
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        </>
      )}
    </section>
  );
};
