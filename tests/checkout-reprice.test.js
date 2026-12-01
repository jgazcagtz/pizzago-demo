import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Fase 0: el re-precio de startCheckout debe conservar modo, dirección y cupón.
// Sin el fix, cualquier pedido con recargo de delivery o cupón activo moría en
// stale_checkout (409) porque buildQuote recalculaba sin esos campos.
process.env.NODE_ENV = 'test';
process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080'; // evita credenciales reales; fetch queda interceptado abajo.
process.env.FIREBASE_PROJECT_ID = 'demo-pizzago-reprice';

const { fsToFields, fsReadFields } = await import('../lib/firestore.js');

const PREFIX = 'projects/demo-pizzago-reprice/databases/(default)/documents';

function firestoreFake(seeds = {}) {
  const docs = new Map();
  let clock = 0;
  const encode = (path, data) => ({ name: `${PREFIX}/${path}`, fields: fsToFields(data), updateTime: `t${++clock}` });
  for (const [path, data] of Object.entries(seeds)) docs.set(path, encode(path, data));
  async function handle(url, options = {}) {
    // La API real decodifica segmentos de documento codificados (%3A etc.) en URLs de lectura.
    const target = String(url), path = decodeURIComponent(target.slice(target.indexOf(PREFIX) + PREFIX.length).split('?')[0]);
    if (target.endsWith(':commit')) {
      const body = JSON.parse(options.body);
      for (const w of body.writes || []) {
        const docPath = w.update.name.slice(PREFIX.length + 1), current = docs.get(docPath);
        if (w.currentDocument?.exists === false && current) return json({ error: { status: 'ALREADY_EXISTS' } }, 409);
        if (w.currentDocument?.updateTime && current?.updateTime !== w.currentDocument.updateTime) return json({ error: { status: 'FAILED_PRECONDITION' } }, 400);
        // fsCommit usa updateMask: el parche conserva los campos que no toca.
        docs.set(docPath, { name: `${PREFIX}/${docPath}`, fields: { ...(current?.fields || {}), ...w.update.fields }, updateTime: `t${++clock}` });
      }
      return json({ commitTime: new Date().toISOString() });
    }
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 1) {
      const coll = segments[0];
      const documents = [...docs.values()].filter(doc => {
        const parts = doc.name.slice(PREFIX.length + 1).split('/');
        return parts.length === 2 && parts[0] === coll;
      });
      return json({ documents });
    }
    const doc = docs.get(segments.join('/'));
    return doc ? json(doc) : json({ error: { code: 404, status: 'NOT_FOUND' } }, 404);
  }
  function json(body, status = 200) { return new Response(JSON.stringify(body), { status }); }
  return { handle, set: (path, data) => docs.set(path, encode(path, data)) };
}

const MENU = { name: 'Pizza Margarita', price: 200, available: true, published: true };
const BRANCH = { name: 'Centro', address: 'Av. Uno 100', active: true, deliveryEnabled: true, deliveryFee: 35, deliveryMinOrder: 200 };
const STORE = { currency: 'MXN', cashEnabled: true, promos: [{ type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, minSubtotal: 0, label: '10% demo' }] };
const CUSTOMER = { name: 'Ana Tester', phone: '55 1234 5678' };

function withFake(fake) {
  const original = global.fetch;
  global.fetch = (url, options) => String(url).startsWith('https://') ? original(url, options) : fake.handle(url, options);
  return () => { global.fetch = original; };
}

async function seedAndQuote() {
  const { buildQuote } = await import('../lib/commerce.js');
  return buildQuote({ tenantId: 'demo', items: [{ productId: 'p1', quantity: 2 }], branchId: 'b1', mode: 'delivery', address: 'Av. Reforma 123, Colonia Centro', coupon: 'pizza10' });
}

async function persistQuote(quote, owner) {
  const { fsCreateDoc } = await import('../lib/firestore.js');
  const quoteId = crypto.randomBytes(16).toString('hex');
  await fsCreateDoc('checkoutQuotes', quoteId, { ...quote, userId: owner.uid, guestHash: owner.guestHash, createdAt: new Date(), expiresAt: new Date(Date.now() + 15 * 60000), version: 1 });
  return quoteId;
}

