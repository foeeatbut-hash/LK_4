/**
 * Выгрузка установки в JSON для плагина UniTR (e3/unitrJson.ts): образец
 * заказчика XXX-777-01.json собирается из узлов установки байт в байт по
 * полям, одна линия без вытяжки, теги плагина, «_Влево», пропуски.
 * Модуль чистый — проверка без E3 и без сервера.
 *
 * Запуск: npx tsx scripts/test-e3-unitr.ts
 */
import { buildUnitrInstall, unitrFileName, unitrTag, UNITR_PASS, type UnitrNode } from '../e3/unitrJson';
import type { E3Solution } from '../e3/solutionTypes';

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed++;
  console.error(`  ✗ ${name} — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`);
};

const sol = (mainClass: string, subclass: string, name: string, description = '', twoLevel = false): E3Solution => ({
  id: name, mainClass, subclass, short: '', name, description, pdf: '', e3p: '', twoLevel, inCad: false, items: '', symbols: '', note: '', features: {}, featuresConfirmed: true,
});

// Строки каталога — как в образце XXX-777-01.json
const VALVE = sol('Клапаны', 'Клапаны с электроприводом. Реверсивный', 'Клапан_КР24_КП2_К', 'Клапан реверсивный. Питание 24В, 2 концевых переключателя, клеммная коробка');
const FILTER = sol('Фильтры', 'Фильтр воздушный с датчиком перепада давления', 'Фильтр_ФВД', 'Прямое подключение в корпус датчика. Датчик 4-20мА');
const FILTER_L = sol('Фильтры', 'Фильтр воздушный с датчиком перепада давления', 'Фильтр_ФВД_влево', 'Прямое подключение в корпус датчика. Датчик 4-20мА. Повёрнут влево');
const RECUP = sol('Теплоутилизатор', 'Теплоутилизатор перекрестноточного типа', 'Теплоутилизатор_ТП_КПР24_О_ТЕ', 'Контроль температуры в вытяжном канале 4-20мА. Клапан с плавным регулированием  ~/=24В, обводной канал', true);
const UR = sol('Узел регулирующий', 'Узел регулирующий ВЕКТОР, схема №4', 'УР_ВЕКТОР_4ПГ_ПУ_1_5');
const COOL = sol('Охладитель', 'Фреоновый охладитель (испаритель+ККБ+конденсатор - КРАБ/ВКИ,МАКК, МАРК)', 'ФО_МАКК', 'Блок смотри схему. В схему добавить модуль управления блоком 4-20мА с обратной связью');
const FAN = sol('Вентилятор', 'Вентилятор с датчиком 4-20мА (давление/расход/перепад)', 'Вентилятор_ПЧИД_К_РТС_ОСВ');
const FAN_L = sol('Вентилятор', 'Вентилятор с датчиком 4-20мА (давление/расход/перепад)', 'Вентилятор_ПЧИД_К_РТС_ОСВ_Влево');
const HUM = sol('Увлажнители', 'Паровой увлажнитель', 'Увлажнитель_ПУ_МЕ_В', 'Увлажнитель электродного типа, закрытый бак. ~400В. Датчик температуры и влажности подключен к ШСАУ');
const START = sol('Начало установки', '2 уровня', 'Начало_2УР_ПВ_Р', 'Начало установки приточно-вытяжной двухуровневое с рекуперацией', true);
const END = sol('Конец установки', '2 уровня', 'Конец_2УР_ПВ', 'Конец установки приточно-вытяжной двухуровневый', true);
const book = { solutions: [VALVE, FILTER, FILTER_L, RECUP, UR, COOL, FAN, FAN_L, HUM, START, END] };

const n = (id: string, cls: string, order: number, solution: E3Solution | null, extra: Partial<UnitrNode> = {}): UnitrNode => ({ id, cls, name: id, order, solution, ...extra });

