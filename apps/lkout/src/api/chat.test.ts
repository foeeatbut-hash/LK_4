import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError,
  createChatTopic,
  deleteChatMessage,
  editChatMessage,
  fetchCabinetBootstrap,
  fetchChatFile,
  fetchChatMessages,
  markChatRead,
  markNotificationRead,
  pinChatMessage,
  postChatMessage,
  resetMockDb,
  searchChat,
  sendMessage,
  setApiSimConfig,
  switchCurrentUser,
} from './local';

test.beforeEach(() => {
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });
  resetMockDb();
});

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof ApiError ? e.code : 'other'),
  );

test('тема отдаётся окном: последние сообщения, счётчики и отметки смотрящего', async () => {
  const boot = await fetchCabinetBootstrap();
  const t = boot.threads.find((x) => x.id === 'thread-avicenna')!;
  assert.ok(t.messages.length <= 30);
  assert.equal(t.hasMoreBefore, true);
  assert.ok((t.totalCount ?? 0) > 100);
  assert.equal(t.unreadCount, 3);
  assert.equal(t.mentionUnread, 1);
  assert.equal(t.readMarkers, undefined);
  assert.equal(t.vezaReadSeq, undefined);
  assert.equal(t.hashtag, '#З-399');
  assert.ok(t.participants?.some((p) => p.side === 'veza'));
  assert.ok(boot.threads.find((x) => x.id === 'thread-nevsky')!.unreadCount === 1);
});

test('темы появляются сами: общая на проект и по одной на отправленную заявку', async () => {
  const boot = await fetchCabinetBootstrap();
  const general = boot.threads.filter((t) => !t.requestId);
  assert.ok(general.length >= 1);
  // повторный вход не плодит темы
  const again = await fetchCabinetBootstrap();
  assert.equal(again.threads.length, boot.threads.length);
});

test('повторная отправка с тем же clientId не создаёт дубля', async () => {
  const input = { text: 'Проверка связи', clientId: 'c-test-0001' };
  const first = await postChatMessage('thread-nevsky', input);
  const second = await postChatMessage('thread-nevsky', input);
  assert.equal(first.messages[0].id, second.messages[0].id);
  assert.equal(second.duplicate, true);
  const page = await fetchChatMessages('thread-nevsky', {});
  assert.equal(page.messages.filter((m) => m.clientId === 'c-test-0001').length, 1);
});

test('seq растёт на 1, rev растёт при каждой записи, опрос возвращает только изменённое', async () => {
  const a = await postChatMessage('thread-nevsky', { text: 'раз', clientId: 'c-seq-0001' });
  const b = await postChatMessage('thread-nevsky', { text: 'два', clientId: 'c-seq-0002' });
  assert.equal((b.messages[0].seq as number) - (a.messages[0].seq as number), 1);
  assert.ok((b.messages[0].rev as number) > (a.messages[0].rev as number));
  const since = b.rev;
  await editChatMessage('thread-nevsky', a.messages[0].id, 'раз (правка)');
  const delta = await fetchChatMessages('thread-nevsky', { sinceRev: since });
  assert.deepEqual(delta.messages.map((m) => m.text), ['раз (правка)']);
  assert.equal(delta.pinned, undefined);
  const none = await fetchChatMessages('thread-nevsky', { sinceRev: delta.rev });
  assert.equal(none.messages.length, 0);
});

test('пустое, слишком длинное и ответ на несуществующее отклоняются', async () => {
  assert.equal(await code(postChatMessage('thread-nevsky', { text: '   ' })), 'VALIDATION');
  assert.equal(await code(postChatMessage('thread-nevsky', { text: 'я'.repeat(4001) })), 'VALIDATION');
  assert.equal(await code(postChatMessage('thread-nevsky', { text: 'х', replyToId: 'нет такого' })), 'VALIDATION');
  assert.equal(await code(postChatMessage('thread-nevsky', { text: 'х', clientId: 'коротко' })), 'VALIDATION');
  assert.equal(await code(postChatMessage('нет-темы', { text: 'х' })), 'NOT_FOUND');
});

