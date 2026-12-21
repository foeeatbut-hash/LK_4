// LK_4 (G4): создание проекта с неполным объектом отвечает 400 с понятным текстом, а не 500 (TypeError).
// Полный объект, как его шлёт кабинет, по-прежнему создаёт проект.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INITIAL_PROJECTS } from '../src/data/seedData';

const ROOT = path.resolve(import.meta.dirname, '..');

test('createProject: неполный объект → 400 с текстом, полный → 200', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-cp-'));
  const port = 3580 + Math.floor(Math.random() * 9) * 2;
  const base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    LKOUT_PORT: String(port),
    LKOUT_INTERNAL_PORT: String(port + 1),
    LK_DATA_DIR: data,
    LKOUT_DB: 'json',
    LKOUT_TEST_PROFILES: '1',
  };
  delete env.NODE_ENV;
  let proc: ChildProcess | null = null;
  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], { cwd: ROOT, env, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 150 && !up; i++) {
      try {
        await fetch(`${base}/api/none`);
        up = true;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.ok(up, 'сервер не поднялся');
    const login = await fetch(`${base}/api/rpc/signInWithPassword`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: ['gip@test.lkout.local', 'test1234', 'тест'] }),
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const rpc = async (name: string, args: unknown[]) => {
      const r = await fetch(`${base}/api/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ args }),
      });
      return { status: r.status, body: (await r.json()) as { code?: string; message?: string; result?: { id?: string } } };
    };

    const bad: Array<[string, unknown[], RegExp]> = [
      ['только название (без систем, города, полей шаблона)', [{ name: 'Объект без данных' }], /Не хватает данных проекта: город, стадия/],
      ['пустой объект', [{}], /название/],
      ['без аргумента', [], /Не переданы данные проекта/],
      ['список систем не список', [{ ...minimal(), systemsSummary: 'П1' }], /Список систем/],
      ['настройки без климата', [{ ...minimal(), settings: {} }], /климата/],
    ];
    for (const [label, args, re] of bad) {
      const r = await rpc('createProject', args);
      assert.equal(r.status, 400, `${label}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, 'VALIDATION', label);
      assert.match(String(r.body.message), re, label);
    }
    const wizNoProject = await rpc('createProjectWithData', [{ systems: [] }]);
    assert.equal(wizNoProject.status, 400, JSON.stringify(wizNoProject.body));
    assert.match(String(wizNoProject.body.message), /Не переданы данные проекта/);
    const wizBad = await rpc('createProjectWithData', [{ project: minimal(), systems: [{ airflowM3h: null }] }]);
    assert.equal(wizBad.status, 400, JSON.stringify(wizBad.body));
    assert.match(String(wizBad.body.message), /обозначение/);

    // Без списка систем, но с обязательными полями — создаётся (список систем сервер заполнит сам).
    const noSummary = await rpc('createProject', [minimal()]);
    assert.equal(noSummary.status, 200, JSON.stringify(noSummary.body));

    // Как шлёт кабинет — полный шаблон.
    const { id: _drop, ...tpl } = INITIAL_PROJECTS[0];
    const ok = await rpc('createProject', [{ ...tpl, name: 'Полный объект' }]);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.result?.id);

    // Сервер жив после всех отказов.
    const boot = await rpc('fetchCabinetBootstrap', []);
    assert.equal(boot.status, 200);
  } finally {
    if (proc) {
      await new Promise<void>((resolve) => {
        proc!.once('exit', () => resolve());
        proc!.kill('SIGTERM');
      });
    }
    fs.rmSync(data, { recursive: true, force: true });
  }
});

function minimal() {
  return {
    name: 'Минимальный объект',
    city: 'Красноярск',
    stage: 'Стадия П',
    deadline: '2026-12-30',
    curatorName: 'ВЕЗА',
    description: '',
  };
}
