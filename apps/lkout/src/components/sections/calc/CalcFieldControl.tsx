import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Columns2,
  Link2,
  Link2Off,
  Sparkles,
  Unlink,
} from 'lucide-react';
import type { CalcField, FieldSource } from '../../../types/hvac';
import {
  ESTIMATE_SOURCE,
  MANUAL_SOURCE,
  formatSourceLabel,
  parseFieldInputWithUnits,
  type CalcFieldSpec,
  type SourceCandidate,
  type SourceDrift,
} from '../../../utils/calcCore';

interface CalcFieldControlProps {
  spec: CalcFieldSpec;
  field: CalcField;
  canWrite: boolean;
  candidates: SourceCandidate[];
  projectSuggestion: { value: number; source: FieldSource } | null;
  drift?: SourceDrift;
  onChangeValue: (key: string, nextValue: number | string | null, makeManual?: boolean) => void;
  onSelectSource: (key: string, candidate: SourceCandidate) => void;
  onMakeManual: (key: string) => void;
  onToggleEstimate: (key: string) => void;
  onAcceptDrift: (drift: SourceDrift) => void;
  onOpenSourceBeside: (source: FieldSource) => void;
}

const INPUT_BASE =
  'w-full h-9 px-3 text-sm bg-[var(--surface)] border rounded-lg text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] transition-colors';

function formatDisplayNumeric(val: number | string | null): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    return String(val).replace('.', ',');
  }
  return String(val);
}

