import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG_SNAPSHOT, PROGRAMS, PROGRAM_IDS, resultHash, runProgram, type CatalogSnapshot, type KeyValue } from './index';

const val = (vs: KeyValue[], key: string) => vs.find((x) => x.key === key)?.value;

/* ------------------------------ ОСА 300/301 ------------------------------ */

// Эталонные строки — таблицы «характеристики, размеры и масса» каталога ОСА 300/301
// (июнь 2024). Число под Nном, ток, габарит, длину и массу читаем из них, а не
// из программы: тест сверяет программу с каталогом.

test('ОСА: 20 000 м³/ч, 600 Па — 063/Б, 2 полюса, строка 6 таблицы на стр. 21 PDF', () => {
  const r = runProgram('osa-axial', { airflowM3h: 20_000, pressurePa: 600 });
  const v = r.variants[0]!;
  // Стр. 21 PDF: кривая 6, колесо Б-52, 11 кВт, индекс 01100, 132M2, 21,00 А, корпус 01 — L 670, 98 кг.
  assert.equal(v.designation, 'ОСА 300-063/Б-52-Н-01100/2-У1-01');
  assert.equal(v.source.page, 21);
  assert.equal(val(v.values, 'motorKw'), 11);
  assert.equal(val(v.values, 'motorFrame'), '132M2');
  assert.equal(val(v.values, 'current'), 21);
  assert.equal(val(v.values, 'length'), 670);
  assert.equal(val(v.values, 'mass'), 98);
  assert.ok(v.margin && v.margin.percent >= 0);
  assert.equal(v.estimated, true);
  assert.equal(r.estimated, true);
});

test('ОСА: 60 000 м³/ч, 400 Па — 125/С, 4 полюса, строка 4 таблицы на стр. 33 PDF', () => {
  const v = runProgram('osa-axial', { airflowM3h: 60_000, pressurePa: 400 }).variants[0]!;
  // Стр. 33 PDF: кривая 4, колесо С-55, 30 кВт, 180M4, 56,0 А, корпус 01 — L 810, 356 кг.
  assert.equal(v.designation, 'ОСА 300-125/С-55-Н-03000/4-У1-01');
  assert.equal(v.source.page, 33);
  assert.equal(val(v.values, 'motorKw'), 30);
  assert.equal(val(v.values, 'current'), 56);
  assert.equal(val(v.values, 'mass'), 356);
});

test('ОСА: малая точка — 040/А, 4 полюса, строка 1 на стр. 14 PDF; корпус 02 меняет длину и массу', () => {
  const v = runProgram('osa-axial', { airflowM3h: 1_000, pressurePa: 30 }).variants[0]!;
  // Стр. 14 PDF: кривая 1, А-40, 0,25 кВт, 63А4, 1,16 А; корпус 01 — L 530, 27 кг; корпус 02 — L 380, 24 кг.
  assert.equal(v.designation, 'ОСА 300-040/А-40-Н-00025/4-У1-01');
  assert.equal(val(v.values, 'current'), 1.16);
  assert.equal(val(v.values, 'mass'), 27);
  const v02 = runProgram('osa-axial', { airflowM3h: 1_000, pressurePa: 30, bodyType: '02' }).variants[0]!;
  assert.equal(val(v02.values, 'length'), 380);
  assert.equal(val(v02.values, 'mass'), 24);
  assert.ok(v02.designation.endsWith('-02'));
});

test('ОСА: двигатель всегда тянет рабочую точку, запас по давлению не отрицательный', () => {
  for (const [q, p] of [[5_000, 200], [9_000, 300], [15_000, 250], [30_000, 500]]) {
    for (const v of runProgram('osa-axial', { airflowM3h: q!, pressurePa: p! }).variants) {
      assert.ok(Number(val(v.values, 'shaftKw')) <= Number(val(v.values, 'motorKw')));
      assert.ok(v.margin!.percent >= 0, `${q}/${p}: ${v.designation}`);
    }
  }
});

test('ОСА: границы областей каталога и «ничего не подходит»', () => {
  const tooMuch = runProgram('osa-axial', { airflowM3h: 150_000, pressurePa: 500 });
  assert.equal(tooMuch.variants.length, 0);
  assert.match(tooMuch.warnings[0]!.text, /выше областей каталога/);
  assert.equal(tooMuch.estimated, false);
  const tooHigh = runProgram('osa-axial', { airflowM3h: 3_000, pressurePa: 1_900 });
  assert.equal(tooHigh.variants.length, 0);
  assert.match(tooHigh.warnings[0]!.text, /Давление/);
  const bad = runProgram('osa-axial', { airflowM3h: 50, pressurePa: 100 });
  assert.equal(bad.warnings[0]!.code, 'input_range');
  assert.equal(runProgram('osa-axial', {}).warnings.filter((w) => w.code === 'input_missing').length, 2);
});

