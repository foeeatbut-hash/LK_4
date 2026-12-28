/** Действия человека над тегами. Чистый расчёт: сервер применяет его к строкам, только что прочитанным под замком. */
import { count, tagsWord, unitOf, within } from './classes.js';
import { canApprove } from './checks.js';
import { shownCode } from './projectTags.js';
import { planRename } from './rename.js';
import { renumberUnit } from './renumber.js';
import type { TagSettings } from './settings.js';
import type { Actuality, TagRow } from './types.js';

export type TagAction =
  | { kind: 'approve' | 'draft' | 'issue'; ids: string[]; /** Вместе с выдачей утвердить черновики */ drafts?: boolean }
  /** Ответ на вопрос тега: `keep` тег остаётся, `void` снять, `other` снять и дать позиции новый */
  | { kind: 'answer'; id: string; answer: 'keep' | 'void' | 'other' }
  | { kind: 'rename'; id: string; number: number }
  | { kind: 'renumber'; units: string[] }
  /** Отметка актуальности сразу многим тегам */
  | { kind: 'mark'; ids: string[]; act: Actuality }
  | { kind: 'undo' }
  | { kind: 'match'; pairs: Array<{ id: string; tag: string }> };
export interface ActionResult {
  rows: TagRow[];
  note: string;
  /** После действия позиции надо пройти заново: появились позиции без тега */
  sync?: boolean;
  /** Прежний вид строк: последний пересчёт можно отменить */
  undo?: TagRow[];
}
/** Отказ со словами для человека */
export class TagRefusal extends Error {}

const refuse = (text: string): never => { throw new TagRefusal(text); };

