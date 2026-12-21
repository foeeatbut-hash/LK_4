import { useEffect, useState } from 'react';

const defaults={host:'',port:'3306',database:'Flux',user:'Flux',password:'',tls:false};
type Profile = {enabled:boolean;canSave:boolean;instance:string;dialect:string;recovery:boolean} & Partial<typeof defaults>;
export default function ConnectionPanel(){
  const [p,setP]=useState<Profile>();
  const [v,setV]=useState(defaults);
  const [mode,setMode]=useState('mysql');
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const [good,setGood]=useState(false);
  const [paste,setPaste]=useState(false);
  const [remember,setRemember]=useState(false);
  const [uri,setUri]=useState('');
  useEffect(()=>{
    fetch('/api/db/profile',{cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error();
      const a:Profile=await r.json();setP(a);
      setV({...defaults,host:a.host||'',port:a.port||'3306',database:a.database||'Flux',user:a.user||'Flux',tls:!!a.tls});
    }).catch(()=>setStatus('Не удалось получить настройки подключения.'));
  },[]);
  const change=(vals:Partial<typeof defaults>)=>{setV({...v,...vals});setGood(false);setStatus('');};
  const parse=()=>{
    try{
      const u=new URL(uri.trim());
      if(!['mysql:','mariadb:'].includes(u.protocol)||!u.hostname||!u.username||!u.password||u.pathname.length<2||u.hash||
        (u.search && !/^\?ssl=(true|false)$/.test(u.search)))throw Error();
      change({host:u.hostname,port:u.port||'3306',database:decodeURIComponent(u.pathname.slice(1)),
        user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),tls:u.searchParams.get('ssl')==='true'});
      setUri('');setPaste(false);
    }catch{setStatus('Проверьте строку MySQL или заполните поля отдельно.');}
  };
  const run=async(action:'test'|'apply')=>{
    if(!p||busy)return;
    const plain=mode==='mysql'&&!v.tls;
    if(action==='apply'&&!window.confirm((plain?'Соединение с MySQL без TLS. Продолжайте только в доверенной сети.\n\n':'')+
      'Сохраните документы во всех вкладках LKIN. Сервер перезапустится, потребуется повторный вход. Данные между базами не переносятся. Продолжить?'))return;
    setBusy(true);setStatus(action==='test'?'Проверяю подключение…':'Переключаю базу…');
    try{
      const r=await fetch('/api/db/connection',{method:'POST',headers:{'Content-Type':'application/json','X-LKIN-Settings':p.instance},
        body:JSON.stringify({action,mode,remember,...(mode==='mysql'?v:{}),acceptPlain:plain})});
      const answer=await r.json();
      if(!r.ok){setGood(false);setStatus(answer.error||'Нет доступа к настройке.');return;}
      if(action==='test'){setGood(true);setStatus(answer.message);return;}
      setV({...defaults});setGood(false);
      for(let i=0;i<100;i++){
        await new Promise(resolve=>setTimeout(resolve,1300));
        try{
          const h=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(2200)});
          const info=await h.json();
          if(h.ok&&info.ok&&info.instance&&info.instance!==p.instance){
            if(info.dialect!==mode||info.recovery)window.alert('Подключиться не удалось. Восстановлено доступное подключение.');
            window.location.reload();return;
          }
        }catch{ /* процесс запускается */ }
      }
      setStatus('Сервер не ответил вовремя. Обновите страницу и проверьте текущую базу.');
    }catch{setStatus('Связь прервана. Проверьте текущую базу после обновления страницы.');}
    finally{setBusy(false);}
  };
  const fields=[['host','Сервер'],['port','Порт'],['database','База данных'],['user','Пользователь'],['password','Пароль']] as const;
  const input='mt-1 block w-full rounded-md border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-600';
  return <div className="space-y-3 text-sm">
    <p>Сейчас подключена <b>{p?.dialect==='mysql'?'MySQL · '+p.database+' на '+p.host:p?.dialect==='sqlite'?'SQLite на этом компьютере':p?.dialect||'…'}</b></p>
    {p?.recovery&&<p role="alert">Общая база недоступна. Открыта локальная копия SQLite.</p>}
    {p&&!p.enabled&&<p className="fx-hint">Управление подключением доступно при обычном локальном запуске LKIN в Windows.</p>}
    {p?.enabled&&<fieldset disabled={busy} className="space-y-3">
      <div className="flex gap-2">{[['sqlite','SQLite'],['mysql','MySQL / MariaDB']].map(([id,title])=>
        <button key={id} type="button" aria-pressed={mode===id} className={'fx-btn '+(mode===id?'fx-btn-primary':'')} onClick={()=>{setMode(id);setStatus('');setGood(false);setPaste(false);setUri('');setV({...v,password:''});}}>{title}</button>)}</div>
      {mode==='mysql'?<>
        <button type="button" className="text-xs underline" onClick={()=>{setPaste(!paste);setUri('');setGood(false);setStatus('')}}>{paste?'Заполнить поля отдельно':'Вставить строку подключения'}</button>
        {paste?<div className="space-y-2"><input aria-label="Строка подключения" className={input} type="password" autoComplete="off" placeholder="mysql://…" value={uri} onChange={e=>setUri(e.target.value)}/><button type="button" className="fx-btn" onClick={parse}>Заполнить поля</button></div>:
        <><div className="grid grid-cols-3 gap-3">{fields.map(([k,label],i)=>
          <label key={k} className={i===0?'col-span-2':i===1?'':'col-span-3'}>{label}
          <input className={input} type={k==='password'?'password':'text'} autoComplete={k==='password'?'new-password':'off'} value={v[k]} onChange={e=>change({[k]:e.target.value})}/></label>)}</div>
        <label className="flex gap-2"><input type="checkbox" checked={v.tls} onChange={e=>change({tls:e.target.checked})}/> TLS с проверкой сертификата</label>
        <label className="flex gap-2"><input type="checkbox" disabled={!p.canSave} checked={remember} onChange={e=>setRemember(e.target.checked)}/> Запомнить подключение</label>
        <p className="fx-hint">{!p.canSave?'Шифрование Windows недоступно. Подключение возможно только на этот сеанс.':remember?'Пароль будет зашифрован для вашей учётной записи Windows.':'При следующем запуске откроется SQLite. Прежнее сохранённое подключение будет удалено.'}</p></>}
      </>:<p className="fx-hint">Вернуться к данным на этом компьютере. Общая база останется без изменений.</p>}
      {(!paste||mode==='sqlite')&&<div className="flex flex-wrap gap-2">
        {mode==='mysql'&&<button type="button" className="fx-btn" onClick={()=>void run('test')}>Проверить подключение</button>}
        <button type="button" className="fx-btn fx-btn-primary" disabled={mode==='mysql'?!good:p.dialect==='sqlite'&&!p.recovery} onClick={()=>void run('apply')}>Подключить и перезапустить</button>
      </div>}
    </fieldset>}
    {status&&<p role="status" className="fx-hint">{status}</p>}
  </div>;
}