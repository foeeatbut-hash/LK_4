import ExcelJS from 'exceljs';
import type { PreparedDocumentForm } from './forms';

const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF333333' } },
  left: { style: 'thin', color: { argb: 'FF333333' } },
  bottom: { style: 'thin', color: { argb: 'FF333333' } },
  right: { style: 'thin', color: { argb: 'FF333333' } },
};
const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2EC' } };

function styleRow(row: ExcelJS.Row, bold = false, fill?: ExcelJS.Fill): void {
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.border = BORDER;
    cell.font = { name: 'Arial', size: 9, bold };
    cell.alignment = { vertical: 'top', wrapText: true };
    if (fill) cell.fill = fill;
  });
}

function addTopAndStamp(ws: ExcelJS.Worksheet, form: PreparedDocumentForm, colCount: number): void {
  ws.addRow([`${form.title} — ${form.stamp.projectCode} ${form.stamp.projectName}`]);
  ws.mergeCells(1, 1, 1, colCount);
  ws.getCell(1, 1).font = { name: 'Arial', size: 11, bold: true };
  const metaParts = [`Шифр: ${form.stamp.docCode}`, form.stamp.stage, form.stamp.revisionLabel, `Дата: ${form.stamp.dateRu}`, form.stamp.preliminaryNotice].filter(Boolean);
  ws.addRow([metaParts.join(' · ')]);
  ws.mergeCells(2, 1, 2, colCount);
  ws.getCell(2, 1).font = { name: 'Arial', size: 9, bold: form.stamp.hasPreliminary, color: { argb: form.stamp.hasPreliminary ? 'FF9A3412' : 'FF333333' } };
  ws.addRow([]);
}

function appendBottomStamp(ws: ExcelJS.Worksheet, form: PreparedDocumentForm, colCount: number): void {
  ws.addRow([]);
  const stampRow = ws.addRow([`Основная надпись: ${form.stamp.docCode} | ${form.stamp.revisionLabel} | ${form.stamp.stage} | ГИП: ${form.stamp.gip} | Дата: ${form.stamp.dateRu}${form.stamp.preliminaryNotice ? ` | ${form.stamp.preliminaryNotice}` : ''}`]);
  ws.mergeCells(stampRow.number, 1, stampRow.number, colCount);
  styleRow(stampRow, true, HEADER_FILL);
}

export async function buildXlsxBuffer(form: PreparedDocumentForm): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date(`${form.stamp.dateIso}T00:00:00.000Z`);
  wb.title = form.title;
  const ws = wb.addWorksheet(form.kind === 'spec' ? 'Спецификация' : 'ХОВС', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });

  if (form.kind === 'spec') {
    const widths = [8, 42, 22, 14, 16, 9, 8, 12, 28];
    ws.columns = widths.map((width) => ({ width }));
    addTopAndStamp(ws, form, widths.length);
    styleRow(ws.addRow(['Поз.', 'Наименование и техническая характеристика', 'Тип, марка оборудования', 'Код продукции', 'Завод-изготовитель', 'Ед. изм.', 'Кол.', 'Масса ед., кг', 'Примечание']), true, HEADER_FILL);
    for (const r of form.rows) styleRow(ws.addRow([r.pos, r.name, r.typeMark, r.code ?? '—', r.supplier, r.unit, r.qty, r.massKg ?? '—', r.note]));
    appendBottomStamp(ws, form, widths.length);
  } else {
    const widths = [10, 7, 26, 20, 18, 16, 11, 10, 12, 20, 20, 16, 26];
    ws.columns = widths.map((width) => ({ width }));
    addTopAndStamp(ws, form, widths.length);
    const h1 = ws.addRow(['Обозн. системы', 'Кол.', 'Обслуживаемые помещения', 'Тип (марка) установки', 'Вентилятор', '', '', '', 'Двигатель N, кВт', 'Воздухонагреватель', 'Воздухоохладитель', 'Фильтр', 'Примечание']);
    const h2 = ws.addRow(['', '', '', '', 'Тип', 'Исполнение', 'L, м³/ч', 'P, Па', '', '', '', '', '']);
    for (const col of [1, 2, 3, 4, 9, 10, 11, 12, 13]) ws.mergeCells(h1.number, col, h2.number, col);
    ws.mergeCells(h1.number, 5, h1.number, 8);
    styleRow(h1, true, HEADER_FILL);
    styleRow(h2, true, HEADER_FILL);
    for (const r of form.rows) {
      const heater = r.heater ? `${r.heater.tFrom?.value ?? '—'}…${r.heater.tTo?.value ?? '—'} °C / ${r.heater.Qw?.value ?? '—'} Вт` : '—';
      const cooler = r.cooler ? `${r.cooler.tFrom?.value ?? '—'}…${r.cooler.tTo?.value ?? '—'} °C / ${r.cooler.Qw?.value ?? '—'} Вт` : '—';
      styleRow(ws.addRow([r.systemTag, r.count, r.rooms, r.unit?.value ?? '—', r.fan.type?.value ?? '—', r.fan.execution?.value ?? '—', r.fan.L?.value ?? '—', r.fan.P?.value ?? '—', r.motor.N?.value ?? '—', heater, cooler, r.filter?.type?.value ?? '—', r.note]));
    }
    appendBottomStamp(ws, form, widths.length);
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export async function verifyXlsxBuffer(buf: Buffer): Promise<{ sheetName: string; rowCount: number; texts: string[] }> {
  const wb = new ExcelJS.Workbook();
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  await wb.xlsx.load(ab as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('Книга XLSX не содержит листов.');
  const texts: string[] = [];
  ws.eachRow((row) => { row.eachCell((cell) => { const val = cell.text?.trim(); if (val) texts.push(val); }); });
  return { sheetName: ws.name, rowCount: ws.rowCount, texts };
}
