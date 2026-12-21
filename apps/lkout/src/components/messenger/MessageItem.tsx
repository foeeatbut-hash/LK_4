import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCheck,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  KeyRound,
  Pencil,
  Pin,
  PinOff,
  Reply,
  RotateCw,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { HashtagRef } from '@veza/core';
import type { SyncMessage } from '../../../server/chatModel';
import type { ChatAttachment, ChatParticipant, RequestStatus, SelectionRequest } from '../../types/hvac';
import { fullDateLabel, highlightParts, timeLabel, tokenizeText } from '../../utils/chatView';
import { getCloudProviderMeta } from '../../utils/projectFiles';
import {
  ExternalLinkConfirmModal,
  openCloudLinkSafely,
  type ExternalLinkConfirmTarget,
} from '../CloudLinkModal';

const STATUS_LABEL: Record<RequestStatus, string> = {
  draft: 'Черновик',
  preliminary: 'Предварительный подбор',
  exact_review: 'Проверка ВЕЗА',
  proposal_ready: 'Предложение готово',
};

const DISK_ATT_PREFIX = '📎 Из диска проекта: ';

export interface ParsedDiskAttachment {
  name: string;
  revision?: string;
  folder?: string;
  sizeLabel?: string;
}

/** Отделяет структурированные строки вложений с виртуального диска проекта от основного текста. */
function splitDiskAttachments(rawText: string): { bodyText: string; diskAttachments: ParsedDiskAttachment[] } {
  if (!rawText || !rawText.includes(DISK_ATT_PREFIX)) {
    return { bodyText: rawText, diskAttachments: [] };
  }
  const lines = rawText.split('\n');
  const bodyLines: string[] = [];
  const diskAttachments: ParsedDiskAttachment[] = [];

  for (const line of lines) {
    if (line.startsWith(DISK_ATT_PREFIX)) {
      const rest = line.slice(DISK_ATT_PREFIX.length).trim();
      const bracketMatch = rest.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
      if (bracketMatch) {
        const name = bracketMatch[1].trim();
        const parts = bracketMatch[2].split('·').map((s) => s.trim()).filter(Boolean);
        diskAttachments.push({
          name,
          revision: parts.find((p) => /^ред\./i.test(p)),
          folder: parts.find((p) => /^\d{2}\s/.test(p)),
          sizeLabel: parts.find((p) => !/^ред\./i.test(p) && !/^\d{2}\s/.test(p)),
        });
      } else if (rest) {
        diskAttachments.push({ name: rest });
      }
    } else {
      bodyLines.push(line);
    }
  }

  return { bodyText: bodyLines.join('\n').trim(), diskAttachments };
}

export interface ItemActions {
  onReply: (m: SyncMessage) => void;
  onPin: (m: SyncMessage) => void;
  onCopy: (m: SyncMessage) => void;
  onEdit: (m: SyncMessage) => void;
  onDelete: (m: SyncMessage) => void;
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
  onJumpTo: (messageId: string) => void;
  onOpenRequest: (requestId: string, position?: number) => void;
  onHashtag: (ref: HashtagRef, raw: string) => void;
  onOpenImage: (a: ChatAttachment) => void;
  onDownload: (a: ChatAttachment) => void;
  onToggleActions: (id: string) => void;
}

interface Props {
  message: SyncMessage;
  continued: boolean;
  endsGroup: boolean;
  meId: string;
  peerReadSeq: number;
  participants: ChatParticipant[];
  requests: SelectionRequest[];
  searchQuery: string;
  flash: boolean;
  actionsOpen: boolean;
  canEdit: boolean;
  closed: boolean;
  pinnedNow: boolean;
  actions: ItemActions;
  /** Правка прямо в ленте: поле ввода показывает Messenger. */
  editing: boolean;
  editor: React.ReactNode;
}

