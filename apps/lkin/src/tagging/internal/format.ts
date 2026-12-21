/**
 * Формат внутреннего тега LKIN (решения владельца 19.12 и 20.12, specs/tagging-design.md):
 *
 *   <код проекта>-U<NNN>-<код><NN>[-<код><NN>]      пример 25017-U001-V01-M01
 *
 *  • только латиница A–Z без I и O, цифры и дефис; кириллица — только в подписях;
 *  • код проекта любой длины (латиница, цифры, дефис), в базе хранится отдельно от тега;
 *  • U000 — общепроектное оборудование, U001–U999 — установки по порядку импорта;
 *  • часть после кода проекта — не длиннее 20 знаков;
 *  • тег разбирается справа налево: в конце коды с номерами, перед ними U<NNN>, всё левее —
 *    код проекта (поэтому код проекта может содержать дефисы);
 *  • коды классов — по трём правилам: ОВ — одна буква, электрика — ГОСТ 2.710, КИП — ГОСТ 21.208.
 *
 * Модуль чистый: его читают сервер и окно, поэтому проверка одинакова в обоих местах.
 */

export const MAX_SHORT_LENGTH = 20;
/** Буквы кода: латиница без I и O (путаются с 1 и 0) */
export const CODE_LETTERS = /^[A-HJ-NP-Z]+$/;
/** Кириллица, похожая на латиницу: такие буквы не заменяются молча, а показываются */
export const CYRILLIC_TWINS: Record<string, string> = {
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y',
  'а': 'a', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'х': 'x', 'у': 'y',
};

export type ClassRule = 'ov' | 'el' | 'kip';
export type ClassLevel = 'unit' | 'aggregate' | 'component';

export interface Segment { code: string; seq: number }
export interface ParsedTag {
  projectCode: string;
  unitNo: number;
  /** Агрегат и компонент: 0–2 пары «код + номер» */
  path: Segment[];
  /** Короткая форма U001-V01-M01 */
  short: string;
}

export interface FormatProblem { code: string; message: string; fix?: string }

export const pad = (n: number, width: number): string => String(Math.max(0, Math.trunc(n))).padStart(width, '0');
export const unitCode = (unitNo: number): string => `U${pad(unitNo, 3)}`;
export const segText = (s: Segment): string => `${s.code}${pad(s.seq, 2)}`;
export const shortOf = (unitNo: number, path: Segment[]): string => [unitCode(unitNo), ...path.map(segText)].join('-');
export const fullTagOf = (projectCode: string, short: string): string => (projectCode ? `${projectCode}-${short}` : short);
/** Ключ уникальности внутреннего тега: тот же вид, что держит база (без регистра и пробелов) */
export const internalKeyOf = (short: string): string => String(short || '').normalize('NFC').trim().toUpperCase();

/** Где в строке стоят кириллические двойники: «Р» вместо «P» — и что предложить */
export function twinsOf(text: string): { positions: number[]; suggestion: string } {
  const positions: number[] = [];
  let suggestion = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (CYRILLIC_TWINS[ch]) { positions.push(i); suggestion += CYRILLIC_TWINS[ch]; } else suggestion += ch;
  }
  return { positions, suggestion };
}

