/**
 * Выпуск: реквизиты, номера бланк-заказов, проверка, ревизия, файлы.
 *
 * Номер документа и ревизия в колонтитуле, дата на титуле и в «Учёте ревизий»
 * берутся из одного выпуска — в бланках E06 они расходились (титул 26.05.2025,
 * лист учёта 26.05.2026; колонтитул «2002_1» внутри 2003). «Что изменилось»
 * считается от снимка прошлого выпуска и подставляется в описание ревизии.
 *
 * Своего счётчика ревизий больше нет (решение владельца 20.12.2026, п. 9):
 * ревизия у документа одна и ведётся в Документообороте. Номер берётся из
 * строки ДО, привязанной к спецификации (панель «Офис» справа), выпуск идёт
 * окном выпуска ДО — с проверкой файла, имени по маске и отпечатка. Снимок
 * позиций для «Что изменилось» записывается после выпуска под тем же номером.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileSpreadsheet, FileText, FolderUp, Send, AlertTriangle, CircleCheck, History, Download } from 'lucide-react';
import type { Catalog } from '../../../catalog/model';
import { textOf } from '../../../catalog/model';
import type { SelectionItemData, IssueInfo } from '../../../catalog/selection';
import { HEADER_FIELDS } from '../../../catalog/selection';
import type { BlankLang, BlankTemplate } from '../../../catalog/blank/model';
import { defaultBlankTemplate } from '../../../catalog/blank/defaults';
import { buildBlankData } from '../../../catalog/blank/data';
import { renderBlank } from '../../../catalog/blank/render';
import { checkList, diffItems, diffText } from '../../../catalog/checks';
import { catalogService, type SelectionList, type StoredIssue } from '../../services/catalogService';
import { useCatalogStore } from '../../store/catalogStore';
import { useToastStore } from '../../store/toastStore';
import { useStore } from '../../store/store';
import { gridsToXlsx, bytesToExplorer } from '../../lib/blankXlsx';
import { editorHref } from '../../lib/officeFiles';
import { documentHtml, footerTemplate } from '../../lib/blankHtml';
import { reportSaveError, saveBytes } from '../../lib/saveToWindows';
import { base64ToBytes } from '../../lib/windowsFiles';
import { Area, Btn, Chip, Field, Input, Seg, Select, SectionTitle, confirmAsk } from '../catalog/ui';
import { can } from '../../lib/permissions';
import { useBuilderDocument } from './builderDocs';
import IssueDialog from '../docflow/IssueDialog';
import { useProjectDocs } from '../docflow/useProjectDocs';
import { useBindingLedger } from '../explorer/useProjectFolderBindings';
import { blankWorkbook, blankTemplateXlsx, blankEngineOf, BLANK_ENGINE_KEY, type BlankEngine } from '../../lib/blankTemplateXlsx';

const today = () => new Date().toISOString().slice(0, 10);


export default function IssuePanel({ catalog, list, items, canIssue, onUpdateList }: {
  catalog: Catalog; list: SelectionList; items: SelectionItemData[]; canIssue: boolean;
  onUpdateList: (patch: Partial<Pick<SelectionList, 'header' | 'orderNos' | 'templateId' | 'lang'>>) => Promise<void>;
}) {
  const navigate = useNavigate();
  const templates = useCatalogStore((s) => s.templates);
  const loadTemplates = useCatalogStore((s) => s.loadTemplates);
  const addToast = useToastStore((s) => s.addToast);
  const user = useStore((s) => s.user);
  const [header, setHeader] = useState(list.header);
  const [orderNos, setOrderNos] = useState(list.orderNos);
  const [issues, setIssues] = useState<StoredIssue[]>([]);
  const [issue, setIssue] = useState<IssueInfo>({ rev: '', date: today(), reason: 'Выпущено для согласования', prepared: user?.name || '' });
  // Документ спецификации — строка ДО: от неё номер ревизии и выпуск (server/docflowBindings.ts)
  const doc = useBuilderDocument(list.projectId, list.id);
  const { docs } = useProjectDocs([list.projectId], !!doc.item);
  const { bindings: folderBindings } = useBindingLedger(user?.id);
  const [doIssueOpen, setDoIssueOpen] = useState(false);
  const docRevision = doc.item?.revision || '';
  const docIssued = !!doc.item && doc.issues.some((i) => i.revision === docRevision);
  useEffect(() => { setIssue((s) => ({ ...s, rev: docRevision })); }, [docRevision]);
  const mayIssueDoc = canIssue && can(user, 'docflow.issue');
  const [diff, setDiff] = useState('');
  const [busy, setBusy] = useState('');
  const lang = list.lang as BlankLang;

  useEffect(() => { loadTemplates(); }, [loadTemplates]);
  useEffect(() => { setHeader(list.header); setOrderNos(list.orderNos); }, [list.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const reloadIssues = async () => {
    try {
      const { issues: all } = await catalogService.issues(list.id, true);
      setIssues(all);
      const last = all[all.length - 1];
      // Номер ревизии не считается здесь: его даёт строка ДО документа
      setIssue((s) => ({ ...s, checked: last?.checked || s.checked, approved: last?.approved || s.approved }));
      setDiffEdited(false);
    } catch { setIssues([]); }
  };
  useEffect(() => { reloadIssues(); }, [list.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // «Что изменилось» — от снимка прошлого выпуска до позиций сейчас. Считалось
  // только при смене числа позиций, и правка количества в строке сюда не
  // доезжала. Поправленный руками текст не перетираем
  const autoDiff = useMemo(() => diffText(diffItems(catalog, issues[issues.length - 1]?.snapshot?.items || [], items)), [catalog, issues, items]);
  const [diffEdited, setDiffEdited] = useState(false);
  useEffect(() => { if (!diffEdited) setDiff(autoDiff); }, [autoDiff, diffEdited]);

  const tpl: BlankTemplate = templates.find((t) => t.id === list.templateId)?.layout
    || templates.find((t) => t.isDefault)?.layout || defaultBlankTemplate();
  const repeat = tpl.sheets.find((s) => s.repeat !== 'none')?.repeat || 'family';
  const data = useMemo(() => buildBlankData({ catalog, header, items, orderNos, issue, revisions: [...issues, issue] }, repeat), [catalog, header, items, orderNos, issue, issues, repeat]);
  const problems = useMemo(() => checkList(catalog, items, { header, requiredHeader: ['docNo', 'object', 'customer'] }), [catalog, items, header]);
  const errors = problems.filter((p) => p.level === 'error');
  const dirtyHeader = JSON.stringify(header) !== JSON.stringify(list.header) || JSON.stringify(orderNos) !== JSON.stringify(list.orderNos);

  const fileBase = `${header.docNo || list.name}${issue.rev ? `_${issue.rev}` : ''}`.replace(/[\\/:*?"<>|]+/g, '-');
  const grids = () => renderBlank(tpl, data, lang);
  // Книга бланка: из шаблона Excel или старым генератором (план кода, п. 9). Выбор — у ведомости:
  // бланк старого вида (уже выпускали) собирается как раньше и предлагает перевести на шаблон
  const engine = blankEngineOf(header, issues.length > 0, localStorage.getItem('flux.blank.legacy') === '1');
  const legacyBlank = engine === 'legacy';
  const setEngine = async (next: BlankEngine) => {
    // В реквизиты: и в сохранённые, и в набранные — иначе «Сохранить реквизиты» вернул бы прежний выбор
    setHeader((h) => ({ ...h, [BLANK_ENGINE_KEY]: next }));
    try { await onUpdateList({ header: { ...list.header, [BLANK_ENGINE_KEY]: next } }); }
    catch (e: any) { addToast(e?.message || 'Выбор генератора не сохранился', 'error'); }
  };
  const toggleLegacy = (on: boolean) => { void setEngine(on ? 'legacy' : 'template'); };
  const toTemplate = async () => {
    if (!(await confirmAsk('Перевести бланк на шаблон?', 'Новые выгрузки и выпуски этой ведомости пойдут по шаблону Excel. Прошлые выпуски не меняются: «Скачать этот выпуск ещё раз» собирает их как раньше.', { confirmLabel: 'Перевести' }))) return;
    await setEngine('template');
    addToast('Бланк переведён на шаблон Excel', 'success');
  };
  const workbook = () => blankWorkbook(tpl, data, lang, legacyBlank);

  const saveHeader = async () => {
    try { await onUpdateList({ header, orderNos }); addToast('Реквизиты сохранены', 'success'); } catch (e: any) { addToast(e?.message || 'Не сохранилось', 'error'); }
  };

  const excel = async (to: 'disk' | 'explorer') => {
    setBusy('Собираю Excel…');
    try {
      const bytes = await workbook();
      if (to === 'disk') {
        // Куда легло, говорит сама выгрузка
        reportSaveError(await saveBytes(`${fileBase}.xlsx`, bytes, { server: true }), 'Не сохранилось');
      } else {
        const made = await bytesToExplorer(`${fileBase}.xlsx`, bytes, 'XLSX', issue.rev);
        addToast(`Бланк положен в Проводник: ${made.name}`, 'success');
        navigate(editorHref(made));
      }
    } catch (e: any) { addToast(`Excel не собрался: ${e?.message || e}`, 'error'); } finally { setBusy(''); }
  };

  const pdf = async () => {
    setBusy('Собираю PDF…');
    try {
      const g = grids();
      const html = documentHtml(g, fileBase);
      // Печать страницы браузером: там есть «Сохранить как PDF»
      const w = window.open('', '_blank');
      if (!w) { addToast('Браузер не дал открыть окно печати', 'error'); return; }
      w.document.write(html); w.document.close();
      setTimeout(() => { try { w.print(); } catch { /* окно закрыли */ } }, 400);
    } catch (e: any) { addToast(`PDF не собрался: ${e?.message || e}`, 'error'); } finally { setBusy(''); }
  };

  // Выпуск — окном ДО: файл документа, имя по маске, статус, порядок ревизий, отпечаток
  const doIssue = async () => {
    if (!doc.item) return;
    if (errors.length && !(await confirmAsk('Выпустить с ошибками?', `В ведомости ${errors.length} ошибок. Бланк уйдёт заводу с ними.`, { confirmLabel: 'Продолжить', tone: 'danger' }))) return;
    // Выпуск запоминает генератор, которым собран бланк: следующий выпуск соберётся так же
    const withEngine = header[BLANK_ENGINE_KEY] ? header : { ...header, [BLANK_ENGINE_KEY]: engine };
    if (dirtyHeader || withEngine !== header) {
      try { await onUpdateList({ header: withEngine, orderNos }); setHeader(withEngine); } catch (e: any) { addToast(e?.message || 'Реквизиты не сохранились', 'error'); return; }
    }
    setDoIssueOpen(true);
  };
  // ДО выпустил ревизию: тот же номер — снимок позиций для «Что изменилось» и отметка «выпущено» у позиций
  const afterDocIssue = async (rev: string) => {
    setBusy('Записываю снимок выпуска…');
    try {
      await catalogService.issue(list.id, { ...issue, rev, diffText: diff, fileId: null });
      addToast(`Ревизия ${rev} выпущена через Документооборот`, 'success');
      await reloadIssues(); await doc.reload();
    } catch (e: any) { addToast(e?.message || 'Снимок выпуска не записался', 'error'); } finally { setBusy(''); }
  };

  /**
   * Прошлый выпуск — ровно таким, каким он ушёл: номера б/з, шаблон и язык
   * из снимка, а не сегодняшние. Выпуски до 1.12.0 их в снимке не держали —
   * для них берутся текущие
   */
  const reissue = async (it: StoredIssue) => {
    if (!it.snapshot) return;
    setBusy('Собираю прошлый выпуск…');
    try {
      const snap = it.snapshot;
      const itTpl: BlankTemplate = (snap.templateId !== undefined
        ? templates.find((t) => t.id === snap.templateId)?.layout || templates.find((t) => t.isDefault)?.layout
        : undefined) || tpl;
      const itRepeat = itTpl.sheets.find((x) => x.repeat !== 'none')?.repeat || 'family';
      const d = buildBlankData({ catalog, header: snap.header, items: snap.items, orderNos: snap.orderNos || orderNos, issue: it, revisions: issues.filter((x) => x.createdAt <= it.createdAt) }, itRepeat);
      // W1: выпуск собирается тем генератором, которым его выпускали (генератор записан в реквизитах
      // выпуска); выпуски без отметки — старые, прежним генератором, как раньше
      const bytes = await blankWorkbook(itTpl, d, (snap.lang as BlankLang) || lang, (snap.header as Record<string, string> | undefined)?.[BLANK_ENGINE_KEY] !== 'template');
      reportSaveError(await saveBytes(`${it.snapshot.header.docNo || list.name}_${it.rev}.xlsx`, bytes, { server: true }));
    } catch (e: any) { addToast(e?.message || 'Не собралось', 'error'); } finally { setBusy(''); }
  };

  return (
    <div className="grid grid-cols-1 @[1000px]:grid-cols-2 gap-4 min-w-0">
      <div className="flex flex-col gap-2 min-w-0">
        <SectionTitle right={<Btn tone="primary" onClick={saveHeader} disabled={!dirtyHeader}>Сохранить реквизиты</Btn>}>Реквизиты документа</SectionTitle>
        <div className="grid grid-cols-1 @[560px]:grid-cols-2 gap-2">
          {HEADER_FIELDS.map((f) => (
            <Field key={f.key} label={textOf(f.label)} hint={f.key === 'orderLinePattern' ? '{orderNo}-{n}-КОМ — номер б/з, номер строки' : undefined}>
              <Input type={f.key === 'date' ? 'date' : 'text'} value={header[f.key] || ''} onChange={(e) => setHeader({ ...header, [f.key]: e.target.value })} />
            </Field>
          ))}
        </div>
        <SectionTitle>Номера бланк-заказов по листам</SectionTitle>
        <div className="flex flex-col gap-1">
          {data.groups.map((g) => (
            <div key={g.key} className="grid grid-cols-[minmax(0,1fr)_160px] gap-2 items-center">
              <span className="text-xs"><b className="font-mono">{String(g.family.code)}{g.execSuffix}</b> <span className="text-slate-400">· {g.items.length} поз., {g.qtyTotal} шт.</span></span>
              <Input value={orderNos[g.key] || ''} onChange={(e) => setOrderNos({ ...orderNos, [g.key]: e.target.value })} placeholder="255000475" className="font-mono" />
            </div>
          ))}
          {!data.groups.length && <span className="text-xs text-slate-400">Листы появятся, когда в ведомости будут позиции.</span>}
        </div>
      </div>

      <div className="flex flex-col gap-2 min-w-0">
        <SectionTitle>Шаблон и язык</SectionTitle>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
          <Field label="Шаблон бланка">
            <Select value={list.templateId || ''} onChange={(v) => onUpdateList({ templateId: v || null })}
              options={[{ value: '', label: 'основной' }, ...templates.map((t) => ({ value: t.id, label: t.name }))]} />
          </Field>
          <Seg label="Язык" value={lang} onChange={(v) => onUpdateList({ lang: v })} options={[{ value: 'ru', label: 'RU' }, { value: 'en', label: 'EN' }, { value: 'ru+en', label: 'RU+EN' }]} />
        </div>

        <SectionTitle>Проверка</SectionTitle>
        {errors.length ? (
          <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/20 p-2 text-xs max-h-40 overflow-auto">
            <b className="text-rose-700 dark:text-rose-400 inline-flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Ошибок: {errors.length}</b>
            {errors.slice(0, 20).map((p, i) => <div key={i} className="text-2xs mt-0.5">{items.find((x) => x.id === p.itemId)?.tags[0] || ''} {p.text}</div>)}
          </div>
        ) : <Chip tone="emerald"><CircleCheck className="w-3 h-3" /> ошибок нет, предупреждений {problems.length}</Chip>}

        <SectionTitle>Ревизия</SectionTitle>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Номер" hint="из Документооборота"><Input value={issue.rev} readOnly aria-readonly className="font-mono" placeholder="—" /></Field>
          <Field label="Дата"><Input type="date" value={issue.date} onChange={(e) => setIssue({ ...issue, date: e.target.value })} /></Field>
          <Field label="Назначение">
            <Select value={issue.reason} onChange={(v) => setIssue({ ...issue, reason: v })} options={[
              'Выпущено для согласования', 'Выпущено для информации', 'Выпущено для строительства', 'Окончательный / утверждённый', 'Выпущено для закупки',
            ].map((x) => ({ value: x, label: x })).concat(issue.reason && ![
              'Выпущено для согласования', 'Выпущено для информации', 'Выпущено для строительства', 'Окончательный / утверждённый', 'Выпущено для закупки',
            ].includes(issue.reason) ? [{ value: issue.reason, label: issue.reason }] : [])} />
          </Field>
          <Field label="Разработал"><Input value={issue.prepared || ''} onChange={(e) => setIssue({ ...issue, prepared: e.target.value })} /></Field>
          <Field label="Проверил"><Input value={issue.checked || ''} onChange={(e) => setIssue({ ...issue, checked: e.target.value })} /></Field>
          <Field label="Утвердил"><Input value={issue.approved || ''} onChange={(e) => setIssue({ ...issue, approved: e.target.value })} /></Field>
        </div>
        <Field label="Что изменилось" hint="посчитано от прошлого выпуска — поправьте, если нужно">
          <Area rows={4} value={diff} onChange={(e) => { setDiff(e.target.value); setDiffEdited(true); }} />
        </Field>

        <div className="flex flex-wrap gap-1.5 items-center">
          <Btn onClick={() => excel('disk')} disabled={!!busy || !items.length}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Btn>
          <Btn onClick={pdf} disabled={!!busy || !items.length}><FileText className="w-3.5 h-3.5" /> PDF</Btn>
          <Btn onClick={() => excel('explorer')} disabled={!!busy || !items.length}><FolderUp className="w-3.5 h-3.5" /> В Проводник</Btn>
          {mayIssueDoc && doc.item && !docIssued && <Btn tone="primary" data-builder-issue onClick={doIssue} disabled={!!busy || !items.length || !doc.file}><Send className="w-3.5 h-3.5" /> Выпустить ревизию {docRevision}</Btn>}
          {busy && <span className="text-xs text-slate-500">{busy}</span>}
        </div>
        {legacyBlank && (
          <div data-builder-legacy-blank className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
            <span className="min-w-0 flex-1">{issues.length && !header[BLANK_ENGINE_KEY] ? 'Бланк старого вида: прошлые выпуски собраны прежним генератором, этот собирается так же.' : 'Бланк собирается прежним генератором.'} Когда шаблон Excel готов, переведите бланк на него.</span>
            <Btn tone="primary" onClick={() => void toTemplate()}>Перевести на шаблон</Btn>
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input type="checkbox" checked={legacyBlank} onChange={(e) => toggleLegacy(e.target.checked)} />
          Собирать бланк этой ведомости старым генератором (пока шаблон Excel не проверен)
          <Btn tone="ghost" onClick={async () => {
            try { reportSaveError(await saveBytes(`${(tpl.name || 'Бланк').replace(/[\\/:*?"<>|]+/g, '-')}_шаблон.xlsx`, await blankTemplateXlsx(tpl, lang), { server: true }), 'Шаблон не сохранился'); }
            catch (e: any) { addToast(e?.message || 'Шаблон не собрался', 'error'); }
          }} title="Книга-шаблон бланка: поля в фигурных скобках, строка таблицы — образец">Скачать шаблон Excel</Btn>
        </label>
        <p data-builder-doc className="text-xs text-slate-600 dark:text-slate-300">
          {!doc.loaded ? 'Читаю документ спецификации…'
            : !doc.item ? 'Ревизию ведёт Документооборот. Создайте документ спецификации кнопкой «Документ» справа: появится строка реестра с ревизией A.'
            : !doc.file ? `Документ ${doc.item.cipher || doc.item.title}, ревизия ${docRevision}: у ревизии ещё нет файла. Создайте его по шаблону в панели «Офис» (кнопка «Документ»).`
            : docIssued ? `Ревизия ${docRevision} выпущена в Документообороте. Следующую начинают в панели «Офис» (кнопка «Документ»).`
            : `Документ ${doc.item.cipher || doc.item.title}: выпуск ревизии ${docRevision} проверит файл, имя по маске и отпечаток.`}
        </p>

        <SectionTitle>Выпуски</SectionTitle>
        {!issues.length && <div className="text-xs text-slate-400">Ведомость ещё не выпускалась.</div>}
        {[...issues].reverse().map((it) => (
          <div key={it.id} className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <History className="w-3.5 h-3.5 text-slate-400" />
              <b className="font-mono">рев. {it.rev}</b>
              <span className="tabular-nums text-slate-500 dark:text-slate-400">{it.date}</span>
              <span className="text-slate-500 dark:text-slate-400 truncate min-w-0 flex-1">{it.reason}</span>
              {it.snapshot && <Btn tone="ghost" onClick={() => reissue(it)} title="Скачать этот выпуск ещё раз"><Download className="w-3.5 h-3.5" /></Btn>}
            </div>
            {it.diffText && <div className="text-2xs text-slate-500 dark:text-slate-400 whitespace-pre-wrap mt-0.5 line-clamp-4">{it.diffText}</div>}
          </div>
        ))}
      </div>
      {doIssueOpen && doc.item && docs[list.projectId] && (
        <IssueDialog projectId={list.projectId} docs={docs[list.projectId]} bindings={folderBindings} itemIds={[doc.item.id]}
          onClose={() => setDoIssueOpen(false)} onDone={(result) => { if (result && !result.repeated) void afterDocIssue(docRevision); else void doc.reload(); }} />
      )}
    </div>
  );
}
