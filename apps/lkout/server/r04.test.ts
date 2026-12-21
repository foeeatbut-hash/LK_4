import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor } from '@veza/core';
import { INITIAL_PROJECTS } from '../src/data/seedData';
import { EmailCodeGuard, LoginRateLimiter, PasswordResetTokenStore } from './authGuard';

const ROOT = path.resolve(import.meta.dirname, '..');

function lastMailText(dataDir: string): string {
  const file = path.join(dataDir, 'почта.txt');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function lastCodeFromMail(dataDir: string): string {
  const text = lastMailText(dataDir);
  const matches = [...text.matchAll(/код[^:]*:\s*(\d{6})/gi)];
  assert.ok(matches.length > 0, 'Код в почта.txt не найден');
  return matches[matches.length - 1][1];
}

function lastResetTokenFromMail(dataDir: string): string {
  const text = lastMailText(dataDir);
  const matches = [...text.matchAll(/\/cabinet\/reset\?token=([A-Za-z0-9_-]+)/g)];
  assert.ok(matches.length > 0, 'Ссылка сброса в почта.txt не найдена');
  return matches[matches.length - 1][1];
}

test('R04 unit: EmailCodeGuard (10 мин, 5 попыток, пауза 60 с) и PasswordResetTokenStore (32 байта, 1 ч, одноразовый)', () => {
  const guard = new EmailCodeGuard({ ttlMs: 10 * 60_000, cooldownMs: 60_000, maxAttempts: 5 });
  guard.issue('k1', '123456', 1_000);
  assert.equal(guard.canIssue('k1', 30_000).ok, false);
  assert.equal(guard.canIssue('k1', 62_000).ok, true);
  // 5 неверных попыток сжигают код
  for (let i = 0; i < 5; i++) {
    assert.equal(guard.verify('k1', '000000', 2_000).ok, false);
  }
  assert.equal(guard.verify('k1', '123456', 2_000).ok, false);

  const limiter = new LoginRateLimiter({ pairPauseMs: 500, emailPauseMs: 500 });
  for (let i = 0; i < 5; i++) limiter.recordFailure('a@b.ru', '127.0.0.1', 100);
  assert.equal(limiter.check('a@b.ru', '127.0.0.1', 200).blocked, true);
  assert.equal(limiter.check('a@b.ru', '127.0.0.1', 700).blocked, false);

  const resetStore = new PasswordResetTokenStore(3_600_000);
  const rec = resetStore.issue('u1', 'a@b.ru', 1_000);
  assert.ok(rec.token.length >= 40);
  assert.equal(resetStore.consume(rec.token, 1_000 + 3_600_001), null);
  const rec2 = resetStore.issue('u1', 'a@b.ru', 1_000);
  assert.ok(resetStore.consume(rec2.token, 2_000));
  assert.equal(resetStore.consume(rec2.token, 2_000), null);
});

test('R04 e2e: 429 на 6-й попытке, одинаковые ответы, сброс пароля с закрытием сессий, ссылка представителя и отзыв', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-r04-'));
  const port = 4300 + Math.floor(Math.random() * 200);
  const base = `http://127.0.0.1:${port}`;
  let proc: ChildProcess | null = null;

  try {
    proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        LK_DATA_DIR: dataDir,
        LKOUT_LOGIN_PAIR_PAUSE_MS: '350',
        LKOUT_CODE_COOLDOWN_MS: '10',
      },
      stdio: 'ignore',
    });

    for (let i = 0; i < 100; i++) {
      try {
        await fetch(`${base}/api/service/health`);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    const keys = JSON.parse(fs.readFileSync(path.join(dataDir, 'service-keys.json'), 'utf8')) as {
      lkinToLkout: { current: string };
    };
    const staffHeaders = {
      'Content-Type': 'application/json',
      'x-service-key': keys.lkinToLkout.current,
      'x-act-as': encodeActor({ kind: 'staff', staffId: 's-rep', name: 'Представитель', role: 'representative' }),
      'x-request-id': 'r04-rep-1',
    };

    // 1. Создание многоразовой ссылки представителя
    const linkRes = await fetch(`${base}/api/staff/rep-links`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ region: 'Москва', orgHint: 'Проектное бюро' }),
    });
    assert.equal(linkRes.status, 200);
    const linkData = (await linkRes.json()) as { link: { id: string; token: string } };
    const repToken = linkData.link.token;

    // 2. Регистрация проектировщика по ссылке представителя (статус pending)
    const sendCode = await fetch(`${base}/api/rep-links/${repToken}/send-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'repuser@bureau.ru' }),
    });
    assert.equal(sendCode.status, 200);
    await new Promise((r) => setTimeout(r, 80));
    const code = lastCodeFromMail(dataDir);

    const regRes = await fetch(`${base}/api/rep-links/${repToken}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Сергей Проектировщик',
        email: 'repuser@bureau.ru',
        phone: '+79990001122',
        orgName: 'ООО Проект-Юг',
        inn: '7701234567',
        city: 'Краснодар',
        password: 'Password123',
        code,
        consentAccepted: true,
      }),
    });
    assert.equal(regRes.status, 200);
    const regCookie = (regRes.headers.get('set-cookie') ?? '').split(';')[0];
    const regJson = (await regRes.json()) as { user: { id: string; accessStatus: string } };
    assert.equal(regJson.user.accessStatus, 'pending');
    assert.ok(regCookie.startsWith('lk_session='));

    // 3. Пока доступ pending, отправка заявки получает статус pending_confirmation
    const rpc = async (name: string, args: unknown[], cookie = regCookie) => {
      const r = await fetch(`${base}/api/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify({ args }),
      });
      return { status: r.status, text: await r.text(), cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
    };

    const boot1 = await rpc('fetchCabinetBootstrap', []);
    assert.equal(boot1.status, 200);
    const me = JSON.parse(boot1.text).result.currentUser;

    const { id: _dropId, ...projTemplate } = INITIAL_PROJECTS[0];
    const projRes = await rpc('createProject', [{
      ...projTemplate,
      name: 'Объект Представителя',
      orgId: me.orgId,
      orgName: me.orgName,
    }]);
    assert.equal(projRes.status, 200);
    const prjId = JSON.parse(projRes.text).result.id;
    const draftRes = await rpc('createRequestDraft', [prjId]);
    assert.equal(draftRes.status, 200);
    const draftObj = JSON.parse(draftRes.text).result;
    const reqId = draftObj.id;
    const subRes = await rpc('updateRequest', [{ ...draftObj, status: 'submitted' }]);
    assert.equal(subRes.status, 200);
    assert.equal(JSON.parse(subRes.text).result.status, 'pending_confirmation');

    // 4. Подтверждение доступа из LKIN переводит заявку pending_confirmation -> submitted
    const confRes = await fetch(`${base}/api/staff/access/${regJson.user.id}/confirm`, {
      method: 'POST',
      headers: { ...staffHeaders, 'x-request-id': 'r04-conf-1' },
      body: JSON.stringify({ crmId: 'CRM-777' }),
    });
    assert.equal(confRes.status, 200);
    const confJson = (await confRes.json()) as { promotedRequests: string[] };
    assert.deepEqual(confJson.promotedRequests, [reqId]);

    // 5. Одинаковые ответы на известный и неизвестный email при входе и сбросе пароля
    const knownWrong = await rpc('signInWithPassword', ['repuser@bureau.ru', 'wrongpass1'], '');
    const unknownWrong = await rpc('signInWithPassword', ['nobody@bureau.ru', 'wrongpass1'], '');
    assert.equal(knownWrong.status, unknownWrong.status);
    assert.equal(knownWrong.text, unknownWrong.text);

    const resetKnown = await fetch(`${base}/api/auth/reset-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'repuser@bureau.ru' }),
    });
    const resetUnknown = await fetch(`${base}/api/auth/reset-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@bureau.ru' }),
    });
    assert.equal(resetKnown.status, 200);
    assert.equal(resetUnknown.status, 200);
    assert.equal(await resetKnown.text(), await resetUnknown.text());

    // 6. Сброс пароля по одноразовой ссылке закрывает прежние сессии
    await new Promise((r) => setTimeout(r, 80));
    const resetToken = lastResetTokenFromMail(dataDir);
    const confirmReset = await fetch(`${base}/api/auth/reset-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, newPassword: 'NewPassword456' }),
    });
    assert.equal(confirmReset.status, 200);
    // Повторное использование ссылки запрещено
    const reuseReset = await fetch(`${base}/api/auth/reset-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, newPassword: 'AnotherPassword789' }),
    });
    assert.equal(reuseReset.status, 400);
    // Прежняя сессия закрыта
    const afterResetBoot = await rpc('fetchCabinetBootstrap', [], regCookie);
    assert.equal(afterResetBoot.status, 403);

    // 7. 6-я неудачная попытка входа -> 429 TOO_MANY (1 неудача уже была в шаге 5), после паузы вход снова работает
    for (let i = 0; i < 4; i++) {
      const fail = await rpc('signInWithPassword', ['repuser@bureau.ru', 'bad-pass'], '');
      assert.equal(fail.status, 403);
    }
    const sixth = await rpc('signInWithPassword', ['repuser@bureau.ru', 'NewPassword456'], '');
    assert.equal(sixth.status, 429);
    assert.equal(JSON.parse(sixth.text).code, 'TOO_MANY');
    await new Promise((r) => setTimeout(r, 420));
    const okLogin = await rpc('signInWithPassword', ['repuser@bureau.ru', 'NewPassword456'], '');
    assert.equal(okLogin.status, 200);

    // 8. Отклонение анкеты закрывает вход и заявки, а отозванная ссылка не регистрирует
    const rejRes = await fetch(`${base}/api/staff/access/${regJson.user.id}/reject`, {
      method: 'POST',
      headers: { ...staffHeaders, 'x-request-id': 'r04-rej-1' },
      body: JSON.stringify({ reason: 'Не пройдена проверка ИНН' }),
    });
    assert.equal(rejRes.status, 200);
    const blockedLogin = await rpc('signInWithPassword', ['repuser@bureau.ru', 'NewPassword456'], '');
    assert.equal(blockedLogin.status, 403);

    const revRes = await fetch(`${base}/api/staff/rep-links/${linkData.link.id}`, {
      method: 'DELETE',
      headers: { ...staffHeaders, 'x-request-id': 'r04-del-1' },
    });
    assert.equal(revRes.status, 200);
    const deadLink = await fetch(`${base}/api/rep-links/${repToken}/send-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'late@bureau.ru' }),
    });
    assert.equal(deadLink.status, 410);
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
