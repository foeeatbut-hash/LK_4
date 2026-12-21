/**
 * Клиент внутреннего реестра тегов: `/api/projects/:id/tagging/lk/…` (server/routes/taggingRegistry.ts).
 */
import { base, call } from '../../../tagging/api';
import type { CheckIssue } from '../../../tagging/internal';

export const lk = (projectId: string) => `${base(projectId)}/lk`;

export interface LkPosition {
  id: string; level: 'unit' | 'aggregate' | 'component'; unitNo: number; classCode: string; seq: number; parentId: string | null;
  code: string; fullCode: string; status: 'draft' | 'approved' | 'issued' | 'void'; source: string; systemId: string | null; elementId: string | null;
  name: string; airOrder: number; attrs: Record<string, string>; projectTag: string; approvedAt: string | null; approvedByName: string;
  issuedAt: string | null; voidAt: string | null; voidReason: string; createdByName: string; createdAt: string; rev: number; frozen: boolean;
}
export interface LkClass { code: string; rule: 'ov' | 'el' | 'kip'; name: string; level: string; tagged: boolean; status: string; replacedBy: string; note: string; rev: number }
export interface LkState {
  projectCode: string; projectCodeProblems: Array<{ code: string; message: string }>;
  classes: LkClass[]; positions: LkPosition[]; systems: Array<{ id: string; name: string; category: string; unit: string | null }>;
  issues: CheckIssue[]; summary: { errors: number; warnings: number; unacked: number };
  /** Флаги проекта: теги клеммным коробкам (XT) и освещению (EL); признаки «АЭС» и «есть дренаж» */
  flags?: { tagBoxes: boolean; tagLights: boolean; nuclear?: boolean; drainage?: boolean };
}

export const loadState = (projectId: string) => call<LkState>('GET', `${lk(projectId)}/state`);

/** Как показать статус: черновик — жёлтой плашкой везде, где виден тег */
export function statusView(p: Pick<LkPosition, 'status' | 'approvedAt' | 'issuedAt'>): { label: string; tone: 'amber' | 'emerald' | 'sky' | 'slate' } {
  if (p.status === 'void') return { label: 'Снят', tone: 'slate' };
  if (!p.approvedAt) return { label: p.issuedAt ? 'Черновик · номер заморожен' : 'Черновик', tone: 'amber' };
  if (p.issuedAt) return { label: 'Выдан', tone: 'sky' };
  return { label: 'Утверждён', tone: 'emerald' };
}

export const SOURCE_TITLE: Record<string, string> = {
  xml: 'Из XML ВЕРОСА', manual: 'Вручную', questionnaire: 'Из опросного листа', 'kip-auto': 'Подобрано автоматически', registry: 'По реестру',
};

export const KIND_TITLE: Record<string, string> = {
  kp: 'Коммерческое предложение', questionnaire: 'Опросный лист', registry: 'Реестр', request: 'Запрос проектировщику', excel: 'Excel', json: 'JSON для Екуба',
};

/** Группы одинаковых предупреждений: одна отметка «видел» на группу */
export function groupWarnings(list: CheckIssue[]): Array<{ code: string; message: string; items: CheckIssue[] }> {
  const by = new Map<string, CheckIssue[]>();
  for (const i of list) (by.get(i.code) || by.set(i.code, []).get(i.code)!).push(i);
  return [...by.entries()].map(([code, items]) => ({ code, message: items[0].message, items }));
}

export const fmtDate = (s: string | null | undefined): string => {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '—' : `${d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}, ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
};

export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
