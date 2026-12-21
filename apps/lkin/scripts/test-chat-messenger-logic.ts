/**
 * Мессенджер LK_4 (M1): чистая логика окна без браузера — папки, порядок
 * списка (закреплённые сверху), число на папке без «без звука», разбор
 * **жирного**, `кода` и @упоминаний, вид файла, «N ответов», «печатает…».
 */
import assert from 'node:assert/strict';
import { archivedRows, folderUnread, inFolder, orderRows, parseInline, rowsOfFolder, fileKindOf, repliesLabel, listItemOf, type FolderRow, type CustomFolder } from '../src/components/chat/chatFolders';
import { typingLine } from '../src/components/chat/ChatBars';

let passed = 0;
const check = (name: string, cond: unknown) => { assert.ok(cond, name); passed++; console.log(`✓ ${name}`); };
const t = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const rows: FolderRow[] = [
  { id: 'group=p1', type: 'GROUP', kind: 'PROJECT', title: '25017', unreadCount: 3, lastMessageAt: t(1), hasRequests: true },
  { id: 'group=p2', type: 'GROUP', kind: 'PROJECT', title: '22062', unreadCount: 0, lastMessageAt: t(50), draft: { text: 'черновик', updatedAt: t(0) } },
  { id: 'group=c1', type: 'GROUP', kind: 'CHANNEL', title: 'Объявления', unreadCount: 2, lastMessageAt: t(30), muted: true },
  { id: 'from=u1', type: 'DIRECT', kind: 'DIRECT', title: 'Ольга', unreadCount: 0, lastMessageAt: t(20), pinned: true, pinnedAt: t(100) },
  { id: 'from=u2', type: 'DIRECT', kind: 'DIRECT', title: 'Денис', unreadCount: 1, lastMessageAt: t(10), archived: true },
  { id: 'from=me', type: 'DIRECT', kind: 'SAVED', title: 'Избранное', unreadCount: 0, lastMessageAt: t(5), pinned: true, pinnedAt: t(200) },
  { id: 'group=g1', type: 'GROUP', kind: 'GROUP', title: 'Своя', unreadCount: 0, lastMessageAt: t(3), mention: true },
];
const ids = (list: FolderRow[]) => list.map((r) => r.id);

check('«Все» без архива; закреплённые сверху в порядке закрепления; черновик поднимает разговор',
  ids(rowsOfFolder(rows, 'all')).join() === 'from=me,from=u1,group=p2,group=p1,group=g1,group=c1');
check('«Проекты» — группы проектов', ids(rowsOfFolder(rows, 'projects')).sort().join() === 'group=p1,group=p2');
check('«Заявки» — группы с открытой заявкой', ids(rowsOfFolder(rows, 'requests')).join() === 'group=p1');
check('«Личные» — без «Избранного» и архива', ids(rowsOfFolder(rows, 'direct')).join() === 'from=u1');
check('«Непрочитанные» — непрочитанное или упоминание', ids(rowsOfFolder(rows, 'unread')).sort().join() === 'group=c1,group=g1,group=p1');
check('число на папке без «без звука» и архива', folderUnread(rows, 'all') === 3);
check('архив отдельно', ids(archivedRows(rows)).join() === 'from=u2');
const custom: CustomFolder[] = [{ id: 'f1', name: 'Мои объекты', order: 0, rules: { types: ['project', 'channel'], include: ['from=u1'], exclude: ['group=c1'] } }];
check('своя папка: виды, поимённо и исключения', ids(rowsOfFolder(rows, 'f1', custom)).sort().join() === 'from=u1,group=p1,group=p2');
check('неизвестная папка пуста', !inFolder(rows[0], 'nope', custom));
check('порядок без закреплённых — по последнему событию', ids(orderRows(rows.filter((r) => !r.pinned && !r.archived))).join() === 'group=p2,group=p1,group=g1,group=c1');

const parts = parseInline('**Важно**: код `25017-U001` для @Ольга Лебедева и @все, почта a@b.ru', ['Ольга Лебедева'], 'Ольга Лебедева');
check('жирный', parts.some((p) => p.kind === 'bold' && p.text === 'Важно'));
check('моноширинный код', parts.some((p) => p.kind === 'code' && p.text === '25017-U001'));
check('своё упоминание отмечено', parts.some((p) => p.kind === 'mention' && p.text === '@Ольга Лебедева' && p.me));
check('@все', parts.some((p) => p.kind === 'mention' && p.text === '@все' && !p.me));
check('адрес почты — не упоминание', !parts.some((p) => p.kind === 'mention' && p.text.startsWith('@b')));
check('незакрытая звёздочка — просто текст', parseInline('2*3**').every((p) => p.kind === 'text'));
check('пункт списка', listItemOf('- клапан 600×400') === 'клапан 600×400' && listItemOf('текст') === null);
check('виды файлов', fileKindOf('a.DWG') === 'draw' && fileKindOf('b.xlsx') === 'table' && fileKindOf('c.png') === 'img' && fileKindOf('d.zip') === 'other');
check('склонение ответов', repliesLabel(1) === '1 ответ' && repliesLabel(3) === '3 ответа' && repliesLabel(5) === '5 ответов' && repliesLabel(11) === '11 ответов' && repliesLabel(22) === '22 ответа');
check('«печатает…»', typingLine(['Денис']) === 'Денис печатает…' && typingLine(['А', 'Б']) === 'А и Б печатают…' && typingLine([]) === '');

console.log(`\n${passed} проверок пройдено, 0 провалено`);
