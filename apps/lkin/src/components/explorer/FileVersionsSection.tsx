import React from 'react';
import { Btn } from '../ui';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { emitBrowserFilesChanged } from '../../lib/windowsFiles';

interface Version { id: string; version: number; size: number; createdAt: string }
const size = (n: number) => n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(0)} КБ` : `${(n / 1048576).toFixed(1)} МБ`;

/**
 * Версии файла на сервере: прежнее содержимое перед каждой перезаписью. Список,
 * скачивание и возврат — маршруты Flux Office (server/routes/officeFiles.ts,
 * officeVersions.ts): у Проводника и редакторов одна история, а не две.
 * «Вернуть» — это новая запись, поэтому то, что было в файле до возврата,
 * тоже станет версией, и передумать можно.
 */
export default function FileVersionsSection({ fileId, name, rootId, relativePath, onRestored }: { fileId: string; name: string; rootId: string; relativePath: string; onRestored?: () => void }) {
  const [versions, setVersions] = React.useState<Version[] | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/office/files/${encodeURIComponent(fileId)}/versions`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || 'Версии недоступны'); setVersions([]); return; }
      setError(''); setVersions(body.versions || []);
    } catch { setError('Нет связи с сервером'); setVersions([]); }
  }, [fileId]);
  React.useEffect(() => { setVersions(null); void load(); }, [load]);

  const restore = async (v: Version) => {
    const ok = await useModalStore.getState().openConfirm('Вернуть версию', `Файл «${name}» станет таким, каким был ${new Date(v.createdAt).toLocaleString('ru-RU')} (версия ${v.version}). Нынешнее содержимое сохранится как новая версия.`, { confirmLabel: 'Вернуть' });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/office/files/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(v.id)}/restore`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { useToastStore.getState().addToast(body.error || 'Не удалось вернуть версию', 'error'); return; }
      useToastStore.getState().addToast(`Возвращена версия ${v.version}`, 'success');
      emitBrowserFilesChanged({ rootId, relativePath, rescan: true });
      onRestored?.();
      await load();
    } finally { setBusy(false); }
  };
  const downloadName = (v: Version) => name.replace(/(\.[^.]+)?$/, ` (версия ${v.version})$1`);

  return <section data-file-versions className="mt-4">
    <h4 className="mb-1 text-xs font-medium">Версии</h4>
    {versions === null ? <p className="text-xs text-slate-500">Загрузка…</p>
      : error ? <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
        : !versions.length ? <p className="text-xs text-slate-500">Файл ещё не перезаписывали: прежних версий нет.</p>
          : <ul className="divide-y divide-slate-200 text-xs dark:divide-slate-700">
            {versions.map((v) => <li key={v.id} data-version={v.version} className="flex flex-wrap items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1">Версия {v.version} · {new Date(v.createdAt).toLocaleString('ru-RU')} · {size(v.size)}</span>
              <a className="fx-btn fx-btn-sm" href={`/api/office/files/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(v.id)}/raw`} download={downloadName(v)}>Скачать версию</a>
              <Btn disabled={busy} onClick={() => void restore(v)}>Вернуть эту версию</Btn>
            </li>)}
          </ul>}
  </section>;
}
