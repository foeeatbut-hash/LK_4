// Сквозной сценарий проверки релиза R27 (LKOUT + LKIN + SMTP + браузер).
// Запуск: E2E_PG=postgresql://... npx tsx e2e/release.ts
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

interface SmtpMessage { from: string; to: string[]; raw: string; }
interface SmtpServerHandle { messages: SmtpMessage[]; port: number; stop: () => Promise<void>; }
interface HttpResult<T> { status: number; data: T; cookie: string; }
interface RpcEnvelope<T> { result: T; error?: { code: string; message: string }; }
interface LkinAuthResponse { success: boolean; token?: string; user?: { id: string; symbol: string; role: string }; }
interface LkinProject { id: string; name: string; externalId?: string; externalProjectId?: string; }
interface PortalRepLinkResponse { link: { id: string; token: string }; }
interface RegisterResponse { user: { id: string; email: string; accessStatus: string }; }
interface AccessConfirmResponse { promotedRequests: string[]; }
interface LkoutBootstrap {
  currentUser: { id: string; orgId: string; orgName: string; email: string };
  projects: Array<{ id: string; name: string }>;
  requests: Array<{ id: string; projectId: string; status: string; approvedVersion?: number; [key: string]: unknown }>;
  threads: Array<{ id: string; projectId: string; messages?: Array<{ text?: string; internal?: boolean; [key: string]: unknown }> }>;
}
interface LkoutRequestDraft { id: string; projectId: string; status: string; items: Array<Record<string, unknown>>; }
interface StaffPosition { id: string; systemTag: string; status: string; }
interface StaffRequestDetail {
  request: {
    id: string; status: string; positions: StaffPosition[]; resultVersions: Array<{ n: number }>;
    settingsSnapshot?: { settings?: { verification?: { mode?: string } } };
  };
}
interface StaffQueueResponse { items: Array<{ requestId: string }>; }
interface StaffPublishResponse { version: { n: number }; }

const ROOT = path.resolve(import.meta.dirname, '..');
const LKOUT_DIR = path.join(ROOT, 'apps/lkout');
const LKIN_DIR = path.join(ROOT, 'apps/lkin');
const SHOTS_DIR = path.join(ROOT, 'e2e/screenshots');

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function startSmtpReceiver(): Promise<SmtpServerHandle> {
  const messages: SmtpMessage[] = [];
  const server = net.createServer((socket) => {
    let inData = false;
    let from = '';
    let to: string[] = [];
    let dataBuf = '';
    let lineBuf = '';
    socket.write('220 veza-e2e-smtp ESMTP\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (inData) {
        dataBuf += text;
        const end = dataBuf.indexOf('\r\n.\r\n');
        if (end !== -1) {
          messages.push({ from, to: [...to], raw: dataBuf.slice(0, end) });
          inData = false; dataBuf = ''; from = ''; to = [];
          socket.write('250 OK\r\n');
        }
        return;
      }
      lineBuf += text;
      let idx: number;
      while ((idx = lineBuf.indexOf('\r\n')) !== -1) {
        const line = lineBuf.slice(0, idx);
        lineBuf = lineBuf.slice(idx + 2);
        const up = line.toUpperCase();
        if (up.startsWith('EHLO') || up.startsWith('HELO')) socket.write('250-veza-e2e-smtp\r\n250 OK\r\n');
        else if (up.startsWith('MAIL FROM:')) { from = line.slice(10).trim(); socket.write('250 OK\r\n'); }
        else if (up.startsWith('RCPT TO:')) { to.push(line.slice(8).trim()); socket.write('250 OK\r\n'); }
        else if (up === 'DATA') { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); break; }
        else if (up === 'QUIT') { socket.write('221 Bye\r\n'); socket.end(); return; }
        else socket.write('250 OK\r\n');
      }
    });
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
  return { messages, port, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

async function waitFor<T>(fn: () => Promise<T | null>, label: string, timeoutMs = 20000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const val = await fn(); if (val !== null) return val; } catch { /* retry */ }
    await delay(150);
  }
  throw new Error(`Таймаут ожидания: ${label}`);
}

async function httpJson<T>(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<HttpResult<T>> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  return { status: res.status, data, cookie };
}

