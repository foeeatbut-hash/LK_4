import type { FieldSource, HvacSystem, HvacSystemKind } from '../types/hvac';
import { parseFlexibleNumber } from './projectData';

/**
 * Имя файла шаблона ХОВС по ГОСТ 21.602-2016.
 */
export const HOVS_TEMPLATE_FILENAME = 'Shablon_HOVS_GOST_VEZA.xlsx';

/**
 * Колонки таблицы ХОВС (Характеристика отопительно-вентиляционных систем)
 * по ГОСТ 21.602-2016.
 */
export const HOVS_COLUMNS = [
  'Обозначение системы',
  'Наименование системы',
  'Расход воздуха, м³/ч',
  'Полное давление, Па',
  'Мощность нагрева, кВт',
  'Мощность охлаждения, кВт',
  'Установленная мощность, кВт',
  'Примечание',
] as const;

export interface HovsTemplateRow {
  tag: string;
  name: string;
  airflowM3h: number | '';
  pressurePa: number | '';
  heatKw: number | '';
  coolKw: number | '';
  installedPowerKw: number | '';
  note: string;
}

export const SAMPLE_HOVS_ROWS: HovsTemplateRow[] = [
  {
    tag: 'П1',
    name: 'Приточная общеобменная (основной корпус)',
    airflowM3h: 12000,
    pressurePa: 420,
    heatKw: 145,
    coolKw: 68,
    installedPowerKw: 5.5,
    note: 'Венткамера №1, водяной нагреватель, рекуператор',
  },
  {
    tag: 'В1',
    name: 'Вытяжная общеобменная (основной корпус)',
    airflowM3h: 11200,
    pressurePa: 360,
    heatKw: '',
    coolKw: '',
    installedPowerKw: 4.0,
    note: 'Кровля, стакан СТАМ, частотный преобразователь',
  },
  {
    tag: 'ПВ1',
    name: 'Приточно-вытяжная с роторным рекуператором',
    airflowM3h: 6800,
    pressurePa: 380,
    heatKw: 42,
    coolKw: 34,
    installedPowerKw: 3.2,
    note: 'Технический этаж, уличное исполнение У1',
  },
  {
    tag: 'П2',
    name: 'Приточная (входная группа и холл)',
    airflowM3h: 4500,
    pressurePa: 320,
    heatKw: 54,
    coolKw: 28,
    installedPowerKw: 2.2,
    note: 'Венткамера №2, электрический догрев',
  },
  {
    tag: 'В2',
    name: 'Вытяжная (санузлы и технические зоны)',
    airflowM3h: 1200,
    pressurePa: 240,
    heatKw: '',
    coolKw: '',
    installedPowerKw: 0.55,
    note: 'Кровля, радиальный вентилятор',
  },
];

export const SAMPLE_HOVS_TSV = [
  HOVS_COLUMNS.join('\t'),
  ...SAMPLE_HOVS_ROWS.map((r) =>
    [
      r.tag,
      r.name,
      r.airflowM3h,
      r.pressurePa,
      r.heatKw,
      r.coolKw,
      r.installedPowerKw,
      r.note,
    ].join('\t'),
  ),
].join('\n');

// ---------------------------------------------------------------------------
// Minimal pure-TS ZIP writer (stored entries, valid CRC-32 + UTF-8 flag)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();

interface ZipInputEntry {
  name: string;
  data: Uint8Array;
}

