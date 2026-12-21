/**
 * Ядро «Тегирования»: сборка и разбор, справочники, счётчики, проверка набора,
 * миграция между версиями схемы, перенос, ввоз. Номера «Гр.N» — граничные случаи
 * из docs/lkin/tagging.md, раздел 9. Данные PDH2 — срез в src/tagging/engine/fixtures.
 *
 * Запуск: npx tsx scripts/test-tagging-engine.ts
 */
import { pdh2Dicts, pdh2Schemes, pdh2Tags } from '../src/tagging/engine/fixtures/pdh2';
import {
  CONTRACT_VERSION, allocateMany, allocateSeq, applyOverlay, applyOverlays, bindingConflicts, buildPackage, bumpVersion,
  checkManualSeq, checkOverlay, checksum, compareVersion, compileScheme, composeTag, diffDictionaries, diffSchemes,
  emptyScheme, explain, guessColumnMapping, lookupCode, parseCsv, parsePastedItems, parseExistingTags, parseTag,
  planImport, planMigration, planRollback, planTransfer, readPackage, remapScheme, resolve, resolveBinding, seqGaps,
  staleItems, suggestBump, suggestSegmentMap, validateDictionary, validateItem, validateRegistry, validateScheme,
  applyBlocker, counterScopeKey, tagKeyOf,
  type DictMap, type EngineItem, type SchemeDef, type Segment, type SeqSegment,
  extractOverlay, planBaseUpgrade, validateReserve, counterSummary,
} from '../src/tagging/engine';

let failed = 0;
let total = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  total++;
  if (cond) return;
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got)}`}`);
};
const group = (t: string) => console.log(t);
const S = pdh2Schemes;
const D = pdh2Dicts;

// ── Небольшие схемы для сценариев ──────────────────────────────────────────
const dicts1: DictMap = {
  eqd: { code: 'eqd', name: 'Оборудование', items: [
    { code: 'P', name: 'Насос', aliases: ['PUMP'] }, { code: 'C', name: 'Колонна' }, { code: 'TK', name: 'Резервуар', status: 'deprecated', replacedBy: 'T' },
    { code: 'T', name: 'Ёмкость' }, { code: 'X', name: 'Выведен', status: 'retired' },
    { code: 'OLD', name: 'Старый', validTo: '2020-12-31' }, { code: 'NEW', name: 'Новый', validFrom: '2030-01-01' },
  ] },
};
const seq2: SeqSegment = { key: 'seq', label: 'Номер', kind: 'seq', digits: 2, pad: true, min: 1, scopeBy: ['eq', 'wbs'], sep: '' };
const v1: SchemeDef = {
  ...emptyScheme('equipment', 'Оборудование'),
  segments: [
    { key: 'eq', label: 'Символ', kind: 'dict', dictionary: 'eqd', sep: '' },
    { key: 'wbs', label: 'WBS', kind: 'text', pattern: '\\d{3}', sep: '-' },
    seq2,
    { key: 'mult', label: 'Кратность', kind: 'text', pattern: '[A-Z]', optional: true, sep: '' },
  ],
};

console.log(`Ядро Тегирования, ${CONTRACT_VERSION}`);

group('Схемы PDH2: проверка описания и разбор настоящих тегов');
{
  for (const [k, s] of Object.entries(S)) {
    const v = validateScheme(s, D);
    check(`схема ${k} без ошибок`, !v.some((i) => i.severity === 'error'), v.map((i) => i.message));
    const c = compileScheme(s, D);
    check(`регулярное выражение ${k} строится`, c.errors.length === 0 && c.regex.startsWith('^'), c.errors);
  }
  let parsed = 0; const failedTags: string[] = [];
  for (const t of pdh2Tags) {
    const r = parseTag(S[t.scheme], t.tag, D);
    const best = r.candidates[0];
    const same = !!best && Object.entries(t.values).every(([k, v]) => !(k in best.values) || best.values[k] === v);
    if (r.ok && same) parsed++; else failedTags.push(t.tag);
  }
  check(`разобрано ${parsed} из ${pdh2Tags.length} тегов процедуры`, parsed >= pdh2Tags.length - 1, failedTags);
  // пример процедуры, противоречащий её же справочнику: код SS не входит в «Здания»
  check('противоречие процедуры: 703-SS-001 — код SS не из справочника зданий', failedTags.includes('703-SS-001'));
  // круг: разобрать → собрать = тот же тег
  let round = 0;
  for (const t of pdh2Tags.filter((x) => !failedTags.includes(x.tag))) {
    const best = parseTag(S[t.scheme], t.tag, D).candidates[0];
    const parentKey = S[t.scheme].segments.find((s) => s.kind === 'parent')?.key;
    const c = composeTag(S[t.scheme], D, { values: best.values, parentTag: parentKey ? best.values[parentKey] : undefined });
    if (c.tag.toUpperCase() === t.tag.toUpperCase()) round++;
  }
  check('разобрать и собрать обратно даёт тот же тег', round >= pdh2Tags.length - 3, round);
  const e = composeTag(S.mech_equipment, D, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'A' } });
  check('P-21301A собирается', e.tag === 'P-21301A' && e.ok, e);
  check('образец схемы собирается', composeTag(S.valve, D, { values: S.valve.sample! }).tag === '213-HV-0001');
  check('трубопровод: единица mm остаётся строчной', composeTag(S.pipeline, D, { values: S.pipeline.sample! }).tag === '370-1301-LGP09-150mm-VA-NI');
  check('потомок: тег родителя подставляется', composeTag(S.nozzle, D, { values: { seq: '1' }, parentTag: 'V-21301A' }).tag === 'V-21301A/N01');
  check('ячейка от секции шин', composeTag(S.cubicle, D, { values: { cell: '3', inst: 'F', ctype: 'SS', cn: '3' }, parentTag: '391-MK-SG-001-A' }).tag === '391-MK-SG-001-A.3FSS-03');
}

