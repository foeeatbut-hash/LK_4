// Задания мастера импорта документов (DocImportWizard): тип задания и чистые
// помощники — разбор страниц OCR, ревизия и теги выгрузки САПР, привязка
// источника. Вынесено из DocImportWizard.tsx без изменений, чтобы окно не
// перерастало планку размера (scripts/test-architecture.ts, раздел 7).

import type { SelectionProvenance } from '../lib/windowsFiles';
import type { EquipmentDocumentBinding } from '../../equipment/documentBindings';
import type { DraftResult } from '../import/types';
import { canonicalDocumentSourceFolder, equipmentDocumentRevisionFolder } from '../lib/equipmentDocumentBindings';
import { windowsFilesRequest } from '../lib/windowsFiles';
import {
  extractEquipmentXmlUnitTags, extractRevisionFromXml,
  type EquipmentSourceCandidate, type LocalEquipmentSourceBinding,
} from '../lib/equipmentSourcesLocal';
import { expandEquipmentUnitGroup } from '../../equipment/sourceXml';
import { autoFixTag, PERMISSIVE_TAG_POLICY } from '../../equipment/tagPolicy';

export interface FileJob {
  id: string;
  fileName: string;
  status: 'parsing' | 'ocr' | 'ready' | 'error' | 'imported';
  statusText?: string;
  provenance?: SelectionProvenance;
  sourceSha256?: string;
  sourceRevision?: string;
  sourceBinding?: EquipmentDocumentBinding;
  draft?: DraftResult;
  error?: string;
  /** Исходные данные PDF — нужны для запуска OCR по кнопке */
  pdfData?: ArrayBuffer;
  /** Исходные данные изображения (JPG/PNG/…) — OCR запускается сразу */
  imageData?: ArrayBuffer;
  scanPages?: number[];
  /** Диапазон страниц для OCR (напр. «1-5,8»); пусто = все сканы */
  pageRange?: string;
  /** Пиксельное улучшение скана (grayscale/контраст/бинаризация/deskew) */
  ocrEnhance?: boolean;
  /** Управление отменой текущего OCR */
  ocrController?: AbortController;
  /**
   * Разобранная выгрузка САПР: установки, моноблоки и блоки.
   *
   * Лежит отдельно от `draft`: распознавания здесь не было и обучать словарь
   * нечему — разбор точный, а не угаданный.
   *
   * `xml` — уже прочитанные байты файла: план источника XML строится прямо
   * в этом окне из них, без повторного выбора файла и папки (раньше второе
   * окно заново читало файл через Проводник Windows и обрывалось, если файл
   * пришёл не из него).
   */
  cad?: { units: any[]; blocks: number; xml: { base64: string; sha256: string; size: number; text: string } };
}

export interface LegacyMigrationCandidate {
  binding: LocalEquipmentSourceBinding;
  candidate: EquipmentSourceCandidate;
  locator?: SelectionProvenance['portableLocator'];
}

export const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'gif'];

// «1-5, 8» ∩ допустимые страницы; пусто/мусор → все допустимые
export function parsePageSelection(text: string | undefined, allowed: number[]): number[] {
  const t = (text || '').trim();
  if (!t) return allowed;
  const set = new Set<number>();
  for (const part of t.split(',')) {
    const m = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = +m[1], b = +m[2];
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) set.add(n);
    } else if (/^\d+$/.test(part.trim())) {
      set.add(+part.trim());
    }
  }
  const picked = allowed.filter(p => set.has(p));
  return picked.length ? picked : allowed;
}

export const CAD_REVISION_ORDER = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

export function isJobSelectable(job: FileJob): boolean {
  if (job.status !== 'ready') return false;
  const count = job.cad ? job.cad.blocks : (job.draft?.items.length || 0);
  return count > 0;
}

export function resolveCadRevision(job: FileJob): string {
  const xmlRevision = job.cad?.xml.text ? extractRevisionFromXml(job.cad.xml.text) || '' : '';
  const base = job.provenance?.sourceFolder?.relativePath ? `${job.provenance.sourceFolder.relativePath.replace(/\/$/u, '')}/` : '';
  const filePath = job.provenance?.fileRef?.relativePath || '';
  const rest = base && filePath.startsWith(base) ? filePath.slice(base.length).split('/') : [];
  const folderRevision = rest.length > 1 ? rest[0] : '';
  return xmlRevision || folderRevision || 'A';
}

export function resolveCadTags(job: FileJob): string[] {
  if (!job.cad) return [];
  const extracted = extractEquipmentXmlUnitTags(job.cad.xml.text);
  const normalize = (value: unknown) => {
    const text = String(value || '').trim();
    return autoFixTag(text, PERMISSIVE_TAG_POLICY)?.identifier || text;
  };
  const primaryUnitNames = job.cad.units.map((u: any) => normalize(u?.name)).filter(Boolean);
  const fromInitialUnits = job.cad.units
    .flatMap((u: any) => [u?.name, ...(Array.isArray(u?.tags) ? u.tags : [])])
    .map(normalize)
    .filter(Boolean);
  const rawNames = Array.from(new Set(primaryUnitNames.length === 1 ? primaryUnitNames : [...fromInitialUnits, ...extracted]));
  const groups = rawNames.map(name => ({ name, members: expandEquipmentUnitGroup(name) }));
  const groupMembers = groups.flatMap(g => g.members);
  const uniqueNames = Array.from(new Set(groups.flatMap(g => g.members.length ? g.members : [g.name])));
  const suggested = job.provenance?.suggestedTag;
  const suggestedTag = suggested && (!uniqueNames.length || uniqueNames.includes(suggested)) ? suggested : '';
  const firstTag = suggestedTag || uniqueNames[0] || '';
  return groupMembers.length ? groupMembers : firstTag ? [firstTag] : [];
}

export async function documentSourceProvenance(provenance: SelectionProvenance): Promise<SelectionProvenance> {
  if (!provenance.sourceFolder || !provenance.fileRef) return provenance;
  const canonical = canonicalDocumentSourceFolder(provenance.sourceFolder, provenance.fileRef);
  if (canonical.sourceFolder.relativePath === provenance.sourceFolder.relativePath) return provenance;
  try {
    const resolved = await windowsFilesRequest<SelectionProvenance>({
      action: 'selectionProvenance', ref: canonical.sourceFolder, fileRef: provenance.fileRef,
    });
    if (resolved.ok) return { ...resolved.data, ...(provenance.suggestedTag ? { suggestedTag: provenance.suggestedTag } : {}) };
  } catch { /* Привязка необязательна: при её ошибке разбор файла продолжается. */ }
  // Сохраняем локальный поиск, если общий locator для родительской папки получить не удалось.
  return { ...provenance, sourceFolder: canonical.sourceFolder, portableLocator: undefined, folderKey: undefined };
}

export function revisionFromSource(file: File, provenance: SelectionProvenance): string {
  const sourcePath = provenance.sourceFolder?.relativePath.replace(/\\/gu, '/') || '';
  const filePath = provenance.fileRef?.relativePath.replace(/\\/gu, '/') || '';
  const rest = filePath.startsWith(sourcePath ? `${sourcePath}/` : '') ? filePath.slice(sourcePath ? sourcePath.length + 1 : 0).split('/').filter(Boolean) : [];
  const folderRevision = rest.length > 1 ? rest[0] : '';
  if (equipmentDocumentRevisionFolder(folderRevision)) return folderRevision;
  return file.lastModified ? new Date(file.lastModified).toISOString() : 'без ревизии';
}
