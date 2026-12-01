import test from 'node:test';
import assert from 'node:assert/strict';
import telegramHandler from '../server/telegram.js';
import setupHandler from '../server/tg-setup.js';
import aiHandler from '../server/ai-chat.js';
import leadsHandler from '../server/leads.js';
import { fsToFields, fsReadFields } from '../lib/firestore.js';
import { seal } from '../lib/secrets.js';
import { loadStoreAndMenu } from '../lib/ai.js';

const tenant = 'abcdefghijklmnopqrst';
const integrationId = 'a'.repeat(48);
const token = '123456789:abcdefghijklmnopqrstuvwxyzABCDE';
const webhookSecret = 'b'.repeat(64);
const prefix = 'projects/demo-pizzago-unit/databases/(default)/documents/';
const res = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.statusCode = n; return this; }, json(data) { this.body = data; return this; }, end() { return this; } });
const request = (updateId = 1, message = 'confirmar') => ({ method: 'POST', url: '/api/telegram?i=' + integrationId, headers: { 'x-telegram-bot-api-secret-token': webhookSecret }, body: { update_id: updateId, message: { chat: { id: 123, type: 'private' }, text: message, from: { first_name: 'Ana' } } } });

function harness(t) {
  const previousFetch = global.fetch;
  const savedEnv = { FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID, FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST, INTEGRATION_ENCRYPTION_KEY: process.env.INTEGRATION_ENCRYPTION_KEY, FIREBASE_API_KEY: process.env.FIREBASE_API_KEY, CEREBRAS_API_KEY: process.env.CEREBRAS_API_KEY };
  process.env.FIREBASE_PROJECT_ID = 'demo-pizzago-unit';
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  process.env.INTEGRATION_ENCRYPTION_KEY = 'c'.repeat(64);
  process.env.FIREBASE_API_KEY = 'fake-key';
  process.env.CEREBRAS_API_KEY = 'fake-llm-key';
  t.after(() => { global.fetch = previousFetch; for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const docs = new Map(), events = [], calls = [];
  let version = 0;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const put = (path, data) => docs.set(path, { name: prefix + path, fields: fsToFields(data), updateTime: 'v' + ++version });
  const get = path => docs.has(path) ? fsReadFields(docs.get(path).fields) : null;
  const state = { docs, events, calls, put, get, failOrderCommit: false, failSend: false, failGuard: false, guardCalls: [], llmCalls: 0 };
  global.fetch = async (input, options = {}) => {
    const url = new URL(input), body = options.body ? JSON.parse(options.body) : {};
    if (url.hostname === '127.0.0.1') {
      const path = decodeURIComponent(url.pathname).split('/documents')[1].replace(/^\//, '');
      if (path === ':commit') {
        const writes = body.writes;
        if (state.failOrderCommit && writes.some(w => w.update?.name.includes('/orderRequests/'))) { state.failOrderCommit = false; return json({ error: { status: 'UNAVAILABLE' } }, 503); }
        for (const w of writes) {
          const p = (w.update?.name || w.delete).slice(prefix.length), previous = docs.get(p), condition = w.currentDocument;
          if (condition?.exists === false && previous) return json({ error: { status: 'ALREADY_EXISTS' } }, 409);
          if (condition?.updateTime && previous?.updateTime !== condition.updateTime || condition?.exists === true && !previous) return json({ error: { status: 'FAILED_PRECONDITION' } }, 412);
        }
        for (const w of writes) {
          const p = (w.update?.name || w.delete).slice(prefix.length);
          if (w.delete) docs.delete(p);
          else docs.set(p, { ...w.update, fields: { ...(w.updateMask ? docs.get(p)?.fields : {}), ...w.update.fields }, updateTime: 'v' + ++version });
          events.push('write:' + p);
        }
        return json({ writeResults: writes.map(() => ({ updateTime: 'v' + version })) });
      }
      if (url.searchParams.has('pageSize')) {
        const documents = [...docs.entries()].filter(([p]) => p.startsWith(path + '/') && p.split('/').length === path.split('/').length + 1).map(([, d]) => d);
        if (documents.length > 200) return json(url.searchParams.get('pageToken') ? { documents: documents.slice(200) } : { documents: documents.slice(0, 200), nextPageToken: 'next-page' });
        return json({ documents });
      }
      return docs.has(path) ? json(docs.get(path)) : json({ error: { status: 'NOT_FOUND' } }, 404);
    }
    if (url.hostname === 'identitytoolkit.googleapis.com') return json({ users: [{ localId: tenant, email: 'owner@example.com', emailVerified: true }] });
    if (url.hostname === 'api.cerebras.ai') {
      state.llmCalls++;
      return json({ choices: [{ message: { content: JSON.stringify({ message: 'Revisa el carrito', cart: [{ productId: 'pizza', size: '', options: [], quantity: 1 }], customerName: 'Ana', customerPhone: '5512345678', stage: 'ready' }) } }] });
    }
    if (url.hostname === 'api.telegram.org') {
      calls.push({ pathname: url.pathname, body });
      if (url.pathname.endsWith('/sendMessage')) { events.push('send'); if (state.failSend) { state.failSend = false; return json({ ok: false, error_code: 500, description: 'temporary' }, 500); } return json({ ok: true, result: { message_id: 42 } }); }
      if (url.pathname.endsWith('/getMe')) return json({ ok: true, result: { id: 123456789, username: 'test_bot', first_name: 'Test' } });
      return json({ ok: true, result: true });
    }
    if (url.hostname === 'agent.pizzago.online' && url.pathname === '/lead') {
      state.guardCalls.push(body);
      if (state.failGuard) return json({ status: 'error' }, 503);
      return json({ status: 'ok' });
    }
    assert.fail('Unexpected outbound request: ' + url.hostname);
  };
  put('stores/' + tenant, { storeName: 'Test', activeUntil: '2099-01-01', ai: { enabled: true }, currency: 'USD' });
  put('stores/' + tenant + '/menu/pizza', { name: 'Pizza', price: 199, available: true });
  put('integrationLookup/' + integrationId, { tenantId: tenant, provider: 'telegram', enabled: true });
  put('integrationSecrets/' + tenant + '_telegram', { tenantId: tenant, provider: 'telegram', integrationId, secret: seal({ token, webhookSecret }), enabled: true });
  put('aiChats/tg_' + tenant + '_123', { tenantId: tenant, channel: 'telegram', stage: 'ready', quoteId: 'quote1', cart: [{ productId: 'pizza', name: 'Pizza', quantity: 1, qty: 1, size: '', options: [], notes: '', unitPrice: 199, unitPriceMinor: 19900, lineTotalMinor: 19900 }], customerName: 'Ana', customerPhone: '5512345678', messages: [], createdAt: new Date() });
  return state;
}

test('confirmation persists immutable request before send; duplicate update creates/sends once', async t => {
  const h = harness(t), first = res();
  await telegramHandler(request(), first);
  assert.equal(first.statusCode, 200);
  const orderRequests = [...h.docs.keys()].filter(p => p.startsWith('orderRequests/'));
  assert.equal(orderRequests.length, 1);
  assert.equal(h.get(orderRequests[0]).currency, 'USD');
  assert.ok(h.events.indexOf('write:' + orderRequests[0]) < h.events.indexOf('send'));
  const repeat = res(); await telegramHandler(request(), repeat);
  assert.equal(repeat.body.duplicate, true);
  assert.equal(h.events.filter(e => e === 'send').length, 1);
});
test('failed request commit sends nothing and retry can persist successfully', async t => {
  const h = harness(t); h.failOrderCommit = true;
  const first = res(); await telegramHandler(request(), first);
  assert.equal(first.statusCode, 503);
  assert.equal(h.events.includes('send'), false);
  const retry = res(); await telegramHandler(request(), retry);
  assert.equal(retry.statusCode, 200);
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('orderRequests/')).length, 1);
});
test('failed Telegram delivery retries persisted reply without rerunning model or creating request', async t => {
  const h = harness(t); h.failSend = true;
  const first = res(); await telegramHandler(request(), first);
  assert.equal(first.statusCode, 502);
  const retry = res(); await telegramHandler(request(), retry);
  assert.equal(retry.statusCode, 200);
  assert.equal(h.llmCalls, 0);
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('orderRequests/')).length, 1);
});
test('owner disconnect uses encrypted stored credential without token reentry', async t => {
  const h = harness(t), response = res();
  await setupHandler({ method: 'POST', headers: {}, body: { idToken: 'fake', agentId: tenant, action: 'disconnect' } }, response);
  assert.equal(response.statusCode, 200);
  assert.ok(h.calls.some(c => c.pathname.endsWith('/deleteWebhook') && c.pathname.includes(token)));
  assert.equal(h.get('stores/' + tenant).telegram.linked, false);
});
test('new connection configures opaque webhook and independent secret only', async t => {
  const h = harness(t), response = res();
  await setupHandler({ method: 'POST', headers: {}, body: { idToken: 'fake', agentId: tenant, action: 'connect', token } }, response);
  assert.equal(response.statusCode, 200);
  const configured = h.calls.find(c => c.pathname.endsWith('/setWebhook')).body;
  assert.match(configured.url, /\?i=[a-f0-9]{48}$/);
  assert.equal(configured.url.includes(token), false);
  assert.equal(JSON.stringify(response.body).includes(token), false);
  assert.notEqual(configured.secret_token, webhookSecret);
  assert.equal(configured.drop_pending_updates, false);
});
test('web AI retries return cached validated turn and persist complete transcript once', async t => {
  const h = harness(t), body = { storeId: tenant, message: 'Pizza', sessionId: 'session_1234567890abcdef', requestId: 'request_1234567890abcdef' };
  const a = res(); await aiHandler({ method: 'POST', headers: {}, body }, a);
  assert.equal(a.statusCode, 200);
  assert.equal(a.body.cart[0].unitPriceMinor, 19900);
  assert.equal(a.body.currency, 'USD');
  const b = res(); await aiHandler({ method: 'POST', headers: {}, body }, b);
  assert.equal(b.statusCode, 200);
  assert.equal(h.llmCalls, 1);
  assert.equal(h.get('aiChats/' + a.body.chatId).messages.length, 2);
  const changed = res(); await aiHandler({ method: 'POST', headers: {}, body: { ...body, message: 'Different' } }, changed);
  assert.equal(changed.statusCode, 409);
});
test('lead timeout retry uses one immutable submission and rejects mismatched reuse', async t => {
  const h = harness(t), body = { name: 'Ana', business: 'Pizza', phone: '5512345678', submissionId: 'submission_1234567890' };
  for (let i = 0; i < 2; i++) { const response = res(); await leadsHandler({ method: 'POST', headers: {}, body }, response); assert.equal(response.statusCode, 200); }
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('leads/')).length, 1);
  assert.equal(h.guardCalls.length, 1);
  const changed = res(); await leadsHandler({ method: 'POST', headers: {}, body: { ...body, phone: '5512345679' } }, changed);
  assert.equal(changed.statusCode, 409);
});

