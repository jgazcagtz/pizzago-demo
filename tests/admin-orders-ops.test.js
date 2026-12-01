import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

/* Operaciones del panel tras la remediación 2026-10-04: política de
   transiciones en el modal, contratos de toast/avisos, estados por consulta,
   zona horaria de tienda, vista de cocina y búsqueda de pedidos. */
const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function fixture() {
  const nodes = new Map();
  const node = (id = '') => ({
    id, type: 'text', value: '', checked: false, innerHTML: '', textContent: '', hidden: false, disabled: false,
    dataset: {}, children: [], style: {}, title: '', options: [], isConnected: true,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {},
    querySelectorAll: () => [], querySelector: () => null,
    addEventListener(type, fn) { this.__listeners = this.__listeners || {}; (this.__listeners[type] = this.__listeners[type] || []).push(fn); },
    removeEventListener() {},
    click() { for (const fn of this.__listeners?.click || []) fn({ currentTarget: this }); },
    appendChild(c) { this.children.push(c); }, append(...i) { this.children.push(...i); },
    replaceChildren(...i) { this.children = i; }, remove() {}, focus() {}, select() {}, contains: () => false
  });
  const context = vm.createContext({
    console, URL, URLSearchParams, Intl, Date, setTimeout: () => 0, clearTimeout, setInterval: () => 0, clearInterval,
    location: { origin: 'https://pizzago.test', search: '' }, DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [],
    BRAND: { currency: { code: 'MXN' }, name: 'PizzaGo' },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    crypto: { randomUUID: () => 'uuid-1' },
    navigator: {},
    firebase: { firestore: { Timestamp: { fromDate: v => v }, FieldValue: { serverTimestamp: () => 'ts' } } },
    document: {
      addEventListener() {}, querySelectorAll: () => [], createElement: () => node(),
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, node(selector)); return nodes.get(selector); },
      getElementById(id) { return this.querySelector('#' + id); },
      activeElement: null
    }
  });
  context.window = context;
  vm.runInContext(coreSource, context);
  vm.runInContext(adminSource, context);
  return {
    context,
    node: id => context.document.querySelector(id),
    run: code => vm.runInContext(code, context),
    /* Reasigna adminApi/toast DENTRO del vm: las asignaciones a propiedades
       del contexto no rebinderían las declaraciones léxicas de admin.js. */
    stubApi(handler) {
      context.__handler = handler || (() => ({}));
      context.__calls = [];
      vm.runInContext(`
        globalThis.__calls = [];
        adminApi = async (path, data) => {
          globalThis.__calls.push({ path, data });
          const out = await globalThis.__handler(path, data);
          if (out && out.__throw) { const e = new Error(out.__throw); e.code = out.__code; throw e; }
          return out;
        };`, context);
    },
    calls() { return context.__calls; }
  };
}

/* ---------- modal de pedido: transiciones, guardas y conflictos ---------- */
test('order modal offers only policy-allowed transitions and guards submission', async () => {
  const f = fixture();
  f.stubApi();
  f.run(`orders=[{id:'o1',status:'completed',items:[],customerInfo:{name:'Ana'},currency:'MXN',totalMinor:100}]`);
  f.run('openOrderModal("o1")');
  const body = f.node('#om-body').innerHTML;
  assert.ok(body.includes('value="cancelled"'), 'completed → cancelled is offered');
  assert.equal((body.match(/<option value="/g) || []).length, 1, 'no other transitions');

  f.run(`orders=[{id:'o2',status:'preparing',items:[],customerInfo:{},currency:'MXN'}]`);
  f.run('openOrderModal("o2")');
  const options2 = [...(f.node('#om-body').innerHTML.matchAll(/<option value="([a-z_]+)"/g))].map(m => m[1]);
  assert.deepEqual(options2, ['ready', 'completed', 'cancelled']);

  f.run('document.getElementById("om-status").value = "ready"');
  await f.run('(async () => { await document.getElementById("om-save-status").click(); })()');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls().at(-1))), { path: '/api/checkout', data: { action: 'order-status', orderId: 'o2', status: 'ready', from: 'preparing' } });
  assert.equal(f.node('#om-save-status').disabled, false, 'button re-enabled after success');
});

test('a remote conflict keeps the operator draft open with a reload action', async () => {
  const f = fixture();
  f.stubApi(() => ({ __throw: 'conflicto', __code: 'order_changed_remotely' }));
  f.run(`globalThis.__toasts=[]; toast = (message, isError, action) => { globalThis.__toasts.push({ message: String(message), action: action || null }); };`);
  f.run(`orders=[{id:'o1',status:'preparing',items:[],customerInfo:{},currency:'MXN'}]`);
  f.run('openOrderModal("o1")');
  f.run('document.getElementById("om-status").value = "ready"');
  f.run('document.getElementById("om-status").__listeners.change[0]()');
  await f.run('(async () => { await document.getElementById("om-save-status").click(); })()');
  assert.equal(f.run('orderModalState.dirty'), true, 'draft preserved');
  assert.equal(f.node('#order-modal').dataset.orderId, 'o1', 'modal stays open');
  assert.equal(f.run('__toasts.length'), 1);
  const action = f.run('__toasts[0].action');
  assert.ok(action && typeof action.run === 'function' && typeof action.label === 'string', 'conflict toast offers reload');
});

