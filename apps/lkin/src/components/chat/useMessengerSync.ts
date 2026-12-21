import React from 'react';
import type { ChatMessage } from '../../store/chatStore';
import { markChatRead, readTyping, saveChatDraft, sendTyping } from './messengerApi';

/**
 * Синхронизация окна Мессенджера с общей базой (M1).
 *
 * Черновик: у каждого разговора свой, лежит на сервере (ChatDraft) — уйдёт
 * с компьютера на компьютер. Сохраняется через полторы секунды тишины и при
 * переходе в другой разговор; пустой текст черновик убирает.
 *
 * Отметка прочтения: окно видно и последнее сообщение новее отмеченного —
 * отмечаем его на сервере (ChatRead). Отсюда «Прочитали N из M» у автора на
 * любом сервере и честный счётчик непрочитанного.
 *
 * «Печатает…»: своя отметка не чаще раза в 4 секунды, чужие — опросом раз
 * в 4 секунды, пока разговор открыт и окно видно. Запись в базе живёт
 * несколько секунд: так «печатает» видно и с другого сервера на общей базе.
 */
export function useChatDraft(chatKey: string | null, text: string, setText: (v: string) => void, opts: { paused: boolean; draftOf: (key: string) => string; replyToId?: string | null; onSaved?: () => void }) {
  const saved = React.useRef(new Map<string, string>());
  const prevKey = React.useRef<string | null>(null);
  const prevText = React.useRef(text);
  const textRef = React.useRef(text);
  textRef.current = text;
  const save = React.useCallback((key: string, value: string) => {
    if ((saved.current.get(key) ?? opts.draftOf(key)) === value) return;
    saved.current.set(key, value);
    saveChatDraft(key, value, opts.replyToId).then(() => opts.onSaved?.()).catch(() => saved.current.delete(key));
  }, [opts.replyToId]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    const old = prevKey.current;
    if (old === chatKey) return;
    if (old && !opts.paused) save(old, prevText.current);
    prevKey.current = chatKey;
    // Текст подменили одновременно со сменой разговора (вставка ссылки, логи) — не трогаем
    if (textRef.current !== prevText.current) { prevText.current = textRef.current; return; }
    const next = chatKey ? (saved.current.get(chatKey) ?? opts.draftOf(chatKey)) : '';
    if (next !== textRef.current) setText(next);
    prevText.current = next;
  }, [chatKey]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (prevKey.current === chatKey) prevText.current = text;
    if (!chatKey || opts.paused) return;
    const timer = window.setTimeout(() => save(chatKey, text), 1500);
    return () => window.clearTimeout(timer);
  }, [text, chatKey, opts.paused, save]);

  return {
    /** После отправки: черновик этого разговора пуст */
    clear: () => { if (chatKey) save(chatKey, ''); },
    /** Сохранённый черновик открытого разговора — вернуть в поле после правки сообщения */
    current: () => (chatKey ? (saved.current.get(chatKey) ?? opts.draftOf(chatKey)) : ''),
  };
}

export function useReadMarker(messages: ChatMessage[], chatKey: string | null, topicId: string | null, onMarked: () => void) {
  const marked = React.useRef(new Map<string, number>());
  React.useEffect(() => {
    if (!chatKey || !messages.length) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const last = [...messages].reverse().find((m) => !m.deletedAt) || messages[messages.length - 1];
      const at = Date.parse(last.createdAt) || 0;
      const key = `${chatKey}|${topicId || ''}`;
      if ((marked.current.get(key) || 0) >= at) return;
      marked.current.set(key, at);
      markChatRead(last.id, topicId).then(onMarked).catch(() => marked.current.delete(key));
    };
    tick();
    const onVis = () => tick();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [messages, chatKey, topicId]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useTyping(chatKey: string | null, text: string, paused: boolean): string[] {
  const [names, setNames] = React.useState<string[]>([]);
  const lastSent = React.useRef(0);
  const firstText = React.useRef(true);
  React.useEffect(() => { firstText.current = true; setNames([]); }, [chatKey]);
  React.useEffect(() => {
    // Подстановка черновика при открытии — не набор текста
    if (firstText.current) { firstText.current = false; return; }
    if (!chatKey || paused || !text.trim()) return;
    const now = Date.now();
    if (now - lastSent.current < 4000) return;
    lastSent.current = now;
    sendTyping(chatKey).catch(() => {});
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!chatKey) return;
    let alive = true;
    const poll = () => {
      if (document.hidden) return;
      readTyping(chatKey).then((b) => { if (alive) setNames((b.typing || []).map((u) => u.name)); }).catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [chatKey]);
  return names;
}
