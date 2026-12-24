import { useMemo, useState } from 'react';
import { countOf } from '../../lib/plural';
import { Empty, Input, Status, Switch } from '../ui';

export interface UserProject { id: string; name: string; code: string; status: string; open: boolean; members: number; member: boolean }
export interface UserProjectsReply { seesAll: boolean; mayEdit: boolean; projects: UserProject[] }

/**
 * Доступ к проектам. Проект без участников открыт всем, поэтому здесь включают и
 * выключают только закрытые, а открытые перечислены отдельно, без переключателя.
 */
export default function UserProjects({ reply, error, picked, onPick, allAccess, disabled }: {
  reply: UserProjectsReply | null; error: string;
  /** Решения, ещё не сохранённые: проект → пускать или нет */
  picked: Record<string, boolean>;
  onPick: (id: string, on: boolean) => void;
  allAccess: boolean;
  disabled?: boolean;
}) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (reply?.projects || []).filter((p) => !needle || `${p.name} ${p.code}`.toLowerCase().includes(needle));
  }, [reply, q]);
  if (error) return <p className="fx-error" role="alert">{error}</p>;
  if (allAccess) return <Empty title="Администратор видит все проекты" text="Состав участников на него не действует." />;
  if (!reply) return <Empty title="Загрузка…" />;
  if (!reply.projects.length) return <Empty title="Проектов пока нет" />;
  const closed = shown.filter((p) => !p.open);
  const open = shown.filter((p) => p.open);
  return (
    <div>
      {reply.projects.length > 8 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название или код проекта" aria-label="Поиск проекта" className="mb-2" />}
      {!reply.mayEdit && <p className="fx-note fx-note-warn">Состав проектов меняет администратор с правом «Управление проектами».</p>}
      <div className="fx-label mt-1">Закрытые проекты</div>
      {closed.length === 0 && <p className="fx-note">{q ? 'Не найдены.' : 'Нет: все проекты открыты всем.'}</p>}
      {closed.map((p) => {
        const on = picked[p.id] ?? p.member;
        return (
          <div key={p.id} className="fx-set-row">
            <div className="fx-set-text">{p.name}<div className="fx-set-desc">{[p.code, countOf(p.members, 'участник')].filter(Boolean).join(' · ')}</div></div>
            <Switch checked={on} onChange={(v) => onPick(p.id, v)} label={`Доступ к проекту: ${p.name}`} disabled={disabled || !reply.mayEdit} />
          </div>
        );
      })}
      {open.length > 0 && <>
        <div className="fx-label mt-4">Открыты всем</div>
        <p className="fx-note">Чтобы ограничить такой проект, задайте его участников в разделе «Проекты».</p>
        {open.map((p) => <div key={p.id} className="fx-set-row"><div className="fx-set-text">{p.name}{p.code && <div className="fx-set-desc">{p.code}</div>}</div><Status tone="emerald">виден</Status></div>)}
      </>}
    </div>
  );
}
