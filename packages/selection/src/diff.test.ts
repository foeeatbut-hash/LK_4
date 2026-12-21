import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffVariant } from './diff';
import type { Variant } from './types';

const makeVariant = (over: Partial<Variant> = {}): Variant => ({
  programId: 'osa-axial',
  programVersion: '1.0',
  catalogEdition: 'ред. 01.01.2026 №1',
  modelId: 'osa-500-4',
  designation: 'ОСА 300-050-00-4',
  series: 'ОСА 300',
  operatingPoint: { q: 5000, p: 250 },
  values: [
    { key: 'power', label: 'Мощность', value: 1.5, unit: 'кВт', exact: true },
    { key: 'rpm', label: 'Частота вращения', value: 1500, unit: 'об/мин', exact: true },
  ],
  margin: { kind: 'pressure', percent: 12, text: '+12% по давлению' },
  source: { file: 'osa.pdf', edition: 'ред. 1', page: 21, label: 'стр. 21 PDF' },
  estimated: false,
  estimatedReasons: [],
  traits: {},
  notes: [],
  rank: 1,
  ...over,
});

describe('diffVariant', () => {
  it('возвращает пустой список для одинаковых вариантов', () => {
    const v = makeVariant();
    assert.deepEqual(diffVariant(v, makeVariant()), []);
  });

  it('фиксирует изменения модели, запаса и величин с единицами', () => {
    const a = makeVariant();
    const b = makeVariant({
      modelId: 'osa-560-4',
      designation: 'ОСА 300-056-00-4',
      margin: { kind: 'pressure', percent: 20, text: '+20% по давлению' },
      values: [
        { key: 'power', label: 'Мощность', value: 2.2, unit: 'кВт', exact: true },
        { key: 'rpm', label: 'Частота вращения', value: 1500, unit: 'об/мин', exact: true },
        { key: 'mass', label: 'Масса', value: 42, unit: 'кг', exact: true },
      ],
    });
    assert.deepEqual(diffVariant(a, b), [
      { field: 'Модель', was: 'ОСА 300-050-00-4', now: 'ОСА 300-056-00-4' },
      { field: 'Запас', was: '+12% по давлению', now: '+20% по давлению' },
      { field: 'Мощность', was: '1.5 кВт', now: '2.2 кВт' },
      { field: 'Масса', was: '—', now: '42 кг' },
    ]);
  });
});