export function applyAction(rows: TagRow[], a: Exclude<TagAction, { kind: 'undo' }>, s: TagSettings): ActionResult {
  const solo = !s.project.company, at = new Map(rows.map((r) => [r.id, r]));
  const one = (id: string): TagRow => { const r = at.get(id); return r && r.state !== 'void' ? r : refuse('Этого тега уже нет. Список обновлён.'); };
  const swap = (next: TagRow[]): TagRow[] => { const m = new Map(next.map((r) => [r.id, r])); return rows.map((r) => m.get(r.id) ?? r); };
  const named = (r: TagRow) => (solo ? r.proj : shownCode(r.code, s.letters));

  switch (a.kind) {
    case 'approve': {
      const take = new Set(a.ids), asked = rows.some((r) => take.has(r.id) && r.state !== 'void' && r.question);
      const next = rows.filter((r) => take.has(r.id) && canApprove(r, solo)).map((r): TagRow => ({ ...r, state: 'ok' }));
      return { rows: swap(next), note: `Утверждено: ${next.length}${asked ? '. Позиции с вопросом остались' : ''}` };
    }
    case 'draft': {
      const take = new Set(a.ids), next = rows.filter((r) => take.has(r.id) && r.state === 'ok').map((r): TagRow => ({ ...r, state: 'draft' }));
      return { rows: swap(next), note: `Возвращено в черновик: ${next.length}` };
    }
    case 'issue': {
      const take = new Set(a.ids), picked = rows.filter((r) => take.has(r.id) && r.state !== 'void');
      const waits = picked.filter((r) => r.question).length;
      if (waits) refuse(`Сначала ответьте на вопросы: ${waits}. Они перечислены в «Проверке».`);
      const next = picked.filter((r) => r.state === 'ok' || a.drafts && canApprove(r, solo)).map((r): TagRow => ({ ...r, state: 'out', issued: true }));
      if (!next.length) refuse('Выдавать нечего: среди взятых нет утверждённых тегов.');
      return { rows: swap(next), note: `Выдано проектировщику: ${tagsWord(next.length)}` };
    }
    case 'answer': {
      const r = one(a.id);
      if (!r.question) refuse('На этот вопрос уже ответили.');
      if (a.answer === 'keep') {
        const calm = { question: '' as const, questionTo: '' };
        if (r.question === 'gone') return { rows: swap([{ ...r, ...calm, kept: 'gone', act: 'warning' }]), note: 'Тег оставлен с пометкой «Проверить»' };
        if (r.question === 'type') return { rows: swap([{ ...r, ...calm, kept: r.questionTo }]), note: 'Тег остался прежним' };
        return { rows: swap([{ ...r, ...calm, brand: r.questionTo }]), note: 'Марка новая, тег прежний' };
      }
      if ((r.question === 'gone') !== (a.answer === 'void')) refuse('Вопрос изменился. Откройте карточку заново.');
      const family = rows.filter((k) => k.state !== 'void' && within(k.code, r.code));
      const next = family.map((k): TagRow => ({ ...k, state: 'void', question: '', questionTo: '', kept: '' }));
      const what = `Снято: ${tagsWord(next.length)}`, locked = s.changes.gone === 'lock' || r.issued;
      return { rows: swap(next), sync: true, note: a.answer === 'other' ? `Прежний тег ${named(r)} снят, позиция получила новый` : `${what}. ${locked ? `Номер ${named(r)} больше никому не достанется` : 'Номер свободен'}` };
    }
    case 'rename': {
      const r = one(a.id);
      if (r.state === 'out') refuse('Тег выдан, номер закреплён навсегда.');
      const plan = planRename(r, a.number, { rows, solo, show: (c) => shownCode(c, s.letters) });
      if (plan.stop) refuse(plan.stop);
      if (plan.same) return { rows, note: 'Номер прежний' };
      return { rows: swap(plan.rows), note: `Тег изменён: ${named(r)} → ${solo ? plan.to : shownCode(plan.to, s.letters)}. Прежний находится поиском` };
    }
    case 'renumber': {
      if (solo) refuse('В проекте без тега компании номера стоят по спецификации.');
      const want = new Set(a.units), byUnit = new Map<string, TagRow[]>();
      for (const r of rows) { const u = unitOf(r.code); if (want.has(u)) { const l = byUnit.get(u); if (l) l.push(r); else byUnit.set(u, [r]); } }
      const next: TagRow[] = [], undo: TagRow[] = [];
      let units = 0;
      for (const [u, list] of byUnit) {
        const plan = renumberUnit(list, u, s.changes);
        if (!plan.changed) continue;
        units++;
        plan.rows.forEach((r, i) => { if (r !== list[i]) { next.push(r); undo.push(list[i]); } });
      }
      if (!units) refuse('Номера уже стоят по порядку или закреплены выдачей.');
      return { rows: swap(next), undo, note: `Перетегировано: ${count(units, 'установка', 'установки', 'установок')}. Остальные не менялись` };
    }
    case 'mark': {
      const take = new Set(a.ids), next = rows.filter((r) => take.has(r.id) && r.state !== 'void' && r.act !== a.act).map((r): TagRow => ({ ...r, act: a.act }));
      return { rows: swap(next), note: `Отмечено: ${tagsWord(next.length)}` };
    }
    case 'match': {
      const used = new Map(rows.filter((r) => r.proj).map((r) => [r.proj, r.id])), next: TagRow[] = [];
      for (const { id, tag } of a.pairs) {
        const r = one(id);
        if (r.state === 'out') refuse(`Тег ${named(r)} выдан, сопоставить его уже нельзя.`);
        if (!tag || (used.get(tag) ?? id) !== id) refuse(`Тег ${tag} уже стоит на другой позиции.`);
        used.set(tag, id);
        next.push({ ...r, proj: tag, origin: 'hand', ruleKind: '', rulePrefix: '', ruleNumber: 0 });
      }
      return { rows: swap(next), note: `Сопоставлено: ${tagsWord(next.length)}` };
    }
  }
}

/** Отменить последний пересчёт. Если с тех пор эти теги меняли, отменять уже нельзя. */
export function undoRenumber(rows: TagRow[], was: TagRow[]): TagRow[] {
  const back = new Map(was.map((r) => [r.id, r])), now = rows.filter((r) => back.has(r.id));
  if (now.length !== was.length || now.some((r) => r.state !== 'draft' || r.old !== back.get(r.id)!.code)) refuse('После пересчёта эти теги уже меняли, отменить его нельзя.');
  const taken = new Set(rows.filter((r) => !back.has(r.id)).map((r) => r.code));
  if (was.some((r) => taken.has(r.code))) refuse('Прежний номер уже занят другим тегом, отменить пересчёт нельзя.');
  return rows.map((r) => { const b = back.get(r.id); return b ? { ...r, code: b.code, state: b.state, old: b.old, proj: b.proj, origin: b.origin, ruleKind: b.ruleKind, rulePrefix: b.rulePrefix, ruleNumber: b.ruleNumber } : r; });
}
