/**
 * Код шаблона: описание документа, которое составляет внешний ИИ в чате, а программа
 * превращает в файл Word или Excel (server/blank/build.ts).
 *
 * Сама программа ни к каким ИИ не обращается: человек копирует задание, относит его
 * в свой чат и приносит ответ. Код — это данные в JSON: в нём нечего выполнять, а
 * каждый параметр проверяется тем же языком, что и в готовом шаблоне.
 */
import {
  DOC_FIELDS, ITEM_FIELDS, checkExpr, knownNames, near, norm, readChip, type CheckPlace,
} from './lang.js';
import type { BlankFormat, BlankProblem, BlankRules, BlankWorld } from './types.js';

export type Align = 'left' | 'center' | 'right';
export interface ScriptTable {
  widths?: number[]; head?: string[]; rows?: string[][]; each?: string; where?: string; sort?: string; empty?: string; row?: string[]; total?: string[]; merge?: number[]; border?: boolean;
}
export type ScriptBlock = string | {
  h?: string; p?: string; size?: number; align?: Align; table?: ScriptTable;
  if?: string; then?: ScriptBlock[]; else?: ScriptBlock[]; each?: string; body?: ScriptBlock[]; columns?: ScriptBlock[][]; break?: boolean;
};
export interface BlankScript {
  lk: string; name: string; shelf: string; note: string; format: BlankFormat; page: 'portrait' | 'landscape'; rules: BlankRules;
  header: ScriptBlock[]; body: ScriptBlock[]; footer: ScriptBlock[];
}

// ── Чтение ответа ───────────────────────────────────────────────────────────

export interface ReadResult { script: BlankScript | null; error: string; /** Ответ оборвался: попросить продолжение */ cut: boolean; notes: string[] }
const no = (error: string, cut = false): ReadResult => ({ script: null, error, cut, notes: [] });

/** Достать код из ответа чата: вокруг бывает рассказ, внутри — «умные» кавычки и лишние запятые */
export function readScript(rawText: string): ReadResult {
  let s = String(rawText || '').replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '');
  if (!s.includes('{')) return no(s.trim() ? 'Здесь нет кода шаблона. Скопируйте в чате весь блок с кодом: от первой скобки { до последней }.' : '');
  // Длинный ответ чат иногда отдаёт двумя блоками кода: они склеиваются
  const blocks = [...s.matchAll(/```(?:\w+)?[ \t]*\n?([\s\S]*?)(?:```|$)/g)].map((m) => m[1].replace(/\n+$/, '')).filter(Boolean);
  if (blocks.length) s = blocks.join('');
  s = s.slice(Math.max(0, s.indexOf('{')));
  const curly = (x: string) => x.replace(/[“”„]/g, '"');
  const cut = (x: string): string => {
    let depth = 0;
    let quoted = false;
    for (let i = 0; i < x.length; i++) {
      const c = x[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) return x.slice(0, i + 1);
    }
    return '';
  };
  const commas = (x: string) => x.replace(/,(\s*[}\]])/g, '$1');
  // Перенос строки внутри текста: чат забывает записать его как \n
  const breaks = (x: string) => x.replace(/"(?:[^"\\]|\\.)*"/gs, (q) => q.replace(/\r?\n/g, '\\n').replace(/\t/g, ' '));
  const tries: Array<[string, (x: string) => string]> = [['', (x) => x], ['убраны лишние запятые', commas], ['исправлены переносы строк', (x) => commas(breaks(x))], ['исправлены кавычки', (x) => commas(breaks(curly(x)))]];
  let whole = false;
  for (const [note, fix] of tries) {
    const body = cut(fix(s));
    if (!body) continue;
    whole = true;
    try { return shape(JSON.parse(body), note ? [note] : []); } catch { /* следующая починка */ }
  }
  return whole ? no('Код записан с ошибкой и не читается. Нажмите «Скопировать замечания» и отдайте их ИИ: он исправит.')
    : no('Код оборван: ответ не поместился целиком. Напишите в чат «продолжи код с места обрыва» и вставьте обе части подряд.', true);
}

