/** Администратору: ключ, выкладка, список версий и компьютеров. */
import React from 'react';
import { Area, Btn, Dialog, Field, Input, SectionTitle, Status } from '../components/ui';
import { getAdmin, label, megabytes, send, when, type ReleaseAdmin } from './api';
import { phaseText } from './ReleaseSection';

const STAGES: Record<string, string> = { building: 'Сборка программы', packing: 'Подготовка файлов', testing: 'Пробный запуск', uploading: 'Загрузка в базу', signing: 'Подпись', copying: 'Копирование папки' };

export default function PublishPanel() {
  const [data, setData] = React.useState<ReleaseAdmin | null>(null);
  const [error, setError] = React.useState('');
  const [form, setForm] = React.useState<'' | 'publish' | 'key' | 'import'>('');
  const [point, setPoint] = React.useState<ReleaseAdmin['releases'][number] | null>(null);
  const refresh = React.useCallback(() => getAdmin().then((d) => { setData(d); setError(''); }, (e) => setError(e.message)), []);
  const working = !!data?.job && !['done', 'failed'].includes(data.job.stage);
  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), working ? 1500 : 15000);
    return () => clearInterval(timer);
  }, [refresh, working]);

  if (!data) return error ? <p className="fx-error" role="alert">{error}</p> : null;
  if (!data.mysql) return <p className="fx-hint">Версии лежат в общей базе. Подключите программу к MySQL.</p>;
  const close = () => { setForm(''); setPoint(null); void refresh(); };
  const saveKey = async () => {
    try {
      const { key } = await send<{ key: object }>('key-export');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(key)], { type: 'application/json' }));
      link.download = 'Ключ обновлений LK-in.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (e) { setError((e as Error).message); }
  };
  const makeFolder = async () => { try { await send('portable'); await refresh(); } catch (e) { setError((e as Error).message); } };
  const job = data.job;
  const percent = job?.total ? Math.round(job.done / job.total * 100) : 0;

  return (
    <div className="flex flex-col gap-3">
      {!data.key.here
        ? <><p>Каждую версию программа проверяет по подписи. Для подписи нужен ключ: он хранится только на компьютере администратора и закрыт паролем.</p>
          <div className="flex flex-wrap gap-2"><Btn tone="primary" onClick={() => setForm('key')}>Создать ключ</Btn><Btn onClick={() => setForm('import')}>Загрузить копию ключа</Btn></div></>
        : <><div className="flex flex-wrap items-center gap-2">
            {data.canBuild && <Btn tone="primary" disabled={working} onClick={() => setForm('publish')}>Выложить версию</Btn>}
            {data.canBuild && data.published && <Btn disabled={working} title="Готовая папка LK-in для нового сотрудника" onClick={() => void makeFolder()}>Собрать папку для сотрудника</Btn>}
            <Btn onClick={() => void saveKey()}>Сохранить копию ключа</Btn>
          </div>
          <p className="fx-hint">Код обновлений: <b className="data select-text">{data.key.code}</b>. Его вводят один раз на компьютере, где папка LK-in собрана до создания ключа.</p>
          {data.key.other && <p className="fx-note fx-note-warn">В базе указан другой ключ. После вашей выкладки каждому сотруднику придётся ввести новый код.</p>}
          {!data.canBuild && <p className="fx-hint">Новую версию выкладывают с компьютера, где лежит папка с исходниками. Отсюда можно вернуть всех на одну из прежних.</p>}</>}

      {job && <div role="status" aria-live="polite">
        {working ? <><p>{STAGES[job.stage] || job.stage}{job.total ? `: ${percent} %` : '…'}</p><progress className="w-full" max={100} value={job.total ? percent : undefined} /></>
          : job.stage === 'failed' ? <p className="fx-error whitespace-pre-wrap break-words">{job.error}</p> : <p className="fx-hint select-text break-words">{job.result}</p>}
      </div>}
      {error && <p className="fx-error" role="alert">{error}</p>}

      {!!data.releases.length && <><SectionTitle>Выложенные версии</SectionTitle>
        <div className="overflow-x-auto"><table className="fx-table"><thead><tr><th>Версия</th><th>Выложена</th><th>Что изменилось</th><th /></tr></thead><tbody>
          {data.releases.map((r) => <tr key={r.id}>
            <td className="whitespace-nowrap">{label(r)}</td><td className="whitespace-nowrap" title={`${r.author}, ${megabytes(r.size)}`}>{when(r.createdAt)}</td>
            <td className="max-w-xs truncate" title={r.changelog}>{r.changelog}</td>
            <td className="whitespace-nowrap text-right">{r.id === data.currentId ? <Status tone="emerald">Действует</Status> : !r.signed ? <Status tone="rose" title="Подпись не сходится с ключом">Чужая подпись</Status> : data.key.here && <Btn size="sm" disabled={working} onClick={() => setPoint(r)}>Сделать действующей</Btn>}</td>
          </tr>)}
        </tbody></table></div></>}
      {!!data.pcs.length && <><SectionTitle>Компьютеры</SectionTitle>
        <div className="overflow-x-auto"><table className="fx-table"><thead><tr><th>Компьютер</th><th>Кто работал</th><th>Версия</th><th>Обновление</th><th>Последняя связь</th></tr></thead><tbody>
          {data.pcs.map((p) => { const s = phaseText(p.phase); return <tr key={p.id}><td>{p.name}</td><td>{p.user}</td><td className="whitespace-nowrap">{label(p)}</td><td title={p.error}><Status tone={s.tone}>{s.text}</Status></td><td className="whitespace-nowrap">{when(p.at)}</td></tr>; })}
        </tbody></table></div></>}

      {form === 'publish' && <PublishDialog version={data.version} onClose={close} />}
      {(form === 'key' || form === 'import') && <KeyDialog load={form === 'import'} onClose={close} />}
      {point && <PointDialog release={point} back={point.build < (data.releases.find((r) => r.id === data.currentId)?.build || 0)} onClose={close} />}
    </div>
  );
}

