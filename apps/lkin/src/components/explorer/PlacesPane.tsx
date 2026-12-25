import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Btn } from '../ui';
import FileBadge from '../ui/FileBadge';
import { formatDate } from '../files/entryText';
import type { RecentFile } from '../files/recentFiles';
import type { MenuItem } from '../ContextMenu';
import { isDiskRoot, type WindowsQuickAccessItem } from '../../lib/windowsFiles';
import { ICON_SIZE } from '../../lib/metrics';
import { FileIcon, IconBadges } from '../icons/FluxIcons';
import PlaceIcon from '../files/PlaceIcon';
import { placeForRef, placeForRoot, placeKey, type Place, type PlaceCatalog } from '../files/places';
import { computerPlaces, hasDisks, networkPlaces, programPlaces } from '../files/placesApi';
import { X as T } from '../files/explorerTheme';

const bytes = (n: number) => n < 1073741824 ? `${(n / 1048576).toFixed(0)} МБ` : n < 1099511627776 ? `${(n / 1073741824).toFixed(1)} ГБ` : `${(n / 1099511627776).toFixed(2)} ТБ`;

/** Группа с плитками, как «Устройства и диски» в Windows 11: заголовок сворачивает её */
function Section({ title, tiles = true, children }: { title: string; tiles?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  return <section className="mb-4">
    <h2><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`mb-1 flex h-8 w-full items-center gap-1 rounded px-1 text-left text-[14px] ${T.paneHover}`}>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{title}</button></h2>
    {open && <div className={tiles ? 'grid grid-cols-[repeat(auto-fill,254px)]' : ''}>{children}</div>}
  </section>;
}
const tile = `flex h-[62px] min-w-0 items-center gap-2 rounded px-2 text-left text-xs ${T.item}`;

