import type { Express } from 'express';
import { mariaDatabaseOptions } from '../../shared/companyDatabase.js';
import { getDialect } from '../ddl.js';


export function registerConnection(app: Express, current: () => string) {
  const active = () => !!process.env.LKIN_SETTINGS_ID && !!process.send;
  let busy = false;
  let update={state:'idle',id:''};
  if(active()){
    process.on('message',(m:any)=>{
      if(m?.type==='lk-update-state')update={state:m.state,id:m.id};
    });
    process.send?.({type:'lk-update',action:'status'});
  }
  // Портабл собирать нечего: он обновляется готовыми версиями (routes/releases.ts)
  app.post('/api/local/update',(req,res)=>{
    const host=req.headers.host;
    if(!active() || process.env.LKIN_PORTABLE==='1' || !process.connected || !(req as any).authUser?.id ||
       !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'') ||
       !['127.0.0.1','localhost'].some(h=>host===h+':'+req.socket.localPort) ||
       req.headers.origin!=='http://'+host || !req.is('application/json'))return res.sendStatus(403);
    const {action,id,instance}=req.body||{};
    const session=process.env.LKIN_SETTINGS_ID;
    res.set('Cache-Control','no-store');
    if(action==='status')return res.json({...update,instance:session});
    if(busy||instance!==session||!['prepare','apply'].includes(action)||
       ['building','switching'].includes(update.state)||
       (action==='apply'&&(!id||id!==update.id||update.state!=='ready')))return res.sendStatus(409);
    res.once('finish',()=>process.send?.({type:'lk-update',action,id}));
    res.json({ok:true});
  });

  app.get('/api/db/profile', (req,res) => {
    const uri = getDialect()==='mysql' ? new URL(current()) : null;
    res.set('Cache-Control','no-store').json({
      enabled: active(),canSave:process.env.LKIN_CAN_SAVE==="1", instance:process.env.LKIN_SETTINGS_ID, dialect:getDialect(),
      recovery:process.env.LKIN_DB_RECOVERY==='1',
      host:uri?.hostname, port:uri?.port || '3306', user:uri && decodeURIComponent(uri.username),
      database:uri && decodeURIComponent(uri.pathname.slice(1)), tls:uri?.searchParams.get('ssl')==='true',
    });
  });
  app.post(['/api/db/connection','/api/login/database'], async (req,res) => {
    const addr=req.socket.remoteAddress;
    const origin=req.headers.origin || '';
    if (!active() || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(addr||'') ||
        !['localhost','127.0.0.1'].some(host=>origin==='http://'+host+':'+req.socket.localPort) ||
        origin!=='http://'+req.headers.host || req.headers['x-lkin-settings']!==process.env.LKIN_SETTINGS_ID ||
        !req.is('application/json')) { res.status(403).json({error:'Переключение доступно на локальном рабочем месте.'});return; }
    if(busy){res.status(409).json({error:'Уже идёт проверка или перезапуск.'});return;}
    const login=req.path.toLowerCase().replace(/\/+$/, '')==='/api/login/database';
    let b=req.body||{};
    if(login){
      if(req.headers['sec-fetch-site']!=='same-origin' || typeof b.uri!=='string' || b.uri.length>4096){
        res.sendStatus(403);return;
      }
      try {
        const opts=mariaDatabaseOptions(b.uri.trim());
        b={host:opts.host,port:opts.port,user:opts.user,password:opts.password,database:opts.database,
          tls:!!opts.ssl,mode:'mysql',action:'apply',acceptPlain:true,remember:false};
      }catch{res.status(400).json({error:'Проверьте строку подключения MySQL.'});return;}
    }
    if(!['mysql','sqlite'].includes(b.mode)||!['test','apply'].includes(b.action)){res.sendStatus(400);return;}
    busy=true;
    let handed=false;
    let conn:any;
    let url='';
    try {
      if(b.mode==='mysql'){
        const host=String(b.host||'').trim(), port=Number(b.port);
        const user=String(b.user||'').trim(), database=String(b.database||'').trim();
        if(!/^[a-zA-Z0-9.-]{1,253}$/.test(host)||!Number.isInteger(port)||port<1||port>65535||
          !user||!database||typeof b.password!=='string'||!b.password) throw Error('fields');
        url='mysql://'+encodeURIComponent(user)+':'+encodeURIComponent(b.password)+'@'+host+':'+port+'/'+encodeURIComponent(database)+(b.tls===true?'?ssl=true':'');
        const options=mariaDatabaseOptions(url);
        const driver=require('mariadb');
        conn=await driver.createConnection({...options,socketTimeout:10000});
        await conn.query('START TRANSACTION READ ONLY');
        for(const sql of [
          'SELECT id, password, role FROM User LIMIT 0','SELECT id, origin, externalId FROM Project LIMIT 0',
          'SELECT id, internal, topicId FROM ChatMessage LIMIT 0','SELECT id FROM ChatTopic LIMIT 0',
          'SELECT id FROM TagHistory LIMIT 0','SELECT id FROM EquipmentSystem LIMIT 0'
        ])await conn.query(sql);
        const owners=await conn.query("SELECT 1 FROM User WHERE role='OWNER' AND isActive=1 LIMIT 1");
        if(!owners.length)throw Error('owner');
        await conn.rollback();
        await conn.end();conn=null;
      }
      if(b.action==='test'){
        res.json({ok:true,message:'Подключение выполнено. Основные таблицы и учётная запись владельца доступны.'});return;
      }
      if(b.mode==='mysql' && b.tls!==true && b.acceptPlain!==true){res.status(400).json({error:'Подтвердите работу без TLS.'});return;}
      if(!process.connected)throw Error('ipc');
      const send=()=>{
        process.send?.({type:'lk-db-change',url,temporary:login,remember:b.remember===true && process.env.LKIN_CAN_SAVE==='1'},(err:Error|null)=>{if(err)busy=false;});
      };
      res.once('finish',send);
      res.once('close',()=>{if(!res.writableFinished)busy=false;});
      handed=true;
      res.json({ok:true,restarting:true});
    } catch(err:any) {
      const message=err.message==='owner'?'Нет активного владельца LKIN. Проверьте базу.':
        err.message==='fields'?'Заполните адрес, порт, базу, пользователя и пароль.':
        err.code==='ER_ACCESS_DENIED_ERROR'?'Сервер отклонил логин или пароль.':
        ['ER_NO_SUCH_TABLE','ER_BAD_FIELD_ERROR'].includes(err.code)?'Структура базы не соответствует LKIN.':
        'Нет подключения. Проверьте адрес, права, TLS и доступность базы.';
      res.status(400).json({error:message});
    } finally { if(conn)await conn.end().catch(()=>{});if(!handed)busy=false; }
  });
}