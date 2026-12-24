import { ENV_CONFIG } from '../config/env';
import { useLogStore } from '../store/logStore';

// --- TYPE DEFINITIONS ---

export interface User {
  id: string;
  name: string;            // производная строка «Фамилия Имя Отчество»
  lastName?: string;
  firstName?: string;
  middleName?: string;
  position?: string | null;
  department?: string | null;   // старый свободный текст; настоящее подразделение — departmentId
  /** Основное подразделение из справочника (docs/departments.md) */
  departmentId?: string | null;
  email?: string | null;
  gender?: string;         // 'M' | 'F' | '' — нужен для склонения ФИО
  birthDate?: string | Date | null;
  symbol: string;
  login?: string;
  /** Уровень доступа: 'OWNER' | 'ADMIN' | иначе сотрудник (тогда здесь код основной должности) */
  role: string;
  /** Основная должность (код); у записей до разделения пусто — тогда её даёт role (shared/positions.ts) */
  positionCode?: string | null;
  /** Дополнительные должности: JSON-массив кодов */
  extraPositions?: string | null;
  password?: string;
  isActive?: boolean;
  validUntil?: string | Date | null;
  permissions?: string | null;
  createdAt?: string | Date;
  /** Present only in the authenticated OWNER view; legacy login requires migration. */
  legacyBootstrap?: boolean;
  /** Номер правки: с ним карточка узнаёт, что профиль изменил другой администратор */
  version?: number;
  /** Пароль временный: при входе человек обязан задать свой */
  mustChangePassword?: boolean;
  tempPasswordUntil?: string | Date | null;
  /** Уволен: вход закрыт, записи остались */
  dismissedAt?: string | Date | null;
  lastLoginAt?: string | Date | null;
}

// Роль сотрудника — заводится администратором в настройках
export interface Role {
  id: string;
  code: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  level: number;          // порядок в справочнике; уровнем доступа не служит
  isSystem: boolean;
  permissions?: string;
  sortOrder: number;
}

export interface UserNote {
  id: string;
  title: string;
  content: string;
  color: string;
  equipmentId?: string | null;
  groupName?: string | null;
  createdAt: string;
  updatedAt: string;
  // Блокнот личный: заметка либо своя, либо открыта вам коллегой, либо
  // осталась общей с версий до разделения.
  ownerId?: string | null;
  mine?: boolean;
  legacy?: boolean;
  canEdit?: boolean;
  sharedWith?: { userId: string; canEdit: boolean }[];
}

export interface SystemChangeLog {
  id: string;
  userName: string;
  userSymbol: string;
  description: string;
  targetRoute: string;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  code?: string;
  customer?: string;
  contractor?: string;
  description?: string;
  info?: string;
  status: string;
  createdAt: string;
  /** Номер версии записи: растёт при каждой правке; по нему сервер замечает, что проект успели изменить */
  version?: number;
}

export interface ProjectInput {
  name?: string;
  code?: string;
  customer?: string;
  contractor?: string;
  description?: string;
  info?: string;
  status?: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  category: string;
  title: string;
  body: string;
  targetRoute: string;
  isRead: boolean;
  createdAt: string;
}

export interface Tag {
  id: string;
  identifier: string;
  department?: string | null;
  wbs?: string | null;
  fluid?: string | null;
  projectId: string;
  equipmentId?: string | null;
  metadata?: string | null;
  createdAt: string;
}

export interface EquipmentSystem {
  id: string;
  name: string;
  projectId: string;
  fileName?: string | null;
  monoblocks?: Monoblock[];
  createdAt: string;
}

export interface Monoblock {
  id: string;
  name: string;
  systemId: string;
  components?: ComponentElement[];
  createdAt: string;
}

export interface ComponentElement {
  id: string;
  name: string;
  itemCode: string;
  monoblockId: string;
  monoblock?: Monoblock;
  specs?: string | null;
  tags?: Tag[];
  createdAt: string;
  updatedAt: string;
  status: string;
  hasConflict: boolean;
  conflictType?: string | null;
  conflictLog?: string | null;
  version: number;
}

export interface EquipmentHistory {
  id: string;
  elementId: string;
  version: number;
  changedAt: string;
  oldSpecs?: string | null;
  newSpecs?: string | null;
  changeType: string;
}

export interface Dictionary {
  id: string;
  projectId: string;
  name: string;
  items?: DictionaryItem[];
}

export interface DictionaryItem {
  id: string;
  dictionaryId: string;
  code: string;
  nameRu: string;
  parentId?: string | null;
  children?: DictionaryItem[];
}

export interface Folder {
  id: string;
  name: string;
  projectId: string;
  parentId?: string | null;
  children?: Folder[];
  files?: FileNode[];
  updatedAt: string;
}

