import React from 'react';
import { createRoot } from 'react-dom/client';
import { Btn } from '../../../src/components/ui';
import { useExplorerOperations } from '../../../src/components/files/useExplorerOperations';
import RecyclePane from '../../../src/components/files/RecyclePane';
import type { WindowsFileEntry, WindowsFileRef, WindowsFilesRequest, WindowsFilesResponse, WindowsRecycleItem } from '../../../src/lib/windowsFiles';
import type { Clip } from '../../../src/components/files/fileOps';
import '../../../src/index.css';

type Stored = { entry: WindowsFileEntry; text: string; sha: string };
type MockState = { files: Map<string, Stored>; drafts: Map<string, Stored>; windowsTrash: WindowsRecycleItem[]; calls: WindowsFilesRequest[]; groups: string[]; failNames: string[]; delayName: string; delayMs: number; undoGroups: string[]; changed: number };
const key = (ref: WindowsFileRef) => ref.draftId || `${ref.rootId}/${ref.relativePath}`;
const root = { rootId: 'root', relativePath: '' };
const makeEntry = (name: string, options: Partial<WindowsFileEntry> = {}): WindowsFileEntry => ({ name, relativePath: name, rootId: 'root', storage: 'windows', kind: 'file', fileId: `file-${name}`, size: 1, modifiedAt: '2026-01-01T00:00:00.000Z', linked: false, ...options });
const blob = (text: string) => btoa(unescape(encodeURIComponent(text)));
const unblob = (base64: string) => decodeURIComponent(escape(atob(base64)));
function seed(): MockState {
  const files = new Map<string, Stored>(); const drafts = new Map<string, Stored>();
  for (const name of ['source-a.txt', 'source-b.txt', 'source-c.txt', 'bad-move.txt', 'collision-replace.txt', 'collision-keep.txt', 'collision-skip.txt']) {
    const entry = makeEntry(name, { relativePath: `src/${name}` });
    files.set(key({ ...root, relativePath: entry.relativePath }), { entry, text: `bytes:${name}`, sha: `sha:${name}` });
  }
  for (const name of ['occupied.txt', 'same.txt', 'collision-replace.txt', 'collision-keep.txt', 'collision-skip.txt']) {
    const entry = makeEntry(name); files.set(key({ ...root, relativePath: name }), { entry, text: `target:${name}`, sha: `sha:target:${name}` });
  }
  return { files, drafts, windowsTrash: [{ id: 'win:recycle-1', name: 'restored.txt', location: 'C:\\Temp', deletedAt: null, size: 2, kind: 'file' }, { id: 'win:recycle-2', name: 'keep.txt', location: 'C:\\Temp', deletedAt: null, size: 3, kind: 'file' }], calls: [], groups: [], failNames: [], delayName: '', delayMs: 0, undoGroups: [], changed: 0 };
}
const state = seed();
const answer = <T,>(data: T): WindowsFilesResponse<T> => ({ ok: true, data });
const fail = (message: string): WindowsFilesResponse<never> => ({ ok: false, error: { code: 'FIXTURE_ERROR', message } });
function entryFor(stored: Stored) { return { ...stored.entry }; }
function source(ref: WindowsFileRef) { return (ref.draftId ? state.drafts : state.files).get(key(ref)); }
const bridge = {
  invoke: async <T,>(request: WindowsFilesRequest): Promise<WindowsFilesResponse<T>> => {
    state.calls.push(request);
    const req = request as any;
    if (req.group) { state.groups.push(req.group); state.undoGroups.push(req.group); }
    switch (req.action) {
      case 'undoState': return answer({ undo: state.undoGroups.length ? { id: 'undo-1', label: 'Операция Проводника', at: '' } : null, redo: null }) as WindowsFilesResponse<T>;
      case 'undo': return answer({ label: 'Пакет файловых операций', state: { undo: null, redo: { id: 'redo-1', label: 'Пакет файловых операций', at: '' } } }) as WindowsFilesResponse<T>;
      case 'redo': return answer({ label: 'Пакет файловых операций', state: { undo: null, redo: null } }) as WindowsFilesResponse<T>;
      case 'list': {
        const all = [...state.files.values(), ...state.drafts.values()].map(entryFor).filter((entry) => entry.relativePath.split('/').slice(0, -1).join('/') === req.ref.relativePath);
        return answer({ entries: all, nextOffset: null, truncated: false }) as WindowsFilesResponse<T>;
      }
      case 'read': {
        const item = source(req.ref); if (!item) return fail('Исходный файл не найден') as WindowsFilesResponse<T>;
        return answer({ ...item.entry, base64: blob(item.text), sha256: item.sha }) as WindowsFilesResponse<T>;
      }
      case 'copy': case 'move': {
        if (state.delayName && req.name === state.delayName) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
        if (state.failNames.includes(req.name)) return fail('Искусственный отказ файловой операции') as WindowsFilesResponse<T>;
        const item = source(req.ref); if (!item) return fail('Исходный файл не найден') as WindowsFilesResponse<T>;
        const ref = { rootId: req.parent.rootId, relativePath: req.parent.relativePath ? `${req.parent.relativePath}/${req.name}` : req.name };
        if (state.files.has(key(ref))) return fail('Имя уже занято') as WindowsFilesResponse<T>;
        const entry = makeEntry(req.name, { relativePath: ref.relativePath, kind: item.entry.kind });
        state.files.set(key(ref), { entry, text: item.text, sha: item.sha });
        if (req.action === 'move') (req.ref.draftId ? state.drafts : state.files).delete(key(req.ref));
        return answer({ ref }) as WindowsFilesResponse<T>;
      }
      case 'replaceCopy': {
        const item = source(req.ref); const targetRef = { rootId: req.parent.rootId, relativePath: req.parent.relativePath ? `${req.parent.relativePath}/${req.name}` : req.name }; const target = state.files.get(key(targetRef));
        if (!item || !target || target.entry.fileId !== req.targetId || item.entry.fileId !== req.itemId) return fail('Файл изменился перед заменой') as WindowsFilesResponse<T>;
        target.text = item.text; target.sha = item.sha;
        if (req.move) (req.ref.draftId ? state.drafts : state.files).delete(key(req.ref));
        return answer({ replaced: true }) as WindowsFilesResponse<T>;
      }
      case 'trash': case 'permanentDelete': {
        const item = source(req.ref); if (!item) return fail('Объект не найден') as WindowsFilesResponse<T>;
        (req.ref.draftId ? state.drafts : state.files).delete(key(req.ref));
        if (req.action === 'trash') {
          state.windowsTrash.push({ id: `recycle-${Date.now()}`, name: item.entry.name, location: 'C:\\Temp', deletedAt: null, size: item.entry.size, kind: item.entry.kind === 'directory' ? 'directory' : item.entry.kind === 'file' ? 'file' : 'other' });
        }
        return answer({ deleted: true }) as WindowsFilesResponse<T>;
      }
      case 'recycleBin': return answer({ supported: true, items: [...state.windowsTrash] }) as WindowsFilesResponse<T>;
      case 'recycleBinRestore': {
        const restored = state.windowsTrash.filter((item) => req.ids.includes(item.id));
        for (const item of restored) { const entry = makeEntry(item.name); state.files.set(key({ ...root, relativePath: item.name }), { entry, text: `restored:${item.name}`, sha: `sha:restored:${item.name}` }); }
        state.windowsTrash = state.windowsTrash.filter((item) => !req.ids.includes(item.id)); return answer({ done: req.ids.length, failed: [] }) as WindowsFilesResponse<T>;
      }
      case 'recycleBinPurge': state.windowsTrash = state.windowsTrash.filter((item) => !req.ids.includes(item.id)); return answer({ done: req.ids.length, failed: [] }) as WindowsFilesResponse<T>;
      case 'recycleBinEmpty': state.windowsTrash = []; return answer({ emptied: true }) as WindowsFilesResponse<T>;
      case 'openRecycleBin': return answer({ opened: true }) as WindowsFilesResponse<T>;
      default: return fail(`Неожиданная команда: ${req.action}`) as WindowsFilesResponse<T>;
    }
  },
  onChanged: () => () => undefined,
};
(window as any).electron = { windowsFiles: bridge };

