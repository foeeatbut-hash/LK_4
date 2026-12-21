import React from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Maximize2, FileText, Lock } from 'lucide-react';
import { useStore } from '../../store/store';
import { can } from '../../lib/permissions';
import { docflowCall } from '../../lib/docflowApi';
import { refOfLink } from '../../lib/docflowFiles';
import { fileRefHref, windowsFilesRequest, base64ToBytes, type WindowsFileContent, type WindowsFileRef } from '../../lib/windowsFiles';
import { saveBytes, reportSaveError } from '../../lib/saveToWindows';
import { archiveIssuedRevision } from '../../lib/docflowArchive';
import { useProjectDocs } from '../docflow/useProjectDocs';
import { useBindingLedger } from '../explorer/useProjectFolderBindings';
import IssueDialog from '../docflow/IssueDialog';
import CreateFilesDialog from '../docflow/CreateFilesDialog';
import AssignFileDialog from '../docflow/AssignFileDialog';
import ItemHistory, { useItemHistory } from '../vdr/ItemHistory';
import RemarksSheet from '../vdr/RemarksSheet';
import { fileDataChanges, pendingChangesNote, useIssuedChanges } from '../docflow/useIssuedChanges';
import { WindowsFileSession } from '../../screens/WindowsFileHost';
import type { DocLinkDto, IssueDto } from '../../../shared/docflow/links';
import { nextWorkingRevision } from '../../../shared/docflow/revisions';
import { exportFileName } from '../../../shared/docflow/archive';

/** Документ объекта программы, как его отдаёт сервер (server/docflowBindings.ts). */
interface BoundDoc {
  id: string; docType: string; objectLabel: string; itemId: string; objectGoneAt: string | null; itemGone: boolean;
  item: { id: string; registerId: string; cipher: string; title: string; vdrCode: string; revision: string; status: string } | null;
  file: DocLinkDto | null; issues: IssueDto[];
}
export interface OfficeDocType { code: string; label: string }

type Tab = 'doc' | 'remarks' | 'history';

/**
 * Панель «Офис» справа (решение владельца 20.12.2026, п. 9): документ того
 * объекта программы, где человек работает, — подбора Конструктора, таблицы
 * тегов, строки Документооборота. Здесь его создают по шаблону или привязывают
 * готовый файл, правят (тот же редактор документов, что открывает файл из
 * Проводника, — второго редактора нет), выгружают, выпускают и начинают новую
 * ревизию. Ревизия одна на документ и ведётся в ДО; сохранения — версии.
 * Если программа уже есть в ДО (строка реестра), привязки нет: документ — сама строка.
 */
