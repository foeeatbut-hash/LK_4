import ContextMenu,{type MenuItem} from '../ContextMenu';
import {FileIcon} from '../icons/FluxIcons';
import FileBadge from '../ui/FileBadge';
import {X as T,SIZE,FONT_STACK} from '../files/explorerTheme';
import React from 'react';
import { ArrowLeft,ArrowRight,ArrowUp,RefreshCw,Folder,Copy,Pin,PinOff,Download,Settings2,ArrowRightCircle,Search } from 'lucide-react';
type Entry={name:string;dir:boolean};
async function network(action:string,path='',parts:string[]=[]){
  const r=await fetch('/api/explorer/network',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,path,parts}),signal:AbortSignal.timeout(action==='download'?600000:25000)});
  if(!r.ok){
    const body=await r.json().catch(()=>null);
    throw Object.assign(Error(body?.error||'Нет доступа к сетевой папке.'),{code:body?.code});
  }
  return action==='download'?r.blob():r.json();
}

/** Разрешённые адреса (правит только администратор): без `next` — прочитать, с ним — записать весь список */
async function roots(next?:string[]):Promise<string[]>{
  const r=await fetch('/api/explorer/settings',next?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({networkRoots:next})}:undefined);
  const body=await r.json().catch(()=>null);
  if(!r.ok)throw Error(body?.error||'Не удалось прочитать разрешённые адреса.');
  return body?.networkRoots||[];
}
/** \\сервер\папка — то, что разрешают целиком */
const shareOf=(path:string)=>'\\\\'+path.split('\\').filter(Boolean).slice(0,2).join('\\');
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const clean=(s:string)=>s.trim().replace(/^"(.*)"$/,'$1').replace(/\//g,'\\').replace(/\\+$/,'');
const errorText=(e:any)=>e.name==='TimeoutError'?'Сеть не отвечает. Повторите попытку.':e.message;
const button="inline-flex shrink-0 items-center justify-center gap-1.5 rounded px-2 py-1.5 hover:bg-slate-500/10 disabled:opacity-40";

export function useNetwork(tab:string,uid?:string,admin=false){
  const [pins,setPins]=React.useState<string[]>([]);
  const [history,setHistory]=React.useState<Record<string,{paths:string[];at:number}>>({});
  const [entries,setEntries]=React.useState<Entry[]>([]);
  const [error,setError]=React.useState('');
  const [denied,setDenied]=React.useState(false);
  const [busy,setBusy]=React.useState(false);
  const [saving,setSaving]=React.useState(false);
  const [filter,setFilter]=React.useState('');
  const [tick,reload]=React.useReducer(x=>x+1,0);
  const address=React.useRef<HTMLInputElement>(null);
  const {paths,at}=history[tab]||{paths:[''],at:0};
  const path=paths[at];
  const pinned=pins.some(p=>same(p,path));
  const open=(value:string)=>{
    const next=clean(value);
    if(same(path,next)){reload();return}
    const list=[...paths.slice(0,at+1),next];
    setHistory(h=>({...h,[tab]:{paths:list,at:list.length-1}}));
  };
  const leave=()=>setHistory(h=>{const copy={...h};delete copy[tab];return copy});
  const step=(delta:number)=>{if(paths[at+delta]!==undefined)setHistory(h=>({...h,[tab]:{paths,at:at+delta}}))};
  React.useEffect(()=>{
    let live=true;
    setPins([]);
    const refresh=()=>{if(uid)network('roots').then(r=>{if(live)setPins(r.folders)}).catch(()=>{})};
    refresh();window.addEventListener('lk-network-pins',refresh);
    return ()=>{live=false;window.removeEventListener('lk-network-pins',refresh)};
  },[uid]);
  React.useEffect(()=>{
    let live=true;
    setFilter('');setEntries([]);setError('');setDenied(false);setBusy(!!path);
    if(path)network('list',path).then(r=>{
      const c=new Intl.Collator('ru',{numeric:true});
      if(live)setEntries(r.entries.sort((a:Entry,b:Entry)=>Number(b.dir)-Number(a.dir)||c.compare(a.name,b.name)));
    }).catch(e=>{if(live){setError(errorText(e));setDenied(e.code==='share-not-allowed')}}).finally(()=>{if(live)setBusy(false)});
    return ()=>{live=false};
  },[path,tab,tick]);
  async function pin(p:string,remove:boolean){
    if(saving)return;
    setSaving(true);
    try{
      const result=await network(remove?'remove':'add',p);
      setPins(result.folders);window.dispatchEvent(new Event('lk-network-pins'));
    }catch(e:any){
      if(admin&&e.code==='share-not-allowed'&&p.startsWith('\\\\')&&window.confirm(`Адрес ${shareOf(p)} ещё не разрешён. Разрешить его в LKIN для всех сотрудников?`)){
        setSaving(false);
        if(await allow(p)){const result=await network('add',p).catch(()=>null);if(result){setPins(result.folders);window.dispatchEvent(new Event('lk-network-pins'))}}
      }else window.alert(errorText(e));
    }finally{setSaving(false)}
  }
  /** Разрешить \\сервер\папка, в которой лежит путь, и перечитать открытое */
  async function allow(p:string):Promise<boolean>{
    setSaving(true);
    try{
      const share=shareOf(p),list=await roots();
      if(!list.some(x=>same(x,share)))await roots([...list,share]);
      reload();return true;
    }catch(e){window.alert(errorText(e));return false}finally{setSaving(false)}
  }
  async function download(name:string){
    try{
      const blob=await network('download',path,[name]);
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    }catch(e){window.alert(errorText(e))}
  }
  const up=()=>{if(path.split('\\').length>4)open(path.slice(0,path.lastIndexOf('\\')))};
  return {admin,denied,allow,address,open,path,pins,pinned,pin,saving,leave,step,up,reload,at,paths,error,busy,download,filter,setFilter,
    entries:entries.filter(e=>e.name.toLowerCase().includes(filter.toLowerCase()))};
}
type Model=ReturnType<typeof useNetwork>;
export const NetworkContext=React.createContext<Model|null>(null);
export function NetworkPins({net}:{net:Model}){
  const menu=useFolderMenu();
  const [expanded,setExpanded]=React.useState(false);
  const [value,setValue]=React.useState('');
  return <div className="mx-2 mb-2 border-b border-slate-400/25 pb-2 text-[13px]" onKeyDown={e=>e.stopPropagation()}>
    <div className="flex items-center justify-between pl-4 text-xs font-medium opacity-80">Быстрый доступ
      <button type="button" aria-expanded={expanded} title="Настройки сетевых папок" className={button} onClick={()=>setExpanded(!expanded)}><Settings2 size={14}/></button>
    </div>
    {expanded&&<form className="p-2" onSubmit={e=>{e.preventDefault();if(value.trim())void net.pin(clean(value),false)}}>
      <input aria-label="Адрес для закрепления" className="w-full rounded border bg-transparent p-1.5" placeholder="Сетевой путь" value={value} onChange={e=>setValue(e.target.value)}/>
      <button className={button} disabled={!value.trim()||net.saving}>Добавить папку</button>
    </form>}
    {expanded&&net.admin&&<AllowedShares/>}
    {menu.element}
    {net.pins.map(p=><div key={p} onContextMenu={e=>menu.show(e,[{label:'Открыть',icon:<Folder/>,onClick:()=>net.open(p)},pinAction(net,p),copyAction(p)])} className={'flex items-center rounded-md pl-3 hover:bg-slate-500/10 '+(same(net.path,p)?'bg-sky-500/10':'')}>
      <button type="button" title={p} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left" onClick={()=>net.open(p)}>
        <FileIcon kind="folder" size={16}/><span className="truncate">{p.split('\\').pop()}</span>
      </button>
      <button type="button" title={'Открепить '+p} disabled={net.saving} className={button} onClick={()=>void net.pin(p,true)}><Pin size={13} className="opacity-60"/></button>
    </div>)}
  </div>
}

/** Разрешённые адреса сетевых папок: видит и правит администратор */
function AllowedShares(){
  const [list,setList]=React.useState<string[]>();
  const [error,setError]=React.useState('');
  React.useEffect(()=>{let live=true;roots().then(r=>{if(live)setList(r)}).catch(e=>{if(live)setError(e.message)});return ()=>{live=false}},[]);
  const remove=(share:string)=>{
    if(!list||!window.confirm(`Закрыть доступ к ${share} из LKIN для всех сотрудников?`))return;
    setError('');roots(list.filter(x=>x!==share)).then(setList).catch(e=>setError(e.message));
  };
  return <div className="px-2 pb-2 text-xs">
    <div className="opacity-80">Разрешённые адреса</div>
    {error?<div role="alert">{error}</div>:!list?'Загрузка…':!list.length?<div className={T.muted}>Пока нет. Адрес разрешается, когда вы добавляете папку.</div>:
      list.map(share=><div key={share} className="flex items-center"><span className="min-w-0 flex-1 truncate" title={share}>{share}</span>
        <button type="button" className={button} onClick={()=>remove(share)}>Убрать</button></div>)}
  </div>;
}

function useFolderMenu(){
  const [menu,set]=React.useState<{x:number;y:number;items:MenuItem[]}|null>(null);
  return {show:(e:React.MouseEvent,items:MenuItem[])=>{
    e.preventDefault();e.stopPropagation();
    set({x:e.clientX,y:e.clientY,items});
  },element:menu&&<ContextMenu {...menu} onClose={()=>set(null)}/>};
}
function pinAction(n:Model,path:string):MenuItem{
  const pinned=n.pins.some(p=>same(p,path));
  return {label:pinned?'Открепить от быстрого доступа':'Закрепить в быстром доступе',
    icon:pinned?<PinOff/>:<Pin/>,disabled:n.saving,onClick:()=>void n.pin(path,pinned)};
}
function copyAction(path:string):MenuItem{
  return {label:'Копировать как путь',icon:<Copy/>,onClick:()=>void navigator.clipboard.writeText(path).catch(()=>window.prompt('Путь',path))};
}
export function NetworkBar({net:n}:{net:Model}){
  const [draft,setDraft]=React.useState(n.path);
  React.useEffect(()=>setDraft(n.path),[n.path]);
  const edited=draft.trim()!==n.path;
  const pin=pinAction(n,n.path);
  const submit=()=>{
    const v=clean(draft);
    if(v.startsWith('\\\\')){n.open(v);setDraft(v);n.address.current?.blur()}
    else if(v==='Главная')n.leave();
    else window.alert('Введите сетевой путь с двумя обратными косыми чертами в начале.');
  };
  const nav=(label:string,icon:React.ReactNode,act:()=>void,disabled=false)=>
    <span style={{width:SIZE.addressStep}} className="flex shrink-0 justify-center">
      <button type="button" title={label} aria-label={label} className={button+' w-9 h-8'} disabled={disabled} onClick={act}>{icon}</button>
    </span>;
  return <div data-address-bar style={{fontFamily:FONT_STACK,height:SIZE.addressRow}}
    className={'flex shrink-0 items-center border-b text-[14px] '+T.line+' '+T.surface+' '+T.text}>
    {nav('Назад',<ArrowLeft size={18}/>,()=>n.step(-1))}
    {nav('Вперёд',<ArrowRight size={18}/>,()=>n.step(1),n.at+1===n.paths.length)}
    {nav('Вверх',<ArrowUp size={18}/>,n.up,n.path.split('\\').length<=4)}
    {nav('Обновить',<RefreshCw size={16}/>,()=>n.reload())}
    <div data-address-field className={'ml-1.5 mr-2 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md pl-3 pr-0.5 '+T.field+' '+T.fieldBorder}>
      <FileIcon kind="folder" size={16}/>
      <input ref={n.address} aria-label="Адрес" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 bg-transparent outline-none"
        value={draft} onChange={e=>setDraft(e.target.value)} onFocus={e=>e.target.select()}
        onBlur={()=>setDraft(n.path)}
        onKeyDown={e=>{
          if(e.key==='Escape'){setDraft(n.path);e.currentTarget.blur()}
          if(e.key==='Enter'){e.preventDefault();submit()}
        }}/>
      <button type="button" title={edited?'Перейти':pin.label} aria-label={edited?'Перейти':pin.label}
        aria-pressed={edited?undefined:n.pinned} disabled={!edited&&(n.saving||(!n.pinned&&(n.busy||!!n.error)))}
        onMouseDown={e=>e.preventDefault()} onClick={()=>edited?submit():pin.onClick?.()}
        className={button+' h-7 w-8 '+(n.pinned&&!edited?'text-sky-700 dark:text-sky-300':'')}>
        {edited?<ArrowRightCircle size={16}/>:<Pin size={15} fill={n.pinned?'currentColor':'none'}/>}
      </button>
    </div>
    <div className={'flex h-8 w-[295px] min-w-[125px] items-center rounded-md px-3 '+T.field+' '+T.fieldBorder}>
      <input aria-label="Поиск в папке" placeholder={'Поиск в: '+n.path.split('\\').pop()} className="min-w-0 flex-1 bg-transparent outline-none" value={n.filter} onChange={e=>n.setFilter(e.target.value)}/>
      <Search size={15} className={T.muted}/>
    </div>
  </div>
}
export function NetworkList({net:n}:{net:Model}){
  const menu=useFolderMenu();
  const [selected,select]=React.useState('');
  React.useEffect(()=>select(''),[n.path]);
  return <main className={'min-w-0 flex-1 overflow-auto px-3 pb-2 text-[13px] '+T.pane}
    onContextMenu={e=>menu.show(e,[{label:'Обновить',icon:<RefreshCw/>,onClick:()=>n.reload()},
      ...(!n.error&&!n.busy?[pinAction(n,n.path)]:[]),copyAction(n.path)])}>
    {menu.element}
    <div className={'sticky top-0 z-[1] mb-1 flex h-8 items-center border-b text-xs '+T.field+' '+T.line+' '+T.muted}>
      <span className="flex-1 pl-3">Имя</span><span className={'w-32 border-l pl-3 '+T.line}>Тип</span>
    </div>
    {n.busy?'Загрузка…':n.error?<div role="alert" className="p-3">{n.error} {n.denied&&n.admin&&<button type="button" className="mr-2 underline" disabled={n.saving} onClick={()=>void n.allow(n.path)}>Разрешить {shareOf(n.path)}</button>}<button className="underline" onClick={()=>n.reload()}>Повторить</button></div>:
      !n.entries.length?(n.filter?'Совпадений нет':'Папка пуста'):n.entries.map(e=>{
        const path=n.path+'\\'+e.name;
        const open=()=>e.dir?n.open(path):void n.download(e.name);
        return <button type="button" key={e.name} title={e.name}
          className={'flex h-8 w-full items-center gap-2 rounded pl-3 text-left '+(selected===e.name?'bg-sky-100 dark:bg-sky-900/60':T.paneHover)}
          onContextMenu={ev=>{
            select(e.name);
            menu.show(ev,[{label:e.dir?'Открыть':'Скачать',icon:e.dir?<Folder/>:<Download/>,onClick:open},
              ...(e.dir?[pinAction(n,path)]:[]),copyAction(path)]);
          }} onClick={open}>
          {e.dir?<FileIcon kind="folder" size={16}/>:<FileBadge file={e.name} size={16}/>}
          <span className="flex-1 truncate">{e.name}</span>
          <span className={'flex w-32 shrink-0 items-center justify-between pl-3 pr-2 text-xs '+T.muted}>
            {e.dir?'Папка':e.name.includes('.')?e.name.split('.').pop()?.toUpperCase():'Файл'}{!e.dir&&<Download size={13}/>}
          </span>
        </button>
      })}
  </main>
}