/**
 * Места компьютера: рабочий стол, документы, загрузки, диски, сетевые папки.
 *
 * Номер места постоянен и понятен без хранилища: `desktop`, `drive-c`,
 * `net-…`. Поэтому адрес файла переживает перезапуск и перенос программы, а
 * записывать на диск нечего. На другом компьютере тот же номер — другая папка,
 * в общую базу его писать нельзя.
 *
 * Папки спрашиваются у Windows: рабочий стол бывает в OneDrive или на другом
 * диске. Обходимся встроенным PowerShell без прав администратора; если он
 * запрещён, берём обычные места в папке пользователя.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WindowsKnownFolder, WindowsVolume } from '../../filesystem/contracts.js';
import { DiskError } from './errors.js';
import { VOLUME_SCRIPT, parseLogicalDisks, type LogicalDisk } from './volumes.js';

type KnownId = Exclude<WindowsKnownFolder, 'custom'>;
export interface DiskRoot { id: string; name: string; kind: WindowsKnownFolder; path: string; network: boolean }

const NAMES: Record<KnownId, string> = { desktop: 'Рабочий стол', publicDesktop: 'Общий рабочий стол', documents: 'Документы', downloads: 'Загрузки', pictures: 'Изображения' };
export const KNOWN_IDS = Object.keys(NAMES) as KnownId[];
const windows = process.platform === 'win32';

/** Подмена папок для проверок вне Windows. В обычной работе этих переменных нет. */
const testDirs = (): Partial<Record<KnownId, string>> => ({
  desktop: process.env.LKIN_DESKTOP_DIR, publicDesktop: process.env.LKIN_PUBLIC_DESKTOP_DIR,
  documents: process.env.LKIN_DOCUMENTS_DIR, downloads: process.env.LKIN_DOWNLOADS_DIR,
});
/** `C=/tmp/c;N=/tmp/n`: пробные диски; буква N считается сетевой. */
const testDrives = (): Map<string, string> => new Map(String(process.env.LKIN_TEST_DRIVES || '').split(';').filter(Boolean).map((x) => {
  const at = x.indexOf('='); return [x.slice(0, at).toLowerCase(), path.resolve(x.slice(at + 1))] as [string, string];
}));

/** Диски доступны в Windows, а в проверках — когда заданы пробные папки. */
export const diskEnabled = (): boolean => process.env.LKIN_DISK !== '0' && (windows || !!process.env.LKIN_DESKTOP_DIR || !!process.env.LKIN_TEST_DRIVES);

const powershell = (script: string, timeout: number) => new Promise<string>((resolve, reject) => {
  execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, timeout, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, out) => error ? reject(error) : resolve(out));
});

