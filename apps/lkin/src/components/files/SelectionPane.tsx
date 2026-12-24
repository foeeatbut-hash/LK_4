import React from 'react';
import { base64ToBytes, isProgramRoot, isServerExplorer, windowsFilesRequest, type WindowsFileEntry, type WindowsThumbnail } from '../../lib/windowsFiles';
import WindowsFileIcon from '../explorer/WindowsFileIcon';
import { ICON_SIZE } from '../../lib/metrics';
import { entryRef } from './fileOps';
import { downloadUrl } from '../../lib/explorerDownload';
import { X as T } from './explorerTheme';

export default function SelectionPane({ entries, rootId, mode, onProperties, docDetails }: { entries: WindowsFileEntry[]; rootId: string; mode: 'details' | 'preview'; onProperties: (entry: WindowsFileEntry) => void; /** Блок «Документооборот» для файла проекта (docs/docflow-program.md, 3.2). */ docDetails?: (entry: WindowsFileEntry) => React.ReactNode }) {
  const entry = entries.length === 1 ? entries[0] : null;
  const [preview, setPreview] = React.useState<{ image?: string; text?: string; pdf?: string; error?: string }>({});
  React.useEffect(() => {
    let active = true; let objectUrl = '';
    setPreview({});
    if (!entry) return;
    const ref = entryRef(entry, rootId);
    if (mode === 'preview' && entry.kind === 'file') {
      const ext = entry.name.split('.').pop()?.toLowerCase() || '';
      const image = /^(png|jpe?g|gif|webp|bmp)$/u.test(ext);
      const text = /^(txt|md|csv|json|log|xml|ini|yaml|yml)$/u.test(ext);
      if (isServerExplorer()) {
        // Байты берутся потоком по ссылке показа (тот же путь прав, что у скачивания), без base64 в JSON
        if ((image || text || ext === 'pdf') && entry.size <= (text ? 2 : 64) * 1048576) {
          void fetch(downloadUrl(ref, true)).then(async (res) => {
            if (!active) return;
            if (!res.ok) { setPreview({ error: 'Предварительный просмотр недоступен: сервер не отдал файл.' }); return; }
            const blob = await res.blob();
            if (!active) return;
            if (text) setPreview({ text: await blob.text() });
            else { objectUrl = URL.createObjectURL(blob); setPreview(ext === 'pdf' ? { pdf: objectUrl } : { image: objectUrl }); }
          }).catch(() => { if (active) setPreview({ error: 'Предварительный просмотр недоступен: нет связи с сервером.' }); });
        } else if (!isProgramRoot(ref.rootId)) void windowsFilesRequest<WindowsThumbnail>({ action: 'thumbnail', ref, size: 512, thumbnailOnly: true }).then((answer) => { if (active) setPreview(answer.ok && answer.data?.thumbnail ? { image: answer.data.dataUrl } : { error: 'Просмотра для этого файла здесь нет. Откройте его двойным нажатием.' }); });
        else setPreview({ error: 'Просмотра для этого файла здесь нет. Откройте его двойным нажатием.' });
      } else if ((image || text || ext === 'pdf') && entry.size <= (text ? 2 : 32) * 1048576) {
        void windowsFilesRequest<{ base64: string }>({ action: 'read', ref }).then((answer) => {
          if (!active) return;
          if ('error' in answer) { setPreview({ error: answer.error.message }); return; }
          const bytes = base64ToBytes(answer.data.base64);
          if (text) setPreview({ text: new TextDecoder().decode(bytes) });
          else { objectUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}` })); setPreview(ext === 'pdf' ? { pdf: objectUrl } : { image: objectUrl }); }
        });
      } else void windowsFilesRequest<WindowsThumbnail>({ action: 'thumbnail', ref, size: 512, thumbnailOnly: true }).then((answer) => { if (active) setPreview(answer.ok && answer.data.thumbnail ? { image: answer.data.dataUrl } : { error: 'Предварительный просмотр недоступен.' }); });
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [entry?.fileId, entry?.modifiedAt, rootId, mode]);
  return <aside aria-label={mode === 'preview' ? 'Предварительный просмотр' : 'Сведения'} className={`flex w-72 min-w-0 shrink-0 flex-col overflow-auto border-l p-4 ${T.line} ${T.pane} ${T.text}`}>
    {!entry ? <p className={`text-xs ${T.muted}`}>{entries.length ? `Выбрано элементов: ${entries.length}` : 'Выберите файл.'}</p> : <>
      <div className="mb-4 flex items-center gap-3"><WindowsFileIcon entry={entry} size={ICON_SIZE.medium} /><h2 className="min-w-0 break-words text-sm">{entry.name}</h2></div>
      {mode === 'preview' && <div className="min-h-32 mb-4">{preview.image ? <img alt={entry.name} src={preview.image} className="max-h-96 max-w-full object-contain" /> : preview.pdf ? <object aria-label={entry.name} data={preview.pdf} type="application/pdf" className="h-[500px] w-full"><a href={preview.pdf} download={entry.name}>Скачать PDF</a></object> : preview.text !== undefined ? <pre className="whitespace-pre-wrap break-words text-xs">{preview.text}</pre> : <p className={`text-xs ${T.muted}`}>{preview.error || (entry.kind === 'directory' ? 'Папка' : 'Загрузка просмотра…')}</p>}</div>}
      <dl className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-3 text-xs">{[
        ['Тип', entry.kind === 'directory' ? 'Папка' : entry.name.split('.').pop()?.toUpperCase() || 'Файл'],
        ['Размер', entry.kind === 'directory' ? '—' : `${entry.size.toLocaleString('ru-RU')} Б`],
        ['Изменён', new Date(entry.modifiedAt).toLocaleString('ru-RU')],
        ['Хранение', entry.storage === 'flux' ? 'Черновик Flux' : isProgramRoot(entry.rootId || rootId) ? 'Программа, общая база' : 'Этот компьютер'],
      ].map(([label, value]) => <React.Fragment key={label}><dt className={T.muted}>{label}</dt><dd className="min-w-0 break-words">{value}</dd></React.Fragment>)}</dl>
      {docDetails?.(entry)}
      <button type="button" onClick={() => onProperties(entry)} className={`mt-5 rounded py-2 text-xs ${T.iconButton}`}>Свойства</button>
    </>}
  </aside>;
}
