/** Страница изделия. Лежит поверх списка: список под ней остаётся там же, где был. */
import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Scale } from 'lucide-react';
import { allFacts, diffFacts, type Fact, type Product, type ProductLibrary } from '../../../../catalog/products/library';
import { Btn, IconBtn } from '../../ui';
import MarkBuilder, { variants, type MarkState } from './MarkBuilder';
import { ModelButton } from './ProductCards';
import { pageFacts, sectionName } from './view';

export type PageTab = 'about' | 'facts' | 'variants' | 'mark' | 'docs';
export interface PageAction { title: string; run: () => void }
/** Правка характеристик прямо на странице */
export interface FactsDraft { rows: Fact[]; note: string }

interface Props {
  library: ProductLibrary; product: Product; projectName: string; tab: PageTab; onTab: (t: PageTab) => void;
  models: Product[]; onOpen: (o: Product) => void; onBack: () => void; onSection: () => void;
  onPrev?: () => void; onNext?: () => void; picked: boolean; onCompare: () => void; actions: PageAction[];
  mark: MarkState; onMark: (m: MarkState) => void;
  draft: FactsDraft | null; busy: boolean; onDraft: (d: FactsDraft | null) => void; onSaveDraft: () => void;
}

const DOC_KINDS: [string, string][] = [['k', 'Каталоги'], ['r', 'Руководства'], ['s', 'Сертификаты'], ['m', '3D-модели']];

function documents(library: ProductLibrary, o: Product) {
  if (o.url) return [{ title: 'Источник', items: [{ title: o.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], url: o.url, size: '' }] }];
  const all = o.docs.map((i) => library.source.docs[i]);
  return DOC_KINDS.map(([kind, title]) => ({ title, items: all.filter((x) => x[0] === kind).map((x) => ({ title: x[1], url: x[2].replace(/^~/, 'https://www.veza.ru/api/v1/storage/get-file/'), size: x[3] ? `${(x[3] / 1048576).toFixed(1).replace('.', ',')} МБ` : '' })) })).filter((x) => x.items.length);
}

