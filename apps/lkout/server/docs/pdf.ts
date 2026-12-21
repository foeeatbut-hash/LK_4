import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PreparedDocumentForm } from './forms';

const PAGE_W = 841.89;
const PAGE_H = 595.28;
const MARGIN = 24;
const STAMP_H = 34;
const FONT_SIZE = 7.5;
const LINE_H = 9.5;

const FONT_CANDIDATES = [
  path.resolve(import.meta.dirname, 'fonts', 'PTSans-Regular.ttf'),
  path.resolve(import.meta.dirname, 'fonts', 'DejaVuSans.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/freefont/FreeSans.ttf',
  'C:\\Windows\\Fonts\\DejaVuSans.ttf',
  'C:\\Windows\\Fonts\\arial.ttf',
  'C:\\Windows\\Fonts\\segoeui.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
];

export function resolveCyrillicFontBytes(customPath?: string): Uint8Array {
  const paths = customPath ? [customPath, ...FONT_CANDIDATES] : FONT_CANDIDATES;
  for (const p of paths) if (fs.existsSync(p)) return fs.readFileSync(p);
  throw new Error('Не найден TTF-шрифт с кириллицей (PTSans-Regular.ttf / DejaVuSans.ttf / arial.ttf).');
}

function wrapText(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const raw = String(text ?? '—').replace(/\s+/g, ' ').trim() || '—';
  const words = raw.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = '';
    // Слово шире колонки (длинная марка без пробелов) режем по символам, иначе оно вылезет в соседнюю ячейку.
    let piece = '';
    for (const ch of w) {
      if (piece && font.widthOfTextAtSize(piece + ch, size) > maxW) { lines.push(piece); piece = ch; }
      else piece += ch;
    }
    cur = piece;
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : ['—'];
}

interface ColDef { label: string; width: number }
const SPEC_COLS: ColDef[] = [
  { label: 'Поз.', width: 36 }, { label: 'Наименование и техн. характеристика', width: 215 },
  { label: 'Тип, марка', width: 105 }, { label: 'Код', width: 65 }, { label: 'Завод-изг.', width: 70 },
  { label: 'Ед.', width: 32 }, { label: 'Кол.', width: 32 }, { label: 'Масса, кг', width: 48 }, { label: 'Примечание', width: 190 },
];
const HOVS_COLS: ColDef[] = [
  { label: 'Сист.', width: 42 }, { label: 'Кол.', width: 28 }, { label: 'Помещения', width: 118 },
  { label: 'Установка', width: 92 }, { label: 'Вент.: тип / исп.', width: 110 }, { label: 'L, м³/ч', width: 52 },
  { label: 'P, Па', width: 44 }, { label: 'N, кВт', width: 48 }, { label: 'Нагр. / Охл.', width: 115 }, { label: 'Примечание', width: 144 },
];

function drawRow(page: PDFPage, font: PDFFont, cols: ColDef[], cells: string[], yTop: number, isHeader: boolean): number {
  const wrapped = cols.map((c, i) => wrapText(cells[i] ?? '—', font, FONT_SIZE, c.width - 6));
  const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
  const rowH = maxLines * LINE_H + 6;
  const yBottom = yTop - rowH;
  let x = MARGIN;
  for (let i = 0; i < cols.length; i += 1) {
    const w = cols[i]!.width;
    page.drawRectangle({ x, y: yBottom, width: w, height: rowH, color: isHeader ? rgb(0.92, 0.95, 0.93) : undefined, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.5 });
    wrapped[i]!.forEach((line, idx) => { page.drawText(line, { x: x + 3, y: yTop - 3 - (idx + 1) * LINE_H + 2, size: FONT_SIZE, font, color: rgb(0.08, 0.08, 0.08) }); });
    x += w;
  }
  return yBottom;
}

/** Обрезает строку многоточием, чтобы она не вышла за ширину листа. */
function fitLine(text: string, font: PDFFont, size: number, maxW: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxW) return text;
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > maxW) out = out.slice(0, -1);
  return `${out}…`;
}