function extractSixDigitCode(raw: string): string {
  // Кириллические письма уходят в base64: код ищем в расшифрованном теле, а не в исходном тексте
  const [head, ...rest] = raw.split(/\r?\n\r?\n/);
  const body = rest.join('\n\n');
  const text = /Content-Transfer-Encoding:\s*base64/i.test(head) ? Buffer.from(body, 'base64').toString('utf8') : body.replace(/=\r?\n/g, '');
  const match = text.match(/\b(\d{6})\b/);
  assert.ok(match, `6-значный код не найден в письме:\n${raw.slice(0, 300)}`);
  return match[1];
}

function stopChild(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 5000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
    proc.kill('SIGTERM');
  });
}

async function openTrackedPage(browser: Browser, url: string, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[${url}] console.error: ${msg.text()}`); });
  page.on('pageerror', (err) => { errors.push(`[${url}] pageerror: ${err.message}`); });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  return page;
}

async function main(): Promise<void> {
  const pgUrl = process.env.E2E_PG?.trim();
  assert.ok(pgUrl, 'Укажите строку подключения PostgreSQL в переменной E2E_PG.');

  const lkoutDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veza-e2e-lkout-'));
  const lkinDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veza-e2e-lkin-'));
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const smtp = await startSmtpReceiver();
  const lkoutPort = await getFreePort();
  const lkoutInternalPort = await getFreePort();
  const lkinPort = await getFreePort();

  const lkoutBase = `http://127.0.0.1:${lkoutPort}`;
  const lkoutIntBase = `http://127.0.0.1:${lkoutInternalPort}`;
  const lkinBase = `http://127.0.0.1:${lkinPort}`;

  const keyOutToIn = randomBytes(24).toString('hex');
  const keyInToOut = randomBytes(24).toString('hex');
  const ownerCode = `E2E-${randomBytes(6).toString('hex')}`;
  const ownerPass = 'VezaOwner!2026';

  let lkoutProc: ChildProcess | null = null;
  let lkinProc: ChildProcess | null = null;
  let browser: Browser | null = null;

  try {
    lkoutProc = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: LKOUT_DIR,
      env: {
        ...process.env, LKOUT_DB: 'postgres', DATABASE_URL: process.env.E2E_PG_LKOUT?.trim() || pgUrl,
        LKOUT_TEST_PROFILES: '0', LKOUT_PORT: String(lkoutPort), LKOUT_INTERNAL_PORT: String(lkoutInternalPort),
        LK_DATA_DIR: lkoutDataDir, LK_PUBLIC_URL: lkoutBase, LKIN_URL: lkinBase,
        LKOUT_TO_LKIN_KEY: keyOutToIn, LKIN_TO_LKOUT_KEY: keyInToOut,
        SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_SECURE: 'false', SMTP_FROM: 'no-reply@veza.local',
      },
      stdio: 'pipe',
    });

    lkinProc = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: LKIN_DIR,
      env: {
        ...process.env, LKIN_DB: 'postgres', DATABASE_URL: process.env.E2E_PG_LKIN?.trim() || pgUrl,
        PORT: String(lkinPort), LKIN_DATA_DIR: lkinDataDir,
        LKOUT_URL: lkoutBase, LKOUT_INTERNAL_URL: lkoutIntBase,
        LKOUT_TO_LKIN_KEY: keyOutToIn, LKIN_TO_LKOUT_KEY: keyInToOut,
        LKIN_OWNER_SETUP_CODE: ownerCode, LKIN_TEST_PROFILES: '0', DISABLE_HMR: '1',
      },
      stdio: 'pipe',
    });

    await waitFor(async () => ((await fetch(`${lkoutIntBase}/api/service/health`)).ok ? true : null), 'LKOUT health');
    await waitFor(async () => ((await fetch(`${lkinBase}/api/owner/setup`)).ok ? true : null), 'LKIN health');
    assert.equal((await fetch(`${lkoutBase}/api/staff/queue`)).status, 404);

    const setupRes = await httpJson<LkinAuthResponse>(`${lkinBase}/api/owner/setup`, {
      method: 'POST', body: { code: ownerCode, symbol: 'owner_e2e', name: 'Владелец E2E', password: ownerPass },
    });
    assert.equal(setupRes.status, 200);
    const loginRes = await httpJson<LkinAuthResponse>(`${lkinBase}/api/login`, {
      method: 'POST', body: { symbol: 'owner_e2e', password: ownerPass },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.data.token, 'LKIN не вернул токен авторизации');
    const lkinAuth: Record<string, string> = { Authorization: `Bearer ${loginRes.data.token}` };
    const portalCall = <T>(method: string, subPath: string, body?: unknown): Promise<HttpResult<T>> =>
      httpJson<T>(`${lkinBase}/api/portal${subPath}`, { method, headers: lkinAuth, body });

    const linkRes = await portalCall<PortalRepLinkResponse>('POST', '/rep-links', { region: 'Москва', orgHint: 'Проектное бюро E2E' });
    assert.equal(linkRes.status, 200);
    const repToken = linkRes.data.link.token;
    const designerEmail = `designer-${Date.now()}@bureau.local`;
    assert.equal((await httpJson<{ ok: boolean }>(`${lkoutBase}/api/rep-links/${repToken}/send-code`, { method: 'POST', body: { email: designerEmail } })).status, 200);
    const codeMail = await waitFor(async () => smtp.messages.find((m) => m.to.some((t) => t.includes(designerEmail))) ?? null, 'письмо с кодом');
    const verifyCode = extractSixDigitCode(codeMail.raw);

    const regRes = await httpJson<RegisterResponse>(`${lkoutBase}/api/rep-links/${repToken}/register`, {
      method: 'POST',
      body: { fullName: 'Анна Проектировщик', email: designerEmail, phone: '+79991112233', orgName: 'ООО Проект-Климат', inn: '7701234567', city: 'Москва', password: 'DesignerPass!2026', code: verifyCode, consentAccepted: true },
    });
    assert.equal(regRes.status, 200);
    const designerId = regRes.data.user.id;
    let designerCookie = regRes.cookie;
    const rpc = async <T>(name: string, args: unknown[]): Promise<HttpResult<RpcEnvelope<T>>> => {
      const res = await httpJson<RpcEnvelope<T>>(`${lkoutBase}/api/rpc/${name}`, { method: 'POST', headers: { Cookie: designerCookie }, body: { args } });
      if (res.cookie) designerCookie = res.cookie;
      return res;
    };

    const boot1 = await rpc<LkoutBootstrap>('fetchCabinetBootstrap', []);
    const me = boot1.data.result.currentUser;
    const projectName = `ТЦ Север E2E ${Date.now()}`;
    const prjRes = await rpc<{ id: string; name: string }>('createProject', [{ name: projectName, city: 'Москва', stage: 'Стадия П', deadline: '2026-12-30', curatorName: 'ВЕЗА', description: '', orgId: me.orgId, orgName: me.orgName }]);
    assert.equal(prjRes.status, 200);
    const projectId = prjRes.data.result.id;

    await waitFor(async () => {
      const res = await httpJson<LkinProject[] | { projects?: LkinProject[] }>(`${lkinBase}/api/projects`, { headers: lkinAuth });
      const list = Array.isArray(res.data) ? res.data : (res.data.projects ?? []);
      return list.find((p) => p.name.includes(projectName) || p.externalId === projectId || p.externalProjectId === projectId) ?? null;
    }, 'появление проекта в LKIN');

    const draftRes = await rpc<LkoutRequestDraft>('createRequestDraft', [projectId]);
    const reqId = draftRes.data.result.id;
    const submitRes = await rpc<LkoutRequestDraft>('updateRequest', [{
      ...draftRes.data.result, status: 'submitted',
      items: [
        { id: 'fan-1', systemTag: 'П1', category: 'fan', model: 'ОСА-300', airflowM3h: 4500, pressurePa: 380, quantity: 1 },
        { id: 'dmp-1', systemTag: 'ОЗК1', category: 'fire_damper', execution: 'огнезадерживающий', airflowM3h: 2000, quantity: 2 },
      ],
    }]);
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.data.result.status, 'pending_confirmation');

    const confRes = await portalCall<AccessConfirmResponse>('POST', `/access/${designerId}/confirm`, { crmId: 'CRM-INTERNAL-991' });
    assert.equal(confRes.status, 200);
    assert.ok(confRes.data.promotedRequests.includes(reqId));

    const queueRes = await portalCall<StaffQueueResponse>('GET', '/queue?filter=all');
    assert.ok(queueRes.data.items.some((i) => i.requestId === reqId));

    const det1 = await portalCall<StaffRequestDetail>('GET', `/requests/${reqId}`);
    const [posFan, posDamper] = det1.data.request.positions;
    const snapModeBefore = det1.data.request.settingsSnapshot?.settings?.verification?.mode;

    assert.equal((await portalCall('POST', `/requests/${reqId}/accept`, {})).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posFan.id}/take`, {})).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posFan.id}/decide`, { decision: 'verified' })).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posDamper.id}/take`, {})).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posDamper.id}/decide`, {
      decision: 'corrected', variant: { model: 'КПУ-1Н-EI90' },
      diff: [{ field: 'model', was: 'ОЗК1', now: 'КПУ-1Н-EI90' }],
      reason: 'Уточнён предел огнестойкости EI 90', internalNote: 'СЕКРЕТ_МАРЖА_ВЕЗА_42',
    })).status, 200);

    const pub1 = await portalCall<StaffPublishResponse>('POST', `/requests/${reqId}/publish`, { note: 'Изм. 1' });
    assert.equal(pub1.data.version.n, 1);

    const bootPublished = await rpc<LkoutBootstrap>('fetchCabinetBootstrap', []);
    const serialized = JSON.stringify(bootPublished.data.result);
    assert.ok(!serialized.includes('СЕКРЕТ_МАРЖА_ВЕЗА_42'), 'Утечка внутренней заметки');
    assert.ok(!serialized.includes('CRM-INTERNAL-991'), 'Утечка CRM ID');

    assert.equal((await rpc('returnResult', [reqId, 1, [{ positionId: posDamper.id, text: 'Добавьте привод 24В.' }]])).status, 200);
    assert.equal((await portalCall('POST', `/requests/${reqId}/accept`, {})).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posDamper.id}/take`, {})).status, 200);
    assert.equal((await portalCall('POST', `/positions/${posDamper.id}/decide`, {
      decision: 'corrected', variant: { model: 'КПУ-1Н-EI90-24В' },
      diff: [{ field: 'actuator', was: '220В', now: '24В' }], reason: 'Добавлен привод 24В',
    })).status, 200);
    const pub2 = await portalCall<StaffPublishResponse>('POST', `/requests/${reqId}/publish`, { note: 'Изм. 2' });
    assert.equal(pub2.data.version.n, 2);

    const approveRes = await rpc<{ status: string; approvedVersion: number }>('approveResult', [reqId, 2]);
    assert.equal(approveRes.data.result.status, 'approved');
    assert.equal(approveRes.data.result.approvedVersion, 2);

    assert.equal((await portalCall('PUT', '/settings', { verification: { mode: 'risk' } })).status, 200);
    const detFinal = await portalCall<StaffRequestDetail>('GET', `/requests/${reqId}`);
    assert.equal(detFinal.data.request.settingsSnapshot?.settings?.verification?.mode, snapModeBefore);

    const consoleErrors: string[] = [];
    browser = await chromium.launch({ headless: true });
    const lkoutPage = await openTrackedPage(browser, lkoutBase, consoleErrors);
    await lkoutPage.context().addCookies([{ name: 'lk_session', value: designerCookie.replace('lk_session=', ''), url: lkoutBase }]);
    await lkoutPage.reload({ waitUntil: 'networkidle' });
    assert.ok(!(await lkoutPage.locator('body').innerText()).includes('СЕКРЕТ_МАРЖА_ВЕЗА_42'));
    await lkoutPage.screenshot({ path: path.join(SHOTS_DIR, '01-lkout-approved.png'), fullPage: true });

    const lkinPage = await openTrackedPage(browser, lkinBase, consoleErrors);
    await lkinPage.screenshot({ path: path.join(SHOTS_DIR, '02-lkin-portal.png'), fullPage: true });
    assert.deepEqual(consoleErrors, [], `Ошибки консоли браузера:\n${consoleErrors.join('\n')}`);
    console.log('R27 OK: сквозной сценарий LKOUT + LKIN пройден.');
  } finally {
    await browser?.close();
    await Promise.all([stopChild(lkoutProc), stopChild(lkinProc), smtp.stop()]);
    fs.rmSync(lkoutDataDir, { recursive: true, force: true });
    fs.rmSync(lkinDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error('R27 FAILED:', err); process.exit(1); });
