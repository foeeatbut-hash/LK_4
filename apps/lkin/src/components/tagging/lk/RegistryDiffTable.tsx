/**
 * Шаг 4 мастера — таблица расхождений (specs/tagging-design-part2.md, «Таблица расхождений»).
 * Строки сгруппированы по установке, в заголовке группы — счётчики по цветам и «Принять зелёные».
 * Решений четыре, одинаковых для любой строки: Принять, Другая позиция, Не наше, Вопрос; у тега
 * без позиции «Принять» — это «Создать кандидата», у снятого тега — «Снять» и «Оставить до ответа».
 * Массово принимаются только зелёные без подсказки «похоже на» и без отметки АЭС.
 */
import React from 'react';
import { Area, Btn, Dialog, Field, Input, Select, Status } from '../../ui';
import { useModalStore } from '../../../store/modalStore';
import type { LkState } from './lkApi';
import { CHANGE_TITLE, COLOR_VIEW, decisionLabel, needsDecision, type BatchView, type RegistryRowView } from './registryApi';
import { ProjectTagOrigin } from './ProjectTagOrigin';

type Decide = (body: any) => Promise<void>;

export function RegistryDiffTable({ projectId, state, view, editable, me, decide }: { projectId: string; state: LkState; view: BatchView; editable: boolean; me: string; decide: Decide }) {
  const [todo, setTodo] = React.useState(true);
  const [color, setColor] = React.useState('');
  const [unit, setUnit] = React.useState('');
  const [code, setCode] = React.useState('');
  const [onlyNuclear, setOnlyNuclear] = React.useState(false);
  const [onlyQuestions, setOnlyQuestions] = React.useState(false);
  const [mine, setMine] = React.useState(false);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [other, setOther] = React.useState<RegistryRowView | null>(null);
  const [create, setCreate] = React.useState<RegistryRowView | null>(null);
  const units = state.positions.filter((p) => p.level === 'unit' && p.status !== 'void');
  const unitName = (n: number | null) => (n === null ? 'Без позиции у нас' : `${units.find((u) => u.unitNo === n)?.fullCode || `U${String(n).padStart(3, '0')}`} ${units.find((u) => u.unitNo === n)?.name || ''}`.trim());
  const rows = view.rows.filter((r) => (!todo || needsDecision(r)) && (!color || r.color === color) && (unit === '' || String(r.unitNo ?? 'none') === unit)
    && (!code || r.position?.classCode === code || r.classCode === code) && (!onlyNuclear || r.nuclear) && (!onlyQuestions || r.decision === 'question') && (!mine || r.decidedById === me)
    // серые (без изменений, вне поставки) по умолчанию скрыты — показываются фильтром цвета
    && (color === 'gray' || r.color !== 'gray' || r.change === 'withdrawn'));
  const groups = new Map<string, RegistryRowView[]>();
  for (const r of rows) { const k = String(r.unitNo ?? 'none'); (groups.get(k) || groups.set(k, []).get(k)!).push(r); }
  const codes = [...new Set(view.rows.map((r) => r.position?.classCode || r.classCode).filter(Boolean))].sort();
  const greenOk = (r: RegistryRowView) => r.color === 'green' && !r.twin && !r.nuclear && r.decision === 'proposed';

  const accept = async (r: RegistryRowView) => {
    if (!r.nuclear) return decide({ rows: [{ id: r.id, decision: 'accepted' }] });
    // Позиции АЭС подтверждают по одной и с комментарием (решено 20.12)
    const reason = await useModalStore.getState().openPrompt('Позиция АЭС', 'Подтверждают по одной и с комментарием. Что проверено?');
    if (reason && reason.trim()) await decide({ rows: [{ id: r.id, decision: 'accepted', reason: reason.trim() }] });
  };
  const ask = async (r: RegistryRowView) => {
    const q = await useModalStore.getState().openPrompt('Вопрос проектировщику', 'Строка не применяется и попадает в «Запрос проектировщику». Без текста — просто отложена.', 'Суть вопроса', r.question || '');
    if (q === null) return;
    await decide({ rows: [{ id: r.id, decision: 'question', question: q.trim() }] });
  };
  const foreign = async (r: RegistryRowView) => {
    const reason = await useModalStore.getState().openPrompt('Не наше', 'Тег вне нашей поставки: решение запомнится и в следующей ревизии не спросится. Комментарий — по желанию.');
    if (reason === null) return;
    await decide({ rows: [{ id: r.id, decision: 'foreign', reason: reason.trim() }] });
  };

  const decisionCell = (r: RegistryRowView) => {
    if (!editable || r.decision === 'same') return <span className="text-sm">{decisionLabel(r.decision)}</span>;
    if (r.change === 'withdrawn') {
      return (
        <div className="flex gap-1">
          <Btn size="sm" tone={r.decision === 'withdraw' ? 'primary' : 'plain'} onClick={() => void decide({ rows: [{ id: r.id, decision: 'withdraw' }] })}>Снять</Btn>
          <Btn size="sm" tone={r.decision === 'keep' ? 'primary' : 'plain'} onClick={() => void decide({ rows: [{ id: r.id, decision: 'keep' }] })}>Оставить до ответа</Btn>
        </div>
      );
    }
    if (r.decision !== 'proposed') {
      return <div className="flex items-center gap-1"><span className="text-sm">{decisionLabel(r.decision)}{r.decision === 'create' && r.owner ? ` у ${r.owner.code}, ${r.classCode}` : ''}</span><Btn size="sm" tone="ghost" onClick={() => void decide({ rows: [{ id: r.id, decision: 'proposed' }] })}>Изменить</Btn></div>;
    }
    const disputed = r.change === 'disputed';
    return (
      <div className="flex flex-wrap gap-1">
        {r.positionId && !disputed && <Btn size="sm" onClick={() => void accept(r)}>Принять</Btn>}
        {!r.positionId && !disputed && <Btn size="sm" onClick={() => setCreate(r)} title="Кандидат «по реестру» у выбранного владельца: в КП и закупку не идёт до утверждения">Создать кандидата</Btn>}
        <Btn size="sm" tone="ghost" onClick={() => setOther(r)}>Другая позиция</Btn>
        <Btn size="sm" tone="ghost" onClick={() => void foreign(r)}>Не наше</Btn>
        <Btn size="sm" tone="ghost" onClick={() => void ask(r)}>Вопрос</Btn>
      </div>
    );
  };
  const bulkAccept = () => decide({ rows: view.rows.filter((r) => picked.has(r.id) && greenOk(r)).map((r) => ({ id: r.id, decision: 'accepted' })) }).then(() => setPicked(new Set()));
  const pickedGreen = view.rows.filter((r) => picked.has(r.id) && greenOk(r)).length;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="fx-tools px-3 gap-2 flex-wrap">
        <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} />Требует решения</label>
        <Select aria-label="Цвет" value={color} onChange={setColor} options={[{ value: '', label: 'Все цвета' }, ...Object.entries(COLOR_VIEW).map(([value, v]) => ({ value, label: v.label }))]} />
        <Select aria-label="Установка" value={unit} onChange={setUnit} options={[{ value: '', label: 'Все установки' }, ...[...new Set(view.rows.map((r) => String(r.unitNo ?? 'none')))].map((u) => ({ value: u, label: unitName(u === 'none' ? null : Number(u)) }))]} />
        <Select aria-label="Код" value={code} onChange={setCode} options={[{ value: '', label: 'Все коды' }, ...codes.map((c) => ({ value: c, label: c }))]} />
        <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={onlyNuclear} onChange={(e) => setOnlyNuclear(e.target.checked)} />Только АЭС</label>
        <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={onlyQuestions} onChange={(e) => setOnlyQuestions(e.target.checked)} />Вопросы проектировщику</label>
        <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />Мои решения</label>
        {editable && pickedGreen > 0 && <Btn size="sm" onClick={() => void bulkAccept()}>Принять выбранные зелёные ({pickedGreen})</Btn>}
      </div>
      <div className="overflow-auto flex-1">
        <table className="fx-table w-full">
          <thead><tr><th aria-label="Выбор" /><th>Цвет</th><th>Позиция LKIN</th><th>Проектный тег сейчас</th><th>Из файла</th><th>Что изменилось</th><th>Почему</th><th>Строка</th><th>Решение</th><th>Комментарий</th><th>АЭС</th></tr></thead>
          {[...groups.entries()].map(([k, list]) => {
            const all = view.rows.filter((r) => String(r.unitNo ?? 'none') === k);
            const cnt = (c: string) => all.filter((r) => r.color === c && r.change !== 'withdrawn').length;
            const greens = all.filter(greenOk).length;
            return (
              <tbody key={k}>
                <tr className="bg-[var(--flux-bg)]"><td colSpan={11}>
                  <div className="flex items-center gap-2 text-sm">
                    <b>{unitName(k === 'none' ? null : Number(k))}</b>
                    <span className="tg-muted">уверенно {cnt('green')} · проверить {cnt('yellow')} · проблема {cnt('red')} · без изменений {cnt('gray')}</span>
                    {editable && greens > 0 && k !== 'none' && <Btn size="sm" className="ml-auto" onClick={() => void decide({ acceptGreen: true, unitNo: Number(k) })} title="Кроме позиций АЭС и подсказок «похоже на»">Принять зелёные ({greens})</Btn>}
                  </div>
                </td></tr>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`Выбрать строку ${r.rowNo}`} disabled={!greenOk(r)} checked={picked.has(r.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.id); else n.delete(r.id); setPicked(n); }} /></td>
                    <td><Status tone={r.change === 'withdrawn' ? 'rose' : COLOR_VIEW[r.color]?.tone || 'slate'}>{r.change === 'withdrawn' ? 'снят' : COLOR_VIEW[r.color]?.label || r.color}</Status></td>
                    <td>{r.position ? <><span className="tg-mono">{r.position.fullCode}</span> <span className="text-xs tg-muted">{r.position.name}</span>{!r.position.approvedAt && <> <Status tone="amber">Черновик</Status></>}</> : <span className="tg-faint">нет у нас</span>}</td>
                    <td>{r.position?.projectTag ? <><span className="tg-mono">{r.position.projectTag}</span><ProjectTagOrigin projectId={projectId} positionId={r.position.id} tag={r.position.projectTag} /></> : <span className="tg-faint">—</span>}</td>
                    <td><span className="tg-mono">{r.change === 'withdrawn' ? <s>{r.tag}</s> : r.tag || '—'}</span>{r.findings.length > 0 && <div className="text-xs tg-muted whitespace-normal">{r.findings.join('; ')}</div>}</td>
                    <td className="text-sm">{CHANGE_TITLE[r.change] || '—'}</td>
                    <td className="whitespace-normal text-xs">{r.why}{r.score ? <span className="tg-muted"> · {r.score.toFixed(2)}</span> : null}{r.candidates.length > 1 && <div className="tg-muted">второй: {r.candidates[1].code} — {r.candidates[1].score.toFixed(2)}</div>}</td>
                    <td className="tabular-nums text-sm">{r.rowNo ? `${r.sheet ? `${r.sheet}, ` : ''}${r.rowNo}` : 'нет в файле'}</td>
                    <td>{decisionCell(r)}</td>
                    <td className="whitespace-normal text-xs">{[r.question && `Вопрос: ${r.question}`, r.answer && `Ответ: ${r.answer === 'agree' ? 'согласен' : r.answer === 'next-rev' ? 'исправим в следующей ревизии' : 'не согласен'}${r.answerNote ? ` — ${r.answerNote}` : ''}`, r.reason, r.decidedByName && `${r.decidedByName}`].filter(Boolean).join(' · ')}</td>
                    <td>{r.nuclear ? <Status tone="sky" title="Класс безопасности 1–3, сейсмокатегория I или канал безопасности: только по одной и с комментарием">АЭС</Status> : null}</td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
        {!rows.length && <div className="p-4 text-sm tg-muted">{todo ? 'Решать больше нечего. Снимите «Требует решения», чтобы увидеть все строки.' : 'По фильтру строк нет.'}</div>}
      </div>
      <div className="border-t border-[var(--flux-line)] px-3 py-2 text-sm"><b>Осталось решить: {view.batch.remaining}</b></div>
      {other && <OtherPositionDialog state={state} row={other} onClose={() => setOther(null)} onPick={async (positionId, reason) => { await decide({ rows: [{ id: other.id, decision: 'accepted', positionId, reason }] }); setOther(null); }} />}
      {create && <CreateCandidateDialog state={state} row={create} onClose={() => setCreate(null)} onCreate={async (ownerId, classCode) => { await decide({ rows: [{ id: create.id, decision: 'create', ownerId, classCode }] }); setCreate(null); }} />}
    </div>
  );
}

