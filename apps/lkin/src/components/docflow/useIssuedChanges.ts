/**
 * «Данные в программе поменялись после выпуска A» (ситуация круга 3 макета
 * OfficeScenarios): выпущенный файл не трогаем, а у строки пишем «есть
 * изменения для ревизии B». Проверка та же, что перед выпуском
 * (строка «Данные изменились: N» в окне выпуска): сервер сравнивает привязанные
 * ячейки файла с данными проекта. Файл читает мост на компьютере; в браузере
 * без моста, у PDF и у файла без привязок проверять нечего — пометки нет.
 */
import React from 'react';
import { refOfLink } from '../../lib/docflowFiles';
import { windowsFilesRequest, type WindowsFileContent } from '../../lib/windowsFiles';
import type { ProjectFolderBinding } from '../../lib/projectFolderBindings';

/** Сколько привязанных значений файла разошлись с данными проекта; null — проверить нельзя. */
export async function fileDataChanges(projectId: string, link: { folderKey: string; relativePath: string; fileName: string } | null | undefined, bindings: ProjectFolderBinding[]): Promise<number | null> {
  if (!link || !/\.(xlsx|docx)$/i.test(link.fileName)) return null;
  try {
    const ref = await refOfLink(link, bindings);
    if (!ref) return null;
    const read = await windowsFilesRequest<WindowsFileContent>({ action: 'read', ref });
    if ('error' in read) return null;
    const answer = await fetch('/api/project-data/office-local/changes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, base64: read.data.base64 }),
    });
    return answer.ok ? Number((await answer.json()).count) || 0 : null;
  } catch { return null; /* документ без привязок к данным: проверять нечего */ }
}

/** Текст пометки у выпущенной строки; пусто — пометки нет. */
export function pendingChangesNote(issuedRevision: string, nextRevision: string | null, count: number | null): string {
  if (!count || count < 1) return '';
  return `Есть изменения для ревизии ${nextRevision || 'следующей'}: данные в программе изменились после выпуска ${issuedRevision} (${count}). Выпущенный файл не меняется.`;
}

/** Проверка для выпущенной ревизии: один раз на файл и при изменениях реестра. */
export function useIssuedChanges(projectId: string, link: { id: string; folderKey: string; relativePath: string; fileName: string; sha256?: string } | null | undefined, bindings: ProjectFolderBinding[], issued: boolean) {
  const [count, setCount] = React.useState<number | null>(null);
  const key = issued && link ? `${projectId}|${link.id}|${link.sha256 || ''}|${bindings.length}` : '';
  React.useEffect(() => {
    setCount(null);
    if (!key || !link) return;
    let alive = true;
    void fileDataChanges(projectId, link, bindings).then((n) => { if (alive) setCount(n); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return count;
}
