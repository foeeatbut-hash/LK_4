import React, { useState, useEffect } from 'react';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';
import { dataService } from '../services/dataService';
import { setAuthToken, markSessionEstablished } from '../config/env';
import LoginFrame from '../components/auth/LoginFrame';
import LoginForm, { type LoginFormValues } from '../components/auth/LoginForm';

interface LoginProps {
  onConfigureDatabase?: () => void;
}

/** Вход по коду и паролю. */
export default function Login({ onConfigureDatabase }: LoginProps) {
  const setUser = useStore((state) => state.setUser);
  const theme = useStore((state) => state.theme);
  const toggleTheme = useStore((state) => state.toggleTheme);
  const { addToast } = useToastStore();

  const [connecting,setConnecting]=useState(false);
  const remembered = localStorage.getItem('login_remember') === 'true';
  const savedLogin = remembered ? localStorage.getItem('login_saved_username') || '' : '';
  // Пароль в localStorage больше не храним (небезопасно): «запомнить» = логин,
  // а сессия и так живёт по токену без повторного входа. Старое значение подчищаем.
  useEffect(() => {
    try { localStorage.removeItem('login_saved_password'); } catch (_) {}
  }, []);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const handleLogin = async ({ login, password, remember }: LoginFormValues) => {
    setError('');
    setIsLoading(true);

    const normUser = login.trim();

    try {
      const data = await dataService.login(normUser, password);
      if (data.success) {
        // Токен сессии — до setUser, чтобы первые же запросы экранов ушли с ним
        await setAuthToken((data as any).token || '');
        markSessionEstablished();
        if (remember) {
          localStorage.setItem('login_remember', 'true');
          localStorage.setItem('login_saved_username', login.trim());
        } else {
          localStorage.removeItem('login_remember');
          localStorage.removeItem('login_saved_username');
        }
        setTimeout(() => {
          setUser(data.user);
          setIsLoading(false);

        }, 400);
      } else {
        const errorMsg = data.message || 'Ошибка входа. Проверьте правильность ввода кода и пароля!';
        setError(errorMsg);
        addToast(errorMsg, 'error');
        setIsLoading(false);
      }
    } catch (err: any) {
      // Сервер отвечает содержательно («неверный пароль», «профиль отключён»)
      // — такие сообщения показываем как есть. Своё, про связь, добавляем
      // только когда ответа не было вовсе.
      const raw = (err?.message || '').trim();
      const looksNetwork = !raw || /failed to fetch|networkerror|load failed|ecconn|timeout/i.test(raw);
      setError(looksNetwork
        ? 'Нет связи с сервером. Проверьте подключение и повторите.'
        : raw.replace(/!+$/, ''));
      setIsLoading(false);
    }
  };

  return (
    <LoginFrame theme={theme} onToggleTheme={toggleTheme} title="Flux" version={__APP_VERSION_LABEL__} error={error}>
      <LoginForm loginLabel="Код" rememberLabel="Запомнить код" initialLogin={savedLogin} initialRemember={remembered} busy={isLoading || connecting} onSubmit={values => void handleLogin(values)} />
      <LoginDatabase busy={isLoading || connecting} setConnecting={setConnecting} />
    </LoginFrame>
  );
}

function LoginDatabase({busy,setConnecting}:{busy:boolean;setConnecting:(value:boolean)=>void}) {
  const [health,setHealth]=useState<{instance:string;dialect:string;recovery:boolean;loginTarget?:string}>();
  const [uri,setUri]=useState('');
  const [message,setMessage]=useState('');
  const readHealth=async()=> (await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(3500)})).json();
  useEffect(()=>{void readHealth().then(setHealth).catch(()=>setMessage('Сервер LKIN недоступен.'))},[]);
  async function connect(value:string){
    if(!health?.instance || busy || !value.trim())return;
    setConnecting(true);
    setUri('');
    setMessage('Проверяем базу…');
    try{
      const response=await fetch('/api/login/database',{method:'POST',headers:{'Content-Type':'application/json','X-LKIN-Settings':health.instance},
        body:JSON.stringify({uri:value.trim()}),signal:AbortSignal.timeout(30000)});
      const result=await response.json();
      if(!response.ok || !result.restarting){
        setMessage(result.error||'Не удалось подключиться к базе.');
        setConnecting(false);return;
      }
      setMessage('Подключаем базу и обновляем форму входа…');
      const until=Date.now()+150000;
      while(Date.now()<until){
        await new Promise(resolve=>setTimeout(resolve,900));
        const next=await readHealth().catch(()=>null);
        if(next?.ok && next.instance && next.instance!==health.instance){
          window.location.reload();return;
        }
      }
    }catch{}
    setMessage('Не удалось подтвердить подключение. Обновите страницу перед входом.');
  }
  return <details className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm">
    <summary className="cursor-pointer font-medium">БД · {health?.loginTarget || health?.dialect || 'Подключение'}{health?.recovery?' · переключение не удалось':''}</summary>
    {health?.instance ? <>
      <p className="my-2 text-xs">Вставьте адрес MySQL для этого сеанса. Вставка сразу переключит базу и перезапустит локальный LKIN. Без параметра ?ssl=true соединение не шифруется.</p>
      <input className="w-full rounded-lg border p-2 bg-transparent" aria-label="Адрес базы данных" type="password" autoComplete="off" disabled={busy}
        placeholder="mysql://…@сервер:3306/Flux" value={uri} onChange={e=>setUri(e.target.value)}
        onPaste={e=>{e.preventDefault();void connect(e.clipboardData.getData('text/plain'))}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void connect(uri)}}}/>
      {uri && <button type="button" disabled={busy} className="fx-btn mt-2" onClick={()=>void connect(uri)}>Подключить</button>}
    </> : <p>Для переключения запустите локальный LKIN.</p>}
    <p role="status" className="mt-1 text-xs">{message}</p>
  </details>
}