test('delivery + coupon quote round-trips the startCheckout re-price and lands the order', async t => {
  const fake = firestoreFake({ 'settings/store': STORE, 'menu/p1': MENU, 'branches/b1': BRANCH });
  t.after(withFake(fake));
  const { fsRead } = await import('../lib/firestore.js');
  const { startCheckout } = await import('../lib/payments.js');

  const quote = await seedAndQuote();
  assert.equal(quote.deliveryFeeMinor, 3500);
  assert.equal(quote.discountMinor, 4000);
  assert.equal(quote.totalMinor, 40000 + 3500 - 4000);

  const owner = { uid: crypto.randomBytes(12).toString('hex'), guestHash: crypto.randomBytes(24).toString('hex') };
  const quoteId = await persistQuote(quote, owner);
  const view = await startCheckout({ headers: { host: 'localhost:3000' } }, { quoteId, provider: 'cash', customer: CUSTOMER }, owner);
  assert.equal(view.status, 'fulfilled');
  assert.equal(view.totalMinor, 39500);

  const order = await fsRead(['orders', view.orderId]);
  assert.equal(order.mode, 'delivery');
  assert.equal(order.deliveryFeeMinor, 3500);
  assert.equal(order.deliveryAddress, 'Av. Reforma 123, Colonia Centro');
  assert.equal(order.couponCode, 'PIZZA10');
  assert.equal(order.discountMinor, 4000);
  assert.equal(order.totalMinor, 39500);
  assert.equal(order.currency, 'MXN');

  // Desde 2026-10-04 el uso del cupón se contabiliza en documentos privados
  // couponState/{tenant:CODE}, atómicamente con el pedido; la definición
  // pública ya no lleva uses/redeemedBy (privacidad de clientes).
  const state = await fsRead(['couponState', 'demo:PIZZA10']);
  assert.equal(state.uses, 1);
  assert.equal(state.redeemedBy[owner.uid], 1);
  assert.equal(state.reserved, 0);
  const storeAfter = await fsRead(['settings', 'store']);
  const usedCoupon = storeAfter.promos.find(p => p.type === 'coupon' && p.code === 'PIZZA10');
  assert.equal(usedCoupon.uses, undefined);
  assert.equal(usedCoupon.redeemedBy, undefined);
});

test('a coupon exhausted between quotes is rejected at quote time with coupon_exhausted', async t => {
  const fake = firestoreFake({ 'settings/store': STORE, 'menu/p1': MENU, 'branches/b1': BRANCH });
  t.after(withFake(fake));
  const { buildQuote } = await import('../lib/commerce.js');
  fake.set('settings/store', { ...STORE, promos: [{ type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, minSubtotal: 0, label: '10% demo', maxUses: 10, uses: 10 }] });
  await assert.rejects(buildQuote({ tenantId: 'demo', items: [{ productId: 'p1', quantity: 2 }], branchId: 'b1', coupon: 'pizza10' }), e => e.code === 'coupon_exhausted');
});

test('a menu price change between quote and checkout still fails as stale_checkout', async t => {
  const fake = firestoreFake({ 'settings/store': STORE, 'menu/p1': { ...MENU }, 'branches/b1': { ...BRANCH } });
  t.after(withFake(fake));
  const { startCheckout } = await import('../lib/payments.js');

  const quote = await seedAndQuote();
  const owner = { uid: crypto.randomBytes(12).toString('hex'), guestHash: crypto.randomBytes(24).toString('hex') };
  const quoteId = await persistQuote(quote, owner);
  fake.set('menu/p1', { ...MENU, price: 250 }); // el dueño sube el precio después de la cotización

  await assert.rejects(startCheckout({ headers: { host: 'localhost:3000' } }, { quoteId, provider: 'cash', customer: CUSTOMER }, owner), e => e.code === 'stale_checkout');
});
