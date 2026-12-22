/**
 * Настройки Проводника, общие для всех: шаблон папки проекта и предел загрузки.
 *
 * Читать их может любой вошедший (окно показывает предел в сообщении об
 * отказе), менять — только администратор. Шаблон действует на проекты,
 * создаваемые после правки; у уже созданных папки не трогаются: переименованная
 * или удалённая человеком папка не должна воскресать от чужой правки шаблона.
 */
import type { Express, Request, Response } from 'express';
import { getPrisma, upsertSetting } from '../context.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { DEFAULT_FOLDER_TEMPLATE } from '../explorerNames.js';
import { TRASH_DAYS, getFolderTemplate, getUploadLimit, setFolderTemplate, setUploadLimit } from '../projectFolders.js';

export function registerExplorerSettingsRoutes(app: Express): void {
  registerNetworkFolders(app);
  app.get('/api/explorer/settings', async (req: Request, res: Response) => {
    if (!(req as any).authUser?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    const db = getPrisma();
    // Адреса сетевых папок видит только администратор: остальным они ни к чему
    const admin = isPrivilegedUser((req as any).authUser);
    res.json({ template: await getFolderTemplate(db), defaultTemplate: DEFAULT_FOLDER_TEMPLATE, uploadMaxBytes: await getUploadLimit(db), trashDays: TRASH_DAYS, ...(admin ? { networkRoots: await savedRoots() } : {}) });
  });

  app.put('/api/explorer/settings', async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    if (!isPrivilegedUser(user)) return res.status(403).json({ error: 'Шаблон папок и предел загрузки меняет администратор.' });
    const db = getPrisma();
    if (req.body?.template !== undefined) {
      const { error } = await setFolderTemplate(db, req.body.template);
      if (error) return res.status(400).json({ error });
    }
    if (req.body?.uploadMaxBytes !== undefined) {
      const error = await setUploadLimit(db, Number(req.body.uploadMaxBytes));
      if (error) return res.status(400).json({ error });
    }
    if (req.body?.networkRoots !== undefined) {
      const error = networkRootProblem(req.body.networkRoots);
      if (error) return res.status(400).json({ error });
      const list = [...new Set((req.body.networkRoots as string[]).map((x) => x.trim().replace(/\\+$/, '')))];
      await upsertSetting(NETWORK_ROOTS_KEY, null, JSON.stringify(list));
    }
    res.json({ template: await getFolderTemplate(db), uploadMaxBytes: await getUploadLimit(db), trashDays: TRASH_DAYS, networkRoots: await savedRoots() });
  });
}



import { promises as disk } from 'node:fs';
import { win32 as win } from 'node:path';
import { listenHost } from '../security.js';

const folderKey = 'explorer_network_folders_v1';
/** Отказ «адрес не разрешён»: администратору окно предлагает разрешить его тут же */
const NOT_ALLOWED = 'share-not-allowed';
/**
 * Разрешённые сетевые папки (S25). Наших адресов в коде больше нет: по умолчанию
 * список пуст, а адреса задаёт администратор в настройках Проводника
 * (PUT /api/explorer/settings, поле networkRoots) или переменная окружения
 * LKIN_NETWORK_ROOTS (через «;»). Действуют оба списка вместе.
 */