group('Сборка и разбор (Гр.1–19)');
{
  // 1, 2: необязательные сегменты
  check('Гр.1 пустой необязательный сегмент пропущен', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213', seq: '1' } }).tag === 'P-21301');
  const mid: SchemeDef = { ...v1, segments: [v1.segments[0], { ...v1.segments[1], optional: true }, { ...seq2, sep: '-' }] };
  check('Гр.2 пропуск в середине убирает свой разделитель', composeTag(mid, dicts1, { values: { eq: 'P', seq: '1' } }).tag === 'P-01', composeTag(mid, dicts1, { values: { eq: 'P', seq: '1' } }).tag);
  // 3: условный сегмент
  const cond: SchemeDef = { ...v1, segments: [...v1.segments, { key: 'extra', label: 'Доп', kind: 'text', optional: false, when: { key: 'eq', equals: 'C' }, sep: '-', pattern: '[A-Z]+' }] };
  check('Гр.3 условный сегмент выключен — не входит', composeTag(cond, dicts1, { values: { eq: 'P', wbs: '213', seq: '1', extra: 'ZZ' } }).tag === 'P-21301');
  check('Гр.3 условный сегмент включён', composeTag(cond, dicts1, { values: { eq: 'C', wbs: '213', seq: '1', extra: 'ZZ' } }).tag === 'C-21301-ZZ');
  check('Гр.3 условный обязательный без значения — ошибка', composeTag(cond, dicts1, { values: { eq: 'C', wbs: '213', seq: '1' } }).issues.some((i) => i.code === 'missing-required'));
  // 4: регистр
  check('Гр.4 регистр приводится к схеме', composeTag(v1, dicts1, { values: { eq: 'p', wbs: '213', seq: '1', mult: 'a' } }).tag === 'P-21301A');
  const keep: SchemeDef = { ...v1, case: 'keep', segments: [{ ...v1.segments[0], case: 'keep' }, ...v1.segments.slice(1)] };
  check('Гр.4 регистр keep — код справочника как в справочнике', composeTag(keep, dicts1, { values: { eq: 'p', wbs: '213', seq: '1' } }).tag === 'P-21301');
  check('Гр.4 разбор находит тег в любом регистре и предлагает канон', parseTag(v1, 'p-21301a', dicts1).candidates[0]?.issues.some((i) => i.code === 'noncanonical') === true);
  // 5, 6, 7, 8
  check('Гр.5 длина выше предела — ошибка, тег не усечён', composeTag({ ...v1, maxLength: 5 }, dicts1, { values: { eq: 'P', wbs: '213', seq: '1' } }).issues.some((i) => i.code === 'tag-too-long'));
  const cs = composeTag({ ...v1, charset: '[A-Z0-9-]' }, dicts1, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'Я' } });
  check('Гр.6 символ вне набора — ошибка с символом', cs.issues.some((i) => i.code === 'bad-charset' && i.value === 'Я'), cs.issues);
  check('Гр.7 пробел внутри значения — ошибка', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '2 1', seq: '1' } }).issues.some((i) => i.code === 'bad-space' || i.code === 'text-pattern'));
  check('Гр.7 пробелы по краям обрезаются', composeTag(v1, dicts1, { values: { eq: ' P ', wbs: ' 213 ', seq: '1' } }).tag === 'P-21301');
  check('Гр.8 кириллическое «А» вместо латинской — предупреждение', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'А' } }).issues.some((i) => i.code === 'homoglyph' || i.code === 'text-pattern'));
  // 9, 10: неоднозначность
  const amb: SchemeDef = { ...emptyScheme('x', 'Неоднозначная'), separator: '', segments: [
    { key: 'a', label: 'A', kind: 'text', pattern: '\\d{2,3}' }, { key: 'b', label: 'B', kind: 'seq', digits: 3, pad: false, sep: '' }] };
  const pa = parseTag(amb, '12345', {});
  check('Гр.10 неоднозначное разбиение — несколько кандидатов', pa.ambiguous && pa.candidates.length >= 2, pa.candidates.map((c) => c.values));
  const unq = parseTag(S.mech_equipment, 'P-21301A', D);
  check('Гр.10 однозначное разбиение однозначно', unq.ok && !unq.ambiguous && unq.candidates[0].values.wbs === '213' && unq.candidates[0].values.seq === '01');
  check('Гр.10 шесть цифр: wbs 4 знака + номер 2', parseTag(S.mech_equipment, 'P-213011', D).candidates[0]?.values.wbs === '2130');
  // 11, 12
  check('Гр.11 пустой тег', !parseTag(v1, '   ', dicts1).ok && parseTag(v1, '---', dicts1).issues[0].code === 'empty-tag');
  check('Гр.12 потомок без родителя — ошибка', composeTag(S.nozzle, D, { values: { seq: '1' } }).issues.some((i) => i.code === 'parent-missing'));
  const opt: SchemeDef = { ...S.nozzle, parent: undefined, segments: S.nozzle.segments.map((s) => (s.key === 'parent' ? { ...s, optional: true } : s)) };
  check('Гр.12 необязательный родитель пропускается', composeTag(opt, D, { values: { seq: '1' } }).tag === 'N01' || composeTag(opt, D, { values: { seq: '1' } }).tag === '/N01', composeTag(opt, D, { values: { seq: '1' } }).tag);
  // 15, 16
  const der: SchemeDef = { ...emptyScheme('x', 'Вычисляемая'), segments: [
    { key: 'zone', label: 'Зона', kind: 'derived', from: 'attr', source: 'area', transform: 'pad', args: [3, '0'] }, { ...seq2, scopeBy: ['zone'], sep: '-' }] };
  check('Гр.15 вычисление из атрибута', composeTag(der, {}, { attrs: { area: '7' }, values: { seq: '5' } }).tag === '007-05');
  check('Гр.15 нет атрибута — missing-attr', composeTag(der, {}, { values: { seq: '5' } }).issues.some((i) => i.code === 'missing-attr'));
  const map: SchemeDef = { ...der, segments: [{ key: 'zone', label: 'Зона', kind: 'derived', from: 'attr', source: 'unit', map: { Насосная: 'PMP' } }, der.segments[1]] };
  check('вычисление таблицей соответствия', composeTag(map, {}, { attrs: { unit: 'Насосная' }, values: { seq: '1' } }).tag === 'PMP-01');
  // 17–19: проверка схемы
  const cyc: SchemeDef = { ...emptyScheme('x', 'Цикл'), segments: [
    { key: 'a', label: 'A', kind: 'derived', from: 'segment', source: 'b' }, { key: 'b', label: 'B', kind: 'derived', from: 'segment', source: 'a' }] };
  check('Гр.17 цикл вычислений', validateScheme(cyc).some((i) => i.code === 'derived-cycle'));
  const dup: SchemeDef = { ...emptyScheme('x', 'Дубль'), segments: [{ key: 'a', label: 'A', kind: 'text' }, { key: 'a', label: 'A2', kind: 'text' }] };
  check('Гр.18 повтор ключа', validateScheme(dup).some((i) => i.code === 'segment-dup'));
  check('Гр.19 недопустимый ключ', validateScheme({ ...dup, segments: [{ key: '1x', label: 'A', kind: 'text' }] }).some((i) => i.code === 'segment-key'));
  check('схема без сегментов не проходит', validateScheme(emptyScheme('x', 'Пустая')).some((i) => i.code === 'scheme-empty'));
  check('справочник не найден при публикации', validateScheme(v1, {}).some((i) => i.code === 'dict-missing'));
  check('ограничение указывает несуществующий код', validateScheme({ ...v1, segments: [{ ...v1.segments[0], limit: ['ZZZ'] } as Segment, ...v1.segments.slice(1)] }, dicts1).some((i) => i.code === 'limit-code'));
  check('Гр.45 limit ограничивает коды', composeTag({ ...v1, segments: [{ ...v1.segments[0], limit: ['P'] } as Segment, ...v1.segments.slice(1)] }, dicts1, { values: { eq: 'C', wbs: '213', seq: '1' } }).issues.some((i) => i.code === 'dict-not-allowed'));
  check('объяснение ошибки', explain({ code: 'dict-unknown', severity: 'error', message: 'x' }).title.length > 0);
}

