import type {
  ChatAttachment,
  ExternalCloudProvider,
  ExternalLinkStatus,
  ProjectFileCategory,
  ProjectFileFolder,
  ProjectFileRecord,
  ProjectFileRevision,
  RequestAttachmentRef,
} from '../types/hvac';

/** Максимальный размер прямой загрузки файла на платформу (10 МБ). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = '10 МБ';

export const PROJECT_DISK_FOLDERS: readonly {
  id: ProjectFileFolder;
  label: string;
}[] = [
  { id: '01_inputs', label: '01 Исходные данные' },
  { id: '02_calculations', label: '02 Расчёты ОВиК' },
  { id: '03_selection_blanks', label: '03 Бланки подбора' },
  { id: '04_hovs_specs', label: '04 ХОВС и спецификации' },
  { id: '05_requests_kp', label: '05 Заявки и КП' },
  { id: '06_chat_attachments', label: '06 Переписка и вложения' },
] as const;

export function routeFolderForSource(
  origin: 'input' | 'calc' | 'blank' | 'hovs' | 'spec' | 'request' | 'kp' | 'chat',
): ProjectFileFolder {
  switch (origin) {
    case 'input':
      return '01_inputs';
    case 'calc':
      return '02_calculations';
    case 'blank':
      return '03_selection_blanks';
    case 'hovs':
    case 'spec':
      return '04_hovs_specs';
    case 'request':
    case 'kp':
      return '05_requests_kp';
    case 'chat':
      return '06_chat_attachments';
  }
}

export function isFileTooLarge(sizeBytes: number): boolean {
  return sizeBytes > MAX_UPLOAD_BYTES;
}

export function formatFileSizeRu(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} ГБ`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ`;
  }
  if (bytes <= 0) return '0 КБ';
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

export interface ValidatedHttpsUrl {
  ok: true;
  url: string;
  hostname: string;
  provider: ExternalCloudProvider;
}

export interface InvalidHttpsUrl {
  ok: false;
  error: string;
}

function isLoopbackOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
  }
  return false;
}

/**
 * Строгая валидация внешней ссылки на файл (только https://).
 * Блокирует любые схемы кроме https:// (mailto:, javascript:, data:, file:, ftp:, http: и др.),
 * учётные данные в URL (user:pass@) и локальные/приватные адреса.
 */
export function validateExternalHttpsUrl(raw: string): ValidatedHttpsUrl | InvalidHttpsUrl {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Вставьте ссылку на файл в облаке (https://...)' };
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('http://')) {
    return {
      ok: false,
      error: 'Незащищённые ссылки http:// не поддерживаются. Используйте https://',
    };
  }

  // Явная схема до автопрефикса https:// (кроме host:port вида domain.tld:443/...)
  const explicitSchemeWithSlashes = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  if (explicitSchemeWithSlashes) {
    if (explicitSchemeWithSlashes[1].toLowerCase() !== 'https') {
      return {
        ok: false,
        error: 'Разрешены только ссылки с протоколом https://',
      };
    }
  } else {
    const schemeBeforeColon = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/);
    if (schemeBeforeColon) {
      const prefix = schemeBeforeColon[1];
      const rest = schemeBeforeColon[2];
      const looksLikeHostPort = prefix.includes('.') && /^\d+(\/|$|\?|#)/.test(rest);
      if (!looksLikeHostPort) {
        return {
          ok: false,
          error: 'Небезопасная или неподдерживаемая схема ссылки запрещена. Разрешены только ссылки https://',
        };
      }
    }
  }

  const candidate = explicitSchemeWithSlashes ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Некорректный формат ссылки. Пример: https://disk.yandex.ru/d/...' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Разрешены только ссылки с протоколом https://' };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Ссылки с логином или паролем в адресе не поддерживаются',
    };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (isLoopbackOrPrivateHost(hostLower)) {
    return {
      ok: false,
      error: 'Локальные и внутренние сетевые адреса запрещены. Укажите публичную ссылку https://',
    };
  }

  if (!hostLower || !hostLower.includes('.')) {
    return { ok: false, error: 'Укажите корректный домен облачного хранилища' };
  }

  const normalized = parsed.toString();
  const provider = detectCloudProvider(normalized);
  return {
    ok: true,
    url: normalized,
    hostname: hostLower,
    provider,
  };
}