test('ОСА: Ex-исполнение — признак для автоматики; ОСА 301 без Ex', () => {
  const ex = runProgram('osa-axial', { airflowM3h: 9_000, pressurePa: 300, execution: 'В' }).variants[0]!;
  assert.equal(ex.traits.ex, true);
  assert.ok(ex.designation.includes('-В-'));
  const no = runProgram('osa-axial', { airflowM3h: 9_000, pressurePa: 300, series: '301', execution: 'ВС' });
  assert.equal(no.variants.length, 0);
  assert.equal(no.warnings[0]!.code, 'ex_not_available');
});

test('ОСА: расчётные максимумы не выходят за опорные точки каталога (стр. 11–12 PDF)', () => {
  for (const s of CATALOG_SNAPSHOT.osa.sizes) {
    const a = CATALOG_SNAPSHOT.osa.model.anchors.find((x) => x.poles === s.poles)!;
    assert.ok(s.envelope.qMaxM3h <= a.qMaxM3h && s.envelope.pMaxPa <= a.pMaxPa, `${s.size}/${s.poles}`);
  }
  // 22 таблицы «характеристики» — 11 типоразмеров, у каждого две полюсности.
  assert.equal(CATALOG_SNAPSHOT.osa.sizes.length, 22);
});

/* ---------------------------- воздушные клапаны ---------------------------- */

test('Воздушные клапаны: КЕДР подбирается по таблице «Живое сечение» (стр. 28 PDF)', () => {
  const r = runProgram('air-valve', { airflowM3h: 5_000 });
  const kedr = r.variants.find((v) => v.series === 'КЕДР')!;
  // Размер берётся только из ячеек таблицы стр. 28 PDF: сверяем площадь с ней же.
  assert.equal(kedr.source.page, 28);
  const free = Number(val(kedr.values, 'free'));
  const h = Number(kedr.designation.match(/КЕДР-(\d+)\*(\d+)/)![1]);
  const w = Number(kedr.designation.match(/КЕДР-(\d+)\*(\d+)/)![2]);
  const table = CATALOG_SNAPSHOT.valves.families.find((f) => f.id === 'veza-kedr')!.freeArea![0]!;
  const cell = table.rows.find((x) => x.h === h)!.areas[table.cols.indexOf(w)];
  assert.equal(free, Math.round(cell! * 1000) / 1000);
  // Скорость 5000/3600/живое сечение не выше 6 м/с (по умолчанию).
  assert.ok(5000 / 3600 / cell! <= 6);
  assert.equal(kedr.estimated, true); // потеря давления — оценка
  assert.equal(val(kedr.values, 'free') !== undefined && kedr.values.find((x) => x.key === 'free')!.exact, true);
});

test('Воздушные клапаны: известные ячейки таблицы КЕДР (стр. 28 PDF)', () => {
  const t = CATALOG_SNAPSHOT.valves.families.find((f) => f.id === 'veza-kedr')!.freeArea![0]!;
  const at = (h: number, w: number) => t.rows.find((r) => r.h === h)!.areas[t.cols.indexOf(w)];
  assert.equal(at(100, 100), 0.006);
  assert.equal(at(300, 100), 0.022);
  assert.equal(at(450, 800), 0.279);
  assert.equal(at(500, 300), 0.11);
});

test('Воздушные клапаны: скорость по умолчанию 6 м/с и её смена меняет размер', () => {
  const slow = runProgram('air-valve', { airflowM3h: 8_000 }).variants[0]!;
  const fast = runProgram('air-valve', { airflowM3h: 8_000, velocityMs: 12 }).variants[0]!;
  assert.ok(Number(val(slow.values, 'velocity')) <= 6);
  assert.ok(Number(val(fast.values, 'velocity')) <= 12);
  assert.ok(Number(val(fast.values, 'free')) < Number(val(slow.values, 'free')));
});

test('Воздушные клапаны: привод по каталогу НЕМАН и круглое сечение', () => {
  const v = runProgram('air-valve', { airflowM3h: 5_000, shape: 'round' }).variants[0]!;
  assert.match(String(val(v.values, 'size')), /^Ø/);
  const act = String(val(v.values, 'actuator'));
  assert.match(act, /^\d+×[A-Z]/);
  const code = act.split('×')[1]!;
  assert.ok(CATALOG_SNAPSHOT.valves.actuators.some((a) => a.code === code && a.voltage === 24));
  const none = runProgram('air-valve', { airflowM3h: 5_000, actuatorVoltage: 'none' }).variants[0]!;
  assert.equal(val(none.values, 'actuator'), undefined);
});

