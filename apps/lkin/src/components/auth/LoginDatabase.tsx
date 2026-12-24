import { useEffect, useRef, useState } from 'react';
import DatabaseAddressForm from './DatabaseAddressForm';
import { connectDatabase, readServerHealth, type ServerHealth } from '../../lib/serverHealth';

/**
 * База данных в окне входа. Пока связи нет, блок раскрыт и сам следит за её возвратом;
 * когда всё в порядке, это одна строка с адресом.
 */
export default function LoginDatabase({ busy, setConnecting, onReady }: { busy: boolean; setConnecting: (value: boolean) => void; onReady: () => void }) {
  const [health, setHealth] = useState<ServerHealth>();
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState<boolean>();
  const state = health?.database?.state;
  const wrong = !!state && state !== 'ready' && state !== 'connecting';

  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let was: string | undefined;
    const check = async () => {
      const next = await readServerHealth().catch(() => null);
      if (!alive) return;
      if (next) {
        setHealth(next); setMessage('');
        // База появилась: в ней может ещё не быть владельца. Страницу не перезагружаем, набранное остаётся
        if (was && was !== 'ready' && next.database?.state === 'ready') ready.current();
        was = next.database?.state;
      } else setMessage('Программа не отвечает. Запустите её заново.');
      timer = setTimeout(check, was === 'ready' ? 15_000 : 2000);
    };
    void check();
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  const connect = async (uri: string, remember: boolean) => {
    if (!health?.instance) return;
    setConnecting(true); setMessage('Проверяем базу…');
    const result = await connectDatabase('/api/login/database', health.instance, { uri, remember });
    if (result.ok === false) { setMessage(result.error); setConnecting(false); return; }
    if (remember && !result.saved) window.sessionStorage.setItem('lkin:db-not-saved', '1');
    window.location.reload();
  };

  const [notSaved] = useState(() => {
    const flag = window.sessionStorage.getItem('lkin:db-not-saved');
    window.sessionStorage.removeItem('lkin:db-not-saved');
    return !!flag;
  });
  const title = state === 'ready' ? health?.database?.target || 'подключена' : state === 'connecting' ? 'подключаемся…' : state === 'not_configured' ? 'укажите адрес' : state ? 'нет связи' : '…';
  return (
    <details className="mt-4 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700" open={open ?? wrong}
      onToggle={(e) => { const now = e.currentTarget.open; if (now !== (open ?? wrong)) setOpen(now); }}>
      <summary className="cursor-pointer font-medium">База данных · {title}</summary>
      <div className="space-y-3 py-2">
        {wrong && health?.database?.message && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{health.database.message}</p>}
        {health?.managed ? <p className="text-xs">Адрес базы задан в настройках сервера.</p>
          : health?.instance ? <DatabaseAddressForm busy={busy} onConnect={(uri, remember) => void connect(uri, remember)} />
            : health && <p className="text-xs">Базу выбирают на том компьютере, где запущена программа.</p>}
        {notSaved && <p className="text-xs">Адрес не удалось сохранить: при следующем запуске введите его снова.</p>}
        <p role="status" className="text-xs">{message}</p>
      </div>
    </details>
  );
}
