import assert from 'node:assert/strict';
import test from 'node:test';
import { can, type ProjectAccessTarget } from './permissions';
import type { UserProfile } from '../types/domain';

const DESIGNER_OWNER: UserProfile = {
  id: 'u-1',
  name: 'Анна Котова',
  initials: 'АК',
  email: 'a@org1.ru',
  role: 'designer_owner',
  roleLabel: 'ГИП',
  orgId: 'org-1',
  orgName: 'Орг 1',
};

const DESIGNER_VIEWER: UserProfile = {
  id: 'u-2',
  name: 'Павел Рябов',
  initials: 'ПР',
  email: 'p@org1.ru',
  role: 'designer_viewer',
  roleLabel: 'Наблюдатель',
  orgId: 'org-1',
  orgName: 'Орг 1',
};

const OTHER_ORG_DESIGNER: UserProfile = {
  id: 'u-3',
  name: 'Игорь Белов',
  initials: 'ИБ',
  email: 'i@org2.ru',
  role: 'designer_member',
  roleLabel: 'Инженер',
  orgId: 'org-2',
  orgName: 'Орг 2',
};

const VEZA_ENGINEER: UserProfile = {
  id: 'u-veza-1',
  name: 'Демо Инженер',
  initials: 'ДИ',
  email: 's@veza.ru',
  role: 'veza_engineer',
  roleLabel: 'Инженер ВЕЗА',
  orgId: 'org-veza',
  orgName: 'ВЕЗА',
  section: 'ОВиК',
};

const VEZA_MANAGER: UserProfile = {
  id: 'u-veza-2',
  name: 'Демо Менеджер',
  initials: 'ДМ',
  email: 'e@veza.ru',
  role: 'veza_manager',
  roleLabel: 'Менеджер ВЕЗА',
  orgId: 'org-veza',
  orgName: 'ВЕЗА',
};

const PROJECT_ORG1: ProjectAccessTarget = {
  id: 'p-1',
  orgId: 'org-1',
  ownerUserId: 'u-1',
  invitedUserIds: ['u-2'],
};

const PROJECT_ORG2_INVITED: ProjectAccessTarget = {
  id: 'p-2',
  orgId: 'org-2',
  ownerUserId: 'u-3',
  invitedUserIds: ['u-1'],
};

const PROJECT_ORG2_PRIVATE: ProjectAccessTarget = {
  id: 'p-3',
  orgId: 'org-2',
  ownerUserId: 'u-3',
  invitedUserIds: [],
};

test('designer sees own organization projects and explicitly invited projects, never foreign private ones', () => {
  assert.equal(can(DESIGNER_OWNER, 'project:read', PROJECT_ORG1), true);
  assert.equal(can(DESIGNER_OWNER, 'project:read', PROJECT_ORG2_INVITED), true);
  assert.equal(can(DESIGNER_OWNER, 'project:read', PROJECT_ORG2_PRIVATE), false);
  assert.equal(can(OTHER_ORG_DESIGNER, 'project:read', PROJECT_ORG1), false);
});

test('designer_viewer can read own org project but cannot edit, create, or delete', () => {
  assert.equal(can(DESIGNER_VIEWER, 'project:read', PROJECT_ORG1), true);
  assert.equal(can(DESIGNER_VIEWER, 'project:edit', PROJECT_ORG1), false);
  assert.equal(can(DESIGNER_VIEWER, 'request:write', PROJECT_ORG1), false);
  assert.equal(can(DESIGNER_VIEWER, 'calc:write', PROJECT_ORG1), false);
  assert.equal(can(DESIGNER_VIEWER, 'project:create'), false);
  assert.equal(can(DESIGNER_VIEWER, 'project:delete', PROJECT_ORG1), false);
});

test('internal notes, prices, VEZA folder, and 1C CRM are restricted strictly to VEZA staff', () => {
  for (const designer of [DESIGNER_OWNER, DESIGNER_VIEWER, OTHER_ORG_DESIGNER]) {
    assert.equal(can(designer, 'internal_note:read'), false);
    assert.equal(can(designer, 'internal_note:write'), false);
    assert.equal(can(designer, 'prices:read'), false);
    assert.equal(can(designer, 'veza_folder:read'), false);
    assert.equal(can(designer, 'crm_1c:read'), false);
    assert.equal(can(designer, 'verification:review'), false);
    assert.equal(can(designer, 'metrics:read'), false);
  }

  assert.equal(can(VEZA_ENGINEER, 'internal_note:read'), true);
  assert.equal(can(VEZA_ENGINEER, 'internal_note:write'), true);
  assert.equal(can(VEZA_ENGINEER, 'prices:read'), true);
  assert.equal(can(VEZA_ENGINEER, 'veza_folder:read'), true);
  assert.equal(can(VEZA_ENGINEER, 'verification:review'), true);
  assert.equal(can(VEZA_ENGINEER, 'metrics:read'), false);

  assert.equal(can(VEZA_MANAGER, 'metrics:read'), true);
  assert.equal(can(VEZA_MANAGER, 'crm_1c:read'), true);
  assert.equal(can(VEZA_MANAGER, 'project:read', PROJECT_ORG2_PRIVATE), true);
});

test('event visibility enforces all, veza_only, and author_only rules', () => {
  assert.equal(
    can(DESIGNER_OWNER, 'event:read', {
      actorId: VEZA_ENGINEER.id,
      visibility: 'all',
      project: PROJECT_ORG1,
    }),
    true,
  );
  assert.equal(
    can(DESIGNER_OWNER, 'event:read', {
      actorId: VEZA_ENGINEER.id,
      visibility: 'veza_only',
      project: PROJECT_ORG1,
    }),
    false,
  );
  assert.equal(
    can(VEZA_ENGINEER, 'event:read', {
      actorId: VEZA_MANAGER.id,
      visibility: 'veza_only',
      project: PROJECT_ORG1,
    }),
    true,
  );
  assert.equal(
    can(DESIGNER_OWNER, 'event:read', {
      actorId: DESIGNER_OWNER.id,
      visibility: 'author_only',
      project: PROJECT_ORG1,
    }),
    true,
  );
  assert.equal(
    can(DESIGNER_VIEWER, 'event:read', {
      actorId: DESIGNER_OWNER.id,
      visibility: 'author_only',
      project: PROJECT_ORG1,
    }),
    false,
  );
});