// Образец заказчика, как его прислали (декабрь 2026)
const SAMPLE = {
  InstallCode: 'XXX-777-01', SheetName: '1', Description: 'Установка - 1', StartX: 30, StartY: 370, StepX: 50, CreateSheet: true, UseLine2: true, Line2OffsetY: -140, Template: 'A2_последующий',
  Line1: [
    { MainClass: 'Начало установки', SubClass: '2 уровня', SchemaName: 'Начало_2УР_ПВ_Р', IsTwoStory: true, EquipmentTag: '', EquipmentName: '', Description: 'Начало установки приточно-вытяжной двухуровневое с рекуперацией' },
    { MainClass: 'Клапаны', SubClass: 'Клапаны с электроприводом. Реверсивный', SchemaName: 'Клапан_КР24_КП2_К', IsTwoStory: false, EquipmentTag: 'К', EquipmentName: 'Клапан', Description: 'Клапан реверсивный. Питание 24В, 2 концевых переключателя, клеммная коробка' },
    { MainClass: 'Фильтры', SubClass: 'Фильтр воздушный с датчиком перепада давления', SchemaName: 'Фильтр_ФВД', IsTwoStory: false, EquipmentTag: 'Fp1', EquipmentName: 'Фильтр', Description: 'Прямое подключение в корпус датчика. Датчик 4-20мА' },
    { MainClass: 'Теплоутилизатор', SubClass: 'Теплоутилизатор перекрестноточного типа', SchemaName: 'Теплоутилизатор_ТП_КПР24_О_ТЕ', IsTwoStory: true, EquipmentTag: 'ТП', EquipmentName: 'Теплоутилизатор', Description: 'Контроль температуры в вытяжном канале 4-20мА. Клапан с плавным регулированием  ~/=24В, обводной канал' },
    { MainClass: 'Узел регулирующий', SubClass: 'Узел регулирующий ВЕКТОР, схема №4', SchemaName: 'УР_ВЕКТОР_4ПГ_ПУ_1_5', IsTwoStory: false, EquipmentTag: 'ТО', EquipmentName: 'Узел регулирующий', Description: '' },
    { MainClass: 'Охладитель', SubClass: 'Фреоновый охладитель (испаритель+ККБ+конденсатор - КРАБ/ВКИ,МАКК, МАРК)', SchemaName: 'ФО_МАКК', IsTwoStory: false, EquipmentTag: 'ФО', EquipmentName: 'Воздухоохладитель', Description: 'Блок смотри схему. В схему добавить модуль управления блоком 4-20мА с обратной связью' },
    { MainClass: 'Вентилятор', SubClass: 'Вентилятор с датчиком 4-20мА (давление/расход/перепад)', SchemaName: 'Вентилятор_ПЧИД_К_РТС_ОСВ', IsTwoStory: false, EquipmentTag: 'В', EquipmentName: 'Вентилятор', Description: '' },
    { MainClass: 'Фильтры', SubClass: 'Фильтр воздушный с датчиком перепада давления', SchemaName: 'Фильтр_ФВД', IsTwoStory: false, EquipmentTag: 'Fp2', EquipmentName: 'Фильтр', Description: 'Прямое подключение в корпус датчика. Датчик 4-20мА' },
    { MainClass: 'Клапаны', SubClass: 'Клапаны с электроприводом. Реверсивный', SchemaName: 'Клапан_КР24_КП2_К', IsTwoStory: false, EquipmentTag: 'К', EquipmentName: 'Клапан', Description: 'Клапан реверсивный. Питание 24В, 2 концевых переключателя, клеммная коробка' },
    { MainClass: 'Увлажнители', SubClass: 'Паровой увлажнитель', SchemaName: 'Увлажнитель_ПУ_МЕ_В', IsTwoStory: false, EquipmentTag: 'ПУ', EquipmentName: 'Вохдухоувлажнитель', Description: 'Увлажнитель электродного типа, закрытый бак. ~400В. Датчик температуры и влажности подключен к ШСАУ' },
    { MainClass: 'Конец установки', SubClass: '2 уровня', SchemaName: 'Конец_2УР_ПВ', IsTwoStory: true, EquipmentTag: null, EquipmentName: null, Description: 'Конец установки приточно-вытяжной двухуровневый' },
  ],
  Line2: [
    { MainClass: 'Начало установки', SubClass: '2 уровня', SchemaName: 'Начало_2УР_ПВ_Р', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: 'Начало установки приточно-вытяжной двухуровневое с рекуперацией' },
    { MainClass: 'Клапаны', SubClass: 'Клапаны с электроприводом. Реверсивный', SchemaName: 'Клапан_КР24_КП2_К', IsTwoStory: false, EquipmentTag: 'К', EquipmentName: 'Клапан', Description: 'Клапан реверсивный. Питание 24В, 2 концевых переключателя, клеммная коробка' },
    { MainClass: 'Воздуховод', SubClass: '1 уровень', SchemaName: 'Проходной', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: '' },
    { MainClass: 'Теплоутилизатор', SubClass: 'Теплоутилизатор перекрестноточного типа', SchemaName: 'Теплоутилизатор_ТП_КПР24_О_ТЕ', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: 'Контроль температуры в вытяжном канале 4-20мА. Клапан с плавным регулированием  ~/=24В, обводной канал' },
    { MainClass: 'Воздуховод', SubClass: '1 уровень', SchemaName: 'Проходной', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: '' },
    { MainClass: 'Воздуховод', SubClass: '1 уровень', SchemaName: 'Проходной', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: '' },
    { MainClass: 'Вентилятор', SubClass: 'Вентилятор с датчиком 4-20мА (давление/расход/перепад)', SchemaName: 'Вентилятор_ПЧИД_К_РТС_ОСВ_Влево', IsTwoStory: false, EquipmentTag: 'В', EquipmentName: 'Вентилятор', Description: '' },
    { MainClass: 'Фильтры', SubClass: 'Фильтр воздушный с датчиком перепада давления', SchemaName: 'Фильтр_ФВД_влево', IsTwoStory: false, EquipmentTag: 'Fv1', EquipmentName: 'Фильтр', Description: 'Прямое подключение в корпус датчика. Датчик 4-20мА. Повёрнут влево' },
    { MainClass: 'Клапаны', SubClass: 'Клапаны с электроприводом. Реверсивный', SchemaName: 'Клапан_КР24_КП2_К', IsTwoStory: false, EquipmentTag: 'К', EquipmentName: 'Клапан', Description: 'Клапан реверсивный. Питание 24В, 2 концевых переключателя, клеммная коробка' },
    { MainClass: 'Воздуховод', SubClass: '1 уровень', SchemaName: 'Проходной', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: '' },
    { MainClass: 'Конец установки', SubClass: '2 уровня', SchemaName: 'Конец_2УР_ПВ', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: 'Конец установки приточно-вытяжной двухуровневый' },
  ],
};

