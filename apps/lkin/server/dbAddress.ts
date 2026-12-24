/**
 * Адрес общей базы на этом компьютере.
 *
 * Человек вводит его один раз в окне входа. Лежит он в папке данных, а не рядом
 * с программой: папку программы меняет обновление и переносят на другой компьютер,
 * и пароль базы уезжать вместе с ней не должен. В Windows файл зашифрован для
 * учётной записи этого человека (DPAPI), в других системах открыт только ему (0600).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { companyDatabaseUri } from '../shared/companyDatabase.js';

const windows = process.platform === 'win32';
const fileOf = (dir: string) => path.join(dir, windows ? 'connection.dpapi' : 'connection.url');

/** Шифрование Windows без дополнительных программ: PowerShell есть в каждой системе */
function dpapi(input: Buffer, op: 'Protect' | 'Unprotect'): Promise<Buffer> {
  const script = 'Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";'
    + '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());'
    + `$v=[Security.Cryptography.ProtectedData]::${op}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);`
    + '[Console]::Write([Convert]::ToBase64String($v))';
  return new Promise((resolve, reject) => {
    const root = process.env.SystemRoot || 'C:\\Windows';
    const child = spawn(path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 20_000);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stdin.on('error', () => { /* причину даст код выхода */ });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !out.trim()) reject(new Error('Windows не смогла обработать сохранённый адрес базы.'));
      else resolve(Buffer.from(out.trim(), 'base64'));
    });
    child.stdin.end(input.toString('base64'));
  });
}

export interface SavedAddress { url: string; /** Файл есть, но прочитать его нельзя */ broken: boolean }

export async function loadAddress(dir: string): Promise<SavedAddress> {
  const file = fileOf(dir);
  if (!fs.existsSync(file)) return { url: '', broken: false };
  try {
    const raw = fs.readFileSync(file);
    const url = companyDatabaseUri((windows ? await dpapi(raw, 'Unprotect') : raw).toString('utf8').trim()) || '';
    return { url, broken: !url };
  } catch { return { url: '', broken: true }; }
}

/** Пустой адрес удаляет файл. Запись через соседний файл: обрыв питания не оставит половину адреса. */
export async function saveAddress(dir: string, url: string): Promise<void> {
  const file = fileOf(dir);
  if (!url) { fs.rmSync(file, { force: true }); return; }
  fs.mkdirSync(dir, { recursive: true });
  const data = Buffer.from(url, 'utf8');
  const next = `${file}.${randomUUID()}`;
  try {
    fs.writeFileSync(next, windows ? await dpapi(data, 'Protect') : data, { flag: 'wx', mode: 0o600 });
    fs.renameSync(next, file);
  } finally { fs.rmSync(next, { force: true }); }
}

/** Адрес для показа человеку: сервер и база, без имени пользователя и пароля */
export function addressTarget(url: string): string {
  try { const u = new URL(url); return `${u.host}/${decodeURIComponent(u.pathname.slice(1))}`; } catch { return ''; }
}
