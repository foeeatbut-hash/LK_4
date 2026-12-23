import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDevice } from './device';
import { pluralRu, shortProjectName } from './timeFormat';
import { buildDefaultProjectSettings } from './projectData';

test('pluralRu склоняет по числу', () => {
  const f = (n: number) => pluralRu(n, 'проект', 'проекта', 'проектов');
  assert.deepEqual([0, 1, 2, 5, 11, 12, 14, 21, 22, 25, 101, 111].map(f), [
    'проектов', 'проект', 'проекта', 'проектов', 'проектов', 'проектов', 'проектов',
    'проект', 'проекта', 'проектов', 'проект', 'проектов',
  ]);
});

test('describeDevice называет браузер и систему', () => {
  assert.equal(
    describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'),
    'Chrome · Windows',
  );
  assert.equal(
    describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1'),
    'Safari · iOS',
  );
  assert.equal(describeDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/120 YaBrowser/24.1 Safari/537.36'), 'Яндекс Браузер · Windows');
  assert.equal(describeDevice(''), 'Браузер');
});

test('вехи нового проекта считаются от срока выдачи, а не заданы датой из прошлого', () => {
  const s = buildDefaultProjectSettings({ city: 'Москва', deadline: '2099-06-30' });
  assert.equal(s.milestones[0].date, '2099-06-30');
  assert.equal(s.milestones[1].date, '2099-06-15');
});

test('shortProjectName режет по границе слова', () => {
  assert.equal(shortProjectName('Бизнес-центр «Север», корп. 2'), 'Бизнес-центр «Север», корп.');
  assert.equal(shortProjectName('ЖК Северный'), 'ЖК Северный');
  assert.equal(shortProjectName('Складской комплекс «Восток» очень длинное название', 28), 'Складской комплекс «Восток»');
  assert.equal(shortProjectName('Производственно-складской комплекс «Северный парк», корпус 1'), '«Северный парк»');
  assert.equal(shortProjectName('Абракадабраабракадабраабракадабра', 10), 'Абракадабр');
});
