import test from 'node:test';
import assert from 'node:assert/strict';
import { claimRecord, releaseClaim, updatePath, sendTelegram, deliverPending, matchesSecret } from '../lib/telegram.js';

function memoryStore() {
  const docs = new Map(); let version = 0;
  return {
    docs,
    read: async path => docs.get(path.join('/')) || null,
    commit: async writes => {
      for (const write of writes) {
        const old = docs.get(write.path.join('/'));
        if (write.create && old || write.updateTime && old?._updateTime !== write.updateTime) throw Object.assign(new Error('conflict'), { status: 409 });
      }
      for (const write of writes) docs.set(write.path.join('/'), { ...write.data, _updateTime: String(++version) });
    }
  };
}
test('update identity is scoped to integration; failed attempts can retry across workers', async () => {
  const db = memoryStore(), path = updatePath('bot-one', 5);
  assert.notDeepEqual(path, updatePath('bot-two', 5));
  const first = await claimRecord(path, {}, { ...db, now: 1000 });
  await assert.rejects(claimRecord(path, {}, { ...db, now: 2000 }), /request_in_progress/);
  await releaseClaim(first, { state: 'failed' }, db);
  const retried = await claimRecord(path, {}, { ...db, now: 3000 });
  assert.notEqual(first.owner, retried.owner);
  await releaseClaim(first, { state: 'completed' }, db);
  assert.equal((await db.read(path)).claimOwner, retried.owner);
  await releaseClaim(retried, { state: 'completed' }, db);
  assert.equal((await claimRecord(path, {}, db)).completed, true);
});
test('expired leases can recover without process-local state', async () => {
  const db = memoryStore(), path = updatePath('bot', 10);
  const first = await claimRecord(path, {}, { ...db, now: 1000 });
  const recovered = await claimRecord(path, {}, { ...db, now: 80001 });
  assert.notEqual(recovered.owner, first.owner);
});
test('delivery failure keeps persisted reply pending; retry sends same reply then completes', async () => {
  const db = memoryStore(), path = updatePath('bot', 11);
  const claim = await claimRecord(path, {}, db);
  await releaseClaim(claim, { state: 'delivery_pending', replyText: 'Saved order' }, db);
  let sends = 0;
  await assert.rejects(deliverPending(claim, 'token', '123', { ...db, send: async () => { sends++; throw new Error('offline'); } }));
  assert.equal((await db.read(path)).state, 'delivery_pending');
  const retry = await claimRecord(path, {}, db);
  await deliverPending(retry, 'token', '123', { ...db, send: async (_token, _chat, text) => { sends++; assert.equal(text, 'Saved order'); return { message_id: 20 }; } });
  assert.equal((await db.read(path)).state, 'completed');
  assert.equal(sends, 2);
});
test('cannot send confirmation without persisted pending receipt', async () => {
  const db = memoryStore(), claim = await claimRecord(updatePath('bot', 12), {}, db);
  await assert.rejects(deliverPending(claim, 'token', '123', { ...db, send: async () => assert.fail('must not send') }), /invalid_delivery_state/);
});
test('Telegram checks JSON success and retries rejected markup only as plain text', async () => {
  const token = '123456789:abcdefghijklmnopqrstuvwxyzABCDE';
  const payloads = [];
  const fetchImpl = async (_url, options) => {
    payloads.push(JSON.parse(options.body));
    return payloads.length === 1 ? { ok: false, status: 400, json: async () => ({ ok: false, error_code: 400, description: "can't parse entities" }) } : { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  await sendTelegram(token, '123', 'a_b', { parseMode: 'Markdown', fetchImpl });
  assert.equal(payloads.length, 2);
  assert.equal(payloads[1].parse_mode, undefined);
  await assert.rejects(sendTelegram(token, '123', 'x', { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: false }) }) }), /telegram_delivery_failed/);
});
test('independent webhook secret comparison rejects malformed and multibyte inputs', () => {
  assert.equal(matchesSecret('abc', 'abc'), true);
  assert.equal(matchesSecret('aaa', 'abc'), false);
  assert.equal(matchesSecret('é', 'a'), false);
  assert.equal(matchesSecret(undefined, 'abc'), false);
});
