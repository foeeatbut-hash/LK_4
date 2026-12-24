import { useEffect } from 'react';
import { isProgramRoot } from '../../lib/windowsFiles';
import { useWorkFolderStore } from '../../store/workFolderStore';
import type { FolderListing } from '../files/useFolder';
import { pathText, type Place } from '../files/places';

/** Сообщить остальным программам, в какой папке человек работает: новый документ ляжет сюда. */
export function useWorkFolderReport({ windowId, place, listing, readOnly }: { windowId: string; place: Place | null; listing: FolderListing | null; readOnly: boolean }) {
  const ref = place?.ref, access = listing?.access;
  useEffect(() => {
    if (!windowId) return;
    const { report } = useWorkFolderStore.getState();
    if (!place || !ref) { report(windowId, null); return; }
    // Пока список не пришёл, прежняя папка уже не рабочая, а про новую ещё не известно, можно ли в неё писать
    if (!listing) return;
    const program = isProgramRoot(ref.rootId);
    report(windowId, {
      folderId: program ? listing.folderId ?? null : null,
      folder: { rootId: ref.rootId, relativePath: ref.relativePath },
      rootId: ref.rootId, relativePath: ref.relativePath, name: place.name, path: pathText(place),
      writable: !readOnly && access?.files !== false && (!program || !!listing.folderId),
      reason: access?.files === false || readOnly ? access?.reason || 'Папка открыта только для чтения.' : '',
    });
  }, [windowId, ref?.rootId, ref?.relativePath, listing, readOnly]);
  useEffect(() => () => useWorkFolderStore.getState().forget(windowId), [windowId]);
}
