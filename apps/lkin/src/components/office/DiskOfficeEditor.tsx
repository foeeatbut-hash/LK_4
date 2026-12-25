/**
 * Документ, Таблица и PDF над настоящим файлом компьютера.
 *
 * Редактор GenOffice живёт во фрейме и о диске не знает: открыть, записать,
 * напечатать он просит это окно. Документ отдаёт готовые байты, и окно пишет их
 * само; у Таблицы и PDF байты собирает их главный процесс на сервере
 * (server/diskOffice/sockets.ts), окно передаёт ему вызовы.
 *
 * Правки записываются сами, когда человек остановился. Записать нельзя (файл
 * открыт в Word, изменён, пропал) — правки остаются в окне, копия лежит в папке
 * данных LK-in, а полоска говорит, что можно сделать (DiskNotice.tsx).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WindowsFileRef } from '../../../filesystem/contracts';
import { guardClose } from '../../lib/closeGuard';
import {
  DiskRefusal, copyDiskFile, createBlankDiskFile, diskCall, diskHref, parentRef, readDiskFile, showInWindow, withSuffix, writeDiskFile, type MadeDiskFile,
} from '../../lib/diskOffice';
import { fromOwnFrame, isOfficeEditorReadyMessage, isOfficeFrameTitle, isOfficeMsg, targetOrigin } from '../../lib/officeBridge';
import { hideOfficeLinks } from '../../lib/officeLinks';
import { sheetOutput } from '../../lib/officePrint';
import { usePaneId, useWindowTitle } from '../../lib/paneTitle';
import { useModalStore } from '../../store/modalStore';
import { rememberDoc } from '../../store/recentStore';
import { useStore } from '../../store/store';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import { Btn, Empty } from '../ui';
import DiskNotice from './DiskNotice';
import { localAnswer } from './OfficeAppEditor';
import { useFileMenu } from './useFileMenu';
import { useDiskFile } from './useDiskFile';

export type DiskEditorKind = 'docs' | 'sheets' | 'pdf';

/**
 * Связь экрана с редактором внутри: «Бланки» кладут поверх Документа и Таблицы свою
 * панель и просят вставить параметр. Сам редактор файла об этом ничего не знает.
 */
export interface OfficeLink {
  kind: DiskEditorKind;
  tell: (event: string, payload?: unknown) => void;
  /** Записать файл сейчас. false — записать не удалось, почему — видно в полоске окна */
  save: () => Promise<boolean>;
}
export interface OfficeOverlay { onLink: (link: OfficeLink | null) => void; onTell: (what: string, payload: any) => void }

const TITLE: Record<DiskEditorKind, string> = { docs: 'Офис — Документ', sheets: 'Офис — Таблица', pdf: 'Офис — PDF' };
const RECENT = { docs: 'text', sheets: 'sheet', pdf: 'pdf' } as const;
const READY_MS = 45_000;
/** Сколько тишины ждать перед записью и сколько самое большее копить правки */
const QUIET_MS: Record<DiskEditorKind, number> = { docs: 2500, sheets: 2500, pdf: 4000 };
const MAX_UNSAVED_MS = 20_000;
const SAVE_MS = 180_000;


