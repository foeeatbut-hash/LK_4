import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCabinetNotifications,
  filterNotifications,
  getNotificationCounts,
  isNotificationUnread,
  validateSyncPayload,
  type RawCabinetSyncPayload,
} from './notifications';

const FIXED_NOW = new Date('2026-11-24T12:00:00.000Z');

const BASE_PAYLOAD: RawCabinetSyncPayload = {
  requests: [
    {
      id: 'З-1051',
      title: 'Подбор приточных установок П2, П3',
      objId: 'sp2',
      objShort: 'Северный парк, корп. 2',
      kind: 'Подбор оборудования',
      status: 'draft',
      statusLabel: 'Черновик',
      turnWho: 'вы',
      turnNote: 'дополнить и отправить',
      ver: 0,
      whenIso: '2026-11-24T11:02:00.000Z',
      note: 'П3 — расход ориентировочный.',
      totalPositions: 2,
      sentPositions: 0,
      readyPositions: 1,
      prelimPositions: 1,
      incompletePositions: 0,
    },
    {
      id: 'З-1038',
      title: 'Хватит ли места для выемки фильтра П1',
      objId: 'sp2',
      objShort: 'Северный парк, корп. 2',
      kind: 'Вопрос инженеру',
      status: 'need',
      statusLabel: 'Нужны данные',
      turnWho: 'вы',
      turnNote: 'ответить',
      ver: 1,
      whenIso: '2026-11-24T10:02:00.000Z',
      ask: 'Укажите длину камеры по новому плану — от неё зависит вариант П1.',
      totalPositions: 0,
      sentPositions: 0,
      readyPositions: 0,
      prelimPositions: 0,
      incompletePositions: 0,
    },
    {
      id: 'З-1049',
      title: 'КП по дымоудалению ДУ1–ДУ3',
      objId: 'sp2',
      objShort: 'Северный парк, корп. 2',
      kind: 'Запрос КП',
      status: 'draft',
      statusLabel: 'Черновик',
      turnWho: 'вы',
      turnNote: 'дополнить и отправить',
      ver: 0,
      whenIso: '2026-11-12T08:00:00.000Z',
      note: 'Ждём спецификацию ДУ от смежников.',
      totalPositions: 0,
      sentPositions: 0,
      readyPositions: 0,
      prelimPositions: 0,
      incompletePositions: 0,
    },
    {
      id: 'З-1030',
      title: 'Подбор клапанов ДУ',
      objId: 'lc',
      objShort: 'Склад 3, «Восток»',
      kind: 'Подбор оборудования',
      status: 'closed',
      statusLabel: 'Закрыта',
      turnWho: '—',
      turnNote: '',
      ver: 2,
      whenIso: '2026-11-14T10:00:00.000Z',
      totalPositions: 0,
      sentPositions: 0,
      readyPositions: 0,
      prelimPositions: 0,
      incompletePositions: 0,
    },
  ],
  messages: [
    {
      channelKey: 'sp2.kip',
      lastMessageId: 'msg-501',
      objId: 'sp2',
      objShort: 'Северный парк, корп. 2',
      channelId: 'kip',
      channelTitle: 'КИПиА',
      unread: 2,
      authorName: 'Дмитрий Ефимов',
      authorInitials: 'ДЕ',
      authorRole: 'КИПиА · ВЕЗА',
      isVezaSpecialist: true,
      whenIso: '2026-11-24T10:21:00.000Z',
      text: 'Штатно Modbus RTU по RS-485. BACnet IP — опция.',
      hasAttachment: true,
      attachment: 'Карта регистров ША П1.xlsx',
    },
    {
      channelKey: 'sh.ovik',
      lastMessageId: 'msg-488',
      objId: 'sh',
      objShort: 'Школа, мкр. Солнечный',
      channelId: 'ovik',
      channelTitle: 'ОВиК',
      unread: 1,
      authorName: 'Демо Инженер',
      authorInitials: 'ДИ',
      authorRole: 'ОВиК · ВЕЗА',
      isVezaSpecialist: true,
      whenIso: '2026-11-23T14:00:00.000Z',
      text: 'Распознал 15 систем из 17; у П7 и В7 расход написан от руки.',
      hasAttachment: false,
      bind: 'Ответ до 12.05',
    },
    {
      channelKey: 'sp2.du',
      lastMessageId: 'msg-410',
      objId: 'sp2',
      objShort: 'Северный парк, корп. 2',
      channelId: 'du',
      channelTitle: 'ДУ и ПД',
      unread: 1,
      authorName: 'Павел Рябов',
      authorInitials: 'ПР',
      authorRole: 'ОВиК · Югпроект',
      isVezaSpecialist: false,
      whenIso: '2026-11-24T11:30:00.000Z',
      text: 'ДУ1: трасса на кровле 14 м.',
      hasAttachment: false,
    },
  ],
};

