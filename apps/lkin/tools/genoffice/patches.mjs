/**
 * Правки исходников GenOffice перед сборкой Flux Office.
 *
 * Правок мало, и каждая — ровно то, чего у редактора нет, а Flux нужно. Они
 * делаются заменой строки, а не файлом .patch: закреплённый коммит не
 * меняется, а при его смене заменяемая строка либо найдётся, либо сборка
 * остановится с понятной причиной — молча собрать редактор без правки
 * нельзя (у сотрудника тогда пропал бы режим просмотра).
 *
 * Повторный запуск безопасен: уже внесённая правка узнаётся и пропускается.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyGatewaySavePatches } from './sheets-save-gateway-patch.mjs';
import { applyRendererSavePatches } from './sheets-save-renderer-patch.mjs';
import { applyJournalSavePatches } from './sheets-save-journal-patch.mjs';

/** Прежняя одна кнопка Flux: кэш уже патченного исходника обновляется до вкладки (поле prior). */
const OPEN_PANEL_CLICK = "window.parent.postMessage({ flux: 'office', op: 'flux:open-panel' }, (window.location.origin === 'null' || window.location.origin === 'file://' ? '*' : window.location.origin))";
const FLUX_TAB_BUTTON_OLD_DOCS = `        <button type="button" className="ribbon-tab" aria-label="Flux" title="Flux" onClick={() => ${OPEN_PANEL_CLICK}}>Flux</button>\n        <span className="ribbon-tabs-spacer" />\n        <div className="ribbon-mode-cluster">`;
const FLUX_TAB_BUTTON_OLD_SHEETS = `          <button type="button" className="ribbon-tab" aria-label="Flux" title="Flux" onClick={() => ${OPEN_PANEL_CLICK}}>Flux</button>\n          <span className="ribbon-tabs-spacer" />\n          <span className="workbook-status"`;

const FILE_BUTTON = `          <button type="button" className="qa-btn flux-file-btn" aria-label="Файл" aria-haspopup="menu"
            style={{ width: 'auto', padding: '0 14px', marginRight: 6, background: 'var(--accent)', color: '#fff', fontWeight: 600, borderRadius: 4 }}
            onMouseDown={(e) => e.preventDefault()} onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); window.dispatchEvent(new CustomEvent('flux-file-menu', { detail: { x: r.left, y: r.bottom + 2 } })) }}>Файл</button>
`;