export function detectCloudProvider(url: string): ExternalCloudProvider {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      host === 'disk.yandex.ru' ||
      host === 'disk.yandex.com' ||
      host === 'yadi.sk' ||
      host.endsWith('.disk.yandex.ru')
    ) {
      return 'yandex_disk';
    }
    if (
      host === 'drive.google.com' ||
      host === 'docs.google.com' ||
      host.endsWith('.drive.google.com')
    ) {
      return 'google_drive';
    }
    if (host === 'cloud.mail.ru' || host.endsWith('.cloud.mail.ru')) {
      return 'mail_cloud';
    }
    if (
      host === '1drv.ms' ||
      host === 'onedrive.live.com' ||
      host.endsWith('.sharepoint.com')
    ) {
      return 'onedrive';
    }
    return 'external';
  } catch {
    return 'external';
  }
}

export function isTrustedCloudProvider(provider?: ExternalCloudProvider): boolean {
  return Boolean(provider && provider !== 'external');
}

export interface CloudProviderMeta {
  provider: ExternalCloudProvider;
  label: string;
  shortLabel: string;
  trusted: boolean;
  badgeTone: 'sky' | 'accent' | 'amber' | 'neutral';
}

export function getCloudProviderMeta(provider?: ExternalCloudProvider): CloudProviderMeta {
  switch (provider) {
    case 'yandex_disk':
      return {
        provider: 'yandex_disk',
        label: 'Яндекс Диск',
        shortLabel: 'Яндекс Диск',
        trusted: true,
        badgeTone: 'amber',
      };
    case 'google_drive':
      return {
        provider: 'google_drive',
        label: 'Google Диск',
        shortLabel: 'Google Диск',
        trusted: true,
        badgeTone: 'sky',
      };
    case 'mail_cloud':
      return {
        provider: 'mail_cloud',
        label: 'Облако Mail',
        shortLabel: 'Облако Mail',
        trusted: true,
        badgeTone: 'sky',
      };
    case 'onedrive':
      return {
        provider: 'onedrive',
        label: 'OneDrive',
        shortLabel: 'OneDrive',
        trusted: true,
        badgeTone: 'accent',
      };
    default:
      return {
        provider: 'external',
        label: 'Внешняя ссылка',
        shortLabel: 'Внешняя ссылка',
        trusted: false,
        badgeTone: 'neutral',
      };
  }
}

export function inferDisplayNameFromUrl(
  url: string,
  provider?: ExternalCloudProvider,
): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last && last.includes('.') && last.length <= 120) {
      return decodeURIComponent(last);
    }
  } catch {
    // ignore parse issues
  }
  const meta = getCloudProviderMeta(provider ?? detectCloudProvider(url));
  return `Файл из ${meta.label}`;
}

export function inferCategoryFromFileName(
  folder: ProjectFileFolder,
  name: string,
): ProjectFileCategory {
  const lower = name.toLowerCase();
  if (lower.includes('ховс') || lower.includes('hovs')) return 'hovs';
  if (lower.includes('специф') || lower.includes('spec')) return 'spec';
  if (lower.includes('кп') || lower.includes('предложен')) return 'kp';
  if (lower.includes('бланк') || lower.includes('подбор')) return 'blank';
  if (lower.includes('расч') || lower.includes('calc')) return 'calc';
  if (
    lower.endsWith('.dwg') ||
    lower.endsWith('.rvt') ||
    lower.endsWith('.ifc') ||
    lower.endsWith('.dxf') ||
    lower.includes('чертеж') ||
    lower.includes('план')
  ) {
    return 'drawing';
  }
  switch (folder) {
    case '02_calculations':
      return 'calc';
    case '03_selection_blanks':
      return 'blank';
    case '04_hovs_specs':
      return 'hovs';
    case '05_requests_kp':
      return 'kp';
    default:
      return 'other';
  }
}

export function isExternalLinkRecord(file?: {
  storageKind?: string;
  externalUrl?: string;
} | null): boolean {
  return Boolean(file && (file.storageKind === 'external_link' || file.externalUrl));
}

