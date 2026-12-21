import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActorRef } from '@veza/core';
import { LkoutChatSync, OFFLINE_SEND_NOTE } from './chatSync';
import type { ServiceClient } from './service/client';

test('R17: LkoutChatSync маскирует имя сотрудника, фильтрует internal и ставит отправку в очередь офлайн', async () => {
  let online = true;
  const fakeClient = {
    async serviceCall(_path: string, body: any) {
      if (!online) throw new Error('ECONNREFUSED');
      if (body.op === 'messages') {
        return {
          ok: true,
          status: 200,
          data: {
            ok: true,
            messages: [
              { id: 'm1', topicId: 't1', senderKind: 'veza', senderLabel: 'ВЕЗА · Иван С.', content: 'Привет', createdAt: '2026-11-27T10:00:00Z' },
              { id: 'm2', topicId: 't1', senderKind: 'veza', senderLabel: 'ВЕЗА', content: 'Секрет', internal: true, createdAt: '2026-11-27T10:01:00Z' },
            ],
          },
        };
      }
      if (body.op === 'send') {
        return {
          ok: true,
          status: 200,
          data: {
            ok: true,
            message: { id: 'm3', topicId: body.topicId, senderKind: 'designer', senderLabel: body.designerName || 'des', content: body.text, createdAt: '2026-11-27T10:02:00Z' },
          },
        };
      }
      return { ok: true, status: 200, data: { ok: true, topics: [] } };
    },
  } as unknown as ServiceClient;

  const sync = new LkoutChatSync({ client: fakeClient, staffAliasMode: 'engineer' });
  const actor: Extract<ActorRef, { kind: 'designer' }> = { kind: 'designer', userId: 'des-1', orgId: 'org-1' };

  const res = await sync.listMessages(actor, 't1');
  assert.equal(res.offline, false);
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0]!.senderLabel, 'Инженер ВЕЗА');

  online = false;
  const queued = await sync.sendMessage(actor, { topicId: 't1', text: 'Офлайн сообщение', designerName: 'Петров' });
  assert.equal(queued.offline, true);
  assert.equal(queued.data.deliveryStatus, 'queued');
  assert.equal(queued.notice, OFFLINE_SEND_NOTE);

  online = true;
  const flushed = await sync.flushPending();
  assert.equal(flushed.sent, 1);
  assert.equal(flushed.remaining, 0);
});