export default function OfficeSidePanel({ projectId, program, objectId, objectLabel, docTypes, onClose }: {
  projectId: string; program: 'builder' | 'tags' | 'docflow'; objectId: string; objectLabel: string;
  /** Какие документы бывают у объекта: бланк, опросный лист… Первый — по умолчанию. */
  docTypes: OfficeDocType[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const user = useStore((s) => s.user);
  const canEdit = can(user, 'docflow.edit');
  const canIssue = can(user, 'docflow.issue');
  const canFiles = can(user, 'docflow.files');
  const { docs, reload: reloadDocs } = useProjectDocs([projectId]);
  const projectDocs = docs[projectId];
  const { bindings: folderBindings } = useBindingLedger(user?.id);
  const [bound, setBound] = React.useState<BoundDoc[]>([]);
  const [active, setActive] = React.useState(0);
  const [tab, setTab] = React.useState<Tab>('doc');
  const [registers, setRegisters] = React.useState<Array<{ id: string; name: string }>>([]);
  const [registerId, setRegisterId] = React.useState('');
  const [docType, setDocType] = React.useState(docTypes[0]?.code || '');
  const [dialog, setDialog] = React.useState<null | 'create' | 'copy' | 'assign' | 'issue'>(null);
  const [stale, setStale] = React.useState<Record<string, number>>({});
  const [openRef, setOpenRef] = React.useState<WindowsFileRef | null>(null);
  const [busy, setBusy] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');

  const load = React.useCallback(async () => {
    const query = program === 'docflow' ? `itemId=${encodeURIComponent(objectId)}` : `program=${program}&objectId=${encodeURIComponent(objectId)}`;
    const answer = await docflowCall<{ bindings: BoundDoc[] }>('GET', `/api/docflow/bindings?projectId=${encodeURIComponent(projectId)}&${query}`);
    if (!answer.ok) { setError(answer.data.error || 'Документ не загрузился'); return; }
    setBound(answer.data.bindings || []);
  }, [projectId, program, objectId]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    const onChanged = () => { void load(); };
    window.addEventListener('socket:vdr:changed', onChanged);
    return () => window.removeEventListener('socket:vdr:changed', onChanged);
  }, [load]);
  React.useEffect(() => {
    void fetch(`/api/vdr/registers?projectId=${encodeURIComponent(projectId)}`).then((r) => (r.ok ? r.json() : { registers: [] })).then((d) => {
      const list = (d.registers || []).map((r: any) => ({ id: r.id, name: r.name }));
      setRegisters(list); setRegisterId((cur) => cur || list[0]?.id || '');
    }).catch(() => undefined);
  }, [projectId]);

  // Строка ДО сама и есть документ: привязка не нужна
  const docflowRow = program === 'docflow' && projectDocs?.items[objectId];
  const current: BoundDoc | null = bound[active] || (docflowRow ? {
    id: '', docType: docflowRow.vdrCode, objectLabel, itemId: objectId, objectGoneAt: null, itemGone: false,
    item: { id: objectId, registerId: docflowRow.registerId, cipher: docflowRow.cipher, title: docflowRow.title, vdrCode: docflowRow.vdrCode, revision: docflowRow.revision, status: docflowRow.status },
    file: projectDocs?.links.find((l) => l.itemId === objectId && l.role === 'file' && !l.unlinkedAt && l.revision === docflowRow.revision) || null,
    issues: (projectDocs?.issues || []).filter((i) => i.itemId === objectId),
  } : null);
  const item = current?.item || null;
  const issued = !!item && !!current?.issues.some((i) => i.revision === item.revision);
  // Буква на кнопке «Начать ревизию B» — по схеме ревизий проекта, как её посчитает сервер
  const nextRev = item && projectDocs ? nextWorkingRevision(projectDocs.config.revisionRules, item.revision) : null;
  // Прежняя выпущенная ревизия с файлом: из неё новая ревизия берёт копию
  // После выпуска данные поменялись: та же проверка, что перед выпуском, — пометка «есть изменения для ревизии B»
  const issuedChanges = useIssuedChanges(projectId, issued ? current?.file : null, folderBindings, issued);
  const previousIssue = item ? [...(current?.issues || [])].reverse().find((i) => i.revision !== item.revision && i.linkId) || null : null;
  const statusLabel = (code: string) => projectDocs?.config.statuses.find((s) => s.code === code)?.label || code;
  const { history, error: historyError, reload: reloadHistory } = useItemHistory(item?.id || '');

  const refresh = () => { void load(); void reloadDocs(projectId); void reloadHistory(); };
  const run = async (label: string, action: () => Promise<string | void>) => {
    setBusy(label); setError(''); setMessage('');
    try { const done = await action(); if (done) setMessage(done); }
    catch (e: any) { setError(e?.message || 'Действие не выполнено'); }
    finally { setBusy(''); }
  };
  const fileRef = async (): Promise<WindowsFileRef> => {
    if (!current?.file) throw new Error('У документа нет файла текущей ревизии');
    const ref = await refOfLink(current.file, folderBindings);
    if (!ref) throw new Error('Папка документа не найдена на этом компьютере: привяжите её в Проводнике');
    return ref;
  };

  const create = () => run('Создаю документ…', async () => {
    const answer = await docflowCall<{ binding: BoundDoc }>('POST', '/api/docflow/bindings', { projectId, program, objectId, docType, objectLabel, registerId, titleRu: objectLabel });
    if (!answer.ok) throw new Error(answer.data.error || 'Документ не создан');
    await load(); await reloadDocs(projectId);
    setActive(bound.length);
    setDialog('create');
    return `Строка «${answer.data.binding.item?.title || objectLabel}» добавлена в реестр, ревизия ${answer.data.binding.item?.revision}. Теперь создайте файл по шаблону.`;
  });
  const exportCopy = () => run('Выгружаю…', async () => {
    const ref = await fileRef();
    const read = await windowsFilesRequest<WindowsFileContent>({ action: 'read', ref });
    if ('error' in read) throw new Error(read.error.message);
    // Выгрузка — копия: ревизия от неё не меняется. Имя «<шифр>_<ревизия>» (макет: «PDF с ревизией в имени»).
    // Допущение: PDF LKIN не собирает — в редакторе Офиса нет печати в PDF, на сервере нет конвертера;
    // выгружается исходный файл с ревизией в имени, PDF человек сохраняет из Word или Excel
    const name = exportFileName(item?.cipher || '', item?.revision || '', read.data.name);
    const saved = await saveBytes(name, base64ToBytes(read.data.base64));
    reportSaveError(saved, 'Копия не сохранилась');
    if (!saved.ok) return;
    return /\.pdf$/i.test(name) ? `Выгружено: ${name}. Ревизия не меняется.`
      : `Выгружено: ${name}. Ревизия не меняется. PDF LKIN пока не собирает: откройте файл в Word или Excel и сохраните его как PDF (Файл → Сохранить как → PDF), имя оставьте тем же.`;
  });
  const prepareIssue = () => run('Проверяю данные…', async () => {
    // Свежесть данных программы: не запрет, а строка «Данные изменились: N» в окне выпуска и отметка в ревизии
    const next: Record<string, number> = {};
    const count = item ? await fileDataChanges(projectId, current?.file, folderBindings) : null;
    if (item && count) next[item.id] = count;
    setStale(next); setDialog('issue');
  });
  const nextRevision = () => run('Начинаю новую ревизию…', async () => {
    if (!item) return;
    const answer = await docflowCall<{ item: { revision: string } }>('POST', `/api/vdr/items/${encodeURIComponent(item.id)}/issue-revision`, { kind: 'next', expectedRevision: item.revision });
    if (!answer.ok) throw new Error(answer.data.error || 'Новая ревизия не начата');
    const last = current?.issues[current.issues.length - 1];
    let note = '';
    if (last && projectDocs) {
      const done = await archiveIssuedRevision({ projectId, itemId: item.id, cipher: item.cipher || item.title, issue: last, link: projectDocs.links.find((l) => l.id === last.linkId), bindings: folderBindings });
      note = 'error' in done ? ` Архив ревизии ${last.revision} не сделан: ${done.error}` : ` Ревизия ${last.revision} — в «Архив ревизий».`;
    }
    refresh();
    // «Делаем ревизию B»: файл B — копия выпущенного файла A (окно создания с выбором «из прежней ревизии»)
    if (last?.linkId) setDialog('copy');
    return `Начата ревизия ${answer.data.item.revision}.${last?.linkId ? ` Подтвердите копию файла ревизии ${last.revision} в новый файл ${answer.data.item.revision}.` : ' Назначьте или создайте её файл.'}${note}`;
  });

  const docTypeLabel = (code: string) => docTypes.find((t) => t.code === code)?.label || code || 'Документ';
  const file = current?.file || null;
  return (
    <aside data-office-side-panel aria-label="Офис: документ объекта" className="flex h-full min-h-0 w-full flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <FileText className="h-4 w-4 shrink-0 text-emerald-600" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">Офис</div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">{file?.fileName || item?.title || objectLabel}</div>
        </div>
        {openRef && <button type="button" className="fx-btn fx-btn-quiet fx-btn-sm" title="Открыть документ в отдельном окне" onClick={() => navigate(fileRefHref(openRef))}><Maximize2 className="h-3.5 w-3.5" />Во весь экран</button>}
        <button type="button" className="fx-btn fx-btn-quiet fx-btn-sm" aria-label="Закрыть панель «Офис»" onClick={onClose}><X className="h-3.5 w-3.5" /></button>
      </div>

      {bound.length > 1 && (
        <div role="tablist" aria-label="Документы объекта" className="flex gap-1 border-b border-slate-200 px-3 py-1.5 dark:border-slate-800">
          {bound.map((b, i) => <button key={b.id} type="button" role="tab" aria-selected={i === active} className={`fx-btn fx-btn-sm ${i === active ? 'fx-btn-primary' : ''}`} onClick={() => { setActive(i); setOpenRef(null); }}>{docTypeLabel(b.docType)}</button>)}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        {!current ? (
          <div data-office-empty className="space-y-2">
            <p className="text-sm font-medium">У этого объекта ещё нет документа</p>
            <p className="text-slate-600 dark:text-slate-300">Документ появится строкой в реестре ДО с ревизией A. Файл создаётся по шаблону из настроек ДО, имя — по маске проекта, папка — рабочая.</p>
            {docTypes.length > 1 && <label className="fx-field"><span className="fx-label">Документ</span><select value={docType} onChange={(e) => setDocType(e.target.value)} className="fx-input">{docTypes.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></label>}
            <label className="fx-field"><span className="fx-label">Реестр</span>
              <select value={registerId} onChange={(e) => setRegisterId(e.target.value)} className="fx-input" disabled={!registers.length}>
                {registers.length ? registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>) : <option value="">В проекте нет реестра ДО</option>}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="fx-btn fx-btn-primary fx-btn-sm" disabled={!canEdit || !registerId || !!busy} onClick={create}>Создать документ</button>
            </div>
            {!canEdit && <p className="text-slate-500">Создать документ может пользователь с правом правки реестра ДО.</p>}
          </div>
        ) : (
          <>
            <div className="mb-2 space-y-0.5">
              <div className="flex items-baseline gap-2"><b className="font-medium">{item?.cipher || '—'}</b><span className="text-slate-500 dark:text-slate-400">ревизия {item?.revision} · {statusLabel(item?.status || '')}</span></div>
              <div className="text-slate-600 dark:text-slate-300">{item?.title}</div>
              {current.objectGoneAt && <p className="fx-note fx-note-warn">Объект удалён в программе. Документ и его ревизии остаются в реестре: аннулировать или оставить — решите в карточке строки.</p>}
              {current.itemGone && <p className="fx-note fx-note-warn">Строка реестра удалена.</p>}
            </div>
            <div role="tablist" aria-label="Разделы документа" className="mb-2 flex gap-1">
              {([['doc', 'Документ'], ['remarks', 'Замечания'], ['history', 'История']] as Array<[Tab, string]>).map(([t, label]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={`fx-btn fx-btn-sm ${tab === t ? 'fx-btn-primary' : ''}`} onClick={() => setTab(t)}>{label}</button>
              ))}
            </div>
            {tab === 'remarks' && item && <RemarksSheet itemId={item.id} revision={item.revision} canEdit={canEdit} cipher={item.cipher || item.title} />}
            {tab === 'history' && <ItemHistory history={history} error={historyError} statusLabel={statusLabel} />}
            {tab === 'doc' && item && (
              <div className="space-y-2">
                {file ? (
                  <p className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                    {file.locked && <Lock className="h-3.5 w-3.5 shrink-0" aria-label="Файл заперт" />}
                    <span className="min-w-0 break-all">{file.fileName}</span>
                  </p>
                ) : <p className="text-slate-500">У ревизии {item.revision} ещё нет файла.</p>}
                {file?.lostAt && <p className="fx-note fx-note-warn">Файл не найден на месте. Найдите его и привяжите снова или восстановите из «Архива ревизий» в рабочей папке.</p>}
                {issued && <p className="fx-note">Ревизия {item.revision} выпущена, файл заперт. Править можно только в новой ревизии{nextRev ? ` ${nextRev}` : ''}.</p>}
                {issued && pendingChangesNote(item.revision, nextRev, issuedChanges) && <p data-office-pending-changes className="fx-note fx-note-warn">{pendingChangesNote(item.revision, nextRev, issuedChanges)}</p>}
                <div className="flex flex-wrap gap-1.5">
                  {!file && previousIssue && <button type="button" data-office-copy-revision className="fx-btn fx-btn-primary fx-btn-sm" disabled={!canFiles || !!busy} onClick={() => setDialog('copy')} title={`Новый файл ревизии ${item.revision} — копия выпущенного файла ревизии ${previousIssue.revision}`}>Копия из ревизии {previousIssue.revision}</button>}
                  {!file && <button type="button" className={`fx-btn fx-btn-sm ${previousIssue ? '' : 'fx-btn-primary'}`} disabled={!canFiles || !!busy} onClick={() => setDialog('create')}>Создать файл по шаблону</button>}
                  {(!file || file.lostAt) && <button type="button" className="fx-btn fx-btn-sm" disabled={!canFiles || !!busy || !projectDocs} onClick={() => setDialog('assign')}>Привязать готовый файл</button>}
                  {file && !file.lostAt && <button type="button" className="fx-btn fx-btn-sm" disabled={!!busy} onClick={() => void run('Открываю…', async () => { setOpenRef(await fileRef()); })}>{issued ? 'Открыть для чтения' : 'Править'}</button>}
                  {file && !file.lostAt && <button type="button" className="fx-btn fx-btn-sm" disabled={!!busy} onClick={exportCopy} title="Копия файла с ревизией в имени: шифр_ревизия. Ревизия не меняется">Выгрузить</button>}
                  {file && !issued && <button type="button" className="fx-btn fx-btn-primary fx-btn-sm" disabled={!canIssue || !!busy || !projectDocs} onClick={prepareIssue}>Выпустить ревизию {item.revision}</button>}
                  {issued && <button type="button" data-office-next-revision className="fx-btn fx-btn-primary fx-btn-sm" disabled={!canIssue || !!busy || (!!projectDocs && !nextRev)} onClick={nextRevision}
                    title={projectDocs && !nextRev ? 'По схеме ревизий проекта следующей ревизии нет' : 'Выпущенный файл уйдёт в «Архив ревизий», новая ревизия получит его копию'}>{nextRev ? `Начать ревизию ${nextRev}` : 'Начать новую ревизию'}</button>}
                </div>
                <p className="text-slate-500 dark:text-slate-400">Сохранения документа — версии: они не выпускаются. Ревизию даёт Документооборот при выпуске.</p>
              </div>
            )}
          </>
        )}
        {busy && <p role="status" className="mt-2 text-slate-500">{busy}</p>}
        {message && <p role="status" className="mt-2 text-slate-700 dark:text-slate-300">{message}</p>}
        {error && <p role="alert" className="mt-2 text-rose-600 dark:text-rose-400">{error}</p>}
      </div>

      {openRef && tab === 'doc' && <div data-office-editor className="h-[60%] min-h-[280px] border-t border-slate-200 dark:border-slate-800"><WindowsFileSession key={JSON.stringify(openRef)} initial={openRef} /></div>}

      {(dialog === 'create' || dialog === 'copy') && item && <CreateFilesDialog projectId={projectId} itemIds={[item.id]} fromRevision={dialog === 'copy'} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'assign' && item && projectDocs && (
        <AssignFileDialog role="file" projectId={projectId} docs={projectDocs} bindings={folderBindings}
          row={{ id: item.id, registerId: item.registerId, registerName: '', contractorNo: item.cipher, ownerNo: '', vendorNo: '', titleRu: item.title, titleEn: '', vdrCode: item.vdrCode, revision: item.revision, status: item.status }}
          onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog === 'issue' && item && projectDocs && (
        <IssueDialog projectId={projectId} docs={projectDocs} bindings={folderBindings} itemIds={[item.id]} stale={stale}
          onClose={() => setDialog(null)} onDone={() => refresh()} />
      )}
    </aside>
  );
}
