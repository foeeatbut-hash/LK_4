import React from 'react';
import { Dialog } from '../ui';
import { FOLDER_TYPE_LABELS, type CustomFolder, type FolderRow } from './chatFolders';
import { createFolder, deleteFolder, updateFolder } from './messengerApi';
import { useToastStore } from '../../store/toastStore';

/**
 * Своя папка: название, какие виды разговоров попадают, какие разговоры
 * добавить или исключить поимённо (макет: «Что попадает… Исключить…»).
 * Папка хранится на сервере и видна на любом компьютере человека.
 */
export default function FolderEditor({ folder, rows, onClose, onSaved, onDeleted }: {
  folder: CustomFolder | null; rows: Array<FolderRow & { title: string }>;
  onClose: () => void; onSaved: (id: string | null) => void; onDeleted: () => void;
}) {
  const { addToast } = useToastStore();
  const [name, setName] = React.useState(folder?.name || '');
  const [types, setTypes] = React.useState<string[]>(folder?.rules.types || []);
  const [pick, setPick] = React.useState<Record<string, 'in' | 'out'>>(() => {
    const out: Record<string, 'in' | 'out'> = {};
    for (const k of folder?.rules.include || []) out[k] = 'in';
    for (const k of folder?.rules.exclude || []) out[k] = 'out';
    return out;
  });
  const [busy, setBusy] = React.useState(false);
  const [filter, setFilter] = React.useState('');
  const rules = () => ({
    types,
    include: Object.keys(pick).filter((k) => pick[k] === 'in'),
    exclude: Object.keys(pick).filter((k) => pick[k] === 'out'),
  });
  const save = async () => {
    setBusy(true);
    try {
      const res = folder ? await updateFolder(folder.id, { name, rules: rules() }) : await createFolder(name, rules());
      onSaved(res.folder?.id || null);
    } catch (e: any) { addToast(e.message || 'Не удалось сохранить папку', 'error'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!folder) return;
    setBusy(true);
    try { await deleteFolder(folder.id); onDeleted(); } catch (e: any) { addToast(e.message || 'Не удалось удалить папку', 'error'); }
    finally { setBusy(false); }
  };
  const shown = rows.filter((r) => !filter.trim() || r.title.toLocaleLowerCase('ru-RU').includes(filter.trim().toLocaleLowerCase('ru-RU')));
  return <Dialog title={folder ? 'Папка' : 'Новая папка'} onClose={onClose} busy={busy} width="max-w-md"
    footer={<>
      {folder && <button type="button" className="fx-btn fx-btn-danger mr-auto" disabled={busy} onClick={() => void remove()}>Удалить папку</button>}
      <button type="button" className="fx-btn" onClick={onClose} disabled={busy}>Отмена</button>
      <button type="button" className="fx-btn fx-btn-primary" disabled={busy || !name.trim()} onClick={() => void save()}>{folder ? 'Сохранить' : 'Создать'}</button>
    </>}>
    <label className="block fx-label mb-1" htmlFor="chat-folder-name">Название</label>
    <input id="chat-folder-name" className="fx-input w-full mb-3" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Мои объекты" />
    <div className="fx-label mb-1">Что попадает</div>
    <div className="grid grid-cols-2 gap-1 mb-3">
      {FOLDER_TYPE_LABELS.map((t) => <label key={t.id} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={types.includes(t.id)} onChange={(e) => setTypes(e.target.checked ? [...types, t.id] : types.filter((x) => x !== t.id))} />{t.label}
      </label>)}
    </div>
    <div className="fx-label mb-1">Разговоры поимённо</div>
    <input type="search" className="fx-input w-full mb-1" placeholder="Найти разговор" aria-label="Найти разговор" value={filter} onChange={(e) => setFilter(e.target.value)} />
    <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
      {shown.map((r) => <div key={r.id} className="flex items-center gap-2 px-2 h-8 text-sm">
        <span className="min-w-0 flex-1 truncate">{r.title}</span>
        <select aria-label={`Разговор ${r.title}`} className="fx-input h-7 w-32" value={pick[r.id] || ''} onChange={(e) => {
          const v = e.target.value as '' | 'in' | 'out';
          setPick((cur) => { const next = { ...cur }; if (v) next[r.id] = v; else delete next[r.id]; return next; });
        }}>
          <option value="">по виду</option><option value="in">включить</option><option value="out">исключить</option>
        </select>
      </div>)}
    </div>
  </Dialog>;
}
