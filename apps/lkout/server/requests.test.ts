// Сквозные проверки жизненного цикла заявки после аудита: подделка статуса из браузера,
// правка отправленной заявки, лимиты без побочных эффектов, срок «ответим до», доступ и ссылки.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor, type ActorRef } from '@veza/core';
import { INITIAL_PROJECTS } from '../src/data/seedData';

const ROOT = path.resolve(import.meta.dirname, '..');

async function waitUp(url: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`Сервер не поднялся: ${url}`);
}

test('заявка: отправка из кабинета, защита от подделки, лимиты, срок, доступ', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-req-'));
  const extPort = 4800 + Math.floor(Math.random() * 100);
  const intPort = extPort + 1;
  const extBase = `http://127.0.0.1:${extPort}`;
  const intBase = `http://127.0.0.1:${intPort}`;
  let proc: ChildProcess | null = null;
  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
      cwd: ROOT,
      env: { ...process.env, LKOUT_PORT: String(extPort), LKOUT_INTERNAL_PORT: String(intPort), LK_DATA_DIR: dataDir },
      stdio: 'ignore',
    });
    await waitUp(`${intBase}/api/service/health`);
    await waitUp(`${extBase}/api/none`);
    const keys = JSON.parse(fs.readFileSync(path.join(dataDir, 'service-keys.json'), 'utf8')) as {
      lkinToLkout: { current: string };
    };
    const staffKey = keys.lkinToLkout.current;
    const eng: ActorRef = { kind: 'staff', staffId: 's-eng', name: 'Инженер', role: 'engineer' };
    const eng2: ActorRef = { kind: 'staff', staffId: 's-eng2', name: 'Второй инженер', role: 'engineer' };
    const coord: ActorRef = { kind: 'staff', staffId: 's-coord', name: 'Координатор', role: 'coordinator' };
    const rep: ActorRef = { kind: 'staff', staffId: 's-rep', name: 'Представитель', role: 'representative' };
    const rep2: ActorRef = { kind: 'staff', staffId: 's-rep2', name: 'Другой представитель', role: 'representative' };
    const admin: ActorRef = { kind: 'staff', staffId: 's-adm', name: 'Администратор', role: 'admin' };
    const staffCall = async (method: string, apiPath: string, actor: ActorRef, body?: unknown) => {
      const r = await fetch(`${intBase}${apiPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-service-key': staffKey,
          'x-act-as': encodeActor(actor),
          'x-request-id': `rq-${Date.now()}-${Math.random()}`,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: await r.json() };
    };

    // --- регистрация проектировщика ---
    // В режиме двух портов приглашение принимает только внутренний порт (server/index.ts: на внешнем — только без внутреннего сервера).
    const invRes = await fetch(`${intBase}/api/staff/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Staff-Key': fs.readFileSync(path.join(dataDir, 'staff.key'), 'utf8').trim() },
      body: JSON.stringify({ email: 'rq@bureau.ru', name: 'Пётр Проектировщик', org: 'Бюро RQ', city: 'Москва' }),
    });
    const invToken = decodeURIComponent(String((await invRes.json()).link).split('invite=')[1]);
    let cookie = '';
    const rpc = async (name: string, args: unknown[]) => {
      const r = await fetch(`${extBase}/api/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify({ args }),
      });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return { status: r.status, body: await r.json() };
    };
    await rpc('sendInviteVerificationCode', [invToken]);
    await new Promise((r) => setTimeout(r, 80));
    const code = [...fs.readFileSync(path.join(dataDir, 'почта.txt'), 'utf8').matchAll(/код[^:]*:\s*(\d{6})/gi)].pop()![1];
    await rpc('verifyInviteEmailCode', [invToken, code]);
    await rpc('completeInviteRegistration', [{
      token: invToken, verificationCode: code, fullName: 'Пётр Проектировщик', password: 'Password123',
      section: 'ОВиК', referralSource: 'Менеджер ВЕЗА', consentAccepted: true,
    }]);
    const me = (await rpc('fetchCabinetBootstrap', [])).body.result.currentUser;
    const { id: _drop, ...projTpl } = INITIAL_PROJECTS[0];
    const prjId = (await rpc('createProject', [{ ...projTpl, name: 'Объект RQ', orgId: me.orgId, orgName: me.orgName }])).body.result.id;

    // --- 1. Отправка так, как её шлёт кабинет: статус «preliminary» ---
    const draft = (await rpc('createRequestDraft', [prjId])).body.result;
    const items = [
      { id: 'i1', systemTag: 'П1', category: 'ahu', airflowM3h: 5000, pressurePa: 400, quantity: 1 },
      { id: 'i2', systemTag: 'ДУ1', category: 'fan', airflowM3h: 8000, pressurePa: 600, execution: 'дымоудаление', quantity: 1 },
    ];
    const sub = await rpc('updateRequest', [{ ...draft, status: 'preliminary', items, dueAt: '2000-01-01T00:00:00.000Z' }]);
    assert.equal(sub.status, 200);
    const reqId = draft.id;
    // Срок считает сервер (рабочие часы), а не браузер: подставленное значение не принято.
    assert.notEqual(sub.body.result.dueAt, '2000-01-01T00:00:00.000Z');
    assert.ok(Date.parse(sub.body.result.dueAt) > Date.now(), 'срок принятия в будущем');
    assert.equal(sub.body.result.coreStatus, 'submitted');

    const d1 = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(d1.json.request.positions.length, 2, 'позиции созданы при отправке «preliminary»');
    const q1 = await staffCall('GET', '/api/staff/queue?filter=all', eng);
    const card = q1.json.items.find((i: { requestId: string }) => i.requestId === reqId);
    assert.ok(card);
    assert.ok(card.allowed.includes('accept'), 'карточка очереди несёт allowed для кнопки «Принять»');

    // --- 2. Подделка статуса и серверных полей из браузера ---
    const forged = await rpc('updateRequest', [{ ...sub.body.result, status: 'approved', coreStatus: 'approved', approvedVersion: 9, resultVersions: [{ n: 1 }], assignedStaffId: 'evil' }]);
    assert.equal(forged.status, 200);
    const d2 = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(d2.json.request.status, 'submitted');
    assert.equal(d2.json.request.approvedVersion, undefined);
    assert.equal(d2.json.request.assignedStaffId, undefined);
    assert.deepEqual(d2.json.request.resultVersions, []);

    // --- 3. Принято инженером, позиции решены; правка заявки не возвращает их в очередь ---
    assert.equal((await staffCall('POST', `/api/staff/requests/${reqId}/accept`, eng, {})).status, 200);
    const [p1, p2] = d1.json.request.positions;
    assert.equal((await staffCall('POST', `/api/staff/positions/${p1.id}/take`, eng)).status, 200);
    // Чужую позицию в проверке другой инженер не решает
    assert.equal((await staffCall('POST', `/api/staff/positions/${p1.id}/decide`, eng2, { decision: 'verified' })).status, 403);
    assert.equal((await staffCall('POST', `/api/staff/positions/${p1.id}/decide`, eng, { decision: 'verified' })).status, 200);
    // Кривая разница — 400, а не 500
    assert.equal((await staffCall('POST', `/api/staff/positions/${p2.id}/take`, eng)).status, 200);
    const badDiff = await staffCall('POST', `/api/staff/positions/${p2.id}/decide`, eng, { decision: 'corrected', diff: [null], reason: 'x' });
    assert.equal(badDiff.status, 400);
    const longReason = await staffCall('POST', `/api/staff/positions/${p2.id}/decide`, eng, { decision: 'rejected', reason: 'я'.repeat(1001), whatToDo: 'x' });
    assert.equal(longReason.status, 400);

    const current = (await rpc('fetchCabinetBootstrap', [])).body.result.requests.find((r: { id: string }) => r.id === reqId);
    const edit = await rpc('updateRequest', [{ ...current, engineerNote: 'Уточнение к заявке' }]);
    assert.equal(edit.status, 200);
    const d3 = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    const afterEdit = d3.json.request.positions.find((p: { id: string }) => p.id === p1.id);
    assert.equal(afterEdit.status, 'verified', 'правка заявки не сбрасывает решение инженера');
    assert.equal(d3.json.request.status, 'accepted');
    assert.equal(d3.json.request.engineerNote, 'Уточнение к заявке');

    // --- 4. Вопрос и закрытие без текста/причины отклоняются; журнал заявки — только её события ---
    assert.equal((await staffCall('POST', `/api/staff/requests/${reqId}/ask`, eng, {})).status, 400);
    assert.equal((await staffCall('POST', `/api/staff/requests/${reqId}/close`, coord, {})).status, 400);
    assert.ok(d3.json.request.events.every((e: { summary?: string }) => typeof e.summary === 'string'));

    // Срок на паузе: у заявки в waiting_designer «ответим до» нет
    const ask = await staffCall('POST', `/api/staff/requests/${reqId}/ask`, eng, { text: 'Уточните температуру' });
    assert.equal(ask.status, 200);
    const paused = (await rpc('fetchCabinetBootstrap', [])).body.result.requests.find((r: { id: string }) => r.id === reqId);
    assert.equal(paused.dueAt, undefined);
    assert.equal(paused.coreStatus, 'waiting_designer');

    // Отправленную заявку удалить нельзя
    const del = await rpc('deleteRequest', [reqId]);
    assert.equal(del.status, 400);

    // --- 5. Лимит: при отказе заявка остаётся черновиком ---
    assert.equal((await staffCall('PUT', '/api/staff/settings', admin, { limits: { designerActiveRequests: 1 } })).status, 200);
    const draft2 = (await rpc('createRequestDraft', [prjId])).body.result;
    const blocked = await rpc('updateRequest', [{ ...draft2, status: 'preliminary' }]);
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.code, 'LIMIT');
    const after = (await rpc('fetchCabinetBootstrap', [])).body.result.requests.find((r: { id: string }) => r.id === draft2.id);
    assert.equal(after.status, 'draft');
    assert.equal(after.turn, 'designer');

    // --- 6. Ссылки и анкеты: представитель видит только своё ---
    const mine = await staffCall('POST', '/api/staff/rep-links', rep, { region: 'Урал', expiresInDays: 30 });
    assert.equal(mine.status, 200);
    assert.equal((await staffCall('POST', '/api/staff/rep-links', rep, { region: '' })).status, 400);
    assert.equal((await staffCall('POST', '/api/staff/rep-links', rep, { region: 'Урал', expiresInDays: 7 })).status, 400);
    const foreignList = await staffCall('GET', '/api/staff/rep-links', rep2);
    assert.deepEqual(foreignList.json.links, []);
    assert.equal((await staffCall('DELETE', `/api/staff/rep-links/${mine.json.link.id}`, rep2)).status, 404);
    assert.equal((await staffCall('GET', '/api/staff/rep-links', coord)).json.links.length, 1);
    assert.equal((await staffCall('DELETE', `/api/staff/rep-links/${mine.json.link.id}`, rep)).status, 200);
  } finally {
    if (proc && proc.exitCode === null) {
      await new Promise<void>((resolve) => {
        proc!.once('exit', () => resolve());
        proc!.kill('SIGTERM');
      });
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
