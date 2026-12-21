// Встроенные тестовые профили: 5 готовых учётных записей проектировщиков разных должностей.
// Включены по умолчанию вне NODE_ENV=production (в т.ч. при LKOUT_DB=mysql);
// на боевом сервере — только явным LKOUT_TEST_PROFILES=1.
// Роли строго проектировщиков (designer_owner, designer_member, designer_viewer) — без ролей сотрудников ВЕЗА.
import type { MockDbState } from '../src/api/mockDb';
import type { EngineeringSection, UserProfile } from '../src/types/domain';

export type DesignerTestRole = 'designer_owner' | 'designer_member' | 'designer_viewer';

export const TEST_ORG = {
  id: 'org-test',
  name: 'ООО «ПроектКлимат Инжиниринг»',
  city: 'Москва',
} as const;

export const TEST_PASSWORD = 'test1234';

export interface TestProfile {
  code: string;
  id: string;
  position: string;
  name: string;
  title: string;
  role: DesignerTestRole;
  roleLabel: string;
  section: EngineeringSection;
  email: string;
  password: string;
}

export interface PublicTestProfile {
  code: string;
  id: string;
  title: string;
  position: string;
  name: string;
  role: DesignerTestRole;
  roleLabel: string;
  section: EngineeringSection;
  orgName: string;
  email: string;
  password: string;
}

export const TEST_PROFILES: readonly TestProfile[] = [
  {
    code: '01',
    id: 'u-test-gip',
    position: 'ГИП (Главный инженер проекта)',
    name: 'Алексей Соколов',
    title: 'ГИП — Алексей Соколов',
    role: 'designer_owner',
    roleLabel: 'Владелец',
    section: 'ОВиК',
    email: 'gip@test.lkout.local',
    password: TEST_PASSWORD,
  },
  {
    code: '02',
    id: 'u-test-lead',
    position: 'Руководитель группы ОВиК',
    name: 'Елена Морозова',
    title: 'Руководитель группы ОВиК — Елена Морозова',
    role: 'designer_owner',
    roleLabel: 'Владелец',
    section: 'ОВиК',
    email: 'lead-ovik@test.lkout.local',
    password: TEST_PASSWORD,
  },
  {
    code: '03',
    id: 'u-test-senior',
    position: 'Ведущий инженер ОВиК',
    name: 'Дмитрий Волков',
    title: 'Ведущий инженер ОВиК — Дмитрий Волков',
    role: 'designer_member',
    roleLabel: 'Участник',
    section: 'ОВиК',
    email: 'engineer-ovik@test.lkout.local',
    password: TEST_PASSWORD,
  },
  {
    code: '04',
    id: 'u-test-designer',
    position: 'Инженер-проектировщик ОВ / ТМ',
    name: 'Ольга Кузнецова',
    title: 'Инженер-проектировщик — Ольга Кузнецова',
    role: 'designer_member',
    roleLabel: 'Участник',
    section: 'Холод',
    email: 'designer-ov@test.lkout.local',
    password: TEST_PASSWORD,
  },
  {
    code: '05',
    id: 'u-test-viewer',
    position: 'Сметчик / Закупки (наблюдатель)',
    name: 'Игорь Петров',
    title: 'Сметчик / Закупки — Игорь Петров',
    role: 'designer_viewer',
    roleLabel: 'Наблюдатель',
    section: 'КП',
    email: 'estimator@test.lkout.local',
    password: TEST_PASSWORD,
  },
];

/** Включены ли тестовые профили: явное значение главнее; без него — выключены только на боевом сервере. */
export function testProfilesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.LKOUT_TEST_PROFILES?.trim().toLowerCase();
  if (raw !== undefined && raw !== '') return ['1', 'true', 'on', 'yes'].includes(raw);
  return env.NODE_ENV?.trim().toLowerCase() !== 'production';
}

/** Вид для окна входа (пароль в тестовом режиме показывается намеренно). */
export function publicTestProfiles(): PublicTestProfile[] {
  return TEST_PROFILES.map((p) => ({
    code: p.code,
    id: p.id,
    title: p.title,
    position: p.position,
    name: p.name,
    role: p.role,
    roleLabel: p.roleLabel,
    section: p.section,
    orgName: TEST_ORG.name,
    email: p.email,
    password: p.password,
  }));
}

/** Создаёт недостающие записи; существующим возвращает известный пароль. Повторный вызов безопасен. */
export function seedTestProfiles(
  db: MockDbState,
  hashPassword: (p: string) => string,
  verifyPassword: (stored: string | undefined, p: string) => boolean,
): void {
  const now = new Date().toISOString();
  const existingOrg = db.organizations.find((o) => o.id === TEST_ORG.id);
  if (!existingOrg) {
    db.organizations.push({ id: TEST_ORG.id, name: TEST_ORG.name, city: TEST_ORG.city, isVeza: false });
  } else {
    existingOrg.name = TEST_ORG.name;
    existingOrg.city = TEST_ORG.city;
  }
  for (const p of TEST_PROFILES) {
    const emailLower = p.email.toLowerCase();
    if (!db.users.some((u) => u.email.toLowerCase() === emailLower || u.id === p.id)) {
      const user: UserProfile = {
        id: p.id,
        name: p.name,
        initials: p.name
          .split(/\s+/)
          .map((w) => w[0])
          .join('')
          .toUpperCase(),
        email: p.email,
        role: p.role,
        roleLabel: `${p.position} · ${TEST_ORG.name}`,
        orgId: TEST_ORG.id,
        orgName: TEST_ORG.name,
        section: p.section,
        emailVerified: true,
        consentAcceptedAt: now,
        accessGrantedAt: now,
      };
      db.users.push(user);
    }
    if (!verifyPassword(db.passwordsByEmail[emailLower], p.password)) {
      db.passwordsByEmail[emailLower] = hashPassword(p.password);
    }
  }
}
