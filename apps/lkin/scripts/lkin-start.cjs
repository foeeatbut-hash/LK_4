// npm start. Только локальный запуск Windows может управлять своим профилем.
const fs = require('node:fs');
const path = require('node:path');
const { fork, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const base = process.env;
const enabled = process.platform === 'win32' && base.LKIN_DB === 'sqlite'
  && base.FLUX_LISTEN_HOST === '127.0.0.1' && !!base.LKIN_DATA_DIR;
const file = path.join(base.LKIN_DATA_DIR || '.', 'connection.dpapi');
const port = Number(base.LKIN_PORT || base.PORT || 3000);
// Запуск без сборки (local/lk.ps1): сервер исполняется из исходников рабочей копии, страницы отдаёт Vite.
const home = process.cwd();
const live = base.LKIN_LIVE === '1';
function protect(input, decrypt) {
  const op = decrypt ? 'Unprotect' : 'Protect';
  const script = 'Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";' +
    '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
    '$v=[Security.Cryptography.ProtectedData]::' + op + '($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
    '[Console]::Write([Convert]::ToBase64String($v))';
  const r = spawnSync(path.join(base.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],
    { windowsHide:true, input:Buffer.from(input).toString('base64'), timeout:12000 });
  if (r.status !== 0 || !r.stdout?.length) throw Error('Не удалось обработать профиль Windows');
  return Buffer.from(r.stdout.toString().trim(),'base64');
}
function save(url) {
  if (!url) { fs.rmSync(file,{force:true}); return; }
  const next = file + '.' + randomUUID();
  try {
    fs.writeFileSync(next,protect(url,false),{flag:'wx'});
    fs.renameSync(next,file);
  } finally { fs.rmSync(next,{force:true}); }
}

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

function start(url, previous, trial = false, remember = false) {
  const env = { ...base };
  const token = randomUUID();
  if (enabled) {
    env.LKIN_CAN_SAVE = canSave ? "1" : "0";
    env.LKIN_SETTINGS_ID = token; if(trial)delete env.LKIN_DB_RECOVERY;
    if (url) {
      env.LKIN_DB='mysql'; env.DATABASE_URL=url; env.LKIN_TEST_PROFILES='0';
    } else delete env.DATABASE_URL;
  }
  // Здесь собирают версии для сотрудников (server/release): папка для частей и ключа обновлений
  if (enabled) env.LKIN_RELEASES_DIR = path.join(cache, 'releases');
  // DISABLE_HMR: перенос файлов не меняет открытую страницу, новый код виден только после перезапуска
  if (live) env.DISABLE_HMR = 'true';
  const child = fork(path.join(activeDir,live?'server.ts':'dist/server.cjs'),[],
    {cwd:activeDir,env,execArgv:live?['--import','tsx']:[],stdio:['inherit','inherit','inherit','ipc']});
  currentChild=child;
  let updating=false;
  let switching = false, next, probing = false, persist = false;
  const deadline = Date.now()+120000;
  let timer;
  if (enabled && (trial || url || applying)) {
    timer = setInterval(async()=>{
      if (probing || switching) return;
      if (Date.now()>deadline) { child.kill(); return; }
      probing=true;
      try {
        const response=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(2500)});
        const data=await response.json();
        if (data.instance!==token || child.exitCode!==null || child.signalCode) return;
        if (!response.ok || !data.ok || data.dialect!==(url?'mysql':'sqlite')) {child.kill();return;}
        if(trial && remember!==null) {try {save(remember ? url : "")} catch {child.kill();return;}}
        if(applying){applying=null;candidate=null;publish('idle')}
        clearInterval(timer); trial=false; timer=null;
      } catch { /* загрузка ещё продолжается */ } finally { probing=false; }
    },600);
  }
  child.on('error',err=>console.error('LKIN',err.code));
  child.on('message',async msg=>{
    if(enabled && msg?.type==='lk-update'){
      if(msg.action==='status'){publish(buildState);return}
      if(switching||timer||updating)return;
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
    if(updating)return;
    if (!enabled || switching || timer || msg?.type!=='lk-db-change') return;
    if (msg.url!=='' && !/^mysql:\/\//.test(msg.url)) return;
    switching=true;next=msg.url;persist=msg.temporary===true ? null : !!msg.remember;
    setTimeout(()=>child.kill(),400);
  });
  child.once('exit',code=>{
    clearInterval(timer);
    if(updating && applying?.live){
      const id=applying.live;
      // Не получилось — всё равно поднимаем LKIN, иначе повторить обновление будет негде
      void runUpdater('LiveClaim',id).then(ok=>{
        candidate=null;applying=ok?{old:home,slot:'base'}:null;
        if(!ok)publish('error');
        start(url,'');
      });
    }
    else if(updating && applying)start(url,'');
    else if(applying){
      activeDir=applying.old;rollbackFlag(applying.slot);applying=null;candidate=null;
      publish('error');start(url,'');
    }
    else if (switching) start(next,url,true,persist);
    else if (trial) {base.LKIN_DB_RECOVERY='1'; start(previous,'');}
    else if (timer && url) {
      console.error('Сохранённая база недоступна. Настройки подключения доступны в локальном режиме.');
      base.LKIN_DB_RECOVERY='1'; start('','');
    } else if (typeof code==='number' && code!==0 && crashRestartAllowed()) {
      // S18: сервер упал сам (непойманная ошибка) — поднимаем снова с паузой,
      // но не бесконечно: больше 5 падений за 10 минут — значит, дело не в случайности
      console.error(`LKIN завершился с кодом ${code}, перезапуск через 3 с`);
      setTimeout(()=>start(url,''),3000);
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
let canSave=false; if(enabled){ try {canSave=protect(protect('test',false),true).toString()==='test'} catch {} }
let url='';
if(enabled && fs.existsSync(file)){
  try {url=protect(fs.readFileSync(file),true).toString('utf8')}
  catch {base.LKIN_DB_RECOVERY='1';console.error('Не удалось расшифровать подключение. Запущен локальный профиль.')}
}
start(url,'');