export const PATCHES = [
  {
    // В подсказке параметра показываем действие, а не внутреннюю инструкцию DOCX.
    id: 'flux-docs-parameter-hint',
    file: 'apps/docs/src/renderer/editor/marks.ts',
    find: "        title: t('editorFieldHint', { instr: instruction }),\n",
    replace: "        title: /^\\s*DOCPROPERTY\\s+\"flux:[^@\"]+\"\\s*$/i.test(instruction) ? 'Параметр шаблона' : t('editorFieldHint', { instr: instruction }),\n",
  },
  {
    // Метки параметров Flux выделены внутри ячейки; остальные поля Word сохраняют оформление.
    id: 'flux-docs-inline-parameter-chip',
    file: 'apps/docs/src/renderer/editor/marks.ts',
    find: "        'data-instr-field': instruction,\n        class: `doc-ref-field${zoteroClass}`,\n",
    replace: "        'data-instr-field': instruction,\n        'data-flux-parameter': /^\\s*DOCPROPERTY\\s+\"flux:[^@\"]+\"\\s*$/i.test(instruction) ? 'true' : undefined,\n        contenteditable: /^\\s*DOCPROPERTY\\s+\"flux:[^@\"]+\"\\s*$/i.test(instruction) ? 'false' : undefined,\n        class: `doc-ref-field${zoteroClass}${/^\\s*DOCPROPERTY\\s+\"flux:[^@\"]+\"\\s*$/i.test(instruction) ? ' flux-parameter-chip' : ''}`,\n",
  },
  {
    // Цвет берётся из темы бумаги; рамка и отступ ограничены только токенами дополнения.
    id: 'flux-docs-inline-parameter-chip-style',
    file: 'apps/docs/src/renderer/styles.css',
    find: '.doc-ref-field:hover {\n  background: var(--docs-paper-field-bg);\n}',
    replace: '.doc-ref-field:hover {\n  background: var(--docs-paper-field-bg);\n}\n\n.flux-parameter-chip {\n  display: inline-flex;\n  align-items: baseline;\n  padding: 0 0.28em;\n  border: 1px solid color-mix(in srgb, currentColor 24%, transparent);\n  border-radius: 0.35em;\n  background: var(--docs-paper-field-bg);\n  color: inherit;\n  white-space: nowrap;\n  user-select: all;\n}',
  },
  {
    // DOCPROPERTY-поля Flux должны остаться защищённой меткой при чтении DOCX.
    // Остальные неизвестные поля сохраняют прежний режим отображения.
    id: 'flux-docx-docproperty-field',
    file: 'packages/docx-engine/src/parse-props.ts',
    find: '  /^\\s*(DATE|TIME|CREATEDATE|SAVEDATE|NUMPAGES|FILENAME|AUTHOR|PAGEREF|NOTEREF|PAGE)\\b/\n',
    prior: '  /^\\s*(?:(?:DATE|TIME|CREATEDATE|SAVEDATE|NUMPAGES|FILENAME|AUTHOR|PAGEREF|NOTEREF|PAGE)\\b|DOCPROPERTY\\s+"flux:[^"]+")/i\n',
    replace: '  /^\\s*(?:(?:DATE|TIME|CREATEDATE|SAVEDATE|NUMPAGES|FILENAME|AUTHOR|PAGEREF|NOTEREF|PAGE)\\b|DOCPROPERTY\\s+"flux:[^"]+")/\n',
  },
  {
    // Метки и номера строк Flux относятся к скрытым закладкам документа.
    id: 'flux-docx-hidden-bookmarks',
    file: 'packages/docx-engine/src/parse-props.ts',
    find: "    const list = name.startsWith('_') ? hidden : names\n",
    prior: "    const list = name.startsWith('_') || /^FLUX(?:_|$)/i.test(name) ? hidden : names\n",
    replace: "    const list = name.startsWith('_') || /^FLUX_[0-9a-f]{32}$/i.test(name) || /^FLUX(?:ROW|TABLE)_/i.test(name) ? hidden : names\n",
  },
  // GenOffice (since 0.14.1121) preserves table paragraph bookmarks natively, including hidden names.
  {
    id: 'flux-sheet-copy-session-import',
    file: 'apps/sheets/src/main/sheets-main.ts',
    find: "import { createHash, randomUUID } from 'node:crypto'",
    replace: "import { createHash, randomUUID } from 'node:crypto'\nimport { isFluxCopySave, commitFluxSave } from 'electron'",
  },
  {
    // Копия оставляет исходную сессию и журнал правок: иначе следующий Ctrl+S ссылается на закрытый сеанс.
    id: 'flux-sheet-copy-keeps-session',
    file: 'apps/sheets/src/main/sheets-main.ts',
    find: '    // The sidecar session still streams the pre-save bytes; swap it for a',
    replace: '    await commitFluxSave()\n    if (isFluxCopySave()) return { canceled: true, fluxCopySaved: true }\n\n    // The sidecar session still streams the pre-save bytes; swap it for a',
  },
  {
    id: 'flux-sheets-disabled-settings',
    file: 'apps/sheets/src/renderer/App.tsx',
    find: '    const loadSettings = () => void window.desktopApi.getAiSettings().then(setAiSettingsState)',
    prior: '    const loadSettings = () => void window.desktopApi.getAiSettings().then(setAiSettingsState).catch(() => {}) // Flux: скрытые внешние сервисы отключены',
    replace: '    const loadSettings = () => { if (!(window as any).__fluxNoGenOfficeAI) void window.desktopApi.getAiSettings().then(setAiSettingsState).catch(() => {}) } // Flux: GenOffice AI providers disabled',
  },
  {
    // В GenOffice 0.15.259 счётчик слов в русском и итальянском словарях
    // перепутан местами: внизу Блокнота было «0 parole · 0 caratteri».
    id: 'flux-markdown-ru-word-count',
    file: 'apps/markdown/src/renderer/i18n/strings.ts',
    find: "    zoom: 'Масштаб',\n    statusWords: '{n} parole',\n    statusChars: '{n} caratteri',\n",
    replace: "    zoom: 'Масштаб',\n    statusWords: 'Слов: {n}',\n    statusChars: 'Знаков: {n}',\n",
  },
  { id: 'flux-markdown-insert-data', file: 'apps/markdown/src/renderer/App.tsx', find: "  const editorRef = useRef<Editor | null>(null)\n", replace: "  const editorRef = useRef<Editor | null>(null)\n  // Flux: \u0432\u0441\u0442\u0430\u0432\u043a\u0430 \u0434\u0430\u043d\u043d\u044b\u0445 \u0432 \u0437\u0430\u043c\u0435\u0442\u043a\u0443 \u0442\u043e\u043b\u044c\u043a\u043e \u043f\u043e \u044f\u0432\u043d\u043e\u043c\u0443 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044e \u0432 \u043f\u0430\u043d\u0435\u043b\u0438.\n  useEffect(() => {\n    const receive = (event: MessageEvent) => {\n      if (event.source !== window.parent || !['null', 'file://', window.location.origin].includes(event.origin)) return\n      const m = event.data\n      if (m?.flux !== 'office' || !['fluxInsertText', 'fluxInsertTable'].includes(m.event)) return\n      try {\n        const ed = editorRef.current\n        if (!ed || !ed.isEditable) throw new Error('\u0417\u0430\u043c\u0435\u0442\u043a\u0430 \u0437\u0430\u043a\u0440\u044b\u0442\u0430 \u0434\u043b\u044f \u043f\u0440\u0430\u0432\u043a\u0438')\n        const rows = m.payload?.rows\n        const content = m.event === 'fluxInsertText' ? { type: 'text', text: String(m.payload || '') } : {\n          type: 'table', content: rows.map((row: any[], at: number) => ({ type: 'tableRow', content: row.map(value => ({ type: at === 0 ? 'tableHeader' : 'tableCell', content: [{ type: 'paragraph', content: String(value ?? '') ? [{ type: 'text', text: String(value) }] : [] }] })) }))\n        }\n        const ok = ed.chain().focus().insertContent(content).run()\n        window.parent.postMessage({ flux: 'office', op: 'flux:table-inserted', payload: { ok } }, window.location.origin === 'null' || window.location.origin === 'file://' ? '*' : window.location.origin)\n      } catch (err: any) {\n        window.parent.postMessage({ flux: 'office', op: 'flux:table-inserted', payload: { ok: false, error: err.message } }, window.location.origin === 'null' || window.location.origin === 'file://' ? '*' : window.location.origin)\n      }\n    }\n    window.addEventListener('message', receive)\n    return () => window.removeEventListener('message', receive)\n  }, [])\n" },
  {
    // Файл правит другой сотрудник — у остальных только просмотр. Редактор
    // уже умеет «документ защищён»: этот флаг просто становится ещё одной
    // причиной защиты, и лента, колонтитулы и тело закрываются теми же
    // путями, что при защите паролем
    id: 'flux-read-only-state',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "  const [readMode, setReadMode] = useState(false)\n",
    replace: "  const [readMode, setReadMode] = useState(false)\n" +
      "  // Flux Office: файл правит другой — только просмотр (tools/genoffice/patches.mjs)\n" +
      "  const [fluxReadOnly, setFluxReadOnly] = useState(false)\n" +
      "  useEffect(() => (window as any).desktop?.onFluxReadOnly?.((v: boolean) => setFluxReadOnly(v === true)), [])\n",
  },
  {
    id: 'flux-read-only-protect',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "  const isProtected =\n    writeLocked ||\n",
    replace: "  const isProtected =\n    fluxReadOnly ||\n    writeLocked ||\n",
  },
  // ── Одновременная правка (tools/genoffice/inject/docs-collab.ts) ──
  {
    // Модулю совместной правки нужен контекст файла: значения и сеттеры
    // состояния вне тела документа
    id: 'flux-ctx-expose',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "  const fileCtxRef = useRef<FileActionContext>(null as unknown as FileActionContext)\n",
    replace: "  const fileCtxRef = useRef<FileActionContext>(null as unknown as FileActionContext)\n" +
      "  ;(window as any).__fluxCtxRef = fileCtxRef\n",
  },
  {
    id: 'flux-undo-import',
    file: 'apps/docs/src/renderer/editor/extensions.ts',
    find: "import { UndoRedo } from '@tiptap/extensions'\n",
    replace: "import { UndoRedo } from '@tiptap/extensions'\n" +
      "import { FluxUndoRedo } from '../flux/docs-collab'\n",
  },
  {
    // Отмена в сеансе — своя у каждого (Yjs), а не общая история документа
    id: 'flux-undo-main',
    file: 'apps/docs/src/renderer/editor/extensions.ts',
    find: "  UndoRedo,\n  MultiSelect,\n  SearchHighlightExtension,",
    replace: "  FluxUndoRedo,\n  MultiSelect,\n  SearchHighlightExtension,",
  },
  {
    // В сеансе файл после записи не перечитывается: перечитывание заменило
    // бы документ у всех участников и сменило исходник сеанса
    id: 'flux-no-reparse',
    file: 'apps/docs/src/renderer/file-actions.ts',
    find: "    // parse before the identity check: a document opened during this await must not be rewritten\n",
    replace: "    // Flux Office: в сеансе совместной правки файл не перечитывается (tools/genoffice/patches.mjs)\n" +
      "    if ((globalThis as any).__fluxCollab?.active) {\n" +
      "      ctx.setStatus(auto ? t('appAutoSavedAt', { time: new Date().toLocaleTimeString() }) : t('appSaved'))\n" +
      "      return true\n" +
      "    }\n" +
      "    // parse before the identity check: a document opened during this await must not be rewritten\n",
  },
  // Правка соавтора — не своя: не записывается исправлением и не вызывает
  // у каждого участника одну и ту же доправку (иначе абзац после таблицы
  // появился бы столько раз, сколько людей в файле)
  {
    id: 'flux-remote-no-track',
    file: 'apps/docs/src/renderer/editor/revisions.ts',
    find: "            (t) => t.docChanged && !t.getMeta(TRACK_IGNORE) && !t.getMeta('history$'),\n",
    replace: "            (t) => t.docChanged && !t.getMeta(TRACK_IGNORE) && !t.getMeta('history$') && !(t.getMeta('y-sync$') as any)?.isChangeOrigin,\n",
  },
  {
    id: 'flux-remote-table-trailing',
    file: 'apps/docs/src/renderer/editor/extensions.ts',
    find: "          if (!transactions.some((tr) => tr.docChanged)) return null\n          // undo/redo restore what the user had; appending would also wipe the redo stack\n",
    replace: "          if (!transactions.some((tr) => tr.docChanged)) return null\n" +
      "          if (transactions.some((tr) => (tr.getMeta('y-sync$') as any)?.isChangeOrigin)) return null\n" +
      "          // undo/redo restore what the user had; appending would also wipe the redo stack\n",
  },
  {
    id: 'flux-remote-direction',
    file: 'apps/docs/src/renderer/editor/direction.ts',
    find: "          if (!transactions.some((tr) => tr.docChanged)) return null\n          // rewriting the paragraph DOM mid-composition would break the IME\n",
    replace: "          if (!transactions.some((tr) => tr.docChanged)) return null\n" +
      "          if (transactions.some((tr) => (tr.getMeta('y-sync$') as any)?.isChangeOrigin)) return null\n" +
      "          // rewriting the paragraph DOM mid-composition would break the IME\n",
  },
  {
    id: 'flux-remote-caret-marks',
    file: 'apps/docs/src/renderer/editor/caret-marks.ts',
    find: "        appendTransaction: (transactions, oldState, newState) => {\n          const { selection, storedMarks, schema } = newState\n",
    replace: "        appendTransaction: (transactions, oldState, newState) => {\n" +
      "          if (transactions.some((tr) => (tr.getMeta('y-sync$') as any)?.isChangeOrigin)) return null\n" +
      "          const { selection, storedMarks, schema } = newState\n",
  },
  {
    id: 'flux-remote-format-off',
    file: 'apps/docs/src/renderer/editor/marks.ts',
    find: "        appendTransaction: (trs, oldState, state) => {\n          if (!trs.some((tr) => tr.docChanged || tr.storedMarksSet)) return null\n",
    replace: "        appendTransaction: (trs, oldState, state) => {\n" +
      "          if (!trs.some((tr) => tr.docChanged || tr.storedMarksSet)) return null\n" +
      "          if (trs.some((tr) => (tr.getMeta('y-sync$') as any)?.isChangeOrigin)) return null\n",
  },
  // ── Таблица: одновременная правка (tools/genoffice/inject/sheets-collab.ts) ──
  {
    id: 'flux-sheets-collab-import',
    file: 'apps/sheets/src/renderer/App.tsx',
    find: "import { focusWorksheet } from './sheet-focus'\n",
    replace: "import { focusWorksheet } from './sheet-focus'\n" +
      "import './flux/sheets-collab'\nimport './flux/blank-sheets'\n",
  },
  {
    // Модулю совместной правки нужны Univer (мутации) и состояние книги
    // (загружена ли целиком, перестраивается ли после записи)
    id: 'flux-sheets-expose',
    file: 'apps/sheets/src/renderer/App.tsx',
    find: "    univerRef.current = runtime\n    // The hidden spare can have a canvas/editor",
    replace: "    univerRef.current = runtime\n" +
      "    ;(window as any).__fluxSheets = { univerRef, lazyWorkbookRef }\n" +
      "    // The hidden spare can have a canvas/editor",
  },
  {
    // Редактор стоит в окне программы, и щелчок по панели параметров рядом уводит
    // фокус из него целиком. Это не выход из колонтитула: Word тоже держит его
    // открытым, пока человек в другом окне. Закрываем, когда он вернулся в текст.
    id: 'flux-docs-hf-outside-focus',
    file: 'apps/docs/src/renderer/editor/hf-editor.ts',
    find: "      if (document.activeElement && host.contains(document.activeElement)) return\n      exit()\n",
    replace: "      if (document.activeElement && host.contains(document.activeElement)) return\n" +
      "      // пока идёт blur, окно ещё числит фокус за собой: спрашиваем шагом позже\n" +
      "      setTimeout(() => {\n" +
      "        const inside = (el: Element | null) => !!el && (host.contains(el) || !!el.closest(KEEP_OPEN_SELECTOR))\n" +
      "        if (exited || inside(document.activeElement)) return\n" +
      "        if (document.hasFocus()) return exit()\n" +
      "        const back = (ev: FocusEvent) => {\n" +
      "          document.removeEventListener('focusin', back, true)\n" +
      "          if (!exited && !inside(ev.target instanceof Element ? ev.target : null)) exit()\n" +
      "        }\n" +
      "        document.addEventListener('focusin', back, true)\n" +
      "      }, 0)\n",
  },
  {
    // Сохранение закрывало открытый колонтитул, а у нас оно идёт само через секунду
    // после правки: человек набирал бы колонтитул по одному слову
    id: 'flux-docs-hf-save-keeps-open',
    file: 'apps/docs/src/renderer/editor/hf-editor.ts',
    find: "  const onCommitEvent = () => {\n    const next = changed()\n    if (next) opts.onCommit(next)\n    exit()\n",
    replace: "  const onCommitEvent = (ev: Event) => {\n    const next = changed()\n    if (next) opts.onCommit(next)\n    if ((ev as CustomEvent).detail !== 'save') exit()\n",
  },
  {
    id: 'flux-docs-hf-save-event',
    file: 'apps/docs/src/renderer/file-actions.ts',
    find: "    // flush pending in-place table cell / textbox edits into the PM doc first\n    window.dispatchEvent(new Event('ai-docs-commit-tables'))\n",
    replace: "    // flush pending in-place table cell / textbox edits into the PM doc first\n    window.dispatchEvent(new CustomEvent('ai-docs-commit-tables', { detail: 'save' }))\n",
  },
  {
    // Колонтитул редактор читал упрощённо: от поля оставался текст, и первая же
    // правка колонтитула стирала в нём все параметры. Свои поля держим полями.
    id: 'flux-docx-hf-parameter',
    file: 'packages/docx-engine/src/parse.ts',
    find: "    return span.replace(/<(\\/?)w:fldChar\\b/g, `<$1${KEPT_FLD_CHAR}`)\n",
    replace: "    return span.replace(/<(\\/?)w:fldChar\\b/g, `<$1${KEPT_FLD_CHAR}`)\n" +
      "  if (/^\\s*DOCPROPERTY\\s+(?:\"|&quot;)flux:/i.test(field.instr) && field.children.length === 0 && field.separateEnd >= 0)\n" +
      "    return span.replace(/<(\\/?)w:fldChar\\b/g, `<$1${KEPT_FLD_CHAR}`)\n",
  },
  {
    id: 'flux-docx-hf-parameter-simple',
    file: 'packages/docx-engine/src/parse.ts',
    find: "        return `<w:r>${rPr}<w:t>${PAGE_MARK}</w:t></w:r>`\n      }\n      return inner ?? whole\n",
    replace: "        return `<w:r>${rPr}<w:t>${PAGE_MARK}</w:t></w:r>`\n      }\n      if (/^\\s*DOCPROPERTY\\s+(?:\"|&quot;)flux:/i.test(instr)) return whole\n      return inner ?? whole\n",
  },
  // ── Вкладка Flux в ленте Word и Таблицы (inject/flux-ribbon.tsx) ──
  // Раньше здесь была одна кнопка; теперь настоящая вкладка с группами
  // «Переводчик», «Данные», «Шаблоны», «Документ». Каждая кнопка шлёт окну Flux
  // одно сообщение flux:open-panel с полем command.
  {
    id: 'flux-ribbon-docs-import',
    file: 'apps/docs/src/renderer/components/Ribbon.tsx',
    find: "} from './ribbon-tabs'\n",
    replace: "} from './ribbon-tabs'\nimport { FluxRibbonTab } from '../flux/flux-ribbon'\nimport { BlankRibbonTab } from '../flux/blank-ribbon'\n",
  },
  {
    id: 'flux-ribbon-docs',
    file: 'apps/docs/src/renderer/components/Ribbon.tsx',
    find: '        <span className="ribbon-tabs-spacer" />\n        <div className="ribbon-mode-cluster">',
    prior: FLUX_TAB_BUTTON_OLD_DOCS,
    replace: '        <button type="button" data-blank-tab="" className={`ribbon-tab ${(tab as string) === \'lk-blank\' ? \'active\' : \'\'}`} aria-label="Шаблон" title="Шаблон" onClick={() => { collapse.onTabPress((tab as string) === \'lk-blank\'); setTab(\'lk-blank\' as never); setDropdown(null) }}>Шаблон</button>\n' +
      '        <button type="button" className={`ribbon-tab ${(tab as string) === \'flux\' ? \'active\' : \'\'}`} aria-label="Flux" title="Flux" onClick={() => { collapse.onTabPress((tab as string) === \'flux\'); setTab(\'flux\' as never); setDropdown(null) }}>Flux</button>\n' +
      '        <span className="ribbon-tabs-spacer" />\n        <div className="ribbon-mode-cluster">',
  },
  {
    id: 'flux-ribbon-docs-body',
    file: 'apps/docs/src/renderer/components/Ribbon.tsx',
    find: "        {tab === 'headerFooter' && hfEditing ? (",
    replace: "        {(tab as string) === 'lk-blank' ? (\n          <BlankRibbonTab variant=\"docs\" />\n        ) : (tab as string) === 'flux' ? (\n          <FluxRibbonTab variant=\"docs\" />\n        ) : tab === 'headerFooter' && hfEditing ? (",
  },
  {
    id: 'flux-ribbon-sheets-import',
    file: 'apps/sheets/src/renderer/ExcelShell.tsx',
    find: "} from './clear-selection-keyboard'\n",
    replace: "} from './clear-selection-keyboard'\nimport { FluxRibbonTab } from './flux/flux-ribbon'\nimport { BlankRibbonTab } from './flux/blank-ribbon'\n",
  },
  {
    id: 'flux-ribbon-sheets',
    file: 'apps/sheets/src/renderer/ExcelShell.tsx',
    find: '          <span className="ribbon-tabs-spacer" />\n          <span className="workbook-status"',
    prior: FLUX_TAB_BUTTON_OLD_SHEETS,
    replace: '          <button type="button" data-blank-tab="" className={`ribbon-tab ${(activeTab as string) === \'Blank\' ? \'active\' : \'\'}`} aria-label="Шаблон" title="Шаблон" onClick={() => { collapse.onTabPress((activeTab as string) === \'Blank\'); setActiveTab(\'Blank\' as never) }}>Шаблон</button>\n' +
      '          <button type="button" className={`ribbon-tab ${(activeTab as string) === \'Flux\' ? \'active\' : \'\'}`} aria-label="Flux" title="Flux" onClick={() => { collapse.onTabPress((activeTab as string) === \'Flux\'); setActiveTab(\'Flux\' as never) }}>Flux</button>\n' +
      '          <span className="ribbon-tabs-spacer" />\n          <span className="workbook-status"',
  },
  {
    id: 'flux-ribbon-sheets-body',
    file: 'apps/sheets/src/renderer/ExcelShell.tsx',
    find: "  if (activeTab === 'Chart Design') {\n    const canConvert",
    replace: "  if ((activeTab as string) === 'Blank') return <BlankRibbonTab variant=\"sheets\" />\n  if ((activeTab as string) === 'Flux') return <FluxRibbonTab variant=\"sheets\" />\n  if (activeTab === 'Chart Design') {\n    const canConvert",
  },
  {
    id: 'flux-ribbon-pdf',
    file: 'apps/pdf/src/renderer/App.tsx',
    find: '          <span className="ribbon-tabs-spacer" />\n          {readOnly && <span className="tb-readonly">',
    replace: '          <button type="button" className="ribbon-tab" aria-label="Flux" title="Flux" onClick={() => window.parent.postMessage({ flux: \'office\', op: \'flux:open-panel\' }, (window.location.origin === \'null\' || window.location.origin === \'file://\' ? \'*\' : window.location.origin))}>Flux</button>\n' +
      '          <span className="ribbon-tabs-spacer" />\n          {readOnly && <span className="tb-readonly">',
  },
  {
    id: 'flux-ribbon-markdown',
    file: 'apps/markdown/src/renderer/components/Ribbon.tsx',
    find: '        <RibbonExpandButton state={collapse} label={t(\'ribbonExpand\')} />',
    replace: '        <button type="button" className="qa-btn qa-save-as" aria-label="Flux" title="Flux" onMouseDown={(e) => e.preventDefault()} onClick={() => window.parent.postMessage({ flux: \'office\', op: \'flux:open-panel\' }, (window.location.origin === \'null\' || window.location.origin === \'file://\' ? \'*\' : window.location.origin))}>Flux</button>\n' +
      '        <RibbonExpandButton state={collapse} label={t(\'ribbonExpand\')} />',
  },
  {
    id: 'flux-disable-docs-ai-settings-read',
    file: 'apps/docs/src/renderer/App.tsx',
    find: '    const loadSettings = () => void window.desktop.getAiSettings().then(setSettings)',
    replace: '    const loadSettings = () => (window as any).__fluxNoGenOfficeAI ? undefined : void window.desktop.getAiSettings().then(setSettings)',
  },
  {
    // Flux Office does not expose GenOffice's external-agent editor bridge.
    // FluxAssistant is provided by the Flux shell and remains separate.
    id: 'flux-disable-docs-mcp-ai-bridge',
    file: 'apps/docs/src/renderer/App.tsx',
    find: '    if (tornDown || !editor) return\n    return installMcpBridge({\n      getCtx: () => fileCtxRef.current,',
    replace: '    if ((window as any).__fluxNoGenOfficeAI || tornDown || !editor) return\n    return installMcpBridge({\n      getCtx: () => fileCtxRef.current,',
  },
  {
    id: 'flux-disable-sheets-mcp-ai-bridge',
    file: 'apps/sheets/src/renderer/App.tsx',
    find: '  useEffect(() => {\n    const handlers = mcpSheetHandlersRef\n    return installSheetsMcpBridge({',
    replace: '  useEffect(() => {\n    if ((window as any).__fluxNoGenOfficeAI) return\n    const handlers = mcpSheetHandlersRef\n    return installSheetsMcpBridge({',
  },
  {
    // Flux скрывает встроенную панель ассистента редактора в electron-renderer.js. Лист должен занять
    // всё окно: без этой колонки он попадает в пустую ячейку шириной 34/360 px.
    id: 'flux-sheets-fill-hidden-assistant-layout',
    file: 'apps/sheets/src/renderer/styles.css',
    find: '.app-shell.copilot-collapsed .sheet-body {\n  grid-template-columns: 34px minmax(0, 1fr);\n}',
    replace: '.app-shell.copilot-collapsed .sheet-body {\n  grid-template-columns: 34px minmax(0, 1fr);\n}\n\n/* Панель ассистента скрыта в оболочке Flux, поэтому лист занимает всё окно. */\n.sheet-body,\n.app-shell.copilot-collapsed .sheet-body {\n  grid-template-columns: minmax(0, 1fr);\n}',
  },
  {
    // Univer при вставке и удалении строк и столбцов сам переписывает имена
    // Excel (UpdateDefinedNameController), и журнал помечает их изменёнными.
    // Во Flux метки полей и есть имена Excel, поэтому сохранение падало при
    // любом удалении столбца и слиянии. Снимок имён применяется последним, уже
    // после сдвигов, и отражает итоговую модель; номера листов меняет только
    // sheetPlan, поэтому ошибка остаётся лишь для него.
    id: 'flux-gateway-defined-names-with-row-col',
    file: 'packages/xlsx-gateway/src/gateway/xlsx-gateway.ts',
    find: '    definedNamesState !== null &&\n    (structuralOps.some((sheet) => sheet.ops.length > 0) || sheetPlan !== undefined)\n  ) {',
    replace: '    definedNamesState !== null &&\n    sheetPlan !== undefined\n  ) {',
  },
  {
    // Когда есть снимок имён, applyDefinedNamesState всё равно выбросит все
    // обычные имена (метки полей), оставив встроенные, скрытые и перечисленные
    // в preserveNames. Сдвигать выбрасываемое бессмысленно, а метка удалённого
    // столбца падала с «A formula references the deleted range». Поэтому тот же
    // фильтр вынесен в общую функцию и применяется до сдвига.
    id: 'flux-gateway-drop-modeled-names-before-shift-fn',
    file: 'packages/xlsx-gateway/src/gateway/xlsx-defined-names.ts',
    find: "  // Drop every modeled entry from the existing section, keeping built-ins,\n  // hidden names, and preserve-listed ones in place.\n  const xml = workbookXml.replace(\n    /<definedName\\b[^>]*>[\\s\\S]*?<\\/definedName>|<definedName\\b[^>]*\\/>/g,\n    (element) => {\n      const name = /\\bname=\"([^\"]*)\"/.exec(element)?.[1] ?? ''\n      const unescaped = unescapeXml(name)\n      const keep =\n        unescaped.startsWith('_xlnm') ||\n        /\\bhidden=\"(?:1|true)\"/.test(element) ||\n        preserved.has(unescaped)\n      return keep ? element : ''\n    },\n  )\n",
    replace: "  // Drop every modeled entry from the existing section, keeping built-ins,\n  // hidden names, and preserve-listed ones in place.\n  const xml = dropModeledDefinedNames(workbookXml, preserved)\n",
  },
  {
    id: 'flux-gateway-drop-modeled-names-before-shift-decl',
    file: 'packages/xlsx-gateway/src/gateway/xlsx-defined-names.ts',
    find: 'export function applyDefinedNamesState(',
    replace: "/** Убрать из workbook.xml имена, которые заменит снимок: все обычные, кроме\n *  встроенных `_xlnm*`, скрытых и сохраняемых (preserve). */\nexport function dropModeledDefinedNames(workbookXml: string, preserved: ReadonlySet<string>): string {\n  return workbookXml.replace(\n    /<definedName\\b[^>]*>[\\s\\S]*?<\\/definedName>|<definedName\\b[^>]*\\/>/g,\n    (element) => {\n      const name = /\\bname=\"([^\"]*)\"/.exec(element)?.[1] ?? ''\n      const unescaped = unescapeXml(name)\n      const keep =\n        unescaped.startsWith('_xlnm') ||\n        /\\bhidden=\"(?:1|true)\"/.test(element) ||\n        preserved.has(unescaped)\n      return keep ? element : ''\n    },\n  )\n}\n\nexport function applyDefinedNamesState(",
  },
  {
    id: 'flux-gateway-drop-modeled-names-before-shift-import',
    file: 'packages/xlsx-gateway/src/gateway/xlsx-gateway.ts',
    find: '  applyDefinedNamesState,\n  DefinedNameError,',
    replace: '  applyDefinedNamesState,\n  dropModeledDefinedNames,\n  DefinedNameError,',
  },
  {
    id: 'flux-gateway-drop-modeled-names-before-shift-call',
    file: 'packages/xlsx-gateway/src/gateway/xlsx-gateway.ts',
    find: '    const shiftedWorkbook = shiftDefinedNames(workbookXml, sheetName, ops)\n',
    replace: '    // Имена, которые потом заменит снимок, не сдвигаем: метка удалённого\n    // столбца иначе роняет сдвиг (StructuralShiftError).\n    if (definedNamesState !== null) {\n      const kept = dropModeledDefinedNames(workbookXml, new Set(definedNamesState.preserveNames))\n      if (kept !== workbookXml) {\n        workbookXml = kept\n        pkg.write(workbookPath, workbookXml)\n        touchedEntries.add(workbookPath)\n      }\n    }\n    const shiftedWorkbook = shiftDefinedNames(workbookXml, sheetName, ops)\n',
  },
  {
    // Шлюз теперь принимает снимок имён вместе со сдвигом строк и столбцов
    // (он отбрасывает обычные имена до сдвига), поэтому откладывать имена на
    // вторую фазу нужно только при операциях над листами, где шлюз по-прежнему
    // отказывает. Иначе первая фаза сдвигала метки удалённого столбца и падала.
    id: 'flux-save-defined-names-with-row-col',
    file: 'apps/sheets/src/renderer/save-actions.ts',
    find: '  const heldNames = hasShifts ? definedNamesState : null\n',
    replace: '  const heldNames = sheetOps.length > 0 ? definedNamesState : null\n',
  },
  {
    id: 'flux-save-defined-names-first-phase',
    file: 'apps/sheets/src/renderer/save-actions.ts',
    find: '      definedNamesState: splitSave ? null : definedNamesState,\n',
    replace: '      definedNamesState: heldNames !== null ? null : definedNamesState,\n',
  },
  {
    // Не открывшийся файл редактор подменяет чистым листом. Сохранить такой лист
    // значит стереть документ, поэтому окно программы узнаёт об этом сразу,
    // закрывает лист сообщением и записи не принимает.
    id: 'flux-docs-open-failed',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "    if (outcome === 'failed' && !fileCtxRef.current.doc) await newFileImpl(fileCtxRef.current)\n    return outcome\n",
    replace: "    if (outcome === 'failed') (window.desktop as any).fluxTell?.('openFailed', null)\n    if (outcome === 'failed' && !fileCtxRef.current.doc) await newFileImpl(fileCtxRef.current)\n    return outcome\n",
  },
  {
    // «Файл → Создать» заводит настоящий файл рядом: документа без файла в программе нет
    id: 'flux-docs-new-file',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "    () => runGuardedDocumentAction(() => window.desktop.confirmDocumentReplace(), resetFile),\n    [resetFile],\n",
    replace: "    () => (window.desktop as any).fluxTell ? Promise.resolve((window.desktop as any).fluxTell('newFile', null)) : runGuardedDocumentAction(() => window.desktop.confirmDocumentReplace(), resetFile),\n    [resetFile],\n",
  },
  {
    // Печать в браузере берёт все листы разом: размер каждого задаёт мост
    // (правило @page). Делить на части и склеивать, как в оболочке, нечем.
    id: 'flux-docs-print-one-job',
    file: 'apps/docs/src/renderer/file-actions.ts',
    find: '      if (pvPages.length > PRINT_CHUNK) groups = chunkPrintGroups(groups, PRINT_CHUNK)\n',
    replace: '      if ((window as any).__fluxPrint) groups = [{ w: groups[0].w, h: groups[0].h, from: 0, to: pvPages.length - 1 }]\n      else if (pvPages.length > PRINT_CHUNK) groups = chunkPrintGroups(groups, PRINT_CHUNK)\n',
  },
  {
    // Когда человек остановился, решает окно программы. Само автосохранение
    // остаётся родным: оно знает, что правится ячейка или идёт набор иероглифом.
    id: 'flux-docs-autosave-now',
    file: 'apps/docs/src/renderer/App.tsx',
    find: "    window.addEventListener('blur', tick)\n    return () => {\n      window.clearInterval(id)\n      cancelWait()\n",
    replace: "    window.addEventListener('blur', tick)\n    window.addEventListener('flux-autosave', tick)\n    return () => {\n      window.removeEventListener('flux-autosave', tick)\n      window.clearInterval(id)\n      cancelWait()\n",
  },
  {
    id: 'flux-sheets-autosave-now',
    file: 'apps/sheets/src/renderer/App.tsx',
    find: "    window.addEventListener('blur', tick)\n    return () => {\n      window.clearInterval(id)\n      window.removeEventListener('blur', tick)\n",
    replace: "    window.addEventListener('blur', tick)\n    window.addEventListener('flux-autosave', tick)\n    return () => {\n      window.removeEventListener('flux-autosave', tick)\n      window.clearInterval(id)\n      window.removeEventListener('blur', tick)\n",
  },
  // Меню «Файл» у Таблицы, PDF и Блокнота было в меню самой программы GenOffice.
  // Здесь его рисует окно LK-in (src/components/office/useFileMenu.tsx), кнопка — в редакторе
  {
    id: 'flux-sheets-file-button',
    file: 'apps/sheets/src/renderer/ExcelShell.tsx',
    find: "          onDoubleClick={collapse.onTabsDoubleClick}\n        >\n          <button\n",
    replace: `          onDoubleClick={collapse.onTabsDoubleClick}\n        >\n${FILE_BUTTON}          <button\n`,
  },
  {
    id: 'flux-pdf-file-button',
    file: 'apps/pdf/src/renderer/App.tsx',
    find: "        <div className=\"ribbon-tabs\" onDoubleClick={collapse.onTabsDoubleClick}>\n          <button\n",
    replace: `        <div className="ribbon-tabs" onDoubleClick={collapse.onTabsDoubleClick}>\n${FILE_BUTTON}          <button\n`,
  },
  {
    id: 'flux-markdown-file-button',
    file: 'apps/markdown/src/renderer/components/Ribbon.tsx',
    find: "      <div className=\"ribbon-tabs\">\n        <button\n",
    replace: `      <div className="ribbon-tabs">\n${FILE_BUTTON}        <button\n`,
  },
];