const KNOWN_SCRIPT = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$g={param($n)[Environment]::GetFolderPath([Environment+SpecialFolder]$n,[Environment+SpecialFolderOption]::DoNotVerify)}
$d=(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction SilentlyContinue).'{374DE290-123F-4565-9164-39C4925E467B}'
if($d){$d=[Environment]::ExpandEnvironmentVariables($d)}
@{desktop=(& $g 'DesktopDirectory');documents=(& $g 'MyDocuments');pictures=(& $g 'MyPictures');publicDesktop=(& $g 'CommonDesktopDirectory');downloads=$d}|ConvertTo-Json -Compress`;

type Known = Partial<Record<KnownId, string>>;
let known: { at: number; value: Promise<Known> } | null = null;
async function readKnown(before?: Known): Promise<Known> {
  const forced = testDirs();
  if (!windows) return Object.fromEntries(Object.entries(forced).filter(([, dir]) => dir).map(([id, dir]) => [id, path.resolve(dir!)]));
  const home = os.homedir();
  const usual: Known = { desktop: path.join(home, 'Desktop'), documents: path.join(home, 'Documents'), downloads: path.join(home, 'Downloads'), pictures: path.join(home, 'Pictures'), publicDesktop: path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop') };
  let told: Record<string, unknown> = {};
  try { told = JSON.parse((await powershell(KNOWN_SCRIPT, 20_000)).trim()); } catch { if (before) return before; /* PowerShell запрещён или занят: остаются обычные места */ }
  for (const id of KNOWN_IDS) {
    const dir = forced[id] || told[id];
    if (typeof dir === 'string' && path.isAbsolute(dir)) usual[id] = path.resolve(dir);
  }
  return usual;
}
function knownFolders(): Promise<Known> {
  // Папку стола переносят раз в год, а спрашивают о ней на каждый файл
  if (!known) known = { at: Date.now(), value: readKnown() };
  // Ответ устарел — отдаём прежний и спрашиваем заново в стороне: запуск PowerShell не должен задерживать список папки
  else if (Date.now() - known.at > 10 * 60_000) {
    known.at = Date.now();
    void known.value.then(readKnown).then((value) => { known = { at: Date.now(), value: Promise.resolve(value) }; }, () => undefined);
  }
  return known.value;
}

let disks: { at: number; value: Promise<LogicalDisk[]> } | null = null;
let lastDisks: LogicalDisk[] = [];
export function volumes(fresh = false): Promise<LogicalDisk[]> {
  if (!windows) {
    return Promise.resolve([...testDrives()].map(([letter]) => ({
      id: `native:${letter}:`, letter: `${letter.toUpperCase()}:`, label: letter === 'n' ? 'projects' : 'Локальный диск', name: `${letter === 'n' ? 'projects' : 'Локальный диск'} (${letter.toUpperCase()}:)`,
      kind: letter === 'n' ? 'network' as const : 'fixed' as const, size: null, free: null, used: null, ...(letter === 'n' ? { networkPath: '\\\\server\\projects' } : {}),
    })));
  }
  if (!disks || Date.now() - disks.at > (fresh ? 2000 : 60_000)) {
    disks = { at: Date.now(), value: powershell(VOLUME_SCRIPT, 15_000).then(parseLogicalDisks).catch(() => []).then((list) => { if (list.length) lastDisks = list; return lastDisks; }) };
  }
  // Кому диски нужны лишь для справки («эта буква сетевая?»), тот не ждёт: опрос Windows занимает до секунды
  return !fresh && lastDisks.length ? Promise.resolve(lastDisks) : disks.value;
}

const encode = (unc: string) => `net-${Buffer.from(unc, 'utf8').toString('base64url')}`;
const UNC = /^\\\\([^\\/:*?"<>|\u0000-\u001f]+)\\([^\\/:*?"<>|\u0000-\u001f]+)/u;
const uncRoot = (id: string): string => {
  const unc = Buffer.from(id.slice(4), 'base64url').toString('utf8');
  const parts = unc.slice(2).split('\\');
  // Номер приходит из адреса окна: принимаем только настоящий вид «\\сервер\папка» без «..» и имён устройств
  if (!UNC.test(unc) || encode(unc) !== id || unc.length > 1024 || /^[.?]$/u.test(parts[0]) || parts.some((x) => !x || x === '.' || x === '..')) throw new DiskError('ENOENT', 'Сетевая папка указана неверно.');
  return unc;
};

/** Место по номеру. Неизвестный номер — отказ, а не догадка. */
export async function rootById(id: unknown): Promise<DiskRoot> {
  if (!diskEnabled()) throw new DiskError('NOT_WINDOWS', 'Файлы компьютера доступны, когда программа запущена в Windows.');
  const text = String(id || '');
  if (Object.hasOwn(NAMES, text)) {
    const dir = (await knownFolders())[text as KnownId];
    if (!dir) throw new DiskError('ENOENT', `Папка «${NAMES[text as KnownId]}» на этом компьютере не найдена.`);
    return { id: text, name: NAMES[text as KnownId], kind: text as KnownId, path: dir, network: await isNetworkPath(dir) };
  }
  const drive = /^drive-([a-z])$/u.exec(text);
  if (drive) {
    const dir = windows ? `${drive[1].toUpperCase()}:\\` : testDrives().get(drive[1]);
    if (!dir) throw new DiskError('ENOENT', 'Такого диска на этом компьютере нет.');
    return { id: text, name: `${drive[1].toUpperCase()}:`, kind: 'custom', path: dir, network: windows ? await isNetworkPath(dir) : drive[1] === 'n' };
  }
  if (windows && text.startsWith('net-')) {
    const unc = uncRoot(text);
    return { id: text, name: unc.split('\\').filter(Boolean).slice(1).join('\\') || unc, kind: 'custom', path: unc, network: true };
  }
  throw new DiskError('ENOENT', 'Это место на этом компьютере не найдено.');
}

export async function isNetworkPath(filename: string): Promise<boolean> {
  if (/^\\\\/u.test(filename)) return true;
  if (!windows) return false;
  const letter = filename.slice(0, 2).toUpperCase();
  return (await volumes()).some((disk) => disk.kind === 'network' && disk.letter === letter);
}

/** Самое близкое место для пути, который назвала Windows или набрал человек. */
export async function locatePath(filename: string): Promise<{ rootId: string; relativePath: string } | null> {
  if (!windows) {
    // Проверки на Linux: «C:\папка» ведёт в пробный диск
    const drive = /^([a-z]):[\\/]*(.*)$/iu.exec(filename), dir = drive && testDrives().get(drive[1].toLowerCase());
    if (drive && dir) filename = path.join(dir, ...drive[2].split(/[\\/]+/u));
  }
  if (!path.isAbsolute(filename) || filename.length > 32_000 || /[\u0000-\u001f]/u.test(filename)) return null;
  const full = path.resolve(filename);
  const inside = (root: string) => {
    const relative = path.relative(root, full);
    return relative === '' ? '' : relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ? null : relative.split(path.sep).join('/');
  };
  const folders = await knownFolders();
  for (const id of KNOWN_IDS) {
    const relativePath = folders[id] ? inside(folders[id]!) : null;
    if (relativePath !== null) return { rootId: id, relativePath };
  }
  if (windows) {
    const letter = /^([a-z]):\\/iu.exec(full);
    if (letter) return { rootId: `drive-${letter[1].toLowerCase()}`, relativePath: inside(`${letter[1]}:\\`) ?? '' };
    const share = UNC.exec(full);
    return share ? { rootId: encode(share[0]), relativePath: inside(share[0]) ?? '' } : null;
  }
  for (const [letter, dir] of testDrives()) { const relativePath = inside(dir); if (relativePath !== null) return { rootId: `drive-${letter}`, relativePath }; }
  return null;
}

export const volumeRootId = (disk: LogicalDisk): string => `drive-${disk.letter.slice(0, 1).toLowerCase()}`;
export const asVolume = (disk: LogicalDisk): WindowsVolume => ({ ...disk, root: { id: volumeRootId(disk), name: disk.name, kind: 'custom', available: true, network: disk.kind === 'network' } });

// ── Недоступная сеть ───────────────────────────────────────────────────────
// Обращение к выключенному серверу висит десятки секунд и занимает рабочий поток
// Node. Поэтому корень сначала спрашивает один пробный запрос, остальные ждут его
// недолго и получают ясный отказ, а не копятся.
const probes = new Map<string, { at: number; done: boolean; ok: boolean; run: Promise<boolean> }>();
let waitMs = 6000;
export const setNetworkWait = (ms: number): void => { waitMs = ms; };
export async function reachable(root: DiskRoot, probe: (dir: string) => Promise<unknown> = (dir) => fs.stat(dir)): Promise<boolean> {
  if (!root.network) return probe(root.path).then(() => true, () => false);
  let entry = probes.get(root.path);
  if (!entry || (entry.done && Date.now() - entry.at > (entry.ok ? 10_000 : 3000))) {
    const next = { at: Date.now(), done: false, ok: false, run: Promise.resolve(false) };
    next.run = probe(root.path).then(() => true, () => false).then((ok) => { next.ok = ok; next.done = true; next.at = Date.now(); return ok; });
    probes.set(root.path, next); entry = next;
  }
  if (entry.done) return entry.ok;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, waitMs - (Date.now() - entry!.at))); });
  return Promise.race([entry.run, late]).finally(() => clearTimeout(timer));
}
export async function requireReachable(root: DiskRoot): Promise<void> {
  if (root.network && !(await reachable(root))) throw new DiskError('ENETUNREACH', 'Сетевая папка не отвечает. Проверьте сеть и повторите: файлы на ней не изменены.');
}

/** Места спрашиваются заранее, чтобы первое открытие «Проводника» не ждало PowerShell. */
export function warmUpPlaces(): void { if (diskEnabled()) { void knownFolders(); void volumes(); } }
