/**
 * «Тегирование» → «Коды и правила»: справочник классов LK-CLASS по трём правилам (решено 20.12).
 * Новый тип — новая запись, без правки программы. Код не переименовывается и не удаляется:
 * его выводят из употребления и указывают замену, старые теги остаются как есть.
 */
import React from 'react';
import { Plus } from 'lucide-react';
import { Btn, Dialog, Field, Input, Select, Status, Switch } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { call, errorText } from '../../../tagging/api';
import { classCodeProblems, LEVEL_TITLE, RULE_TITLE, type ClassRule } from '../../../tagging/internal';
import { lk, type LkState } from './lkApi';

const RULE_HINT: Record<ClassRule, string> = {
  ov: 'Агрегат ОВ — одна латинская буква по первой букве русского названия: V вентилятор, K клапан, F фильтр, N нагреватель',
  el: 'Электрика — буквы ГОСТ 2.710, как на электросхеме: M двигатель, SB кнопка, EK нагревательный элемент',
  kip: 'КИП — буквы ГОСТ 21.208: величина, D для перепада, функция. T — датчик, S — реле, G — местный прибор',
};

export function CodesTab({ projectId, state, canEdit, onChanged }: { projectId: string; state: LkState; canEdit: boolean; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [adding, setAdding] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const update = async (code: string, body: any) => {
    setBusy(true);
    try { await call('PUT', `${lk(projectId)}/classes/${encodeURIComponent(code)}`, body); toast('Справочник обновлён', 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const setFlag = async (body: { tagBoxes?: boolean; tagLights?: boolean; nuclear?: boolean; drainage?: boolean }) => {
    setBusy(true);
    const text = 'nuclear' in body ? (body.nuclear ? 'Проект отмечен как АЭС: у позиций проверяются класс безопасности, сейсмокатегория, канал, здание и помещение' : 'Отметка «АЭС» снята')
      : 'drainage' in body ? 'Признак «есть дренаж» изменён: предложения КИП пересчитаны'
      : 'Флаг проекта изменён. Позиции без тега появятся на вкладке «Изменения XML» — там им можно дать черновой тег';
    try { await call('PUT', `${lk(projectId)}/project-flags`, body); toast(text, 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="overflow-auto flex-1 p-3 space-y-4">
      <div className="flex items-start gap-3">
        <div className="text-sm space-y-1 flex-1">
          <p>Формат внутреннего тега: <span className="tg-mono">{state.projectCode || '<код проекта>'}-U001-V01-M01</span> — проект, установка, агрегат, компонент. Латиница без I и O, часть после кода проекта — не длиннее 20 знаков. U000 — общепроектное оборудование.</p>
          {state.projectCodeProblems.map((p) => <div key={p.code} className="tg-issue"><span>{p.message}</span></div>)}
          {/* Признаки проекта (допущение G2: у проекта их нет — хранятся в настройках тегирования) */}
          <div className="flex flex-wrap gap-4 pt-1">
            <span className="inline-flex items-center gap-2" title="Позиции проверяются на класс безопасности, сейсмокатегорию, канал, здание и помещение; для АЭС обязательны датчики вибрации и частоты вращения вентиляторов">
              <Switch label="Проект АЭС" checked={!!state.flags?.nuclear} disabled={!canEdit || busy} onChange={(v) => setFlag({ nuclear: v })} />
              <span className="text-xs">Проект АЭС</span>
            </span>
            <span className="inline-flex items-center gap-2" title="У охладителей предлагается реле уровня в поддоне LS">
              <Switch label="Есть дренаж" checked={!!state.flags?.drainage} disabled={!canEdit || busy} onChange={(v) => setFlag({ drainage: v })} />
              <span className="text-xs">Есть дренаж</span>
            </span>
          </div>
        </div>
        <Btn tone="primary" disabled={!canEdit} onClick={() => setAdding(true)} title={canEdit ? '' : 'Нужно право «Схемы и справочники»'}><Plus className="h-3.5 w-3.5" />Добавить класс</Btn>
      </div>
      {(['ov', 'el', 'kip'] as ClassRule[]).map((rule) => (
        <div key={rule}>
          <div className="tg-h">{RULE_TITLE[rule]}</div>
          <p className="text-xs tg-muted mb-1">{RULE_HINT[rule]}</p>
          <table className="fx-table w-full">
            <thead><tr><th>Код</th><th>Что это</th><th>Уровень</th><th>Тегируется</th><th>Состояние</th></tr></thead>
            <tbody>
              {state.classes.filter((c) => c.rule === rule).map((c) => (
                <tr key={c.code}>
                  <td><span className="tg-mono">{c.code}</span></td>
                  <td>{c.name}</td>
                  <td>{LEVEL_TITLE[c.level] || c.level}</td>
                  <td>{c.code === 'XT' || c.code === 'EL' ? (
                    // Коробки и освещение тегируются по флагу проекта (решено 20.12), а не по справочнику
                    <span className="inline-flex items-center gap-1" title="По флагу этого проекта">
                      <Switch label={`Тегируется ${c.code} в этом проекте`} checked={c.code === 'XT' ? !!state.flags?.tagBoxes : !!state.flags?.tagLights} disabled={!canEdit || busy} onChange={(v) => setFlag(c.code === 'XT' ? { tagBoxes: v } : { tagLights: v })} />
                      <span className="text-xs tg-muted">в этом проекте</span>
                    </span>
                  ) : <Switch label={`Тегируется ${c.code}`} checked={c.tagged} disabled={!canEdit || busy} onChange={(v) => update(c.code, { tagged: v, rev: c.rev })} />}</td>
                  <td>
                    <Select value={c.status} disabled={!canEdit || busy} onChange={(v) => update(c.code, { status: v, rev: c.rev })}
                      options={[{ value: 'active', label: 'Действует' }, { value: 'deprecated', label: 'Устаревает' }, { value: 'retired', label: 'Выведен' }]} />
                    {c.replacedBy && <Status tone="slate">замена {c.replacedBy}</Status>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {adding && <AddClassDialog projectId={projectId} taken={state.classes.map((c) => c.code)} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />}
    </div>
  );
}

function AddClassDialog({ projectId, taken, onClose, onDone }: { projectId: string; taken: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [rule, setRule] = React.useState<ClassRule>('ov');
  const [code, setCode] = React.useState('');
  const [name, setName] = React.useState('');
  const [level, setLevel] = React.useState('aggregate');
  const [kks, setKks] = React.useState('');
  const [kinds, setKinds] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // Та же проверка, что на сервере: подсказка на лету, отказ — до записи
  const problems = code ? classCodeProblems(code, rule, taken) : [];
  const save = async () => {
    setBusy(true);
    try {
      await call('POST', `${lk(projectId)}/classes`, { code, rule, name, level, map: kks ? { kks: kks.split(/[,\s]+/).filter(Boolean) } : {}, match: kinds ? { kinds: kinds.split(/[,\s]+/).filter(Boolean) } : {} });
      toast(`Класс ${code} добавлен: доступен во всех проектах`, 'success');
      onDone();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Новый класс оборудования" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={busy || !code || !name || problems.length > 0} onClick={save}>Добавить</Btn></>}>
      <div className="space-y-3">
        <Field label="Правило кода" hint={RULE_HINT[rule]}>
          <Select value={rule} onChange={(v) => { setRule(v as ClassRule); setLevel(v === 'ov' ? 'aggregate' : 'component'); }} options={(['ov', 'el', 'kip'] as ClassRule[]).map((r) => ({ value: r, label: RULE_TITLE[r] }))} />
        </Field>
        <Field label="Код"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={rule === 'ov' ? 'W' : rule === 'el' ? 'QF' : 'MS'} className="fx-input tg-mono" /></Field>
        {problems.map((p) => <div key={p.code} className="tg-issue" data-sev="error"><span>{p.message}{p.fix ? ` Правильно: ${p.fix}` : ''}</span></div>)}
        <Field label="Что это"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Напр. Ограничитель максимальной влажности" /></Field>
        <Field label="Уровень">
          <Select value={level} onChange={setLevel} options={[{ value: 'aggregate', label: 'Агрегат' }, { value: 'component', label: 'Компонент' }]} />
        </Field>
        <Field label="Соответствие KKS (для сопоставления)" hint="Через запятую, можно оставить пустым"><Input value={kks} onChange={(e) => setKks(e.target.value)} placeholder="KN" /></Field>
        <Field label="Вид узла в XML ВЕРОСА" hint="По нему позиции из XML получат этот класс"><Input value={kinds} onChange={(e) => setKinds(e.target.value)} placeholder="cadFanFreeAssem" /></Field>
      </div>
    </Dialog>
  );
}