group('Номера и счётчики (Гр.20–35)');
{
  const pol = { gaps: 'allow' as const, reuse: 'never' };
  const now = '2026-11-01T00:00:00Z';
  check('Гр.20 pad: номер дополняется нулями', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213', seq: '7' } }).tag === 'P-21307');
  check('Гр.20 без pad — как есть', composeTag({ ...v1, segments: [v1.segments[0], v1.segments[1], { ...seq2, pad: false }] }, dicts1, { values: { eq: 'P', wbs: '213', seq: '7' } }).tag === 'P-2137');
  check('Гр.21 номер длиннее разрядности — seq-range', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213', seq: '123' } }).issues.some((i) => i.code === 'seq-range'));
  check('Гр.34 номер 0 при min=1', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213', seq: '0' } }).issues.some((i) => i.code === 'seq-range'));
  check('Гр.22 диапазон исчерпан', !allocateSeq({ ...seq2, max: 3 }, { used: [1, 2, 3] }, pol, { now }).ok);
  check('первый номер области — 1', (allocateSeq(seq2, { used: [] }, pol, { now }) as any).n === 1);
  check('Гр.25 allow: максимум + шаг', (allocateSeq(seq2, { used: [1, 2, 5] }, pol, { now }) as any).n === 6);
  check('Гр.25 fill: наименьший свободный', (allocateSeq(seq2, { used: [1, 2, 5] }, { ...pol, gaps: 'fill' }, { now }) as any).n === 3);
  check('Гр.23 шаг 2: 1, 3, 5', allocateMany({ ...seq2, step: 2 }, { used: [] }, pol, 3, { now }).map((a: any) => a.n).join() === '1,3,5');
  check('Гр.26 forbid: номер с дырой отклонён', checkManualSeq(seq2, { used: [1, 2] }, { ...pol, gaps: 'forbid' }, 5, { now }).some((i) => i.code === 'seq-gap'));
  check('Гр.26 forbid: следующий допустим', checkManualSeq(seq2, { used: [1, 2] }, { ...pol, gaps: 'forbid' }, 3, { now }).length === 0);
  const res = { used: [1], reserved: [{ from: 2, to: 5, owner: 'Иванов' }] };
  check('Гр.27 резерв пропускается при автовыдаче', (allocateSeq(seq2, res, pol, { now }) as any).n === 6);
  check('Гр.27 владелец резерва занимает номер из резерва', (allocateSeq(seq2, res, pol, { now, owner: 'Иванов' }) as any).n === 2);
  check('Гр.27 чужой резерв — ошибка при ручном вводе', checkManualSeq(seq2, res, pol, 3, { now }).some((i) => i.code === 'seq-reserved'));
  const ret = { used: [1], retired: [{ n: 2, at: '2026-10-25T00:00:00Z' }] };
  check('Гр.28 reuse=never: номер удалённой не возвращается', (allocateSeq(seq2, ret, { gaps: 'fill', reuse: 'never' }, { now }) as any).n === 3);
  check('Гр.28 reuse=always: возвращается', (allocateSeq(seq2, ret, { gaps: 'fill', reuse: 'always' }, { now }) as any).n === 2);
  check('Гр.28 afterDays:30 — рано', (allocateSeq(seq2, ret, { gaps: 'fill', reuse: 'afterDays:30' }, { now }) as any).n === 3);
  check('Гр.28 afterDays:5 — можно', (allocateSeq(seq2, ret, { gaps: 'fill', reuse: 'afterDays:5' }, { now }) as any).n === 2);
  check('Гр.33 занятый номер — подсказка следующего', checkManualSeq(seq2, { used: [1, 2] }, pol, 2, { now })[0].hint === 'Следующий свободный: 03');
  check('при правке своего номера он не считается занятым', checkManualSeq(seq2, { used: [1, 2] }, pol, 2, { now, selfN: 2 }).length === 0);
  check('пропуски номеров', seqGaps(seq2, [1, 2, 5, 6]).join() === '3,4');
  const st = { ...seq2, startBy: { key: 'eq', map: { C: 2000 } }, digits: 4 };
  check('начало нумерации зависит от значения сегмента', (allocateSeq(st, { used: [] }, pol, { values: { eq: 'C' }, now }) as any).n === 2000 && (allocateSeq(st, { used: [] }, pol, { values: { eq: 'P' }, now }) as any).n === 1);
  check('Гр.24 область счётчика зависит от значений', counterScopeKey('v1', seq2, { eq: 'P', wbs: '213' }) !== counterScopeKey('v1', seq2, { eq: 'C', wbs: '213' }));
  check('Гр.35 кратный суффикс — текстовый сегмент', composeTag(S.mech_equipment, D, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'S' } }).tag === 'P-21301S');
  check('сегмент без номера просит счётчик', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213' } }).needsCounters[0]?.key === 'seq');
  check('предпросмотр с заглушкой', composeTag(v1, dicts1, { values: { eq: 'P', wbs: '213' } }).preview === 'P-213‹seq›');
}

group('Справочники (Гр.36–49)');
{
  const dict = dicts1.eqd;
  check('Гр.36 неизвестный код + подсказка', (() => { const r = composeTag(v1, dicts1, { values: { eq: 'PP', wbs: '213', seq: '1' } }); return r.issues.some((i) => i.code === 'dict-unknown'); })());
  check('Гр.37 устаревший код — предупреждение', composeTag(v1, dicts1, { values: { eq: 'TK', wbs: '213', seq: '1' } }).issues.find((i) => i.code === 'dict-deprecated')?.severity === 'warning');
  check('Гр.38 выведенный код — ошибка', composeTag(v1, dicts1, { values: { eq: 'X', wbs: '213', seq: '1' } }).issues.some((i) => i.code === 'dict-retired'));
  check('Гр.39 код вне периода — ошибка на дату', composeTag(v1, dicts1, { values: { eq: 'OLD', wbs: '213', seq: '1' }, date: '2026-11-01' }).issues.some((i) => i.code === 'dict-expired'));
  check('Гр.39 код ещё не действует', composeTag(v1, dicts1, { values: { eq: 'NEW', wbs: '213', seq: '1' }, date: '2026-11-01' }).issues.some((i) => i.code === 'dict-notyet'));
  check('Гр.39 без даты периоды не проверяются', !composeTag(v1, dicts1, { values: { eq: 'OLD', wbs: '213', seq: '1' } }).issues.some((i) => i.code === 'dict-expired'));
  const al = composeTag(v1, dicts1, { values: { eq: 'pump', wbs: '213', seq: '1' } });
  check('Гр.40 псевдоним приводится к коду', al.tag === 'P-21301' && al.issues.some((i) => i.code === 'dict-alias'));
  check('Гр.40 разбор принимает псевдоним', parseTag(v1, 'PUMP-21301', dicts1).candidates[0]?.values.eq === 'P');
  const chain = { ...dict, items: [{ code: 'A', name: 'a', replacedBy: 'B' }, { code: 'B', name: 'b', replacedBy: 'C' }, { code: 'C', name: 'c' }] };
  check('Гр.41 цепочка замен разворачивается', lookupCode(chain, 'A', undefined, { followReplaced: true }).code === 'C');
  check('Гр.41 цикл замен — ошибка справочника', validateDictionary({ ...dict, items: [{ code: 'A', name: '', replacedBy: 'B' }, { code: 'B', name: '', replacedBy: 'A' }] }).some((i) => i.code === 'dict-replaced-cycle'));
  check('Гр.42 коды, различающиеся регистром', validateDictionary({ ...dict, items: [{ code: 'ab', name: '' }, { code: 'AB', name: '' }] }).some((i) => i.code === 'dict-duplicate'));
  check('Гр.43 код-префикс другого кода: перебор обоих', (() => {
    const d: DictMap = { d: { code: 'd', name: 'd', items: [{ code: 'HV', name: '' }, { code: 'HVA', name: '' }] } };
    const sc: SchemeDef = { ...emptyScheme('x', 'x'), separator: '', segments: [{ key: 'c', label: 'c', kind: 'dict', dictionary: 'd' }, { key: 't', label: 't', kind: 'text', pattern: 'A?', optional: true, sep: '' }] };
    const r = parseTag(sc, 'HVA', d);
    return r.candidates.length === 2;
  })());
  check('Гр.44 родитель кода отсутствует', validateDictionary({ ...dict, items: [{ code: 'A', name: '', parent: 'Z' }] }).some((i) => i.code === 'dict-parent-missing'));
  check('Гр.44 цикл родителей', validateDictionary({ ...dict, items: [{ code: 'A', name: '', parent: 'B' }, { code: 'B', name: '', parent: 'A' }] }).some((i) => i.code === 'dict-parent-cycle'));
  check('псевдоним совпадает с чужим кодом', validateDictionary({ ...dict, items: [{ code: 'A', name: '', aliases: ['B'] }, { code: 'B', name: '' }] }).some((i) => i.code === 'dict-alias-clash'));
  check('период с концом раньше начала', validateDictionary({ ...dict, items: [{ code: 'A', name: '', validFrom: '2026-02-01', validTo: '2026-01-01' }] }).some((i) => i.code === 'dict-period'));
  const dep: SchemeDef = { ...v1, rules: [{ id: 'dep', kind: 'allowed', segment: 'mult', whenKey: 'eq', map: { P: ['A', 'B', 'S'], C: [] } }] };
  check('Гр.46 зависимость значений: допустимо', !composeTag(dep, dicts1, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'A' } }).issues.some((i) => i.code === 'rule-allowed'));
  check('Гр.46 зависимость значений: недопустимо', composeTag(dep, dicts1, { values: { eq: 'P', wbs: '213', seq: '1', mult: 'Z' } }).issues.some((i) => i.code === 'rule-allowed'));
  const pasted = parsePastedItems('HV\tРучной клапан\tManual valve\nMOV\tС электроприводом\n\nHV\tповтор\n\tбез кода');
  check('Гр.49 вставка: 2 кода, дубль и пустой отброшены', pasted.items.length === 2 && pasted.skipped.length === 2, pasted);
  const dd = diffDictionaries(dict, { ...dict, items: [...dict.items.filter((i) => i.code !== 'C'), { code: 'NEWC', name: 'Новый' }, { code: 'P', name: 'Насос центробежный', aliases: ['PUMP'] }] });
  check('разность справочников', dd.added.join() === 'NEWC' && dd.removed.join() === 'C' && dd.renamed.length === 1, dd);
}

