/** «Ошибки»: разделы, причины, пароли, склейка одинаковых, очередь на диске и в окне. Запуск: npx tsx scripts/test-errors.ts */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { explain } from '../shared/errorLog/explain';
import { readSettings, type LogEntry } from '../shared/errorLog/model';
import { rememberDatabase, scrubText, scrubValue } from '../shared/errorLog/scrub';
import { sectionOfLine, sectionOfPath, sectionOfRoute } from '../shared/errorLog/sections';
import { fingerprintOf } from '../server/errorLog/fingerprint';
import { isTrouble } from '../server/errorLog/lines';
import { Recorder } from '../server/errorLog/recorder';
import { readReport } from '../server/errorLog/routes';
import { olderVersion } from '../server/errorLog/store';
import { Outbox, type WindowEntry } from '../src/errorLog/outbox';
import { SECTIONS } from '../src/workspace/sections';
import { titleOf } from '../src/components/errors/format';

let failed = 0; let total = 0;
const check = (name: string, ok: boolean, got?: unknown) => { total++; if (!ok) { failed++; console.error(`  ✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 400)}`}`); } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Разделы
  check('раздел по окну', sectionOfPath('/equipment?unit=1') === 'equipment' && sectionOfPath('#/doc?file=1') === 'office' && sectionOfPath('/') === 'home' && sectionOfPath('/../x') === 'interface');
  check('раздел по запросу', sectionOfRoute('POST /api/projects/1/tag-board/tags') === 'registry' && sectionOfRoute('/api/mail/list') === 'mail' && sectionOfRoute('/api/login') === 'login' && sectionOfRoute('/api/что-то') === 'server');
  check('раздел по метке строки', sectionOfLine('[Почта] нет связи') === 'mail' && sectionOfLine('без метки') === 'server');
  const nameless = SECTIONS.filter((s) => !s.fileOnly).map((s) => sectionOfPath(s.path)).filter((s) => titleOf(s) === s);
  check('у раздела каждой программы есть имя', !nameless.length, nameless);

  check('беда в строке сервера отличается от пути и «ошибок: 0»', isTrouble('Копия не удалась') && !isTrouble('Путь /tmp/errors-1/database.sqlite') && !isTrouble('Готово, ошибок: 0') && !isTrouble('создана таблица ProgramError, ProgramLog') && isTrouble('TypeError: x'));

  // Пароли
  rememberDatabase('mysql://rabotnik:S%40krytyi%2FParol@db.zavod.local:3306/lk');
  const dirty = ['mysql://rabotnik:S%40krytyi%2FParol@db.zavod.local:3306/lk', "Access denied for user 'rabotnik'@'db.zavod.local' using S@krytyi/Parol", 'Authorization: Bearer abcdefgh12345678', '{"password":"tayna-1"}', 'пароль: tayna-2', '/api/files/1?s=podpis123'];
  const clean = dirty.map((t) => scrubText(t)).join('\n');
  check('пароль, пользователь, сервер базы и ключи вырезаны', !/krytyi|rabotnik|zavod|abcdefgh|tayna|podpis/.test(clean), clean);
  check('в полях тоже', !JSON.stringify(scrubValue({ newPassword: 'tayna-3', deep: { token: 'tayna-4' }, name: 'виден' })).includes('tayna'));

  // Причины
  const why = (code: string, message = '', kind: any = 'bug') => explain({ kind, code, status: 500, message, route: 'POST /api/x', durationMs: 5200, section: 'mail' }).what;
  check('причины названы словами', /не дозвонилась/.test(why('P1001')) && /уже есть/.test(why('P2002')) && /5,2 с/.test(why('', '', 'lag')) && /занят/.test(why('EBUSY')));

  // Отпечаток
  const e = (over: Partial<LogEntry> = {}): LogEntry => ({ id: randomUUID(), at: new Date().toISOString(), level: 'error', kind: 'bug', section: 'mail', source: 'server', title: 'x', route: 'GET /api/mail/12345678', status: 500, code: '', durationMs: 0, repeats: 1, userId: 'u', userName: 'Иванов', computer: 'A', version: '1', trace: '', fingerprint: '', details: { message: 'Письмо «Привет» 123 не прочитано' }, ...over });
  check('тот же сбой с другими числами и именами — тот же', fingerprintOf(e()) === fingerprintOf(e({ route: 'GET /api/mail/87654321', userName: 'Петров', computer: 'B', details: { message: 'Письмо «Отчёт» 456 не прочитано' } })));
  check('другой раздел или текст — другой', fingerprintOf(e()) !== fingerprintOf(e({ section: 'chat' })) && fingerprintOf(e()) !== fingerprintOf(e({ details: { message: 'Папка не найдена' } })));
  check('версии сравниваются числами', olderVersion('2.9.0', '2.10.0') && !olderVersion('2.10.0', '2.10.0'));

  // Очередь на диске
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-errors-'));
  const saved: LogEntry[] = [];
  let mode: 'down' | 'none' | 'up' = 'down';
  const save = (list: LogEntry[]) => (mode === 'none' ? null : mode === 'down' ? Promise.reject(Object.assign(new Error('pool timeout'), { code: 'P2024' })) : (saved.push(...list), Promise.resolve()));
  const one = new Recorder({ dir, version: '1.0', computer: 'A', save });
  one.record({ kind: 'bug', level: 'error', section: 'mail', title: 'Первая', details: { message: 'pool' } });
  one.flush(); await one.send(); mode = 'none'; await one.send();
  check('без базы запись лежит на диске', !saved.length && one.status().waitingBytes > 0, one.status());
  one.stop();
  mode = 'up';
  const two = new Recorder({ dir, version: '1.0', computer: 'A', save });
  await two.send();
  check('после перезапуска она дошла', saved.length === 1 && saved[0].title === 'Первая' && saved[0].computer === 'A', saved);
  for (let i = 0; i < 500; i++) two.record({ kind: 'bug', level: 'error', section: 'mail', title: `Цикл ${i}` });
  two.stop(); await two.send();
  check('сбой в цикле не даёт тысячи строк', saved.length < 20, saved.length);
  await two.send();
  check('доставленное из очереди убрано', two.status().waitingBytes === 0, two.status());
  fs.rmSync(dir, { recursive: true, force: true });

  // Приём от окна
  const user = { id: 'u1', name: 'Иванов' };
  const raw = { id: randomUUID(), at: new Date().toISOString(), kind: 'bug', level: 'error', section: 'mail', title: 'x', userId: 'u1', computer: 'чужой', details: { message: 'password=tayna-5', steps: [{ t: -5, what: 'click', text: 'Нажал' }, { what: 'ложь', text: '' }] } };
  const got = readReport(raw, user)!;
  check('имя ставит сервер, лишнее отброшено', got.userName === 'Иванов' && !('computer' in got) && got.details!.steps!.length === 1 && !JSON.stringify(got).includes('tayna'), got);
  check('записи прежнего сотрудника нынешнему не приписаны', readReport({ ...raw, userId: 'u2' }, user)!.userName === '');
  check('мусор не принят', !readReport({ ...raw, kind: 'всё' }, user) && !readReport({ ...raw, id: 'x' }, user) && !readReport(null, user));

  // Очередь окна
  const box = new Map<string, string>();
  const storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k), key: (i: number) => [...box.keys()][i] ?? null, get length() { return box.size; } };
  const row = (): WindowEntry => ({ id: randomUUID(), at: '', level: 'error', kind: 'bug', section: 'mail', title: 'x', details: {} });
  const arrived: WindowEntry[] = []; let online = false;
  const make = (id: string) => new Outbox({ storage, id, ready: () => true, send: async (list) => { if (online) arrived.push(...list); return online; } });
  const first = make('a'); first.add(row()); first.add(row()); await first.flush();
  check('без ответа сервера записи остаются', first.size === 2 && box.size === 1);
  const second = make('b'); second.adopt();
  check('очередь живого окна чужое не трогает', second.size === 0);
  const shelf = JSON.parse(box.get('lkin_errors:a')!); box.set('lkin_errors:a', JSON.stringify({ ...shelf, beat: Date.now() - 200_000 }));
  online = true; second.adopt(); await second.flush();
  check('очередь закрытого окна доставило следующее', arrived.length === 2 && box.size === 0, [arrived.length, box.size]);

  check('настройки: мусор даёт обычные сроки', readSettings('{"keep":{"actions":9999}}').keep.actions === 14 && readSettings(null).everything);
  await wait(0);
  console.log(failed ? `Ошибок: ${failed} из ${total}` : `Все проверки пройдены: ${total}`);
  process.exit(failed ? 1 : 0);
}
void main();
