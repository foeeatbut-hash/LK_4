import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PORTAL_SETTINGS,
  freezeSettingsForRequest,
  type PortalSettings,
  type StatusEntry,
} from '@veza/core';
import { hasCalendarForYear, importWorkCalendar } from './sla/calendar';
import {
  SlaWatcher,
  buildDesignerSlaView,
  buildStaffSlaView,
  createEmptySlaAlerts,
  type SlaWatchEvent,
  type WatchedRequest,
} from './sla/watch';

const msk = (s: string): number => Date.parse(`${s.replace(' ', 'T')}:00+03:00`);

function cloneSettings(): PortalSettings {
  return JSON.parse(JSON.stringify(DEFAULT_PORTAL_SETTINGS)) as PortalSettings;
}

test('R07: 60% без предупреждения, 61% -> 1 sla.warning, 101% -> 1 sla.overdue, повторный обход молчит', async () => {
  const settings = cloneSettings();
  const snapshot = freezeSettingsForRequest(settings);
  const events: SlaWatchEvent[] = [];

  // Этап 1: 4 рабочих часа = 240 мин от пн 08:00 МСК.
  const req: WatchedRequest = {
    requestId: 'req_sla_1',
    projectId: 'prj_sla_1',
    status: 'submitted',
    history: [{ at: msk('2026-11-30 08:00'), status: 'submitted' }],
    settingsSnapshot: snapshot,
    assignedEngineerId: 'eng_7',
    slaAlerts: createEmptySlaAlerts(),
  };

  let clockMs = msk('2026-11-30 10:24'); // ровно 60%
  const watcher = new SlaWatcher({
    getRequests: () => [req],
    getSettings: () => settings,
    now: () => clockMs,
    onEvent: (ev) => { events.push(ev); },
    onAlertsUpdated: (_id, next) => { req.slaAlerts = next; },
  });

  // 60 % -> тишина
  await watcher.tick();
  assert.equal(events.length, 0);

  // 61,25 % -> одно sla.warning (veza_only)
  clockMs = msk('2026-11-30 10:27');
  await watcher.tick();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'sla.warning');
  assert.equal(events[0].visibility, 'veza_only');

  // Повторный обход на 75% ничего не шлёт
  clockMs = msk('2026-11-30 11:00');
  await watcher.tick();
  assert.equal(events.length, 1);

  // 101,25 % -> одно sla.overdue
  clockMs = msk('2026-11-30 12:03');
  await watcher.tick();
  assert.equal(events.length, 2);
  assert.equal(events[1].type, 'sla.overdue');

  // Повторный обход после просрочки молчит
  clockMs = msk('2026-11-30 12:30');
  await watcher.tick();
  assert.equal(events.length, 2);
});

test('R07: пауза waiting_designer через ночь и выходные не съедает срок; Новосибирск видит свой пояс; 1 декабря sla.calendar_missing', async () => {
  const settings = cloneSettings();
  // Пятница 14:00 принята -> 15:00 вопрос проектировщику -> понедельник 10:00 ответ
  const history: StatusEntry[] = [
    { at: msk('2026-12-04 12:00'), status: 'submitted' },
    { at: msk('2026-12-04 14:00'), status: 'accepted' },
    { at: msk('2026-12-04 15:00'), status: 'waiting_designer' },
  ];

  const pausedView = buildDesignerSlaView(history, msk('2026-12-05 12:00'), settings, 'Asia/Novosibirsk');
  assert.equal(pausedView.deadline, null);
  assert.equal(pausedView.text, 'срок на паузе: ждём ваш ответ');
  assert.equal('band' in pausedView, false);
  assert.equal('ratio' in pausedView, false);

  const resumed: StatusEntry[] = [...history, { at: msk('2026-12-07 10:00'), status: 'accepted' }];
  const staffSla = buildStaffSlaView(resumed, msk('2026-12-07 10:00'), settings);
  assert.equal(staffSla.stage, 'result');
  assert.equal(staffSla.state, 'running');
  // Потрачен только 1 час из 18 рабочих часов (2 дня * 9 ч)
  assert.ok(staffSla.ratio < 0.1, `Ожидалась малая доля срока после паузы, получено ${staffSla.ratio}`);

  // Проектировщик в Новосибирске (+07:00) видит дедлайн на +4 часа позже Москвы (+03:00)
  const mskView = buildDesignerSlaView(resumed, msk('2026-12-07 10:00'), settings, 'Europe/Moscow');
  const nskView = buildDesignerSlaView(resumed, msk('2026-12-07 10:00'), settings, 'Asia/Novosibirsk');
  assert.ok(mskView.deadline && nskView.deadline);
  assert.notEqual(mskView.deadline.time, nskView.deadline.time);
  assert.match(nskView.text ?? '', /^ответим до /);

  // Импорт календаря и событие 1 декабря при отсутствии следующего года
  const imported = importWorkCalendar('01.01.2026\n+ 2026-05-02\n');
  assert.equal(hasCalendarForYear(imported.calendar, 2026), true);
  assert.equal(hasCalendarForYear(imported.calendar, 2027), false);

  const calEvents: SlaWatchEvent[] = [];
  const calWatcher = new SlaWatcher({
    getRequests: () => [],
    getSettings: () => settings,
    now: () => msk('2026-12-01 09:00'),
    onEvent: (ev) => { calEvents.push(ev); },
  });
  await calWatcher.tick();
  assert.equal(calEvents.length, 1);
  assert.equal(calEvents[0].type, 'sla.calendar_missing');
  // Повторно в тот же день не шлётся
  await calWatcher.tick();
  assert.equal(calEvents.length, 1);
});
