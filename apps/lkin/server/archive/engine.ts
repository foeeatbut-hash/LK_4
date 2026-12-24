import { execFile as execFileCb, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { parse7zListing, type ArchiveEntry } from './safety.js';

const requireFromApp = createRequire(join(process.cwd(), 'package.json'));
const MAX_STDOUT = 16 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
/** Список на 50 000 имён с длинными русскими путями занимает десятки мегабайт */
const MAX_LISTING = 64 * 1024 * 1024;

export function archiveEnginePath(): string {
  const resources = process.env.FLUX_RESOURCES_PATH;
  const bundled = resources && join(resources, 'archive', process.platform === 'win32' ? '7z.exe' : '7zz');
  if (bundled && existsSync(bundled)) return bundled;
  const pkg = requireFromApp('7zip-bin-full') as { path7z?: string };
  const path = pkg.path7z;
  if (!path) throw new Error('Архивный движок не установлен для этой платформы');
  return path;
}

/**
 * Пароль архива — через stdin, а не ключом `-p<пароль>` (C21, S23): аргументы процесса
 * видны всем на сервере (`ps`, диспетчер задач). Без ключа -p 7-Zip сам спрашивает
 * пароль у зашифрованного архива при чтении (l, t, x), а при создании (a) его
 * просит голый ключ `-p` (его ставит вызывающий). Строка уходит в stdin всегда:
 * без пароля — пустая, и зашифрованный архив сразу отвечает «неверный пароль»,
 * а не ждёт ввода до лимита времени. `-sccUTF-8` — кодировка консоли, иначе
 * кириллица в пароле на Windows читалась бы в кодовой странице OEM.
 */
export function withConsoleUtf8(args: string[]): string[] {
  if (!args.length || args.includes('-sccUTF-8')) return [...args];
  return [args[0], '-sccUTF-8', ...args.slice(1)];
}
const passwordLine = (password?: string) => `${password ?? ''}\n`;
export function passwordProblem(password?: string): string {
  return password !== undefined && /[\u0000\r\n]/.test(password) ? 'Некорректный пароль архива' : '';
}

export async function run7z(args: string[], options: { cwd?: string; timeout?: number; password?: string; maxBuffer?: number } = {}): Promise<string> {
  try {
    if (passwordProblem(options.password)) throw new Error(passwordProblem(options.password));
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFileCb(archiveEnginePath(), withConsoleUtf8(args), {
        cwd: options.cwd,
        timeout: options.timeout || TIMEOUT_MS,
        maxBuffer: options.maxBuffer || MAX_STDOUT,
        windowsHide: true,
        encoding: 'utf8',
      }, (error, out, err) => {
        if (error) { Object.assign(error, { stdout: out, stderr: err }); reject(error); return; }
        resolve(String(out || ''));
      });
      // Процесс мог закончиться, не прочитав stdin (архив без пароля): обрыв канала — не ошибка
      child.stdin?.on('error', () => {});
      child.stdin?.end(passwordLine(options.password));
    });
    return stdout;
  } catch (error: any) {
    if (String(error?.message || '') === 'Некорректный пароль архива') throw error;
    const output = `${error?.stdout || ''}\n${error?.stderr || ''}`.toLowerCase();
    if (/wrong password|password is incorrect|can not open encrypted archive|data error in encrypted file/.test(output)) {
      throw new Error('Пароль неверен или архив повреждён');
    }
    if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('В архиве слишком много элементов');
    if (error?.killed || error?.code === 'ETIMEDOUT') throw new Error('Операция с архивом превысила лимит времени');
    if (error?.code === 'ENOENT') throw new Error('Архивный движок недоступен');
    if (/can not open file as archive|is not archive|unexpected end of archive|headers error/.test(output)) {
      throw new Error('Архив повреждён или имеет неподдерживаемый формат');
    }
    // Не отдаём имя файла, пароль, временный путь или вывод утилиты.
    throw new Error('Не удалось обработать архив');
  }
}

export async function listArchive(file: string, password?: string, timeoutMs = TIMEOUT_MS): Promise<ArchiveEntry[]> {
  const args = ['l', '-slt', '-sccUTF-8', '--', file];
  const output = await run7z(args, { timeout: timeoutMs, password, maxBuffer: MAX_LISTING });
  if (/^Volumes = [2-9]\d*$/m.test(output)) throw new Error('Многотомные архивы пока не поддерживаются');
  return parse7zListing(output);
}

/** Extract with a live filesystem budget: archive metadata can understate output size. */
export async function run7zBounded(
  args: string[], root: string, limits = { bytes: 512 * 1024 * 1024, entries: 5000, timeoutMs: TIMEOUT_MS }, password?: string,
): Promise<string> {
  if (passwordProblem(password)) throw new Error(passwordProblem(password));
  return new Promise((resolve, reject) => {
    const child = spawn(archiveEnginePath(), withConsoleUtf8(args), { cwd: root, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    // Пароль — через stdin, не в аргументах (см. run7z)
    child.stdin.on('error', () => {});
    child.stdin.end(passwordLine(password));
    let stdout = ''; let stderr = ''; let stopped = false; let finished = false;
    const stop = (reason: string) => {
      if (finished || stopped) return;
      stopped = true;
      clearTimeout(timer);
      clearInterval(meter);
      child.kill();
      reject(new Error(reason));
    };
    const timer = setTimeout(() => stop('Операция с архивом превысила лимит времени'), limits.timeoutMs);
    let meterBusy = false; let nextMeter = 0;
    const meter = setInterval(async () => {
      if (meterBusy || stopped || finished || performance.now() < nextMeter) return;
      meterBusy = true; const from = performance.now();
      try {
        let bytes = 0; let count = 0;
        const walk = async (dir: string): Promise<void> => {
          for (const item of await readdir(dir, { withFileTypes: true })) {
            const path = join(dir, item.name); const stat = await lstat(path);
            if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) throw new Error('Архив содержит ссылки; распаковка запрещена');
            if (stat.isDirectory()) { count++; await walk(path); }
            else if (stat.isFile()) { bytes += stat.size; count++; }
            if (bytes > limits.bytes) throw new Error('Распакованный архив превышает предел 512 МБ');
            if (count > limits.entries) throw new Error('В архиве слишком много элементов');
          }
        };
        await walk(root);
      } catch (err: any) { stop(err?.message || 'Распаковка превышает допустимый размер'); }
      // Обход десятков тысяч файлов не должен занимать всё время распаковки
      finally { meterBusy = false; nextMeter = performance.now() + 4 * (performance.now() - from); }
    }, 50);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > MAX_STDOUT) stop('Слишком большой ответ архивного движка');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > MAX_STDOUT) stop('Слишком большой ответ архивного движка');
    });
    child.on('error', () => stop('Архивный движок недоступен'));
    child.on('close', (code) => {
      finished = true; clearTimeout(timer); clearInterval(meter);
      if (stopped) return;
      if (code === 0) resolve(stdout);
      else {
        const output = `${stdout}\n${stderr}`.toLowerCase();
        if (/wrong password|password is incorrect|data error in encrypted file/.test(output)) reject(new Error('Пароль неверен или архив повреждён'));
        else reject(new Error('Архив повреждён или имеет неподдерживаемый формат'));
      }
    });
  });
}
