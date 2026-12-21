import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  MessageSquare,
  Package,
  Plus,
  Printer,
  Send,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  Accessory,
  EquipmentPosition,
  HvacProject,
  HvacSystem,
  Room,
  SavedCalculation,
  SelectionRequest,
  VerificationPolicy,
} from '../../types/hvac';
import {
  POSITION_STATE_META,
  buildHovsRows,
  buildSpecificationRows,
  buildUnifiedProjectPositions,
  downloadTextArtifact,
  generateHovsExcelHtml,
  generateSpecExcelHtml,
  printHtmlAsPdf,
} from '../../utils/equipmentDocuments';
import {
  VERIFICATION_STATUS_META,
  evaluateKpReadiness,
} from '../../utils/selectionValidation';
import { VerificationBadge } from './VerificationBadge';

type EquipmentViewTab = 'positions' | 'hovs' | 'spec';

interface EquipmentSectionProps {
  project: HvacProject | null;
  positions: EquipmentPosition[];
  requests: SelectionRequest[];
  systems: HvacSystem[];
  rooms: Room[];
  calculations: SavedCalculation[];
  verificationPolicy: VerificationPolicy;
  canWrite?: boolean;
  onUpdatePositionAccessories: (positionId: string, accessories: Accessory[]) => Promise<void>;
  onAddManualPosition: (input: {
    projectId: string;
    systemTag: string;
    kind: string;
    model: string;
    supplier: string;
    airflowM3h?: number;
    pressurePa?: number;
    qty?: number;
    unit?: string;
    massKg?: number;
    execution?: string;
  }) => Promise<void>;
  onCreateKpFromSpec: (projectId: string) => Promise<void>;
  onOpenSelection?: () => void;
  onDiscussPosition?: (pos: EquipmentPosition) => void;
}

