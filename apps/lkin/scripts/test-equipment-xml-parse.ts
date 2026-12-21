/**
 * Разбор XML оборудования: один раз и не в главном потоке (E16), а сбой
 * разбора выгрузки ВЕРОСА — со своей причиной (E17).
 *
 *  • поток даёт тот же итог, что разбор на месте;
 *  • пока поток разбирает, главный поток свободен (таймер успевает сработать);
 *  • битый XML — 400 с одним и тем же текстом в потоке и на месте;
 *  • выгрузка ВЕРОСА, которая не разобралась, — VezaParseError с причиной,
 *    а не молчаливый уход в общий разбор и «не найдено установок»;
 *  • маленький файл разбирается на месте (поток дороже разбора).
 *
 * Запуск: npx tsx scripts/test-equipment-xml-parse.ts
 */
import { VEZA_SAMPLE_XML } from './fixtures/veza';
import { parseEquipmentXML, VezaParseError } from '../server/equipmentParser';
import { parseEquipmentXmlOnce, forceEquipmentXmlParseMode, INVALID_XML_TEXT, INLINE_PARSE_BYTES } from '../server/equipmentXmlParse';
import { noUnitsReason } from '../server/vezaXml';

let failed = 0;
const ok = (name: string, cond: boolean, detail?: unknown) =>
  cond ? console.log('  ✓', name) : (failed++, console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 400)));

const caught = async (fn: () => Promise<unknown>): Promise<any> => { try { await fn(); return null; } catch (e) { return e; } };

(async () => {
  console.log('1. Поток и разбор на месте дают одно и то же');
  forceEquipmentXmlParseMode('worker');
  const viaWorker = await parseEquipmentXmlOnce(VEZA_SAMPLE_XML, {}, { validate: true });
  const inline = parseEquipmentXML(VEZA_SAMPLE_XML);
  ok('установки разобраны в потоке', viaWorker.units.length > 0, viaWorker.units.length);
  ok('итог потока совпадает с разбором на месте', JSON.stringify(viaWorker) === JSON.stringify(inline));

  console.log('2. Главный поток не стоит, пока идёт разбор');
  {
    let fired = false;
    setTimeout(() => { fired = true; }, 1);
    const p = parseEquipmentXmlOnce(VEZA_SAMPLE_XML, {}, { validate: true });
    let firedBeforeDone = false;
    await p.then(() => { firedBeforeDone = fired; });
    ok('в потоке: таймер сработал раньше, чем кончился разбор', firedBeforeDone);
    forceEquipmentXmlParseMode('inline');
    fired = false;
    setTimeout(() => { fired = true; }, 1);
    let firedInline: boolean = true;
    await parseEquipmentXmlOnce(VEZA_SAMPLE_XML, {}, { validate: true }).then(() => { firedInline = fired; });
    ok('на месте (для сравнения): разбор держит поток, таймер ждёт', !firedInline);
  }

  console.log('3. Битый XML — один отказ и в потоке, и на месте');
  for (const mode of ['worker', 'inline'] as const) {
    forceEquipmentXmlParseMode(mode);
    const e = await caught(() => parseEquipmentXmlOnce('<Root><a></Root>', {}, { validate: true }));
    ok(`${mode}: 400 «XML повреждён»`, e?.status === 400 && e?.message === INVALID_XML_TEXT, [e?.status, e?.message]);
  }

  console.log('4. Сбой разбора выгрузки ВЕРОСА называется (E17)');
  {
    // Похоже на выгрузку САПР, но в конце состава незакрытая кавычка атрибута:
    // разбор ВЕРОСА падает, а общий разбор раньше молча отдавал «установок нет»
    const broken = VEZA_SAMPLE_XML.replace('</Structure>', '<N1 cfnAmount="1></Structure>');
    for (const mode of ['worker', 'inline'] as const) {
      forceEquipmentXmlParseMode(mode);
      const e = await caught(() => parseEquipmentXmlOnce(broken, {}));
      ok(`${mode}: отказ VezaParseError, а не пустой итог`, e instanceof VezaParseError && e.status === 400, [e?.name, e?.message]);
      ok(`${mode}: в тексте сказано, что это выгрузка ВЕРОСА, и названа причина`, /выгрузку ВЕРОСА/.test(e?.message || '') && /около знака \d/.test(e?.message || '') && !/readTagExp|Context/.test(e?.message || ''), e?.message);
    }
    // Выгрузка САПР без установок — пустой итог, причину называет noUnitsReason; общий разбор не нужен
    forceEquipmentXmlParseMode('inline');
    const noUnits = VEZA_SAMPLE_XML.replace(/cadUnitFolder/g, 'cadOtherFolder');
    const r = await parseEquipmentXmlOnce(noUnits, {});
    ok('без установок — пустой итог', r.units.length === 0);
    ok('и своя причина словами', /ни одной установки/.test(noUnitsReason(noUnits)));
  }

  console.log('5. Маленький файл — на месте');
  {
    forceEquipmentXmlParseMode(null);
    ok('образец меньше порога', Buffer.byteLength(VEZA_SAMPLE_XML) < INLINE_PARSE_BYTES);
    let fired = false;
    setTimeout(() => { fired = true; }, 1);
    let firedSmall: boolean = true;
    await parseEquipmentXmlOnce(VEZA_SAMPLE_XML, {}).then(() => { firedSmall = fired; });
    ok('маленький файл разобран без потока', !firedSmall);
  }

  console.log(failed === 0 ? '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ' : `\nПРОВАЛОВ: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
})();
