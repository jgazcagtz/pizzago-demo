import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function fixture(openCount = 1) {
  const nodes = new Map(), listeners = [], reads = [];
  const node = () => ({ innerHTML: '', textContent: '', hidden: false, disabled: false, children: [],
    querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, appendChild() {},
    append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; },
    remove() {}, classList: { add() {}, remove() {} } });
  const context = vm.createContext({ console, URL, Intl, Date, setTimeout: () => 0, clearTimeout, setInterval, clearInterval,
    location: { origin: 'https://pizzago.test', search: '' }, DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [],
    BRAND: { currency: { code: 'MXN' } }, firebase: { firestore: { Timestamp: { fromDate: value => value } } },
    document: { addEventListener() {}, querySelectorAll: () => [], createElement: node,
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector); },
      getElementById(id) { return this.querySelector('#' + id); } } });
  context.window = context;
  vm.runInContext(coreSource, context);
  vm.runInContext(adminSource, context);
  const records = Array.from({ length: 200 + openCount }, (_, i) => ({ id: `order-${i}`, value: {
    tenantId: 'store-A', timestamp: new Date(Date.now() - 30 * 86400000 + i * 1000),
    status: i < openCount ? 'ready' : 'completed', paymentStatus: 'paid', currency: 'MXN', totalMinor: 1000, items: []
  } }));
  const document = id => { const record = records.find(row => row.id === id); return { id, exists: !!record,
    data: () => ({ ...record?.value }) }; };
  let readDocument = async id => document(id);
  function query(filters = [], direction = 'desc', count = Infinity, cursor = null) {
    const snapshot = () => {
      let rows = records.filter(row => filters.every(([key, op, value]) => op === '==' ? row.value[key] === value
        : op === 'in' ? value.includes(row.value[key]) : row.value[key] >= value));
      rows.sort((a, b) => (a.value.timestamp - b.value.timestamp) * (direction === 'asc' ? 1 : -1));
      if (cursor) rows = rows.slice(rows.findIndex(row => row.id === cursor.id) + 1);
      const docs = rows.slice(0, count).map(row => ({ id: row.id, data: () => ({ ...row.value }) }));
      return { docs, size: docs.length };
    };
    return { where(...filter) { return query([...filters, filter], direction, count, cursor); },
      orderBy(field, order) { return query(filters, order, count, cursor); },
      limit(max) { return query(filters, direction, max, cursor); },
      startAfter(next) { return query(filters, direction, count, next); },
      doc(id) { return { async get(options) { assert.equal(options?.source, 'server'); reads.push(id); return readDocument(id); } }; },
      onSnapshot(callback) { const emit = () => callback(snapshot()); listeners.push({ filters, emit }); emit(); return () => {}; },
      async get() { return snapshot(); } };
  }
  context.fixtureDb = { collection: () => query() };
  vm.runInContext(`db=fixtureDb; scope='store-A'; me={role:'owner',uid:'store-A'};
    globalThis.api={startOrdersListener,loadMoreOrders,getOrders:()=>orders,getMore:()=>historyMore};`, context);
  const api = context.api;
  return { api, records, reads, document,
    setRead(handler) { readDocument = handler; },
    emitOpen() { return listeners.find(listener => listener.filters.some(([field]) => field === 'status')).emit(); } };
}

test('old open order outside newest100 and today becomes completed after leaving the live query', async () => {
  const f = fixture(); f.api.startOrdersListener();
  while (f.api.getMore()) await f.api.loadMoreOrders();
  assert.equal(f.api.getOrders().length, 201);
  assert.equal(f.api.getOrders().find(order => order.id === 'order-0').status, 'ready');
  f.records[0].value.status = 'completed';
  await f.emitOpen();
  assert.deepEqual(f.reads, ['order-0']);
  assert.equal(f.api.getOrders().find(order => order.id === 'order-0').status, 'completed');
  assert.equal(f.api.getOrders().filter(order => order.status === 'ready').length, 0);
});

test('deleted old order leaves cached history and delayed reconciliation cannot overwrite a reopened order', async () => {
  const f = fixture(); f.api.startOrdersListener();
  while (f.api.getMore()) await f.api.loadMoreOrders();
  let resolveRead;
  f.setRead(() => new Promise(resolve => { resolveRead = resolve; }));
  f.records[0].value.status = 'completed';
  const stale = f.document('order-0');
  const staleValue = stale.data(); stale.data = () => staleValue;
  const pending = f.emitOpen();
  assert.equal(f.api.getOrders().some(order => order.id === 'order-0'), false);
  f.records[0].value.status = 'preparing';
  await f.emitOpen();
  resolveRead(stale); await pending;
  assert.equal(f.api.getOrders().find(order => order.id === 'order-0').status, 'preparing');
  f.setRead(async id => f.document(id)); f.records.shift();
  await f.emitOpen();
  assert.equal(f.api.getOrders().some(order => order.id === 'order-0'), false);
});

test('the live queue includes more than100 older open orders without requiring history pagination', () => {
  const f = fixture(250); f.api.startOrdersListener();
  assert.equal(f.api.getOrders().filter(order => order.status === 'ready').length, 250);
  assert.equal(f.reads.length, 0);
});
