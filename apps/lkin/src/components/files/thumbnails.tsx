import React, { useEffect, useState } from 'react';
import { windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef, type WindowsThumbnail } from '../../lib/windowsFiles';
import WindowsFileIcon from '../explorer/WindowsFileIcon';
import { ICON_SIZE } from '../../lib/metrics';

/** Миниатюры и свойства Windows для видимых строк: очередь, отмена ушедших с экрана, память последних. */
const THUMB_CACHE_LIMIT = 256;
const SYSTEM_CACHE_LIMIT = 512;
const THUMB_CONCURRENCY = 4;
type ThumbJob = { key: string; ref: WindowsFileRef; size: number; resolve: (url: string | null) => void; signal?: AbortSignal };
export type SystemProperties = { author: string; createdAt: string; hidden: boolean };
type SystemJob = { key: string; ref: WindowsFileRef; resolve: (value: SystemProperties | null) => void; signal?: AbortSignal };
const thumbnailCache = new Map<string, Promise<string | null>>();
export const systemPropertiesCache = new Map<string, SystemProperties>();
const systemPropertiesPending = new Map<string, Promise<SystemProperties | null>>();
const systemControllers = new Map<string, AbortController>();
const systemSubscribers = new Map<string, Map<AbortSignal, () => void>>();
const systemPropertiesQueue: SystemJob[] = [];
const thumbnailQueue: ThumbJob[] = [];
const thumbnailControllers = new Map<string, AbortController>();
const thumbnailSubscribers = new Map<string, Map<AbortSignal, () => void>>();
let activeThumbnails = 0;
let activeSystemProperties = 0;

export const entryMetadataKey = (rootId: string, entry: WindowsFileEntry) => `${entry.rootId || rootId}\0${entry.relativePath}\0${entry.draftId || ''}\0${entry.modifiedAt}`;

export function requestSystemProperties(key: string, ref: WindowsFileRef, signal?: AbortSignal): Promise<SystemProperties | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const cached = systemPropertiesCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = systemPropertiesPending.get(key);
  if (pending) { subscribe(key, signal, systemControllers, systemSubscribers, pending); return pending; }
  const controller = new AbortController(); systemControllers.set(key, controller);
  const result = new Promise<SystemProperties | null>((resolve) => {
    systemPropertiesQueue.push({ key, ref, resolve, signal: controller.signal });
    pumpSystemProperties();
  });
  systemPropertiesPending.set(key, result);
  subscribe(key, signal, systemControllers, systemSubscribers, result);
  void result.finally(() => { systemPropertiesPending.delete(key); systemControllers.delete(key); systemSubscribers.delete(key); });
  return result;
}

function pumpSystemProperties() {
  while (activeSystemProperties < 4 && systemPropertiesQueue.length) {
    const job = systemPropertiesQueue.shift()!;
    if (job.signal?.aborted) { job.resolve(null); continue; }
    activeSystemProperties++;
    void windowsFilesRequest<SystemProperties>({ action: 'systemProperties', ref: job.ref }, { signal: job.signal }).then((answer) => {
      const value = answer.ok ? answer.data : null;
      if (value) {
        systemPropertiesCache.set(job.key, value);
        if (systemPropertiesCache.size > SYSTEM_CACHE_LIMIT) systemPropertiesCache.delete(systemPropertiesCache.keys().next().value!);
      }
      job.resolve(value);
    }).catch(() => job.resolve(null)).finally(() => { activeSystemProperties--; pumpSystemProperties(); });
  }
}

function subscribe<T>(key: string, signal: AbortSignal | undefined, controllers: Map<string, AbortController>, subscribers: Map<string, Map<AbortSignal, () => void>>, promise: Promise<T>) {
  if (!signal || signal.aborted || !controllers.has(key)) return;
  let listeners = subscribers.get(key);
  if (!listeners) { listeners = new Map(); subscribers.set(key, listeners); }
  if (listeners.has(signal)) return;
  const release = () => {
    signal.removeEventListener('abort', release);
    const current = subscribers.get(key); current?.delete(signal);
    if (current && !current.size) { subscribers.delete(key); controllers.get(key)?.abort(); }
  };
  listeners.set(signal, release); signal.addEventListener('abort', release, { once: true });
  void promise.finally(() => { signal.removeEventListener('abort', release); const current = subscribers.get(key); current?.delete(signal); if (current && !current.size) subscribers.delete(key); });
}

