/**
 * Действия над файлами стола и слова о том, чем они кончились.
 *
 * Запись идёт в настоящий рабочий стол Windows (store/desktopStore), поэтому
 * отказ никогда не молчит: занятый файл, закрытая папка и пропавшая связь
 * должны отличаться от «ничего не произошло».
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useDesktopStore } from '../../store/desktopStore';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { rememberSectionUse } from '../../store/workspaceStore';
import { BIN_ID, type DeskItem } from '../../lib/desktop';
import { isShortcut, renamedTo, type DeskFile } from '../../lib/deskFiles';
import { diskHref } from '../../lib/diskOffice';
import { folderRefHref, windowsFilesRequest, windowsPropertiesHref, type WindowsFileRef, type WindowsFilesRequest } from '../../lib/windowsFiles';
import { getClip, makeClip, setClip, type OpResult } from '../files/fileOps';
import type { CreateKind } from '../files/createEntry';
import { bringToDesk, createHere, removeFromDesk } from './deskActions';

/** Корзина Windows — в «Проводнике», своей у стола нет */
const BIN_HREF = '/explorer?recycle=1';
export const isDeskFile = (item: DeskItem | undefined | null): item is DeskFile => !!item && 'entry' in item;

export function useDeskFiles() {
  const navigate = useNavigate();
  const addToast = useToastStore((s) => s.addToast);
  const openConfirm = useModalStore((s) => s.openConfirm);
  const desk = useDesktopStore;

  return React.useMemo(() => {
    const go = (to: string) => { rememberSectionUse(to.split('?')[0]); navigate(to); };
    const failed = (cause: any, text: string) => addToast(cause?.message || text, 'error');
    const report = (result: OpResult, text: string) => {
      const first = result.failed.slice(0, 3).map((f) => `«${f.name}»: ${f.message}`).join('; ');
      const more = result.failed.length > 3 ? ` и ещё ${result.failed.length - 3}` : '';
      if (first) addToast(`${text}: ${first}${more}`, 'error');
    };
    /** Просьба к Windows: запустить, показать в папке, отменить последнее действие */
    const ask = async (request: WindowsFilesRequest) => {
      const done = await windowsFilesRequest(request);
      if ('error' in done) addToast(done.error.message, 'error');
      return !('error' in done);
    };
    const inWindows = (item: DeskFile) => ask({ action: 'open', ref: item.ref });
    const filesOf = (ids: string[]) => desk.getState().items.filter((i) => ids.includes(i.id));

    const open = (item: DeskItem) => {
      if (item.kind === 'app') { go(item.path || '/'); return; }
      if (item.kind === 'bin') { go(BIN_HREF); return; }
      if (!isDeskFile(item)) return;
      if (item.kind === 'folder') { go(folderRefHref(item.ref)); return; }
      // Ярлык и файл, для которого у LK-in нет редактора, запускает сама Windows
      const href = isShortcut(item.entry) ? null : diskHref({ ref: item.ref, name: item.entry.name });
      if (href) go(href); else void inWindows(item);
    };

    return {
      open, inWindows,
      reveal: (item: DeskFile) => { void ask({ action: 'reveal', ref: item.ref }); },
      properties: (item: DeskFile) => go(windowsPropertiesHref(item.ref)),
      explorer: () => { const { root } = desk.getState(); go(root ? folderRefHref({ rootId: root.id, relativePath: '' }) : '/explorer'); },

      /** Возвращает значок нового, если его надо сразу назвать */
      create: async (kind: CreateKind): Promise<string | null> => {
        try {
          const made = await createHere(kind);
          desk.getState().select([made.id]);
          // Документ и таблицу открываем сразу: их создают, чтобы писать
          if (made.note) addToast(made.note, 'info');
          const href = kind === 'doc' || kind === 'sheet' ? diskHref(made) : null;
          if (href) { go(href); return null; }
          return made.id;
        } catch (cause) { failed(cause, 'Не удалось создать'); return null; }
      },

      /** false — имя не принято, поле остаётся с набранным */
      rename: async (item: DeskFile, typed: string): Promise<boolean> => {
        const name = renamedTo(item.entry, typed);
        if (/[\\/:*?"<>|]/u.test(name)) { addToast('В имени нельзя \\ / : * ? " < > |', 'error'); return false; }
        const taken = desk.getState().items.find((i) => i.id !== item.id && i.shared === item.shared && i.entry.name.toLowerCase() === name.toLowerCase());
        if (taken) { addToast(`«${taken.entry.name}» уже есть на столе. Выберите другое имя.`, 'error'); return false; }
        // Ответа Windows не ждём: новое имя уже на значке, а при отказе вернётся прежнее
        desk.getState().rename(item.id, name).catch((cause) => failed(cause, 'Не удалось переименовать'));
        return true;
      },

      trash: async (ids: string[]) => {
        const items = filesOf(ids);
        if (!items.length) return;
        const what = (list: DeskFile[]) => (list.length === 1 ? `«${list[0].name}»` : `выбранное (${list.length})`);
        const common = items.some((i) => i.shared) ? 'Значок с общего стола пропадёт у всех, кто работает за этим компьютером.' : undefined;
        if (!await openConfirm(`Убрать ${what(items)} в корзину Windows?`, common, { confirmLabel: 'В корзину', tone: 'danger' })) return;
        const gone = await removeFromDesk(items.map((i) => i.id));
        report(gone, 'Не удалось убрать');
        const left = items.filter((i) => gone.noBin.includes(i.id));
        if (left.length && await openConfirm(`Удалить ${what(left)} насовсем?`, 'Здесь у Windows нет корзины: вернуть удалённое не получится.', { confirmLabel: 'Удалить насовсем', tone: 'danger' })) {
          report(await removeFromDesk(left.map((i) => i.id), true), 'Не удалось удалить');
        }
      },

      take: (ids: string[], cut: boolean) => {
        const items = filesOf(ids);
        if (!items.length) return;
        const { rootId } = items[0].ref;
        setClip(makeClip(items.map((i) => ({ ...i.entry, rootId: i.ref.rootId })), rootId, cut));
      },
      paste: async () => {
        const clip = getClip();
        if (!clip) return;
        try {
          const result = await bringToDesk(clip.items, clip.cut);
          report(result, 'Не удалось вставить');
          const left = clip.items.filter((i) => result.failed.some((f) => f.name === i.name));
          if (clip.cut) setClip(left.length ? { ...clip, items: left } : null);
        } catch (cause) { failed(cause, 'Не удалось вставить'); }
      },

      /** Перенос мышью: с Ctrl — копия. */
      bring: async (items: { ref: WindowsFileRef; name: string; kind: DeskFile['entry']['kind'] }[], copy: boolean, into?: WindowsFileRef) => {
        try {
          const clip = makeClip(items.map((i) => ({
            name: i.name, relativePath: i.ref.relativePath, rootId: i.ref.rootId, kind: i.kind,
            storage: 'windows' as const, fileId: '', size: 0, modifiedAt: '', linked: false,
          })), items[0].ref.rootId, !copy);
          report(await bringToDesk(clip.items, !copy, into), copy ? 'Не удалось скопировать' : 'Не удалось перенести');
        } catch (cause) { failed(cause, 'Не удалось перенести'); }
      },

      undo: async () => { if (await ask({ action: 'undo' })) await desk.getState().load(); },
      removeIcon: (item: DeskItem) => { if (item.path && item.id !== BIN_ID) desk.getState().removeIcon(item.path); },
    };
  }, [navigate, addToast, openConfirm]);
}
export type DeskFilesApi = ReturnType<typeof useDeskFiles>;