test('ответ и упоминание: цитата подтягивается сервером, чужие id отбрасываются', async () => {
  const boot = await fetchCabinetBootstrap();
  const target = boot.threads.find((t) => t.id === 'thread-nevsky')!.messages[1];
  const res = await postChatMessage('thread-nevsky', {
    text: 'Спасибо!',
    replyToId: target.id,
    mentions: ['u-veza-engineer', 'u-чужой'],
  });
  const m = res.messages[0];
  assert.equal(m.replyToId, target.id);
  assert.deepEqual(m.mentions, ['u-veza-engineer']);
  const page = await fetchChatMessages('thread-nevsky', {});
  assert.equal(page.messages.find((x) => x.id === m.id)?.replyPreview?.authorName, 'Демо Инженер');
});

test('правка и удаление: только автор; чужое — отказ; удалённое — надгробие', async () => {
  const mine = (await postChatMessage('thread-nevsky', { text: 'моё', clientId: 'c-own-00001' })).messages[0];
  const edited = await editChatMessage('thread-nevsky', mine.id, 'моё, уточнённое');
  assert.equal(edited.messages[0].text, 'моё, уточнённое');
  assert.ok(edited.messages[0].editedAt);
  // чужое сообщение
  assert.equal(await code(editChatMessage('thread-nevsky', 'm-2', 'взлом')), 'FORBIDDEN');
  assert.equal(await code(deleteChatMessage('thread-nevsky', 'm-2')), 'FORBIDDEN');
  const gone = await deleteChatMessage('thread-nevsky', mine.id);
  assert.ok(gone.messages[0].deletedAt);
  assert.equal(gone.messages[0].text, '');
  // повтор удаления безвреден, правка удалённого — отказ
  const again = await deleteChatMessage('thread-nevsky', mine.id);
  assert.equal(again.messages[0].rev, gone.messages[0].rev);
  assert.equal(await code(editChatMessage('thread-nevsky', mine.id, 'воскресить')), 'FORBIDDEN');
});

test('правка после суток запрещена', async () => {
  const boot = await fetchCabinetBootstrap();
  const old = boot.threads.find((t) => t.id === 'thread-nevsky')!.messages[0];
  assert.equal(old.authorId, 'u-designer-owner');
  assert.equal(await code(editChatMessage('thread-nevsky', old.id, 'поздно')), 'FORBIDDEN');
});

test('закрепление: до десяти, повтор безвреден, надгробие не закрепить', async () => {
  const boot = await fetchCabinetBootstrap();
  const t = boot.threads.find((x) => x.id === 'thread-nevsky')!;
  const res = await pinChatMessage('thread-nevsky', t.messages[1].id, true);
  assert.ok(res.pinned?.some((m) => m.id === t.messages[1].id));
  const again = await pinChatMessage('thread-nevsky', t.messages[1].id, true);
  assert.equal(again.messages[0].rev, res.messages[0].rev);
  const off = await pinChatMessage('thread-nevsky', t.messages[1].id, false);
  assert.equal(off.pinned?.length, 0);
  const own = (await postChatMessage('thread-nevsky', { text: 'х', clientId: 'c-pin-00001' })).messages[0];
  await deleteChatMessage('thread-nevsky', own.id);
  assert.equal(await code(pinChatMessage('thread-nevsky', own.id, true)), 'VALIDATION');
});

test('прочитанное: отметка растёт только вперёд, не выходит за конец, приходит в счётчик', async () => {
  const r1 = await markChatRead('thread-avicenna', 1);
  assert.equal(r1.myReadSeq >= 1, true);
  const full = await markChatRead('thread-avicenna');
  assert.equal(full.unreadCount, 0);
  const back = await markChatRead('thread-avicenna', 5);
  assert.equal(back.myReadSeq, full.myReadSeq);
  const far = await markChatRead('thread-avicenna', 99999);
  assert.equal(far.myReadSeq, full.lastSeq);
  const boot = await fetchCabinetBootstrap();
  assert.equal(boot.threads.find((t) => t.id === 'thread-avicenna')!.unreadCount, 0);
});

test('свои сообщения не считаются непрочитанными, ответ ВЕЗА — считается, у каждого пользователя отметка своя', async () => {
  await postChatMessage('thread-nevsky', { text: 'своё', clientId: 'c-unr-00001' });
  const mine = (await fetchCabinetBootstrap()).threads.find((t) => t.id === 'thread-nevsky')!;
  assert.equal(mine.unreadCount, 1); // прежнее сообщение ВЕЗА, своё не в счёт
  await markChatRead('thread-nevsky');
  await switchCurrentUser('u-designer-viewer');
  const other = (await fetchCabinetBootstrap()).threads.find((t) => t.id === 'thread-nevsky');
  if (other) assert.ok(other.unreadCount >= 2);
});

