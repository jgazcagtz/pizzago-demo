import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function harness() {
  const nodes = new Map();
  const node = () => ({ innerHTML: '', textContent: '', value: '', hidden: false, disabled: false,
    dataset: {}, children: [], classList: { add() {}, remove() {} },
    listeners: {}, querySelectorAll() { return []; }, addEventListener(name, handler) {this.listeners[name]=handler;}, setAttribute() {}, click() {},
    append(...children) { this.children.push(...children); }, appendChild(child) {this.children.push(child);}, remove() {}, replaceChildren(...children) { this.children = children; } });
  const context = vm.createContext({
    console, URL, Intl, Date, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, crypto: webcrypto, location: { origin: 'https://pizzago.test', search: '' },
    DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [{ id: 'pizzas', name: 'Pizzas' }],
    BRAND: { currency: { code: 'MXN' }, landing: { url: 'https://pizzago.test' } },
    document: { addEventListener() {}, querySelectorAll() { return []; },
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector); },
      getElementById(id) { return this.querySelector('#' + id); }, createElement: node },
  });
  context.window = context;
  vm.runInContext(coreSource, context);
  vm.runInContext(adminSource, context);
  vm.runInContext(`globalThis.contract = {sanitizeProduct, csvCell, moneyAdmin, paidOrder, revenueTotals, actionCardHTML,
    safeImage, verifiedPaymentUrl, fetchOrdersRange, findProduct, renderOrders, revenueAmount,
    itemTotal, itemOptions, orderTotal, orderCSVRows, currencySettingsPatch, fillSettingsForm,
    startOrdersListener, loadMoreOrders, startChatsListener, loadMoreChats, exportOrdersCSV, setupLogin, googleProvider,
    getOrders(){return orders;}, getChats(){return aiChats;}, getHistoryMore(){return historyMore;}, getChatsMore(){return chatsMore;},
    setProducts(value){menuProducts=value;}, setOrders(value){orders=value;}, setDb(value){db=value;}, setScope(value){scope=value;},
    setOwner(value){me=value;}, setStore(value){myStore=value;}, setAuth(value){auth=value;}}`, context);
  return { api: context.contract, nodes, context };
}

test('product validation rejects malformed nested prices and clears removed options', () => {
  const { api } = harness();
  const basic = { name: 'Pizza', cat: 'pizzas', price: 125, sizes: [], groups: [] };
  assert.equal(api.sanitizeProduct(basic).rating, 0);
  assert.equal(api.sanitizeProduct(basic).reviews, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(api.sanitizeProduct(basic).groups)), []);
  assert.equal(api.sanitizeProduct(basic).strikePrice, null);
  for (const price of [-1, Infinity, 'not-a-price']) {
    assert.throws(() => api.sanitizeProduct({ ...basic, groups: [{ name: 'Extras', type: 'check', choices: [{ label: 'Queso', price }] }] }));
  }
  assert.throws(() => api.sanitizeProduct({ ...basic, groups: [{ name: 'Extras', type: 'other', choices: [] }] }));
  assert.throws(() => api.sanitizeProduct({ ...basic, image: 'javascript:alert(1)' }));
});

test('admin amounts retain major-unit accuracy and never mix currencies into one sum', () => {
  const { api } = harness();
  assert.match(api.moneyAdmin(125.5, 'MXN'), /125\.50/);
  const result = api.revenueTotals([
    { total: 100, currency: 'USD', paymentStatus: 'completed', status: 'completed' },
    { total: 500, currency: 'MXN', paymentStatus: 'paid', status: 'ready' },
    { total: 9999, currency: 'USD', paymentStatus: 'pending', status: 'completed' },
    { total: 9999, currency: 'MXN', paymentStatus: 'completed', status: 'refunded' },
  ]);
  assert.match(result, /100\.00/);
  assert.match(result, /500\.00/);
  assert.doesNotMatch(result, /9,999|10,099|10,499/);
});

test('order card and copilot output escape stored ids, quantities, prices and payment text', () => {
  const { api, nodes } = harness();
  const attack = '<img src=x onerror=alert(1)>';
  api.setOrders([{ id: '\" onclick=\"alert(1)', orderId: 'ORD-' + attack, status: attack,
    paymentMethod: attack, total: attack, currency: 'USD', items: [{ quantity: attack }], customerInfo: { name: attack } }]);
  api.renderOrders();
  const html = nodes.get('#orders-grid').innerHTML;
  assert.doesNotMatch(html, /<img|data-open="" onclick=/);
  assert.match(html, /&lt;img/);
  assert.match(html, /0 artículo/);
  const action = api.actionCardHTML({ type: 'add_products', products: [{ name: attack, price: attack, cat: 'pizzas' }] });
  assert.doesNotMatch(action, /<img/);
  assert.match(action, /&lt;img/);
});

