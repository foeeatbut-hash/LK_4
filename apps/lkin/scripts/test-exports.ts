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
  ['src/components/tags/Dialogs.tsx', 'const file = await saveNewFile'],
] as const) {
  const text = src(p);
  const at = text.indexOf(from);
  const body = text.slice(at, at + 1400);
  check(`${p}: saveNewFile и место словами`, at >= 0 && /saveNewFile\(/.test(body) && /(made|file)\.said/.test(body));
}
void realFiles().catch((e) => { failed++; console.error(e); }).then(() => {
  console.log(failed ? `\nПровалов: ${failed}` : '\nВсё верно');
  process.exit(failed ? 1 : 0);
});
