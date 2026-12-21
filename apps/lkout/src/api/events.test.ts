import assert from 'node:assert/strict';
import test from 'node:test';
import { EventLog } from './events';
import type { UserProfile } from '../types/domain';
import type { ProjectAccessTarget } from './permissions';

const DESIGNER: UserProfile = {
  id: 'u-d1',
  name: 'Анна Котова',
  initials: 'АК',
  email: 'a@org.ru',
  role: 'designer_owner',
  roleLabel: 'ГИП',
  orgId: 'org-1',
  orgName: 'Югпроект',
};

const ENGINEER: UserProfile = {
  id: 'u-v1',
  name: 'Демо Инженер',
  initials: 'ДИ',
  email: 's@veza.ru',
  role: 'veza_engineer',
  roleLabel: 'Инженер ВЕЗА',
  orgId: 'org-veza',
  orgName: 'ВЕЗА',
};

const PROJECTS: Record<string, ProjectAccessTarget> = {
  p1: { id: 'p1', orgId: 'org-1', ownerUserId: 'u-d1', invitedUserIds: [] },
  p2: { id: 'p2', orgId: 'org-other', ownerUserId: 'u-other', invitedUserIds: [] },
};

test('EventLog records ISO timestamped events with before/after diff and notifies subscribers', () => {
  const log = new EventLog();
  let notifiedCount = 0;
  const unsub = log.subscribe(() => {
    notifiedCount += 1;
  });

  const ev = log.record({
    actor: DESIGNER,
    projectId: 'p1',
    entityKind: 'request',
    entityId: 'req-1',
    action: 'request.updated',
    summary: 'Обновлён расход П1',
    before: { airflowM3h: 4500 },
    after: { airflowM3h: 4510 },
    visibility: 'all',
  });

  unsub();

  assert.equal(notifiedCount, 1);
  assert.match(ev.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(ev.before, { airflowM3h: 4500 });
  assert.deepEqual(ev.after, { airflowM3h: 4510 });
  assert.ok(ev.readBy.includes(DESIGNER.id));
});

test('EventLog filters visibility per user and tracks per-user read state', () => {
  const log = new EventLog();

  const pubEv = log.record({
    actor: ENGINEER,
    projectId: 'p1',
    entityKind: 'message',
    entityId: 'm-1',
    action: 'message.sent',
    summary: 'Ответ инженера по П1',
    visibility: 'all',
  });

  log.record({
    actor: ENGINEER,
    projectId: 'p1',
    entityKind: 'message',
    entityId: 'm-2',
    action: 'message.internal_note',
    summary: 'Внутренний комментарий о себестоимости',
    visibility: 'veza_only',
  });

  log.record({
    actor: ENGINEER,
    projectId: 'p2',
    entityKind: 'project',
    entityId: 'p2',
    action: 'project.updated',
    summary: 'Чужой проект',
    visibility: 'all',
  });

  const designerEvents = log.listVisible(DESIGNER, {
    resolveProject: (id) => PROJECTS[id],
  });
  const vezaEvents = log.listVisible(ENGINEER, {
    resolveProject: (id) => PROJECTS[id],
  });

  assert.equal(designerEvents.length, 1);
  assert.equal(designerEvents[0].id, pubEv.id);
  assert.equal(designerEvents[0].readBy.includes(DESIGNER.id), false);
  assert.equal(vezaEvents.length, 3);

  log.markRead(DESIGNER.id, pubEv.id);
  const afterRead = log.listVisible(DESIGNER, {
    resolveProject: (id) => PROJECTS[id],
  });
  assert.equal(afterRead[0].readBy.includes(DESIGNER.id), true);
});
