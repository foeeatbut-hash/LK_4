/**
 * Выгрузка — настоящий файл на компьютере человека.
 *
 * Любая выгрузка кончается одинаково: файл лежит в папке, открытой в
 * Проводнике, а если открытой папки нет — на рабочем столе Windows. Человеку
 * называют место, файл открывается в Офисе тем же адресом, что и двойной щелчок.
 *
 * Раньше выгрузки ложились в базу, в папку «Выгрузки»: в Windows их не было
 * видно, а Проводник показывает только настоящие файлы.
 */
import { openHref } from './fileTypes';
import { createDiskFile, currentDiskFolder, diskHref, folderTitle, parentRef } from './diskOffice';

export interface SavedFile {
  name: string;
  /** Адрес редактора; null — открыть такой файл в LK-in нечем */
  href: string | null;
  /** Куда лёг файл — словами для человека, вместе с причиной, если не в открытую папку */
  said: string;
}

/** Положить байты новым файлом. Имя — желаемое: занятое станет «Имя (2)» */
export async function saveNewFile(bytes: ArrayBuffer | Uint8Array | Blob, name: string): Promise<SavedFile> {
  const made = await createDiskFile(bytes, name, currentDiskFolder());
  const said = `Файл «${made.name}» сохранён: ${folderTitle(parentRef(made.ref))}`;
  return { name: made.name, href: diskHref(made), said: made.note ? `${said}. ${made.note}` : said };
}

/** Адрес файла, который лежит в базе (документы проекта), — тот же, что у двойного щелчка */
export const editorHref = (f: { id: string; name: string }): string => openHref({ id: f.id, name: f.name });
