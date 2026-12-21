import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Database,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  parseCalcTableExcelBlock,
  parseFieldInputWithUnits,
  type CalcTableSpec,
} from '../../../utils/calcCore';
import { ModalRoot } from '../../ModalRoot';

interface CalcTableEditorProps {
  spec: CalcTableSpec;
  rows: Record<string, string | number>[];
  sourceLabel?: string | null;
  canWrite: boolean;
  canFillFromProject: boolean;
  defaultOpen?: boolean;
  onChangeRows: (rows: Record<string, string | number>[], sourceLabel?: string | null) => void;
  onFillFromProject: () => void;
}

export const CalcTableEditor: React.FC<CalcTableEditorProps> = ({
  spec,
  rows,
  sourceLabel,
  canWrite,
  canFillFromProject,
  defaultOpen = true,
  onChangeRows,
  onFillFromProject,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [focusedDraft, setFocusedDraft] = useState<{ key: string; text: string } | null>(null);

  const preview = useMemo(() => {
    if (!pasteText.trim()) return { rows: [], skippedLines: 0 };
    return parseCalcTableExcelBlock(pasteText, spec);
  }, [pasteText, spec]);

  const handleCellChange = (
    rowIdx: number,
    colKey: string,
    raw: string,
    inputKind: 'text' | 'number',
    unitFamily: CalcTableSpec['columns'][number]['unitFamily'],
  ) => {
    const next = rows.map((row, idx) => {
      if (idx !== rowIdx) return row;
      if (inputKind === 'number') {
        const parsed = parseFieldInputWithUnits(raw, unitFamily);
        return { ...row, [colKey]: parsed !== null ? parsed : raw };
      }
      return { ...row, [colKey]: raw };
    });
    onChangeRows(next, sourceLabel);
  };

  const handleApplyPaste = (mode: 'replace' | 'append') => {
    if (preview.rows.length === 0) return;
    setFocusedDraft(null);
    const nextRows = mode === 'replace' ? preview.rows : [...rows, ...preview.rows];
    onChangeRows(nextRows, 'вставка Excel');
    setPasteOpen(false);
    setPasteText('');
    setOpen(true);
  };

  return (
    <div className="border border-[var(--line)] rounded-xl bg-[var(--surface)] overflow-hidden">
      {/* Collapsible header */}
      <div className="px-3.5 py-2.5 bg-[var(--side)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
          )}
          <span>{spec.title}</span>
          <span className="font-mono-tech text-[11px] font-normal text-[var(--text-3)]">
            ({rows.length})
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {sourceLabel && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--green-soft)] text-[var(--green-text)] text-[10px] font-medium">
              {sourceLabel}
            </span>
          )}
          {canWrite && canFillFromProject && spec.buildFromProject && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                onFillFromProject();
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md transition-colors cursor-pointer"
            >
              <Database className="w-3 h-3" aria-hidden="true" />
              <span>Из проекта</span>
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] bg-[var(--surface)] border border-[var(--line-2)] hover:bg-[var(--hover)] rounded-md transition-colors cursor-pointer"
            >
              <ClipboardPaste className="w-3 h-3" aria-hidden="true" />
              <span>Вставить из Excel</span>
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                onChangeRows([...rows, spec.createEmptyRow(rows.length)], sourceLabel);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>Строка</span>
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="p-3 space-y-2">
          {rows.length === 0 ? (
            <p className="text-xs text-[var(--text-3)] py-1">{spec.hint}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-[11px] text-[var(--text-3)]">
                    {spec.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`pb-1.5 pr-2 font-medium whitespace-nowrap ${col.widthClass ?? ''}`}
                      >
                        {col.label}
                        {col.unit ? `, ${col.unit}` : ''}
                      </th>
                    ))}
                    {canWrite && <th className="pb-1.5 w-8" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[var(--hover)]/60">
                      {spec.columns.map((col) => {
                        const cellKey = `${rIdx}:${col.key}`;
                        const isNum = col.inputKind === 'number';
                        const isDraftActive = isNum && focusedDraft?.key === cellKey;
                        const cellValue = isDraftActive
                          ? focusedDraft.text
                          : String(row[col.key] ?? '');
                        return (
                          <td key={col.key} className="py-1.5 pr-2">
                            <input
                              type="text"
                              inputMode={isNum ? 'decimal' : undefined}
                              disabled={!canWrite}
                              aria-label={`${col.label}, строка ${rIdx + 1}`}
                              value={cellValue}
                              placeholder={col.placeholder}
                              onFocus={() => {
                                if (isNum) {
                                  setFocusedDraft({
                                    key: cellKey,
                                    text: String(row[col.key] ?? ''),
                                  });
                                }
                              }}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (!isNum) {
                                  handleCellChange(
                                    rIdx,
                                    col.key,
                                    raw,
                                    col.inputKind,
                                    col.unitFamily,
                                  );
                                  return;
                                }
                                setFocusedDraft({ key: cellKey, text: raw });
                                const trimmed = raw.trim();
                                if (trimmed === '') {
                                  handleCellChange(
                                    rIdx,
                                    col.key,
                                    '',
                                    col.inputKind,
                                    col.unitFamily,
                                  );
                                  return;
                                }
                                if (/^[+-]?$/.test(trimmed) || /[.,]$/.test(trimmed)) return;
                                const parsed = parseFieldInputWithUnits(raw, col.unitFamily);
                                if (parsed !== null) {
                                  handleCellChange(
                                    rIdx,
                                    col.key,
                                    raw,
                                    col.inputKind,
                                    col.unitFamily,
                                  );
                                }
                              }}
                              onBlur={() => {
                                if (isDraftActive) {
                                  handleCellChange(
                                    rIdx,
                                    col.key,
                                    focusedDraft.text,
                                    col.inputKind,
                                    col.unitFamily,
                                  );
                                  setFocusedDraft(null);
                                }
                              }}
                              className={`w-full h-8 px-2 text-xs bg-[var(--surface)] border border-[var(--line)] rounded-md text-[var(--text)] focus:outline-none focus:border-[var(--accent)] ${
                                isNum ? 'font-mono-tech' : ''
                              }`}
                            />
                          </td>
                        );
                      })}
                      {canWrite && (
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setFocusedDraft(null);
                              onChangeRows(
                                rows.filter((_, i) => i !== rIdx),
                                sourceLabel,
                              );
                            }}
                            aria-label={`Удалить строку ${rIdx + 1}`}
                            className="p-1 text-[var(--text-3)] hover:text-[var(--rose-text)] rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Excel Block Paste Modal */}
      {pasteOpen && (
        <ModalRoot onClose={() => setPasteOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Вставка таблицы из Excel"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-[var(--surface)] border border-[var(--line-2)] rounded-2xl overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--text)]">
                  Вставка блока из Excel · {spec.title}
                </h3>
                <p className="text-xs text-[var(--text-3)]">
                  Поддерживаются запятые и единицы в ячейках («4,5 тыс м3/ч», «3,4 м»).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                aria-label="Закрыть окно вставки"
                className="p-1.5 rounded-lg text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-2)]">
                  Столбцы: {spec.columns.map((c) => c.label).join(' · ')}
                </span>
                <button
                  type="button"
                  onClick={() => setPasteText(spec.sampleTsv)}
                  className="text-[var(--accent-text)] font-medium hover:underline cursor-pointer"
                >
                  Вставить пример Excel
                </button>
              </div>

              <textarea
                rows={5}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Скопируйте блок ячеек в Excel и нажмите Ctrl+V…"
                aria-label="Данные из Excel"
                className="w-full p-2.5 text-xs font-mono-tech bg-[var(--side)] border border-[var(--line-2)] rounded-lg text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              />

              {preview.rows.length > 0 && (
                <div className="border border-[var(--line)] rounded-lg p-2.5 bg-[var(--side)] space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--green-text)]">
                    Распознано строк: {preview.rows.length}
                  </p>
                  <div className="max-h-32 overflow-y-auto text-[11px] font-mono-tech text-[var(--text-2)] space-y-0.5">
                    {preview.rows.slice(0, 5).map((r, i) => (
                      <div key={i} className="truncate">
                        {spec.columns.map((c) => String(r[c.key] ?? '—')).join(' · ')}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-[var(--line)] bg-[var(--side)] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] rounded-lg cursor-pointer"
              >
                Отмена
              </button>
              {rows.length > 0 && (
                <button
                  type="button"
                  disabled={preview.rows.length === 0}
                  onClick={() => handleApplyPaste('append')}
                  className="px-3 py-1.5 text-xs font-semibold text-[var(--text)] bg-[var(--surface)] border border-[var(--line-2)] hover:bg-[var(--hover)] rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  Добавить ({preview.rows.length})
                </button>
              )}
              <button
                type="button"
                disabled={preview.rows.length === 0}
                onClick={() => handleApplyPaste('replace')}
                className="px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg disabled:opacity-40 cursor-pointer"
              >
                Заменить таблицу ({preview.rows.length})
              </button>
            </div>
          </div>
        </ModalRoot>
      )}
    </div>
  );
};
