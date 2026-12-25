/** Один помощник Windows на программу: корзина, миниатюры, «Открыть с помощью», классическое меню. */
import { NativeShellHost } from './native/shellHost.js';
import { hiddenHost } from './native/hiddenSource.js';
import { locatePath } from './places.js';
import { locateRef } from './resolve.js';
import { ShellCommands } from './shellCommands.js';

export const shellHost = new NativeShellHost();
/** Миниатюры и свойства считаются отдельно: тяжёлая картинка не должна задерживать удаление и меню. */
const pictures = new NativeShellHost();
export const shell = new ShellCommands({
  refForShellPath: locatePath,
  filename: async (ref) => (await locateRef(ref)).path,
}, shellHost, {}, pictures);
export function closeShell(): void { hiddenHost.close(); void shellHost.close(); void pictures.close(); }
