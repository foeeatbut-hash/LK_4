// Доступ проектировщика: подтверждение, повтор, отклонение, область видимости представителя.
// Сервер на одном порту: проверяется и общий путь обработчиков /api/staff/access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor, type ActorRef } from '@veza/core';
import { INITIAL_PROJECTS } from '../src/data/seedData';

const ROOT = path.resolve(import.meta.dirname, '..');

test('доступ: подтверждение переносит проекты и заявки, повтор 409, отклонение требует причину', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-acc-'));
  const port = 4950 + Math.floor(Math.random() * 40);
  const base = `http://127.0.0.1:${port}`;
  let proc: ChildProcess | null = null;
  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), LK_DATA_DIR: dataDir, LKOUT_CODE_COOLDOWN_MS: '10' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 100; i++) {
      try { await fetch(`${base}/api/service/health`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    const key = (JSON.parse(fs.readFileSync(path.join(dataDir, 'service-keys.json'), 'utf8')) as { lkinToLkout: { current: string } }).lkinToLkout.current;
    const rep: ActorRef = { kind: 'staff', staffId: 's-rep', name: 'Представитель', role: 'representative' };
    const other: ActorRef = { kind: 'staff', staffId: 's-other', name: 'Другой', role: 'representative' };
    const coord: ActorRef = { kind: 'staff', staffId: 's-coord', name: 'Координатор', role: 'coordinator' };
    const staff = async (method: string, p: string, actor: ActorRef, body?: unknown) => {
      const r = await fetch(`${base}${p}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-service-key': key, 'x-act-as': encodeActor(actor), 'x-request-id': `a-${Date.now()}-${Math.random()}` },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: await r.json() };
    };

    const link = (await staff('POST', '/api/staff/rep-links', rep, { region: 'Юг', expiresInDays: 30 })).json.link as { token: string };

    const register = async (email: string, org: string) => {
      await fetch(`${base}/api/rep-links/${link.token}/send-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      await new Promise((r) => setTimeout(r, 80));
      const mail = fs.readFileSync(path.join(dataDir, 'почта.txt'), 'utf8');
      const code = [...mail.matchAll(/код[^:]*:\s*(\d{6})/gi)].pop()![1];
      const res = await fetch(`${base}/api/rep-links/${link.token}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: 'Анна Проектировщик', email, phone: '+79990000000', orgName: org, inn: '7700000001', city: 'Сочи', password: 'Password123', code, consentAccepted: true }),
      });
      assert.equal(res.status, 200);
      const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
      return { cookie, userId: ((await res.json()) as { user: { id: string } }).user.id };
    };
    const rpcAs = async (cookie: string, name: string, args: unknown[]) => {
      const r = await fetch(`${base}/api/rpc/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ args }) });
      return { status: r.status, body: await r.json() };
    };
    const submitDraft = async (cookie: string, title: string) => {
      const me = (await rpcAs(cookie, 'fetchCabinetBootstrap', [])).body.result.currentUser;
      const { id: _x, ...tpl } = INITIAL_PROJECTS[0];
      const prj = (await rpcAs(cookie, 'createProject', [{ ...tpl, name: title, orgId: me.orgId, orgName: me.orgName }])).body.result;
      const draft = (await rpcAs(cookie, 'createRequestDraft', [prj.id])).body.result;
      const sent = await rpcAs(cookie, 'updateRequest', [{ ...draft, status: 'preliminary' }]);
      assert.equal(sent.body.result.coreStatus, 'pending_confirmation');
      return { reqId: draft.id as string, projectId: prj.id as string };
    };

    // --- Пользователь A: подтверждение ---
    const a = await register('a@bureau.ru', 'Бюро А');
    const reqA = await submitDraft(a.cookie, 'Объект А');

    // Анкета видна автору ссылки и координатору, чужому представителю — нет
    assert.equal((await staff('GET', '/api/staff/access?status=pending', rep)).json.applications.length, 1);
    assert.equal((await staff('GET', '/api/staff/access?status=pending', other)).json.applications.length, 0);
    assert.equal((await staff('GET', '/api/staff/access?status=pending', coord)).json.applications.length, 1);
    // Чужой представитель решить не может
    assert.equal((await staff('POST', `/api/staff/access/${a.userId}/confirm`, other, {})).status, 403);
    // Несуществующая организация — 404
    assert.equal((await staff('POST', `/api/staff/access/${a.userId}/confirm`, rep, { orgId: 'org-нет' })).status, 404);

    const ok = await staff('POST', `/api/staff/access/${a.userId}/confirm`, rep, { newOrg: { name: 'Бюро А (Сочи)', city: 'Сочи' }, crmId: 'CRM-1' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.promotedRequests, [reqA.reqId]);
    // Повторное подтверждение — 409, данные не меняются
    assert.equal((await staff('POST', `/api/staff/access/${a.userId}/confirm`, rep, {})).status, 409);

    // Проект остался с пользователем и в той же (переименованной) организации; заявка стала submitted и получила срок
    const boot = (await rpcAs(a.cookie, 'fetchCabinetBootstrap', [])).body.result;
    const prjA = boot.projects.find((p: { id: string }) => p.id === reqA.projectId);
    assert.equal(prjA.orgId, boot.currentUser.orgId);
    assert.equal(boot.currentUser.orgName, 'Бюро А (Сочи)');
    assert.ok(!JSON.stringify(boot).includes('CRM-1'), 'номер организации в CRM не должен уходить проектировщику');
    const reqNow = boot.requests.find((r: { id: string }) => r.id === reqA.reqId);
    assert.equal(reqNow.coreStatus, 'submitted');
    assert.ok(Date.parse(reqNow.dueAt) > Date.now(), 'срок принятия идёт с момента подтверждения');

    // --- Пользователь B: отклонение ---
    const b = await register('b@bureau.ru', 'Бюро Б');
    const reqB = await submitDraft(b.cookie, 'Объект Б');
    assert.equal((await staff('POST', `/api/staff/access/${b.userId}/reject`, rep, {})).status, 400, 'причина обязательна');
    const rej = await staff('POST', `/api/staff/access/${b.userId}/reject`, rep, { reason: 'ИНН не найден' });
    assert.equal(rej.status, 200);
    assert.deepEqual(rej.json.closedRequests, [reqB.reqId]);
    assert.equal((await staff('POST', `/api/staff/access/${b.userId}/reject`, rep, { reason: 'ещё раз' })).status, 409);
    // Заявка A (другой организации, уже принятая в работу) не затронута
    const bootA = (await rpcAs(a.cookie, 'fetchCabinetBootstrap', [])).body.result;
    assert.equal(bootA.requests.find((r: { id: string }) => r.id === reqA.reqId).coreStatus, 'submitted');
  } finally {
    if (proc && proc.exitCode === null) {
      await new Promise<void>((resolve) => { proc!.once('exit', () => resolve()); proc!.kill('SIGTERM'); });
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