test('toast renders action buttons only for {label, run} objects', () => {
  const f = fixture();
  f.run(`globalThis.__btns=[];document.createElement=()=>({type:'button',className:'',children:[],addEventListener(){},appendChild(c){this.children.push(c)},append(...i){this.children.push(...i)},classList:{add(){},remove(){}},set textContent(v){this._t=v},get textContent(){return this._t}});`);
  f.run('globalThis.__toasts=[]');
  f.node('#toasts').appendChild = child => f.context.__toasts.push(child);
  f.run('toast("Nuevo pedido", false, 6000)');
  assert.equal(f.context.__toasts.length, 1);
  assert.equal(f.context.__toasts[0].children.length, 0, 'numeric action never renders a button');
  f.run('toast("Nuevo pedido", false, { label: "Ver", run: () => {} })');
  assert.equal(f.context.__toasts[1].children.length, 1, 'a real action object renders its button');
});

test('alertNewOrder attaches a working view-order action and badges every converted channel', () => {
  const f = fixture();
  f.run('globalThis.__toasts=[]');
  f.node('#toasts').appendChild = child => f.context.__toasts.push(child);
  f.run('alertNewOrder({orderId:"PG-ABCDEFGHIJ", id:"x1", customerInfo:{name:"Ana"}})');
  const toastNode = f.context.__toasts.at(-1);
  const actionButton = toastNode.children.find(c => c && c.className === 'toast-action');
  assert.ok(actionButton, 'new-order toast carries a view-order action');
  assert.match(f.run('sourceBadge({source:"ai-chat"})'), /st-ai/);
  assert.match(f.run('sourceBadge({source:"chat"})'), /st-ai/, 'legacy conversions keep a badge');
  assert.match(f.run('sourceBadge({source:"telegram"})'), /st-tg/);
});

test('multiple arrivals in one snapshot alert up to three plus a summary', () => {
  const f = fixture();
  f.run('globalThis.__count=0; globalThis.__summary=null;');
  f.run('alertNewOrder = () => { globalThis.__count++; }; toast = message => { globalThis.__summary = String(message); };');
  const fresh = Array.from({ length: 5 }, (_, i) => ({ id: 'n' + i }));
  f.run(`alertNewOrders(${JSON.stringify(fresh)})`);
  assert.equal(f.run('__count'), 3);
  assert.match(f.run('__summary'), /2/);
});

/* ---------- estados por consulta y reintegros ---------- */
test('derived shell status stays error while any query errored; metrics gate per query', () => {
  const f = fixture();
  f.run(`globalThis.__dot=document.querySelector('.live-dot'); const classes=[]; globalThis.__classes=classes;
    __dot.classList.add=c=>classes.push(c);
    document.querySelectorAll=sel=>sel==='.live-dot'?[__dot]:[];`);
  f.run("orderQueries.today.state='error'; orderQueries.history.state='live'; renderLiveStatus();");
  assert.ok(f.run('__classes').includes('is-error'));
  f.run("orderQueries.today.state='live'; orderQueries.open.state='live'; renderLiveStatus();");
  assert.equal(f.run('__classes').at(-1), 'is-live');

  f.run(`orderQueries.today.loaded=false; orderQueries.today.state='loading'; orderQueries.open.loaded=true; orderQueries.open.state='live';
    currentOpenOrders=[]; todayOrders=[{id:'t1'}]; orderBranchFilter='';`);
  f.run('updateStats()');
  assert.equal(f.node('#stat-today').textContent, '—', 'today metrics wait for the today query');
  assert.notEqual(f.node('#stat-pending').textContent, '—', 'queue metrics show once the open query loaded');
  f.run('orderQueries.today.loaded=true; orderQueries.today.state="live"; updateStats()');
  assert.equal(f.node('#stat-today').textContent, 1);
});

test('re-running the orders listener replaces subscriptions instead of stacking them', () => {
  const f = fixture();
  f.run(`globalThis.__sub=0; globalThis.__q=()=>({
    where(){return __q()}, orderBy(){return __q()}, limit(){return __q()},
    doc(){return {async get(){return {exists:false}}}},
    onSnapshot(cb){__sub++; cb({docs:[],size:0,metadata:{fromCache:false}}); return ()=>{__sub--}}});
    globalThis.__db={collection:()=>__q()};`);
  f.run('db=__db; me={role:"owner",uid:"t1"}; scope="t1"');
  f.run('startOrdersListener()');
  assert.equal(f.run('__sub'), 3);
  f.run('startOrdersListener()');
  assert.equal(f.run('__sub'), 3, 'retry replaced the previous three subscriptions');
  f.run('restartOrdersListeners()');
  assert.equal(f.run('__sub'), 3);
});

