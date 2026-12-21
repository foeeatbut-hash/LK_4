import type { WorkspaceSection } from '../types/hvac';
import {
  createWorkspaceTab,
  isProjectScopedSection,
  openOrFocusTab,
  type WorkspaceTab,
} from './workspaceTabs';

/**
 * Единая модель рабочей области кабинета: набор вкладок и две панели
 * (основная и вторая). Всё, что открывает «второй раздел рядом» —
 * вкладка, меню, перетаскивание, горячая клавиша, ссылка из раздела —
 * ходит через функции этого файла. Подробно: docs/lkout/workspace-split.md.
 */

export type PaneId = 'primary' | 'secondary';

/** Доля основной панели, %. Значения «упора» при перетаскивании разделителя. */
export const SPLIT_SNAPS: readonly number[] = [30, 40, 50, 60, 70];
export const MIN_RATIO = 30;
export const MAX_RATIO = 70;
export const DEFAULT_RATIO = 50;
/** Минимальная ширина панели, px: уже раздел становится нечитаемым. */
export const MIN_PANE_PX = 360;
/** Ниже этой ширины окна две панели не помещаются: остаётся одна с быстрым переключением. */
export const SPLIT_MIN_VIEWPORT_PX = 1100;
/** Расстояние до «упора», в пределах которого разделитель прилипает, %. */
export const SNAP_THRESHOLD = 2.5;

export interface WorkspaceLayout {
  tabs: WorkspaceTab[];
  /** Вкладка в основной (левой) панели. Всегда существует. */
  primaryId: string;
  /**
   * Вкладка во второй панели. Пока вторая панель закрыта — запоминается как
   * «последний сосед», чтобы переключатель вернул тот же раздел. null — выбрать.
   */
  secondaryId: string | null;
  /** Вторая панель открыта. При secondaryId = null показывается выбор раздела. */
  splitOpen: boolean;
  /** Вторая панель свёрнута в узкую полосу справа. */
  collapsed: boolean;
  /** Панель, в которой находится фокус ввода и «текущий раздел». */
  focus: PaneId;
  /** Доля основной панели, % (MIN_RATIO…MAX_RATIO). */
  ratio: number;
}

export const otherPane = (pane: PaneId): PaneId => (pane === 'primary' ? 'secondary' : 'primary');

export function clampRatio(ratio: number, min = MIN_RATIO, max = MAX_RATIO): number {
  if (!Number.isFinite(ratio)) return DEFAULT_RATIO;
  return Math.min(max, Math.max(min, ratio));
}

/** Границы доли основной панели с учётом минимальной ширины панели в пикселях. */
export function ratioBounds(containerWidthPx: number): { min: number; max: number } {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return { min: MIN_RATIO, max: MAX_RATIO };
  }
  const minByPx = Math.ceil((MIN_PANE_PX / containerWidthPx) * 100);
  const min = Math.max(MIN_RATIO, minByPx);
  if (min >= 50) return { min: 50, max: 50 };
  return { min, max: 100 - min };
}

