/**
 * Вкладка «Шаблон» в ленте Документа и Таблицы — для шаблонов программы «Бланки».
 *
 * Видна только в окне шаблона: окно включает её событием blankOn, и страница
 * получает атрибут data-lk-blank. У обычных файлов лента остаётся прежней.
 * Кнопки только сообщают окну, что нажато: панель параметров и вставка — его дело.
 */
import { Fragment } from 'react'

type Variant = 'docs' | 'sheets'
interface Command { id: string; label: string; tip: string; docs?: boolean }

const GROUPS: Array<{ label: string; commands: Command[] }> = [
  { label: 'Вставить', commands: [
    { id: 'param', label: 'Параметр', tip: 'Значение из тегов, оборудования или проекта на место курсора' },
    { id: 'ask', label: 'Вопрос', tip: 'Спросить при заполнении и подставить ответ' },
    { id: 'calc', label: 'Расчёт', tip: 'Количество, сумма, выбор по условию' },
  ] },
  { label: 'Повторы и условия', commands: [
    { id: 'table', label: 'Таблица', tip: 'Таблица, где на каждую позицию своя строка', docs: true },
    { id: 'row', label: 'Повтор строки', tip: 'Строка таблицы повторится для каждой позиции списка' },
    { id: 'each', label: 'Повтор части', tip: 'Выделенная часть документа повторится для каждой позиции', docs: true },
    { id: 'if', label: 'Условие', tip: 'Выделенная часть останется только при условии' },
  ] },
  { label: 'Шаблон', commands: [
    { id: 'preview', label: 'С данными', tip: 'Показать, каким получится документ' },
    { id: 'check', label: 'Проверка', tip: 'Что в шаблоне не заполнится и почему' },
    { id: 'rules', label: 'Имя файла', tip: 'Для чего делать документ и как называть файл' },
    { id: 'ai', label: 'По описанию', tip: 'Собрать или переделать шаблон по описанию через любой чат' },
  ] },
]

const ICONS: Record<string, string> = {
  param: '<rect x="3" y="7" width="18" height="10" rx="2.5"/><path d="M7 12h6M16 12h1"/>',
  ask: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .8c0 1.8-2.5 2.2-2.5 3.8M12 17h.01"/>',
  calc: '<path d="M18 5H7l6 7-6 7h11"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9.5h18M3 14.5h18M9 4v16"/>',
  row: '<rect x="3" y="4" width="18" height="6" rx="1"/><path d="M4 15h13a3 3 0 0 1 0 6H9m3-3-3 3 3 3" transform="translate(0 -2)"/>',
  each: '<path d="M4 6h16M4 18h16"/><path d="M7 12h9m-3-3 3 3-3 3"/>',
  if: '<path d="M12 3v5M12 8l-6 6v7M12 8l6 6v7"/>',
  preview: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="M9 12.5l2.2 2.2L16 10"/><circle cx="12" cy="12" r="9"/>',
  rules: '<path d="M14 3H6a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V8.500z"/><path d="M14 3v5.5h5.500M8 13h8M8 17h5"/>',
  ai: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
}

function tellHost(command: string): void {
  if (!window.parent || window.parent === window) return
  const target = window.location.origin === 'null' || window.location.origin === 'file://' ? '*' : window.location.origin
  window.parent.postMessage({ flux: 'office', op: 'blank:command', payload: { command } }, target)
}

const Icon = ({ id }: { id: string }) => (
  <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[id] || '' }} />
)

export function BlankRibbonTab({ variant }: { variant: Variant }) {
  const groups = GROUPS.map((g) => ({ ...g, commands: g.commands.filter((c) => variant === 'docs' || !c.docs) }))
  const props = (c: Command) => ({ key: c.id, type: 'button' as const, 'data-blank-command': c.id, 'data-tip': c.tip, title: c.tip, 'aria-label': c.label, onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(), onClick: () => tellHost(c.id) })
  if (variant === 'docs') {
    return <>{groups.map((g, i) => (
      <Fragment key={g.label}>
        {i > 0 && <div className="ribbon-sep" />}
        <div className="ribbon-group">
          <div className="ribbon-group-items">{g.commands.map((c) => <button {...props(c)} className="rb-big"><span className="rb-big-icon"><Icon id={c.id} /></span><span>{c.label}</span></button>)}</div>
          <div className="ribbon-group-label">{g.label}</div>
        </div>
      </Fragment>
    ))}</>
  }
  return (
    <div className="ribbon" data-ribbon-body="">
      {groups.map((g) => (
        <section key={g.label} className="ribbon-group" aria-label={g.label}>
          <div className="ribbon-group-content">{g.commands.map((c) => (
            <button {...props(c)} className="ribbon-tool as-button large"><span className="tool-icon-row"><span className="tool-symbol"><Icon id={c.id} /></span></span><span><strong>{c.label}</strong></span></button>
          ))}</div>
        </section>
      ))}
    </div>
  )
}