const list = (x: unknown): ScriptBlock[] => (Array.isArray(x) ? x : x ? [x] : []) as ScriptBlock[];
function shape(j: any, notes: string[]): ReadResult {
  if (!j || !Array.isArray(j.body)) return no('Это код, но не шаблон: в нём нет содержания «body».');
  const format: BlankFormat = /excel|xlsx/i.test(String(j.format)) ? 'excel' : 'word';
  const mode = j.mode === 'one' ? 'one' as const : 'each' as const;
  return {
    error: '', cut: false, notes,
    script: {
      lk: 'blank/1', name: String(j.name || 'Новый шаблон').slice(0, 120), shelf: String(j.group || '').slice(0, 80), note: String(j.note || '').slice(0, 500),
      format, page: j.page === 'landscape' ? 'landscape' : 'portrait',
      rules: { mode, forClass: String(j.for || ''), filter: String(j.filter || ''), fileName: String(j.file || (mode === 'one' ? `${j.name || 'Документ'} {{doc.date}}` : `${j.name || 'Бланк'} {{it.tag}}`)) },
      header: list(j.header), body: list(j.body), footer: list(j.footer),
    },
  };
}

// ── Проверка ────────────────────────────────────────────────────────────────

export interface ScriptProblem extends BlankProblem { place?: string }
const KNOWN = ['h', 'p', 'table', 'if', 'each', 'columns', 'break'];
export const chipsOfText = (s: unknown): string[] => [...String(s ?? '').matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1].trim());

export function checkScript(s: BlankScript, world: BlankWorld): ScriptProblem[] {
  const known = knownNames(world);
  const out: ScriptProblem[] = [];
  const seen = new Set<string>();
  const add = (p: ScriptProblem) => { const k = `${p.src}\n${p.text}`; if (!seen.has(k)) { seen.add(k); out.push(p); } };
  const expr = (src: string, at: CheckPlace) => checkExpr(src, at, known).forEach(add);
  const text = (t: unknown, at: CheckPlace) => { for (const raw of chipsOfText(t)) { const c = readChip(raw); if (c.dir) add({ src: raw, level: 'error', text: 'Повторы и условия в коде пишут полями "each" и "if", а не внутри скобок' }); else expr(c.expr, at); } };
  const free: CheckPlace = { mode: s.rules.mode, inRow: false, inEach: false };

  if (s.rules.forClass && !world.classes.has(s.rules.forClass)) {
    const byTitle = [...world.classes].find(([id, title]) => norm(title) === norm(s.rules.forClass) || norm(id) === norm(s.rules.forClass));
    if (byTitle) s.rules.forClass = byTitle[0];
    else { add({ src: s.rules.forClass, level: 'warn', text: `Нет вида оборудования «${s.rules.forClass}». Шаблон предложит все позиции`, hint: near(s.rules.forClass, [...world.classes.keys()]) }); s.rules.forClass = ''; }
  }
  if (s.rules.filter) expr(s.rules.filter, { ...free, mode: 'each' });
  text(s.rules.fileName, free);
  const go = (b: ScriptBlock, at: CheckPlace): void => {
    if (typeof b === 'string') { text(b, at); return; }
    if (!b || typeof b !== 'object' || !KNOWN.some((k) => (b as any)[k] != null)) { add({ src: JSON.stringify(b)?.slice(0, 60) || '', level: 'error', text: `Непонятный кусок: ${JSON.stringify(b)?.slice(0, 60)}. Бывают ${KNOWN.join(', ')}` }); return; }
    text(b.h, at);
    text(b.p, at);
    if (b.if != null) { expr(String(b.if), at); list(b.then).forEach((x) => go(x, at)); list(b.else).forEach((x) => go(x, at)); }
    if (b.each != null) {
      if (s.format === 'excel') add({ src: String(b.each), level: 'error', text: 'В Excel повторяют строки таблицы: используйте "table" с "each"' });
      expr(String(b.each), at);
      list(b.body).forEach((x) => go(x, { ...at, inEach: true }));
    }
    if (b.columns != null) b.columns.forEach((c) => list(c).forEach((x) => go(x, at)));
    if (b.table) {
      const t = b.table;
      const width = Math.max(t.head?.length || 0, t.row?.length || 0, ...(t.rows || []).map((r) => r?.length || 0));
      if (!width) add({ src: 'table', level: 'error', text: 'Таблица пустая: нет ни строк, ни столбцов' });
      for (const r of [t.head, t.total, ...(t.rows || [])]) (Array.isArray(r) ? r : []).forEach((x) => text(x, at));
      if (t.each) {
        expr(t.each, at);
        const row = { ...at, inRow: true };
        (t.row || []).forEach((x) => text(x, row));
        if (t.where) expr(t.where, row);
        if (t.sort) expr(t.sort.replace(/^\s*-/, ''), row);
        if (!t.row?.length) add({ src: t.each, level: 'error', text: 'У таблицы с "each" нет строки-образца "row"' });
      } else if (t.row?.length) add({ src: 'row', level: 'error', text: 'У таблицы есть строка-образец "row", но нет "each": непонятно, по чему её повторять' });
      if (t.head && t.row && t.head.length !== t.row.length) add({ src: t.head[0] || 'table', level: 'warn', text: `В таблице «${t.head[0]}…» заголовков ${t.head.length}, а столбцов в строке ${t.row.length}` });
    }
  };
  s.header.forEach((b) => go(b, free));
  s.body.forEach((b) => go(b, free));
  s.footer.forEach((b) => go(b, free));
  return out;
}

