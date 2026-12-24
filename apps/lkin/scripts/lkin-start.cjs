// npm start. Только локальный запуск Windows может управлять своим профилем.
const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const base = process.env;
// Программа работает на MySQL. Адрес базы вводят в окне входа, хранит и меняет его сам
// сервер (server/dbAddress.ts), перезапуск для этого не нужен. Другой движок — явно, LKIN_DB
if (!base.LKIN_DB && !base.DATABASE_URL && !base.LKIN_DATABASE_URL) base.LKIN_DB = 'mysql';
// Обновлением программы управляет только локальный запуск в Windows
const enabled = process.platform === 'win32' && base.FLUX_LISTEN_HOST === '127.0.0.1' && !!base.LKIN_DATA_DIR;
const port = Number(base.LKIN_PORT || base.PORT || 3000);
// Запуск без сборки (local/lk.ps1): сервер исполняется из исходников рабочей копии, страницы отдаёт Vite.
const home = process.cwd();
const live = base.LKIN_LIVE === '1';
const {spawn}=require('node:child_process');
const cache=path.resolve(base.LK_LOCAL_ROOT||'C:\\LK_Cache');
const slots=path.join(cache,'updates-lkin');
const flag=path.join(slots,'active.txt');
let revision=0, scheduled, watcher, currentChild, applying, candidate;
let buildState='idle', activeDir=process.cwd(), source='';
function publish(state){
  buildState=state;
  if(currentChild?.connected)currentChild.send({type:'lk-update-state',state,id:candidate?.id||''},()=>{});
}
function runUpdater(mode,id=''){
  return new Promise(resolve=>{
    const env={...base,LK_LOCAL_ROOT:cache};
    delete env.DATABASE_URL;
    // Откуда брать новый код: сам скрипт запускается из установленной копии (ниже)
    env.LK_UPDATE_SOURCE=source;
    // S22: скрипт обновления берётся из установленной копии, а не из папки исходников,
    // куда может писать кто угодно с доступом к общей папке; копии нет (первая установка) —
    // из исходников, как раньше
    const installed=path.resolve(activeDir,'..','..','local','Update-LKIN.ps1');
    const script=fs.existsSync(installed)?installed:path.join(source,'local','Update-LKIN.ps1');
    const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,mode];
    if(id)args.push(id);
    const p=spawn(path.join(base.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),args,
      {env,windowsHide:true,stdio:['ignore','inherit','inherit']});
    p.once('error',()=>resolve(false));p.once('exit',code=>resolve(code===0));
  });
}
function queueBuild(){
  clearTimeout(scheduled);
  scheduled=setTimeout(()=>void prepare(),60000);scheduled.unref();
}
// Без сборки «код изменён» решает сравнение с рабочей копией, а не само событие: Windows присылает
// события с опозданием и при простом чтении файла, и готовое обновление сбрасывалось бы зря.
// Правило то же, что у переноса файлов (robocopy /FFT): размер и время до двух секунд.
const touched=new Set();
function sameAsRunning(name){
  const stat=file=>{try{return fs.statSync(file)}catch{return null}};
  const a=stat(path.join(source,name)),b=stat(path.join(home,'..','..',name));
  if(!a||!b)return !a&&!b;
  return a.size===b.size&&Math.abs(a.mtimeMs-b.mtimeMs)<=2000;
}
async function prepare(){
  if(!source)return publish('error');
  if(['building','switching'].includes(buildState)){queueBuild();return;}
  clearTimeout(scheduled);
  const before=revision;candidate=null;touched.clear();publish('building');
  try {
    if(!await runUpdater(live?'Live':'Stage'))throw Error();
    if(live?[...touched].some(name=>!sameAsRunning(name)):before!==revision){publish('changed');return;}
    const info=JSON.parse(fs.readFileSync(path.join(slots,'ready.json'),'utf8').replace(/^\uFEFF/,''));
    if(!/^[a-f0-9-]{36}$/i.test(info.id)||!(live?info.live===true:['A','B'].includes(info.slot)))throw Error();
    candidate=info;publish('ready');
  }catch{publish('error')}
}
function monitor(){
  if(!enabled)return;
  try{
    source=fs.readFileSync(path.join(cache,'state','last-source.txt'),'utf8').replace(/^\uFEFF/,'').trim();
    if(!path.isAbsolute(source)){source='';return;}
    watcher=fs.watch(source,{recursive:true,persistent:false},(_,name)=>{
      if(!name||! /^(apps[\\/](?:lkin|lkout)|packages|local)[\\/]/i.test(name)||
        /(^|[\\/])(node_modules|dist|data|prisma-clients|\.git|\.tmp\.driveupload|\.tmp\.drivedownload)[\\/]/i.test(name)||
        !/\.(tsx?|jsx?|css|json|prisma|html|svg|cjs|mjs|ps1)$/i.test(name))return;
      if(live){
        if(buildState==='building')touched.add(name);
        else if(sameAsRunning(name))return;
      }
      revision++;
      // S22: изменение исходников только отмечается («код изменён»); сборку запускает
      // человек кнопкой в окне (действие prepare), а не сама программа через 60 с
      if(!['building','switching'].includes(buildState)){candidate=null;publish('changed')}
    });
    watcher.on('error',()=>{if(buildState==='idle')publish('manual')});
  }catch{buildState='manual'}
}
function rollbackFlag(old){
  try{fs.writeFileSync(flag,old,'ascii')}catch{console.error('Не удалось восстановить указатель сборки')}
}
monitor();

