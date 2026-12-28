/** Файл Excel загрузки тегов: собрать шаблон и прочитать заполненный. О проекте и базе здесь не знают. */
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { MAX_LOAD_ROWS, type RestRow, type SheetBase, type SheetColumns, type SheetItem, type SheetRow } from '../../shared/tags/excel.js';
import { AppError } from '../context.js';

export type BuildRow = Pick<RestRow, 'unit' | 'name' | 'no' | 'tag' | 'id' | 'why'> & Partial<Pick<SheetItem, 'own' | 'spec' | 'at'>>;
export interface BuildInput {
  project: { id: string; code: string; name: string };
  rows: BuildRow[];
  /** Значения на момент выгрузки, уходят на скрытый лист */
  base: SheetBase;
  /** Показать серый столбец «Тег компании» */
  own: boolean;
  /** Файл «Осталось исправить»: последним видимым столбцом причина */
  rest: boolean;
}
export interface ReadSheet {
  /** Выгружен отсюда: скрытый лист на месте */
  ours: boolean;
  projectId: string;
  projectName: string;
  heads: string[];
  columns: SheetColumns;
  rows: SheetRow[];
  base: SheetBase;
  sample: string[][];
}
const SHEET = 'Теги', HELP = 'Как заполнять', HIDDEN = '_lk', MARK = 'lkin-tags', VERSION = 1, ID_HEAD = 'Код строки', UNIT_ROW = 'Установка';
const MAX_BYTES = 20_000_000;
const tooManyRows = () => new AppError(413, 'В файле больше 20 000 строк');
const damaged = () => new AppError(400, 'Шаблон повреждён или устарел. Скачайте новый шаблон в «Тегах»');
const MAX_UNZIPPED = 300 * 1024 * 1024;
const HELP_LINES = [
  'Заполняйте жёлтый столбец «Тег элемента». В строке «Установка» это тег самой установки.',
  'Пустая ячейка ничего не меняет.',
  'Напишите СНЯТЬ, чтобы убрать тег.',
  'Тег, начатый с «_» (например, _KT10), дополнится тегом установки.',
  'Строки можно сортировать и удалять: из программы ничего не удалится.',
  'Новые строки дописывайте снизу — новый элемент заведётся в установке.',
  'Столбец «№» нужен, когда одинаковых элементов в установке несколько.',
  'Скрытый столбец не трогайте: по нему строки находятся в программе.',
];

export async function buildSheet(input: BuildInput): Promise<Buffer> {
  const { rows, project, base } = input, wb = new ExcelJS.Workbook();
  if (rows.length > MAX_LOAD_ROWS) throw tooManyRows();
  const font = { name: 'Arial', size: 10 };
  const solid = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  type Col = { head: string; width: number; get: (r: BuildRow) => string | undefined; style?: Partial<ExcelJS.Style> };
  const grey = { font: { ...font, color: { argb: 'FF808080' } } };
  const cols = ([
    { head: 'Тег установки', width: 18, get: (r) => r.unit },
    { head: 'Элемент', width: 36, get: (r) => r.name },
    { head: '№', width: 6, get: (r) => r.no },
    rows.some((r) => r.at) && { head: 'Стоит у', width: 24, get: (r) => r.at },
    { head: 'Тег элемента', width: 26, get: (r) => r.tag, style: { fill: solid('FFFFF6CC') } },
    input.own && { head: 'Тег компании', width: 24, get: (r) => r.own, style: grey },
    rows.some((r) => r.spec) && { head: 'Характеристика', width: 32, get: (r) => r.spec, style: grey },
    input.rest && { head: 'Что исправить', width: 48, get: (r) => r.why, style: { font: { ...font, color: { argb: 'FFC00000' } } } },
    { head: ID_HEAD, width: 14, get: (r) => r.id },
  ] as (Col | false | undefined)[]).filter((c): c is Col => !!c);

  const ws = wb.addWorksheet(SHEET, { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  // Формат «текст» на весь столбец: и в дописанных строках Excel не превратит 01 в 1
  ws.columns = cols.map((c) => ({ width: c.width, hidden: c.head === ID_HEAD, style: { numFmt: '@', font } }));
  const head: Partial<ExcelJS.Style> = { numFmt: '@', font: { ...font, bold: true }, fill: solid('FFD9E1F2'), alignment: { vertical: 'middle' }, border: { bottom: { style: 'thin' } } };
  cols.forEach((c, i) => { const cell = ws.getCell(1, i + 1); cell.value = c.head; cell.style = head; });
  // Стили общие на все строки: отдельный объект на ячейку тормозит тысячи строк
  const plain = cols.map((c): Partial<ExcelJS.Style> => ({ numFmt: '@', font, ...c.style }));
  const top = plain.map((s): Partial<ExcelJS.Style> => ({ ...s, font: { ...s.font, bold: true }, fill: s.fill ?? solid('FFEDEDED') }));
  rows.forEach((r, n) => {
    const row = ws.getRow(n + 2), styles = r.name === UNIT_ROW ? top : plain;
    cols.forEach((c, i) => { const cell = row.getCell(i + 1); cell.value = c.get(r) || null; cell.style = styles[i]; });
  });
  // Фильтр захватывает и скрытый столбец: иначе сортировка из фильтра оторвёт коды от своих строк
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: cols.length } };

  const help = wb.addWorksheet(HELP);
  help.getColumn(1).width = 95;
  HELP_LINES.forEach((t) => { help.addRow([t]).font = font; });
  const lk = wb.addWorksheet(HIDDEN, { state: 'veryHidden' });
  lk.addRow([MARK, VERSION, project.id, project.code, project.name]);
  for (const id of new Set(rows.map((r) => r.id))) {
    const b = Object.hasOwn(base, id) ? base[id] : undefined;
    if (b) lk.addRow([id, b.unit, b.name, b.no, b.tag]);
  }
  wb.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible', x: 0, y: 0, width: 20000, height: 12000 }];
  const bytes = Buffer.from(await wb.xlsx.writeBuffer());
  if (bytes.length > MAX_BYTES) throw new AppError(413, 'Шаблон больше 20 МБ. Выберите меньше позиций');
  return bytes;
}