test('the today query window is the business day in the store timezone', () => {
  const f = fixture();
  f.run(`myStore={timezone:'America/Sao_Paulo'}; scope='t1'; me={role:"owner",uid:"t1"};`);
  f.run(`globalThis.__filters=[]; globalThis.__q=()=>({
    where(field, op, value){ __filters.push([field, op, value]); return __q(); },
    orderBy(){return __q()}, limit(){return __q()},
    doc(){return {async get(){return {exists:false}}}},
    onSnapshot(cb){ cb({docs:[],size:0,metadata:{fromCache:false}}); return ()=>{}; }});
    globalThis.__db={collection:()=>__q()};`);
  f.run('db=__db; startOrdersListener()');
  const today = f.context.__filters.filter(([field, op]) => field === 'timestamp' && (op === '>=' || op === '<'));
  assert.equal(today.length, 2, 'closed business-day window');
  const start = today.find(([, op]) => op === '>=')[2];
  const end = today.find(([, op]) => op === '<')[2];
  const core = { tzDayStart: ms => f.run(`window.PizzaGoCore.tzDayStart('America/Sao_Paulo')`) };
  assert.equal(new Date(start).getTime(), core.tzDayStart(), 'start is São Paulo midnight');
  assert.equal(new Date(end) - new Date(start), 86400000);
});

/* ---------- búsqueda de pedidos cargados ---------- */
test('order search filters loaded orders by text, payment state, channel and store-tz dates', () => {
  const f = fixture();
  f.run(`myStore={timezone:'America/Mexico_City'};`);
  f.run(`orders=[
    { id:'a', orderId:'PG-AAAA1111', customerInfo:{name:'Ana',phone:'55 0000 1111'}, status:'preparing', paymentStatus:'paid', source:'ai-chat', currency:'MXN', timestamp:new Date('2026-10-03T15:00:00Z') },
    { id:'b', orderId:'PG-BBBB2222', customerInfo:{name:'Bo',phone:'55 0000 2222'}, status:'ready', paymentStatus:'pending', timestamp:new Date('2026-10-03T20:00:00Z') },
    { id:'c', orderId:'PG-CCCC3333', customerInfo:{name:'Ana Clara'}, status:'completed', paymentStatus:'refunded', source:'telegram', timestamp:new Date('2026-10-02T15:00:00Z') }];
    currentFilter='all'; orderBranchFilter='';`);
  f.run('orderSearch.text="ana"; orderSearch.payment=""; orderSearch.source=""; orderSearch.from=""; orderSearch.to="";');
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(orders.filter(orderMatchesFilter).map(o=>o.id))')), ['a', 'c']);
  f.run('orderSearch.text="PG-BBBB";');
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(orders.filter(orderMatchesFilter).map(o=>o.id))')), ['b']);
  f.run('orderSearch.text=""; orderSearch.payment="pending";');
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(orders.filter(orderMatchesFilter).map(o=>o.id))')), ['b']);
  f.run('orderSearch.payment=""; orderSearch.source="ai-chat";');
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(orders.filter(orderMatchesFilter).map(o=>o.id))')), ['a']);
  // fecha interpretada como día de negocio CDMX: 2026-10-03 local cubre 05:00Z del 3 → 05:00Z del 4
  f.run('orderSearch.source=""; orderSearch.from="2026-10-03"; orderSearch.to="2026-10-03";');
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(orders.filter(orderMatchesFilter).map(o=>o.id))')), ['a', 'b'], 'store-local day boundary');
});

/* ---------- cocina ---------- */
test('kitchen advance follows the shared transition policy and calls the authenticated action', async () => {
  const f = fixture();
  f.stubApi();
  assert.equal(f.run('kitchenAdvance({status:"pending_review"})'), 'preparing');
  assert.equal(f.run('kitchenAdvance({status:"preparing"})'), 'ready');
  assert.equal(f.run('kitchenAdvance({status:"ready"})'), 'completed');
  assert.equal(f.run('kitchenAdvance({status:"completed"})'), null);
  assert.equal(f.run('kitchenAdvance({status:"cancelled"})'), null);
  await f.run('kitchenAdvanceOrder({id:"k1", orderId:"PG-KKKK1111", status:"preparing"})');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls().at(-1).data)), { action: 'order-status', orderId: 'k1', status: 'ready', from: 'preparing' });
});

/* ---------- formularios: tipos de control ---------- */
test('readFormState distinguishes text values from checkbox state', () => {
  const f = fixture();
  f.run(`globalThis.__els={ text1:{type:"text",value:"Nuevo nombre",checked:false},
    check1:{type:"checkbox",checked:true,value:"on"},
    select1:{type:"select-one",value:"MXN",checked:false} };
    document.getElementById=id=>__els[id]||null;`);
  assert.deepEqual(JSON.parse(f.run('JSON.stringify(readFormState(["text1","check1","select1"]))')), ['Nuevo nombre', true, 'MXN']);
});
