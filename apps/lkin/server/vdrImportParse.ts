/**
 * Разбор Excel-ВДР 2.0 при импорте реестра: многострочная шапка (EN + RU +
 * строка кодов), сопоставление колонок с полями строки, даты и текст ячеек.
 * Вынесено из server/routes/vdr.ts без изменений: маршрут вырос за предел
 * размера файла (scripts/test-architecture.ts, раздел 7).
 */
// ── Разбор Excel-ВДР 2.0: многострочная шапка, columnMap, extra ──
export const CORE_FIELDS: { field: string; match: RegExp }[] = [
  { field: 'vendor', match: /^vendor\s*$|^поставщик/i },
  { field: 'poNumber', match: /purchase\s*order|номер\s*заказа/i },
  { field: 'contractorNo', match: /contractor\s*document|номер\s*документа\s*поставщика|подрядчик.*номер/i },
  { field: 'ownerNo', match: /owner\s*document|номер\s*документа\s*заказчика/i },
  { field: 'vendorNo', match: /vendor\s*document\s*(no|number)/i },
  { field: 'titleEn', match: /english.*title|title.*english|на\s*англ/i },
  { field: 'titleRu', match: /russian.*title|title.*russian|на\s*рус/i },
  { field: 'vdrCode', match: /doc\.?\s*type|vdr\s*code|тип\s*док/i },
  { field: 'revision', match: /^rev|ревизия/i },
  { field: 'issueDate', match: /^date|^дата\s*$/i },
  { field: 'reasonForIssue', match: /reason|причина/i },
  { field: 'language', match: /language|язык/i },
  { field: 'equipmentTags', match: /tag\s*no|таговый|тег/i },
];

export function normColKey(s: string, idx: number): string {
  const base = String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return base || `col${idx}`;
}

export function parseDateCell(v: any): Date | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return isNaN(d.getTime()) ? null : d;
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    const yyyy = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(yyyy, Number(m[2]) - 1, Number(m[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export const cellStr = (v: any) => {
  if (v instanceof Date) return `${String(v.getDate()).padStart(2, '0')}.${String(v.getMonth() + 1).padStart(2, '0')}.${v.getFullYear()}`;
  if (typeof v === 'number' && v > 40000 && v < 60000 && Number.isInteger(v)) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  }
  return String(v ?? '').trim();
};

// Ищем шапку: строка, где ≥3 колонок совпали с ядром. Возвращаем маппинг,
// вторую строку заголовков (RU) и индекс начала данных (пропустив RU и строку кодов).
export function detectHeader(aoa: any[][]): null | {
  headerIdx: number; dataIdx: number;
  map: Record<number, string>;           // colIdx → core field
  columns: { idx: number; key: string; title: string; titleRu: string }[]; // ВСЕ колонки по порядку
} {
  for (let i = 0; i < Math.min(aoa.length, 15); i++) {
    const row = aoa[i] || [];
    const map: Record<number, string> = {};
    const used = new Set<string>();
    row.forEach((h, idx) => {
      const text = String(h ?? '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      for (const { field, match } of CORE_FIELDS) {
        if (!used.has(field) && match.test(text)) { map[idx] = field; used.add(field); break; }
      }
    });
    if (Object.keys(map).length < 3) continue;

    // Возможные строки-продолжения шапки: RU-названия и строка кодов (Flag|1|2|…)
    let dataIdx = i + 1;
    let ruRow: any[] = [];
    const looksLikeCodes = (r: any[]) => {
      const vals = (r || []).map(x => String(x ?? '').trim()).filter(Boolean);
      if (!vals.length) return false;
      const numeric = vals.filter(x => /^\d{1,2}$|^s\d[pa]$|^fa$|^flag$/i.test(x)).length;
      return numeric / vals.length > 0.6;
    };
    const looksLikeRu = (r: any[]) => {
      const vals = (r || []).map(x => String(x ?? '').trim()).filter(Boolean);
      if (vals.length < 3) return false;
      const cyr = vals.filter(x => /[А-Яа-я]/.test(x) && !/\d{4}/.test(x)).length;
      return cyr / vals.length > 0.6;
    };
    if (looksLikeRu(aoa[dataIdx])) { ruRow = aoa[dataIdx] || []; dataIdx++; }
    if (looksLikeCodes(aoa[dataIdx])) dataIdx++;

    const maxCols = Math.max(row.length, ruRow.length);
    const columns: { idx: number; key: string; title: string; titleRu: string }[] = [];
    for (let c = 0; c < maxCols; c++) {
      const en = String(row[c] ?? '').replace(/\s+/g, ' ').trim();
      const ru = String(ruRow[c] ?? '').replace(/\s+/g, ' ').trim();
      if (!en && !ru) continue;
      columns.push({ idx: c, key: normColKey(en || ru, c), title: en, titleRu: ru });
    }
    return { headerIdx: i, dataIdx, map, columns };
  }
  return null;
}

// Валидная строка данных (отсекает повторы шапки и мусор)
export function isDataRow(row: any[], map: Record<number, string>): boolean {
  const get = (f: string) => {
    const idx = Object.entries(map).find(([, v]) => v === f)?.[0];
    return idx == null ? '' : String(row[Number(idx)] ?? '').trim();
  };
  const no = get('contractorNo');
  if (/[A-Za-z0-9]/.test(no) && no.includes('-') && /\d/.test(no)) return true;
  const title = get('titleEn') || get('titleRu');
  const rev = get('revision');
  return /[A-Za-zА-Яа-я]{2,}/.test(title) && rev.length <= 4 && !/ревизия|revision/i.test(rev);
}
