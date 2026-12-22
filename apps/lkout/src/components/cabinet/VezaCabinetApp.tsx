import { promptPwaInstall, usePwaState } from '../../utils/pwa';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppVersionBadge } from '../AppVersionBadge';
import { getAttachmentDownloadUrl, uploadAttachmentFile } from '../../api/files';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Calculator,
  Check,
  ChevronsUpDown,
  CircleDashed,
  Columns2,
  Download,
  FilePenLine,
  FolderKanban,
  FolderOpen,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Moon,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  Thermometer,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ApiError,
  acceptSelectionVariant,
  addManualEquipmentPosition,
  applyCalculationToSystem,
  archiveCalculation,
  archiveProject,
  can,
  createKpRequestFromSpec,
  createProjectWithData,
  createRequestDraft,
  createRequirementFromCalc,
  deleteProject,
  deleteRequest,
  detachCalculationFromChain,
  dismissNotification,
  fetchCabinetBootstrap,
  markAllNotificationsRead,
  markNotificationRead,
  markThreadRead,
  reopenStaleRequirement,
  saveCalculation,
  saveProjectRooms,
  saveProjectSystems,
  sendMessage,
  signOut,
  splitPartialRequestSubmission,
  transferProjectOrganization,
  updatePositionAccessories,
  updateProject,
  updateRequest,
  type CabinetBootstrapData,
  type CreateRequirementInput,
} from '../../api';
import type {
  Accessory,
  CabinetNavigationIntent,
  CalcProgram,
  ChatAttachment,
  EquipmentCategory,
  EquipmentPosition,
  HvacProject,
  HvacSystem,
  ProjectFileCategory,
  ProjectFileFolder,
  ProjectFileRecord,
  RequestEquipmentItem,
  Requirement,
  Room,
  SavedCalculation,
  SelectionRequest,
  ThemeMode,
  VezaCatalogUnit,
  WorkspaceSection,
} from '../../types/hvac';
import {
  filterNotifications,
  isNotificationUnread,
  type CabinetNotificationItem,
} from '../../utils/notifications';
import type { CalcImpactGroup } from '../../utils/projectData';
import {
  addExternalLinkRevision,
  addFileRevision,
  getCloudProviderMeta,
  isExternalLinkRecord,
  toggleExternalLinkStatus,
  toRequestAttachmentFromDisk,
} from '../../utils/projectFiles';
import {
  ExternalLinkConfirmModal,
  openCloudLinkSafely,
  type CloudLinkDraft,
  type ExternalLinkConfirmTarget,
} from '../CloudLinkModal';
import {
  buildUrlWithProject,
  createWorkspaceTab,
  hasExplicitNoProjectInSearch,
  isForeignProjectTab,
  isProjectScopedSection,
  parseProjectFromSearch,
  pushRecentProject,
  togglePinnedProject,
  type GlobalSearchHit,
  type WorkspaceTab,
} from '../../utils/workspaceTabs';
import {
  applyStoredLayout,
  chooseSecondary,
  closeSecondary,
  closeTab,
  createLayout,
  getFocusedPane,
  getFocusedTab,
  getLosingVisibleTabIds,
  getPrimaryTab,
  getSecondaryTab,
  layoutStorageKey,
  moveTabBeside,
  openBeside,
  openHere,
  paneOfTab,
  parseStoredLayout,
  placeTab,
  pruneTabs,
  rebindUnboundTabs,
  serializeLayout,
  setCollapsed,
  setFocus,
  setRatio,
  swapPanes,
  toggleSplit,
  focusTab,
  SPLIT_MIN_VIEWPORT_PX,
  type PaneId,
  type WorkspaceLayout,
} from '../../utils/workspaceLayout';
import { ErrorBoundary } from '../ErrorBoundary';
import { CalculationsSection } from '../sections/CalculationsSection';
import { CommunicationSection } from '../sections/CommunicationSection';
import { EquipmentSection } from '../sections/EquipmentSection';
import { FilesSection } from '../sections/FilesSection';
import { InvitesSection } from '../sections/InvitesSection';
import { ProfileSection } from '../sections/ProfileSection';
import {
  ProjectSettingsSection,
  type ProjectSettingsGroupId,
} from '../sections/ProjectSettingsSection';
import { ProjectsSection } from '../sections/ProjectsSection';
import { RequestsSection } from '../sections/RequestsSection';
import { SelectionSection } from '../sections/SelectionSection';
import { SummarySection } from '../sections/SummarySection';
import {
  NewProjectWizardModal,
  type NewProjectWizardResult,
} from './NewProjectWizardModal';
import { ContextMenu, type ContextMenuItem } from './workspace/ContextMenu';
import { SplitWorkspace, type ChooserOption } from './workspace/SplitWorkspace';
import { useMediaQuery } from './workspace/useMediaQuery';
import { WorkspacePaneContext, type DirtyEntry } from './workspace/WorkspacePaneContext';
import { WorkspaceTabStrip } from './workspace/WorkspaceTabStrip';
import {
  GlobalSearchModal,
  QuickMessagesDrawer,
} from './TopBarModals';

export interface PortalSyncCounts {
  drafts: number;
  unread: number;
  userLabel: string;
}

interface VezaCabinetAppProps {
  visible: boolean;
  initialIntent?: CabinetNavigationIntent;
  navigationTick: number;
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  onBackToPortal: () => void;
  onSignedOut: () => void;
  onOpenInvitePreview: (token: string) => void;
  onSyncCounts?: (counts: PortalSyncCounts) => void;
}

interface SectionMeta {
  id: WorkspaceSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}

/** Как часто открытый экран подтягивает изменения других людей */
const LIVE_RELOAD_MS = 15_000;

/** Человек печатает или заполняет окно с формой */
function isEditingNow(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return true;
  return document.querySelector('[aria-modal="true"]') !== null;
}

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const TOP_BAR_SECTIONS: SectionMeta[] = [
  {
    id: 'summary',
    label: 'Сводка',
    shortLabel: 'Сводка',
    icon: LayoutDashboard,
  },
  {
    id: 'projects',
    label: 'Проекты',
    shortLabel: 'Проекты',
    icon: FolderKanban,
  },
  {
    id: 'calculations',
    label: 'Расчёты ОВиК',
    shortLabel: 'Расчёты',
    icon: Calculator,
  },
  {
    id: 'selection',
    label: 'Подбор',
    shortLabel: 'Подбор',
    icon: SlidersHorizontal,
  },
  {
    id: 'equipment',
    label: 'Оборудование',
    shortLabel: 'Оборудование',
    icon: Layers,
  },
  {
    id: 'requests',
    label: 'Заявки',
    shortLabel: 'Заявки',
    icon: FilePenLine,
  },
  {
    id: 'files',
    label: 'Файлы',
    shortLabel: 'Файлы',
    icon: FolderOpen,
  },
];

const EXTRA_SECTIONS: SectionMeta[] = [
  {
    id: 'communication',
    label: 'Сообщения',
    shortLabel: 'Сообщения',
    icon: MessageSquare,
  },
  {
    id: 'project_settings',
    label: 'Настройки проекта',
    shortLabel: 'Настройки',
    icon: Settings2,
  },
  {
    id: 'profile',
    label: 'Мой профиль и устройства',
    shortLabel: 'Профиль',
    icon: User,
  },
  {
    id: 'invites',
    label: 'Приглашения и организации',
    shortLabel: 'Приглашения',
    icon: UserPlus,
  },
];

const ALL_SECTIONS: SectionMeta[] = [...TOP_BAR_SECTIONS, ...EXTRA_SECTIONS];

const DOCK_PRIMARY_SECTION_IDS: WorkspaceSection[] = [
  'summary',
  'calculations',
  'selection',
  'requests',
  'equipment',
  'files',
];

interface DockCatalogItem {
  id: string;
  group: 'engineering' | 'communication';
  section: WorkspaceSection;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  keywords: string;
  settingsGroup?: ProjectSettingsGroupId;
  isCoreDock?: boolean;
  requiresInviteRead?: boolean;
}

const DOCK_CATALOG_ITEMS: DockCatalogItem[] = [
  {
    id: 'summary',
    group: 'engineering',
    section: 'summary',
    label: 'Сводка проекта',
    shortLabel: 'Сводка',
    description: 'Статусы, KPI и сводка объекта',
    icon: LayoutDashboard,
    keywords: 'сводка обзор дашборд проект',
    isCoreDock: true,
  },
  {
    id: 'calculations',
    group: 'engineering',
    section: 'calculations',
    label: 'Расчёты ОВиК',
    shortLabel: 'Расчёты',
    description: 'Системы, нагрузки и i-d',
    icon: Calculator,
    keywords: 'расчеты расчёты овик вентиляция теплопотери аэродинамика i-d диаграмма нагрев',
    isCoreDock: true,
  },
  {
    id: 'selection',
    group: 'engineering',
    section: 'selection',
    label: 'Подбор оборудования',
    shortLabel: 'Подбор',
    description: 'Установки ВЕРОСА, габариты',
    icon: SlidersHorizontal,
    keywords: 'подбор каталог установки вентиляторы веза вероса',
    isCoreDock: true,
  },
  {
    id: 'equipment',
    group: 'engineering',
    section: 'equipment',
    label: 'Оборудование и ХОВС',
    shortLabel: 'Оборудование',
    description: 'Спецификация ГОСТ 21.602',
    icon: Layers,
    keywords: 'оборудование ховс спецификация позиции ведомость гост',
    isCoreDock: true,
  },
  {
    id: 'projects',
    group: 'engineering',
    section: 'projects',
    label: 'Проекты ОВиК',
    shortLabel: 'Проекты',
    description: 'Портфель объектов и стадии',
    icon: FolderKanban,
    keywords: 'проекты объекты список портфель',
  },
  {
    id: 'climate',
    group: 'engineering',
    section: 'project_settings',
    label: 'Настройки и климат (СП 131)',
    shortLabel: 'СП 131',
    description: 'Климатология, параметры и системы',
    icon: Thermometer,
    keywords: 'климат сп 131 настройки проекта параметры объекты системы',
    settingsGroup: 'climate',
  },
  {
    id: 'requests',
    group: 'communication',
    section: 'requests',
    label: 'Заявки на КП',
    shortLabel: 'Заявки',
    description: 'Конструктор и статус SLA',
    icon: FilePenLine,
    keywords: 'заявки кп ткп запросы черновики sla',
    isCoreDock: true,
  },
  {
    id: 'files',
    group: 'communication',
    section: 'files',
    label: 'Файлы (Виртуальный диск)',
    shortLabel: 'Файлы',
    description: 'Папки проекта и ревизии',
    icon: FolderOpen,
    keywords: 'файлы диск документы чертежи кп спецификации ревизии',
    isCoreDock: true,
  },
  {
    id: 'communication',
    group: 'communication',
    section: 'communication',
    label: 'Сообщения и Помощник',
    shortLabel: 'Чат',
    description: 'Поддержка, проект, справочник',
    icon: MessageSquare,
    keywords: 'сообщения чат переписка поддержка инженер помощник справочник справка',
  },
  {
    id: 'invites',
    group: 'communication',
    section: 'invites',
    label: 'Приглашения и организации',
    shortLabel: 'Приглашения',
    description: 'Доступ коллег и роли',
    icon: UserPlus,
    keywords: 'приглашения организации доступ коллеги команда',
    requiresInviteRead: true,
  },
  {
    id: 'profile',
    group: 'communication',
    section: 'profile',
    label: 'Мой профиль и устройства',
    shortLabel: 'Профиль',
    description: 'Тема оформления, сессии и организация',
    icon: User,
    keywords: 'профиль аккаунт устройства тема выход',
  },
];

const DOCK_CATALOG_GROUPS: Array<{ id: DockCatalogItem['group']; title: string }> = [
  { id: 'engineering', title: 'Инженерные модули' },
  { id: 'communication', title: 'Заявки, файлы и связь' },
];

const DOCK_PINNED_STORAGE_KEY = 'veza_dock_pinned_v1';

function readInitialDockPinnedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(DOCK_PINNED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set(DOCK_CATALOG_ITEMS.filter((i) => !i.isCoreDock).map((i) => i.id));
    return parsed
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
          return (item as { id: string }).id;
        }
        return null;
      })
      .filter((id): id is string => Boolean(id) && validIds.has(id!));
  } catch {
    return [];
  }
}

function getSectionMeta(id: WorkspaceSection): SectionMeta {
  return ALL_SECTIONS.find((s) => s.id === id) ?? TOP_BAR_SECTIONS[0];
}

const PINNED_STORAGE_KEY = 'veza_pinned_projects_v1';

function readInitialPinnedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const PROJECT_FILES_STORAGE_KEY = 'veza_project_files_v1';

function readInitialProjectFiles(): ProjectFileRecord[] {
  try {
    const raw = window.localStorage.getItem(PROJECT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ProjectFileRecord[]) : [];
  } catch {
    return [];
  }
}

function inferProjectFileCategory(folder: ProjectFileFolder, fileName: string): ProjectFileCategory {
  if (/ховс|hovs/i.test(fileName)) return 'hovs';
  if (/спец|spec/i.test(fileName)) return 'spec';
  if (/кп|ткп|\bkp\b/i.test(fileName)) return 'kp';
  if (/бланк|blank/i.test(fileName)) return 'blank';
  if (/расч|calc/i.test(fileName)) return 'calc';
  switch (folder) {
    case '01_inputs':
      return 'drawing';
    case '02_calculations':
      return 'calc';
    case '03_selection_blanks':
      return 'blank';
    case '04_hovs_specs':
      return 'spec';
    case '05_requests_kp':
      return 'kp';
    case '06_chat_attachments':
      return 'other';
  }
}

