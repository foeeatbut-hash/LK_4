/**
 * Сторож зависшего окна. Если окно не ожило совсем, рассказать об этом само оно уже не
 * сможет: запись отправляет этот поток, у него своя работа и своя связь с сервером.
 */
import type { WindowEntry } from './outbox';

export interface Beat { alive: boolean; csrf: string; entry: Omit<WindowEntry, 'id' | 'at' | 'durationMs'> }
const HANG_MS = 15_000;
let beat: Beat | null = null;
let heard = performance.now();
let ticked = performance.now();
let told = false;

self.onmessage = (event: MessageEvent<Beat>) => { beat = event.data; heard = performance.now(); told = false; };
setInterval(() => {
  const now = performance.now();
  // Опоздал и сам сторож: спал компьютер, а не окно
  if (now - ticked > 5000) heard = now;
  ticked = now;
  if (!beat?.alive || told || now - heard < HANG_MS) return;
  told = true;
  const ms = Math.round(now - heard);
  const entry: WindowEntry = { ...beat.entry, id: crypto.randomUUID(), at: new Date(Date.now() - ms).toISOString(), durationMs: ms };
  void fetch('/api/errors/report', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Flux-CSRF': beat.csrf }, body: JSON.stringify({ entries: [entry] }) }).catch(() => { /* сервер тоже не отвечает: это запишет он сам */ });
}, 1000);
