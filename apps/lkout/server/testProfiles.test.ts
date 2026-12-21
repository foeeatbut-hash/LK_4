// Встроенные тестовые профили: 5 профилей проектировщиков, включение по NODE_ENV и флагу, повторный запуск, вход без письма.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createEmptyDbState } from '../src/api/mockDb';
import { isVezaStaff } from '../src/api/permissions';
import {
  TEST_ORG,
  TEST_PROFILES,
  publicTestProfiles,
  seedTestProfiles,
  testProfilesEnabled,
} from './testProfiles';

const ROOT = path.resolve(import.meta.dirname, '..');
const ALLOWED_DESIGNER_ROLES = new Set(['designer_owner', 'designer_member', 'designer_viewer']);

test('флаг: по умолчанию включён (в том числе при LKOUT_DB=mysql), на боевом сервере выключен без явного согласия', () => {
  assert.equal(testProfilesEnabled({}), true);
  assert.equal(testProfilesEnabled({ NODE_ENV: 'development' }), true);
  assert.equal(testProfilesEnabled({ LKOUT_DB: 'mysql' }), true);
  assert.equal(testProfilesEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(testProfilesEnabled({ NODE_ENV: 'production', LKOUT_TEST_PROFILES: '' }), false);
  assert.equal(testProfilesEnabled({ NODE_ENV: 'production', LKOUT_TEST_PROFILES: '1' }), true);
  assert.equal(testProfilesEnabled({ NODE_ENV: 'production', LKOUT_DB: 'mysql', LKOUT_TEST_PROFILES: '1' }), true);
  assert.equal(testProfilesEnabled({ LKOUT_TEST_PROFILES: '0' }), false);
  assert.equal(testProfilesEnabled({ LKOUT_TEST_PROFILES: 'false' }), false);
});

test('TEST_PROFILES и publicTestProfiles: 5 проектировщиков разных должностей, ни одной роли сотрудника ВЕЗА', () => {
  assert.equal(TEST_PROFILES.length, 5);
  const pub = publicTestProfiles();
  assert.equal(pub.length, 5);
  assert.deepEqual(
    pub.map((p) => p.code),
    ['01', '02', '03', '04', '05'],
  );
  for (const p of pub) {
    assert.ok(ALLOWED_DESIGNER_ROLES.has(p.role), `Недопустимая роль: ${p.role}`);
    assert.equal(isVezaStaff({ role: p.role }), false, `Обнаружена роль ВЕЗА: ${p.role}`);
    assert.ok(p.id.startsWith('u-test-'));
    assert.ok(p.title.length > 0);
    assert.ok(p.position.length > 0);
    assert.ok(p.name.length > 0);
    assert.ok(p.roleLabel.length > 0);
    assert.ok(p.section.length > 0);
    assert.equal(p.orgName, TEST_ORG.name);
    assert.ok(p.email.endsWith('@test.lkout.local'));
    assert.equal(p.password, 'test1234');
  }
});

test('seedTestProfiles: создаёт все 5 ролей проектировщиков и не дублирует при повторе', () => {
  const db = createEmptyDbState();
  const hash = (p: string) => `h:${p}`;
  const verify = (stored: string | undefined, p: string) => stored === `h:${p}`;
  seedTestProfiles(db, hash, verify);
  seedTestProfiles(db, hash, verify);
  assert.equal(db.users.length, 5);
  assert.equal(db.organizations.filter((o) => o.id === 'org-test').length, 1);
  assert.equal(db.organizations.find((o) => o.id === 'org-test')?.name, TEST_ORG.name);
  assert.deepEqual(
    db.users.map((u) => u.role).sort(),
    ['designer_member', 'designer_member', 'designer_owner', 'designer_owner', 'designer_viewer'],
  );
  for (const u of db.users) {
    assert.ok(ALLOWED_DESIGNER_ROLES.has(u.role));
    assert.equal(isVezaStaff(u), false);
  }
  for (const p of TEST_PROFILES) {
    assert.equal(db.passwordsByEmail[p.email.toLowerCase()], `h:${p.password}`);
  }
});

async function withServer(env: Record<string, string>, fn: (base: string, data: string) => Promise<void>): Promise<void> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-tp-'));
  const port = 4100 + Math.floor(Math.random() * 800);
  const base = `http://127.0.0.1:${port}`;
  const baseEnv: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), LK_DATA_DIR: data, LKOUT_DB: 'json', ...env };
  if (!('NODE_ENV' in env)) delete baseEnv.NODE_ENV;
  if (!('LKOUT_TEST_PROFILES' in env)) delete baseEnv.LKOUT_TEST_PROFILES;
  const start = async (): Promise<ChildProcess> => {
    const proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], { cwd: ROOT, env: baseEnv, stdio: 'ignore' });
    for (let i = 0; i < 150; i++) {
      try {
        await fetch(`${base}/api/none`);
        return proc;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    proc.kill('SIGKILL');
    throw new Error('Сервер не запустился');
  };
  const stop = (p: ChildProcess) =>
    new Promise<void>((resolve) => {
      p.once('exit', () => resolve());
      p.kill('SIGTERM');
    });
  let proc = await start();
  try {
    await fn(base, data);
    // перезапуск на тех же данных: профили не удваиваются
    await stop(proc);
    proc = await start();
    await fn(base, data);
  } finally {
    await stop(proc);
    fs.rmSync(data, { recursive: true, force: true });
  }
}

