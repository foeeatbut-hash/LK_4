import React, { useMemo, useState } from 'react';
import { useWorkspaceDirty } from '../cabinet/workspace/WorkspacePaneContext';
import { stableSerialize } from '../../utils/dirtyCompare';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { FieldValue, HvacSystem, HvacSystemKind, Room } from '../../types/hvac';
import {
  acceptManualOverride,
  applyManualOverrideToFieldValue,
  parseExcelRooms,
  parseExcelSystems,
  revertFieldOverride,
  SAMPLE_EXCEL_ROOMS_TSV,
  SAMPLE_EXCEL_SYSTEMS_TSV,
  SYSTEM_KIND_LABELS,
} from '../../utils/projectData';
import { ModalRoot } from '../ModalRoot';

/* ──────────────────────────────────────────────────────────────────────────
 * Shared Excel Paste Modal (TSV / CSV clipboard import with live preview)
 * ────────────────────────────────────────────────────────────────────────── */

interface ExcelPasteModalProps {
  open: boolean;
  mode: 'rooms' | 'systems';
  projectId: string;
  onClose: () => void;
  onImportRooms?: (rooms: Room[]) => void;
  onImportSystems?: (systems: HvacSystem[]) => void;
}

const ExcelPasteModal: React.FC<ExcelPasteModalProps> = ({
  open,
  mode,
  projectId,
  onClose,
  onImportRooms,
  onImportSystems,
}) => {
  const [rawText, setRawText] = useState('');

  const preview = useMemo(() => {
    if (!rawText.trim()) return { count: 0, rooms: [] as Room[], systems: [] as HvacSystem[], skipped: 0 };
    if (mode === 'rooms') {
      const res = parseExcelRooms(rawText, projectId, 'вставка Excel');
      return { count: res.rooms.length, rooms: res.rooms, systems: [] as HvacSystem[], skipped: res.skippedLines };
    }
    const res = parseExcelSystems(rawText, projectId, 'вставка Excel');
    return { count: res.systems.length, rooms: [] as Room[], systems: res.systems, skipped: res.skippedLines };
  }, [rawText, mode, projectId]);

  if (!open) return null;

  const handleConfirm = () => {
    if (mode === 'rooms' && preview.rooms.length > 0 && onImportRooms) {
      onImportRooms(preview.rooms);
      setRawText('');
      onClose();
    } else if (mode === 'systems' && preview.systems.length > 0 && onImportSystems) {
      onImportSystems(preview.systems);
      setRawText('');
      onClose();
    }
  };

  return (
    <ModalRoot onClose={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'rooms' ? 'Вставка помещений из Excel' : 'Вставка систем из Excel'}
        className="w-full max-w-2xl bg-[var(--surface)] border border-[var(--line-2)] rounded-xl overflow-hidden flex flex-col max-h-[85vh]"
        style={{ boxShadow: 'var(--shadow-pop)' }}
      >
        <div className="px-4 py-3 bg-[var(--side)] border-b border-[var(--line)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--text)]">
              {mode === 'rooms' ? 'Вставка помещений из Excel' : 'Вставка систем из Excel'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно вставки"
            className="p-1 rounded hover:bg-[var(--hover)] text-[var(--text-3)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="text-[var(--text-2)]">
              {mode === 'rooms'
                ? 'Колонки: № · Название · Тип · Этаж · F (м²) · h (м) · Люди · Системы'
                : 'Колонки: Обозначение · Тип · Помещения · Место · L (м³/ч) · Pсв (Па) · Qнагр · Qохл'}
            </p>
            <button
              type="button"
              onClick={() =>
                setRawText(mode === 'rooms' ? SAMPLE_EXCEL_ROOMS_TSV : SAMPLE_EXCEL_SYSTEMS_TSV)
              }
              className="text-[var(--accent-text)] font-medium hover:underline cursor-pointer"
            >
              Вставить пример из Excel
            </button>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={6}
            autoFocus
            placeholder="Скопируйте блок ячеек в Excel и нажмите Ctrl+V сюда (поддерживаются Tab, «;» и формат «4,5 тыс»)…"
            className="w-full p-3 text-xs font-mono-tech bg-[var(--side)] text-[var(--text)] border border-[var(--line-2)] rounded-lg focus:outline-none focus:border-[var(--accent)]"
          />

          {preview.count > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--accent-text)]">
                Распознано строк: {preview.count} (источник: «вставка Excel»)
              </p>
              <div className="max-h-40 overflow-auto border border-[var(--line)] rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[var(--side)] text-[var(--text-3)] border-b border-[var(--line)]">
                    {mode === 'rooms' ? (
                      <tr>
                        <th className="px-2.5 py-1.5 font-medium">№</th>
                        <th className="px-2.5 py-1.5 font-medium">Название</th>
                        <th className="px-2.5 py-1.5 font-medium">Тип</th>
                        <th className="px-2.5 py-1.5 font-medium">F / h</th>
                        <th className="px-2.5 py-1.5 font-medium">Системы</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-2.5 py-1.5 font-medium">Марка</th>
                        <th className="px-2.5 py-1.5 font-medium">Тип</th>
                        <th className="px-2.5 py-1.5 font-medium">L, м³/ч</th>
                        <th className="px-2.5 py-1.5 font-medium">Pсв, Па</th>
                        <th className="px-2.5 py-1.5 font-medium">Место</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {mode === 'rooms'
                      ? preview.rooms.map((r) => (
                          <tr key={r.id}>
                            <td className="px-2.5 py-1.5 font-mono-tech">{r.no}</td>
                            <td className="px-2.5 py-1.5">{r.name}</td>
                            <td className="px-2.5 py-1.5 text-[var(--text-2)]">{r.type}</td>
                            <td className="px-2.5 py-1.5 font-mono-tech">
                              {r.areaM2} м² · {r.heightM} м
                            </td>
                            <td className="px-2.5 py-1.5 font-mono-tech">
                              {r.systems.join(', ')}
                            </td>
                          </tr>
                        ))
                      : preview.systems.map((s) => (
                          <tr key={s.id}>
                            <td className="px-2.5 py-1.5 font-mono-tech font-semibold">{s.tag}</td>
                            <td className="px-2.5 py-1.5 text-[var(--text-2)]">
                              {SYSTEM_KIND_LABELS[s.kind]}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono-tech">
                              {s.airflowM3h?.value ?? '—'}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono-tech">
                              {s.pressurePa?.value ?? '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-2)]">
                              {s.place ?? '—'}
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-[var(--side)] border-t border-[var(--line)] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={preview.count === 0}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md disabled:opacity-45 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Импортировать ({preview.count})</span>
          </button>
        </div>
      </div>
    </ModalRoot>
  );
};

/* ──────────────────────────────────────────────────────────────────────────
 * Shared Rooms Table (Помещения — общая таблица проекта §2.1)
 * ────────────────────────────────────────────────────────────────────────── */

interface ProjectRoomsTableProps {
  projectId: string;
  rooms: Room[];
  canEdit: boolean;
  onSaveRooms: (nextRooms: Room[], reason: string) => void;
}

export const ProjectRoomsTable: React.FC<ProjectRoomsTableProps> = ({
  projectId,
  rooms,
  canEdit,
  onSaveRooms,
}) => {
  const [draftRooms, setDraftRooms] = useState<Room[]>(rooms);
  const [pasteOpen, setPasteOpen] = useState(false);

  const dirty = React.useMemo(
    () => stableSerialize(draftRooms) !== stableSerialize(rooms),
    [draftRooms, rooms],
  );
  const dirtyRef = React.useRef(dirty);
  dirtyRef.current = dirty;
  const lastProjectIdRef = React.useRef(projectId);

  React.useEffect(() => {
    const projectChanged = projectId !== lastProjectIdRef.current;
    if (!projectChanged && dirtyRef.current) return;
    lastProjectIdRef.current = projectId;
    setDraftRooms(rooms);
  }, [projectId, rooms]);

  useWorkspaceDirty(Boolean(canEdit && dirty), {
    key: 'rooms',
    label: 'Таблица помещений проекта',
    save: () => {
      onSaveRooms(draftRooms, `Обновлена таблица помещений (${draftRooms.length})`);
      return true;
    },
  });

  const updateRoom = (id: string, patch: Partial<Room>) => {
    setDraftRooms((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleAddRow = () => {
    const nextNo = String(101 + draftRooms.length);
    const created: Room = {
      id: `room-new-${Date.now()}`,
      projectId,
      no: nextNo,
      name: 'Новое помещение',
      type: 'Офис',
      floor: '1',
      areaM2: 36,
      heightM: 3.0,
      people: 4,
      systems: ['П1'],
    };
    setDraftRooms((prev) => [...prev, created]);
    
  };

  const handleDeleteRow = (id: string) => {
    setDraftRooms((prev) => prev.filter((r) => r.id !== id));
    
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[var(--text)]">
            Экспликация помещений ({draftRooms.length})
          </h4>
          <p className="text-xs text-[var(--text-2)]">
            Общая таблица проекта — расчёты воздухообмена и теплопотерь ссылаются на неё напрямую
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Вставить из Excel</span>
            </button>
            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Помещение</span>
            </button>
            {dirty && (
              <button
                type="button"
                onClick={() =>
                  onSaveRooms(
                    draftRooms,
                    `Обновлена таблица помещений (${draftRooms.length} шт.)`,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Сохранить таблицу</span>
              </button>
            )}
          </div>
        )}
      </div>

      {draftRooms.length === 0 ? (
        <div className="p-6 rounded-lg border border-dashed border-[var(--line-2)] bg-[var(--side)]/50 text-center space-y-2">
          <p className="text-xs text-[var(--text-2)]">
            В этом проекте ещё нет помещений. Добавьте строку или вставьте экспликацию из Excel.
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Вставить из Excel</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto border border-[var(--line)] rounded-lg">
          <table className="w-full text-xs text-left min-w-[680px]">
            <thead className="bg-[var(--side)] text-[var(--text-3)] border-b border-[var(--line)]">
              <tr>
                <th className="px-2.5 py-2 font-medium w-16">№</th>
                <th className="px-2.5 py-2 font-medium">Название</th>
                <th className="px-2.5 py-2 font-medium w-32">Тип</th>
                <th className="px-2.5 py-2 font-medium w-16">Эт.</th>
                <th className="px-2.5 py-2 font-medium w-20">F, м²</th>
                <th className="px-2.5 py-2 font-medium w-20">h, м</th>
                <th className="px-2.5 py-2 font-medium w-20">Люди</th>
                <th className="px-2.5 py-2 font-medium w-32">Системы</th>
                {canEdit && <th className="px-2 py-2 w-9" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)] bg-[var(--surface)]">
              {draftRooms.map((room) => (
                <tr key={room.id} className="hover:bg-[var(--hover)]/40">
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={room.no}
                      aria-label={`Номер помещения ${room.name}`}
                      onChange={(e) => updateRoom(room.id, { no: e.target.value })}
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={room.name}
                      aria-label={`Название помещения ${room.no}`}
                      onChange={(e) => updateRoom(room.id, { name: e.target.value })}
                      className="w-full h-7 px-1.5 bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)] font-medium"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={room.type}
                      aria-label={`Тип помещения ${room.no}`}
                      onChange={(e) => updateRoom(room.id, { type: e.target.value })}
                      className="w-full h-7 px-1.5 bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text-2)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={room.floor}
                      aria-label={`Этаж помещения ${room.no}`}
                      onChange={(e) => updateRoom(room.id, { floor: e.target.value })}
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BufferedNumericInput
                      disabled={!canEdit}
                      value={room.areaM2}
                      ariaLabel={`Площадь помещения ${room.no}`}
                      onCommit={(next) => updateRoom(room.id, { areaM2: next ?? 0 })}
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BufferedNumericInput
                      disabled={!canEdit}
                      value={room.heightM}
                      ariaLabel={`Высота помещения ${room.no}`}
                      onCommit={(next) => updateRoom(room.id, { heightM: next ?? 0 })}
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BufferedNumericInput
                      disabled={!canEdit}
                      value={room.people}
                      allowEmpty
                      ariaLabel={`Количество людей в помещении ${room.no}`}
                      onCommit={(next) => updateRoom(room.id, { people: next })}
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={room.systems.join(', ')}
                      aria-label={`Системы помещения ${room.no}`}
                      onChange={(e) =>
                        updateRoom(room.id, {
                          systems: e.target.value
                            .split(/[,;]+/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full h-7 px-1.5 font-mono-tech bg-transparent border border-transparent focus:border-[var(--accent)] focus:bg-[var(--surface)] rounded text-[var(--text)]"
                    />
                  </td>
                  {canEdit && (
                    <td className="px-1.5 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(room.id)}
                        aria-label={`Удалить помещение ${room.no}`}
                        className="p-1 text-[var(--text-3)] hover:text-[var(--rose)] rounded cursor-pointer"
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

      <ExcelPasteModal
        open={pasteOpen}
        mode="rooms"
        projectId={projectId}
        onClose={() => setPasteOpen(false)}
        onImportRooms={(imported) => {
          const merged = [...draftRooms, ...imported];
          setDraftRooms(merged);
          onSaveRooms(merged, `Импортировано из Excel: ${imported.length} пом.`);
        }}
      />
    </div>
  );
};

/* ──────────────────────────────────────────────────────────────────────────
 * Shared Systems Table (Системы — одна правда + источники + расхождение §2.1)
 * ────────────────────────────────────────────────────────────────────────── */

interface SystemMetricCellProps {
  label: string;
  systemTag: string;
  field: FieldValue | undefined;
  unit: string;
  canEdit: boolean;
  compactWidth?: boolean;
  onChangeValue: (nextVal: number | undefined) => void;
  onRevert: () => void;
  onAccept: () => void;
}

const SystemMetricCell: React.FC<SystemMetricCellProps> = ({
  label,
  systemTag,
  field,
  unit,
  canEdit,
  compactWidth = false,
  onChangeValue,
  onRevert,
  onAccept,
}) => {
  const isDiverged = Boolean(field?.divergedFrom);
  const sourceLabel = field?.source.label;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <BufferedNumericInput
          disabled={!canEdit}
          value={field?.value}
          placeholder="—"
          allowEmpty
          ariaLabel={`${label} системы ${systemTag}`}
          onCommit={onChangeValue}
          className={`${compactWidth ? 'w-16' : 'w-20'} h-7 px-1.5 font-mono-tech text-xs rounded border focus:outline-none focus:border-[var(--accent)] ${
            isDiverged
              ? 'bg-[var(--amber-soft)] border-[var(--amber)] text-[var(--text)] font-semibold'
              : 'bg-[var(--surface)] border-[var(--line)] text-[var(--text)]'
          }`}
        />
        <span className="text-[11px] text-[var(--text-3)] whitespace-nowrap">{unit}</span>
      </div>

      {isDiverged && field?.divergedFrom ? (
        <div className="text-[10px] leading-snug text-[var(--amber-text)] space-y-1">
          <div className="flex items-start gap-1">
            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              изменено вручную · расходится с {field.divergedFrom.source.label} (
              {field.divergedFrom.value.toLocaleString('ru-RU')})
            </span>
          </div>
          {canEdit && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onRevert}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] hover:bg-[var(--hover)] font-medium cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                <span>Вернуть</span>
              </button>
              <button
                type="button"
                onClick={onAccept}
                className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                Оставить
              </button>
            </div>
          )}
        </div>
      ) : sourceLabel ? (
        <p className="text-[10px] text-[var(--text-3)] truncate max-w-[150px]" title={sourceLabel}>
          {sourceLabel}
        </p>
      ) : null}
    </div>
  );
};

interface ProjectSystemsTableProps {
  projectId: string;
  systems: HvacSystem[];
  canEdit: boolean;
  onSaveSystems: (nextSystems: HvacSystem[], reason: string) => void;
}

export const ProjectSystemsTable: React.FC<ProjectSystemsTableProps> = ({
  projectId,
  systems,
  canEdit,
  onSaveSystems,
}) => {
  const [draftSystems, setDraftSystems] = useState<HvacSystem[]>(systems);
  const [pasteOpen, setPasteOpen] = useState(false);

  const dirty = React.useMemo(
    () => stableSerialize(draftSystems) !== stableSerialize(systems),
    [draftSystems, systems],
  );
  const dirtyRef = React.useRef(dirty);
  dirtyRef.current = dirty;
  const lastProjectIdRef = React.useRef(projectId);

  React.useEffect(() => {
    const projectChanged = projectId !== lastProjectIdRef.current;
    if (!projectChanged && dirtyRef.current) return;
    lastProjectIdRef.current = projectId;
    setDraftSystems(systems);
  }, [projectId, systems]);

  useWorkspaceDirty(Boolean(canEdit && dirty), {
    key: 'systems',
    label: 'Таблица систем проекта',
    save: () => {
      onSaveSystems(draftSystems, `Обновлена таблица систем (${draftSystems.length})`);
      return true;
    },
  });

  const updateSystem = (id: string, updater: (sys: HvacSystem) => HvacSystem) => {
    setDraftSystems((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  };

  const handleFieldNumberChange = (
    sysId: string,
    key: 'airflowM3h' | 'pressurePa' | 'heatKw' | 'coolKw',
    unit: string,
    nextVal: number | undefined,
  ) => {
    updateSystem(sysId, (s) => {
      if (nextVal === undefined) {
        return { ...s, [key]: undefined };
      }
      return {
        ...s,
        [key]: applyManualOverrideToFieldValue(s[key], nextVal, unit),
      };
    });
  };

  const handleAddSystem = () => {
    const idx = draftSystems.length + 1;
    const created: HvacSystem = {
      id: `sys-new-${Date.now()}`,
      projectId,
      tag: `П${idx}`,
      kind: 'supply',
      rooms: [],
      place: 'Венткамера',
    };
    setDraftSystems((prev) => [...prev, created]);
    
  };

  const divergedCount = useMemo(
    () =>
      draftSystems.reduce((acc, s) => {
        const fields = [s.airflowM3h, s.pressurePa, s.heatKw, s.coolKw];
        return acc + fields.filter((f) => Boolean(f?.divergedFrom)).length;
      }, 0),
    [draftSystems],
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[var(--text)] flex items-center gap-2">
            <span>Системы проекта ({draftSystems.length})</span>
            {divergedCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--amber-text)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" aria-hidden="true" />
                расхождений с расчётом: {divergedCount}
              </span>
            )}
          </h4>
          <p className="text-xs text-[var(--text-2)]">
            Один параметр — одна правда: у каждого числа указан источник, а ручная правка расчётного поля помечается расхождением
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Вставить из Excel</span>
            </button>
            <button
              type="button"
              onClick={handleAddSystem}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Система</span>
            </button>
            {dirty && (
              <button
                type="button"
                onClick={() =>
                  onSaveSystems(
                    draftSystems,
                    `Обновлена таблица систем (${draftSystems.length} шт.)`,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Сохранить системы</span>
              </button>
            )}
          </div>
        )}
      </div>

      {draftSystems.length === 0 ? (
        <div className="p-6 rounded-lg border border-dashed border-[var(--line-2)] bg-[var(--side)]/50 text-center space-y-2">
          <p className="text-xs text-[var(--text-2)]">
            Системы ещё не заведены. Добавьте вручную или вставьте таблицу из Excel / ХОВС.
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Вставить из Excel</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto border border-[var(--line)] rounded-lg">
          <table className="w-full text-xs text-left min-w-[820px]">
            <thead className="bg-[var(--side)] text-[var(--text-3)] border-b border-[var(--line)]">
              <tr>
                <th className="px-2 py-2 font-medium w-20">Марка</th>
                <th className="px-2 py-2 font-medium w-44">Тип системы</th>
                <th className="px-2 py-2 font-medium min-w-[165px]">Помещения / место</th>
                <th className="px-2 py-2 font-medium">L, м³/ч</th>
                <th className="px-2 py-2 font-medium">Pсв, Па</th>
                <th className="px-2 py-2 font-medium">Qнагр</th>
                <th className="px-2 py-2 font-medium">Qохл</th>
                {canEdit && <th className="px-1.5 py-2 w-8" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)] bg-[var(--surface)] align-top">
              {draftSystems.map((sys) => (
                <tr key={sys.id} className="hover:bg-[var(--hover)]/35">
                  <td className="px-2 py-2">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={sys.tag}
                      aria-label={`Обозначение системы ${sys.tag}`}
                      onChange={(e) =>
                        updateSystem(sys.id, (s) => ({ ...s, tag: e.target.value }))
                      }
                      className="w-16 h-7 px-1.5 font-mono-tech font-semibold bg-[var(--side)] border border-[var(--line)] focus:border-[var(--accent)] rounded text-[var(--text)]"
                    />
                  </td>
                  <td className="px-2.5 py-2">
                    <select
                      disabled={!canEdit}
                      value={sys.kind}
                      aria-label={`Тип системы ${sys.tag}`}
                      onChange={(e) =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          kind: e.target.value as HvacSystemKind,
                        }))
                      }
                      className="w-full h-7 px-1.5 text-xs bg-[var(--surface)] border border-[var(--line)] rounded text-[var(--text)]"
                    >
                      {(Object.keys(SYSTEM_KIND_LABELS) as HvacSystemKind[]).map((k) => (
                        <option key={k} value={k}>
                          {SYSTEM_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2.5 py-2 space-y-1">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={sys.rooms.join(', ')}
                      placeholder="Помещения…"
                      aria-label={`Помещения системы ${sys.tag}`}
                      onChange={(e) =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          rooms: e.target.value
                            .split(/[,;]+/)
                            .map((x) => x.trim())
                            .filter(Boolean),
                        }))
                      }
                      className="w-full h-7 px-2 font-mono-tech text-xs bg-[var(--surface)] border border-[var(--line)] rounded text-[var(--text)]"
                    />
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={sys.place ?? ''}
                      placeholder="Место установки…"
                      aria-label={`Место установки системы ${sys.tag}`}
                      onChange={(e) =>
                        updateSystem(sys.id, (s) => ({ ...s, place: e.target.value }))
                      }
                      className="w-full h-6 px-2 text-[11px] bg-transparent border border-transparent focus:border-[var(--line-2)] rounded text-[var(--text-2)]"
                    />
                  </td>
                  <td className="px-2.5 py-2">
                    <SystemMetricCell
                      label="Расход L"
                      systemTag={sys.tag}
                      field={sys.airflowM3h}
                      unit="м³/ч"
                      canEdit={canEdit}
                      onChangeValue={(v) =>
                        handleFieldNumberChange(sys.id, 'airflowM3h', 'м³/ч', v)
                      }
                      onRevert={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          airflowM3h: s.airflowM3h ? revertFieldOverride(s.airflowM3h) : undefined,
                        }))
                      }
                      onAccept={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          airflowM3h: s.airflowM3h ? acceptManualOverride(s.airflowM3h) : undefined,
                        }))
                      }
                    />
                  </td>
                  <td className="px-2.5 py-2">
                    <SystemMetricCell
                      label="Напор Pсв"
                      systemTag={sys.tag}
                      field={sys.pressurePa}
                      unit="Па"
                      canEdit={canEdit}
                      onChangeValue={(v) =>
                        handleFieldNumberChange(sys.id, 'pressurePa', 'Па', v)
                      }
                      onRevert={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          pressurePa: s.pressurePa ? revertFieldOverride(s.pressurePa) : undefined,
                        }))
                      }
                      onAccept={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          pressurePa: s.pressurePa ? acceptManualOverride(s.pressurePa) : undefined,
                        }))
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <SystemMetricCell
                      label="Нагрев Qнагр"
                      systemTag={sys.tag}
                      field={sys.heatKw}
                      unit="кВт"
                      canEdit={canEdit}
                      compactWidth
                      onChangeValue={(v) =>
                        handleFieldNumberChange(sys.id, 'heatKw', 'кВт', v)
                      }
                      onRevert={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          heatKw: s.heatKw ? revertFieldOverride(s.heatKw) : undefined,
                        }))
                      }
                      onAccept={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          heatKw: s.heatKw ? acceptManualOverride(s.heatKw) : undefined,
                        }))
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <SystemMetricCell
                      label="Охлаждение Qохл"
                      systemTag={sys.tag}
                      field={sys.coolKw}
                      unit="кВт"
                      canEdit={canEdit}
                      compactWidth
                      onChangeValue={(v) =>
                        handleFieldNumberChange(sys.id, 'coolKw', 'кВт', v)
                      }
                      onRevert={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          coolKw: s.coolKw ? revertFieldOverride(s.coolKw) : undefined,
                        }))
                      }
                      onAccept={() =>
                        updateSystem(sys.id, (s) => ({
                          ...s,
                          coolKw: s.coolKw ? acceptManualOverride(s.coolKw) : undefined,
                        }))
                      }
                    />
                  </td>
                  {canEdit && (
                    <td className="px-1.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setDraftSystems((prev) => prev.filter((x) => x.id !== sys.id));
                          
                        }}
                        aria-label={`Удалить систему ${sys.tag}`}
                        className="p-1 text-[var(--text-3)] hover:text-[var(--rose)] rounded cursor-pointer"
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

      <ExcelPasteModal
        open={pasteOpen}
        mode="systems"
        projectId={projectId}
        onClose={() => setPasteOpen(false)}
        onImportSystems={(imported) => {
          const merged = [...draftSystems, ...imported];
          setDraftSystems(merged);
          onSaveSystems(merged, `Импортировано из Excel: ${imported.length} сист.`);
        }}
      />
    </div>
  );
};