group('Исключения и проверка набора');
{
  const items: EngineItem[] = [
    { id: 'a', tag: 'P-21301', values: { eq: 'P', wbs: '213', seq: '01' }, objectType: 'equipment' },
    { id: 'b', tag: 'p-21301', values: { eq: 'P', wbs: '213', seq: '01' }, objectType: 'equipment' },
    { id: 'c', tag: 'C-21301', values: { eq: 'C', wbs: '213', seq: '01' }, objectType: 'equipment', override: { mode: 'segments', values: { eq: 'ZZ' }, waive: ['dict-unknown'], reason: 'нет в справочнике' } },
    { id: 'd', tag: 'MYTAG', objectType: 'equipment', override: { mode: 'tag', tag: 'MYTAG', reason: 'наследие', expiresAt: '2026-01-01' } },
  ];
  const rc = validateRegistry(items, () => ({ scheme: v1, dicts: dicts1, code: 'v1' }), { date: '2026-11-01' });
  check('дубль по регистру найден', rc.duplicates.length === 1 && rc.duplicates[0].ids.length === 2, rc.duplicates);
  check('ошибка дубля у обеих позиций', rc.byId.get('a')!.some((i) => i.code === 'duplicate') && rc.byId.get('b')!.some((i) => i.code === 'duplicate'));
  check('исключение снимает замечание справочника', !(rc.byId.get('c') || []).some((i) => i.code === 'dict-unknown' && i.severity === 'error'));
  check('просроченное исключение — предупреждение', (rc.byId.get('d') || []).some((i) => i.code === 'override-expired'));
  check('исключение «тег целиком» не ломается об схему', !(rc.byId.get('d') || []).some((i) => i.severity === 'error'));
  check('два исключения не дают один тег', (() => {
    const two: EngineItem[] = [{ id: 'x', tag: 'Q-1', override: { mode: 'tag', tag: 'Q-1', reason: 'r' } }, { id: 'y', tag: 'Q-1', override: { mode: 'tag', tag: 'Q-1', reason: 'r' } }];
    return validateRegistry(two, () => ({ scheme: v1, dicts: dicts1 })).duplicates.length === 1;
  })());
  check('Гр.13/родитель отсутствует', validateRegistry([{ id: 'n', tag: 'V/N01', parentId: 'zz', values: { seq: '1' } }], () => ({ scheme: S.nozzle, dicts: D })).byId.get('n')!.some((i) => i.code === 'parent-missing'));
  check('цикл родителей', (() => {
    const cy: EngineItem[] = [{ id: 'p', tag: 'A', parentId: 'q' }, { id: 'q', tag: 'B', parentId: 'p' }];
    return validateRegistry(cy, () => ({ scheme: S.nozzle, dicts: D })).byId.get('p')!.some((i) => i.code === 'parent-cycle');
  })());
  check('внешний тег занимает имя', validateRegistry([{ id: 'a', tag: 'P-21301', values: { eq: 'P', wbs: '213', seq: '01' } }], () => ({ scheme: v1, dicts: dicts1 }), { externalKeys: ['P-21301'] }).duplicates.length === 1);
  check('нет схемы для типа', validateRegistry([{ id: 'z', tag: 'X', objectType: 'zzz' }], () => null).byId.get('z')![0].code === 'binding-none');
  check('ключ уникальности: регистр, края, NFC', tagKeyOf(' p-1 ') === 'P-1' && tagKeyOf('a.b', { ignoreSeparators: true }) === 'AB');
  const gp = validateRegistry([{ id: '1', tag: 'P-21301', values: { eq: 'P', wbs: '213', seq: '01' } }, { id: '2', tag: 'P-21304', values: { eq: 'P', wbs: '213', seq: '04' } }], () => ({ scheme: { ...v1, counters: { gaps: 'forbid', reuse: 'never' } }, dicts: dicts1, code: 'v1' }));
  check('пропуски номеров в отчёте', gp.gaps[0]?.missing.join() === '2,3', gp.gaps);
}