export const CalcFieldControl: React.FC<CalcFieldControlProps> = ({
  spec,
  field,
  canWrite,
  candidates,
  projectSuggestion,
  drift,
  onChangeValue,
  onSelectSource,
  onMakeManual,
  onToggleEstimate,
  onAcceptDrift,
  onOpenSourceBeside,
}) => {
  const [textVal, setTextVal] = useState<string>(() => formatDisplayNumeric(field.value));
  const [parseError, setParseError] = useState<string | null>(null);
  const [convertedHint, setConvertedHint] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTextVal(formatDisplayNumeric(field.value));
    setParseError(null);
  }, [field.value]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const isManual = field.source.kind === 'manual';
  const isEstimate = field.source.kind === 'estimate' || Boolean(field.estimated);
  const isLinked = !isManual && !isEstimate;

  const commitNumericInput = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setParseError(null);
      onChangeValue(spec.key, null, true);
      return;
    }
    const parsed = parseFieldInputWithUnits(trimmed, spec.unitFamily);
    if (parsed === null) {
      setParseError('Не удалось распознать число (пример: 4,5 тыс м3/ч)');
      return;
    }
    setParseError(null);
    if (/[а-яa-z]/i.test(trimmed)) {
      setConvertedHint(`Распознано: ${parsed.toLocaleString('ru-RU')} ${spec.unit ?? ''}`);
      window.setTimeout(() => setConvertedHint(null), 2600);
    }
    setTextVal(formatDisplayNumeric(parsed));
    onChangeValue(spec.key, parsed, true);
  };

  const inputId = `calc-field-${spec.key}`;

  return (
    <div className="space-y-1">
      {/* Label row + Source badge menu */}
      <div className="flex items-center justify-between gap-2 min-h-[20px]">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-[var(--text-2)] truncate"
        >
          {spec.label}
          {spec.unit ? (
            <span className={spec.inputKind === 'number' ? 'sr-only' : 'text-[var(--text-3)] font-normal'}>
              , {spec.unit}
            </span>
          ) : null}
        </label>

        {spec.inputKind === 'number' && (
          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              disabled={!canWrite && isManual}
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Источник поля ${spec.label}: ${formatSourceLabel(field.source)}`}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                drift
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/40'
                  : isEstimate
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : isLinked
                      ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                      : 'text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
              }`}
            >
              {isLinked ? (
                <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : isEstimate ? (
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <Link2Off className="w-3 h-3 shrink-0 opacity-60" aria-hidden="true" />
              )}
              <span className="max-w-[155px] truncate">
                {isManual ? 'источник' : formatSourceLabel(field.source)}
              </span>
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label={`Меню источника: ${spec.label}`}
                className="absolute right-0 top-[calc(100%+4px)] w-72 bg-[var(--surface)] border border-[var(--line-2)] rounded-xl p-1.5 z-40 space-y-1"
                style={{ boxShadow: 'var(--shadow-pop)' }}
              >
                <div className="px-2 py-1 border-b border-[var(--line)]">
                  <p className="text-[11px] font-semibold text-[var(--text)]">
                    Источник · {spec.label}
                  </p>
                  <p className="text-[10px] text-[var(--text-3)]">
                    Текущий: {formatSourceLabel(field.source)}
                  </p>
                </div>

                {isLinked && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSourceBeside(field.source);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Открыть источник рядом</span>
                  </button>
                )}

                {canWrite && !isManual && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onMakeManual(spec.key);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                    <span>Сделать ручным (значение останется)</span>
                  </button>
                )}

                {canWrite && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleEstimate(spec.key);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>
                        {isEstimate ? 'Снять отметку «оценочно»' : 'Пометить оценочно (±10 %)'}
                      </span>
                    </span>
                    {isEstimate && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                  </button>
                )}

                {canWrite && (
                  <div className="pt-1 mt-1 border-t border-[var(--line)]">
                    <p className="px-2 py-1 text-[10px] font-semibold text-[var(--text-3)] uppercase tracking-wide">
                      Сменить источник ({spec.unit || 'подходящие'})
                    </p>
                    {candidates.length === 0 ? (
                      <p className="px-2 py-1.5 text-[11px] text-[var(--text-3)]">
                        Нет подходящих источников в проекте для «{spec.unit || spec.label}».
                      </p>
                    ) : (
                      <div className="max-h-44 overflow-y-auto space-y-0.5">
                        {candidates.map((cand) => {
                          const isCurrent =
                            field.source.kind === cand.source.kind &&
                            field.source.refId === cand.source.refId;
                          return (
                            <button
                              key={cand.id}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuOpen(false);
                                onSelectSource(spec.key, cand);
                              }}
                              className={`w-full px-2 py-1.5 rounded-lg text-left text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                                isCurrent
                                  ? 'bg-[var(--sel)] text-[var(--text)] font-semibold'
                                  : 'text-[var(--text)] hover:bg-[var(--hover)]'
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="block truncate">{cand.label}</span>
                                <span className="block text-[10px] text-[var(--text-3)] truncate">
                                  {cand.detail}
                                </span>
                              </span>
                              <span className="font-mono-tech text-[11px] text-[var(--accent-text)] shrink-0">
                                {cand.value.toLocaleString('ru-RU')}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Control */}
      {spec.inputKind === 'select' ? (
        <select
          id={inputId}
          disabled={!canWrite}
          value={String(field.value ?? spec.defaultValue)}
          onChange={(e) => onChangeValue(spec.key, e.target.value, false)}
          className={`${INPUT_BASE} border-[var(--line-2)]`}
        >
          {(spec.options ?? []).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      ) : (
        <div className="relative">
          <input
            id={inputId}
            type="text"
            inputMode={spec.inputKind === 'number' ? 'decimal' : 'text'}
            disabled={!canWrite}
            value={textVal}
            placeholder={spec.placeholder}
            onChange={(e) => {
              const raw = e.target.value;
              setTextVal(raw);
              if (spec.inputKind === 'number') {
                // Live update for clean numeric strings while allowing shorthand like "4,5 тыс м3/ч" on blur/Enter
                const simple = raw.trim().replace(/\s+/g, '').replace(',', '.');
                if (/^-?\d+(\.\d+)?$/.test(simple)) {
                  const n = Number(simple);
                  if (Number.isFinite(n)) {
                    setParseError(null);
                    onChangeValue(spec.key, n, true);
                  }
                }
              } else {
                onChangeValue(spec.key, raw, true);
              }
            }}
            onBlur={() => {
              if (spec.inputKind === 'number') {
                commitNumericInput(textVal);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && spec.inputKind === 'number') {
                e.preventDefault();
                commitNumericInput(textVal);
              }
            }}
            className={`${INPUT_BASE} ${
              spec.inputKind === 'number' ? 'font-mono-tech pr-14' : ''
            } ${
              parseError
                ? 'border-[var(--rose)]'
                : drift
                  ? 'border-[var(--amber)]'
                  : 'border-[var(--line-2)]'
            }`}
          />
          {spec.unit && spec.inputKind === 'number' && (
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono-tech text-[var(--text-3)]">
              {spec.unit}
            </span>
          )}
        </div>
      )}

      {/* Parse feedback / validation */}
      {parseError && (
        <p className="text-[11px] text-[var(--rose-text)]">{parseError}</p>
      )}
      {convertedHint && !parseError && (
        <p className="text-[11px] text-[var(--green-text)]">{convertedHint}</p>
      )}

      {/* Project suggestion when field is manual and project has a matching value (§2.2) */}
      {canWrite &&
        isManual &&
        !drift &&
        projectSuggestion &&
        projectSuggestion.value !== field.value && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-3)]">
            <span className="truncate">
              В проекте ({projectSuggestion.source.label}):{' '}
              <strong className="font-mono-tech text-[var(--text-2)]">
                {projectSuggestion.value.toLocaleString('ru-RU')} {spec.unit ?? ''}
              </strong>
            </span>
            <button
              type="button"
              onClick={() =>
                onSelectSource(spec.key, {
                  id: `suggest:${spec.key}`,
                  label: projectSuggestion.source.label,
                  detail: '',
                  value: projectSuggestion.value,
                  unit: spec.unit ?? '',
                  source: projectSuggestion.source,
                })
              }
              className="text-[var(--accent-text)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Подставить
            </button>
          </div>
        )}

      {/* Source drift inline bar (§2.3: старое → новое + кнопка «Принять») */}
      {drift && (
        <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-[var(--amber-soft)] text-[11px] text-[var(--amber-text)]">
          <span className="inline-flex items-center gap-1 min-w-0 truncate">
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate font-mono-tech">
              {drift.fromValue.toLocaleString('ru-RU')} → {drift.toValue.toLocaleString('ru-RU')}{' '}
              {drift.unit}
            </span>
            <span className="truncate opacity-80">({drift.source.label})</span>
          </span>
          {canWrite && (
            <button
              type="button"
              onClick={() => onAcceptDrift(drift)}
              className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] font-semibold hover:bg-[var(--hover)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Принять
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export { MANUAL_SOURCE, ESTIMATE_SOURCE };
