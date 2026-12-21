/**
 * dataService: отказ сервера — ошибка, а не выдуманный успех (U1, U11, S-new1, R2C-8).
 *
 * Без сервера и без браузера: fetch и localStorage подменены. Набор падает на
 * LK_3, где `request` на любой ответ не 2xx отвечал данными автономной базы:
 * 403 на создание сотрудника «создавал» его, 500 на теги давал выдуманный тег.
 */
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

type Answer = { status: number; body?: any } | 'offline';
let answer: Answer = { status: 200, body: {} };
let lastBody: any = null;
let lastUrl = '';
(globalThis as any).fetch = async (url: string, init?: any) => {
  lastUrl = String(url);
  lastBody = init?.body ? JSON.parse(init.body) : null;
  if (answer === 'offline') throw new TypeError('Failed to fetch');
  const { status, body } = answer;
  return new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};

let passed = 0;
const ok = (cond: unknown, what: string) => { assert.ok(cond, what); passed++; };
async function rejects(p: Promise<unknown>, what: string, check?: (e: any) => boolean) {
  let err: any = null;
  try { await p; } catch (e) { err = e; }
  ok(err && (!check || check(err)), what);
  return err;
}

async function main() {
  const { dataService } = await import('../src/services/dataService');
  const { useNotificationStore } = await import('../src/store/notificationStore');

  // ── U1: отказ сервера на запись — ошибка с кодом, в localStorage ничего ──
  answer = { status: 403, body: { error: 'Нет права' } };
  const e1 = await rejects(dataService.createUser({ symbol: 'x1', positionCode: 'ENG' }), '403 на создание сотрудника — ошибка, а не «создан»');
  ok(e1.name === 'WriteRefusal' && e1.status === 403 && e1.message === 'Нет права', 'отказ несёт код и текст сервера');
  ok(!store.has('max_fallback_users'), 'выдуманный сотрудник не записан в автономную базу');
  await rejects(dataService.createProject({ name: 'П' }), '403 на создание проекта — ошибка');
  ok(!store.has('max_fallback_projects'), 'выдуманный проект не записан');
  answer = { status: 500, body: { error: 'сбой' } };
  await rejects(dataService.deleteUser('u1'), '500 на удаление сотрудника — ошибка, а не {}');
  await rejects(dataService.markNotificationsRead('u1'), '500 на «прочитано» — ошибка');

  // ── U1: отказ на чтение — ошибка, а не выдуманные записи ──
  answer = { status: 403, body: { error: 'Только администратору' } };
  const e2 = await rejects(dataService.getLogs(), '403 на журнал — ошибка, а не выдуманные записи');
  ok(e2.name === 'ServerRefusal' && e2.status === 403, 'отказ чтения — ServerRefusal с кодом');
  await rejects(dataService.getUsers(), '403 на сотрудников — ошибка');
  // R2C-8: теги не прочитались — мастер ввоза должен это узнать
  answer = { status: 500, body: {} };
  await rejects(dataService.getTags('p1'), '500 на теги — ошибка, а не выдуманный тег KKS-VENT-01');
  answer = 'offline';
  await rejects(dataService.getTags('p1'), 'нет связи: для тегов запасных данных нет — ошибка');
  await rejects(dataService.getSystems('p1'), 'нет связи: системы — ошибка');
  await rejects(dataService.getFolders('p1'), 'нет связи: папки — ошибка');

  // ── Обрыв связи: чтение с запасом — запас, запись — ошибка ──
  const users = await dataService.getUsers();
  ok(Array.isArray(users) && users.length > 0, 'нет связи: список сотрудников из автономной базы (чтение)');
  const e3 = await rejects(dataService.createUser({ symbol: 'x2', positionCode: 'ENG' }), 'нет связи: запись — ошибка, а не «создан»');
  ok(e3.name === 'ServerUnreachable', 'запись без связи — ServerUnreachable');
  await rejects(dataService.createNote({ title: 'з', content: '' }), 'нет связи: заметка не «создаётся»');
  await rejects(dataService.deleteNote('note-1'), 'нет связи: заметка не «удаляется»');
  ok(!store.has('max_fallback_notes'), 'автономная база не пополняется записями');
  const e4 = await rejects(dataService.login('a', 'b'), 'нет связи: вход — ошибка');
  ok(e4.name === 'ServerUnreachable', 'вход без связи — понятная ошибка про связь');

  // Журнал после выполненного действия: сбой не бросает и ничего не выдумывает
  answer = { status: 500, body: {} };
  ok((await dataService.createLog({ userName: '', userSymbol: '', description: 'x' })) === null, 'сбой журнала изменений — null, без выдуманной записи');
  ok(!store.has('max_fallback_logs'), 'выдуманная запись журнала не появилась');

  // Успех: тело как есть, пустое тело — {}
  answer = { status: 200, body: { projects: [{ id: 'p', name: 'Н' }] } };
  ok((await dataService.getProjects())[0]?.id === 'p', 'удачный ответ доходит как есть');
  answer = { status: 200, body: undefined };
  ok(JSON.stringify(await dataService.deleteFolder('f')) === '{}', 'пустое тело удачного ответа — {}');

  // ── S-new1: копирование шлёт список ids ──
  answer = { status: 200, body: { success: true } };
  await dataService.copyFile({ fileId: 'f1', targetFolderId: 'd1' });
  ok(lastUrl.endsWith('/api/files/copy') && Array.isArray(lastBody?.ids) && lastBody.ids[0] === 'f1' && lastBody.isCut === false && lastBody.targetFolderId === 'd1',
    'copyFile шлёт ids: [fileId], isCut: false — то, что читает сервер');

  // ── U11: ошибка уведомлений — не пустой список; «прочитать всё» не отмечает при отказе ──
  const ns = useNotificationStore;
  answer = { status: 200, body: { notifications: [{ id: 'n1', userId: 'u1', category: 'ЧАТ', title: 't', body: '', targetRoute: '/chat?from=a', isRead: false, createdAt: '' }] } };
  await ns.getState().fetch('u1');
  ok(ns.getState().personal.length === 1 && ns.getState().unread === 1 && ns.getState().error === null, 'список уведомлений прочитан');
  answer = { status: 500, body: { error: 'сбой' } };
  await ns.getState().fetch('u1');
  ok(ns.getState().personal.length === 1 && typeof ns.getState().error === 'string', 'сбой опроса: список прежний и есть текст ошибки');
  await ns.getState().markAllRead('u1');
  ok(ns.getState().unread === 1, 'сервер не отметил — окно тоже не отмечает');
  ok(/Не отмечено/.test(String(ns.getState().error)), 'причина видна');
  answer = { status: 200, body: { success: true } };
  await ns.getState().markAllRead('u1');
  ok(ns.getState().unread === 0 && ns.getState().error === null, 'удачная отметка снимает ошибку');
  // Смена сотрудника: прежний список не показывается новому
  answer = { status: 500, body: {} };
  await ns.getState().fetch('u2');
  ok(ns.getState().personal.length === 0, 'другой сотрудник не видит уведомления прежнего даже при сбое');
  // Ответ на устаревший опрос отбрасывается
  let release: (() => void) | null = null;
  (globalThis as any).fetch = async () => {
    await new Promise<void>((r) => { release = r; });
    return new Response(JSON.stringify({ notifications: [{ id: 'old', userId: 'u2', category: 'x', title: '', body: '', targetRoute: '', isRead: false, createdAt: '' }] }), { status: 200 });
  };
  const slow = ns.getState().fetch('u2');
  (globalThis as any).fetch = async () => new Response(JSON.stringify({ notifications: [] }), { status: 200 });
  await ns.getState().fetch('u3');
  release!();
  await slow;
  ok(ns.getState().personal.length === 0, 'ответ на опрос прежнего сотрудника не ложится поверх нового');

  console.log(`✓ dataService и уведомления: ${passed} проверок пройдено`);
}

main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