test('successful lead notifies the guarded capture endpoint once with the complete payload', async t => {
  const h = harness(t), response = res();
  await leadsHandler({
    method: 'POST', headers: {},
    body: {
      name: 'Ana', business: 'Pizza', phone: '5512345678', email: 'ana@example.com',
      branches: '2', plan: 'Starter', message: ' Quiero   una propuesta. ', idioma: 'en',
      submissionId: 'submission_1234567890'
    }
  }, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { ok: true });
  assert.deepEqual(h.guardCalls, [{
    nombre: 'Ana', email: 'ana@example.com',
    resumen: 'Pizza · 2 · Starter · Quiero una propuesta.',
    interes: 'Starter', empresa: 'Pizza', telefono: '5512345678',
    idioma: 'en', conversation_id: 'submission_1234567890'
  }]);
});

test('a failed guard notification preserves the stored lead response', async t => {
  const h = harness(t); h.failGuard = true;
  const response = res();
  await leadsHandler({
    method: 'POST', headers: {},
    body: { name: 'Ana', business: 'Pizza', phone: '5512345678', email: 'ana@example.com', submissionId: 'submission_1234567890' }
  }, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { ok: true });
  assert.equal(h.guardCalls.length, 1);
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('leads/')).length, 1);
});

test('an idempotent lead replay does not notify the guard again', async t => {
  const h = harness(t), body = { name: 'Ana', business: 'Pizza', phone: '5512345678', email: 'ana@example.com', submissionId: 'submission_1234567890' };
  for (let i = 0; i < 2; i++) {
    const response = res();
    await leadsHandler({ method: 'POST', headers: {}, body }, response);
    assert.deepEqual(response.body, { ok: true });
  }
  assert.equal(h.guardCalls.length, 1);
});
test('new Telegram order clears previous conversion IDs before another confirmation', async t => {
  const h = harness(t), path = 'aiChats/tg_' + tenant + '_123';
  h.put(path, { ...h.get(path), stage: 'converted', orderId: 'old-order', orderRequestId: 'old-request' });
  h.put('orderRequests/old-request', { tenantId: tenant, state: 'converted', orderId: 'old-order' });
  const fresh = res(); await telegramHandler(request(2, 'nuevo pedido'), fresh);
  assert.equal(fresh.statusCode, 200);
  assert.equal(h.get(path).orderId, null);
  assert.equal(h.get(path).orderRequestId, null);
  const confirm = res(); await telegramHandler(request(3, 'confirmar'), confirm);
  assert.equal(confirm.statusCode, 200);
  assert.notEqual(h.get(path).orderRequestId, 'old-request');
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('orderRequests/')).length, 2);
});
test('legacy price-only Telegram cart is recovered through explicit reselection', async t => {
  const h = harness(t), path = 'aiChats/tg_' + tenant + '_123';
  h.put(path, { ...h.get(path), cart: [{ name: 'Pizza', qty: 1, unitPrice: 1 }] });
  const response = res(); await telegramHandler(request(), response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(h.get(path).cart, []);
  assert.equal(h.get(path).stage, 'chatting');
  assert.equal([...h.docs.keys()].filter(p => p.startsWith('orderRequests/')).length, 0);
});
test('AI menu loads every Firestore page including item 201', async t => {
  const h = harness(t);
  for (let i = 0; i < 200; i++) h.put('stores/' + tenant + '/menu/extra' + i, { name: 'Extra ' + i, price: 10 });
  const result = await loadStoreAndMenu(tenant);
  assert.equal(result.items.length, 201);
  assert.equal(result.items.at(-1).name, 'Extra 199');
});
