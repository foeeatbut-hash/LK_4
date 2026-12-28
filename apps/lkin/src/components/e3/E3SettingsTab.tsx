/**
 * «Настройки»: как собирается файл JSON и на какие признаки проект отвечает одинаково (профиль). Обе записи свои у
 * каждого проекта и общие для всех сотрудников.
 */
import React, { useEffect, useState } from 'react';
import { checkSettings, JSON_DEFAULTS, type JsonSettings } from '../../../e3/jsonSettings';
import { UNITR_TEMPLATES } from '../../../e3/unitrJson';
import type { E3Profile } from '../../../e3/solutionTypes';
import { e3SolutionsService, E3SolutionVersionError } from '../../services/e3SolutionsService';
import { Btn, Empty, Input, SectionTitle, Select, SettingRow, Switch } from '../ui';
import E3ProfileForm from './E3ProfileForm';
import type { E3Project } from './useE3Project';

type Draft = Record<keyof JsonSettings, string | boolean>;
const NUMBERS = ['sheetFrom', 'startX', 'startY', 'stepX', 'line2OffsetY'] as const;
const toDraft = (s: JsonSettings): Draft => ({ ...s, sheetFrom: String(s.sheetFrom), startX: String(s.startX), startY: String(s.startY), stepX: String(s.stepX), line2OffsetY: String(s.line2OffsetY) });
const fromDraft = (d: Draft): unknown => ({ ...d, ...Object.fromEntries(NUMBERS.map((k) => [k, String(d[k]).trim() ? Number(String(d[k]).trim().replace(',', '.')) : NaN])) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export default function E3SettingsTab({ data, projectId, mayEdit }: { data: E3Project; projectId: string; mayEdit: boolean }) {
  const saved = data.doc.settings;
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved));
  const [base, setBase] = useState(saved);
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<E3Profile>(data.profile.answers);
  const [answersOf, setAnswersOf] = useState(data.profile);
  const [profileBad, setProfileBad] = useState('');
  const dirty = !same(draft, toDraft(base)), profileDirty = !same(answers, answersOf.answers);
  // Коллега сохранил своё: берём его значения, если здесь ничего не начали править
  useEffect(() => { if (!same(saved, base) && !dirty) { setBase(saved); setDraft(toDraft(saved)); } }, [saved, base, dirty]);
  useEffect(() => { if (data.profile.version !== answersOf.version && !profileDirty) { setAnswersOf(data.profile); setAnswers(data.profile.answers); } }, [data.profile, answersOf, profileDirty]);

  if (!data.ready || !data.book) return data.error ? <div className="p-4"><Empty title="Настройки недоступны" text={data.error} /></div> : <div role="status" className="p-4 text-sm text-slate-500 dark:text-slate-400">Подготовка данных проекта…</div>;

  const off = !mayEdit || busy;
  const set = (k: keyof JsonSettings, v: string | boolean) => { setBad(''); setDraft((d) => ({ ...d, [k]: v })); };
  const save = async () => {
    const checked = checkSettings(fromDraft(draft));
    if ('error' in checked) { setBad(checked.error); return; }
    // Пишется только то, что изменили здесь: правка коллеги в соседнем поле останется
    const change = Object.fromEntries(Object.entries(checked.settings).filter(([k, v]) => v !== base[k as keyof JsonSettings])) as Partial<JsonSettings>;
    setBusy(true); setBad('');
    try { await data.patch({ settings: change }); const next = { ...base, ...change }; setBase(next); setDraft(toDraft(next)); } catch (e) { setBad((e as Error).message); } finally { setBusy(false); }
  };
  const saveProfile = async () => {
    setBusy(true); setProfileBad('');
    try { const p = await e3SolutionsService.saveProfile(projectId, answers, answersOf.version); data.setProfile(p); setAnswersOf(p); setAnswers(p.answers); }
    catch (e) {
      if (e instanceof E3SolutionVersionError) { const p = await e3SolutionsService.profile(projectId).catch(() => null); if (p) { data.setProfile(p); setAnswersOf(p); setAnswers(p.answers); } setProfileBad('Профиль изменил коллега. Он перечитан, повторите правку.'); } else setProfileBad((e as Error).message);
    } finally { setBusy(false); }
  };
  const number = (k: (typeof NUMBERS)[number], label: string) => <Input value={String(draft[k])} inputMode="decimal" disabled={off} aria-label={label} className="w-24 text-right" onChange={(e) => set(k, e.target.value)} />;
  const templates = [...new Set([...UNITR_TEMPLATES, base.template])];

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-3xl p-4">
        <SectionTitle>Файл JSON</SectionTitle>
        <SettingRow title="Шаблон листа" desc="Название шаблона в E3.series"><Select value={String(draft.template)} disabled={off} aria-label="Шаблон листа" className="w-52" onChange={(v) => set('template', v)} options={templates.map((t) => ({ value: t, label: t }))} /></SettingRow>
        <SettingRow title="Создавать лист" desc="E3 сама добавит лист под установку"><Switch checked={!!draft.createSheet} disabled={off} label="Создавать лист" onChange={(v) => set('createSheet', v)} /></SettingRow>
        <SettingRow title="Номера листов" desc="По порядку: у каждой установки проекта свой номер, он не зависит от того, что отмечено"><Select value={String(draft.sheets)} disabled={off} aria-label="Номера листов" className="w-52" onChange={(v) => set('sheets', v)} options={[{ value: 'order', label: 'По порядку установок' }, { value: 'same', label: 'Один на все' }]} /></SettingRow>
        <SettingRow title={draft.sheets === 'same' ? 'Номер листа' : 'Первый номер листа'}>{number('sheetFrom', 'Первый номер листа')}</SettingRow>
        <SettingRow title="Описание установки" desc="{код} заменится обозначением установки"><Input value={String(draft.description)} disabled={off} aria-label="Описание установки" className="w-52" onChange={(e) => set('description', e.target.value)} /></SettingRow>
        <SettingRow title="Теги проекта в описании блока" desc="К описанию решения допишутся тег узла и теги его датчиков и приводов"><Switch checked={!!draft.tagsInDescription} disabled={off} label="Теги проекта в описании блока" onChange={(v) => set('tagsInDescription', v)} /></SettingRow>
        <SectionTitle>Место на листе, мм</SectionTitle>
        <SettingRow title="Начало по X">{number('startX', 'Начало по X')}</SettingRow>
        <SettingRow title="Начало по Y">{number('startY', 'Начало по Y')}</SettingRow>
        <SettingRow title="Шаг между блоками">{number('stepX', 'Шаг между блоками')}</SettingRow>
        <SettingRow title="Смещение линии вытяжки" desc="Отрицательное число ставит её ниже притока">{number('line2OffsetY', 'Смещение линии вытяжки')}</SettingRow>
        <div className="mt-3 flex items-center justify-end gap-2">
          {bad && <span role="alert" className="fx-error mr-auto">{bad}</span>}
          <Btn disabled={off || same(draft, toDraft(JSON_DEFAULTS))} onClick={() => { setBad(''); setDraft(toDraft(JSON_DEFAULTS)); }}>Как было вначале</Btn>
          <Btn tone="primary" disabled={off || !dirty} title={mayEdit ? undefined : 'Нужно право «Выгрузка в E3»'} onClick={() => void save()}>Сохранить</Btn>
        </div>
        <div className="mt-6"><E3ProfileForm features={data.book.features} answers={answers} dirty={profileDirty} busy={busy} error={profileBad} canSave={mayEdit}
          onChange={(id, value) => setAnswers((d) => { const { [id]: _drop, ...rest } = d; return value ? { ...rest, [id]: value } : rest; })} onSave={() => void saveProfile()} /></div>
      </div>
    </div>
  );
}
