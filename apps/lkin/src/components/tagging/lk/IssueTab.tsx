/**
 * «Тегирование» → «Выдача»: что можно отдать сейчас и что мешает (макет Tagging.dc.html).
 *  • JSON для Екуба — можно всегда; черновые теги уходят с отметкой «черновик», это не выдача;
 *  • выдача наружу (КП, опросный лист, реестр, Excel) замораживает номера навсегда; есть
 *    черновики — окно-предупреждение «Утвердить сейчас / Выгрузить с пометкой / Отмена».
 */
import React from 'react';
import * as XLSX from 'xlsx';
import { Btn, Dialog, Empty, Field, Input, Select } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { call, errorText } from '../../../tagging/api';
import { reportSaveError, saveBlob, saveText } from '../../../lib/saveToWindows';
import { fmtDate, KIND_TITLE, lk, type LkState } from './lkApi';
import type { LkTab } from './InboxTab';

export function IssueTab({ projectId, state, version, canEdit, onChanged, goto }: { projectId: string; state: LkState; version: number; canEdit: boolean; onChanged: () => void; goto: (t: LkTab) => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [batches, setBatches] = React.useState<any[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [dialog, setDialog] = React.useState(false);
  const [drafts, setDrafts] = React.useState<{ count: number; body: any } | null>(null);
  React.useEffect(() => { call<any>('GET', `${lk(projectId)}/issues`).then((r) => setBatches(r.batches)).catch(() => undefined); }, [projectId, version]);
  const live = state.positions.filter((p) => p.status !== 'void');
  const units = live.filter((p) => p.level === 'unit');
  const ready = units.filter((u) => live.filter((p) => p.unitNo === u.unitNo).every((p) => p.approvedAt));
  const draftUnits = units.filter((u) => !ready.includes(u));
  const errors = state.issues.filter((i) => i.severity === 'error');

  const json = async () => {
    setBusy(true);
    try {
      const r = await call<any>('POST', `${lk(projectId)}/export/json`, {});
      // Файл на установку с именем от GUID установки; установок несколько — один zip
      const files: Array<{ name: string; json: any }> = Array.isArray(r.files) ? r.files : [];
      const res = r.zipBase64
        ? await saveBlob(r.zipName || `${state.projectCode || 'проект'}-екуб.zip`, new Blob([Uint8Array.from(atob(r.zipBase64), (c) => c.charCodeAt(0))], { type: 'application/zip' }), { title: 'JSON для Екуба' })
        : files.length === 1
          ? await saveText(files[0].name, JSON.stringify(files[0].json, null, 2), { title: 'JSON для Екуба' })
          : await saveText(`${state.projectCode || 'проект'}-теги-екуб.json`, JSON.stringify(r.json, null, 2), { title: 'JSON для Екуба' });
      reportSaveError(res);
      const what = files.length > 1 ? `Архив с ${files.length} файлами установок сохранён` : 'JSON сохранён';
      if (res.ok) toast(r.drafts ? `${what}: черновиков с отметкой — ${r.drafts}` : what, 'success');
      onChanged();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const doIssue = async (body: any) => {
    setBusy(true);
    try {
      const r = await call<any>('POST', `${lk(projectId)}/issue`, body);
      // В файле: полный тег, позиция, тег проекта и пометка «не утверждён» в строке черновика
      const aoa = [['Тег', 'Позиция', 'Тег проекта', 'Состояние'], ...r.rows.map((p: any) => [p.fullCode, p.name, p.projectTag, p.approvedAt ? 'утверждён' : 'не утверждён'])];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Теги');
      const blob = new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const res = await saveBlob(`${state.projectCode || 'проект'}-теги-${KIND_TITLE[body.kind] || 'выдача'}.xlsx`, blob, { title: 'Выдача тегов' });
      reportSaveError(res);
      toast(`Выдача записана: тегов ${r.batch.total}${r.drafts ? `, из них не утверждены ${r.drafts}` : ''}. Номера заморожены`, 'success');
      setDialog(false); setDrafts(null); onChanged();
    } catch (e: any) {
      if (e?.status === 409 && /неутверждённых/.test(e.message)) { const m = /(\d+)/.exec(e.message); setDrafts({ count: Number(m?.[1] || 0), body }); }
      else toast(errorText(e), 'error');
    } finally { setBusy(false); }
  };
  return (
    <div className="overflow-auto flex-1 p-3 space-y-4">
      <p className="text-sm tg-muted">Что можно отдать сейчас и что мешает.</p>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        <section className="fx-set-group p-3 border border-[var(--flux-line)] rounded">
          <div className="tg-h">JSON для Екуба</div>
          <p className="text-xs tg-muted mb-2">Можно всегда. Черновые теги уходят с отметкой «черновик». Это не выдача: номера не замораживаются. Файл на установку, имя файла — GUID установки; установок несколько — один архив zip.</p>
          <Btn disabled={!canEdit || busy || !live.length} onClick={json}>Сформировать JSON</Btn>
        </section>
        <section className="fx-set-group p-3 border border-[var(--flux-line)] rounded">
          <div className="tg-h">Спецификация, опросный лист</div>
          <p className="text-xs tg-muted mb-2">{ready.length ? `${ready.map((u) => u.code).join(', ')} готовы. ` : ''}{draftUnits.length ? `${draftUnits.map((u) => u.code).join(', ')} — черновики, при выдаче будет окно-предупреждение.` : ''}</p>
          <Btn tone="primary" disabled={!canEdit || busy || !live.length} onClick={() => setDialog(true)}>Выдать…</Btn>
        </section>
        {errors.length > 0 && (
          <section className="fx-set-group p-3 border border-[var(--flux-line)] rounded">
            <div className="tg-h">Мешает</div>
            <p className="text-xs mb-2">Ошибок: {errors.length}. {errors.slice(0, 2).map((e) => e.message).join(' ')}</p>
            <Btn size="sm" onClick={() => goto('inbox')}>К входящим</Btn>
          </section>
        )}
      </div>
      <div>
        <div className="tg-h">Журнал выдач</div>
        {!batches.length ? <Empty title="Выдач ещё не было" /> : (
          <table className="fx-table w-full">
            <thead><tr><th>Когда</th><th>Что</th><th>Кому</th><th>Кто</th><th>Теги</th></tr></thead>
            <tbody>{batches.map((b) => <tr key={b.id}><td>{fmtDate(b.createdAt)}</td><td>{KIND_TITLE[b.kind] || b.kind}{b.reissue ? <span className="text-xs tg-muted" title={b.reissueNote || ''}> · к переизданию</span> : null}</td><td>{b.target || '—'}</td><td>{b.createdByName}</td><td>{b.total}{b.drafts ? `, из них ${b.drafts} черновик` : b.external ? ', все утверждены' : ''}</td></tr>)}</tbody>
          </table>
        )}
      </div>
      {dialog && <IssueDialog busy={busy} onClose={() => setDialog(false)} onIssue={(b) => doIssue(b)} />}
      {drafts && (
        <Dialog title="В выгрузке есть черновики" onClose={() => setDrafts(null)} busy={busy}
          footer={<><Btn onClick={() => setDrafts(null)}>Отмена</Btn><Btn onClick={() => { setDrafts(null); setDialog(false); goto('units'); }}>Утвердить сейчас</Btn><Btn tone="primary" disabled={busy} onClick={() => doIssue({ ...drafts.body, drafts: 'mark' })}>Выгрузить с пометкой «не утверждён»</Btn></>}>
          <p className="text-sm">В выгрузке {drafts.count} неутверждённых тегов. Выгрузка с пометкой замораживает их номера, но они остаются черновиками до утверждения.</p>
        </Dialog>
      )}
    </div>
  );
}

function IssueDialog({ busy, onClose, onIssue }: { busy: boolean; onClose: () => void; onIssue: (b: any) => void }) {
  const [kind, setKind] = React.useState('kp');
  const [target, setTarget] = React.useState('');
  const [docRef, setDocRef] = React.useState('');
  return (
    <Dialog title="Выдать теги наружу" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={busy} onClick={() => onIssue({ kind, target, docRef })}>Выдать</Btn></>}>
      <div className="space-y-3">
        <Field label="Документ"><Select value={kind} onChange={setKind} options={['kp', 'questionnaire', 'registry', 'request', 'excel'].map((k) => ({ value: k, label: KIND_TITLE[k] }))} /></Field>
        <Field label="Кому"><Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Напр. Заказчик" /></Field>
        <Field label="Номер или ревизия документа"><Input value={docRef} onChange={(e) => setDocRef(e.target.value)} placeholder="Напр. КП-25017 ред. 2" /></Field>
        <p className="text-xs tg-muted">После выдачи номера заморожены навсегда: позицию нельзя удалить, только снять.</p>
      </div>
    </Dialog>
  );
}
