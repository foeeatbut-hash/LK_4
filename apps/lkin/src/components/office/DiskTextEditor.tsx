/**
 * Блокнот над настоящим файлом .md или .txt.
 *
 * Кодировка и переводы строк остаются такими, какими были в файле: старый
 * русский текст из Блокнота Windows не превращается в знаки вопроса.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WindowsFileRef } from '../../../filesystem/contracts';
import { DiskRefusal, copyDiskFile, createDiskFile, decodeText, diskCall, diskHref, encodeText, parentRef, readDiskFile, showInWindow, withSuffix, writeDiskFile, type MadeDiskFile, type TextShape } from '../../lib/diskOffice';
import { printHtml } from '../../lib/officePrint';
import { usePaneId, useWindowTitle } from '../../lib/paneTitle';
import NoteEditorHost, { type NoteEditorHandle, type NoteSaveState } from '../../screens/NoteEditorHost';
import { useModalStore } from '../../store/modalStore';
import { rememberDoc } from '../../store/recentStore';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import { Btn, Empty } from '../ui';
import DiskNotice from './DiskNotice';
import { useDiskFile } from './useDiskFile';
import { useFileMenu } from './useFileMenu';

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

  const saveCopy = async () => {
    const ext = /\.[^.]+$/.exec(name)?.[0] || '';
    const wanted = (await useModalStore.getState().openPrompt('Сохранить как', 'Новый файл появится в той же папке и откроется в этом окне. Исходный файл останется как есть.', 'Имя файла', withSuffix(name, '(копия)')))?.trim();
    if (!wanted) return;
    await handle.current?.flush();
    const text = pending.current;
    const bytes = text === null ? (await readDiskFile(fileRef)).bytes : encodeText(text, shape.current) as BodyInit;
    go(await copyDiskFile(fileRef, wanted.toLowerCase().endsWith(ext.toLowerCase()) ? wanted : wanted + ext, bytes));
  };
  const plain = /\.txt$/i.test(name);
  const print = async () => {
    if (!plain) { handle.current?.print(); return; }
    // У простого текста нет оформленной страницы: печатается как есть, ровным шрифтом
    await handle.current?.flush();
    const text = pending.current ?? decodeText((await readDiskFile(fileRef)).bytes).text;
    const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    await printHtml(`<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>${safe(name)}</title><style>@page{margin:15mm}pre{font:10.5pt/1.4 Consolas,'PT Mono',monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}</style></head><body><pre>${safe(text)}</pre></body></html>`);
  };
  const fileMenu = useFileMenu(fileRef, {
    canSave: dirty,
    create: () => void act(async () => go(await createDiskFile(new Uint8Array(), 'Новая заметка.md', parentRef(fileRef)))),
    save: () => void act(async () => { await handle.current?.flush(); }),
    saveAs: () => void act(saveCopy),
    print: () => void act(print),
    exports: plain ? [] : [
      { label: 'Документ Word', onClick: () => handle.current?.exportDocx() },
      { label: 'PDF через окно печати', onClick: () => handle.current?.print() },
    ],
  });

  if (failure) return <Empty title={`«${name}» не открывается`} text={failure}><Btn onClick={reload}>Попробовать ещё раз</Btn></Empty>;
  return (
    <div className="relative h-full w-full" data-disk-office="text" data-file={fileRef.relativePath}>
      <NoteEditorHost
        key={editorKey} ref={handle}
        path={`flux://disk/${/\.txt$/i.test(name) ? 'file.txt' : 'file'}`}
        name={name.replace(/\.[^.]+$/, '')} load={load} save={save} readOnly={!!file.meta && !file.editable && !dirty} onState={setState} onFrame={fileMenu.attach}
        exportFile={async (bytes, wanted) => { const made = await copyDiskFile(fileRef, wanted, bytes as BodyInit); return { name: made.name, href: diskHref(made)! }; }}
      />
      {fileMenu.menu}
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
