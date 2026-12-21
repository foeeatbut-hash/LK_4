/**
 * Папки и порядок списка разговоров (Мессенджер LK_4, M1). Модуль чистый:
 * строки индекса на входе, отобранные и упорядоченные строки на выходе.
 *
 * Готовые папки — «Все», «Проекты», «Заявки», «Личные», «Непрочитанные»;
 * свои — по видам разговоров и выбранным разговорам, с исключениями.
 * «Заявки» — группы проектов, где есть открытая тема заявки (допущение M1:
 * отдельного разговора у заявки в LK-in нет, заявка — тема группы проекта).
 */

export type ChatKind = 'PROJECT' | 'GROUP' | 'CHANNEL' | 'DIRECT' | 'SAVED';

export interface FolderRow {
  id: string;
  type: 'DIRECT' | 'GROUP';
  kind?: ChatKind;
  title: string;
  unreadCount: number;
  mention?: boolean;
  lastMessageAt: string | null;
  pinned?: boolean;
  pinnedAt?: string | null;
  muted?: boolean;
  archived?: boolean;
  hasRequests?: boolean;
  draft?: { text: string; updatedAt?: string } | null;
}

export interface FolderRules { include: string[]; exclude: string[]; types: string[] }
export interface CustomFolder { id: string; name: string; rules: FolderRules; order: number }

export const BUILTIN_FOLDERS = [
  { id: 'all', name: 'Все' },
  { id: 'projects', name: 'Проекты' },
  { id: 'requests', name: 'Заявки' },
  { id: 'direct', name: 'Личные' },
  { id: 'unread', name: 'Непрочитанные' },
] as const;

/** Виды разговоров для своей папки — подписи для окна настройки */
export const FOLDER_TYPE_LABELS: Array<{ id: string; label: string }> = [
  { id: 'project', label: 'Группы проектов' },
  { id: 'requests', label: 'С открытыми заявками' },
  { id: 'group', label: 'Свои группы' },
  { id: 'channel', label: 'Каналы' },
  { id: 'direct', label: 'Личные' },
];

const TYPE_TEST: Record<string, (r: FolderRow) => boolean> = {
  project: (r) => r.kind === 'PROJECT',
  group: (r) => r.kind === 'GROUP',
  channel: (r) => r.kind === 'CHANNEL',
  direct: (r) => r.kind === 'DIRECT',
  requests: (r) => !!r.hasRequests,
};

export function inFolder(row: FolderRow, folderId: string, custom: CustomFolder[] = []): boolean {
  if (row.archived) return false;
  switch (folderId) {
    case 'all': return true;
    case 'projects': return row.kind === 'PROJECT';
    case 'requests': return !!row.hasRequests;
    case 'direct': return row.kind === 'DIRECT';
    case 'unread': return row.unreadCount > 0 || !!row.mention;
    default: {
      const f = custom.find((x) => x.id === folderId);
      if (!f) return false;
      if (f.rules.exclude.includes(row.id)) return false;
      return f.rules.include.includes(row.id) || f.rules.types.some((t) => TYPE_TEST[t]?.(row));
    }
  }
}

/** Число на папке: непрочитанное без разговоров «без звука» (как в макете) */
export function folderUnread(rows: FolderRow[], folderId: string, custom: CustomFolder[] = []): number {
  return rows.filter((r) => !r.muted && inFolder(r, folderId, custom)).reduce((sum, r) => sum + (r.unreadCount || 0), 0);
}

const lastActivity = (r: FolderRow) => Math.max(Date.parse(r.lastMessageAt || '') || 0, Date.parse(r.draft?.updatedAt || '') || 0);

/** Закреплённые сверху в порядке закрепления, остальные — по последнему событию */
export function orderRows<T extends FolderRow>(rows: T[]): T[] {
  const pinned = rows.filter((r) => r.pinned).sort((a, b) => (Date.parse(a.pinnedAt || '') || 0) - (Date.parse(b.pinnedAt || '') || 0));
  const rest = rows.filter((r) => !r.pinned).sort((a, b) => lastActivity(b) - lastActivity(a));
  return [...pinned, ...rest];
}

export function rowsOfFolder<T extends FolderRow>(rows: T[], folderId: string, custom: CustomFolder[] = []): T[] {
  return orderRows(rows.filter((r) => inFolder(r, folderId, custom)));
}

export function archivedRows<T extends FolderRow>(rows: T[]): T[] {
  return orderRows(rows.filter((r) => r.archived).map((r) => ({ ...r, pinned: false })));
}

// ── Текст сообщения: оформление и упоминания ─────────────────────────────────

export type TextPiece =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'mention'; text: string; me: boolean };

/**
 * Разбор строки: **жирный**, `моноширинный` (коды тегов и шифры) и @упоминания.
 * Упоминание — «@» и имя участника целиком, «@все» или название отдела
 * (их список даёт окно); своё имя подсвечивается отдельно.
 */
export function parseInline(text: string, mentionLabels: string[] = [], myName = ''): TextPiece[] {
  const out: TextPiece[] = [];
  const labels = [...new Set(['все', ...mentionLabels.filter((l) => l && l.trim().length > 1)])].sort((a, b) => b.length - a.length);
  const lower = text.toLocaleLowerCase('ru-RU');
  let i = 0; let buf = '';
  const flush = () => { if (buf) { out.push({ kind: 'text', text: buf }); buf = ''; } };
  while (i < text.length) {
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) { flush(); out.push({ kind: 'bold', text: text.slice(i + 2, end) }); i = end + 2; continue; }
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) { flush(); out.push({ kind: 'code', text: text.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (text[i] === '@' && (i === 0 || !/[\p{L}\p{N}_]/u.test(text[i - 1]))) {
      const hit = labels.find((l) => lower.startsWith(l.toLocaleLowerCase('ru-RU'), i + 1)
        && !/[\p{L}\p{N}_]/u.test(text[i + 1 + l.length] || ' '));
      if (hit) {
        flush();
        const label = text.slice(i, i + 1 + hit.length);
        out.push({ kind: 'mention', text: label, me: !!myName && hit.toLocaleLowerCase('ru-RU') === myName.toLocaleLowerCase('ru-RU') });
        i += 1 + hit.length; continue;
      }
    }
    buf += text[i]; i++;
  }
  flush();
  return out;
}

/** Строка — пункт списка: «- текст» или «• текст» */
export const listItemOf = (line: string): string | null => {
  const m = /^\s*[-•]\s+(.*)$/.exec(line);
  return m ? m[1] : null;
};

/** Вид файла для вкладок сведений: чертежи, таблицы, изображения */
export function fileKindOf(name: string): 'draw' | 'table' | 'img' | 'other' {
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
  if (['pdf', 'dwg', 'dxf', 'dwf', 'rvt', 'ifc', 'step', 'stp', 'iges', 'igs'].includes(ext)) return 'draw';
  if (['xlsx', 'xls', 'xlsm', 'csv', 'ods'].includes(ext)) return 'table';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff'].includes(ext)) return 'img';
  return 'other';
}

/** «3 ответа», «1 ответ», «5 ответов» */
export function repliesLabel(n: number): string {
  const d10 = n % 10; const d100 = n % 100;
  const word = d10 === 1 && d100 !== 11 ? 'ответ' : d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14) ? 'ответа' : 'ответов';
  return `${n} ${word}`;
}
