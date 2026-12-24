/**
 * Файлы компьютера в Офисе: запись без потерь (server/diskOffice/store.ts).
 * Работает во временной папке, сервер и база не нужны.
 */
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'lkin-disk-'));
process.env.LKIN_DATA_DIR = join(home, 'data');
const desk = join(home, 'Рабочий стол');
mkdirSync(desk, { recursive: true });
process.env.LKIN_DESKTOP_DIR = desk;

let ok = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { ok++; return; }
  fail++; console.error(`✗ ${name}\n   получено ${JSON.stringify(got)}\n   ожидалось ${JSON.stringify(want)}`);
};
const code = async (fn: () => Promise<unknown>): Promise<string> => { try { await fn(); return 'прошло'; } catch (e: any) { return String(e?.code || e?.message); } };

(async () => {
  const s = await import('../server/diskOffice/store');
  const { resolveDisk } = await import('../server/diskOffice/resolve');
  const { blankDocx, blankXlsx } = await import('../src/lib/blankFiles');
  const { buildDocx } = await import('../src/lib/docxWrite');
  const doc = (text: string) => Buffer.from(buildDocx([{ kind: 'para', text }]));
  const one = doc('Первая'), two = doc('Вторая редакция, длиннее первой'), three = doc('Третья');
  const list = () => readdirSync(desk).sort();

  // ── создание ──
  const a = await s.createDisk(desk, 'Акт приёмки №5.docx', one);
  const b = await s.createDisk(desk, 'Акт приёмки №5.docx', two);
  eq('русское имя сохраняется, занятое получает номер', [a.name, b.name], ['Акт приёмки №5.docx', 'Акт приёмки №5 (2).docx']);
  eq('первый файл не затёрт', readFileSync(a.path).equals(one), true);
  eq('рядом нет ничего лишнего', list(), ['Акт приёмки №5 (2).docx', 'Акт приёмки №5.docx']);
  eq('имена, которых Windows не примет', [s.cleanName('a/b:c?.docx', 'x'), s.cleanName('CON.docx', 'x'), s.cleanName('отчёт. ', 'x'), s.cleanName('', 'Новый.docx')], ['a_b_c_.docx', '_CON.docx', 'отчёт', 'Новый.docx']);
  eq('папки нет', await code(() => s.createDisk(join(desk, 'нет'), 'x.docx', one)), 'NOT_FOUND');

  // ── запись ──
  const base = s.sha256(one);
  const inode = statSync(a.path).ino;
  const w = await s.saveDisk(a.path, two, base);
  eq('записано то, что просили', [readFileSync(a.path).equals(two), w.sha256], [true, s.sha256(two)]);
  eq('это тот же файл, а не подмена', statSync(a.path).ino, inode);
  eq('прежнее содержимое в версиях', (await s.versionsOf(a.path)).length, 1);
  eq('версия — это прежние байты', (await s.versionBytes(a.path, (await s.versionsOf(a.path))[0].id)).equals(one), true);
  eq('короче прежнего: хвоста не остаётся', (await s.saveDisk(a.path, three, s.sha256(two)), readFileSync(a.path).equals(three)), true);
  eq('изменён в другом месте — не затираем', await code(() => s.saveDisk(a.path, one, base)), 'CHANGED');
  eq('файл после отказа прежний', readFileSync(a.path).equals(three), true);
  eq('то же содержимое — не запись', (await s.saveDisk(a.path, three, 'что угодно')).unchanged, true);
  eq('пустой результат не пишется', await code(() => s.saveDisk(a.path, Buffer.alloc(0), s.sha256(three))), 'EMPTY');
  eq('оборванный результат не пишется', await code(() => s.saveDisk(a.path, two.subarray(0, 200), s.sha256(three))), 'BAD_RESULT');
  eq('журнал за собой убран', readdirSync(join(home, 'data', 'office', 'journal')), []);
  const both = await Promise.all([code(() => s.saveDisk(a.path, one, s.sha256(three))), code(() => s.saveDisk(a.path, two, s.sha256(three)))]);
  eq('две записи разом: одна прошла, вторая увидела изменение', both, ['прошло', 'CHANGED']);
  await s.saveDisk(b.path, three, s.sha256(two), { auto: true });
  await s.saveDisk(b.path, one, s.sha256(three), { auto: true });
  eq('автосохранение не плодит версии', (await s.versionsOf(b.path)).length, 1);

  // ── открыт в Word ──
  const note = join(desk, '~$т приёмки №5.docx');
  const owner = Buffer.alloc(165);
  owner.writeUInt16LE(6, 54); owner.write('Иванов', 56, 'utf16le');
  writeFileSync(note, owner);
  // Вне Windows занятость видна только по пометке; в самой Windows решает занятость файла, она проверена ниже
  eq('видно, кто держит файл', await s.outsideLock(a.path, { platform: 'linux' }), { by: 'Иванов', program: 'Word' });
  eq('занятый файл не пишется', await code(() => s.saveDisk(a.path, three, s.sha256(one), { platform: 'linux' })), 'BUSY');
  eq('в Windows забытая пометка записи не мешает', await s.outsideLock(a.path, { platform: 'win32' }), null);
  rmSync(note);
  eq('имена пометок Word', [s.ownerNames('Отчёт за год.docx')[0], s.ownerNames('Письмо12.docx')[0], s.ownerNames('Акт.docx')[0]], ['~$чёт за год.docx', '~$сьмо12.docx', '~$Акт.docx']);

  // ── правки, которые не записались ──
  await s.putRescue(a.path, two, 'Файл открыт в Word', 'окно1');
  eq('правки сохранены отдельно', [(await s.rescueOf(a.path))?.why, (await s.rescueBytes(a.path)).equals(two)], ['Файл открыт в Word', true]);
  await s.saveDisk(a.path, three, s.sha256(one), { owner: 'окно2' });
  eq('чужая запись отложенного не стирает', (await s.rescueBytes(a.path)).equals(two), true);
  await s.putRescue(a.path, one, 'Файл открыт в Word', 'окно2');
  const kept = await Promise.all((await s.versionsOf(a.path)).map((v) => s.versionBytes(a.path, v.id)));
  eq('чужие отложенные правки ушли в прежние версии', kept.some((v) => v.equals(two)), true);
  await s.saveDisk(a.path, two, s.sha256(three), { owner: 'окно2' });
  eq('после удачной записи они не нужны', await s.rescueOf(a.path), null);

  // ── выключение посреди записи ──
  const journal = join(home, 'data', 'office', 'journal');
  const stage = (now: Buffer, before: Buffer, after: Buffer) => {
    writeFileSync(a.path, now);
    writeFileSync(join(journal, 'x.bin'), after); writeFileSync(join(journal, 'x.old'), before);
    writeFileSync(join(journal, 'x.json'), JSON.stringify({ path: a.path, before: s.sha256(before), after: s.sha256(after) }));
  };
  const cut = Math.floor(two.length / 2);
  stage(Buffer.concat([two.subarray(0, cut), one.subarray(cut)]), one, two);
  await s.recoverJournal();
  eq('полузаписанный файл доведён до конца', readFileSync(a.path).equals(two), true);
  stage(one, one, two);
  await s.recoverJournal();
  eq('запись не начиналась: файл прежний, правки предложены', [readFileSync(a.path).equals(one), !!(await s.rescueOf(a.path))], [true, true]);
  await s.dropRescue(a.path);
  stage(three, one, two);
  await s.recoverJournal();
  eq('файл за это время изменили: не трогаем, правки предложены', [readFileSync(a.path).equals(three), !!(await s.rescueOf(a.path))], [true, true]);
  await s.dropRescue(a.path);
  writeFileSync(join(journal, 'y.bin'), one);
  await s.recoverJournal();
  eq('журнал пуст', readdirSync(journal), []);

  // ── файл держит другая программа, как Word: только в самой Windows ──
  if (process.platform === 'win32') {
    const { spawn } = await import('node:child_process');
    const was = readFileSync(a.path);
    const script = `$f=[IO.File]::Open($env:LKIN_HOLD,'Open','ReadWrite','Read');[Console]::Out.WriteLine('held');[Console]::In.ReadLine()|Out-Null;$f.Close()`;
    const word = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, LKIN_HOLD: a.path }, stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise((r) => word.stdout.once('data', r));
    writeFileSync(note, owner);
    eq('занятость видна, и видно, кто держит', await s.outsideLock(a.path), { by: 'Иванов', program: 'Word' });
    rmSync(note);
    eq('без пометки занятость тоже видна', !!(await s.outsideLock(a.path)), true);
    eq('занятый файл открывается на просмотр', (await s.readDisk(a.path)).equals(was), true);
    eq('в занятый файл не пишем', await code(() => s.saveDisk(a.path, two, s.sha256(was))), 'BUSY');
    eq('он не изменён', readFileSync(a.path).equals(was), true);
    word.stdin.write('\n');
    await new Promise((r) => word.once('exit', r));
    eq('освободился — записано', (await s.saveDisk(a.path, two, s.sha256(was))).sha256, s.sha256(two));
  }

  // ── повреждённые ──
  eq('целые файлы целы', [s.damageOf('а.docx', Buffer.from(blankDocx())), s.damageOf('а.xlsx', Buffer.from(await blankXlsx())), s.damageOf('а.pdf', Buffer.from('%PDF-1.7\n…'))], ['', '', '']);
  eq('повреждённые узнаются', [s.damageOf('а.docx', Buffer.from('привет')), s.damageOf('а.xlsx', one.subarray(0, 300)), s.damageOf('а.pdf', Buffer.from('нет'))], ['damaged', 'damaged', 'damaged']);
  eq('файл с паролем узнаётся', s.damageOf('а.xlsx', Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)])), 'encrypted');

  // ── границы ──
  writeFileSync(join(home, 'чужое.txt'), 'x');
  eq('за корень не выйти', await code(() => resolveDisk({ rootId: 'desktop', relativePath: '../чужое.txt' })), 'EINVAL');
  eq('незнакомый корень', await code(() => resolveDisk({ rootId: 'x', relativePath: 'a' })), 'NO_ROOT');
  eq('чужие служебные имена версий', await code(() => s.versionBytes(a.path, '../../x')), 'NOT_FOUND');
  if (process.getuid?.() !== 0) {
    chmodSync(a.path, 0o444);
    eq('файл только для чтения', (await resolveDisk({ rootId: 'desktop', relativePath: a.name })).writable, false);
  }

  chmodSync(a.path, 0o666);
  rmSync(home, { recursive: true, force: true });
  console.log(`\n${ok} проверок пройдено, ${fail} провалено`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