function buildStoredZip(entries: ZipInputEntry[]): Uint8Array {
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (stored)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Stored
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Start disk
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // Comment length

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const p of localParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  for (const p of centralParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  out.set(eocd, cursor);
  return out;
}

// ---------------------------------------------------------------------------
// Minimal OOXML .xlsx generator (ГОСТ 21.602-2016 ХОВС)
// ---------------------------------------------------------------------------

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetters(idx: number): string {
  let n = idx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildWorksheetXml(rows: HovsTemplateRow[]): string {
  const colWidths = [22, 42, 22, 22, 22, 24, 26, 44];
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const xmlRows: string[] = [];

  // Row 1: header
  const headerCells = HOVS_COLUMNS.map((label, ci) => {
    const ref = `${colIndexToLetters(ci)}1`;
    return `<c r="${ref}" s="1" t="inlineStr"><is><t>${escapeXml(label)}</t></is></c>`;
  }).join('');
  xmlRows.push(`<row r="1" ht="28" customHeight="1">${headerCells}</row>`);

  // Data rows
  rows.forEach((row, rIdx) => {
    const rowNum = rIdx + 2;
    const values: (string | number)[] = [
      row.tag,
      row.name,
      row.airflowM3h,
      row.pressurePa,
      row.heatKw,
      row.coolKw,
      row.installedPowerKw,
      row.note,
    ];
    const cellsXml = values
      .map((val, ci) => {
        const ref = `${colIndexToLetters(ci)}${rowNum}`;
        if (typeof val === 'number' && Number.isFinite(val)) {
          return `<c r="${ref}" s="3"><v>${val}</v></c>`;
        }
        const str = String(val ?? '');
        if (!str) {
          return `<c r="${ref}" s="2"/>`;
        }
        return `<c r="${ref}" s="2" t="inlineStr"><is><t>${escapeXml(str)}</t></is></c>`;
      })
      .join('');
    xmlRows.push(`<row r="${rowNum}" ht="20" customHeight="1">${cellsXml}</row>`);
  });

  const lastRef = `${colIndexToLetters(HOVS_COLUMNS.length - 1)}${rows.length + 1}`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${lastRef}"/>` +
    '<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="20"/>' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${xmlRows.join('')}</sheetData>` +
    '</worksheet>'
  );
}

/**
 * Генерирует валидный бинарный файл Excel (.xlsx) шаблона ХОВС по ГОСТ 21.602-2016
 * без внешних зависимостей.
 */
export function buildHovsTemplateXlsx(rows: HovsTemplateRow[] = SAMPLE_HOVS_ROWS): Uint8Array {
  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="ХОВС ГОСТ 21.602-2016" sheetId="1" r:id="rId1"/>' +
    '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F4E27"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F3EA"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border>' +
    '<left style="thin"><color rgb="FFD0D7D2"/></left>' +
    '<right style="thin"><color rgb="FFD0D7D2"/></right>' +
    '<top style="thin"><color rgb="FFD0D7D2"/></top>' +
    '<bottom style="thin"><color rgb="FFD0D7D2"/></bottom>' +
    '<diagonal/>' +
    '</border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  const sheet1Xml = buildWorksheetXml(rows);

  return buildStoredZip([
    { name: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: textEncoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: textEncoder.encode(sheet1Xml) },
  ]);
}

/**
 * Скачивает в браузере готовый Excel-шаблон ХОВС (Shablon_HOVS_GOST_VEZA.xlsx).
 */
export function downloadHovsTemplateXlsx(): void {
  const bytes = buildHovsTemplateXlsx();
  const blob = new Blob([bytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = HOVS_TEMPLATE_FILENAME;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Pure-TS ZIP reader + XLSX / CSV / TSV / pasted text parser
// ---------------------------------------------------------------------------

const MAX_HOVS_COLS = 256;
const MAX_HOVS_ROWS = 10_000;
const MAX_INFLATED_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_INFLATED_TOTAL_BYTES = 50 * 1024 * 1024;

function isNeededXlsxEntry(name: string): boolean {
  return (
    name === 'xl/workbook.xml' ||
    name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml' ||
    /^xl\/worksheets\/.+\.xml$/i.test(name)
  );
}

async function inflateRaw(
  compressed: Uint8Array,
  maxBytes: number = MAX_INFLATED_ENTRY_BYTES,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Браузер не поддерживает распаковку сжатых .xlsx файлов.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  let aborted = false;

  // Read and write concurrently to avoid Web Streams backpressure deadlock on sheets >64 KB
  const writePromise = (async () => {
    try {
      await writer.write(compressed as unknown as BufferSource);
      await writer.close();
    } catch (err) {
      if (!aborted) throw err;
    }
  })();

  const readPromise = (async () => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.length;
        if (total > maxBytes) {
          aborted = true;
          await reader.cancel().catch(() => {});
          throw new Error('Превышен допустимый размер распакованного .xlsx файла.');
        }
        chunks.push(value);
      }
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const ch of chunks) {
      out.set(ch, pos);
      pos += ch.length;
    }
    return out;
  })();

  const [, out] = await Promise.all([writePromise, readPromise]);
  return out;
}

async function readZipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8');

  // Find End of Central Directory (0x06054b50) scanning backwards
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('Файл не является корректным архивом .xlsx.');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const result = new Map<string, Uint8Array>();
  let totalInflated = 0;

  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    if (pos + 46 + nameLen > bytes.length) break;
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (!isNeededXlsxEntry(name)) continue;

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart < 0 || dataStart + compSize > bytes.length) {
      continue;
    }
    const raw = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      if (raw.length > MAX_INFLATED_ENTRY_BYTES || totalInflated + raw.length > MAX_INFLATED_TOTAL_BYTES) {
        throw new Error('Превышен допустимый размер распакованного .xlsx файла.');
      }
      totalInflated += raw.length;
      result.set(name, raw);
    } else if (method === 8) {
      const remainingBudget = Math.min(
        MAX_INFLATED_ENTRY_BYTES,
        MAX_INFLATED_TOTAL_BYTES - totalInflated,
      );
      if (remainingBudget <= 0) {
        throw new Error('Превышен допустимый размер распакованного .xlsx файла.');
      }
      const inflated = await inflateRaw(raw, remainingBudget);
      totalInflated += inflated.length;
      result.set(name, inflated);
    }
  }

  return result;
}

function unescapeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function lettersToColIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStringsXml(xml: string): string[] {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const items = Array.from(doc.getElementsByTagName('si'));
    return items.map((si) => {
      const ts = Array.from(si.getElementsByTagName('t'));
      return ts.map((t) => t.textContent ?? '').join('');
    });
  }
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1];
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      parts.push(unescapeXmlEntities(tm[1]));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function isTagBoundary(ch: string | undefined): boolean {
  return ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function findNextOpenTag(src: string, tagName: string, fromPos: number): number {
  const needle = '<' + tagName;
  let pos = fromPos;
  while (pos < src.length) {
    const idx = src.indexOf(needle, pos);
    if (idx < 0) return -1;
    if (isTagBoundary(src[idx + needle.length])) return idx;
    pos = idx + needle.length;
  }
  return -1;
}

function extractFirstTagText(src: string, tagName: string): string | null {
  const openIdx = findNextOpenTag(src, tagName, 0);
  if (openIdx < 0) return null;
  const tagEnd = src.indexOf('>', openIdx + tagName.length + 1);
  if (tagEnd < 0 || src[tagEnd - 1] === '/') return null;
  const closeTag = '</' + tagName + '>';
  const closeIdx = src.indexOf(closeTag, tagEnd + 1);
  if (closeIdx < 0) return null;
  return src.slice(tagEnd + 1, closeIdx);
}

function extractAllTagTexts(src: string, tagName: string): string[] {
  const out: string[] = [];
  const closeTag = '</' + tagName + '>';
  let pos = 0;
  while (pos < src.length) {
    const openIdx = findNextOpenTag(src, tagName, pos);
    if (openIdx < 0) break;
    const tagEnd = src.indexOf('>', openIdx + tagName.length + 1);
    if (tagEnd < 0) break;
    if (src[tagEnd - 1] === '/') {
      pos = tagEnd + 1;
      continue;
    }
    const closeIdx = src.indexOf(closeTag, tagEnd + 1);
    if (closeIdx < 0) break;
    out.push(src.slice(tagEnd + 1, closeIdx));
    pos = closeIdx + closeTag.length;
  }
  return out;
}

function parseSheetXmlToGrid(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const rowNodes = Array.from(doc.getElementsByTagName('row'));
    for (const rowNode of rowNodes) {
      if (rows.length >= MAX_HOVS_ROWS) break;
      const cells: string[] = [];
      const cNodes = Array.from(rowNode.getElementsByTagName('c'));
      let fallbackCol = 0;
      for (const c of cNodes) {
        const ref = c.getAttribute('r') ?? '';
        const colMatch = ref.match(/^([A-Z]+)\d+$/i);
        if (colMatch && colMatch[1].length > 3) continue;
        const colIdx = colMatch ? lettersToColIndex(colMatch[1].toUpperCase()) : fallbackCol;
        if (colIdx < 0 || colIdx >= MAX_HOVS_COLS) continue;
        fallbackCol = colIdx + 1;

        const t = c.getAttribute('t') ?? '';
        let val = '';
        if (t === 's') {
          const vNode = c.getElementsByTagName('v')[0];
          const idx = Number(vNode?.textContent ?? '');
          val = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
        } else if (t === 'inlineStr') {
          const tNodes = Array.from(c.getElementsByTagName('t'));
          val = tNodes.map((n) => n.textContent ?? '').join('');
        } else {
          const vNode = c.getElementsByTagName('v')[0];
          val = vNode?.textContent ?? '';
        }
        while (cells.length < colIdx) cells.push('');
        cells[colIdx] = val.trim();
      }
      if (cells.some((x) => x !== '')) {
        rows.push(cells);
      }
    }
    return rows;
  }

  // Fallback linear single-pass indexOf-based XML scanner (e.g., Node environment without DOMParser)
  let rowPos = 0;
  while (rowPos < xml.length && rows.length < MAX_HOVS_ROWS) {
    const rowStart = findNextOpenTag(xml, 'row', rowPos);
    if (rowStart < 0) break;
    const rowTagEnd = xml.indexOf('>', rowStart + 4);
    if (rowTagEnd < 0) break;
    if (xml[rowTagEnd - 1] === '/') {
      rowPos = rowTagEnd + 1;
      continue;
    }
    const rowClose = xml.indexOf('</row>', rowTagEnd + 1);
    if (rowClose < 0) break;

    const rowInner = xml.slice(rowTagEnd + 1, rowClose);
    rowPos = rowClose + 6;

    const cells: string[] = [];
    let cPos = 0;
    let fallbackCol = 0;
    while (cPos < rowInner.length) {
      const cStart = findNextOpenTag(rowInner, 'c', cPos);
      if (cStart < 0) break;
      const cTagEnd = rowInner.indexOf('>', cStart + 2);
      if (cTagEnd < 0) break;

      let attrs: string;
      let body = '';
      if (rowInner[cTagEnd - 1] === '/') {
        attrs = rowInner.slice(cStart + 2, cTagEnd - 1);
        cPos = cTagEnd + 1;
      } else {
        attrs = rowInner.slice(cStart + 2, cTagEnd);
        const cClose = rowInner.indexOf('</c>', cTagEnd + 1);
        if (cClose < 0) break;
        body = rowInner.slice(cTagEnd + 1, cClose);
        cPos = cClose + 4;
      }

      const rMatch = attrs.match(/\br=["']([A-Z]+)\d+["']/i);
      if (rMatch && rMatch[1].length > 3) continue;
      const colIdx = rMatch ? lettersToColIndex(rMatch[1].toUpperCase()) : fallbackCol;
      if (colIdx < 0 || colIdx >= MAX_HOVS_COLS) continue;
      fallbackCol = colIdx + 1;

      const tMatch = attrs.match(/\bt=["']([^"']+)["']/);
      const t = tMatch ? tMatch[1] : '';
      let val = '';
      if (t === 's') {
        const rawV = extractFirstTagText(body, 'v');
        const idx = Number(rawV !== null ? rawV.trim() : '');
        val = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
      } else if (t === 'inlineStr') {
        val = extractAllTagTexts(body, 't').map(unescapeXmlEntities).join('');
      } else {
        const rawV = extractFirstTagText(body, 'v');
        val = rawV !== null ? unescapeXmlEntities(rawV) : '';
      }
      while (cells.length < colIdx) cells.push('');
      cells[colIdx] = val.trim();
    }
    if (cells.some((x) => x !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

function resolveFirstSheetPath(entries: Map<string, Uint8Array>): string | null {
  const decoder = new TextDecoder('utf-8');
  const wbBytes = entries.get('xl/workbook.xml');
  const relsBytes = entries.get('xl/_rels/workbook.xml.rels');
  if (wbBytes && relsBytes) {
    const wbXml = decoder.decode(wbBytes);
    const relsXml = decoder.decode(relsBytes);
    const rIdMatch = wbXml.match(/<sheet\b[^>]*r:id=["']([^"']+)["']/);
    if (rIdMatch) {
      const rId = rIdMatch[1];
      const relTagRe = /<Relationship\b([^>]*)\/?>/g;
      let relTagMatch: RegExpExecArray | null;
      while ((relTagMatch = relTagRe.exec(relsXml)) !== null) {
        const attrs = relTagMatch[1];
        const idMatch = attrs.match(/\bId=["']([^"']+)["']/);
        if (idMatch && idMatch[1] === rId) {
          const targetMatch = attrs.match(/\bTarget=["']([^"']+)["']/);
          if (targetMatch) {
            const target = targetMatch[1].replace(/^\/+/, '');
            const full = target.startsWith('xl/') ? target : `xl/${target}`;
            if (entries.has(full)) return full;
          }
          break;
        }
      }
    }
  }
  if (entries.has('xl/worksheets/sheet1.xml')) return 'xl/worksheets/sheet1.xml';
  for (const key of entries.keys()) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) return key;
  }
  return null;
}

export async function parseXlsxBufferToGrid(buffer: ArrayBuffer): Promise<string[][]> {
  const entries = await readZipEntries(buffer);
  const decoder = new TextDecoder('utf-8');

  const sharedStringsBytes = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsBytes
    ? parseSharedStringsXml(decoder.decode(sharedStringsBytes))
    : [];

  const sheetPath = resolveFirstSheetPath(entries);
  if (!sheetPath) {
    throw new Error('В файле .xlsx не найден лист с данными.');
  }
  const sheetBytes = entries.get(sheetPath);
  if (!sheetBytes) {
    throw new Error('Не удалось прочитать лист из файла .xlsx.');
  }
  return parseSheetXmlToGrid(decoder.decode(sheetBytes), sharedStrings);
}

// ---------------------------------------------------------------------------
// Delimited text (CSV/TSV/Excel clipboard) -> 2D grid
// ---------------------------------------------------------------------------

function detectDelimiter(text: string): string {
  let inQuotes = false;
  let seenTabs = 0;
  let seenSemicolons = 0;
  let records = 0;
  for (let i = 0; i < text.length && records < 5; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\t') seenTabs += 1;
      else if (ch === ';') seenSemicolons += 1;
      else if (ch === '\n') records += 1;
    }
  }
  return seenTabs > 0 ? '\t' : seenSemicolons > 0 ? ';' : ',';
}

function parseDelimitedTextToGrid(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  const sep = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      row.push(cur.trim());
      cur = '';
    } else if ((ch === '\r' || ch === '\n') && !inQuotes) {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(cur.trim());
      cur = '';
      if (row.some((c) => c !== '')) {
        rows.push(row);
        if (rows.length >= MAX_HOVS_ROWS) {
          return rows;
        }
      }
      row = [];
    } else {
      cur += ch;
    }
  }

  row.push(cur.trim());
  if (row.some((c) => c !== '') && rows.length < MAX_HOVS_ROWS) {
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// ГОСТ ХОВС column recognition -> HvacSystem[]
// ---------------------------------------------------------------------------

export function inferHovsSystemKind(tag: string, name = ''): HvacSystemKind {
  const t = tag.trim().toLowerCase();
  const n = name.trim().toLowerCase();
  const combined = `${t} ${n}`;
  if (/^пв|приточно-вытяж|рекуп/.test(combined)) return 'supplyExhaust';
  if (/^ду|дымоудал|дым/.test(combined)) return 'smoke';
  if (/^пд|подпор/.test(combined)) return 'pressurization';
  if (/^вз|завес|местн/.test(combined)) return 'local';
  if (/^в[0-9.\-_ ]|^ве|вытяж/.test(t) || /вытяж/.test(n)) return 'exhaust';
  if (/^п[0-9.\-_ ]|^к[0-9.\-_ ]|^х[0-9.\-_ ]|приточ|кондиц|холод/.test(combined)) return 'supply';
  return 'supply';
}

interface HovsColumnMap {
  tag: number;
  name: number;
  airflow: number;
  pressure: number;
  heat: number;
  cool: number;
  installed: number;
  note: number;
}

function looksLikeHovsHeader(cells: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  const hasKeywords =
    /(обозначен|марка|система|наименован|расход|давлен|напор|мощност|нагрев|охлажд|примечан)/.test(
      joined,
    );
  if (!hasKeywords) return false;
  // Header row should not look like a data row with numeric airflow
  const nonEmpty = cells.filter((c) => c.trim().length > 0);
  const pureNumericCount = nonEmpty.filter((c) => /^\s*\d+([.,]\d+)?\s*$/.test(c)).length;
  return pureNumericCount === 0;
}

function detectHovsColumns(headerCells: string[]): HovsColumnMap {
  const norm = headerCells.map((c) => c.trim().toLowerCase());
  const findCol = (re: RegExp, exclude: number[] = []): number =>
    norm.findIndex((c, i) => !exclude.includes(i) && re.test(c));

  const tag = findCol(/обозначен|марка|^систем/);
  const tagIdx = tag >= 0 ? tag : 0;

  const name = findCol(/наименован|назначен|^тип/, [tagIdx]);
  const airflow = findCol(/расход|^l\b|l,|м³\/ч|м3\/ч|производ/, [tagIdx]);
  const pressure = findCol(/давлен|напор|pсв|(?<![а-яёa-z0-9])па(?![а-яёa-z0-9])/, [tagIdx]);
  const heat = findCol(/нагрев|qнагр|тепл/, [tagIdx]);
  const cool = findCol(/охлажд|qохл|холод/, [tagIdx]);
  const installed = findCol(/установлен|электр|двигат/, [tagIdx]);
  const note = findCol(/примечан|место|коммент|описан/, [tagIdx]);

  return {
    tag: tagIdx,
    name,
    airflow,
    pressure,
    heat,
    cool,
    installed,
    note,
  };
}

const DEFAULT_HOVS_COLUMNS: HovsColumnMap = {
  tag: 0,
  name: 1,
  airflow: 2,
  pressure: 3,
  heat: 4,
  cool: 5,
  installed: 6,
  note: 7,
};

export interface ParseHovsResult {
  systems: HvacSystem[];
  skippedLines: number;
  format: 'xlsx' | 'text';
  warnings: string[];
}

function gridToHovsSystems(
  grid: string[][],
  projectId: string,
  sourceLabel: string,
  format: 'xlsx' | 'text',
): ParseHovsResult {
  const systems: HvacSystem[] = [];
  const warnings: string[] = [];
  let skippedLines = 0;

  if (grid.length === 0) {
    return { systems, skippedLines, format, warnings };
  }

  let colMap: HovsColumnMap = DEFAULT_HOVS_COLUMNS;
  let startRow = 0;

  // Scan first 3 rows to detect ГОСТ ХОВС header
  const scanLimit = Math.min(3, grid.length);
  for (let r = 0; r < scanLimit; r++) {
    if (looksLikeHovsHeader(grid[r])) {
      colMap = detectHovsColumns(grid[r]);
      startRow = r + 1;
      break;
    }
  }

  const src: FieldSource = { kind: 'file', label: sourceLabel };
  const stamp = Date.now();

  for (let r = startRow; r < grid.length; r++) {
    const cells = grid[r];
    if (!cells || cells.every((c) => !c.trim())) continue;

    // Skip sub-header / column-numbering rows like "1 | 2 | 3 | 4 | ..."
    if (cells.every((c) => !c.trim() || /^\d+$/.test(c.trim()))) {
      skippedLines += 1;
      continue;
    }

    const tag = (cells[colMap.tag] ?? '').trim();
    if (!tag || /^(итого|всего|обозначение)$/i.test(tag)) {
      skippedLines += 1;
      continue;
    }

    const name = colMap.name >= 0 ? (cells[colMap.name] ?? '').trim() : '';
    const airflow = colMap.airflow >= 0 ? parseFlexibleNumber(cells[colMap.airflow]) : undefined;
    const pressure = colMap.pressure >= 0 ? parseFlexibleNumber(cells[colMap.pressure]) : undefined;
    const heatKw = colMap.heat >= 0 ? parseFlexibleNumber(cells[colMap.heat]) : undefined;
    const coolKw = colMap.cool >= 0 ? parseFlexibleNumber(cells[colMap.cool]) : undefined;
    const installedKw =
      colMap.installed >= 0 ? parseFlexibleNumber(cells[colMap.installed]) : undefined;
    const note = colMap.note >= 0 ? (cells[colMap.note] ?? '').trim() : '';

    const placeParts = [
      name,
      installedKw !== undefined ? `Pуст = ${installedKw} кВт` : '',
      note,
    ].filter(Boolean);

    systems.push({
      id: `sys-hovs-${stamp}-${r}`,
      projectId,
      tag,
      kind: inferHovsSystemKind(tag, name),
      rooms: [],
      place: placeParts.length > 0 ? placeParts.join(' · ') : undefined,
      airflowM3h:
        airflow !== undefined ? { value: airflow, unit: 'м³/ч', source: src } : undefined,
      pressurePa:
        pressure !== undefined ? { value: pressure, unit: 'Па', source: src } : undefined,
      heatKw: heatKw !== undefined ? { value: heatKw, unit: 'кВт', source: src } : undefined,
      coolKw: coolKw !== undefined ? { value: coolKw, unit: 'кВт', source: src } : undefined,
    });
  }

  return { systems, skippedLines, format, warnings };
}

function isZipMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const b = new Uint8Array(buffer, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

/**
 * Распознаёт таблицу ХОВС (ГОСТ 21.602-2016) из файла `.xlsx`, `.csv`/`.tsv`
 * или вставленного текста Excel и возвращает массив систем `HvacSystem[]`.
 */
export async function parseHovsFileOrText(
  fileOrText: File | string,
  projectId: string,
  sourceLabel?: string,
): Promise<ParseHovsResult> {
  if (typeof fileOrText === 'string') {
    const grid = parseDelimitedTextToGrid(fileOrText);
    return gridToHovsSystems(grid, projectId, sourceLabel ?? 'вставка Excel', 'text');
  }

  const label = sourceLabel ?? fileOrText.name;
  const buffer = await fileOrText.arrayBuffer();
  const isXlsx = /\.xlsx$/i.test(fileOrText.name) || isZipMagic(buffer);

  if (isXlsx) {
    const grid = await parseXlsxBufferToGrid(buffer);
    return gridToHovsSystems(grid, projectId, label, 'xlsx');
  }

  // CSV / TSV / TXT with UTF-8 + windows-1251 fallback for Russian Excel exports
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1251').decode(buffer);
    } catch {
      // Keep UTF-8 text if windows-1251 is unavailable
    }
  }
  const grid = parseDelimitedTextToGrid(text);
  return gridToHovsSystems(grid, projectId, label, 'text');
}
