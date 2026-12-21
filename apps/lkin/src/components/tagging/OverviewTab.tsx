/**
 * Обзор: привязка схем к типам объектов проекта и то, что требует внимания.
 */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Btn, Empty, IconBtn, Input, Select, Status } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { base, call, errorText, type BindingInfo, type ItemsResponse, type Overview } from '../../tagging/api';
import { compareVersion } from '../../tagging/engine';
import type { Perms } from './SchemeBuilder';

export type TabId = 'overview' | 'schemes' | 'dicts' | 'stand' | 'changes' | 'transfer';

export function OverviewTab({ projectId, overview, perms, goto, onChanged }: { projectId: string; overview: Overview; perms: Perms; goto: (t: TabId, id?: string) => void; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [rows, setRows] = React.useState<BindingInfo[]>(overview.bindings);
  const [sum, setSum] = React.useState<ItemsResponse['summary'] | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setRows(overview.bindings), [overview.bindings]);
  React.useEffect(() => {
    let off = false;
    call<ItemsResponse>('GET', `${base(projectId)}/items?limit=1`).then((r) => { if (!off) setSum(r.summary); }).catch(() => undefined);
    return () => { off = true; };
  }, [projectId, overview.counts.items]);

  const dirty = JSON.stringify(rows) !== JSON.stringify(overview.bindings);
  const schemeById = new Map(overview.schemes.map((s) => [s.id, s]));
  const latest = (id: string) => schemeById.get(id)?.versions.filter((v) => v.status === 'published').sort((a, b) => compareVersion(b.version, a.version))[0];

  const save = async () => {
    setBusy(true);
    try { await call('PUT', `${base(projectId)}/bindings`, { bindings: rows }); toast('Привязки сохранены', 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const seed = async () => {
    setBusy(true);
    try { const r = await call<{ schemes: number; items: number }>('POST', `${base(projectId)}/seed-demo`, {}); toast(`Заведено схем: ${r.schemes}, позиций стенда: ${r.items}`, 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  const attention: Array<{ text: string; tone: 'amber' | 'rose' | 'sky'; go?: () => void; label?: string }> = [];
  for (const m of overview.bindingIssues) attention.push({ text: m, tone: 'rose', go: undefined });
  for (const s of overview.schemes.filter((x) => x.projectId && !x.archived)) {
    const d = s.versions.find((v) => v.status === 'draft');
    if (d) attention.push({ text: `У схемы «${s.name}» есть черновик ${d.version}`, tone: 'sky', go: () => goto('schemes', s.id), label: 'Открыть' });
  }
  for (const b of rows) {
    const l = latest(b.schemeId);
    if (b.pinnedVersion && l && compareVersion(l.version, b.pinnedVersion) > 0) attention.push({ text: `Тип «${b.objectType}» закреплён на ${b.pinnedVersion}, опубликована ${l.version}`, tone: 'amber', go: () => goto('changes'), label: 'Рассчитать изменения' });
  }
  if (sum?.errors) attention.push({ text: `На стенде ошибок: ${sum.errors}`, tone: 'rose', go: () => goto('stand'), label: 'Показать' });
  if (sum?.exceptions) attention.push({ text: `Исключений из правил: ${sum.exceptions}`, tone: 'sky', go: () => goto('stand'), label: 'Показать' });

  if (!overview.schemes.length) {
    return (
      <div className="p-4"><Empty title="В проекте нет правил тегирования" text="Начните с демонстрационного набора по процедуре PDH2 или создайте первую схему на вкладке «Схемы».">
        <div className="flex gap-2 mt-2"><Btn tone="primary" onClick={seed} disabled={!perms.scheme || busy}>Завести пример PDH2</Btn><Btn onClick={() => goto('schemes')}>Создать схему</Btn></div>
      </Empty></div>
    );
  }

  return (
    <div className="tg-cols !grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] overflow-auto">
      <div className="tg-block">
        <div className="tg-h">Привязка схем к типам объектов
          <span className="ml-auto flex gap-2">
            {perms.scheme && <Btn size="sm" onClick={() => setRows([...rows, { objectType: '', discipline: '', schemeId: overview.schemes.find((s) => !s.archived)?.id || '', pinnedVersion: '', isDefault: false }])}><Plus size={14} />Добавить</Btn>}
            {perms.scheme && <Btn tone="primary" size="sm" onClick={save} disabled={!dirty || busy}>Сохранить</Btn>}
          </span>
        </div>
        <table className="fx-table" style={{ tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: 150 }} /><col style={{ width: 120 }} /><col /><col style={{ width: 180 }} /><col style={{ width: 40 }} /></colgroup>
          <thead><tr><th>Тип объекта</th><th>Дисциплина</th><th>Схема</th><th>Версия</th><th /></tr></thead>
          <tbody>
            {rows.map((b, i) => {
              const s = schemeById.get(b.schemeId);
              const pubs = (s?.versions || []).filter((v) => v.status === 'published');
              const set = (patch: Partial<BindingInfo>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <tr key={i}>
                  <td><Input disabled={!perms.scheme} value={b.objectType} onChange={(e) => set({ objectType: e.target.value })} aria-label="Тип объекта" /></td>
                  <td><Input disabled={!perms.scheme} value={b.discipline} placeholder="любая" onChange={(e) => set({ discipline: e.target.value })} aria-label="Дисциплина" /></td>
                  <td><Select disabled={!perms.scheme} value={b.schemeId} onChange={(v) => set({ schemeId: v, pinnedVersion: '' })} options={overview.schemes.filter((x) => !x.archived).map((x) => ({ value: x.id, label: x.name }))} aria-label="Схема" /></td>
                  <td><Select disabled={!perms.scheme} value={b.pinnedVersion} onChange={(v) => set({ pinnedVersion: v })} options={[{ value: '', label: `Последняя${latest(b.schemeId) ? ` (${latest(b.schemeId)!.version})` : ''}` }, ...pubs.map((v) => ({ value: v.version, label: `Закрепить ${v.version}` }))]} aria-label="Версия" /></td>
                  <td>{perms.scheme && <IconBtn label="Убрать привязку" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={14} /></IconBtn>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <div className="tg-muted p-3">Привязок нет: позиции этого проекта не получат схему.</div>}
        <div className="fx-hint mt-2">«Последняя» — позиции нумеруются по новой опубликованной версии сразу; закреплённая версия меняется только вашим решением и расчётом миграции.</div>
      </div>
      <div className="tg-block">
        <div className="tg-h">Что требует внимания</div>
        {!attention.length && <div className="tg-muted">Всё в порядке: конфликтов, черновиков и просроченных исключений нет.</div>}
        {attention.map((a, i) => (
          <div key={i} className="flex items-center gap-2 min-h-8 border-b border-[var(--flux-line)]">
            <Status tone={a.tone}>{a.text}</Status>
            {a.go && <Btn tone="ghost" size="sm" className="ml-auto" onClick={a.go}>{a.label}</Btn>}
          </div>
        ))}
        <div className="tg-h mt-6">Сводка</div>
        <div className="flex flex-col">
          {[['Схем в проекте и библиотеке', overview.schemes.length], ['Справочников', overview.dictionaries.length], ['Позиций на стенде', overview.counts.items], ['Псевдонимов старых тегов', overview.counts.aliases], ['Расчётов миграции', overview.counts.migrations]].map(([k, v]) => (
            <div key={String(k)} className="flex justify-between min-h-8 items-center border-b border-[var(--flux-line)]"><span>{k}</span><span className="tg-mono">{v}</span></div>
          ))}
        </div>
        <div className="fx-hint mt-3">Контракт для программы «Теги»: {overview.contract}</div>
      </div>
    </div>
  );
}