function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim();
  if (typeof v === 'number') return String(Number(v.toPrecision(15)));
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10).split('-').reverse().join('.');
  if (typeof v !== 'object') return String(v);
  const o = v as { richText?: { text: string }[]; text?: unknown; result?: unknown };
  if (o.richText) return text(o.richText.map((p) => p.text).join(''));
  return text('text' in o ? o.text : o.result); // ссылка или формула; у ошибки нет ни того ни другого
}

/** Заполненные ячейки строки по номеру столбца с нуля */
function cellsOfRow(row: ExcelJS.Row): string[] {
  const out: string[] = [];
  row.eachCell((c, i) => {
    // ExcelJS опускает нулевой результат при копировании формулы в c.value.
    const t = text(c.type === ExcelJS.ValueType.Formula ? c.result : c.value);
    if (t) out[i - 1] = t;
  });
  return out;
}

type Role = keyof SheetColumns;
const ROLES: [Role, RegExp][] = [
  ['unit', /^((тег|код|обозначение|номер|№)( kks)? ?)?(установк|агрегат|систем)|^(название|наименование) (установк|систем)|^kks (установк|агрегат|систем)/],
  ['tag', /тег элемента|^тег$|тег проекта|код kks|^kks$/],
  ['name', /^элемент|наименован|^название|^оборудование/],
  ['no', /^(№|номер)( элемента)?$/], // «№ п/п» — нумерация строк таблицы, не наш номер
];
function recognise(cells: string[]): { columns: SheetColumns; score: number } {
  const columns: SheetColumns = { unit: -1, name: -1, no: -1, tag: -1 };
  const found = new Set<Role>();
  cells.forEach((cell, i) => {
    const h = cell.toLowerCase(), role = ROLES.find(([, re]) => re.test(h))?.[0];
    if (role) {
      // Два столбца одной роли: пусть человек выберет нужный сам.
      columns[role] = found.has(role) ? -1 : i;
      found.add(role);
    }
  });
  return { columns, score: found.size };
}

/** Строка заголовков: та из первых тридцати, где узнано больше всего; иначе первая непустая */
function findHead(ws: ExcelJS.Worksheet) {
  let best: { n: number; cells: string[]; columns: SheetColumns; score: number } | undefined;
  for (let n = 1; n <= Math.min(30, ws.rowCount); n++) {
    const row = ws.findRow(n), cells = row ? cellsOfRow(row) : [];
    if (!cells.length) continue;
    const found = recognise(cells);
    // Одиночное «Установка» в данных не должно вытеснить неизвестную шапку.
    if (!best || (found.score >= 2 && found.score > best.score)) best = { n, cells, ...found };
  }
  return best;
}

async function open(bytes: Buffer): Promise<ExcelJS.Workbook> {
  if (bytes.length > MAX_BYTES) throw new AppError(413, 'Файл больше 20 МБ');
  const broken = new AppError(400, 'Файл не читается: нужен .xlsx, сохранённый в Excel');
  const wb = new ExcelJS.Workbook();
  try {
    const zip = await JSZip.loadAsync(bytes);
    // Проверяем фактический объём до разбора XML, не полагаясь на заголовки архива.
    let size = 0;
    for (const file of Object.values(zip.files)) {
      if (file.dir) continue;
      await new Promise<void>((resolve, reject) => {
        const stream = file.nodeStream();
        stream.on('error', reject).on('end', resolve).on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_UNZIPPED) {
            stream.pause();
            reject(new AppError(413, 'Слишком большой файл после распаковки'));
          }
        });
      });
    }
    // Не разворачивать объединения и проверки данных на целый лист. В объединённой
    // области значение есть только в первой ячейке, тег нельзя копировать вниз.
    await wb.xlsx.load(bytes as unknown as ArrayBuffer, { ignoreNodes: ['mergeCells', 'dataValidations', 'conditionalFormatting'] } as object);
  } catch (e) { if (e instanceof AppError) throw e; throw broken; }
  if (!wb.worksheets.length) throw broken;
  return wb;
}

