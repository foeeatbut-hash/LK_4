import React, { useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  XCircle,
} from 'lucide-react';
import {
  ApiError,
  ROLE_TITLES,
  can,
  createInvite,
  reissueInvite,
  revokeInvite,
} from '../../api';
import type {
  EngineeringSection,
  InviteRecord,
  Organization,
  UserProfile,
  UserRole,
} from '../../types/hvac';
import { formatShortDateRu } from '../../utils/timeFormat';

interface InvitesSectionProps {
  currentUser: UserProfile;
  organizations: Organization[];
  invites: InviteRecord[];
  onRefresh: () => Promise<void>;
  onOpenInviteLink: (token: string) => void;
}

const SECTIONS: EngineeringSection[] = ['ОВиК', 'ДУ', 'Холод', 'КИПиА', 'Менеджер'];
const INPUT_CLASS =
  'w-full h-9 px-3 text-sm bg-[var(--surface)] border border-[var(--line-2)] rounded-lg text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)]';

export const InvitesSection: React.FC<InvitesSectionProps> = ({
  currentUser,
  organizations,
  invites,
  onRefresh,
  onOpenInviteLink,
}) => {
  const canRead = can(currentUser, 'invite:read');

  // Владелец приглашает коллег только в свою организацию и только с ролями проектировщика.
  const allowedRoles: UserRole[] = ['designer_owner', 'designer_member', 'designer_viewer'];

  const [email, setEmail] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [role, setRole] = useState<UserRole>('designer_member');
  const [section, setSection] = useState<EngineeringSection>('ОВиК');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdLink, setCreatedLink] = useState<InviteRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!canRead) {
    return (
      <div className="p-6 bg-[var(--side)] border border-[var(--line)] rounded-xl flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-[var(--text)]">
            Управление приглашениями недоступно
          </h2>
          <p className="text-xs text-[var(--text-2)] leading-relaxed">
            Выдавать личные ссылки может владелец проекта для коллег внутри своей организации.
          </p>
        </div>
      </div>
    );
  }

  const buildInviteUrl = (token: string) =>
    `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(token)}`;

  const handleCopy = (inv: InviteRecord) => {
    const url = buildInviteUrl(inv.token);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedId(inv.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === inv.id ? null : prev)), 2000);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedLink(null);
    setBusy(true);
    try {
      const created = await createInvite({
        email,
        recipientName,
        role,
        orgId: currentUser.orgId,
        section,
        expiresInDays: 14,
      });
      setCreatedLink(created);
      setEmail('');
      setRecipientName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось создать ссылку.');
    } finally {
      setBusy(false);
    }
  };

  const handleReissue = async (inviteId: string) => {
    setError(null);
    setBusy(true);
    try {
      const next = await reissueInvite(inviteId);
      setCreatedLink(next);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось перевыпустить ссылку.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (inviteId: string) => {
    setError(null);
    setBusy(true);
    try {
      await revokeInvite(inviteId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось отозвать ссылку.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-bold text-[var(--text)]">
          Приглашения коллег
        </h2>
        <p className="text-xs text-[var(--text-2)] mt-1">
          Одноразовые ссылки действуют 14 дней. Приглашённый коллега сразу попадает в вашу
          организацию.
        </p>
      </div>

      {/* Create invite form */}
      <form
        onSubmit={handleCreate}
        className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
          <UserPlus className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          <h3>Пригласить коллегу в организацию</h3>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 bg-[var(--rose-soft)] border border-[var(--line-2)] rounded-lg text-xs text-[var(--rose-text)] flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {createdLink && (
          <div
            role="status"
            className="p-3.5 bg-[var(--green-soft)] border border-[var(--line)] rounded-lg space-y-2 text-xs text-[var(--green-text)]"
          >
            <p className="font-semibold">
              Личная ссылка создана для {createdLink.recipientName || createdLink.email} (
              {createdLink.orgName})
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="px-2 py-1 bg-[var(--surface)] border border-[var(--line)] rounded font-mono-tech text-[11px] text-[var(--text)] break-all">
                {buildInviteUrl(createdLink.token)}
              </code>
              <button
                type="button"
                onClick={() => handleCopy(createdLink)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] font-semibold cursor-pointer"
              >
                {copiedId === createdLink.id ? (
                  <Check className="w-3.5 h-3.5 text-[var(--green)]" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{copiedId === createdLink.id ? 'Скопировано' : 'Копировать'}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenInviteLink(createdLink.token)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--accent-on)] font-semibold cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Открыть как приглашённый</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label htmlFor="inv-email" className="block text-xs font-medium text-[var(--text-2)] mb-1">
              Рабочая почта *
            </label>
            <input
              id="inv-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@bureau.ru"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor="inv-name" className="block text-xs font-medium text-[var(--text-2)] mb-1">
              Имя и фамилия
            </label>
            <input
              id="inv-name"
              type="text"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Напр. Ольга Белова"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor="inv-role" className="block text-xs font-medium text-[var(--text-2)] mb-1">
              Роль в кабинете
            </label>
            <select
              id="inv-role"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className={INPUT_CLASS}
            >
              {allowedRoles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_TITLES[r]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="inv-section" className="block text-xs font-medium text-[var(--text-2)] mb-1">
              Раздел
            </label>
            <select
              id="inv-section"
              value={section}
              onChange={(e) => setSection(e.target.value as EngineeringSection)}
              className={INPUT_CLASS}
            >
              {SECTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="w-full h-9 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Создать ссылку (14 дней)</span>
            </button>
          </div>
        </div>

      </form>

      {/* Invites list */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            <span>Выданные приглашения ({invites.length})</span>
          </h3>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--line)] rounded-xl overflow-hidden divide-y divide-[var(--line)]">
          {invites.map((inv) => {
            const statusMeta =
              inv.status === 'active'
                ? { label: 'Активна', dot: 'bg-[var(--green)]', text: 'text-[var(--green-text)]' }
                : inv.status === 'used'
                  ? { label: 'Использована', dot: 'bg-[var(--sky)]', text: 'text-[var(--sky-text)]' }
                  : inv.status === 'expired'
                    ? { label: 'Истекла', dot: 'bg-[var(--amber)]', text: 'text-[var(--amber-text)]' }
                    : { label: 'Отозвана', dot: 'bg-[var(--rose)]', text: 'text-[var(--rose-text)]' };

            return (
              <div
                key={inv.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--hover)] transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--text)]">
                      {inv.recipientName || inv.email}
                    </span>
                    <span className={`inline-flex items-center gap-1.5 font-semibold ${statusMeta.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
                      {statusMeta.label}
                    </span>
                    {inv.reissueRequestedAt && (
                      <span className="text-[11px] font-medium text-[var(--amber-text)]">
                        · запрошена новая ссылка
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-2)]">
                    <span className="font-mono-tech">{inv.email}</span> · {inv.orgName} ·{' '}
                    {ROLE_TITLES[inv.role]}
                  </p>
                  <p className="text-[11px] text-[var(--text-3)]">
                    Выдал(а): {inv.invitedByName} ·{' '}
                    {inv.status === 'used' ? (
                      <>
                        использована{' '}
                        <span className="font-mono-tech">{formatShortDateRu(inv.usedAt ?? inv.expiresAt)}</span>
                      </>
                    ) : inv.status === 'revoked' ? (
                      'отозвана'
                    ) : (
                      <>
                        {inv.status === 'expired' ? 'истекла' : 'действует до'}{' '}
                        <span className="font-mono-tech">{formatShortDateRu(inv.expiresAt)}</span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {inv.status === 'active' && (
                  <button
                    type="button"
                    title="Откроет страницу приглашения; вы выйдете из своей учётной записи"
                    onClick={() => {
                      if (window.confirm('Предпросмотр приглашения завершит ваш текущий вход. Продолжить?')) {
                        onOpenInviteLink(inv.token);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Открыть ссылку</span>
                  </button>
                  )}

                  {inv.status === 'active' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopy(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--side)] border border-[var(--line)] rounded-md cursor-pointer"
                      >
                        {copiedId === inv.id ? (
                          <Check className="w-3.5 h-3.5 text-[var(--green)]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedId === inv.id ? 'Ок' : 'Копия'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevoke(inv.id)}
                        aria-label={`Отозвать ссылку для ${inv.email}`}
                        className="p-1.5 text-[var(--text-3)] hover:text-[var(--rose-text)] rounded-md cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </>
                  ) : inv.status === 'used' ? null : (
                    <button
                      type="button"
                      onClick={() => void handleReissue(inv.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Выдать новую</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Organizations summary */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          <span>Ваша организация</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {organizations
            .filter((org) => org.id === currentUser.orgId)
            .map((org) => (
            <div
              key={org.id}
              className="p-3.5 bg-[var(--surface)] border border-[var(--line)] rounded-xl text-xs space-y-1"
            >
              <p className="font-semibold text-[var(--text)]">{org.name}</p>
              <p className="text-[var(--text-2)]">
                {org.city}
                {org.inn ? ` · ИНН ${org.inn}` : ''}
              </p>
              <p className="text-[11px] text-[var(--text-3)]">
                Менеджер ВЕЗА: {org.assignedManagerName || 'не назначен'}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