group('Схемы: версии, наложение, привязка (Гр.54–64)');
{
  check('Гр.54 сравнение версий', compareVersion('1.2.0', '1.10.0') < 0 && bumpVersion('1.2.3', 'minor') === '1.3.0' && bumpVersion('1.2.3', 'major') === '2.0.0');
  const base = S.mech_equipment;
  const ov = applyOverlay(base, { set: { maxLength: 12 }, patch: { wbs: { maxLen: 4 } }, add: [{ after: 'wbs', segment: { key: 'area', label: 'Зона', kind: 'text', optional: true } }], remove: ['mult'], rulesAdd: [{ id: 'r1', kind: 'maxLength', value: 10 }] });
  check('наложение: правка, добавление после, снятие', ov.maxLength === 12 && ov.segments.map((s) => s.key).join() === 'eq,wbs,area,seq' && (ov.segments[1] as any).maxLen === 4 && ov.rules.length === 1);
  check('Гр.60 наложение рассыпалось: правка отсутствующего', checkOverlay(base, { patch: { zzz: {} } }).some((i) => i.code === 'orphan-patch'));
  check('Гр.61 столкновение ключей', checkOverlay(base, { add: [{ segment: { key: 'wbs', label: '', kind: 'text' } }] }).some((i) => i.code === 'key-clash'));
  check('Гр.62 цепочка наложений', applyOverlays(base, [{ remove: ['mult'] }, { set: { label: 'Проект' } }]).label === 'Проект');
  check('исходная схема не изменена наложением', base.segments.length === 4 && base.maxLength === undefined);
  const b1 = { objectType: 'equipment', schemeCode: 'mech' }, b2 = { objectType: 'equipment', discipline: 'ПТ', schemeCode: 'mechPT' }, b3 = { objectType: '*', schemeCode: 'any', isDefault: true };
  check('привязка: точное совпадение побеждает', resolveBinding([b1, b2, b3], { objectType: 'equipment', discipline: 'ПТ' }).binding?.schemeCode === 'mechPT');
  check('привязка: по типу', resolveBinding([b1, b2], { objectType: 'equipment', discipline: 'ЭЛ' }).binding?.schemeCode === 'mech');
  check('привязка: по умолчанию', resolveBinding([b1, b3], { objectType: 'cable' }).binding?.schemeCode === 'any');
  check('Гр.64 нет схемы', resolveBinding([b1], { objectType: 'cable' }).issues[0].code === 'binding-none');
  check('Гр.63 две схемы на один тип', resolveBinding([b1, { ...b1, schemeCode: 'dupe' }], { objectType: 'equipment' }).issues[0].code === 'binding-conflict' && bindingConflicts([b1, { ...b1, schemeCode: 'dupe' }]).length === 1);
  const d1 = diffSchemes(base, { ...base, segments: base.segments.map((s) => (s.key === 'wbs' ? { ...s, label: 'Зона' } : s)) });
  check('подпись — не ломающее изменение', !d1.breaking && d1.bump === 'minor' || d1.bump === 'patch', d1);
  const d2 = diffSchemes(base, { ...base, segments: base.segments.filter((s) => s.key !== 'wbs') });
  check('удалён сегмент — major', d2.breaking && d2.bump === 'major' && suggestBump('1.0.0', base, { ...base, segments: base.segments.filter((s) => s.key !== 'wbs') }) === '2.0.0');
  const d3 = diffSchemes(base, { ...base, segments: [...base.segments, { key: 'x', label: 'X', kind: 'text', optional: true }] });
  check('необязательный сегмент — не ломающий', !d3.breaking && d3.bump === 'minor', d3);
  check('одинаковые схемы — без изменений', diffSchemes(base, base).bump === 'none');
  check('Гр.73 карта сегментов по подписи', suggestSegmentMap(v1, { ...v1, segments: v1.segments.map((s) => (s.key === 'wbs' ? { ...s, key: 'area' } : s)) }).wbs === 'area');
  check('отпечаток не зависит от порядка ключей', checksum({ a: 1, b: 2 }) === checksum({ b: 2, a: 1 }) && checksum({ a: 1 }) !== checksum({ a: 2 }));
}

// ── Миграция ────────────────────────────────────────────────────────────────
const item = (id: string, tag: string, values: Record<string, string>, extra: Partial<EngineItem> = {}): EngineItem => ({ id, tag, values, objectType: 'equipment', version: 1, ...extra });
const mig = (to: SchemeDef, items: EngineItem[], opts: any = {}, toDicts = dicts1, from = v1) => planMigration({ from, to, fromDicts: dicts1, toDicts, items, options: opts });
const row = (p: ReturnType<typeof planMigration>, id: string) => p.rows.find((r) => r.itemId === id)!;

