import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError,
  DEMO_DEFAULT_PASSWORD,
  can,
  changePassword,
  completeInviteRegistration,
  confirmPasswordReset,
  createInvite,
  fetchAuthOverview,
  fetchCabinetBootstrap,
  listInvites,
  listVisibleEvents,
  registerOtherDeviceSession,
  requestNewInviteLink,
  requestPasswordReset,
  resetMockDb,
  revokeOtherSessions,
  sendInviteVerificationCode,
  setApiSimConfig,
  signInWithPassword,
  signOut,
  switchCurrentUser,
  validateInviteToken,
  verifyInviteEmailCode,
} from './local';

function resetZeroLatency() {
  resetMockDb();
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });
}

test('full personal invite lifecycle: manager creates link -> email verify -> onboarding -> access.granted event -> login', async () => {
  resetZeroLatency();

  // Switch to VEZA manager
  const managerBoot = await switchCurrentUser('u-veza-manager');
  assert.equal(managerBoot.currentUser.role, 'veza_manager');

  // Create partner invite for a new bureau
  const invite = await createInvite({
    email: 'n.gromova@nordvent.ru',
    recipientName: 'Наталья Громова',
    role: 'designer_owner',
    orgId: 'new-org',
    newOrgName: 'ООО «НордВент Проект»',
    newOrgCity: 'Екатеринбург',
    section: 'ОВиК',
  });
  assert.equal(invite.status, 'active');
  assert.equal(invite.orgName, 'ООО «НордВент Проект»');

  // Sign out to act as invited guest opening the link
  await signOut();
  const overview = await fetchAuthOverview();
  assert.equal(overview.authenticated, false);

  // Validate token
  const check = await validateInviteToken(invite.token);
  assert.equal(check.status, 'active');
  assert.equal(check.invite?.orgName, 'ООО «НордВент Проект»');

  // Step 2: Send & verify email code
  const codeResp = await sendInviteVerificationCode(invite.token);
  assert.equal(codeResp.email, 'n.gromova@nordvent.ru');

  await assert.rejects(
    () => verifyInviteEmailCode(invite.token, '000000'),
    (err: unknown) => err instanceof ApiError && err.code === 'VALIDATION',
  );
  const verified = await verifyInviteEmailCode(invite.token, codeResp.demoCode);
  assert.equal(verified.verified, true);

  // Step 3: Complete first login onboarding
  const newUser = await completeInviteRegistration({
    token: invite.token,
    verificationCode: codeResp.demoCode,
    fullName: 'Наталья Громова',
    password: 'StrongPassword2026',
    section: 'ОВиК',
    referralSource: 'Менеджер ВЕЗА',
    consentAccepted: true,
  });

  assert.equal(newUser.email, 'n.gromova@nordvent.ru');
  assert.equal(newUser.orgName, 'ООО «НордВент Проект»');
  assert.equal(newUser.referralSource, 'Менеджер ВЕЗА');
  assert.ok(newUser.accessGrantedAt);

  // Verify «доступ получен» event recorded for metrics & 1C
  const visibleEvents = await listVisibleEvents();
  const accessEvent = visibleEvents.find(
    (e) => e.action === 'access.granted' && e.entityId === newUser.id,
  );
  assert.ok(accessEvent, 'access.granted event must be recorded');
  assert.match(accessEvent.summary, /Доступ получен/);

  // Token is now one-time used
  const recheck = await validateInviteToken(invite.token);
  assert.equal(recheck.status, 'used');

  // Bootstrap works immediately for newly registered user
  const boot = await fetchCabinetBootstrap();
  assert.equal(boot.currentUser.id, newUser.id);

  // Sign out and sign back in with newly set password
  await signOut();
  const signedIn = await signInWithPassword('n.gromova@nordvent.ru', 'StrongPassword2026');
  assert.equal(signedIn.id, newUser.id);
});

