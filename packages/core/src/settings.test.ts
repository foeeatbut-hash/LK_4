import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PROJECT_FOLDER_TEMPLATE, INTERNAL_FOLDER_NAME } from './contracts';
import { checkSubmit } from './limits';
import {
  DEFAULT_PORTAL_SETTINGS,
  calendarFromSettings,
  decideVerificationFor,
  diffSettings,
  freezeSettingsForRequest,
  limitSettingsFrom,
  slaConfigFromSettings,
  validateSettings,
  verificationConfigFromSettings,
  type PortalSettings,
} from './settings';
import { DEFAULT_SLA_CONFIG, plannedDeadlines } from './sla';
import { DEFAULT_VERIFICATION_CONFIG, type PositionFacts } from './verification';
import { EVENT_TYPES } from './events';

const ok = (candidate: unknown): PortalSettings => {
  const r = validateSettings(candidate);
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.errors));
  return r.settings;
};
const bad = (candidate: unknown) => {
  const r = validateSettings(candidate);
  assert.ok(!r.ok);
  return r.ok ? [] : r.errors;
};

test('значения по умолчанию — таблица раздела 5', () => {
  const s = DEFAULT_PORTAL_SETTINGS;
  assert.equal(s.limits.mode, 'designer');
  assert.equal(s.limits.designerActiveRequests, 3);
  assert.equal(s.limits.designerPositionsPerRequest, 10);
  assert.equal(s.limits.organizationPositionsInWork, 30);
  assert.equal(s.verification.mode, 'full');
  assert.equal(s.verification.sampleRate, 0.1);
  assert.equal(s.verification.newClientRequests, 3);
  assert.equal(s.verification.largeUnitAirflowM3h, 20_000);
  assert.equal(s.deadlines.window.startHour, 8);
  assert.equal(s.deadlines.window.endHour, 17);
  assert.equal(s.deadlines.window.utcOffsetMinutes, 180);
  assert.equal(s.deadlines.acceptHours, 4);
  assert.equal(s.deadlines.resultDays, 2);
  assert.equal(s.deadlines.calendar.source, 'ru-production');
  assert.deepEqual(s.files.folderTemplate, DEFAULT_PROJECT_FOLDER_TEMPLATE);
  // Пустой запрос даёт те же значения.
  assert.deepEqual(ok({}), s);
  assert.deepEqual(ok(undefined), s);
});

test('значения по умолчанию согласованы с конфигурациями правил ядра', () => {
  assert.deepEqual(verificationConfigFromSettings(DEFAULT_PORTAL_SETTINGS), DEFAULT_VERIFICATION_CONFIG);
  assert.deepEqual(slaConfigFromSettings(DEFAULT_PORTAL_SETTINGS), DEFAULT_SLA_CONFIG);
});

test('частичное изменение: остальное остаётся по умолчанию', () => {
  const s = ok({ limits: { mode: 'organization', organizationPositionsInWork: 50 }, verification: { sampleRate: 0.25 } });
  assert.equal(s.limits.mode, 'organization');
  assert.equal(s.limits.organizationPositionsInWork, 50);
  assert.equal(s.limits.designerActiveRequests, 3);
  assert.equal(s.verification.sampleRate, 0.25);
  assert.equal(s.verification.mode, 'full');
});

test('неверные значения — ошибки с путём к полю', () => {
  const paths = (c: unknown) => bad(c).map((e) => e.path);
  assert.deepEqual(paths({ limits: { mode: 'team' } }), ['limits.mode']);
  assert.deepEqual(paths({ limits: { designerActiveRequests: 0 } }), ['limits.designerActiveRequests']);
  assert.deepEqual(paths({ limits: { designerPositionsPerRequest: 2.5 } }), ['limits.designerPositionsPerRequest']);
  assert.deepEqual(paths({ limits: { organizationPositionsInWork: '30' } }), ['limits.organizationPositionsInWork']);
  assert.deepEqual(paths({ verification: { mode: 'sometimes' } }), ['verification.mode']);
  assert.deepEqual(paths({ verification: { sampleRate: 1.5 } }), ['verification.sampleRate']);
  assert.deepEqual(paths({ verification: { sampleRate: -0.1 } }), ['verification.sampleRate']);
  assert.deepEqual(paths({ verification: { alwaysCheck: ['smoke'] } }), ['verification.alwaysCheck']);
  assert.deepEqual(paths({ verification: { largeUnitAirflowM3h: 0 } }), ['verification.largeUnitAirflowM3h']);
  assert.deepEqual(paths({ verification: { newClientRequests: -1 } }), ['verification.newClientRequests']);
  assert.deepEqual(paths({ deadlines: { window: { startHour: 17, endHour: 8 } } }), ['deadlines.window.endHour']);
  assert.deepEqual(paths({ deadlines: { acceptHours: 0 } }), ['deadlines.acceptHours']);
  assert.deepEqual(paths({ deadlines: { resultDays: 0 } }), ['deadlines.resultDays']);
  assert.deepEqual(paths({ deadlines: { calendar: { holidays: ['2026-02-30'] } } }), ['deadlines.calendar.holidays']);
  assert.deepEqual(paths({ files: { folderTemplate: [] } }), ['files.folderTemplate']);
  assert.deepEqual(paths({ limits: 5 }), ['limits']);
  assert.deepEqual(paths(7), ['']);
  // Все ошибки сразу, а не по одной.
  assert.equal(bad({ limits: { mode: 'x' }, verification: { sampleRate: 9 } }).length, 2);
});

