/**
 * Имена рабочих столов: свои у каждого сотрудника и переживают перезагрузку (U12).
 * На LK_3 `restoredDesks` не вызывался: после входа всегда один «Стол 1», а окна
 * со второго стола оказывались на столе, которого нет.
 */
import assert from 'node:assert/strict';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};

async function main() {
  const { useStore } = await import('../src/store/store');
  const { useWindowStore, desksForWindows } = await import('../src/store/windowStore');
  let n = 0;
  const ok = (c: unknown, what: string) => { assert.ok(c, what); n++; };

  useStore.setState({ user: { id: 'a', name: 'А', symbol: 'a', role: 'USER' } as any });
  useWindowStore.getState().addDesk();
  useWindowStore.getState().renameDesk(1, 'Расчёты');
  ok(JSON.parse(mem.get('flux_desks_a') || '[]')[1] === 'Расчёты', 'столы пишутся под ключом сотрудника');
  ok(!mem.has('flux_desks'), 'общий ключ не пишется');

  useStore.setState({ user: null } as any);
  ok(useWindowStore.getState().desks.length === 1, 'после выхода — один стол по умолчанию');
  useStore.setState({ user: { id: 'b', name: 'Б', symbol: 'b', role: 'USER' } as any });
  ok(useWindowStore.getState().desks.length === 1 && useWindowStore.getState().desks[0] === 'Стол 1', 'другой сотрудник не получает чужие столы');

  useStore.setState({ user: { id: 'a', name: 'А', symbol: 'a', role: 'USER' } as any });
  ok(useWindowStore.getState().desks[1] === 'Расчёты', 'свои имена столов вернулись после повторного входа');

  ok(desksForWindows(['Стол 1'], [{ desk: 0 }, { desk: 2 }]).length === 3, 'окна с третьего стола — столов добавляется до трёх');
  console.log(`✓ рабочие столы: ${n} проверок пройдено`);
}
main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
