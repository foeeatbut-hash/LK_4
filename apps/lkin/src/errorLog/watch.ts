/** Лаги и фризы окна: сколько не отвечало и какая функция заняла время */
import { FREEZE_MS, LAG_MS } from '../../shared/errorLog/model';
import { getAuthSessionKey } from '../config/env';
import { useStore } from '../store/store';
import type { Beat } from './hangWatch.worker';
import { happened } from './record';
import { here, stepsBefore } from './trail';

/** Запуск программы всегда тяжёл: короткие задержки первых секунд — не новость */
const START_MS = 10_000;
let hiddenAt = -Infinity;

const fileOf = (url: string) => (url || '').split('?')[0].split('/').pop() || '';

/** Чем браузер объяснил долгий кадр: функция, файл, что её вызвало */
export function culprits(scripts: any[] = []): Array<{ name: string; ms: number }> {
  return scripts.map((s) => ({
    ms: Math.round(s.duration),
    name: [s.sourceFunctionName || 'без имени', fileOf(s.sourceURL), s.invoker && !/^https?:/.test(s.invoker) ? `вызвано: ${s.invoker}` : '', s.forcedStyleAndLayoutDuration > 50 ? `из них разметка ${Math.round(s.forcedStyleAndLayoutDuration)} мс` : ''].filter(Boolean).join(' · '),
  })).sort((a, b) => b.ms - a.ms).slice(0, 10);
}

function slowFrame(start: number, ms: number, slow: Array<{ name: string; ms: number }>): void {
  if (ms < LAG_MS || start <= hiddenAt || document.visibilityState !== 'visible') return;
  if (start < START_MS && ms < FREEZE_MS) return;
  const freeze = ms >= FREEZE_MS;
  happened({
    kind: freeze ? 'freeze' : 'lag', title: `${freeze ? 'Окно не отвечало' : 'Экран задержался'}${start < START_MS ? ' при запуске программы' : ''}`, durationMs: ms,
    details: { slow, ...(slow.length ? {} : { note: 'Код программы в этом кадре почти не работал: время ушло на отрисовку или браузер.' }) },
  });
}

export function watchFrames(): void {
  document.addEventListener('visibilitychange', () => { hiddenAt = performance.now(); });
  // Окно печати останавливает страницу, но это не зависание
  addEventListener('beforeprint', () => { hiddenAt = Infinity; });
  addEventListener('afterprint', () => { hiddenAt = performance.now(); });
  const types = (globalThis as any).PerformanceObserver?.supportedEntryTypes || [];
  const type = types.includes('long-animation-frame') ? 'long-animation-frame' : types.includes('longtask') ? 'longtask' : '';
  if (!type) return;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as any[]) {
      // Кадр бывает долгим и без вины программы: блокировка — то, что мешало человеку
      if (type === 'long-animation-frame' && e.blockingDuration < LAG_MS / 2) continue;
      slowFrame(e.startTime, e.duration, culprits(e.scripts));
    }
  }).observe({ type, buffered: true });
}

export function watchHang(): void {
  let worker: Worker;
  try { worker = new Worker(new URL('./hangWatch.worker.ts', import.meta.url), { type: 'module' }); } catch { return; }
  worker.onerror = () => { /* сторожа нет: фриз всё равно запишется, когда окно оживёт */ };
  let printing = false;
  const beat = () => {
    const place = here();
    const user = useStore.getState().user;
    worker.postMessage({
      alive: !!user && !printing && document.visibilityState === 'visible', csrf: getAuthSessionKey(),
      entry: { kind: 'freeze', level: 'error', section: place.section.replace(/^\//, '').split(/[/?]/)[0] || 'home', title: 'Окно зависло и не ожило за 15 секунд', userId: String(user?.id || ''), details: { from: place, steps: stepsBefore(Date.now(), 20) } },
    } satisfies Beat);
  };
  addEventListener('beforeprint', () => { printing = true; beat(); });
  addEventListener('afterprint', () => { printing = false; beat(); });
  document.addEventListener('visibilitychange', beat);
  // Перед закрытием страницы сторож молчит, иначе примет закрытие за зависание
  addEventListener('pagehide', () => worker.postMessage({ alive: false } as Beat));
  setInterval(beat, 1000); beat();
}