test('Воздушные клапаны: давление в сети отсекает семейства, пределы и «ничего не подходит»', () => {
  // Стр. 47 и 57 PDF: НЕРПА — до 10 000 Па, ГЕК — до 10 000 Па; остальные семейства — до 1500–2500 Па.
  const hi = runProgram('air-valve', { airflowM3h: 3_000, pressurePa: 5_000 });
  assert.ok(hi.variants.length > 0 && hi.variants.every((v) => v.series === 'ГЕК' || v.series === 'НЕРПА'));
  const top = runProgram('air-valve', { airflowM3h: 3_000, pressurePa: 10_000 }); // граница ввода и предела НЕРПА/ГЕК
  assert.ok(top.variants.length > 0);
  assert.equal(runProgram('air-valve', { airflowM3h: 3_000, pressurePa: 12_000 }).warnings[0]!.code, 'input_range');
  const impossible = runProgram('air-valve', { airflowM3h: 280_000, velocityMs: 1 });
  assert.equal(impossible.variants.length, 0);
  assert.equal(impossible.warnings[0]!.code, 'nothing_fits');
  assert.equal(runProgram('air-valve', { airflowM3h: 5 }).warnings[0]!.code, 'input_range');
});

/* --------------------------- противопожарные клапаны ----------------------- */

test('Противопожарные клапаны: EI не ниже требуемого, признак для автоматики всегда', () => {
  const r = runProgram('fire-valve', { airflowM3h: 3_000, eiMin: '90' });
  assert.ok(r.variants.length > 0);
  assert.equal(r.variants[0]!.series, 'КПУ-1Н'); // ближайший по огнестойкости EI 90
  for (const v of r.variants) {
    assert.equal(v.traits.fireResistant, true);
    assert.equal(v.estimated, true);
    assert.ok(Number(String(val(v.values, 'ei')).replace('EI ', '')) >= 90);
  }
  assert.ok(r.warnings.some((w) => w.code === 'engineer_only'));
});

test('Противопожарные клапаны: дымовой тип ставит признак дымоудаления', () => {
  const r = runProgram('fire-valve', { airflowM3h: 3_000, eiMin: '120', valveType: 'SMOKE' });
  assert.ok(r.variants.length > 0);
  assert.ok(r.variants.every((v) => v.traits.smoke === true && v.traits.fireResistant === true));
  const none = runProgram('fire-valve', { airflowM3h: 3_000, eiMin: '120', valveType: 'DA' });
  assert.equal(none.variants.length, 0);
  assert.match(none.warnings[0]!.text, /инженеру/);
});

test('Противопожарные клапаны: границы EI и расхода', () => {
  assert.equal(runProgram('fire-valve', { airflowM3h: 3_000, eiMin: '180' }).variants.every((v) => v.series === 'КПУ-3'), true);
  assert.equal(runProgram('fire-valve', { airflowM3h: 3_000, eiMin: '200' }).warnings[0]!.code, 'input_option');
  assert.equal(runProgram('fire-valve', { airflowM3h: 300_000, velocityMs: 2 }).variants.length, 0);
});

/* ------------------------------ обратные клапаны --------------------------- */

test('Обратные клапаны: размер по расходу и скорости, ТЮЛЬПАН по таблице (стр. 80–82 PDF)', () => {
  const r = runProgram('check-valve', { airflowM3h: 2_000 });
  const tulip = r.variants.find((v) => v.series === 'ТЮЛЬПАН-2')!;
  assert.equal(tulip.source.page, 82);
  assert.equal(tulip.values.find((x) => x.key === 'free')!.exact, true);
  for (const v of r.variants) assert.ok(Number(val(v.values, 'velocity')) <= 8);
  const t = CATALOG_SNAPSHOT.valves.families.find((f) => f.id === 'veza-tulpan-2')!.freeArea![0]!;
  assert.equal(t.rows.find((x) => x.h === 300)!.areas[t.cols.indexOf(300)], 0.076);
});

test('Обратные клапаны: скорость ниже раскрытия лопаток даёт отдельное предупреждение', () => {
  const r = runProgram('check-valve', { airflowM3h: 10 });
  assert.equal(r.variants.length, 0);
  assert.equal(r.warnings[0]!.code, 'velocity_too_low');
  assert.equal(runProgram('check-valve', { airflowM3h: 280_000, velocityMs: 1 }).warnings[0]!.code, 'nothing_fits');
});

/* ------------------------------- нагреватели ------------------------------- */