export async function readSheet(bytes: Buffer, columns?: SheetColumns): Promise<ReadSheet> {
  const wb = await open(bytes), lk = wb.getWorksheet(HIDDEN), ours = !!lk;
  const out: ReadSheet = { ours, projectId: '', projectName: '', heads: [], columns: { unit: -1, name: -1, no: -1, tag: -1 }, rows: [], base: {}, sample: [] };
  if (lk) {
    if (lk.getCell('A1').value !== MARK || lk.getCell('B1').value !== VERSION) throw damaged();
    let count = 0;
    lk.eachRow((row, n) => {
      const [a, b, c, d, e] = [1, 2, 3, 4, 5].map((i) => {
        const cell = row.getCell(i);
        if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) throw damaged();
        return text(cell.value);
      });
      if (n === 1) { out.projectId = c; out.projectName = d || e; return; }
      if (++count > MAX_LOAD_ROWS) throw tooManyRows();
      if (!a || a === '__proto__' || Object.hasOwn(out.base, a)) throw damaged();
      out.base[a] = { unit: b, name: c, no: d, tag: e };
    });
    if (!out.projectId) throw damaged();
  }
  const visible = wb.worksheets.filter((w) => w.state === 'visible' && w.name !== HIDDEN);
  const ws = ours ? visible.find((w) => w.name === SHEET) ?? visible.find((w) => findHead(w)?.cells.includes(ID_HEAD)) : visible.find((w) => w.actualRowCount > 0);
  const head = ws && findHead(ws);
  if (!ws || !head) throw new AppError(400, 'Нет листа с данными для загрузки');
  const idCol = head.cells.indexOf(ID_HEAD);
  if (!ours && (idCol >= 0 || (ws.name === SHEET && wb.getWorksheet(HELP)))) throw damaged();
  let cols = columns ?? head.columns;
  if (ours) {
    // В шаблоне опираемся только на точные названия. Например, столбец «Тег
    // компании» не заменяет потерянный столбец «Тег элемента».
    const at = (name: string) => {
      const i = head.cells.indexOf(name);
      if (i < 0 || i !== head.cells.lastIndexOf(name)) throw damaged();
      return i;
    };
    at(ID_HEAD);
    cols = { unit: at('Тег установки'), name: at('Элемент'), no: at('№'), tag: at('Тег элемента') };
  }
  const selected = Object.values(cols).filter((i) => i >= 0);
  if (selected.length !== new Set(selected).size) throw new AppError(400, 'Выберите разные столбцы для каждого поля');
  const ready = cols.unit >= 0 && cols.name >= 0 && cols.tag >= 0;
  let width = head.cells.length, count = 0, unit = '';
  const data: string[][] = [];
  // eachRow пропускает пустые, пусть и оформленные, строки: тысячи таких в хвосте ничего не стоят
  ws.eachRow((row, n) => {
    if (n <= head.n) return;
    if (ready) {
      // ExcelJS не вычисляет формулы. Без сохранённого результата нельзя
      // подставлять установку из предыдущей строки или считать тег пустым.
      for (const i of selected) {
        const c = row.findCell(i + 1);
        if (!c) continue;
        if (c.type === ExcelJS.ValueType.Error || (c.type === ExcelJS.ValueType.Formula && (c.result == null || (typeof c.result === 'object' && 'error' in c.result)))) {
          throw new AppError(400, `В ячейке ${c.address} ошибка или нет результата формулы. Замените её значением`);
        }
      }
    }
    const cells = cellsOfRow(row);
    if (!cells.length) return;
    if (++count > MAX_LOAD_ROWS) throw tooManyRows();
    if (data.length < 5) { data.push(cells); width = Math.max(width, cells.length); }
    if (!ready) return;
    const at = (i: number) => (i >= 0 ? cells[i] ?? '' : '');
    const r: SheetRow = { n, unit: at(cols.unit), name: at(cols.name), no: at(cols.no).replace(/^0*(\d+)(\.0+)?$/, '$1'), tag: at(cols.tag), id: at(idCol) };
    if (ours && r.id && !Object.hasOwn(out.base, r.id)) throw damaged();
    if (!r.unit && !r.name && !r.tag) return;
    // В чужих таблицах установка часто написана один раз на группу строк
    if (r.unit) unit = r.unit; else if (!ours) r.unit = unit;
    out.rows.push(r);
  });
  if (selected.some((i) => i >= width)) throw new AppError(400, 'В файле нет выбранного столбца');
  const full = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? '');
  return { ...out, heads: full(head.cells), columns: cols, sample: data.map(full) };
}
