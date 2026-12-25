/**
 * Панель параметров справа от Word или Excel. Документ правит сам редактор, панель только
 * кладёт в него параметры, повторы и условия и показывает, что ляжет на их место.
 *
 * Команды приходят и отсюда, и с вкладки «Шаблон» в ленте редактора — путь у них один.
 */
import React from 'react';
import { Eye, Filter, HelpCircle, PanelRightClose, Repeat2, Sigma, Table2 } from 'lucide-react';
import { readChip, toneOf, writeChip } from '../../../../office/blank/lang';
import type { BlankData, BlankInspect, BlankTemplateView } from '../../../../office/blank/types';
import { useToastStore } from '../../../store/toastStore';
import { Btn, IconBtn, Select, Tabs } from '../../ui';
import type { BlanksApi } from '../api';
import ChatDialog from '../ChatDialog';
import { namesOf } from '../names';
import { openSample } from '../openTemplate';
import { byTag } from '../pick';
import CheckTab from './CheckTab';
import ChipTab from './ChipTab';
import type { BlankEditor, Spot } from './editorLink';
import { inCell, type Place } from './exprs';
import ParamPicker, { type Pickable, type PickBase } from './ParamPicker';
import RepeatDialog, { TableDialog } from './RepeatDialog';
import RulesTab, { type TemplateChange } from './RulesTab';
import { AskDialog, CalcDialog, IfDialog } from './ValueDialogs';

type Tab = 'insert' | 'chip' | 'check' | 'rules';
type Ask = { what: 'ask' | 'calc' | 'if' | 'row' | 'each'; raw: string } | { what: 'table' } | { what: 'ai' };
/** Команда ленты; n растёт, чтобы повторное нажатие той же кнопки тоже дошло */
export interface Command { name: string; n: number }

