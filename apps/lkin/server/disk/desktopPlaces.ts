/** Где значки стоят на рабочем столе Windows. Отдельный помощник: опрос стола не задерживает корзину и меню. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { WindowsDeskPlaces } from '../../filesystem/contracts.js';
import { NativeShellHost } from './native/shellHost.js';
import { NATIVE_DESKTOP_SCRIPT } from './native/desktopSource.js';
import { locatePath } from './places.js';

export const desktopHost = new NativeShellHost({ script: NATIVE_DESKTOP_SCRIPT, requestMs: 10_000 });
const DESKS = new Set(['desktop', 'publicDesktop']);

/** null — спросить не у кого (не Windows, проводник не запущен, PowerShell запрещён): стол разложит значки сам. */
export async function desktopPlaces(): Promise<WindowsDeskPlaces | null> {
  let raw: any;
  try {
    // Подмена для проверок вне Windows
    raw = process.env.LKIN_TEST_DESK_PLACES ? JSON.parse(readFileSync(process.env.LKIN_TEST_DESK_PLACES, 'utf8')) : await desktopHost.call('places');
  } catch { return null; }
  if (!Array.isArray(raw?.items) || !(raw.step?.x > 0) || !(raw.step?.y > 0)) return null;
  const items: WindowsDeskPlaces['items'] = [];
  for (const row of raw.items) {
    if (typeof row?.name !== 'string' || !Number.isFinite(row.x) || !Number.isFinite(row.y)) continue;
    if (typeof row.path !== 'string') { items.push({ name: row.name, root: null, x: row.x, y: row.y }); continue; }
    // Наружу уходит не путь, а место: личный стол или общий, и имя файла
    const at = await locatePath(path.resolve(row.path));
    if (at && DESKS.has(at.rootId) && !at.relativePath.includes('/')) items.push({ name: at.relativePath, root: at.rootId, x: row.x, y: row.y });
  }
  return { items, step: { x: raw.step.x, y: raw.step.y }, area: { w: Number(raw.area?.w) || 0, h: Number(raw.area?.h) || 0 } };
}