export const VezaCabinetApp: React.FC<VezaCabinetAppProps> = ({
  visible,
  initialIntent,
  navigationTick,
  theme,
  onChangeTheme,
  onBackToPortal,
  onSignedOut,
  onOpenInvitePreview,
  onSyncCounts,
}) => {
  const [data, setData] = useState<CabinetBootstrapData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Page-wide current project (Step 1.2: synced with URL ?project=<id>)
  const explicitNoProjectRef = useRef<boolean>(
    hasExplicitNoProjectInSearch(window.location.search),
  );
  const initialProjectFromUrl = useMemo(
    () => initialIntent?.projectId ?? parseProjectFromSearch(window.location.search),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    explicitNoProjectRef.current ? null : initialProjectFromUrl,
  );
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>(() =>
    readInitialPinnedIds(),
  );
  const [projectFiles, setProjectFiles] = useState<ProjectFileRecord[]>(() =>
    readInitialProjectFiles(),
  );
  const fileBlobStoreRef = useRef<Map<string, Blob>>(new Map());
  const MAX_BLOB_STORE_BYTES = 50 * 1024 * 1024;
  const MAX_BLOB_STORE_ENTRIES = 50;
  const [recentProjectIds, setRecentProjectIds] = useState<string[]>(() =>
    initialProjectFromUrl ? [initialProjectFromUrl] : [],
  );

  // Project-aware workspace tabs (Step 1.2: tabs remember their project)
  const initialLeftTab = useMemo(
    () =>
      createWorkspaceTab(
        initialIntent?.section ?? 'summary',
        explicitNoProjectRef.current ? null : initialProjectFromUrl,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialRightTab = useMemo(
    () =>
      initialIntent?.rightSection
        ? createWorkspaceTab(
            initialIntent.rightSection,
            explicitNoProjectRef.current ? null : initialProjectFromUrl,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [layout, setLayoutState] = useState<WorkspaceLayout>(() =>
    createLayout(initialLeftTab, initialRightTab, {
      splitOpen: Boolean(initialIntent?.split || initialIntent?.rightSection),
    }),
  );
  const layoutRef = useRef<WorkspaceLayout>(layout);
  layoutRef.current = layout;
  // Подписи нижней панели не помещаются — остаются значки с подсказкой, а «Чат» и профиль на экране
  const dockCompact = !useMediaQuery('(min-width: 1280px)');
  const narrow = !useMediaQuery(`(min-width: ${SPLIT_MIN_VIEWPORT_PX}px)`);
  const [dropZone, setDropZone] = useState<PaneId | null>(null);
  const [dirtyEntries, setDirtyEntries] = useState<ReadonlyMap<string, ReadonlyMap<string, DirtyEntry>>>(() => new Map());
  const [pendingChange, setPendingChange] = useState<{
    next: WorkspaceLayout;
    losing: Array<{ tabId: string; sectionLabel: string; entries: DirtyEntry[] }>;
    onCommit?: () => void;
  } | null>(null);
  const [pendingSaving, setPendingSaving] = useState(false);
  const [navMenu, setNavMenu] = useState<{ x: number; y: number; section: WorkspaceSection } | null>(
    null,
  );

  // Domain selection state
  const [activeRequestId, setActiveRequestId] = useState<string | null>(
    initialIntent?.requestId ?? null,
  );
  const [activeThreadId, setActiveThreadId] = useState<string>(
    initialIntent?.threadId ?? '',
  );
  const [chatPrefill, setChatPrefill] = useState<string | null>(null);
  const [selectionSeed, setSelectionSeed] = useState<{
    category?: EquipmentCategory | 'all';
    airflow?: number;
    pressure?: number;
    tab?: 'modules' | 'catalog';
    key: number;
  }>({ key: 0 });
  const [activeRequirementId, setActiveRequirementId] = useState<string | null>(null);

  // Floating bottom dock menus, catalog, modals & drawers
  const [dockCatalogOpen, setDockCatalogOpen] = useState(false);
  const [dockCatalogQuery, setDockCatalogQuery] = useState('');
  const [dockPinnedIds, setDockPinnedIds] = useState<string[]>(() => readInitialDockPinnedIds());
  const [searchOpen, setSearchOpen] = useState(false);
  const [messagesDrawerOpen, setMessagesDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectMenuLeft, setProjectMenuLeft] = useState<number>(12);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileMenuRight, setProfileMenuRight] = useState<number>(12);
  const pwa = usePwaState();
  const [newProjectWizardOpen, setNewProjectWizardOpen] = useState(false);
  const [externalLinkConfirm, setExternalLinkConfirm] = useState<ExternalLinkConfirmTarget | null>(null);
  const [settingsInitialGroup, setSettingsInitialGroup] =
    useState<ProjectSettingsGroupId>('general');
  const [calcProgramSeed, setCalcProgramSeed] = useState<CalcProgram | undefined>(undefined);

  const bellBtnRef = useRef<HTMLButtonElement | null>(null);
  const projectBtnRef = useRef<HTMLButtonElement | null>(null);
  const profileBtnRef = useRef<HTMLButtonElement | null>(null);
  const dockCatalogInputRef = useRef<HTMLInputElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const besideModifierRef = useRef<{ on: boolean; at: number }>({ on: false, at: 0 });
  const hasLoadedOnceRef = useRef(false);

  const closeAllChrome = useCallback(() => {
    setDockCatalogOpen(false);
    setSearchOpen(false);
    setMessagesDrawerOpen(false);
    setNotifOpen(false);
    setProjectMenuOpen(false);
    setProfileMenuOpen(false);
  }, []);

  // Persist user-pinned dock items (veza_dock_pinned_v1)
  useEffect(() => {
    try {
      window.localStorage.setItem(DOCK_PINNED_STORAGE_KEY, JSON.stringify(dockPinnedIds));
    } catch {
      // ignore storage quota errors
    }
  }, [dockPinnedIds]);

  // Auto-focus catalog search input when opening #dock-catalog
  useEffect(() => {
    if (dockCatalogOpen) {
      setDockCatalogQuery('');
      window.requestAnimationFrame(() => {
        dockCatalogInputRef.current?.focus();
      });
    }
  }, [dockCatalogOpen]);

  const toggleDockPinItem = useCallback((itemId: string) => {
    setDockPinnedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  }, []);

  // Persist pinned projects
  useEffect(() => {
    try {
      window.localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedProjectIds));
    } catch {
      // ignore storage quota errors
    }
  }, [pinnedProjectIds]);

  // Persist virtual project disk files (defaults to [] for legacy state.json projects)
  // and evict deleted/replaced entries from in-memory blob cache.
  useEffect(() => {
    const activeKeys = new Set<string>();
    for (const file of projectFiles) {
      for (const rev of file.revisions) {
        if (rev.storageKey) activeKeys.add(rev.storageKey);
      }
    }
    for (const key of Array.from(fileBlobStoreRef.current.keys())) {
      if (!activeKeys.has(key)) {
        fileBlobStoreRef.current.delete(key);
      }
    }
    try {
      window.localStorage.setItem(PROJECT_FILES_STORAGE_KEY, JSON.stringify(projectFiles));
      window.dispatchEvent(new CustomEvent('veza:project-files-updated'));
    } catch {
      // ignore storage quota errors
    }
  }, [projectFiles]);

  // Sync activeProjectId to browser URL (?project=<id>) when cabinet is visible
  useEffect(() => {
    if (!visible || !data) return;
    const nextUrl = buildUrlWithProject(
      window.location.pathname,
      window.location.search,
      activeProjectId,
    );
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState({}, '', nextUrl);
    }
  }, [visible, data, activeProjectId]);

  const dirtyRef = useRef<ReadonlyMap<string, ReadonlyMap<string, DirtyEntry>>>(dirtyEntries);
  dirtyRef.current = dirtyEntries;

  // Предупреждение браузера при закрытии/обновлении вкладки с несохранёнными правками
  useEffect(() => {
    if (dirtyEntries.size === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyEntries.size]);

  const collectDirtyForTabs = useCallback((tabIds: string[], cur: WorkspaceLayout) => {
    const list: Array<{ tabId: string; sectionLabel: string; entries: DirtyEntry[] }> = [];
    for (const id of tabIds) {
      const map = dirtyRef.current.get(id);
      if (map && map.size > 0) {
        const t = cur.tabs.find((x) => x.id === id);
        list.push({
          tabId: id,
          sectionLabel: t ? getSectionMeta(t.section).label : id,
          entries: Array.from(map.values()),
        });
      }
    }
    return list;
  }, []);

  const commitLayout = useCallback((next: WorkspaceLayout, options?: { force?: boolean; onCommit?: () => void }) => {
    const cur = layoutRef.current;
    if (next === cur && !options?.onCommit) return;
    if (!options?.force && dirtyRef.current.size > 0) {
      const losingIds = getLosingVisibleTabIds(cur, next);
      const losing = collectDirtyForTabs(losingIds, cur);
      if (losing.length > 0) {
        setPendingChange({ next, losing, onCommit: options?.onCommit });
        return;
      }
    }
    if (next !== cur) {
      layoutRef.current = next;
      setLayoutState(next);
    }
    options?.onCommit?.();
  }, [collectDirtyForTabs]);

  const updateLayout = useCallback(
    (fn: (l: WorkspaceLayout) => WorkspaceLayout) => commitLayout(fn(layoutRef.current)),
    [commitLayout],
  );

  const showActionError = useCallback((err: unknown) => {
    const msg =
      err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Не удалось выполнить операцию. Попробуйте ещё раз.';
    setActionError(msg);
  }, []);

  const reloadSeqRef = useRef(0);
  const lastSilentReloadAtRef = useRef(0);

  const dataRef = useRef(data);
  dataRef.current = data;

  /** background — опрос по таймеру: без сообщений об ошибке и без перерисовки, если ничего не изменилось */
  const reloadCabinet = useCallback(
    async (silent = false, background = false) => {
      const seq = ++reloadSeqRef.current;
      const before = dataRef.current;
      if (silent) {
        lastSilentReloadAtRef.current = Date.now();
      } else {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const next = await fetchCabinetBootstrap();
        if (seq !== reloadSeqRef.current) return;
        if (background) {
          // Пока шёл запрос, человек сохранил своё или начал печатать: ответ уже старый
          if (dataRef.current !== before || dirtyRef.current.size > 0 || isEditingNow()) return;
          if (JSON.stringify(next) === JSON.stringify(before)) return;
        }
        setData(next);

        const nextWithFiles = next as CabinetBootstrapData & {
          projectFiles?: ProjectFileRecord[];
          files?: ProjectFileRecord[];
        };
        const bootstrapFiles = nextWithFiles.projectFiles ?? nextWithFiles.files ?? [];
        if (Array.isArray(bootstrapFiles) && bootstrapFiles.length > 0) {
          setProjectFiles((prev) => {
            const existingIds = new Set(prev.map((f) => f.id));
            const additions = bootstrapFiles.filter((f) => !existingIds.has(f.id));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }

        // Resolve initial project once projects are known
        let resolvedProjectId: string | null = activeProjectIdRef.current;
        if (explicitNoProjectRef.current) {
          resolvedProjectId = null;
        } else if (resolvedProjectId && next.projects.some((p) => p.id === resolvedProjectId)) {
          // keep current valid project
        } else {
          resolvedProjectId = next.projects[0]?.id ?? null;
          setActiveProjectId(resolvedProjectId);
        }

        // Bind unbound initial bootstrap tab(s) to resolved default project on first load
        if (!hasLoadedOnceRef.current && resolvedProjectId) {
          commitLayout(rebindUnboundTabs(layoutRef.current, resolvedProjectId), { force: true });
          setRecentProjectIds((prev) => pushRecentProject(prev, resolvedProjectId));
        }

        setActiveThreadId((prev) => {
          if (prev && next.threads.some((t) => t.id === prev)) return prev;
          return next.threads[0]?.id ?? '';
        });
        setActiveRequestId((prev) =>
          prev && next.requests.some((r) => r.id === prev) ? prev : null,
        );
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== reloadSeqRef.current) return;
        if (err instanceof ApiError && err.code === 'FORBIDDEN') {
          onSignedOut();
          return;
        }
        if (!silent) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Не удалось загрузить данные кабинета.',
          );
        } else if (!background) {
          showActionError(err);
        }
      } finally {
        if (!silent && seq === reloadSeqRef.current) setLoading(false);
      }
    },
    [onSignedOut, showActionError, commitLayout],
  );

  useEffect(() => {
    void reloadCabinet(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Изменения других людей (ответ инженера, сообщение) подтягиваются раз в
  // 15 секунд на открытом экране и сразу, когда человек вернулся во вкладку.
  // Пока он печатает или открыто окно с формой, данные под руками не меняются.
  const reloadRef = useRef(reloadCabinet);
  reloadRef.current = reloadCabinet;
  useEffect(() => {
    const refresh = (background: boolean) => {
      if (document.visibilityState !== 'visible') return;
      if (dirtyRef.current.size > 0) return;
      const now = Date.now();
      if (now - lastSilentReloadAtRef.current < 2000) return;
      lastSilentReloadAtRef.current = now;
      void reloadRef.current(true, background);
    };
    const onVisible = () => refresh(false);
    const onTick = () => {
      // Первая загрузка ещё не прошла: опрос не должен её перебить
      if (dataRef.current && !isEditingNow()) refresh(true);
    };
    const timer = window.setInterval(onTick, LIVE_RELOAD_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  // Sync counts back to App / Public Portal
  useEffect(() => {
    if (!data || !onSyncCounts) return;
    const drafts = data.requests.filter((r) => r.status === 'draft').length;
    const unread = data.threads.reduce((sum, t) => sum + t.unreadCount, 0);
    onSyncCounts({
      drafts,
      unread,
      userLabel: `${data.currentUser.name} · ${data.currentUser.orgName}`,
    });
  }, [data, onSyncCounts]);

  // Helper: select page-wide current project WITHOUT closing or mutating open tabs
  const selectCurrentProject = useCallback((projectId: string | null) => {
    explicitNoProjectRef.current = projectId === null;
    setActiveProjectId(projectId);
    if (projectId) {
      setRecentProjectIds((prev) => pushRecentProject(prev, projectId));
    }
  }, []);

  const handleTogglePinProject = useCallback((projectId: string) => {
    setPinnedProjectIds((prev) => togglePinnedProject(prev, projectId));
  }, []);

  // ── Рабочая область: единственная точка изменения раскладки панелей ──
  // Shift / Ctrl / ⌘ + клик (или Shift+Enter) по любой кнопке перехода открывает раздел рядом.
  useEffect(() => {
    if (!visible) return;
    const onClick = (e: MouseEvent) => {
      besideModifierRef.current = {
        on: e.shiftKey || e.ctrlKey || e.metaKey,
        at: Date.now(),
      };
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [visible]);

  // Единый вход «открыть раздел»: здесь (в панели с фокусом) или рядом (в соседней панели).
  const navigateToSection = useCallback(
    (
      section: WorkspaceSection,
      options?: { beside?: boolean; projectId?: string | null; from?: PaneId },
    ) => {
      const targetProjectId =
        options && 'projectId' in options ? (options.projectId ?? null) : activeProjectId;
      const mod = besideModifierRef.current;
      const viaModifier = mod.on && Date.now() - mod.at < 800;
      const beside = Boolean(options?.beside) || viaModifier;

      setDockCatalogOpen(false);
      setProjectMenuOpen(false);
      setProfileMenuOpen(false);

      const cur = layoutRef.current;
      const res = beside
        ? openBeside(cur, section, targetProjectId, options?.from)
        : openHere(cur, section, targetProjectId);
      commitLayout(res.layout);
    },
    [activeProjectId, commitLayout],
  );

  const isPaneAllowed = useCallback(
    (pane: { section: WorkspaceSection; projectId: string | null }) => {
      if (!data) return true;
      if (pane.section === 'invites' && !can(data.currentUser, 'invite:read')) return false;
      if (pane.projectId && !data.projects.some((p) => p.id === pane.projectId)) return false;
      return true;
    },
    [data],
  );

  const restoreLayoutForProject = useCallback(
    (projectId: string | null, options?: { force?: boolean; onCommit?: () => void }) => {
      let nextLayout = layoutRef.current;
      try {
        const stored = parseStoredLayout(window.localStorage.getItem(layoutStorageKey(projectId)));
        if (stored) {
          nextLayout = applyStoredLayout(layoutRef.current, stored, isPaneAllowed);
        }
      } catch {
        // хранилище недоступно — остаёмся с текущей раскладкой
      }
      commitLayout(nextLayout, options);
    },
    [commitLayout, isPaneAllowed],
  );

  // Выбор проекта в меню проектов: проверяет несохранённые правки и подтягивает сохранённую раскладку.
  const selectProjectFromMenu = useCallback(
    (projectId: string | null) => {
      if (projectId === activeProjectId) return;
      const cur = layoutRef.current;
      let nextLayout = cur;
      try {
        const stored = parseStoredLayout(window.localStorage.getItem(layoutStorageKey(projectId)));
        if (stored) nextLayout = applyStoredLayout(cur, stored, isPaneAllowed);
      } catch {
        // хранилище недоступно
      }
      const visibleNow = [cur.primaryId, ...(cur.splitOpen && cur.secondaryId ? [cur.secondaryId] : [])];
      const dirtyVisible = collectDirtyForTabs(visibleNow, cur);
      if (dirtyVisible.length > 0) {
        setPendingChange({
          next: nextLayout,
          losing: dirtyVisible,
          onCommit: () => selectCurrentProject(projectId),
        });
        return;
      }
      commitLayout(nextLayout, { force: true, onCommit: () => selectCurrentProject(projectId) });
    },
    [activeProjectId, collectDirtyForTabs, commitLayout, isPaneAllowed, selectCurrentProject],
  );

  // Первичное восстановление раскладки (адресная ссылка и переход из портала сильнее сохранённого).
  const layoutRestoredRef = useRef(false);
  useEffect(() => {
    if (!data || layoutRestoredRef.current) return;
    layoutRestoredRef.current = true;
    if (initialIntent?.section || initialIntent?.rightSection) return;
    restoreLayoutForProject(activeProjectId, { force: true });
  }, [data, initialIntent, activeProjectId, restoreLayoutForProject]);

  // Сохранение раскладки на проект (с задержкой, пока идёт перетаскивание).
  useEffect(() => {
    if (!data || !layoutRestoredRef.current) return;
    const t = window.setTimeout(() => {
      try {
        window.localStorage.setItem(layoutStorageKey(activeProjectId), serializeLayout(layout));
      } catch {
        // квота / приватный режим
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [data, layout, activeProjectId]);

  // Разделы, закрытые правами, и вкладки удалённых проектов не остаются в рабочей области.
  useEffect(() => {
    if (!data) return;
    const projectIds = new Set(data.projects.map((p) => p.id));
    commitLayout(
      pruneTabs(
        layoutRef.current,
        (t) =>
          !(t.section === 'invites' && !can(data.currentUser, 'invite:read')) &&
          !(t.projectId && !projectIds.has(t.projectId)),
        createWorkspaceTab('summary', null),
      ),
      { force: true },
    );
  }, [data, commitLayout]);

  const setTabDirty = useCallback((tabId: string, sourceKey: string, entry: DirtyEntry | null) => {
    setDirtyEntries((prev) => {
      const existingTab = prev.get(tabId);
      if (entry === null) {
        if (!existingTab || !existingTab.has(sourceKey)) return prev;
        const next = new Map(prev);
        const nextTab = new Map(existingTab);
        nextTab.delete(sourceKey);
        if (nextTab.size === 0) next.delete(tabId);
        else next.set(tabId, nextTab);
        return next;
      }
      const prevEntry = existingTab?.get(sourceKey);
      if (prevEntry && prevEntry.label === entry.label && Boolean(prevEntry.save) === Boolean(entry.save)) {
        return prev;
      }
      const next = new Map(prev);
      const nextTab = new Map(existingTab ?? []);
      nextTab.set(sourceKey, entry);
      next.set(tabId, nextTab);
      return next;
    });
  }, []);

  const handleWizardDirtyChange = useCallback(
    (entry: DirtyEntry | null) => {
      setTabDirty('modal:new-project', 'wizard', entry);
    },
    [setTabDirty],
  );

  const paneContextCache = useRef(
    new Map<string, { pane: PaneId; tabId: string; setDirty: (sourceKey: string, entry: DirtyEntry | null) => void }>(),
  );
  const getPaneContext = (pane: PaneId, tabId: string) => {
    const key = `${pane}:${tabId}`;
    let v = paneContextCache.current.get(key);
    if (!v) {
      v = { pane, tabId, setDirty: (sk: string, entry: DirtyEntry | null) => setTabDirty(tabId, sk, entry) };
      paneContextCache.current.set(key, v);
    }
    return v;
  };

  // Apply external navigation intents (from VezaPublicPortal)
  const lastAppliedTickRef = useRef<number>(0);
  useEffect(() => {
    if (navigationTick === 0 || navigationTick === lastAppliedTickRef.current) return;
    lastAppliedTickRef.current = navigationTick;
    if (!initialIntent) return;
    if (initialIntent.preserveIfLoaded && hasLoadedOnceRef.current) return;

    const intentProj =
      initialIntent.projectId !== undefined ? initialIntent.projectId : activeProjectId;
    if (initialIntent.projectId) {
      selectCurrentProject(initialIntent.projectId);
    }

    if (initialIntent.section) {
      let next = layoutRef.current;
      const opened = openHere(next, initialIntent.section, intentProj);
      next = placeTab(opened.layout, opened.tab.id, 'primary');
      if (initialIntent.rightSection) {
        next = setFocus(chooseSecondary(next, initialIntent.rightSection, intentProj), 'primary');
      } else if (initialIntent.split === false) {
        next = closeSecondary(next);
      } else if (initialIntent.split === true && !next.splitOpen) {
        next = setFocus(toggleSplit(next), 'primary');
      }
      commitLayout(next);
    }

    if (initialIntent.requestId) {
      setActiveRequestId(initialIntent.requestId);
    }
    if (initialIntent.threadId) {
      setActiveThreadId(initialIntent.threadId);
    }
  }, [navigationTick, initialIntent, activeProjectId, selectCurrentProject, commitLayout]);

  // Keyboard shortcuts: Ctrl+P (Projects), Ctrl+K / Cmd+K (Dock Catalog), Ctrl+\ (Split), Esc (Close)
  useEffect(() => {
    if (!visible) return;
    const handleKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      if (mod && keyLower === 'p') {
        e.preventDefault();
        const willOpen = !projectMenuOpen;
        closeAllChrome();
        if (willOpen && projectBtnRef.current) {
          const rect = projectBtnRef.current.getBoundingClientRect();
          setProjectMenuLeft(Math.max(12, Math.min(Math.round(rect.left), window.innerWidth - 332)));
        }
        setProjectMenuOpen(willOpen);
      } else if (mod && keyLower === 'k') {
        e.preventDefault();
        const willOpen = !dockCatalogOpen;
        closeAllChrome();
        setDockCatalogOpen(willOpen);
      } else if (mod && e.code === 'Backslash') {
        e.preventDefault();
        updateLayout(e.shiftKey ? swapPanes : toggleSplit);
      } else if (e.key === 'F6') {
        e.preventDefault();
        updateLayout((l) =>
          l.splitOpen ? setFocus(l, getFocusedPane(l) === 'primary' ? 'secondary' : 'primary') : l,
        );
      } else if (e.key === 'Escape' && pendingChange && !pendingSaving) {
        e.preventDefault();
        setPendingChange(null);
      } else if (e.key === 'Escape') {
        if (
          dockCatalogOpen ||
          searchOpen ||
          projectMenuOpen ||
          profileMenuOpen ||
          messagesDrawerOpen ||
          notifOpen
        ) {
          e.preventDefault();
          closeAllChrome();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    visible,
    notifOpen,
    pendingChange,
    pendingSaving,
    dockCatalogOpen,
    searchOpen,
    projectMenuOpen,
    profileMenuOpen,
    messagesDrawerOpen,
    closeAllChrome,
    updateLayout,
  ]);

  const handleCloseTab = (tabId: string) => updateLayout((l) => closeTab(l, tabId));

  // Mutations via src/api/*
  const handleSignOut = useCallback(async () => {
    setProfileMenuOpen(false);
    try {
      await signOut();
    } finally {
      onSignedOut();
    }
  }, [onSignedOut]);

  const handleCreateProjectFromWizard = async (result: NewProjectWizardResult) => {
    setActionError(null);
    try {
      const created = await createProjectWithData(result);
      selectCurrentProject(created.id);
      await reloadCabinet(true);
      navigateToSection('summary', { projectId: created.id });
    } catch (err) {
      showActionError(err);
      throw err;
    }
  };

  const handleUpdateProjectSettings = async (
    projectId: string,
    patch: Partial<Omit<HvacProject, 'id'>>,
    options?: { impactGroup?: CalcImpactGroup; staleReason?: string },
  ) => {
    setActionError(null);
    try {
      await updateProject(projectId, patch, options);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleSaveProjectRooms = async (
    projectId: string,
    rooms: Room[],
    staleReason: string,
  ) => {
    setActionError(null);
    try {
      await saveProjectRooms(projectId, rooms, { staleReason });
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleSaveProjectSystems = async (
    projectId: string,
    systems: HvacSystem[],
    staleReason: string,
  ) => {
    setActionError(null);
    try {
      await saveProjectSystems(projectId, systems, { staleReason });
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleArchiveProject = async (projectId: string, archived: boolean) => {
    setActionError(null);
    try {
      await archiveProject(projectId, archived);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleTransferProject = async (projectId: string, targetOrgId: string) => {
    setActionError(null);
    try {
      await transferProjectOrganization(projectId, targetOrgId);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    setActionError(null);
    try {
      await deleteProject(projectId);
      const remaining = (data?.projects ?? []).filter((p) => p.id !== projectId);
      const fallbackId = remaining[0]?.id ?? null;
      selectCurrentProject(fallbackId);
      commitLayout(
        pruneTabs(
          layoutRef.current,
          (t) => t.projectId !== projectId,
          createWorkspaceTab('projects', fallbackId),
        ),
        { force: true },
      );
      await reloadCabinet(true);
      navigateToSection('projects', { projectId: fallbackId });
    } catch (err) {
      showActionError(err);
    }
  };

  const openProjectSettingsFor = (
    projectId: string,
    group: ProjectSettingsGroupId = 'general',
  ) => {
    setSettingsInitialGroup(group);
    selectCurrentProject(projectId);
    navigateToSection('project_settings', { projectId });
  };

  const handleSaveCalculation = async (
    calc: Omit<SavedCalculation, 'id' | 'createdAt'> & { id?: string },
  ): Promise<SavedCalculation | null> => {
    setActionError(null);
    try {
      const saved = await saveCalculation({
        ...calc,
        projectId: calc.projectId || activeProjectId || data?.projects[0]?.id || '',
      });
      await reloadCabinet(true);
      return saved;
    } catch (err) {
      showActionError(err);
      return null;
    }
  };

  const handleApplyCalculationToSystem = async (params: {
    projectId: string;
    systemTag: string;
    calcId?: string;
    programTitle: string;
    revision: number;
    preliminary?: boolean;
    airflowM3h?: number;
    pressurePa?: number;
    heatKw?: number;
    coolKw?: number;
  }) => {
    setActionError(null);
    try {
      await applyCalculationToSystem(params);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleArchiveCalculation = async (calcId: string, archived: boolean) => {
    setActionError(null);
    try {
      await archiveCalculation(calcId, archived);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleDetachCalculation = async (calcId: string) => {
    setActionError(null);
    try {
      await detachCalculationFromChain(calcId);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleCreateSelectionRequirement = async (
    input: CreateRequirementInput,
    options?: { openSelectionBeside?: boolean },
  ): Promise<Requirement | null> => {
    setActionError(null);
    try {
      const created = await createRequirementFromCalc(input);
      setActiveRequirementId(created.id);
      setSelectionSeed((s) => ({
        ...s,
        tab: 'modules',
        key: s.key + 1,
      }));
      await reloadCabinet(true);
      if (options?.openSelectionBeside !== false) {
        navigateToSection('selection', {
          beside: true,
          projectId: created.projectId,
        });
      }
      return created;
    } catch (err) {
      showActionError(err);
      return null;
    }
  };

  const handleAcceptSelectionVariant = async (input: {
    requirementId: string;
    unitId: string;
    preferredExecution?: string;
  }): Promise<EquipmentPosition | null> => {
    setActionError(null);
    try {
      const { position } = await acceptSelectionVariant(input);
      await reloadCabinet(true);
      return position;
    } catch (err) {
      showActionError(err);
      return null;
    }
  };

  const handleReopenStaleRequirement = async (requirementId: string) => {
    setActionError(null);
    try {
      const updated = await reopenStaleRequirement(requirementId);
      setActiveRequirementId(updated.id);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleUpdatePositionAccessories = async (
    positionId: string,
    accessories: Accessory[],
  ) => {
    setActionError(null);
    try {
      await updatePositionAccessories(positionId, accessories);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleSplitPartialRequest = async (params: {
    sourceRequestId: string;
    selectedItemIds: string[];
    targetStatus: 'preliminary' | 'exact_review';
  }) => {
    setActionError(null);
    try {
      const { submitted } = await splitPartialRequestSubmission(params);
      setActiveRequestId(submitted.id);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
      throw err;
    }
  };

  const handleAddManualPosition = async (input: {
    projectId: string;
    systemTag: string;
    kind: string;
    model: string;
    supplier: string;
    airflowM3h?: number;
    pressurePa?: number;
    qty?: number;
    unit?: string;
    massKg?: number;
    execution?: string;
  }) => {
    setActionError(null);
    try {
      await addManualEquipmentPosition(input);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
      throw err;
    }
  };

  const handleCreateKpFromSpec = async (projectId: string) => {
    setActionError(null);
    try {
      const createdKp = await createKpRequestFromSpec(projectId);
      setActiveRequestId(createdKp.id);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleCreateDraft = async (
    projectId?: string,
    initialItem?: Omit<RequestEquipmentItem, 'id'>,
    openBeside = false,
  ) => {
    setActionError(null);
    const targetProjectId = projectId ?? activeProjectId ?? data?.projects[0]?.id;
    try {
      const created = await createRequestDraft(targetProjectId, initialItem);
      setActiveRequestId(created.id);
      await reloadCabinet(true);
      navigateToSection('requests', {
        beside: openBeside,
        projectId: created.projectId,
      });
    } catch (err) {
      showActionError(err);
    }
  };

  const handleUpdateRequest = async (updated: SelectionRequest) => {
    setActionError(null);
    setData((prev) =>
      prev
        ? {
            ...prev,
            requests: prev.requests.map((r) => (r.id === updated.id ? updated : r)),
          }
        : prev,
    );
    try {
      await updateRequest(updated);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
      await reloadCabinet(true);
    }
  };

  const handleDeleteRequest = async (id: string) => {
    setActionError(null);
    try {
      await deleteRequest(id);
      setActiveRequestId((prev) => (prev === id ? null : prev));
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleUploadProjectFile = useCallback(
    (file: File, folder: ProjectFileFolder, projectId: string | null) => {
      const nowIso = new Date().toISOString();
      const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const localStorageKey = `disk/${projectId ?? 'personal'}/${folder}/${Date.now()}_${file.name}`;
      const store = fileBlobStoreRef.current;
      store.delete(localStorageKey);
      store.set(localStorageKey, file);
      let totalBytes = 0;
      for (const blob of store.values()) totalBytes += blob.size;
      for (const key of Array.from(store.keys())) {
        if (store.size <= 1) break;
        if (store.size <= MAX_BLOB_STORE_ENTRIES && totalBytes <= MAX_BLOB_STORE_BYTES) break;
        const evicted = store.get(key);
        if (evicted) totalBytes -= evicted.size;
        store.delete(key);
      }
      setProjectFiles((prev) =>
        addFileRevision(prev ?? [], {
          id,
          projectId,
          folder,
          category: inferProjectFileCategory(folder, file.name),
          name: file.name,
          mime: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          authorName: data?.currentUser.name ?? 'Пользователь',
          storageKey: localStorageKey,
          nowIso,
        }),
      );

      const uploadProjectId = projectId ?? 'personal';
      void uploadAttachmentFile(uploadProjectId, file, { folder })
        .then((uploaded) => {
          fileBlobStoreRef.current.set(uploaded.storageKey, file);
          setProjectFiles((prev) =>
            (prev ?? []).map((pf) => {
              const hasTargetRev = pf.revisions.some((r) => r.storageKey === localStorageKey);
              if (!hasTargetRev) return pf;
              return {
                ...pf,
                revisions: pf.revisions.map((r) =>
                  r.storageKey === localStorageKey
                    ? {
                        ...r,
                        storageKey: uploaded.storageKey,
                        serverFileId: uploaded.fileId,
                      }
                    : r,
                ),
              };
            }),
          );
        })
        .catch(() => {
          // Если сервер недоступен (например, офлайн-мок), локальная копия остаётся в памяти сессии.
        });
    },
    [data?.currentUser.name],
  );

  const handleAddExternalLink = useCallback(
    (
      draft: CloudLinkDraft,
      folder: ProjectFileFolder,
      projectId: string | null,
    ): ProjectFileRecord => {
      const nowIso = new Date().toISOString();
      const id = `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const authorName = data?.currentUser.name ?? 'Пользователь';
      const { record } = addExternalLinkRevision(projectFiles ?? [], {
        id,
        projectId,
        folder,
        name: draft.name,
        externalUrl: draft.url,
        declaredSizeLabel: draft.declaredSizeLabel,
        accessNote: draft.accessNote,
        comment: draft.comment,
        authorName,
        nowIso,
      });
      setProjectFiles(
        (prev) =>
          addExternalLinkRevision(prev ?? [], {
            id: record.id,
            projectId,
            folder,
            name: draft.name,
            externalUrl: draft.url,
            declaredSizeLabel: draft.declaredSizeLabel,
            accessNote: draft.accessNote,
            comment: draft.comment,
            authorName,
            nowIso,
          }).files,
      );
      return record;
    },
    [data?.currentUser.name, projectFiles],
  );

  const handleUpdateExternalLink = useCallback(
    (fileId: string, draft: CloudLinkDraft) => {
      const nowIso = new Date().toISOString();
      const authorName = data?.currentUser.name ?? 'Пользователь';
      setProjectFiles((prev) => {
        const existing = (prev ?? []).find((f) => f.id === fileId);
        if (!existing) return prev ?? [];
        return addExternalLinkRevision(prev ?? [], {
          existingFileId: fileId,
          projectId: existing.projectId,
          folder: existing.folder,
          category: existing.category,
          name: draft.name || existing.name,
          externalUrl: draft.url,
          declaredSizeLabel: draft.declaredSizeLabel,
          accessNote: draft.accessNote,
          comment: draft.comment,
          authorName,
          nowIso,
        }).files;
      });
    },
    [data?.currentUser.name],
  );

  const handleToggleExternalLinkStatus = useCallback((fileId: string) => {
    setProjectFiles((prev) => toggleExternalLinkStatus(prev ?? [], fileId));
  }, []);

  const handleDownloadFileRevision = useCallback(
    (file: ProjectFileRecord, revision: number) => {
      const rev = file.revisions.find((r) => r.revision === revision) ?? file.revisions[0];
      const revisionExternalUrl = rev?.externalUrl;
      if (revisionExternalUrl || isExternalLinkRecord(file)) {
        const rawUrl = revisionExternalUrl ?? file.externalUrl ?? '';
        const provider =
          revisionExternalUrl && revisionExternalUrl !== file.externalUrl
            ? undefined
            : file.externalProvider;
        openCloudLinkSafely(rawUrl, provider, file.name, setExternalLinkConfirm);
        return;
      }
      const storedBlob = rev ? fileBlobStoreRef.current.get(rev.storageKey) : undefined;
      if (rev && storedBlob) {
        fileBlobStoreRef.current.delete(rev.storageKey);
        fileBlobStoreRef.current.set(rev.storageKey, storedBlob);
      }
      if (!storedBlob && rev?.serverFileId) {
        const href = getAttachmentDownloadUrl(file.projectId ?? 'personal', rev.serverFileId);
        const link = document.createElement('a');
        link.href = href;
        link.download = file.name;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
        return;
      }
      const blob =
        storedBlob ??
        new Blob(
          [
            `Файл: ${file.name}\nРевизия: ${revision}\nПапка: ${file.folder}\nАвтор: ${rev?.authorName ?? '—'}\nДата: ${rev?.createdAt ?? file.updatedAt}\n`,
          ],
          { type: 'text/plain;charset=utf-8' },
        );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = storedBlob ? file.name : `${file.name}.rev${revision}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [],
  );

  const handleAttachFileToNewRequest = useCallback(
    async (file: ProjectFileRecord) => {
      setActionError(null);
      const targetProjectId = file.projectId ?? activeProjectId ?? data?.projects[0]?.id;
      try {
        const created = await createRequestDraft(targetProjectId);
        const attachment = toRequestAttachmentFromDisk(file);
        const updatedRequest: SelectionRequest = {
          ...created,
          attachments: [...(created.attachments ?? []), attachment],
        };
        await updateRequest(updatedRequest);
        setActiveRequestId(created.id);
        await reloadCabinet(true);
        navigateToSection('requests', {
          beside: true,
          projectId: created.projectId,
        });
      } catch (err) {
        showActionError(err);
      }
    },
    [activeProjectId, data?.projects, navigateToSection, reloadCabinet, showActionError],
  );

  const handleSendFileToChat = useCallback(
    (file: ProjectFileRecord) => {
      const targetProjectId = file.projectId ?? activeProjectId;
      const targetThread =
        data?.threads.find((t) => t.projectId === targetProjectId) ?? data?.threads[0];
      if (targetThread) setActiveThreadId(targetThread.id);
      if (isExternalLinkRecord(file)) {
        const providerLabel = getCloudProviderMeta(file.externalProvider).label;
        const latestUrl = file.revisions[0]?.externalUrl ?? file.externalUrl ?? '';
        const parts = [
          `Ссылка на файл в облаке (${providerLabel}): ${file.name} (ред. ${file.currentRevision})`,
          latestUrl,
        ].filter(Boolean);
        setChatPrefill(parts.join(' — '));
      } else {
        setChatPrefill(`Файл с диска проекта: ${file.name} (ред. ${file.currentRevision})`);
      }
      navigateToSection('communication', {
        beside: true,
        projectId: targetThread?.projectId ?? targetProjectId,
      });
    },
    [activeProjectId, data?.threads, navigateToSection],
  );

  // Прочитанное отмечает сам мессенджер по мере прокрутки ленты.
  const handleSelectThread = async (threadId: string) => {
    setActiveThreadId(threadId);
  };

  const handleSendMessage = async (
    threadId: string,
    text: string,
    attachment?: ChatAttachment,
  ) => {
    setActionError(null);
    try {
      await sendMessage(threadId, text, attachment);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleMarkNotificationRead = async (item: CabinetNotificationItem) => {
    try {
      await markNotificationRead(item);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleDismissNotification = async (item: CabinetNotificationItem) => {
    try {
      await dismissNotification(item);
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await markAllNotificationsRead();
      await reloadCabinet(true);
    } catch (err) {
      showActionError(err);
    }
  };

  const handleOpenNotificationTarget = async (
    item: CabinetNotificationItem,
    mode: 'here' | 'beside',
  ) => {
    setNotifOpen(false);
    await handleMarkNotificationRead(item);

    const target = item.target;
    if (target.screen === 'chat') {
      if (target.chObj) selectCurrentProject(target.chObj);
      if (target.ch) setActiveThreadId(target.ch);
      navigateToSection('communication', {
        beside: mode === 'beside',
        projectId: target.chObj ?? activeProjectId,
      });
    } else {
      if (target.projectId) selectCurrentProject(target.projectId);
      if (target.rq) setActiveRequestId(target.rq);
      navigateToSection('requests', {
        beside: mode === 'beside',
        projectId: target.projectId ?? activeProjectId,
      });
    }
  };

  const handleGlobalSearchHit = (hit: GlobalSearchHit, beside: boolean) => {
    if (hit.kind === 'project' && hit.projectId) {
      selectCurrentProject(hit.projectId);
      navigateToSection('summary', { beside, projectId: hit.projectId });
      return;
    }
    if (hit.requestId) {
      setActiveRequestId(hit.requestId);
    }
    if (hit.threadId) {
      void handleSelectThread(hit.threadId);
    }
    navigateToSection(hit.section ?? 'summary', {
      beside,
      projectId: hit.projectId ?? activeProjectId,
    });
  };

  const projectsById = useMemo(
    () => new Map((data?.projects ?? []).map((p) => [p.id, p])),
    [data],
  );

  const activeProject = useMemo(
    () => (activeProjectId ? projectsById.get(activeProjectId) ?? null : null),
    [projectsById, activeProjectId],
  );

  const leftTab = getPrimaryTab(layout);
  const rightTab = getSecondaryTab(layout);
  const splitOpen = layout.splitOpen;
  const focusedTab = getFocusedTab(layout);
  const currentSectionForHighlight = focusedTab?.section ?? 'summary';

  const activeRequestsCount = useMemo(
    () =>
      (data?.requests ?? []).filter((r) => {
        if (activeProjectId && r.projectId !== activeProjectId) return false;
        const st = String(r.status);
        return (
          st !== 'closed' &&
          st !== 'archived' &&
          st !== 'cancelled' &&
          st !== 'completed' &&
          st !== 'done'
        );
      }).length,
    [data, activeProjectId],
  );

  const unreadMessagesCount = useMemo(
    () => (data?.threads ?? []).reduce((sum, t) => sum + t.unreadCount, 0),
    [data],
  );

  // Count how many open tabs share each section so we only append short project name when helpful
  const sectionTabCounts = useMemo(() => {
    const counts = new Map<WorkspaceSection, number>();
    for (const t of layout.tabs) {
      counts.set(t.section, (counts.get(t.section) ?? 0) + 1);
    }
    return counts;
  }, [layout.tabs]);

  const renderSection = (tab: WorkspaceTab, pane: PaneId, compact: boolean) => {
    if (!data) return null;
    const nav = (
      section: WorkspaceSection,
      options?: { beside?: boolean; projectId?: string | null },
    ) => navigateToSection(section, { ...options, from: pane });

    const tabProject = tab.projectId ? projectsById.get(tab.projectId) ?? null : null;
    const canWriteProject = can(
      data.currentUser,
      'request:write',
      tabProject ?? activeProject ?? data.projects[0],
    );
    const canCreateProj = can(data.currentUser, 'project:create');

    switch (tab.section) {
      case 'summary':
        return (
          <SummarySection
            currentUser={data.currentUser}
            activeProject={tabProject}
            projects={data.projects}
            requests={data.requests}
            calculations={data.calculations}
            threads={data.threads}
            events={data.events}
            onOpenSection={(sec, opts) =>
              nav(sec, { ...opts, projectId: tab.projectId })
            }
            onOpenRequest={(reqId, beside) => {
              const req = data.requests.find((r) => r.id === reqId);
              setActiveRequestId(reqId);
              nav('requests', {
                beside,
                projectId: req?.projectId ?? tab.projectId,
              });
            }}
            onOpenThread={(threadId, beside) => {
              const thr = data.threads.find((t) => t.id === threadId);
              void handleSelectThread(threadId);
              nav('communication', {
                beside,
                projectId: thr?.projectId ?? tab.projectId,
              });
            }}
            onCreateDraft={() => {
              void handleCreateDraft(tab.projectId ?? activeProjectId ?? undefined, undefined, false);
            }}
          />
        );

      case 'projects':
        return (
          <ProjectsSection
            projects={data.projects}
            activeProjectId={activeProjectId}
            rooms={data.rooms}
            systems={data.systems}
            requests={data.requests}
            calculations={data.calculations}
            canCreate={canCreateProj}
            onSelectActiveProject={(projId) => selectCurrentProject(projId)}
            onOpenNewProjectWizard={() => {
              closeAllChrome();
              setNewProjectWizardOpen(true);
            }}
            onOpenProjectSettings={(projId, group) =>
              openProjectSettingsFor(projId, group ?? 'general')
            }
            onOpenProjectRequests={(projId) => {
              selectCurrentProject(projId);
              setActiveRequestId(null);
              nav('requests', { beside: true, projectId: projId });
            }}
            onCreateDraftForProject={(projId) => {
              selectCurrentProject(projId);
              void handleCreateDraft(projId, undefined, true);
            }}
          />
        );

      case 'project_settings': {
        const settingsProject = tabProject ?? activeProject ?? data.projects[0] ?? null;
        return (
          <ProjectSettingsSection
            project={settingsProject}
            rooms={data.rooms}
            systems={data.systems}
            calculations={data.calculations}
            users={data.users}
            organizations={data.organizations}
            currentUser={data.currentUser}
            canEdit={can(data.currentUser, 'project:edit', settingsProject ?? undefined)}
            canArchive={can(data.currentUser, 'project:archive', settingsProject ?? undefined)}
            canDelete={can(data.currentUser, 'project:delete', settingsProject ?? undefined)}
            initialGroup={settingsInitialGroup}
            onSaveProject={handleUpdateProjectSettings}
            onSaveRooms={handleSaveProjectRooms}
            onSaveSystems={handleSaveProjectSystems}
            onArchiveProject={handleArchiveProject}
            onTransferProject={handleTransferProject}
            onDeleteProject={handleDeleteProject}
            onOpenInvites={() => nav('invites')}
          />
        );
      }

      case 'calculations':
        return (
          <CalculationsSection
            projects={data.projects}
            rooms={data.rooms}
            systems={data.systems}
            catalog={data.catalog}
            calculations={data.calculations}
            activeProjectId={tab.projectId}
            initialProgram={calcProgramSeed}
            canWrite={canWriteProject}
            compact={compact}
            onSaveCalculation={handleSaveCalculation}
            onApplyToSystem={handleApplyCalculationToSystem}
            onArchiveCalculation={handleArchiveCalculation}
            onDetachCalculation={handleDetachCalculation}
            onTransferToDraft={(item, projId) => {
              void handleCreateDraft(projId || activeProjectId || undefined, item, true);
            }}
            onOpenSelectionWithAirflow={(airflowM3h, pressurePa) => {
              setSelectionSeed((s) => ({
                category: 'ahu',
                airflow: airflowM3h,
                pressure: pressurePa,
                tab: 'catalog',
                key: s.key + 1,
              }));
              nav('selection', { beside: true, projectId: tab.projectId });
            }}
            onCreateSelectionRequirement={async (params) => {
              await handleCreateSelectionRequirement(params, { openSelectionBeside: true });
            }}
            onOpenSettingsBeside={(projId, group) => {
              setSettingsInitialGroup(group ?? 'climate');
              nav('project_settings', { beside: true, projectId: projId });
            }}
            onSendCalcToChat={(projId, summaryText) => {
              const targetThread =
                data.threads.find((t) => t.projectId === projId) ?? data.threads[0];
              if (targetThread) setActiveThreadId(targetThread.id);
              setChatPrefill(summaryText);
              nav('communication', {
                beside: true,
                projectId: targetThread?.projectId ?? projId,
              });
            }}
          />
        );

      case 'selection':
        return (
          <SelectionSection
            catalog={data.catalog}
            projects={data.projects}
            requirements={data.requirements}
            positions={data.positions}
            activeRequirementId={activeRequirementId}
            activeProjectId={tab.projectId ?? activeProjectId}
            canWrite={canWriteProject}
            initialCategory={selectionSeed.category ?? 'all'}
            initialAirflow={selectionSeed.airflow}
            initialPressure={selectionSeed.pressure}
            initialTab={selectionSeed.tab}
            onSelectRequirement={(id) => setActiveRequirementId(id)}
            onCreateManualRequirement={(input) =>
              handleCreateSelectionRequirement(input, { openSelectionBeside: false })
            }
            onAcceptVariant={handleAcceptSelectionVariant}
            onReopenStaleRequirement={handleReopenStaleRequirement}
            onUpdatePositionAccessories={handleUpdatePositionAccessories}
            onAddUnitToDraft={(item, projId) => {
              void handleCreateDraft(projId || activeProjectId || undefined, item, true);
            }}
            onDiscussUnitInChat={(unit: VezaCatalogUnit, airflowM3h?: number, pressurePa?: number) => {
              const targetThread =
                data.threads.find((t) => t.projectId === (tab.projectId ?? activeProjectId)) ??
                data.threads[0];
              if (targetThread) setActiveThreadId(targetThread.id);
              setChatPrefill(
                `Прошу проверить подбор ${unit.model} (${unit.series}) на L = ${airflowM3h ?? '—'} м³/ч${pressurePa ? `, ΔP = ${pressurePa} Па` : ' (напор уточняется)'}.`,
              );
              nav('communication', {
                beside: true,
                projectId: targetThread?.projectId ?? tab.projectId,
              });
            }}
            onDiscussPositionInChat={(pos) => {
              const targetThread =
                data.threads.find((t) => t.projectId === pos.projectId) ?? data.threads[0];
              if (targetThread) setActiveThreadId(targetThread.id);
              setChatPrefill(
                `Позиция ${pos.systemTag} (${pos.model}, ${pos.moduleName ?? 'ВЕЗА'} ${pos.moduleVersion ?? ''}, требование ред. ${pos.requirementRevision ?? 1}): L = ${pos.operatingPoint?.airflowM3h ?? '—'} м³/ч${pos.operatingPoint?.pressurePa ? `, Pсв = ${pos.operatingPoint.pressurePa} Па` : ''}. Прошу проверить комплектацию.`,
              );
              nav('communication', {
                beside: true,
                projectId: targetThread?.projectId ?? pos.projectId,
              });
            }}
          />
        );

      case 'equipment': {
        const equipProject = tabProject ?? activeProject ?? data.projects[0] ?? null;
        return (
          <EquipmentSection
            project={equipProject}
            positions={data.positions}
            requests={data.requests}
            systems={data.systems}
            rooms={data.rooms}
            calculations={data.calculations}
            verificationPolicy={data.verificationPolicy}
            canWrite={canWriteProject}
            onUpdatePositionAccessories={handleUpdatePositionAccessories}
            onAddManualPosition={handleAddManualPosition}
            onCreateKpFromSpec={handleCreateKpFromSpec}
            onOpenSelection={() => {
              setSelectionSeed((s) => ({ ...s, tab: 'modules', key: s.key + 1 }));
              nav('selection', {
                beside: true,
                projectId: equipProject?.id ?? tab.projectId,
              });
            }}
            onDiscussPosition={(pos) => {
              const targetThread =
                data.threads.find((t) => t.projectId === pos.projectId) ?? data.threads[0];
              if (targetThread) setActiveThreadId(targetThread.id);
              setChatPrefill(
                `Позиция ${pos.systemTag} (${pos.model ?? pos.kind}) из спецификации: прошу проверить комплектацию и статус.`,
              );
              nav('communication', {
                beside: true,
                projectId: targetThread?.projectId ?? pos.projectId,
              });
            }}
          />
        );
      }

      case 'requests':
        return (
          <RequestsSection
            requests={data.requests}
            projects={data.projects}
            projectFiles={projectFiles}
            onAddExternalLink={handleAddExternalLink}
            activeRequestId={activeRequestId}
            projectFilterId={tab.projectId}
            canWrite={canWriteProject}
            compact={compact}
            onClearProjectFilter={() =>
              nav('requests', { projectId: null })
            }
            onSelectRequest={(id) => setActiveRequestId(id)}
            onCreateDraft={(projId) => {
              void handleCreateDraft(projId ?? activeProjectId ?? undefined);
            }}
            onUpdateRequest={(req) => {
              void handleUpdateRequest(req);
            }}
            onSplitPartialRequest={handleSplitPartialRequest}
            onDeleteRequest={(id) => {
              void handleDeleteRequest(id);
            }}
            onRefresh={() => {
              void reloadCabinet(true);
            }}
            onDiscussRequestInChat={(req) => {
              const thread =
                data.threads.find(
                  (t) => t.requestId === req.id || t.projectId === req.projectId,
                ) ?? data.threads[0];
              if (thread) setActiveThreadId(thread.id);
              setChatPrefill(
                `По заявке ${req.code} («${req.title}»): прошу сориентировать по габаритам и срокам подбора.`,
              );
              nav('communication', {
                beside: true,
                projectId: req.projectId,
              });
            }}
          />
        );

      case 'files': {
        const filesProject = tabProject ?? activeProject ?? data.projects[0] ?? null;
        return (
          <FilesSection
            activeProject={filesProject}
            projects={data.projects}
            files={projectFiles ?? []}
            initialScope="project"
            onUploadFile={handleUploadProjectFile}
            onAddExternalLink={handleAddExternalLink}
            onUpdateExternalLink={handleUpdateExternalLink}
            onToggleExternalLinkStatus={handleToggleExternalLinkStatus}
            onDownloadRevision={handleDownloadFileRevision}
            onAttachToNewRequest={
              canWriteProject ? (file) => void handleAttachFileToNewRequest(file) : undefined
            }
            onSendToChat={handleSendFileToChat}
          />
        );
      }

      case 'communication':
        return (
          <CommunicationSection
            threads={data.threads}
            projects={data.projects}
            currentUser={data.currentUser}
            activeThreadId={activeThreadId}
            requests={data.requests}
            projectFiles={projectFiles}
            onProjectFilesChange={setProjectFiles}
            prefillMessage={chatPrefill}
            onConsumePrefill={() => setChatPrefill(null)}
            onSelectThread={setActiveThreadId}
            onChanged={() => {
              void reloadCabinet(true);
            }}
            onOpenRequestFromChat={(reqId) => {
              const req = data.requests.find((r) => r.id === reqId);
              setActiveRequestId(reqId);
              nav('requests', {
                beside: true,
                projectId: req?.projectId ?? tab.projectId,
              });
            }}
          />
        );

      case 'profile':
        return (
          <ProfileSection
            currentUser={data.currentUser}
            sessions={data.sessions}
            allProjects={data.projects}
            activeProject={activeProject}
            files={projectFiles ?? []}
            theme={theme}
            onChangeTheme={onChangeTheme}
            onUploadFile={handleUploadProjectFile}
            onAddExternalLink={handleAddExternalLink}
            onUpdateExternalLink={handleUpdateExternalLink}
            onToggleExternalLinkStatus={handleToggleExternalLinkStatus}
            onDownloadRevision={handleDownloadFileRevision}
            onAttachToNewRequest={
              canWriteProject ? (file) => void handleAttachFileToNewRequest(file) : undefined
            }
            onSendToChat={handleSendFileToChat}
            onRefresh={() => reloadCabinet(true)}
            onSignOut={() => {
              void handleSignOut();
            }}
          />
        );

      case 'invites':
        return (
          <InvitesSection
            currentUser={data.currentUser}
            organizations={data.organizations}
            invites={data.invites}
            onRefresh={() => reloadCabinet(true)}
            onOpenInviteLink={onOpenInvitePreview}
          />
        );
    }
  };

  // Thin foreign-project banner rendered under pane header when tab belongs to another project (§1.1)
  const renderForeignProjectStrip = (tab: WorkspaceTab) => {
    if (!isForeignProjectTab(tab, activeProjectId)) return null;
    const tabProject = tab.projectId ? projectsById.get(tab.projectId) ?? null : null;
    const tabProjectName = tabProject
      ? tabProject.shortName || tabProject.name
      : 'Без проекта';

    return (
      <div
        role="status"
        className="shrink-0 px-4 py-1.5 bg-[var(--amber-soft)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--amber-text)]"
      >
        <div className="inline-flex items-center gap-2 min-w-0">
          {tabProject ? (
            <span
              className="w-2 h-2 rounded-[2px] rotate-45 shrink-0"
              style={{ backgroundColor: tabProject.color ?? 'var(--amber)' }}
              aria-hidden="true"
            />
          ) : (
            <CircleDashed className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            Это вкладка {tabProject ? `проекта «${tabProjectName}»` : 'режима «Без проекта»'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => selectCurrentProject(tab.projectId)}
            className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--line-2)] text-[11px] font-semibold text-[var(--text)] hover:bg-[var(--hover)] whitespace-nowrap cursor-pointer"
          >
            Сделать проект текущим
          </button>
          {activeProject && (
            <button
              type="button"
              onClick={() =>
                navigateToSection(tab.section, { projectId: activeProject.id })
              }
              className="text-[11px] font-medium underline hover:opacity-80 whitespace-nowrap cursor-pointer"
            >
              Открыть для «{activeProject.shortName || activeProject.name}»
            </button>
          )}
        </div>
      </div>
    );
  };

  if (!visible) return null;

  const describeTab = (tab: WorkspaceTab) => {
    const meta = getSectionMeta(tab.section);
    const proj = tab.projectId ? projectsById.get(tab.projectId) ?? null : null;
    const scoped = isProjectScopedSection(tab.section);
    const isForeign = isForeignProjectTab(tab, activeProjectId);
    return {
      label: meta.shortLabel,
      Icon: meta.icon,
      tooltip: scoped ? (proj ? `Проект: ${proj.name}` : 'Без проекта') : meta.label,
      scoped,
      projectName: proj ? proj.shortName || proj.name : null,
      projectColor: proj?.color ?? null,
      showProjectHint: (sectionTabCounts.get(tab.section) ?? 0) > 1 || isForeign,
      isForeign,
    };
  };

  const describePane = (tab: WorkspaceTab) => {
    const meta = getSectionMeta(tab.section);
    const proj = tab.projectId ? projectsById.get(tab.projectId) ?? null : null;
    return {
      label: meta.label,
      Icon: meta.icon,
      projectName: isProjectScopedSection(tab.section)
        ? proj
          ? proj.shortName || proj.name
          : 'Без проекта'
        : null,
      projectColor: proj?.color ?? null,
    };
  };

  const renderPaneBody = (tab: WorkspaceTab, pane: PaneId, single: boolean) => (
    <WorkspacePaneContext.Provider value={getPaneContext(pane, tab.id)}>
      <ErrorBoundary key={`${tab.id}-${data?.currentUser.id}`}>
        {renderSection(tab, pane, !single)}
      </ErrorBoundary>
    </WorkspacePaneContext.Provider>
  );

  const chooserOptions: ChooserOption[] = [...TOP_BAR_SECTIONS, getSectionMeta('communication')]
    .filter((m) => m.id !== 'projects' || true)
    .map((m) => ({ m, tab: createWorkspaceTab(m.id, activeProjectId) }))
    .filter(({ tab }) => tab.id !== layout.primaryId)
    .map(({ m }) => ({
      id: m.id,
      label: m.label,
      hint: activeProject ? activeProject.shortName || activeProject.name : undefined,
      Icon: m.icon,
      onChoose: () => updateLayout((l) => chooseSecondary(l, m.id, activeProjectId)),
    }));

  const canCreateProject = Boolean(data && can(data.currentUser, 'project:create'));
  const canReadInvites = Boolean(data && can(data.currentUser, 'invite:read'));

  const dockPrimarySections = useMemo(
    () => DOCK_PRIMARY_SECTION_IDS.map((id) => getSectionMeta(id)),
    [],
  );

  const visibleCatalogItems = useMemo(
    () => DOCK_CATALOG_ITEMS.filter((item) => !item.requiresInviteRead || canReadInvites),
    [canReadInvites],
  );

  const filteredCatalogItems = useMemo(() => {
    const q = dockCatalogQuery.trim().toLowerCase();
    if (!q) return visibleCatalogItems;
    return visibleCatalogItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.shortLabel.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.includes(q),
    );
  }, [visibleCatalogItems, dockCatalogQuery]);

  const visibleNotifications = useMemo(() => {
    if (!data) return [];
    return filterNotifications(
      data.notifications,
      'all',
      false,
      data.readRevisions,
      data.dismissedRevisions,
    );
  }, [data]);

  const latestUnreadNotification = useMemo(() => {
    if (!data) return null;
    return (
      visibleNotifications.find((item) => isNotificationUnread(item, data.readRevisions)) ?? null
    );
  }, [data, visibleNotifications]);

  const unreadNotifCount = data?.notificationCounts.totalUnread ?? 0;

  const dockPinnedItems = useMemo(() => {
    const byId = new Map(visibleCatalogItems.map((item) => [item.id, item]));
    return dockPinnedIds
      .map((id) => byId.get(id))
      .filter((item): item is DockCatalogItem => Boolean(item) && !item!.isCoreDock);
  }, [visibleCatalogItems, dockPinnedIds]);

  const sortedDockProjects = useMemo(() => {
    if (!data) return [];
    const pinnedSet = new Set(pinnedProjectIds);
    const recentOrder = new Map(recentProjectIds.map((id, idx) => [id, idx]));
    return [...data.projects].sort((a, b) => {
      if (a.id === activeProjectId) return -1;
      if (b.id === activeProjectId) return 1;
      const aPin = pinnedSet.has(a.id) ? 0 : 1;
      const bPin = pinnedSet.has(b.id) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      const aRec = recentOrder.get(a.id) ?? 999;
      const bRec = recentOrder.get(b.id) ?? 999;
      if (aRec !== bRec) return aRec - bRec;
      return a.name.localeCompare(b.name, 'ru');
    });
  }, [data, activeProjectId, pinnedProjectIds, recentProjectIds]);

  const openCatalogItem = (item: DockCatalogItem, beside?: boolean) => {
    if (item.settingsGroup) {
      setSettingsInitialGroup(item.settingsGroup);
    }
    if (item.section === 'calculations') {
      setCalcProgramSeed(undefined);
    }
    setDockCatalogOpen(false);
    navigateToSection(item.section, { beside });
  };

  const getCatalogItemHint = (item: DockCatalogItem): string | null => {
    if (!data) return null;
    switch (item.id) {
      case 'projects':
        return String(data.projects.length);
      case 'climate':
        return activeProject?.city || 'СП 131';
      case 'files': {
        const cnt = activeProjectId
          ? projectFiles.filter((f) => f.projectId === activeProjectId).length
          : projectFiles.length;
        return cnt > 0 ? String(cnt) : null;
      }
      case 'calculations': {
        const cnt = activeProjectId
          ? data.calculations.filter((c) => c.projectId === activeProjectId).length
          : data.calculations.length;
        return cnt > 0 ? String(cnt) : null;
      }
      case 'selection': {
        const cnt = activeProjectId
          ? data.requirements.filter((r) => r.projectId === activeProjectId).length
          : data.requirements.length;
        return cnt > 0 ? String(cnt) : null;
      }
      case 'equipment': {
        const cnt = activeProjectId
          ? data.positions.filter((p) => p.projectId === activeProjectId).length
          : data.positions.length;
        return cnt > 0 ? `${cnt} поз.` : null;
      }
      case 'requests':
        return activeRequestsCount > 0 ? String(activeRequestsCount) : null;
      case 'communication':
        return unreadMessagesCount > 0 ? `${unreadMessagesCount} нов.` : null;
      case 'profile':
        return data.currentUser.initials;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen h-screen flex flex-col bg-[var(--desk)] text-[var(--text)] overflow-hidden relative">
      {/* Вкладки рабочей области + единственный переключатель «две панели» */}
      <WorkspaceTabStrip
        layout={layout}
        narrow={narrow}
        describe={describeTab}
        workspaceRef={splitContainerRef}
        onActivate={(tabId) => updateLayout((l) => focusTab(l, tabId))}
        onClose={handleCloseTab}
        onPlace={(tabId, pane) => updateLayout((l) => placeTab(l, tabId, pane))}
        onToggleSplit={() => updateLayout(toggleSplit)}
        onDropZoneChange={setDropZone}
      />

      {/* Action error banner */}
      {actionError && (
        <div
          role="alert"
          className="shrink-0 bg-[var(--rose-soft)] border-b border-[var(--line)] px-4 py-2 flex items-center justify-between gap-3 text-xs text-[var(--rose-text)]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Скрыть предупреждение"
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main Workspace Area */}
      <main className="flex-1 min-h-0 flex overflow-hidden pb-[68px]">
        {loading && !data ? (
          <div className="flex-1 p-6 max-w-5xl mx-auto w-full space-y-4">
            <div className="h-8 w-64 bg-[var(--surface)] border border-[var(--line)] rounded-lg animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="h-28 bg-[var(--surface)] border border-[var(--line)] rounded-xl animate-pulse" />
              <div className="h-28 bg-[var(--surface)] border border-[var(--line)] rounded-xl animate-pulse" />
              <div className="h-28 bg-[var(--surface)] border border-[var(--line)] rounded-xl animate-pulse" />
            </div>
            <div className="h-64 bg-[var(--surface)] border border-[var(--line)] rounded-xl animate-pulse" />
          </div>
        ) : loadError && !data ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-[var(--surface)] border border-[var(--line)] rounded-xl p-6 space-y-3 text-center">
              <AlertCircle className="w-8 h-8 text-[var(--rose-text)] mx-auto" aria-hidden="true" />
              <h2 className="text-base font-bold text-[var(--text)]">
                Не удалось открыть кабинет
              </h2>
              <p className="text-xs text-[var(--text-2)]">{loadError}</p>
              <button
                type="button"
                onClick={() => void reloadCabinet(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Повторить загрузку</span>
              </button>
            </div>
          </div>
        ) : (
          <SplitWorkspace
            layout={layout}
            narrow={narrow}
            containerRef={splitContainerRef}
            describe={describePane}
            renderStrip={renderForeignProjectStrip}
            renderBody={renderPaneBody}
            chooserOptions={chooserOptions}
            dropZone={dropZone}
            dropLabel={
              !layout.splitOpen
                ? 'Открыть рядом'
                : dropZone === 'secondary'
                  ? 'Справа'
                  : 'Слева'
            }
            onFocusPane={(pane) => updateLayout((l) => setFocus(l, pane))}
            onRatioChange={(r) => updateLayout((l) => setRatio(l, r))}
            onSwap={() => updateLayout(swapPanes)}
            onCloseSecondary={() => updateLayout(closeSecondary)}
            onToggleCollapsed={(c) => updateLayout((l) => setCollapsed(l, c))}
          />
        )}
      </main>

      {pendingChange && (() => {
        const allEntries = pendingChange.losing.flatMap((g) => g.entries);
        const canSaveAll = allEntries.length > 0 && allEntries.every((e) => typeof e.save === 'function');
        const clearLosing = () => {
          const ids = new Set(pendingChange.losing.map((g) => g.tabId));
          setDirtyEntries((prev) => {
            const next = new Map(prev);
            for (const id of ids) next.delete(id);
            return next;
          });
        };
        return (
          <div
            className="fixed inset-0 z-[75] bg-black/40 flex items-center justify-center px-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !pendingSaving) setPendingChange(null);
            }}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="ws-dirty-title"
              className="w-full max-w-[440px] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl p-5"
              style={{ boxShadow: 'var(--shadow-pop)' }}
            >
              <h2 id="ws-dirty-title" className="text-sm font-bold text-[var(--text)]">
                Есть несохранённые изменения
              </h2>
              <p className="mt-1.5 text-xs text-[var(--text-2)]">
                Не сохранены правки:
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-[var(--text)] list-disc pl-4">
                {allEntries.map((entry, idx) => (
                  <li key={idx}>{entry.label}</li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  autoFocus
                  disabled={pendingSaving}
                  onClick={() => setPendingChange(null)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={pendingSaving}
                  onClick={() => {
                    const { next, onCommit } = pendingChange;
                    clearLosing();
                    setPendingChange(null);
                    commitLayout(next, { force: true, onCommit });
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg text-[var(--rose-text)] bg-[var(--rose-soft)] hover:opacity-90 cursor-pointer"
                >
                  Не сохранять
                </button>
                {canSaveAll && (
                  <button
                    type="button"
                    disabled={pendingSaving}
                    onClick={async () => {
                      setPendingSaving(true);
                      try {
                        for (const entry of allEntries) {
                          const ok = await entry.save?.();
                          if (ok === false) {
                            setPendingChange(null);
                            return;
                          }
                        }
                        const { next, onCommit } = pendingChange;
                        clearLosing();
                        setPendingChange(null);
                        commitLayout(next, { force: true, onCommit });
                      } catch (err) {
                        showActionError(err);
                      } finally {
                        setPendingSaving(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-on)] hover:opacity-90 cursor-pointer"
                  >
                    {pendingSaving ? 'Сохранение…' : 'Сохранить'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {navMenu && (
        <ContextMenu
          x={navMenu.x}
          y={navMenu.y}
          label={`Раздел ${getSectionMeta(navMenu.section).label}`}
          items={
            [
              {
                id: 'here',
                label: 'Открыть',
                onSelect: () => navigateToSection(navMenu.section),
              },
              {
                id: 'beside',
                label: 'Открыть рядом',
                hint: 'Shift+клик',
                onSelect: () => navigateToSection(navMenu.section, { beside: true }),
              },
            ] satisfies ContextMenuItem[]
          }
          onClose={() => setNavMenu(null)}
        />
      )}

      {/* Global Search Modal (Ctrl+K) */}
      {data && (
        <GlobalSearchModal
          open={searchOpen}
          projects={data.projects}
          requests={data.requests}
          calculations={data.calculations}
          threads={data.threads}
          catalog={data.catalog}
          onClose={() => setSearchOpen(false)}
          onSelectHit={handleGlobalSearchHit}
        />
      )}

      {/* Quick Messages Drawer (💬) */}
      {data && (
        <QuickMessagesDrawer
          open={messagesDrawerOpen}
          threads={data.threads}
          projects={data.projects}
          currentProjectId={activeProjectId}
          onClose={() => setMessagesDrawerOpen(false)}
          onOpenThread={(threadId, beside) => {
            const thr = data.threads.find((t) => t.id === threadId);
            void handleSelectThread(threadId);
            navigateToSection('communication', {
              beside,
              projectId: thr?.projectId ?? activeProjectId,
            });
          }}
          onOpenAllMessages={(beside) => {
            navigateToSection('communication', { beside });
          }}
        />
      )}

      {/* Stitch v2 dock & notification animations */}
      <style>{`
        @keyframes vezaPopIn {
          0% { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.975); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
        }
        @keyframes vezaNotifRowIn {
          0% { opacity: 0; transform: translate3d(-6px, 0, 0); }
          100% { opacity: 1; transform: translate3d(0, 0, 0); }
        }
        #dock-catalog.dock-open .dock-cat-row {
          animation: vezaPopIn 260ms cubic-bezier(0.16, 1, 0.3, 1) both;
        }
        #dock-notif-menu.dock-open .notif-row {
          animation: vezaNotifRowIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
      `}</style>

      {/* Transparent backdrop for upward dock popovers */}
      {(dockCatalogOpen || projectMenuOpen || profileMenuOpen || notifOpen) && (
        <div
          className="fixed inset-0 z-[25]"
          onClick={closeAllChrome}
          aria-hidden="true"
        />
      )}

      {/* Upward 2-column Glassmorphic Catalog of Sections (#dock-catalog, Stitch v2) */}
      <section
        id="dock-catalog"
        role="dialog"
        aria-label="Разделы кабинета"
        aria-hidden={!dockCatalogOpen}
        className={`fixed bottom-16 left-1/2 -translate-x-1/2 w-[min(680px,calc(100%-24px))] max-h-[calc(100vh-96px)] overflow-y-auto z-40 rounded-xl border border-[var(--line-2)]/90 bg-[var(--surface)]/85 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_20px_48px_-12px_rgba(12,24,18,0.22)] ring-1 ring-inset ring-white/60 dark:ring-white/10 pane-scroll origin-bottom transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          dockCatalogOpen
            ? 'dock-open opacity-100 visible pointer-events-auto translate-y-0 scale-100'
            : 'dock-closed opacity-0 invisible pointer-events-none translate-y-2.5 scale-[0.975]'
        }`}
      >
        <div className="px-3.5 py-2.5 border-b border-[var(--line)] bg-[var(--side)]/90 flex items-center gap-2.5">
          <LayoutGrid className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
          <span className="text-[13px] font-semibold text-[var(--text)] shrink-0">Разделы</span>
          <span className="w-px h-4 bg-[var(--line)] shrink-0" aria-hidden="true" />
          <Search className="w-3.5 h-3.5 text-[var(--text-2)] shrink-0" aria-hidden="true" />
          <input
            ref={dockCatalogInputRef}
            id="dock-search-input"
            type="text"
            value={dockCatalogQuery}
            onChange={(e) => setDockCatalogQuery(e.target.value)}
            placeholder="Поиск по разделам, модулям и статусам..."
            className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:ring-0"
          />
          {data && (
            <button
              type="button"
              onClick={() => {
                setDockCatalogOpen(false);
                setSearchOpen(true);
              }}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-[var(--line)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] shrink-0 cursor-pointer"
            >
              <Search className="w-3 h-3" aria-hidden="true" />
              <span>Поиск по данным</span>
            </button>
          )}
          <span className="text-[11px] font-medium text-[var(--text-2)] hidden sm:inline shrink-0">
            + закрепить
          </span>
          <kbd className="font-mono-tech text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[var(--text-2)] shrink-0">
            Esc
          </kbd>
        </div>

        {filteredCatalogItems.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-[var(--text-2)]">
              По запросу «{dockCatalogQuery}» разделы не найдены.
            </p>
            {data && (
              <button
                type="button"
                onClick={() => {
                  setDockCatalogOpen(false);
                  setSearchOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)] cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Искать среди проектов, заявок и каталога</span>
              </button>
            )}
          </div>
        ) : (
          <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {DOCK_CATALOG_GROUPS.map((grp, groupIdx) => {
              const items = filteredCatalogItems.filter((item) => item.group === grp.id);
              if (items.length === 0) return null;
              return (
                <div
                  key={grp.id}
                  className={`flex flex-col gap-1.5 ${
                    groupIdx > 0 ? 'md:border-l md:border-[var(--line)] md:pl-3.5' : ''
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-2)] px-2 pb-0.5">
                    {grp.title}
                  </div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive =
                      currentSectionForHighlight === item.section &&
                      (!item.settingsGroup || settingsInitialGroup === item.settingsGroup);
                    const isPinned = dockPinnedIds.includes(item.id);
                    const hint = getCatalogItemHint(item);
                    const hintBadgeClass =
                      item.id === 'requests'
                        ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                        : item.id === 'communication'
                          ? 'bg-[var(--rose-soft)] text-[var(--rose-text)]'
                          : item.id === 'calculations'
                            ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                            : 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]';
                    return (
                      <div key={item.id} className="dock-cat-row flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openCatalogItem(item)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setNavMenu({ x: e.clientX, y: e.clientY, section: item.section });
                          }}
                          className={`flex-1 min-w-0 px-2.5 py-2 rounded-md border flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                              : 'border-transparent hover:border-[var(--line)] text-[var(--text)] hover:bg-[var(--hover)]'
                          }`}
                        >
                          <Icon
                            className={`w-[18px] h-[18px] shrink-0 ${
                              isActive
                                ? 'text-[var(--accent-text)]'
                                : item.id === 'requests'
                                  ? 'text-[var(--amber-text)]'
                                  : 'text-[var(--text-2)]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] font-semibold leading-tight truncate">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-[var(--text-2)] leading-tight mt-0.5 truncate">
                              {item.description}
                            </div>
                          </div>
                          {hint && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono-tech text-[11px] font-semibold shrink-0 ${hintBadgeClass}`}
                            >
                              {hint}
                            </span>
                          )}
                        </button>

                        {item.isCoreDock ? (
                          <span
                            title="Основной раздел (всегда в нижнем доке)"
                            className="w-7 h-7 rounded border border-[var(--line)] bg-[var(--side)] text-[var(--text-3)] inline-flex items-center justify-center shrink-0"
                          >
                            <Pin className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleDockPinItem(item.id);
                            }}
                            aria-pressed={isPinned}
                            title={
                              isPinned
                                ? 'Открепить из нижней панели'
                                : 'Закрепить в доке'
                            }
                            className={`dock-pin-btn w-7 h-7 rounded border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                              isPinned
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                : 'border-[var(--line)] hover:bg-[var(--hover)] text-[var(--text-2)]'
                            }`}
                          >
                            {isPinned ? (
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Upward Project Switcher Menu (#dock-project-menu, Stitch v2 glassmorphic) */}
      {data && (
        <section
          id="dock-project-menu"
          role="dialog"
          aria-label="Выбор проекта"
          aria-hidden={!projectMenuOpen}
          style={{ left: `${projectMenuLeft}px` }}
          className={`fixed bottom-16 w-[300px] sm:w-[320px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-96px)] overflow-y-auto z-40 rounded-xl border border-[var(--line-2)]/80 bg-[var(--surface)]/85 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_20px_48px_-12px_rgba(12,24,18,0.22)] ring-1 ring-inset ring-white/60 dark:ring-white/10 p-1.5 flex flex-col gap-0.5 pane-scroll origin-bottom transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            projectMenuOpen
              ? 'dock-open opacity-100 visible pointer-events-auto translate-y-0 scale-100'
              : 'dock-closed opacity-0 invisible pointer-events-none translate-y-2.5 scale-[0.975]'
          }`}
        >
          <div className="px-2.5 py-1 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-3)]">Активный объект</span>
            {canCreateProject && (
              <button
                type="button"
                onClick={() => {
                  closeAllChrome();
                  setNewProjectWizardOpen(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>Новый</span>
              </button>
            )}
          </div>

          {sortedDockProjects.map((proj) => {
            const isSelected = proj.id === activeProjectId;
            const isPinned = pinnedProjectIds.includes(proj.id);
            const sysCount = data.systems.filter((s) => s.projectId === proj.id).length;
            const reqCount = data.requests.filter((r) => r.projectId === proj.id).length;
            return (
              <div key={proj.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    selectProjectFromMenu(proj.id);
                    setProjectMenuOpen(false);
                  }}
                  className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'text-[var(--text)] hover:bg-[var(--hover)]'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-[2px] rotate-45 mt-1.5 shrink-0"
                      style={{ backgroundColor: proj.color ?? 'var(--accent)' }}
                      aria-hidden="true"
                    />
                    <div className="flex flex-col min-w-0">
                      <span className={`text-[13px] truncate ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                        {proj.shortName || proj.name}
                      </span>
                      <span className="text-[11px] text-[var(--text-2)] truncate">
                        {proj.stage.toLowerCase().startsWith('стадия') ? proj.stage : `Стадия ${proj.stage}`} · {sysCount} сист. · {reqCount} заяв.
                      </span>
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePinProject(proj.id);
                  }}
                  aria-pressed={isPinned}
                  title={isPinned ? 'Открепить проект' : 'Закрепить проект сверху'}
                  className={`w-6 h-6 rounded inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    isPinned
                      ? 'text-[var(--accent-text)] bg-[var(--accent-soft)]'
                      : 'text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                  }`}
                >
                  <Pin className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => {
              selectProjectFromMenu(null);
              setProjectMenuOpen(false);
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
              activeProjectId === null
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            <span className="inline-flex items-center gap-2 text-xs">
              <CircleDashed className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Без проекта (быстрые расчёты)</span>
            </span>
            {activeProjectId === null && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          </button>

          <div className="my-1 border-t border-[var(--line)]" />

          <button
            type="button"
            onClick={() => {
              setProjectMenuOpen(false);
              navigateToSection('projects');
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--hover)] flex items-center justify-between text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
          >
            <span>Все проекты ОВиК</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </section>
      )}

      {/* Upward Profile & Account Menu (bottom-16) */}
      {profileMenuOpen && data && (
        <div
          role="menu"
          aria-label="Профиль и настройки"
          style={{ right: `${profileMenuRight}px`, boxShadow: 'var(--shadow-pop)' }}
          className="fixed bottom-16 w-80 max-w-[calc(100vw-24px)] max-h-[calc(100vh-96px)] overflow-y-auto bg-[var(--surface)]/95 backdrop-blur-xl border border-[var(--line-2)] rounded-xl py-2 z-40 pane-scroll"
        >
          <div className="px-3.5 pb-2.5 border-b border-[var(--line)]">
            <p className="text-sm font-bold text-[var(--text)]">
              {data.currentUser.name}
            </p>
            <p className="text-xs text-[var(--text-2)] mt-0.5">
              {data.currentUser.roleLabel.includes(data.currentUser.orgName)
                ? data.currentUser.roleLabel
                : `${data.currentUser.roleLabel} · ${data.currentUser.orgName}`}
            </p>
            <p className="text-[11px] font-mono-tech text-[var(--text-3)] mt-0.5">
              {data.currentUser.email}
            </p>
          </div>

          {/* Account & Access Navigation */}
          <div className="px-2 py-1.5 border-b border-[var(--line)] space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false);
                navigateToSection('profile');
              }}
              className={`w-full px-2.5 py-2 text-left text-xs font-medium rounded-lg flex items-center gap-2 transition-colors cursor-pointer ${
                currentSectionForHighlight === 'profile'
                  ? 'bg-[var(--sel)] text-[var(--accent)] font-semibold'
                  : 'text-[var(--text)] hover:bg-[var(--hover)]'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Мой профиль и устройства</span>
            </button>

            {canReadInvites && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  navigateToSection('invites');
                }}
                className={`w-full px-2.5 py-2 text-left text-xs font-medium rounded-lg flex items-center gap-2 transition-colors cursor-pointer ${
                  currentSectionForHighlight === 'invites'
                    ? 'bg-[var(--sel)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Приглашения и организации</span>
              </button>
            )}
          </div>

          {/* Theme toggle */}
          <div className="px-3.5 py-2.5 border-b border-[var(--line)]">
            <p className="text-[11px] font-semibold text-[var(--text-3)] mb-2">
              Тема оформления
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChangeTheme('light')}
                aria-pressed={theme === 'light'}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'bg-[var(--sel)] border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-[var(--side)] border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Светлая</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-[var(--sel)] border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-[var(--side)] border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Тёмная</span>
              </button>
            </div>
          </div>

          {/* Footer actions */}
          <div className="px-2 pt-1.5 space-y-0.5">
            {pwa.canInstall && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  void promptPwaInstall();
                }}
                className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--accent)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Установить приложение</span>
              </button>
            )}
            {pwa.isIosHint && (
              <div className="px-2.5 py-1.5 text-[11px] text-[var(--text-2)]">
                Установка на iPhone: Поделиться → На экран Домой
              </div>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false);
                onBackToPortal();
              }}
              className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>На главный сайт ВЕЗА</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void handleSignOut();
              }}
              className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--rose-text)] hover:bg-[var(--rose-soft)] rounded-lg flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Выйти из аккаунта</span>
            </button>
          </div>
        </div>
      )}

      {/* Плавающий нижний док + отдельный островок уведомлений (Stitch v2) */}
      <div className="fixed bottom-3 inset-x-0 flex items-center justify-center gap-2 pointer-events-none z-30 px-2">
        <nav
          aria-label="Нижний док навигации"
          className="pointer-events-auto no-scrollbar h-11 max-w-[calc(100vw-72px)] overflow-x-auto px-2 rounded-xl border border-[var(--line-2)]/80 bg-[var(--surface)]/85 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_14px_34px_-10px_rgba(12,24,18,0.22)] ring-1 ring-inset ring-white/60 dark:ring-white/10 flex items-center gap-0.5 whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {/* Left: Project switcher (Logo «В» + active project + ChevronsUpDown) */}
          <button
            ref={projectBtnRef}
            id="dock-project-btn"
            type="button"
            onClick={() => {
              const willOpen = !projectMenuOpen;
              closeAllChrome();
              if (willOpen && projectBtnRef.current) {
                const rect = projectBtnRef.current.getBoundingClientRect();
                setProjectMenuLeft(Math.max(12, Math.min(Math.round(rect.left), window.innerWidth - 332)));
              }
              setProjectMenuOpen(willOpen);
            }}
            aria-expanded={projectMenuOpen}
            aria-haspopup="dialog"
            title={
              activeProject
                ? `${activeProject.name} (${activeProject.stage}) · Переключить проект (Ctrl+P)`
                : 'Без проекта · Переключить проект (Ctrl+P)'
            }
            className={`h-8 px-2 rounded-md flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              projectMenuOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'hover:bg-[var(--hover)] text-[var(--text)]'
            }`}
          >
            <span className="w-5 h-5 rounded bg-[var(--accent)] text-[var(--accent-on)] flex items-center justify-center text-[11px] font-bold shrink-0">
              В
            </span>
            <span id="dock-project-label" className="text-xs font-semibold max-w-[130px] truncate">
              {activeProject ? activeProject.shortName || activeProject.name : 'Без проекта'}
            </span>
            <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
          </button>

          <span className="shrink-0 empty:hidden">
            <AppVersionBadge />
          </span>

          <span className="w-px h-5 bg-[var(--line)] mx-0.5 shrink-0" aria-hidden="true" />

          {/* Core 6 sections */}
          {dockPrimarySections.map((sec) => {
            const Icon = sec.icon;
            const isActive = currentSectionForHighlight === sec.id;
            const isInOtherPane =
              splitOpen &&
              (leftTab?.section === sec.id || rightTab?.section === sec.id) &&
              !isActive;
            const badgeCount = sec.id === 'requests' ? activeRequestsCount : 0;

            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => navigateToSection(sec.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setNavMenu({ x: e.clientX, y: e.clientY, section: sec.id });
                }}
                aria-current={isActive ? 'page' : undefined}
                title={sec.label}
                className={`h-8 px-2 rounded-md flex items-center gap-1 text-xs shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                    : isInOtherPane
                      ? 'bg-[var(--hover)] text-[var(--text)] font-medium'
                      : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] font-medium'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className={dockCompact && !isActive ? 'sr-only' : undefined}>{sec.shortLabel}</span>
                {badgeCount > 0 && (
                  <span className="px-1 rounded bg-[var(--amber-soft)] text-[var(--amber-text)] font-mono-tech text-[11px] font-semibold">
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}

          {/* User-pinned items (#dock-pinned-items, veza_dock_pinned_v1) */}
          <span id="dock-pinned-items" className="flex items-center gap-0.5 shrink-0">
            {dockPinnedItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                currentSectionForHighlight === item.section &&
                (!item.settingsGroup || settingsInitialGroup === item.settingsGroup);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openCatalogItem(item)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setNavMenu({ x: e.clientX, y: e.clientY, section: item.section });
                  }}
                  title={`${item.label} (закреплено в «Разделы»)`}
                  className={`h-8 px-2 rounded-md border flex items-center gap-1 text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                      : 'border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className={dockCompact && !isActive ? 'sr-only' : undefined}>{item.shortLabel}</span>
                </button>
              );
            })}
          </span>

          {/* All Sections Catalog Trigger («Разделы ⌘K») */}
          <button
            id="toggle-catalog-btn"
            type="button"
            onClick={() => {
              const willOpen = !dockCatalogOpen;
              closeAllChrome();
              setDockCatalogOpen(willOpen);
            }}
            aria-expanded={dockCatalogOpen}
            aria-haspopup="dialog"
            title={`Разделы и подразделы (${IS_MAC ? '⌘K' : 'Ctrl+K'})`}
            className={`h-8 px-2.5 rounded-md border flex items-center gap-1.5 text-xs font-medium shrink-0 transition-colors cursor-pointer ${
              dockCatalogOpen
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
            <span>Разделы</span>
            <span className="font-mono-tech text-[11px] text-[var(--text-2)] hidden xl:inline">{IS_MAC ? '⌘K' : 'Ctrl+K'}</span>
          </button>

          <span className="w-px h-5 bg-[var(--line)] mx-0.5 shrink-0" aria-hidden="true" />

          {/* Right: Chat + Split toggle + Profile (Bell moved to #dock-notif-island, Theme moved to ProfileSection) */}
          <button
            type="button"
            onClick={() => {
              closeAllChrome();
              navigateToSection('communication');
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setNavMenu({ x: e.clientX, y: e.clientY, section: 'communication' });
            }}
            aria-label="Чат и сообщения ВЕЗА"
            aria-current={currentSectionForHighlight === 'communication' ? 'page' : undefined}
            title="Сообщения ВЕЗА ↔ проектировщик"
            className={`h-8 px-2 rounded-md flex items-center gap-1 text-xs font-medium shrink-0 transition-colors cursor-pointer ${
              currentSectionForHighlight === 'communication'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Чат</span>
            {unreadMessagesCount > 0 && (
              <span className="px-1.5 rounded-full bg-[var(--rose)] text-[var(--on-primary)] font-mono-tech text-[11px] font-semibold">
                {unreadMessagesCount}
              </span>
            )}
          </button>

          {!narrow && (
            <button
              type="button"
              onClick={() => updateLayout(toggleSplit)}
              aria-label="Двухпанельный режим"
              aria-pressed={splitOpen}
              title={splitOpen ? 'Закрыть вторую панель (Ctrl+\\)' : 'Открыть две панели рядом (Ctrl+\\)'}
              className={`w-8 h-8 rounded-md inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                splitOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
              }`}
            >
              <Columns2 className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {data && (
            <button
              ref={profileBtnRef}
              type="button"
              onClick={() => {
                const willOpen = !profileMenuOpen;
                closeAllChrome();
                if (willOpen && profileBtnRef.current) {
                  const rect = profileBtnRef.current.getBoundingClientRect();
                  setProfileMenuRight(Math.max(12, Math.round(window.innerWidth - rect.right)));
                }
                setProfileMenuOpen(willOpen);
              }}
              aria-label="Профиль и выход"
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              title={`${data.currentUser.name} · Профиль и настройки`}
              className={`w-8 h-8 rounded-md flex items-center justify-center text-[11px] font-bold shrink-0 transition-colors cursor-pointer ${
                profileMenuOpen || currentSectionForHighlight === 'profile'
                  ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                  : 'bg-[var(--sel)] text-[var(--accent-text)] hover:bg-[var(--hover)]'
              }`}
            >
              {data.currentUser.initials}
            </button>
          )}
        </nav>

        {/* Separate Floating Notification Island (#dock-notif-island) right next to the bottom dock */}
        {data && (
          <div
            id="dock-notif-island"
            aria-live="polite"
            className={`pointer-events-auto relative h-11 rounded-xl border bg-[var(--surface)]/85 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_14px_34px_-10px_rgba(12,24,18,0.22)] ring-1 ring-inset ring-white/60 dark:ring-white/10 flex items-center shrink-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              notifOpen
                ? 'border-[var(--accent)]/60'
                : 'border-[var(--line-2)]/80 hover:border-[var(--line-2)]'
            }`}
          >
            <button
              ref={bellBtnRef}
              id="dock-notif-btn"
              type="button"
              onClick={() => {
                const willOpen = !notifOpen;
                closeAllChrome();
                setNotifOpen(willOpen);
              }}
              aria-label="Уведомления"
              aria-expanded={notifOpen}
              aria-haspopup="dialog"
              title={
                latestUnreadNotification
                  ? `Уведомления: ${unreadNotifCount} непрочитанных. Последнее: ${latestUnreadNotification.title}`
                  : 'Уведомления'
              }
              className={`h-full w-11 justify-center rounded-xl inline-flex items-center transition-colors cursor-pointer ${
                notifOpen
                  ? 'bg-[var(--accent-soft)]/70 text-[var(--accent-text)]'
                  : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]/70'
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                {/* Число лежит поверх колокольчика и ширины не занимает: раньше здесь же
                    раскрывался текст, и вся панель уезжала из-под курсора */}
                {unreadNotifCount > 0 && (
                  <span
                    id="dock-notif-dot"
                    className="absolute -top-2 left-2 min-w-4 px-1 py-0.5 rounded-full bg-[var(--rose)] text-[var(--on-primary)] ring-2 ring-[var(--surface)] font-mono-tech text-[10px] font-bold leading-none text-center"
                    aria-hidden="true"
                  >
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </span>
            </button>

            {/* Upward Stitch v2 Glassmorphic Notification Menu (#dock-notif-menu) */}
            <section
              id="dock-notif-menu"
              role="dialog"
              aria-label="Уведомления"
              aria-hidden={!notifOpen}
              className={`absolute bottom-[calc(100%+10px)] right-0 w-[340px] max-w-[calc(100vw-24px)] z-40 rounded-xl border border-[var(--line-2)]/85 bg-[var(--surface)] shadow-[0_20px_48px_-12px_rgba(12,24,18,0.24)] ring-1 ring-inset ring-white/60 dark:ring-white/10 overflow-hidden origin-bottom-right transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                notifOpen
                  ? 'dock-open opacity-100 visible pointer-events-auto translate-y-0 scale-100'
                  : 'dock-closed opacity-0 invisible pointer-events-none translate-y-2 scale-[0.94]'
              }`}
            >
              <div className="px-3.5 py-2.5 border-b border-[var(--line)] bg-[var(--side)]/90 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[13px] font-semibold text-[var(--text)] truncate">
                    Уведомления
                  </span>
                  {unreadNotifCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] font-mono-tech text-[10px] font-bold">
                      {unreadNotifCount}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {unreadNotifCount > 0 && (
                    <button
                      id="dock-notif-read-all"
                      type="button"
                      onClick={() => {
                        void handleMarkAllNotificationsRead();
                      }}
                      className="text-[11px] font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      Прочитать все
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    aria-label="Закрыть уведомления"
                    className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="max-h-[340px] overflow-y-auto divide-y divide-[var(--line)] pane-scroll">
                {visibleNotifications.length === 0 ? (
                  <div className="px-4 py-7 text-center">
                    <Bell className="w-5 h-5 mx-auto text-[var(--text-3)] mb-1.5" aria-hidden="true" />
                    <p className="text-xs font-medium text-[var(--text-2)]">
                      Новых уведомлений нет
                    </p>
                  </div>
                ) : (
                  visibleNotifications.slice(0, 12).map((item, idx) => {
                    const unread = isNotificationUnread(item, data.readRevisions);
                    const dotColor =
                      item.tone === 'amber'
                        ? 'bg-[var(--amber)]'
                        : item.tone === 'green'
                          ? 'bg-[var(--green)]'
                          : item.tone === 'sky'
                            ? 'bg-[var(--sky)]'
                            : 'bg-[var(--accent)]';
                    return (
                      <div
                        key={item.revisionKey}
                        style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                        className={`notif-row group flex items-start gap-2 px-3.5 py-2.5 transition-colors hover:bg-[var(--hover)] ${
                          unread ? 'bg-[var(--accent-soft)]/25' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            void handleOpenNotificationTarget(item, 'here');
                          }}
                          className="flex-1 min-w-0 text-left flex items-start gap-2 cursor-pointer"
                        >
                          <span
                            className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                              unread ? dotColor : 'bg-[var(--line-2)]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs truncate ${
                                  unread
                                    ? 'font-semibold text-[var(--text)]'
                                    : 'font-medium text-[var(--text-2)]'
                                }`}
                              >
                                {item.title}
                              </span>
                              <span className="font-mono-tech text-[10px] text-[var(--text-3)] shrink-0">
                                {item.when}
                              </span>
                            </div>
                            {(item.subtitle || item.detail) && (
                              <p className="text-[11px] text-[var(--text-2)] truncate mt-0.5">
                                {item.subtitle || item.detail}
                              </p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0 opacity-70 group-hover:opacity-100">
                          {unread && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleMarkNotificationRead(item);
                              }}
                              title="Отметить прочитанным"
                              className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--text-2)] hover:text-[var(--accent-text)] hover:bg-[var(--surface)] cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDismissNotification(item);
                            }}
                            title="Скрыть уведомление"
                            className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--text-3)] hover:text-[var(--rose-text)] hover:bg-[var(--surface)] cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="px-3.5 py-2 border-t border-[var(--line)] bg-[var(--side)]/80 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    setActiveRequestId(null);
                    navigateToSection('requests');
                  }}
                  className="text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                >
                  Все заявки на КП →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    navigateToSection('communication');
                  }}
                  className="text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                >
                  Сообщения →
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
      {/* 3-Step New Project Wizard (§1.4) */}
      {data && (
        <NewProjectWizardModal
          open={newProjectWizardOpen}
          currentUser={data.currentUser}
          colleagues={data.users}
          onClose={() => setNewProjectWizardOpen(false)}
          onComplete={handleCreateProjectFromWizard}
          onDirtyChange={handleWizardDirtyChange}
        />
      )}
      <ExternalLinkConfirmModal
        target={externalLinkConfirm}
        onClose={() => setExternalLinkConfirm(null)}
      />
    </div>
  );
};
