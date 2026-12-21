/** Схема ревизий и срок ответа — чистые правила выпуска и возвратов (docs/docflow-program.md, 7.1, 7.3). */
import assert from 'node:assert/strict';
import { nextRevision } from '../server/routes/vdr.js';
import { addCalendarDays, endOfDay, expectedRevision, kindOfRevision, normalizeRevisionRules, revisionProblem, responseDeadline, toLatinRevision, validDay } from '../shared/docflow/revisions.js';

let passed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  passed++;
};
const rules = normalizeRevisionRules({});
check('после A идёт B, после Z букв нет, после буквы — первая цифра', expectedRevision(rules, 'A', 'letter') === 'B' && expectedRevision(rules, 'Z', 'letter') === null && expectedRevision(rules, 'C', 'digit') === '0');
check('после цифры буквенная невозможна, цифры идут подряд', expectedRevision(rules, '1', 'letter') === null && expectedRevision(rules, '1', 'digit') === '2');
check('первый выпуск принимает любую ревизию своего вида', expectedRevision(rules, null, 'letter') === '' && revisionProblem(rules, null, 'C', 'letter') === null);
check('пропуск ревизии отвергается', /следующей должна быть B/.test(revisionProblem(rules, 'A', 'C', 'letter') || ''));
check('свои правила схемы: пропуск буквы I', expectedRevision(normalizeRevisionRules({ letters: 'ABCDEFGHJK', firstDigit: 1 }), 'H', 'letter') === 'J' && expectedRevision(normalizeRevisionRules({ letters: 'ABC', firstDigit: 1 }), 'C', 'digit') === '1');
check('по умолчанию латиница без I и O: после H идёт J, после N — P', rules.letters === 'ABCDEFGHJKLMNPQRSTUVWXYZ' && expectedRevision(rules, 'H', 'letter') === 'J' && expectedRevision(rules, 'N', 'letter') === 'P');
check('проект со старым алфавитом по умолчанию получает новый', normalizeRevisionRules({ letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' }).letters === 'ABCDEFGHJKLMNPQRSTUVWXYZ');
check('уже выпущенная I: следующей идёт J', expectedRevision(rules, 'I', 'letter') === 'J' && expectedRevision(rules, 'O', 'letter') === 'P');
check('русская «А» — это латинская A', toLatinRevision(' а ') === 'A' && kindOfRevision('В') === 'letter' && revisionProblem(rules, 'А', 'В', 'letter') === null);
check('прочая кириллица в ревизии отвергается', /латиницей/.test(revisionProblem(rules, null, 'Б', 'letter') || '') && kindOfRevision('Б') === null);
check('I и O не попадают и в свою схему проекта', normalizeRevisionRules({ letters: 'ABCDEFGHIJKLMNOP' }).letters === 'ABCDEFGHJKLMNP');
check('кириллица в схеме проекта отбрасывается', normalizeRevisionRules({ letters: 'АБВГ' }).letters === 'AB');
check('несуществующая дата отвергается', !validDay('2026-02-31') && validDay('2026-02-28') && !validDay('26-1-1'));
check('календарные дни через переход на зимнее время не плывут', addCalendarDays('2026-10-24', 3) === '2026-10-27' && addCalendarDays('2026-12-30', 3) === '2027-01-02');
check('срок кончается в последнюю секунду дня часового пояса пользователя',
  endOfDay('2026-11-10', 'Europe/Moscow').toISOString() === '2026-11-10T20:59:59.000Z' && endOfDay('2026-11-10', 'America/New_York').toISOString() === '2026-11-11T04:59:59.000Z'
  && responseDeadline('2026-11-05', 10, 'Asia/Novosibirsk').toISOString() === '2026-11-15T16:59:59.000Z');
// X1: «Новая ревизия ВДР» (ревизия самого реестра) — тоже без I и O
check('ревизия ВДР: после H — J, после N — P, после I — J, после Z — 0, цифры подряд',
  nextRevision('H') === 'J' && nextRevision('N') === 'P' && nextRevision('I') === 'J' && nextRevision('A') === 'B' && nextRevision('Z') === '0' && nextRevision('2') === '3' && nextRevision('C', true) === '0',
  ['H', 'N', 'I', 'A', 'Z', '2'].map((r) => nextRevision(r)));
console.log(`docflow-revisions: ${passed} проверок прошли`);