test('границы допустимого проходят', () => {
  const s = ok({
    limits: { designerActiveRequests: 1, designerPositionsPerRequest: 500, organizationPositionsInWork: 10_000 },
    verification: { sampleRate: 1, newClientRequests: 0, largeUnitAirflowM3h: 1_000_000 },
    deadlines: { window: { startHour: 0, endHour: 24 }, acceptHours: 80, resultDays: 30 },
  });
  assert.equal(s.verification.sampleRate, 1);
  assert.equal(s.deadlines.window.endHour, 24);
  assert.equal(ok({ verification: { sampleRate: 0 } }).verification.sampleRate, 0);
});

test('список «проверять всегда»: порядок и повторы нормализуются', () => {
  const s = ok({ verification: { alwaysCheck: ['custom', 'custom', 'autoWarn'] } });
  assert.deepEqual(s.verification.alwaysCheck, ['custom', 'autoWarn']);
  assert.deepEqual(ok({ verification: { alwaysCheck: [] } }).verification.alwaysCheck, []);
});

test('календарь: даты сортируются, повторы уходят', () => {
  const s = ok({ deadlines: { calendar: { holidays: ['2026-12-31', '2026-12-03', '2026-12-03'], workdays: ['2026-12-05'] } } });
  assert.deepEqual(s.deadlines.calendar.holidays, ['2026-12-03', '2026-12-31']);
  assert.deepEqual(calendarFromSettings(s), { holidays: ['2026-12-03', '2026-12-31'], workdays: ['2026-12-05'] });
});

test('шаблон папки: внутренняя папка обязательна и скрыта по имени', () => {
  const errs = bad({ files: { folderTemplate: [{ name: 'Расчёты' }] } });
  assert.match(errs[0]!.message, /внутренняя папка/);
  assert.equal(bad({ files: { folderTemplate: [{ name: 'А/Б' }, { name: INTERNAL_FOLDER_NAME }] } })[0]!.path, 'files.folderTemplate[0]');
  assert.match(bad({ files: { folderTemplate: [{ name: 'Расчёты' }, { name: ' расчёты ' }, { name: INTERNAL_FOLDER_NAME }] } })[0]!.message, /повторяется/);
  // Флаг забыли — внутренняя папка всё равно помечается по имени.
  const s = ok({ files: { folderTemplate: [{ name: 'Расчёты' }, { name: 'ВЕЗА  (Внутреннее)' }] } });
  assert.deepEqual(s.files.folderTemplate[1], { name: 'ВЕЗА  (Внутреннее)', internal: true });
});

test('diffSettings: только изменённые листья, массивы целиком', () => {
  const before = DEFAULT_PORTAL_SETTINGS;
  assert.deepEqual(diffSettings(before, before), []);
  const after = ok({
    limits: { mode: 'organization', organizationPositionsInWork: 40 },
    verification: { mode: 'risk', alwaysCheck: ['custom'] },
    deadlines: { calendar: { holidays: ['2026-12-03'] } },
  });
  const d = diffSettings(before, after);
  assert.deepEqual(d.map((c) => c.path), [
    'limits.mode',
    'limits.organizationPositionsInWork',
    'verification.mode',
    'verification.alwaysCheck',
    'deadlines.calendar.holidays',
  ]);
  assert.deepEqual(d[0], { path: 'limits.mode', before: 'designer', after: 'organization' });
  assert.deepEqual(d[3]!.after, ['custom']);
  assert.deepEqual(d[3]!.before, [...DEFAULT_PORTAL_SETTINGS.verification.alwaysCheck]);
  // Обратная разница — зеркальная.
  assert.deepEqual(diffSettings(after, before).map((c) => c.path), d.map((c) => c.path));
});

