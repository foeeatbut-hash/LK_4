// Локальный запуск (ЗАПУСК.cmd) — один порт, без LKOUT_INTERNAL_PORT: LKIN ходит за заявками на него же.
// Все адреса /api/staff/* должны отвечать и здесь, но только с ключом службы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor, type ActorRef } from '@veza/core';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Один порт: очередь, заявки, сводка и настройки сотрудников доступны с ключом и закрыты без него', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-single-'));
  const port = 4800 + Math.floor(Math.random() * 150);
  const base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, LKOUT_PORT: String(port), LK_DATA_DIR: dataDir };
  delete env.LKOUT_INTERNAL_PORT;
  delete env.SERVICE_KEYS_FILE;
  let proc: ChildProcess | null = null;
  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], { cwd: ROOT, env, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      up = await fetch(`${base}/api/health`).then((r) => r.ok, () => false);
      if (!up) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(up, 'сервер не поднялся');
    const key = (JSON.parse(fs.readFileSync(path.join(dataDir, 'service-keys.json'), 'utf8')) as { lkinToLkout: { current: string } }).lkinToLkout.current;
    const actor: ActorRef = { kind: 'staff', staffId: 's-adm', name: 'Администратор', role: 'admin' };
    for (const url of ['/api/staff/queue?filter=all', '/api/staff/requests', '/api/staff/summary', '/api/staff/settings', '/api/staff/access']) {
      const ok: Response = await fetch(base + url, { headers: { 'x-service-key': key, 'x-act-as': encodeActor(actor), 'x-request-id': `one-${Math.random()}` } });
      assert.equal(ok.status, 200, `${url}: ${await ok.text()}`);
      assert.equal((await fetch(base + url)).status, 401, `${url} без ключа`);
    }
  } finally {
    if (proc && proc.exitCode === null) await new Promise<void>((resolve) => { proc!.once('exit', () => resolve()); proc!.kill('SIGTERM'); });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