interface BufferedNumericInputProps {
  value: number | undefined;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  className: string;
  allowEmpty?: boolean;
  onCommit: (next: number | undefined) => void;
}

const BufferedNumericInput: React.FC<BufferedNumericInputProps> = ({
  value,
  disabled,
  placeholder,
  ariaLabel,
  className,
  allowEmpty = false,
  onCommit,
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const displayValue =
    draft !== null ? draft : value !== undefined && value !== null ? String(value) : '';

  const parseDraft = (raw: string): number | undefined => {
    const normalized = raw.trim().replace(/\s+/g, '').replace(',', '.');
    if (normalized === '') return undefined;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : undefined;
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      disabled={disabled}
      value={displayValue}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setDraft(value !== undefined && value !== null ? String(value) : '')}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const trimmed = raw.trim();
        if (trimmed === '') {
          if (allowEmpty) onCommit(undefined);
          return;
        }
        if (/^[+-]?$/.test(trimmed) || /[.,]$/.test(trimmed)) return;
        const parsed = parseDraft(raw);
        if (parsed !== undefined) onCommit(parsed);
      }}
      onBlur={() => {
        if (draft !== null) {
          const trimmed = draft.trim();
          if (trimmed === '') {
            onCommit(allowEmpty ? undefined : 0);
          } else {
            const parsed = parseDraft(draft);
            if (parsed !== undefined) {
              onCommit(parsed);
            } else if (!allowEmpty) {
              onCommit(value ?? 0);
            }
          }
          setDraft(null);
        }
      }}
      className={className}
    />
  );
};
