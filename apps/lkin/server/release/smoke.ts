/**
 * Пробный запуск собранной версии до выкладки: на свободном порту, с пустой временной папкой
 * данных и без адреса общей базы. Версия, которая не поднимается, к сотрудникам не уходит.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { layerDir, removeDir, versionApp } from './local.js';
import { nodeName } from './layout.js';
import { ReleaseError, type ReleaseManifest } from './types.js';

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});

/** Из своего окружения берём только системное: ни адреса базы, ни ключей служб там быть не должно. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (/^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|userprofile|appdata|localappdata|programfiles.*|lang|number_of_processors|processor_.*)$/i.test(k)) env[k] = v;
  return { ...env, ...extra };
}

export async function smokeTest(m: ReleaseManifest, timeoutMs = 120000): Promise<void> {
  const app = versionApp(m.id), node = path.join(layerDir(m.layers.find((l) => l.name === 'runtime')!.sha), nodeName());
  const data = await fsp.mkdtemp(path.join(os.tmpdir(), 'lkin-try-')), port = await freePort();
  let tail = '';
  const run = (args: string[]) => {
    const child = spawn(node, args, { cwd: app, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: cleanEnv({ PORT: String(port), LKIN_DB: 'sqlite', LKIN_DATA_DIR: data, FLUX_LISTEN_HOST: '127.0.0.1', LKIN_TRY_RUN: '1' }) });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { tail = (tail + d).slice(-4000); });
    child.on('error', (e) => { tail += e.message; });
    return child;
  };
  const failed = (what: string) => new ReleaseError(`Собранная версия не прошла пробный запуск, сотрудникам она не ушла: ${what}\n${tail.trim().split('\n').slice(-6).join('\n')}`, 'smoke');
  try {
    // Клиент MySQL при пробном запуске не нужен, а у сотрудников нужен: проверяем, что он загружается
    const probe = run(['-e', "require('@prisma/adapter-mariadb');require('mariadb');new (require('./prisma-clients/client-mysql').PrismaClient)({adapter:new (require('@prisma/adapter-mariadb').PrismaMariaDb)({host:'127.0.0.1',port:1})})"]);
    const code = await new Promise<number | null>((done) => { probe.once('exit', done); probe.once('error', () => done(-1)); });
    if (code !== 0) throw failed('не загружается клиент MySQL.');
    const server = run(['dist/server.cjs']);
    const gone = new Promise<void>((done) => { server.once('exit', () => done()); server.once('error', () => done()); });
    try {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (server.exitCode !== null || server.signalCode) throw failed('сервер завершился.');
        if (Date.now() > deadline) throw failed('сервер не ответил за две минуты.');
        const health = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { ok?: boolean } | null;
        if (health?.ok) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: 'text/html' } }).then((r) => r.text());
      const script = /<script[^>]+src="\.?(\/assets\/[^"]+\.js)"/.exec(page)?.[1];
      if (!script || !(await fetch(`http://127.0.0.1:${port}${script}`)).ok) throw failed('страница программы не открывается.');
    } finally { server.kill('SIGKILL'); await gone; }
  } finally { await removeDir(data).catch(() => {}); if (fs.existsSync(data)) setTimeout(() => void removeDir(data).catch(() => {}), 5000).unref(); }
}