export interface FileNode {
  id: string;
  name: string;
  filePath: string;
  size: number;
  type: string;
  department?: string | null;
  statusCode: string;
  revision: string;
  createdAt: string;
  createdById?: string | null;
  updatedById?: string | null;
  updatedAt: string;
  content?: string | null;
  folderId?: string | null;
  mainTags?: Tag[];
  additionalTags?: Tag[];
}

// --- ЗАПАСНЫЕ ДАННЫЕ НА СЛУЧАЙ ОБРЫВА СВЯЗИ ---
/** Знак «для этого адреса запасных данных нет»: запрос тогда кончается ошибкой */
const NO_FALLBACK = Symbol('no-fallback');

/**
 * Что показать на чтение, когда до сервера не дошли вовсе (обрыв связи).
 *
 * Только чтение и только там, где список без сервера хоть что-то значит.
 * Записи сюда не попадают: раньше «создание» без сервера дописывало проект,
 * сотрудника или заметку в localStorage и отвечало успехом (U1). Теги, системы,
 * папки, справочники — тоже нет: по выдуманному списку мастер ввоза тегов
 * сверял дубли (R2C-8), а пустой ответ там значит «ничего нет», что неправда.
 */
function getFallbackData<T>(endpoint: string): T | typeof NO_FALLBACK {
  const cleanEndpoint = endpoint.split('?')[0];

  const getStorageItem = (key: string, defaultValue: any) => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return defaultValue;
  };

  if (cleanEndpoint === '/db/config') {
    return {
      current_db_type: 'LOCAL',
      database_url: '',
      databasePath: 'AppData/Roaming/pdm-app/database.sqlite',
      isConfigured: true,
      displayPath: 'Профиль / pdm-app/database.sqlite',
      defaultPath: 'AppData/Roaming/pdm-app/database.sqlite'
    } as unknown as T;
  }

  if (cleanEndpoint === '/projects') {
    const defaultProjs = [
      { id: 'proj-alpha', name: 'Технологический Проект Альфа', description: 'Базовая информация о новом технологическом или инженерном проекте.', info: 'Добавьте подробное техническое описание, состав оборудования и основные чертежи/спецификации.', status: 'ACTIVE', createdAt: new Date().toISOString() },
      { id: 'proj-beta', name: 'Система вентиляции Блок Б', description: 'Инженерный чертеж и спецификация воздуховодов.', info: 'Раздел ОВ.', status: 'PLANNING', createdAt: new Date().toISOString() }
    ];
    return { projects: getStorageItem('max_fallback_projects', defaultProjs) } as unknown as T;
  }

  if (cleanEndpoint === '/logs') {
    const defaultLogs = [
      { id: 'log-1', userName: 'Инженер (qwerty)', userSymbol: 'qwerty', description: 'Система запущена в автономном режиме симуляции локальной БД', targetRoute: '/', createdAt: new Date(Date.now() - 60000).toISOString() },
      { id: 'log-2', userName: 'Главный Администратор', userSymbol: 'KhKh', description: 'Добавлен элемент оборудования в локальную спецификацию', targetRoute: '/equipment', createdAt: new Date(Date.now() - 360000).toISOString() }
    ];
    return { logs: getStorageItem('max_fallback_logs', defaultLogs) } as unknown as T;
  }

  if (cleanEndpoint === '/notes' || cleanEndpoint.startsWith('/notes/')) {
    const defaultNotes = [
      { id: 'note-1', title: 'Ревизия лопаток вентилятора', content: 'Выполнить плановый контроль аэродинамически нагруженных узлов до конца текущей смены.', color: 'bg-amber-50 dark:bg-amber-950/20 border-amber-200', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      { id: 'note-2', title: 'Таблица ККС кодов', content: 'Сверить KKS шифры распределителей воздуха согласно актуальному чертежу ПДМ.', color: 'bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-900/40', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    ];
    const notes = getStorageItem('max_fallback_notes', defaultNotes);
    if (cleanEndpoint === '/notes') return { notes } as unknown as T;
    // Одна заметка: есть в запасе — она, нет — ошибка, а не пустой ответ
    const id = cleanEndpoint.slice('/notes/'.length);
    const note = Array.isArray(notes) ? notes.find((n: any) => n?.id === id) : null;
    return note ? ({ note } as unknown as T) : NO_FALLBACK;
  }

  if (cleanEndpoint === '/users') {
    const defaultUsers = [
      { id: 'fallback-admin', name: 'Главный Администратор (KhKh)', symbol: 'KhKh', role: 'ADMIN' },
      { id: 'fallback-user', name: 'Инженер (qwerty)', symbol: 'qwerty', role: 'USER' }
    ];
    return getStorageItem('max_fallback_users', defaultUsers) as unknown as T;
  }

  return NO_FALLBACK;
}

// --- HELPER WRAPPER ---
/**
 * Отказ сервера: ответ пришёл, но не 2xx (400, 403, 404, 500…). Код и тело
 * отказа — экрану, чтобы он показал причину, а не выдуманный успех (U1).
 */
export class ServerRefusal extends Error {
  constructor(public status: number, public body: any, message: string) {
    super(message);
    this.name = 'ServerRefusal';
  }
}

/**
 * Связи с сервером нет, а запрос — запись (или чтение, для которого запасных
 * данных нет). Подставлять «успех» тут нельзя: человек решит, что всё записано.
 */
export class ServerUnreachable extends Error {
  constructor(message = 'Нет связи с сервером. Ничего не записано, попробуйте ещё раз.') {
    super(message);
    this.name = 'ServerUnreachable';
  }
}

/** Тело ответа: пустое или не JSON — пустой объект, а не исключение разбора */
async function bodyOf(response: Response): Promise<any> {
  const text = await response.text().catch(() => '');
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

/**
 * Запрос к серверу.
 *
 * Запасные данные автономной базы — только когда до сервера не дошли вовсе
 * (fetch бросил: обрыв связи, сервер выключен) и только для чтения, у
 * которого они есть. Любой ответ сервера с ошибкой — исключение
 * `ServerRefusal` (у записи — `WriteRefusal`) с кодом и телом. Раньше `throw`
 * на `!response.ok` попадал в тот же `catch`, что и обрыв, и окно на 403 «создавало»
 * сотрудника или проект, которого нет, и показывало выдуманный журнал (U1).
 * Запись без связи — `ServerUnreachable`: выдуманный успех записи хуже честной ошибки.
 */
async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const method = (options?.method || 'GET').toUpperCase();
  const url = endpoint.startsWith('http') ? endpoint : `${ENV_CONFIG.apiUrl}${endpoint}`;
  
  useLogStore.getState().addLog('INFO', 'Network Stack', `[${method}] отправка запроса: ${endpoint}`);
  
  const headers: Record<string, string> = {};
  if (options?.body || method !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }
  Object.assign(headers, options?.headers || {});

  const config = {
    ...options,
    headers,
  };

  let response: Response;
  try {
    response = await fetch(url, config);
  } catch (err: any) {
    // Для входа автономный fallback не используется: пользователь должен
    // увидеть настоящую причину (сервер не отвечает), а не войти «как бы»
    if (endpoint.split('?')[0] === '/login') {
      throw new ServerUnreachable('Сервер не отвечает. Проверьте связь и попробуйте ещё раз.');
    }
    const offline = method === 'GET' ? getFallbackData<T>(endpoint) : NO_FALLBACK;
    if (offline === NO_FALLBACK) {
      useLogStore.getState().addLog('ERROR', 'Network Stack', `[${method}] нет связи с сервером, запрос ${endpoint} не выполнен: ${err?.message || err}`);
      throw method === 'GET' ? new ServerUnreachable('Нет связи с сервером. Данные не загружены.') : new ServerUnreachable();
    }
    useLogStore.getState().addLog('WARN', 'Network Stack', `[${method}] нет связи с сервером. Показаны данные автономной базы для ${endpoint}: ${err?.message || err}`);
    return offline as T;
  }

  const data = await bodyOf(response);
  if (!response.ok) {
    const errorMsg = data?.message || data?.error || `Сервер отказал (код ${response.status})`;
    useLogStore.getState().addLog('ERROR', 'Network Stack', `[${method}] запрос ${endpoint} завершился с ошибкой: ${errorMsg}`);
    throw method === 'GET' ? new ServerRefusal(response.status, data, errorMsg) : new WriteRefusal(response.status, data, errorMsg);
  }
  useLogStore.getState().addLog('INFO', 'Network Stack', `[${method}] получен успешный ответ от ${endpoint}`);
  return data as T;
}

/**
 * Отказ сервера на запись с проверкой версии: статус и тело ответа целиком.
 *
 * Код отказа (`VERSION_CONFLICT`, `RECORD_GONE`, `RECORD_OPEN`), текущая запись
 * (`current`) и те, у кого запись открыта (`holders`), нужны экрану, чтобы
 * показать, что именно изменил коллега. Разбор по коду —
 * `components/projects/projectWrite.ts`. Тем же отказом `request` отвечает на любую
 * отклонённую запись; экраны узнают его по имени `WriteRefusal`.
 */
export class WriteRefusal extends ServerRefusal {
  constructor(status: number, body: any, message: string) {
    super(status, body, message);
    this.name = 'WriteRefusal';
  }
}

/** Целая версия ≥ 1 — единственное, что уходит как `expectedVersion`; остальное (нет записи, старый ответ без колонки) не отправляется. */
function versionOnly(version: unknown): number | undefined {
  const n = typeof version === 'string' && version.trim() !== '' ? Number(version) : version;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : undefined;
}

/**
 * Запрос записи, у которого отказ сервера доходит до экрана как `WriteRefusal`.
 * Нет связи с сервером — `ServerUnreachable`, ничего не подменяется.
 */
async function requestWrite<T>(endpoint: string, method: 'PUT' | 'DELETE' | 'PATCH' | 'POST', payload: Record<string, unknown>): Promise<T> {
  const url = `${ENV_CONFIG.apiUrl}${endpoint}`;
  const body = JSON.stringify(payload);
  useLogStore.getState().addLog('INFO', 'Network Stack', `[${method}] отправка запроса: ${endpoint}`);
  let response: Response;
  try {
    response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body });
  } catch (err: any) {
    // Запись без связи не подменяется «успехом» автономной базы (U1)
    useLogStore.getState().addLog('ERROR', 'Network Stack', `[${method}] нет связи с сервером, запись ${endpoint} не выполнена: ${err?.message || err}`);
    throw new ServerUnreachable();
  }
  const data = await bodyOf(response);
  if (!response.ok) {
    const message = data?.message || data?.error || `Сервер отказал (код ${response.status})`;
    useLogStore.getState().addLog('ERROR', 'Network Stack', `[${method}] запрос ${endpoint} завершился с ошибкой: ${message}`);
    throw new WriteRefusal(response.status, data, message);
  }
  useLogStore.getState().addLog('INFO', 'Network Stack', `[${method}] получен успешный ответ от ${endpoint}`);
  return data as T;
}

