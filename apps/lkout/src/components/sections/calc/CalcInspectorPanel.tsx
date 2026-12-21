import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Columns2,
  GitBranch,
  History,
  RotateCcw,
  ShieldCheck,
  Unlink,
  Wrench,
} from 'lucide-react';
import type {
  CalcField,
  CalcRevisionSnapshot,
  FieldSource,
  SavedCalculation,
} from '../../../types/hvac';
import {
  CALC_STATE_META,
  type CalcFormulaTrace,
  type CalcRuleCheck,
} from '../../../utils/calcCore';
import { formatRelativeTimeRu } from '../../../utils/timeFormat';

interface CalcInspectorPanelProps {
  formulas: CalcFormulaTrace[];
  highlightedFormulaId: string | null;
  ruleChecks: CalcRuleCheck[];
  assumptions: string[];
  fields: CalcField[];
  activeSavedCalc: SavedCalculation | null;
  currentRevision: number;
  canWrite: boolean;
  onSelectFormula: (formulaId: string) => void;
  onApplyRuleFix: (patch: Record<string, number | string>) => void;
  onOpenSourceBeside: (source: FieldSource) => void;
  onMakeFieldManual: (fieldKey: string) => void;
  onDetachFromChain: () => void;
  onRestoreRevision: (snapshot: CalcRevisionSnapshot) => void;
}

