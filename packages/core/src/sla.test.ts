import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_CALENDAR,
  addWorkingMs,
  evaluateSla,
  plannedDeadlines,
  slaBand,
  toZone,
  workingMsBetween,
  type StatusEntry,
  type WorkCalendar,
} from './sla';

const H = 3_600_000;
// Время в Москве: так тесты читаются как в задаче. 30.11.2026 — понедельник.
const msk = (s: string) => Date.parse(`${s.replace(' ', 'T')}:00+03:00`);
const cal: WorkCalendar = { holidays: ['2026-12-03'], workdays: ['2026-12-05'] };

test('границы дня: через конец окна срок переходит на утро', () => {
  // пт 16:30 + 4 ч = 30 мин в пятницу и 3,5 ч в понедельник
  assert.equal(addWorkingMs(msk('2026-11-27 16:30'), 4 * H, cal), msk('2026-11-30 11:30'));
  // до начала окна — считаем с 8:00
  assert.equal(addWorkingMs(msk('2026-11-30 06:00'), 4 * H, cal), msk('2026-11-30 12:00'));
  // ровно 17:00 — окно закрыто
  assert.equal(addWorkingMs(msk('2026-11-26 17:00'), 4 * H, cal), msk('2026-11-27 12:00'));
  // срок, выпавший ровно на 17:00, остаётся сегодня
  assert.equal(addWorkingMs(msk('2026-11-30 13:00'), 4 * H, cal), msk('2026-11-30 17:00'));
});

test('выходные, праздник и перенесённый рабочий день', () => {
  assert.equal(addWorkingMs(msk('2026-11-28 10:00'), 4 * H, cal), msk('2026-11-30 12:00'));
  // чт 03.12 — праздник
  assert.equal(addWorkingMs(msk('2026-12-02 16:00'), 4 * H, cal), msk('2026-12-04 11:00'));
  // сб 05.12 — рабочая
  assert.equal(addWorkingMs(msk('2026-12-04 16:00'), 4 * H, cal), msk('2026-12-05 11:00'));
  assert.equal(workingMsBetween(msk('2026-12-05 00:00'), msk('2026-12-06 00:00'), cal), 9 * H);
  assert.equal(workingMsBetween(msk('2026-12-06 00:00'), msk('2026-12-07 00:00'), cal), 0);
});

test('календарь без рабочих дней не зацикливает расчёт', () => {
  const dead: WorkCalendar = { holidays: [], workdays: [] };
  const everyDayOff = { ...dead };
  // Выходные обычные, но будни все — праздники: перечислим 1000 дней.
  const days: string[] = [];
  for (let i = 0; i < 1000; i++) days.push(new Date(Date.UTC(2026, 10, 1) + i * 86_400_000).toISOString().slice(0, 10));
  everyDayOff.holidays = days;
  assert.throws(() => addWorkingMs(msk('2026-11-30 10:00'), H, everyDayOff), RangeError);
});

test('два рабочих дня = 18 рабочих часов', () => {
  assert.equal(addWorkingMs(msk('2026-11-30 10:00'), 18 * H, EMPTY_CALENDAR), msk('2026-12-02 10:00'));
  const p = plannedDeadlines(msk('2026-11-27 16:30'), EMPTY_CALENDAR);
  assert.equal(p.accept, msk('2026-11-30 11:30'));
  assert.equal(p.result, msk('2026-12-02 11:30'));
});

test('полоса срока: границы 60 % и 100 %', () => {
  assert.equal(slaBand(0), 'green');
  assert.equal(slaBand(0.6), 'green');
  assert.equal(slaBand(0.61), 'yellow');
  assert.equal(slaBand(1), 'yellow');
  assert.equal(slaBand(1.01), 'red');
  const h: StatusEntry[] = [{ at: msk('2026-11-30 08:00'), status: 'submitted' }];
  const at = (t: string) => evaluateSla(h, msk(`2026-11-30 ${t}`), cal).accept;
  assert.equal(at('10:24').band, 'green');
  assert.equal(at('10:25').band, 'yellow');
  assert.equal(at('12:00').band, 'yellow');
  assert.equal(at('12:01').band, 'red');
  assert.equal(at('10:00').deadline, msk('2026-11-30 12:00'));
});

test('этап 1 закрыт приёмом; этап 2 стартует с приёма', () => {
  const inTime: StatusEntry[] = [
    { at: msk('2026-11-30 08:00'), status: 'submitted' },
    { at: msk('2026-11-30 11:00'), status: 'accepted' },
  ];
  const r = evaluateSla(inTime, msk('2026-11-30 12:00'), cal);
  assert.equal(r.accept.state, 'done');
  assert.equal(r.accept.metInTime, true);
  assert.equal(r.result.state, 'running');
  assert.equal(r.result.spentMs, H);
  const late: StatusEntry[] = [
    { at: msk('2026-11-30 08:00'), status: 'submitted' },
    { at: msk('2026-12-01 09:00'), status: 'accepted' },
  ];
  assert.equal(evaluateSla(late, msk('2026-12-01 10:00'), cal).accept.metInTime, false);
});