// --- DATA ACCESS SERVICE (DAO PATTERN) ---
export const dataService = {
  
  // --- USER AUTHENTICATION & SEEDING ---
  async login(symbolVal: string, passwordVal: string): Promise<{ success: boolean; user: any; message?: string }> {
    return request('/login', {
      method: 'POST',
      body: JSON.stringify({ symbol: symbolVal, password: passwordVal }),
    });
  },

  async seedDatabase(): Promise<void> {
    return request('/seed', { method: 'POST' });
  },

  async getUsers(): Promise<User[]> {
    return request<User[]>('/users');
  },

  async createUser(userData: { symbol: string; name?: string; lastName?: string; firstName?: string; middleName?: string; gender?: string; birthDate?: string | null; role?: string; positionCode: string; extraPositions?: string[]; accessLevel?: 'ADMIN' | 'EMPLOYEE'; password?: string; validUntil?: string | null; isActive?: boolean; permissions?: string | null; departmentId?: string | null }): Promise<User & { temporaryPassword?: string }> {
    return request<User & { temporaryPassword?: string }>('/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  },

  async updateUser(id: string, data: { name?: string; lastName?: string; firstName?: string; middleName?: string; gender?: string; birthDate?: string | null; symbol?: string; role?: string; positionCode?: string; extraPositions?: string[]; accessLevel?: 'ADMIN' | 'EMPLOYEE'; password?: string; isActive?: boolean; validUntil?: string | null; permissions?: string | null; departmentId?: string | null; currentPassword?: string }): Promise<{ success: boolean; user?: User; message?: string }> {
    return request(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  /** Правка карточки: только изменённые поля и версия, которую видел администратор */
  async saveEmployee(id: string, changes: Record<string, unknown>, expectedVersion?: number): Promise<{ success: boolean; user?: User }> {
    return requestWrite(`/users/${id}`, 'PUT', { ...changes, expectedVersion: versionOnly(expectedVersion) });
  },

  /** Новый временный пароль; виден только в этом ответе */
  async resetUserPassword(id: string, expectedVersion?: number): Promise<{ user: User; temporaryPassword: string; tempPasswordUntil: string }> {
    return requestWrite(`/users/${id}/reset-password`, 'POST', { expectedVersion: versionOnly(expectedVersion) });
  },

  async setUserStatus(id: string, status: 'active' | 'disabled' | 'dismissed', expectedVersion?: number): Promise<{ user: User }> {
    return requestWrite(`/users/${id}/status`, 'POST', { status, expectedVersion: versionOnly(expectedVersion) });
  },

  async getUserProjects(id: string): Promise<{ seesAll: boolean; mayEdit: boolean; projects: Array<{ id: string; name: string; code: string; status: string; open: boolean; members: number; member: boolean }> }> {
    return request(`/users/${id}/projects`);
  },

  async saveUserProjects(id: string, change: { add: string[]; remove: string[] }): Promise<{ success: boolean }> {
    return requestWrite(`/users/${id}/projects`, 'PUT', change);
  },

  async deleteUser(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/users/${id}`, { method: 'DELETE' });
  },

  // Проверка действительности профиля во время работы (таймер/отключение админом)
  async checkAuth(userId: string): Promise<{ valid: boolean; reason?: string; degraded?: boolean }> {
    return request(`/auth/check?userId=${encodeURIComponent(userId)}`);
  },

  // --- PROJECTS ---
  async getProjects(): Promise<Project[]> {
    const res = await request<{ projects: Project[] }>('/projects');
    return res.projects || [];
  },

  /** Код занят другим проектом — отказ `WriteRefusal` 409 `PROJECT_CODE_TAKEN`; с `allowDuplicateCode` проект создаётся. */
  async createProject(data: ProjectInput, actorId?: string, allowDuplicateCode = false): Promise<Project> {
    const res = await requestWrite<{ project: Project }>('/projects', 'POST', { ...data, actorId, duplicateCode: allowDuplicateCode ? 'allow' : 'ask' });
    return res.project;
  },

  /**
   * Правка проекта. `expectedVersion` — версия, которую экран показывал: проект
   * изменили — отказ `WriteRefusal` (409 `VERSION_CONFLICT` с `current`), удалили — 404 `RECORD_GONE`.
   */
  async updateProject(id: string, data: ProjectInput, actorId?: string, expectedVersion?: number): Promise<Project> {
    const res = await requestWrite<{ project: Project }>(`/projects/${id}`, 'PUT', { ...data, actorId, expectedVersion: versionOnly(expectedVersion) });
    return res.project;
  },

  // --- NOTIFICATIONS ---
  async getNotifications(userId: string): Promise<AppNotification[]> {
    const res = await request<{ notifications: AppNotification[] }>(`/notifications?userId=${encodeURIComponent(userId)}`);
    return res.notifications || [];
  },

  async markNotificationsRead(userId: string, id?: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/notifications/read`, {
      method: 'POST',
      body: JSON.stringify({ userId, id }),
    });
  },

  /**
   * Удаление проекта. Версия идёт в строке запроса (`?expectedVersion=`): у DELETE тела
   * для сверки нет. Отказы — `WriteRefusal`: проект изменили, удалили или он (либо его
   * записи) открыт у коллеги (409 `RECORD_OPEN`). `alreadyGone` — проекта уже не было.
   */
  async deleteProject(id: string, actorId?: string, expectedVersion?: number): Promise<{ success: boolean; alreadyGone?: boolean }> {
    const v = versionOnly(expectedVersion);
    return requestWrite<{ success: boolean; alreadyGone?: boolean }>(`/projects/${id}${v === undefined ? '' : `?expectedVersion=${v}`}`, 'DELETE', { actorId });
  },

  // --- SYSTEMS / EQUIPMENT & CONFLICTS ---
  async getSystems(projectId: string): Promise<any> {
    const id = projectId || 'default';
    return request<any>(`/projects/${id}/systems`);
  },

  async getSystemById(systemId: string): Promise<any> {
    return request(`/systems/${systemId}`);
  },

  async createSystem(projectId: string, systemData: any): Promise<EquipmentSystem> {
    const id = projectId || 'default';
    return request<EquipmentSystem>(`/projects/${id}/systems`, {
      method: 'POST',
      body: JSON.stringify(systemData),
    });
  },

  async deleteSystem(systemId: string): Promise<{ success: boolean; error?: string }> {
    return request<{ success: boolean; error?: string }>(`/systems/${systemId}`, {
      method: 'DELETE',
    });
  },

  async resolveConflict(componentId: string, specs?: any): Promise<ComponentElement> {
    return request<ComponentElement>(`/components/${componentId}/resolve-conflict`, {
      method: 'POST',
      body: JSON.stringify({ specs }),
    });
  },

  async getComponentHistory(componentId: string): Promise<EquipmentHistory[]> {
    return request<EquipmentHistory[]>(`/components/${componentId}/history`);
  },

  // --- TAGS AND GENERATOR ---
  async getTags(projectId: string): Promise<any> {
    return request<any>(`/projects/${projectId}/tags`);
  },

  async createTag(projectId: string, tagData: Partial<Tag>): Promise<Tag> {
    return request<Tag>(`/projects/${projectId}/tags`, {
      method: 'POST',
      body: JSON.stringify(tagData),
    });
  },

  async updateTag(tagId: string, tagData: Partial<Tag>): Promise<Tag> {
    return request<Tag>(`/tags/${tagId}`, {
      method: 'PUT',
      body: JSON.stringify(tagData),
    });
  },

  async deleteTag(tagId: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/tags/${tagId}`, {
      method: 'DELETE',
    });
  },

  // Разбор Excel-файла (из Проводника) на вкладки/строки для мастера импорта
  async parseExcelSheets(fileId: string): Promise<{ sheets: { name: string; rows: string[][]; totalRows: number }[]; fileName: string }> {
    return request('/excel/sheets', { method: 'POST', body: JSON.stringify({ fileId }) });
  },

  // Массовый импорт размеченных тегов
  async bulkImportTags(
    projectId: string,
    rows: { identifier: string; brand?: string; name?: string; department?: string; fluid?: string; wbs?: string; parent?: string; actuality?: string }[],
    mode: 'add' | 'update',
    // Версии тегов, которые видел предпросмотр мастера: сервер сверяет их до первой записи.
    // Отказ приходит как `WriteRefusal` с перечнем `changed` / `gone` (components/registry/planWrite.ts)
    seen?: Record<string, number>,
  ): Promise<{ created: number; updated: number; duplicates: string[] }> {
    return requestWrite(`/projects/${projectId}/tags/bulk-import`, 'POST', { rows, mode, ...(seen ? { seen } : {}) });
  },

  // Применение плана захвата с экрана: решение своё у каждой строки
  async applyCapturedTags(
    projectId: string,
    rows: {
      identifier: string; brand?: string; name?: string; department?: string;
      fluid?: string; wbs?: string; actuality?: string;
      action: 'create' | 'skip' | 'fill' | 'replace' | 'duplicate' | 'link';
      targetId?: string;
    }[],
    // Версии существующих тегов, которые план дополняет или заменяет (сверка в транзакции до записи)
    seen?: Record<string, number>,
  ): Promise<{
    created: { id: string; identifier: string }[];
    filled: { id: string; identifier: string }[];
    duplicated: { id: string; identifier: string }[];
    linked: { id: string; identifier: string }[];
    skipped: string[];
    /** Версии записанных тегов: по ним отмена узнаёт, менял ли тег кто-то ещё */
    versions?: Record<string, number>;
  }> {
    return requestWrite(`/projects/${projectId}/tags/capture-apply`, 'POST', { rows, ...(seen ? { seen } : {}) });
  },

  // Отмена захвата: снимок прежних значений даёт клиент — он снял его до применения
  async undoCapturedTags(
    projectId: string,
    payload: {
      deleteIds: string[];
      restore: { id: string; brand: string | null; department: string | null;
                 fluid: string | null; wbs: string | null; metadata: string | null }[];
      /** Версии тегов после применения: тег менял кто-то ещё — отмена откажет с перечнем */
      seen?: Record<string, number>;
    },
  ): Promise<{ deleted: number; restored: number }> {
    return requestWrite(`/projects/${projectId}/tags/capture-undo`, 'POST', payload);
  },

  async linkTagToComponent(componentId: string, tagId: string): Promise<any> {
    return request(`/components/${componentId}/tags/${tagId}`, {
      method: 'POST',
    });
  },

  async unlinkTagFromComponent(componentId: string, tagId: string): Promise<any> {
    return request(`/components/${componentId}/tags/${tagId}`, {
      method: 'DELETE',
    });
  },

  async generateTag(tagGeneratorPayload: any): Promise<{ tag: Tag }> {
    return request<{ tag: Tag }>('/tags/generate', {
      method: 'POST',
      body: JSON.stringify(tagGeneratorPayload),
    });
  },

  async getTagTemplate(projectId: string): Promise<any> {
    return request(`/projects/${projectId}/tag-template`);
  },

  // Шаблон пишется методом PUT (POST на сервере нет). `expectedVersion` — версия шаблона, которую
  // видел экран: чужая правка даст 409 с `code`, а не молча затрётся; без неё — создание или запись вслепую.
  async saveTagTemplate(projectId: string, schemaJson: string, expectedVersion?: number): Promise<any> {
    return request(`/projects/${projectId}/tag-template`, {
      method: 'PUT',
      body: JSON.stringify({ schemaJson, ...(expectedVersion !== undefined ? { expectedVersion } : {}) }),
    });
  },

  // --- DICTIONARIES & METADATA ---
  async getDictionaries(projectId: string): Promise<any> {
    const id = projectId || 'default';
    return request<any>(`/projects/${id}/dictionaries`);
  },

  async createDictionary(projectId: string, name: string): Promise<Dictionary> {
    const id = projectId || 'default';
    return request<Dictionary>(`/projects/${id}/dictionaries`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  async getDictionaryItems(dictionaryId: string): Promise<DictionaryItem[]> {
    return request<DictionaryItem[]>(`/dictionaries/${dictionaryId}/items`);
  },

  async createDictionaryItem(projectId: string, dictionaryId: string, itemData: any): Promise<DictionaryItem> {
    return request<DictionaryItem>(`/projects/${projectId}/dictionaries/${dictionaryId}/items`, {
      method: 'POST',
      body: JSON.stringify(itemData),
    });
  },

  async updateDictionaryItem(itemId: string, itemData: any): Promise<DictionaryItem> {
    return request<DictionaryItem>(`/dictionaries/items/${itemId}`, {
      method: 'PUT',
      body: JSON.stringify(itemData),
    });
  },

  async deleteDictionaryItem(itemId: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/dictionaries/items/${itemId}`, {
      method: 'DELETE',
    });
  },

  // --- EXPLORER (FOLDERS & FILES) ---
  async getFolders(projectId: string): Promise<Folder[]> {
    return request<Folder[]>(`/projects/${projectId}/folders`);
  },

  async createFolder(projectId: string, name: string, parentId?: string | null): Promise<Folder> {
    return request<Folder>('/folders', {
      method: 'POST',
      body: JSON.stringify({ projectId, name, parentId }),
    });
  },

  async updateFolder(folderId: string, updateData: any): Promise<Folder> {
    return request<Folder>(`/folders/${folderId}`, {
      method: 'PUT',
      body: JSON.stringify(updateData),
    });
  },

  async deleteFolder(folderId: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/folders/${folderId}`, {
      method: 'DELETE',
    });
  },

  async getDocumentsList(): Promise<any[]> {
    // Top documents used for dashboard lists
    return request<any[]>('/documents');
  },

  async createFile(fileData: any): Promise<FileNode> {
    return request<FileNode>('/files', {
      method: 'POST',
      body: JSON.stringify(fileData),
    });
  },

  async updateFile(fileId: string, updateData: any): Promise<FileNode> {
    return request<FileNode>(`/files/${fileId}`, {
      method: 'PUT',
      body: JSON.stringify(updateData),
    });
  },

  // Сервер копирует список `ids`; одиночное `fileId` он не читает и отвечал бы
  // «успешно», ничего не скопировав (S-new1)
  async copyFile(payload: { fileId: string; targetFolderId: string }): Promise<any> {
    return request('/files/copy', {
      method: 'POST',
      body: JSON.stringify({ ids: [payload.fileId], targetFolderId: payload.targetFolderId, isCut: false }),
    });
  },

  async linkTagToFile(fileId: string, tagId: string, role: 'main' | 'additional'): Promise<any> {
    return request(`/files/${fileId}`, {
      method: 'PUT',
      body: JSON.stringify({ tagAction: 'link', tagId, role }),
    });
  },

  async unlinkTagFromFile(fileId: string, tagId: string, role: 'main' | 'additional'): Promise<any> {
    return request(`/files/${fileId}`, {
      method: 'PUT',
      body: JSON.stringify({ tagAction: 'unlink', tagId, role }),
    });
  },

  async deleteFile(fileId: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/files/${fileId}`, {
      method: 'DELETE',
    });
  },

  // --- РАБОЧИЙ СТОЛ ---
  // Стол — это две системные папки Проводника («Рабочий стол» в общем разделе и
  // в личном), поэтому переименование и удаление идут обычными файловыми
  // запросами выше. Здесь только то, что своё: чтение обеих папок сразу,
  // создание на столе и перенос между общим и личным столом.
  async getDesktop(projectId: string): Promise<{
    sharedFolderId: string; personalFolderId: string | null; files: any[]; folders: any[]; trashCount: number;
  }> {
    return request(`/desktop?projectId=${encodeURIComponent(projectId || '')}`);
  },

  async createDesktopFolder(projectId: string, name: string, scope: 'SHARED' | 'PERSONAL'): Promise<{ folder: any }> {
    return request('/desktop/folder', { method: 'POST', body: JSON.stringify({ projectId, name, scope }) });
  },

  async createDesktopDoc(projectId: string, kind: 'DOC' | 'TEXT' | 'NOTE', name: string, scope: 'SHARED' | 'PERSONAL'): Promise<{ doc: any; file: any }> {
    return request('/desktop/doc', { method: 'POST', body: JSON.stringify({ projectId, kind, name, scope }) });
  },

  /**
   * Файл с общего стола на личный и обратно. `expectedVersion` — версия файла, которую показывал стол:
   * файл изменили — `WriteRefusal` (409 `VERSION_CONFLICT` с `current`), нет — 404 `RECORD_GONE`.
   * У папки версии нет — запрос прежний.
   */
  async moveDesktopItem(projectId: string, id: string, to: 'SHARED' | 'PERSONAL', expectedVersion?: number): Promise<{ success: boolean; version?: number }> {
    const v = versionOnly(expectedVersion);
    if (v === undefined) return request('/desktop/move', { method: 'POST', body: JSON.stringify({ projectId, id, to }) });
    return requestWrite('/desktop/move', 'POST', { projectId, id, to, expectedVersion: v });
  },

  /**
   * Переименование файла или папки — то же, что в Проводнике. Файл идёт под сверкой версии
   * (`expectedVersion` в теле, отказ — `WriteRefusal`), папка — как была: версии у неё нет.
   */
  async renameNode(id: string, isFile: boolean, name: string, expectedVersion?: number): Promise<any> {
    const v = isFile ? versionOnly(expectedVersion) : undefined;
    if (v === undefined) return request(isFile ? `/files/${id}` : `/folders/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
    return requestWrite(`/files/${id}`, 'PATCH', { name, expectedVersion: v });
  },

  /**
   * Перенос файлов и папок в другую папку — тот же запрос, которым двигает
   * Проводник. Один путь на обе стороны: разойдись они, перенос со стола в
   * Проводник и обратно вели бы себя по-разному
   */
  async moveNodes(ids: string[], targetFolderId: string | null, targetScope?: 'SHARED' | 'PERSONAL', targetOwnerId?: string | null): Promise<any> {
    return request('/files/copy', {
      method: 'POST',
      body: JSON.stringify({ ids, targetFolderId, isCut: true, targetScope, targetOwnerId }),
    });
  },


  /**
   * Удаление мягкое: содержимое уходит в корзину Проводника и восстановимо. Файл — под сверкой версии
   * (в строке запроса: у DELETE тела для сверки нет), отказ — `WriteRefusal`; папка — как была.
   */
  async trashNode(id: string, isFile: boolean, expectedVersion?: number): Promise<{ success: boolean; trashed?: boolean; alreadyGone?: boolean }> {
    const v = isFile ? versionOnly(expectedVersion) : undefined;
    if (v === undefined) return request(isFile ? `/files/${id}` : `/folders/${id}`, { method: 'DELETE' });
    return requestWrite(`/files/${id}?expectedVersion=${v}`, 'DELETE', {});
  },

  // --- USER NOTES & LOGS ---
  async getNotes(): Promise<UserNote[]> {
    const res = await request<{ notes: UserNote[] }>('/notes');
    return res.notes;
  },

  async getNoteById(id: string): Promise<UserNote> {
    const res = await request<{ note: UserNote }>(`/notes/${id}`);
    return res.note;
  },

  async createNote(noteData: { title: string; content: string; color?: string; equipmentId?: string; groupName?: string | null }): Promise<UserNote> {
    const res = await request<{ note: UserNote }>('/notes', {
      method: 'POST',
      body: JSON.stringify(noteData),
    });
    return res.note;
  },

  async updateNote(id: string, noteData: { title?: string; content?: string; color?: string; equipmentId?: string; groupName?: string | null }): Promise<UserNote> {
    const res = await request<{ note: UserNote }>(`/notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(noteData),
    });
    return res.note;
  },

  async deleteNote(id: string): Promise<{ success: boolean }> {
    return request<{ success: boolean }>(`/notes/${id}`, {
      method: 'DELETE',
    });
  },

  async getLogs(): Promise<SystemChangeLog[]> {
    const res = await request<{ logs: SystemChangeLog[] }>('/logs');
    return res.logs;
  },

  /**
   * Запись в журнал изменений после уже выполненного действия. Не бросает: проект
   * или заметка уже записаны, и сбой журнала не должен выглядеть как сбой самого
   * действия. Отказ виден в журнале сети окна, ответ — `null`. Выдуманной записи,
   * как раньше в автономной базе, нет (U1).
   */
  async createLog(logData: { userName: string; userSymbol: string; description: string; targetRoute?: string }): Promise<SystemChangeLog | null> {
    try {
      const res = await request<{ log: SystemChangeLog }>('/logs', {
        method: 'POST',
        body: JSON.stringify(logData),
      });
      return res.log || null;
    } catch (err: any) {
      useLogStore.getState().addLog('WARN', 'Network Stack', `Запись в журнал изменений не добавлена: ${err?.message || err}`);
      return null;
    }
  },

  // --- DATABASE CONFIGURATION API ---
  async getDbConfig(): Promise<{ isConfigured: boolean; databasePath: string; displayPath: string; defaultPath: string }> {
    return request<{ isConfigured: boolean; databasePath: string; displayPath: string; defaultPath: string }>('/db/config');
  },

  /**
   * Проверить подключение до того, как что-то переключится. Переключить базу и
   * узнать, что адрес неверный, — значит остаться без работающей программы.
   */
  async testDbConnection(body: { current_db_type: string; database_url: string }):
    Promise<{ success: boolean; exists: boolean; message: string }> {
    return request<{ success: boolean; exists: boolean; message: string }>('/db/test', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  /** Переключить базу: сервер пересоздаёт клиента и приводит базу к схеме */
  async switchDb(body: { current_db_type: string; database_url: string }):
    Promise<{ success: boolean; message: string }> {
    return request<{ success: boolean; message: string }>('/db/switch', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async saveDbConfig(databasePath: string): Promise<{ success: boolean; message: string }> {
    return request<{ success: boolean; message: string }>('/db/save', {
      method: 'POST',
      body: JSON.stringify({ databasePath }),
    });
  }
};
