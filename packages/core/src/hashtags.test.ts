import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseHashtags } from './hashtags';

describe('parseHashtags', () => {
  it('распознаёт отделы, заявки, позиции и свободные теги без учёта регистра', () => {
    const s = 'Передал #овик и #АСУТП по #З-12 (#з12), #поз-3, #ПОЗ7 #Срочно!';
    const res = parseHashtags(s);
    assert.deepEqual(
      res.map((m) => m.ref),
      [
        { kind: 'department', code: 'ОВиК' },
        { kind: 'department', code: 'АСУТП' },
        { kind: 'request', number: 12 },
        { kind: 'request', number: 12 },
        { kind: 'position', number: 3 },
        { kind: 'position', number: 7 },
        { kind: 'free', tag: 'срочно' },
      ],
    );
    assert.equal(s.slice(res[0]!.start, res[0]!.end), '#овик');
    assert.equal(s.slice(res[2]!.start, res[2]!.end), '#З-12');
    assert.equal(s.slice(res[6]!.start, res[6]!.end), '#Срочно');
  });

  it('игнорирует якоря в URL и решётку внутри слова', () => {
    const s = 'См. https://veza.ru/doc#ОВиК http://a.b/#З-12 www.x.ru/#поз-1 foo#срочно #снабжение.';
    const res = parseHashtags(s);
    assert.deepEqual(res.map((m) => m.ref), [{ kind: 'department', code: 'Снабжение' }]);
  });
});