function isAiMessage(m: Pick<SyncMessage, 'authorName' | 'authorInitials'> & { authorId?: string }): boolean {
  return Boolean(m.authorId && m.authorId.startsWith('veza-ai')) || m.authorName === 'Подручный';
}

function initialsOf(m: Pick<SyncMessage, 'authorName' | 'authorInitials'>): string {
  return (
    m.authorInitials ||
    m.authorName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('')
  );
}

export function attachmentsOf(m: SyncMessage): ChatAttachment[] {
  return m.attachments ?? (m.attachment ? [m.attachment] : []);
}

export const Avatar: React.FC<{
  message: Pick<SyncMessage, 'authorName' | 'authorInitials' | 'sender'> & { authorId?: string };
  mine?: boolean;
  size?: number;
}> = ({ message, mine = false, size = 32 }) => {
  const ai = isAiMessage(message);
  const veza = message.sender === 'veza';
  const toneCls = mine
    ? 'bg-[var(--accent)] text-[var(--accent-on)] border-transparent'
    : ai
      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]'
      : veza
        ? 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--line)]'
        : 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--line)]';
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`grid place-items-center shrink-0 rounded-full text-[11px] font-semibold border ${toneCls}`}
    >
      {ai ? 'П' : initialsOf(message)}
    </span>
  );
};

const RichText: React.FC<{
  text: string;
  mentions: ChatParticipant[];
  meId: string;
  query: string;
  onHashtag: (ref: HashtagRef, raw: string) => void;
}> = ({ text, mentions, meId, query, onHashtag }) => {
  const tokens = tokenizeText(text, mentions);
  const hl = (t: string) =>
    highlightParts(t, query).map((p, i) =>
      p.hit ? (
        <mark key={i} className="bg-[var(--amber-soft)] text-[var(--text)] rounded-[3px] px-0.5">
          {p.text}
        </mark>
      ) : (
        <React.Fragment key={i}>{p.text}</React.Fragment>
      ),
    );
  return (
    <>
      {tokens.map((t, i) => {
        if (t.kind === 'text') return <React.Fragment key={i}>{hl(t.text)}</React.Fragment>;
        if (t.kind === 'url')
          return (
            <a
              key={i}
              href={t.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--sky-text)] underline underline-offset-2 break-all"
            >
              {t.text}
            </a>
          );
        if (t.kind === 'hashtag')
          return (
            <button
              key={i}
              type="button"
              onClick={() => onHashtag(t.ref, t.text)}
              className="text-[var(--accent-text)] font-semibold hover:underline underline-offset-2 cursor-pointer"
            >
              {t.text}
            </button>
          );
        return (
          <span
            key={i}
            className={`rounded-[4px] px-1 font-medium ${
              t.userId === meId ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]' : 'bg-[var(--sel)] text-[var(--text)]'
            }`}
          >
            {t.text}
          </span>
        );
      })}
    </>
  );
};

