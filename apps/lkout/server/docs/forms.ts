import type {
  EquipmentPosition,
  HvacProject,
  HvacSystem,
  Room,
  SavedCalculation,
  SelectionRequest,
} from '../../src/types/hvac';
import {
  buildHovsRows,
  buildSpecificationRows,
  buildUnifiedProjectPositions,
  type ExtendedHovsRow,
  type ExtendedSpecRow,
} from '../../src/utils/equipmentDocuments';

export type DocKind = 'hovs' | 'spec';
export type DocFormat = 'xlsx' | 'pdf';

export const PRELIMINARY_NOTE = 'предварительный подбор';
export const PRELIMINARY_BANNER = 'Содержит предварительные подборы';

export interface DocStamp {
  docCode: string;
  projectCode: string;
  projectName: string;
  stage: string;
  revision: number;
  revisionLabel: string;
  dateIso: string;
  dateRu: string;
  gip: string;
  author: string;
  hasPreliminary: boolean;
  preliminaryNotice: string;
}

export interface SpecFormRow extends ExtendedSpecRow { preliminary: boolean }
export interface HovsFormRow extends ExtendedHovsRow { preliminary: boolean }

export interface DocumentFormInput {
  project: HvacProject;
  positions: EquipmentPosition[];
  requests?: SelectionRequest[];
  systems?: HvacSystem[];
  rooms?: Room[];
  calculations?: SavedCalculation[];
  revision: number;
  dateIso?: string;
  author?: string;
  groupBy?: 'system' | 'section';
}

export type PreparedDocumentForm =
  | { kind: 'spec'; title: string; stamp: DocStamp; rows: SpecFormRow[] }
  | { kind: 'hovs'; title: string; stamp: DocStamp; rows: HovsFormRow[] };

export function isUnverifiedPosition(pos: EquipmentPosition): boolean {
  const ver = pos.verificationRecord?.status ?? pos.verification;
  if (pos.state === 'preliminary' || pos.state === 'draft' || pos.state === 'atVeza' || pos.state === 'stale') return true;
  if (pos.state === 'manual') return false;
  return ver !== 'verified' && ver !== 'corrected';
}

function appendNote(base: string, addition: string): string {
  const clean = base === '—' ? '' : base.trim();
  if (clean.toLowerCase().includes(addition.toLowerCase())) return clean || '—';
  return clean ? `${clean} · ${addition}` : addition;
}

function formatDateRu(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
}

function sanitizeCode(code: string | undefined): string {
  const raw = (code ?? '').trim() || 'ПРОЕКТ';
  return raw.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-');
}

export function buildDocFilename(
  projectCode: string | undefined,
  kind: DocKind,
  revision: number,
  format: DocFormat,
  dateIso = new Date().toISOString().slice(0, 10),
): string {
  const safeCode = sanitizeCode(projectCode);
  const label = kind === 'spec' ? 'Спецификация' : 'ХОВС';
  const rev = Math.max(0, Math.trunc(revision));
  return `${safeCode}_${label}_Изм${rev}_${dateIso.slice(0, 10)}.${format}`;
}

function buildStamp(input: DocumentFormInput, hasPreliminary: boolean): DocStamp {
  const rev = Math.max(0, Math.trunc(input.revision));
  const dateIso = (input.dateIso ?? new Date().toISOString()).slice(0, 10);
  const projectCode = input.project.code?.trim() || input.project.id;
  return {
    docCode: input.project.settings?.documents?.docCode || `${projectCode}-ОВ`,
    projectCode,
    projectName: input.project.name,
    stage: input.project.stage,
    revision: rev,
    revisionLabel: `Изм. ${rev}`,
    dateIso,
    dateRu: formatDateRu(dateIso),
    gip: input.project.gip || input.project.curatorName || '—',
    author: input.author || '—',
    hasPreliminary,
    preliminaryNotice: hasPreliminary ? PRELIMINARY_BANNER : '',
  };
}

export function prepareSpecificationForm(input: DocumentFormInput): Extract<PreparedDocumentForm, { kind: 'spec' }> {
  const unified = buildUnifiedProjectPositions(input.project.id, input.positions, input.requests ?? []);
  const prelimById = new Map(unified.map((p) => [p.id, isUnverifiedPosition(p)]));
  const rawRows = buildSpecificationRows(unified, { groupBy: input.groupBy });
  const rows: SpecFormRow[] = rawRows.map((row) => {
    const preliminary = prelimById.get(row.positionId) ?? false;
    return { ...row, preliminary, note: preliminary ? appendNote(row.note, PRELIMINARY_NOTE) : row.note };
  });
  return {
    kind: 'spec',
    title: 'Спецификация оборудования, изделий и материалов (ГОСТ 21.110-2013)',
    stamp: buildStamp(input, rows.some((r) => r.preliminary)),
    rows,
  };
}

export function prepareHovsForm(input: DocumentFormInput): Extract<PreparedDocumentForm, { kind: 'hovs' }> {
  const unified = buildUnifiedProjectPositions(input.project.id, input.positions, input.requests ?? []);
  const prelimById = new Map(unified.map((p) => [p.id, isUnverifiedPosition(p)]));
  const rawRows = buildHovsRows({
    project: input.project, positions: unified, systems: input.systems ?? [], rooms: input.rooms ?? [], calculations: input.calculations ?? [],
  });
  const rows: HovsFormRow[] = rawRows.map((row) => {
    const preliminary = prelimById.get(row.positionId) ?? false;
    return { ...row, preliminary, note: preliminary ? appendNote(row.note, PRELIMINARY_NOTE) : row.note };
  });
  return {
    kind: 'hovs',
    title: 'Характеристика отопительно-вентиляционных систем (ГОСТ 21.602-2016)',
    stamp: buildStamp(input, rows.some((r) => r.preliminary)),
    rows,
  };
}
