import React from 'react';
import { Loader2 } from 'lucide-react';
import { setAuthToken, markSessionEstablished } from '../config/env';
import { useStore } from '../store/store';

/**
 * Первый запуск: на пустой базе владельца создают прямо здесь.
 *
 * Код запуска сервер пишет в свой журнал и в папку данных (server/routes/owner.ts):
 * без него владельцем стал бы первый, кто открыл адрес. Когда владелец есть,
 * компонент ничего не показывает — владелец входит обычной формой.
 */
export function useOwnerSetupNeeded(): boolean | null {
  const [needed, setNeeded] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    fetch('/api/owner/setup', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : { needed: false })
      .then(data => { if (alive) setNeeded(!!data?.needed); })
      .catch(() => { if (alive) setNeeded(false); });
    return () => { alive = false; };
  }, []);
  return needed;
}

export default function OwnerSetup() {
  const [code, setCode] = React.useState('');
  const [login, setLogin] = React.useState('');
  const [name, setName] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [repeat, setRepeat] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password !== repeat) { setError('Пароли не совпадают.'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/owner/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), symbol: login.trim(), name: name.trim(), password }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.message || result.error || 'Не удалось создать владельца.');
      await setAuthToken(result.token || '');
      markSessionEstablished();
      useStore.getState().setUser(result.user);
    } catch (e: any) {
      setError(e?.message || 'Не удалось создать владельца.');
    } finally {
      setPassword(''); setRepeat(''); setBusy(false);
    }
  };
  return <form className="space-y-3" onSubmit={submit} data-testid="owner-setup">
    <div>
      <div className="text-sm font-semibold text-slate-800 dark:text-white">Первый запуск: создайте владельца</div>
      <p className="fx-hint mt-1">Код запуска записан в журнале сервера и в файле owner-setup-code.txt папки данных.</p>
    </div>
    <div className="fx-field"><label className="fx-label block mb-1" htmlFor="owner-setup-code">Код запуска</label>
      <input id="owner-setup-code" className="fx-input w-full" autoComplete="off" value={code} disabled={busy} onChange={e => setCode(e.target.value)} required /></div>
    <div className="fx-field"><label className="fx-label block mb-1" htmlFor="owner-setup-login">Логин владельца</label>
      <input id="owner-setup-login" className="fx-input w-full" autoComplete="username" value={login} disabled={busy} onChange={e => setLogin(e.target.value)} required minLength={3} maxLength={64} /></div>
    <div className="fx-field"><label className="fx-label block mb-1" htmlFor="owner-setup-name">Имя</label>
      <input id="owner-setup-name" className="fx-input w-full" autoComplete="name" value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Владелец" /></div>
    <div className="fx-field"><label className="fx-label block mb-1" htmlFor="owner-setup-password">Пароль (не короче 10 символов)</label>
      <input id="owner-setup-password" className="fx-input w-full" type="password" autoComplete="new-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} required minLength={10} maxLength={1024} /></div>
    <div className="fx-field"><label className="fx-label block mb-1" htmlFor="owner-setup-repeat">Повторите пароль</label>
      <input id="owner-setup-repeat" className="fx-input w-full" type="password" autoComplete="new-password" value={repeat} disabled={busy} onChange={e => setRepeat(e.target.value)} required minLength={10} maxLength={1024} /></div>
    {error && <p className="fx-error" role="alert">{error}</p>}
    <div className="flex justify-end"><button className="fx-btn fx-btn-primary" type="submit" disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin" />}Создать владельца</button></div>
  </form>;
}
