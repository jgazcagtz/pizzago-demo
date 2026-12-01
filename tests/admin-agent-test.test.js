import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const chatSource = source.slice(source.indexOf('const agentTestStates ='), source.indexOf('function initCopilotGreeting()'));

function fixture(storage = new Map()) {
  class Element {
    constructor() { this.children = []; this.value = ''; this.disabled = false; this._text = ''; }
    set textContent(text) { this._text = String(text); this.children = []; }
    get textContent() { return this._text + this.children.map(child => child.textContent).join('\n'); }
    appendChild(child) { this.children.push(child); }
    querySelector() { return submit; }
  }
  const input = new Element(), log = new Element(), form = new Element(), submit = new Element();
  const nodes = { '#ai-test-log': log, '#ai-test-input': input, '#ai-test-form': form };
  const requests = [], events = new Map();
  const context = vm.createContext({
    crypto: webcrypto, AbortController, setTimeout: () => 0, clearTimeout() {},
    me: { uid: 'owner-a' }, scope: 'store-a',
    AT: (es, en) => en, $: key => nodes[key], document: { createElement: () => new Element() },
    renderAiReadiness() {},
    sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    fetch(url, options) {
      return new Promise((resolve, reject) => requests.push({ url, body: JSON.parse(options.body), resolve, reject }));
    },
    addEventListener: (event, callback) => events.set(event, callback),
  });
  context.window = context;
  vm.runInContext(chatSource, context);
  vm.runInContext(`globalThis.api = { send: sendAgentTest, sync: syncAgentTestView,
    setScope(value) { scope = value; syncAgentTestView(); },
    setOwner(value) { me = value; syncAgentTestView(); } };`, context);
  context.api.sync();
  return { api: context.api, input, log, submit, requests, storage, context };
}
const reply = (request, message) => request.resolve({ ok: true, json: async () => ({ message }) });

test('two admin test turns retain the server session and use unique request IDs', async () => {
  const { api, requests, log } = fixture();
  const first = api.send('I want one pizza');
  reply(requests[0], 'Which size?'); await first;
  const second = api.send('Large');
  reply(requests[1], 'One large pizza.'); await second;
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.sessionId, requests[1].body.sessionId);
  assert.notEqual(requests[0].body.requestId, requests[1].body.requestId);
  for (const request of requests) {
    assert.equal(request.url, '/api/ai-chat'); assert.equal(request.body.mode, 'customer');
    assert.equal(request.body.storeId, 'store-a'); assert.equal('history' in request.body, false);
    assert.match(request.body.sessionId, /^[A-Za-z0-9_-]{16,180}$/);
    assert.match(request.body.requestId, /^[A-Za-z0-9_-]{16,100}$/);
  }
  assert.deepEqual(log.children.map(child => child.textContent), ['I want one pizza', 'Which size?', 'Large', 'One large pizza.']);
});