export default function DiskOfficeEditor({ kind, fileRef, overlay, quiet }: { kind: DiskEditorKind; fileRef: WindowsFileRef; overlay?: OfficeOverlay; /** Не напоминать, что это только просмотр: окно говорит об этом само */ quiet?: boolean }) {
  const paneId = usePaneId();
  const over = useRef(overlay);
  over.current = overlay;
  const theme = useStore((s) => s.theme);
  const addToast = useToastStore((s) => s.addToast);
  const frame = useRef<HTMLIFrameElement>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  const [failure, setFailure] = useState('');
  const [name, setName] = useState(fileRef.relativePath.split('/').pop() || '');
  const [dirty, setDirtyState] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = useRef({ phase, theme, name });
  now.current = { phase, theme, name };
  const dirtyRef = useRef(false);
  const saving = useRef(0);
  const autoUntil = useRef(0);
  const activity = useRef({ last: 0, since: 0, failedAt: 0, aside: 0 });
  const waits = useRef(new Map<string, (v: any) => void>());
  const session = useRef<Promise<number> | null>(null);
  const sessionId = useRef(0);
  /** Имя копии, выбранное кнопкой полоски: переспрашивать его не нужно */
  const presetCopy = useRef('');
  const stale = useRef(new WeakSet<object>());

  const setDirty = useCallback((on: boolean) => {
    if (on && !dirtyRef.current) activity.current.since = Date.now();
    dirtyRef.current = on;
    setDirtyState(on);
  }, []);
  const send = useCallback((msg: object) => {
    frame.current?.contentWindow?.postMessage({ flux: 'office', ...msg }, targetOrigin(window.location.origin));
  }, []);
  const sendIpc = useCallback((channel: string, ...args: unknown[]) => send({ event: 'ipc', payload: { channel, args } }), [send]);
  /** Вопрос редактору; молчание — null */
  const ask = useCallback(<T,>(event: string, answer: string, ms: number): Promise<T | null> => new Promise((resolve) => {
    const done = (v: any) => { if (waits.current.get(answer) === done) waits.current.delete(answer); resolve(v); };
    waits.current.set(answer, done);
    if (kind === 'docs') send({ event }); else sendIpc(event);
    setTimeout(() => done(null), ms);
  }), [kind, send, sendIpc]);

  const file = useDiskFile(fileRef, kind, {
    dirty: () => dirtyRef.current,
    saving: () => saving.current > 0,
    reload: () => reloadRef.current(true),
  });
  const { base, request, emit, listen, saved, refused, clientId } = file;

  /** Открыть файл заново таким, какой он на диске */
  const reload = (fromOutside = false) => {
    if (fromOutside) addToast('Файл изменили в другом месте. Показана свежая версия', 'info');
    // Документ подменяет содержимое на месте: страница не мигает
    if (kind === 'docs' && fromOutside && now.current.phase === 'ready') {
      void docsRequest('open', {}).then((r) => { if (r) send({ event: 'open', payload: r }); });
      return;
    }
    if (frame.current?.contentWindow) stale.current.add(frame.current.contentWindow);
    if (sessionId.current) emit('disk-office:close', { session: sessionId.current });
    session.current = null;
    sessionId.current = 0;
    base.current = '';
    setDirty(false);
    setFailure('');
    setPhase('loading');
    setFrameKey((k) => k + 1);
  };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const openAt = useCallback((made: MadeDiskFile, sameWindow: boolean) => {
    if (made.note) addToast(made.note, 'info');
    const href = diskHref(made);
    if (!href) return;
    if (!sameWindow) { useWindowStore.getState().open(href); return; }
    // Правки уже в новом файле: старое окно ни о чём не спрашивает
    dirtyRef.current = false;
    showInWindow(paneId, href);
  }, [addToast, paneId]);

  const askCopyName = useCallback(async (): Promise<string> => {
    const preset = presetCopy.current;
    presetCopy.current = '';
    if (preset) return preset;
    const ext = /\.[^.]+$/.exec(now.current.name)?.[0] || '';
    const wanted = (await useModalStore.getState().openPrompt('Сохранить как', 'Новый файл появится в той же папке и откроется в этом окне. Исходный файл останется как есть.', 'Имя файла', withSuffix(now.current.name, '(копия)')))?.trim();
    if (!wanted) return '';
    return wanted.toLowerCase().endsWith(ext.toLowerCase()) ? wanted : wanted + ext;
  }, []);

  const ensureSession = useCallback(() => {
    if (!session.current) {
      const mine: Promise<number> = request<{ session: number; name: string; sha256: string }>('disk-office:open', { ref: fileRef, clientId }).then((r) => {
        // Пока открывали, окно перечитало файл: этот сеанс уже ничей
        if (session.current !== mine) { emit('disk-office:close', { session: r.session }); throw new DiskRefusal('Файл открывается заново', 'CLOSED'); }
        sessionId.current = r.session;
        saved(r.sha256);
        setName(r.name);
        return r.session;
      });
      session.current = mine;
      mine.catch((e) => {
        if (session.current !== mine) return;
        session.current = null;
        setFailure(String(e?.message || e));
        setPhase('failed');
      });
    }
    return session.current;
  }, [request, emit, saved, fileRef, clientId]);

  /** Попросить редактор записать файл. true — записано */
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (now.current.phase !== 'ready') return !dirtyRef.current;
    if (kind === 'docs') {
      const st = await ask<{ dirty: boolean }>('closeCheck', 'closeCheck', 3000);
      if (st && !st.dirty) { setDirty(false); return true; }
      return (await ask<boolean>('closeSave', 'closeSaveResult', SAVE_MS)) === true;
    }
    if (!dirtyRef.current) return true;
    return (await ask<boolean>(kind === 'pdf' ? 'pdf:close-save-request' : 'workbook:close-save-request', kind === 'pdf' ? 'pdf:close-save-result' : 'workbook:close-save-result', SAVE_MS)) === true;
  }, [kind, ask, setDirty]);

  useEffect(() => {
    if (phase !== 'ready') return;
    over.current?.onLink({ kind, save: saveNow, tell: (event, payload) => { if (kind === 'docs') send({ event, payload }); else sendIpc(event, payload); } });
    return () => over.current?.onLink(null);
  }, [phase, kind, frameKey, saveNow, send, sendIpc]);

  // ── Документ: байты отдаёт редактор, пишет окно ──
  const docsRequest = useCallback(async (op: string, p: any): Promise<unknown> => {
    if (op === 'isBlank') return false;
    if (op === 'theme') return now.current.theme;
    if (op === 'autoSave') return true;
    if (op === 'open') {
      try {
        const r = await readDiskFile(fileRef);
        saved(r.sha256);
        setName(r.name);
        return { fileId: 'disk', name: r.name, bytes: r.bytes, sha256: r.sha256 };
      } catch (e: any) { setFailure(e.message); setPhase('failed'); return null; }
    }
    // Лист, на котором файл не открылся, записывать нельзя: это стёрло бы документ
    if (now.current.phase === 'failed' || !base.current) return { ok: false, reason: 'external-modified' };
    if (op === 'save') {
      saving.current++;
      try {
        const r = await writeDiskFile(fileRef, p.bytes, base.current, { auto: p.auto === true, clientId });
        saved(r.sha256);
        return { ok: true };
      } catch (e: any) {
        activity.current.failedAt = Date.now();
        return refused(e) ? { ok: false, reason: 'external-modified' } : { ok: false, error: e.message };
      } finally { saving.current--; }
    }
    if (op === 'recovery') {
      await diskCall('rescue', fileRef, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'X-Client-Id': clientId }, body: p.bytes });
      return { ok: true };
    }
    if (op === 'saveCopy') {
      const wanted = await askCopyName();
      if (!wanted) return { ok: false };
      const made = await copyDiskFile(fileRef, wanted, p.bytes);
      addToast(`Сохранено: ${made.name}`, 'success');
      setTimeout(() => openAt(made, true), 0);
      return { ok: true, path: `flux://file/copy` };
    }
    if (op === 'exportText') {
      const made = await copyDiskFile(fileRef, now.current.name.replace(/\.[^.]+$/, '') + p.ext, new TextEncoder().encode(p.text));
      addToast(`Файл рядом с документом: ${made.name}`, 'success');
      return { ok: true, path: made.name };
    }
    return null;
  }, [fileRef, clientId, saved, refused, base, askCopyName, openAt, addToast]);

  // ── Таблица и PDF: вызовы редактора — его главному процессу ──
  const hostRequest = useCallback(async (channel: string, args: any[]): Promise<{ result?: unknown; error?: string }> => {
    if (channel === 'app:get-auto-save-default') return { result: { on: true, updatedAt: 1 } };
    const local = localAnswer(channel, now.current.theme);
    if (local.hit) return local.error ? { error: local.error } : { result: local.value };
    if (channel === 'pdf:print') { frame.current?.contentWindow?.print(); return { result: { ok: true } }; }
    if (kind === 'sheets') {
      const printed = await sheetOutput(channel, args[0]);
      if (printed !== undefined) return { result: printed };
      if (channel === 'workbook:export-csv') {
        const made = await copyDiskFile(fileRef, String(args[0]?.fileName || 'Таблица.csv'), new TextEncoder().encode(`\ufeff${String(args[0]?.content || '').replace(/^\ufeff/, '')}`));
        return { result: { canceled: false, path: made.name } };
      }
    }
    const id = await ensureSession();
    const isSave = channel === 'workbook:save' || channel === 'pdf:save';
    const isCopy = channel === 'workbook:save' && args[0]?.mode === 'save-as';
    const copyName = isCopy ? await askCopyName() : '';
    if (isCopy && !copyName) return { result: { canceled: true } };
    const auto = isSave && Date.now() < autoUntil.current;
    if (isSave) saving.current++;
    try {
      const r = await request<{ result?: any; sha256?: string; copy?: MadeDiskFile }>('disk-office:ipc', {
        session: id, channel, args, auto, copyName, ...(isSave && overwriteWith.current ? { baseSha: overwriteWith.current } : {}),
      });
      if (r.sha256) saved(r.sha256);
      if (r.copy) { addToast(`Сохранено: ${r.copy.name}`, 'success'); const made = r.copy; setTimeout(() => openAt(made, true), 0); }
      return { result: r.result };
    } catch (e: any) {
      if (!isSave) return { error: String(e?.message || e) };
      activity.current.failedAt = Date.now();
      const known = refused(e);
      // Для Таблицы «отменено» значит, что правки ещё не записаны, и она их держит
      if (known && kind === 'sheets') return { result: { canceled: true } };
      return { error: String(e?.message || e) };
    } finally { if (isSave) saving.current--; }
  }, [kind, fileRef, ensureSession, request, saved, refused, askCopyName, openAt, addToast]);
  const overwriteWith = useRef('');

  const savePdfCopy = useCallback(async () => {
    const wanted = await askCopyName();
    if (!wanted) return;
    sendIpc('pdf:save-as-flow', true);
    setBusy(true);
    try {
      const r = await request<{ copy: MadeDiskFile }>('disk-office:copy', { session: await ensureSession(), name: wanted });
      addToast(`Сохранено: ${r.copy.name}`, 'success');
      openAt(r.copy, true);
    } catch (e: any) { addToast(String(e?.message || e), 'error'); }
    finally { setBusy(false); sendIpc('pdf:save-as-flow', false); }
  }, [askCopyName, sendIpc, request, ensureSession, openAt, addToast]);

  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      const from = frame.current?.contentWindow;
      if (!fromOwnFrame(e.source, from, e.origin, window.location.origin) || !e.source || stale.current.has(e.source)) return;
      const m = e.data;
      if (!isOfficeMsg(m)) return;
      const reply = (msg: object) => { if (from === frame.current?.contentWindow) send({ reply: m.id, ...msg }); };
      if (isOfficeEditorReadyMessage(kind, m)) { setPhase((p) => (p === 'failed' ? p : 'ready')); return; }
      if (kind === 'docs') {
        if (String(m.op).startsWith('blank:')) { over.current?.onTell(m.op, m.payload); return; }
        const wait = waits.current.get(m.op);
        if (wait) { wait(m.payload); return; }
        if (m.op === 'openFailed') {
          setFailure('Редактор не смог разобрать этот документ. Файл не изменён');
          setPhase('failed');
          return;
        }
        if (m.op === 'newFile') {
          try { openAt(await createBlankDiskFile('doc', parentRef(fileRef)), false); } catch (err: any) { addToast(`Документ не создан: ${err.message}`, 'error'); }
          return;
        }
        if (m.op === 'openFile') { useWindowStore.getState().open('/explorer'); return; }
        if (m.id === undefined) return;
        try { reply({ result: await docsRequest(m.op, m.payload || {}) }); }
        catch (err: any) { reply({ result: { ok: false, error: String(err?.message || err) } }); }
        return;
      }
      // Лента «Шаблон» одна на оба редактора и говорит без вызова главного процесса
      if (String(m.op).startsWith('blank:')) { over.current?.onTell(m.op, m.payload); return; }
      if (m.op === 'flux:save-as') { void savePdfCopy(); return; }
      const channel = String(m.payload?.channel || '');
      const args = Array.isArray(m.payload?.args) ? m.payload.args : [];
      if (m.op === 'ipc-send') {
        if (channel.startsWith('flux:')) return;
        if (channel.startsWith('blank:')) { over.current?.onTell(channel, args[0]); return; }
        if (/dirty-changed$/.test(channel)) setDirty(args[0] === true);
        if (channel === 'workbook:pending-edits') setDirty(Number(args[0]) > 0);
        const wait = waits.current.get(channel);
        if (wait) wait(args[0]);
        const id = await ensureSession().catch(() => 0);
        if (id) emit('disk-office:send', { session: id, channel, args });
        return;
      }
      if (m.op !== 'ipc' || m.id === undefined) return;
      if (channel === 'flux:x-config') { reply({ result: { collab: false, key: '' } }); return; }
      try { reply(await hostRequest(channel, args)); } catch (err: any) { reply({ error: String(err?.message || err) }); }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [kind, fileRef, send, docsRequest, hostRequest, ensureSession, emit, savePdfCopy, openAt, addToast, setDirty]);

  useEffect(() => listen('disk-office:event', (m) => {
    if (m?.session && m.session === sessionId.current) sendIpc(m.channel, ...(m.args || []));
  }), [listen, sendIpc]);
  // Связь вернулась (компьютер спал) — сеанс редактора на сервере ждал окно
  useEffect(() => listen('connect', () => {
    if (!sessionId.current) return;
    request('disk-office:resume', { session: sessionId.current, clientId }).catch((e) => {
      if (!dirtyRef.current) reloadRef.current();
      else refused(e);
    });
  }), [listen, request, clientId, refused]);

  useEffect(() => {
    if (phase !== 'ready') return;
    if (kind === 'docs') send({ event: 'theme', payload: theme }); else sendIpc('app:theme-changed', theme);
  }, [theme, phase, kind, send, sendIpc]);
  useEffect(() => {
    if (phase !== 'ready') return;
    if (kind === 'docs') send({ event: 'readOnly', payload: !file.editable });
    if (kind === 'sheets') sendIpc('flux:set-read-only', { readOnly: !file.editable });
  }, [file.editable, phase, kind, send, sendIpc]);

  // Автосохранение: человек остановился — записать
  const editable = file.editable;
  useEffect(() => {
    if (phase !== 'ready') return;
    let asking = false;
    const timer = setInterval(async () => {
      const a = activity.current;
      const t = Date.now();
      if (asking || saving.current || !frame.current?.contentWindow) return;
      if (t - a.last < QUIET_MS[kind] && !(dirtyRef.current && t - a.since > MAX_UNSAVED_MS && t - a.last > 700)) return;
      // Прошлая запись не удалась: не повторять каждую секунду
      if (a.failedAt && t - a.failedAt < 5000) return;
      // Писать сейчас нельзя (файл занят или изменён): сервер откажет, но отложит правки у себя
      if (!editable && a.aside > a.last) return;
      asking = true;
      if (!editable) a.aside = t;
      try {
        if (kind === 'docs') setDirty((await ask<{ dirty: boolean }>('closeCheck', 'closeCheck', 2000))?.dirty === true);
        if (!dirtyRef.current) return;
        autoUntil.current = Date.now() + 1500;
        if (kind === 'pdf') {
          const active = frame.current?.contentDocument?.activeElement as HTMLElement | null;
          if (active?.matches('input,textarea,[contenteditable="true"]')) return;
          if ((await ask<boolean>('pdf:close-save-request', 'pdf:close-save-result', SAVE_MS)) !== true) a.failedAt = Date.now() + 25_000;
        } else frame.current?.contentWindow?.dispatchEvent(new Event('flux-autosave'));
      } finally { asking = false; }
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, editable, kind, ask, setDirty]);

  useWindowTitle(name);
  useEffect(() => {
    const href = diskHref({ ref: fileRef, name });
    if (phase === 'ready' && href) rememberDoc({ href, title: name, kind: RECENT[kind], at: Date.now() });
  }, [phase, name, kind, fileRef]);

  // Закрытие окна и вкладки браузера
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (dirtyRef.current) e.preventDefault(); };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, []);
  const troubleRef = useRef(file.trouble);
  troubleRef.current = file.trouble;
  useEffect(() => {
    if (!paneId.startsWith('win:')) return;
    return guardClose(paneId.slice(4), async () => {
      if (now.current.phase !== 'ready' || await saveNow()) return true;
      const t = troubleRef.current;
      return useModalStore.getState().openConfirm('Правки не записаны в файл',
        `${t && 'text' in t ? `${t.text}. ` : ''}LK-in отложил их у себя и предложит вернуть, когда вы снова откроете этот файл. Закрыть окно?`, { confirmLabel: 'Закрыть' });
    });
  }, [paneId, saveNow]);
  useEffect(() => () => { if (sessionId.current) emit('disk-office:close', { session: sessionId.current }); }, [emit]);

  const command = (docs: string, sheets: string, pdf: () => void) => { if (kind === 'docs') send({ event: 'menu', payload: docs }); else if (kind === 'sheets') sendIpc('menu:action', sheets); else pdf(); };
  const print = () => command('print', 'print', () => sendIpc('pdf:print-request'));
  const fileMenu = useFileMenu(fileRef, {
    canSave: dirty,
    save: () => void saveNow(),
    saveAs: () => command('save-as', 'save-as', () => void savePdfCopy()),
    print,
    ...(kind === 'sheets' ? {
      create: () => void createBlankDiskFile('sheet', parentRef(fileRef)).then((made) => openAt(made, false), (e) => addToast(String(e?.message || e), 'error')),
      exports: [
        { label: 'PDF через окно печати', onClick: () => sendIpc('menu:action', 'export-pdf') },
        { label: 'CSV, открытый лист', onClick: () => sendIpc('menu:action', 'export-csv') },
      ],
    } : {}),
  });

  const attachMenu = fileMenu.attach;
  const onFrameLoad = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (doc && !isOfficeFrameTitle(doc.title)) { setPhase('missing'); return; }
    hideOfficeLinks(doc);
    attachMenu(frame.current);
    const touch = () => { activity.current.last = Date.now(); };
    for (const ev of ['keydown', 'input', 'pointerdown', 'pointerup', 'paste', 'drop', 'compositionupdate']) doc?.addEventListener(ev, touch, true);
    setTimeout(() => { if (now.current.phase === 'loading') { setFailure('Редактор не ответил'); setPhase('failed'); } }, READY_MS);
  }, [attachMenu]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e: any) { addToast(String(e?.message || e), 'error'); } finally { setBusy(false); }
  };
  const actions = {
    aside: () => {
      presetCopy.current = withSuffix(name, '(моя версия)');
      if (kind === 'docs') send({ event: 'menu', payload: 'save-as' });
      else if (kind === 'sheets') sendIpc('menu:action', 'save-as');
      else void savePdfCopy();
    },
    fromDisk: () => void act(async () => { await diskCall('rescue', fileRef, { method: 'DELETE' }); reload(); await file.check(); }),
    overwrite: () => void act(async () => {
      const m = await diskCall<{ sha256: string }>('meta', fileRef);
      base.current = m.sha256;
      overwriteWith.current = m.sha256;
      try { if (!(await saveNow())) throw new Error('Записать не удалось. Правки остаются в окне'); } finally { overwriteWith.current = ''; }
      await file.check();
    }),
    take: () => void act(file.take),
    retry: () => void act(async () => { activity.current.failedAt = 0; if (await saveNow()) file.clearError(); }),
    dismiss: file.clearError,
    rescueBack: () => void act(async () => { await diskCall('restore', fileRef, { method: 'POST' }, { version: 'rescue' }); reload(); await file.check(); }),
    rescueCopy: () => void act(async () => {
      const made = await diskCall<MadeDiskFile>('restore', fileRef, { method: 'POST' }, { version: 'rescue', as: 'copy', name: withSuffix(name, '(несохранённые правки)') });
      await file.check();
      openAt(made, false);
    }),
    rescueDrop: () => void act(async () => {
      if (!(await useModalStore.getState().openConfirm('Удалить несохранённые правки?', 'Вернуть их потом будет нельзя. Сам файл не изменится.', { confirmLabel: 'Удалить', tone: 'danger' }))) return;
      await diskCall('rescue', fileRef, { method: 'DELETE' });
      await file.check();
    }),
  };

  const src = useMemo(() => `genoffice/${kind}/index.html`, [kind]);
  if (phase === 'missing') return <Empty title="Редактор не установлен" text="В этой сборке LK-in нет редакторов Офиса. Обновите программу." />;
  return (
    <div className="relative h-full w-full min-w-0" data-disk-office={kind} data-file={fileRef.relativePath} data-phase={phase} data-dirty={dirty || undefined}>
      <iframe key={frameKey} ref={frame} src={src} title={TITLE[kind]} onLoad={onFrameLoad} className="absolute inset-0 h-full w-full border-0 bg-white dark:bg-slate-900" />
      {fileMenu.menu}
      {phase === 'loading' && <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-sm text-slate-500 dark:bg-slate-900/80">Открывается «{name}»…</div>}
      {phase === 'failed' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-white dark:bg-slate-900">
          <Empty title={`«${name}» не открывается`} text={failure}><Btn onClick={() => reload()}>Попробовать ещё раз</Btn></Empty>
        </div>
      )}
      {phase === 'ready' && file.trouble && !(quiet && file.trouble.kind === 'readonly') && <DiskNotice trouble={file.trouble} dirty={dirty} busy={busy} on={actions} />}
    </div>
  );
}
