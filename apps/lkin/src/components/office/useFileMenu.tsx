/**
 * Меню «Файл» и клавиши файла поверх редактора.
 *
 * В самой GenOffice это меню программы, которого в окне браузера нет: без него
 * у Таблицы, PDF и Блокнота не было ни печати, ни выгрузки, а Ctrl+P печатал
 * страницу LK-in вместо документа.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WindowsFileRef } from '../../../filesystem/contracts';
import ContextMenu, { type MenuItem } from '../ContextMenu';
import { diskCall, diskHref, withSuffix, type MadeDiskFile } from '../../lib/diskOffice';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';

export interface FileMenuActions {
  save: () => void;
  saveAs: () => void;
  print: () => void;
  /** Чем ещё можно выгрузить: PDF, CSV, Word… */
  exports?: MenuItem[];
  /** Новый файл того же вида; у PDF нет */
  create?: () => void;
  canSave: boolean;
}

interface DiskVersion { id: string; at: number; size: number }
const when = (at: number) => new Date(at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export function useFileMenu(fileRef: WindowsFileRef, actions: FileMenuActions) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const live = useRef(actions);
  live.current = actions;
  const off = useRef<() => void>(() => undefined);

  const openVersion = useCallback(async (v: DiskVersion) => {
    const name = fileRef.relativePath.split('/').pop() || '';
    try {
      const made = await diskCall<MadeDiskFile>('restore', fileRef, { method: 'POST' }, { version: v.id, as: 'copy', name: withSuffix(name, `(${when(v.at).replace(/:/g, '-')})`) });
      const href = diskHref(made);
      if (href) useWindowStore.getState().open(href);
    } catch (e: any) { useToastStore.getState().addToast(String(e?.message || e), 'error'); }
  }, [fileRef]);

  const show = useCallback(async (x: number, y: number) => {
    const versions = await diskCall<{ versions: DiskVersion[] }>('versions', fileRef).then((r) => r.versions, () => []);
    const a = live.current;
    setMenu({
      x, y, items: [
        ...(a.create ? [{ label: 'Создать', onClick: a.create }] : []),
        { label: 'Открыть…', onClick: () => useWindowStore.getState().open('/explorer') },
        { label: 'Сохранить', hint: 'Ctrl+S', disabled: !a.canSave, separated: true, onClick: a.save },
        { label: 'Сохранить как…', hint: 'Ctrl+Shift+S', onClick: a.saveAs },
        {
          label: 'Прежние версии', disabled: !versions.length, title: versions.length ? 'Откроется отдельным файлом рядом' : 'Появятся после первых сохранений',
          items: versions.length ? versions.slice(0, 12).map((v) => ({ label: when(v.at), onClick: () => void openVersion(v) })) : undefined,
        },
        { label: 'Печать…', hint: 'Ctrl+P', separated: true, onClick: a.print },
        ...(a.exports?.length ? [{ label: 'Выгрузить', items: a.exports }] : []),
      ],
    });
  }, [fileRef, openVersion]);

  /** Вызывать, когда загрузилась страница редактора */
  const attach = useCallback((frame: HTMLIFrameElement | null, keys = true) => {
    off.current();
    const w = frame?.contentWindow;
    if (!frame || !w) return;
    const onMenu = (e: Event) => {
      const at = frame.getBoundingClientRect();
      const d = (e as CustomEvent<{ x: number; y: number }>).detail;
      void show(at.left + d.x, at.top + d.y);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.code !== 'KeyP' || e.shiftKey) return;
      e.preventDefault(); e.stopImmediatePropagation();
      live.current.print();
    };
    w.addEventListener('flux-file-menu', onMenu);
    if (keys) w.addEventListener('keydown', onKey, true);
    off.current = () => { try { w.removeEventListener('flux-file-menu', onMenu); w.removeEventListener('keydown', onKey, true); } catch { /* окно редактора уже закрыто */ } };
  }, [show]);
  useEffect(() => () => off.current(), []);

  return { attach, menu: menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> };
}