/** «Другая позиция»: поиск по любому тегу и три подсказки; другой код — только с причиной */
function OtherPositionDialog({ state, row, onClose, onPick }: { state: LkState; row: RegistryRowView; onClose: () => void; onPick: (positionId: string, reason: string) => Promise<void> }) {
  const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState('');
  const [reason, setReason] = React.useState('');
  const live = state.positions.filter((p) => p.status !== 'void');
  const s = q.trim().toUpperCase();
  const found = s ? live.filter((p) => [p.code, p.fullCode, p.projectTag, p.name].some((x) => String(x || '').toUpperCase().includes(s))).slice(0, 30) : [];
  const hints = row.candidates.slice(0, 3);
  const chosen = live.find((p) => p.id === sel);
  const otherCode = !!(chosen && row.position && (chosen.classCode !== row.position.classCode || chosen.level !== row.position.level));
  return (
    <Dialog title={`Другая позиция для ${row.tag}`} onClose={onClose} width="max-w-lg"
      footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!sel || ((otherCode || row.nuclear) && !reason.trim())} onClick={() => void onPick(sel, reason.trim())}>Принять с этой позицией</Btn></>}>
      {hints.length > 0 && <Field label="Подсказки LKIN"><div className="flex flex-col gap-1">{hints.map((h) => <label key={h.positionId} className="text-sm flex gap-2"><input type="radio" checked={sel === h.positionId} onChange={() => setSel(h.positionId)} /><span className="tg-mono">{h.code}</span> {h.name} <span className="tg-muted">{h.score.toFixed(2)}</span></label>)}</div></Field>}
      <Field label="Поиск по любому тегу или названию"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="U001-V01, 10SAT60AH001, вентилятор" /></Field>
      {found.length > 0 && <div className="max-h-48 overflow-auto">{found.map((p) => <label key={p.id} className="text-sm flex gap-2"><input type="radio" checked={sel === p.id} onChange={() => setSel(p.id)} /><span className="tg-mono">{p.fullCode}</span> {p.name}{p.projectTag ? <span className="tg-muted"> · {p.projectTag}</span> : null}</label>)}</div>}
      {(otherCode || row.nuclear) && <Field label={row.nuclear ? 'Комментарий (позиция АЭС)' : 'Причина: у выбранной позиции другой код'}><Area value={reason} onChange={(e) => setReason(e.target.value)} rows={2} /></Field>}
    </Dialog>
  );
}

