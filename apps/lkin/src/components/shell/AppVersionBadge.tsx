import React from 'react';
import { RefreshCw, ArrowUpCircle, AlertCircle } from 'lucide-react';

type Status={state:string;id:string;instance:string};
// Обновление подтверждено в этой вкладке: когда сборка готова, перезапуск идёт без второго нажатия
const AUTO='lk-update-auto';
const auto={
  get:()=>{try{return sessionStorage.getItem(AUTO)==='1'}catch{return false}},
  set:(on:boolean)=>{try{if(on)sessionStorage.setItem(AUTO,'1');else sessionStorage.removeItem(AUTO)}catch{/* хранилище закрыто: останется кнопка «Обновить» */}},
};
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
  React.useEffect(()=>{
    if(!info||waiting||!auto.get())return;
    if(info.state==='ready'){auto.set(false);void apply(info)}
    else if(info.state==='error'||info.state==='changed')auto.set(false);
  },[info,waiting]);
  if(!local||!info)return null;
  const ready=info.state==='ready', busy=waiting||['building','switching'].includes(info.state);
  const error=failed||info.state==='error';
  const title=waiting?'Перезапуск LKIN…':info.state==='building'?'Готовится обновление LKIN и LKOUT. Перезапуск — сам, когда сборка будет готова':
    info.state==='switching'?'Перезапуск…':ready?'Перезапустить и обновить':
    error?'Обновление не удалось. Повторить сборку':info.state==='changed'?'Код изменён. Обновить LKIN и LKOUT':'Обновить LKIN и LKOUT';
  async function click(){
    if(!info||busy)return;
    if(!window.confirm(ready?'Сохраните документы во всех окнах LKIN и LKOUT. Перезапустить и обновить сейчас?':
      'Обновить LKIN и LKOUT? Сборка займёт несколько минут, работать можно. Потом обе программы сами перезапустятся, без второго вопроса: к этому времени сохраните документы.'))return;
    if(ready){await apply(info);return}
    setFailed(false);
    try{await request('prepare',info);auto.set(true);setInfo({...info,state:'building'})}
    catch{setFailed(true)}
  }
  async function apply(info:Status){
    setFailed(false);
    try{
      await request('apply',info);
      setWaiting(true);
      // Сначала перезапускается LKOUT, потом LKIN: с возвратом прежней сборки это до пяти минут
      const end=Date.now()+300000;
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