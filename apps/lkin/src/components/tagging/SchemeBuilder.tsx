/**
 * Схемы: список слева, конструктор справа. Полоса сегментов с перетаскиванием,
 * редактор сегмента, живой предпросмотр на образце, правила, параметры, версии.
 */
import React from 'react';
import { Copy, FilePlus2, GitCompare, Plus, Save, Send, Shuffle } from 'lucide-react';
import { Btn, Dialog, Empty, Field, Input, Select, Switch, Tabs, Toolbar, Status } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { useTaggingStore } from '../../store/taggingStore';
import {
  bumpVersion, compileScheme, composeTag, diffSchemes, emptyScheme, explain, parseTag, suggestBump, validateScheme,
  type SchemeDef, type Segment, type SegmentKind,
} from '../../tagging/engine';
import { base, call, errorText, type SchemeDetail, type SchemeInfo } from '../../tagging/api';
import { TagStrip, stripParts } from './TagStrip';
import { SegmentEditor } from './SegmentEditor';
import { RulesEditor, SchemeSettings } from './RulesPanel';

type Sub = 'segments' | 'rules' | 'settings' | 'versions';

const KIND_LABEL: Record<SegmentKind, string> = { dict: 'Код из справочника', seq: 'Порядковый номер', text: 'Свободный текст', fixed: 'Постоянный текст', derived: 'Вычисляемый', parent: 'Тег родителя' };
const STATUS_LABEL = { draft: 'черновик', published: 'опубликована', archived: 'архив' } as const;

export interface Perms { scheme: boolean; publish: boolean }

const newSegment = (kind: SegmentKind, existing: Segment[], dictCode: string): Segment => {
  let n = existing.length + 1;
  while (existing.some((s) => s.key === `s${n}`)) n++;
  const common = { key: `s${n}`, label: `Сегмент ${n}`, kind } as const;
  switch (kind) {
    case 'fixed': return { ...common, kind: 'fixed', literal: 'X' };
    case 'dict': return { ...common, kind: 'dict', dictionary: dictCode };
    case 'seq': return { ...common, kind: 'seq', digits: 3, pad: true, start: 1, min: 1 };
    case 'text': return { ...common, kind: 'text', pattern: '[A-Z0-9]+' };
    case 'derived': return { ...common, kind: 'derived', from: 'attr', source: '', transform: 'copy' };
    default: return { ...common, kind: 'parent' };
  }
};