export const NETWORK_ROOTS_KEY = 'explorer_network_roots';
const normRoot = (s: string) => s.trim().replace(/\\+$/, '').toLowerCase();
export function networkRootProblem(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length > 20) return 'Укажите не больше 20 сетевых папок.';
  for (const item of raw) {
    const s = typeof item === 'string' ? item.trim().replace(/\\+$/, '') : '';
    const parts = s.startsWith('\\\\') ? s.slice(2).split('\\') : [];
    if (parts.length < 2 || s.length > 1024 || !parts.every(validPart)) return `Адрес «${String(item)}» не похож на сетевую папку вида \\\\сервер\\папка.`;
  }
  return '';
}
async function savedRoots(): Promise<string[]> {
  const row = await getPrisma().appSetting.findFirst({ where: { key: NETWORK_ROOTS_KEY, userId: null } });
  try { const list = JSON.parse(row?.value || '[]'); return Array.isArray(list) ? list.filter((x: unknown) => typeof x === 'string') : []; } catch { return []; }
}
export async function allowedShares(): Promise<string[]> {
  const fromEnv = String(process.env.LKIN_NETWORK_ROOTS || '').split(';');
  return [...new Set([...fromEnv, ...(await savedRoots())].map(normRoot).filter(Boolean))];
}
function validPart(s:string) {
  return !!s && s.length<=255 && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(s)
    && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s);
}
function allowedRoot(s:string, shares:string[]) {
  if(!s.startsWith('\\\\') || s.length>1024 || !s.slice(2).split('\\').every(validPart))return false;
  const p=s.toLowerCase();
  return shares.some(root=>p===root || p.startsWith(root+'\\'));
}
async function resolveFolder(root:string, parts:string[], shares:string[]) {
  const base=shares.find(r=>root.toLowerCase()===r || root.toLowerCase().startsWith(r+'\\'));
  if(!base)throw Error('path');
  let full=base;
  for(const name of [...root.slice(base.length).split('\\').filter(Boolean),...parts]){
    full=win.join(full,name);
    if((await disk.lstat(full)).isSymbolicLink())throw Error('link');
  }
  const real=win.normalize(await disk.realpath(full)).replace(/\\+$/,'').toLowerCase();
  if(real!==base && !real.startsWith(base+'\\'))throw Error('path');
  return full;
}
function registerNetworkFolders(app:Express) {
  app.post('/api/explorer/network',async(req:Request,res:Response)=>{
    res.set('Cache-Control','no-store');
    const id=(req as any).authUser?.id;
    if(!id)return res.sendStatus(401);
    if(process.platform!=='win32' || !['127.0.0.1','::1'].includes(listenHost()) ||
        !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'') ||
        !['localhost','127.0.0.1'].some(h=>req.headers.host===h+':'+req.socket.localPort) ||
        req.headers.origin!=='http://'+req.headers.host || !req.is('application/json'))
      return res.status(403).json({error:'Сетевые папки доступны при локальном запуске LKIN в Windows.'});
    const {action,path,parts=[]}=req.body||{};
    try {
      const shares=await allowedShares();
      const record=await getPrisma().appSetting.findFirst({where:{userId:id,key:folderKey}});
      const saved=JSON.parse(record?.value||'[]');
      const folders:string[]=Array.isArray(saved)?saved.filter(s=>typeof s==='string').slice(0,50):[];
      if(action==='roots')return res.json({folders});
      if(typeof path!=='string')return res.sendStatus(400);
      const root=path.trim().replace(/\\+$/,'');
      const index=folders.findIndex(p=>p.toLowerCase()===root.toLowerCase());
      if(action==='remove'){
        if(index>=0){folders.splice(index,1);await upsertSetting(folderKey,id,JSON.stringify(folders));}
        return res.json({folders});
      }
      if(!shares.length)return res.status(400).json({code:NOT_ALLOWED,error:'Сетевые папки не настроены: администратор ещё не разрешил ни одного адреса.'});
      if(!allowedRoot(root,shares))return res.status(400).json({code:NOT_ALLOWED,error:'Укажите путь внутри разрешённой папки — '+shares.join(', ')});
      if(action==='add'){
        if(index<0){
          if(folders.length>=50)return res.status(400).json({error:'Можно сохранить до 50 папок.'});
          folders.push(root);await upsertSetting(folderKey,id,JSON.stringify(folders));
        }
        return res.json({folders,root:index<0?root:folders[index]});
      }
      if(!Array.isArray(parts) || parts.length>80 || !parts.every(s=>typeof s==='string'&&validPart(s)) ||
         !['list','download'].includes(action))return res.sendStatus(400);
      const target=await resolveFolder(root,parts,shares);
      if(action==='download'){
        if(!parts.length || !(await disk.stat(target)).isFile())return res.sendStatus(404);
        res.set('X-Content-Type-Options','nosniff');
        res.type('application/octet-stream');
        return res.download(target,parts[parts.length-1],{dotfiles:'deny'},err=>{
          if(err && !res.headersSent)res.status(404).json({error:'Файл недоступен.'});
          else if(err)res.destroy();
        });
      }
      const entries=(await disk.readdir(target,{withFileTypes:true})).filter(e=>
        validPart(e.name) && !e.isSymbolicLink() && (e.isFile()||e.isDirectory()))
        .map(e=>({name:e.name,dir:e.isDirectory()}));
      return res.json({entries});
    } catch(e:any){
      return res.status(400).json({error:['EACCES','EPERM'].includes(e.code)?'Windows отказала в доступе. Проверьте права на папку.':
        ['add','remove','roots'].includes(action)?'Не удалось прочитать или сохранить список папок.':
        'Путь недоступен. Проверьте адрес, сеть и права Windows.'});
    }
  });
}