/** Прилипание к ближайшему «упору» (50/50, 60/40, 70/30 и зеркальные). */
export function snapRatio(
  raw: number,
  bounds: { min: number; max: number } = { min: MIN_RATIO, max: MAX_RATIO },
  threshold = SNAP_THRESHOLD,
): { ratio: number; snapped: number | null } {
  const clamped = clampRatio(raw, bounds.min, bounds.max);
  let best: number | null = null;
  let bestDist = Infinity;
  for (const s of SPLIT_SNAPS) {
    if (s < bounds.min || s > bounds.max) continue;
    const d = Math.abs(clamped - s);
    if (d <= threshold && d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  if (best !== null) return { ratio: best, snapped: best };
  return { ratio: Math.round(clamped * 10) / 10, snapped: null };
}

/** Следующий «упор» при нажатии Enter/Пробел на разделителе. */
export function nextSnap(current: number): number {
  const i = SPLIT_SNAPS.findIndex((s) => s > current + 0.01);
  return i === -1 ? SPLIT_SNAPS[0] : SPLIT_SNAPS[i];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Создание и чтение
 * ────────────────────────────────────────────────────────────────────────── */

export function createLayout(
  primary: WorkspaceTab,
  secondary: WorkspaceTab | null = null,
  options: { splitOpen?: boolean; ratio?: number } = {},
): WorkspaceLayout {
  const tabs: WorkspaceTab[] = [primary];
  let secondaryId: string | null = null;
  if (secondary && secondary.id !== primary.id) {
    tabs.push(secondary);
    secondaryId = secondary.id;
  }
  return {
    tabs,
    primaryId: primary.id,
    secondaryId,
    splitOpen: Boolean(options.splitOpen ?? secondaryId),
    collapsed: false,
    focus: 'primary',
    ratio: clampRatio(options.ratio ?? DEFAULT_RATIO),
  };
}

export function getPrimaryTab(layout: WorkspaceLayout): WorkspaceTab {
  return layout.tabs.find((t) => t.id === layout.primaryId) ?? layout.tabs[0];
}

/** Вкладка второй панели; null, пока панель закрыта или в ней выбор раздела. */
export function getSecondaryTab(layout: WorkspaceLayout): WorkspaceTab | null {
  if (!layout.splitOpen || !layout.secondaryId) return null;
  return layout.tabs.find((t) => t.id === layout.secondaryId) ?? null;
}

/** Вкладка, которая запомнена для второй панели, даже если панель закрыта. */
export function getRememberedSecondaryTab(layout: WorkspaceLayout): WorkspaceTab | null {
  if (!layout.secondaryId) return null;
  return layout.tabs.find((t) => t.id === layout.secondaryId) ?? null;
}

export function getFocusedPane(layout: WorkspaceLayout): PaneId {
  return layout.splitOpen && layout.focus === 'secondary' && !layout.collapsed
    ? 'secondary'
    : 'primary';
}

export function getFocusedTab(layout: WorkspaceLayout): WorkspaceTab {
  if (getFocusedPane(layout) === 'secondary') {
    return getSecondaryTab(layout) ?? getPrimaryTab(layout);
  }
  return getPrimaryTab(layout);
}

/** Какую панель занимает вкладка прямо сейчас, или null, если не показана. */
export function paneOfTab(layout: WorkspaceLayout, tabId: string): PaneId | null {
  if (layout.primaryId === tabId) return 'primary';
  if (layout.splitOpen && layout.secondaryId === tabId) return 'secondary';
  return null;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Внутренние помощники
 * ────────────────────────────────────────────────────────────────────────── */

function withTab(
  layout: WorkspaceLayout,
  section: WorkspaceSection,
  projectId: string | null,
): { layout: WorkspaceLayout; tab: WorkspaceTab } {
  const { tabs, tab } = openOrFocusTab(layout.tabs, section, projectId);
  return { layout: tabs === layout.tabs ? layout : { ...layout, tabs }, tab };
}

function withTabObject(layout: WorkspaceLayout, tab: WorkspaceTab): WorkspaceLayout {
  if (layout.tabs.some((t) => t.id === tab.id)) return layout;
  return { ...layout, tabs: [...layout.tabs, tab] };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Операции
 * ────────────────────────────────────────────────────────────────────────── */

/** Сделать вкладку видимой. Уже видна — просто фокус; нет — заменяет раздел в панели с фокусом. */
export function focusTab(layout: WorkspaceLayout, tabId: string): WorkspaceLayout {
  if (!layout.tabs.some((t) => t.id === tabId)) return layout;
  const shown = paneOfTab(layout, tabId);
  if (shown === 'primary') return { ...layout, focus: 'primary' };
  if (shown === 'secondary') return { ...layout, focus: 'secondary', collapsed: false };
  if (getFocusedPane(layout) === 'secondary') {
    return { ...layout, secondaryId: tabId, focus: 'secondary' };
  }
  return { ...layout, primaryId: tabId, focus: 'primary' };
}

/** Открыть раздел «здесь»: в панели с фокусом (как обычный переход по меню). */
export function openHere(
  layout: WorkspaceLayout,
  section: WorkspaceSection,
  projectId: string | null,
): { layout: WorkspaceLayout; tab: WorkspaceTab } {
  const { layout: withNew, tab } = withTab(layout, section, projectId);
  return { layout: focusTab(withNew, tab.id), tab };
}

/**
 * Положить вкладку в конкретную панель. Если вкладка уже в другой панели —
 * панели меняются местами (один раздел не может быть в обеих панелях).
 */
export function placeTab(
  layout: WorkspaceLayout,
  tabId: string,
  pane: PaneId,
): WorkspaceLayout {
  if (!layout.tabs.some((t) => t.id === tabId)) return layout;
  const shown = paneOfTab(layout, tabId);

  if (pane === 'primary') {
    if (shown === 'primary') return { ...layout, focus: 'primary' };
    if (shown === 'secondary') return swapPanes({ ...layout, focus: 'secondary' });
    return { ...layout, primaryId: tabId, focus: 'primary' };
  }

  // pane === 'secondary'
  if (shown === 'secondary') return { ...layout, focus: 'secondary', collapsed: false };
  if (shown === 'primary') {
    // Основной раздел «унести» вправо: слева должен остаться другой.
    const partner =
      layout.secondaryId && layout.secondaryId !== tabId
        ? layout.secondaryId
        : pickReplacementId(layout, tabId);
    if (!partner) return { ...layout, focus: 'primary' };
    return {
      ...layout,
      primaryId: partner,
      secondaryId: tabId,
      splitOpen: true,
      collapsed: false,
      focus: 'secondary',
      ratio: 100 - layout.ratio,
    };
  }
  return {
    ...layout,
    secondaryId: tabId,
    splitOpen: true,
    collapsed: false,
    focus: 'secondary',
  };
}

function pickReplacementId(layout: WorkspaceLayout, excludeId: string): string | null {
  const idx = layout.tabs.findIndex((t) => t.id === excludeId);
  const candidates = layout.tabs.filter((t) => t.id !== excludeId);
  if (candidates.length === 0) return null;
  return (candidates[Math.max(0, idx - 1)] ?? candidates[0]).id;
}

/**
 * Единый вызов «открыть рядом». `from` — панель, из которой пользователь пришёл:
 * раздел ложится в противоположную. Раздел уже виден — получает фокус, ничего не
 * перестраивается. Если открыть нечего (единственная вкладка совпала с источником) —
 * без изменений.
 */
export function openBeside(
  layout: WorkspaceLayout,
  section: WorkspaceSection,
  projectId: string | null,
  from: PaneId = getFocusedPane(layout),
): { layout: WorkspaceLayout; tab: WorkspaceTab } {
  const { layout: withNew, tab } = withTab(layout, section, projectId);
  const shown = paneOfTab(withNew, tab.id);
  if (shown) {
    return { layout: { ...withNew, focus: shown, collapsed: shown === 'secondary' ? false : withNew.collapsed }, tab };
  }
  const target = otherPane(withNew.splitOpen ? from : 'primary');
  return { layout: placeTab(withNew, tab.id, target), tab };
}

/** Открыть уже существующую вкладку рядом (контекстное меню вкладки, перетаскивание). */
export function moveTabBeside(
  layout: WorkspaceLayout,
  tabId: string,
  from: PaneId = getFocusedPane(layout),
): WorkspaceLayout {
  const tab = layout.tabs.find((t) => t.id === tabId);
  if (!tab) return layout;
  const shown = paneOfTab(layout, tabId);
  if (shown === 'secondary') return { ...layout, focus: 'secondary', collapsed: false };
  if (shown === 'primary') return placeTab(layout, tabId, 'secondary');
  return placeTab(layout, tabId, otherPane(layout.splitOpen ? from : 'primary'));
}

export function swapPanes(layout: WorkspaceLayout): WorkspaceLayout {
  if (!layout.splitOpen || !layout.secondaryId) return layout;
  return {
    ...layout,
    primaryId: layout.secondaryId,
    secondaryId: layout.primaryId,
    focus: otherPane(layout.focus),
    ratio: clampRatio(100 - layout.ratio),
  };
}

/** Закрыть вторую панель; вкладка остаётся открытой в полосе и запоминается как сосед. */
export function closeSecondary(layout: WorkspaceLayout): WorkspaceLayout {
  if (!layout.splitOpen) return layout;
  return { ...layout, splitOpen: false, collapsed: false, focus: 'primary' };
}

/** Единственный переключатель «две панели»: открыть (вернув последнего соседа) или закрыть. */
export function toggleSplit(layout: WorkspaceLayout): WorkspaceLayout {
  if (layout.splitOpen) return closeSecondary(layout);
  const remembered = getRememberedSecondaryTab(layout);
  const secondaryId =
    remembered && remembered.id !== layout.primaryId ? remembered.id : null;
  return {
    ...layout,
    secondaryId,
    splitOpen: true,
    collapsed: false,
    focus: 'secondary',
  };
}

export function setRatio(layout: WorkspaceLayout, ratio: number, bounds?: { min: number; max: number }): WorkspaceLayout {
  const next = clampRatio(ratio, bounds?.min, bounds?.max);
  return next === layout.ratio ? layout : { ...layout, ratio: next };
}

export function setCollapsed(layout: WorkspaceLayout, collapsed: boolean): WorkspaceLayout {
  if (!layout.splitOpen || layout.collapsed === collapsed) return layout;
  return { ...layout, collapsed, focus: collapsed ? 'primary' : 'secondary' };
}

export function setFocus(layout: WorkspaceLayout, pane: PaneId): WorkspaceLayout {
  if (pane === 'secondary' && !layout.splitOpen) return layout;
  if (layout.focus === pane && !(pane === 'secondary' && layout.collapsed)) return layout;
  return { ...layout, focus: pane, collapsed: pane === 'secondary' ? false : layout.collapsed };
}

/** Выбор раздела в пустой второй панели. */
export function chooseSecondary(
  layout: WorkspaceLayout,
  section: WorkspaceSection,
  projectId: string | null,
): WorkspaceLayout {
  const { layout: withNew, tab } = withTab(layout, section, projectId);
  return placeTab(withNew, tab.id, 'secondary');
}

/**
 * Закрыть вкладку.
 * - Единственная вкладка не закрывается.
 * - Закрыли основную при открытой второй: вторая становится основной, панель одна.
 * - Закрыли вторую: панель закрывается.
 */
export function closeTab(layout: WorkspaceLayout, tabId: string): WorkspaceLayout {
  if (layout.tabs.length <= 1) return layout;
  if (!layout.tabs.some((t) => t.id === tabId)) return layout;
  const tabs = layout.tabs.filter((t) => t.id !== tabId);

  let primaryId = layout.primaryId;
  let secondaryId = layout.secondaryId;
  let splitOpen = layout.splitOpen;
  let collapsed = layout.collapsed;
  let focus = layout.focus;

  if (secondaryId === tabId) {
    secondaryId = null;
    if (splitOpen) {
      splitOpen = false;
      collapsed = false;
    }
    focus = 'primary';
  }
  if (primaryId === tabId) {
    if (splitOpen && secondaryId) {
      primaryId = secondaryId;
      secondaryId = null;
      splitOpen = false;
      collapsed = false;
      focus = 'primary';
    } else {
      const idx = layout.tabs.findIndex((t) => t.id === tabId);
      const neighbour = tabs.filter((t) => t.id !== secondaryId);
      primaryId = (neighbour[Math.max(0, idx - 1)] ?? neighbour[0] ?? tabs[0]).id;
      if (primaryId === secondaryId) secondaryId = null;
      focus = 'primary';
    }
  }
  return { ...layout, tabs, primaryId, secondaryId, splitOpen, collapsed, focus };
}

/**
 * Убрать из рабочей области вкладки проекта (проект удалён) и вкладки разделов,
 * недоступных пользователю. Остаётся хотя бы одна вкладка: fallback.
 */
export function pruneTabs(
  layout: WorkspaceLayout,
  shouldKeep: (tab: WorkspaceTab) => boolean,
  fallback: WorkspaceTab,
): WorkspaceLayout {
  if (layout.tabs.every(shouldKeep)) return layout;
  let next = layout;
  const remove = layout.tabs.filter((t) => !shouldKeep(t)).map((t) => t.id);
  if (remove.length === layout.tabs.length) {
    return createLayout(fallback, null, { ratio: layout.ratio });
  }
  for (const id of remove) {
    next = closeTab(next, id);
  }
  return next;
}

/**
 * Первая загрузка: вкладки, открытые до того, как стал известен проект («none»),
 * привязываются к найденному проекту. Панели и фокус сохраняются.
 */
export function rebindUnboundTabs(layout: WorkspaceLayout, projectId: string | null): WorkspaceLayout {
  if (!projectId) return layout;
  const idMap = new Map<string, string>();
  const seen = new Set<string>();
  const tabs: WorkspaceTab[] = [];
  for (const t of layout.tabs) {
    const next = isProjectScopedSection(t.section) && t.projectId === null
      ? createWorkspaceTab(t.section, projectId)
      : t;
    idMap.set(t.id, next.id);
    if (seen.has(next.id)) continue; // слились с уже открытой вкладкой того же проекта
    seen.add(next.id);
    tabs.push(next);
  }
  const primaryId = idMap.get(layout.primaryId) ?? layout.primaryId;
  let secondaryId = layout.secondaryId ? (idMap.get(layout.secondaryId) ?? layout.secondaryId) : null;
  if (secondaryId === primaryId) secondaryId = null;
  return {
    ...layout,
    tabs,
    primaryId,
    secondaryId,
    splitOpen: layout.splitOpen,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Перетаскивание вкладки: зоны сброса
 * ────────────────────────────────────────────────────────────────────────── */

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Куда упадёт вкладка, если отпустить её в точке (x, y).
 * Пока вторая панель закрыта, правая треть — «открыть рядом»; остальное — «здесь».
 * Открыта — граница по разделителю.
 */
export function resolveDropZone(
  rect: RectLike,
  x: number,
  y: number,
  split: { open: boolean; ratio: number },
): PaneId | null {
  if (rect.width <= 0) return null;
  if (x < rect.left || x > rect.left + rect.width || y < rect.top || y > rect.top + rect.height) {
    return null;
  }
  const rel = (x - rect.left) / rect.width;
  if (!split.open) return rel >= 0.66 ? 'secondary' : 'primary';
  return rel * 100 >= split.ratio ? 'secondary' : 'primary';
}

/* ──────────────────────────────────────────────────────────────────────────
 * Сохранение по проекту
 * ────────────────────────────────────────────────────────────────────────── */

export const LAYOUT_STORAGE_PREFIX = 'veza_workspace_layout_v1:';

export function layoutStorageKey(projectId: string | null): string {
  return `${LAYOUT_STORAGE_PREFIX}${projectId ?? 'none'}`;
}

interface StoredPane {
  section: WorkspaceSection;
  projectId: string | null;
}

export interface StoredLayout {
  v: 1;
  primary: StoredPane;
  secondary: StoredPane | null;
  splitOpen: boolean;
  collapsed: boolean;
  ratio: number;
}

export function serializeLayout(layout: WorkspaceLayout): string {
  const primary = getPrimaryTab(layout);
  const secondary = getRememberedSecondaryTab(layout);
  const stored: StoredLayout = {
    v: 1,
    primary: { section: primary.section, projectId: primary.projectId },
    secondary: secondary ? { section: secondary.section, projectId: secondary.projectId } : null,
    splitOpen: layout.splitOpen,
    collapsed: layout.collapsed,
    ratio: layout.ratio,
  };
  return JSON.stringify(stored);
}

const KNOWN_SECTIONS: readonly WorkspaceSection[] = [
  'summary',
  'projects',
  'project_settings',
  'calculations',
  'selection',
  'equipment',
  'requests',
  'files',
  'communication',
  'profile',
  'invites',
];

function parsePane(raw: unknown): StoredPane | null {
  if (!raw || typeof raw !== 'object') return null;
  const { section, projectId } = raw as Record<string, unknown>;
  if (typeof section !== 'string' || !KNOWN_SECTIONS.includes(section as WorkspaceSection)) {
    return null;
  }
  if (projectId !== null && typeof projectId !== 'string') return null;
  return { section: section as WorkspaceSection, projectId: (projectId as string | null) ?? null };
}

export function parseStoredLayout(raw: string | null | undefined): StoredLayout | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!data || data.v !== 1) return null;
    const primary = parsePane(data.primary);
    if (!primary) return null;
    return {
      v: 1,
      primary,
      secondary: parsePane(data.secondary),
      splitOpen: data.splitOpen === true,
      collapsed: data.collapsed === true,
      ratio: clampRatio(typeof data.ratio === 'number' ? data.ratio : DEFAULT_RATIO),
    };
  } catch {
    return null;
  }
}

/**
 * Применить сохранённую раскладку к текущей: вкладки добавляются, чужие остаются.
 * Разделы, закрытые правами или удалённым проектом, пропускаются (isAllowed).
 */
export function applyStoredLayout(
  layout: WorkspaceLayout,
  stored: StoredLayout,
  isAllowed: (pane: StoredPane) => boolean = () => true,
): WorkspaceLayout {
  if (!isAllowed(stored.primary)) return layout;
  let next = layout;
  const primaryTab = createWorkspaceTab(stored.primary.section, stored.primary.projectId);
  next = withTabObject(next, primaryTab);
  let secondaryTab: WorkspaceTab | null = null;
  if (stored.secondary && isAllowed(stored.secondary)) {
    secondaryTab = createWorkspaceTab(stored.secondary.section, stored.secondary.projectId);
    if (secondaryTab.id === primaryTab.id) secondaryTab = null;
    if (secondaryTab) next = withTabObject(next, secondaryTab);
  }
  return {
    ...next,
    primaryId: primaryTab.id,
    secondaryId: secondaryTab?.id ?? null,
    splitOpen: stored.splitOpen,
    collapsed: stored.splitOpen && stored.collapsed && Boolean(secondaryTab),
    focus: 'primary',
    ratio: stored.ratio,
  };
}

/** Идентификаторы видимых вкладок, которые перестанут отображаться при переходе prev -> next. */
export function getLosingVisibleTabIds(prev: WorkspaceLayout, next: WorkspaceLayout): string[] {
  const visibleIds = (l: WorkspaceLayout): string[] =>
    [l.primaryId, ...(l.splitOpen && l.secondaryId ? [l.secondaryId] : [])];
  const after = new Set(visibleIds(next));
  return visibleIds(prev).filter((id) => !after.has(id));
}
