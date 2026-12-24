/**
 * Папка портабла: то, что администратор один раз даёт сотруднику. Дальше она обновляется сама.
 *
 * Внутри уже есть своя Node.js, поэтому на компьютере ничего ставить не нужно. Запускает её
 * подписанный node.exe, а не собственный exe: неподписанный Windows и антивирусы останавливают.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { KEY_FILE, layerDir, READY_FILE, removeDir, versionDir } from './local.js';
import { ReleaseError } from './types.js';

/** Только латиница: cmd.exe читает файл в кодировке системы, до любых переключений */
const command = (action: string, pause: string) => [
  '@echo off', 'setlocal', 'chcp 65001 >nul', 'title LK-in', 'set "P=%~dp0program"', 'set "N="', 'set "V="',
  'if exist "%P%\\runtime.txt" set /p N=<"%P%\\runtime.txt"', 'if exist "%P%\\version.txt" set /p V=<"%P%\\version.txt"',
  'if not exist "%P%\\layers\\%N%\\node.exe" (', '  echo LK-in: files are missing. Extract the whole ZIP or copy the LK-in folder again.', '  echo If an antivirus removed them, restore the files from its quarantine.', '  pause', '  exit /b 1', ')',
  `"%P%\\layers\\%N%\\node.exe" "%P%\\versions\\%V%\\apps\\lkin\\scripts\\lkin-portable.cjs" ${action}`,
  pause, '',
].join('\r\n');
const onError = 'if errorlevel 1 pause';

const README = `LK-in — рабочее место сотрудника ВЕЗА

Запустить: LK-in.cmd. Ставить ничего не нужно, права администратора не нужны.
Остановить: STOP.cmd (закрытое окно программу не останавливает).
Вернуть прежнюю версию, если новая работает плохо: BACK.cmd.

Держите папку на диске компьютера. С флешки и сетевой папки программа тоже
запускается, но сначала один раз копирует себя на компьютер.
Папку можно перенести: сначала STOP.cmd, потом перенос.

data — настройки этого компьютера, logs — журналы. Обновления их не трогают.
Документы и проекты лежат в общей базе, а не здесь.
`;

/** `id` — версия, уже собранная и проверенная на этом компьютере. `publicKey` — ключ обновлений, если он есть. */
export async function writePortable(id: string, out: string, publicKey: string | null): Promise<void> {
  const info = JSON.parse(await fsp.readFile(path.join(versionDir(id), READY_FILE), 'utf8').catch(() => 'null'));
  if (!info) throw new ReleaseError('Этой версии на этом компьютере нет. Соберите её заново.', 'missing');
  const next = `${out}.new`, program = path.join(next, 'program');
  await removeDir(next);
  await fsp.mkdir(path.join(program, 'layers'), { recursive: true });
  for (const sha of info.layers) if (fs.existsSync(layerDir(sha))) await fsp.cp(layerDir(sha), path.join(program, 'layers', sha), { recursive: true });
  // Без ссылок: ZIP и флешка их не сохранят, на месте их поставит оболочка
  await fsp.cp(versionDir(id), path.join(program, 'versions', id), { recursive: true, filter: async (f) => !(await fsp.lstat(f)).isSymbolicLink() });
  await fsp.writeFile(path.join(program, 'active.json'), JSON.stringify({ id, build: info.build, version: info.version, state: 'ok', tries: 0, previous: null }));
  await fsp.writeFile(path.join(program, 'runtime.txt'), info.runtime);
  await fsp.writeFile(path.join(program, 'version.txt'), id);
  if (publicKey) await fsp.writeFile(path.join(program, KEY_FILE), JSON.stringify({ publicKey }));
  await fsp.writeFile(path.join(next, 'LK-in.cmd'), command('start', onError));
  await fsp.writeFile(path.join(next, 'STOP.cmd'), command('stop', onError));
  await fsp.writeFile(path.join(next, 'BACK.cmd'), command('back', 'pause'));
  await fsp.writeFile(path.join(next, 'Прочтите.txt'), '\uFEFF' + README.replace(/\n/g, '\r\n'));
  await removeDir(out);
  await fsp.rename(next, out);
}
