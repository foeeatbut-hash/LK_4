import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUrlWithProject,
  createWorkspaceTab,
  isForeignProjectTab,
  openOrFocusTab,
  parseProjectFromSearch,
  partitionProjectsForMenu,
  pushRecentProject,
  removeTab,
  searchWorkspace,
  togglePinnedProject,
} from './workspaceTabs';
import type { HvacProject } from '../types/hvac';
import { valuesEqual } from './dirtyCompare';

const PROJECTS: HvacProject[] = [
  {
    id: 'p-1',
    name: 'ЖК «Невский Квартал», корп. 4',
    shortName: 'Невский Квартал',
    code: '2026-ОВ-014',
    city: 'Санкт-Петербург',
    stage: 'Стадия П',
    winterDesignTempC: -24,
    deadline: '2026-12-15',
    curatorName: 'Демо Инженер',
    systemsSummary: ['П1', 'В1'],
    description: 'Жилой комплекс',
    color: '#2B7A34',
  },
  {
    id: 'p-2',
    name: 'БЦ «Меридиан»',
    shortName: 'БЦ Меридиан',
    code: '2026-ОВ-088',
    city: 'Москва',
    stage: 'Стадия РД',
    winterDesignTempC: -26,
    deadline: '2026-12-20',
    curatorName: 'Демо Инженер',
    systemsSummary: ['П1'],
    description: 'Бизнес-центр',
    color: '#2563EB',
  },
  {
    id: 'p-3',
    name: 'МЦ «Авиценна»',
    shortName: 'МЦ Авиценна',
    code: '2026-ОВ-205',
    city: 'Казань',
    stage: 'Тендер',
    winterDesignTempC: -31,
    deadline: '2026-12-25',
    curatorName: 'Демо Инженер',
    systemsSummary: ['П1'],
    description: 'Медцентр',
    color: '#D97706',
  },
];

test('switching project does not close or mutate existing open tabs and flags foreign-project tabs', () => {
  const t1 = createWorkspaceTab('requests', 'p-1');
  const t2 = createWorkspaceTab('calculations', 'p-1');

  // Switch active page project from p-1 to p-2
  const currentProjectId = 'p-2';

  // Existing tabs keep their original projectId
  assert.equal(t1.projectId, 'p-1');
  assert.equal(t2.projectId, 'p-1');
  assert.equal(isForeignProjectTab(t1, currentProjectId), true);
  assert.equal(isForeignProjectTab(t1, 'p-1'), false);

  // Opening Requests in new currentProjectId creates a separate tab while preserving p-1 tab
  const { tabs, tab: p2Requests } = openOrFocusTab([t1, t2], 'requests', currentProjectId);
  assert.equal(tabs.length, 3);
  assert.equal(p2Requests.projectId, 'p-2');
  assert.equal(isForeignProjectTab(p2Requests, currentProjectId), false);
  assert.equal(tabs[0].projectId, 'p-1');

  // Focusing existing tab does not duplicate it
  const repeat = openOrFocusTab(tabs, 'requests', 'p-2');
  assert.equal(repeat.tabs.length, 3);
  assert.equal(repeat.tab.id, p2Requests.id);

  // Non-project-scoped sections (profile/invites) are never flagged as foreign
  const profileTab = createWorkspaceTab('profile', 'p-2');
  assert.equal(profileTab.projectId, null);
  assert.equal(isForeignProjectTab(profileTab, 'p-1'), false);

  // Closing leaves at least 1 tab
  assert.equal(removeTab([t1], t1.id).length, 1);
  assert.equal(removeTab(tabs, t1.id).length, 2);
});

test('partitionProjectsForMenu separates current, pinned, recent and filters by search query', () => {
  const pinned = togglePinnedProject([], 'p-3');
  const recent = pushRecentProject(['p-1'], 'p-2');

  const menu = partitionProjectsForMenu(PROJECTS, 'p-1', pinned, recent, '');
  assert.equal(menu.current?.id, 'p-1');
  assert.deepEqual(menu.pinned.map((p) => p.id), ['p-3']);
  assert.deepEqual(menu.recent.map((p) => p.id), ['p-2']);
  assert.equal(menu.totalMatches, 3);

  // Search by city or code
  const filtered = partitionProjectsForMenu(PROJECTS, 'p-1', pinned, recent, 'казань');
  assert.equal(filtered.current, null);
  assert.deepEqual(filtered.pinned.map((p) => p.id), ['p-3']);
  assert.equal(filtered.recent.length, 0);
  assert.equal(filtered.totalMatches, 1);

  // Unpinning returns empty array
  assert.deepEqual(togglePinnedProject(pinned, 'p-3'), []);
});

test('URL project helpers read and write ?project= while preserving other query params', () => {
  assert.equal(parseProjectFromSearch('?autostart=1&project=p-2'), 'p-2');
  assert.equal(parseProjectFromSearch('?autostart=1'), null);

  assert.equal(
    buildUrlWithProject('/', '?autostart=1', 'p-2'),
    '/?autostart=1&project=p-2',
  );
  assert.equal(
    buildUrlWithProject('/', '?autostart=1&project=p-2', null),
    '/?autostart=1',
  );
  assert.equal(
    buildUrlWithProject('/', '?project=p-1', null),
    '/',
  );
});

test('searchWorkspace finds matching projects, sections, and catalog units', () => {
  const hits = searchWorkspace('Меридиан', {
    projects: PROJECTS,
    requests: [],
    calculations: [],
    threads: [],
    catalog: [],
  });
  assert.equal(hits.some((h) => h.kind === 'project' && h.projectId === 'p-2'), true);

  const sectionHits = searchWorkspace('аэродинамика', {
    projects: PROJECTS,
    requests: [],
    calculations: [],
    threads: [],
    catalog: [],
  });
  assert.equal(sectionHits.some((h) => h.kind === 'section' && h.section === 'calculations'), true);
});

test('valuesEqual compares form snapshots by value so reverting edits clears dirty state', () => {
  const initial = { title: 'Приточная П1', airflow: 4500, tags: ['П1'], nested: { b: 2, a: 1 } };
  const edited = { title: 'Приточная П1 изм', airflow: 4500, tags: ['П1'], nested: { a: 1, b: 2 } };
  const reverted = { nested: { a: 1, b: 2 }, tags: ['П1'], airflow: 4500, title: 'Приточная П1' };
  assert.equal(valuesEqual(initial, edited), false);
  assert.equal(valuesEqual(initial, reverted), true);
});