const CloudLinkAttachmentCard: React.FC<{ att: ChatAttachment }> = ({ att }) => {
  const [confirmTarget, setConfirmTarget] = React.useState<ExternalLinkConfirmTarget | null>(null);
  const [copiedKind, setCopiedKind] = React.useState<null | 'url' | 'password'>(null);

  const providerMeta = getCloudProviderMeta(att.externalProvider);
  const isAccessIssue = att.linkStatus === 'access_issue';

  const providerBadgeTone =
    providerMeta.badgeTone === 'amber'
      ? 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber)]/40'
      : providerMeta.badgeTone === 'sky'
        ? 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--sky)]/35'
        : providerMeta.badgeTone === 'accent'
          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30'
          : 'bg-[var(--side)] text-[var(--text-2)] border-[var(--line-2)]';

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    openCloudLinkSafely(att.externalUrl, att.externalProvider, att.label, setConfirmTarget);
  };

  const handleCopy = (e: React.MouseEvent, value: string | undefined, kind: 'url' | 'password') => {
    e.stopPropagation();
    if (!value) return;
    void navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setCopiedKind(kind);
        window.setTimeout(() => {
          setCopiedKind((cur) => (cur === kind ? null : cur));
        }, 2000);
      })
      .catch(() => {});
  };

  return (
    <>
      <div
        onClick={handleOpen}
        role="group"
        aria-label={`Облачный файл ${att.label}`}
        className={`rounded-[6px] border bg-[var(--surface)] px-2.5 py-2 transition-colors ${
          isAccessIssue
            ? 'border-[var(--amber)]/40'
            : 'border-[var(--sky)]/35 hover:border-[var(--accent)]'
        } ${att.externalUrl ? 'cursor-pointer' : ''}`}
      >
        <div className="flex items-start gap-2.5">
          <span
            className={`w-8 h-8 rounded-[5px] grid place-items-center shrink-0 mt-0.5 ${
              isAccessIssue
                ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
            }`}
          >
            <Cloud className="w-4 h-4" aria-hidden="true" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[12px] font-semibold text-[var(--text)] truncate max-w-full" title={att.label}>
                {att.label}
              </span>
              {isAccessIssue && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/40 text-[10px] font-semibold shrink-0">
                  <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                  Нет доступа
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--text-3)]">
              <span
                className={`inline-flex items-center gap-0.5 px-1.5 py-0 rounded-[4px] border text-[10.5px] font-semibold shrink-0 ${providerBadgeTone}`}
              >
                {providerMeta.label} ↗
              </span>
              {att.declaredSizeLabel && (
                <span className="font-mono-tech tabular-nums text-[var(--text-2)] shrink-0">
                  {att.declaredSizeLabel}
                </span>
              )}
              {att.revision && (
                <span className="px-1 py-0 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] font-mono-tech tabular-nums text-[10px] font-semibold shrink-0">
                  ред. {att.revision}
                </span>
              )}
            </div>

            {att.accessNote && (
              <div className="flex items-center justify-between gap-2 pt-0.5 px-2 py-1 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-2)] min-w-0 truncate">
                  <KeyRound className="w-3 h-3 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  <span className="truncate" title={att.accessNote}>
                    {att.accessNote}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={(e) => handleCopy(e, att.accessNote, 'password')}
                  className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border border-[var(--line-2)] bg-[var(--surface)] text-[10.5px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  {copiedKind === 'password' ? (
                    <>
                      <Check className="w-3 h-3 text-[var(--green-text)]" aria-hidden="true" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      <span>Копировать пароль</span>
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
              {att.externalUrl && (
                <button
                  type="button"
                  onClick={handleOpen}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[5px] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:brightness-95 text-[11px] font-semibold cursor-pointer"
                >
                  <span>Открыть ↗</span>
                </button>
              )}
              {att.externalUrl && (
                <button
                  type="button"
                  onClick={(e) => handleCopy(e, att.externalUrl, 'url')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] text-[11px] font-medium cursor-pointer"
                >
                  {copiedKind === 'url' ? (
                    <>
                      <Check className="w-3 h-3 text-[var(--green-text)]" aria-hidden="true" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      <span>Копировать ссылку</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <ExternalLinkConfirmModal target={confirmTarget} onClose={() => setConfirmTarget(null)} />
    </>
  );
};

const AttachmentView: React.FC<{
  att: ChatAttachment;
  mine: boolean;
  pending: boolean;
  requests: SelectionRequest[];
  actions: ItemActions;
}> = ({ att, pending, requests, actions }) => {
  if (att.type === 'request' || att.type === 'calculation') {
    const req = att.type === 'request' ? requests.find((r) => r.id === att.refId) : undefined;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (req) actions.onOpenRequest(req.id);
        }}
        disabled={!req}
        className="w-full text-left rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] px-2.5 py-2 hover:border-[var(--accent)] transition-colors cursor-pointer disabled:cursor-default flex items-center justify-between gap-2"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] font-semibold text-[var(--text)] truncate">{att.label}</span>
          <span className="block text-[11px] text-[var(--text-2)] mt-0.5">
            {req ? `${STATUS_LABEL[req.status]} · ${req.items.length} поз.` : att.meta}
          </span>
        </span>
        {req && (
          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[11px] font-semibold">
            <span>Открыть</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </span>
        )}
      </button>
    );
  }
  if (att.type === 'external_link' || att.storageKind === 'external_link' || Boolean(att.externalUrl)) {
    return <CloudLinkAttachmentCard att={att} />;
  }
  if (att.type === 'image' && att.preview) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!pending) actions.onOpenImage(att);
        }}
        aria-label={`Открыть изображение ${att.label}`}
        className="block rounded-[6px] overflow-hidden border border-[var(--line-2)] bg-[var(--surface)] cursor-zoom-in"
      >
        <img src={att.preview} alt={att.label} className="block max-w-full max-h-52 object-contain" loading="lazy" />
        <span className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] text-[var(--text-2)] border-t border-[var(--line)]">
          <span className="truncate font-medium text-[var(--text)]">{att.label}</span>
          <span className="shrink-0 font-mono-tech tabular-nums text-[var(--text-3)]">{att.meta}</span>
        </span>
      </button>
    );
  }
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="flex items-center gap-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] px-2.5 py-2"
    >
      <span className="w-7 h-7 rounded-[5px] bg-[var(--side)] border border-[var(--line)] grid place-items-center shrink-0 text-[var(--text-2)]">
        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-semibold text-[var(--text)] truncate">{att.label}</span>
        <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-3)] truncate">
          <span className="font-mono-tech tabular-nums">{att.meta}</span>
          <span title={att.path ?? '06 Переписка и вложения'} className="truncate">
            · 06 Переписка и вложения
          </span>
        </span>
      </span>
      {!pending && (
        <button
          type="button"
          onClick={() => actions.onDownload(att)}
          aria-label={`Скачать ${att.label}`}
          className="h-7 w-7 grid place-items-center rounded-[5px] border border-[var(--line)] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] cursor-pointer shrink-0"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

const DiskAttachmentCard: React.FC<{ item: ParsedDiskAttachment }> = ({ item }) => (
  <div
    onClick={(e) => e.stopPropagation()}
    className="flex items-center gap-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] px-2.5 py-2"
  >
    <span className="w-7 h-7 rounded-[5px] bg-[var(--accent-soft)] text-[var(--accent-text)] grid place-items-center shrink-0">
      <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-[12px] font-semibold text-[var(--text)] truncate">{item.name}</span>
      <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-3)] truncate">
        {item.folder && <span className="truncate">{item.folder}</span>}
        {item.sizeLabel && (
          <>
            {item.folder && <span>·</span>}
            <span className="font-mono-tech tabular-nums shrink-0">{item.sizeLabel}</span>
          </>
        )}
      </span>
    </span>
    {item.revision && (
      <span className="shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] text-[11px] font-semibold font-mono-tech tabular-nums">
        {item.revision}
      </span>
    )}
  </div>
);

