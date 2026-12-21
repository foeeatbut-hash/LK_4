/**
 * «Тегирование» → «Входящие» (макет Tagging.dc.html): одна очередь всего, что ждёт человека.
 * Самое важное сверху: ошибки, изменения из XML, что ждёт утверждения, спорные пары сверки.
 * Клик ведёт прямо к строке на нужной вкладке.
 */
import React from 'react';
import { Btn, Empty, FilterSeg, Status } from '../../ui';
import { call, errorText } from '../../../tagging/api';
import { lk } from './lkApi';

export type LkTab = 'inbox' | 'units' | 'xml' | 'reconcile' | 'issue' | 'codes' | 'journal' | 'rules';
type Filter = 'all' | 'errors' | 'xml' | 'approve' | 'registry' | 'kip';

export function InboxTab({ projectId, version, goto }: { projectId: string; version: number; goto: (tab: LkTab, positionId?: string) => void }) {
  const [data, setData] = React.useState<any>(null);
  const [error, setError] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  React.useEffect(() => {
    let off = false;
    call<any>('GET', `${lk(projectId)}/inbox`).then((r) => { if (!off) { setData(r); setError(''); } }).catch((e) => { if (!off) setError(errorText(e)); });
    return () => { off = true; };
  }, [projectId, version]);
  if (error) return <div className="p-4"><div className="tg-issue" data-sev="error">{error}</div></div>;
  if (!data) return <div className="p-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="tg-skeleton" />)}</div>;
  const xmlCount = data.xml.changed + data.xml.gone + data.xml.fresh;
  const rows: Array<{ kind: Filter; what: string; tone: 'rose' | 'amber' | 'sky' | 'slate'; tag: string; text: string; label: string; go: () => void }> = [];
  for (const e of data.errors) rows.push({ kind: 'errors', what: 'Ошибка', tone: 'rose', tag: e.tag, text: e.message, label: 'Открыть', go: () => goto('units', e.positionId) });
  for (const x of data.xml.items) rows.push({ kind: 'xml', what: 'Изменение', tone: 'amber', tag: x.tag, text: x.text, label: 'Посмотреть', go: () => goto('xml') });
  for (const u of data.toApprove) rows.push({ kind: 'approve', what: 'Утвердить', tone: 'sky', tag: u.code, text: `${u.positions} позиций, черновиков ${u.drafts}${u.errors ? `, ошибок ${u.errors}` : ', ошибок нет'}${u.warnings ? `, предупреждений ${u.warnings}` : ''}.`, label: 'Открыть', go: () => goto('units', u.unitId) });
  if (data.registry) rows.push({ kind: 'registry', what: 'Сверка', tone: 'amber', tag: data.registry.fileName, text: `Реестр проектировщика: ждут решения ${data.registry.disputed} строк. Ведёт ${data.registry.by || '—'}.`, label: 'К сверке', go: () => goto('reconcile') });
  for (const k of data.kip || []) rows.push({ kind: 'kip', what: 'КИП', tone: k.required ? 'amber' : 'slate', tag: k.code, text: `Предложения КИП по составу установки: обязательных ${k.required}, по выбору ${k.optional}.`, label: 'Открыть', go: () => goto('units', k.unitId) });
  for (const s of data.untaggedSystems) rows.push({ kind: 'approve', what: 'Без тегов', tone: 'slate', tag: s.name, text: 'Установка из «Оборудования» ещё без внутренних тегов.', label: 'Присвоить', go: () => goto('units') });
  const shown = filter === 'all' ? rows : rows.filter((r) => r.kind === filter);
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="fx-tools px-3">
        <FilterSeg<Filter> label="Что показать" value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'Все', count: rows.length }, { value: 'errors', label: 'Ошибки', count: data.errors.length, hint: 'Не дают утвердить' },
          { value: 'xml', label: 'Изменения из XML', count: xmlCount }, { value: 'approve', label: 'Ждут утверждения', count: data.toApprove.length },
          { value: 'registry', label: 'Спорные пары', count: data.registry?.disputed || 0 },
          { value: 'kip', label: 'Предложения КИП', count: (data.kip || []).length },
        ]} />
      </div>
      {!shown.length ? <div className="p-4"><Empty title="Ничего не ждёт" text="Ошибок, изменений из XML и неутверждённых тегов нет." /></div> : (
        <div className="overflow-auto flex-1">
          <table className="fx-table w-full">
            <thead><tr><th>Что</th><th>Позиция</th><th>Суть</th><th /></tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i}>
                  <td><Status tone={r.tone}>{r.what}</Status></td>
                  <td><span className="tg-mono">{r.tag}</span></td>
                  <td className="whitespace-normal">{r.text}</td>
                  <td className="text-right"><Btn size="sm" onClick={r.go}>{r.label}</Btn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
