/**
 * Просьбы панели к редактору внутри окна. У Документа параметр — поле с подписью, у Таблицы —
 * текст {{…}} в ячейке; панель об этой разнице не думает.
 */
import { toneOf } from '../../../../office/blank/lang';
import { chipsOfText } from '../../../../office/blank/script';
import type { OfficeLink } from '../../office/DiskOfficeEditor';
import { chipLabel, type Names } from '../names';

/** Что под курсором */
export interface Spot { chips: string[]; rowMark: string; inRow: boolean; selected: string; edge: boolean; cell: string; value: string }
export const NOWHERE: Spot = { chips: [], rowMark: '', inRow: false, selected: '', edge: false, cell: '', value: '' };
export const FLOW_ROW = /^#(row|show)\b/;

export function spotOf(excel: boolean, m: any): Spot {
  if (!excel) return { ...NOWHERE, chips: m?.key ? [String(m.key)] : [], rowMark: String(m?.rowKey || ''), inRow: !!m?.inRow, selected: String(m?.selected || ''), edge: m?.where === 'edge' };
  const value = String(m?.value || '');
  return { ...NOWHERE, chips: chipsOfText(value), rowMark: String(m?.rowKey || ''), inRow: !!m?.rowKey, cell: String(m?.cell || ''), value };
}

export class BlankEditor {
  constructor(private link: OfficeLink, private names: () => Names, private spot: () => Spot) {}
  get excel(): boolean { return this.link.kind === 'sheets'; }
  save(): Promise<boolean> { return this.link.save(); }
  on(): void { this.link.tell(this.excel ? 'blank:on' : 'blankOn', true); }
  private chip = (raw: string) => ({ key: raw, label: chipLabel(raw, this.names()) });
  insert(raw: string): void {
    if (!this.excel) { this.link.tell('blankInsert', this.chip(raw)); return; }
    const v = this.spot().value;
    this.link.tell('blank:set', { value: `${v}${v && !/[\s(]$/.test(v) ? ' ' : ''}{{${raw}}}` });
  }
  replace(was: string, raw: string, all = false): void {
    if (!this.excel) { this.link.tell('blankReplace', { ...this.chip(raw), was, all }); return; }
    this.swap(was, `{{${raw}}}`);
  }
  remove(was: string): void {
    if (!this.excel) { this.link.tell('blankRemove'); return; }
    this.swap(was, '');
  }
  private swap(was: string, to: string): void {
    this.link.tell('blank:set', { value: this.spot().value.replace(/\{\{([^}]*)\}\}/g, (all, src: string) => (src.trim() === was ? to : all)).trim() });
  }
  /** Повтор или условие строки; пустая запись снимает прежнюю отметку */
  row(raw: string): void { this.link.tell(this.excel ? 'blank:row' : 'blankRow', raw ? this.chip(raw) : { key: '', label: '' }); }
  around(open: string, close: string): void { this.link.tell('blankAround', { open: this.chip(open), close: this.chip(close) }); }
  table(head: string[], row: string[], repeat: string): void {
    if (this.excel) this.link.tell('blank:table', { head, row: row.map((r, i) => `${i ? '' : `{{${repeat}}}`}${r ? `{{${r}}}` : ''}`) });
    else this.link.tell('blankTable', { head, row: row.map((r) => (r ? this.chip(r) : null)), repeat: this.chip(repeat) });
  }
  goto(raw: string): void { this.link.tell(this.excel ? 'blank:goto' : 'blankGoto', { key: raw }); }
  /** Лист рисует вместо записи название параметра и спрашивает его, встретив новую запись */
  name(raws: string[]): void { this.link.tell('blank:names', { names: Object.fromEntries(raws.map((r) => [r, { label: chipLabel(r, this.names()), tone: toneOf(r) }])) }); }
  /** Параметры, которым не нашлось данных: в редакторе они красные */
  bad(raws: string[]): void { this.link.tell(this.excel ? 'blank:bad' : 'blankBad', raws); }
}
