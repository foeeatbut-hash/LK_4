import type { Express, Request, Response } from 'express';
import { companyDatabaseUri } from '../../shared/companyDatabase.js';
import { isLoopbackAddress } from '../accessPolicy.js';
import { getPrisma } from '../context.js';
import { getDialect } from '../ddl.js';
import { dbFailure } from '../dbError.js';
import type { MysqlRuntime } from '../mysqlStartup.js';
import { SCHEMA_VERSION } from '../schemaVersion.js';

export function registerConnection(app: Express, current: () => string, runtime: MysqlRuntime | null) {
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

  /**
   * Смена базы — только из окна на этом же компьютере: адрес с паролем не должен
   * ехать по сети, а чужая страница в браузере не должна уметь его подменить.
   */
  const fromThisComputer = (req: Request): boolean => {
    const origin = String(req.headers.origin || '');
    return isLoopbackAddress(String(req.socket.remoteAddress || ''))
      && ['localhost', '127.0.0.1'].some((host) => origin === `http://${host}:${req.socket.localPort}`)
      && origin === `http://${req.headers.host}`
      && req.headers['x-lkin-settings'] === runtime?.instance && !!req.is('application/json');
  };
  const refuse = (res: Response, error: any) => {
    const failure = error?.code && error?.message ? error : dbFailure('DB_UNAVAILABLE', 'Подключиться к базе не удалось.');
    // 503 окно приняло бы за потерю связи с уже выбранной базой: отказ по новому адресу — 400
    res.status(400).json({ error: failure.message, code: failure.code });
  };

  app.get('/api/db/profile', (_req, res) => {
    let uri: URL | null = null;
    try { uri = getDialect() === 'mysql' ? new URL(current()) : null; } catch { /* адреса ещё нет */ }
    res.set('Cache-Control', 'no-store').json({
      enabled: !!runtime && !runtime.managed, instance: runtime?.instance, dialect: getDialect(),
      status: runtime?.status() || null,
      host: uri?.hostname, port: uri?.port || '3306', user: uri && decodeURIComponent(uri.username),
      database: uri && decodeURIComponent(uri.pathname.slice(1)), ssl: uri?.searchParams.get('ssl') || 'false',
    });
  });

  // Структура базы: дополнить ещё раз после того, как администратор базы дал права
  app.get('/api/db/state', (_req, res) => {
    const schema = runtime?.schema();
    res.set('Cache-Control', 'no-store').json({
      ...(runtime?.status() || { state: 'ready', code: null, message: '', target: '' }),
      dialect: getDialect(), schemaVersion: schema?.version ?? null, programSchemaVersion: SCHEMA_VERSION,
      canUpgradeSchema: schema?.canUpgrade ?? true, warnings: schema?.warnings || [],
    });
  });

  app.post(['/api/db/connection', '/api/login/database'], async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!runtime || !fromThisComputer(req)) return res.status(403).json({ error: 'Базу можно выбрать только на самом компьютере, где запущена программа.' });
    if (runtime.managed) return res.status(409).json({ error: 'Адрес базы задан в настройках сервера и меняется там.' });
    const { uri, action = 'apply', remember = true } = req.body || {};
    const url = typeof uri === 'string' && uri.length <= 4096 ? companyDatabaseUri(uri.trim()) : null;
    if (!url) return res.status(400).json({ error: 'Проверьте адрес. Он выглядит так: mysql://пользователь:пароль@сервер:3306/база', code: 'DB_ADDRESS' });
    if (!['test', 'apply'].includes(action)) return res.sendStatus(400);
    if (busy) return res.status(409).json({ error: 'Подключение уже выполняется.' });
    busy = true;
    try {
      if (action === 'test') {
        const found = await runtime.test(url);
        return res.json({ ok: true, empty: found.empty, message: found.empty ? 'Подключение есть. База пустая: программа сама создаст в ней таблицы.' : 'Подключение есть.' });
      }
      const { saved } = await runtime.connect(url, remember !== false);
      const needsSetup = (await getPrisma().user.count({ where: { role: 'OWNER' } })) === 0;
      return res.json({ ok: true, needsSetup, saved, target: runtime.status().target });
    } catch (error) { return refuse(res, error); }
    finally { busy = false; }
  });
}
