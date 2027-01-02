import test from 'node:test';
import assert from 'node:assert/strict';
import { notificationRoute } from './notification-route.ts';

const base = { userId: 'u', deviceId: 'd' };

test('an alert opens the chat or the page it is about', () => {
  assert.deepEqual(notificationRoute({ ...base, chatId: 'cht_abc' }, 'u', 'd'), { pathname: '/chat/[id]', params: { id: 'cht_abc' } });
  assert.deepEqual(notificationRoute({ ...base, page: 'entitlements' }, 'u', 'd'), { pathname: '/entitlements' });
  assert.deepEqual(notificationRoute({ ...base, page: 'usage' }, 'u', 'd'), { pathname: '/usage' });
});

test('an alert for someone else, for another device or with a made-up id opens nothing', () => {
  assert.equal(notificationRoute({ ...base, chatId: 'cht_abc' }, 'other', 'd'), null);
  assert.equal(notificationRoute({ ...base, chatId: 'cht_abc' }, 'u', 'other'), null);
  assert.equal(notificationRoute({ ...base, chatId: '../settings' }, 'u', 'd'), null);
});

test('an alert about a channel or a direct message, from before they were removed, opens nothing', () => {
  for (const conversationId of ['ch_general', 'dm_abc']) assert.equal(notificationRoute({ ...base, conversationId, threadRoot: '42' }, 'u', 'd'), null);
});