/** Код класса: проверка до записи в справочник (три правила, без I и O, не U, не «месяц для Excel») */
export function classCodeProblems(code: string, rule: ClassRule, taken: string[] = []): FormatProblem[] {
  const out: FormatProblem[] = [];
  const c = String(code || '').trim();
  if (!c) return [{ code: 'empty', message: 'Код не задан' }];
  if (/[А-Яа-яЁё]/.test(c)) out.push({ code: 'cyrillic', message: 'В коде кириллица: коды пишутся латиницей', fix: twinsOf(c).suggestion.toUpperCase() });
  else if (c !== c.toUpperCase()) out.push({ code: 'case', message: 'Код пишется заглавными буквами', fix: c.toUpperCase() });
  else if (!/^[A-Z]+$/.test(c)) out.push({ code: 'chars', message: 'Код — только латинские буквы, без цифр и знаков' });
  else if (/[IO]/.test(c)) out.push({ code: 'io', message: 'Буквы I и O в кодах не используются: их путают с 1 и 0' });
  if (c === 'U') out.push({ code: 'u-taken', message: 'Код U занят номером установки (UZ можно)' });
  const len = c.length;
  if (rule === 'ov' && len !== 1) out.push({ code: 'rule-ov', message: 'Агрегат ОВ — одна буква по первой букве русского названия' });
  if (rule === 'el' && (len < 1 || len > 2)) out.push({ code: 'rule-el', message: 'Электрика — одна или две буквы по ГОСТ 2.710' });
  if (rule === 'kip' && (len < 2 || len > 3)) out.push({ code: 'rule-kip', message: 'КИП — две-три буквы по ГОСТ 21.208: величина, D для перепада, функция' });
  if (['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].includes(c)) {
    out.push({ code: 'excel-month', message: 'Код похож на месяц: Excel превратит тег с ним в дату' });
  }
  if (taken.map((x) => x.toUpperCase()).includes(c.toUpperCase())) out.push({ code: 'taken', message: `Код ${c} уже есть в справочнике` });
  return out;
}

/** Код проекта: латиница, цифры и дефис, любой длины */
export function projectCodeProblems(code: string): FormatProblem[] {
  const c = String(code || '').trim();
  if (!c) return [{ code: 'project-code-empty', message: 'У проекта нет кода: внутренний тег собирается без него, задайте код в карточке проекта' }];
  if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(c)) return [{ code: 'project-code-chars', message: 'Код проекта — латиница, цифры и дефис' }];
  return [];
}

/**
 * Разбор полного или короткого тега справа налево. Возвращает разбор и замечания
 * к написанию; `fix` — исправленный вид, когда исправление однозначно (U1 → U001, V1 → V01).
 */
export function parseInternalTag(text: string, expectProjectCode?: string): { parsed: ParsedTag | null; problems: FormatProblem[] } {
  const problems: FormatProblem[] = [];
  const raw = String(text ?? '');
  const t = raw.normalize('NFC').trim();
  if (!t) return { parsed: null, problems: [{ code: 'empty', message: 'Тег пустой' }] };
  if (t !== raw) problems.push({ code: 'space-edge', message: 'Пробелы по краям тега', fix: t });
  if (/\s/.test(t)) problems.push({ code: 'space', message: 'В теге пробел', fix: t.replace(/\s+/g, '') });
  const twins = twinsOf(t);
  if (twins.positions.length) problems.push({ code: 'cyrillic', message: 'В теге кириллица: тег пишется латиницей', fix: twins.suggestion });
  if (/[–—]/.test(t)) problems.push({ code: 'dash', message: 'Длинное тире вместо дефиса', fix: t.replace(/[–—]/g, '-') });
  if (problems.some((p) => p.code === 'cyrillic' || p.code === 'dash' || p.code === 'space')) return { parsed: null, problems };
  if (t !== t.toUpperCase()) problems.push({ code: 'case', message: 'Строчные буквы: тег пишется заглавными', fix: t.toUpperCase() });
  const parts = t.toUpperCase().split('-');
  if (parts.some((p) => !p)) return { parsed: null, problems: [...problems, { code: 'hyphen', message: 'Лишний дефис: в начале, в конце или два подряд' }] };
  // Ищем U<число> справа налево: перед ним код проекта, после — пары «код + номер»
  let uAt = -1;
  for (let i = parts.length - 1; i >= 0; i--) { if (/^U\d+$/.test(parts[i])) { uAt = i; break; } }
  if (uAt < 0) return { parsed: null, problems: [...problems, { code: 'no-unit', message: 'Нет номера установки U<NNN>' }] };
  const projectCode = parts.slice(0, uAt).join('-');
  const unitNo = Number(parts[uAt].slice(1));
  const fixes: string[] = [];
  let wrongNumber = false;
  if (parts[uAt].length !== 4) { wrongNumber = true; }
  const path: Segment[] = [];
  for (const seg of parts.slice(uAt + 1)) {
    const m = /^([A-Z]+)(\d+)$/.exec(seg);
    if (!m) return { parsed: null, problems: [...problems, { code: 'segment', message: `Часть «${seg}» не похожа на код с номером (V01, PDS01)` }] };
    if (m[2].length !== 2) wrongNumber = true;
    if (!CODE_LETTERS.test(m[1])) problems.push({ code: 'io', message: `В коде ${m[1]} буквы I или O: их путают с 1 и 0` });
    path.push({ code: m[1], seq: Number(m[2]) });
  }
  if (path.length > 2) problems.push({ code: 'depth', message: 'Глубже трёх уровней тег не бывает: установка, агрегат, компонент' });
  if (unitNo > 999 || path.some((s) => s.seq > 99 || s.seq < 1)) problems.push({ code: 'number-range', message: 'Номер вне диапазона: установка 000–999, позиция 01–99' });
  const short = shortOf(unitNo, path);
  if (wrongNumber) {
    fixes.push(fullTagOf(projectCode, short));
    problems.push({ code: 'number-format', message: 'Номер в другом виде: установка — три цифры, позиция — две', fix: fixes[0] });
  }
  if (short.length > MAX_SHORT_LENGTH) problems.push({ code: 'too-long', message: `Часть после кода проекта длиннее ${MAX_SHORT_LENGTH} знаков` });
  if (expectProjectCode !== undefined && projectCode && projectCode !== expectProjectCode.toUpperCase()) {
    problems.push({ code: 'project-code', message: `Код проекта ${projectCode} не совпадает с кодом проекта ${expectProjectCode}`, fix: fullTagOf(expectProjectCode.toUpperCase(), short) });
  }
  return { parsed: { projectCode, unitNo, path, short }, problems };
}

