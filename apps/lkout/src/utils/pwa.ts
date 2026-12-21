import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaSnapshot {
  canInstall: boolean;
  isStandalone: boolean;
  isIosHint: boolean;
  updateAvailable: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let waitingWorker: ServiceWorker | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isSafari;
}

function emit(): void {
  listeners.forEach((fn) => fn());
}

export function getPwaSnapshot(): PwaSnapshot {
  const isStandalone = detectStandalone();
  return {
    canInstall: !isStandalone && deferredPrompt !== null,
    isStandalone,
    isIosHint: !isStandalone && deferredPrompt === null && detectIosSafari(),
    updateAvailable: waitingWorker !== null,
  };
}

export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    emit();
  });

  const mq = window.matchMedia?.('(display-mode: standalone)');
  if (mq?.addEventListener) {
    mq.addEventListener('change', emit);
  }

  // В режиме разработки и из file:// (Electron) service worker не регистрируем.
  if (import.meta.env.DEV || window.location.protocol === 'file:' || !('serviceWorker' in navigator)) {
    return;
  }

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          waitingWorker = reg.waiting;
          emit();
        }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorker = nw;
              emit();
            }
          });
        });
      })
      .catch(() => undefined);
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const ev = deferredPrompt;
  deferredPrompt = null;
  emit();
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    return choice.outcome;
  } catch {
    return 'dismissed';
  }
}

export function applyPwaUpdate(): void {
  if (!waitingWorker) return;
  const w = waitingWorker;
  waitingWorker = null;
  emit();
  w.postMessage({ type: 'SKIP_WAITING' });
}

export function dismissPwaUpdate(): void {
  if (!waitingWorker) return;
  waitingWorker = null;
  emit();
}

export function usePwaState(): PwaSnapshot {
  const [snap, setSnap] = useState<PwaSnapshot>(() => getPwaSnapshot());
  useEffect(() => {
    initPwa();
    const onUpdate = () => setSnap(getPwaSnapshot());
    listeners.add(onUpdate);
    onUpdate();
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);
  return snap;
}
