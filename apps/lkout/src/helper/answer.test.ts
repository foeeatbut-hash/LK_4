import assert from 'node:assert/strict';
import test from 'node:test';
import type { HvacProject, SelectionRequest } from '../types/hvac';
import { answerHelper, searchArticles, type HelperData } from './answer';

const project = { id: 'p1', name: 'ЖК Северный', city: 'Томск', stage: 'Стадия П' } as HvacProject;
const req = (id: string, code: string, coreStatus: string, projectId = 'p1') =>
  ({ id, code, title: `Установки ${id}`, projectId, status: 'draft', coreStatus, items: [{}] }) as unknown as SelectionRequest;
const data: HelperData = {
  project,
  projects: [project],
  requests: [req('a', 'ЗВ-2026-0418', 'waiting_designer'), req('b', 'ЗВ-2026-0419', 'accepted'), req('c', 'ЗВ-2026-0500', 'draft', 'p2')],
  files: [],
};

test('вопрос «как» отвечает статьёй и называет источник', () => {
  for (const [q, id] of [
    ['как отправить заявку', 'requests'],
    ['как создать проект', 'projects'],
    ['как сменить пароль', 'profile'],
    ['как загрузить новую ревизию файла', 'files'],
    ['как пригласить коллегу', 'invites'],
    ['расчёт устарел, что делать', 'calculations'],
    ['где взять климат по СП 131', 'climate'],
    ['как написать в поддержку', 'messages'],
  ]) {
    const a = answerHelper(q, data);
    assert.equal(a.articleId, id, q);
    assert.match(a.source ?? '', /^Справочник/);
  }
});

test('данные считаются по выбранному проекту', () => {
  const a = answerHelper('сколько у меня заявок', data);
  assert.match(a.text, /: 2\./);
  assert.ok(!a.text.includes('0500'));
  assert.match(answerHelper('сколько заявок', { ...data, project: null }).text, /: 3\./);
});

test('заявка находится по коду и по номеру, чужой номер не выдумывается', () => {
  assert.equal(answerHelper('что с ЗВ-2026-0418', data).requestId, 'a');
  assert.equal(answerHelper('статус заявки 419', data).requestId, 'b');
  assert.match(answerHelper('статус заявки 777', data).text, /нет/);
});

test('ход за проектировщиком', () => {
  const a = answerHelper('какие заявки ждут меня', data);
  assert.match(a.text, /: 1\./);
  assert.match(a.text, /0418/);
});

test('на незнакомый вопрос ответа нет и источника нет', () => {
  for (const q of ['какая погода в Париже', 'сравни шум двух вентустановок по ГОСТ 31353', '???']) {
    const a = answerHelper(q, data);
    assert.equal(a.source, undefined, q);
    assert.match(a.text, /Ответа на это/);
  }
});

test('поиск статей', () => {
  assert.equal(searchArticles('ревизии')[0].id, 'files');
  assert.ok(searchArticles('').length > 8);
  assert.equal(searchArticles('ъъъъ').length, 0);
});
