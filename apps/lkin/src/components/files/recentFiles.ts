import { useEffect, useSyncExternalStore } from 'react';
import { windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef } from '../../lib/windowsFiles';

/** «Последние» на «Главной»: файлы, которые человек открывал из проводника программы. Хранятся вместе с видом папок, у каждого свои. */
export interface RecentFile { ref: WindowsFileRef; name: string; at: string }
const KEY = 'explorer.recent.v1', LIMIT = 20;
let list: RecentFile[] | null = null, asked = false;
const listeners = new Set<() => void>();
const put = (next: RecentFile[]) => { list = next; listeners.forEach((tell) => tell()); };
const save = () => { void windowsFilesRequest({ action: 'viewStateSet', entries: { [KEY]: list } }); };
const sameFile = (a: WindowsFileRef, b: WindowsFileRef) => a.rootId === b.rootId && a.relativePath === b.relativePath;
const valid = (value: unknown): value is RecentFile => { const row = value as RecentFile; return !!row && typeof row.name === 'string' && typeof row.at === 'string' && typeof row.ref?.rootId === 'string' && typeof row.ref?.relativePath === 'string'; };

async function load(): Promise<void> {
  if (asked) return;
  asked = true;
  const answer = await windowsFilesRequest<Record<string, unknown>>({ action: 'viewStateGet', keys: [KEY] }).catch(() => null);
  const saved = answer?.ok ? answer.data[KEY] : null;
  // Пока список читался, файл уже могли открыть: свежее остаётся сверху
  const now = list ?? [];
  put([...now, ...(Array.isArray(saved) ? saved.filter(valid).filter((row) => !now.some((item) => sameFile(item.ref, row.ref))) : [])].slice(0, LIMIT));
}
export async function noteOpened(entry: WindowsFileEntry, ref: WindowsFileRef): Promise<void> {
  if (entry.kind !== 'file' || ref.draftId) return;
  await load();
  put([{ ref: { rootId: ref.rootId, relativePath: ref.relativePath }, name: entry.name, at: new Date().toISOString() }, ...(list ?? []).filter((row) => !sameFile(row.ref, ref))].slice(0, LIMIT));
  save();
}
export function forgetOpened(ref: WindowsFileRef): void { if (list) { put(list.filter((row) => !sameFile(row.ref, ref))); save(); } }

const NONE: RecentFile[] = [];
export function useRecentFiles(): RecentFile[] {
  useEffect(() => { void load(); }, []);
  return useSyncExternalStore((tell) => { listeners.add(tell); return () => { listeners.delete(tell); }; }, () => list ?? NONE);
}