console.log('Образец XXX-777-01');
{
  // Приток по ходу воздуха; вытяжка по своему ходу: наружный клапан, фильтр, вентилятор — до рекуператора, выбросной клапан — после
  const S = { line: 'supply' as const }; const E = { line: 'exhaust' as const };
  const nodes = [
    n('s-k1', 'КЛАПАН', 1, VALVE, S), n('s-f1', 'ФИЛЬТР', 2, FILTER, S),
    n('e-k-in', 'КЛАПАН', 2.1, VALVE, E), n('e-f', 'ФИЛЬТР', 2.2, FILTER, E), n('e-fan', 'ВЕНТИЛЯТОР', 2.3, FAN, E),
    n('r', 'РЕКУПЕРАТОР', 3, RECUP),
    n('e-k-out', 'КЛАПАН', 3.5, VALVE, E),
    n('s-heat', 'НАГРЕВАТЕЛЬ', 4, null, { ...S, name: 'Воздухонагреватель жидкостный' }), n('s-ur', 'ОБВЯЗКА', 4.1, UR, { ...S, parentId: 's-heat' }),
    n('s-cool', 'ОХЛАДИТЕЛЬ', 5, COOL, S), n('s-fan', 'ВЕНТИЛЯТОР', 6, FAN, S), n('s-f2', 'ФИЛЬТР', 7, FILTER, S), n('s-k2', 'КЛАПАН', 8, VALVE, S), n('s-hum', 'УВЛАЖНИТЕЛЬ', 9, HUM, S),
  ];
  const { install, warnings } = buildUnitrInstall('XXX-777-01', [...nodes].reverse(), book, { description: 'Установка - 1' });
  eq('шапка образца', { ...install, Line1: undefined, Line2: undefined }, { ...SAMPLE, Line1: undefined, Line2: undefined });
  eq('Line1 как в образце', install.Line1, SAMPLE.Line1);
  eq('Line2 как в образце', install.Line2, SAMPLE.Line2);
  eq('линии одной длины — столбцы совпадают', install.Line1.length, install.Line2.length);
  eq('о клапанах без «_Влево» сказано', warnings.filter((w) => /нет варианта «Клапан_КР24_КП2_К_Влево»/.test(w)).length, 2);
  eq('нагреватель без решения не потерян молча', warnings.some((w) => /s-heat/.test(w)), false);
}

