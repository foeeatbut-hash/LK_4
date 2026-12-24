/**
 * Блокнот над настоящим файлом .md или .txt.
 *
 * Кодировка и переводы строк остаются такими, какими были в файле: старый
 * русский текст из Блокнота Windows не превращается в знаки вопроса.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WindowsFileRef } from '../../../filesystem/contracts';
import { DiskRefusal, copyDiskFile, decodeText, diskCall, diskHref, encodeText, readDiskFile, showInWindow, writeDiskFile, type MadeDiskFile, type TextShape } from '../../lib/diskOffice';
import { usePaneId, useWindowTitle } from '../../lib/paneTitle';
import NoteEditorHost, { type NoteEditorHandle, type NoteSaveState } from '../../screens/NoteEditorHost';
import { rememberDoc } from '../../store/recentStore';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import { Btn, Empty } from '../ui';
import DiskNotice from './DiskNotice';
import { useDiskFile } from './useDiskFile';

const withSuffix = (name: string, suffix: string) => name.replace(/(\.[^.]+)?$/, (ext) => ` ${suffix}${ext}`);

export default function DiskTextEditor({ fileRef }: { fileRef: WindowsFileRef }) {
  const paneId = usePaneId();
  const addToast = useToastStore((s) => s.addToast);
  const name = fileRef.relativePath.split('/').pop() || '';
  const [editorKey, setEditorKey] = useState(0);
  const [failure, setFailure] = useState('');
  const [state, setState] = useState<NoteSaveState>('idle');
  const [busy, setBusy] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const shape = useRef<TextShape>({ encoding: 'utf-8', bom: false, crlf: false });
  /** Последний текст, который редактор просил записать: с ним работают кнопки полоски */
  const pending = useRef<string | null>(null);
  const handle = useRef<NoteEditorHandle>(null);

  const dirty = state === 'dirty' || state === 'error';
  const file = useDiskFile(fileRef, 'text', {
    dirty: () => stateRef.current === 'dirty' || stateRef.current === 'error',
    saving: () => stateRef.current === 'saving',
    reload: () => { reload(); addToast('Файл изменили в другом месте. Показана свежая версия', 'info'); },
  });
  const reload = () => { pending.current = null; setFailure(''); setState('idle'); stateRef.current = 'idle'; setEditorKey((k) => k + 1); };
  const { base, saved, refused, clientId } = file;

  useWindowTitle(name);
  useEffect(() => {
    const href = diskHref({ ref: fileRef, name });
    if (href) rememberDoc({ href, title: name, kind: 'note', at: Date.now() });
  }, [fileRef, name]);

  const load = useCallback(async () => {
    try {
      const r = await readDiskFile(fileRef);
      const d = decodeText(r.bytes);
      shape.current = d.shape;
      saved(r.sha256);
      return d.text;
    } catch (e: any) { setFailure(e.message); throw e; }
  }, [fileRef, saved]);

  const save = useCallback(async (text: string) => {
    pending.current = text;
    if (!base.current) throw new DiskRefusal('Файл не открыт', 'CLOSED');
    try {
      const r = await writeDiskFile(fileRef, encodeText(text, shape.current) as BodyInit, base.current, { clientId, auto: true });
      saved(r.sha256);
      pending.current = null;
    } catch (e) { refused(e); throw e; }
  }, [fileRef, base, clientId, saved, refused]);

  // Файл освободился — записать отложенное, не дожидаясь новой буквы
  const free = file.editable;
  useEffect(() => {
    if (!free || pending.current === null || stateRef.current !== 'error') return;
    const text = pending.current;
    save(text).then(() => setState('saved'), () => undefined);
  }, [free, save, file.meta]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e: any) { addToast(String(e?.message || e), 'error'); } finally { setBusy(false); }
  };
  const go = (made: MadeDiskFile) => { if (made.note) addToast(made.note, 'info'); const href = diskHref(made); if (href) showInWindow(paneId, href); };

  if (failure) return <Empty title={`«${name}» не открывается`} text={failure}><Btn onClick={reload}>Попробовать ещё раз</Btn></Empty>;
  return (
    <div className="relative h-full w-full" data-disk-office="text">
      <NoteEditorHost
        key={editorKey} ref={handle}
        path={`flux://disk/${/\.txt$/i.test(name) ? 'file.txt' : 'file'}`}
        name={name.replace(/\.[^.]+$/, '')} load={load} save={save} readOnly={!!file.meta && !file.editable && !dirty} onState={setState}
        exportFile={async (bytes, wanted) => { const made = await copyDiskFile(fileRef, wanted, bytes as BodyInit); return { name: made.name, href: diskHref(made)! }; }}
      />
      {file.trouble && <DiskNotice trouble={file.trouble} dirty={dirty} busy={busy} on={{
        aside: () => void act(async () => {
          const text = pending.current;
          const bytes = text === null ? (await readDiskFile(fileRef)).bytes : encodeText(text, shape.current) as BodyInit;
          const made = await copyDiskFile(fileRef, withSuffix(name, text === null ? '(копия)' : '(моя версия)'), bytes);
          stateRef.current = 'idle';
          go(made);
        }),
        fromDisk: () => void act(async () => { await diskCall('rescue', fileRef, { method: 'DELETE' }); reload(); await file.check(); }),
        overwrite: () => void act(async () => {
          if (pending.current === null) return;
          base.current = (await diskCall<{ sha256: string }>('meta', fileRef)).sha256;
          await save(pending.current);
          setState('saved');
        }),
        take: () => void act(file.take),
        retry: () => void act(async () => { if (pending.current !== null) { await save(pending.current); setState('saved'); } else await handle.current?.flush(); file.clearError(); }),
        dismiss: file.clearError,
        rescueBack: () => void act(async () => { await diskCall('restore', fileRef, { method: 'POST' }, { version: 'rescue' }); reload(); await file.check(); }),
        rescueCopy: () => void act(async () => {
          const made = await diskCall<MadeDiskFile>('restore', fileRef, { method: 'POST' }, { version: 'rescue', as: 'copy', name: withSuffix(name, '(несохранённые правки)') });
          await file.check();
          const href = diskHref(made);
          if (href) useWindowStore.getState().open(href);
        }),
        rescueDrop: () => void act(async () => { await diskCall('rescue', fileRef, { method: 'DELETE' }); await file.check(); }),
      }} />}
    </div>
  );
}
