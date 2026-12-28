/**
 * Схемы установок проекта: что уйдёт в файлы JSON для E3 и чего в них не хватает.
 *
 * Модуль чистый: «Оборудование», каталог решений, профиль проекта и настройки выгрузки на входе, на выходе
 * установки с готовым файлом. Экран рисует `columns` этого же файла, поэтому показанное и
 * выгруженное не могут разойтись.
 *
 * Решение узла: выбранное человеком → подобранное по признакам. В файл идут только настоящие установки: у отдельных
 * вентиляторов, клапанов и изделий спецификации функциональной схемы нет.
 */
import type { JsonDoc, JsonDone, JsonSettings } from '../../e3/jsonSettings';
import { normText } from '../../e3/solutionDefaults';
import { selectSolution } from '../../e3/solutionSelect';
import type { E3Position, E3Profile, E3Selection, E3Solution, E3SolutionBook } from '../../e3/solutionTypes';
import { buildUnitrInstall, componentTagIndex, unitrFileName, unitrText, type UnitrResult } from '../../e3/unitrJson';
import { buildExportSources, type ExportSystem } from './exportWorkspace';
import { toPositions } from './e3Positions';

export type NodeState = 'one' | 'picked' | 'many' | 'none' | 'covered' | 'off';
export interface SchemeNode {
  id: string; cls: string; name: string; label: string; unitId: string;
  block: string; line: '' | 'supply' | 'exhaust';
  selection: E3Selection;
  /** Что пойдёт в файл */
  solution: E3Solution | null;
  state: NodeState;
  /** Почему узел не стоит отдельным блоком, или что случилось с выбранным решением */
  note: string;
  /** Для окна «Почему это решение» */
  position: E3Position; siblings: E3Position[];
}
export interface SchemeUnit {
  id: string; name: string; category: string;
  nodes: SchemeNode[];
  /** Почему файл собрать нельзя; пусто — можно */
  problem: string;
  /** Узлы, которым решение не выбрано: в файле их не будет */
  missing: SchemeNode[];
  result: UnitrResult | null;
  fileName: string; text: string; mark: string;
  done?: JsonDone;
  /** Выгружалась, но с тех пор файл стал другим */
  changed: boolean;
  /** Замечания к файлу словами; о пропущенных узлах — в `missing` */
  notes: string[];
}
export interface Scheme { units: SchemeUnit[]; /** Выбранное решение или отметка относится к позиции, которой нужен показ */ byNode: Map<string, SchemeNode>; /** Позиции без типового решения по природе */ skipped: number }

const UNIT_CODE = '__unit__';
type Raw = { id: string; itemCode: string; sourceOrder?: number | null; line?: '' | 'supply' | 'exhaust' };

/** Отпечаток текста: 53 бита, этого хватает, чтобы заметить правку */
export function markOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Решения, которые можно поставить типу руками. «…_Влево» не предлагается, когда есть обычный вариант: на вытяжке его ставит сборка файла */
export const optionsFor = (book: E3SolutionBook, cls: string): E3Solution[] => {
  const classes = (book.classMap || {})[cls] || [];
  const list = (book.solutions || []).filter((s) => !s.removed && s.name?.trim() && classes.includes(s.mainClass));
  const names = new Set(list.map((s) => normText(s.name)));
  return list.filter((s) => !names.has(normText(s.name).replace(/_влево$/, '')) || !normText(s.name).endsWith('_влево'));
};

const unitOptions = (s: JsonSettings, name: string, at: number) => ({
  template: s.template, createSheet: s.createSheet, startX: s.startX, startY: s.startY, stepX: s.stepX, line2OffsetY: s.line2OffsetY, includeProjectTags: s.tagsInDescription,
  sheetName: String(s.sheets === 'same' ? s.sheetFrom : s.sheetFrom + at), description: s.description.split('{код}').join(name),
});