test('duplicate clicks make one request and retry an ambiguous failure without a duplicate turn', async () => {
  const { api, requests, log, input, submit } = fixture();
  const first = api.send('Same message');
  input.value = 'A new unsent draft';
  await api.send('Same message');
  assert.equal(requests.length, 1); assert.equal(submit.disabled, true);
  assert.equal(input.value, 'A new unsent draft');
  requests[0].reject(new Error('private upstream failure details')); await first;
  assert.equal(submit.disabled, false);
  assert.equal(input.value, 'A new unsent draft');
  assert.doesNotMatch(log.textContent, /private upstream/);
  const retry = api.send('Same message');
  assert.equal(requests[1].body.requestId, requests[0].body.requestId);
  assert.equal(requests[1].body.sessionId, requests[0].body.sessionId);
  reply(requests[1], '<img src=x onerror=alert(1)>'); await retry;
  assert.equal(log.children.filter(child => child.className === 'chat-msg me').length, 1);
  assert.equal(log.children[1].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(log.children[1].children.length, 0, 'model text never becomes HTML');
});

test('account and tenant changes isolate sessions, drafts, and late responses', async () => {
  const { api, requests, log, input, submit } = fixture();
  const a = api.send('Store A message'); input.value = 'Store A draft';
  api.setScope('store-b');
  assert.equal(log.textContent, ''); assert.equal(input.value, ''); assert.equal(submit.disabled, false);
  const b = api.send('Store B message');
  assert.notEqual(requests[0].body.sessionId, requests[1].body.sessionId);
  reply(requests[0], 'Private store A reply'); await a;
  assert.doesNotMatch(log.textContent, /store A/i); assert.equal(submit.disabled, true);
  reply(requests[1], 'Store B reply'); await b;
  api.setScope('store-a');
  assert.match(log.textContent, /Private store A reply/); assert.equal(input.value, 'Store A draft');
  const a2 = api.send('Store A follow-up');
  assert.equal(requests[2].body.sessionId, requests[0].body.sessionId);
  api.setOwner(null); assert.equal(log.textContent, ''); assert.equal(input.value, '');
  api.setOwner({ uid: 'owner-b' });
  const other = api.send('Other owner same store');
  assert.notEqual(requests[3].body.sessionId, requests[0].body.sessionId);
  reply(requests[2], 'Late first owner reply'); await a2;
  assert.doesNotMatch(log.textContent, /first owner|Store A/);
  reply(requests[3], 'Other owner reply'); await other;
});

test('a failed HTTP response retains the same request across a tab reload', async () => {
  const before = fixture();
  const first = before.api.send('Retry after reload');
  before.requests[0].resolve({ ok: false, json: async () => ({ error: 'ai_unavailable' }) }); await first;
  const after = fixture(before.storage);
  assert.equal(after.input.value, 'Retry after reload');
  const retry = after.api.send(after.input.value);
  assert.deepEqual(after.requests[0].body, before.requests[0].body);
  reply(after.requests[0], 'Recovered committed response'); await retry;
  const saved = JSON.parse([...before.storage.values()][0]);
  assert.equal(saved.pending, null);
  assert.match(source, /scope = newScope;\s*syncAgentTestView\(\)/);
  assert.match(source, /function showLogin\(\)[\s\S]*?stopListeners\(\);\s*syncAgentTestView\(\)/);
});

test('a direct authenticated A-to-B event clears A chat before profile reads and before showing B panel', async () => {
  const { api, requests, log, input, context } = fixture();
  const first = api.send('Owner A private test');
  reply(requests[0], 'Owner A private answer'); await first;
  input.value = 'Owner A unsent draft';
  const profileReads = [], panelContents = [];
  Object.assign(context, {
    authGeneration: 0, privateStoreProfiles: new Map(), GOD_EMAILS: [], STAFF_EMAILS: [],
    stopListeners() {}, recoverPlanPayment() {}, resetCopilotSession() {}, resetOwnerTransientState() {},
    // handleAdminUser también descarta capas y borradores de editor: en este
    // contexto recortado se stubbean como el resto del panel.
    dismissAllDialogs() {}, clearOwnerEditorState() {},
    showPanel() { panelContents.push(log.textContent); },
    db: { collection() { return { doc() { return {
      get: () => new Promise(resolve => profileReads.push(resolve)),
    }; } }; } },
  });
  context.document.getElementById = () => ({ hidden: false });
  vm.runInContext(source.slice(source.indexOf('async function handleAdminUser(user)'), source.indexOf('function showVerification(user)')), context);
  const change = vm.runInContext("handleAdminUser({uid:'owner-b',email:'b@example.test',emailVerified:true})", context);
  assert.equal(profileReads.length, 2);
  assert.equal(log.textContent, '', 'old transcript clears while account verification is pending');
  assert.equal(input.value, '', 'old draft is not visible during the auth transition');
  profileReads.forEach(resolve => resolve({ exists: true, data: () => ({ role: 'owner' }) }));
  await change;
  assert.equal(context.me.uid, 'owner-b'); assert.equal(context.scope, 'owner-b');
  assert.deepEqual(panelContents, ['']); assert.equal(input.value, '');
  const second = api.send('Owner B test');
  assert.equal(requests[1].body.storeId, 'owner-b');
  assert.notEqual(requests[1].body.sessionId, requests[0].body.sessionId);
  reply(requests[1], 'Owner B answer'); await second;
  assert.doesNotMatch(log.textContent, /Owner A/);
});