export async function buildPdfBuffer(form: PreparedDocumentForm, options?: { fontPath?: string }): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(resolveCyrillicFontBytes(options?.fontPath), { subset: true });
  doc.setTitle(`${form.title} · ${form.stamp.projectCode} · ${form.stamp.revisionLabel}`);
  doc.setSubject(form.stamp.preliminaryNotice || form.stamp.stage);

  const cols = form.kind === 'spec' ? SPEC_COLS : HOVS_COLS;
  const dataRows: string[][] = form.kind === 'spec'
    ? form.rows.map((r) => [r.pos, r.name, r.typeMark, r.code ?? '—', r.supplier, r.unit, String(r.qty), r.massKg !== undefined ? String(r.massKg) : '—', r.note])
    : form.rows.map((r) => [r.systemTag, String(r.count), r.rooms, String(r.unit?.value ?? '—'), [r.fan.type?.value, r.fan.execution?.value].filter(Boolean).join(' · ') || '—', String(r.fan.L?.value ?? '—'), String(r.fan.P?.value ?? '—'), String(r.motor.N?.value ?? '—'), r.heater ? `Q=${r.heater.Qw?.value ?? '—'} Вт` : r.cooler ? `Qх=${r.cooler.Qw?.value ?? '—'} Вт` : '—', r.note]);

  const pages: PDFPage[] = [];
  const startPage = (): { page: PDFPage; y: number } => {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    let y = PAGE_H - MARGIN;
    page.drawText(fitLine(`${form.title} — ${form.stamp.projectCode} ${form.stamp.projectName}`, font, 10, PAGE_W - MARGIN * 2), { x: MARGIN, y: y - 10, size: 10, font, color: rgb(0.05, 0.05, 0.05) });
    y -= 22;
    if (form.stamp.hasPreliminary) {
      page.drawText(`${form.stamp.preliminaryNotice} · ${form.stamp.revisionLabel}`, { x: MARGIN, y: y - 8, size: 8.5, font, color: rgb(0.6, 0.2, 0.07) });
      y -= 14;
    }
    y = drawRow(page, font, cols, cols.map((c) => c.label), y, true);
    return { page, y };
  };

  let { page, y } = startPage();
  const minY = MARGIN + STAMP_H + 8;
  for (const cells of dataRows) {
    const estLines = Math.max(1, ...cols.map((c, i) => wrapText(cells[i] ?? '—', font, FONT_SIZE, c.width - 6).length));
    if (y - (estLines * LINE_H + 6) < minY) ({ page, y } = startPage());
    y = drawRow(page, font, cols, cells, y, false);
  }

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawRectangle({ x: MARGIN, y: MARGIN, width: PAGE_W - MARGIN * 2, height: STAMP_H, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.8 });
    p.drawText(fitLine(`${form.stamp.docCode} · ${form.stamp.projectName} · ${form.stamp.stage} · ${form.stamp.revisionLabel} · Дата: ${form.stamp.dateRu}`, font, 7.5, PAGE_W - MARGIN * 2 - 12), { x: MARGIN + 6, y: MARGIN + 20, size: 7.5, font });
    p.drawText(fitLine(`ГИП: ${form.stamp.gip} · Лист ${idx + 1} из ${totalPages}${form.stamp.preliminaryNotice ? ` · ${form.stamp.preliminaryNotice}` : ''}`, font, 7.5, PAGE_W - MARGIN * 2 - 12), { x: MARGIN + 6, y: MARGIN + 7, size: 7.5, font });
  });
  return Buffer.from(await doc.save());
}

export async function verifyPdfBuffer(buf: Buffer): Promise<{ pageCount: number; title: string | undefined; subject: string | undefined }> {
  const doc = await PDFDocument.load(buf);
  return { pageCount: doc.getPageCount(), title: doc.getTitle(), subject: doc.getSubject() };
}
