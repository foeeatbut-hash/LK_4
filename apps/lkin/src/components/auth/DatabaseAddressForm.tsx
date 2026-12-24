import { useState } from 'react';
import { buildDatabaseAddress, EMPTY_ADDRESS, splitDatabaseAddress, type DatabaseAddress } from '../../lib/databaseAddress';

interface Props {
  busy: boolean;
  initial?: Partial<DatabaseAddress>;
  /** Кнопка «Проверить» рядом с «Подключить» */
  onTest?: (uri: string) => void;
  onConnect: (uri: string, remember: boolean) => void;
}

/**
 * Адрес базы MySQL: по полям или одной строкой. Администратор обычно присылает
 * строку mysql://… целиком, и она раскладывается по полям, в какое бы её ни вставили.
 */
export default function DatabaseAddressForm({ busy, initial, onTest, onConnect }: Props) {
  const [value, setValue] = useState<DatabaseAddress>({ ...EMPTY_ADDRESS, ...initial });
  const [remember, setRemember] = useState(true);
  const change = (part: Partial<DatabaseAddress>) => setValue((was) => ({ ...was, ...part }));
  const paste = (event: React.ClipboardEvent) => {
    const parts = splitDatabaseAddress(event.clipboardData.getData('text/plain'));
    if (!parts) return;
    event.preventDefault();
    setValue(parts);
  };
  const uri = buildDatabaseAddress(value);
  const input = 'mt-1 block h-9 w-full rounded-md border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-600';
  const field = (key: 'host' | 'port' | 'database' | 'user' | 'password', label: string, placeholder = '', wide = '') => (
    <label className={`block text-xs text-slate-600 dark:text-slate-300 ${wide}`}>{label}
      <input className={input} name={`db-${key}`} value={value[key]} placeholder={placeholder} disabled={busy}
        type={key === 'password' ? 'password' : 'text'} autoComplete={key === 'password' ? 'new-password' : 'off'} spellCheck={false}
        onPaste={paste} onChange={(e) => change({ [key]: e.target.value })} />
    </label>
  );
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (uri && !busy) onConnect(uri, remember); }}>
      <div className="grid grid-cols-3 gap-3">
        {field('host', 'Сервер', 'имя, IP или mysql://…', 'col-span-2')}
        {field('port', 'Порт', '3306')}
        {field('database', 'База', '', 'col-span-3')}
        {field('user', 'Пользователь', '', 'col-span-3 sm:col-span-1')}
        {field('password', 'Пароль', '', 'col-span-3 sm:col-span-2')}
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={remember} disabled={busy} onChange={(e) => setRemember(e.target.checked)} />
        Запомнить на этом компьютере
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={value.ssl !== 'false'} disabled={busy} onChange={(e) => change({ ssl: e.target.checked ? 'true' : 'false' })} />
        Шифровать соединение с проверкой сертификата
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="fx-btn fx-btn-primary" disabled={busy || !uri}>{busy ? 'Подключаемся…' : 'Подключить'}</button>
        {onTest && <button type="button" className="fx-btn" disabled={busy || !uri} onClick={() => onTest(uri)}>Проверить</button>}
      </div>
    </form>
  );
}