/** Места без списка файлов: «Главная», «Этот компьютер» и «Сеть». */
export default function PlacesPane({ place, catalog, quick, loaded, error, shared, recent, onOpen, onOpenRecent, onForgetRecent, onOpenInNewTab, onMenu, onRecycle, onShared, onRetry }: {
  place: Place; catalog: PlaceCatalog; quick: WindowsQuickAccessItem[]; loaded: boolean; error: string; shared: number; recent: RecentFile[];
  onOpenRecent: (file: RecentFile, folder?: boolean) => void; onForgetRecent: (file: RecentFile) => void;
  onOpen: (place: Place) => void; onOpenInNewTab: (place: Place) => void; onMenu: (x: number, y: number, items: MenuItem[]) => void;
  onRecycle: () => void; onShared: () => void; onRetry: () => void;
}) {
  const whereIs = (target: Place) => target.ref!.rootId.startsWith('net-') ? 'Сетевая папка' : isDiskRoot(target.ref!.rootId) ? 'Этот компьютер' : 'Общая база программы';
  const card = (target: Place) => {
    const volume = catalog.volumes.find((item) => item.root.id === target.ref!.rootId && !target.ref!.relativePath);
    const root = volume?.root ?? catalog.roots.find((item) => item.id === target.ref!.rootId);
    const used = volume && volume.size && volume.free != null ? (volume.size - volume.free) / volume.size : null;
    return <button key={placeKey(target)} type="button" disabled={root ? !root.available : false} title={root && !root.available ? 'Сейчас недоступно: проверьте подключение' : target.name} onClick={() => onOpen(target)}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onMenu(event.clientX, event.clientY, [{ label: 'Открыть', onClick: () => onOpen(target) }, { label: 'Открыть в новой вкладке', onClick: () => onOpenInNewTab(target) }]); }}
      className={`${tile} disabled:opacity-40`}>
      <PlaceIcon kind="folder" name={target.name} fileRef={target.ref} {...(volume ? { glyph: 'drive' as const } : {})} size={ICON_SIZE.medium} />
      <span className="min-w-0 flex-1"><span className="block truncate">{target.name}</span>{used !== null && <><span className="my-0.5 block h-3 overflow-hidden border border-[#bcbcbc] bg-[#e6e6e6] dark:border-[#8a8a8a]"><span className={`block h-full ${used > 0.9 ? 'bg-[#c42b1c] dark:bg-[#ff4343]' : 'bg-[#0078d4]'}`} style={{ width: `${Math.min(100, Math.max(0, used * 100))}%` }} /></span><span className={`block text-xs ${T.muted}`}>{bytes(volume!.free!)} свободно из {bytes(volume!.size!)}</span></>}{!volume && <span className={`block truncate ${T.muted}`}>{whereIs(target)}</span>}</span>
    </button>;
  };
  const body = () => {
    if (!loaded) return <p className={`text-xs ${T.muted}`}>Открываю список мест…</p>;
    if (place.kind === 'network') {
      const list = networkPlaces(catalog);
      return <Section title="Сетевые папки и диски">{list.length ? list.map(card) : <p className={`col-span-full py-2 text-xs ${T.muted}`}>Сетевых папок пока нет. Введите адрес вида {'\\\\сервер\\папка'} в строке адреса, и она появится здесь.</p>}</Section>;
    }
    if (place.kind === 'computer') return <Section title="Устройства и диски">{computerPlaces(catalog).map(card)}</Section>;
    const program = programPlaces(catalog), disks = hasDisks(catalog);
    const known = quick.length ? quick.map((item) => placeForRef(item.ref, catalog)) : catalog.roots.filter((root) => root.available && root.kind !== 'custom' && !program.some((item) => item.ref!.rootId === root.id)).map((root) => placeForRoot(root.id, catalog));
    return <>
      {disks && <Section title="Быстрый доступ">{known.map(card)}</Section>}
      {disks && <Section title="Устройства и диски">{computerPlaces(catalog).map(card)}</Section>}
      {!!program.length && <Section title="Папки программы">{program.map(card)}</Section>}
      {!!recent.length && <Section title="Последние" tiles={false}>{recent.map((file) => <button key={`${file.ref.rootId}/${file.ref.relativePath}`} type="button" title={file.name} onDoubleClick={() => onOpenRecent(file)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); onOpenRecent(file); } }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onMenu(event.clientX, event.clientY, [{ label: 'Открыть', onClick: () => onOpenRecent(file) }, { label: 'Открыть расположение файла', onClick: () => onOpenRecent(file, true) }, { label: 'Удалить из «Последних»', separated: true, onClick: () => onForgetRecent(file) }]); }}
        className={`flex h-8 w-full min-w-0 items-center gap-2 rounded px-2 text-left text-xs focus:bg-[#cce8ff] dark:focus:bg-[#4d4d4d] ${T.item}`}><FileBadge file={file.name} size={ICON_SIZE.row} /><span className="min-w-0 flex-[2] truncate">{file.name}</span><span className={`w-32 shrink-0 truncate ${T.muted}`}>{formatDate(file.at)}</span><span className={`min-w-0 flex-[2] truncate ${T.muted}`}>{placeForRef({ rootId: file.ref.rootId, relativePath: file.ref.relativePath.split('/').slice(0, -1).join('/') }, catalog).trail.map((step) => step.name).join(' › ')}</span></button>)}</Section>}
      <Section title="Ещё">
        {shared > 0 && <button type="button" className={tile} onClick={onShared}><IconBadges shared size={ICON_SIZE.medium}><FileIcon kind="folder" size={ICON_SIZE.medium} /></IconBadges>Общий доступ · {shared}</button>}
        <button type="button" className={tile} onClick={onRecycle}><FileIcon kind="bin" size={ICON_SIZE.medium} />Корзина</button>
      </Section>
    </>;
  };
  return <div className="fx-explorer-scroll min-h-0 flex-1 overflow-auto px-2 py-2 text-xs">
    {error && !catalog.roots.length ? <div role="alert" className="text-xs"><p>{error}</p><Btn className="mt-3" onClick={onRetry}>Повторить</Btn></div> : body()}
  </div>;
}

/** Сколько мест показано: для строки состояния */
export const placesCount = (place: Place, catalog: PlaceCatalog, quick: WindowsQuickAccessItem[]): number =>
  place.kind === 'network' ? networkPlaces(catalog).length : place.kind === 'computer' ? computerPlaces(catalog).length : quick.length || catalog.roots.length;
