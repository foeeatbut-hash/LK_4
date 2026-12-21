/**
 * «Тегирование» → «Изменения XML» (решено 20.12: любое изменение смотрит человек). Теги держатся
 * за GUID: расход, мощность, модель, состав — «было → стало», отметка «видел» с комментарием.
 * Вентилятор удалили и выбрали заново (GUID новый) — вопрос «это тот же?».
 */
import React from 'react';
import { Btn, Empty } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { useModalStore } from '../../../store/modalStore';
import { call, errorText } from '../../../tagging/api';
import { lk } from './lkApi';

export function XmlChangesTab({ projectId, version, canEdit, onChanged }: { projectId: string; version: number; canEdit: boolean; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [data, setData] = React.useState<any>(null);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(() => call<any>('GET', `${lk(projectId)}/xml-changes`).then(setData).catch((e) => toast(errorText(e), 'error')), [projectId]);
  React.useEffect(() => { void load(); }, [load, version]);
  const act = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); await load(); onChanged(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const seen = (ids: string[]) => act(async () => {
    const comment = await useModalStore.getState().openPrompt('Видел, всё верно', 'Что проверено? Комментарий попадёт в журнал позиции.');
    if (!comment?.trim()) return;
    await call('POST', `${lk(projectId)}/xml-changes/ack`, { positionIds: ids, comment });
    toast('Отмечено «видел»', 'success');
  });
  const same = (positionId: string, elementId: string) => act(async () => {
    await call('POST', `${lk(projectId)}/xml-changes/relink`, { positionId, elementId });
    toast('Тег сохранён за новым узлом', 'success');
  });
  const remove = (positionId: string, code: string) => act(async () => {
    const reason = await useModalStore.getState().openPrompt('Снять позицию', `Позиции ${code} больше нет в XML. Выданный тег получит статус «снята», номер останется занятым. Причина:`, '', 'Удалена из расчёта ВЕРОСА');
    if (reason === null) return;
    await call('DELETE', `${lk(projectId)}/positions/${positionId}?reason=${encodeURIComponent(reason)}`);
  });
  const assignFresh = (systemId: string) => act(async () => {
    const r = await call<any>('POST', `${lk(projectId)}/assign`, { systemId });
    toast(`Черновые теги: ${r.created.length}`, 'success');
  });
  if (!data) return <div className="p-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="tg-skeleton" />)}</div>;
  const total = data.changed.length + data.gone.length + data.fresh.length;
  if (!total) return <div className="p-4"><Empty title="Изменений нет" text="Позиции совпадают с последним XML, который смотрел человек. Новый XML загружают в «Оборудовании» — изменения появятся здесь." /></div>;
  const asked = new Set(data.questions.map((q: any) => q.position.id));
  return (
    <div className="overflow-auto flex-1 p-3 space-y-4">
      <p className="text-sm tg-muted">Теги по GUID сохранены. Каждое изменение смотрит человек: утверждённая позиция с изменениями снова требует «видел».</p>
      {data.questions.map((q: any) => (
        <div key={q.position.id} className="fx-note fx-note-warn text-sm space-y-2">
          <div className="font-semibold">Вопрос: это тот же {q.position.name ? `«${q.position.name}»` : 'узел'}?</div>
          <div>Узел удалили и выбрали заново, поэтому GUID новый. LKIN нашёл похожий: «{q.candidate.name}» (совпадение параметров {Math.round(q.candidate.score * 100)} %).</div>
          {q.changes.length > 0 && <div className="text-xs">{q.changes.slice(0, 5).map((c: any) => `${c.key}: ${c.before || '—'} → ${c.after || '—'}`).join('; ')}</div>}
          <div className="flex gap-2">
            <Btn size="sm" tone="primary" disabled={!canEdit || busy} onClick={() => same(q.position.id, q.candidate.elementId)}>Да, тот же — оставить {q.position.code}</Btn>
            <Btn size="sm" disabled={!canEdit || busy} onClick={() => remove(q.position.id, q.position.code)}>Нет, новый — снять старый</Btn>
          </div>
        </div>
      ))}
      {data.changed.length > 0 && (
        <table className="fx-table w-full">
          <thead><tr><th>Тег</th><th>Что</th><th>Было</th><th>Стало</th><th /></tr></thead>
          <tbody>
            {data.changed.flatMap((c: any) => c.changes.map((x: any, i: number) => (
              <tr key={`${c.position.id}-${i}`}>
                <td>{i === 0 && <span className="tg-mono">{c.position.fullCode}</span>}</td>
                <td>{x.key}</td><td><span className="tg-removed-mark">{x.before || '—'}</span></td><td><span className="tg-changed-mark">{x.after || '—'}</span></td>
                <td className="text-right">{i === 0 && <Btn size="sm" disabled={!canEdit || busy} onClick={() => seen([c.position.id])}>Видел, всё верно</Btn>}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
      {data.changed.length > 1 && <Btn size="sm" disabled={!canEdit || busy} onClick={() => seen(data.changed.map((c: any) => c.position.id))}>Видел все изменения ({data.changed.length})</Btn>}
      {data.gone.filter((g: any) => !asked.has(g.position.id)).length > 0 && (
        <div>
          <div className="tg-h">Позиции нет в XML</div>
          {data.gone.filter((g: any) => !asked.has(g.position.id)).map((g: any) => (
            <div key={g.position.id} className="flex items-center gap-2 py-1 text-sm">
              <span className="tg-mono">{g.position.fullCode}</span><span className="tg-muted flex-1">{g.reason}</span>
              <Btn size="sm" disabled={!canEdit || busy} onClick={() => remove(g.position.id, g.position.code)}>{g.position.frozen ? 'Снять позицию' : 'Удалить черновик'}</Btn>
            </div>
          ))}
        </div>
      )}
      {data.fresh.length > 0 && (
        <div>
          <div className="tg-h">Новые позиции в XML</div>
          {data.fresh.map((f: any) => (
            <div key={f.elementId} className="flex items-center gap-2 py-1 text-sm">
              <span className="tg-mono">{f.unit.fullCode}</span><span className="flex-1">«{f.name}» — класс {f.classCode}, тега нет</span>
              <Btn size="sm" disabled={!canEdit || busy} onClick={() => assignFresh(f.unit.systemId)}>Дать черновой тег</Btn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