export const EquipmentSection: React.FC<EquipmentSectionProps> = ({
  project,
  positions,
  requests,
  systems,
  rooms,
  calculations,
  verificationPolicy,
  canWrite = true,
  onUpdatePositionAccessories,
  onAddManualPosition,
  onCreateKpFromSpec,
  onOpenSelection,
  onDiscussPosition,
}) => {
  const [viewTab, setViewTab] = useState<EquipmentViewTab>('positions');
  const [selectedPosId, setSelectedPosId] = useState<string | null>(null);
  const [specGroupBy, setSpecGroupBy] = useState<'system' | 'section'>('system');
  const [showAddForm, setShowAddForm] = useState(false);

  // Manual position form state
  const [mTag, setMTag] = useState('');
  const [mKind, setMKind] = useState('Вентилятор канальный');
  const [mModel, setMModel] = useState('');
  const [mSupplier, setMSupplier] = useState('Другой поставщик');
  const [mAirflow, setMAirflow] = useState('');
  const [mPressure, setMPressure] = useState('');
  const [mQty, setMQty] = useState('1');
  const [mMass, setMMass] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const unifiedPositions = useMemo(() => {
    if (!project) return [];
    return buildUnifiedProjectPositions(project.id, positions, requests);
  }, [project, positions, requests]);

  const activePosition = useMemo(() => {
    if (selectedPosId) {
      const found = unifiedPositions.find((p) => p.id === selectedPosId);
      if (found) return found;
    }
    return unifiedPositions[0] ?? null;
  }, [selectedPosId, unifiedPositions]);

  const hovsRows = useMemo(
    () =>
      buildHovsRows({
        project,
        positions: unifiedPositions,
        systems,
        rooms,
        calculations,
      }),
    [project, unifiedPositions, systems, rooms, calculations],
  );

  const specRows = useMemo(
    () => buildSpecificationRows(unifiedPositions, { groupBy: specGroupBy }),
    [unifiedPositions, specGroupBy],
  );

  const kpReadiness = useMemo(
    () => evaluateKpReadiness(unifiedPositions, verificationPolicy),
    [unifiedPositions, verificationPolicy],
  );

  const toastTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setErrorMsg(null);
    setNotice(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setNotice(null);
    }, 3500);
  };

  const handleToggleAccessory = async (pos: EquipmentPosition, accId: string) => {
    if (!canWrite || pos.id.startsWith('pos-req-')) return;
    const nextAcc = pos.accessories.map((a) =>
      a.id === accId ? { ...a, needed: !a.needed } : a,
    );
    setErrorMsg(null);
    try {
      await onUpdatePositionAccessories(pos.id, nextAcc);
      showToast(`Состав комплектующих для ${pos.systemTag} обновлён — спецификация пересчитана.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось обновить состав комплектующих.');
    }
  };

  const handleAddManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    if (!mTag.trim()) {
      setErrorMsg('Укажите обозначение системы (например, В3 или П4).');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await onAddManualPosition({
        projectId: project.id,
        systemTag: mTag.trim(),
        kind: mKind.trim() || 'Оборудование ОВиК',
        model: mModel.trim(),
        supplier: mSupplier.trim() || 'Другой поставщик',
        airflowM3h: mAirflow ? Number(mAirflow) : undefined,
        pressurePa: mPressure ? Number(mPressure) : undefined,
        qty: mQty ? Number(mQty) : 1,
        massKg: mMass ? Number(mMass) : undefined,
      });
      setMTag('');
      setMModel('');
      setMAirflow('');
      setMPressure('');
      setMMass('');
      setShowAddForm(false);
      showToast('Позиция добавлена вручную в реестр, ХОВС и спецификацию.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось добавить позицию.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = () => {
    const code = project?.code || 'project';
    if (viewTab === 'hovs') {
      const html = generateHovsExcelHtml(project, hovsRows);
      downloadTextArtifact(`HOVS_${code}.xls`, html, 'application/vnd.ms-excel;charset=utf-8');
      showToast(`ХОВС выгружен в Excel (HOVS_${code}.xls).`);
    } else {
      const html = generateSpecExcelHtml(project, specRows);
      downloadTextArtifact(`Spec_${code}.xls`, html, 'application/vnd.ms-excel;charset=utf-8');
      showToast(`Спецификация выгружена в Excel (Spec_${code}.xls).`);
    }
  };

  const handleExportPdf = () => {
    const code = project?.code || 'project';
    if (viewTab === 'hovs') {
      const html = generateHovsExcelHtml(project, hovsRows);
      printHtmlAsPdf(html, `HOVS_${code}.html`);
      showToast('Открыта печатная форма ХОВС (PDF).');
    } else {
      const html = generateSpecExcelHtml(project, specRows);
      printHtmlAsPdf(html, `Spec_${code}.html`);
      showToast('Открыта печатная форма спецификации (PDF).');
    }
  };

  const handleRequestKp = async () => {
    if (!project) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateKpFromSpec(project.id);
      showToast('Запрос КП по спецификации сформирован и направлен менеджеру ВЕЗА.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Запрос КП заблокирован.');
    } finally {
      setBusy(false);
    }
  };

  if (!project) {
    return (
      <div className="p-6 text-center text-[13px] text-[var(--text-2)]">
        Выберите проект в верхнем меню, чтобы открыть реестр позиций, ХОВС и спецификацию.
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] min-h-full flex flex-col @container" data-testid="equipment-section">
      {/* Pane Header & Primary Export Bar (Stitch 6_equipment + DESIGN.md) */}
      <div className="min-h-[44px] px-4 py-2.5 border-b border-[var(--line)] bg-[var(--surface)] flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <h2 className="text-[15px] font-semibold leading-5 text-[var(--text)] truncate">
            Реестр оборудования · {project.shortName || project.name}
          </h2>
          <span className="px-2 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold leading-[14px] text-[var(--text-2)] tabular-nums">
            {unifiedPositions.length} поз. · {specRows.length} строк
          </span>
        </div>

        <div className="flex-1" />

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="equip-export-excel-btn"
            onClick={handleExportExcel}
            className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)] whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--green)] shrink-0" aria-hidden="true" />
            <span>{viewTab === 'hovs' ? 'Выгрузить ХОВС (XLS)' : 'Спецификация (XLS)'}</span>
          </button>
          <button
            type="button"
            data-testid="equip-export-pdf-btn"
            onClick={handleExportPdf}
            className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)] whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[var(--text-2)] shrink-0" aria-hidden="true" />
            <span>{viewTab === 'hovs' ? 'ХОВС (PDF)' : 'Спецификация (PDF)'}</span>
          </button>
          {canWrite && (
            <button
              type="button"
              disabled={busy}
              data-testid="equip-request-kp-btn"
              onClick={() => void handleRequestKp()}
              className={`h-7 px-3 rounded-[6px] inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap cursor-pointer ${
                kpReadiness.ready
                  ? 'border border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)]'
                  : 'bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/40 hover:bg-[var(--amber-soft)]/80'
              }`}
            >
              <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Запросить КП по спецификации</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-toolbar: 3-view tabs + manual add / selection / grouping */}
      <div className="px-4 py-2 bg-[var(--side)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Режим документа оборудования"
          className="inline-flex items-center gap-1 p-0.5 rounded-[6px] bg-[var(--desk)]/60 border border-[var(--line)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'positions'}
            data-testid="equip-tab-positions"
            onClick={() => setViewTab('positions')}
            className={`h-7 px-2.5 text-[12px] leading-4 rounded-[4px] whitespace-nowrap cursor-pointer ${
              viewTab === 'positions'
                ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border border-[var(--line)]'
                : 'text-[var(--text-2)] font-medium hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
            }`}
          >
            Позиции <span className="font-mono-tech tabular-nums">({unifiedPositions.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'hovs'}
            data-testid="equip-tab-hovs"
            onClick={() => setViewTab('hovs')}
            className={`h-7 px-2.5 text-[12px] leading-4 rounded-[4px] whitespace-nowrap cursor-pointer ${
              viewTab === 'hovs'
                ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border border-[var(--line)]'
                : 'text-[var(--text-2)] font-medium hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
            }`}
          >
            ХОВС <span className="font-mono-tech tabular-nums">({hovsRows.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === 'spec'}
            data-testid="equip-tab-spec"
            onClick={() => setViewTab('spec')}
            className={`h-7 px-2.5 text-[12px] leading-4 rounded-[4px] whitespace-nowrap cursor-pointer ${
              viewTab === 'spec'
                ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border border-[var(--line)]'
                : 'text-[var(--text-2)] font-medium hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
            }`}
          >
            Спецификация <span className="font-mono-tech tabular-nums">({specRows.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewTab === 'spec' && (
            <div className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-2)]">
              <span>Группировка:</span>
              <select
                aria-label="Группировка спецификации"
                value={specGroupBy}
                onChange={(e) => setSpecGroupBy(e.target.value as 'system' | 'section')}
                className="h-7 px-2 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
              >
                <option value="system">По системам (П1, В2…)</option>
                <option value="section">По разделам</option>
              </select>
            </div>
          )}
          {canWrite && (
            <button
              type="button"
              data-testid="equip-add-manual-btn"
              onClick={() => setShowAddForm((v) => !v)}
              className="h-7 px-2.5 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Добавить вручную</span>
            </button>
          )}
          {onOpenSelection && (
            <button
              type="button"
              onClick={onOpenSelection}
              className="h-7 px-2.5 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)] whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              <span>Подбор ВЕЗА</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="p-4 space-y-3.5 flex-1">
        <p className="text-[12px] leading-4 text-[var(--text-2)]">
          Единый реестр позиций из подборов ВЕЗА, заявок и ручного ввода — автоматически строит ХОВС (ГОСТ 21.602) и Спецификацию (ГОСТ 21.110-2013).
        </p>

        {/* KP Verification Gate Info Banner (Step 1.7 / P2) */}
        {!kpReadiness.ready && kpReadiness.vezaCount > 0 && (
          <div
            data-testid="kp-verification-gate-banner"
            className="px-3 py-2 rounded-[6px] bg-[var(--amber-soft)] border border-[var(--amber)]/35 text-[12px] leading-4 text-[var(--text)] flex flex-wrap items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-[var(--amber)] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold text-[var(--amber-text)]">
                  Проверка перед КП (
                  <span className="font-mono-tech tabular-nums">
                    {kpReadiness.verifiedCount} из {kpReadiness.vezaCount}
                  </span>{' '}
                  поз. ВЕЗА допущены):
                </span>{' '}
                <span>{kpReadiness.blockers.slice(0, 2).join('; ')}</span>
              </div>
            </div>
            {onOpenSelection && (
              <button
                type="button"
                onClick={onOpenSelection}
                className="text-[12px] font-semibold text-[var(--accent-text)] hover:underline shrink-0 cursor-pointer"
              >
                Перейти в очередь проверки →
              </button>
            )}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="px-3 py-2 rounded-[6px] bg-[var(--green-soft)] border border-[var(--green)]/35 text-[12px] leading-4 font-medium text-[var(--green-text)] flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            data-testid="equip-error-alert"
            className="px-3 py-2 rounded-[6px] bg-[var(--rose-soft)] border border-[var(--rose)]/35 text-[12px] leading-4 font-medium text-[var(--rose-text)] flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--rose)]" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Manual position add form */}
        {showAddForm && (
          <form
            onSubmit={(e) => void handleAddManualSubmit(e)}
            className="p-3.5 rounded-[8px] bg-[var(--side)] border border-[var(--line)] space-y-3"
          >
            <div className="text-[13px] font-semibold text-[var(--text)]">
              Новая ручная позиция (оборудование стороннего поставщика или материалы)
            </div>
            <div className="grid grid-cols-2 @[640px]:grid-cols-4 gap-2.5">
              <div>
                <label htmlFor="manual-tag" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Система *
                </label>
                <input
                  id="manual-tag"
                  type="text"
                  required
                  value={mTag}
                  onChange={(e) => setMTag(e.target.value)}
                  placeholder="В3"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-kind" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Вид оборудования
                </label>
                <input
                  id="manual-kind"
                  type="text"
                  value={mKind}
                  onChange={(e) => setMKind(e.target.value)}
                  className="w-full h-8 px-2.5 text-[13px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-model" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Модель / марка
                </label>
                <input
                  id="manual-model"
                  type="text"
                  value={mModel}
                  onChange={(e) => setMModel(e.target.value)}
                  placeholder="КВ-200"
                  className="w-full h-8 px-2.5 text-[13px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-supplier" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Поставщик
                </label>
                <input
                  id="manual-supplier"
                  type="text"
                  value={mSupplier}
                  onChange={(e) => setMSupplier(e.target.value)}
                  className="w-full h-8 px-2.5 text-[13px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-l" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Расход L, м³/ч
                </label>
                <input
                  id="manual-l"
                  type="number"
                  value={mAirflow}
                  onChange={(e) => setMAirflow(e.target.value)}
                  placeholder="1200"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-p" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Напор P, Па
                </label>
                <input
                  id="manual-p"
                  type="number"
                  value={mPressure}
                  onChange={(e) => setMPressure(e.target.value)}
                  placeholder="220"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-qty" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Кол-во
                </label>
                <input
                  id="manual-qty"
                  type="number"
                  min={1}
                  value={mQty}
                  onChange={(e) => setMQty(e.target.value)}
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
              <div>
                <label htmlFor="manual-mass" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
                  Масса ед., кг
                </label>
                <input
                  id="manual-mass"
                  type="number"
                  value={mMass}
                  onChange={(e) => setMMass(e.target.value)}
                  placeholder="18"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)]"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="h-7 px-3 rounded-[6px] text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-7 px-3 rounded-[6px] inline-flex items-center gap-1.5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-medium cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Сохранить позицию</span>
              </button>
            </div>
          </form>
        )}

        {/* VIEW 1: POSITIONS REGISTRY (Stitch 6_equipment table + detail sidebar) */}
        {viewTab === 'positions' && (
          <div className="grid grid-cols-1 @[920px]:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
            <div className="bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-x-auto pane-scroll">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[var(--side)] border-b border-[var(--line)] text-[12px] leading-4 font-medium text-[var(--text-2)]">
                    <th className="py-2 px-3 font-medium">Система</th>
                    <th className="py-2 px-3 font-medium">Наименование и модель</th>
                    <th data-numeric="true" className="py-2 px-3 font-medium num-cell whitespace-nowrap">
                      Расход, м³/ч
                    </th>
                    <th data-numeric="true" className="py-2 px-3 font-medium num-cell whitespace-nowrap">
                      Напор, Па
                    </th>
                    <th data-numeric="true" className="py-2 px-3 font-medium num-cell whitespace-nowrap">
                      Комплект.
                    </th>
                    <th className="py-2 px-3 font-medium">Поставщик</th>
                    <th className="py-2 px-3 font-medium">Статус проверки</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)] text-[13px] leading-5">
                  {unifiedPositions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 px-4 text-center text-[13px] text-[var(--text-2)]">
                        В проекте пока нет позиций. Выполните подбор ВЕЗА, создайте заявку или добавьте позицию вручную.
                      </td>
                    </tr>
                  ) : (
                    unifiedPositions.map((pos) => {
                      const st = POSITION_STATE_META[pos.state];
                      const activeAcc = pos.accessories.filter((a) => a.needed).length;
                      const isSelected = activePosition?.id === pos.id;
                      return (
                        <tr
                          key={pos.id}
                          data-testid={`equip-pos-row-${pos.systemTag}`}
                          onClick={() => setSelectedPosId(pos.id)}
                          className={`cursor-pointer ${
                            isSelected ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                          }`}
                        >
                          <td className="py-2 px-3 font-mono-tech font-semibold text-[var(--text)] whitespace-nowrap">
                            {pos.systemTag}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-medium text-[var(--text)]">
                              {pos.model || 'Ждёт подбора'}
                            </div>
                            <div className="text-[12px] leading-4 text-[var(--text-3)]">{pos.kind}</div>
                          </td>
                          <td
                            data-numeric="true"
                            className="py-2 px-3 num-cell font-mono-tech tabular-nums text-[var(--text)] whitespace-nowrap"
                          >
                            {pos.operatingPoint?.airflowM3h
                              ? pos.operatingPoint.airflowM3h.toLocaleString('ru-RU')
                              : '—'}
                          </td>
                          <td
                            data-numeric="true"
                            className="py-2 px-3 num-cell font-mono-tech tabular-nums text-[var(--text)] whitespace-nowrap"
                          >
                            {pos.operatingPoint?.pressurePa
                              ? pos.operatingPoint.pressurePa.toLocaleString('ru-RU')
                              : '—'}
                          </td>
                          <td
                            data-numeric="true"
                            className="py-2 px-3 num-cell font-mono-tech tabular-nums text-[var(--text-2)] whitespace-nowrap"
                          >
                            {activeAcc > 0 ? `+${activeAcc}` : '—'}
                          </td>
                          <td className="py-2 px-3 text-[12px] text-[var(--text-2)] whitespace-nowrap">
                            {pos.supplier}
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[11px] leading-[14px] font-medium ${st.textClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} aria-hidden="true" />
                                {st.label}
                              </span>
                              <VerificationBadge
                                status={pos.verification}
                                record={pos.verificationRecord}
                                compact
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Right detail card with toggleable accessories */}
            <aside className="bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-hidden">
              {!activePosition ? (
                <div className="p-6 text-center text-[12px] text-[var(--text-2)]">
                  Выберите позицию в таблице, чтобы редактировать комплектующие и посмотреть источники.
                </div>
              ) : (
                <div className="divide-y divide-[var(--line)]">
                  <div className="p-3.5 bg-[var(--side)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tech text-[14px] font-semibold leading-5 text-[var(--text)]">
                        {activePosition.systemTag} · {activePosition.model || activePosition.kind}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <VerificationBadge
                        status={activePosition.verification}
                        record={activePosition.verificationRecord}
                      />
                    </div>
                    {activePosition.operatingPoint && (
                      <div className="pt-1.5 border-t border-[var(--line)] flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tech text-[12px] tabular-nums text-[var(--text-2)]">
                        {activePosition.operatingPoint.airflowM3h ? (
                          <span>L = {activePosition.operatingPoint.airflowM3h.toLocaleString('ru-RU')} м³/ч</span>
                        ) : null}
                        {activePosition.operatingPoint.pressurePa ? (
                          <span>ΔP = {activePosition.operatingPoint.pressurePa.toLocaleString('ru-RU')} Па</span>
                        ) : null}
                      </div>
                    )}
                    {activePosition.verificationRecord?.correctionDiff && (
                      <div className="p-2 rounded-[6px] bg-[var(--accent-soft)] border border-[var(--accent)]/30 text-[12px] leading-4 text-[var(--text)]">
                        <span className="font-semibold text-[var(--accent-text)]">Исправлено инженером ВЕЗА:</span>{' '}
                        {activePosition.verificationRecord.correctionDiff.changes.join('; ')}
                      </div>
                    )}
                  </div>

                  {/* Accessories checklist */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-[12px] font-semibold text-[var(--text)] inline-flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                        <span>Комплектующие для спецификации</span>
                      </h4>
                      <span className="text-[11px] text-[var(--text-3)]">в ХОВС не идут</span>
                    </div>

                    {activePosition.accessories.length === 0 ? (
                      <p className="text-[12px] leading-4 text-[var(--text-3)]">
                        Нет комплектующих (для позиций из подбора ВЕЗА состав формируется модулем автоматически).
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {activePosition.accessories.map((acc) => (
                          <label
                            key={acc.id}
                            className="flex items-start gap-2 p-2 rounded-[6px] border border-[var(--line)] hover:bg-[var(--hover)] cursor-pointer text-[12px]"
                          >
                            <input
                              type="checkbox"
                              checked={acc.needed}
                              disabled={!canWrite || activePosition.id.startsWith('pos-req-')}
                              onChange={() => void handleToggleAccessory(activePosition, acc.id)}
                              className="mt-0.5 accent-[var(--accent)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--text)]">
                                {acc.name}
                                {acc.model ? ` (${acc.model})` : ''}
                              </div>
                              <div className="text-[11px] font-mono-tech tabular-nums text-[var(--text-3)]">
                                {acc.qty} {acc.unit} · {acc.origin === 'module' ? 'от модуля ВЕЗА' : 'добавлено вручную'}
                                {acc.massKg ? ` · ${acc.massKg} кг` : ''}
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Docs & Actions */}
                  <div className="p-3.5 space-y-2">
                    {activePosition.docs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {activePosition.docs.map((doc) => (
                          <button
                            key={doc.url}
                            type="button"
                            onClick={() =>
                              showToast(`Скачивание файла: ${doc.label || doc.kind.toUpperCase()}`)
                            }
                            className="h-6 inline-flex items-center gap-1 px-2 rounded-[4px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] text-[11px] font-mono-tech font-semibold text-[var(--text-2)] cursor-pointer"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            <span>{doc.kind.toUpperCase()}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {onDiscussPosition && (
                      <button
                        type="button"
                        onClick={() => onDiscussPosition(activePosition)}
                        className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                        <span>Спросить инженера ВЕЗА по {activePosition.systemTag}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* VIEW 2: HOVS (GOST 21.602-2016) */}
        {viewTab === 'hovs' && (
          <div
            data-testid="hovs-table-container"
            className="bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-x-auto pane-scroll"
          >
            <div className="px-3.5 py-2.5 bg-[var(--side)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-semibold text-[var(--text)]">
                ХОВС — Характеристика отопительно-вентиляционных систем (ГОСТ 21.602-2016)
              </span>
              <span className="text-[11px] text-[var(--text-3)]">
                Одна строка — одна система · комплектующие вынесены в спецификацию
              </span>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[var(--side)] border-b border-[var(--line)] text-[12px] leading-4 font-medium text-[var(--text-2)]">
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Обозн.</th>
                  <th data-numeric="true" className="py-2 px-2.5 font-medium num-cell border-r border-[var(--line)]">
                    Кол.
                  </th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Зона обслуживания</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Тип (марка) установки</th>
                  <th data-numeric="true" className="py-2 px-2.5 font-medium num-cell border-r border-[var(--line)] whitespace-nowrap">
                    Вент.: L, м³/ч · P, Па
                  </th>
                  <th data-numeric="true" className="py-2 px-2.5 font-medium num-cell border-r border-[var(--line)] whitespace-nowrap">
                    Двиг. N
                  </th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Нагреватель / Охл.</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Фильтр</th>
                  <th className="py-2 px-2.5 font-medium">Состояние и примечание</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] text-[13px] leading-5">
                {hovsRows.map((row) => {
                  const st = POSITION_STATE_META[row.state];
                  return (
                    <tr
                      key={row.positionId}
                      data-testid={`hovs-row-${row.systemTag}`}
                      className="hover:bg-[var(--hover)]"
                    >
                      <td className="py-2 px-2.5 font-mono-tech font-semibold text-[var(--text)] border-r border-[var(--line)] whitespace-nowrap">
                        {row.systemTag}
                      </td>
                      <td
                        data-numeric="true"
                        className="py-2 px-2.5 num-cell font-mono-tech tabular-nums text-[var(--text-2)] border-r border-[var(--line)]"
                      >
                        {row.count}
                      </td>
                      <td
                        className="py-2 px-2.5 text-[12px] text-[var(--text-2)] border-r border-[var(--line)] max-w-[180px] truncate"
                        title={row.rooms}
                      >
                        {row.rooms}
                      </td>
                      <td
                        className="py-2 px-2.5 font-medium text-[var(--text)] border-r border-[var(--line)]"
                        title={row.unit ? `Источник: ${row.unit.source.label}` : 'Ждёт подбора'}
                      >
                        {row.unit?.value ?? <span className="text-[var(--text-3)]">ждёт подбора</span>}
                      </td>
                      <td
                        data-numeric="true"
                        className="py-2 px-2.5 num-cell font-mono-tech tabular-nums text-[var(--text)] border-r border-[var(--line)] whitespace-nowrap"
                        title={row.fan.L ? `Источник L: ${row.fan.L.source.label}` : undefined}
                      >
                        {row.fan.L ? Number(row.fan.L.value).toLocaleString('ru-RU') : '—'} ·{' '}
                        {row.fan.P ? row.fan.P.value : '—'}
                      </td>
                      <td
                        data-numeric="true"
                        className="py-2 px-2.5 num-cell font-mono-tech tabular-nums text-[var(--text-2)] border-r border-[var(--line)] whitespace-nowrap"
                      >
                        {row.motor.N?.value ?? '—'}
                      </td>
                      <td className="py-2 px-2.5 text-[12px] text-[var(--text-2)] border-r border-[var(--line)]">
                        {row.heater ? (
                          <div>
                            Нагр: {row.heater.tFrom?.value}…+{row.heater.tTo?.value} °C ·{' '}
                            <span className="font-mono-tech tabular-nums">
                              {Number(row.heater.Qw?.value).toLocaleString('ru-RU')} Вт
                            </span>
                          </div>
                        ) : null}
                        {row.cooler ? (
                          <div>
                            Охл:{' '}
                            <span className="font-mono-tech tabular-nums">
                              {Number(row.cooler.Qw?.value).toLocaleString('ru-RU')} Вт
                            </span>
                          </div>
                        ) : null}
                        {!row.heater && !row.cooler ? '—' : null}
                      </td>
                      <td className="py-2 px-2.5 text-[12px] text-[var(--text-2)] border-r border-[var(--line)] whitespace-nowrap">
                        {row.filter?.type?.value ?? '—'}
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[11px] leading-[14px] font-medium ${st.textClass}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} aria-hidden="true" />
                            {st.label}
                          </span>
                          <VerificationBadge status={row.verification} compact />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* VIEW 3: SPECIFICATION (GOST 21.110-2013 Form 1) */}
        {viewTab === 'spec' && (
          <div
            data-testid="spec-table-container"
            className="bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-x-auto pane-scroll"
          >
            <div className="px-3.5 py-2.5 bg-[var(--side)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-semibold text-[var(--text)] inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <span>Спецификация оборудования, изделий и материалов (ГОСТ 21.110-2013, форма 1)</span>
              </span>
              <span className="text-[11px] text-[var(--text-3)]">
                Комплектующие идут под родительской позицией с пометкой «к поз. N»
              </span>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[var(--side)] border-b border-[var(--line)] text-[12px] leading-4 font-medium text-[var(--text-2)]">
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Поз.</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Наименование и техническая характеристика</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Тип, марка</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Поставщик</th>
                  <th className="py-2 px-2.5 font-medium border-r border-[var(--line)]">Ед.</th>
                  <th data-numeric="true" className="py-2 px-2.5 font-medium num-cell border-r border-[var(--line)]">
                    Кол.
                  </th>
                  <th data-numeric="true" className="py-2 px-2.5 font-medium num-cell border-r border-[var(--line)] whitespace-nowrap">
                    Масса, кг
                  </th>
                  <th className="py-2 px-2.5 font-medium">Примечание</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] text-[13px] leading-5">
                {specRows.map((row, idx) => {
                  const prevGroup = idx > 0 ? specRows[idx - 1].group : null;
                  const showGroupHeader = row.group !== prevGroup;
                  return (
                    <React.Fragment key={`${row.positionId}-${row.pos}`}>
                      {showGroupHeader && (
                        <tr className="bg-[var(--side)]">
                          <td
                            colSpan={8}
                            className="py-1.5 px-3 text-[12px] leading-4 font-semibold text-[var(--text-2)]"
                          >
                            {row.group}
                          </td>
                        </tr>
                      )}
                      <tr
                        data-testid={`spec-row-${row.pos}`}
                        className={`hover:bg-[var(--hover)] ${
                          row.isAccessory ? 'bg-[var(--surface)] text-[var(--text-2)]' : 'bg-[var(--surface)] font-medium'
                        }`}
                      >
                        <td className="py-2 px-2.5 font-mono-tech tabular-nums border-r border-[var(--line)] whitespace-nowrap">
                          {row.isAccessory ? <span className="pl-2 text-[var(--text-3)]">{row.pos}</span> : row.pos}
                        </td>
                        <td className="py-2 px-2.5 text-[var(--text)] border-r border-[var(--line)]">
                          {row.name}
                        </td>
                        <td className="py-2 px-2.5 font-mono-tech text-[var(--text)] border-r border-[var(--line)] whitespace-nowrap">
                          {row.typeMark}
                        </td>
                        <td className="py-2 px-2.5 text-[12px] text-[var(--text-2)] border-r border-[var(--line)] whitespace-nowrap">
                          {row.supplier}
                        </td>
                        <td className="py-2 px-2.5 text-[12px] text-[var(--text-2)] border-r border-[var(--line)] whitespace-nowrap">
                          {row.unit}
                        </td>
                        <td
                          data-numeric="true"
                          className="py-2 px-2.5 num-cell font-mono-tech tabular-nums text-[var(--text)] border-r border-[var(--line)]"
                        >
                          {row.qty}
                        </td>
                        <td
                          data-numeric="true"
                          className="py-2 px-2.5 num-cell font-mono-tech tabular-nums text-[var(--text-2)] border-r border-[var(--line)]"
                        >
                          {row.massKg ?? '—'}
                        </td>
                        <td className="py-2 px-2.5 text-[12px] text-[var(--text-2)]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(() => {
                              const verLabel =
                                !row.isAccessory && row.verification
                                  ? VERIFICATION_STATUS_META[row.verification].shortLabel
                                  : null;
                              const cleanNote = verLabel
                                ? row.note
                                    .split(' · ')
                                    .filter((part) => part !== verLabel)
                                    .join(' · ')
                                : row.note;
                              return cleanNote && cleanNote !== '—' ? (
                                <span>{cleanNote}</span>
                              ) : !verLabel ? (
                                <span>—</span>
                              ) : null;
                            })()}
                            {!row.isAccessory && <VerificationBadge status={row.verification} compact />}
                          </div>
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