test('пока ждём подтверждения доступа, часы не идут', () => {
  const h: StatusEntry[] = [
    { at: msk('2026-11-30 08:00'), status: 'draft' },
    { at: msk('2026-11-30 09:00'), status: 'pending_confirmation' },
    { at: msk('2026-11-30 15:00'), status: 'submitted' },
  ];
  const r = evaluateSla(h, msk('2026-11-30 16:00'), cal);
  assert.equal(r.accept.spentMs, H);
  assert.equal(evaluateSla(h.slice(0, 2), msk('2026-11-30 16:00'), cal).accept.state, 'not_started');
});

test('пауза на waiting_designer через ночь', () => {
  const h: StatusEntry[] = [
    { at: msk('2026-11-30 09:00'), status: 'submitted' },
    { at: msk('2026-11-30 10:00'), status: 'accepted' },
    { at: msk('2026-11-30 15:00'), status: 'waiting_designer' },
  ];
  const mon = evaluateSla(h, msk('2026-11-30 16:00'), EMPTY_CALENDAR).result;
  const tue = evaluateSla(h, msk('2026-12-01 12:00'), EMPTY_CALENDAR).result;
  assert.equal(tue.state, 'paused');
  assert.equal(tue.spentMs, 5 * H);
  assert.equal(tue.spentMs, mon.spentMs, 'за ночь и день паузы часы не сдвинулись');
  assert.equal(tue.deadline, null);

  // Проектировщик ответил в среду в 10:00: осталось 13 ч → среда 10→17 (7 ч) + четверг 6 ч = чт 14:00.
  const resumed = [...h, { at: msk('2026-12-02 10:00'), status: 'accepted' as const }];
  const r = evaluateSla(resumed, msk('2026-12-02 10:00'), EMPTY_CALENDAR).result;
  assert.equal(r.state, 'running');
  assert.equal(r.spentMs, 5 * H);
  assert.equal(r.deadline, msk('2026-12-03 14:00'));
  // без паузы срок был бы раньше: старт пн 10:00 + 18 ч = ср 10:00
  assert.equal(addWorkingMs(msk('2026-11-30 10:00'), 18 * H, EMPTY_CALENDAR), msk('2026-12-02 10:00'));
});

test('закрытая заявка — этап остановлен', () => {
  const h: StatusEntry[] = [
    { at: msk('2026-11-30 09:00'), status: 'submitted' },
    { at: msk('2026-11-30 10:00'), status: 'closed' },
  ];
  assert.equal(evaluateSla(h, msk('2026-11-30 12:00'), cal).accept.state, 'stopped');
});

test('пояс проектировщика: Новосибирск, Хабаровск (Asia/Vladivostok), Москва', () => {
  const t = msk('2026-11-30 11:30');
  const nsk = toZone(t, 'Asia/Novosibirsk');
  assert.deepEqual([nsk.date, nsk.time, nsk.offsetMinutes, nsk.diffFromMoscowHours], ['2026-11-30', '15:30', 420, 4]);
  const khv = toZone(t, 'Asia/Vladivostok');
  assert.deepEqual([khv.date, khv.time, khv.offsetMinutes, khv.diffFromMoscowHours], ['2026-11-30', '18:30', 600, 7]);
  assert.equal(toZone(t, 'Europe/Moscow').time, '11:30');
  // сутки в поясе сменились раньше, чем в Москве
  const late = toZone(msk('2026-11-30 22:00'), 'Asia/Vladivostok');
  assert.deepEqual([late.date, late.time], ['2026-12-01', '05:00']);
  assert.equal(toZone(t, 'Europe/Kaliningrad').diffFromMoscowHours, -1);
});

test('просроченный этап: срок — момент исчерпания бюджета (в прошлом), а не следующее окно', () => {
  // Принята во вторник 01.12 в 09:00; бюджет результата — 2 рабочих дня (18 ч), календарь пустой.
  const hist: StatusEntry[] = [
    { at: msk('2026-12-01 08:30'), status: 'submitted' },
    { at: msk('2026-12-01 09:00'), status: 'accepted' },
  ];
  const now = msk('2026-12-03 23:00');
  const r = evaluateSla(hist, now, { holidays: [], workdays: [] }).result;
  assert.equal(r.state, 'running');
  assert.equal(r.band, 'red');
  assert.ok(r.deadline !== null && r.deadline < now, 'срок просроченного этапа в прошлом');
  // 01.12: 9:00–17:00 = 8 ч, 02.12: 9 ч, всего 17 ч; остаётся 1 ч — 03.12 с 8:00 до 9:00
  assert.equal(r.deadline, msk('2026-12-03 09:00'));
});