test('ответ ВЕЗА виден проектировщику, внутренняя заметка — нет: ни в странице, ни в опросе, ни в поиске', async () => {
  await switchCurrentUser('u-veza-engineer');
  await sendMessage('thread-nevsky', 'СЕКРЕТНАЯ скидка 8%', undefined, { internal: true });
  await postChatMessage('thread-nevsky', { text: 'Открытый ответ ВЕЗА', clientId: 'c-veza-0001' });
  await switchCurrentUser('u-designer-owner');
  const page = await fetchChatMessages('thread-nevsky', { limit: 100 });
  assert.equal(page.messages.some((m) => m.internal || m.text.includes('СЕКРЕТНАЯ')), false);
  assert.ok(page.messages.some((m) => m.text === 'Открытый ответ ВЕЗА'));
  const delta = await fetchChatMessages('thread-nevsky', { sinceRev: 0, limit: 100 });
  assert.equal(delta.messages.some((m) => m.text.includes('СЕКРЕТНАЯ')), false);
  assert.equal((await searchChat('СЕКРЕТНАЯ')).length, 0);
  const around = await fetchChatMessages('thread-nevsky', { aroundSeq: 3, limit: 100 });
  assert.equal(around.messages.some((m) => m.text.includes('СЕКРЕТНАЯ')), false);
  // а счётчики не учитывают скрытое
  const boot = await fetchCabinetBootstrap();
  const t = boot.threads.find((x) => x.id === 'thread-nevsky')!;
  assert.equal(t.messages.some((m) => m.internal), false);
  assert.equal(t.unreadCount, 2); // прежнее и «Открытый ответ ВЕЗА»
});

test('проектировщик не пишет внутренние заметки и не лезет в чужие проекты', async () => {
  assert.equal(
    await code(sendMessage('thread-nevsky', 'заметка', undefined, { internal: true })),
    'FORBIDDEN',
  );
  await switchCurrentUser('u-designer-owner');
  const db = await import('./mockDb');
  db.getDb().projects[0].orgId = 'org-other';
  db.getDb().projects[0].ownerUserId = 'u-someone';
  db.getDb().projects[0].invitedUserIds = [];
  const pid = db.getDb().projects[0].id;
  const th = db.getDb().threads.find((t) => t.projectId === pid)!;
  assert.equal(await code(fetchChatMessages(th.id, {})), 'FORBIDDEN');
  assert.equal(await code(postChatMessage(th.id, { text: 'х' })), 'FORBIDDEN');
});

test('поиск: по тексту, автору и хэштегу; удалённое не находится', async () => {
  const byText = await searchChat('рекуператор', 'thread-nevsky');
  assert.ok(byText.length >= 1);
  const tag = await searchChat('#З-399');
  assert.ok(tag.length >= 1);
  assert.ok(tag.every((h) => h.threadId === 'thread-avicenna'));
  const pos = await searchChat('#поз-1', 'thread-avicenna');
  assert.ok(pos.length >= 1);
  assert.deepEqual(await searchChat('я'), []); // слишком короткий запрос
  const m = (await postChatMessage('thread-nevsky', { text: 'уникальноеслово', clientId: 'c-find-0001' })).messages[0];
  assert.equal((await searchChat('уникальноеслово')).length, 1);
  await deleteChatMessage('thread-nevsky', m.id);
  assert.equal((await searchChat('уникальноеслово')).length, 0);
});