/** «Создать кандидата»: кандидат «по реестру» у выбранного владельца, в КП и закупку не идёт до утверждения */
function CreateCandidateDialog({ state, row, onClose, onCreate }: { state: LkState; row: RegistryRowView; onClose: () => void; onCreate: (ownerId: string, classCode: string) => Promise<void> }) {
  const owners = state.positions.filter((p) => p.status !== 'void' && (p.level === 'unit' || p.level === 'aggregate'));
  const [owner, setOwner] = React.useState(row.candidates[0] ? (state.positions.find((p) => p.id === row.candidates[0].positionId)?.parentId || '') : '');
  const [cls, setCls] = React.useState('');
  const ownerPos = owners.find((p) => p.id === owner);
  const classes = state.classes.filter((c) => c.status !== 'retired' && c.level !== 'unit' && (!ownerPos || ownerPos.level === 'unit' || c.level === 'component'));
  return (
    <Dialog title={`Кандидат по реестру: ${row.tag}`} onClose={onClose}
      footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!owner || !cls} onClick={() => void onCreate(owner, cls)}>Создать кандидата</Btn></>}>
      <p className="text-sm tg-muted mb-2">Позиция заведётся при применении пакета черновиком с отметкой «по реестру». В КП и опросный лист не пойдёт, пока её не утвердят.</p>
      <Field label="Владелец"><Select value={owner} onChange={setOwner} options={[{ value: '', label: 'Выберите установку или агрегат' }, ...owners.map((p) => ({ value: p.id, label: `${p.fullCode}${p.name ? ` — ${p.name}` : ''}` }))]} /></Field>
      <Field label="Код"><Select value={cls} onChange={setCls} options={[{ value: '', label: 'Выберите код' }, ...classes.map((c) => ({ value: c.code, label: `${c.code} — ${c.name}` }))]} /></Field>
    </Dialog>
  );
}