export default function TemplatePanel({ api, t, data, shelves, editor, spot, command, locked, onTemplate, onReplaced, onHide }: {
  api: BlanksApi; t: BlankTemplateView; data: BlankData; shelves: string[]; editor: BlankEditor | null; spot: Spot; command: Command; locked: boolean;
  onTemplate: (t: BlankTemplateView) => void; /** Содержимое шаблона заменили целиком: редактору открыть его заново */ onReplaced: (t: BlankTemplateView) => void; onHide: () => void;
}) {
  const addToast = useToastStore((s) => s.addToast);
  const names = React.useMemo(() => namesOf(data), [data]);
  const [tab, setTab] = React.useState<Tab>('insert');
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const [found, setFound] = React.useState<BlankInspect | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [fileName, setFileName] = React.useState('');
  const excel = t.format === 'excel';

  // ── Позиция-пример: её значения видны во всей панели ──
  const samples = React.useMemo(() => {
    const own = data.positions.filter((p) => p.cls === t.rules.forClass);
    // С оборудованием внутри пример полнее: видно и таблицы
    return [...(own.length ? own : data.positions)].sort((a, b) => Number(b.links > 0) - Number(a.links > 0) || byTag(a, b)).slice(0, 500);
  }, [data.positions, t.rules.forClass]);
  const [picked, setPicked] = React.useState('');
  const sampleKey = samples.some((p) => p.key === picked) ? picked : samples[0]?.key || '';
  const one = t.rules.mode === 'one';
  const keys = React.useMemo(() => (!sampleKey ? [] : one ? samples.slice(0, 50).map((p) => p.key) : [sampleKey]), [sampleKey, one, samples]);
  const me = samples.find((p) => p.key === sampleKey);
  const sample = one ? 'Сейчас' : me?.tag || me?.name || 'Пример';

  const place = React.useMemo<Place>(() => ({ mode: t.rules.mode, rowMark: spot.rowMark, forClass: t.rules.forClass }), [t.rules.mode, t.rules.forClass, spot.rowMark]);
  const base: PickBase = { api, data, names, keys, place };

  // ── Что выбрано в документе ──
  const [choice, setChoice] = React.useState('');
  const chosen = spot.chips.includes(choice) ? choice : spot.chips.find((c) => !/^#(row|show)\b/.test(c)) || spot.chips[0] || '';
  const had = React.useRef('');
  React.useEffect(() => {
    if (chosen === had.current) return;
    if (chosen && tab === 'insert') setTab('chip');
    if (!chosen && tab === 'chip') setTab('insert');
    had.current = chosen;
  }, [chosen, tab]);

  const need = (): BlankEditor | null => {
    if (locked) { addToast('Шаблон открыт только для просмотра', 'info'); return null; }
    if (!editor) addToast('Редактор ещё открывается', 'info');
    return editor;
  };
  const insert = (raw: string) => { need()?.insert(raw); };
  const pick = (p: Pickable) => {
    // В тексте число без единицы не прочесть, а в столбце она стоит в заголовке
    if (spot.inRow && /^#row\b/.test(spot.rowMark) && /^row\b/.test(p.raw)) { insert(inCell(p.raw)); return; }
    insert(writeChip(p.raw, { unit: p.unit && !excel ? '1' : undefined }));
  };
  const check = React.useCallback(async (show: boolean) => {
    if (!editor) return;
    if (show) setTab('check');
    setBusy(true);
    try {
      if (!locked) await editor.save();
      const r = await api.inspect(t.id, { keys, rules: t.rules });
      setFound(r);
      setFileName(r.fileName);
      editor.bad(r.chips.filter((c) => c.problems.some((p) => p.level === 'error')).map((c) => c.raw));
    } catch (e: any) { addToast(e.message, 'error'); } finally { setBusy(false); }
  }, [api, editor, t.id, t.rules, keys, locked, addToast]);
  // Первый осмотр — когда редактор готов, и снова после смены примера или настроек
  React.useEffect(() => {
    if (!editor || !keys.length) return;
    let on = true;
    api.inspect(t.id, { keys, rules: t.rules }).then((r) => { if (!on) return; setFound(r); setFileName(r.fileName); editor.bad(r.chips.filter((c) => c.problems.some((p) => p.level === 'error')).map((c) => c.raw)); }, () => undefined);
    return () => { on = false; };
  }, [api, editor, t.id, t.sha, t.rules, keys]);

  const preview = async () => {
    if (!keys.length) { addToast('В проекте нет позиций: показать не на чем', 'info'); return; }
    setBusy(true);
    try {
      if (editor && !locked && !await editor.save()) throw new Error('Шаблон не записался, поэтому показывать пока нечего');
      const r = await api.sample(t.id, { keys, rules: t.rules, onEmpty: 'dash' });
      openSample(r.ref);
    } catch (e: any) { addToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const edit = () => {
    if (!chosen) return;
    const c = readChip(chosen);
    const tone = toneOf(chosen);
    if (c.dir === 'row' || c.dir === 'each') setAsk({ what: c.dir, raw: chosen });
    else if (c.dir === 'if' || c.dir === 'show') setAsk({ what: 'if', raw: chosen });
    else if (tone === 'ask' || tone === 'calc') setAsk({ what: tone, raw: chosen });
    else setTab('chip');
  };
  const run = (name: string) => {
    if (name === 'param') { setTab('insert'); return; }
    if (name === 'check') { void check(true); return; }
    if (name === 'rules') { setTab('rules'); return; }
    if (name === 'preview') { void preview(); return; }
    if (name === 'edit') { edit(); return; }
    if (!need()) return;
    if (name === 'row') { if (!excel && !spot.inRow) { addToast('Поставьте курсор в строку таблицы, которую нужно повторять', 'info'); return; } setAsk({ what: 'row', raw: /^#row\b/.test(spot.rowMark) ? spot.rowMark : '' }); return; }
    if (name === 'ask' || name === 'calc' || name === 'if' || name === 'each') setAsk({ what: name, raw: '' });
    if (name === 'table') setAsk({ what: 'table' });
    if (name === 'ai') setAsk({ what: 'ai' });
  };
  const runRef = React.useRef(run);
  runRef.current = run;
  React.useEffect(() => { if (command.n) runRef.current(command.name); }, [command]);

  const save = async (c: TemplateChange) => {
    try { onTemplate(await api.save(t, c)); } catch (e: any) { addToast(e.message, 'error'); api.one(t.id).then((r) => onTemplate(r.template), () => undefined); }
  };
  const put = (raw: string) => {
    const was = ask && 'raw' in ask ? ask.raw : '';
    if (was) need()?.replace(was, raw); else insert(raw);
    setAsk(null);
  };
  const close = () => setAsk(null);
  const quick: Array<[string, string, React.ReactNode]> = [
    ['ask', 'Вопрос', <HelpCircle key="i" />], ['calc', 'Расчёт', <Sigma key="i" />], ['table', 'Таблица', <Table2 key="i" />], ['row', 'Повтор строки', <Repeat2 key="i" />], ['if', 'Условие', <Filter key="i" />],
  ];
  const wrong = found?.problems || 0;
  return (
    <aside className="flex h-full min-h-0 flex-col text-[13px] bg-[var(--flux-bg)]" aria-label="Параметры шаблона" data-blank-panel={tab}>
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--flux-line)] px-2">
        <Tabs label="Панель шаблона" value={tab} onChange={(v) => { setTab(v); if (v === 'check') void check(true); }} tabs={[{ value: 'insert', label: 'Вставить' }, { value: 'chip', label: 'Параметр' }, { value: 'check', label: 'Проверка', count: wrong || undefined }, { value: 'rules', label: 'Документ' }]} />
      </div>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--flux-line)] px-3 py-2">
        <span className={`text-xs text-slate-500 dark:text-slate-400 ${one || !samples.length ? 'min-w-0 flex-1 truncate' : 'shrink-0'}`}>{!samples.length ? 'В проекте нет подходящих позиций' : one ? 'Один документ на все выбранные' : 'На примере'}</span>
        {!one && samples.length > 0 && <Select aria-label="Позиция-пример" value={sampleKey} onChange={setPicked} options={samples.map((p) => ({ value: p.key, label: [p.tag, p.name].filter(Boolean).join(' · ') }))} className="min-w-0 flex-1" />}
        <IconBtn label="Показать документ с данными" disabled={busy || !editor} onClick={() => void preview()}><Eye className="h-4 w-4" /></IconBtn>
        <IconBtn label="Спрятать панель" onClick={onHide}><PanelRightClose className="h-4 w-4" /></IconBtn>
      </div>
      {tab === 'insert' && <>
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-[var(--flux-line)] px-3 py-2">{quick.map(([id, label, icon]) => <Btn key={id} size="sm" disabled={locked || !editor} onClick={() => run(id)}>{icon}{label}</Btn>)}</div>
        {spot.cell && <p className="shrink-0 px-3 pt-2 text-xs text-slate-500 dark:text-slate-400">Вставится в ячейку <b className="font-semibold">{spot.cell}</b></p>}
        <ParamPicker {...base} onPick={pick} className="flex-1" />
      </>}
      {tab === 'chip' && <ChipTab spot={spot} chosen={chosen} onChoose={setChoice} base={base} sample={sample} locked={locked || !editor} onReplace={(raw, all) => { setChoice(raw); editor?.replace(chosen, raw, all); }} onRemove={() => editor?.remove(chosen)} onEdit={edit} />}
      {tab === 'check' && <CheckTab found={found} busy={busy} sample={sample} onRun={() => void check(true)} onGo={(raw) => editor?.goto(raw)} />}
      {tab === 'rules' && <RulesTab key={t.id} t={t} base={base} sampleName={fileName} locked={locked} shelves={shelves} onSave={(c) => void save(c)} />}
      {ask?.what === 'ask' && <AskDialog raw={ask.raw} onClose={close} onDone={put} />}
      {ask?.what === 'calc' && <CalcDialog raw={ask.raw} base={base} sample={sample} onClose={close} onDone={put} />}
      {ask?.what === 'if' && <IfDialog raw={ask.raw} base={base} sample={sample} excel={excel} inRow={spot.inRow} selected={!!spot.selected} onClose={close} onDone={(cond, wide) => {
        if (ask.raw) editor?.replace(ask.raw, writeChip(cond, readChip(ask.raw).opt, readChip(ask.raw).dir));
        else if (wide === 'row') editor?.row(writeChip(cond, {}, 'show'));
        else editor?.around(writeChip(cond, {}, 'if'), '/if');
        close();
      }} />}
      {(ask?.what === 'row' || ask?.what === 'each') && <RepeatDialog kind={ask.what} raw={ask.raw} base={{ ...base, place: { ...place, rowMark: '' } }} sample={sample} selected={!!spot.selected} onClose={close}
        onRemove={ask.what === 'row' && ask.raw ? () => { editor?.row(''); close(); } : undefined}
        onDone={(raw) => { if (ask.what === 'row') editor?.row(raw); else if (ask.raw) editor?.replace(ask.raw, raw); else editor?.around(raw, '/each'); close(); }} />}
      {ask?.what === 'table' && <TableDialog base={{ ...base, place: { ...place, rowMark: '' } }} sample={sample} onClose={close} onDone={(head, row, repeat) => { editor?.table(head, row, repeat); close(); }} />}
      {ask?.what === 'ai' && <ChatDialog api={api} template={t} shelves={shelves} onClose={close} onDone={(next) => { close(); if (next.id === t.id) onReplaced(next); else addToast(`Новый шаблон «${next.name}» в галерее`, 'success'); }} />}
    </aside>
  );
}
