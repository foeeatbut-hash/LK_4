/**
 * Скачивание из Проводника на сервере: файл обычным образом, папка и выделение — zip.
 *
 * Скачивание ведёт сам браузер по ссылке (так файл не попадает в память
 * страницы, а архив идёт потоком). Для архива сначала берётся билет: сервер
 * проверяет выбранное и отвечает короткой ссылкой — длинный список путей в адрес
 * не помещается.
 */
import { isProgramRoot, type WindowsFileEntry, type WindowsFileRef } from './windowsFiles';
import { useToastStore } from '../store/toastStore';

/** Адрес содержимого: файл компьютера отдаётся с диска, файл программы — из базы с проверкой прав */
export const downloadUrl = (ref: WindowsFileRef, inline = false): string => isProgramRoot(ref.rootId)
  ? `/api/explorer/download?rootId=${encodeURIComponent(ref.rootId)}&path=${encodeURIComponent(ref.relativePath)}${inline ? '&inline=1' : ''}`
  : `/api/explorer/disk/raw?root=${encodeURIComponent(ref.rootId)}&path=${encodeURIComponent(ref.relativePath)}${inline ? '' : '&download=1'}`;

function startDownload(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url; link.download = name; link.rel = 'noopener';
  document.body.appendChild(link); link.click(); link.remove();
}

/** Один файл — как есть; всё остальное — одним архивом */
export async function downloadEntries(entries: WindowsFileEntry[], refs: WindowsFileRef[]): Promise<void> {
  if (!entries.length) return;
  const toast = useToastStore.getState().addToast;
  if (entries.length === 1 && entries[0].kind === 'file') { startDownload(downloadUrl(refs[0]), entries[0].name); return; }
  try {
    const res = await fetch('/api/explorer/zip-ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refs: refs.map((r) => ({ rootId: r.rootId, relativePath: r.relativePath })) }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { toast(body.error || 'Не удалось подготовить архив', 'error'); return; }
    startDownload(body.url, body.name);
    toast(`Архив «${body.name}» скачивается`, 'info');
  } catch { toast('Нет связи с сервером. Повторите скачивание.', 'error'); }
}
