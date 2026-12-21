import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  ExternalLink,
  Link2,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { ExternalCloudProvider } from '../types/hvac';
import {
  formatFileSizeRu,
  getCloudProviderMeta,
  inferDisplayNameFromUrl,
  isTrustedCloudProvider,
  MAX_UPLOAD_LABEL,
  validateExternalHttpsUrl,
} from '../utils/projectFiles';

export interface CloudLinkDraft {
  url: string;
  name: string;
  provider: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  comment?: string;
}

export interface OversizedFileNotice {
  fileName: string;
  sizeBytes: number;
}

export interface ExternalLinkConfirmTarget {
  url: string;
  name: string;
  hostname: string;
}

/**
 * Безопасное открытие облачной ссылки:
 * - блокирует всё, кроме https://
 * - доверенные облака (Яндекс Диск, Google Диск, Облако Mail, OneDrive) открывает сразу в новой вкладке
 * - сторонние домены открывает только после явного подтверждения пользователя
 */
export function openCloudLinkSafely(
  url: string | undefined,
  _provider: ExternalCloudProvider | undefined,
  name: string,
  onNeedConfirm: (target: ExternalLinkConfirmTarget) => void,
): void {
  if (!url) return;
  const check = validateExternalHttpsUrl(url);
  if (!check.ok) return;
  if (isTrustedCloudProvider(check.provider)) {
    window.open(check.url, '_blank', 'noopener,noreferrer');
    return;
  }
  onNeedConfirm({
    url: check.url,
    name: name || check.hostname,
    hostname: check.hostname,
  });
}

export interface CloudLinkModalProps {
  open: boolean;
  mode?: 'create' | 'revision';
  currentRevision?: number;
  initialUrl?: string;
  initialName?: string;
  initialDeclaredSizeLabel?: string;
  initialAccessNote?: string;
  oversizedNotice?: OversizedFileNotice | null;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (draft: CloudLinkDraft) => void;
}

