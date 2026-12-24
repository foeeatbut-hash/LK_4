import React from 'react';
import { Dialog, Empty } from '../ui';
import { projectCardService, type ProjectChange } from '../../services/projectCardService';

/** Кто, когда и какое поле карточки изменил */
export default function ProjectHistoryDialog({ projectId, projectName, onClose }: { projectId: string; projectName: string; onClose: () => void }) {
  const [rows, setRows] = React.useState<ProjectChange[] | null>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    let alive = true;
    projectCardService.history(projectId).then((r) => { if (alive) setRows(r); }, (e) => { if (alive) setError(e?.message || 'История не прочиталась'); });
    return () => { alive = false; };
  }, [projectId]);
  return (
    <Dialog title={`История карточки «${projectName}»`} width="max-w-3xl" onClose={onClose}>
      {error ? <p role="alert" className="fx-error">{error}</p>
        : !rows ? <p className="fx-hint">Загрузка…</p>
        : !rows.length ? <Empty title="Правок ещё не было" text="Здесь появится, кто и когда изменил поле, что было и что стало." />
        : (
          <table className="fx-table">
            <thead><tr><th>Когда</th><th>Кто</th><th>Поле</th><th>Было</th><th>Стало</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{new Date(r.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="whitespace-nowrap">{r.by || '—'}</td><td>{r.title}</td>
                  <td className="break-words max-w-[200px]">{r.was || '—'}</td><td className="break-words max-w-[200px]">{r.became || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </Dialog>
  );
}
