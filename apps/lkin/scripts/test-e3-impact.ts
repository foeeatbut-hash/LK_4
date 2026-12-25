/**
 * Что загрузка файлов в «Оборудование» задевает в схемах E3 (docs/e3-integration.md, 9.4):
 * одно уведомление на загрузку тому, кто выгружал. База подставная: делегаты с теми же вызовами.
 *
 * Запуск: npx tsx scripts/test-e3-impact.ts
 */
import { boundElements, notifyExporters } from '../server/e3Impact';

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed++;
  console.error(`  ✗ ${name} — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`);
};

const match = (r: any, w: any = {}) => Object.entries(w).every(([k, v]: [string, any]) => (v && typeof v === 'object' && 'in' in v ? v.in.includes(r[k]) : r[k] === v));
const db = (extra: Record<string, any[]> = {}) => {
  const rows: Record<string, any[]> = {
    e3Project: [{ id: 'P1', fluxProjectId: 'F1', name: 'Корпус 3 — ВК' }, { id: 'P2', fluxProjectId: 'F1', name: 'Корпус 4' }, { id: 'P3', fluxProjectId: 'F2', name: 'Чужой' }],
    e3Binding: [
      { e3ProjectId: 'P1', elementId: 'a', state: 'PLACED' }, { e3ProjectId: 'P1', elementId: 'b', state: 'PLACED' }, { e3ProjectId: 'P1', elementId: 'c', state: 'DETACHED' },
      { e3ProjectId: 'P2', elementId: 'a', state: 'PLACED' }, { e3ProjectId: 'P3', elementId: 'z', state: 'PLACED' },
    ],
    e3Export: [
      { e3ProjectId: 'P1', by: 'kip1', state: 'DONE', at: 2 }, { e3ProjectId: 'P1', by: 'old', state: 'DONE', at: 1 }, { e3ProjectId: 'P1', by: 'run', state: 'RUNNING', at: 3 },
      { e3ProjectId: 'P2', by: 'kip2', state: 'DONE', at: 1 },
    ],
    notification: [], ...extra,
  };
  const d = (n: string) => ({
    findMany: async ({ where }: any = {}) => rows[n].filter((r) => match(r, where)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    create: async ({ data }: any) => { rows[n].push(data); return data; },
  });
  return { rows, client: { e3Project: d('e3Project'), e3Binding: d('e3Binding'), e3Export: d('e3Export'), notification: d('notification') } };
};

(async () => {
  console.log('Что стоит в схеме');
  const { rows, client } = db();
  eq('в схеме — только PLACED этого проекта Flux', (await boundElements(client, 'F1')).map((b) => `${b.e3ProjectId}:${b.elementId}`), ['P1:a', 'P1:b', 'P2:a']);
  eq('у другого проекта — свои', (await boundElements(client, 'F2')).map((b) => b.elementId), ['z']);
  eq('без делегатов E3 — пусто, ввоз не ломается', await boundElements({}, 'F1'), []);
  // R2E-16: блок с пометкой «снята во Flux» стоит в схеме — ввоз, который её вернул, касается КИП
  const removed = db({ e3Binding: [{ e3ProjectId: 'P1', elementId: 'r', state: 'REMOVED_IN_FLUX' }, { e3ProjectId: 'P1', elementId: 'g', state: 'DELETED_IN_E3' }] });
  eq('R2E-16: «снята во Flux» — в схеме, «удалена в E3» — нет', (await boundElements(removed.client, 'F1')).map((b) => b.elementId), ['r']);

  console.log('Уведомления: одно на ввоз тому, кто выгружал');
  eq('загрузка задела a (в двух проектах E3) и c (отвязана): адресаты — авторы последних выгрузок', await notifyExporters(client, 'F1', new Set(['a', 'c', 'x']), 'ov'), 2);
  const titles = rows.notification.map((n) => [n.userId, n.title, n.targetRoute]);
  eq('каждому — одно уведомление со ссылкой на E3Flux', titles, [
    ['kip1', 'Изменилась 1 позиция, выгруженная в «Корпус 3 — ВК»', '/e3flux'], ['kip2', 'Изменилась 1 позиция, выгруженная в «Корпус 4»', '/e3flux'],
  ]);
  eq('не тот, кто выгружал раньше, и не идущая выгрузка', rows.notification.some((n) => n.userId === 'old' || n.userId === 'run'), false);
  const self = db();
  eq('сам импортирующий об этом знает — ему не пишем', await notifyExporters(self.client, 'F1', new Set(['a', 'c', 'x']), 'kip1'), 1);
  const none = db();
  eq('партия не задела выгруженное — тишина', await notifyExporters(none.client, 'F1', new Set(['z']), 'ov'), 0);
  eq('без делегатов — тишина', await notifyExporters({}, 'F1', new Set(['a']), 'ov'), 0);

  if (failed) { console.error(`\nПровалено проверок: ${failed}`); process.exit(1); }
  console.log('\nВсе проверки влияния импорта на схемы E3 пройдены');
})().catch((e) => { console.error(e); process.exit(1); });
