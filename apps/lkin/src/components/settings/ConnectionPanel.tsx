import { useEffect, useState } from 'react';
import DatabaseAddressForm from '../auth/DatabaseAddressForm';
import { connectDatabase } from '../../lib/serverHealth';
import { prepareSessionClose } from '../../lib/closeGuard';
import { useModalStore } from '../../store/modalStore';

interface Profile {
  enabled: boolean; instance?: string; dialect: string; host?: string; port?: string; database?: string; user?: string; ssl: 'false' | 'true' | 'trust';
}

/** Подключение к базе из настроек. Смена проходит на ходу; сессия остаётся в прежней базе, поэтому после неё — вход. */
export default function ConnectionPanel() {
  const [profile, setProfile] = useState<Profile>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    fetch('/api/db/profile', { cache: 'no-store' }).then(async (r) => { if (!r.ok) throw new Error(); setProfile(await r.json()); })
      .catch(() => setStatus('Не удалось получить настройки подключения.'));
  }, []);

  const run = async (action: 'test' | 'apply', uri: string, remember = true) => {
    if (!profile?.instance || busy) return;
    if (action === 'apply') {
      if (!await useModalStore.getState().openConfirm('Подключить другую базу?', 'Данные между базами не переносятся. После подключения понадобится войти заново.', { confirmLabel: 'Подключить' })) return;
      if (!await prepareSessionClose()) { setStatus('Есть несохранённые изменения. Сохраните их и повторите.'); return; }
    }
    setBusy(true); setStatus(action === 'test' ? 'Проверяем подключение…' : 'Подключаем базу…');
    const result = await connectDatabase('/api/db/connection', profile.instance, { uri, action, remember });
    setBusy(false);
    if (result.ok === false) { setStatus(result.error); return; }
    if (action === 'test') { setStatus(result.message); return; }
    window.location.reload();
  };

  return (
    <div className="space-y-3 text-sm">
      <p>Сейчас подключена <b>{!profile ? '…' : profile.dialect === 'mysql' ? `MySQL · ${profile.database} на ${profile.host}` : profile.dialect === 'sqlite' ? 'SQLite на этом компьютере' : profile.dialect}</b></p>
      {profile && !profile.enabled && <p className="fx-hint">Адрес базы задан в настройках сервера и меняется там.</p>}
      {profile?.enabled && <DatabaseAddressForm busy={busy}
        initial={{ host: profile.host || '', port: profile.port || '3306', database: profile.database || '', user: profile.user || '', ssl: profile.ssl }}
        onTest={(uri) => void run('test', uri)} onConnect={(uri, remember) => void run('apply', uri, remember)} />}
      {status && <p role="status" className="fx-hint">{status}</p>}
    </div>
  );
}