export default function ProductPage(p: Props) {
  const { library, product: o } = p, common = o.replaces ? library.byId.get(o.replaces) || null : null, exception = library.exceptions.get(o.id);
  const facts = pageFacts(o, common), docs = documents(library, o), docCount = docs.reduce((n, x) => n + x.items.length, 0), runs = variants(o);
  const keys = facts.filter((x) => x.label !== 'Производитель' && x.value !== 'нет' && x.value.length < 34).slice(0, 6), section = library.sections[o.section].title;
  const status = o.base === 'project' ? (common ? `Запись проекта ${p.projectName}` : `Только в проекте ${p.projectName}`) : exception ? 'Общая запись, в проекте действует другая' : '';
  const tabs: { id: PageTab; title: string; count?: number; off?: boolean }[] = [
    { id: 'about', title: 'Обзор' }, { id: 'facts', title: 'Характеристики', count: facts.length }, { id: 'variants', title: 'Исполнения', count: runs.length, off: !runs.length },
    { id: 'mark', title: 'Маркировка' }, { id: 'docs', title: 'Документы', count: docCount, off: !docCount },
  ];
  const tab = tabs.find((t) => t.id === p.tab && !t.off) ? p.tab : 'about', body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [o.id, tab]);
  const [main, ...more] = p.actions;

  return <section className="cat-page" aria-label={o.brand}>
    <div className="cat-page-bar">
      <Btn tone="ghost" aria-label="Назад в каталог" onClick={p.onBack}><ArrowLeft />Каталог</Btn>
      <span className="cat-path truncate cat-wide"><button type="button" className="cat-link" onClick={p.onSection}>{section}</button> › {o.maker} › {o.brand}</span><span className="ml-auto" />
      <IconBtn label="Предыдущее изделие, клавиша ←" disabled={!p.onPrev} onClick={p.onPrev}><ChevronLeft /></IconBtn><IconBtn label="Следующее изделие, клавиша →" disabled={!p.onNext} onClick={p.onNext}><ChevronRight /></IconBtn>
      <Btn className="min-w-[126px]" aria-pressed={p.picked} onClick={p.onCompare}>{p.picked ? <Check /> : <Scale />}{p.picked ? 'В сравнении' : 'Сравнить'}</Btn>
      {main && <Btn className="min-w-[172px]" onClick={main.run}>{main.title}</Btn>}
    </div>
    <header className="cat-page-head">
      <div className="cat-page-title"><h2 className="cat-mark truncate" title={o.brand}>{o.brand}</h2>{status && <span className="fx-st fx-st-warn cat-tag">{status}</span>}
        <span className="cat-page-acts">{more.map((a) => <Btn key={a.title} tone="ghost" onClick={a.run}>{a.title}</Btn>)}</span></div>
      <div className="truncate" title={o.title}>{o.title}</div><div className="cat-note truncate">{[o.maker, sectionName(library, o.section), o.groups[0]].filter(Boolean).join(' · ')}</div>
      {p.models.length > 1 && <div className="cat-models cat-page-models" role="group" aria-label="Модели серии">{p.models.map((x) => <ModelButton key={x.id} product={x} current={x.id === o.id} onClick={() => x.id !== o.id && p.onOpen(x)} />)}</div>}
      {keys.length > 0 && <dl className="cat-keys">{keys.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
    </header>
    <div className="cat-tabs fx-tabs" role="tablist">{tabs.map((t) => <button key={t.id} type="button" role="tab" className="fx-tab" aria-selected={tab === t.id} disabled={t.off} onClick={() => p.onTab(t.id)}>{t.title}{t.count !== undefined && <span className="cat-muted">{t.count}</span>}</button>)}</div>
    <div className="cat-page-body" ref={body}>
      {tab === 'about' && <About {...p} />}
      {tab === 'facts' && (p.draft ? <FactsEditor {...p} draft={p.draft} original={allFacts(common || o)} /> : <Definitions rows={facts.map((f) => ({ label: f.label, changed: !!f.was, value: <>{f.value}{f.was && <span className="cat-was">{f.was}</span>}</> }))} />)}
      {tab === 'variants' && <Definitions rows={runs} />}
      {tab === 'mark' && <MarkBuilder library={library} product={o} mark={p.mark} onChange={p.onMark} />}
      {tab === 'docs' && <div className="cat-stack">{docs.map((g) => <section key={g.title}><h3>{g.title} <span className="cat-muted">{g.items.length}</span></h3>
        {g.items.map((d) => <div key={d.url} className="cat-doc"><a href={d.url} target="_blank" rel="noopener noreferrer">{d.title}</a><span className="cat-muted">{d.size}</span></div>)}</section>)}</div>}
    </div>
  </section>;
}

function Definitions({ rows, compact }: { rows: { label: string; value: ReactNode; changed?: boolean }[]; compact?: boolean }) {
  return <dl className={`cat-def ${compact ? 'cat-def-compact' : ''}`}>{rows.map((r) => <FactRow key={r.label} {...r} />)}</dl>;
}
function FactRow({ label, value, changed }: { label: string; value: ReactNode; changed?: boolean }) {
  return <><dt data-changed={changed || undefined}>{label}</dt><dd data-changed={changed || undefined}>{value}</dd></>;
}

function About({ library, product: o, projectName, onOpen }: Props) {
  const note = (o.replaces ? library.byId.get(o.replaces)?.note : o.note) || '', reason = o.replaces ? o.record?.note : '';
  const related = o.related.map((id) => library.byId.get(id)).filter((x): x is Product => !!x).map((x) => library.effective(x));
  const info = [['Наименование', o.title], ['Раздел', library.sections[o.section].title], ['Подраздел', o.groups[0]], ['Изготовитель', o.maker], ['База', o.base === 'project' ? `проекта ${projectName}` : 'общая']].filter((x) => x[1]).map(([label, value]) => ({ label, value }));
  return <div className="cat-about"><div className="cat-stack">
    <section><h3>Назначение</h3><p className={note ? 'cat-text' : 'cat-text cat-muted'}>{note || 'Описания в каталоге нет.'}{o.oneMark && ` Характеристики взяты с ${o.sample}.`}</p>
      {o.points.length > 1 && <ul className="cat-text">{o.points.map((x, i) => <li key={i}>{x}</li>)}</ul>}</section>
    {related.length > 0 && <section><h3>Берут вместе</h3><div className="cat-related">{related.map((x) => <button key={x.id} type="button" onClick={() => onOpen(x)}><span className="cat-mark truncate">{x.brand}</span><span className="truncate">{x.title}</span></button>)}</div></section>}
  </div><section><h3>Общие сведения</h3><Definitions compact rows={info} />{reason && <p className="cat-reason">{reason}</p>}</section></div>;
}

export const tidy = (rows: Fact[]) => rows.map(([k, v]): Fact => [k.trim(), v.trim()]).filter((x) => x[0] && x[1]);

function FactsEditor({ product: o, projectName, draft, original, busy, onDraft, onSaveDraft }: Props & { draft: FactsDraft; original: Fact[] }) {
  const before = new Map(original), same = !diffFacts(allFacts(o), tidy(draft.rows)).length && draft.note.trim() === (o.record?.note || '');
  const set = (i: number, j: 0 | 1, value: string) => {
    const rows = draft.rows.map((x, n): Fact => (n === i ? (j ? [x[0], value] : [value, x[1]]) : x));
    onDraft({ ...draft, rows: rows.at(-1)!.some(Boolean) ? [...rows, ['', '']] : rows });
  };
  return <div className="cat-editor"><h3>{o.record ? 'Правка записи проекта' : `Только для проекта ${projectName}`}</h3>
    {draft.rows.map(([k, v], i) => <div key={i} className="cat-editor-row"><input className="fx-input" aria-label={`Характеристика ${i + 1}`} placeholder="Характеристика" value={k} onChange={(e) => set(i, 0, e.target.value)} />
      <input className="fx-input" data-look={k && before.get(k) !== v ? 'warn' : undefined} aria-label={`Значение ${i + 1}`} placeholder="Значение" value={v} onChange={(e) => set(i, 1, e.target.value)} /></div>)}
    <input className="fx-input" aria-label="Почему иначе" placeholder="Почему иначе, если важно" value={draft.note} onChange={(e) => onDraft({ ...draft, note: e.target.value })} />
    <div className="cat-editor-foot"><Btn tone="primary" disabled={same || busy} onClick={onSaveDraft}>Сохранить</Btn><Btn disabled={busy} onClick={() => onDraft(null)}>Отмена</Btn></div>
  </div>;
}

