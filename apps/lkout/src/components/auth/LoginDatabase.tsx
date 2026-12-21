import React, { useRef, useState } from 'react';
import { Database } from 'lucide-react';
import { apiUrl } from '../../api/http';
import type { ServerHealthInfo } from '../../api/files';

// Подключение кабинета к общей базе MySQL/MariaDB прямо в окне входа — как блок «БД»
// в окне входа LK-in. Виден, только если кабинет запущен на этом компьютере
// (сервер отдаёт dbSwitch в /api/health). Сервер проверяет базу и переключается
// без перезапуска; адрес с паролем в браузере не сохраняется.

interface LoginDatabaseProps {
  health: ServerHealthInfo | null;
  busy: boolean;
}

interface ConnectReply {
  ok?: boolean;
  applied?: boolean;
  needsCreate?: boolean;
  target?: string;
  users?: number;
  projects?: number;
  created?: boolean;
  remembered?: boolean;
  rememberError?: string;
  message?: string;
}

export const LoginDatabase: React.FC<LoginDatabaseProps> = ({ health, busy }) => {
  const [uri, setUri] = useState('');
  const [remember, setRemember] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [askCreate, setAskCreate] = useState<string | null>(null);
  // Адрес ждёт подтверждения «Создать» только в памяти страницы.
  const pending = useRef('');

  const sw = health?.dbSwitch;
  if (!sw) return null;
  const current = sw.target ?? (health?.storage === 'mysql' ? 'MySQL' : 'на этом компьютере');

  async function connect(value: string, create = false) {
    const address = value.trim();
    if (!sw || working || busy || !address) return;
    setWorking(true);
    setUri('');
    setFailed(false);
    setAskCreate(null);
    setMessage(create ? 'Создаём данные кабинета в базе…' : 'Проверяем базу…');
    try {
      const response = await fetch(apiUrl('/api/login/database'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-LKOUT-Settings': sw.instance },
        body: JSON.stringify({ uri: address, create, remember: remember && sw.canRemember }),
        signal: AbortSignal.timeout(60_000),
      });
      const reply = (await response.json().catch(() => ({}))) as ConnectReply;
      if (!response.ok || !reply.ok) {
        pending.current = '';
        setFailed(true);
        setMessage(reply.message || 'Не удалось подключиться к базе.');
        return;
      }
      if (!reply.applied && reply.needsCreate) {
        pending.current = address;
        setAskCreate(reply.target ?? '');
        setMessage('');
        return;
      }
      pending.current = '';
      const parts = [`Подключено: ${reply.target}.`];
      if (reply.created) parts.push('Данные кабинета созданы — войдите по ссылке-приглашению ВЕЗА.');
      else parts.push(`Пользователей: ${reply.users ?? 0}, проектов: ${reply.projects ?? 0}.`);
      if (reply.remembered) parts.push('Адрес запомнен на этом компьютере.');
      if (reply.rememberError) parts.push(reply.rememberError);
      setMessage(`${parts.join(' ')} Обновляем окно входа…`);
      window.setTimeout(() => window.location.reload(), 1500);
    } catch {
      pending.current = '';
      setFailed(true);
      setMessage('Сервер кабинета не ответил. Обновите страницу и повторите.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <details className="pt-4 border-t border-[var(--line)] text-xs text-[var(--text-2)]">
      <summary className="cursor-pointer font-semibold text-[var(--text-2)] inline-flex items-center gap-1.5">
        <Database className="w-3.5 h-3.5" aria-hidden="true" />
        <span>База данных · {current}</span>
      </summary>
      <div className="mt-2 space-y-2">
        <p className="leading-relaxed">
          Вставьте адрес общей базы MySQL или MariaDB — кабинет проверит её и сразу подключится. Вид адреса:{' '}
          <span className="font-mono-tech">mysql://пользователь:пароль@сервер:3306/база</span>. Без{' '}
          <span className="font-mono-tech">?ssl=true</span> в конце пароль и данные идут по сети без шифрования.
        </p>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label="Адрес базы данных"
          placeholder="mysql://…@сервер:3306/база"
          disabled={busy || working}
          value={uri}
          onChange={(e) => setUri(e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            void connect(e.clipboardData.getData('text/plain'));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void connect(uri);
            }
          }}
          className="w-full h-9 px-3 text-xs font-mono-tech bg-[var(--side)] border border-[var(--line)] rounded-lg text-[var(--text)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-60"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {sw.canRemember ? (
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={working} />
              <span>Запомнить на этом компьютере</span>
            </label>
          ) : (
            <span className="text-[var(--text-3)]">Адрес действует до перезапуска кабинета.</span>
          )}
          {uri && (
            <button
              type="button"
              disabled={busy || working}
              onClick={() => void connect(uri)}
              className="h-8 px-3 text-xs font-semibold text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-lg cursor-pointer disabled:opacity-50"
            >
              Подключить
            </button>
          )}
        </div>
        {askCreate !== null && (
          <div className="p-3 rounded-lg border border-[var(--line-2)] bg-[var(--side)] space-y-2">
            <p className="leading-relaxed text-[var(--text)]">
              В базе {askCreate} ещё нет данных кабинета. Создать их там? Данные, которые сейчас лежат на этом
              компьютере, не переносятся и остаются на месте.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={working}
                onClick={() => void connect(pending.current, true)}
                className="h-8 px-3 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer disabled:opacity-60"
              >
                Создать и подключить
              </button>
              <button
                type="button"
                disabled={working}
                onClick={() => {
                  pending.current = '';
                  setAskCreate(null);
                }}
                className="h-8 px-3 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] rounded-lg cursor-pointer"
              >
                Отмена
              </button>
            </div>
          </div>
        )}
        <p role="status" aria-live="polite" className={failed ? 'text-[var(--rose-text)]' : ''}>
          {message}
        </p>
      </div>
    </details>
  );
};
