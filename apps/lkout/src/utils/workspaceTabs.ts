import type {
  ChatThread,
  HvacProject,
  SavedCalculation,
  SelectionRequest,
  VezaCatalogUnit,
  WorkspaceSection,
} from '../types/hvac';

export interface WorkspaceTab {
  id: string;
  section: WorkspaceSection;
  /** Project bound to this tab when it was opened; null = «Без проекта» / global. */
  projectId: string | null;
}

/** Sections that are scoped to a project context when opened as workspace tabs. */
const PROJECT_SCOPED_SECTIONS = new Set<WorkspaceSection>([
  'summary',
  'projects',
  'project_settings',
  'calculations',
  'selection',
  'equipment',
  'requests',
  'communication',
]);

export function isProjectScopedSection(section: WorkspaceSection): boolean {
  return PROJECT_SCOPED_SECTIONS.has(section);
}

export function makeTabId(section: WorkspaceSection, projectId: string | null): string {
  if (!isProjectScopedSection(section)) {
    return `${section}:global`;
  }
  return `${section}:${projectId ?? 'none'}`;
}

export function createWorkspaceTab(
  section: WorkspaceSection,
  projectId: string | null,
): WorkspaceTab {
  const boundProjectId = isProjectScopedSection(section) ? projectId : null;
  return {
    id: makeTabId(section, boundProjectId),
    section,
    projectId: boundProjectId,
  };
}

/**
 * Opens or focuses a tab for (section, currentProjectId) without closing or
 * mutating any already-open tabs from other projects.
 */
export function openOrFocusTab(
  tabs: WorkspaceTab[],
  section: WorkspaceSection,
  currentProjectId: string | null,
): { tabs: WorkspaceTab[]; tab: WorkspaceTab } {
  const nextTab = createWorkspaceTab(section, currentProjectId);
  const existing = tabs.find((t) => t.id === nextTab.id);
  if (existing) {
    return { tabs, tab: existing };
  }
  return { tabs: [...tabs, nextTab], tab: nextTab };
}

/**
 * Returns true when an open tab belongs to a different project than the active
 * page-wide current project (and therefore should show the foreign-project strip).
 */
export function isForeignProjectTab(
  tab: WorkspaceTab | undefined,
  currentProjectId: string | null,
): boolean {
  if (!tab || !isProjectScopedSection(tab.section)) return false;
  if (tab.projectId === null && currentProjectId === null) return false;
  return tab.projectId !== currentProjectId;
}

export function removeTab(
  tabs: WorkspaceTab[],
  tabId: string,
): WorkspaceTab[] {
  if (tabs.length <= 1) return tabs;
  return tabs.filter((t) => t.id !== tabId);
}

/**
 * Partitions projects for the 400px Project Menu (§1.1):
 * - current project (separate top card)
 * - pinned projects (excluding current)
 * - recent projects (ordered by recency, excluding current & pinned)
 * Supports live Russian/code/city search filtering.
 */
export interface PartitionedProjectMenu {
  current: HvacProject | null;
  pinned: HvacProject[];
  recent: HvacProject[];
  totalMatches: number;
}

export function partitionProjectsForMenu(
  projects: HvacProject[],
  currentProjectId: string | null,
  pinnedIds: string[],
  recentIds: string[],
  searchQuery = '',
): PartitionedProjectMenu {
  const q = searchQuery.trim().toLowerCase();
  const matches = (p: HvacProject): boolean => {
    if (!q) return true;
    const haystack = `${p.name} ${p.shortName ?? ''} ${p.code ?? ''} ${p.city} ${p.stage}`.toLowerCase();
    return haystack.includes(q);
  };

  const currentProject = projects.find((p) => p.id === currentProjectId) ?? null;
  const current = currentProject && matches(currentProject) ? currentProject : null;

  const pinnedSet = new Set(pinnedIds);
  const pinned: HvacProject[] = [];
  const rest: HvacProject[] = [];

  for (const p of projects) {
    if (p.id === currentProjectId) continue;
    if (!matches(p)) continue;
    if (pinnedSet.has(p.id)) {
      pinned.push(p);
    } else {
      rest.push(p);
    }
  }

  // Sort recent by explicit recentIds order, falling back to original order
  const recentRank = new Map(recentIds.map((id, idx) => [id, idx]));
  const recent = [...rest].sort((a, b) => {
    const ra = recentRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rb = recentRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });

  const totalMatches = (current ? 1 : 0) + pinned.length + recent.length;
  return { current, pinned, recent, totalMatches };
}

export function togglePinnedProject(pinnedIds: string[], projectId: string): string[] {
  return pinnedIds.includes(projectId)
    ? pinnedIds.filter((id) => id !== projectId)
    : [projectId, ...pinnedIds];
}

export function pushRecentProject(recentIds: string[], projectId: string | null): string[] {
  if (!projectId) return recentIds;
  return [projectId, ...recentIds.filter((id) => id !== projectId)].slice(0, 8);
}

/** URL `?project=<id>` helpers (Step 1.2: «адрес содержит проект»). */
export function parseProjectFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get('project');
  if (!raw || raw === 'none') return null;
  return raw;
}

export function hasExplicitNoProjectInSearch(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get('project') === 'none';
}

