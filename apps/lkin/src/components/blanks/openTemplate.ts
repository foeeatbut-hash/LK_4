/** Окно шаблона: просторное, потому что рядом с листом стоит панель, и одно на шаблон */
import type { BlankDocRef, BlankTemplateView } from '../../../office/blank/types';
import { useWindowStore } from '../../store/windowStore';
import { refHref, templateHref } from './api';

const SIZE = { w: 1480, h: 960 };
export function openTemplate(t: Pick<BlankTemplateView, 'id' | 'projectId' | 'name' | 'format'>): void {
  const store = useWindowStore.getState();
  // Имя стоит в адресе, а шаблон могли переименовать: своё окно узнаём по номеру
  const mine = `path=${encodeURIComponent(`${t.projectId}/${t.id}/`)}`;
  const open = store.windows.find((w) => w.href.startsWith('/blank-template') && w.href.includes(mine));
  if (open) store.open(open.href); else store.openAnother(templateHref(t), SIZE);
}
export const openSample = (ref: BlankDocRef): void => useWindowStore.getState().openAnother(refHref(ref), SIZE);
