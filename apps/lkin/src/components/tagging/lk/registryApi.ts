/**
 * Клиент пакета реестра проектировщика: `/api/projects/:id/tagging/lk/import…`, `/registries`, `/masks`
 * (server/routes/taggingRegistryImport.ts). Подписи — простыми словами, цвет всегда со словом.
 */
import { CHANGE_TITLE, DECISION_TITLE } from '../../../tagging/internal';

export { CHANGE_TITLE, DECISION_TITLE };

export const COLOR_VIEW: Record<string, { label: string; tone: 'emerald' | 'amber' | 'rose' | 'slate' }> = {
  green: { label: 'уверенно', tone: 'emerald' }, yellow: { label: 'проверить', tone: 'amber' }, red: { label: 'проблема', tone: 'rose' }, gray: { label: 'без изменений', tone: 'slate' },
};

export const STATUS_TITLE: Record<string, string> = {
  planned: 'черновик пакета', 'waiting-xml': 'ждёт XML', applied: 'применён', rolledback: 'откачен', cancelled: 'отменён',
};

export const STOP_TITLE: Record<string, string> = {
  mask: 'Не та маска', 'same-letter': 'Та же буква ревизии, другой файл', withdraw: 'Снимается слишком много тегов',
};

export interface RegistryRowView {
  id: string; rowNo: number; sheet: string; raw: string; tag: string; fields: Record<string, string>; findings: string[];
  candidates: Array<{ positionId: string; score: number; code: string; name: string }>;
  positionId: string | null; position: any | null; unitNo: number | null; rule: string; why: string; score: number; color: string;
  decision: string; decidedById: string | null; decidedByName: string; decidedAt: string | null; reason: string;
  change: string; currentTag: string; question: string; questionState: string; answer: string; answerNote: string;
  nuclear: boolean; ownerId: string | null; owner: any | null; classCode: string; createdPositionId: string | null; twin: boolean;
}

export interface BatchView {
  batch: {
    id: string; no: number; fileName: string; status: string; revision: string; scope: string; kind: string; summary: any; comment: string;
    registry: { id: string; name: string; designer: string; discipline: string } | null; registryId: string | null;
    lock: { holderId: string | null; holderName: string; since: string; stale: boolean } | null; remaining: number;
    createdByName: string; createdAt: string; appliedAt: string | null; appliedByName: string; rolledBackAt: string | null; rolledBackByName: string; rollbackComment: string;
    maskVersion: number; hasSnapshot: boolean; hasFile: boolean;
  };
  rows: RegistryRowView[];
}

export const needsDecision = (r: Pick<RegistryRowView, 'decision' | 'color'>) => r.decision === 'proposed' && r.color !== 'gray';

export const b64ToBlob = (b64: string, type: string) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Подпись решения у строки: у старых пакетов — прежние слова */
export const decisionLabel = (d: string) => DECISION_TITLE[d] || d;
