/**
 * Шаблон бланка в Таблице. Параметр в книге — текст ячейки {{выражение}}: так он
 * переживает и Excel, и копирование между ячейками. Окно программы присылает
 * готовый текст, редактор кладёт его в выбранную ячейку и сообщает, что в ней стоит.
 */
import { blankMode, installBlankLook } from './blank-look'

const ipc = (): any => (window as any).__fluxIpc
const book = (): any => (window as any).__fluxSheets?.univerRef.current?.univerAPI?.getActiveWorkbook?.() || null
const textOf = (cell: any): string => { const f = cell?.getFormula?.(); const v = f || cell?.getValue?.(); return v == null ? '' : String(v) }

function start(link: any): void {
  installBlankLook()
  let on = false
  let last = ''
  const report = () => {
    if (!on) return
    try {
      const cell = book()?.getActiveCell?.()
      if (!cell) return
      const row = Number(cell.getRow?.() ?? -1)
      const sheet = book().getActiveSheet()
      let rowKey = ''
      for (let c = 0; c < 40 && row >= 0 && !rowKey; c++) rowKey = /\{\{\s*(#(?:row|show)\b[^}]*)\}\}/.exec(textOf(sheet.getRange(row, c)))?.[1]?.trim() || ''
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
      for (let c = 0; c < 40; c++) {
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
      if ((at.getValues() || []).flat().some((v: any) => v != null && v !== '')) throw new Error('Здесь уже есть данные. Выделите пустое место на две строки')
      at.setValues([m.head, m.row])
      link.send('blank:done', { ok: true, text: '' })
    } catch (e: any) { link.send('blank:done', { ok: false, text: String(e?.message || e) }) }
    finally { last = '' }
  })
  link.on('blank:goto', (_e: unknown, m: { key: string }) => {
    const wb = book()
    for (const sheet of wb?.getSheets?.() || []) {
      const all = sheet.getDataRange?.()?.getValues?.() || []
      for (let r = 0; r < all.length; r++) for (let c = 0; c < all[r].length; c++) {
        if (!String(all[r][c] ?? '').includes(m.key)) continue
        wb.setActiveSheet?.(sheet)
        sheet.getRange(r, c).activate?.()
        try { sheet.scrollToCell?.(Math.max(0, r - 5), Math.max(0, c - 2)) } catch { /* старое окно без прокрутки */ }
        return
      }
    }
  })
  link.on('blank:on', (_e: unknown, v: boolean) => { on = v === true; blankMode(on); last = ''; report() })
  const ready = setInterval(() => { if (book()) { clearInterval(ready); link.send('blank:ready') } }, 300)
}
const wait = setInterval(() => { const link = ipc(); if (link) { clearInterval(wait); start(link) } }, 50)
