/**
 * Файл на диске, открытый в редакторе: что с ним сейчас и можно ли его править.
 *
 * Файл живёт сам по себе — его могут открыть в Word, перенести, изменить на
 * соседнем компьютере. Окно спрашивает о нём каждые POLL_MS и по сокету узнаёт,
 * кто ещё открыл его в LK-in. Решения здесь, показ — в DiskNotice.tsx.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { WindowsFileRef } from '../../../filesystem/contracts';
import { ENV_CONFIG, getAuthToken, usesCookieTransport } from '../../config/env';
import { DiskRefusal, diskMeta, type DiskMeta, type DiskRescue } from '../../lib/diskOffice';
import { officeMode, type OfficeRoster } from '../collab/useOfficeRoom';

const POLL_MS = 3000;
const NO_LINK_MS = 6000;

/** Что мешает править или записать. Показывается одно, самое важное */
export type DiskTrouble =
  | { kind: 'changed' }
  | { kind: 'rescue'; rescue: DiskRescue }
  | { kind: 'gone'; text: string }
  | { kind: 'lock'; text: string }
  | { kind: 'held'; text: string; free: boolean }
  | { kind: 'readonly'; text: string }
  | { kind: 'error'; text: string; rescued: boolean };

export interface DiskEditorSide {
  dirty: () => boolean;
  saving: () => boolean;
  /** Показать то, что сейчас в файле */
  reload: () => void;
}