function pumpThumbnails() {
  while (activeThumbnails < THUMB_CONCURRENCY && thumbnailQueue.length) {
    const job = thumbnailQueue.shift()!;
    if (job.signal?.aborted) { thumbnailCache.delete(job.key); job.resolve(null); continue; }
    activeThumbnails++;
    void windowsFilesRequest<WindowsThumbnail>({ action: 'thumbnail', ref: job.ref, size: job.size, thumbnailOnly: true }, { signal: job.signal }).then((answer) => {
      // Только настоящая миниатюра содержимого: картинка без `thumbnail` — это значок типа от Windows, его не показываем
      const value = answer.ok && answer.data?.thumbnail === true && answer.data.dataUrl.startsWith('data:image/') ? answer.data.dataUrl : null;
      if (!value && thumbnailCache.get(job.key)) thumbnailCache.delete(job.key);
      job.resolve(value);
    }).catch(() => { thumbnailCache.delete(job.key); job.resolve(null); }).finally(() => { activeThumbnails--; pumpThumbnails(); });
  }
}

function requestThumbnail(ref: WindowsFileRef, size: number, modifiedAt: string, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const key = `${ref.rootId}\0${ref.relativePath}\0${ref.draftId || ''}\0${modifiedAt}\0${size}`;
  const cached = thumbnailCache.get(key);
  if (cached) { subscribe(key, signal, thumbnailControllers, thumbnailSubscribers, cached); return cached; }
  const controller = new AbortController(); thumbnailControllers.set(key, controller);
  let resolve!: (url: string | null) => void;
  const result = new Promise<string | null>((done) => { resolve = done; });
  thumbnailCache.set(key, result);
  if (thumbnailCache.size > THUMB_CACHE_LIMIT) thumbnailCache.delete(thumbnailCache.keys().next().value!);
  thumbnailQueue.push({ key, ref, size, resolve, signal: controller.signal });
  subscribe(key, signal, thumbnailControllers, thumbnailSubscribers, result);
  void result.finally(() => { thumbnailControllers.delete(key); thumbnailSubscribers.delete(key); });
  pumpThumbnails();
  return result;
}

/**
 * Миниатюра — только настоящая картинка содержимого (снимок, страница PDF,
 * кадр видео), и только там, где значок крупный. Без неё, и в мелких видах
 * всегда, стоит значок Flux по формату файла: системные значки не запрашиваются
 * (`thumbnailOnly`), иначе оболочка подсовывала бы свой значок вместо нашего.
 */
export const Thumbnail = React.memo(function Thumbnail({ entry, rootId, size }: { entry: WindowsFileEntry; rootId: string; size: number }) {
  const actualRootId = entry.rootId || rootId;
  const [url, setUrl] = useState<string | null>(null);
  const waiting = entry.kind === 'file' && size >= ICON_SIZE.start;
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    // Мелкому значку миниатюра не нужна: ни запроса, ни лишней отрисовки на каждую строку
    if (!waiting) return;
    setUrl(null);
    void requestThumbnail({ rootId: actualRootId, relativePath: entry.relativePath, ...(entry.draftId ? { draftId: entry.draftId } : {}) }, size, entry.modifiedAt, controller.signal)
      .then((value) => { if (alive) setUrl(value); });
    return () => { alive = false; controller.abort(); };
  }, [waiting, entry.modifiedAt, entry.relativePath, entry.draftId, actualRootId, size]);
  return url && waiting
    ? <img src={url} alt="" draggable={false} width={size} height={size} onError={() => setUrl(null)} className="shrink-0 rounded-sm object-contain" />
    : <WindowsFileIcon entry={entry} size={size} />;
});
