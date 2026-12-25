import { NetworkBar, NetworkList, NetworkContext, useNetwork } from './NetworkFolders';
import React from 'react';
import { AppWindow, ArrowDownUp, Clipboard, Copy, FileArchive, FolderInput, FolderOpen, Info, LayoutList, Pin, RefreshCw, Route, Scissors, SquarePlus, TextCursorInput, Trash2, Undo2 } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { isDiskRoot, isProgramRoot, isServerExplorer, windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef, type WindowsShellMenu, type WindowsShellMenuItem, type WindowsOpenWithHandler } from '../../lib/windowsFiles';
import { useStore } from '../../store/store';
import { useToastStore } from '../../store/toastStore';
import { usePlacesStore } from '../../store/placesStore';
import { useWindowStore } from '../../store/windowStore';
import { usePaneId } from '../../lib/paneTitle';
import { useWindowTitleBar } from '../../lib/windowTitleBar';
import { sourceBindings } from '../../services/fileSharingService';
import { dataService } from '../../services/dataService';
import { Btn, Dialog, Field, Input } from '../ui';
import ContextMenu, { type MenuItem as ContextMenuItem } from '../ContextMenu';
import FileShareDialog from './FileShareDialog';
import PropertiesWindow from './PropertiesWindow';
import ExplorerTabs from '../files/ExplorerTabs';
import AddressBar from '../files/AddressBar';
import NavPane from '../files/NavPane';
import ExplorerStatus from './ExplorerStatus';
import PlacesPane, { placesCount } from './PlacesPane';
import { hasDisks } from '../files/placesApi';
import CommandBar, { groupItems, layoutItems, sortItems } from '../files/CommandBar';
import ContentsPane from '../files/ContentsPane';
import { entryKey } from '../files/useSelection';
import SelectionPane from '../files/SelectionPane';
import RecyclePane from '../files/RecyclePane';
import { forgetOpened, noteOpened, useRecentFiles, type RecentFile } from '../files/recentFiles';
import UploadPanel from '../files/UploadPanel';
import { downloadEntries } from '../../lib/explorerDownload';
import { diskFileHref, openServerFile } from '../../lib/explorerOpen';
import { guardClose } from '../../lib/closeGuard';
import { useWorkFolderReport } from './useWorkFolderReport';
import { useExplorerTabs } from '../files/useExplorerTabs';
import { usePlaceCatalog } from '../files/usePlaceCatalog';
import { useExplorerSearch, searchScopes } from '../files/useExplorerSearch';
import { useShellKeys } from '../files/useShellKeys';
import { useFolder, folderKey } from '../files/useFolder';
import { useFolderView } from '../files/useFolderView';
import { useSelection } from '../files/useSelection';
import { readAhead } from '../files/folderCache';
import { useSteady } from '../files/useSteady';
import { ENTRIES_MIME, useExplorerOperations } from '../files/useExplorerOperations';
import { clipItem, entryItemId, entryRef } from '../files/fileOps';
import { useCreatePanel } from '../files/CreatePanel';
import { isCreated } from '../files/createEntry';
import { HOME, COMPUTER, NETWORK, RECYCLE, childPlace, parentPlace, placeForRef, placeKey, type Place } from '../files/places';
import { placeOf } from '../files/tabsModel';
import { isTypingTarget } from '../files/explorerKeys';
import { orderedEntries, VIEW_LABELS, type FolderView } from '../files/viewModel';
import { FONT_STACK, SIZE, X as T } from '../files/explorerTheme';
import ProjectFolderBindingDialog from './ProjectFolderBindingDialog';
import { resolveBoundProject } from '../../lib/projectFolderBindings';
import { useBindingLedger, useLocationChains } from './useProjectFolderBindings';
import { useExplorerDocflow } from './useExplorerDocflow';
import { DOC_FILTERS } from '../files/docEntryInfo';

/** Надпись о чтении — только если папка и правда открывается долго: на обычной она мелькала бы */
function Later({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => { const timer = setTimeout(() => setShown(true), 350); return () => clearTimeout(timer); }, []);
  return shown ? <>{children}</> : null;
}

const isArchive = (name: string) => /\.(zip|7z|rar|tar|gz|tgz|bz2|xz|cab|iso)$/iu.test(name);

