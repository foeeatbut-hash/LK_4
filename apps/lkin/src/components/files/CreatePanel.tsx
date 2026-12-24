import React from 'react';
import { useUploadStore } from '../../store/uploadStore';
import { WindowDialog } from '../ui/WindowDialog';
import { FileSpreadsheet, FileText, FileArchive, Folder, FolderPlus, Upload } from 'lucide-react';
import type { MenuItem } from '../ContextMenu';
import { useToastStore } from '../../store/toastStore';
import { isServerExplorer, windowsFilesRequest, type WindowsFileRef } from '../../lib/windowsFiles';
import {
  CREATE_KINDS, DEFAULT_NAME, createEntry, createTitle, createdMessage, isCreated, validateName,
  type BridgeRequest, type CreateKind, type CreateOutcome, type CreatePlace,
} from './createEntry';

/**
 * Панель «Создать»: одна на Проводник и рабочий стол, набор — `CREATE_KINDS`.
 * В Проводнике объект появляется сразу под обычным именем, а имя правят на его
 * месте в списке, как в Windows: окна с вопросом и строки, сдвигающей список, нет.
 */

const ICONS: Record<CreateKind, React.ReactNode> = {
  folder: <Folder />, doc: <FileText />, sheet: <FileSpreadsheet />, text: <FileText />, archive: <FileArchive />,
};
type Pick = (place: CreatePlace, kind: CreateKind) => void;

/** Пункты «Создать»; загрузка с компьютера стоит рядом там, где её есть куда вести */
export function createSections(pick: Pick, upload?: () => void): MenuItem[] {
  return [...CREATE_KINDS.map(({ kind, label }) => ({ label, icon: ICONS[kind], onClick: () => pick('windows', kind) })), ...(upload ? [{ label: 'Загрузить файл…', icon: <Upload />, separated: true, onClick: upload }] : [])];
}

/** Один пункт «Создать ▸» */
export const createMenuItem = (pick: Pick, upload?: () => void): MenuItem => ({ label: 'Создать', icon: <FolderPlus />, items: createSections(pick, upload) });

type Creating = { place: CreatePlace; kind: CreateKind; parent: WindowsFileRef };

/**
 * Состояние панели: какой объект создаётся и под каким именем, само создание и
 * разметка (окно имени). Экран отдаёт папку-родителя и
 * решает, что делать после — обновить список, открыть файл, выделить новое.
 */
export function useCreatePanel({ parent, where, onCreated, inline = false, upload: canUpload = true, request = windowsFilesRequest }: {
  /** Папка, в которой создаём; null — пока папка не открыта */
  parent: WindowsFileRef | null;
  /** Создать сразу под обычным именем; имя окно даёт поправить на месте строки */
  inline?: boolean;
  /** Показывать «Загрузить файл…» */
  upload?: boolean;
  /** Как назвать место в сообщении об удаче: «на рабочем столе Windows», «в Windows» */
  where?: string;
  /** Объект создан: перечитать список */
  onCreated: (outcome: CreateOutcome) => void | Promise<void>;
  request?: BridgeRequest;
}) {
  const addToast = useToastStore((state) => state.addToast);
  const [creating, setCreating] = React.useState<Creating | null>(null);
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const nameRef = React.useRef<HTMLInputElement>(null);

  const working = React.useRef(false);
  const create = async (task: Creating, title: string) => {
    if (working.current) return;
    working.current = true; setBusy(true);
    try {
      const outcome = await createEntry(request, { ...task, name: title });
      if (!isCreated(outcome)) { addToast('message' in outcome ? outcome.message : 'Не удалось создать.', 'error'); return; }
      setCreating(null);
      if (!inline) addToast(createdMessage(outcome, where), 'success');
      await onCreated(outcome);
    } finally { working.current = false; setBusy(false); }
  };
  const createRef = React.useRef(create); createRef.current = create;
  const pick = React.useCallback((place: CreatePlace, kind: CreateKind) => {
    if (!parent) return;
    const task = { place, kind, parent: { ...parent } };
    if (inline) { void createRef.current(task, DEFAULT_NAME[kind]); return; }
    setName(DEFAULT_NAME[kind]); setCreating(task);
  }, [parent, inline]);
  React.useEffect(() => { if (creating) { nameRef.current?.focus(); const end = name.lastIndexOf('.'); nameRef.current?.setSelectionRange(0, end > 0 ? end : name.length); } }, [creating]);

  React.useEffect(() => { setCreating(null); }, [parent?.rootId, parent?.relativePath, parent?.draftId]);
  const submit = async () => {
    if (!creating) return;
    const problem = validateName(name);
    if (problem) { addToast(problem, 'error'); return; }
    await create(creating, name);
  };

  // Загрузка выбранных файлов в открытую папку: частями, с докачкой и вопросом при совпадении имён (uploadStore)
  const fileInput = React.useRef<HTMLInputElement>(null);
  const upload = React.useCallback(() => { if (parent) fileInput.current?.click(); }, [parent]);
  const onFiles = async (files: FileList | null) => {
    if (!parent || !files?.length) return;
    useUploadStore.getState().enqueue(Array.from(files).map((file) => ({ file, target: { rootId: parent.rootId, path: parent.relativePath } })));
    if (fileInput.current) fileInput.current.value = '';
  };
  const offer = canUpload && isServerExplorer() ? upload : undefined;
  const element = <>
    {/* Поле есть только у панели с открытой папкой: у остальных панелей (черновики) загружать некуда */}
    {parent && isServerExplorer() && <input ref={fileInput} type="file" multiple hidden aria-label="Загрузить файл" data-testid="explorer-upload" onChange={(event) => void onFiles(event.target.files)} />}
    {creating && <NameDialog kind={creating.kind} name={name} setName={setName} inputRef={nameRef} busy={busy} onSubmit={() => void submit()} onCancel={() => setCreating(null)} />}
  </>;

  return {
    pick, element, busy,
    /** Окно имени открыто: список позади не должен ловить клавиши */
    open: !!creating,
    sections: () => createSections(pick, offer),
    menuItem: () => createMenuItem(pick, offer),
    upload,
  };
}

function NameDialog({ kind, name, setName, inputRef, busy, onSubmit, onCancel }: {
  kind: CreateKind; name: string; setName: (value: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>; busy: boolean; onSubmit: () => void; onCancel: () => void;
}) {
  return <WindowDialog onClose={onCancel} label={createTitle(kind)} resizable={false}
    className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-md dark:border-dark-border dark:bg-dark-surface">
      <h2 id="windows-create-title" data-dialog-drag className="text-lg font-semibold">{createTitle(kind)}</h2>
      <label className="mt-4 block text-sm">Имя<input ref={inputRef} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') onSubmit(); if (event.key === 'Escape') onCancel(); }} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-dark-border dark:bg-dark-bg" /></label>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-2 text-sm dark:border-dark-border">Отмена</button>
        <button type="button" onClick={onSubmit} disabled={busy} className="rounded-md bg-slate-700 px-3 py-2 text-sm text-white hover:bg-slate-600">Создать</button>
      </div>
  </WindowDialog>;
}
