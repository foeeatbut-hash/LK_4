import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDefaultProjectSettings } from './projectData';
import { SP131_CITIES } from '../data/sp131Climate';
import { parseProjectImportJson } from './projectJsonImport';
import { getActiveTyping } from '../api/chat';

test('неизвестный город ≠ Москва: buildDefaultProjectSettings не подставляет климат Москвы', () => {
  const moscow = SP131_CITIES[0]!;
  const s = buildDefaultProjectSettings({ city: 'Вымышленный Город-X' });
  assert.equal(s.climate.source, 'не задан');
  assert.notEqual(s.climate.winterC, moscow.winterC);
  assert.equal(s.climate.winterC, 0);

  const manual = buildDefaultProjectSettings({ city: 'Вымышленный Город-X', winterOverrideC: -37 });
  assert.equal(manual.climate.source, 'вручную');
  assert.equal(manual.climate.winterC, -37);
});

test('импорт JSON сохраняет произвольный город без подстановки Москвы', () => {
  const res = parseProjectImportJson(
    JSON.stringify({ project: { name: 'Цех №7', city: 'Неизвестный Город' }, rooms: [], systems: [] }),
    'test.json',
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    const parsedCity = (res as any).city ?? (res as any).data?.city ?? (res as any).project?.city;
    assert.equal(parsedCity, 'Неизвестный Город');
    const warns: string[] = (res as any).warnings ?? (res as any).data?.warnings ?? [];
    assert.ok(warns.some((w: string) => w.includes('вручную')));
  }
});

test('getActiveTyping возвращает пустой список для несуществующей темы', () => {
  assert.deepEqual(getActiveTyping('no-such-thread'), []);
});
