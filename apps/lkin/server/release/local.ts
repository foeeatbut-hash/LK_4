/**
 * Что рабочее место хранит у себя: папка program портабла (scripts/lkin-portable.cjs), а на
 * компьютере, где версии собирают, — C:\LK_Cache\releases (scripts/lkin-start.cjs).
 *
 *   layers/<хеш>/      распакованные части, общие для версий
 *   versions/<id>/     версия: свои файлы и ссылки на части; после готовности не меняется
 *   downloads/         недокачанное, с него же закачка продолжается
 *   active.json        какая версия запускается (пишет только оболочка)
 *   *.json             ключ, номер последнего указателя, отложенная версия
 *   key/               зашифрованный ключ подписи — только на компьютере администратора
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const releasesDir = (): string => process.env.LKIN_RELEASES_DIR || '';
export const layersDir = () => path.join(releasesDir(), 'layers');
export const versionsDir = () => path.join(releasesDir(), 'versions');
export const downloadsDir = () => path.join(releasesDir(), 'downloads');
export const layerDir = (sha: string) => path.join(layersDir(), sha);
export const versionDir = (id: string) => path.join(versionsDir(), id);
/** Внутри версии раскладка та же, что в репозитории: apps/lkin */
export const versionApp = (id: string) => path.join(versionDir(id), 'apps', 'lkin');
/** Последний файл, который появляется в версии: есть он — версия собрана целиком */
export const READY_FILE = 'release.json';

export interface TrustFile { publicKey: string }
export interface ActiveFile { id: string; build: number; version: string; state: 'trial' | 'ok'; tries: number; previous: { id: string; build: number; version: string } | null }
/** Чем закончилась последняя замена: пишет оболочка, читает и показывает программа */
export interface LastSwitch { id: string; build: number; version: string; ok: boolean; reason: string; at: string; back?: boolean }

const file = (name: string) => path.join(releasesDir(), name);

export function readLocal<T>(name: string): T | null {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8').replace(/^\uFEFF/, '')) as T; } catch { return null; }
}

/** Через временный файл: выключенный посреди записи компьютер не оставит половину файла. */
export function writeLocal(name: string, value: unknown): void {
  const target = file(name), next = `${target}.${crypto.randomUUID()}`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try { fs.writeFileSync(next, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(next, target); }
  finally { fs.rmSync(next, { force: true }); }
}

/** Антивирус Windows держит только что записанные файлы доли секунды: переименование повторяем. */
export async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await fsp.rename(from, to); return; }
    catch (e: any) {
      if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e?.code)) throw e;
      await new Promise((r) => setTimeout(r, 100 + i * 100));
    }
  }
}
export const removeDir = (dir: string) => fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** Номер рабочего места. Папку копируют на соседние компьютеры вместе с файлом, поэтому имя входит в номер. */
export function machineId(): string {
  let seed = readLocal<{ seed: string }>('machine.json')?.seed;
  if (!seed) { seed = crypto.randomUUID(); writeLocal('machine.json', { seed }); }
  return crypto.createHash('sha256').update([seed, os.hostname(), os.userInfo().username, releasesDir()].join('\n')).digest('hex').slice(0, 24);
}

/**
 * Ключ, которому это рабочее место верит. Он приходит вместе с папкой программы (release-key.json
 * кладёт туда сборка портабла, а папку сотруднику даёт сам администратор) или подтверждается
 * кодом. Администратор завёл новый ключ и человек ввёл его код — прежнему больше не верим.
 */
export const KEY_FILE = 'release-key.json';
export function trustedKeys(): string[] {
  const key = readLocal<TrustFile>(KEY_FILE)?.publicKey;
  return typeof key === 'string' ? [key] : [];
}
export const trust = (publicKey: string) => writeLocal(KEY_FILE, { publicKey } satisfies TrustFile);
