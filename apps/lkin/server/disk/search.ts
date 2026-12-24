/**
 * Поиск по именам в папке компьютера со всем, что внутри. Найденное отдаётся
 * порциями по мере обхода: первые строки видны сразу, а не после всего диска.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsFilesRequest, WindowsSearchEvent, WindowsSearchHit, WindowsSearchStop } from '../../filesystem/contracts.js';
import { nameMatcher } from '../explorerSearch.js';
import { PARTIAL, describe, eachLimit, isHidden, kindOf } from './list.js';
import { joinRel, validName } from './names.js';
import { locateRef } from './resolve.js';

const MAX_HITS = 1000, MAX_OBJECTS = 500_000, MAX_DEPTH = 40, MAX_MS = 60_000;
const capped = (value: unknown, max: number) => Math.max(1, Math.min(max, Number(value) || max));

export async function searchDisk(req: Extract<WindowsFilesRequest, { action: 'search' }>, signal: AbortSignal, send: (event: WindowsSearchEvent) => void): Promise<void> {
  const started = Date.now(), at = await locateRef(req.ref);
  const f = req.filters || {}, limits = req.limits || {};
  const matches = nameMatcher(String(req.query || ''));
  const extensions = new Set((f.extensions || []).map((x) => x.toLowerCase().replace(/^\./u, '')));
  const from = f.modifiedFrom ? Date.parse(f.modifiedFrom) : -Infinity, to = f.modifiedTo ? Date.parse(f.modifiedTo) : Infinity;
  const maxHits = capped(limits.hits, MAX_HITS), maxObjects = capped(limits.objects, MAX_OBJECTS), maxDepth = capped(limits.depth, MAX_DEPTH), maxMs = capped(limits.ms, MAX_MS);
  let hits: WindowsSearchHit[] = [], found = 0, scanned = 0, unreadable = 0, depthSkipped = 0, sentAt = 0;
  let reason: WindowsSearchStop = 'complete';
  const flush = (done: boolean) => {
    if (!done && (!hits.length || Date.now() - sentAt < 120)) return;
    sentAt = Date.now();
    send({ requestId: req.requestId, hits, done, scanned, elapsedMs: sentAt - started, ...(done ? { reason, depthSkipped, unreadable } : {}) });
    hits = [];
  };
  const stop = () => {
    if (signal.aborted) reason = 'canceled';
    else if (found >= maxHits) reason = 'limit-hits';
    else if (scanned >= maxObjects) reason = 'limit-objects';
    else if (Date.now() - started > maxMs) reason = 'limit-time';
    return reason !== 'complete';
  };

  // Обход вширь: ближние папки важнее дальних, если поиск остановит предел
  let level: Array<{ dir: string; relative: string }> = [{ dir: at.path, relative: at.relativePath }];
  for (let depth = 0; level.length && !stop(); depth++) {
    if (depth >= maxDepth) { depthSkipped = level.length; break; }
    const next: typeof level = [];
    await eachLimit(level, 8, async ({ dir, relative }) => {
      if (stop()) return;
      const near: Array<{ filename: string; relativePath: string }> = [];
      try {
        for await (const item of await fs.opendir(dir, { bufferSize: 256 })) {
          if (stop()) break;
          if (PARTIAL.test(item.name) || !validName(item.name)) continue;
          scanned++;
          const filename = path.join(dir, item.name), relativePath = joinRel(relative, item.name), kind = kindOf(item);
          // По ссылкам не ходим: «Application Data» в Windows ведёт сама в себя
          if (kind === 'directory' && !isHidden(item.name, new Set())) next.push({ dir: filename, relative: relativePath });
          if (!matches(item.name) || isHidden(item.name, new Set())) continue;
          if (f.kind && f.kind !== kind) continue;
          if (extensions.size && (kind !== 'file' || !item.name.includes('.') || !extensions.has(item.name.split('.').pop()!.toLowerCase()))) continue;
          near.push({ filename, relativePath });
        }
      } catch { unreadable++; }
      await eachLimit(near, 8, async ({ filename, relativePath }) => {
        if (stop()) return;
        const row = await describe(at.root.id, relativePath, filename, false).catch(() => null);
        if (!row) return;
        const time = Date.parse(row.modifiedAt);
        if (time < from || time > to) return;
        if ((f.sizeMin !== undefined || f.sizeMax !== undefined) && (row.kind !== 'file' || row.size < (f.sizeMin ?? 0) || row.size > (f.sizeMax ?? Infinity))) return;
        if (found >= maxHits) return;
        found++; hits.push({ ...row, parentPath: relative });
      });
      flush(false);
    });
    level = next;
  }
  stop();
  flush(true);
}
