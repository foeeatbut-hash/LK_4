/**
 * «Тегирование» → «Установки» → «Предложения КИП» (specs/tagging-design.md, «Автоподбор КИП»):
 * по составу установки LKIN предлагает приборы, которые обычно нужны такому составу. Теги сам
 * не создаёт: инженер отмечает нужные строки и нажимает «Принять» — они становятся черновиками
 * с пометкой «подобрано автоматически». Обязательные отмечены сразу. «Убрать» запоминается.
 */
import React from 'react';
import { Btn, Status } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { call, errorText } from '../../../tagging/api';
import type { KipObsolete, KipProposal } from '../../../tagging/internal';
import { lk } from './lkApi';

interface KipAnswer { proposals: KipProposal[]; obsolete: KipObsolete[]; dismissed: KipProposal[] }

export function KipProposals({ projectId, unitId, version, canEdit, onChanged }: { projectId: string; unitId: string; version: number; canEdit: boolean; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [data, setData] = React.useState<KipAnswer | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [open, setOpen] = React.useState(false);
  const [showHidden, setShowHidden] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let off = false;
    setData(null);
    call<KipAnswer>('GET', `${lk(projectId)}/kip?unitId=${encodeURIComponent(unitId)}`).then((r) => {
      if (off) return;
      setData(r);
      setPicked(new Set(r.proposals.filter((p) => p.required).map((p) => p.key)));
    }).catch(() => { if (!off) setData({ proposals: [], obsolete: [], dismissed: [] }); });
    return () => { off = true; };
  }, [projectId, unitId, version]);
  if (!data || (!data.proposals.length && !data.obsolete.length && !data.dismissed.length)) return null;

  const post = async (path: string, body: any, done: (r: any) => string) => {
    setBusy(true);
    try { const r = await call<any>('POST', `${lk(projectId)}/kip/${path}`, body); toast(done(r), 'success'); onChanged(); }
    catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const required = data.proposals.filter((p) => p.required).length;
  const toggle = (key: string) => setPicked((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  return (
    <div className="mx-3 mt-2 rounded border border-[var(--flux-line)] text-xs">
      <button type="button" className="flex w-full items-center gap-2 px-2 py-1.5 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="font-medium">Предложения КИП</span>
        <span className="tg-muted">{data.proposals.length ? `${data.proposals.length}, обязательных ${required}` : 'нет'}{data.obsolete.length ? ` · больше не нужны: ${data.obsolete.length}` : ''}</span>
        <span className="ml-auto tg-muted">{open ? 'Свернуть' : 'Показать'}</span>
      </button>
      {open && (
        <div className="border-t border-[var(--flux-line)] p-2 space-y-2">
          <p className="tg-muted">LKIN смотрит на состав установки и предлагает приборы по справочнику «Шаблоны КИП». Сам теги не создаёт: отметьте нужные и нажмите «Принять» — они станут черновиками.</p>
          {data.proposals.length > 0 && (
            <table className="fx-table w-full">
              <thead><tr><th /><th>Агрегат</th><th>Прибор</th><th>Назначение и место</th><th>Почему</th></tr></thead>
              <tbody>
                {data.proposals.map((p) => (
                  <tr key={p.key}>
                    <td><input type="checkbox" aria-label={`Принять ${p.kipCode} у ${p.ownerCode}`} checked={picked.has(p.key)} disabled={!canEdit || busy} onChange={() => toggle(p.key)} /></td>
                    <td><span className="tg-mono">{p.ownerCode}</span></td>
                    <td><span className="tg-mono">{p.kipCode}</span> {p.kipName}{p.required ? <> <Status tone="amber">обязательный</Status></> : <span className="tg-faint"> · по выбору</span>}</td>
                    <td className="whitespace-normal">{p.purpose}{p.place ? `, ${p.place}` : ''}</td>
                    <td className="whitespace-normal tg-muted">{p.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data.obsolete.length > 0 && (
            <div>
              <div className="fx-label mb-1">Подобранные раньше, больше не нужны</div>
              {data.obsolete.map((o) => <div key={o.positionId} className="tg-issue" data-sev="warning"><span><span className="tg-mono">{o.code}</span> — {o.reason}. Снимите позицию сами, если согласны.</span></div>)}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1">
            {data.proposals.length > 0 && <>
              <Btn size="sm" tone="primary" disabled={!canEdit || busy || !picked.size} onClick={() => post('accept', { unitId, keys: [...picked] }, (r) => `Черновые теги КИП: ${r.created.length}`)}>Принять отмеченные</Btn>
              <Btn size="sm" disabled={!canEdit || busy || !picked.size} onClick={() => post('dismiss', { keys: [...picked] }, (r) => `Убрано из предложений: ${r.dismissed}`)} title="Больше не предлагать эти приборы у этих агрегатов">Убрать отмеченные</Btn>
            </>}
            {data.dismissed.length > 0 && <Btn size="sm" tone="ghost" onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Скрыть убранные' : `Убранные: ${data.dismissed.length}`}</Btn>}
          </div>
          {showHidden && data.dismissed.map((p) => (
            <div key={p.key} className="flex items-center gap-2">
              <span className="tg-mono">{p.ownerCode}</span><span className="tg-mono">{p.kipCode}</span><span className="flex-1 truncate">{p.purpose}</span>
              <Btn size="sm" disabled={!canEdit || busy} onClick={() => post('restore', { keys: [p.key] }, () => 'Снова в предложениях')}>Вернуть</Btn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
