import React from 'react';
import { Btn } from '../ui';
import type { MenuItem } from '../ContextMenu';
import type { WindowsQuickAccessItem } from '../../lib/windowsFiles';
import { ICON_SIZE } from '../../lib/metrics';
import { FileIcon, IconBadges } from '../icons/FluxIcons';
import PlaceIcon from '../files/PlaceIcon';
import { placeForRef, placeForRoot, placeKey, type Place, type PlaceCatalog } from '../files/places';
import { computerPlaces, hasDisks, networkPlaces, programPlaces } from '../files/placesApi';
import { X as T } from '../files/explorerTheme';

const bytes = (n: number) => n < 1073741824 ? `${(n / 1048576).toFixed(0)} МБ` : n < 1099511627776 ? `${(n / 1073741824).toFixed(1)} ГБ` : `${(n / 1099511627776).toFixed(2)} ТБ`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="mb-6"><h2 className="mb-2 flex items-center gap-3 text-sm font-medium">{title}<span className={`h-px flex-1 ${T.groupLine}`} /></h2><div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-3 gap-y-1">{children}</div></section>;
}

/** Места без списка файлов: «Главная», «Этот компьютер» и «Сеть». */
export default function PlacesPane({ place, catalog, quick, loaded, error, shared, onOpen, onOpenInNewTab, onMenu, onRecycle, onShared, onRetry }: {
  place: Place; catalog: PlaceCatalog; quick: WindowsQuickAccessItem[]; loaded: boolean; error: string; shared: number;
  onOpen: (place: Place) => void; onOpenInNewTab: (place: Place) => void; onMenu: (x: number, y: number, items: MenuItem[]) => void;
  onRecycle: () => void; onShared: () => void; onRetry: () => void;
}) {
  const card = (target: Place) => {
    const volume = catalog.volumes.find((item) => item.root.id === target.ref!.rootId && !target.ref!.relativePath);
    const root = volume?.root ?? catalog.roots.find((item) => item.id === target.ref!.rootId);
    const used = volume && volume.size && volume.free != null ? (volume.size - volume.free) / volume.size : null;
    return <button key={placeKey(target)} type="button" disabled={root ? !root.available : false} title={root && !root.available ? 'Сейчас недоступно: проверьте подключение' : target.name} onClick={() => onOpen(target)}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onMenu(event.clientX, event.clientY, [{ label: 'Открыть', onClick: () => onOpen(target) }, { label: 'Открыть в новой вкладке', onClick: () => onOpenInNewTab(target) }]); }}
      className={`flex min-w-0 items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] ${T.paneHover} disabled:opacity-40`}>
      <PlaceIcon kind="folder" name={target.name} fileRef={target.ref} {...(volume ? { glyph: 'drive' as const } : {})} size={volume ? ICON_SIZE.medium : ICON_SIZE.row} />
      <span className="min-w-0 flex-1"><span className="block truncate">{target.name}</span>{used !== null && <><span className="my-1 block h-2 overflow-hidden rounded-sm bg-[#e5e5e5] dark:bg-[#3a3a3a]"><span className={`block h-full ${used > 0.9 ? 'bg-[#c42b1c] dark:bg-[#ff4343]' : 'bg-[#0078d4]'}`} style={{ width: `${Math.min(100, Math.max(0, used * 100))}%` }} /></span><span className={`block text-xs ${T.muted}`}>{bytes(volume!.free!)} свободно из {bytes(volume!.size!)}</span></>}</span>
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
      <Section title="Ещё">
        {shared > 0 && <button type="button" className={`flex items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] ${T.paneHover}`} onClick={onShared}><IconBadges shared size={ICON_SIZE.row}><FileIcon kind="folder" size={ICON_SIZE.row} /></IconBadges>Общий доступ · {shared}</button>}
        <button type="button" className={`flex items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] ${T.paneHover}`} onClick={onRecycle}><FileIcon kind="bin" size={ICON_SIZE.row} />Корзина</button>
      </Section>
    </>;
  };
  return <div className="min-h-0 flex-1 overflow-auto px-5 py-4 text-[13px]">
    {error && !catalog.roots.length ? <div role="alert" className="text-xs"><p>{error}</p><Btn className="mt-3" onClick={onRetry}>Повторить</Btn></div> : body()}
  </div>;
}

/** Сколько мест показано: для строки состояния */
export const placesCount = (place: Place, catalog: PlaceCatalog, quick: WindowsQuickAccessItem[]): number =>
  place.kind === 'network' ? networkPlaces(catalog).length : place.kind === 'computer' ? computerPlaces(catalog).length : quick.length || catalog.roots.length;
