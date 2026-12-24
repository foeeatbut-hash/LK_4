/**
 * Из чего состоит версия у сотрудника.
 *
 * Сборка не попадает в базу целиком: она режется на части по тому, как часто они меняются.
 * Свой код — единицы мегабайт и меняется каждый раз; зависимости, редакторы Офиса и
 * каталоги — сотни мегабайт и меняются редко. Обычное обновление поэтому весит как код.
 *
 * Сервер читает с диска новую папку — её нужно назвать здесь, иначе у сотрудника её не будет.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ReleaseError, type LayerName } from './types.js';
import type { PackSource } from './pack.js';

export interface LayerPlan { name: LayerName; files: PackSource[]; mounts: string[]; links: [string, string][] }

/** Папки страниц, которые меняются редко: лежат в dist, но едут отдельной частью */
const MEDIA = ['dist/catalog-documents', 'dist/ocr', 'dist/dict'];
const OFFICE = ['dist/genoffice', 'genoffice-server'];
/** Свой код и то, что сервер читает рядом с собой */
const APP = ['package.json', 'prisma', 'scripts/lkin-portable.cjs'];

/**
 * Пакеты, которые npm считает рабочими, а серверу не нужны: средства сборки и то, что уже
 * внутри собранных страниц. Без них зависимости втрое легче. Ошибка в списке видна до
 * выкладки: собранная версия обязана запуститься (publish.ts, пробный запуск).
 */
const SKIP = /^(prisma|typescript|lucide-react|react-dom|motion|framer-motion|elkjs|effect|@electric-sql\/.*|@prisma\/(studio-core|engines|engines-version|dev|fetch-engine|get-platform|config|query-plan-executor|streams-local))$/;
const SKIP_FILE = /\.(map|md|markdown|d\.[cm]?ts|tsbuildinfo)$/i;

async function walk(from: string, to: string, out: PackSource[], skip?: (rel: string) => boolean): Promise<void> {
  let entries: fs.Dirent[];
  try { entries = await fsp.readdir(from, { withFileTypes: true }); } catch (e: any) { if (e?.code === 'ENOENT') return; throw e; }
  for (const e of entries) {
    const rel = `${to}/${e.name}`, full = path.join(from, e.name);
    if (skip?.(rel)) continue;
    if (e.isDirectory()) await walk(full, rel, out, skip);
    else if (e.isFile()) out.push({ path: rel, from: full });
  }
}

/** Рабочие пакеты берутся из package-lock.json: npm заново не запускается, сеть не нужна. */
async function collectDeps(app: string): Promise<LayerPlan> {
  const lock = JSON.parse(await fsp.readFile(path.join(app, 'package-lock.json'), 'utf8')).packages as Record<string, { dev?: boolean; link?: boolean; resolved?: string }>;
  const plan: LayerPlan = { name: 'deps', files: [], mounts: [], links: [] };
  for (const [key, info] of Object.entries(lock)) {
    if (!key.startsWith('node_modules/') || info.dev) continue;
    const top = key.split('/node_modules/')[0].slice('node_modules/'.length);
    if (SKIP.test(top)) continue;
    if (info.link) { plan.links.push([key, String(info.resolved)]); continue; }
    if (!fs.existsSync(path.join(app, key))) continue; // пакет для другой системы
    if (!key.slice(13).includes('/node_modules/')) plan.mounts.push(key);
    // Вложенные node_modules идут своими строками lock-файла: среди них бывают ненужные
    await walk(path.join(app, key), key, plan.files, (rel) => rel === `${key}/node_modules` || SKIP_FILE.test(rel) || foreign(rel));
  }
  return plan;
}
/** 7-Zip везёт программы сразу для трёх систем */
function foreign(rel: string): boolean {
  const m = /^node_modules\/7zip-bin-full\/(win|mac|linux)(?:\/([^/]+))?$/.exec(rel);
  if (!m) return false;
  const system = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
  return m[1] !== system || (!!m[2] && m[2] !== process.arch);
}

const verifyOffice = (app: string) => new Promise<void>((resolve, reject) => {
  execFile(process.execPath, [path.join(app, 'tools', 'genoffice', 'build.mjs'), 'verify', app], { cwd: app, windowsHide: true, timeout: 60000 }, (e, _out, err) => {
    if (!e) return resolve();
    reject(new ReleaseError(`${err.trim().split('\n').pop() || 'Редакторы Офиса собраны не полностью.'} Соберите их заново (npm run build:office) и повторите.`, 'office'));
  });
});

/** `app` — рабочая копия программы, `dist` — её свежая сборка в отдельной папке. */
export async function planLayers(app: string, dist: string): Promise<LayerPlan[]> {
  const under = (list: string[], rel: string) => list.some((d) => rel === d || rel.startsWith(`${d}/`));
  const built: PackSource[] = [];
  await walk(dist, 'dist', built);
  const pick = async (name: LayerName, roots: string[]): Promise<LayerPlan> => {
    const files = built.filter((f) => under(roots, f.path));
    for (const r of roots) if (!r.startsWith('dist/')) await walk(path.join(app, r), r, files);
    return { name, files, mounts: roots.filter((r) => files.some((f) => under([r], f.path))), links: [] };
  };
  const code: LayerPlan = { name: 'app', files: built.filter((f) => !under([...MEDIA, ...OFFICE], f.path) && !f.path.endsWith('.map')), mounts: [], links: [] };
  for (const rel of APP) {
    const full = path.join(app, rel);
    if ((await fsp.stat(full)).isFile()) code.files.push({ path: rel, from: full });
    else await walk(full, rel, code.files);
  }
  // Клиенты базы ищут пакеты в node_modules рядом с собой, поэтому лежат в самой версии, а не общей частью.
  // Варианты для браузера и облачных сред серверу не нужны: без них они вдвое легче
  await walk(path.join(app, 'prisma-clients'), 'prisma-clients', code.files, (rel) => rel.endsWith('/node_modules') || SKIP_FILE.test(rel) || /\/(edge|index-browser|wasm-[a-z-]+|react-native)\.m?js$/.test(rel) || /\/runtime\/(?!client\.js$|library\.js$)[^/]*$/.test(rel));
  // Своя Node.js: на рабочих местах стоят разные, а двоичные модули подходят только к своей
  const runtime: LayerPlan = { name: 'runtime', files: [{ path: nodeName(), from: process.execPath }], mounts: [], links: [] };
  const all = [code, await collectDeps(app), await pick('media', MEDIA), await pick('office', OFFICE), runtime];
  const office = all.find((l) => l.name === 'office')!;
  if (OFFICE.some((d) => !office.mounts.includes(d)) && process.env.LKIN_ALLOW_NO_OFFICE !== '1')
    throw new ReleaseError('На этом компьютере не собраны редакторы Офиса, и у сотрудников они бы пропали. Соберите их (local\\lk.ps1 build lkin) и повторите.', 'office');
  // Обе папки есть, но редактор внутри может быть собран не до конца: это видит только его проверка
  if (process.env.LKIN_ALLOW_NO_OFFICE !== '1') await verifyOffice(app);
  return all.filter((l) => l.files.length);
}
export const nodeName = () => (process.platform === 'win32' ? 'node.exe' : 'node');