test('expired and used invite links show exact status and allow requesting a new link', async () => {
  resetZeroLatency();

  const expiredCheck = await validateInviteToken('expired-link-2026');
  assert.equal(expiredCheck.status, 'expired');
  assert.match(expiredCheck.message, /истёк/i);

  const usedCheck = await validateInviteToken('used-link-2026');
  assert.equal(usedCheck.status, 'used');
  assert.match(usedCheck.message, /использована/i);

  const reqResp = await requestNewInviteLink('expired-link-2026', 'i.petrov@stroyklimat.ru');
  assert.equal(reqResp.ok, true);
  assert.ok(reqResp.managerName.length > 0);

  await switchCurrentUser('u-veza-manager');
  const managerEvents = await listVisibleEvents();
  const reissueEvent = managerEvents.find((e) => e.action === 'invite.reissue_requested');
  assert.ok(reissueEvent);
  assert.equal(reissueEvent.visibility, 'veza_only');
});

test('invite permissions enforce all 7 roles cleanly (designer owner org-scoped, viewer/member/engineer blocked, manager/head/admin full)', async () => {
  resetZeroLatency();

  const boot = await fetchCabinetBootstrap();
  const byRole = (role: string) => boot.users.find((u) => u.role === role)!;

  assert.equal(boot.users.length, 7);
  assert.equal(can(byRole('designer_viewer'), 'invite:read'), false);
  assert.equal(can(byRole('designer_member'), 'invite:read'), false);
  assert.equal(can(byRole('veza_engineer'), 'invite:read'), false);
  assert.equal(can(byRole('designer_owner'), 'invite:create_colleague'), true);
  assert.equal(can(byRole('designer_owner'), 'invite:create_partner'), false);
  assert.equal(can(byRole('veza_manager'), 'invite:create_partner'), true);
  assert.equal(can(byRole('veza_head'), 'invite:create_partner'), true);
  assert.equal(can(byRole('admin'), 'invite:create_partner'), true);

  // Designer owner cannot invite into another org or grant VEZA role
  await switchCurrentUser('u-designer-owner');
  await assert.rejects(
    () =>
      createInvite({
        email: 'x@other.ru',
        role: 'designer_member',
        orgId: 'org-stroyklimat',
      }),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () =>
      createInvite({
        email: 'x@yugproekt.ru',
        role: 'veza_engineer',
        orgId: 'org-yugproekt',
      }),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );

  // Designer viewer cannot list invites
  await switchCurrentUser('u-designer-viewer');
  await assert.rejects(
    () => listInvites(),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );
});

test('password change, password recovery, and multi-device sessions work end-to-end', async () => {
  resetZeroLatency();

  // Change password for designer owner
  await switchCurrentUser('u-designer-owner');
  await assert.rejects(
    () => changePassword('wrong-pass', 'NewPass2026!'),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );
  await changePassword(DEMO_DEFAULT_PASSWORD, 'NewPass2026!');

  await signOut();
  const loggedIn = await signInWithPassword('a.kotova@yugproekt.ru', 'NewPass2026!');
  assert.equal(loggedIn.id, 'u-designer-owner');

  // Register login from another device, then revoke other sessions
  const afterOther = await registerOtherDeviceSession('MacBook Air · Выезд', 'Казань');
  assert.ok(afterOther.length >= 2);
  const afterRevoke = await revokeOtherSessions();
  assert.equal(afterRevoke.length, 1);
  assert.equal(afterRevoke[0].current, true);

  // Password recovery flow
  await signOut();
  const resetReq = await requestPasswordReset('a.kotova@yugproekt.ru');
  await confirmPasswordReset('a.kotova@yugproekt.ru', resetReq.demoCode, 'Recovered2026!');
  const recoveredUser = await signInWithPassword('a.kotova@yugproekt.ru', 'Recovered2026!');
  assert.equal(recoveredUser.id, 'u-designer-owner');
});
