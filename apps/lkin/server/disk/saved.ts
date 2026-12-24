/** Сетевые папки, которые человек добавил на этом компьютере. Лежат рядом с остальными данными программы, а не в общей базе. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsRoot } from '../../filesystem/contracts.js';
import { appDataDir } from '../dataDir.js';
import { DiskError } from './errors.js';
import { KNOWN_IDS, locatePath, reachable, rootById, volumes } from './places.js';

const file = () => path.join(appDataDir(), 'explorer-places.json');
async function saved(): Promise<string[]> {
  try { const list = JSON.parse(await fs.readFile(file(), 'utf8')); return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.startsWith('net-')).slice(0, 100) : []; } catch { return []; }
}
let turn: Promise<unknown> = Promise.resolve();
function change(edit: (list: string[]) => string[]): Promise<void> {
  const run = turn.catch(() => undefined).then(async () => {
    const list = edit(await saved()), temp = `${file()}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(temp, JSON.stringify(list)); await fs.rename(temp, file());
  });
  turn = run; return run;
}

/** Места дерева. Недоступная сеть не задерживает список: о ней скажет папка, когда её откроют. */
export async function diskRoots(): Promise<WindowsRoot[]> {
  const known = await Promise.all(KNOWN_IDS.map(async (id): Promise<WindowsRoot | null> => {
    try { const root = await rootById(id); return { id, name: root.name, kind: root.kind, network: root.network, available: root.network || await reachable(root) }; } catch { return null; }
  }));
  const mapped = new Set((await volumes()).map((disk) => disk.networkPath?.toLowerCase()).filter(Boolean));
  const network = await Promise.all((await saved()).map(async (id): Promise<WindowsRoot | null> => {
    try { const root = await rootById(id); return mapped.has(root.path.toLowerCase()) ? null : { id, name: `${root.name} (${root.path.split('\\')[2] || root.path})`, kind: 'custom', network: true, available: true }; } catch { return null; }
  }));
  return [...known, ...network].filter((root): root is WindowsRoot => !!root);
}

const expand = (text: string) => text.trim().replace(/^"(.*)"$/u, '$1').replace(/%([^%]+)%/gu, (all, name) => process.env[name] || all);
/** Путь, набранный в адресной строке. */
export async function refForText(text: string): Promise<{ rootId: string; relativePath: string } | null> {
  const typed = expand(text).replace(/^file:\/+(?=[a-z]:)/iu, '');
  return locatePath(/^[a-z]:$/iu.test(typed) ? `${typed}\\` : typed);
}

export async function addPlace(text: unknown) {
  const ref = typeof text === 'string' ? await refForText(text) : null;
  if (!ref) throw new DiskError('EINVAL', 'Укажите адрес сетевой папки, например \\\\сервер\\папка.');
  const root = await rootById(ref.rootId);
  if (!(await reachable(root))) throw new DiskError('ENETUNREACH', 'Эта папка не отвечает. Проверьте адрес и сеть.');
  if (ref.rootId.startsWith('net-')) await change((list) => list.includes(ref.rootId) ? list : [...list, ref.rootId]);
  return { canceled: false, ref, root: { id: root.id, name: root.name, kind: root.kind, available: true, network: root.network } };
}
export const forgetPlace = (rootId: string): Promise<void> => change((list) => list.filter((id) => id !== rootId));