/** Общий вид окна с паролем: отправка, ошибка, закрытие */
function FormDialog({ title, action, ready, submit, onClose, children }: { title: string; action: string; ready: boolean; submit: () => Promise<unknown>; onClose: () => void; children: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const go = async () => { setBusy(true); setError(''); try { await submit(); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return <Dialog title={title} width="max-w-lg" busy={busy} onClose={onClose} footer={<><Btn disabled={busy} onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={busy || !ready} onClick={() => void go()}>{busy ? 'Подождите…' : action}</Btn></>}>
    <div className="flex flex-col gap-3">{children}{error && <p className="fx-error" role="alert">{error}</p>}</div>
  </Dialog>;
}
const Password = ({ value, onChange, label: text = 'Пароль ключа', hint, fresh }: { value: string; onChange: (v: string) => void; label?: string; hint?: string; fresh?: boolean }) =>
  <Field label={text} hint={hint}><Input type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete={fresh ? 'new-password' : 'off'} /></Field>;
const Mandatory = ({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) =>
  <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={value} onChange={(e) => onChange(e.target.checked)} /><span>Обязательная: отложить нельзя, а где окна закрыты, поставится сама</span></label>;

function PublishDialog({ version, onClose }: { version: string; onClose: () => void }) {
  const [changelog, setChangelog] = React.useState('');
  const [mandatory, setMandatory] = React.useState(false);
  const [password, setPassword] = React.useState('');
  return <FormDialog title="Выложить версию" action="Выложить для всех" ready={!!changelog.trim() && !!password} onClose={onClose} submit={() => send('publish', { changelog, mandatory, password })}>
    <p className="fx-hint">Уйдёт та программа, что работает сейчас на этом компьютере: {version}. Перед отправкой она соберётся и пройдёт пробный запуск.</p>
    <Field label="Что изменилось" hint="Это увидят сотрудники"><Area autoFocus rows={6} value={changelog} maxLength={8000} onChange={(e) => setChangelog(e.target.value)} /></Field>
    <Mandatory value={mandatory} onChange={setMandatory} />
    <Password value={password} onChange={setPassword} />
  </FormDialog>;
}
function PointDialog({ release, back, onClose }: { release: ReleaseAdmin['releases'][number]; back: boolean; onClose: () => void }) {
  const [mandatory, setMandatory] = React.useState(back);
  const [password, setPassword] = React.useState('');
  return <FormDialog title={back ? 'Вернуть всех на прежнюю версию' : 'Сделать версию действующей'} action={back ? 'Вернуть всех' : 'Сделать действующей'} ready={!!password} onClose={onClose} submit={() => send('point', { id: release.id, mandatory, password })}>
    <p>{label(release)}, выложена {when(release.createdAt)}</p>
    <Mandatory value={mandatory} onChange={setMandatory} />
    <Password value={password} onChange={setPassword} />
  </FormDialog>;
}
function KeyDialog({ load, onClose }: { load: boolean; onClose: () => void }) {
  const [password, setPassword] = React.useState('');
  const [again, setAgain] = React.useState('');
  const [key, setKey] = React.useState<unknown>(null);
  const [lost, setLost] = React.useState(false);
  const pick = async (f?: File) => { try { setKey(f ? JSON.parse(await f.text()) : null); } catch { setKey({}); } };
  return load
    ? <FormDialog title="Загрузить копию ключа" action="Загрузить" ready={!!key && !!password} onClose={onClose} submit={() => send('key-import', { key, password })}>
      <Field label="Файл ключа"><input type="file" accept=".json" onChange={(e) => void pick(e.target.files?.[0])} /></Field>
      <Password value={password} onChange={setPassword} />
    </FormDialog>
    : <FormDialog title="Создать ключ обновлений" action="Создать ключ" ready={password.length >= 10 && password === again} onClose={onClose} submit={() => send('key-create', { password, replace: lost })}>
      <p>Пароль нужен при каждой выкладке. Восстановить его нельзя. Сразу после создания сохраните копию ключа на флешку.</p>
      <Password fresh value={password} onChange={setPassword} label="Новый пароль ключа" hint="Не короче 10 знаков" />
      <Password fresh value={again} onChange={setAgain} label="Ещё раз" hint={again && again !== password ? 'Пароли не совпадают' : undefined} />
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={lost} onChange={(e) => setLost(e.target.checked)} /><span>Прежний ключ потерян, заменить его</span></label>
    </FormDialog>;
}