group('Миграция: классификация (Гр.65–92)');
{
  const base = [item('a', 'P-21301', { eq: 'P', wbs: '213', seq: '01' }), item('b', 'C-21302', { eq: 'C', wbs: '213', seq: '02' }), item('c', 'P-21303A', { eq: 'P', wbs: '213', seq: '03', mult: 'A' })];
  check('Гр.65 пустой набор', mig(v1, []).rows.length === 0 && applyBlocker(mig(v1, [])) !== null);
  const same = mig(v1, base);
  check('Гр.66 та же схема: всё без изменений и ready', same.summary.unchanged === 3 && same.ready);
  // MINOR: расширение
  const v2: SchemeDef = { ...v1, segments: [v1.segments[0], { ...v1.segments[1], sep: '.' }, v1.segments[2], v1.segments[3]] };
  const sepChange = mig(v2, base);
  check('смена разделителя: все авто, теги новые', sepChange.summary.auto === 3 && row(sepChange, 'a').newTag === 'P.21301' && sepChange.ready);
  check('изменённые сегменты не помечены при смене только разделителя', row(sepChange, 'a').changed.length === 0);
  check('псевдонимы старых тегов записываются', sepChange.aliases.length === 3 && sepChange.aliases[0].oldTag === 'P-21301' && sepChange.aliases[0].kind === 'renamed');
  // 71: новый обязательный сегмент
  const v3: SchemeDef = { ...v1, segments: [...v1.segments, { key: 'unit', label: 'Блок', kind: 'text', pattern: '[A-Z]{2}', sep: '-' }] };
  const addReq = mig(v3, base);
  check('Гр.71 новый обязательный сегмент: конфликт missing-attr', addReq.summary.conflict === 3 && row(addReq, 'a').reasons.some((r) => r.code === 'missing-attr') && !addReq.ready);
  const fix = resolve({ from: v1, to: v3, fromDicts: dicts1, toDicts: dicts1, items: base }, base.map((i) => ({ itemId: i.id, action: 'set-values' as const, values: { unit: 'AA' } })));
  check('Гр.71 массовое «задать значение» снимает конфликты', fix.ready && row(fix, 'a').newTag === 'P-21301A-AA' || row(fix, 'a').newTag === 'P-21301-AA', fix.rows.map((r) => r.newTag));
  // 72, 73: сегмент удалён / переименован
  const v4: SchemeDef = { ...v1, segments: [v1.segments[0], seq2] };
  check('Гр.72 сегмент удалён — значение отброшено', row(mig(v4, base), 'a').newTag === 'P01');
  const v5: SchemeDef = { ...v1, segments: v1.segments.map((s) => (s.key === 'wbs' ? { ...s, key: 'area' } : s)), };
  v5.segments = v5.segments.map((s) => (s.key === 'seq' ? { ...s, scopeBy: ['eq', 'area'] } : s)) as Segment[];
  check('Гр.73 без карты сегментов значение потеряно', mig(v5, base).summary.conflict === 3);
  check('Гр.73 с картой сегментов — всё по-прежнему', mig(v5, base, { segmentMap: { wbs: 'area' } }).summary.unchanged === 3);
  // 74, 75: коды
  const dictsNew: DictMap = { eqd: { ...dicts1.eqd, items: [{ code: 'P', name: 'Насос' }, { code: 'T', name: 'Ёмкость' }, { code: 'K', name: 'Колонна' }, { code: 'TK', name: 'Резервуар', status: 'retired', replacedBy: 'T' }] } };
  const withTK = [...base, item('d', 'TK-21304', { eq: 'TK', wbs: '213', seq: '04' })];
  const pCodes = mig(v1, withTK, {}, dictsNew);
  check('Гр.74 код заменён через replacedBy — авто', row(pCodes, 'd').status === 'auto' && row(pCodes, 'd').newTag === 'T-21304', row(pCodes, 'd'));
  check('Гр.74 нет замены — missing-code', row(pCodes, 'b').reasons.some((r) => r.code === 'missing-code'));
  const mapped = mig(v1, withTK, { resolutions: [{ action: 'map-code', dictionary: 'eqd', from: 'C', to: 'K' }] }, dictsNew);
  check('Гр.85 map-code массово снимает конфликт', row(mapped, 'b').newTag === 'K-21302' && mapped.ready, row(mapped, 'b'));
  check('Гр.75 выведенный код в новом справочнике', mig(v1, [item('x', 'X-21301', { eq: 'X', wbs: '213', seq: '01' })], {}, { eqd: { ...dicts1.eqd, items: [...dicts1.eqd.items] } }).rows[0].reasons.some((r) => r.code === 'retired-code'));
  // 67–70: дубли, обмен
  const vDrop: SchemeDef = { ...v1, segments: [v1.segments[0], seq2] };
  const dup = [item('a', 'P-21301', { eq: 'P', wbs: '213', seq: '01' }), item('b', 'P-31401', { eq: 'P', wbs: '314', seq: '01' })];
  const pd = mig(vDrop, dup);
  check('Гр.67 два старых → один новый: оба duplicate', pd.summary.conflict === 2 && row(pd, 'a').reasons.some((r) => r.code === 'duplicate'), pd.summary);
  const pr = resolve({ from: v1, to: vDrop, fromDicts: dicts1, toDicts: dicts1, items: dup }, [{ itemId: 'b', action: 'renumber' }]);
  check('Гр.67 «новый номер» для одного снимает конфликт у обоих', pr.ready && row(pr, 'a').newTag === 'P01' && row(pr, 'b').newTag === 'P02', pr.rows.map((r) => [r.newTag, r.status]));
  const ka = resolve({ from: v1, to: vDrop, fromDicts: dicts1, toDicts: dicts1, items: dup }, [{ itemId: 'b', action: 'keep-old', reason: 'Совпадает с документом заказчика' }]);
  check('Гр.67 «оставить прежний» создаёт исключение', row(ka, 'b').newOverride?.tag === 'P-31401' && row(ka, 'b').status === 'resolved' && ka.ready, ka.rows);
  check('«оставить прежний» без причины отклонён', resolve({ from: v1, to: vDrop, fromDicts: dicts1, toDicts: dicts1, items: dup }, [{ itemId: 'b', action: 'keep-old' }]).rows.find((r) => r.itemId === 'b')!.reasons.some((r) => r.code === 'reason-required'));
  const swap = mig({ ...v1, segments: [v1.segments[0], { key: 'wbs', label: 'WBS', kind: 'text', pattern: '\\d{3}', sep: '-' }, seq2] }, [item('a', 'P-21301', { eq: 'P', wbs: '213', seq: '01' }), item('b', 'P-31401', { eq: 'P', wbs: '314', seq: '01' })], {
    resolutions: [{ itemId: 'a', action: 'set-values', values: { wbs: '314' } }, { itemId: 'b', action: 'set-values', values: { wbs: '213' } }] });
  check('Гр.68 обмен тегами не конфликт', swap.ready && row(swap, 'a').newTag === 'P-31401' && row(swap, 'b').newTag === 'P-21301', swap.rows.map((r) => [r.newTag, r.status]));
  check('Гр.69 внешний тег занимает новое имя', mig(sepChange.rows.length ? v2 : v2, [base[0]], { externalKeys: ['P.21301'] }).summary.conflict === 1);
  check('Гр.70 псевдоним занимает имя', row(mig(v2, [base[0]], { externalKeys: ['P.21301'] }), 'a').reasons.some((r) => r.code === 'duplicate'));
  check('внешний тег не мешает неизменённой позиции без совпадений', mig(v1, [base[0]], { externalKeys: ['Z-999'] }).ready);
  // 76–80: исключения и статусы
  const ex1 = item('e', 'LEGACY-1', {}, { override: { mode: 'tag', tag: 'LEGACY-1', reason: 'наследие' } });
  check('Гр.76 исключение «тег» проходит схему — kept', (() => { const p = mig(v1, [item('e', 'P-21399', {}, { override: { mode: 'tag', tag: 'P-21399', reason: 'r' } })]); return row(p, 'e').status === 'kept'; })());
  check('Гр.76 исключение не проходит — override-conflict', row(mig(v1, [ex1]), 'e').reasons.some((r) => r.code === 'override-conflict'));
  check('Гр.77 просроченное исключение в отчёте', (() => { const p = mig(v1, [item('e', 'P-21399', {}, { override: { mode: 'tag', tag: 'P-21399', reason: 'r', expiresAt: '2026-01-01' } })], { date: '2026-11-01' }); return row(p, 'e').reasons.some((r) => r.code === 'override-expired'); })());
  const fr = item('f', 'P-21301', { eq: 'P', wbs: '213', seq: '01' }, { status: 'frozen', docs: 4 });
  const pf = mig(v2, [fr, base[1]]);
  check('Гр.79 замороженная: blocked, тег прежний', row(pf, 'f').status === 'blocked' && row(pf, 'f').finalTag === 'P-21301' && pf.summary.blocked === 1 && pf.ready);
  check('Гр.80 разблокирована: влияние на документы', (() => { const p = mig(v2, [fr], { resolutions: [{ itemId: 'f', action: 'unblock' }] }); return row(p, 'f').finalTag === 'P.21301' && p.summary.documents === 4; })());
  check('includeFrozen применяет к замороженным', mig(v2, [fr], { includeFrozen: true }).summary.auto === 1);
  check('отложенная позиция остаётся на старой версии', (() => { const p = mig(v3, base, { resolutions: [{ itemId: 'a', action: 'defer' }] }); return row(p, 'a').status === 'deferred' && row(p, 'a').finalTag === 'P-21301'; })());
  check('keep-alias принимает новый тег и помнит старый', (() => { const p = mig(v2, [base[0]], { resolutions: [{ itemId: 'a', action: 'keep-alias' }] }); return p.aliases[0]?.kind === 'kept-alias'; })());
  // 81–84: родители
  const vp: SchemeDef = { ...emptyScheme('child', 'Штуцер'), parent: { required: true }, segments: [{ key: 'parent', label: 'Аппарат', kind: 'parent', sep: '' }, { key: 'n', label: 'N', kind: 'fixed', literal: 'N', sep: '/' }, { key: 'seq', label: 'Номер', kind: 'seq', digits: 2, pad: true, sep: '' }] };
  const kids = [item('v', 'P-21301', { eq: 'P', wbs: '213', seq: '01' }), item('k1', 'P-21301/N01', { seq: '01' }, { parentId: 'v' })];
  const pk = planMigration({ from: v1, to: v1, fromDicts: dicts1, toDicts: dicts1, items: kids.map((k) => ({ ...k, objectType: 'x' })) });
  check('родитель и потомок обрабатываются в порядке (родитель раньше)', pk.rows[0].itemId === 'v');
  const kidsMix: EngineItem[] = [item('k1', 'P-21301/N01', { seq: '01' }, { parentId: 'v' }), item('v', 'P-21301', { eq: 'P', wbs: '213', seq: '01' })];
  // схема для потомков проще проверить через родителя в сегменте
  const casc = planMigration({ from: vp, to: vp, fromDicts: {}, toDicts: {}, items: [item('k1', 'P-21301/N01', { seq: '01' }, { parentTag: 'P-21301' })] });
  check('потомок без изменений при тех же правилах', casc.rows[0].status === 'unchanged' || casc.rows[0].status === 'auto', casc.rows[0]);
  const cyc: EngineItem[] = [item('p', 'A', {}, { parentId: 'q' }), item('q', 'B', {}, { parentId: 'p' })];
  check('Гр.84 цикл родителей', planMigration({ from: vp, to: vp, fromDicts: {}, toDicts: {}, items: cyc }).rows.every((r) => r.reasons.some((x) => x.code === 'parent-cycle')));
  // E23: порядок проверяется на перевёрнутом входе — потомок стоит первым, родитель должен выйти раньше
  const pkMix = planMigration({ from: v1, to: v1, fromDicts: dicts1, toDicts: dicts1, items: kidsMix.map((k) => ({ ...k, objectType: 'x' })) });
  check('E23 перевёрнутый вход: родитель всё равно раньше потомка', pkMix.rows.findIndex((r) => r.itemId === 'v') < pkMix.rows.findIndex((r) => r.itemId === 'k1'), pkMix.rows.map((r) => r.itemId));
  // 86, 87, 89: устаревание и откат
  const okPlan = mig(v2, base);
  check('Гр.86 позиция изменилась после расчёта — план устарел', staleItems(okPlan, [{ id: 'a', version: 2 }, { id: 'b', version: 1 }, { id: 'c', version: 1 }]).join() === 'a');
  check('удалённая позиция тоже делает план устаревшим', staleItems(okPlan, [{ id: 'a', version: 1 }]).length === 2);
  const rb = planRollback(okPlan.rows, [{ id: 'a', tag: 'P.21301' }, { id: 'b', tag: 'ИЗМЕНЁН' }]);
  check('Гр.89 откат: неизменённые возвращаются, изменённые в отчёте', rb.restore.length === 1 && rb.restore[0].toTag === 'P-21301' && rb.skipped.length === 2);
  // детерминизм и «плотный» набор
  const big: EngineItem[] = Array.from({ length: 3000 }, (_, i) => item(`i${i}`, `P-${String(100 + (i % 800)).padStart(3, '0')}${String((i % 99) + 1).padStart(2, '0')}`, { eq: 'P', wbs: String(100 + (i % 800)), seq: String((i % 99) + 1).padStart(2, '0') }));
  const t0 = Date.now();
  const pb = mig(v2, big);
  // E23: скорость зависит от машины — порог проверяется только по просьбе (TAGGING_TIMING=1)
  check('Гр.92 3000 позиций посчитаны целиком', pb.summary.total === 3000, pb.summary.total);
  if (process.env.TAGGING_TIMING === '1') check('Гр.92 3000 позиций считаются быстро', Date.now() - t0 < 3000, Date.now() - t0);
  check('план детерминирован', JSON.stringify(mig(v2, base)) === JSON.stringify(mig(v2, base)));
  check('в плане нет ссылок на исходные объекты (чистая функция)', (() => { const copy = JSON.stringify(base); mig(v2, base); return JSON.stringify(base) === copy; })());
  check('Гр.91 миграция справочника без смены схемы', row(pCodes, 'd').changed.includes('eq'));
  check('сводка по причинам', pCodes.summary.byReason['missing-code'] === 1);
}