export function addFileRevision(
  files: readonly ProjectFileRecord[],
  input: {
    id: string;
    projectId: string | null;
    folder: ProjectFileFolder;
    category: ProjectFileCategory;
    name: string;
    mime: string;
    sizeBytes: number;
    authorName: string;
    storageKey: string;
    nowIso: string;
    comment?: string;
    systemTags?: string[];
    requestCode?: string;
  },
): ProjectFileRecord[] {
  const idx = files.findIndex(
    (f) =>
      f.projectId === input.projectId &&
      f.folder === input.folder &&
      f.name.toLowerCase() === input.name.toLowerCase(),
  );

  if (idx === -1) {
    const rev: ProjectFileRevision = {
      revision: 1,
      createdAt: input.nowIso,
      authorName: input.authorName,
      sizeBytes: input.sizeBytes,
      comment: input.comment,
      storageKey: input.storageKey,
    };
    const created: ProjectFileRecord = {
      id: input.id,
      projectId: input.projectId,
      folder: input.folder,
      category: input.category,
      name: input.name,
      mime: input.mime,
      storageKind: 'file',
      systemTags: input.systemTags,
      requestCode: input.requestCode,
      currentRevision: 1,
      revisions: [rev],
      updatedAt: input.nowIso,
    };
    return [created, ...files];
  }

  const existing = files[idx];
  const nextRevNum = existing.currentRevision + 1;
  const rev: ProjectFileRevision = {
    revision: nextRevNum,
    createdAt: input.nowIso,
    authorName: input.authorName,
    sizeBytes: input.sizeBytes,
    comment: input.comment,
    storageKey: input.storageKey,
  };
  const {
    externalUrl: _externalUrl,
    externalProvider: _externalProvider,
    declaredSizeLabel: _declaredSizeLabel,
    accessNote: _accessNote,
    linkStatus: _linkStatus,
    ...cleanExisting
  } = existing;
  for (const key of Object.keys(cleanExisting)) {
    if (key.startsWith('external')) {
      delete (cleanExisting as Record<string, unknown>)[key];
    }
  }
  const updated: ProjectFileRecord = {
    ...cleanExisting,
    mime: input.mime,
    storageKind: 'file',
    currentRevision: nextRevNum,
    revisions: [rev, ...existing.revisions],
    updatedAt: input.nowIso,
    requestCode: input.requestCode ?? existing.requestCode,
    systemTags: input.systemTags ?? existing.systemTags,
  };
  return files.map((f, i) => (i === idx ? updated : f));
}

/**
 * Добавляет новый «файл-ссылку в облаке» или создаёт новую ревизию существующей ссылки.
 */
export function addExternalLinkRevision(
  files: readonly ProjectFileRecord[],
  input: {
    id?: string;
    existingFileId?: string;
    projectId: string | null;
    folder: ProjectFileFolder;
    category?: ProjectFileCategory;
    name: string;
    externalUrl: string;
    declaredSizeLabel?: string;
    accessNote?: string;
    authorName: string;
    nowIso: string;
    comment?: string;
    systemTags?: string[];
    requestCode?: string;
  },
): { files: ProjectFileRecord[]; record: ProjectFileRecord } {
  const provider = detectCloudProvider(input.externalUrl);
  const cleanName = input.name.trim() || inferDisplayNameFromUrl(input.externalUrl, provider);
  const category = input.category ?? inferCategoryFromFileName(input.folder, cleanName);
  const idx = input.existingFileId
    ? files.findIndex((f) => f.id === input.existingFileId)
    : files.findIndex(
        (f) =>
          f.projectId === input.projectId &&
          f.folder === input.folder &&
          f.name.toLowerCase() === cleanName.toLowerCase(),
      );

  if (idx === -1) {
    const id = input.id ?? `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const rev: ProjectFileRevision = {
      revision: 1,
      createdAt: input.nowIso,
      authorName: input.authorName,
      sizeBytes: 0,
      comment: input.comment,
      storageKey: `external://${provider}/${id}/r1`,
      externalUrl: input.externalUrl,
      externalProvider: provider,
      declaredSizeLabel: input.declaredSizeLabel?.trim() || undefined,
      accessNote: input.accessNote?.trim() || undefined,
    };
    const created: ProjectFileRecord = {
      id,
      projectId: input.projectId,
      folder: input.folder,
      category,
      name: cleanName,
      mime: 'text/x-uri',
      storageKind: 'external_link',
      externalUrl: input.externalUrl,
      externalProvider: provider,
      declaredSizeLabel: input.declaredSizeLabel?.trim() || undefined,
      accessNote: input.accessNote?.trim() || undefined,
      linkStatus: 'active',
      systemTags: input.systemTags,
      requestCode: input.requestCode,
      currentRevision: 1,
      revisions: [rev],
      updatedAt: input.nowIso,
    };
    return { files: [created, ...files], record: created };
  }

  const existing = files[idx];
  const nextRevNum = existing.currentRevision + 1;
  const rev: ProjectFileRevision = {
    revision: nextRevNum,
    createdAt: input.nowIso,
    authorName: input.authorName,
    sizeBytes: 0,
    comment: input.comment || 'Обновлена ссылка на облачный файл',
    storageKey: `external://${provider}/${existing.id}/r${nextRevNum}`,
    externalUrl: input.externalUrl,
    externalProvider: provider,
    declaredSizeLabel:
      input.declaredSizeLabel !== undefined
        ? input.declaredSizeLabel.trim() || undefined
        : existing.declaredSizeLabel,
    accessNote:
      input.accessNote !== undefined
        ? input.accessNote.trim() || undefined
        : existing.accessNote,
  };
  const updated: ProjectFileRecord = {
    ...existing,
    name: cleanName,
    mime: 'text/x-uri',
    storageKind: 'external_link',
    externalUrl: input.externalUrl,
    externalProvider: provider,
    declaredSizeLabel: rev.declaredSizeLabel,
    accessNote: rev.accessNote,
    linkStatus: 'active',
    currentRevision: nextRevNum,
    revisions: [rev, ...existing.revisions],
    updatedAt: input.nowIso,
    requestCode: input.requestCode ?? existing.requestCode,
    systemTags: input.systemTags ?? existing.systemTags,
  };
  return {
    files: files.map((f, i) => (i === idx ? updated : f)),
    record: updated,
  };
}

