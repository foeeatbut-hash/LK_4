import React from 'react';
import { RefreshCw, ArrowUpCircle, AlertCircle } from 'lucide-react';

type Status={state:string;id:string;instance:string};
async function request(action:string,status?:Status){
  const response=await fetch('/api/local/update',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,instance:status?.instance,id:status?.id}),signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error();
  return response.json();
}
function LocalUpdate(){
  const [info,setInfo]=React.useState<Status>();
  const [waiting,setWaiting]=React.useState(false);
  const [failed,setFailed]=React.useState(false);
  const local=['localhost','127.0.0.1'].includes(location.hostname);
  React.useEffect(()=>{
    if(!local||waiting)return;
    let mounted=true;
    async function refresh(){
      try{const value=await request('status');if(mounted)setInfo(value)}catch{if(mounted)setFailed(true)}
    }
    void refresh();
    const interval=setInterval(refresh,5000);
    return ()=>{mounted=false;clearInterval(interval)};
  },[local,waiting]);
  if(!local||!info)return null;
  const ready=info.state==='ready', busy=waiting||['building','switching'].includes(info.state);
  const error=failed||info.state==='error';
  const title=waiting?'Перезапуск LKIN…':info.state==='building'?'Готовится обновление…':
    info.state==='switching'?'Перезапуск…':ready?'Перезапустить и обновить':
    error?'Обновление не удалось. Повторить сборку':info.state==='changed'?'Код изменён. Нажмите, чтобы подготовить обновление':'Подготовить обновление LKIN';
  async function click(){
    if(!info||busy)return;
    if(ready&&!window.confirm('Сохраните документы во всех окнах LKIN. Перезапустить и обновить сейчас?'))return;
    setFailed(false);
    try{
      await request(ready?'apply':'prepare',info);
      if(!ready){setInfo({...info,state:'building'});return}
      setWaiting(true);
      const end=Date.now()+155000;
      while(Date.now()<end){
        await new Promise(resolve=>setTimeout(resolve,1200));
        const h=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(3000)}).then(r=>r.json()).catch(()=>null);
        if(h?.ok&&h.instance&&h.instance!==info.instance){location.reload();return}
        if(h?.instance===info.instance){
          const state=await request('status').catch(()=>null);
          if(state?.state==='error')break;
        }
      }
      throw Error();
    }catch{setWaiting(false);setFailed(true);window.alert('Не удалось подтвердить обновление. Проверьте состояние LKIN перед повторной попыткой.')}
  }
  return <button type="button" aria-label={title} title={title} disabled={busy} onClick={()=>void click()}
    className={'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs '+(ready?'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700':error?'text-amber-600':'text-slate-500 hover:bg-slate-500/15 dark:text-slate-300')}>
    {ready&&!waiting?<ArrowUpCircle size={16} className="motion-safe:animate-pulse"/>:error?<AlertCircle size={16}/>:<RefreshCw size={15} className={busy?'motion-safe:animate-spin':''}/>}
    {ready&&!waiting&&<span className="hidden xl:inline">Обновить</span>}
  </button>
}

/** Компактная постоянная метка версии приложения из package.json (например, «beta 2.0.0»). */
export default function AppVersionBadge({ className = '' }: { className?: string }) {
  const label = typeof __APP_VERSION_LABEL__ !== 'undefined' ? __APP_VERSION_LABEL__ : `beta ${__APP_VERSION__}`;
  return (
    <><span
      title={`Версия приложения: ${label}`}
      className={`inline-flex items-center h-5 px-1.5 rounded-sm data text-2xs font-medium tabular-nums whitespace-nowrap shrink-0 bg-slate-500/10 text-slate-600 dark:text-slate-300 border border-slate-500/20 ${className}`.trim()}
    >
      {label}
    </span><LocalUpdate /></>
  );
}