/** Класс справочника в том виде, который нужен проверкам и сборке */
export interface ClassDef {
  code: string;
  rule: ClassRule;
  name: string;
  level: ClassLevel;
  tagged: boolean;
  status?: 'active' | 'deprecated' | 'retired';
  replacedBy?: string;
  /** Как класс узнаётся у позиции оборудования */
  match?: { roles?: string[]; kinds?: string[]; equipTypes?: string[] };
  /** Соответствия чужим системам — только для сопоставления */
  map?: { kks?: string[]; iec?: string[]; unitr?: string[] };
}

/** Проверка написания и смысла одного тега против справочника кодов */
export function checkInternalTag(text: string, classes: ClassDef[], expectProjectCode?: string): { parsed: ParsedTag | null; problems: Array<FormatProblem & { severity: 'error' | 'warning' }> } {
  const r = parseInternalTag(text, expectProjectCode);
  const out: Array<FormatProblem & { severity: 'error' | 'warning' }> = r.problems.map((p) => ({ ...p, severity: 'error' as const }));
  if (r.parsed) {
    const byCode = new Map(classes.map((c) => [c.code, c]));
    r.parsed.path.forEach((s, i) => {
      const c = byCode.get(s.code);
      if (!c) { out.push({ code: 'unknown-class', message: `Кода ${s.code} нет в справочнике классов`, severity: 'error' }); return; }
      if (c.status === 'retired') out.push({ code: 'retired-class', message: `Код ${s.code} выведен из употребления${c.replacedBy ? `, замена — ${c.replacedBy}` : ''}`, severity: 'error' });
      if (i === 0 && c.level === 'unit') out.push({ code: 'level', message: `${s.code} — код установки, а стоит на месте агрегата`, severity: 'error' });
      if (i === 1 && c.level !== 'component') out.push({ code: 'level', message: `${s.code} — агрегат, а стоит внутри другой позиции`, severity: 'error' });
      if (i === 1) {
        const owner = byCode.get(r.parsed!.path[0].code);
        if (owner && owner.level === 'component') out.push({ code: 'level', message: `${s.code} стоит внутри компонента ${owner.code}: компонент пишется относительно агрегата`, severity: 'error' });
      }
    });
    if (r.parsed.path[0]?.code === 'A' && r.parsed.unitNo !== 0) out.push({ code: 'board-unit', message: 'Щит обычно общепроектный (U000): проверьте, что он относится к одной установке', severity: 'warning' });
  }
  return { parsed: r.parsed, problems: out };
}