export const CloudLinkModal: React.FC<CloudLinkModalProps> = ({
  open,
  mode = 'create',
  currentRevision,
  initialUrl = '',
  initialName = '',
  initialDeclaredSizeLabel = '',
  initialAccessNote = '',
  oversizedNotice = null,
  submitLabel,
  onClose,
  onSubmit,
}) => {
  const [url, setUrl] = useState(initialUrl);
  const [name, setName] = useState(initialName);
  const [nameTouched, setNameTouched] = useState(Boolean(initialName));
  const [declaredSizeLabel, setDeclaredSizeLabel] = useState(initialDeclaredSizeLabel);
  const [accessNote, setAccessNote] = useState(initialAccessNote);
  const [comment, setComment] = useState('');
  const [submitAttempted, setSubmitAttempted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUrl(initialUrl);
    const defaultName =
      initialName || (oversizedNotice ? oversizedNotice.fileName : '');
    setName(defaultName);
    setNameTouched(Boolean(defaultName));
    setDeclaredSizeLabel(
      initialDeclaredSizeLabel ||
        (oversizedNotice ? formatFileSizeRu(oversizedNotice.sizeBytes) : ''),
    );
    setAccessNote(initialAccessNote);
    setComment('');
    setSubmitAttempted(false);
  }, [
    open,
    initialUrl,
    initialName,
    initialDeclaredSizeLabel,
    initialAccessNote,
    oversizedNotice,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const validation = useMemo(() => validateExternalHttpsUrl(url), [url]);
  const providerMeta = useMemo(
    () => (validation.ok ? getCloudProviderMeta(validation.provider) : null),
    [validation],
  );

  useEffect(() => {
    if (!open || nameTouched || !validation.ok) return;
    setName(inferDisplayNameFromUrl(validation.url, validation.provider));
  }, [open, nameTouched, validation]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    if (!validation.ok) return;
    const finalName =
      name.trim() || inferDisplayNameFromUrl(validation.url, validation.provider);
    onSubmit({
      url: validation.url,
      name: finalName,
      provider: validation.provider,
      declaredSizeLabel: declaredSizeLabel.trim() || undefined,
      accessNote: accessNote.trim() || undefined,
      comment: comment.trim() || undefined,
    });
  };

  const title =
    mode === 'revision'
      ? `Обновить ссылку (новая ред. ${(currentRevision ?? 1) + 1})`
      : 'Прикрепить файл ссылкой из облака';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] rounded-[var(--radius-lg)] bg-[var(--surface)] border border-[var(--line)] shadow-[var(--shadow-pop)] veza-pop-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--line)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[var(--sky-soft)] text-[var(--sky-text)] flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-semibold text-[var(--text)] truncate">
                {title}
              </h3>
              <p className="text-[11.5px] text-[var(--text-3)]">
                Яндекс Диск, Google Диск, Облако Mail, OneDrive или любая https-ссылка
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--side)] transition-colors"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {oversizedNotice && (
            <div className="flex items-start gap-2.5 p-3 rounded-[var(--radius-md)] bg-[var(--amber-soft)] border border-[var(--amber)]/30 text-[12px] text-[var(--amber-text)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-medium">
                  Файл «{oversizedNotice.fileName}» ({formatFileSizeRu(oversizedNotice.sizeBytes)}) превышает лимит {MAX_UPLOAD_LABEL}
                </div>
                <div className="opacity-90">
                  Загрузите файл в ваше облако и вставьте ссылку ниже — он отобразится как полноценный файл проекта.
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[12px] font-medium text-[var(--text-2)]">
              Ссылка на файл <span className="text-[var(--rose-text)]">*</span>
            </label>
            <div className="relative">
              <Link2
                className="w-3.5 h-3.5 text-[var(--text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://disk.yandex.ru/d/..."
                autoFocus
                className="w-full h-9 pl-8 pr-3 rounded-[var(--radius-md)] bg-[var(--side)] border border-[var(--line)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-colors"
              />
            </div>

            {validation.ok && providerMeta ? (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    providerMeta.trusted
                      ? 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--sky)]/30'
                      : 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber)]/30'
                  }`}
                >
                  {providerMeta.trusted ? (
                    <Check className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                  )}
                  {providerMeta.label}
                  {!providerMeta.trusted && ' · с подтверждением перехода'}
                </span>
                <span className="text-[11px] text-[var(--text-3)] truncate max-w-[200px]">
                  {validation.hostname}
                </span>
              </div>
            ) : (submitAttempted || url.trim().length > 0) && !validation.ok ? (
              <p className="text-[11.5px] text-[var(--rose-text)]">{validation.error}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[12px] font-medium text-[var(--text-2)]">
              Название файла в проекте
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              placeholder="Например: ТЦ_Олимп_ОВиК_BIM_v3.rvt"
              className="w-full h-9 px-3 rounded-[var(--radius-md)] bg-[var(--side)] border border-[var(--line)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--text-2)]">
                Размер <span className="text-[var(--text-3)] font-normal">(необязательно)</span>
              </label>
              <input
                type="text"
                value={declaredSizeLabel}
                onChange={(e) => setDeclaredSizeLabel(e.target.value)}
                placeholder="Например: 145 МБ"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] bg-[var(--side)] border border-[var(--line)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-colors"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--text-2)]">
                Пароль / доступ <span className="text-[var(--text-3)] font-normal">(необязательно)</span>
              </label>
              <div className="relative">
                <Lock
                  className="w-3.5 h-3.5 text-[var(--text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={accessNote}
                  onChange={(e) => setAccessNote(e.target.value)}
                  placeholder="Пароль или «Открыто по ссылке»"
                  className="w-full h-9 pl-8 pr-3 rounded-[var(--radius-md)] bg-[var(--side)] border border-[var(--line)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-colors"
                />
              </div>
            </div>
          </div>

          {mode === 'revision' && (
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--text-2)]">
                Что изменилось в новой ревизии
              </label>
              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Например: актуализированы воздуховоды 2 этажа"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] bg-[var(--side)] border border-[var(--line)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-colors"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-[var(--radius-md)] text-[12.5px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--side)] transition-colors"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={!validation.ok}
              className="h-9 px-4 rounded-[var(--radius-md)] text-[12.5px] font-medium bg-[var(--accent)] text-[var(--accent-on)] hover:brightness-105 disabled:opacity-45 disabled:cursor-not-allowed transition-all inline-flex items-center gap-1.5"
            >
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              {submitLabel ?? (mode === 'revision' ? 'Сохранить ревизию' : 'Прикрепить ссылку')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export interface ExternalLinkConfirmModalProps {
  target: ExternalLinkConfirmTarget | null;
  onClose: () => void;
}

export const ExternalLinkConfirmModal: React.FC<ExternalLinkConfirmModalProps> = ({
  target,
  onClose,
}) => {
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const handleConfirm = () => {
    window.open(target.url, '_blank', 'noopener,noreferrer');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Переход по внешней ссылке"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] rounded-[var(--radius-lg)] bg-[var(--surface)] border border-[var(--line)] shadow-[var(--shadow-pop)] veza-pop-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 p-5">
          <span className="w-9 h-9 rounded-lg bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/30 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-4.5 h-4.5" aria-hidden="true" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <h3 className="text-[14.5px] font-semibold text-[var(--text)]">
              Переход на внешний ресурс
            </h3>
            <p className="text-[12.5px] text-[var(--text-2)] leading-relaxed">
              Файл <span className="font-medium text-[var(--text)]">«{target.name}»</span> размещён на стороннем домене{' '}
              <span className="font-mono text-[12px] text-[var(--text)]">{target.hostname}</span>. Убедитесь, что доверяете источнику.
            </p>
            <div className="p-2 rounded-[var(--radius-sm)] bg-[var(--side)] border border-[var(--line)] text-[11.5px] font-mono text-[var(--text-3)] break-all">
              {target.url}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--line)] bg-[var(--side)]/50">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-[var(--radius-md)] text-[12.5px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--side)] transition-colors"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="h-8 px-3.5 rounded-[var(--radius-md)] text-[12.5px] font-medium bg-[var(--accent)] text-[var(--accent-on)] hover:brightness-105 transition-all inline-flex items-center gap-1.5"
          >
            Перейти
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