/** Заменить параметр во всём коде: предложенная замена опечатки одним нажатием */
export function replaceInScript(json: string, from: string, to: string): string {
  const inside = JSON.stringify(from).slice(1, -1);
  return json.split(inside).join(JSON.stringify(to).slice(1, -1));
}

export const problemsText = (list: ScriptProblem[]): string =>
  `Программа проверила код и нашла замечания. Исправь их и дай код целиком, одним блоком.\n${list.map((p, i) => `${i + 1}. ${p.text}${p.src ? ` (${p.src})` : ''}${p.hint?.length ? `. Похожие: ${p.hint.join(', ')}` : ''}`).join('\n')}`;

// ── Задание для чата ────────────────────────────────────────────────────────

const PER_CLASS = 45;
/**
 * Правила и словарь параметров. Значений проекта здесь нет: только виды
 * оборудования и названия характеристик, иначе данные объекта ушли бы в чужой чат.
 */
export function promptText(world: BlankWorld, opts: { script?: string; wish?: string } = {}): string {
  const byClass = new Map<string, Map<string, string>>();
  for (const p of world.positions.values()) {
    if (!byClass.has(p.cls)) byClass.set(p.cls, new Map());
    const m = byClass.get(p.cls)!;
    for (const x of p.params) if (!m.has(x.key)) m.set(x.key, x.unit);
  }
  const classes = [...world.classes].filter(([id]) => byClass.has(id));
  const shown = classes.length ? classes : [...world.classes];
  const params = [...byClass].filter(([, m]) => m.size).map(([id, m]) => `${id}: ${[...m].slice(0, PER_CLASS).map(([k, u]) => `[${k.replace(/[[\]]/g, '')}]${u ? ` ${u}` : ''}`).join('; ')}`);
  const project = [...world.project.values()].map((f) => `project.${f.code} ${f.title.toLowerCase()}`).join('; ');
  return `Ты собираешь шаблон документа для инженерной программы LK-in. В ответ нужен код шаблона в формате JSON, описанном ниже. Программа сама подставит в него данные.

КАК РАБОТАТЬ
1. Прочитай описание документа в самом конце. Если без ответа нельзя сделать документ, задай не больше трёх коротких вопросов и подожди. Иначе сразу дай код.
2. Дай один блок кода целиком, без сокращений и без «и так далее». Комментариев внутри кода не пиши.
3. Используй только параметры из списка. Нужного нет: поставь вопрос ask('…'), программа спросит человека при заполнении. Своих параметров не придумывай.
4. Данных проекта у тебя нет. Не вписывай выдуманные теги, марки, числа, фамилии.
5. После кода напиши одну фразу: «Скопируйте код и вставьте его в LK-in: Бланки, С помощью ИИ, шаг 2».
6. Если тебе пришлют замечания программы, исправь код и снова дай его целиком.

ОБЩИЙ ВИД
{"lk":"blank/1","name":"Название шаблона","group":"Шкафы","for":"ШКАФ","mode":"each","format":"word","page":"portrait","file":"Бланк {{it.tag}}","header":[],"body":[],"footer":[]}
for: на какой вид оборудования документ. Есть в проекте: ${shown.map(([id, t]) => `${id} ${t.toLowerCase()}`).join(', ')}.
mode: each = отдельный документ на каждую выбранную позицию, one = один документ на все выбранные.
format: word или excel. page: portrait или landscape. file: имя файла, можно с параметрами. group: полка в галерее.
filter: необязательно, какие позиции предлагать, например "count(it.links) > 0".
header и footer: верхний и нижний колонтитулы, повторяются на каждой странице.

КУСКИ ДЛЯ header, body, footer
{"h":"Заголовок","size":1}  size 1 крупный по центру, 2 обычный
{"p":"Текст с {{it.tag}} и **жирным**","align":"left"}  align: left, center, right
{"table":{"widths":[10,30,60],"head":["№","Тег","Наименование"],"each":"it.links","where":"not(empty(row.tag))","sort":"row.tag","row":["{{n}}","{{row.tag}}","{{row.name}}"],"total":["","Всего","{{count(it.links)}}"],"empty":"Нет","merge":[1]}}
  each: по какому списку повторять строку. Обычные строки без повтора: "rows":[["Питание","380 В"]]. merge: номера столбцов с единицы, где одинаковые соседние ячейки сливаются. border:false = без линий.
{"if":"count(it.links.КЛАПАН) > 0","then":[…],"else":[…]}  кусок по условию
{"each":"it.links.ВЕНТИЛЯТОР","body":[…]}  кусок повторяется на каждую позицию списка, внутри it = эта позиция (только word)
{"columns":[[…],[…]]}  две колонки (только word)
{"break":true}  новая страница

ПАРАМЕТРЫ пишутся в двойных фигурных скобках
it = позиция, на которую сделан документ (mode each). items = все выбранные (mode one). row = текущая строка таблицы с each. n = номер строки.
Поля позиции: ${Object.entries(ITEM_FIELDS).map(([k, v]) => `${k} ${v.toLowerCase()}`).join('; ')}.
Характеристика позиции пишется в квадратных скобках точно как в списке: {{it.[Название]}}, {{row.[Название]}}.
Связи: it.unit установка, в которой стоит; it.parent во что входит; it.parts всё, что внутри; it.links всё, чем управляет шкаф; it.by кто этим управляет.
После списка можно отобрать вид: it.links.КЛАПАН, items.parts.ВЕНТИЛЯТОР. Дальше поле: it.links.КЛАПАН.tag даёт теги через запятую.
Проект: ${project || 'полей пока нет'}.
Документ: ${Object.entries(DOC_FIELDS).map(([k, v]) => `doc.${k} ${v.toLowerCase()}`).join('; ')}.
Действия: count(список), sum(список.[Характеристика]), max, min, list(список.tag, ' / '), round(число, знаков), if(условие, да, нет), has(текст, 'кусок'), empty(поле), not(…), and, or, ask('Вопрос', 'ответ по умолчанию'), знаки + - * / > < = !=.
Оформление после черты: {{it.[Мощность] | unit}} с единицей; {{it.brand | empty=dash}} прочерк, если пусто; empty=line линия для ручки; {{it.tag | name=Тег шкафа}} своё название. Без empty пустое значение не даст сформировать документ: ставь empty=dash там, где пусто бывает по праву.
Внутри {{…}} используй только одинарные кавычки.

ХАРАКТЕРИСТИКИ ПО ВИДАМ
${params.join('\n') || 'В проекте пока нет оборудования с характеристиками: вместо них ставь вопросы ask.'}

ПРИМЕР
{"lk":"blank/1","name":"Карточка вентилятора","group":"Установки","for":"ВЕНТИЛЯТОР","mode":"each","format":"word","page":"portrait","file":"Карточка {{it.tag}}","header":[{"p":"{{project.name}}, {{project.code}}","align":"right"}],"body":[{"h":"Вентилятор {{it.tag}}","size":1},{"p":"Марка {{it.brand | empty=dash}}. Место: {{ask('Место установки')}}."},{"table":{"head":["№","Шкаф","Марка"],"each":"it.by","row":["{{n}}","{{row.tag}}","{{row.brand | empty=dash}}"],"empty":"Шкаф не указан"}}],"footer":[{"p":"Лист {{doc.page}} из {{doc.pages}}","align":"center"}]}
${opts.script ? `\nЭТОТ ШАБЛОН УЖЕ ЕСТЬ, ЕГО НУЖНО ДОРАБОТАТЬ. Верни его целиком с изменениями:\n${opts.script}\n\nЧТО ИЗМЕНИТЬ:\n` : '\nКАКОЙ ДОКУМЕНТ НУЖЕН:\n'}${opts.wish || ''}`;
}

