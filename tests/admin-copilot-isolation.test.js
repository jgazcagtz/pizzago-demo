import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

/* Aislamiento del copiloto entre cuentas y tiendas (auditoría del panel):
   nada del dueño A — historial, borrador, tarjetas, solicitudes en vuelo —
   puede verse o aplicarse bajo la identidad del dueño B. Ejecuta el
   sendCopilot/applyCopilotAction/resetCopilotSession reales de admin.js. */
const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function harness() {
  const nodes = new Map(), writes = [], toasts = [];
  let pendingFetches = [];
  const node = () => ({
    textContent: '', value: '', disabled: false, hidden: false,
    scrollTop: 0, scrollHeight: 0, dataset: {}, children: [], className: '',
    inserted: [],
    set innerHTML(v) { this._html = v; if (v === '') { this.inserted = []; this.children = []; } },
    get innerHTML() { return this._html || ''; },
    classList: { add() {}, remove() {} },
    insertAdjacentHTML(_position, html) { this.inserted.push(html); this.children.push({ textContent: html }); },
    get lastElementChild() { return this.children.at(-1) || null; },
    get firstChild() { return this.children[0]; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, append(...items) { this.children.push(...items); }, appendChild(child) { if (this.children.length >= 3) this.children.shift(); this.children.push(child); }, replaceChildren(...items) { this.children = items; this.inserted = []; },
    remove() {}, setAttribute() {}, focus() {}, select() {},
  });
  const context = vm.createContext({
    console, URL, Intl, Date, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    AbortController, crypto: webcrypto,
    location: { origin: 'https://pizzago.test', search: '' },
    DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [{ id: 'pizzas', name: 'Pizzas' }],
    BRAND: { currency: { code: 'MXN' }, landing: { url: 'https://pizzago.test' } },
    document: {
      addEventListener() {}, querySelectorAll() { return []; },
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector); },
      getElementById(id) { return this.querySelector('#' + id); },
      createElement: node,
    },
    fetch: (_url, options) => new Promise((resolve, reject) => pendingFetches.push({ url: _url, options, resolve, reject, done: false })),
    toast: (message, isError) => toasts.push({ message, isError }),
  });
  context.window = context;
  vm.runInContext(coreSource, context);
  vm.runInContext(adminSource, context);
  // auth/db/scope/me son declaraciones léxicas del módulo: se asignan aquí.
  vm.runInContext(`startScopeListeners=()=>{}; applyRoleVisibility=()=>{}; switchView=()=>{};
    auth = { currentUser: { getIdToken: async () => 'id-token' } };
    firebase = { firestore: { FieldValue: { serverTimestamp: () => 'server-time' } } };
    db = { batch: () => ({ set: (...a) => __record(['set', ...a]), commit: async () => __record(['commit']) }),
           collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({}) }), set: async () => __record(['set']), update: async () => __record(['update']) }) }) };
    globalThis.api = {
      send: sendCopilot,
      setScope(value) { switchScope(value); },
      setOwner(value) { me = value; resetCopilotSession(); resetOwnerTransientState(); },
      reset: () => { resetCopilotSession(); },
      apply: applyCopilotAction,
      makeCard: () => ({ dataset: {}, querySelector: () => null, querySelectorAll: () => [] }),
    };`, context);
  const api = context.api;
  context.__record = entry => writes.push(entry);
  api.getWrites = () => writes;
  // el toast real escribe en #toasts: los mensajes llegan vía innerHTML del nodo
  api.getToasts = () => (nodes.get('#toasts')?.children || []).map(child => ({ message: child.innerHTML || child.textContent || '' }));
  api.pendingFetches = () => pendingFetches.filter(entry => !entry.done);
  api.flushFetches = () => { pendingFetches = []; };
  const log = () => nodes.get('#copilot-log');
  const send = () => nodes.get('#copilot-send');
  const input = () => nodes.get('#copilot-input');
  return { api, log, send, input, nodes };
}