group('Резервы счётчиков и обновление базовой схемы (E9, E23)');
{
  const seg: SeqSegment = { key: 'seq', label: 'Номер', kind: 'seq', digits: 2, pad: true, min: 1, sep: '' };
  const state = { used: [1, 2, 5], reserved: [{ id: 'r1', from: 10, to: 12 }] };
  check('резерв на свободных номерах принимается', validateReserve(seg, state, { id: 'r2', from: 20, to: 22 }).length === 0);
  check('резерв на занятом номере — ошибка reserve-used', validateReserve(seg, state, { id: 'r2', from: 4, to: 6 }).some((i) => i.code === 'reserve-used'));
  check('резерв поверх другого резерва — ошибка reserve-overlap', validateReserve(seg, state, { id: 'r2', from: 11, to: 15 }).some((i) => i.code === 'reserve-overlap'));
  check('резерв с перевёрнутым диапазоном — ошибка reserve-range', validateReserve(seg, state, { from: 9, to: 3 }).some((i) => i.code === 'reserve-range'));
  check('резерв за пределом ширины номера — ошибка reserve-range', validateReserve(seg, state, { from: 98, to: 120 }).some((i) => i.code === 'reserve-range'));
  check('тот же резерв (по id) сам с собой не пересекается', validateReserve(seg, state, { id: 'r1', from: 10, to: 12 }).length === 0);
  const sum = counterSummary(seg, { used: [1, 2], reserved: [{ id: 'r', from: 3, to: 4, owner: 'Инженер 1' }] }, { gaps: 'fill', reuse: 'never' } as any);
  check('сводка счётчика: занято, в резерве, следующий мимо резерва', sum.used === 2 && sum.reserved === 2 && sum.next === '05', sum);

  const base1: SchemeDef = { ...emptyScheme('equipment', 'База'), separator: '-', segments: [
    { key: 'eq', label: 'Код', kind: 'fixed', literal: 'P', sep: '' } as Segment,
    { key: 'seq', label: 'Номер', kind: 'seq', digits: 2, pad: true, sep: '-' } as Segment,
  ] };
  const derived: SchemeDef = { ...base1, segments: [base1.segments[0], { ...(base1.segments[1] as any), digits: 3 }, { key: 'sfx', label: 'Суффикс', kind: 'fixed', literal: 'A', sep: '' } as Segment] };
  const ov = extractOverlay(base1, derived);
  check('наложение проекта: изменённый сегмент и добавленный', !!(ov as any).patch?.seq && (ov as any).add?.[0]?.segment?.key === 'sfx', ov);
  const base2: SchemeDef = { ...base1, segments: [{ ...(base1.segments[0] as any), literal: 'PP' }, base1.segments[1]] };
  const up = planBaseUpgrade(base1, base2, ov);
  check('обновление базы без пересечения с проектом — без конфликтов, правки проекта сохранены', up.conflicts.length === 0 && (up.def.segments.find((x) => x.key === 'seq') as any).digits === 3 && up.def.segments.some((x) => x.key === 'sfx') && up.changed.includes('eq'), up);
  const base3: SchemeDef = { ...base1, segments: [base1.segments[0], { ...(base1.segments[1] as any), digits: 4 }] };
  const clash = planBaseUpgrade(base1, base3, ov);
  check('сегмент изменён и в базе, и в проекте — конфликт', clash.conflicts.some((c) => c.key === 'seq'), clash.conflicts);
}