export function buildScheme(systems: ExportSystem[], book: E3SolutionBook, profile: E3Profile, doc: JsonDoc): Scheme {
  const real = systems.filter((s) => s.monoblocks.some((m) => m.components.some((c) => c.itemCode === UNIT_CODE)) && s.category)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  const sources = buildExportSources(real, []);
  const solutions = new Map((book.solutions || []).map((s) => [s.id, s]));
  const byNode = new Map<string, SchemeNode>();
  let skipped = 0;
  // Файл называется по обозначению: у двух одинаковых второй затёр бы первый
  const same = new Map<string, number>();
  const keyOf = (name: string) => unitrFileName(name.trim()).toLocaleLowerCase('ru');
  for (const s of real) same.set(keyOf(s.name), (same.get(keyOf(s.name)) || 0) + 1);

  const units = real.map((sys, at): SchemeUnit => {
    const name = sys.name.trim();
    const raw = new Map(sys.monoblocks.flatMap((m) => m.components.map((c) => [c.id, c as Raw] as const)));
    const items = sources.rows(`unit:${sys.id}`);
    const positions = toPositions(items);
    const nodes: SchemeNode[] = [];
    items.forEach((it, i) => {
      const position = positions[i];
      if (!((book.classMap || {})[position.cls] || []).length) { skipped++; return; }
      const selection = selectSolution(position, positions, book, profile);
      const wanted = doc.pick[position.id], picked = wanted ? solutions.get(wanted) : undefined;
      const usable = picked && !picked.removed ? picked : undefined;
      const solution = usable || (selection.status === 'one' ? selection.solution! : null);
      const node: SchemeNode = {
        id: position.id, cls: position.cls, name: String(it.name || ''), label: (it.tags || [])[0]?.identifier || '', unitId: sys.id, block: it.monoblockName, line: raw.get(position.id)?.line || '',
        selection, solution, state: doc.off[position.id] ? 'off' : usable ? 'picked' : selection.status, note: wanted && !usable ? 'Выбранного решения больше нет в каталоге' : '', position, siblings: positions,
      };
      nodes.push(node); byNode.set(node.id, node);
    });
    const order = (id: string) => raw.get(id)?.sourceOrder ?? 0;
    nodes.sort((a, b) => order(a.id) - order(b.id));
    const live = nodes.filter((n) => n.state !== 'off');
    const index = componentTagIndex(items.map((it, i) => ({
      id: positions[i].id, parentId: it.parentElementId, cls: positions[i].cls, tags: (it.tags || []).map((t) => String(t.identifier || '').trim()).filter(Boolean),
    })), new Set(nodes.map((n) => n.id)));
    const tags = new Map(items.map((it) => [String(it.id), (it.tags || []).map((t) => String(t.identifier || '').trim()).filter(Boolean)]));
    const parent = new Map(items.map((it) => [String(it.id), it.parentElementId ?? null]));

    const result = name ? buildUnitrInstall(name, live.map((n) => ({
      id: n.id, cls: n.cls, name: n.name, order: order(n.id), ...(n.line ? { line: n.line } : {}), solution: n.solution, parentId: parent.get(n.id), block: n.block,
      componentTags: index.byOwner.get(n.id), projectTags: tags.get(n.id), ...(n.label ? { tag: n.label } : {}),
    })), book, unitOptions(doc.settings, name, at)) : null;
    for (const n of live) if (result?.covered[n.id]) { n.state = 'covered'; n.note = result.covered[n.id]; }
    const gone = new Set(result?.missing || []);
    const missing = live.filter((n) => gone.has(n.id));
    const problem = !name ? 'У установки нет обозначения. Впишите его в «Оборудовании».'
      : same.get(keyOf(name))! > 1 ? `Обозначение «${name}» стоит у нескольких установок: их файлы затёрли бы друг друга.`
      : !live.length ? 'Все узлы сняты с выгрузки.'
      : result!.install.Line1.length <= 2 && result!.install.Line2.length <= 2 ? 'Ни одному узлу не выбрано решение: в файле были бы только начало и конец.' : '';
    // Номер листа меняется от соседей, а не от самой установки: в отпечаток он не входит
    const mark = result ? markOf(JSON.stringify({ ...result.install, SheetName: '' })) : '';
    const done = doc.done[sys.id];
    return {
      id: sys.id, name, category: sys.category, nodes, problem, missing, result, fileName: unitrFileName(name), text: result ? unitrText(result.install) : '', mark,
      ...(done ? { done } : {}), changed: !!done && done.mark !== mark,
      notes: [
        ...(result?.warnings || []).filter((w) => !w.startsWith('Без типового решения')),
        ...(doc.settings.tagsInDescription && index.unmatched.length ? [`Этим тегам нет места на схеме: ${index.unmatched.join('; ')}`] : []),
      ],
    };
  });
  return { units, byNode, skipped };
}
