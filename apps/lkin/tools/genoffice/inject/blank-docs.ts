/**
 * Шаблон бланка в Документе: окно программы просит вставить параметр, повтор или
 * условие, редактор ставит обычное поле Word и сообщает, что под курсором.
 *
 * Поле — тот же DOCPROPERTY "flux:…", который понимает Word: файл шаблона остаётся
 * обычным .docx. Что значит выражение внутри, знает окно (office/blank/lang.ts),
 * здесь только место и текст. Вставка — один шаг «Отменить».
 */
import { getActiveSubEditor } from '../editor/active-editor'
import { isPhasedContentPending } from '../phased-content'
import { tableModelToPmNode } from '../editor/convert'
import { wordTableCell, wordTableModel } from '../editor/new-table'
import { waitForEditor } from './editor-readiness'
import { blankMode, installBlankLook, showBad } from './blank-look'

interface ChipText { key: string; label: string }
interface Found { ed: any; from: number; to: number; key: string; text: string }

const KEY = /^\s*DOCPROPERTY\s+"flux:([^"]+)"\s*$/i
const main = (): any => { const c = (window as any).__fluxCtxRef?.current; return c?.editor && c.doc && !isPhasedContentPending() ? c.editor : null }
/** Курсор в колонтитуле или надписи — вставлять туда же, куда пошёл бы набор с клавиатуры */
const target = (): any => { const sub = getActiveSubEditor(); return sub?.isEditable && sub.schema.marks.instrField ? sub : main() }
const instr = (key: string) => `DOCPROPERTY "flux:${key.replace(/"/g, "'")}"`
const chip = (c: ChipText, marks: any[] = []) => ({ type: 'text', text: c.label || c.key, marks: [...marks, { type: 'instrField', attrs: { instr: instr(c.key) } }] })
const keyOf = (node: any): string => { const m = node.isText && node.marks.find((x: any) => x.type.name === 'instrField'); return (m && KEY.exec(String(m.attrs.instr || ''))?.[1]) || '' }