test('Воздухонагреватель: оценка по расходу и мощности, температуры выхода', () => {
  const r = runProgram('hemah-heater', { airflowM3h: 10_000, heatKw: 150 });
  assert.ok(r.variants.length > 0);
  for (const v of r.variants) {
    assert.equal(v.estimated, true);
    assert.ok(v.margin!.percent >= 0);
    const vel = Number(val(v.values, 'velocity'));
    assert.ok(vel >= 1.5 && vel <= 4.5);
  }
  assert.match(r.variants[0]!.estimatedReasons[0]!, /каталогах нет воздухонагревателей/);
  // 150 кВт при 10 000 м³/ч и −26 °C: Δt = 150 / (ρ·cp·Q) ≈ 37,6 К → ≈ 11,6 °C на выходе.
  assert.ok(Math.abs(Number(val(r.variants[0]!.values, 'tOut')) - 11.6) < 0.3);
});

test('Воздухонагреватель: мощность из температур, границы и «ничего не подходит»', () => {
  const byT = runProgram('hemah-heater', { airflowM3h: 5_000, tInC: -26, tOutC: 20 });
  assert.ok(Math.abs(Number(val(byT.variants[0]!.values, 'heat')) - 91.8) < 0.5);
  assert.equal(runProgram('hemah-heater', { airflowM3h: 1_000, heatKw: 2_000 }).warnings[0]!.code, 'nothing_fits');
  assert.equal(runProgram('hemah-heater', { airflowM3h: 5_000, tInC: 20, tOutC: 10 }).warnings[0]!.code, 'input_range');
});

/* ---------------------------- общие свойства ------------------------------- */

const CASES: Array<[Parameters<typeof runProgram>[0], Record<string, number | string>]> = [
  ['osa-axial', { airflowM3h: 20_000, pressurePa: 600 }],
  ['air-valve', { airflowM3h: 5_000 }],
  ['fire-valve', { airflowM3h: 3_000, eiMin: '90' }],
  ['check-valve', { airflowM3h: 2_000 }],
  ['hemah-heater', { airflowM3h: 10_000, heatKw: 150 }],
];

test('Детерминированность: тот же вход — тот же ответ, порядок ключей входа не важен', () => {
  for (const [id, input] of CASES) {
    const a = runProgram(id, input);
    const b = runProgram(id, JSON.parse(JSON.stringify(input)));
    assert.deepEqual(a, b, id);
    assert.ok(a.variants.length > 0, id);
    const reversed = Object.fromEntries(Object.entries(input).reverse());
    assert.equal(resultHash(input, a.variants[0]!), resultHash(reversed, a.variants[0]!));
  }
});

test('Каждый вариант несёт версии, страницу источника и обозначение', () => {
  for (const [id, input] of CASES) {
    const d = PROGRAMS[id].descriptor;
    for (const v of runProgram(id, input).variants) {
      assert.equal(v.programId, id);
      assert.equal(v.programVersion, d.version);
      assert.equal(v.catalogEdition, CATALOG_SNAPSHOT.editions[id]);
      assert.ok(v.designation.length > 3);
      assert.ok(v.source.file.length > 0);
      assert.ok(v.values.length >= 4);
    }
    assert.ok(d.fields.every((f) => f.key && f.label));
  }
  assert.deepEqual([...PROGRAM_IDS].sort(), Object.keys(PROGRAMS).sort());
});

test('resultHash: меняется при смене входа, версии каталога и версии программы', () => {
  for (const [id, input] of CASES) {
    const v = runProgram(id, input).variants[0]!;
    const h = resultHash(input, v);
    assert.match(h, /^[0-9a-f]{14}$/);
    assert.equal(resultHash(input, v), h);
    assert.notEqual(resultHash({ ...input, airflowM3h: Number(input.airflowM3h) + 100 }, v), h, `${id}: вход`);

    const edited: CatalogSnapshot = {
      ...CATALOG_SNAPSHOT,
      editions: { ...CATALOG_SNAPSHOT.editions, [id]: CATALOG_SNAPSHOT.editions[id] + ', новое издание' },
    };
    const v2 = PROGRAMS[id].select(input, edited).variants[0]!;
    assert.equal(v2.catalogEdition, edited.editions[id]);
    assert.notEqual(resultHash(input, v2), h, `${id}: издание каталога`);

    assert.notEqual(resultHash(input, { ...v, programVersion: '9.9.9' }), h, `${id}: версия программы`);
  }
});

test('Снимок каталога: источники и издания заполнены', () => {
  assert.equal(CATALOG_SNAPSHOT.schema, 1);
  assert.ok(CATALOG_SNAPSHOT.edition.includes('июнь 2024'));
  assert.ok(CATALOG_SNAPSHOT.edition.includes('04.06.2026'));
  assert.ok(CATALOG_SNAPSHOT.sources.every((s) => s.file && s.edition));
  assert.equal(CATALOG_SNAPSHOT.heaters.available, false);
});
