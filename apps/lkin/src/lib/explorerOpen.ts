/**
 * Куда ведёт двойное нажатие на файл сервера.
 *
 * Word, Excel, PDF, Markdown и архивы открываются теми программами LKIN, что
 * уже умеют работать с файлом на сервере по номеру (lib/fileTypes.ts). Всё
 * остальное — картинки, текст — в окне файла по пути (WindowsFileHost), а
 * то, что показать нечем, там же предлагает «Скачать».
 */
import { diskHref } from './diskOffice';
import { appsFor, canOpenInFlux } from './fileTypes';
import { fileRefHref, type WindowsFileEntry, type WindowsFileRef } from './windowsFiles';

/**
 * Каким окном программы открыть файл с диска этого компьютера; null — программой,
 * назначенной в Windows, как при двойном нажатии в самой Windows. Свои
 * редакторы знает Офис.
 */
export function diskFileHref(name: string, ref: WindowsFileRef): string | null {
  return diskHref({ name, ref });
}

export function openServerFile(entry: WindowsFileEntry, ref: WindowsFileRef): string {
  const like = { id: entry.fileId, name: entry.name };
  // Файлы «Каталога ВЕЗА» не строки базы: у них нет номера для программ, они открываются в окне файла
  if (!entry.fileId.startsWith('cat:') && canOpenInFlux(like)) { const app = appsFor(like)[0]; if (app) return app.href(like); }
  return fileRefHref(ref);
}