export function toggleExternalLinkStatus(
  files: readonly ProjectFileRecord[],
  fileId: string,
  status?: ExternalLinkStatus,
): ProjectFileRecord[] {
  return files.map((f) => {
    if (f.id !== fileId) return f;
    const nextStatus: ExternalLinkStatus =
      status ?? (f.linkStatus === 'access_issue' ? 'active' : 'access_issue');
    return { ...f, linkStatus: nextStatus };
  });
}

export function filterProjectFiles(
  files: readonly ProjectFileRecord[],
  opts: {
    scope: 'project' | 'all';
    projectId: string | null;
    folder?: ProjectFileFolder | 'all';
    category?: ProjectFileCategory | 'all';
    query?: string;
  },
): ProjectFileRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return files.filter((f) => {
    if (opts.scope === 'project' && f.projectId !== opts.projectId) return false;
    if (opts.folder && opts.folder !== 'all' && f.folder !== opts.folder) return false;
    if (opts.category && opts.category !== 'all' && f.category !== opts.category) return false;
    if (!q) return true;
    const providerLabel = f.externalProvider ? getCloudProviderMeta(f.externalProvider).label : '';
    const hay = `${f.name} ${f.requestCode ?? ''} ${(f.systemTags ?? []).join(' ')} ${f.externalUrl ?? ''} ${providerLabel} ${f.declaredSizeLabel ?? ''}`.toLowerCase();
    return hay.includes(q);
  });
}

export function toRequestAttachmentFromDisk(file: ProjectFileRecord): RequestAttachmentRef {
  const latest = file.revisions[0];
  if (isExternalLinkRecord(file)) {
    return {
      id: `att-${file.id}-r${file.currentRevision}`,
      name: file.name,
      mime: file.mime || 'text/x-uri',
      sizeBytes: 0,
      source: 'external_link',
      storageKind: 'external_link',
      fileId: file.id,
      revision: file.currentRevision,
      folder: file.folder,
      externalUrl: latest?.externalUrl ?? file.externalUrl,
      externalProvider: latest?.externalProvider ?? file.externalProvider,
      declaredSizeLabel: latest?.declaredSizeLabel ?? file.declaredSizeLabel,
      accessNote: latest?.accessNote ?? file.accessNote,
      linkStatus: file.linkStatus ?? 'active',
    };
  }
  return {
    id: `att-${file.id}-r${file.currentRevision}`,
    name: file.name,
    mime: file.mime,
    sizeBytes: latest?.sizeBytes ?? 0,
    source: 'project_disk',
    storageKind: 'file',
    fileId: file.id,
    revision: file.currentRevision,
    folder: file.folder,
  };
}

export function toChatAttachmentFromDisk(file: ProjectFileRecord): ChatAttachment {
  const latest = file.revisions[0];
  if (isExternalLinkRecord(file)) {
    const provider = latest?.externalProvider ?? file.externalProvider ?? 'external';
    const meta = getCloudProviderMeta(provider);
    const sizePart = latest?.declaredSizeLabel ?? file.declaredSizeLabel;
    return {
      type: 'external_link',
      refId: file.id,
      fileId: file.id,
      revision: file.currentRevision,
      label: file.name,
      meta: [meta.label, sizePart, `ред. ${file.currentRevision}`].filter(Boolean).join(' · '),
      mime: 'text/x-uri',
      size: 0,
      storage: 'local',
      projectId: file.projectId ?? undefined,
      storageKind: 'external_link',
      externalUrl: latest?.externalUrl ?? file.externalUrl,
      externalProvider: provider,
      declaredSizeLabel: sizePart,
      accessNote: latest?.accessNote ?? file.accessNote,
      linkStatus: file.linkStatus ?? 'active',
    };
  }
  return {
    type: 'file',
    refId: file.id,
    fileId: file.id,
    revision: file.currentRevision,
    label: file.name,
    meta: `${formatFileSizeRu(latest?.sizeBytes ?? 0)} · ред. ${file.currentRevision}`,
    mime: file.mime,
    size: latest?.sizeBytes ?? 0,
    storage: 'local',
    projectId: file.projectId ?? undefined,
    storageKind: 'file',
  };
}