export const CalcInspectorPanel: React.FC<CalcInspectorPanelProps> = ({
  formulas,
  highlightedFormulaId,
  ruleChecks,
  assumptions,
  fields,
  activeSavedCalc,
  currentRevision,
  canWrite,
  onSelectFormula,
  onApplyRuleFix,
  onOpenSourceBeside,
  onMakeFieldManual,
  onDetachFromChain,
  onRestoreRevision,
}) => {
  const upstreamFields = fields.filter(
    (f) => f.source.kind !== 'manual' && f.source.kind !== 'estimate',
  );
  const feeds = activeSavedCalc?.feeds ?? [];
  const archivedRevisions = activeSavedCalc?.revisions ?? [];

  return (
    <aside
      aria-label="Инспектор расчёта"
      className="space-y-4"
    >
      {/* 1. Как посчитано */}
      <section className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <BookOpen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Как посчитано</span>
          </h3>
          <span className="text-[11px] text-[var(--text-3)]">Нажмите на результат</span>
        </div>

        {formulas.length === 0 ? (
          <p className="text-xs text-[var(--text-3)]">
            Заполните исходные данные — здесь появятся формулы с подставленными числами.
          </p>
        ) : (
          <div className="space-y-2">
            {formulas.map((f) => {
              const isHighlighted = highlightedFormulaId === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onSelectFormula(f.id)}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                    isHighlighted
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'bg-[var(--side)] border-[var(--line)] hover:border-[var(--line-2)]'
                  }`}
                >
                  <p className="text-xs font-semibold text-[var(--text)]">{f.title}</p>
                  <p className="text-[11px] font-mono-tech text-[var(--text-2)] mt-1">
                    {f.expression}
                  </p>
                  <p className="text-[11px] font-mono-tech text-[var(--text-3)] mt-0.5 break-words">
                    = {f.substituted}
                  </p>
                  <p className="text-xs font-mono-tech font-semibold text-[var(--accent-text)] mt-1">
                    → {f.resultText}
                  </p>
                  {f.note && (
                    <p className="text-[11px] text-[var(--text-3)] mt-1">{f.note}</p>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {assumptions.length > 0 && (
          <div className="pt-2 border-t border-[var(--line)] space-y-1">
            <p className="text-[11px] font-medium text-[var(--text-3)]">Допущения</p>
            {assumptions.map((a, i) => (
              <p key={i} className="text-[11px] text-[var(--text-2)]">
                · {a}
              </p>
            ))}
          </div>
        )}
      </section>

      {/* 2. Правила проекта + исправления */}
      <section className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Правила проекта</span>
          </h3>
          {ruleChecks.some((r) => r.status === 'fail') ? (
            <span className="text-[11px] font-semibold text-[var(--rose-text)]">
              Есть отклонения
            </span>
          ) : (
            <span className="text-[11px] font-medium text-[var(--green-text)]">В норме</span>
          )}
        </div>

        {ruleChecks.length === 0 ? (
          <p className="text-xs text-[var(--text-3)]">
            Проверки появятся после ввода параметров расчёта.
          </p>
        ) : (
          <div className="space-y-2">
            {ruleChecks.map((rc) => (
              <div
                key={rc.id}
                className={`p-2.5 rounded-lg border text-xs space-y-1.5 ${
                  rc.status === 'fail'
                    ? 'bg-[var(--rose-soft)]/50 border-[var(--rose)]/35'
                    : rc.status === 'warn'
                      ? 'bg-[var(--amber-soft)]/55 border-[var(--amber)]/35'
                      : 'bg-[var(--side)] border-[var(--line)]'
                }`}
              >
                <div className="flex items-start gap-2">
                  {rc.status === 'ok' ? (
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-[var(--green)] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertTriangle
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        rc.status === 'fail' ? 'text-[var(--rose)]' : 'text-[var(--amber)]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--text)]">{rc.ruleLabel}</p>
                    <p className="text-[11px] text-[var(--text-2)] mt-0.5">{rc.message}</p>
                  </div>
                </div>
                {canWrite && rc.fixLabel && rc.fixPatch && (
                  <button
                    type="button"
                    onClick={() => onApplyRuleFix(rc.fixPatch!)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md transition-colors cursor-pointer"
                  >
                    <Wrench className="w-3 h-3" aria-hidden="true" />
                    <span>{rc.fixLabel}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Связи: берёт из / отдаёт в */}
      <section className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Связи</span>
          </h3>
          {canWrite && activeSavedCalc && feeds.length > 0 && (
            <button
              type="button"
              onClick={onDetachFromChain}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--text-3)] hover:text-[var(--rose-text)] cursor-pointer"
            >
              <Unlink className="w-3 h-3" aria-hidden="true" />
              <span>Отвязать</span>
            </button>
          )}
        </div>

        <div className="space-y-2 text-xs">
          <div>
            <p className="text-[11px] font-medium text-[var(--text-3)] mb-1">Берёт из</p>
            {upstreamFields.length === 0 ? (
              <p className="text-[11px] text-[var(--text-3)]">
                Нет привязанных источников — все поля заданы вручную.
              </p>
            ) : (
              <div className="space-y-1">
                {upstreamFields.map((f) => (
                  <div
                    key={f.key}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[var(--side)] border border-[var(--line)]"
                  >
                    <span className="truncate text-[11px] text-[var(--text)]">
                      {f.source.label}{' '}
                      <span className="font-mono-tech text-[var(--text-3)]">
                        ({String(f.value ?? '—')} {f.unit ?? ''})
                      </span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenSourceBeside(f.source)}
                        aria-label={`Открыть источник ${f.source.label} рядом`}
                        className="p-1 text-[var(--accent-text)] hover:bg-[var(--accent-soft)] rounded cursor-pointer"
                      >
                        <Columns2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => onMakeFieldManual(f.key)}
                          aria-label={`Отвязать поле ${f.key}`}
                          className="p-1 text-[var(--text-3)] hover:text-[var(--text)] rounded cursor-pointer"
                        >
                          <Unlink className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[var(--line)]">
            <p className="text-[11px] font-medium text-[var(--text-3)] mb-1">Отдаёт в</p>
            {feeds.length === 0 ? (
              <p className="text-[11px] text-[var(--text-3)]">
                Пока никуда не передан. Используйте «Отдать ▾» над расчётом.
              </p>
            ) : (
              <div className="space-y-1">
                {feeds.map((fd, i) => (
                  <div
                    key={`${fd.refId}-${i}`}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[var(--side)] border border-[var(--line)] text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1.5 truncate text-[var(--text)]">
                      <ArrowUpRight className="w-3 h-3 text-[var(--green)] shrink-0" />
                      <span className="truncate">{fd.label}</span>
                    </span>
                    <span className="font-mono-tech text-[10px] text-[var(--text-3)] shrink-0">
                      ред. {fd.revision}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4. История редакций */}
      <section className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <History className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>История редакций</span>
          </h3>
          <span className="font-mono-tech text-[11px] text-[var(--text-3)]">
            ред. {currentRevision}
          </span>
        </div>

        {!activeSavedCalc ? (
          <p className="text-xs text-[var(--text-3)]">
            Черновик ещё не сохранён в проект. Нажмите «Сохранить в проект» (Ctrl+S), чтобы создать
            ред. 1.
          </p>
        ) : (
          <div className="space-y-1.5">
            {/* Active revision */}
            <div className="p-2 rounded-lg bg-[var(--sel)]/60 border border-[var(--line-2)] text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text)] font-mono-tech">
                  ред. {activeSavedCalc.revision ?? 1}
                </span>
                <span className="text-[11px] text-[var(--text-3)]">
                  {formatRelativeTimeRu(activeSavedCalc.updatedAt || activeSavedCalc.createdAt)}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-2)] mt-0.5 truncate">
                {activeSavedCalc.summary}
              </p>
            </div>

            {/* Archived prior revisions */}
            {archivedRevisions.map((snap) => {
              const st = CALC_STATE_META[snap.state];
              return (
                <div
                  key={snap.revision}
                  className="p-2 rounded-lg bg-[var(--side)] border border-[var(--line)] text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="font-mono-tech font-medium text-[var(--text-2)]">
                        ред. {snap.revision}
                      </span>
                      <span className="text-[10px]" style={{ color: st.textColor }}>
                        · {st.label}
                      </span>
                    </span>
                    <span className="text-[10px] text-[var(--text-3)]">
                      {formatRelativeTimeRu(snap.savedAt)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-3)] truncate">{snap.summary}</p>
                  {canWrite && snap.inputs && snap.inputs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onRestoreRevision(snap)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Загрузить в черновик</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
};
