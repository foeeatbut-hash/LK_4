/**
 * Переводчик: защита выгрузки памяти и разбора файлов.
 *
 *  1. Код языка памяти — только ru/en/zh (C2). Раньше он шёл в атрибут
 *     xml:lang выгрузки TMX как есть, и запись с языком
 *     `ru"/><h:script …>` превращала выгрузку в страницу со скриптом.
 *     Атрибуты теперь ещё и экранируются.
 *  2. Части docx/xlsx распаковываются с подсчётом байтов и обрываются на
 *     пределе (C7): маленький архив, разжимаемый в гигабайты, больше не
 *     забивает память сервера.
 *
 * Запуск: npx tsx scripts/test-translate-guard.ts
 */
import JSZip from 'jszip';
import { buildTmx, parseTmx, tmLang, TM_LANGS } from '../src/translate/tmx';
import { listFileSegments, readPartLimited, UnpackTooLarge } from '../server/translateFile';

let failed = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  if (cond) { console.log(`  ✓ ${name}`); return; }
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got)}`}`);
};

async function main() {
  console.log('C2: язык памяти и выгрузка TMX');
  check('список языков — ru, en, zh', TM_LANGS.join(',') === 'ru,en,zh');
  check('известный язык принимается, регистр не важен', tmLang('EN') === 'en' && tmLang(' zh ') === 'zh');
  const evil = 'ru"/><h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script><tuv xml:lang="ru';
  check('чужая строка вместо языка не принимается', tmLang(evil) === '' && tmLang('de') === '' && tmLang(evil, 'ru') === 'ru');

  const xml = buildTmx([
    { src: 'Вентилятор', dst: 'Fan', from: evil as any, to: 'en' },
    { src: 'Клапан', dst: 'Damper', from: 'ru', to: 'en' },
  ]);
  check('запись с поддельным языком в выгрузку не попадает', !xml.includes('h:script') && !xml.includes('Вентилятор'), xml);
  check('обычная запись выгружается', xml.includes('<seg>Клапан</seg>') && xml.includes('xml:lang="ru"'));
  check('srclang — из первой годной записи', /srclang="ru"/.test(xml));
  check('выгрузка читается обратно', parseTmx(xml).some((e) => e.src === 'Клапан' && e.dst === 'Damper'));
  const onlyEvil = buildTmx([{ src: 'a', dst: 'b', from: evil as any, to: evil as any }]);
  check('выгрузка из одних поддельных записей — без вставки в srclang', !onlyEvil.includes('script') && /srclang="ru"/.test(onlyEvil), onlyEvil);
  const quoted = buildTmx([{ src: 'размер "А" & <Б>', dst: "size 'A'", from: 'ru', to: 'en' }]);
  check('кавычки, амперсанд и скобки в тексте экранируются', quoted.includes('&quot;А&quot; &amp; &lt;Б&gt;') && quoted.includes('&apos;A&apos;'), quoted);

  console.log('C7: распаковка docx/xlsx с пределом');
  const z = new JSZip();
  z.file('word/document.xml', `<w:document><w:body><w:p><w:r><w:t>Приточная установка для склада</w:t></w:r></w:p>${' '.repeat(3_000_000)}</w:body></w:document>`);
  const docx = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  check('архив маленький, а распакованная часть большая', docx.length < 100_000 && docx.length > 0, docx.length);
  const ok = await listFileSegments(docx, 'docx');
  check('в пределах — файл разбирается как раньше', ok.segments.length === 1 && ok.segments[0].text.includes('Приточная'), ok.segments);
  let refused: any = null;
  try { await listFileSegments(docx, 'docx', { part: 1_000_000, total: 10_000_000 }); } catch (e) { refused = e; }
  check('часть больше предела — отказ с понятным текстом, а не распаковка целиком', refused instanceof UnpackTooLarge && refused.status === 413 && /слишком велик/.test(refused.message), refused?.message);
  refused = null;
  try { await listFileSegments(docx, 'docx', { part: 10_000_000, total: 1_000_000 }); } catch (e) { refused = e; }
  check('общий предел на все части тоже соблюдается', refused instanceof UnpackTooLarge, refused?.message);

  // Объявленному размеру не верим: подделываем его в загруженном архиве
  const loaded = await JSZip.loadAsync(docx);
  (loaded.file('word/document.xml') as any)._data.uncompressedSize = 10;
  refused = null;
  try { await readPartLimited(loaded, 'word/document.xml', 1_000_000); } catch (e) { refused = e; }
  check('заниженный в архиве размер не обманывает подсчёт', refused instanceof UnpackTooLarge, refused?.message);

  if (failed) { console.error(`\nПроверки переводчика: ${failed} не прошли`); process.exit(1); }
  console.log('\nПроверки защиты переводчика прошли');
}

main().catch((e) => { console.error(e); process.exit(1); });
