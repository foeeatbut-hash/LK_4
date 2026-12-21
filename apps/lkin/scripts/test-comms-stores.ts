/**
 * Почта, календарь, чат, журнал: что остаётся в окне после выхода, и ссылки.
 *
 *  1. После выхода и смены профиля почта, календарь, чат и журнал прежнего
 *     сотрудника сбрасываются (R2C-6, U10). Раньше следующий за тем же
 *     компьютером видел чужие письма и личные напоминания, пока не придёт
 *     новый ответ, а при сбое сети — дольше.
 *  2. Последний ящик и папка помнятся по сотруднику, а не на компьютер.
 *  3. Устаревший ответ календаря (быстрая смена проекта) не затирает новый (U10).
 *  4. Ссылка «Подключиться» открывается только https: и mailto: (U6).
 *
 * Запуск: npx tsx scripts/test-comms-stores.ts
 */
let failed = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  if (cond) { console.log(`  ✓ ${name}`); return; }
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got)}`}`);
};

// ── Окружение окна без браузера ─────────────────────────────────────────────
const mem = new Map<string, string>();
const g = globalThis as any;
g.localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};
g.sessionStorage = g.localStorage;
const opened: string[] = [];
// Окно — сам globalThis: config/env оборачивает window.fetch, а хранилища
// зовут глобальный fetch — так это одна и та же функция
g.window = g;
if (!g.location) g.location = { protocol: 'http:', origin: 'http://localhost', href: 'http://localhost/', hostname: 'localhost', pathname: '/', search: '', hash: '' };
g.addEventListener = g.addEventListener || (() => {});
g.removeEventListener = g.removeEventListener || (() => {});
g.dispatchEvent = g.dispatchEvent || (() => true);
g.open = (u: string) => { opened.push(u); return null; };
g.document = g.document || { documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} } }, addEventListener() {}, removeEventListener() {}, hidden: false };

/** Ответы календаря: каждый ждёт, пока его отпустят */
const waiting: Array<{ url: string; release: (items: any[]) => void }> = [];
g.fetch = (url: string) => new Promise((resolve) => {
  const u = String(url);
  if (u.includes('/calendar/events') || u.includes('/calendar/deadlines')) {
    waiting.push({ url: u, release: (items) => resolve(new Response(JSON.stringify({ items }), { status: 200, headers: { 'Content-Type': 'application/json' } })) });
    return;
  }
  resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
});

async function main() {
  const { useStore } = await import('../src/store/store');
  const { useMailStore, mailKeyFor } = await import('../src/store/mailStore');
  const { useCalendarStore } = await import('../src/store/calendarStore');
  const { useChatStore } = await import('../src/store/chatStore');
  const { useLogStore } = await import('../src/store/logStore');
  const { safeLinkUrl, openLink } = await import('../src/lib/openLink');

  const login = (id: string) => useStore.setState({ user: { id, name: id, symbol: id, role: 'ENGINEER_VENT' } as any });

  console.log('Ключи почты по сотруднику');
  check('ключ своего сотрудника', mailKeyFor('flux_mail_account', 'u1') === 'flux_mail_account_u1');
  check('без вошедшего — не помним', mailKeyFor('flux_mail_account', '') === '');

  console.log('Сброс при смене сотрудника');
  login('u1');
  useMailStore.setState({ accounts: [{ id: 'acc-1' } as any], accountId: 'acc-1', threads: [{ threadKey: 't' } as any], openKey: 't', query: 'смета' });
  useCalendarStore.setState({ events: [{ id: 'e1', visibility: 'private' } as any], fired: ['e1'], projectId: 'p1' });
  useChatStore.setState({ messages: [{ id: 'msg' } as any], activeReceiverId: 'u9', users: [{ id: 'u9' } as any] });
  useLogStore.setState({ logs: [{ id: 'l', message: 'Открыт документ Смета.xlsx' } as any], hasUnreadError: true });
  mem.set('flux_mail_account', 'acc-old');
  login('u2');
  const mail = useMailStore.getState();
  check('почта прежнего сотрудника сброшена', !mail.accounts.length && !mail.accountId && !mail.threads.length && !mail.openKey && !mail.query, mail);
  check('общий старый ключ почты убран', !mem.has('flux_mail_account'));
  const cal = useCalendarStore.getState();
  check('календарь и его напоминания сброшены', !cal.events.length && !cal.fired.length && !cal.projectId, cal);
  const chat = useChatStore.getState();
  check('чат сброшен', !chat.messages.length && chat.activeReceiverId === null && !chat.users.length, chat);
  check('журнал окна сброшен', !useLogStore.getState().logs.length && !useLogStore.getState().hasUnreadError);
  useMailStore.setState({ accounts: [{ id: 'acc-2' } as any] });
  useStore.setState({ user: { ...(useStore.getState().user as any), name: 'Новое имя' } });
  check('обновление профиля того же сотрудника ничего не сбрасывает', useMailStore.getState().accounts.length === 1);
  useStore.setState({ user: null });
  check('выход тоже сбрасывает', !useMailStore.getState().accounts.length);

  console.log('U10: гонка календаря');
  login('u3');
  waiting.length = 0;
  const loadA = useCalendarStore.getState().load('A');
  const loadB = useCalendarStore.getState().load('B');
  // Запросы уходят через обёртку fetch из config/env — дожидаемся всех четырёх
  for (let i = 0; i < 50 && waiting.length < 4; i++) await new Promise((r) => setTimeout(r, 10));
  const req = (project: string, kind: string) => waiting.find((w) => w.url.includes(`/calendar/${kind}`) && w.url.includes(`projectId=${project}&`))!;
  req('B', 'events').release([{ id: 'from-B', visibility: 'project' }]); req('B', 'deadlines').release([]);
  await loadB;
  req('A', 'events').release([{ id: 'from-A', visibility: 'project' }]); req('A', 'deadlines').release([]);
  await loadA;
  const ids = useCalendarStore.getState().events.map((e) => e.id);
  check('поздний ответ прежнего проекта не затирает события нового', ids.length === 1 && ids[0] === 'from-B' && useCalendarStore.getState().projectId === 'B', ids);
  waiting.length = 0;
  const late = useCalendarStore.getState().load('C');
  login('u4');
  for (let i = 0; i < 50 && waiting.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  req('C', 'events').release([{ id: 'from-u3', visibility: 'private' }]); req('C', 'deadlines').release([]);
  await late;
  check('ответ, пришедший после смены сотрудника, не принимается', !useCalendarStore.getState().events.length, useCalendarStore.getState().events);

  console.log('U6: ссылка «Подключиться»');
  check('https открывается', safeLinkUrl('https://telemost.yandex.ru/j/123') === 'https://telemost.yandex.ru/j/123');
  check('mailto открывается', safeLinkUrl('mailto:ivanov@example.ru').startsWith('mailto:'));
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'http://example.ru', 'file:///C:/Windows', 'vscode://x', 'data:text/html,<script>', '/calendar']) {
    check(`«${bad}» не открывается`, safeLinkUrl(bad) === '');
  }
  opened.length = 0;
  check('openLink с плохой ссылкой ничего не открывает', openLink('javascript:alert(1)') === false && opened.length === 0);
  check('openLink с хорошей ссылкой открывает вкладку', openLink('https://example.ru/meet') === true && opened[0] === 'https://example.ru/meet');

  if (failed) { console.error(`\nПроверки хранилищ: ${failed} не прошли`); process.exit(1); }
  console.log('\nПроверки хранилищ почты, календаря, чата и журнала прошли');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