export default function WindowsExplorer() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const paneId = usePaneId();
  const user = useStore((s) => s.user);
  const [projectNames, setProjectNames] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    let active = true; setProjectNames({});
    if (user?.id) void dataService.getProjects().then((projects) => {
      if (active) setProjectNames(Object.fromEntries(projects.map((project) => [project.id, project.name])));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [user?.id]);
  const toast = useToastStore((s) => s.addToast);
  const { catalog, quick, loaded, error: placesError } = usePlaceCatalog();
  const initial = React.useRef<Place | null>(params.get('root') ? placeForRef({ rootId: params.get('root')!, relativePath: params.get('path') || '', ...(params.get('draft') ? { draftId: params.get('draft')! } : {}) }, catalog) : params.get('computer') === '1' ? COMPUTER : params.get('network') === '1' ? NETWORK : params.get('recycle') === '1' ? RECYCLE : null);
  const tabs = useExplorerTabs({ startAt: initial.current, storageKey: paneId ? `explorer.tabs.v1:${paneId}` : undefined, onLastClosed: () => { if (paneId.startsWith('win:')) useWindowStore.getState().close(paneId.slice(4)); else tabs.go(HOME); } });
  const [homeMenu,setHomeMenu]=React.useState<{x:number;y:number;items:ContextMenuItem[]}|null>(null);
  const net=useNetwork(tabs.activeId,user?.id,user?.role==='OWNER'||user?.role==='ADMIN');
  const place = tabs.place;
  const ref = place.ref || null;
  const rootId = ref?.rootId || '';
  const [bindingDialog, setBindingDialog] = React.useState<WindowsFileRef | null>(null);
  const [lastBindingUndo, setLastBindingUndo] = React.useState<{ undoId: string; afterRevision: number; actorId: string } | null>(null);
  // Журнал привязок общий для всех: здесь нет ни устройства, ни корня. Менять его может лишь управляющий проектами.
  const { bindings: projectBindings, canManage: canManageBindings, refresh: refreshBindings } = useBindingLedger(user?.id);
  const knownRoot = [...catalog.roots, ...catalog.volumes.map((v) => v.root), ...catalog.cloud.map((c) => c.root)].find((r) => r.id === rootId);
  const disks = hasDisks(catalog);
  const onDisk = isDiskRoot(rootId);
  React.useEffect(() => { setLastBindingUndo(null); }, [user?.id]);
  const undoFolderBinding = async () => {
    const undo = lastBindingUndo;
    if (!undo || !user?.id || undo.actorId !== user.id) return;
    const response = await fetch('/api/explorer/project-bindings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: undo.afterRevision, operation: { kind: 'undo', undoId: undo.undoId } }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { toast(body.error || 'Отмена не выполнена: история изменений привязки обновилась.', 'error'); setLastBindingUndo(null); return; }
    setLastBindingUndo(body.undo?.length ? { ...undo, undoId: body.undo.at(-1).id, afterRevision: body.revision } : null);
    refreshBindings();
    void folder.reload();
  };
  // Место, которого в списке ещё нет (только что добавленная сетевая папка), открываем: отказ, если что, скажет сервер
  const folder = useFolder(ref, tabs.ready && loaded && !!ref && knownRoot?.available !== false, user?.id);
  const root = knownRoot || folder.listing?.root;
  const { view, setView, ready: viewReady } = useFolderView(folderKey(ref) || place.kind);
  const scopes = React.useMemo(() => searchScopes(place, catalog, quick.map((q) => q.ref)), [place, catalog, quick]);
  const search = useExplorerSearch(scopes, placeKey(place));
  const shownRows = search.results.active ? search.results.hits : folder.entries;
  // Ключи мест нужны, только если в журнале есть привязки; без них мост не вызывается.
  const chainRefs = React.useMemo(() => projectBindings.length ? shownRows.map((entry) => entryRef(entry, rootId)) : [], [shownRows, projectBindings.length, rootId]);
  const { chainOf, version: chainVersion } = useLocationChains(chainRefs, projectBindings.length > 0);
  const allEntries = React.useMemo(() => orderedEntries(shownRows.filter((entry) => view.hidden || !entry.hidden).map((entry) => {
    // Проект файла — из привязки папки (общей для всех); своих проектов у файла нет
    const inherited = !entry.rootId && !rootId ? null : resolveBoundProject(projectBindings, chainOf(entryRef(entry, rootId)));
    // Строка без проекта остаётся той же ссылкой: при обновлении списка это не запускает
    // повторное раскрытие выбранной строки и не двигает прокрутку.
    if (!inherited) return entry;
    return { ...entry, projectNames: [projectNames[inherited] || 'Недоступный проект'] };
  }), view), [shownRows, view, projectNames, projectBindings, chainOf, chainVersion, rootId]);
  // Документооборот: сведения о файлах проекта, фильтры, меню и слежение (docs/docflow-program.md, 3.2–3.5)
  const docflow = useExplorerDocflow({ entries: allEntries, rootId, bindings: projectBindings, chainOf, chainVersion, complete: !search.results.active && folder.complete && !folder.loading, reload: folder.reload });
  const entries = docflow.visible;
  const selection = useSelection(entries, `${placeKey(place)}:${search.results.active}`);
  const single = selection.selected.length === 1 ? selection.selected[0] : null;
  /** Что выделить, когда появится в списке; `rename` — сразу дать поправить имя нового объекта */
  const wanted = React.useRef<{ names: string[]; rename?: boolean } | null>(null);
  const operations = useExplorerOperations({ folder: ref, rootId, selected: selection.selected, reload: folder.reload, onPlaced: (names) => { wanted.current = { names }; } });
  const ops = operations;
  const [pane, setPane] = React.useState<'none' | 'details' | 'preview'>('none');
  const [navShown, setNavShown] = React.useState(() => localStorage.getItem('explorer.nav') !== 'off');
  const toggleNav = () => setNavShown((old) => { localStorage.setItem('explorer.nav', old ? 'off' : 'on'); return !old; });
  const recent = useRecentFiles();
  const recycle = place.kind === 'recycle';
  /** Вырезанное бледнеет, пока его не вставят */
  const faded = React.useMemo(() => new Set(ops.clip?.cut ? ops.clip.items.map((item) => `${item.ref.rootId}\0${item.ref.relativePath}`) : []), [ops.clip]);
  const [addressToken, setAddressToken] = React.useState(0);
  const [searchToken, setSearchToken] = React.useState(0);
  const [context, setContext] = React.useState<{ x: number; y: number; entry?: WindowsFileEntry } | null>(null);
  const [properties, setProperties] = React.useState<{ entry: WindowsFileEntry; rootId: string } | null>(null);
  const [share, setShare] = React.useState<WindowsFileEntry | null>(null);
  const [rename, setRename] = React.useState<{ entry: WindowsFileEntry; rootId: string; name: string } | null>(null);
  const [shellMenu, setShellMenu] = React.useState<WindowsShellMenu | null>(null);
  const [archive, setArchive] = React.useState<{ refs: WindowsFileRef[]; parent: WindowsFileRef; name: string } | null>(null);
  const [commandBusy, setCommandBusy] = React.useState(false);
  const [handlers, setHandlers] = React.useState<WindowsOpenWithHandler[] | null>(null);
  const screen = React.useRef<HTMLDivElement>(null);
  const main = React.useRef<HTMLElement>(null);
  const shellMenuRef = React.useRef<WindowsShellMenu | null>(null);
  const shellMenuOpenGeneration = React.useRef(0);
  const shellMenuInvoking = React.useRef(new Set<string>());
  const shellMenuClosePending = React.useRef(new Map<string, WindowsShellMenu>());
  const shellMenuScope = `${placeKey(place)}:${tabs.activeId}:${params.toString()}`;
  const shellMenuScopeRef = React.useRef(shellMenuScope);
  const selectAfterLoad = React.useRef<{ scope: string; kind: 'all' | 'end' | 'invert'; extend?: boolean } | null>(null);
  const busy = operations.busy || commandBusy;
  const access = folder.listing?.access;
  const canWrite = !!ref && !!root?.available && !root.readOnly && access?.files !== false && !busy;
  const releaseShellMenu = (menu: WindowsShellMenu) => {
    const token = String(menu.token);
    if (shellMenuInvoking.current.has(token)) { shellMenuClosePending.current.set(token, menu); return; }
    void windowsFilesRequest({ action: 'shellMenuClose', token: menu.token });
  };
  const clearShellMenu = () => {
    const active = shellMenuRef.current;
    shellMenuRef.current = null;
    setShellMenu(null);
    // ContextMenu вызывает onClose первым; microtask оставляет onClick время запустить invoke.
    if (active) queueMicrotask(() => releaseShellMenu(active));
  };
  const closeContext = () => {
    shellMenuOpenGeneration.current++;
    setContext(null);
    clearShellMenu();
  };
  const openContext = (next: { x: number; y: number; entry?: WindowsFileEntry }) => {
    shellMenuOpenGeneration.current++;
    clearShellMenu();
    setContext(next);
  };
  React.useEffect(() => () => {
    shellMenuOpenGeneration.current++;
    const active = shellMenuRef.current;
    shellMenuRef.current = null;
    if (active) releaseShellMenu(active);
  }, []);
  React.useLayoutEffect(() => {
    if (shellMenuScopeRef.current === shellMenuScope) return;
    shellMenuScopeRef.current = shellMenuScope;
    shellMenuOpenGeneration.current++;
    // Навигация может сменить активную вкладку, пока запрос открытия меню ещё отвечает.
    const active = shellMenuRef.current;
    shellMenuRef.current = null;
    if (active) {
      setShellMenu(null);
      queueMicrotask(() => releaseShellMenu(active));
    }
  }, [shellMenuScope]);
  const go = (next: Place, select?: string) => {
    if (select) wanted.current = { names: [select] };
    net.leave();
    setShare(null); closeContext(); setHandlers(null); tabs.go(next); };
  const openPlace = useSteady((next: Place) => go(next));
  const openTab = useSteady((next: Place) => tabs.open(next, false));
  const dropOnTree = useSteady((event: React.DragEvent, target: WindowsFileRef) => operations.drop(event, target));
  const back = () => tabs.back();
  const forward = () => tabs.forward();
  const refresh = () => { void folder.reload(); void usePlacesStore.getState().load(true); };
  React.useEffect(() => {
    const element = main.current;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const layouts = Object.keys(VIEW_LABELS) as FolderView['layout'][];
      setView({ ...view, layout: layouts[Math.max(0, Math.min(7, layouts.indexOf(view.layout) + (event.deltaY > 0 ? 1 : -1)))] });
    };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => element?.removeEventListener('wheel', wheel);
  }, [view, setView]);
  const up = () => { const parent = parentPlace(place); if (parent) go(parent); };
  const panel = useCreatePanel({ parent: canWrite ? ref : null, inline: true, onCreated: async (outcome) => { if (isCreated(outcome)) wanted.current = { names: [outcome.name], rename: true }; await folder.reload(); } });
  const askRename = () => { if (single) setRename({ entry: single, rootId, name: single.name }); };
  const renameBusy = React.useRef(false);
  const cancelRename = () => {
    // Уход фокуса из поля сам приходит как «щёлкнули мимо» и сохранил бы отменённое имя
    renameBusy.current = true; setRename(null); screen.current?.focus({ preventScroll: true }); renameBusy.current = false;
  };
  const commitRename = async (left = false, next?: 1 | -1) => {
    if (!rename || renameBusy.current) return;
    const name = rename.name.trim(), old = rename.entry.name;
    // Правка закончена: клавиши снова у списка. Щелчок мимо сам выбирает, куда уйти
    const close = () => {
      setRename(null); if (!left) screen.current?.focus({ preventScroll: true });
      // Tab переходит к имени следующего файла, как в Windows
      const beside = next && entries[entries.findIndex((entry) => entryKey(entry) === entryKey(rename.entry)) + next];
      if (beside) { selection.only(beside); setRename({ entry: beside, rootId, name: beside.name }); }
    };
    if (!name || name === old) { close(); return; }
    renameBusy.current = true;
    const again = () => { if (left) close(); else main.current?.querySelector<HTMLInputElement>('[aria-label="Новое имя"]')?.focus(); };
    try {
      // Без прежнего расширения файл перестанет открываться своей программой: Windows об этом спрашивает
      const tail = (value: string) => /\.[^.\s]+$/u.exec(value)?.[0].toLowerCase() || '';
      if (rename.entry.kind === 'file' && tail(name) !== tail(old) && !await ops.ask({ title: 'Изменить расширение?', text: `«${old}» станет «${name}». После смены расширения файл может не открыться.`, action: 'Изменить' })) { again(); return; }
      const answer = await command({ action: 'rename', ref: entryRef(rename.entry, rename.rootId), ...entryItemId(rename.entry), name });
      if (!answer.ok) { again(); return; }
      if (!next) wanted.current = { names: [name] }; close(); void folder.reload();
    } finally { renameBusy.current = false; }
  };
  const showProperties = (entry: WindowsFileEntry) => setProperties({ entry, rootId: entry.rootId || rootId });
  const openEntry = (entry: WindowsFileEntry) => {
    if (entry.kind === 'directory') go(search.results.active ? placeForRef(entryRef(entry, rootId), catalog) : childPlace(place, entry));
    else {
      const file = entryRef(entry, rootId);
      void noteOpened(entry, file);
      const href = isProgramRoot(file.rootId) ? openServerFile(entry, file) : diskFileHref(entry.name, file);
      if (href) navigate(href); else void command({ action: 'open', ref: file });
    }
  };
  /** Enter и «Открыть» на нескольких: файлы — каждый своей программой, папки — во вкладках */
  const openMany = (list: WindowsFileEntry[]) => {
    if (list.length === 1) { openEntry(list[0]); return; }
    if (list.length > 15) { toast('Одновременно открывается не больше 15 объектов. Выделите меньше.', 'info'); return; }
    for (const entry of list) if (entry.kind === 'directory') openAside(entry); else void command({ action: 'open', ref: entryRef(entry, rootId) });
  };
  const openAside = (entry: WindowsFileEntry) => { if (entry.kind === 'directory') tabs.open(search.results.active ? placeForRef(entryRef(entry, rootId), catalog) : childPlace(place, entry), false); };
  async function command<R = unknown>(request: Parameters<typeof windowsFilesRequest>[0]) {
    setCommandBusy(true);
    try {
      const answer = await windowsFilesRequest<R>(request);
      if ('error' in answer) toast(answer.error.message, 'error');
      return answer;
    } finally { setCommandBusy(false); }
  }
  React.useEffect(() => {
    const want = wanted.current;
    if (!want || folder.loading) return;
    const found = entries.filter((entry) => want.names.includes(entry.name));
    // Новый объект может стоять дальше первой страницы: ждём, пока папка дочитается
    if (!found.length) { if (folder.complete) wanted.current = null; return; }
    wanted.current = null;
    found.forEach((entry, index) => index ? selection.click(entry, { ctrl: true }) : selection.only(entry));
    if (want.rename) setRename({ entry: found[0], rootId, name: found[0].name });
  }, [entries, folder.loading]);
  const windowId = paneId.startsWith('win:') ? paneId.slice(4) : '';
  React.useEffect(() => ops.busy ? guardClose(windowId, async () => { const yes = await ops.ask({ title: 'Действие ещё идёт', text: 'Остановить и закрыть окно? Уже сделанное останется, остальные файлы на прежних местах.', action: 'Остановить и закрыть' }); if (yes) ops.cancel(); return yes; }) : undefined, [windowId, ops.busy, ops.ask, ops.cancel]);
  useWorkFolderReport({ windowId: paneId, place: recycle ? null : place, listing: folder.listing, readOnly: !!root?.readOnly });
  const [locating, setLocating] = React.useState(false);
  React.useEffect(() => {
    const folderId = params.get('folder') || '', fileId = params.get('file') || '';
    if (!loaded || locating || (!folderId && !fileId)) return;
    // Ссылка по номеру (из почты, чата, поиска): узнаём, где это лежит, и открываем с выделением
    setLocating(true);
    void windowsFilesRequest<{ folder: WindowsFileRef; entry?: WindowsFileEntry }>({ action: 'locate', ...(fileId ? { fileId } : { folderId }) }).then((answer) => {
      setLocating(false);
      if ('error' in answer) { toast(answer.error.message, 'error'); setParams({}, { replace: true }); return; }
      go(placeForRef(answer.data.folder, catalog), fileId ? answer.data.entry?.name : undefined);
    });
  }, [loaded, params.toString()]);
  React.useEffect(() => { void operations.refreshUndo(); }, [folder.entries]);
  React.useEffect(() => {
    if (!loaded || !place.ref || place.trail[0]?.name !== 'Папка') return;
    tabs.go(placeForRef(place.ref, catalog));
  }, [loaded, catalog]);
  // Ссылка и активная вкладка описывают одно место. Собственный переход не создаёт вторую запись истории.
  const ownUrl = React.useRef('');
  React.useEffect(() => {
    if (!tabs.ready) return;
    const next = new URLSearchParams();
    if (ref) { next.set('root', ref.rootId); next.set('path', ref.relativePath); if (ref.draftId) next.set('draft', ref.draftId); }
    else if (place.kind === 'computer') next.set('computer', '1'); else if (place.kind === 'network') next.set('network', '1'); else if (recycle) next.set('recycle', '1');
    if (params.get('properties') === '1' || params.get('folder') || params.get('file') && !ref) return;
    ownUrl.current = next.toString();
    if (params.toString() !== ownUrl.current) setParams(next, { replace: true });
  }, [place, tabs.ready]);
  React.useEffect(() => {
    if (!tabs.ready || params.toString() === ownUrl.current || params.get('properties') === '1' || params.get('folder') || params.get('file')) return;
    const id = params.get('root');
    const next = id ? placeForRef({ rootId: id, relativePath: params.get('path') || '', ...(params.get('draft') ? { draftId: params.get('draft')! } : {}) }, catalog) : params.get('computer') ? COMPUTER : params.get('network') ? NETWORK : params.get('recycle') ? RECYCLE : HOME;
    if (placeKey(next) !== placeKey(place)) go(next);
  }, [params.toString()]);
  const propertiesRequest = React.useRef(0);
  React.useEffect(() => () => { propertiesRequest.current++; }, []);
  React.useEffect(() => {
    if (params.get('properties') !== '1' || !ref) return;
    const requestId = ++propertiesRequest.current;
    const target = { rootId: ref.rootId, relativePath: params.get('target') || ref.relativePath, ...(params.get('targetDraft') ? { draftId: params.get('targetDraft')! } : {}) };
    void windowsFilesRequest<WindowsFileEntry>({ action: 'stat', ref: target }).then((answer) => { if (requestId === propertiesRequest.current && answer.ok) setProperties({ entry: answer.data, rootId: target.rootId }); else if (requestId === propertiesRequest.current && 'error' in answer) toast(answer.error.message, 'error'); });
    const next = new URLSearchParams(params); next.delete('properties'); next.delete('target'); next.delete('targetDraft'); setParams(next, { replace: true });
  }, [tabs.ready, params.toString()]);
  const shellKeys = useShellKeys({ newTab: () => tabs.open(HOME), closeTab: tabs.close, nextTab: () => tabs.step(1), prevTab: () => tabs.step(-1), goBack: back, goForward: forward, goUp: up, address: () => setAddressToken((n) => n + 1), search: () => setSearchToken((n) => n + 1), refresh });
  React.useEffect(() => {
    const pending = selectAfterLoad.current;
    if (!pending || !folder.complete || folder.loading) return;
    selectAfterLoad.current = null;
    if (pending.scope !== folderKey(ref)) return;
    if (pending.kind === 'all') selection.all(); else if (pending.kind === 'invert') selection.invert(); else selection.edge(true, pending.extend);
  }, [folder.entries, folder.loading]);
  // Папка ещё дочитывается: действие исполнится, когда в списке будет всё
  const whole = (kind: 'all' | 'end' | 'invert', now: () => void, extend = false) => { if (search.results.active || folder.complete) now(); else selectAfterLoad.current = { scope: folderKey(ref), kind, extend }; };
  const selectAll = () => whole('all', selection.all);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if(net.path){
      if((event.ctrlKey&&event.key.toLowerCase()==='l')||(event.altKey&&event.key.toLowerCase()==='d')||event.key==='F4'){event.preventDefault();net.address.current?.select()}
      else if(event.key==='F5'){event.preventDefault();net.reload()}
      else if(event.altKey&&event.key==='ArrowLeft'){event.preventDefault();net.step(-1)}
      else if(event.altKey&&event.key==='ArrowRight'){event.preventDefault();net.step(1)}
      else if(event.altKey&&event.key==='ArrowUp'){event.preventDefault();net.up()}
      return;
    }
    // Кнопки портального меню получают Enter сами, без открытия выбранного файла позади.
    if (event.defaultPrevented || properties || share || archive || rename || ops.dialogOpen || (event.target as HTMLElement).closest('[data-context-menu]')) return;
    // Enter на кнопке панели команд — её нажатие, а не «открыть выбранное»: иначе preventDefault гасит клик с клавиатуры
    if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && (event.target as HTMLElement).closest('[data-explorer-commands] button')) return;
    shellKeys(event); if (event.defaultPrevented || isTypingTarget(event.target)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    // Сочетания используют физическую клавишу и при русской раскладке Windows.
    const key = (ctrl || event.altKey) && /^Key[A-Z]$/u.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
    if (ctrl && event.shiftKey && /^Digit[1-8]$/u.test(event.code)) { event.preventDefault(); setView({ ...view, layout: Object.keys(VIEW_LABELS)[Number(event.code.slice(-1)) - 1] as FolderView['layout'] }); return; }
    if (ctrl && !event.shiftKey && key === 'n') { event.preventDefault(); useWindowStore.getState().openAnother(`/explorer?${params.toString()}`); return; }
    if (ctrl && event.shiftKey && key === 'c') { event.preventDefault(); if (selection.selected.length) void copyPaths(selection.selected); return; }
    const actions: Record<string, () => void> = {
      'c': () => void ops.copy(selection.selected), 'x': () => void ops.cut(selection.selected), 'v': () => void ops.paste(), 'a': selectAll,
      'z': operations.undoLast, 'y': operations.redoLast,
    };
    if (ctrl && !event.altKey && !event.shiftKey && actions[key]) { event.preventDefault(); if (!busy) actions[key](); return; }
    if (event.altKey && key === 'p') { event.preventDefault(); const target = event.shiftKey ? 'details' : 'preview'; setPane(pane === target ? 'none' : target); return; }
    if (ctrl && event.shiftKey && key === 'n') { event.preventDefault(); if (canWrite) panel.pick('windows', 'folder'); return; }
    if (key === 'enter' && event.altKey) { event.preventDefault(); if (single) showProperties(single); }
    else if (key === 'enter') { event.preventDefault(); if (selection.selected.length) openMany(selection.selected); }
    else if (key === 'f2') { event.preventDefault(); askRename(); }
    else if (key === 'delete') { event.preventDefault(); if (!busy) void ops.trash(selection.selected, event.shiftKey); }
    else if (key === 'backspace') { event.preventDefault(); back(); }
    else if (key === ' ') { event.preventDefault(); if (selection.focused) selection.click(selection.focused, { ctrl: true }); }
    else if (key === 'escape') { selection.clear(); search.clear(); }
    else if (key === 'home' || key === 'end') { event.preventDefault(); if (key === 'home') selection.edge(false, event.shiftKey); else whole('end', () => selection.edge(true, event.shiftKey), event.shiftKey); }
    else if (key.startsWith('arrow')) {
      event.preventDefault();
      const grid = folder.scrollRef.current?.querySelector('[data-entries-grid]');
      const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length) : 1;
      const columnMajor = grid?.getAttribute('data-entry-flow') === 'column-major';
      const stride = columnMajor ? Number(grid?.getAttribute('data-flow-row-count')) || 1 : 1;
      selection.move(key === 'arrowdown' ? columnMajor ? 1 : cols : key === 'arrowup' ? columnMajor ? -1 : -cols : key === 'arrowright' ? stride : -stride, event.shiftKey);
    }
  };
  const beginDrag = (event: React.DragEvent, entry: WindowsFileEntry) => {
    const picked = selection.isSelected(entry) ? selection.selected : [entry];
    event.dataTransfer.setData(ENTRIES_MIME, JSON.stringify(picked.map((e) => clipItem(e, rootId))));
    event.dataTransfer.effectAllowed = 'copyMove';
  };
  const title = useWindowTitleBar(<div style={{ height: SIZE.titleBar }} className={`flex shrink-0 min-w-0 w-full items-start ${T.strip}`}><ExplorerTabs tabs={tabs.tabs} activeId={tabs.activeId} onPick={tabs.pick} onClose={tabs.close} onNew={() => tabs.open(HOME)} onMove={tabs.move} onDropOnTab={(tab, event) => { const parent = placeOf(tab).ref; if (parent) operations.drop(event, parent); }} /></div>, { height: SIZE.titleBar, className: T.strip });
  const menuEntries = context?.entry && selection.isSelected(context.entry) ? selection.selected : context?.entry ? [context.entry] : [];
  const targetEntry = context?.entry;
  const invokeShellMenu = async (menu: WindowsShellMenu, item: WindowsShellMenuItem) => {
    const token = String(menu.token);
    if (shellMenuInvoking.current.has(token)) return;
    // ContextMenu вызывает onClose до onClick; эта синхронная метка защищает токен от отложенного cleanup.
    shellMenuInvoking.current.add(token);
    try { await command({ action: 'shellMenuInvoke', token: menu.token, commandId: item.id, label: item.label }); }
    finally {
      shellMenuInvoking.current.delete(token);
      const pending = shellMenuClosePending.current.get(token);
      if (pending) {
        shellMenuClosePending.current.delete(token);
        void windowsFilesRequest({ action: 'shellMenuClose', token: pending.token });
      }
    }
  };
  const nativeMenu = (items: WindowsShellMenuItem[], menu: WindowsShellMenu): ContextMenuItem[] => items.map((item) => ({ label: item.label.replace(/&/gu, ''), disabled: !item.enabled, separated: item.separator, ...(item.submenu ? { items: nativeMenu(item.submenu, menu) } : { onClick: () => { void invokeShellMenu(menu, item); } }) })).filter((i) => !!i.label);
  const copyPaths = async (list: WindowsFileEntry[]) => {
    const answer = await command<string[]>({ action: 'copyPath', refs: list.map((entry) => entryRef(entry, rootId)) });
    if ('error' in answer) return;
    // В кавычках, как в Windows: путь с пробелами вставится в командную строку одним куском
    try { await navigator.clipboard.writeText(answer.data.map((value) => `"${value}"`).join('\r\n')); toast(list.length === 1 ? 'Путь скопирован.' : `Скопировано путей: ${list.length}.`, 'success'); }
    catch { toast('Браузер не дал записать путь в буфер обмена. Разрешите доступ к буферу и повторите.', 'error'); }
  };
  const openRecent = async (file: RecentFile, inFolder = false) => {
    if (inFolder) { go(placeForRef({ rootId: file.ref.rootId, relativePath: file.ref.relativePath.split('/').slice(0, -1).join('/') }, catalog), file.name); return; }
    const answer = await command<WindowsFileEntry>({ action: 'stat', ref: file.ref });
    if ('error' in answer) forgetOpened(file.ref); else openEntry({ ...answer.data, rootId: file.ref.rootId });
  };
  const extract = async (entry: WindowsFileEntry) => {
    if (!ref) return;
    const answer = await command<WindowsFileEntry>({ action: 'extract', ref: entryRef(entry, rootId), parent: ref });
    if ('error' in answer) return;
    wanted.current = { names: [answer.data.name] }; void folder.reload();
  };
  const folderProperties = async (target: WindowsFileRef) => { const answer = await command<WindowsFileEntry>({ action: 'stat', ref: target }); if (answer.ok) setProperties({ entry: answer.data, rootId: target.rootId }); };
  const showShellMenu = async (event: React.MouseEvent) => {
    const generation = ++shellMenuOpenGeneration.current;
    const refs = menuEntries.map((entry) => entryRef(entry, rootId));
    if (!refs.length && ref) refs.push(ref);
    const answer = await windowsFilesRequest<WindowsShellMenu>({ action: 'shellMenu', refs, extended: true });
    if (answer.ok) {
      if (generation !== shellMenuOpenGeneration.current) { releaseShellMenu(answer.data); return; }
      shellMenuRef.current = answer.data;
      setShellMenu(answer.data);
      setContext({ x: event.clientX, y: event.clientY });
    } else if ('error' in answer && generation === shellMenuOpenGeneration.current) toast(answer.error.message, 'error');
  };
  // Программы, архивы и меню самой Windows работают с файлами этого компьютера; у файлов программы пути в Windows нет
  const allOnDisk = menuEntries.length > 0 && menuEntries.every((entry) => isDiskRoot(entry.rootId || rootId));
  const lockedWhy = docflow.lockReason(menuEntries);
  const contextItems: ContextMenuItem[] = shellMenu ? nativeMenu(shellMenu.items, shellMenu) : targetEntry ? [
    { label: 'Действия', row: [
      { label: 'Вырезать', hint: 'Ctrl+X', icon: <Scissors />, disabled: !!lockedWhy || busy, ...(lockedWhy ? { title: lockedWhy } : {}), onClick: () => void ops.cut(menuEntries) },
      { label: 'Копировать', hint: 'Ctrl+C', icon: <Copy />, disabled: busy, onClick: () => void ops.copy(menuEntries) },
      ...(targetEntry.kind === 'directory' ? [{ label: 'Вставить', hint: 'Ctrl+V', icon: <Clipboard />, disabled: !ops.clip || busy || menuEntries.length !== 1, onClick: () => void ops.paste(entryRef(targetEntry, rootId)) }] : []),
      { label: 'Переименовать', hint: 'F2', icon: <TextCursorInput />, disabled: menuEntries.length !== 1 || !!lockedWhy || busy, ...(lockedWhy ? { title: lockedWhy } : {}), onClick: () => setRename({ entry: targetEntry, rootId, name: targetEntry.name }) },
      { label: 'Удалить', hint: 'Del', icon: <Trash2 />, disabled: !!lockedWhy || busy, ...(lockedWhy ? { title: lockedWhy } : {}), onClick: () => void ops.trash(menuEntries) },
    ] },
    { label: 'Открыть', hint: 'Enter', icon: <FolderOpen />, disabled: !!lockedWhy && targetEntry.kind === 'file', ...(lockedWhy && targetEntry.kind === 'file' ? { title: `${lockedWhy} Открыть на правку нельзя.` } : {}), onClick: () => openMany(menuEntries) },
    { label: 'Открыть с помощью…', icon: <AppWindow />, disabled: !allOnDisk || menuEntries.length !== 1 || targetEntry.kind !== 'file', onClick: () => { void windowsFilesRequest<WindowsOpenWithHandler[]>({ action: 'openWithList', ref: entryRef(targetEntry, rootId) }).then((answer) => { if (answer.ok) setHandlers(answer.data); else if ('error' in answer) toast(answer.error.message, 'error'); }); } },
    { label: 'Копировать как путь', hint: 'Ctrl+Shift+C', icon: <Route />, onClick: () => void copyPaths(menuEntries) },
    ...(allOnDisk && menuEntries.length === 1 ? [{ label: 'Показать в Проводнике Windows', onClick: () => void command({ action: 'reveal', ref: entryRef(targetEntry, rootId) }) }] : []),
    ...(menuEntries.every((e) => isProgramRoot(e.rootId || rootId)) ? [{ label: 'Скачать', onClick: () => void downloadEntries(menuEntries, menuEntries.map((e) => entryRef(e, rootId))) }] : []),
    ...(targetEntry.kind === 'directory' ? [...(canManageBindings ? [{ label: 'Привязать к проекту', separated: true, disabled: !!targetEntry.draftId || !root?.available, onClick: () => setBindingDialog(entryRef(targetEntry, rootId)) }] : []), { label: 'Открыть в новой вкладке', icon: <SquarePlus />, onClick: () => openAside(targetEntry) }, { label: 'Закрепить в быстром доступе', icon: <Pin />, disabled: !!targetEntry.draftId, onClick: () => { void usePlacesStore.getState().pin(entryRef(targetEntry, rootId), true).then((result) => { if (!result.ok) toast(result.message || 'Не удалось закрепить папку', 'error'); }); } }] : []),
    ...(allOnDisk && menuEntries.length === 1 && isArchive(targetEntry.name) ? [{ label: 'Извлечь все…', icon: <FolderInput />, disabled: !canWrite, onClick: () => void extract(targetEntry) }] : []),
    { label: 'Сжать в ZIP-файл', icon: <FileArchive />, disabled: !allOnDisk || !canWrite, onClick: () => { if (ref) setArchive({ refs: menuEntries.map((e) => entryRef(e, rootId)), parent: { ...ref }, name: targetEntry.name.replace(/\.[^.]+$/u, '') + '.zip' }); } },
    { label: 'Свойства', hint: 'Alt+Enter', icon: <Info />, disabled: menuEntries.length !== 1, onClick: () => showProperties(targetEntry) },
    ...docflow.menuItems(menuEntries, targetEntry),
    { label: 'Показать дополнительные параметры', separated: true, disabled: !allOnDisk || !!lockedWhy, ...(lockedWhy ? { title: lockedWhy } : {}), onClick: () => { const fake = { clientX: context!.x, clientY: context!.y } as React.MouseEvent; void showShellMenu(fake); } },
  ] : [
    { label: 'Вид', icon: <LayoutList />, items: layoutItems(view, setView) },
    { label: 'Сортировка', icon: <ArrowDownUp />, items: sortItems(view, setView) },
    { label: 'Группировка', items: groupItems(view, setView) },
    { label: 'Обновить', hint: 'F5', icon: <RefreshCw />, onClick: refresh },
    { label: 'Вставить', hint: 'Ctrl+V', icon: <Clipboard />, separated: true, disabled: !ops.clip || !canWrite, onClick: () => void ops.paste() },
    ...(operations.undo.undo ? [{ label: `Отменить: ${operations.undo.undo.label}`, hint: 'Ctrl+Z', icon: <Undo2 />, disabled: busy, onClick: operations.undoLast }] : []),
    { ...panel.menuItem(), separated: true, disabled: !canWrite },
    ...docflow.folderMenuItems(ref),
    ...(ref && onDisk ? [{ label: 'Показать в Проводнике Windows', separated: true, onClick: () => void command({ action: 'reveal', ref }) }] : []),
    { label: 'Открыть Корзину', separated: !onDisk, onClick: () => go(RECYCLE) },
    ...(ref ? [{ label: 'Свойства', icon: <Info />, separated: true, onClick: () => void folderProperties(ref) }] : []),
  ];
  // Всё, что появляется по ходу дела, стоит в нижней строке: список под рукой не сдвигается
  const found = search.results;
  const note = found.active ? { text: `${found.status === 'running' ? 'Ищу…' : 'Поиск закончен.'} Найдено: ${entries.length}${found.reason === 'canceled' ? ', остановлен' : found.reason && found.reason !== 'complete' ? ', показана часть: уточните запрос' : ''}${found.error ? `. ${found.error}` : ''}`, error: !!found.error }
    : folder.error && folder.listing ? { text: `Список не обновился: ${folder.error}`, error: true }
      : placesError && ref ? { text: placesError, error: true }
        : folder.listing?.unreadableCount ? { text: `Без сведений: ${folder.listing.unreadableCount}, Windows не дала их прочитать`, error: false }
          : folder.listing?.truncated ? { text: 'Показаны не все: в папке слишком много файлов', error: false }
            : ref && access?.files === false && access.reason ? { text: access.reason, error: false } : null;
  const sharedSources = user?.id ? sourceBindings(user.id).filter((s) => s.audience !== 'NONE') : [];
  return <NetworkContext.Provider value={isServerExplorer() && loaded && !disks ? net : null}><div ref={screen} tabIndex={0} onKeyDown={onKeyDown} data-windows-explorer className={`@container relative flex h-full min-h-0 min-w-0 flex-col outline-none [color-scheme:light] dark:[color-scheme:dark] ${T.pane} ${T.text}`} style={{ fontFamily: FONT_STACK }}>
    {title}
    {net.path?<NetworkBar net={net}/>:<>
    <AddressBar place={place} catalog={catalog} canBack={tabs.canBack} canForward={tabs.canForward || net.at+1<net.paths.length} recent={tabs.recent} search={search} onBack={back} onForward={net.at+1<net.paths.length?()=>net.step(1):forward} onUp={up} onRefresh={refresh} onOpen={go} onJump={tabs.jump} focusAddressToken={addressToken} focusSearchToken={searchToken} />
    <CommandBar view={view} onView={setView} selected={selection.selected.length} busy={busy} canPaste={!!ops.clip && canWrite} onCut={() => void ops.cut(selection.selected)} onCopy={() => void ops.copy(selection.selected)} onPaste={() => void ops.paste()} onRename={askRename} onDelete={() => void ops.trash(selection.selected)} onShare={single && user?.id && !onDisk ? () => setShare(single) : undefined} onUndo={operations.undoLast} onRedo={operations.redoLast} undo={operations.undo.undo?.label} redo={operations.undo.redo?.label} pane={pane} onPane={setPane} onProperties={() => { if (single) showProperties(single); }} onBindFolder={canManageBindings && ref && root?.available ? () => setBindingDialog(ref) : undefined} nav={navShown} onNav={toggleNav} onSelectAll={ref || search.results.active ? selectAll : undefined} onClear={selection.clear} onInvert={() => whole('invert', selection.invert)} createItems={canWrite ? panel.menuItem().items : undefined} />
    </>}
    <div className="flex min-h-0 flex-1">
      {navShown && <NavPane place={place} onOpen={openPlace} onOpenInNewTab={openTab} onDropFiles={dropOnTree} />}
      {net.path?<NetworkList net={net}/>:<>
      <main ref={main} className="flex min-w-0 flex-1 flex-col" onDragOver={(e) => { if (canWrite) { e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey || e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; } }} onDrop={(e) => { if (ref) operations.drop(e); }} onContextMenu={(e) => { if (!e.defaultPrevented) { e.preventDefault(); if(ref)openContext({ x:e.clientX,y:e.clientY });else setHomeMenu({x:e.clientX,y:e.clientY,items:[{label:"Обновить",onClick:refresh},{label:"Открыть Корзину",onClick:()=>go(RECYCLE)}]}); } }}>
        {recycle && !search.results.active ? <RecyclePane onChanged={refresh} /> : search.results.active || ref ? <>
          {docflow.active && <div data-doc-filter className={`flex items-center gap-2 px-4 py-1 text-xs ${T.muted}`}><label className="flex items-center gap-2">Документы проекта<select aria-label="Фильтр документооборота" className="fx-input h-6 py-0 text-xs" value={docflow.filter} onChange={(e) => docflow.setFilter(e.target.value as typeof docflow.filter)}>{DOC_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label></div>}
          {ref && !search.results.active && (knownRoot?.available === false || (folder.error && !folder.listing)) ? <div role="alert" className="p-4 text-xs"><p>{folder.error || 'Сейчас эта папка недоступна. Проверьте, подключён ли диск или сеть.'}</p><Btn className="mt-3" onClick={refresh}>Повторить</Btn></div>
            : !search.results.active && (!folder.listing || !viewReady) ? <Later><p className={`p-4 text-xs ${T.muted}`}>Открываю папку…</p></Later>
              : !entries.length ? <p className={`p-6 text-center text-xs ${T.muted}`}>{search.results.active ? search.results.status === 'running' ? 'Ищу…' : search.results.error || 'Ничего не найдено.' : folder.listing?.unreadableCount ? 'Нет доступных для показа объектов.' : 'Эта папка пуста.'}</p>
                : <ContentsPane key={search.results.active ? 'search' : folderKey(ref)} doc={docflow.active ? docflow.doc : undefined} entries={entries} rootId={rootId} selection={selection} view={view} onViewChange={setView} faded={faded}
                  editing={rename ? { fileId: rename.entry.fileId, value: rename.name, onChange: (name) => setRename({ ...rename, name }), onCommit: (left, next) => void commitRename(left, next), onCancel: cancelRename } : undefined}
                  onOpen={openEntry} onOpenAside={openAside} onPress={(entry) => readAhead(entryRef(entry, rootId))} onRename={canWrite || !isDiskRoot(rootId) ? (entry) => { if (!busy) setRename({ entry, rootId, name: entry.name }); } : undefined}
                  onContext={(e, entry) => { e.preventDefault(); e.stopPropagation(); selection.context(entry); openContext({ x: e.clientX, y: e.clientY, entry }); }} onDragStart={beginDrag} onDrop={(event, entry) => operations.drop(event, entryRef(entry, rootId))}
                  scrollRef={folder.scrollRef} {...(search.results.active ? {} : { initialScroll: folder.initialScroll, onScrolled: folder.noteScroll })} />}
        </> : <PlacesPane place={place} catalog={catalog} quick={quick} loaded={loaded} error={placesError} shared={sharedSources.length} recent={recent} onOpenRecent={(file, inFolder) => void openRecent(file, inFolder)} onForgetRecent={(file) => forgetOpened(file.ref)} onOpen={go} onOpenInNewTab={(next) => tabs.open(next, false)} onMenu={(x, y, items) => setHomeMenu({ x, y, items })} onRecycle={() => go(RECYCLE)} onShared={() => navigate('/explorer?view=shared')} onRetry={refresh} />}
      </main>
      {pane !== 'none' && !recycle && <SelectionPane entries={selection.selected} rootId={single?.rootId || rootId} mode={pane} onProperties={showProperties} docDetails={docflow.details} />}
      </>}
    </div>
    {net.path?<footer className="flex h-6 shrink-0 items-center border-t border-slate-400/20 bg-[#f6f7f9] px-3 text-xs dark:bg-[#1c1c1c]">Элементов: {net.entries.length}</footer>:<ExplorerStatus count={`${ref || search.results.active ? entries.length : placesCount(place, catalog, quick)}`} hidden={recycle} selected={selection.selected}
      progress={ops.progress} onStop={ops.canCancel ? ops.cancel : undefined} note={note} layout={ref || search.results.active ? view.layout : undefined} onBindingUndo={lastBindingUndo && user?.id === lastBindingUndo.actorId ? () => void undoFolderBinding() : undefined} onLayout={(layout) => setView({ ...view, layout })} />}
    {homeMenu && <ContextMenu {...homeMenu} onClose={()=>setHomeMenu(null)}/>}
    {context && <ContextMenu x={context.x} y={context.y} items={contextItems} onClose={closeContext} />}
    {properties && <PropertiesWindow key={`${properties.rootId}:${properties.entry.fileId}`} {...properties} onClose={() => setProperties(null)} />}
    {bindingDialog && <ProjectFolderBindingDialog folder={bindingDialog} title={bindingDialog.relativePath.split(/[\\/]/u).filter(Boolean).pop() || place.name} onClose={() => setBindingDialog(null)} onChanged={(undo) => { setLastBindingUndo(undo ? { ...undo, actorId: user?.id || '' } : null); refreshBindings(); void folder.reload(); }} />}
    {share && user?.id && <FileShareDialog actorId={user.id} source={entryRef(share, rootId)} name={share.name} onClose={() => setShare(null)} />}

    {handlers && single && <Dialog title="Открыть с помощью" onClose={() => setHandlers(null)}>{handlers.length ? handlers.map((handler) => <button className={`block w-full rounded p-3 text-left text-xs ${T.paneHover}`} key={handler.id} onClick={() => { void command({ action: 'openWith', ref: entryRef(single, rootId), handlerId: handler.id }); setHandlers(null); }}>{handler.name}</button>) : <p className="text-xs">Windows не сообщила подходящие приложения.</p>}</Dialog>}
    {archive && <Dialog title="Сжать в ZIP-файл" onClose={() => { if (!busy) setArchive(null); }} footer={<><Btn disabled={busy} onClick={() => setArchive(null)}>Отмена</Btn><Btn tone="primary" disabled={busy || !archive.name.trim()} onClick={() => { void command({ action: 'archive', ...archive, name: archive.name.trim(), group: `archive-${Date.now()}` }).then((answer) => { if (answer.ok) { wanted.current = { names: [archive.name.trim()] }; setArchive(null); void folder.reload(); } }); }}>Сжать</Btn></>}><Field label="Имя архива"><Input autoFocus value={archive.name} onChange={(e) => setArchive({ ...archive, name: e.target.value })} /></Field></Dialog>}
    {panel.element}{operations.element}{docflow.element}
    {isServerExplorer() && <UploadPanel />}
  </div></NetworkContext.Provider>;
}