const ToolButton: React.FC<{ label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }> = ({
  label,
  onClick,
  danger,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={`p-1.5 rounded-[4px] cursor-pointer ${
      danger ? 'text-[var(--rose-text)] hover:bg-[var(--rose-soft)]' : 'text-[var(--text-2)] hover:bg-[var(--hover)]'
    }`}
  >
    {children}
  </button>
);

export const MessageItem: React.FC<Props> = ({
  message: m,
  continued,
  endsGroup,
  meId,
  peerReadSeq,
  participants,
  requests,
  searchQuery,
  flash,
  actionsOpen,
  canEdit,
  closed,
  pinnedNow,
  actions,
  editing,
  editor,
}) => {
  const mine = m.authorId === meId;
  const ai = isAiMessage(m);
  const pending = m.pending;
  const deleted = Boolean(m.deletedAt);
  const atts = attachmentsOf(m);
  const read = m.seq !== undefined && m.seq <= peerReadSeq;
  const mentionsMe = Boolean(m.mentions?.includes(meId));
  const failed = pending?.state === 'failed';

  const { bodyText, diskAttachments } = React.useMemo(() => splitDiskAttachments(m.text), [m.text]);

  const bubbleTone = deleted
    ? 'bg-transparent border border-dashed border-[var(--line-2)] text-[var(--text-3)]'
    : mine
      ? 'bg-[var(--accent-soft)] border border-[var(--line)] text-[var(--text)]'
      : 'bg-[var(--side)] border border-[var(--line)] text-[var(--text)]';

  const deliveryStatus =
    mine && !pending && !deleted ? (
      read ? (
        <span className="inline-flex items-center text-[var(--accent-text)]" title="Прочитано ВЕЗА">
          <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="sr-only">Прочитано ВЕЗА</span>
        </span>
      ) : (
        <span className="inline-flex text-[var(--text-3)]" title="Доставлено">
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="sr-only">Доставлено</span>
        </span>
      )
    ) : null;

  return (
    <article
      aria-label={`${m.authorName}, ${fullDateLabel(m.timestamp)}${deleted ? ', удалено' : ''}`}
      className={`group relative flex px-3 sm:px-4 ${continued ? 'pt-1' : 'pt-3'} ${endsGroup ? 'pb-1' : 'pb-0'} ${
        mine ? 'justify-end' : 'justify-start'
      }`}
    >
      <div className={`min-w-0 max-w-[min(672px,88%)] flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
        <div
          data-flash={flash ? 'true' : undefined}
          onClick={() => actions.onToggleActions(m.id)}
          className={`relative rounded-[6px] p-3.5 text-[13px] leading-5 space-y-2 min-w-0 max-w-full transition-shadow ${bubbleTone} ${
            flash ? 'ring-2 ring-[var(--accent)]' : ''
          } ${mentionsMe && !mine ? 'border-l-2 border-l-[var(--amber)]' : ''} ${pending ? 'opacity-80' : ''}`}
        >
          {/* Панель быстрых действий по наведению / клику */}
          {!deleted && !editing && !pending && (
            <div
              className={`absolute -top-3.5 ${mine ? 'left-1.5' : 'right-1.5'} z-10 flex items-center gap-0.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] p-0.5 shadow-[var(--shadow-pop)] transition-opacity ${
                actionsOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              }`}
              onClick={(e) => e.stopPropagation()}
              role="toolbar"
              aria-label="Действия с сообщением"
            >
              {!closed && (
                <ToolButton label="Ответить" onClick={() => actions.onReply(m)}>
                  <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                </ToolButton>
              )}
              <ToolButton label={pinnedNow ? 'Открепить' : 'Закрепить'} onClick={() => actions.onPin(m)}>
                {pinnedNow ? <PinOff className="w-3.5 h-3.5" aria-hidden="true" /> : <Pin className="w-3.5 h-3.5" aria-hidden="true" />}
              </ToolButton>
              {m.text && (
                <ToolButton label="Копировать текст" onClick={() => actions.onCopy(m)}>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                </ToolButton>
              )}
              {canEdit && !closed && (
                <>
                  <ToolButton label="Изменить" onClick={() => actions.onEdit(m)}>
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  </ToolButton>
                  <ToolButton label="Удалить" onClick={() => actions.onDelete(m)} danger>
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </ToolButton>
                </>
              )}
            </div>
          )}

          {/* Заголовок карточки сообщения в стиле Stitch 8_messages */}
          {!continued && !deleted && (
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar message={m} mine={mine} size={32} />
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[13px] font-semibold leading-tight truncate ${
                        mine ? 'text-[var(--accent-text)]' : 'text-[var(--text)]'
                      }`}
                    >
                      {m.authorName}
                    </span>
                    {ai && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[10px] leading-[14px] font-semibold shrink-0">
                        <Terminal className="w-2.5 h-2.5" aria-hidden="true" />
                        ИИ
                      </span>
                    )}
                  </div>
                  {m.authorRole && (
                    <span
                      className={`text-[11px] leading-[14px] font-medium truncate ${
                        mine ? 'text-[var(--accent-text)] opacity-85' : 'text-[var(--text-2)]'
                      }`}
                    >
                      {m.authorRole}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0 pt-0.5">
                {m.pinnedAt && <Pin className="w-3 h-3 text-[var(--accent-text)]" aria-label="Закреплено" />}
                <time
                  dateTime={m.timestamp}
                  title={fullDateLabel(m.timestamp)}
                  className={`font-mono-tech tabular-nums text-[12px] leading-4 ${
                    mine ? 'text-[var(--accent-text)]' : 'text-[var(--text-2)]'
                  }`}
                >
                  {timeLabel(m.timestamp)}
                </time>
                {deliveryStatus}
              </div>
            </div>
          )}

          {deleted ? (
            <p className="italic text-[12px]">Сообщение удалено</p>
          ) : (
            <>
              {m.replyToId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onJumpTo(m.replyToId as string);
                  }}
                  className="block w-full text-left border-l-2 border-[var(--accent)] pl-2.5 py-1 text-[11px] bg-[var(--surface)]/75 rounded-r-[4px] cursor-pointer"
                >
                  <span className="block font-semibold text-[var(--accent-text)] truncate">
                    {m.replyPreview?.authorName ?? 'Сообщение'}
                  </span>
                  <span className="block text-[var(--text-2)] truncate">
                    {m.replyPreview?.deleted ? 'Сообщение удалено' : m.replyPreview?.text ?? 'Открыть сообщение'}
                  </span>
                </button>
              )}

              {editing ? (
                editor
              ) : (
                bodyText && (
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[13px] leading-5">
                    <RichText
                      text={bodyText}
                      mentions={participants}
                      meId={meId}
                      query={searchQuery}
                      onHashtag={actions.onHashtag}
                    />
                  </p>
                )
              )}

              {!editing && (atts.length > 0 || diskAttachments.length > 0) && (
                <div className="space-y-1.5 pt-0.5">
                  {atts.map((a) => (
                    <AttachmentView
                      key={a.refId}
                      att={a}
                      mine={mine}
                      pending={Boolean(pending)}
                      requests={requests}
                      actions={actions}
                    />
                  ))}
                  {diskAttachments.map((item, idx) => (
                    <DiskAttachmentCard key={`${item.name}-${idx}`} item={item} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Нижняя строка метаданных для продолжения группы, правок, отправки и ошибок */}
        {(continued && endsGroup) || m.editedAt || failed || pending ? (
          <div className="mt-1 px-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-3)]">
            {continued && m.pinnedAt && !deleted && (
              <Pin className="w-3 h-3 text-[var(--accent-text)]" aria-label="Закреплено" />
            )}
            {continued && (
              <time dateTime={m.timestamp} title={fullDateLabel(m.timestamp)} className="font-mono-tech tabular-nums">
                {timeLabel(m.timestamp)}
              </time>
            )}
            {m.editedAt && !deleted && <span>изменено</span>}
            {continued && deliveryStatus}
            {pending && !failed && <span>{pending.error ?? 'Отправляется…'}</span>}
            {failed && (
              <span className="inline-flex items-center gap-1.5 text-[var(--rose-text)]">
                <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{pending?.error ?? 'Не отправлено'}</span>
                <button
                  type="button"
                  onClick={() => actions.onRetry(m.clientId as string)}
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" aria-hidden="true" />
                  Повторить
                </button>
                <button
                  type="button"
                  onClick={() => actions.onDiscard(m.clientId as string)}
                  aria-label="Убрать неотправленное сообщение"
                  className="p-0.5 cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            )}
          </div>
        ) : null}
      </div>
    </article>
  );
};