export function useDiskFile(ref: WindowsFileRef, app: 'docs' | 'sheets' | 'pdf' | 'text', side: DiskEditorSide) {
  const [meta, setMeta] = useState<DiskMeta | null>(null);
  const [gone, setGone] = useState('');
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<{ text: string; rescued: boolean } | null>(null);
  const [roster, setRoster] = useState<OfficeRoster | null>(null);
  const [linked, setLinked] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  /** Хеш содержимого, с которого началась правка */
  const base = useRef('');
  const sideRef = useRef(side);
  sideRef.current = side;
  const clientId = useRef(Math.random().toString(36).slice(2, 12) + Date.now().toString(36));
  const room = useRef('');
  const sock = useRef<Socket | null>(null);
  const subs = useRef(new Map<string, Set<(m: any) => void>>());
  /** Номер записи: ответ о файле, спрошенный до неё, уже не про него */
  const epoch = useRef(0);
  const key = `${ref.rootId}\n${ref.relativePath}`;
  const refNow = useRef(ref);
  refNow.current = ref;

  const check = useCallback(async () => {
    const asked = epoch.current;
    try {
      const m = await diskMeta(refNow.current, clientId.current);
      if (asked !== epoch.current || sideRef.current.saving()) return;
      setGone('');
      setMeta(m);
      if (!base.current || m.sha256 === base.current) { setChanged(false); return; }
      // Изменено не здесь. Своих правок нет — просто показать свежее
      if (sideRef.current.dirty()) setChanged(true);
      else { base.current = ''; setChanged(false); sideRef.current.reload(); }
    } catch (e) {
      if (asked !== epoch.current) return;
      if (e instanceof DiskRefusal && ['NOT_FOUND', 'NO_ROOT', 'UNREACHABLE', 'OFFLINE', 'NOT_FILE'].includes(e.code)) setGone(e.message);
    }
  }, []);

  useEffect(() => {
    base.current = '';
    setMeta(null); setGone(''); setChanged(false); setError(null);
    void check();
    const timer = setInterval(() => { if (!document.hidden) void check(); }, POLL_MS);
    const back = () => { if (!document.hidden) void check(); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [key, check]);

  useEffect(() => {
    const s = io(ENV_CONFIG.socketUrl, {
      auth: { token: getAuthToken() }, withCredentials: usesCookieTransport(), transports: ['websocket', 'polling'], reconnectionDelay: 800, reconnectionDelayMax: 4000,
    });
    sock.current = s;
    const giveUp = setTimeout(() => setGaveUp(true), NO_LINK_MS);
    s.on('connect', () => {
      s.emit('disk-office:join', { ref: refNow.current, clientId: clientId.current, app }, (r: any) => {
        // Файла нет или он недоступен: об этом скажет check, правку сеть не держит
        if (!r?.room) { setGaveUp(true); return; }
        room.current = r.room;
        setRoster(r.roster);
        setLinked(true);
      });
      subs.current.get('connect')?.forEach((fn) => fn(null));
    });
    s.on('disconnect', () => { setLinked(false); setGaveUp(true); });
    s.on('office:roster', (r: OfficeRoster) => { if (r?.fileId === room.current) setRoster(r); });
    s.on('office:saved', (m: any) => { if (m?.fileId === room.current && m.sha256 !== base.current) void check(); });
    s.on('disk-office:event', (m: any) => subs.current.get('disk-office:event')?.forEach((fn) => fn(m)));
    // Вкладку закрыли или обновили: сказать об этом сразу, чтобы новое окно не ждало прежнее
    const leave = () => { s.disconnect(); };
    const back = (e: PageTransitionEvent) => { if (e.persisted) s.connect(); };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', back);
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('pageshow', back); clearTimeout(giveUp); s.disconnect(); sock.current = null; room.current = ''; setRoster(null); setLinked(false); setGaveUp(false); };
  }, [key, app, check]);

  const request = useCallback(<T = any,>(event: string, payload: object, ms = 180_000) => new Promise<T>((resolve, reject) => {
    const s = sock.current;
    if (!s) return reject(new DiskRefusal('Окно закрыто', 'CLOSED'));
    // Связь со своим же компьютером поднимается за доли секунды: сокет сам дождётся её
    s.timeout(ms).emit(event, payload, (err: unknown, r: any) => {
      if (err) reject(new DiskRefusal('LK-in на этом компьютере не отвечает', 'OFFLINE'));
      else if (r?.error) reject(new DiskRefusal(String(r.error), String(r.code || 'EDITOR'), r.rescued === true, String(r.currentSha256 || '')));
      else resolve(r);
    });
  }), []);
  const emit = useCallback((event: string, payload: object) => { sock.current?.emit(event, payload); }, []);
  const listen = useCallback((event: string, fn: (m: any) => void) => {
    const set = subs.current.get(event) || new Set();
    set.add(fn);
    subs.current.set(event, set);
    return () => { set.delete(fn); };
  }, []);

  /** Записано: дальше сверяемся с этим содержимым */
  const saved = useCallback((sha: string) => { epoch.current++; base.current = sha; setChanged(false); setError(null); }, []);
  /** Не записано. Возвращает, понятен ли отказ окну: тогда редактору пугать человека незачем */
  const refused = useCallback((e: unknown): boolean => {
    epoch.current++;
    const r = e instanceof DiskRefusal ? e : new DiskRefusal(String((e as any)?.message || e), 'FAILED');
    if (r.code === 'CHANGED') { setChanged(true); return true; }
    void check();
    if (r.code === 'BUSY' || r.code === 'HELD') { setError(null); return true; }
    if (r.code === 'NOT_FOUND' || r.code === 'UNREACHABLE' || r.code === 'NO_ROOT') { setGone(r.message); return true; }
    setError({ text: r.message, rescued: r.rescued });
    return false;
  }, [check]);
  const take = useCallback(async () => {
    const r = await new Promise<any>((resolve) => { sock.current?.timeout(5000).emit('disk-office:take', { room: room.current }, (err: unknown, x: any) => resolve(err ? { error: 'LK-in не ответил' } : x)); });
    if (r?.error) setError({ text: r.error, rescued: false });
  }, []);

  const mode = officeMode(roster, clientId.current, linked, gaveUp);
  const holder = roster?.holder;
  // Правка свободна, а других окон с этим файлом нет: спрашивать человека не о чем
  const alone = linked && mode === 'view' && !holder && roster?.peers.length === 1 && roster.peers[0].clientId === clientId.current;
  useEffect(() => { if (alone && meta?.writable) void take(); }, [alone, meta?.writable, take]);
  const trouble: DiskTrouble | null =
    changed ? { kind: 'changed' }
    : gone ? { kind: 'gone', text: gone }
    : meta?.lock ? { kind: 'lock', text: meta.lock.text }
    // Править нельзя вообще — тогда и предлагать «Править» нечего: ниже скажем, почему
    : mode === 'view' && !(alone && meta && !meta.writable) ? { kind: 'held', free: !holder, text: holder ? (holder.lost ? `${holder.name} потерял связь, правка пока за ним` : `Файл правит ${holder.name}`) : 'Правка свободна' }
    : meta && !meta.writable ? { kind: 'readonly', text: meta.reason || 'Файл только для чтения' }
    : meta?.rescue ? { kind: 'rescue', rescue: meta.rescue }
    : error ? { kind: 'error', ...error }
    : null;
  /** Можно ли сейчас вносить правки. Ошибка записи им не мешает: она лечится повтором */
  const editable = !!meta && (mode === 'edit' || mode === 'alone') && (!trouble || trouble.kind === 'error');

  return { meta, base, trouble, editable, clientId: clientId.current, check, saved, refused, take, request, emit, listen, clearError: () => setError(null) };
}
export type DiskFileState = ReturnType<typeof useDiskFile>;
