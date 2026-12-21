/**
 * Поиск сверху в «Тегировании» (part2, «Раздел «Тегирование»: экраны»): по тегу, тегу проекта,
 * прежним обозначениям, GUID и модели — во всём разделе. Выбор открывает позицию на вкладке
 * «Установки». Сервер — GET …/tagging/lk/search (src/tagging/internal/search.ts).
 */
import React from 'react';
import { Search } from 'lucide-react';
import { Status } from '../../ui';
import { call } from '../../../tagging/api';
import { SEARCH_WHY_TITLE, type SearchWhy } from '../../../tagging/internal';
import { lk, statusView, type LkPosition } from './lkApi';

interface Hit { positionId: string; why: SearchWhy; value: string; position: LkPosition }

export function TagSearch({ projectId, onOpen }: { projectId: string; onOpen: (positionId: string) => void }) {
  const [q, setQ] = React.useState('');
  const [hits, setHits] = React.useState<Hit[] | null>(null);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  // Ответ на прежний запрос не ложится поверх нового
  const asked = React.useRef('');
  React.useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setHits(null); setFailed(false); return; }
    const t = setTimeout(() => {
      asked.current = text;
      call<{ hits: Hit[] }>('GET', `${lk(projectId)}/search?q=${encodeURIComponent(text)}`)
        .then((r) => { if (asked.current === text) { setHits(r.hits); setActive(0); setFailed(false); } })
        .catch(() => { if (asked.current === text) { setHits([]); setFailed(true); } });
    }, 250);
    return () => clearTimeout(t);
  }, [q, projectId]);
  const pick = (h: Hit) => { setOpen(false); onOpen(h.positionId); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (!hits?.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((n) => Math.min(n + 1, hits.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((n) => Math.max(n - 1, 0)); }
    if (e.key === 'Enter') { e.preventDefault(); pick(hits[active] || hits[0]); }
  };
  return (
    <div className="relative" style={{ width: 300 }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <Search className="h-3.5 w-3.5 absolute left-2 top-1/2 -translate-y-1/2 tg-faint" aria-hidden="true" />
      <input
        className="fx-input w-full" style={{ paddingLeft: 26 }} value={q} placeholder="Тег, тег проекта, GUID или модель"
        aria-label="Поиск по тегам раздела" role="combobox" aria-expanded={open && !!hits} aria-controls="tg-search-list"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
      />
      {open && hits && (
        <div id="tg-search-list" role="listbox" className="fx-pop absolute right-0 left-0 top-full mt-1 z-40 max-h-80 overflow-auto">
          {!hits.length ? <div className="px-2 py-1.5 text-xs tg-muted">{failed ? 'Поиск не удался: повторите' : 'Ничего не нашлось'}</div> : hits.map((h, i) => {
            const st = statusView(h.position);
            return (
              <button key={h.positionId} type="button" role="option" aria-selected={i === active} className="fx-menu-item w-full text-left flex flex-col items-start"
                onMouseEnter={() => setActive(i)} onClick={() => pick(h)}>
                <span className="flex items-center gap-2 w-full"><span className="tg-mono">{h.position.fullCode}</span><Status tone={st.tone}>{st.label}</Status></span>
                <span className="text-xs tg-muted truncate w-full">{SEARCH_WHY_TITLE[h.why]}{h.why !== 'tag' ? `: ${h.value}` : ''}{h.position.name ? ` · ${h.position.name}` : ''}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