test('событие settings.changed есть в списке типов', () => {
  assert.ok((EVENT_TYPES as readonly string[]).includes('settings.changed'));
});

test('снимок для заявки: копия, заморожена, правка настроек её не трогает', () => {
  const live = structuredClone(DEFAULT_PORTAL_SETTINGS);
  const frozen = freezeSettingsForRequest(live);
  assert.equal(frozen.version, 1);
  assert.deepEqual(frozen.settings, live);
  assert.notEqual(frozen.settings, live);
  live.limits.designerActiveRequests = 7;
  live.verification.alwaysCheck.push('custom');
  assert.equal(frozen.settings.limits.designerActiveRequests, 3);
  assert.equal(Object.isFrozen(frozen.settings), true);
  assert.equal(Object.isFrozen(frozen.settings.verification.alwaysCheck), true);
  assert.throws(() => {
    (frozen.settings.limits as { mode: string }).mode = 'organization';
  }, TypeError);
  // Отпечаток: одинаковые настройки — одинаковый, разные — разный.
  assert.equal(freezeSettingsForRequest(DEFAULT_PORTAL_SETTINGS).fingerprint, frozen.fingerprint);
  assert.notEqual(freezeSettingsForRequest(live).fingerprint, frozen.fingerprint);
});

test('лимиты и проверка заявки берутся из снимка, а не из текущих настроек', () => {
  const sent = freezeSettingsForRequest(ok({ limits: { designerActiveRequests: 5 }, verification: { mode: 'risk', sampleRate: 0 } }));
  // Потом администратор ужесточил — снимок прежний.
  const stricter = ok({ limits: { designerActiveRequests: 1 }, verification: { mode: 'full' } });
  const u = { designerActiveRequests: 3, positionsInRequest: 1, organizationPositionsInWork: 0 };
  assert.equal(checkSubmit(limitSettingsFrom(sent), u).allowed, true);
  assert.equal(checkSubmit(limitSettingsFrom(stricter), u).allowed, false);

  const pos: PositionFacts = { id: 'p1', traits: {}, autoStatus: 'auto_ok' };
  const client = { requestOrdinal: 10 };
  assert.equal(decideVerificationFor(sent, pos, client).decision, 'auto');
  assert.equal(decideVerificationFor(stricter, pos, client).decision, 'engineer');
});

test('порог крупной установки — из настроек', () => {
  const pos: PositionFacts = { id: 'p1', traits: {}, autoStatus: 'auto_ok', airflowM3h: 25_000 };
  const client = { requestOrdinal: 10 };
  const risk = (large: number) => freezeSettingsForRequest(ok({ verification: { mode: 'risk', sampleRate: 0, largeUnitAirflowM3h: large } }));
  assert.equal(decideVerificationFor(risk(20_000), pos, client).reasons[0]?.code, 'always_large_unit');
  assert.equal(decideVerificationFor(risk(30_000), pos, client).decision, 'auto');
  // Запрещённое автоматике настройкой не отключается.
  const smoke: PositionFacts = { id: 'p2', traits: { smoke: true }, autoStatus: 'auto_ok' };
  assert.equal(decideVerificationFor(risk(30_000), smoke, client).decision, 'engineer');
  assert.equal(decideVerificationFor(ok({ verification: { mode: 'risk', alwaysCheck: [] } }), { ...pos, airflowM3h: 99_000 }, client).decision, 'auto');
});

test('сроки заявки считаются по снимку настроек', () => {
  const s = freezeSettingsForRequest(ok({ deadlines: { acceptHours: 2, window: { startHour: 9, endHour: 18 } } }));
  const cfg = slaConfigFromSettings(s);
  assert.deepEqual(
    [cfg.dayStartHour, cfg.dayEndHour, cfg.acceptHours, cfg.resultDays, cfg.utcOffsetMinutes],
    [9, 18, 2, 2, 180],
  );
  const at = Date.parse('2026-11-30T09:00:00+03:00');
  const d = plannedDeadlines(at, calendarFromSettings(s), cfg);
  assert.equal(d.accept, Date.parse('2026-11-30T11:00:00+03:00'));
});