async function signIn(base: string, email: string, password: string): Promise<{ status: number; body: any; cookie: string }> {
  const res = await fetch(`${base}/api/rpc/signInWithPassword`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ args: [email, password, 'тест'] }),
  });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
}

test('сервер: тестовый режим включён — 5 профилей есть, вход по паролю без письма, повторный старт ничего не дублирует', async () => {
  await withServer({ NODE_ENV: 'development' }, async (base, data) => {
    const list = (await (await fetch(`${base}/api/test-profiles`)).json()) as {
      enabled: boolean;
      profiles: { code: string; id: string; email: string; password: string; role: string; position: string }[];
    };
    assert.equal(list.enabled, true);
    assert.equal(list.profiles.length, 5);
    for (const p of list.profiles) {
      assert.ok(ALLOWED_DESIGNER_ROLES.has(p.role));
      const r = await signIn(base, p.email, p.password);
      assert.equal(r.status, 200, `${p.email}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.result.role, p.role);
      assert.ok(r.cookie.startsWith('lk_session='));
    }
    const bad = await signIn(base, list.profiles[0].email, 'неверный-пароль');
    assert.equal(bad.status, 403);
    // письма не требовались
    const mailFile = path.join(data, 'почта.txt');
    assert.ok(!fs.existsSync(mailFile) || fs.readFileSync(mailFile, 'utf8').trim() === '');
    const stored = fs.readdirSync(data).filter((f) => f.endsWith('.json'));
    assert.ok(stored.length > 0);
  });
});

test('сервер: NODE_ENV=production без согласия — профилей нет и войти нельзя', async () => {
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const list = (await (await fetch(`${base}/api/test-profiles`)).json()) as { enabled: boolean; profiles: unknown[] };
    assert.equal(list.enabled, false);
    assert.equal(list.profiles.length, 0);
    const r = await signIn(base, TEST_PROFILES[0].email, TEST_PROFILES[0].password);
    assert.equal(r.status, 403);
  });
});

test('сервер: NODE_ENV=production с LKOUT_TEST_PROFILES=1 — профили созданы', async () => {
  await withServer({ NODE_ENV: 'production', LKOUT_TEST_PROFILES: '1' }, async (base) => {
    const r = await signIn(base, TEST_PROFILES[0].email, TEST_PROFILES[0].password);
    assert.equal(r.status, 200);
  });
});