group('Ввоз, перенос, пакеты (Гр.57–59, 93–100)');
{
  const headers = ['Позиция', 'Символ', 'WBS', 'Номер', 'Наименование', 'Прочее'];
  const g = guessColumnMapping(headers, v1);
  check('сопоставление колонок: тег, сегменты, наименование', g[0].target.type === 'tag' && (g[1].target as any).key === 'eq' && (g[2].target as any).key === 'wbs' && (g[4].target as any).key === 'name' && g[5].target.type === 'ignore', g.map((x) => x.target));
  const rows = [headers, ['P-21301A', '', '', '', 'Насос подачи', ''], ['P-21301A', '', '', '', 'Дубль', ''], ['ZZ-1', '', '', '', 'Неразобранный', ''], ['', '', '', '', '', ''], ['C-21305', 'P', '213', '', 'Колонна', '']];
  const plan = planImport(rows, g, v1, dicts1, new Map([[tagKeyOf('P-21399'), 'x']]));
  check('Гр.94 дубль в файле', plan.rows[1].action === 'error' && plan.rows[1].dupInFile?.[0] === 2, plan.rows[1]);
  check('Гр.96 неразобранный тег в отчёте', plan.unparsable === 1 && plan.rows[2].action === 'error');
  check('Гр.97 пустые строки пропущены', plan.rows.length === 4);
  check('Гр.95 расхождение колонки и тега — предупреждение', plan.rows[3].problems.some((p) => p.includes('расходится')), plan.rows[3]);
  check('первая строка разобрана на сегменты', plan.rows[0].action === 'create' && plan.rows[0].values.eq === 'P' && plan.rows[0].values.mult === 'A' && plan.rows[0].attrs.name === 'Насос подачи');
  const ex = parseExistingTags(S.mech_equipment, D, ['P-21301A', 'ZZZ', 'C-31001']);
  check('разбор существующих тегов и отчёт о неразобранных', ex.parsed.length === 3 && ex.unparsable.length === 1 && ex.unparsable[0].tag === 'ZZZ');
  const csv = parseCsv('﻿Тег;Название\r\n"P-1";"Насос; главный"\r\nC-2;"с ""кавычками"""\r\n');
  check('Гр.99 csv: разделитель, кавычки, BOM', csv.length === 3 && csv[1][1] === 'Насос; главный' && csv[2][1] === 'с "кавычками"', csv);
  // пакеты
  const pkg = buildPackage({ name: 'PDH2', schemes: [{ code: 'mech', name: 'Мех', objectType: 'equipment', version: '1.0.0', def: S.mech_equipment }, { code: 'valve', name: 'Арм', objectType: 'valve', version: '1.0.0', def: S.valve }], dictionaries: Object.values(D).slice(0, 3) });
  const rd = readPackage(JSON.parse(JSON.stringify(pkg)));
  check('пакет: целостность', rd.checksumOk && rd.pkg.schemes.length === 2);
  const broken = JSON.parse(JSON.stringify(pkg)); broken.schemes[0].version = '9.9.9';
  check('Гр.59 повреждённый отпечаток', !readPackage(broken).checksumOk);
  check('Гр.58 другой формат', (() => { try { readPackage({ format: 'lk.tagging.package/9', schemes: [], dictionaries: [] }); return false; } catch { return true; } })() && (() => { try { readPackage({ x: 1 }); return false; } catch { return true; } })());
  const empty = planTransfer(pkg, null);
  check('перенос в пустой проект: всё добавляется', empty.schemes.every((s) => s.action === 'add') && empty.dictionaries.every((d) => d.action === 'add') && empty.codeMapping.length === 0);
  const target = { schemes: [{ code: 'mech', name: 'Мех', objectType: 'equipment', version: '1.0.0', def: S.mech_equipment }, { code: 'valve', name: 'Арм', objectType: 'valve', version: '1.1.0', def: { ...S.valve, separator: '.' } }], dictionaries: [{ ...D.equipment_mech, items: D.equipment_mech.items.filter((i) => i.code !== 'AG').concat([{ code: 'AGT', name: D.equipment_mech.items.find((i) => i.code === 'AG')!.name }]) }] };
  const tp = planTransfer(pkg, target);
  check('Гр.57 одинаковая схема — «совпадает», расходящаяся — «расходится»', tp.schemes.find((s) => s.code === 'mech')!.action === 'same' && tp.schemes.find((s) => s.code === 'valve')!.action === 'diverge');
  const agm = tp.codeMapping.find((m) => m.from === 'AG');
  check('карта кодов: по названию находит пару', agm?.to === 'AGT' && agm.how === 'name', agm);
  check('карта кодов: без пары — в списке «нет соответствия»', tp.unmapped.length === 0 || tp.unmapped.every((m) => !m.to));
  const lim = remapScheme({ ...S.mech_equipment, segments: S.mech_equipment.segments.map((s) => (s.key === 'eq' ? { ...s, limit: ['AG'] } as Segment : s)) }, [{ dictionary: 'equipment_mech', from: 'AG', to: 'AGT', how: 'name', confidence: 0.8 }]);
  check('карта кодов применяется к ограничениям схемы', (lim.segments[0] as any).limit[0] === 'AGT');
  check('разность схем перечисляет изменённое', tp.schemes.find((s) => s.code === 'valve')!.diff!.changes.some((c) => c.field === 'separator'));
}

console.log(failed ? `\nПРОВАЛ: ${failed} из ${total}` : `\nВсе проверки пройдены (${total})`);
process.exit(failed ? 1 : 0);
