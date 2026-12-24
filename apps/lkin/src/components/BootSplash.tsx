import React, { useEffect, useState } from 'react';

// ── Гейт готовности сервера ──
// Стартовая заставка (#boot-splash) целиком живёт в index.html: разметка —
// сиблинг #root, прогресс и статусы ведёт инлайн-скрипт с первой отрисовки
// страницы. React её НЕ пересоздаёт — интро идёт одной непрерывной анимацией.
// Задача ServerGate — дождаться сервера (/api/health), затем погасить заставку
// через window.__bootSplashDone и отрисовать приложение. Если сервер так и не
// ответил (удалённый недоступен / встроенный не поднялся) — честный экран
// ошибки с кнопками вместо вечной заставки.
export function ServerGate({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<'waiting' | 'ready' | 'failed'>('waiting');
  const [startupFailure, setStartupFailure] = useState<{ code?: string; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    // Удалённый сервер либо отвечает сразу, либо недоступен — ждём недолго;
    // встроенному даём время на первый запуск (миграции БД на слабой машине)
    const failAfterMs = 120000;

    const finish = () => {
      if (cancelled) return;
      // Сервер уже был готов при первом же опросе (dev-режим, обычный браузер) —
      // убираем заставку мгновенно, без прощальной анимации и мигания
      const instant = Date.now() - startedAt < 400;
      try { (window as any).__bootSplashDone?.(instant); } catch (_) { /* заставки уже нет (HMR) */ }
      setPhase('ready');
    };

    const fail = (failure?: { code?: string; error?: string }) => {
      if (cancelled) return;
      if (failure) setStartupFailure(failure);
      try { (window as any).__bootSplashDone?.(true); } catch (_) {}
      setPhase('failed');
    };

    const check = async () => {
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 2500);
        const r = await fetch('/api/health', { signal: ctl.signal });
        clearTimeout(timer);
        if (r.ok) {
          const health = await r.json().catch(() => null);
          const database = health?.database;
          // Адрес MySQL вводят в окне входа, и о потерянной связи говорит оно же
          if (!database || database.state === 'ready' || (health.dialect === 'mysql' && database.state !== 'connecting')) { finish(); return; }
          if (database.state !== 'connecting') { fail({ code: database.code, error: database.message }); return; }
        }
      } catch (_) { /* сервер ещё не слушает порт — ждём */ }
      if (cancelled) return;
      if (Date.now() - startedAt > failAfterMs) { fail(); return; }
      setTimeout(check, 800);
    };
    check();

    return () => { cancelled = true; };
  }, []);

  if (phase === 'failed') {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-950 p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-lg p-7 text-center space-y-4">
          <div className="text-base font-semibold text-white">
            Не удалось открыть базу
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">
            {startupFailure?.error || 'Проверьте базу данных сервера (SQLite в папке данных или PostgreSQL).'} Исходные файлы базы остаются на месте. Подробности — в журнале запуска сервера (backend-init.log в папке данных).
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button type="button"
              onClick={() => window.location.reload()}
              className="h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              Повторить
            </button>

          </div>
        </div>
      </div>
    );
  }

  // Пока сервер поднимается, ничего не рисуем — весь экран занимает заставка
  // из index.html. Когда готов — приложение монтируется сразу, а заставка
  // растворяется НАД ним, плавно открывая экран входа.
  if (phase !== 'ready') return null;
  return <>{children}</>;
}
