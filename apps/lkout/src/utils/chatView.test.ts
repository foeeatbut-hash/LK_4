import assert from 'node:assert/strict';
import test from 'node:test';
import type { SyncMessage } from '../../server/chatModel';
import {
  applySuggestion,
  buildRows,
  dayLabel,
  filterByNameQuery,
  highlightParts,
  tokenizeText,
  triggerAt,
} from './chatView';

const NOW = new Date(2026, 10, 29, 12, 0);

function m(seq: number, when: string, author = 'a', extra: Partial<SyncMessage> = {}): SyncMessage {
  return {
    id: `m${seq}`,
    seq,
    rev: seq,
    sender: author === 'a' ? 'user' : 'veza',
    authorId: author,
    authorName: author,
    timestamp: new Date(when).toISOString(),
    text: `t${seq}`,
    ...extra,
  };
}

test('подписи дней: сегодня, вчера, дата, дата с годом', () => {
  assert.equal(dayLabel(new Date(2026, 10, 29, 3).toISOString(), NOW), 'Сегодня');
  assert.equal(dayLabel(new Date(2026, 10, 28, 23).toISOString(), NOW), 'Вчера');
  assert.equal(dayLabel(new Date(2026, 10, 3, 9).toISOString(), NOW), '3 ноября');
  assert.equal(dayLabel(new Date(2025, 11, 31, 9).toISOString(), NOW), '31 декабря 2025');
});

test('строки: даты, блоки одного автора, разрыв по паузе и по автору', () => {
  const rows = buildRows(
    [
      m(1, '2026-11-28T10:00:00'),
      m(2, '2026-11-28T10:02:00'),
      m(3, '2026-11-28T10:30:00'), // пауза больше 5 минут
      m(4, '2026-11-28T10:31:00', 'b'), // другой автор
      m(5, '2026-11-29T09:00:00', 'b'), // новый день
    ],
    { now: NOW },
  );
  assert.deepEqual(
    rows.map((r) => (r.kind === 'message' ? `${r.message.seq}${r.continued ? 'c' : ''}${r.endsGroup ? 'e' : ''}` : r.kind)),
    ['day', '1', '2ce', '3e', '4e', 'day', '5e'],
  );
});

test('линия непрочитанного ставится перед первым новым и один раз', () => {
  const rows = buildRows([m(1, '2026-11-29T09:00:00'), m(2, '2026-11-29T09:10:00', 'b'), m(3, '2026-11-29T09:11:00', 'b')], {
    now: NOW,
    unreadFromSeq: 2,
    unreadCount: 2,
  });
  assert.deepEqual(rows.map((r) => r.kind), ['day', 'message', 'unread', 'message', 'message']);
  const unread = rows.find((r) => r.kind === 'unread');
  assert.equal(unread && unread.kind === 'unread' ? unread.count : -1, 2);
});

test('служебная строка разрывает блок', () => {
  const rows = buildRows(
    [m(1, '2026-11-29T09:00:00'), m(2, '2026-11-29T09:01:00', 'a', { kind: 'system' }), m(3, '2026-11-29T09:02:00')],
    { now: NOW },
  );
  assert.deepEqual(rows.map((r) => r.kind), ['day', 'message', 'system', 'message']);
  const last = rows[3];
  assert.equal(last.kind === 'message' && last.continued, false);
});

test('разбор текста: адрес, хэштеги, упоминание; # в адресе не хэштег', () => {
  const t = tokenizeText('@Демо Инженер смотрите #З-399 и https://veza.ru/a#поз-1, ок #срочно', [
    { id: 'u1', name: 'Демо Инженер' },
  ]);
  assert.deepEqual(
    t.map((x) => x.kind),
    ['mention', 'text', 'hashtag', 'text', 'url', 'text', 'hashtag'],
  );
  const url = t.find((x) => x.kind === 'url');
  assert.equal(url && url.kind === 'url' ? url.text : '', 'https://veza.ru/a#поз-1');
});

test('упоминание не по списку участников остаётся текстом; почта не упоминание', () => {
  assert.deepEqual(tokenizeText('@Иван пишет', [{ id: 'u', name: 'Демо Инженер' }]), [{ kind: 'text', text: '@Иван пишет' }]);
  assert.equal(tokenizeText('anna@bureau.ru', [{ id: 'u', name: 'bureau' }]).some((x) => x.kind === 'mention'), false);
  // имя, продолженное буквами, — не то же имя
  assert.equal(tokenizeText('@Демо Инженерский', [{ id: 'u', name: 'Демо Инженер' }]).some((x) => x.kind === 'mention'), false);
});

test('подсказки: «@» с именем из слов, «#» без пробелов', () => {
  assert.deepEqual(triggerAt('привет @Сер', 11), { trigger: '@', start: 7, query: 'Сер' });
  assert.deepEqual(triggerAt('@Сергей Лап', 11), { trigger: '@', start: 0, query: 'Сергей Лап' });
  assert.deepEqual(triggerAt('см #З-', 6), { trigger: '#', start: 3, query: 'З-' });
  assert.equal(triggerAt('см #З-12 дальше', 15), null);
  assert.equal(triggerAt('anna@bureau', 11), null);
  assert.equal(triggerAt('просто текст', 5), null);
});

test('вставка подсказки заменяет набранное и ставит курсор после', () => {
  const text = 'привет @Сер и всё';
  const match = triggerAt(text, 11)!;
  const res = applySuggestion(text, match, 11, '@Демо Инженер');
  assert.equal(res.text, 'привет @Демо Инженер и всё');
  assert.equal(res.caret, 'привет @Демо Инженер '.length);
  const end = applySuggestion('см #З', triggerAt('см #З', 5)!, 5, '#З-399');
  assert.equal(end.text, 'см #З-399 ');
});

test('фильтр участников по началу любого слова', () => {
  const list = [{ name: 'Демо Инженер' }, { name: 'Анна Котова' }];
  assert.deepEqual(filterByNameQuery(list, 'инж'), [list[0]]);
  assert.deepEqual(filterByNameQuery(list, ''), list);
  assert.deepEqual(filterByNameQuery(list, 'ко'), [list[1]]);
});

test('подсветка найденного без учёта регистра', () => {
  assert.deepEqual(highlightParts('Фильтр H13 и фильтр F7', 'фильтр'), [
    { text: 'Фильтр', hit: true },
    { text: ' H13 и ', hit: false },
    { text: 'фильтр', hit: true },
    { text: ' F7', hit: false },
  ]);
  assert.deepEqual(highlightParts('текст', ''), [{ text: 'текст', hit: false }]);
  assert.deepEqual(highlightParts('текст', '#З-1'), [{ text: 'текст', hit: false }]);
});

test('разделитель дня есть при каждой смене даты, даже если время сервера не растёт вместе с seq', () => {
  const rows = buildRows(
    [
      m(1, '2026-11-26T14:00:00'),
      m(2, '2026-11-26T10:05:00', 'b'), // время раньше, дата та же: порядок по seq, разделителя нет
      m(3, '2026-11-27T09:00:00', 'b'),
      m(4, '2026-11-26T09:00:00', 'b'), // дата вернулась назад: разделитель обязателен
    ],
    { now: NOW },
  );
  assert.deepEqual(rows.map((r) => (r.kind === 'message' ? String(r.message.seq) : r.kind)), ['day', '1', '2', 'day', '3', 'day', '4']);
});
