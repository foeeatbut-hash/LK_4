import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createJournal, hideSecrets, projectRoot } from '../journal/server';

async function withJournal(on: boolean, run: (base: string, dir: string) => Promise<void>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-'));
  const code = path.join(root, 'packages', 'core', 'journal');
  fs.mkdirSync(code, { recursive: true });
  fs.copyFileSync(path.join(projectRoot(import.meta.dirname), 'packages/core/journal/recorder.js'), path.join(code, 'recorder.js'));
  if (on) fs.writeFileSync(path.join(root, 'journal.on'), '');
  const dir = path.join(root, 'out');
  const journal = createJournal('t', { root, dir });
  const server = createServer((req, res) => { if (!journal.handle(req, res)) { res.writeHead(418); res.end(); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, dir); }
  finally { server.close(); fs.rmSync(root, { recursive: true, force: true }); }
}

test('без journal.on скрипт пустой, запись не принимается', () => withJournal(false, async (base, dir) => {
  assert.equal(await (await fetch(`${base}/api/journal/recorder.js`)).text(), '');
  assert.equal((await fetch(`${base}/api/journal`, { method: 'POST', body: '[{"k":"x"}]' })).status, 404);
  assert.equal(fs.existsSync(dir), false);
}));

test('с journal.on записи попадают в файл, пароли скрыты, чужая страница не пишет', () => withJournal(true, async (base, dir) => {
  assert.match(await (await fetch(`${base}/api/journal/recorder.js`)).text(), /__lkJournal/);
  const foreign = await fetch(`${base}/api/journal`, { method: 'POST', headers: { Origin: 'http://evil.example' }, body: '[{"k":"чужое"}]' });
  assert.equal(foreign.status, 404);
  const ok = await fetch(`${base}/api/journal`, { method: 'POST', body: JSON.stringify([{ k: 'запрос', sent: { password: 'тайна', name: 'П1' } }]) });
  assert.equal(ok.status, 204);
  await new Promise((r) => setTimeout(r, 100));
  const text = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), 'utf8');
  assert.match(text, /П1/);
  assert.doesNotMatch(text, /тайна|чужое/);
  assert.equal((await fetch(`${base}/other`)).status, 418);
}));

test('строка подключения и ключи не записываются', () => {
  assert.deepEqual(hideSecrets({ note: 'mysql://u:p@db:3306/Flux', apiKey: 'k', code: '25017' }), { note: 'mysql://***:3306/Flux'.replace(':3306', ''), apiKey: '***', code: '25017' });
});