test('CSV neutralizes spreadsheet formulas and preserves quotes', () => {
  const { api } = harness();
  for (const value of ['=1+1', '+SUM(A1:A2)', '-1+2', '@cmd', '\t=HYPERLINK("https://example.com")']) {
    assert.ok(api.csvCell(value).startsWith('"\''));
  }
  assert.equal(api.csvCell('Ana "Pizza"'), '"Ana ""Pizza"""');
});

test('partial refunds subtract known amounts and unknown reconciliation is never assumed to be zero', () => {
  const { api } = harness();
  const order = { total: 100, totalMinor: 10000, collectedMinor: 10000, paymentStatus: 'partially_refunded', status: 'completed', currency: 'USD' };
  assert.equal(api.revenueAmount({ ...order, refundedMinor: 2500 }), 75);
  assert.equal(api.revenueAmount({ ...order, refundedMinor: null, reconciliationRequired: true }), null);
  assert.equal(api.revenueAmount({ ...order, paymentStatus: 'refunded', refundedMinor: 10000 }), 0);
  const text = api.revenueTotals([{ ...order, refundedMinor: null, reconciliationRequired: true }]);
  assert.match(text, /por conciliar/);
  assert.doesNotMatch(text, /0\.00|100\.00/);
});

test('copilot product edits require an exact document id', () => {
  const { api } = harness();
  api.setProducts([{ _doc: 'p-one', name: 'Pizza' }, { _doc: 'p-two', name: 'Pizza grande' }]);
  assert.equal(api.findProduct('Pizza'), null);
  assert.equal(api.findProduct('p-on'), null);
  assert.equal(api.findProduct('p-one').name, 'Pizza');
});

test('report/export range consumes all query pages and scopes every query to its tenant', async () => {
  const { api, context } = harness();
  const records = Array.from({ length: 251 }, (_, i) => ({ id: 'o-' + i, data: () => ({ tenantId: 'store-A', total: 1 }) }));
  const filters = [];
  let offset = 0, reads = 0;
  const query = { where(...args) { filters.push(args); return this; }, orderBy() { return this; },
    startAfter(cursor) { offset = records.indexOf(cursor) + 1; return this; }, limit() { return this; },
    async get() { reads++; const docs = records.slice(offset, offset + 250); return { docs, size: docs.length }; } };
  api.setDb({ collection(name) { assert.equal(name, 'orders'); return query; } });
  api.setScope('store-A');
  context.firebase = { firestore: { Timestamp: { fromDate: value => value } } };
  const rows = await api.fetchOrdersRange('store-A', new Date('2026-09-01'), new Date('2026-09-20'));
  assert.equal(rows.length, 251);
  assert.equal(reads, 2);
  assert.deepEqual(filters[0], ['tenantId', '==', 'store-A']);
});

test('payment redirects reject script URLs and provider lookalike hosts', () => {
  const { api } = harness();
  assert.throws(() => api.verifiedPaymentUrl('javascript:alert(1)'));
  assert.throws(() => api.verifiedPaymentUrl('https://paypal.com.attacker.test/pay'));
  assert.match(api.verifiedPaymentUrl('https://checkout.stripe.com/c/pay/test'), /^https:\/\/checkout\.stripe\.com/);
});

test('supported currency settings preserve an unsupported historical value without relabeling or rewriting it', () => {
  const { api, nodes } = harness();
  api.setOwner({ role: 'owner', uid: 'store-A' });
  api.setStore({ currency: { code: 'EUR' } });
  api.fillSettingsForm();
  const select=nodes.get('#set-currency');
  assert.equal(select.value, 'EUR');
  assert.equal(select.children[0].disabled, true);
  assert.deepEqual(select.children.filter(o=>!o.disabled).map(o=>o.value), ['MXN','USD','BRL']);
  assert.match(nodes.get('#set-currency-note').textContent, /no está admitida/);
  assert.deepEqual(Object.keys(api.currencySettingsPatch('EUR', {code:'EUR'})), []);
  assert.equal(api.currencySettingsPatch('BRL', 'EUR').currency, 'BRL');
  assert.throws(()=>api.currencySettingsPatch('GBP','EUR'));
});