function chipsIn(ed: any): Found[] {
  const out: Found[] = []
  ed?.state.doc.descendants((node: any, pos: number) => {
    const key = keyOf(node)
    if (!key || key[0] === '@') return
    const last = out[out.length - 1]
    // Одно поле, набранное кусками разного вида, — всё равно один квадратик
    if (last && last.to === pos && last.key === key) { last.to = pos + node.nodeSize; last.text += node.text } else out.push({ ed, from: pos, to: pos + node.nodeSize, key, text: node.text })
  })
  return out
}
const chipAt = (ed: any): Found | null => {
  const { from, to } = ed.state.selection
  return chipsIn(ed).find((c) => (from === to ? c.from < from && from <= c.to : c.from <= from && to <= c.to)) || null
}
const up = ($pos: any, name: string): number => { for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === name) return d; return 0 }
/** Квадратик повтора в строке таблицы, где стоит курсор */
function rowChip(ed: any): { inRow: boolean; key: string } {
  const { $from } = ed.state.selection
  const d = up($from, 'docTableRow')
  if (!d) return { inRow: false, key: '' }
  let key = ''
  $from.node(d).descendants((n: any) => { const k = keyOf(n); if (!key && /^#(row|show)\b/.test(k)) key = k })
  return { inRow: true, key }
}

function start(p: { on: (e: string, fn: (x: any) => void) => void; tell: (op: string, x: unknown) => void }): void {
  let last = ''
  const report = () => {
    const ed = target()
    if (!ed) return
    const c = chipAt(ed)
    const row = rowChip(ed)
    const sel = ed.state.selection
    const say = { key: c?.key || '', text: c?.text || '', inRow: row.inRow, rowKey: row.key, selected: sel.empty || c ? '' : ed.state.doc.textBetween(sel.from, sel.to, ' ').slice(0, 200), where: ed === main() ? 'body' : 'edge' }
    const now = JSON.stringify(say)
    if (now !== last) { last = now; p.tell('blank:selection', say) }
  }
  const tick = () => { requestAnimationFrame(report) }
  for (const e of ['selectionchange', 'pointerup', 'keyup']) document.addEventListener(e, tick, true)
  document.addEventListener('dblclick', (e) => { if (e.target instanceof Element && e.target.closest('.flux-parameter-chip')) p.tell('blank:command', { command: 'edit' }) }, true)

  const done = (ok: boolean, text = '') => p.tell('blank:done', { ok, text })
  const run = (fn: (ed: any, m: any) => boolean | string) => (m: any) => {
    const ed = target()
    if (!ed?.isEditable) { done(false, 'Документ открыт только для просмотра'); return }
    try { const r = fn(ed, m); done(r === true, typeof r === 'string' ? r : ''); last = ''; tick() } catch (e: any) { done(false, String(e?.message || e)) }
  }
  /** Оформление соседнего текста: параметр посреди жирной строки должен быть жирным */
  const around = (ed: any): any[] => (ed.state.storedMarks || ed.state.selection.$from.marks()).filter((m: any) => m.type.name !== 'instrField').map((m: any) => m.toJSON())

  /**
   * Дальше человек пишет обычный текст: поле за курсором не тянется
   */
  const put = (ed: any, from: number, to: number, json: any, caret?: number) => {
    const tr = ed.state.tr.replaceWith(from, to, ed.schema.nodeFromJSON(json))
    if (caret !== undefined) tr.setSelection(ed.state.selection.constructor.near(tr.doc.resolve(caret), -1))
    const field = ed.schema.marks.instrField
    tr.setStoredMarks((tr.selection.$from.marks() || []).filter((m: any) => m.type !== field))
    ed.view.dispatch(tr.scrollIntoView())
    ed.commands.focus()
  }

  p.on('blankInsert', run((ed, m: ChipText) => {
    const c = chipAt(ed)
    // Выбран квадратик — новый встаёт за ним, а не вместо него и не внутрь
    const at = c ? { from: c.to, to: c.to } : { from: ed.state.selection.from, to: ed.state.selection.to }
    put(ed, at.from, at.to, chip(m, c ? [] : around(ed)), at.from + (m.label || m.key).length)
    return true
  }))
  p.on('blankReplace', run((ed, m: ChipText & { was: string; all?: boolean }) => {
    const here = chipAt(ed)
    const list = m.all ? [main(), ed].filter((x, i, a) => x && a.indexOf(x) === i).flatMap(chipsIn).filter((c) => c.key === m.was) : here ? [here] : []
    if (!list.length) return 'Щёлкните по квадратику в документе'
    for (const one of new Set(list.map((c) => c.ed))) {
      const tr = one.state.tr
      for (const c of list.filter((x) => x.ed === one).reverse()) {
        const marks = one.state.doc.nodeAt(c.from).marks.map((k: any) => (k.type.name === 'instrField' ? k.type.create({ ...k.attrs, instr: instr(m.key) }) : k))
        tr.replaceWith(c.from, c.to, one.schema.text(m.label || m.key, marks))
      }
      one.view.dispatch(tr)
    }
    return true
  }))
  p.on('blankRemove', run((ed) => {
    const c = chipAt(ed)
    if (!c) return 'Щёлкните по квадратику в документе'
    ed.view.dispatch(ed.state.tr.delete(c.from, c.to))
    ed.commands.focus()
    return true
  }))
  // Повтор строки: квадратик в начале первой ячейки. Второй раз — заменить прежний
  p.on('blankRow', run((ed, m: ChipText) => {
    const { $from } = ed.state.selection
    const d = up($from, 'docTableRow')
    if (!d) return 'Поставьте курсор в строку таблицы, которую нужно повторять'
    const start = $from.start(d)
    const old = chipsIn(ed).find((c) => c.from >= start && c.to <= $from.end(d) && /^#(row|show)\b/.test(c.key))
    if (!m.key) { if (!old) return true; ed.view.dispatch(ed.state.tr.delete(old.from, old.to)); return true }
    let at = 0
    ed.state.doc.nodeAt($from.before(d)).descendants((n: any, pos: number) => { if (!at && n.isTextblock) at = start + pos + 1; return !at })
    if (!at) return 'В первой ячейке строки нет места для текста'
    put(ed, old ? old.from : at, old ? old.to : at, chip(m))
    return true
  }))
  // Повтор части и условие: отметки отдельными строками до и после выделенного
  p.on('blankAround', run((ed, m: { open: ChipText; close: ChipText }) => {
    const { $from, $to } = ed.state.selection
    // Границы — целые абзацы или таблицы одного уровня
    const depth = $from.sharedDepth($to.pos)
    const deep = Math.min(depth + 1, $from.depth, $to.depth) || 1
    const lift = $from.node(deep).isTextblock || $from.node(deep).type.name === 'docTable' ? deep : Math.max(1, deep)
    const line = (c: ChipText) => ({ type: 'docParagraph', content: [chip(c)] })
    const a = $from.before(lift), b = $to.after(lift)
    const node = (c: ChipText) => ed.schema.nodeFromJSON(line(c))
    ed.view.dispatch(ed.state.tr.insert(b, node(m.close)).insert(a, node(m.open)).scrollIntoView())
    ed.commands.focus()
    return true
  }))
  // Готовая таблица: строка заголовков и строка, которая повторится
  p.on('blankTable', run((ed, m: { head: string[]; row: Array<ChipText | null>; repeat: ChipText }) => {
    // Таблица — родная, какую ставит сам редактор: рамки, ширина столбцов и «Отменить» как у него
    const table: any = tableModelToPmNode(wordTableModel([m.head, m.head].map((line, r) => line.map((h) => wordTableCell([r ? '' : h]))), m.head.length))
    m.row.forEach((c, i) => {
      const content = [...(i === 0 ? [chip(m.repeat)] : []), ...(c ? [chip(c)] : [])]
      if (content.length) table.content[1].content[i].content[0].content = content
    })
    // Курсор внутри таблицы — новая встаёт под ней, а не таблицей в ячейке. Абзац после
    // таблицы нужен всегда: Word не склеит её со следующей и даст писать дальше
    const { $from } = ed.state.selection
    let deep = 1
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'docTable') deep = d
    const inTable = $from.node(deep).type.name === 'docTable'
    const spare = !inTable && $from.parent.isTextblock && !$from.parent.content.size
    const gap = () => ed.schema.nodeFromJSON({ type: 'docParagraph' })
    const at = $from.after(deep)
    const nodes = [...(inTable ? [gap()] : []), ed.schema.nodeFromJSON(table), gap()]
    const tr = spare ? ed.state.tr.replaceWith($from.before(deep), at, nodes) : ed.state.tr.insert(at, nodes)
    ed.view.dispatch(tr.scrollIntoView())
    ed.commands.focus()
    return true
  }))
  let turn = 0
  p.on('blankGoto', (m: { key: string }) => {
    const list = [main(), getActiveSubEditor()].filter(Boolean).flatMap(chipsIn).filter((c) => c.key === m.key)
    if (!list.length) { p.tell('blank:done', { ok: false, text: 'Этот параметр стоит в колонтитуле. Откройте его двойным щелчком' }); return }
    const c = list[turn++ % list.length]
    c.ed.chain().focus().setTextSelection({ from: c.from, to: c.to }).scrollIntoView().run()
    tick()
  })
  p.on('blankBad', (keys: string[]) => showBad(Array.isArray(keys) ? keys : []))
  p.on('blankOn', (on: boolean) => { blankMode(on === true); last = ''; tick() })
  installBlankLook()
  void waitForEditor(main, 40_000).then((ed) => { if (ed) p.tell('blank:ready', null) })
}

const d = (window as any).desktop
if (d?.onFluxEvent && d?.fluxTell) start({ on: (e, fn) => d.onFluxEvent(e, fn), tell: (op, x) => d.fluxTell(op, x) })
