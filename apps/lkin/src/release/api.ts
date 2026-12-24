/** Обмен с сервером о версиях программы и подготовка окон к перезапуску. */
import { prepareSessionClose } from '../lib/closeGuard';

export interface ReleaseBrief { id: string; build: number; version: string }
export interface ReleaseState {
  enabled: boolean; local: boolean; canPublish: boolean;
  phase: 'off' | 'current' | 'untrusted' | 'blocked' | 'downloading' | 'unpacking' | 'ready' | 'held' | 'switching' | 'error';
  error: string; progress: number; needsCode: boolean;
  current: { version: string; build: number };
  next: (ReleaseBrief & { changelog: string; author: string; createdAt: string; size: number; mandatory: boolean; rollback: boolean }) | null;
  previous: ReleaseBrief | null;
  last: (ReleaseBrief & { ok: boolean; reason: string; at: string; back?: boolean }) | null;
}
export interface PcRow { id: string; name: string; user: string; build: number; version: string; phase: ReleaseState['phase']; error: string; at: string }
export interface ReleaseAdmin {
  mysql: boolean; canBuild: boolean; version: string; currentId: string; mandatory: boolean;
  key: { here: boolean; code: string; other: boolean };
  job: { kind: 'publish' | 'point' | 'portable'; stage: string; done: number; total: number; error: string; result: string } | null;
  portable: { dir: string; at: string } | null; published: { id: string; build: number } | null;
  releases: (ReleaseBrief & { createdAt: string; author: string; changelog: string; size: number; signed: boolean })[];
  pcs: PcRow[];
}

export const label = (r: { version: string; build: number }) => (r.build ? `${r.version}, выпуск ${r.build}` : r.version);
export const megabytes = (n: number) => `${Math.max(1, Math.round(n / 1048576))} МБ`;
export const when = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function read<T>(path: string): Promise<T> {
  const r = await fetch(`/api/releases/${path}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.error || 'Программа не ответила.');
  return data;
}
export const getState = () => read<ReleaseState>('state');
export const getAdmin = () => read<ReleaseAdmin>('admin');
export async function send<T = object>(action: string, body: object = {}): Promise<T> {
  const r = await fetch(`/api/releases/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.error || 'Программа не ответила.');
  return data;
}

/* ── Несохранённое во всех окнах ──
   Перезапуск закрывает программу сразу во всех вкладках, поэтому каждая сохраняет своё сама
   (closeGuard.ts) и отвечает. Не ответила или отказалась — обновление не начинается. */
type Message = { type: 'who' | 'here' | 'save' | 'saved' | 'refused' | 'reload'; run: string; tab: string };
const TAB = crypto.randomUUID();
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lk-release');
channel?.addEventListener('message', (e: MessageEvent<Message>) => {
  const m = e.data;
  if (m.type === 'who') channel.postMessage({ type: 'here', run: m.run, tab: TAB });
  if (m.type === 'save') void prepareSessionClose().then((ok) => channel.postMessage({ type: ok ? 'saved' : 'refused', run: m.run, tab: TAB }));
  if (m.type === 'reload') void waitAndReload('');
});

const SAVE_MS = 60000;
export async function saveEverywhere(): Promise<string> {
  if (!await prepareSessionClose()) return 'В этом окне остались несохранённые документы. Сохраните или закройте их и повторите.';
  if (!channel) return '';
  const run = crypto.randomUUID(), waiting = new Set<string>();
  let refused = false;
  const listen = (e: MessageEvent<Message>) => {
    if (e.data.run !== run) return;
    if (e.data.type === 'here') waiting.add(e.data.tab);
    if (e.data.type === 'saved') waiting.delete(e.data.tab);
    if (e.data.type === 'refused') refused = true;
  };
  channel.addEventListener('message', listen);
  try {
    channel.postMessage({ type: 'who', run, tab: TAB });
    await new Promise((r) => setTimeout(r, 700));
    channel.postMessage({ type: 'save', run, tab: TAB });
    for (const end = Date.now() + SAVE_MS; waiting.size && !refused && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
    return waiting.size || refused ? 'В другом окне LK-in остались несохранённые документы. Сохраните или закройте их и повторите.' : '';
  } finally { channel.removeEventListener('message', listen); }
}

const instanceNow = () => fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((h) => (h.instance ? String(h.instance) : '')).catch(() => '');
/** Дождаться нового сервера и открыть страницу заново. Прежний сервер узнаём по его номеру. */
async function waitAndReload(before: string): Promise<boolean> {
  const old = before || await instanceNow();
  // Новая версия, а при её неудаче ещё и прежняя: каждой до двух минут
  for (const end = Date.now() + 5 * 60000; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 1000));
    const now = await instanceNow();
    if (now && now !== old) { location.reload(); return true; }
    if (now && now === old && (await getState().catch(() => null))?.phase === 'error') return false;
  }
  return false;
}

export async function restartInto(action: 'apply' | 'back', id = ''): Promise<void> {
  const unsaved = await saveEverywhere();
  if (unsaved) throw new Error(unsaved);
  const before = await instanceNow();
  await send(action, { id });
  channel?.postMessage({ type: 'reload', run: '', tab: TAB });
  if (!await waitAndReload(before)) throw new Error('Замена версии не закончилась. Закройте программу (STOP.cmd) и запустите LK-in.cmd.');
}
