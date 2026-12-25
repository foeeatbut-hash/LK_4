/**
 * Шаблон бланка в Таблице. Параметр в книге — текст ячейки {{выражение}}: так он
 * переживает и Excel, и копирование между ячейками. Окно программы присылает
 * готовый текст, редактор кладёт его в выбранную ячейку и сообщает, что в ней стоит.
 */
import { BEFORE_CELL_EDIT, INTERCEPTOR_POINT, SheetInterceptorService } from '@univerjs/sheets'
import { fontTextStyleOf, toRichTextDocument } from '../univer-sync'
import { blankMode, installBlankLook } from './blank-look'

const ipc = (): any => (window as any).__fluxIpc
const book = (): any => (window as any).__fluxSheets?.univerRef.current?.univerAPI?.getActiveWorkbook?.() || null
const textOf = (cell: any): string => { const f = cell?.getFormula?.(); const v = f || cell?.getRawValue?.(); return v == null ? '' : String(v) }
/** Сколько столбцов смотреть. За краем листа редактор вместо пустой ячейки даёт ошибку */
const wide = (sheet: any): number => Math.min(40, Number(sheet.getMaxColumns?.()) || 1)

// ── Название параметра вместо его записи ─────────────────────────────────────
// Меняется только то, что нарисовано: в книге, в строке формул и при правке ячейки
// остаётся {{запись}}. Названия знает окно программы, лист спрашивает их по мере надобности.
const MARK = /\{\{([^}]*)\}\}/g
/** Цвет слова говорит, откуда возьмётся значение, как у квадратиков в Документе (blank-look.ts) */
const INK: Record<string, string> = { data: '#00603c', project: '#0d5283', calc: '#00603c', ask: '#7c4400', doc: '#4b5259', flow: '#69727b', bad: '#a81c2f' }
const names = new Map<string, { label: string; tone: string }>()
const wanted = new Set<string>()
let empty = new Set<string>()
let drawn: unknown = null

function drawNames(isOn: () => boolean): void {
  const univer = (window as any).__fluxSheets?.univerRef.current?.univer
  // Редактор держит запасную книгу наготове и может подменить ею нынешнюю
  if (!univer || univer === drawn) return
  drawn = univer
  const service = univer.__getInjector().get(SheetInterceptorService)
  // Правка ячейки начинается с нарисованного: без этого запись параметра подменилась бы словом
  service.writeCellInterceptor.intercept(BEFORE_CELL_EDIT, {
    priority: 9999,
    handler: (value: any, at: any, next: any) => {
      const raw = isOn() ? at.worksheet.getCellRaw(at.row, at.col) : null
      return next(String(raw?.f || raw?.v || '').includes('{{') ? { ...raw } : value)
    },
  } as any)
  service.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    // Ниже формата чисел (10): текст ячейки здесь уже окончательный
    priority: 8,
    handler: (cell: any, at: any, next: any) => {
      const text = cell?.f || cell?.v
      if (!isOn() || typeof text !== 'string' || !text.includes('{{')) return next(cell)
      const style = at.worksheet.getComposedCellStyleByCellData(at.row, at.col, cell)
      const runs: any[] = []
      const plain = { family: style?.ff, size: style?.fs, bold: !!style?.bl, italic: !!style?.it, underline: !!style?.ul?.s, strikethrough: !!style?.st?.s, color: style?.cl?.rgb }
      let from = 0
      for (const m of text.matchAll(MARK)) {
        const raw = m[1].trim()
        const known = names.get(raw)
        if (!known) wanted.add(raw)
        if (m.index! > from) runs.push({ ...plain, text: text.slice(from, m.index) })
        from = m.index! + m[0].length
        // Отметка строки стоит перед значением в той же ячейке, поэтому от неё только знак
        const mark = /^#row/.test(raw) ? '↻ ' : /^#/.test(raw) ? '◇ ' : ''
        runs.push({ ...plain, text: mark || known?.label || '…', color: INK[empty.has(raw) ? 'bad' : known?.tone || (mark ? 'flow' : 'data')] || INK.data })
      }
      if (from < text.length) runs.push({ ...plain, text: text.slice(from) })
      const { f: _f, si: _si, ...rest } = cell
      const shown = runs.map((r) => r.text).join('')
      return next({ ...rest, v: shown, p: toRichTextDocument(shown, runs, fontTextStyleOf(style)) })
    },
  } as any)
}
const redraw = () => { try { book()?.getActiveSheet?.()?.refreshCanvas?.() } catch { /* лист перестраивается: нарисуется сам */ } }

