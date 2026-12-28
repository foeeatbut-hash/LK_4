/** «Настройки тегирования»: только для администратора, у каждого проекта свои. Пишутся одной кнопкой внизу. */
import React from 'react';
import { CLASSES, className, count, letterOf, tagsWord } from '../../../shared/tags/classes';
import { EXPECTED } from '../../../shared/tags/checks';
import { TagModel } from '../../../shared/tags/model';
import { NAME_KINDS, nameKind, nameTemplate } from '../../../shared/tags/names';
import { fillProjectTags } from '../../../shared/tags/projectTags';
import type { ChangeRules, TagSettings } from '../../../shared/tags/settings';
import { STANDALONE } from '../../../shared/tags/classes';
import { guardClose } from '../../lib/closeGuard';
import { usePaneId } from '../../lib/paneTitle';
import { saveTagSettings } from '../../store/projectTags';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { ProjectTags } from './ProjectTagsSettings';
import { useTags } from './state';

export type Draft = { s: TagSettings; set: (change: (s: TagSettings) => TagSettings) => void };
type Section = 'project' | 'unit' | 'air' | 'part' | 'names' | 'sensors' | 'changes' | 'also';
const SECTIONS: Array<[Section, string, /** нужен тег компании */ boolean]> = [
  ['project', 'Теги проекта', false], ['unit', 'Оборудование', true], ['air', 'Агрегаты', true], ['part', 'Детали и приборы', true], ['names', 'Наименования', false],
  ['sensors', 'Датчики', false], ['changes', 'Изменения в составе', true], ['also', 'Что ещё тегировать', false],
];
/** Сколько мест отличается от сохранённого */
function changes(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b) ? 0 : 1;
  if (a && b && typeof a === 'object' && typeof b === 'object') return [...new Set([...Object.keys(a), ...Object.keys(b)])].reduce((n, k) => n + changes((a as any)[k], (b as any)[k]), 0);
  return 1;
}

