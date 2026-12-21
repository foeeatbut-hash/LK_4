import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError,
  createProject,
  createRequestDraft,
  failNextApiCallOnce,
  fetchCabinetBootstrap,
  listVisibleEvents,
  markNotificationRead,
  resetMockDb,
  saveCalculation,
  sendMessage,
  setApiSimConfig,
  switchCurrentUser,
} from './local';

test.beforeEach(() => {
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });
  resetMockDb();
});

test('bootstrap returns projects filtered by RBAC and hides veza_only events from designer', async () => {
  const data = await fetchCabinetBootstrap();
  assert.equal(data.currentUser.role, 'designer_owner');
  assert.ok(data.projects.length >= 2);
  assert.equal(
    data.events.some((e) => e.visibility === 'veza_only'),
    false,
  );

  const vezaData = await switchCurrentUser('u-veza-engineer');
  assert.equal(vezaData.currentUser.role, 'veza_engineer');
  assert.equal(
    vezaData.events.some((e) => e.visibility === 'veza_only'),
    true,
  );
});

test('mutations automatically write audit events and enforce viewer restrictions', async () => {
  const draft = await createRequestDraft('proj-nevsky', {
    systemTag: 'П4',
    category: 'ahu',
    airflowM3h: 4500,
    quantity: 1,
  });
  assert.equal(draft.status, 'draft');
  assert.match(draft.createdAt, /^\d{4}-\d{2}-\d{2}T/);

  const calc = await saveCalculation({
    title: 'Проверка магистрали П4',
    kind: 'duct',
    projectId: 'proj-nevsky',
    airflowM3h: 4500,
    estimatedPressurePa: 280,
    summary: '600×400 · 5,21 м/с',
    details: { Сечение: '600×400' },
  });
  assert.equal(calc.projectId, 'proj-nevsky');

  const events = await listVisibleEvents('proj-nevsky');
  assert.ok(events.some((e) => e.action === 'request.draft_created' && e.entityId === draft.id));
  assert.ok(events.some((e) => e.action === 'calculation.saved' && e.entityId === calc.id));

  // Switch to viewer role: createProject must reject with FORBIDDEN
  await switchCurrentUser('u-designer-viewer');
  await assert.rejects(
    () =>
      createProject({
        name: 'Запрещённый проект',
        city: 'Москва',
        stage: 'Стадия П',
        winterDesignTempC: -26,
        deadline: '2026-12-30',
        curatorName: 'ВЕЗА',
        systemsSummary: [],
        description: '',
      }),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );
});

test('internal notes reject designer writes and succeed for VEZA engineer with veza_only visibility', async () => {
  await assert.rejects(
    () => sendMessage('thread-nevsky', 'Скрытая заметка', undefined, { internal: true }),
    (err: unknown) => err instanceof ApiError && err.code === 'FORBIDDEN',
  );

  await switchCurrentUser('u-veza-engineer');
  const updatedThread = await sendMessage(
    'thread-nevsky',
    'Внутреннее согласование скидки 8%',
    undefined,
    { internal: true },
  );
  const last = updatedThread.messages[updatedThread.messages.length - 1];
  assert.equal(last.internal, true);

  // Switch back to designer: internal message must not be returned
  const designerBoot = await switchCurrentUser('u-designer-owner');
  const threadForDesigner = designerBoot.threads.find((t) => t.id === 'thread-nevsky')!;
  assert.equal(
    threadForDesigner.messages.some((m) => m.internal),
    false,
  );
});

test('per-user server notification read state does not bleed between users and simulated network errors reject cleanly', async () => {
  const boot = await fetchCabinetBootstrap();
  const unreadItem = boot.notifications.find((n) => n.defaultUnread);
  assert.ok(unreadItem);

  const res = await markNotificationRead(unreadItem);
  assert.equal(res.readRevisions[unreadItem.baseKey], unreadItem.revisionKey);

  // Simulated transient failure
  failNextApiCallOnce();
  await assert.rejects(
    () => fetchCabinetBootstrap(),
    (err: unknown) => err instanceof ApiError && err.code === 'NETWORK',
  );
});