test('buildCabinetNotifications builds draft statuses and VEZA specialist messages with explicit hasAttachment and ISO timestamps', () => {
  const items = buildCabinetNotifications(BASE_PAYLOAD, {
    recipientRole: 'designer_owner',
    now: FIXED_NOW,
  });

  // Closed request З-1030 and designer-authored message sp2.du should be omitted for designer
  assert.equal(items.some((i) => i.code === 'З-1030'), false);
  assert.equal(items.some((i) => i.baseKey === 'msg:sp2.du'), false);

  const draft1051 = items.find((i) => i.code === 'З-1051');
  assert.ok(draft1051);
  assert.equal(draft1051.category, 'draft');
  assert.match(draft1051.statusLabel, /Черновик · 2 из 2 к отправке/);
  assert.equal(draft1051.defaultUnread, true);
  assert.equal(draft1051.whenIso, '2026-11-24T11:02:00.000Z');

  const msgKip = items.find((i) => i.baseKey === 'msg:sp2.kip');
  assert.ok(msgKip);
  assert.equal(msgKip.hasAttachment, true);
  assert.equal(msgKip.metaNote, 'Карта регистров ША П1.xlsx');
  assert.match(msgKip.revisionKey, /msg-501/);

  // Dot in "Ответ до 12.05" must NOT be mistaken for an attachment
  const msgSh = items.find((i) => i.baseKey === 'msg:sh.ovik');
  assert.ok(msgSh);
  assert.equal(msgSh.hasAttachment, false);
});

test('VEZA engineer receives designer messages and role-appropriate request notifications while private drafts stay hidden', () => {
  const items = buildCabinetNotifications(BASE_PAYLOAD, {
    recipientRole: 'veza_engineer',
    now: FIXED_NOW,
  });

  // Designer's unsent draft З-1051 is hidden from VEZA staff
  assert.equal(items.some((i) => i.code === 'З-1051'), false);
  // Designer's message sp2.du IS shown to VEZA staff
  const designerMsg = items.find((i) => i.baseKey === 'msg:sp2.du');
  assert.ok(designerMsg);
  assert.equal(designerMsg.statusLabel, 'Новое сообщение проектировщика');
});

test('draft status change produces a new revisionKey and resurfaces a previously read notification as unread', () => {
  const initialItems = buildCabinetNotifications(BASE_PAYLOAD, { now: FIXED_NOW });
  const draftBefore = initialItems.find((i) => i.code === 'З-1051')!;
  const readRevisions: Record<string, string> = {
    [draftBefore.baseKey]: draftBefore.revisionKey,
  };
  assert.equal(isNotificationUnread(draftBefore, readRevisions), false);

  const updatedPayload: RawCabinetSyncPayload = {
    ...BASE_PAYLOAD,
    requests: BASE_PAYLOAD.requests.map((r) =>
      r.id === 'З-1051'
        ? {
            ...r,
            ver: 1,
            sentPositions: 1,
            lastHistoryWhat: 'отправлено: П2 (окончательный подбор)',
            lastHistoryWhenIso: '2026-11-24T11:59:30.000Z',
          }
        : r,
    ),
  };

  const nextItems = buildCabinetNotifications(updatedPayload, { now: FIXED_NOW });
  const draftAfter = nextItems.find((i) => i.code === 'З-1051')!;
  assert.notEqual(draftAfter.revisionKey, draftBefore.revisionKey);
  assert.match(draftAfter.statusLabel, /отправлено 1 из 2/);
  assert.equal(draftAfter.when, 'сейчас');
  assert.equal(isNotificationUnread(draftAfter, readRevisions), true);
});

test('filterNotifications, dismissal, and getNotificationCounts accurately separate drafts, messages, and unread states', () => {
  const items = buildCabinetNotifications(BASE_PAYLOAD, { now: FIXED_NOW });
  const readRevisions: Record<string, string> = {};
  const dismissedRevisions: Record<string, string> = {};

  const counts = getNotificationCounts(items, readRevisions, dismissedRevisions);
  assert.equal(counts.draftTotal, 3);
  assert.equal(counts.messageTotal, 2);
  assert.equal(counts.draftUnread, 2);
  assert.equal(counts.messageUnread, 2);
  assert.equal(counts.totalUnread, 4);

  const onlyMessages = filterNotifications(items, 'message', true, readRevisions, dismissedRevisions);
  assert.equal(onlyMessages.length, 2);

  // Dismiss one message
  dismissedRevisions[onlyMessages[0].baseKey] = onlyMessages[0].revisionKey;
  const afterDismiss = getNotificationCounts(items, readRevisions, dismissedRevisions);
  assert.equal(afterDismiss.messageTotal, 1);
  assert.equal(afterDismiss.messageUnread, 1);
  assert.equal(afterDismiss.totalUnread, 3);
});

test('full draft submission transitions status to sent and resurfaces as unread high-priority notification', () => {
  const sentPayload: RawCabinetSyncPayload = {
    ...BASE_PAYLOAD,
    requests: BASE_PAYLOAD.requests.map((r) =>
      r.id === 'З-1051'
        ? {
            ...r,
            status: 'sent',
            ver: 1,
            due: '26 ноя',
            sentPositions: 2,
            lastHistoryWhat: 'отправлено: П2 (окончательный подбор), П3 (предварительный подбор)',
            lastHistoryWhenIso: '2026-11-24T11:59:45.000Z',
          }
        : r,
    ),
  };

  const items = buildCabinetNotifications(sentPayload, { now: FIXED_NOW });
  const z1051 = items.find((i) => i.code === 'З-1051')!;
  assert.equal(z1051.statusLabel, 'Отправлена инженеру ВЕЗА');
  assert.equal(z1051.defaultUnread, true);
  assert.equal(isNotificationUnread(z1051, {}), true);
  assert.ok(z1051.priority >= 90);
});

test('validateSyncPayload safely handles malformed input without throwing', () => {
  const safe = validateSyncPayload({ requests: [null, { bad: 1 }], messages: 'oops' });
  assert.deepEqual(safe, { requests: [], messages: [] });
});