function respond(request, body, ok = true) {
  request.done = true;
  request.resolve({ ok, json: async () => body });
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const logText = log => log().inserted.join('\n');

test('a copilot reply never reaches the log after an account switch mid-flight', async () => {
  const { api, log, send } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-a');
  const first = api.send('secret plan for A');
  await tick();
  assert.equal(send().disabled, true);
  api.setOwner({ uid: 'owner-b', email: 'b@test' });
  assert.equal(log().inserted.length, 0, 'visible conversation clears on identity change');
  assert.equal(send().disabled, false, 'new session starts with usable controls');
  respond(api.pendingFetches()[0], { reply: 'A private reply' });
  await first;
  assert.doesNotMatch(logText(log), /A private reply/);
  assert.equal(send().disabled, false, 'late response cannot change the new session controls');
  assert.equal(api.pendingFetches().length, 0);
});

test('owner B requests never carry owner A conversation history', async () => {
  const { api } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-a');
  const first = api.send('what is my secret promo');
  await tick();
  respond(api.pendingFetches()[0], { reply: 'here is your answer' });
  await first;
  api.setOwner({ uid: 'owner-b', email: 'b@test' });
  const second = api.send('hello');
  await tick();
  const body = JSON.parse(api.pendingFetches()[0].options.body);
  assert.equal(body.storeId, 'store-a');
  assert.deepEqual(body.history, [], 'a new identity starts with an empty history');
  assert.doesNotMatch(JSON.stringify(body), /secret promo/);
  respond(api.pendingFetches()[0], { reply: 'welcome' });
  await second;
});

test('logout then a different login starts a clean session', async () => {
  const { api, log, input } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-a');
  input().value = 'unsent draft from A';
  api.setOwner(null);   // logout limpia la conversación visible
  assert.equal(log().inserted.length, 0);
  assert.equal(input().value, '');
  api.setOwner({ uid: 'owner-b', email: 'b@test' });
  const sendPromise = api.send('first message as B');
  await tick();
  const body = JSON.parse(api.pendingFetches()[0].options.body);
  assert.deepEqual(body.history, []);
  respond(api.pendingFetches()[0], { reply: 'hi B' });
  await sendPromise;
});

test('switching tenants during an in-flight copilot request rejects the late response and busy leaks', async () => {
  const { api, log, send } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-a');
  const inflight = api.send('message for store A');
  await tick();
  api.setScope('store-b');
  assert.equal(log().inserted.length, 0);
  respond(api.pendingFetches()[0], { reply: 'reply meant for store A' });
  await inflight;
  assert.doesNotMatch(logText(log), /reply meant for store A/);
  assert.equal(send().disabled, false);
  // la sesión nueva (store-b) puede enviar de inmediato con historial vacío
  const next = api.send('message for store B');
  await tick();
  const body = JSON.parse(api.pendingFetches()[0].options.body);
  assert.equal(body.storeId, 'store-b');
  assert.deepEqual(body.history, []);
  respond(api.pendingFetches()[0], { reply: 'reply for B' });
  await next;
});

test('a late copilot error under another identity shows nothing and leaves controls usable', async () => {
  const { api, log, send } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-a');
  const inflight = api.send('will fail late');
  await tick();
  api.setOwner({ uid: 'owner-b', email: 'b@test' });
  const request = api.pendingFetches()[0];
  request.done = true;
  request.reject(new Error('private upstream failure'));
  await inflight;
  assert.doesNotMatch(logText(log), /private upstream/);
  assert.equal(send().disabled, false);
  api.flushFetches();
});

test('an action proposal from another owner cannot be applied under the active identity', async () => {
  const { api } = harness();
  api.setOwner({ uid: 'owner-b', email: 'b@test' }); api.setScope('store-a');
  const card = api.makeCard();
  await api.apply(card, { type: 'add_products', products: [{ name: 'A pizza', cat: 'pizzas', price: 10 }], _scope: 'store-a', _uid: 'owner-a' });
  assert.equal(api.getWrites().length, 0, 'stale owner card is rejected before any write');
  assert.ok(api.getToasts().some(t => /otra cuenta|another account/i.test(t.message)));
  // la tarjeta del dueño activo sí puede aplicarse
  const own = api.makeCard();
  await api.apply(own, { type: 'add_products', products: [{ name: 'B pizza', cat: 'pizzas', price: 12 }], _scope: 'store-a', _uid: 'owner-b' });
  assert.ok(api.getWrites().some(entry => entry[0] === 'commit'), 'active owner proposal applies');
});

test('a proposal from another tenant is rejected for the active owner', async () => {
  const { api } = harness();
  api.setOwner({ uid: 'owner-a', email: 'a@test' }); api.setScope('store-b');
  const card = api.makeCard();
  await api.apply(card, { type: 'add_branch', branch: { name: 'X' }, _scope: 'store-a', _uid: 'owner-a' });
  assert.equal(api.getWrites().length, 0);
});