export function buildUrlWithProject(
  pathname: string,
  search: string,
  projectId: string | null,
): string {
  const params = new URLSearchParams(search);
  if (projectId) {
    params.set('project', projectId);
  } else {
    params.delete('project');
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** Global Command Search (Ctrl+K) across cabinet entities. */
export type SearchHitKind = 'project' | 'request' | 'calculation' | 'thread' | 'catalog' | 'section';

export interface GlobalSearchHit {
  id: string;
  kind: SearchHitKind;
  title: string;
  subtitle: string;
  projectId?: string;
  requestId?: string;
  threadId?: string;
  section?: WorkspaceSection;
}

export function searchWorkspace(
  query: string,
  input: {
    projects: HvacProject[];
    requests: SelectionRequest[];
    calculations: SavedCalculation[];
    threads: ChatThread[];
    catalog: VezaCatalogUnit[];
  },
): GlobalSearchHit[] {
  const q = query.trim().toLowerCase();
  const hits: GlobalSearchHit[] = [];

  const sectionShortcuts: { section: WorkspaceSection; title: string; subtitle: string; keys: string }[] = [
    { section: 'summary', title: 'Сводка', subtitle: 'Ход за вами, черновики, лента событий', keys: 'сводка главная лента' },
    { section: 'projects', title: 'Проекты', subtitle: 'Список объектов, стадии, параметры', keys: 'проекты объекты стадии' },
    { section: 'calculations', title: 'Расчёты ОВиК', subtitle: 'Воздухообмен, аэродинамика, нагрев', keys: 'расчёты овик воздуховод калорифер аэродинамика' },
    { section: 'selection', title: 'Подбор оборудования', subtitle: 'ВЕРОСА, ВРАН, клапаны, завесы', keys: 'подбор каталог вероса вран' },
    { section: 'equipment', title: 'Оборудование, ХОВС и Спецификация', subtitle: 'Позиции проекта, ГОСТ 21.602, ГОСТ 21.110, Excel/PDF', keys: 'оборудование позиции ховс спецификация гост excel pdf' },
    { section: 'requests', title: 'Заявки и черновики', subtitle: 'Предварительные и точные заявки на подбор', keys: 'заявки черновики ткп' },
    { section: 'communication', title: 'Сообщения ВЕЗА', subtitle: 'Переписка с инженером и менеджером', keys: 'сообщения чат переписка инженер' },
  ];

  for (const s of sectionShortcuts) {
    if (!q || `${s.title} ${s.subtitle} ${s.keys}`.toLowerCase().includes(q)) {
      hits.push({
        id: `sec-${s.section}`,
        kind: 'section',
        title: s.title,
        subtitle: s.subtitle,
        section: s.section,
      });
    }
  }

  for (const p of input.projects) {
    const hay = `${p.name} ${p.shortName ?? ''} ${p.code ?? ''} ${p.city} ${p.stage}`.toLowerCase();
    if (!q || hay.includes(q)) {
      hits.push({
        id: `proj-${p.id}`,
        kind: 'project',
        title: p.shortName || p.name,
        subtitle: `${p.code ? `${p.code} · ` : ''}${p.city} · ${p.stage}`,
        projectId: p.id,
        section: 'summary',
      });
    }
  }

  for (const r of input.requests) {
    const hay = `${r.code} ${r.title} ${r.items.map((i) => `${i.systemTag} ${i.modelHint ?? ''}`).join(' ')}`.toLowerCase();
    if (!q || hay.includes(q)) {
      hits.push({
        id: `req-${r.id}`,
        kind: 'request',
        title: `${r.code} · ${r.title}`,
        subtitle: `Заявка · ${r.items.length} поз.`,
        projectId: r.projectId,
        requestId: r.id,
        section: 'requests',
      });
    }
  }

  for (const c of input.calculations) {
    const hay = `${c.title} ${c.summary} ${c.kind}`.toLowerCase();
    if (!q || hay.includes(q)) {
      hits.push({
        id: `calc-${c.id}`,
        kind: 'calculation',
        title: c.title,
        subtitle: c.summary,
        projectId: c.projectId,
        section: 'calculations',
      });
    }
  }

  for (const t of input.threads) {
    const hay = `${t.subject} ${t.vezaSpecialist} ${t.messages.map((m) => m.text).join(' ')}`.toLowerCase();
    if (!q || hay.includes(q)) {
      hits.push({
        id: `thr-${t.id}`,
        kind: 'thread',
        title: t.subject,
        subtitle: `Переписка · ${t.vezaSpecialist}`,
        projectId: t.projectId,
        threadId: t.id,
        section: 'communication',
      });
    }
  }

  for (const u of input.catalog) {
    const hay = `${u.model} ${u.series} ${u.summary}`.toLowerCase();
    if (q && hay.includes(q)) {
      hits.push({
        id: `cat-${u.id}`,
        kind: 'catalog',
        title: `${u.model} (${u.series})`,
        subtitle: `${u.minAirflowM3h}–${u.maxAirflowM3h} м³/ч · ${u.dimensionsMm}`,
        section: 'selection',
      });
    }
  }

  return hits.slice(0, q ? 16 : 10);
}