export function SchemeBuilder({ projectId, schemes, perms, onChanged, initialId }: { projectId: string; schemes: SchemeInfo[]; perms: Perms; onChanged: () => void; initialId?: string }) {
  const toast = useToastStore((s) => s.addToast);
  const dicts = useTaggingStore((s) => s.dicts);
  const [sel, setSel] = React.useState<string>(initialId || schemes[0]?.id || '');
  const [detail, setDetail] = React.useState<SchemeDetail | null>(null);
  const [verId, setVerId] = React.useState('');
  const [def, setDef] = React.useState<SchemeDef | null>(null);
  const [saved, setSaved] = React.useState('');
  const [changelog, setChangelog] = React.useState('');
  const [verNo, setVerNo] = React.useState('');
  const [selIdx, setSelIdx] = React.useState(0);
  const [sub, setSub] = React.useState<Sub>('segments');
  const [loadErr, setLoadErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [attrs, setAttrs] = React.useState<Record<string, string>>({});
  const [parentTag, setParentTag] = React.useState('');
  const [probe, setProbe] = React.useState('');

  const load = React.useCallback(async (id: string, keepVer?: string) => {
    if (!id) return;
    setLoadErr('');
    try {
      const d = await call<SchemeDetail>('GET', `${base(projectId)}/schemes/${id}`);
      setDetail(d);
      const v = d.versions.find((x) => x.id === keepVer) || [...d.versions].reverse().find((x) => x.status === 'draft') || [...d.versions].reverse().find((x) => x.status === 'published') || d.versions[d.versions.length - 1];
      if (v) pick(d, v.id);
    } catch (e) { setLoadErr(errorText(e)); }
  }, [projectId]);

  const pick = (d: SchemeDetail, vid: string) => {
    const v = d.versions.find((x) => x.id === vid);
    if (!v) return;
    setVerId(v.id); setDef(v.definition); setSaved(JSON.stringify(v.definition)); setChangelog(v.changelog || ''); setVerNo(v.version); setSelIdx(0);
    setValues({ ...(v.definition.sample || {}) }); setAttrs({}); setParentTag(''); setProbe('');
  };

  React.useEffect(() => { if (sel) void load(sel); else { setDetail(null); setDef(null); } }, [sel, load]);
  React.useEffect(() => { if (!sel && schemes[0]) setSel(schemes[0].id); }, [schemes, sel]);

  const ver = detail?.versions.find((v) => v.id === verId) || null;
  const isDraft = ver?.status === 'draft';
  const readOnly = !isDraft || !perms.scheme;
  const dirty = def ? JSON.stringify(def) !== saved || (isDraft && (changelog !== (ver?.changelog || '') || verNo !== ver?.version)) : false;
  const issues = React.useMemo(() => (def ? validateScheme(def, dicts) : []), [def, dicts]);
  const compiled = React.useMemo(() => (def ? compileScheme(def, dicts) : null), [def, dicts]);
  const composed = React.useMemo(() => (def ? composeTag(def, dicts, { attrs, values, parentTag: parentTag || undefined }) : null), [def, dicts, attrs, values, parentTag]);
  const parsed = React.useMemo(() => (def && probe.trim() ? parseTag(def, probe, dicts) : null), [def, dicts, probe]);

  const states = React.useMemo(() => {
    const m: Record<string, 'error' | 'warn'> = {};
    for (const i of composed?.issues || []) if (i.segment) m[i.segment] = i.severity === 'error' ? 'error' : m[i.segment] || 'warn';
    return m;
  }, [composed]);

  const update = (d: SchemeDef) => setDef(d);
  const setSeg = (i: number, s: Segment) => def && update({ ...def, segments: def.segments.map((x, j) => (j === i ? s : x)) });
  const move = (from: string, before: string | null) => {
    if (!def || readOnly) return;
    const list = [...def.segments];
    const fi = list.findIndex((s) => s.key === from);
    if (fi < 0) return;
    const [item] = list.splice(fi, 1);
    const bi = before === null ? list.length : list.findIndex((s) => s.key === before);
    list.splice(bi < 0 ? list.length : bi, 0, item);
    update({ ...def, segments: list });
    setSelIdx(list.findIndex((s) => s.key === from));
  };

  const save = async () => {
    if (!def || !detail || !isDraft) return;
    setBusy(true);
    try {
      const r = await call<{ rev: number }>('PUT', `${base(projectId)}/schemes/${detail.scheme.id}/versions/${verId}`, { def, rev: ver!.rev, version: verNo, changelog });
      toast('Черновик сохранён', 'success');
      await load(detail.scheme.id, verId);
      onChanged();
      void r;
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  const newDraft = async () => {
    if (!detail) return;
    try {
      const r = await call<{ id: string }>('POST', `${base(projectId)}/schemes/${detail.scheme.id}/versions`, {});
      await load(detail.scheme.id, r.id);
      onChanged();
    } catch (e) { toast(errorText(e), 'error'); }
  };

  const exportPkg = async () => {
    try {
      const pkg = await call<unknown>('GET', `${base(projectId)}/packages/export`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = `tagging-${detail?.scheme.code || 'schemes'}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(errorText(e), 'error'); }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!def || readOnly || !e.altKey) return;
    const k = def.segments[selIdx]?.key;
    if (!k) return;
    if (e.key === 'ArrowLeft' && selIdx > 0) { e.preventDefault(); move(k, def.segments[selIdx - 1].key); }
    if (e.key === 'ArrowRight' && selIdx < def.segments.length - 1) { e.preventDefault(); move(k, def.segments[selIdx + 2]?.key ?? null); }
  };
  const sKey = (e: React.KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && !readOnly) void save(); } };

  const mine = schemes.filter((s) => s.projectId && !s.archived);
  const lib = schemes.filter((s) => !s.projectId && !s.archived);
  const attrNames = React.useMemo(() => [...new Set((def?.segments || []).flatMap((s) => (s.kind === 'derived' && s.from === 'attr' && s.source ? [s.source] : [])))], [def]);
  const hasParent = !!def?.segments.some((s) => s.kind === 'parent');
  const selSeg = def?.segments[selIdx];

  const random = () => {
    if (!def) return;
    const v: Record<string, string> = {};
    for (const s of def.segments) {
      if (s.kind === 'dict') { const items = (dicts[s.dictionary]?.items || []).filter((i) => !s.limit || s.limit.includes(i.code)); if (items.length) v[s.key] = items[Math.floor(Math.random() * items.length)].code; }
      else if (s.kind === 'seq') v[s.key] = String(1 + Math.floor(Math.random() * Math.min(98, (s.max ?? 98))));
      else if (s.kind === 'text') { const ex = def.sample?.[s.key]; if (ex) v[s.key] = ex; }
    }
    setValues({ ...(def.sample || {}), ...v });
  };

  return (
    <div className="tg-split" onKeyDown={sKey}>
      <aside className="fx-side">
        <div className="flex items-center justify-between px-2 pb-2">
          <span className="fx-gh !px-0">Схемы проекта</span>
          {perms.scheme && <Btn tone="ghost" size="sm" onClick={() => setCreating(true)} title="Создать схему"><Plus size={14} />Создать</Btn>}
        </div>
        {!mine.length && <div className="tg-muted text-xs px-2 pb-2">В проекте нет своих схем</div>}
        {mine.map((s) => (
          <button key={s.id} title={s.name} type="button" className="fx-li" aria-current={s.id === sel} onClick={() => { if (dirty && !window.confirm('Есть несохранённые изменения. Перейти?')) return; setSel(s.id); }}>
            <span className="truncate">{s.name}</span><span className="fx-n tg-mono">{s.versions.filter((v) => v.status === 'published').slice(-1)[0]?.version || 'черновик'}</span>
          </button>
        ))}
        {!!lib.length && <div className="fx-gh mt-2">Общая библиотека</div>}
        {lib.map((s) => (
          <button key={s.id} title={s.name} type="button" className="fx-li" aria-current={s.id === sel} onClick={() => setSel(s.id)}>
            <span className="truncate">{s.name}</span><span className="fx-n tg-mono">{s.versions.filter((v) => v.status === 'published').slice(-1)[0]?.version || ''}</span>
          </button>
        ))}
      </aside>

      <div className="tg-main flex flex-col min-w-0" onKeyDown={onKey}>
        {!schemes.length && <div className="p-4"><Empty title="В проекте нет схем" text="Создайте схему с нуля, возьмите из библиотеки или загрузите пакет на вкладке «Передача»."><Btn tone="primary" onClick={() => setCreating(true)} disabled={!perms.scheme}>Создать схему</Btn></Empty></div>}
        {loadErr && <div className="p-4"><div className="tg-issue" data-sev="error">{loadErr}<Btn size="sm" className="ml-2" onClick={() => load(sel)}>Повторить</Btn></div></div>}
        {detail && def && ver && (
          <>
            <Toolbar>
              <Select className="!w-56" value={verId} onChange={(v) => pick(detail, v)} options={detail.versions.map((v) => ({ value: v.id, label: `${v.version} · ${STATUS_LABEL[v.status]}` }))} />
              <Status tone={isDraft ? 'amber' : ver.status === 'published' ? 'emerald' : 'slate'}>{STATUS_LABEL[ver.status]}{dirty ? ', есть несохранённое' : ''}</Status>
              <span className="fx-vsep" />
              <Tabs<Sub> label="Разделы схемы" value={sub} onChange={setSub} tabs={[{ value: 'segments', label: 'Сегменты', count: def.segments.length }, { value: 'rules', label: 'Правила', count: def.rules.length }, { value: 'settings', label: 'Параметры' }, { value: 'versions', label: 'Версии', count: detail.versions.length }]} />
              <div className="ml-auto flex items-center gap-2">
                {issues.some((i) => i.severity === 'error') && <Status tone="rose">{issues.filter((i) => i.severity === 'error').length} ошиб.</Status>}
                <Btn tone="ghost" onClick={exportPkg} title="Скачать пакет схем и справочников проекта"><Copy size={14} />Пакет</Btn>
                {!isDraft && perms.scheme && <Btn onClick={newDraft}><FilePlus2 size={14} />Новый черновик</Btn>}
                {isDraft && perms.publish && <Btn onClick={() => setPublishing(true)} disabled={dirty}><Send size={14} />Опубликовать…</Btn>}
                {isDraft && perms.scheme && <Btn tone="primary" onClick={save} disabled={!dirty || busy} title="Ctrl+S"><Save size={14} />Сохранить</Btn>}
              </div>
            </Toolbar>

            {sub === 'segments' && (
              <div className="overflow-auto">
                <div className="px-4 pt-4 pb-2">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <TagStrip parts={stripParts(def, composed?.parts || null, values, states)} selected={selSeg?.key} onSelect={(k) => setSelIdx(def.segments.findIndex((s) => s.key === k))} draggable={!readOnly} onReorder={move} />
                    </div>
                    {!readOnly && (
                      <Select className="!w-48 mt-4" value="" onChange={(v) => { if (!v) return; const kind = v as SegmentKind; const s = newSegment(kind, def.segments, Object.keys(dicts)[0] || ''); update({ ...def, segments: [...def.segments, s] }); setSelIdx(def.segments.length); }}
                        options={[{ value: '', label: 'Добавить сегмент…' }, ...(Object.keys(KIND_LABEL) as SegmentKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))]} />
                    )}
                  </div>
                  {!readOnly && <div className="fx-hint mt-1"><span className="tg-kbd">Alt</span> + <span className="tg-kbd">←</span> <span className="tg-kbd">→</span> двигают выбранный сегмент, фишки можно перетаскивать</div>}
                  {readOnly && !perms.scheme && <div className="fx-hint mt-1">Править схемы может обладатель права «Схемы и справочники»</div>}
                  {readOnly && perms.scheme && !isDraft && <div className="fx-hint mt-1">Эта версия опубликована и не меняется. Чтобы править, создайте новый черновик.</div>}
                </div>
                <div className="tg-cols">
                  <div className="tg-block">
                    {selSeg ? <SegmentEditor seg={selSeg} all={def.segments} dicts={dicts} readOnly={readOnly} onChange={(s) => setSeg(selIdx, s)} onRemove={() => { update({ ...def, segments: def.segments.filter((_, j) => j !== selIdx) }); setSelIdx(Math.max(0, selIdx - 1)); }} error={issues.find((i) => i.segment === selSeg.key && i.severity === 'error')?.message} />
                      : <Empty title="В схеме нет сегментов" text="Добавьте первый сегмент кнопкой над полосой." />}
                  </div>
                  <div className="tg-block">
                    <div className="tg-h">Предпросмотр <button type="button" className="fx-btn fx-btn-quiet fx-btn-sm ml-auto" onClick={random}><Shuffle size={14} />Другой пример</button></div>
                    <div className="flex flex-col gap-1">
                      {def.segments.filter((s) => s.kind !== 'fixed' && s.kind !== 'derived' && s.kind !== 'parent').map((s) => (
                        <div key={s.key} className="tg-row" style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}>
                          <label title={s.key}>{s.label}</label>
                          <Input className="tg-mono" list={s.kind === 'dict' ? `dl-${s.key}` : undefined} value={values[s.key] ?? ''} placeholder={s.kind === 'seq' ? 'выдаёт счётчик' : ''} onChange={(e) => setValues({ ...values, [s.key]: e.target.value })} />
                          {s.kind === 'dict' && <datalist id={`dl-${s.key}`}>{(dicts[s.dictionary]?.items || []).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}</datalist>}
                        </div>
                      ))}
                      {attrNames.map((a) => (
                        <div key={a} className="tg-row" style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}><label>Атрибут «{a}»</label><Input className="tg-mono" value={attrs[a] ?? ''} onChange={(e) => setAttrs({ ...attrs, [a]: e.target.value })} /></div>
                      ))}
                      {hasParent && <div className="tg-row" style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}><label>Тег родителя</label><Input className="tg-mono" value={parentTag} onChange={(e) => setParentTag(e.target.value)} /></div>}
                    </div>
                    <div className="mt-3 p-3 border border-[var(--flux-line)] rounded-md">
                      <div className="tg-muted text-xs mb-1">Тег</div>
                      <div className="tg-mono text-[15px] min-h-6">{composed?.tag || <span className="tg-faint">{composed?.preview}</span>}</div>
                      <div className="mt-2">
                        {(composed?.issues || []).map((i, n) => { const e = explain(i); return <div key={n} className="tg-issue" data-sev={i.severity}><div>{i.message}{(i.hint || e.hint) && <small>{i.hint || e.hint}</small>}</div></div>; })}
                        {composed && !composed.issues.length && composed.complete && <div className="tg-muted text-xs">Замечаний нет</div>}
                      </div>
                    </div>
                    <div className="tg-h mt-4">Регулярное выражение</div>
                    <div className="tg-code" aria-label="Регулярное выражение схемы">{compiled?.regex}</div>
                    <div className="tg-h mt-4">Разобрать тег по этой схеме</div>
                    <Input className="tg-mono" placeholder="Например, P-21301A" value={probe} onChange={(e) => setProbe(e.target.value)} />
                    {parsed && (
                      <div className="mt-2 flex flex-col gap-2">
                        {!parsed.candidates.length && parsed.issues.map((i, n) => <div key={n} className="tg-issue" data-sev="error">{i.message}</div>)}
                        {parsed.candidates.slice(0, 3).map((c, n) => (
                          <div key={n}>
                            {parsed.ambiguous && <div className="tg-muted text-xs">Вариант {n + 1}</div>}
                            <TagStrip compact={false} parts={c.parts.map((p) => ({ key: p.key, text: p.text, kind: p.kind, sep: p.sep, label: def.segments.find((s) => s.key === p.key)?.label }))} />
                            {c.issues.map((i, m) => <div key={m} className="tg-issue" data-sev={i.severity}>{i.message}</div>)}
                          </div>
                        ))}
                      </div>
                    )}
                    {issues.length > 0 && (
                      <>
                        <div className="tg-h mt-4">Проверка схемы</div>
                        {issues.map((i, n) => <div key={n} className="tg-issue" data-sev={i.severity}>{i.message}</div>)}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {sub === 'rules' && <div className="p-4 overflow-auto"><RulesEditor def={def} readOnly={readOnly} onChange={update} /></div>}
            {sub === 'settings' && <div className="p-4 overflow-auto"><SchemeSettings def={def} readOnly={readOnly} onChange={update} /></div>}
            {sub === 'versions' && <VersionsTab detail={detail} verId={verId} def={def} isDraft={!!isDraft && !readOnly} changelog={changelog} setChangelog={setChangelog} verNo={verNo} setVerNo={setVerNo} onPick={(id) => pick(detail, id)} />}
          </>
        )}
      </div>

      {creating && <CreateScheme projectId={projectId} schemes={schemes} canLibrary={perms.scheme} onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); onChanged(); setSel(id); }} />}
      {publishing && detail && def && ver && <PublishDialog projectId={projectId} detail={detail} def={def} ver={ver} changelog={changelog} onClose={() => setPublishing(false)} onDone={async () => { setPublishing(false); await load(detail.scheme.id); onChanged(); }} />}
    </div>
  );
}

function VersionsTab({ detail, verId, def, isDraft, changelog, setChangelog, verNo, setVerNo, onPick }: {
  detail: SchemeDetail; verId: string; def: SchemeDef; isDraft: boolean; changelog: string; setChangelog: (s: string) => void; verNo: string; setVerNo: (s: string) => void; onPick: (id: string) => void;
}) {
  const published = detail.versions.filter((v) => v.status !== 'draft');
  const prev = [...published].reverse().find((v) => v.id !== verId) || null;
  const diff = prev ? diffSchemes(prev.definition, def) : null;
  return (
    <div className="p-4 overflow-auto tg-cols">
      <div className="tg-block">
        <div className="tg-h">История версий</div>
        <table className="fx-table" style={{ tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: 72 }} /><col style={{ width: 112 }} /><col /><col style={{ width: 104 }} /></colgroup>
          <thead><tr><th>Версия</th><th>Статус</th><th>Что изменено</th><th>Опубликована</th></tr></thead>
          <tbody>
            {[...detail.versions].reverse().map((v) => (
              <tr key={v.id} aria-selected={v.id === verId} onClick={() => onPick(v.id)} className="cursor-pointer">
                <td className="tg-mono">{v.version}</td><td>{STATUS_LABEL[v.status]}</td><td className="truncate" title={v.changelog}>{v.changelog || '—'}</td><td>{v.publishedAt ? new Date(v.publishedAt).toLocaleDateString('ru-RU') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tg-block">
        {isDraft && (
          <>
            <div className="tg-h">Выпуск версии</div>
            <div className="flex flex-col gap-2 max-w-[480px]">
              <Field label="Номер версии" hint={prev && diff ? `Подсказка по разности: ${suggestBump(prev.version, prev.definition, def)}` : undefined}><Input className="tg-mono !w-32" value={verNo} onChange={(e) => setVerNo(e.target.value)} /></Field>
              <Field label="Что изменено"><textarea className="fx-input" rows={4} value={changelog} onChange={(e) => setChangelog(e.target.value)} placeholder="Например: добавлен сегмент «Зона», код TK заменён на T" /></Field>
            </div>
          </>
        )}
        <div className="tg-h mt-4"><GitCompare size={14} />Разница с версией {prev?.version || '—'}</div>
        {!prev && <div className="tg-muted">Сравнивать не с чем: версия первая.</div>}
        {diff && !diff.changes.length && <div className="tg-muted">Различий нет.</div>}
        {diff?.changes.map((c, i) => <div key={i} className="tg-issue" data-sev={c.breaking ? 'error' : 'warn'}><div>{c.text}<small>{c.breaking ? 'меняет форму существующих тегов' : 'существующие теги не затрагивает'}</small></div></div>)}
        {diff && diff.changes.length > 0 && <div className="mt-2 tg-muted text-xs">Рекомендуемое повышение номера: {diff.bump === 'major' ? 'основной номер' : diff.bump === 'minor' ? 'дополнительный' : 'исправление'}{diff.breaking ? ' — нужна миграция тегов' : ''}.</div>}
      </div>
    </div>
  );
}

function CreateScheme({ projectId, schemes, canLibrary, onClose, onCreated }: { projectId: string; schemes: SchemeInfo[]; canLibrary: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [objectType, setObjectType] = React.useState('equipment');
  const [from, setFrom] = React.useState('');
  const [inherit, setInherit] = React.useState(false);
  const [library, setLibrary] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await call<{ scheme: { id: string } }>('POST', `${base(projectId)}/schemes`, { name, code, objectType, fromSchemeId: from || undefined, inherit, library });
      toast('Схема создана', 'success');
      onCreated(r.scheme.id);
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Новая схема" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={go} disabled={busy || !code.trim()}>Создать</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Название"><Input autoFocus value={name} onChange={(e) => { setName(e.target.value); if (!code) setCode(''); }} placeholder="Например, Арматура" /></Field>
        <Field label="Код" hint="Латиница, цифры, «_» и «-»; по нему схему узнают пакеты"><Input className="tg-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="valve" /></Field>
        <Field label="Тип объекта" hint="По нему схема привязывается к позициям"><Input value={objectType} onChange={(e) => setObjectType(e.target.value)} /></Field>
        <Field label="Основа"><Select value={from} onChange={setFrom} options={[{ value: '', label: 'Пустая схема' }, ...schemes.map((s) => ({ value: s.id, label: `Копия: ${s.name}` }))]} /></Field>
        {from && <label className="inline-flex items-center gap-2 text-sm"><Switch checked={inherit} onChange={setInherit} label="Наследовать от основы" />Наследовать от основы: обновления базы можно переносить в проект</label>}
        {canLibrary && <label className="inline-flex items-center gap-2 text-sm"><Switch checked={library} onChange={setLibrary} label="В общую библиотеку" />Добавить в общую библиотеку, а не в проект</label>}
      </div>
    </Dialog>
  );
}

function PublishDialog({ projectId, detail, def, ver, changelog, onClose, onDone }: { projectId: string; detail: SchemeDetail; def: SchemeDef; ver: SchemeDetail['versions'][number]; changelog: string; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const dicts = useTaggingStore((s) => s.dicts);
  const last = [...detail.versions].reverse().find((v) => v.status === 'published');
  const [version, setVersion] = React.useState(last ? suggestBump(last.version, last.definition, def) === last.version ? bumpVersion(last.version, 'patch') : suggestBump(last.version, last.definition, def) : ver.version);
  const [log, setLog] = React.useState(changelog);
  const [ref, setRef] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const errors = validateScheme(def, dicts).filter((i) => i.severity === 'error');
  const diff = last ? diffSchemes(last.definition, def) : null;
  const go = async () => {
    setBusy(true);
    try {
      await call('POST', `${base(projectId)}/schemes/${detail.scheme.id}/versions/${ver.id}/publish`, { version, changelog: log, approvalRef: ref });
      toast(`Версия ${version} опубликована`, 'success');
      onDone();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Опубликовать «${detail.scheme.name}»`} width="max-w-lg" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={go} disabled={busy || !log.trim() || errors.length > 0}>Опубликовать</Btn></>}>
      <div className="flex flex-col gap-3">
        {errors.length > 0 && <div>{errors.map((i, n) => <div key={n} className="tg-issue" data-sev="error">{i.message}</div>)}</div>}
        <Field label="Номер версии"><Input className="tg-mono !w-32" value={version} onChange={(e) => setVersion(e.target.value)} /></Field>
        <Field label="Что изменено"><textarea className="fx-input" rows={3} value={log} onChange={(e) => setLog(e.target.value)} /></Field>
        <Field label="Решение об утверждении" hint="Номер документа или протокола; необязательно"><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        {diff && (
          <div>
            <div className="tg-h">Разница с {last?.version}</div>
            {!diff.changes.length ? <div className="tg-muted">Различий нет.</div> : diff.changes.map((c, i) => <div key={i} className="tg-issue" data-sev={c.breaking ? 'error' : 'warn'}>{c.text}</div>)}
            {diff.breaking && <div className="fx-hint mt-1">Изменение меняет форму тегов: после публикации рассчитайте миграцию на вкладке «Изменения».</div>}
          </div>
        )}
        <div className="fx-hint">После публикации версию править нельзя: изменения выпускаются новой версией.</div>
      </div>
    </Dialog>
  );
}
