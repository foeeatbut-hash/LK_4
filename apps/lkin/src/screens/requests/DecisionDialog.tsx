import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export interface DecisionDiffItem { field: string; was: string; now: string }
export type DecisionMode = 'corrected' | 'rejected';
export interface DecisionPayload { decision: DecisionMode; variant?: unknown; diff?: DecisionDiffItem[]; reason: string; whatToDo?: string }

export interface DecisionDialogProps {
  open: boolean; mode: DecisionMode; positionLabel: string;
  initialVariant?: unknown; initialDiff?: DecisionDiffItem[]; busy?: boolean;
  onOpenSelection?: () => void; onClose: () => void; onSubmit: (payload: DecisionPayload) => Promise<void> | void;
}

const MAX_REASON = 1000;

export const DecisionDialog: React.FC<DecisionDialogProps> = ({ open, mode, positionLabel, initialVariant, initialDiff, busy = false, onOpenSelection, onClose, onSubmit }) => {
  const [reason, setReason] = useState('');
  const [whatToDo, setWhatToDo] = useState('');
  const [diffField, setDiffField] = useState('');
  const [diffWas, setDiffWas] = useState('');
  const [diffNow, setDiffNow] = useState('');
  const [errors, setErrors] = useState<{ reason?: string; whatToDo?: string; diff?: string }>({});
  const firstRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const dialogRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason(''); setWhatToDo(''); setDiffField(''); setDiffWas(''); setDiffNow(''); setErrors({});
    const t = window.setTimeout(() => firstRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open, mode, positionLabel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); return; }
      // Фокус остаётся внутри окна.
      if (e.key === 'Tab' && dialogRef.current) {
        const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea, a[href]'));
        if (items.length === 0) return;
        const first = items[0]; const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, busy, onClose]);

  if (!open) return null;
  const hasPresetDiff = Array.isArray(initialDiff) && initialDiff.length > 0;
  const title = mode === 'corrected' ? `Исправить позицию ${positionLabel}` : `Отклонить позицию ${positionLabel}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErr: { reason?: string; whatToDo?: string; diff?: string } = {};
    const trimmedReason = reason.trim();
    const trimmedWhat = whatToDo.trim();
    if (!trimmedReason) nextErr.reason = 'Укажите причину: проектировщик её увидит.';
    else if (trimmedReason.length > MAX_REASON) nextErr.reason = `Не длиннее ${MAX_REASON} знаков.`;
    let diff: DecisionDiffItem[] | undefined = hasPresetDiff ? initialDiff : undefined;
    if (mode === 'corrected' && !hasPresetDiff) {
      if (!diffField.trim() || !diffNow.trim()) nextErr.diff = 'Укажите параметр и новое значение.';
      else diff = [{ field: diffField.trim(), was: diffWas.trim() || '—', now: diffNow.trim() }];
    }
    if (mode === 'rejected' && !trimmedWhat) nextErr.whatToDo = 'Напишите, что сделать проектировщику.';
    setErrors(nextErr);
    if (Object.keys(nextErr).length > 0) return;
    await onSubmit({ decision: mode, ...(mode === 'corrected' ? { variant: initialVariant, diff } : {}), reason: trimmedReason, ...(mode === 'rejected' ? { whatToDo: trimmedWhat } : {}) });
  };

  return (
    <div className="fx-backdrop fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <form ref={dialogRef} onSubmit={handleSubmit} role="dialog" aria-modal="true" aria-labelledby="decision-title" className="fx-dialog w-full max-w-lg">
        <div className="fx-dialog-head justify-between">
          <h3 id="decision-title" className="text-[15px] font-semibold">{title}</h3>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Закрыть" className="fx-btn fx-btn-quiet fx-btn-sm !px-1"><X className="w-4 h-4" /></button>
        </div>
        <div className="fx-dialog-body space-y-3">
          {mode === 'corrected' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="fx-label">Что изменено в варианте</span>
                {onOpenSelection && <button type="button" onClick={onOpenSelection} className="text-xs text-[var(--flux-accent-text)] hover:underline">Открыть «Подбор»</button>}
              </div>
              {hasPresetDiff ? (
                <ul className="space-y-1 text-xs">{initialDiff!.map((d, i) => <li key={i}>{d.field}: <span className="line-through opacity-70">{d.was}</span> → <b>{d.now}</b></li>)}</ul>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <input ref={(el) => { if (mode === 'corrected') firstRef.current = el; }} value={diffField} onChange={(e) => setDiffField(e.target.value)} placeholder="Параметр *" aria-label="Параметр" className="fx-input h-7" />
                  <input value={diffWas} onChange={(e) => setDiffWas(e.target.value)} placeholder="Было" aria-label="Было" className="fx-input h-7" />
                  <input value={diffNow} onChange={(e) => setDiffNow(e.target.value)} placeholder="Стало *" aria-label="Стало" className="fx-input h-7" />
                </div>
              )}
              {errors.diff && <p className="fx-error">{errors.diff}</p>}
            </div>
          )}
          <div className="fx-field">
            <label htmlFor="decision-reason" className="fx-label">Причина * <span className="tabular-nums font-normal">({reason.length}/{MAX_REASON})</span></label>
            <textarea id="decision-reason" ref={(el) => { if (mode === 'rejected' || hasPresetDiff) firstRef.current = el; }} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={Boolean(errors.reason)} className="fx-input w-full !h-auto p-2" />
            {errors.reason && <p className="fx-error">{errors.reason}</p>}
          </div>
          {mode === 'rejected' && (
            <div className="fx-field">
              <label htmlFor="decision-what" className="fx-label">Что сделать проектировщику *</label>
              <textarea id="decision-what" rows={2} value={whatToDo} onChange={(e) => setWhatToDo(e.target.value)} aria-invalid={Boolean(errors.whatToDo)} className="fx-input w-full !h-auto p-2" />
              {errors.whatToDo && <p className="fx-error">{errors.whatToDo}</p>}
            </div>
          )}
        </div>
        <div className="fx-dialog-foot">
          <button type="button" onClick={onClose} disabled={busy} className="fx-btn">Отмена</button>
          <button type="submit" disabled={busy} className={`fx-btn ${mode === 'rejected' ? 'fx-btn-danger-fill' : 'fx-btn-primary'}`}>{busy ? 'Сохранение…' : mode === 'corrected' ? 'Сохранить исправление' : 'Отклонить'}</button>
        </div>
      </form>
    </div>
  );
};