/**
 * Вкладка ленты, открывающая панель данных проекта, называется «Проект»
 * (решение владельца 20.12.2026; раньше — «Flux»). Прежний текст правки
 * остаётся в prior: кэш исходника, уже пропатченный старой сборкой,
 * обновляется на месте, а не получает вторую кнопку.
 */
const RIBBON_TAB_LABEL = 'Проект';
for (const patch of PATCHES) {
  if (!['flux-ribbon-docs', 'flux-ribbon-sheets', 'flux-ribbon-pdf', 'flux-ribbon-markdown'].includes(patch.id)) continue;
  const previous = patch.replace;
  patch.replace = previous
    .replaceAll('aria-label="Flux" title="Flux"', `aria-label="${RIBBON_TAB_LABEL}" title="${RIBBON_TAB_LABEL}"`)
    .replace('>Flux</button>', `>${RIBBON_TAB_LABEL}</button>`);
  if (patch.replace === previous) throw new Error(`правка «${patch.id}»: подпись вкладки не найдена`);
  patch.prior = [...[].concat(patch.prior ?? []), previous];
}

/** Внести правки; вернуть, что сделано. Не нашлось места — ошибка */
export function verifyTableBookmarks(src) {
  const requirements = [
    ['packages/docx-engine/src/parse.ts', 'cellBookmarkNames.hiddenBookmarks'],
    ['packages/docx-engine/src/types.ts', 'hiddenBookmarks?: string[]'],
    ['apps/docs/src/renderer/editor/convert.ts', "nodeBookmarks(paragraph, 'hiddenBookmarks') ?? null"],
    ['apps/docs/src/renderer/editor/convert.ts', '...(hiddenBookmarks?.length ? { hiddenBookmarks } : {})'],
    ['packages/docx-engine/src/generate.ts', "'hiddenBookmarks' in paragraph && paragraph.hiddenBookmarks"],
    ['packages/docx-engine/src/generate.ts', '${marks.ends}</w:p>'],
  ];
  for (const [file, token] of requirements) {
    if (!readFileSync(join(src,file),'utf8').includes(token)) throw Error('GenOffice: проверьте поддержку закладок таблиц в '+file);
  }
  return true;
}

export function applyPatches(src) {
  verifyTableBookmarks(src);
  const done = [];
  for (const p of PATCHES) {
    const path = join(src, p.file);
    let text = readFileSync(path, 'utf8');
    if (text.includes(p.replace)) { done.push(`${p.id}: уже есть`); continue; }
    // Upgrade the earlier Flux-only safe fallback if the cached source was
    // already patched by a previous build of this integration.
    const target = [].concat(p.prior ?? []).find((prior) => text.includes(prior)) ?? p.find;
    const at = text.indexOf(target);
    if (at < 0) throw new Error(`правка «${p.id}»: в ${p.file} не нашлось места — сменился исходник GenOffice?`);
    if (text.indexOf(target, at + 1) >= 0) throw new Error(`правка «${p.id}»: место в ${p.file} не единственное`);
    writeFileSync(path, text.slice(0, at) + p.replace + text.slice(at + target.length));
    done.push(`${p.id}: внесена`);
  }
  done.push(...applyGatewaySavePatches(src));
  done.push(...applyRendererSavePatches(src));
  done.push(...applyJournalSavePatches(src));
  return done;
}