console.log('Приточная установка — одна линия');
{
  const ONE_START = sol('Начало установки', '1 уровень', 'Начало_1УР', 'Начало установки приточной одноуровневое');
  const { install, warnings } = buildUnitrInstall('3700-B04-AS-001A', [
    n('k', 'КЛАПАН', 1, VALVE), n('f', 'ФИЛЬТР', 2, FILTER), n('fan', 'ВЕНТИЛЯТОР', 3, FAN), n('d', 'ДАТЧИК', 4, null, { tag: '3700-B04-AS-001A-TE1' }),
  ], { solutions: [ONE_START, VALVE, FILTER, FAN] });
  eq('без вытяжки вторая линия выключена и пуста', [install.UseLine2, install.Line2.length], [false, 0]);
  eq('схемы по порядку', install.Line1.map((e) => e.SchemaName), ['Начало_1УР', 'Клапан_КР24_КП2_К', 'Фильтр_ФВД', 'Вентилятор_ПЧИД_К_РТС_ОСВ', 'Конец_1УР']);
  eq('в одной линии второго этажа нет', install.Line1.some((e) => e.IsTwoStory), false);
  eq('конца нет в каталоге — строка классификатора и замечание', [install.Line1[4].Description, warnings.some((w) => /нет «Конец_1УР»/.test(w))], ['Конец установки приточной одноуровневый', true]);
  eq('позиция без решения названа в замечании', warnings.some((w) => /TE1/.test(w)), true);
  eq('InstallCode — тег установки', [install.InstallCode, install.Description], ['3700-B04-AS-001A', 'Установка - 3700-B04-AS-001A']);
}

console.log('Рециркуляционная установка из двух частей (A01): без рекуператора');
{
  const { install } = buildUnitrInstall('3700-A01-HU-001A', [
    n('k1', 'КЛАПАН', 1, VALVE, { line: 'supply' }), n('f1', 'ФИЛЬТР', 2, FILTER, { line: 'supply' }), n('fan1', 'ВЕНТИЛЯТОР', 3, FAN, { line: 'supply' }),
    n('k2', 'КЛАПАН', 4, VALVE, { line: 'exhaust' }), n('f2', 'ФИЛЬТР', 5, FILTER, { line: 'exhaust' }), n('fan2', 'ВЕНТИЛЯТОР', 6, FAN, { line: 'exhaust' }),
  ], book);
  eq('начало без рекуперации', install.Line1[0].SchemaName, 'Начало_2УР_ПВ_БР');
  eq('вытяжка справа налево, «_Влево» где есть', install.Line2.map((e) => e.SchemaName), ['Начало_2УР_ПВ_БР', 'Вентилятор_ПЧИД_К_РТС_ОСВ_Влево', 'Фильтр_ФВД_влево', 'Клапан_КР24_КП2_К', 'Конец_2УР_ПВ']);
  eq('фильтр вытяжки — Fv1, притока — Fp1', [install.Line1[2].EquipmentTag, install.Line2[2].EquipmentTag], ['Fp1', 'Fv1']);
}

console.log('Узлы, которые не идут отдельным блоком');
{
  const { install, warnings } = buildUnitrInstall('U', [
    n('blk', 'КЛАПАН', 1, VALVE, { name: 'Передняя панель c клапаном' }), n('sub', 'КЛАПАН', 1.1, VALVE, { parentId: 'blk' }),
  ], book);
  eq('панель с клапаном и клапан — один блок', install.Line1.filter((e) => e.SchemaName === VALVE.name).length, 1);
  eq('и об этом сказано', warnings.some((w) => /подпозиция того же типа/.test(w)), true);
}

console.log('Теги плагина');
{
  const c = new Map<string, number>();
  const tag = (mainClass: string, sub: string, name = '') => unitrTag(sol(mainClass, sub, name), { name: '' }, 'supply', c);
  eq('нагреватели', [tag('Нагреватель', 'Электрический нагреватель', 'Нагреватель_Э400'), tag('Нагреватель', 'Водяной', 'Нагреватель_В'), tag('Нагреватель', 'Паровой воздухонагреватель')], ['Э', 'ТО', 'ПО']);
  eq('теплоутилизаторы', [tag('Теплоутилизатор', 'Роторный'), tag('Теплоутилизатор', 'С промежуточным теплоносителем (гликоль)'), tag('Теплоутилизатор', 'Пластинчатый')], ['ТР', 'ЖТУ', 'ТП']);
  eq('клапан рециркуляции и северный', [tag('Клапаны', 'Клапан рециркуляционный'), tag('Клапаны', 'Клапан в исполнении Север')], ['КР', 'КС']);
  eq('охладители', [tag('Охладитель', 'Водяной охладитель'), tag('Охладитель', 'Фреоновый')], ['ХО', 'ФО']);
  eq('класс из новой редакции классификатора', tag('Воздухоувлажнитель', 'Сотовый увлажнитель'), 'СУ');
  eq('датчик тега не получает', tag('Датчики', 'Датчик температуры'), null);
  eq('пропуск неизменяем', Object.isFrozen(UNITR_PASS), true);
  eq('имя файла', unitrFileName('3700/A01:HU'), '3700_A01_HU.json');
}

if (failed) { console.error(`\nОшибок: ${failed}`); process.exit(1); }
console.log('\nВсе проверки выгрузки в UniTR пройдены');
