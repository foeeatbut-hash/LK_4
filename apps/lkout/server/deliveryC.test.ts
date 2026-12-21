import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RepLinkStore, hashRepLinkToken } from './repLinks';
import { SlaWatcher } from './sla/watch';
import { DEFAULT_PORTAL_SETTINGS } from '@veza/core';

test('RepLinkStore (п. 8): хранит только SHA-256 хеш и префикс, токен отдаётся один раз при создании', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replinks-hash-'));
  const store = new RepLinkStore(dir);
  const created = store.createLink({ staffId: 'st-1', staffName: 'Иван', region: 'Москва', expiresInDays: 90 });
  assert.ok(created.token && created.token.length >= 20, 'при создании возвращается токен');
  assert.equal(created.tokenPrefix, created.token.slice(0, 6));

  // Проверяем файл на диске — открытого токена там быть не должно!
  const rawOnDisk = fs.readFileSync(path.join(dir, 'rep-links.json'), 'utf8');
  assert.equal(rawOnDisk.includes(created.token), false, 'открытый токен не сохраняется в rep-links.json');
  assert.equal(rawOnDisk.includes(hashRepLinkToken(created.token)), true, 'на диске лежит SHA-256 хеш токена');

  // GET / listLinks не отдаёт ни token, ни tokenHash
  const listed = store.listLinks();
  assert.equal(listed.length, 1);
  assert.equal('token' in listed[0]!, false);
  assert.equal('tokenHash' in listed[0]!, false);
  assert.equal(listed[0]!.tokenPrefix, created.token.slice(0, 6));

  // Проверка токена после перезагрузки стора
  const reloaded = new RepLinkStore(dir);
  const active = reloaded.findActiveByToken(created.token);
  assert.ok(active && active.id === created.id);
  assert.equal(reloaded.findActiveByToken('wrong-token'), null);

  // Отзыв по id
  const revoked = reloaded.revokeLink(created.id);
  assert.ok(revoked?.revokedAt);
  assert.equal(reloaded.findActiveByToken(created.token), null);
});

test('SlaWatcher (#28): сохраняет calendarNotifiedYears в sla-state.json и не шлёт повторно после перезапуска', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-state-'));
  const stateFile = path.join(dir, 'sla-state.json');
  const dec2 = Date.UTC(2035, 11, 1, 10, 0, 0);
  const settingsNo2036 = structuredClone(DEFAULT_PORTAL_SETTINGS);
  // Убеждаемся, что для 2036 года календарь пустой
  if (settingsNo2036.deadlines && 'calendar' in settingsNo2036.deadlines) {
    (settingsNo2036.deadlines as unknown as { calendar: { holidays: string[]; workdays: string[] } }).calendar = {
      holidays: ['2035-01-01'],
      workdays: [],
    };
  }
  const fired1: string[] = [];
  const w1 = new SlaWatcher({
    stateFilePath: stateFile,
    getRequests: () => [],
    getSettings: () => settingsNo2036,
    onEvent: (ev) => { fired1.push(ev.type); },
    now: () => dec2,
  });
  await w1.tick(dec2);
  assert.ok(fired1.length >= 1, 'expected calendar_missing event, got: ' + JSON.stringify(fired1));
  assert.equal(fs.existsSync(stateFile), true);

  const fired2: string[] = [];
  const w2 = new SlaWatcher({
    stateFilePath: stateFile,
    getRequests: () => [],
    getSettings: () => settingsNo2036,
    onEvent: (ev) => { fired2.push(ev.type); },
    now: () => dec2 + 60_000,
  });
  await w2.tick(dec2 + 60_000);
  assert.equal(fired2.length, 0, 'после перезапуска повторное письмо не уходит');
});
