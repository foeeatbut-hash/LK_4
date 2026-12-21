// Интеграционная проверка R05 и R08: два порта (внешний 404 / внутренний 401),
// путь заявки accept -> take -> decide (3 вида) -> publish -> approveResult/returnResult,
// запреты по ролям, неизменность снимка настроек и авто-возврат из waiting_designer.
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

test('R05 & R08: два порта, полный путь заявки, роли, настройки и версии результата', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-r05-'));
  const extPort = 4600 + Math.floor(Math.random() * 150);
  const intPort = extPort + 1;
  const extBase = `http://127.0.0.1:${extPort}`;
  const intBase = `http://127.0.0.1:${intPort}`;

  let proc: ChildProcess | null = null;
  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
      cwd: ROOT,
      env: {
        ...process.env,
        LKOUT_PORT: String(extPort),
        LKOUT_INTERNAL_PORT: String(intPort),
        LK_DATA_DIR: dataDir,
      },
      stdio: 'ignore',
    });

    await waitUp(`${intBase}/api/service/health`);
    await waitUp(`${extBase}/api/none`);

    const keys = JSON.parse(fs.readFileSync(path.join(dataDir, 'service-keys.json'), 'utf8')) as {
      lkinToLkout: { current: string };
    };
    const staffKey = keys.lkinToLkout.current;

    const eng: ActorRef = { kind: 'staff', staffId: 's-eng', name: 'Инженер ВЕЗА', role: 'engineer' };
    const coord: ActorRef = { kind: 'staff', staffId: 's-coord', name: 'Координатор', role: 'coordinator' };
    const rep: ActorRef = { kind: 'staff', staffId: 's-rep', name: 'Представитель', role: 'representative' };
    const admin: ActorRef = { kind: 'staff', staffId: 's-adm', name: 'Администратор', role: 'admin' };

    const staffCall = async (method: string, apiPath: string, actor: ActorRef, body?: unknown) => {
      const r = await fetch(`${intBase}${apiPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-service-key': staffKey,
          'x-act-as': encodeActor(actor),
          'x-request-id': `r05-${Date.now()}-${Math.random()}`,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: await r.json() };
    };

    // 1. Внешний порт: /api/staff/queue -> 404; внутренний порт без ключа -> 401 SERVICE_KEY
    const extStaff = await fetch(`${extBase}/api/staff/queue`);
    assert.equal(extStaff.status, 404);
    const extService = await fetch(`${extBase}/api/service/events`, { method: 'POST' });
    assert.equal(extService.status, 404);

    const noKeyInt = await fetch(`${intBase}/api/staff/queue`, {
      headers: { 'x-act-as': encodeActor(eng) },
    });
    assert.equal(noKeyInt.status, 401);
    assert.equal((await noKeyInt.json()).code, 'SERVICE_KEY');

    // 2. Регистрируем проектировщика и отправляем заявку с 3 позициями
    // В режиме двух портов приглашение принимает только внутренний порт (server/index.ts: на внешнем — только без внутреннего сервера).
    const invRes = await fetch(`${intBase}/api/staff/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Staff-Key': fs.readFileSync(path.join(dataDir, 'staff.key'), 'utf8').trim(),
      },
      body: JSON.stringify({ email: 'r05@bureau.ru', name: 'Иван Проектировщик', org: 'Бюро R05', city: 'Москва' }),
    });
    assert.equal(invRes.status, 200);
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
    const mailTxt = fs.readFileSync(path.join(dataDir, 'почта.txt'), 'utf8');
    const code = [...mailTxt.matchAll(/код[^:]*:\s*(\d{6})/gi)].pop()![1];
    await rpc('verifyInviteEmailCode', [invToken, code]);
    await rpc('completeInviteRegistration', [{
      token: invToken,
      verificationCode: code,
      fullName: 'Иван Проектировщик',
      password: 'Password123',
      section: 'ОВиК',
      referralSource: 'Менеджер ВЕЗА',
      consentAccepted: true,
    }]);

    const boot = await rpc('fetchCabinetBootstrap', []);
    const me = boot.body.result.currentUser;
    const { id: _drop, ...projTpl } = INITIAL_PROJECTS[0];
    const prj = await rpc('createProject', [{ ...projTpl, name: 'Объект R05', orgId: me.orgId, orgName: me.orgName }]);
    const prjId = prj.body.result.id;

    const draft = (await rpc('createRequestDraft', [prjId])).body.result;
    const reqWith3Items = {
      ...draft,
      status: 'submitted',
      items: [
        { id: 'i1', systemTag: 'П1', category: 'ahu', airflowM3h: 5000, pressurePa: 400, quantity: 1 },
        { id: 'i2', systemTag: 'ДУ1', category: 'fan', airflowM3h: 8000, pressurePa: 600, execution: 'дымоудаление', quantity: 1 },
        { id: 'i3', systemTag: 'В1', category: 'fan', airflowM3h: 3000, pressurePa: 300, quantity: 1 },
      ],
    };
    const subRes = await rpc('updateRequest', [reqWith3Items]);
    assert.equal(subRes.status, 200);
    const reqId = draft.id;

    // 3. Проверка очереди и карточки заявки
    const qRes = await staffCall('GET', '/api/staff/queue?filter=all', eng);
    assert.equal(qRes.status, 200);
    assert.ok(qRes.json.items.some((i: any) => i.requestId === reqId));

    const detail1 = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(detail1.status, 200);
    assert.equal(detail1.json.request.positions.length, 3);
    const snapModeBefore = detail1.json.request.settingsSnapshot.settings.verification.mode;

    // 4. Изменение настроек: engineer -> 403, admin -> 200; снимок отправленной заявки не меняется
    const engSet = await staffCall('PUT', '/api/staff/settings', eng, { verification: { mode: 'risk' } });
    assert.equal(engSet.status, 403);
    const admSet = await staffCall('PUT', '/api/staff/settings', admin, { verification: { mode: 'risk' } });
    assert.equal(admSet.status, 200);
    const detailAfterSet = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(detailAfterSet.json.request.settingsSnapshot.settings.verification.mode, snapModeBefore);

    // 5. Запреты по ролям и неразрешённый переход -> 409
    const engAssign = await staffCall('POST', `/api/staff/requests/${reqId}/assign`, eng, { staffId: 's-eng', name: 'Инженер' });
    assert.equal(engAssign.status, 403);
    const coordAssign = await staffCall('POST', `/api/staff/requests/${reqId}/assign`, coord, { staffId: 's-eng', name: 'Инженер' });
    assert.equal(coordAssign.status, 200);

    // Нельзя публиковать до принятия (submitted -> published запрещён ядром)
    const badPub = await staffCall('POST', `/api/staff/requests/${reqId}/publish`, eng, {});
    assert.equal(badPub.status, 400); // NOTHING_TO_PUBLISH

    // accept -> accepted
    const acc = await staffCall('POST', `/api/staff/requests/${reqId}/accept`, eng, {});
    assert.equal(acc.status, 200);
    // Повторный accept -> 409 TRANSITION
    const dupAcc = await staffCall('POST', `/api/staff/requests/${reqId}/accept`, eng, {});
    assert.equal(dupAcc.status, 409);
    assert.equal(dupAcc.json.code, 'TRANSITION');

    // 6. Вопрос проектировщику -> waiting_designer -> ответ проектировщика -> accepted
    const ask = await staffCall('POST', `/api/staff/requests/${reqId}/ask`, eng, { text: 'Уточните давление' });
    assert.equal(ask.status, 200);
    assert.equal(ask.json.request.status, 'waiting_designer');

    const bootAfterAsk = await rpc('fetchCabinetBootstrap', []);
    const threadId = bootAfterAsk.body.result.threads.find((t: any) => t.projectId === prjId).id;
    const reply = await rpc('sendMessage', [threadId, 'Давление 600 Па']);
    assert.equal(reply.status, 200);
    const afterReply = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(afterReply.json.request.status, 'accepted');

    // 7. Позиции: representative не может decide (403); engineer делает take + decide (все 3 вида)
    const [p1, p2, p3] = detail1.json.request.positions;
    const repDecide = await staffCall('POST', `/api/staff/positions/${p1.id}/decide`, rep, { decision: 'verified' });
    assert.equal(repDecide.status, 403);

    assert.equal((await staffCall('POST', `/api/staff/positions/${p1.id}/take`, eng)).status, 200);
    assert.equal((await staffCall('POST', `/api/staff/positions/${p1.id}/decide`, eng, { decision: 'verified' })).status, 200);

    // Публикуем v1 (частичный результат: p2 и p3 ещё waiting) -> approveResult обязан отказать!
    const pub1 = await staffCall('POST', `/api/staff/requests/${reqId}/publish`, eng, { note: 'Частичный' });
    assert.equal(pub1.status, 200);
    assert.equal(pub1.json.version.n, 1);
    const v1Json = JSON.stringify(pub1.json.version);

    const approveWaiting = await rpc('approveResult', [reqId, 1]);
    assert.equal(approveWaiting.status, 400);

    // Возврат без комментариев -> отказ; с комментарием -> returned
    const badRet = await rpc('returnResult', [reqId, 1, []]);
    assert.equal(badRet.status, 400);
    const okRet = await rpc('returnResult', [reqId, 1, [{ positionId: p2.id, text: 'Прошу проверить ДУ1' }]]);
    assert.equal(okRet.status, 200);

    // Принимаем возвращённую заявку, решаем p2 (corrected) и p3 (rejected), публикуем v2
    assert.equal((await staffCall('POST', `/api/staff/requests/${reqId}/accept`, eng)).status, 200);
    assert.equal((await staffCall('POST', `/api/staff/positions/${p2.id}/take`, eng)).status, 200);
    assert.equal(
      (await staffCall('POST', `/api/staff/positions/${p2.id}/decide`, eng, {
        decision: 'corrected',
        variant: { model: 'ОСА-300-ДУ' },
        diff: [{ field: 'model', was: '—', now: 'ОСА-300-ДУ' }],
        reason: 'Подбор для дымоудаления',
      })).status,
      200,
    );
    assert.equal((await staffCall('POST', `/api/staff/positions/${p3.id}/take`, eng)).status, 200);
    assert.equal(
      (await staffCall('POST', `/api/staff/positions/${p3.id}/decide`, eng, {
        decision: 'rejected',
        reason: 'Не указана температура',
        whatToDo: 'Укажите расчётную температуру воздуха',
      })).status,
      200,
    );

    const pub2 = await staffCall('POST', `/api/staff/requests/${reqId}/publish`, eng, { note: 'Изм. 2' });
    assert.equal(pub2.status, 200);
    assert.equal(pub2.json.version.n, 2);

    // Первая версия не изменилась
    const detFinal = await staffCall('GET', `/api/staff/requests/${reqId}`, eng);
    assert.equal(JSON.stringify(detFinal.json.request.resultVersions[0]), v1Json);

    // Принять не последнюю версию (1) -> отказ; принять последнюю (2) -> approved
    assert.equal((await rpc('approveResult', [reqId, 1])).status, 400);
    const okApprove = await rpc('approveResult', [reqId, 2]);
    assert.equal(okApprove.status, 200);
    assert.equal(okApprove.body.result.status, 'approved');
    assert.equal(okApprove.body.result.approvedVersion, 2);

    // Запасная лента событий /api/staff/events работает
    const evs = await staffCall('GET', '/api/staff/events?limit=10', eng);
    assert.equal(evs.status, 200);
    assert.ok(evs.json.events.length > 0);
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
