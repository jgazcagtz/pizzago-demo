'use strict';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));

function storefront(tenant = null, storage = new Map()) {
  const elements = new Map();
  const element = () => ({ value: '+525512345678', textContent: '', style: {}, classList: { toggle() {}, add() {}, remove() {} }, replaceChildren() {}, appendChild() {}, setAttribute() {}, removeAttribute() {}, querySelector() { return element(); } });
  const context = vm.createContext({
    console, URL, URLSearchParams, Intl, crypto: webcrypto, setTimeout, clearTimeout,
    location: { search: tenant ? `?store=${tenant}&lang=pt` : '', pathname: '/tienda', href: 'https://pizzago.online/tienda', origin: 'https://pizzago.online' },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    document: { addEventListener() {}, querySelector(selector) { if (!elements.has(selector)) elements.set(selector, element()); return elements.get(selector); }, querySelectorAll() { return []; } },
    BRAND: { currency: { code: 'MXN', symbol: '$', position: 'before' } },
  });
  context.window = context;
  for (const file of ['core.js', 'menu-data.js', 'script.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  vm.runInContext('updateCartUI = () => {}; toast = () => {}; bounceCartBadge = () => {};', context);
  const run = source => vm.runInContext(source, context);
  return { context, run, storage, elements };
}

test('tenant cart storage is isolated and opaque copilot product IDs are preserved', () => {
  const storage = new Map();
  const a = storefront('store-a', storage);
  a.run(`MENU_ITEMS.push({id:'1723987a2z',name:'Pizza',price:199}); addToCart(itemById('1723987a2z'), {quantity:3});`);
  assert.equal(a.run('cartTotals().count'), 3);
  assert.equal(a.run('cartTotals().subtotal'), 597);
  assert.equal(a.run('cart[0].id'), '1723987a2z');
  const b = storefront('store-b', storage); b.run('loadCart()');
  assert.equal(b.run('cart.length'), 0);
  const restored = storefront('store-a', storage); restored.run('loadCart()');
  assert.equal(restored.run('cart[0].quantity'), 3);
});

test('unavailable products and deleted variants cannot survive cart reconciliation', () => {
  const { run } = storefront('store');
  run(`MENU_ITEMS.push({id:'a',name:'Pizza',price:10,sizes:[{name:'Large',price:10}]}); addToCart(itemById('a'), {size:'Large'}); MENU_ITEMS[0].sizes=[{name:'Small',price:8}]; catalogReady=true; reconcileCart();`);
  assert.equal(run('cart.length'), 0);
  run(`MENU_ITEMS[0].available=false; addToCart(MENU_ITEMS[0]);`);
  assert.equal(run('cart.length'), 0);
  assert.equal(run(`itemById('a')`), undefined);
});

test('invalid persistent cart shapes do not enter totals', () => {
  const { run, storage } = storefront('store');
  storage.set('pizzago_cart_v3:store', JSON.stringify([{ id: 'x', quantity: -3, unitPrice: 3, options: [] }, { id: 'y', quantity: 2, unitPrice: 'free', options: [] }]));
  run('loadCart()'); assert.equal(run('cartTotals().subtotal'), 0);
});

test('cart gradients recovered from storage are constrained to safe hex pairs', () => {
  const { run, storage } = storefront('store');
  const item = (id, grad) => ({ id, quantity: 1, unitPrice: 5, options: [], ...(grad ? { grad } : {}) });
  storage.set('pizzago_cart_v3:store', JSON.stringify([
    item('valid', ['#FF9A3D', '#FF6B35']),
    item('short', ['#f09', '#0fc']),
    item('inject', ['red);}*{background:url(//evil/x)', '#fff']),
    item('obj', [{}, 42]),
    item('len3', ['#fff', '#000', '#123']),
    item('nested', [['#fff'], ['#000']]),
    item('missing')
  ]));
  run('loadCart()');
  assert.equal(run('cart.length'), 7, 'las demás campos del carrito no se pierden');
  assert.equal(run('JSON.stringify(cart[0].grad)'), JSON.stringify(['#FF9A3D', '#FF6B35']), 'un gradiente hex válido pasa intacto');
  assert.equal(run('JSON.stringify(cart[1].grad)'), JSON.stringify(['#f09', '#0fc']), 'hex cortos válidos pasan intactos');
  const fallback = JSON.stringify(['#FF9A3D', '#FF6B35']);
  for (const i of [2, 3, 4, 5, 6]) assert.equal(run(`JSON.stringify(cart[${i}].grad)`), fallback, `gradiente inválido (${i}) recupera defaults seguros`);
  assert.ok(run('cart.every(c => /^#[0-9a-f]{3,8}$/i.test(c.grad[0]) && /^#[0-9a-f]{3,8}$/i.test(c.grad[1]))'), 'nada fuera del patrón hex llega al style');
  assert.equal(run('cart[2].id'), 'inject');
  assert.equal(run('cart[6].id'), 'missing');
});

test('cart selections translate from canonical values without splitting rows across languages', () => {
  const { run } = storefront('store');
  run(`MENU_ITEMS.push({id:'pizza',name:'Pizza',sizes:[{name:'Grande',nameEn:'Large',namePt:'Grande',price:99}],groups:[{name:'Masa',nameEn:'Dough',namePt:'Massa',choices:[{label:'Delgada',labelEn:'Thin',labelPt:'Fina'}]}]});
    currentLang='es'; addToCart(itemById('pizza'),{size:'Grande',options:[{group:'Masa',label:'Delgada'}],optionsText:'Masa: Delgada',notes:'Sin cebolla'});`);
  assert.equal(run('cartDetails(cart[0])'), 'Grande · Masa: Delgada · 📝 Sin cebolla');
  run(`currentLang='en'; addToCart(itemById('pizza'),{size:'Grande',options:[{group:'Masa',label:'Delgada'}],optionsText:'Dough: Thin',notes:'Sin cebolla'});`);
  assert.equal(run('cart.length'), 1);
  assert.equal(run('cart[0].quantity'), 2);
  assert.equal(run('cartDetails(cart[0])'), 'Large · Dough: Thin · 📝 Sin cebolla');
  run(`currentLang='pt'; cart[0].options=[{groupId:'group-0',choiceId:'choice-0',label:'Delgada'}];`);
  assert.equal(run('cartDetails(cart[0])'), 'Grande · Massa: Fina · 📝 Sin cebolla');
});

test('sheet quantity and required default options reach the cart together', () => {
  const { run } = storefront('store');
  run(`renderSheet=()=>{}; openOverlay=()=>{}; closeOverlay=()=>{};
    MENU_ITEMS.push({id:'custom-product',name:'Pizza',sizes:[{name:'Large',price:199}],groups:[{name:'Dough',type:'radio',required:true,choices:[{label:'Thin',price:20}]}]});
    openItemSheet(itemById('custom-product')); sheetQty=3; commitSheet();`);
  assert.equal(run('cart[0].quantity'), 3);
  assert.equal(run('cart[0].unitPrice'), 219);
  assert.equal(run('cartTotals().subtotal'), 657);
  assert.deepEqual(JSON.parse(run('JSON.stringify(cart[0].options)')), [{ group: 'Dough', label: 'Thin' }]);
});

test('malformed remote option schemas and negative prices cannot break the catalog renderer', () => {
  const { run } = storefront('store');
  assert.equal(run(`normalizeMenuProduct({id:'broken',name:'Broken',price:20,groups:[null]})`), null);
  assert.equal(run(`normalizeMenuProduct({id:'broken',name:'Broken',price:-20})`), null);
  assert.equal(run(`normalizeMenuProduct({id:'working',name:'Pizza',price:20,badge:'unknown'}).badge`), null);
});

test('quote request sends selections and quantity without trusting client prices', () => {
  const { run } = storefront('store');
  const result = JSON.parse(run(`JSON.stringify(quoteItems([{ id:'opaque-id',quantity:3,size:'Grande',unitPrice:0.01,options:[{group:'Masa',label:'Delgada'}],notes:'Sin cebolla' }]))`));
  assert.deepEqual(result, [{ productId: 'opaque-id', size: 'Grande', options: [{ group: 'Masa', label: 'Delgada' }], quantity: 3, notes: 'Sin cebolla' }]);
});

test('concurrent checkout clicks create one attempt and retries retain the same idempotency key', async () => {
  const { run, context } = storefront('store');
  let resolve;
  const calls = [];
  context.checkoutRequest = async (action, body) => { calls.push({ action, body }); return new Promise(r => { resolve = r; }); };
  run(`currentUser={uid:'customer',displayName:'Customer',email:'customer@example.com'}; checkoutQuote={id:'quote-1'}; checkoutIdempotencyKey='stable-key'; renderCheckoutProviders=()=>{}; renderCheckoutAttempt=()=>{};`);
  const first = run(`startCheckout('cash')`);
  await run(`startCheckout('cash')`);
  assert.equal(calls.length, 1);
  resolve({ attemptId: 'attempt-1', status: 'fulfilled', paymentStatus: 'pending', orderId: 'order-1' });
  await first;
  assert.equal(calls[0].body.idempotencyKey, 'stable-key');
  assert.equal(calls[0].body.quoteId, 'quote-1');
});

test('only a durable order confirmation clears the unchanged submitted cart', () => {
  const { run, context } = storefront('store');
  const confirmations = [];
  context.showConfirmation = (...args) => confirmations.push(args);
  run(`cart=[{id:'x',quantity:2,unitPrice:5,options:[]}]; checkoutCartFingerprint=JSON.stringify(cart); renderCheckoutAttempt({status:'fulfilled',orderId:'order-1',paymentStatus:'pending'});`);
  assert.equal(run('cart.length'), 0);
  assert.deepEqual(confirmations[0].slice(0, 2), ['order-1', 'pending']);
  run(`cart=[{id:'new',quantity:1,unitPrice:8,options:[]}]; renderCheckoutAttempt({status:'fulfilled',orderId:'order-1',paymentStatus:'pending'});`);
  assert.equal(run('cart[0].id'), 'new');
});

test('tenant bootstrap does not expose seed products or strip tenant query parameters', () => {
  const { run } = storefront('store');
  assert.equal(run('MENU_ITEMS.length'), 0);
  assert.equal(run('tenantActive'), false);
  assert.equal(run('storeSettings.address'), undefined);
  assert.equal(run('storeSettings.whatsapp'), undefined);
  const source = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
  assert.doesNotMatch(source, /history\.replaceState\(null, '', location\.pathname\)/);
  assert.doesNotMatch(source, /collection\(['"]orders['"]\)[\s\S]{0,100}\.set\(/);
  assert.doesNotMatch(source, /collection\(['"]aiChats['"]\)/);
});

test('one tenant subscription refreshes branding and entitlement without retaining removed contact fields', () => {
  const { run, context, elements } = storefront('store');
  const callbacks = [], stopped = [];
  context.fixtureDb = { collection: name => ({ doc: id => ({ onSnapshot(callback) {
    assert.equal(name, 'stores'); assert.equal(id, 'store'); callbacks.push(callback);
    return () => stopped.push(id);
  } }) }) };
  run(`db=fixtureDb; applyTenantBranding=()=>{}; applyGate=()=>{}; renderPromos=()=>{}; initAiWidget=()=>{};
       renderBranchPill=()=>{}; renderMenu=()=>{}; showTenantGate=()=>{}; listenSettings();`);
  assert.equal(callbacks.length, 1);
  const snapshot = value => ({ exists: !!value, data: () => value });
  callbacks[0](snapshot({ storeName: 'Restaurant', whatsapp: '525599988877', address: 'Real address',
    currency: 'USD', status: 'active', plan: 'trial', trialEndsAt: new Date(Date.now()+86400000) }));
  assert.equal(run('tenantStore.storeName'), 'Restaurant');
  assert.equal(run('storeSettings.address'), 'Real address');
  callbacks[0](snapshot({ storeName: 'Restaurant', currency: 'USD', status: 'suspended' }));
  assert.equal(run('storeSettings.address'), undefined);
  assert.equal(run('tenantActive'), false);
  assert.equal(elements.get('#footer-address').textContent, '');
  assert.equal(elements.get('#footer-whatsapp').hidden, true);
  run('listenSettings()'); assert.deepEqual(stopped, ['store']);
  callbacks[1](snapshot(null));
  assert.equal(run('tenantStore'), null);
  assert.equal(run('tenantActive'), false);
});