export function Settings() {
  const { board, m, projectId, set } = useTags(), [section, setSection] = React.useState<Section>('project');
  // Черновик помнит, с какой версии начат: чужую правку сервер затереть не даст
  const [draft, setDraft] = React.useState({ s: m.settings, from: m.settings, version: board.version }), [busy, setBusy] = React.useState(false);
  const n = changes(draft.s, draft.from), dirty = n > 0;
  React.useEffect(() => { if (!dirty && draft.version !== board.version) setDraft({ s: m.settings, from: m.settings, version: board.version }); }, [board.version, m.settings, dirty, draft.version]);
  const d: Draft = { s: draft.s, set: React.useCallback((f) => setDraft((x) => ({ ...x, s: f(x.s) })), []) };
  const later = React.useDeferredValue(draft.s);
  /** Как теги выглядели бы с новыми правилами */
  const after = React.useMemo(() => (later === m.settings ? m : new TagModel(fillProjectTags(m.rows, later, m.prefix, true), later, m.prefix)), [later, m]);
  const effect = React.useMemo(() => { if (after === m) return 0; let k = 0; for (const r of after.rows) if (r.state !== 'void' && after.main(r) !== m.main(m.byId.get(r.id)!)) k++; return k; }, [after, m]);

  const paneId = usePaneId(), ask = React.useCallback(() => !dirty ? Promise.resolve(true) : useModalStore.getState().openConfirm('Настройки не сохранены', `Изменений: ${n}. Закрыть и не сохранять?`, { confirmLabel: 'Не сохранять', tone: 'danger' }), [dirty, n]);
  React.useEffect(() => (dirty ? guardClose(paneId.replace(/^win:/, ''), ask) : undefined), [dirty, ask, paneId]);
  const close = async () => { if (await ask()) set({ panel: '' }); };
  const save = async () => {
    setBusy(true);
    try { const note = await saveTagSettings(projectId, draft.s, draft.version); setDraft((x) => ({ ...x, from: x.s })); set({ note }); } catch (e) { useToastStore.getState().addToast((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const solo = !draft.s.project.company, list = SECTIONS.filter((x) => !solo || !x[2]), here = list.some((x) => x[0] === section) ? section : 'project';
  return <section className="tg-set" aria-label="Настройки тегирования">
    <header><button type="button" className="b" disabled={busy} onClick={() => void close()}>К тегам</button><h2>Настройки тегирования</h2><span className="mut cut">Действуют только в этом проекте, меняет администратор</span></header>
    <main><div>
      <div className="row" role="group" aria-label="Раздел настроек">{list.map((x) => <button key={x[0]} type="button" className="c" aria-pressed={here === x[0]} onClick={() => setSection(x[0])}>{x[1]}</button>)}</div>
      {here === 'project' ? <ProjectTags d={d} after={after} /> : here === 'unit' ? <Letters d={d} /> : here === 'air' ? <Codes parts={['air']} /> : here === 'part' ? <Codes parts={['el', 'kip']} />
        : here === 'names' ? <Names d={d} after={after} /> : here === 'sensors' ? <Sensors /> : here === 'changes' ? <Changes d={d} /> : <Also d={d} />}
    </div></main>
    <footer data-dirty={dirty}><b style={{ fontWeight: 600 }}>{dirty ? `Не сохранено: ${count(n, 'изменение', 'изменения', 'изменений')}` : 'Изменений нет'}</b>
      <span className="cut" style={{ marginRight: 'auto' }} role="status">{dirty ? effect ? `Другой тег получат: ${tagsWord(effect)}. Утверждённые и выданные теги проекта не меняются.` : 'Нынешние теги не изменятся.' : ''}</span>
      <button type="button" className="b" disabled={!dirty || busy} onClick={() => setDraft({ s: m.settings, from: m.settings, version: board.version })}>Не сохранять</button><button type="button" className="b p" disabled={!dirty || busy} onClick={() => void save()}>Сохранить для всех</button></footer>
  </section>;
}

const Box = ({ heads, children }: { heads: string[]; children: React.ReactNode }) => <div className="box" style={{ overflowX: 'auto' }}><table className="tb"><thead><tr>{heads.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
const useCounts = () => { const { m } = useTags(); return React.useMemo(() => { const n = new Map<string, number>(); for (const r of m.rows) if (r.state !== 'void') { const l = letterOf(r.code); n.set(l, (n.get(l) ?? 0) + 1); } return n; }, [m]); };

function Letters({ d }: { d: Draft }) {
  const { m } = useTags(), live = (l: string) => m.rows.filter((r) => r.state !== 'void' && r.code[0] === l && !r.code.includes('-')), big = live('U').filter((r) => r.code !== 'U000').length;
  return <><span className="mut">Букву можно поменять, пока теги черновые.</span><Box heads={['Буква', 'Что это', 'Пример', 'В проекте', '']}>
    <tr><td className="mono">U</td><td>Установка</td><td className="mono">{m.prefix}U001</td><td>{big}</td><td className="mut">Меньше тысячи пишутся тремя цифрами</td></tr>
    {(['V', 'K', 'Z'] as const).map((l) => { const locked = m.rows.some((r) => r.code[0] === l && r.state !== 'draft'), letters = d.s.letters; return <tr key={l}><td><input className="f mono" style={{ width: 44, textAlign: 'center' }} aria-label={`Буква, ${STANDALONE[l][1].toLowerCase()}`} disabled={locked} value={letters[l]} onFocus={(e) => e.target.select()}
      onChange={(e) => { const v = e.target.value.toUpperCase().slice(-1); if (/^[A-HJ-NP-TV-Z]$/.test(v) && !Object.entries(letters).some((x) => x[0] !== l && x[1] === v)) d.set((s) => ({ ...s, letters: { ...s.letters, [l]: v } })); }} /></td>
      <td>{STANDALONE[l][1]}</td><td className="mono">{m.prefix}{letters[l]}0001</td><td>{live(l).length}</td><td className="mut">{locked ? 'Есть утверждённые, буква закреплена' : 'Буквы I, O и U не используются'}</td></tr>; })}
  </Box></>;
}
function Codes({ parts }: { parts: string[] }) {
  const n = useCounts();
  return <><span className="mut">{parts[0] === 'air' ? 'Нумеруются по ходу воздуха внутри своей установки.' : 'Стоят в теге после своего агрегата.'}</span><Box heads={['Код', 'Что это', 'В проекте']}>{Object.keys(CLASSES).filter((l) => l !== 'Z' && parts.includes(CLASSES[l][1])).map((l) => <tr key={l}><td className="mono">{l}</td><td>{CLASSES[l][0]}</td><td>{n.get(l) ?? 0}</td></tr>)}</Box></>;
}
function Names({ d, after }: { d: Draft; after: TagModel }) {
  const rows = React.useMemo(() => { const at = new Map<string, { n: number; first: (typeof after.rows)[number] }>(); for (const r of after.rows) { if (r.state === 'void') continue; const k = nameKind(r, (c) => after.byCode.has(c)), x = at.get(k); if (x) x.n++; else at.set(k, { n: 1, first: r }); } return at; }, [after]);
  const kinds = [...NAME_KINDS.map((k) => [k[0], k[1], k[2]]), ...Object.keys(CLASSES).filter((l) => !NAME_KINDS.some((k) => k[1] === l)).map((l) => [l, l, CLASSES[l][1] === 'kip' ? 'Прибор' : l === 'Z' ? 'Отдельная' : 'В установке'])];
  return <><span className="mut">Наименование берётся отсюда, а не из файла расчёта. Можно вставить {'{обозначение}, {марка}, {характеристика}'}. Позиция из спецификации сохраняет своё наименование.</span>
    <Box heads={['Код', 'Где', 'Наименование', 'В проекте', 'Пример']}>{kinds.map(([k, l, where]) => { const x = rows.get(k); return <tr key={k}><td className="mono">{l}</td><td>{where}</td>
      <td><input className="f" style={{ width: 320 }} maxLength={200} aria-label={`Наименование: ${className(l)}, ${where}`} value={nameTemplate(k, d.s.names)} onChange={(e) => { const v = e.target.value; d.set((s) => { const names = { ...s.names, [k]: v }; if (v === nameTemplate(k, {})) delete names[k]; return { ...s, names }; }); }} /></td>
      <td>{x?.n ?? 0}</td><td className="mut">{x ? `${after.main(x.first)}, ${after.name(x.first)}` : ''}</td></tr>; })}</Box></>;
}
const Sensors = () => <><span className="mut">Если прибора нет в составе, «Проверка» об этом напомнит.</span><Box heads={['У чего', 'Код', 'Что это', 'Нужен', 'Зачем']}>{EXPECTED.map((x) => <tr key={x[0]}>{x.map((c, i) => <td key={i} className={i === 1 ? 'mono' : ''}>{c}</td>)}</tr>)}</Box></>;

const RULES: Array<[string, keyof ChangeRules | '', Array<[string, string]>]> = [
  ['В черновой установке появился элемент', 'draft', [['flow', 'Заново по ходу воздуха'], ['next', 'Следующий номер']]], ['В утверждённой появился элемент', 'ok', [['next', 'Следующий номер'], ['flow', 'Заново, изменённые станут черновиками']]],
  ['В выданной появился элемент', '', [['', 'Только следующий номер']]], ['Элемент убран, что с номером', 'gone', [['lock', 'Никому не отдавать'], ['free', 'Отдать, если тег не выдавали']]],
  ['На том же месте другая марка', 'brand', [['ask', 'Спросить'], ['keep', 'Та же позиция']]], ['КИП установки при новом порядке', 'kip', [['keep', 'Номера прежние'], ['flow', 'Тоже по ходу воздуха']]],
  ['Реле, привод, двигатель', '', [['', 'Всегда идут за своим агрегатом']]], ['Остальные установки проекта', '', [['', 'Не меняются']]],
];
const Changes = ({ d }: { d: Draft }) => <><span className="mut">Действует внутри одной установки.</span><Box heads={['Что случилось', 'Как поступить с тегом']}>{RULES.map(([name, key, items]) => <tr key={name}><td style={{ width: 320 }}>{name}</td><td><div className="row">{key ? items.map((i) => <button key={i[0]} type="button" className="c" aria-pressed={d.s.changes[key] === i[0]} onClick={() => d.set((s) => ({ ...s, changes: { ...s.changes, [key]: i[0] } }))}>{i[1]}</button>) : items[0][1]}</div></td></tr>)}</Box></>;
const Also = ({ d }: { d: Draft }) => <><span className="mut">Остальное тегируется всегда.</span><div className="tg-form" style={{ gap: 8 }}>{([['box', 'Клеммные коробки, XT'], ['light', 'Освещение секций, EL']] as const).map(([k, name]) => <label key={k} className="row"><input type="checkbox" style={{ accentColor: 'var(--flux-accent)' }} checked={d.s.also[k]} onChange={() => d.set((s) => ({ ...s, also: { ...s.also, [k]: !s.also[k] } }))} />{name}</label>)}</div></>;
