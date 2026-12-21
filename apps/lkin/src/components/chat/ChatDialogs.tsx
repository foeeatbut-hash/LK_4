import React from 'react';
import { Radio, User, Users } from 'lucide-react';
import { Dialog } from '../ui';
import type { ChatGroup, ChatUser } from '../../store/chatStore';

/**
 * Окна Мессенджера (M1): пересылка нескольких сообщений в несколько
 * разговоров и удаление «у всех / только у меня».
 */
export function ForwardDialog({ count, preview, groups, users, me, onClose, onForward }: {
  count: number; preview: string; groups: ChatGroup[]; users: ChatUser[]; me?: string;
  onClose: () => void; onForward: (targets: Array<{ groupId?: string; receiverId?: string }>) => Promise<void>;
}) {
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  const [busy, setBusy] = React.useState(false);
  const [q, setQ] = React.useState('');
  const match = (s: string) => !q.trim() || s.toLocaleLowerCase('ru-RU').includes(q.trim().toLocaleLowerCase('ru-RU'));
  const targets = [
    ...(me ? [{ key: `from=${me}`, label: 'Избранное', icon: User, target: { receiverId: me } }] : []),
    ...groups.map((g) => ({ key: `group=${g.id}`, label: g.name, icon: g.type === 'CHANNEL' ? Radio : Users, target: { groupId: g.id } })),
    ...users.filter((u) => u.id !== me).map((u) => ({ key: `from=${u.id}`, label: u.name, icon: User, target: { receiverId: u.id } })),
  ].filter((t) => match(t.label));
  const chosen = Object.keys(picked).filter((k) => picked[k]);
  const go = async () => {
    setBusy(true);
    try {
      const all = [...(me ? [{ key: `from=${me}`, target: { receiverId: me } }] : []), ...groups.map((g) => ({ key: `group=${g.id}`, target: { groupId: g.id } })), ...users.map((u) => ({ key: `from=${u.id}`, target: { receiverId: u.id } }))];
      await onForward(all.filter((t) => picked[t.key]).map((t) => t.target));
    } finally { setBusy(false); }
  };
  return <Dialog title={count > 1 ? `Переслать сообщения (${count})` : 'Переслать сообщение'} onClose={onClose} busy={busy}
    footer={<><button type="button" className="fx-btn" onClick={onClose} disabled={busy}>Отмена</button>
      <button type="button" className="fx-btn fx-btn-primary" disabled={busy || !chosen.length} onClick={() => void go()}>Переслать{chosen.length ? ` (${chosen.length})` : ''}</button></>}>
    <div className="text-xs text-slate-500 dark:text-slate-400 mb-2 truncate">{preview || 'Вложение'}</div>
    <input type="search" className="fx-input w-full mb-2" placeholder="Найти разговор" aria-label="Найти разговор" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="max-h-72 overflow-y-auto space-y-0.5">
      {targets.map((t) => { const Icon = t.icon; return <label key={t.key} className={`fx-li h-9 cursor-pointer ${picked[t.key] ? 'is-on' : ''}`}>
        <input type="checkbox" checked={!!picked[t.key]} onChange={(e) => setPicked((cur) => ({ ...cur, [t.key]: e.target.checked }))} />
        <Icon /><span className="min-w-0 flex-1 truncate">{t.label}</span></label>; })}
    </div>
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Автор сообщения сохраняется. Если у получателя нет доступа к проекту, пересылка не пройдёт.</p>
  </Dialog>;
}

export function DeleteDialog({ canForAll, onClose, onDelete }: { canForAll: boolean; onClose: () => void; onDelete: (mode: 'all' | 'me') => Promise<void> }) {
  const [mode, setMode] = React.useState<'all' | 'me'>(canForAll ? 'all' : 'me');
  const [busy, setBusy] = React.useState(false);
  return <Dialog title="Удалить сообщение?" onClose={onClose} busy={busy}
    footer={<><button type="button" className="fx-btn" onClick={onClose} disabled={busy}>Отмена</button>
      <button type="button" className="fx-btn fx-btn-danger-fill" disabled={busy} onClick={async () => { setBusy(true); try { await onDelete(mode); } finally { setBusy(false); } }}>Удалить</button></>}>
    <div className="space-y-1.5 text-sm">
      {canForAll && <label className="flex items-center gap-2"><input type="radio" name="chat-del" checked={mode === 'all'} onChange={() => setMode('all')} />У всех участников</label>}
      <label className="flex items-center gap-2"><input type="radio" name="chat-del" checked={mode === 'me'} onChange={() => setMode('me')} />Только у меня</label>
    </div>
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{mode === 'all'
      ? '«У всех» — на месте сообщения строка «Сообщение удалено», вложение убирается, если на него больше нет ссылок.'
      : 'Сообщение исчезнет только из вашей ленты, у остальных останется.'}</p>
  </Dialog>;
}