function Fixture() {
  const entries = [...state.files.values(), ...state.drafts.values()].map(entryFor);
  const [revision, setRevision] = React.useState(0);
  const [entryName, setEntryName] = React.useState('source-a.txt');
  const operations = useExplorerOperations({ folder: root, reload: async () => { setRevision((value) => value + 1); }, selected: entries.filter((item) => item.name === entryName), rootId: 'root' });
  (window as any).__ops = operations;
  (window as any).__fixture = { state, setEntryName, fail: (names: string[]) => { state.failNames = names; }, delay: (name: string, ms: number) => { state.delayName = name; state.delayMs = ms; }, prepare: (names: string[], cut = false) => { const selected = names.map((name) => entries.find((entry) => entry.name === name)).filter((entry): entry is WindowsFileEntry => !!entry); if (cut) operations.cut(selected); else operations.copy(selected); }, touch: () => setRevision((value) => value + 1), getClip: (): Clip | null => operations.clip, changed: () => state.changed };
  const selected = entries.find((item) => item.name === entryName);
  return <main className="space-y-3 p-4" data-revision={revision}>
    <div className="flex flex-wrap gap-2">
      <label>Источник<select aria-label="Источник" value={entryName} onChange={(event) => setEntryName(event.target.value)}>{entries.map((entry) => <option key={`${entry.relativePath}:${entry.fileId}`} value={entry.name}>{entry.name}</option>)}</select></label>
      <Btn onClick={() => operations.copy(selected ? [selected] : [])}>Подготовить копирование</Btn><Btn onClick={() => operations.cut(selected ? [selected] : [])}>Подготовить вырезание</Btn>
      <Btn onClick={() => void operations.paste()}>Вставить буфер</Btn>{operations.canCancel && <Btn onClick={operations.cancel}>Остановить</Btn>}
      <Btn onClick={() => void operations.trash(selected ? [selected] : [])}>Переместить в корзину</Btn>
    </div>
    <p role="status">Буфер: {operations.clip ? `${operations.clip.cut ? 'вырезание' : 'копирование'} ${operations.clip.items.map((item) => item.name).join(', ')}` : 'пуст'}</p>
    {operations.element}
    <RecyclePane onChanged={() => { state.changed++; setRevision((value) => value + 1); }} />
  </main>;
}
createRoot(document.getElementById('mount')!).render(<Fixture />);
