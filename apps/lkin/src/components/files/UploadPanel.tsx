import React from 'react';
import { Upload, X } from 'lucide-react';
import { Btn, Dialog } from '../ui';
import { useUploadStore, type UploadItem } from '../../store/uploadStore';
import { cancelUpload, pendingUploads, type PendingUpload } from '../../lib/explorerUploadCore';
import { useToastStore } from '../../store/toastStore';
import { X as T } from './explorerTheme';

const size = (n: number) => n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(0)} КБ` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} МБ` : `${(n / 1073741824).toFixed(2)} ГБ`;
const STATUS: Record<UploadItem['status'], string> = { queued: 'В очереди', uploading: 'Загрузка', done: 'Готово', skipped: 'Пропущен', error: 'Ошибка', canceled: 'Отменён' };

/**
 * Полоса хода загрузки в окне Проводника: общий ход, ход по файлам, отмена,
 * вопрос при совпадении имён и предложение докачать то, что не дошло до
 * перезагрузки страницы. Состояние — в uploadStore: панель только показывает.
 */
export default function UploadPanel() {
  const { items, conflict, cancel, cancelAll, retry, clearFinished, resolveConflict, enqueue } = useUploadStore();
  const [forAll, setForAll] = React.useState(false);
  const [pending, setPending] = React.useState<PendingUpload[]>([]);
  const resume = React.useRef<HTMLInputElement>(null);

  // После перезагрузки страницы на сервере могли остаться недогруженные файлы: по ним предлагается докачка
  React.useEffect(() => { void pendingUploads().then(setPending); }, []);
  const activeIds = new Set(items.filter((i) => i.status === 'queued' || i.status === 'uploading').map((i) => `${i.target.rootId}/${i.target.path}/${i.name}`));
  const stale = pending.filter((p) => !activeIds.has(`${p.rootId}/${p.path}/${p.name}`));

  const onResume = (list: FileList | null) => {
    if (!list?.length) return;
    const picked = Array.from(list);
    const jobs: Array<{ file: File; target: { rootId: string; path: string } }> = [];
    for (const p of stale) {
      const file = picked.find((f) => f.name === p.name && f.size === p.size && f.lastModified === p.lastModified);
      if (file) jobs.push({ file, target: { rootId: p.rootId, path: p.path } });
    }
    if (!jobs.length) useToastStore.getState().addToast('Среди выбранных нет файлов с незавершённой загрузкой: имя, размер и дата файла должны совпасть.', 'error');
    else { enqueue(jobs); setPending((all) => all.filter((p) => !jobs.some((j) => j.file.name === p.name && j.file.size === p.size))); }
    if (resume.current) resume.current.value = '';
  };
  const dropPending = async () => { for (const p of stale) await cancelUpload(p.id); setPending([]); };

  const running = items.filter((i) => i.status === 'queued' || i.status === 'uploading');
  const totalBytes = items.reduce((n, i) => n + i.size, 0);
  const sentBytes = items.reduce((n, i) => n + (i.status === 'done' ? i.size : i.sent), 0);
  const percent = totalBytes ? Math.min(100, Math.floor((sentBytes / totalBytes) * 100)) : 100;
  if (!items.length && !stale.length) return null;

  return <>
    <div data-upload-panel role="region" aria-label="Загрузка файлов" className={`absolute bottom-8 right-3 z-30 flex w-80 max-w-[calc(100%-1.5rem)] flex-col rounded-lg border text-xs shadow-lg ${T.line} ${T.pane} ${T.text}`}>
      <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'inherit' }}>
        <Upload size={14} />
        <span className="min-w-0 flex-1 truncate font-medium" data-upload-summary>
          {running.length ? `Загрузка: ${items.length - running.length} из ${items.length} · ${percent}%` : items.length ? 'Загрузка завершена' : 'Есть недогруженные файлы'}
        </span>
        {running.length > 0 && <button type="button" className={`rounded px-1.5 py-0.5 ${T.iconButton}`} onClick={cancelAll}>Отменить всё</button>}
        {!running.length && items.length > 0 && <button type="button" aria-label="Скрыть" className={`rounded px-1.5 py-0.5 ${T.iconButton}`} onClick={clearFinished}><X size={14} /></button>}
      </div>
      {running.length > 0 && <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 w-full bg-black/10 dark:bg-white/10"><div className="h-full bg-[#0067c0] dark:bg-[#4cc2ff]" style={{ width: `${percent}%` }} /></div>}
      {stale.length > 0 && <div data-upload-resume className="border-b p-3" style={{ borderColor: 'inherit' }}>
        <p className="mb-2">Не докачано файлов: {stale.length}. Выберите те же файлы — загрузка продолжится с того же места.</p>
        <div className="flex gap-2"><Btn onClick={() => resume.current?.click()}>Выбрать файлы</Btn><Btn onClick={() => void dropPending()}>Отменить докачку</Btn></div>
        <input ref={resume} type="file" multiple hidden data-testid="explorer-resume" onChange={(e) => onResume(e.target.files)} />
      </div>}
      <ul className="max-h-56 overflow-auto">
        {items.map((item) => <li key={item.id} data-upload-item={item.status} className="flex items-center gap-2 px-3 py-1.5">
          <div className="min-w-0 flex-1">
            <div className="truncate" title={item.name}>{item.name}</div>
            <div className={`${T.muted} truncate`} title={item.error}>
              {item.status === 'uploading' || item.status === 'queued' ? `${STATUS[item.status]} · ${size(item.sent)} из ${size(item.size)}` : item.status === 'error' ? item.error : item.status === 'done' && item.replaced ? 'Заменён, прежняя версия сохранена' : STATUS[item.status]}
            </div>
            {item.status === 'uploading' && <div className="mt-1 h-1 bg-black/10 dark:bg-white/10"><div className="h-full bg-[#0067c0] dark:bg-[#4cc2ff]" style={{ width: `${item.size ? Math.floor((item.sent / item.size) * 100) : 100}%` }} /></div>}
          </div>
          {item.status === 'error' && <button type="button" className={`rounded px-1.5 py-0.5 ${T.iconButton}`} onClick={() => retry(item.id)}>Повторить</button>}
          {(item.status === 'queued' || item.status === 'uploading' || item.status === 'error') && <button type="button" aria-label={`Отменить загрузку ${item.name}`} className={`rounded px-1.5 py-0.5 ${T.iconButton}`} onClick={() => cancel(item.id)}><X size={14} /></button>}
        </li>)}
      </ul>
    </div>
    {conflict && <Dialog title="Файл с таким именем уже есть" onClose={() => resolveConflict('skip', false)} footer={<>
      <Btn onClick={() => resolveConflict('skip', forAll)}>Пропустить</Btn>
      <Btn onClick={() => resolveConflict('keep', forAll)}>Оставить оба</Btn>
      <Btn tone="primary" onClick={() => resolveConflict('replace', forAll)}>Заменить</Btn>
    </>}>
      <p className="text-sm">В папке уже есть «{conflict.name}» ({size(conflict.existingSize)}, изменён {new Date(conflict.existingModified).toLocaleString('ru-RU')}).</p>
      <p className="mt-2 text-xs text-slate-500">«Заменить» сохраняет прежнее содержимое в версиях файла. «Оставить оба» добавит к имени номер.</p>
      <label className="mt-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={forAll} onChange={(e) => setForAll(e.target.checked)} />Применить ко всем следующим файлам</label>
    </Dialog>}
  </>;
}