test('historical missing currency and amount remain unknown; minor-unit fields take precedence over legacy aliases', () => {
  const { api, nodes } = harness();
  const canonical={id:'server-order',totalMinor:5250,total:9999,currency:'USD',paymentStatus:'paid',status:'cancelled',
    items:[{name:'Pizza',quantity:3,unitPriceMinor:1750,price:9999,options:[{label:'Extra queso'}]}]};
  assert.equal(api.orderTotal(canonical),52.5);
  assert.equal(api.itemTotal(canonical.items[0]),52.5);
  assert.equal(api.itemTotal({unitPrice:10.25,qty:2}),20.5);
  assert.equal(api.itemTotal({price:4,quantity:2}),8);
  assert.equal(api.itemTotal({unitPriceMinor:1750,quantity:3,lineTotalMinor:5250}),52.5);
  assert.equal(api.itemOptions(canonical.items[0]),'Extra queso');
  assert.equal(api.revenueAmount(canonical),52.5,'operational cancellation does not assert that funds were refunded');
  const missingCurrency={id:'legacy-no-currency',total:700,paymentStatus:'paid'};
  const missingAmount={id:'legacy-no-amount',currency:'MXN',paymentStatus:'paid'};
  const summary=api.revenueTotals([canonical,missingCurrency,missingAmount,{total:21,currency:'EUR',paymentStatus:'paid'}]);
  assert.match(summary,/52\.50/);assert.match(summary,/21\.00/);assert.match(summary,/sin moneda registrada/);assert.match(summary,/por conciliar/);
  assert.doesNotMatch(summary,/700\.00|MX\$0\.00|9,999/);
  api.setOrders([canonical,missingCurrency]);api.renderOrders();
  assert.match(nodes.get('#orders-grid').innerHTML,/52\.50/);assert.match(nodes.get('#orders-grid').innerHTML,/moneda no registrada/);
  const rows=api.orderCSVRows([canonical,missingCurrency,missingAmount]);
  assert.equal(rows[1][10],'52.50');assert.equal(rows[1][11],'52.50');assert.match(rows[1][13],/Extra queso/);
  assert.equal(rows[2][9],'');assert.equal(rows[2][11],'');assert.match(rows[2][12],/moneda_no_registrada/);
  assert.equal(rows[3][10],'');assert.equal(rows[3][11],'');assert.match(rows[3][12],/total_no_registrado/);
});

test('signup accepts a business email and Google does not restrict Workspace accounts; verification stays required', async () => {
  const { api, context, nodes }=harness();
  let created='',verificationSent=0,googleParameters=0;
  context.firebase={auth:{GoogleAuthProvider:class { setCustomParameters(){googleParameters++;} }}};
  api.googleProvider();assert.equal(googleParameters,0);
  api.setAuth({async createUserWithEmailAndPassword(email){created=email;return {user:{email,async updateProfile(){},async sendEmailVerification(){verificationSent++;}}};}});
  api.setupLogin();
  await nodes.get('#signup-form').listeners.submit({preventDefault(){},target:{email:{value:'owner@restaurant.example'},password:{value:'test-only-password'},name:{value:'Owner'},storeName:{value:'Restaurant'},whatsapp:{value:'525555555555'}}});
  assert.equal(created,'owner@restaurant.example');assert.equal(verificationSent,1);
  assert.equal(nodes.get('#verify-view').hidden,false);
});

function firestoreFixture(collections) {
  const reads=[];
  function query(name,filters=[],sort=null,cursor=null,max=Infinity) {
    const state={name,filters,sort,cursor,max};
    const snapshot=()=>{
      let docs=(collections[name]||[]).filter(d=>filters.every(([field,op,value])=>{
        const stored=d.data()[field];return op==='=='?stored===value:op==='in'?value.includes(stored):op==='>='?stored>=value:stored<value;
      }));
      if(sort){const [field,direction]=sort;docs=docs.slice().sort((a,b)=>{const av=+a.data()[field],bv=+b.data()[field];return (av-bv||a.id.localeCompare(b.id))*(direction==='desc'?-1:1);});}
      if(cursor)docs=docs.slice(docs.findIndex(d=>d.id===cursor.id)+1);
      docs=docs.slice(0,max);return {docs,size:docs.length};
    };
    return {where(...filter){return query(name,[...filters,filter],sort,cursor,max);},orderBy(...order){return query(name,filters,order,cursor,max);},
      startAfter(value){return query(name,filters,sort,value,max);},limit(value){return query(name,filters,sort,cursor,value);},
      onSnapshot(next){reads.push({...state,kind:'listener'});next(snapshot());return ()=>{};},
      async get(){reads.push({...state,kind:'get'});return snapshot();}};
  }
  return {db:{collection:name=>query(name)},reads};
}

