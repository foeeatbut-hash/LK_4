/**
 * «Тегирование» → «Журнал»: кто, когда и что сделал с тегами проекта (статусы, «видел»,
 * выдачи, пакеты реестра, справочник кодов).
 */
import React from 'react';
import { Empty } from '../../ui';
import { call, errorText } from '../../../tagging/api';
import { fmtDate, lk } from './lkApi';

const WHAT: Record<string, string> = {
  'lk.created': 'Тег выдан', 'lk.status': 'Статус', 'lk.seen': '«Видел»', 'lk.deleted': 'Черновик удалён', 'lk.renumbered': 'Перенумеровано', 'lk.issued': 'Выдан наружу',
  'lk.xml-seen': 'Изменение XML просмотрено', 'lk.relinked': 'Новый узел XML', 'lk.project-tag': 'Проектный тег', 'lk.changed': 'Изменено', 'lk.class': 'Справочник кодов',
  'lk.import-planned': 'Реестр: сверка', 'lk.import-applied': 'Реестр: пакет применён', 'lk.import-rolledback': 'Реестр: пакет откачен',
};

export function JournalTab({ projectId, version }: { projectId: string; version: number }) {
  const [rows, setRows] = React.useState<any[] | null>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => { call<any>('GET', `${lk(projectId)}/journal`).then((r) => setRows(r.history)).catch((e) => setError(errorText(e))); }, [projectId, version]);
  if (error) return <div className="p-4"><div className="tg-issue" data-sev="error">{error}</div></div>;
  if (!rows) return <div className="p-4"><div className="tg-skeleton" /></div>;
  if (!rows.length) return <div className="p-4"><Empty title="Журнал пуст" text="Здесь появятся присвоение тегов, утверждения, выдачи и пакеты реестра." /></div>;
  const text = (h: any) => {
    if (h.kind === 'lk.status') return `${h.before?.status || '—'} → ${h.after?.status || '—'}`;
    if (h.kind === 'lk.created') return h.after?.code || '';
    if (h.kind === 'lk.renumbered') return `${h.before?.code} → ${h.after?.code}`;
    if (h.kind === 'lk.project-tag') return `${h.before?.projectTag || '—'} → ${h.after?.projectTag || '—'}`;
    if (h.kind === 'lk.class') return `${h.after?.code || ''} ${h.after?.name || ''}`;
    return '';
  };
  return (
    <div className="overflow-auto flex-1">
      <table className="fx-table w-full">
        <thead><tr><th>Когда</th><th>Что</th><th>Подробности</th><th>Кто</th><th>Комментарий</th></tr></thead>
        <tbody>{rows.map((h) => <tr key={h.id}><td>{fmtDate(h.at)}</td><td>{WHAT[h.kind] || h.kind}</td><td className="tg-mono">{text(h)}</td><td>{h.userName || '—'}</td><td className="whitespace-normal">{h.reason}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