function start(link: any): void {
  installBlankLook()
  let on = false
  setInterval(() => {
    drawNames(() => on)
    if (!on || !wanted.size) return
    link.send('blank:names', { keys: [...wanted].slice(0, 300) })
    wanted.clear()
  }, 300)
  link.on('blank:bad', (_e: unknown, keys: string[]) => { empty = new Set(keys); redraw() })
  link.on('blank:names', (_e: unknown, m: { names: Record<string, { label: string; tone: string }> }) => {
    for (const [k, v] of Object.entries(m.names)) names.set(k, v)
    redraw()
  })
  let last = ''
  const report = () => {
    if (!on) return
    try {
      const cell = book()?.getActiveCell?.()
      if (!cell) return
      const row = Number(cell.getRow?.() ?? -1)
      const sheet = book().getActiveSheet()
      let rowKey = ''
      for (let c = 0; c < wide(sheet) && row >= 0 && !rowKey; c++) rowKey = /\{\{\s*(#(?:row|show)\b[^}]*)\}\}/.exec(textOf(sheet.getRange(row, c)))?.[1]?.trim() || ''
      const say = { cell: String(cell.getA1Notation()).split(':')[0], value: textOf(cell).slice(0, 2000), rowKey, inRow: true, sheet: String(sheet.getSheetName()) }
      const now = JSON.stringify(say)
      if (now !== last) { last = now; link.send('blank:selection', say) }
    } catch { /* книга перестраивается: скажем в следующий раз */ }
  }
  setInterval(report, 400)
  // Значение строкой: формула шаблона «=A1*{{…}}» до заполнения не считается, её читает программа
  link.on('blank:set', (_e: unknown, m: { value: string; column?: number }) => {
    try {
      const cell = book()?.getActiveCell?.()
      if (!cell) throw new Error('Выделите ячейку')
      const at = m.column === undefined ? cell : book().getActiveSheet().getRange(cell.getRow(), m.column)
      at.setValue(m.value)
      last = ''
      report()
      link.send('blank:done', { ok: true, text: '' })
    } catch (e: any) { link.send('blank:done', { ok: false, text: String(e?.message || e) }) }
  })
  // Повтор и условие строки: прежняя отметка строки заменяется, где бы в ней ни стояла
  link.on('blank:row', (_e: unknown, m: { key: string }) => {
    try {
      const cell = book()?.getActiveCell?.()
      if (!cell) throw new Error('Выделите строку')
      const sheet = book().getActiveSheet()
      const mark = m.key ? `{{${m.key}}}` : ''
      for (let c = 0; c < wide(sheet); c++) {
        const one = sheet.getRange(cell.getRow(), c)
        const was = textOf(one)
        if (!/\{\{\s*#(row|show)\b/.test(was)) continue
        one.setValue(was.replace(/\{\{\s*#(row|show)\b[^}]*\}\}/, () => mark))
        link.send('blank:done', { ok: true, text: '' })
        return
      }
      if (mark) cell.setValue(mark + textOf(cell))
      link.send('blank:done', { ok: true, text: '' })
    } catch (e: any) { link.send('blank:done', { ok: false, text: String(e?.message || e) }) }
    finally { last = '' }
  })
  // Готовая таблица от выбранной ячейки: заголовки и под ними строка, которая повторится
  link.on('blank:table', (_e: unknown, m: { head: string[]; row: string[] }) => {
    try {
      const cell = book()?.getActiveCell?.()
      if (!cell) throw new Error('Выделите ячейку, с которой начнётся таблица')
      const sheet = book().getActiveSheet()
      const at = sheet.getRange(cell.getRow(), cell.getColumn(), 2, m.head.length)
      if ((at.getRawValues() || []).flat().some((v: any) => v != null && v !== '')) throw new Error('Здесь уже есть данные. Выделите пустое место на две строки')
      at.setValues([m.head, m.row])
      link.send('blank:done', { ok: true, text: '' })
    } catch (e: any) { link.send('blank:done', { ok: false, text: String(e?.message || e) }) }
    finally { last = '' }
  })
  link.on('blank:goto', (_e: unknown, m: { key: string }) => {
    const wb = book()
    for (const sheet of wb?.getSheets?.() || []) {
      const all = sheet.getDataRange?.()?.getRawValues?.() || []
      for (let r = 0; r < all.length; r++) for (let c = 0; c < all[r].length; c++) {
        if (!String(all[r][c] ?? '').includes(m.key)) continue
        wb.setActiveSheet?.(sheet)
        sheet.getRange(r, c).activate?.()
        try { sheet.scrollToCell?.(Math.max(0, r - 5), Math.max(0, c - 2)) } catch { /* старое окно без прокрутки */ }
        return
      }
    }
  })
  link.on('blank:on', (_e: unknown, v: boolean) => { on = v === true; blankMode(on); names.clear(); redraw(); last = ''; report() })
  const ready = setInterval(() => { if (book()) { clearInterval(ready); link.send('blank:ready') } }, 300)
}
const wait = setInterval(() => { const link = ipc(); if (link) { clearInterval(wait); start(link) } }, 50)