test('327 mixed-state orders and 97 conversations paginate completely; CSV downloads the entire scoped range', async t => {
  const {api,context,nodes}=harness();
  const began=performance.now(),base=Date.now()-30*86400000;
  const records=Array.from({length:327},(_,i)=>{
    const states=['paid','pending','refunded','partially_refunded','partially_refunded','disputed','paid','paid'];
    const paymentStatus=states[i%8];
    const data={tenantId:'store-A',orderId:'PG-'+i,timestamp:new Date(base+i*1000),totalMinor:10000,paymentStatus,
      status:i%8===6?'cancelled':i%8===1?'pending_review':'completed',currency:i%8===7?undefined:['USD','MXN','BRL','EUR'][i%4],
      collectedMinor:paymentStatus==='pending'?0:10000,refundedMinor:i%8===2?10000:i%8===3?2500:i%8===4?null:0,
      items:[{name:'Pizza',quantity:2,unitPriceMinor:5000}],customerInfo:{name:i===326?'=HYPERLINK("https://example.com")':'Buyer'}};
    return {id:'order-'+String(i).padStart(4,'0'),data:()=>data};
  });
  const chats=Array.from({length:97},(_,i)=>({id:'chat-'+i,data:()=>({tenantId:'store-A',updatedAt:new Date(base+i*1000),messages:[{content:'Message '+i}]})}));
  const fixture=firestoreFixture({orders:[...records,{id:'foreign-order',data:()=>({...records[0].data(),tenantId:'store-B'})}],aiChats:[...chats,{id:'foreign-chat',data:()=>({tenantId:'store-B',updatedAt:new Date(base)})}]});
  api.setDb(fixture.db);api.setScope('store-A');api.setOwner({role:'owner',uid:'store-A'});
  context.firebase={firestore:{Timestamp:{fromDate:value=>value}}};
  context.setTimeout=()=>0;
  api.startOrdersListener();
  assert.ok(api.getOrders().length<327);
  let pages=0;while(api.getHistoryMore()){assert.ok(++pages<10);await api.loadMoreOrders();}
  assert.equal(pages,3);assert.equal(api.getOrders().length,327);assert.equal(new Set(api.getOrders().map(o=>o.id)).size,327);
  assert.equal(nodes.get('#orders-more').hidden,true);
  assert.equal(api.getOrders()[0].id,records.at(-1).id);
  api.startChatsListener();assert.equal(api.getChats().length,40);
  await api.loadMoreChats();assert.equal(api.getChats().length,80);
  await api.loadMoreChats();assert.equal(api.getChats().length,97);assert.equal(api.getChatsMore(),false);
  assert.equal(new Set(api.getChats().map(c=>c.id)).size,97);
  const localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  context.document.querySelector('#report-from').value=localDate(new Date(base-86400000));
  context.document.querySelector('#report-to').value=localDate(new Date(base+86400000));
  let downloaded;
  context.Blob=Blob;context.URL=class extends URL {static createObjectURL(blob){downloaded=blob;return 'blob:test';}static revokeObjectURL(){}};
  await api.exportOrdersCSV();assert.ok(downloaded,'CSV download was created');
  const csv=await downloaded.text(),lines=csv.trim().split('\r\n');
  assert.equal(lines.length,328);assert.doesNotMatch(csv,/foreign-order|foreign-chat/);
  for(const record of records)assert.ok(csv.includes('"'+record.data().orderId+'",'),record.id+' exported');
  assert.match(csv,/"partially_refunded"/);assert.match(csv,/"disputed"/);assert.match(csv,/"refunded"/);assert.match(csv,/"pending"/);
  assert.match(csv,/"75\.00"/);assert.match(csv,/importe_por_conciliar/);assert.match(csv,/moneda_no_registrada/);assert.match(csv,/"'\=HYPERLINK/);
  const exportReads=fixture.reads.filter(r=>r.kind==='get'&&r.max===250);
  assert.equal(exportReads.length,2);
  assert.ok(fixture.reads.every(r=>r.filters.some(([field,op,value])=>field==='tenantId'&&op==='=='&&value==='store-A')));
  t.diagnostic(`Logic fixture: 327 orders, 97 chats, complete 327-row CSV, ${fixture.reads.length} bounded queries; ${(performance.now()-began).toFixed(1)} ms in Node VM (not a browser/network benchmark).`);
});
