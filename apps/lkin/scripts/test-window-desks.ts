/**
 * Окна и имена столов — свои у каждого сотрудника и переживают перезапуск (U12);
 * раскладка прежних версий переезжает один раз и достаётся только своему хозяину.
 */
import assert from 'node:assert/strict';

const mem = new Map<string, string>([
  ['pdm_session_user', JSON.stringify({ id: 'a' })],
  ['flux_windows', JSON.stringify([
    { id: 'draft-window', path: '/registry', href: '/registry?tab=unsaved', desk: 1, x: 240, y: 80, w: 900, h: 600, z: 3, minimized: false, maximized: false, restore: null },
    { id: 'hidden-window', path: '/projects', href: '/projects?tab=recent', desk: 2, x: 40, y: 120, w: 800, h: 500, z: 4, minimized: true, maximized: false, restore: null },
  ])],
]);
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
const rows: Record<string, any> = {};
let who = '';
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const reply = (status: number, body: any) => ({ ok: status < 300, status, json: async () => body });
  const mine = (rows[who] ||= {});
  const part = /\/shell\/([\w-]+)$/.exec(url)?.[1];
  if (!part) return reply(200, { parts: JSON.parse(JSON.stringify(mine)) });
  const { version, value } = JSON.parse(init.body);
  if ((mine[part]?.version || 0) !== version) return reply(409, { current: mine[part] });
  mine[part] = { version: version + 1, value };
  return reply(200, { version: version + 1 });
};

async function main() {
  const { useStore } = await import('../src/store/store');
  const { useWindowStore, desksForWindows } = await import('../src/store/windowStore');
  const { shell } = await import('../src/lib/shell');
  let n = 0;
  const ok = (c: unknown, what: string) => { assert.ok(c, what); n++; };
  const enter = async (id: string | null) => {
    await shell.flush(); who = id || '';
    useStore.setState({ user: id ? { id, name: id, symbol: id, role: 'USER' } : null } as any);
    await new Promise((r) => setTimeout(r, 30)); await shell.flush();
  };
  const st = useWindowStore.getState;

  await enter('a');
  ok(st().windows.length === 2 && st().windows.every((w) => w.desk === 0), 'окна прежней версии переехали на один стол');
  const draft = st().windows.find((w) => w.id === 'draft-window')!;
  ok(draft.href === '/registry?tab=unsaved' && draft.x === 240, 'с документом и местом');
  ok(st().windows.find((w) => w.id === 'hidden-window')!.minimized, 'свёрнутое осталось свёрнутым');
  ok(rows.a.windows.value.windows.length === 2, 'и записаны в общую базу');
  st().addDesk(); st().renameDesk(1, 'Расчёты');

  await enter(null);
  ok(st().desks.length === 1 && !st().windows.length, 'после выхода — пустой стол');
  await enter('b');
  ok(st().desks[0] === 'Стол 1' && st().desks.length === 1 && !st().windows.length, 'другой сотрудник чужого не получает');

  mem.clear();
  await enter('a');
  ok(st().desks[1] === 'Расчёты' && st().windows.length === 2, 'на чистом компьютере — свой стол');

  // Файл с диска одного компьютера на другом не открыть, но и терять его окно нельзя
  rows.a.windows = { version: 50, value: { windows: [{ id: 'far', path: '/windows-file', href: '/windows-file?root=X&path=a.docx', pc: 'другой', x: 0, y: 0, w: 700, h: 500, z: 1 }] } };
  mem.clear();
  await enter(null); await enter('a');
  ok(!st().windows.length, 'окно с файлом другого компьютера здесь не показано');
  st().openAnother('/explorer'); await shell.flush();
  ok(rows.a.windows.value.windows.some((w: any) => w.id === 'far') && rows.a.windows.value.windows.length === 2, 'но из раскладки не пропало');

  ok(desksForWindows(['Стол 1'], [{ desk: 0 }, { desk: 2 }]).length === 3, 'окна с третьего стола — столов добавляется до трёх');
  console.log(`✓ окна и столы: ${n} проверок пройдено`);
  process.exit(0);
}
main().catch((e) => { console.error('✗', e); process.exit(1); });