test('вложения: файл сохраняется, скачивается, проверяются размер и содержимое', async () => {
  const body = Buffer.from('Спецификация П1').toString('base64');
  const res = await postChatMessage('thread-nevsky', {
    text: 'Файл',
    clientId: 'c-file-00001',
    files: [{ name: '../../spec П1.pdf', mime: 'application/pdf', dataBase64: body }],
  });
  const att = res.messages[0].attachments![0];
  assert.equal(att.type, 'file');
  assert.equal(att.label, 'spec П1.pdf');
  assert.ok(!att.label.includes('/'));
  assert.ok(att.path?.startsWith('07 Переписка/'));
  const file = await fetchChatFile(att.refId);
  assert.equal(Buffer.from(file.dataBase64, 'base64').toString(), 'Спецификация П1');
  assert.equal(
    await code(postChatMessage('thread-nevsky', { text: 'х', files: [{ name: 'a', mime: 'a/b', dataBase64: '***' }] })),
    'VALIDATION',
  );
  // Предел файла — 10 МБ (chat.ts MAX_FILE_BYTES, окно files.ts), всего в сообщении — 15 МБ; прежние 2 МБ в наборе устарели.
  const big = Buffer.alloc(10 * 1024 * 1024 + 10, 1).toString('base64');
  assert.equal(
    await code(postChatMessage('thread-nevsky', { text: 'х', files: [{ name: 'big.bin', mime: 'a/b', dataBase64: big }] })),
    'VALIDATION',
  );
  const eight = Buffer.alloc(8 * 1024 * 1024, 1).toString('base64');
  assert.equal(
    await code(postChatMessage('thread-nevsky', {
      text: 'х',
      files: [{ name: 'a.bin', mime: 'a/b', dataBase64: eight }, { name: 'b.bin', mime: 'a/b', dataBase64: eight }],
    })),
    'VALIDATION',
  );
  const six = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, mime: 'a/b', dataBase64: body }));
  assert.equal(await code(postChatMessage('thread-nevsky', { text: 'х', files: six })), 'VALIDATION');
});

test('чужой файл: другой проект не отдаёт вложение', async () => {
  const body = Buffer.from('x').toString('base64');
  const res = await postChatMessage('thread-nevsky', {
    text: 'f',
    clientId: 'c-file-00002',
    files: [{ name: 'a.txt', mime: 'text/plain', dataBase64: body }],
  });
  const id = res.messages[0].attachments![0].refId;
  await deleteChatMessage('thread-nevsky', res.messages[0].id);
  assert.equal(await code(fetchChatFile(id)), 'NOT_FOUND');
  assert.equal(await code(fetchChatFile('cf-нет')), 'NOT_FOUND');
});

test('уведомление о сообщении сбрасывает счётчик темы', async () => {
  const boot = await fetchCabinetBootstrap();
  const item = boot.notifications.find((n) => n.target.screen === 'chat' && n.defaultUnread);
  assert.ok(item);
  await markNotificationRead(item);
  const after = await fetchCabinetBootstrap();
  const id = (item.target as { ch: string }).ch;
  assert.equal(after.threads.find((t) => t.id === id)!.unreadCount, 0);
});

test('старые данные без seq/rev получают их по времени при первом чтении', async () => {
  const db = await import('./mockDb');
  const th = db.getDb().threads.find((t) => t.id === 'thread-north-gate')!;
  th.messages = th.messages.map(({ seq: _s, rev: _r, ...m }) => m);
  th.rev = undefined;
  const page = await fetchChatMessages('thread-north-gate', {});
  assert.equal(page.messages[0].seq, 1);
  assert.ok(page.rev >= 1);
});

test('обращение в поддержку и обсуждение — настоящие темы на сервере', async () => {
  const boot = await fetchCabinetBootstrap();
  const projectId = boot.projects.find((p) => !p.archived)!.id;
  const before = boot.threads.length;
  const support = await createChatTopic({ projectId, title: '  Не открывается файл ', kind: 'support' });
  assert.equal(support.subject, 'Не открывается файл');
  assert.equal(support.topicKind, 'support');
  assert.equal(support.messages.length, 0, 'за сотрудника ничего не написано');
  await postChatMessage(support.id, { text: 'Проверьте, пожалуйста' });
  const after = await fetchCabinetBootstrap();
  assert.equal(after.threads.length, before + 1);
  assert.equal(after.threads.find((t) => t.id === support.id)?.messages.at(-1)?.text, 'Проверьте, пожалуйста');
  assert.ok(after.threads.some((t) => t.projectId === projectId && !t.requestId && !t.topicKind), 'общая тема проекта осталась');

  assert.equal(await code(createChatTopic({ projectId, title: '   ', kind: 'support' })), 'VALIDATION');
  assert.equal(await code(createChatTopic({ projectId: 'нет-такого', title: 'Тема', kind: 'discussion' })), 'FORBIDDEN');
  assert.equal(await code(createChatTopic({ projectId, title: 'Тема', kind: 'other' as 'support' })), 'VALIDATION');
});