function start() {
  const env = { ...base };
  const token = randomUUID();
  if (enabled) {
    env.LKIN_SETTINGS_ID = token;
  }
  // Здесь собирают версии для сотрудников (server/release): папка для частей и ключа обновлений
  if (enabled) env.LKIN_RELEASES_DIR = path.join(cache, 'releases');
  // DISABLE_HMR: перенос файлов не меняет открытую страницу, новый код виден только после перезапуска
  if (live) env.DISABLE_HMR = 'true';
  const child = fork(path.join(activeDir,live?'server.ts':'dist/server.cjs'),[],
    {cwd:activeDir,env,execArgv:live?['--import','tsx']:[],stdio:['inherit','inherit','inherit','ipc']});
  currentChild=child;
  let updating=false;
  let probing = false;
  const deadline = Date.now()+120000;
  let timer;
  if (enabled && applying) {
    timer = setInterval(async()=>{
      if (probing) return;
      if (Date.now()>deadline) { child.kill(); return; }
      probing=true;
      try {
        const response=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(2500)});
        const data=await response.json();
        if (data.instance!==token || child.exitCode!==null || child.signalCode) return;
        // Новая версия поднялась. Связь с базой сюда не входит: её отсутствие — не поломка версии
        if (!response.ok) {child.kill();return;}
        if(applying){applying=null;candidate=null;publish('idle')}
        clearInterval(timer); timer=null;
      } catch { /* загрузка ещё продолжается */ } finally { probing=false; }
    },600);
  }
  child.on('error',err=>console.error('LKIN',err.code));
  child.on('message',async msg=>{
    if(enabled && msg?.type==='lk-update'){
      if(msg.action==='status'){publish(buildState);return}
      if(timer||updating)return;
      if(msg.action==='prepare'&&!['building','switching'].includes(buildState)){void prepare();return}
      if(msg.action==='apply'&&buildState==='ready'&&candidate&&candidate.id===msg.id){
        updating=true;publish('switching');
        const info=candidate;
        // Без сборки порядок другой: файлы на месте, остальное — когда LKIN остановлен (выход ниже)
        if(live){applying={live:info.id};child.kill();return}
        if(!await runUpdater('Claim',info.id)){updating=false;candidate=null;publish('error');return}
        applying={old:activeDir,slot:info.previous};
        activeDir=path.join(slots,info.slot,'run','apps','lkin');
        child.kill();
      }
      return;
    }
  });
  child.once('exit',code=>{
    clearInterval(timer);
    if(updating && applying?.live){
      const id=applying.live;
      // Не получилось — всё равно поднимаем LKIN, иначе повторить обновление будет негде
      void runUpdater('LiveClaim',id).then(ok=>{
        candidate=null;applying=ok?{old:home,slot:'base'}:null;
        if(!ok)publish('error');
        start();
      });
    }
    else if(updating && applying)start();
    else if(applying){
      activeDir=applying.old;rollbackFlag(applying.slot);applying=null;candidate=null;
      publish('error');start();
    }
    else if (typeof code==='number' && code!==0 && crashRestartAllowed()) {
      // S18: сервер упал сам (непойманная ошибка) — поднимаем снова с паузой,
      // но не бесконечно: больше 5 падений за 10 минут — значит, дело не в случайности
      console.error(`LKIN завершился с кодом ${code}, перезапуск через 3 с`);
      setTimeout(()=>start(),3000);
    } else process.exitCode=code??1;
  });
}
const crashTimes=[];
function crashRestartAllowed(){
  const now=Date.now();
  while(crashTimes.length && now-crashTimes[0]>10*60*1000) crashTimes.shift();
  if(crashTimes.length>=5) return false;
  crashTimes.push(now); return true;
}
start();
