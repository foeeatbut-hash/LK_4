/**
 * Выгрузки — настоящие файлы на компьютере, а не записи в базе.
 *
 * Правило: любая выгрузка для человека кладётся через saveNewFile
 * (src/lib/officeFiles.ts) в папку, открытую в Проводнике, а без неё на рабочий
 * стол, и сразу открывается. Первая часть прогоняет это на временной папке через
 * настоящий код сервера, вторая смотрит по исходникам, что каждое место зовёт
 * общий путь, а «Excel» и «Word» — настоящие форматы.
 *
 * Запуск: npx tsx scripts/test-exports.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'lkin-exports-'));
const desk = join(home, 'desk');
mkdirSync(join(desk, 'Отчёты'), { recursive: true });
process.env.LKIN_DATA_DIR = join(home, 'data');
process.env.LKIN_DESKTOP_DIR = desk;

let failed = 0;
const check = (name: string, cond: boolean) => {
  if (cond) return;
  failed++;
  console.error(`  ✗ ${name}`);
};

const src = (p: string) => readFileSync(p, 'utf8');

async function realFiles() {
  console.log('Файл ложится на компьютер');
  const { default: express } = await import('express');
  const { registerDiskOfficeRoutes } = await import('../server/diskOffice/routes');
  const { useWorkFolderStore } = await import('../src/store/workFolderStore');
  const { saveNewFile } = await import('../src/lib/officeFiles');
  const { toXlsx } = await import('../src/lib/exchange');
  const app = express();
  app.use((req, _res, next) => { (req as any).authUser = { id: 'u1' }; next(); });
  registerDiskOfficeRoutes(app);
  const server = await new Promise<import('node:http').Server>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const real = globalThis.fetch;
  globalThis.fetch = ((url: any, init: any) => real(String(url).startsWith('/') ? base + url : url, init)) as typeof fetch;
  const opened = (rootId: string, relativePath: string) => useWorkFolderStore.getState().report('w1', { folderId: null, rootId, relativePath, name: 'Папка', path: 'Папка', writable: true, reason: '' });
  try {
    const book = await toXlsx(['Тег', 'Имя'], [['10LAB', 'Датчик']], 'Теги');
    const first = await saveNewFile(book, 'Теги.xlsx');
    check('без открытой папки — на рабочем столе, те же байты', readFileSync(join(desk, 'Теги.xlsx')).equals(Buffer.from(book as any)));
    check('человеку названо место', first.said === 'Файл «Теги.xlsx» сохранён: Рабочий стол');
    check('открывается сам файл с диска', !!first.href?.startsWith('/office-sheet?root=desktop&path='));
    check('занятое имя не затирается', (await saveNewFile(book, 'Теги.xlsx')).name === 'Теги (2).xlsx');
    opened('desktop', 'Отчёты');
    const inFolder = await saveNewFile(book, 'Теги.xlsx');
    check('в открытую в Проводнике папку', readdirSync(join(desk, 'Отчёты')).join() === 'Теги.xlsx' && inFolder.said.endsWith('Рабочий стол › Отчёты'));
    opened('srv-shared', 'x');
    check('место в базе — не папка компьютера: рабочий стол', (await saveNewFile(book, 'Общие.xlsx')).said.endsWith(': Рабочий стол'));
    opened('desktop', 'Удалённая');
    const lost = await saveNewFile(book, 'Пропала.xlsx');
    check('папка пропала: файл на столе и причина сказана', readdirSync(desk).includes('Пропала.xlsx') && lost.said.includes('записать нельзя'));
    check('для CSV редактора нет, файл всё равно на месте', (await saveNewFile(new TextEncoder().encode('a;b'), 'a.csv')).href === null && readdirSync(desk).includes('a.csv'));
  } finally { globalThis.fetch = real; server.close(); rmSync(home, { recursive: true, force: true }); }
}

console.log('Каждая выгрузка идёт общим путём');
for (const [p, from] of [
  ['src/components/vdr/VdrPanel.tsx', 'const exportXlsx'], ['src/screens/BuilderScreen.tsx', 'const exportList'],
  ['src/components/builder/IssuePanel.tsx', 'const excel'], ['src/components/tags/Dialogs.tsx', 'const file = await saveNewFile'],
  ['src/screens/ProcurementManagement.tsx', "'Закупки')"], ['src/screens/NotesManagement.tsx', 'const handleExportNote'],
] as const) {
  const text = src(p);
  const at = text.indexOf(from);
  const body = text.slice(at, at + 1400);
  check(`${p}: saveNewFile и место словами`, at >= 0 && /saveNewFile\(/.test(body) && /(made|file)\.said/.test(body));
}
{
  const vdr = src('server/routes/vdr.ts');
  check('книгу ВДР сервер отдаёт окну, а не кладёт в базу', !/createFileFromBytes|exportsHome/.test(vdr));
}

console.log('Помощник — «выгрузить в Excel/Word»');
{
  const table = src('src/guide/support/tableExport.ts');
  check('Excel собирается книгой (xlsx), а не CSV под её именем', /XLSX\.write\(/.test(table) && !/toCsv|text\/csv/.test(table));
  check('Word — настоящий .docx (buildDocx), а не HTML под .doc', /buildDocx\(/.test(table));
  check('HTML под видом .doc не осталось', !/application\/msword/.test(table) && !table.includes(".doc'"));
  check('модуль без DOM-скачивания — только байты и имя наружу', !/document\.createElement\('a'\)/.test(table));

  // Скачивание ушло из хранилища помощника в ответ Flux Guide: оттуда файл кладётся и открывается
  const view = src('src/components/guide/AnswerView.tsx');
  const at = view.indexOf('exportTableToExcel(');
  const body = view.slice(Math.max(0, at - 900), at + 900);
  check('файл кладётся saveNewFile и открывается', /saveNewFile\(/.test(body) && /saved\.href/.test(body));
}

void realFiles().catch((e) => { failed++; console.error(e); }).then(() => {
  console.log(failed ? `\nПровалов: ${failed}` : '\nВсё верно');
  process.exit(failed ? 1 : 0);
});
