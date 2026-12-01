import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Payments persistence tests require Firestore Emulator.');
process.env.FIREBASE_PROJECT_ID = 'demo-pizzago-payments';
process.env.NODE_ENV = 'test';
process.env.FIREBASE_API_KEY = 'emulator-test-key';
const { fsRead, fsCommit, fsCreateDoc, fsAllDocs, fsPatchDoc } = await import('../lib/firestore.js');
const { fulfill, redeemLicense, purchaser, owns, getAttempt, syncAttempt, applyReversal, viewAttempt, returnUrls, confirmManual, startCheckout, makeQuote, updateOrderStatus, orderAuditTrail, writePromos, couponSummary } = await import('../lib/payments.js');
const { reserveCouponHold, releaseCouponHold } = await import('../lib/coupons.js');
const { consumeQuota } = await import('../lib/quota.js');
const { saveIntegration, mercadoOrderLookupPath } = await import('../lib/providers.js');
const { claimDownload } = await import('../server/download-code.js');
const { quoteItems } = await import('../lib/commerce.js');
const id = () => crypto.randomBytes(24).toString('hex');
const quote = (kind = 'plan') => ({ kind, tenantId: kind === 'order' ? 'demo' : 'platform', planKey: 'mensual', currency: 'USD', totalMinor: 4900, items: [{ productId: 'opaque-id', name: 'Pizza', size: '', options: [], quantity: 1, unitPriceMinor: 4900, lineTotalMinor: 4900, notes: '' }], ...(kind === 'order' ? { branch: { id: 'main', name: 'Main', address: 'Address' } } : {}) });
async function attempt(kind) { const attemptId = id(); await fsCreateDoc('checkoutAttempts', attemptId, { quote: quote(kind), provider: 'paypal', integrationRef: 'merchant-sandbox', userId: 'buyer', guestHash: id(), customer: { name: 'Buyer', phone: '12345678', email: 'buyer@example.com' }, status: 'awaiting_payment', paymentStatus: 'pending' }); return attemptId; }
const paid = paymentId => ({ id: paymentId, state: 'paid', currency: 'USD', amountMinor: 4900, refundedMinor: 0 });
const verified = payment => ({ credentials: async () => ({}), retrievePayment: async () => payment });
async function sync(key, payment) { return syncAttempt({ ...await fsRead(['checkoutAttempts', key]), providerId: 'provider-fixture' }, {}, verified(payment)); }
test('masked Firestore patch preserves immutable fields and throws on missing docs', async () => {
  const key = id(); await fsCreateDoc('maskTests', key, { tenantId: 'owner', status: 'pending', nested: { a: true } });
  await fsPatchDoc(['maskTests', key], { status: 'ready' });
  assert.equal((await fsRead(['maskTests', key])).tenantId, 'owner');
  assert.deepEqual((await fsRead(['maskTests', key])).nested, { a: true });
  await assert.rejects(fsPatchDoc(['maskTests', id()], { status: 'ready' }));
});
test('simultaneous payment callbacks atomically issue exactly one recoverable license', async () => {
  const key = await attempt('plan'), payment = paid(id());
  const results = await Promise.all(Array.from({ length: 12 }, () => fulfill(key, payment)));
  assert.equal(new Set(results.map(r => r.licenseCode)).size, 1);
  const licenses = (await fsAllDocs(['licenses'])).filter(l => l.checkoutAttemptId === key);
  assert.equal(licenses.length, 1); assert.equal(licenses[0].durationDays, 30);
  assert.equal((await fsRead(['checkoutAttempts', key])).status, 'fulfilled');
});
test('one payment cannot fund a second checkout attempt', async () => {
  const first = await attempt('plan'), second = await attempt('source'), payment = paid(id());
  await fulfill(first, payment);
  await assert.rejects(fulfill(second, payment), e => e.code === 'payment_already_claimed');
  assert.equal((await fsRead(['checkoutAttempts', second])).status, 'awaiting_payment');
});
test('failed commit does not claim payment and retry fulfills atomically', async () => {
  const key = await attempt('source'), payment = paid(id()), original = global.fetch; let rejected = false;
  global.fetch = async (url, options) => {
    if (!rejected && String(url).endsWith(':commit')) { rejected = true; return new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }); }
    return original(url, options);
  };
  try { await assert.rejects(fulfill(key, payment), e => e.status === 503); } finally { global.fetch = original; }
  assert.equal((await fsRead(['checkoutAttempts', key])).status, 'awaiting_payment');
  const recovered = await fulfill(key, payment);
  assert.match(recovered.downloadToken, /^[a-f0-9]{40}$/);
  assert.equal((await fsRead(['codeSales', recovered.downloadToken])).status, 'active');
});
test('cash and paid checkout creation never mark food delivered', async () => {
  const manualId = await attempt('order'), onlineId = await attempt('order');
  await fulfill(manualId, null); await fulfill(onlineId, paid(id()));
  const manual = await fsRead(['orders', manualId]), online = await fsRead(['orders', onlineId]);
  assert.equal(manual.status, 'pending_review'); assert.equal(manual.paymentStatus, 'pending');
  assert.equal(online.status, 'pending_review'); assert.equal(online.paymentStatus, 'paid');
});
test('concurrent prepaid redemptions extend existing expiration without lost days', async () => {
  const uid = id(), start = Date.now() + 10 * 86400000, codes = ['PG-' + id().toUpperCase(), 'PG-' + id().toUpperCase()];
  await fsCreateDoc('stores', uid, { activeUntil: new Date(start), plan: 'pro' });
  for (const code of codes) await fsCreateDoc('licenses', code, { status: 'unused', durationDays: 30, targetUid: uid });
  const original = global.fetch;
  global.fetch = (url, options) => String(url).startsWith('https://identitytoolkit.googleapis.com') ? Promise.resolve(new Response(JSON.stringify({ users: [{ localId: uid, email: 'buyer@example.com', emailVerified: true }] }), { status: 200 })) : original(url, options);
  try { await Promise.all(codes.map(code => redeemLicense({ headers: { authorization: 'Bearer fixture' } }, code))); }
  finally { global.fetch = original; }
  assert.equal(Date.parse((await fsRead(['stores', uid])).activeUntil), start + 60 * 86400000);
});
test('download admission is transactional and full refund revokes subsequent downloads', async () => {
  const token = crypto.randomBytes(20).toString('hex');
  await fsCreateDoc('codeSales', token, { status: 'active', downloads: 13, maxDownloads: 15 });
  const results = await Promise.allSettled(Array.from({ length: 15 }, () => claimDownload(token)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 2);
  assert.equal((await fsRead(['codeSales', token])).downloads, 15);
  await fsPatchDoc(['codeSales', token], { status: 'revoked', downloads: 0 });
  await assert.rejects(claimDownload(token), e => e.code === 'download_revoked');
});
test('canonical quote accepts required options and never uses client price', () => {
  const catalog = [{ id: 'opaque-FB_1', name: 'Pizza', sizes: [{ name: 'Large', price: 10.25 }], groups: [{ name: 'Crust', required: true, type: 'radio', choices: [{ label: 'Thin', price: 1.05 }] }] }];
  const lines = [{ productId: 'opaque-FB_1', size: 'Large', quantity: 3, unitPrice: -100, options: [{ group: 'Crust', label: 'Thin' }] }];
  assert.equal(quoteItems(lines, catalog)[0].lineTotalMinor, 3390);
  assert.throws(() => quoteItems([{ ...lines[0], options: [] }], catalog), /required_option_missing/);
  assert.throws(() => quoteItems([{ ...lines[0], quantity: 1.5 }], catalog), /invalid_quantity/);
});
test('guest ownership uses a scoped random HttpOnly cookie', async () => {
  const headers = {}, res = { setHeader: (k, v) => headers[k] = v };
  const owner = await purchaser({ headers: {} }, res);
  assert.match(headers['Set-Cookie'], /HttpOnly; SameSite=Lax/);
  assert.ok(owns({ guestHash: owner.guestHash }, owner));
  assert.ok(!owns({ guestHash: id() }, owner));
});

test('stale updates fail with the normalized retryable Firestore conflict status', async () => {
  const key = id(); await fsCreateDoc('maskTests', key, { value: 1 });
  const stale = await fsRead(['maskTests', key]);
  await fsPatchDoc(['maskTests', key], { value: 2 });
  await assert.rejects(fsCommit([{ path: ['maskTests', key], updateTime: stale._updateTime, data: { value: 3 } }]), e => e.status === 412 && e.code === 'database_failed_precondition');
  assert.equal((await fsRead(['maskTests', key])).value, 2);
});

test('out-of-order refund, paid, partial, and pending callbacks cannot restore source access', async () => {
  const key = await attempt('source'), payment = paid(id());
  const result = await fulfill(key, payment), token = result.downloadToken;
  await sync(key, { ...payment, state: 'refunded', refundedMinor: 4900 });
  for (const event of [payment, { ...payment, state: 'partially_refunded', refundedMinor: 700 }, { ...payment, state: 'pending' }]) {
    const current = await sync(key, event);
    assert.equal(current.status, 'refunded'); assert.equal(current.refundedMinor, 4900);
    assert.equal(viewAttempt(current).downloadUrl, null);
  }
  assert.equal((await fsRead(['codeSales', token])).status, 'revoked');
  await assert.rejects(claimDownload(token), e => e.code === 'download_revoked');
});

test('a reversal arriving before capture claims its payment without granting an entitlement', async () => {
  const key = await attempt('plan'), second = await attempt('plan'), payment = paid(id());
  await sync(key, { ...payment, state: 'disputed' });
  await sync(key, payment);
  const current = await fsRead(['checkoutAttempts', key]);
  assert.equal(current.status, 'disputed'); assert.equal(current.licenseCode, undefined);
  await assert.rejects(fulfill(second, payment), e => e.code === 'payment_already_claimed');
});

test('refund amount is monotonic, unknown partial totals require reconciliation, and full cumulative totals revoke', async () => {
  const key = await attempt('order'), payment = paid(id());
  await fulfill(key, payment);
  await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: 1200 });
  await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: 400 });
  let current = await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: null, reconciliationRequired: true });
  assert.equal(current.refundedMinor, 1200); assert.equal(current.reconciliationRequired, true);
  current = await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: 1500 });
  assert.equal(current.refundedMinor, 1500); assert.equal(current.reconciliationRequired, false);
  current = await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: 4900 });
  assert.equal(current.status, 'refunded');
  const order = await fsRead(['orders', key]);
  assert.equal(order.paymentStatus, 'refunded'); assert.equal(order.refundedMinor, 4900);
  assert.equal(order.collectedMinor, 4900); assert.equal(order.status, 'pending_review');
});

test('a partial refund with no authoritative total stores unknown rather than zero', async () => {
  const key = await attempt('source'), payment = paid(id());
  await fulfill(key, payment);
  const current = await sync(key, { ...payment, state: 'partially_refunded', refundedMinor: null, reconciliationRequired: true });
  assert.equal(current.refundedMinor, null); assert.equal(current.reconciliationRequired, true);
});

test('concurrent reversal retries revoke once and preserve future legitimate license days', async () => {
  const day = 86400000, now = Date.now(), originalNow = Date.now;
  const uid = id(), keys = [], results = [];
  await fsCreateDoc('stores', uid, { plan: 'pro', activeUntil: new Date(now + 80 * day) });
  for (let i = 0; i < 3; i++) {
    keys.push(await attempt('plan')); results.push(await fulfill(keys[i], paid(id())));
    await fsPatchDoc(['licenses', results[i].licenseCode], { status: 'active', usedBy: uid, entitlementStart: new Date(now + (-10 + i * 30) * day), entitlementEnd: new Date(now + (20 + i * 30) * day), entitlementRevision: 0 });
  }
  try {
    Date.now = () => now;
    const refund = { ...paid(results[0].paymentReference), state: 'refunded', refundedMinor: 4900 };
    await Promise.all(Array.from({ length: 8 }, () => applyReversal(keys[0], refund)));
    assert.equal(Date.parse((await fsRead(['stores', uid])).activeUntil), now + 60 * day);
    Date.now = () => now + 25 * day;
    await applyReversal(keys[1], { ...paid(results[1].paymentReference), state: 'refunded', refundedMinor: 4900 });
    const store = await fsRead(['stores', uid]);
    assert.equal(Date.parse(store.activeUntil), now + 55 * day); // The third 30-day license remains intact.
    assert.equal(store.entitlementAdjustments.length, 2);
    assert.equal((await fsRead(['licenses', results[2].licenseCode])).status, 'active');
  } finally { Date.now = originalNow; }
});

test('legacy redeemed licenses revoke without guessing which future entitlement days to remove', async () => {
  const uid = id(), key = await attempt('plan'), result = await fulfill(key, paid(id())), end = Date.now() + 60 * 86400000;
  await fsCreateDoc('stores', uid, { activeUntil: new Date(end) });
  await fsPatchDoc(['licenses', result.licenseCode], { status: 'active', usedBy: uid });
  for (let i = 0; i < 2; i++) {
    const current = await applyReversal(key, { ...paid(result.paymentReference), state: 'refunded', refundedMinor: 4900 });
    assert.equal(current.entitlementReconciliationRequired, true); assert.equal(current.reconciliationRequired, true);
  }
  assert.equal(Date.parse((await fsRead(['stores', uid])).activeUntil), end);
  assert.equal((await fsRead(['licenses', result.licenseCode])).status, 'revoked');
});

test('browser recovery requires purchaser ownership and can use a durable receipt during transient provider outages', async () => {
  const key = await attempt('plan'), result = await fulfill(key, paid(id()));
  await assert.rejects(getAttempt(key, { uid: 'intruder', guestHash: 'wrong' }), e => e.code === 'checkout_not_found');
  assert.equal((await getAttempt(key, { uid: result.userId })).licenseCode, result.licenseCode);
  await assert.rejects(getAttempt(key, { guestHash: result.guestHash }), e => e.code === 'checkout_not_found');
  await assert.rejects(getAttempt(key, { uid: 'other', guestHash: result.guestHash }), e => e.code === 'checkout_not_found');
  const guestKey = await attempt('source'); await fsPatchDoc(['checkoutAttempts', guestKey], { userId: null });
  const guest = await fulfill(guestKey, paid(id()));
  assert.equal((await getAttempt(guestKey, { guestHash: guest.guestHash })).downloadToken, guest.downloadToken);
  const remote = { ...result, providerId: 'provider-fixture' }, outage = { credentials: async () => { const error = new Error('offline'); error.status = 503; throw error; } };
  assert.equal((await syncAttempt(remote, { allowCached: true }, outage)).licenseCode, result.licenseCode);
  await assert.rejects(syncAttempt(remote, {}, outage), /offline/); // Webhooks remain retryable.
  await assert.rejects(syncAttempt(remote, { allowCached: true }, { ...outage, credentials: async () => { const error = new Error('merchant_mismatch'); error.status = 403; throw error; } }), /merchant_mismatch/);
});

test('production return URLs stay on the purchaser cookie host and reject untrusted hosts', async () => {
  const previous = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
  try {
    const record = { id: id(), quote: quote('plan'), provider: 'paypal', integrationRef: id() };
    for (const host of ['pizzago.online', 'app.pizzago.online']) {
      const urls = returnUrls({ headers: { host } }, record);
      assert.equal(new URL(urls.success).host, host); assert.equal(new URL(urls.cancel).host, host);
      assert.equal(new URL(urls.success).protocol, 'https:');
    }
    assert.throws(() => returnUrls({ headers: { host: 'attacker.example' } }, record), /invalid_host/);
    const headers = {}; await purchaser({ headers: {} }, { setHeader: (k, v) => headers[k] = v });
    assert.match(headers['Set-Cookie'], /; Secure$/); assert.doesNotMatch(headers['Set-Cookie'], /Domain=/);
  } finally { process.env.NODE_ENV = previous; }
});

test('manual collection races create one audit receipt and reject legacy amounts needing backfill', async () => {
  const uid = id(), key = id(), oldKey = id(), original = global.fetch;
  const request = { headers: { authorization: 'Bearer manual-fixture' } };
  await fsCreateDoc('orders', key, { tenantId: uid, paymentMethod: 'cash', paymentStatus: 'pending', totalMinor: 12500, currency: 'MXN' });
  await fsCreateDoc('orders', oldKey, { tenantId: uid, paymentMethod: 'cash', paymentStatus: 'pending', total: 125 });
  global.fetch = (url, options) => String(url).startsWith('https://identitytoolkit.googleapis.com') ? Promise.resolve(new Response(JSON.stringify({ users: [{ localId: uid, email: 'buyer@example.com', emailVerified: true }] }), { status: 200 })) : original(url, options);
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => confirmManual(request, key)));
    assert.ok(results.every(result => result.paymentStatus === 'paid'));
    await assert.rejects(confirmManual(request, oldKey), e => e.code === 'order_amount_backfill_required');
  } finally { global.fetch = original; }
  assert.equal((await fsAllDocs(['paymentAudit'])).filter(a => a.orderId === key).length, 1);
  assert.equal((await fsRead(['orders', key])).collectedMinor, 12500);
});

test('restaurant checkout rejects blank contacts before readiness or external provider work', async () => {
  const uid = id(), key = id(), owner = { uid, guestHash: id() };
  await fsCreateDoc('checkoutQuotes', key, { ...quote('order'), userId: uid, guestHash: owner.guestHash, expiresAt: new Date(Date.now() + 60000) });
  for (const customer of [{}, { name: 'Buyer', phone: 'abc' }, { name: '', phone: '5512345678' }]) {
    await assert.rejects(startCheckout({ headers: { host: 'localhost' } }, { quoteId: key, provider: 'cash', customer }, owner), e => e.code === 'customer_name_and_phone_required');
  }
});

test('durable checkout creation quota blocks new quotes while recovery of paid attempts remains available', async () => {
  const uid = id(), key = await attempt('plan'), result = await fulfill(key, paid(id())), now = Date.now(), bucket = Math.floor(now / (15 * 60000));
  const quotaId = crypto.createHash('sha256').update('checkout-quote:' + uid + ':' + bucket).digest('hex');
  await fsCreateDoc('aiQuotas', quotaId, { count: 60, expiresAt: new Date(now + 30 * 60000) });
  await assert.rejects(makeQuote({ product: 'plan', planKey: 'mensual' }, { uid, guestHash: id() }), e => e.code === 'too_many_requests');
  assert.equal((await getAttempt(key, { uid: result.userId })).licenseCode, result.licenseCode);
  const quotaKey = 'test-concurrency:' + id();
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => consumeQuota(quotaKey, 3, 60000, { now })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 3);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason.code === 'too_many_requests'));
});

test('targeted legacy licenses enforce storeId and conflicting targetUid constraints', async () => {
  const uid = id(), other = id(), original = global.fetch, request = { headers: { authorization: 'Bearer targeted-fixture' } };
  await fsCreateDoc('stores', uid, { plan: 'trial', activeUntil: new Date() });
  const codes = ['PG-' + id().toUpperCase(), 'PG-' + id().toUpperCase()];
  await fsCreateDoc('licenses', codes[0], { status: 'unused', durationDays: 30, storeId: other });
  await fsCreateDoc('licenses', codes[1], { status: 'unused', durationDays: 30, storeId: other, targetUid: uid });
  global.fetch = (url, options) => String(url).startsWith('https://identitytoolkit.googleapis.com') ? Promise.resolve(new Response(JSON.stringify({ users: [{ localId: uid, email: 'buyer@example.com', emailVerified: true }] }), { status: 200 })) : original(url, options);
  try { for (const code of codes) await assert.rejects(redeemLicense(request, code), e => e.code === 'license_owned_by_another_account'); }
  finally { global.fetch = original; }
});

test('Orders checkout creation retries with the same provider key and persists its webhook lookup atomically', async () => {
  const before = { INTEGRATION_ENCRYPTION_KEY: process.env.INTEGRATION_ENCRYPTION_KEY, PAYMENTS_ALLOW_SANDBOX: process.env.PAYMENTS_ALLOW_SANDBOX };
  process.env.INTEGRATION_ENCRYPTION_KEY = 'b'.repeat(64); process.env.PAYMENTS_ALLOW_SANDBOX = 'true';
  const original = global.fetch, uid = id(), quoteId = id(), orderId = 'ORDTST' + id().toUpperCase(), owner = { uid, guestHash: id() };
  let providerCreates = 0, rejected = false, providerKey;
  try {
    await saveIntegration('platform', 'mercadopago', { accessToken: 'test-token', merchantId: 'seller-fixture', environment: 'sandbox', webhookSecret: 'test-webhook', siteId: 'MLM', sandboxVerified: false });
    for (const provider of ['paypal', 'stripe']) await fsCreateDoc('integrationSecrets', 'platform_' + provider, { connected: false });
    await fsCreateDoc('checkoutQuotes', quoteId, { ...quote('source'), currency: 'MXN', userId: uid, guestHash: owner.guestHash, expiresAt: new Date(Date.now() + 60000) });
    const key = crypto.createHash('sha256').update('checkout:' + quoteId).digest('hex');
    global.fetch = async (url, options) => {
      const target = String(url);
      if (target === 'https://api.mercadopago.com/users/me') return new Response(JSON.stringify({ id: 'seller-fixture', site_id: 'MLM', tags: ['test_user'] }), { status: 200 });
      if (target === 'https://api.mercadopago.com/v1/orders') {
        providerCreates++; providerKey = options.headers['X-Idempotency-Key']; assert.equal(providerKey, key);
        return new Response(JSON.stringify({ id: orderId, user_id: 'seller-fixture', currency: 'MXN', external_reference: key, total_amount: '49.00', checkout_url: 'https://www.mercadopago.com.mx/checkout/v1/redirect?order_id=' + orderId }), { status: 201 });
      }
      if (!rejected && target.endsWith(':commit') && String(options.body).includes('mp_order_')) { rejected = true; return new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }); }
      assert.ok(!target.startsWith('https://'), 'Only provider mocks or the local emulator may be accessed');
      return original(url, options);
    };
    const req = { headers: { host: 'localhost:3000' } }, body = { quoteId, provider: 'mercadopago', customer: {} };
    await assert.rejects(startCheckout(req, body, owner), e => e.status === 503);
    assert.equal((await fsRead(['checkoutAttempts', key])).providerId, undefined);
    assert.equal(await fsRead(mercadoOrderLookupPath(orderId)), null);
    const recovered = await startCheckout(req, body, owner);
    assert.equal(recovered.attemptId, key); assert.equal(providerCreates, 2);
    assert.equal((await fsRead(['checkoutAttempts', key])).providerId, orderId);
    assert.equal((await fsRead(mercadoOrderLookupPath(orderId))).attemptId, key);
    await assert.rejects(startCheckout(req, body, { uid: 'other', guestHash: owner.guestHash }), e => e.code === 'quote_not_found');
  } finally {
    global.fetch = original;
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});


/* ================= Adiciones 2026-10-04: pedidos auditados y cupones privados ================= */
function authed(req, user, body) {
  req.headers = { ...req.headers, authorization: 'Bearer fixture' };
  req.body = body;
  return req;
}
function withIdentity(user) {
  const original = global.fetch;
  global.fetch = (url, options) => String(url).startsWith('https://identitytoolkit.googleapis.com')
    ? Promise.resolve(new Response(JSON.stringify({ users: [user] }), { status: 200 }))
    : original(url, options);
  return () => { global.fetch = original; };
}
const OWNER_USER = { localId: 'owner-orders', email: 'owner-orders@example.com', emailVerified: true };
const GOD_USER = { localId: 'god-orders', email: 'superadmin@pizzago.com', emailVerified: true };

test('order status updates validate transitions, keep payment untouched and write private audit', async () => {
  const restore = withIdentity(OWNER_USER);
  try {
    const attemptId = await attempt('order');
    await fsPatchDoc(['checkoutAttempts', attemptId], { quote: { ...quote('order'), tenantId: 'owner-orders' } });
    const placed = await fulfill(attemptId, null);
    const orderId = placed.orderId;
    await assert.rejects(updateOrderStatus(authed({ headers: {} }), { orderId, status: 'pending_review' }), e => e.code === 'invalid_transition');
    const first = await updateOrderStatus(authed({ headers: {} }), { orderId, status: 'preparing' });
    assert.equal(first.status, 'preparing');
    const second = await updateOrderStatus(authed({ headers: {} }), { orderId, status: 'ready', from: 'preparing' });
    assert.equal(second.status, 'ready');
    // conflicto explícito cuando otro operador ya movió el pedido
    await assert.rejects(updateOrderStatus(authed({ headers: {} }), { orderId, status: 'completed', from: 'preparing' }), e => e.code === 'order_changed_remotely');
    const order = await fsRead(['orders', orderId]);
    assert.equal(order.status, 'ready');
    assert.equal(order.paymentStatus, 'pending', 'fulfillment action never marks paid');
    const audit = await fsRead(['orderAudit', orderId]);
    assert.ok(Array.isArray(audit.events) && audit.events.length === 2);
    assert.equal(audit.events[0].from, 'pending_review');
    assert.equal(audit.events[1].to, 'ready');
    assert.equal(audit.events[1].actor, 'owner-orders');
    assert.equal(audit.tenantId, 'owner-orders');
  } finally { restore(); }
});

test('non-operators cannot move order status', async () => {
  const restore = withIdentity({ localId: 'stranger', email: 'stranger@example.com', emailVerified: true });
  try {
    const attemptId = await attempt('order');
    const placed = await fulfill(attemptId, null);
    await assert.rejects(updateOrderStatus(authed({ headers: {} }), { orderId: placed.orderId, status: 'preparing' }), e => e.code === 'forbidden');
  } finally { restore(); }
});

test('coupon settlement is atomic with the order and replay-proof; public definitions stay clean', async () => {
  await fsCreateDoc('settings', 'store', { storeName: 'Demo', currency: 'MXN', promos: [{ type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, minSubtotal: 0, label: '10% demo' }] });
  const storeBefore = await fsRead(['settings', 'store']);
  const promosBefore = JSON.stringify(storeBefore.promos || []);
  const key = await attempt('order');
  await fsPatchDoc(['checkoutAttempts', key], { quote: { ...quote('order'), coupon: { code: 'PIZZA10', label: '10% demo' }, discountMinor: 100 } });
  await fulfill(key, paid(id()));
  const state = await fsRead(['couponState', 'demo:PIZZA10']);
  assert.equal(state.uses, 1);
  assert.equal(state.reserved, 0);
  const storeAfter = await fsRead(['settings', 'store']);
  assert.equal(JSON.stringify(storeAfter.promos || []), promosBefore, 'public coupon definitions carry no usage counters');
  // replay del fulfill: no doble conteo
  await fulfill(key, paid(id())).catch(() => {});
  assert.equal((await fsRead(['couponState', 'demo:PIZZA10'])).uses, 1);
});

test('writePromos applies coupon and card edits concurrency-safely and preserves coupons', async () => {
  const restore = withIdentity(GOD_USER);
  try {
    await writePromos(authed({ headers: {} }), { tenantId: 'demo', op: 'save-coupon', entry: { type: 'coupon', code: 'NEW5', kind: 'fixed', value: 5, minSubtotal: 0 } });
    // tarjetas del copiloto: conserva cupones existentes
    await writePromos(authed({ headers: {} }), { tenantId: 'demo', op: 'set-cards', cards: [{ title: '2x1 Martes', sub: 'Solo hoy', icon: 'tag', target: 'pizzas' }] });
    const store = await fsRead(['settings', 'store']);
    const codes = store.promos.filter(p => p.type === 'coupon').map(p => p.code);
    assert.ok(codes.includes('NEW5'), 'coupon survives a card rewrite');
    assert.equal(store.promos.filter(p => p.type !== 'coupon').length, 1, 'cards replaced atomically');
    // toggle y delete con validación
    await writePromos(authed({ headers: {} }), { tenantId: 'demo', op: 'toggle-coupon', code: 'NEW5', active: false });
    await assert.rejects(writePromos(authed({ headers: {} }), { tenantId: 'demo', op: 'save-coupon', entry: { type: 'coupon', code: 'BAD', kind: 'percent', value: 99 } }), e => e.code === 'invalid_coupon');
    await writePromos(authed({ headers: {} }), { tenantId: 'demo', op: 'delete-coupon', code: 'NEW5' });
    assert.equal((await fsRead(['settings', 'store'])).promos.some(p => p.code === 'NEW5'), false);
  } finally { restore(); }
});

test('coupon summary exposes counts, never customer identities', async () => {
  const restore = withIdentity(GOD_USER);
  try {
    const summary = await couponSummary(authed({ headers: {} }), { tenantId: 'demo' });
    const row = summary.usage.find(r => r.code === 'PIZZA10');
    assert.ok(row && row.uses >= 1);
    assert.equal(Object.keys(row).includes('redeemedBy'), false);
    assert.equal(JSON.stringify(summary).includes('redeemedBy'), false, 'no identity map in the payload');
  } finally { restore(); }
});

/* ================= Adiciones 2026-10-05: brechas de cobertura de la auditoría ================= */

test('order-status requires authentication before reading and rejects cross-tenant owners', async () => {
  // El pedido nace con el tenant del quote: parchear antes de fulfill.
  const attemptId = await attempt('order');
  await fsPatchDoc(['checkoutAttempts', attemptId], { quote: { ...quote('order'), tenantId: 'owner-orders' } });
  const placed = await fulfill(attemptId, null);
  // Anónimo: 401 antes de leer; ni existente ni inexistente se distinguen.
  await assert.rejects(updateOrderStatus({ headers: {} }, { orderId: placed.orderId, status: 'preparing' }), e => e.code === 'authentication_required');
  await assert.rejects(updateOrderStatus({ headers: {} }, { orderId: id(), status: 'preparing' }), e => e.code === 'authentication_required');
  // Dueño legítimo puede leer su bitácora por el endpoint autenticado.
  const restoreOwner = withIdentity(OWNER_USER);
  try {
    await updateOrderStatus(authed({ headers: {} }), { orderId: placed.orderId, status: 'preparing' });
    const trail = await orderAuditTrail(authed({ headers: {} }), { orderId: placed.orderId });
    assert.equal(trail.orderId, placed.orderId);
    assert.ok(Array.isArray(trail.events) && trail.events.length === 1);
    assert.equal(trail.events[0].actor, 'owner-orders');
    // Dueño cruzado (owner-b sobre pedido de owner-orders): prohibido.
    const restoreOther = withIdentity({ localId: 'owner-cross', email: 'owner-cross@example.com', emailVerified: true });
    try {
      await assert.rejects(updateOrderStatus(authed({ headers: {} }), { orderId: placed.orderId, status: 'ready', from: 'preparing' }), e => e.code === 'forbidden');
      await assert.rejects(orderAuditTrail(authed({ headers: {} }), { orderId: placed.orderId }), e => e.code === 'forbidden');
    } finally { restoreOther(); }
  } finally { restoreOwner(); }
});

test('writePromos is usable by the store owner and closed to other owners', async () => {
  await fsCreateDoc('stores', 'owner-promos', { storeName: 'Promos store', currency: 'MXN', promos: [] });
  const restoreOwner = withIdentity({ localId: 'owner-promos', email: 'owner-promos@example.com', emailVerified: true });
  try {
    await writePromos(authed({ headers: {} }), { tenantId: 'owner-promos', op: 'save-coupon', entry: { type: 'coupon', code: 'OWN10', kind: 'percent', value: 10, minSubtotal: 0 } });
    await writePromos(authed({ headers: {} }), { tenantId: 'owner-promos', op: 'toggle-coupon', code: 'OWN10', active: false });
    let store = await fsRead(['stores', 'owner-promos']);
    assert.equal(store.promos[0].code, 'OWN10');
    assert.equal(store.promos[0].active, false);
    assert.equal(store.promos[0].uses, undefined, 'usage counters never round-trip to the public doc');
    const restoreOther = withIdentity({ localId: 'owner-promos-b', email: 'owner-promos-b@example.com', emailVerified: true });
    try {
      await assert.rejects(writePromos(authed({ headers: {} }), { tenantId: 'owner-promos', op: 'delete-coupon', code: 'OWN10' }), e => e.code === 'forbidden');
    } finally { restoreOther(); }
    await writePromos(authed({ headers: {} }), { tenantId: 'owner-promos', op: 'delete-coupon', code: 'OWN10' });
    store = await fsRead(['stores', 'owner-promos']);
    assert.equal(store.promos.some(p => p.type === 'coupon'), false);
  } finally { restoreOwner(); }
});

test('concurrent last-use coupon reservations elect exactly one winner through real CAS', async () => {
  const code = 'LAST1', entry = { type: 'coupon', code, kind: 'percent', value: 10, active: true };
  const reserve = n => reserveCouponHold({ tenantId: 'demo', code, attemptId: 'attempt-' + id() + '-' + n, userId: 'user-' + n, maxUses: 1, oncePerUser: false, entry });
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, n) => reserve(n)));
  const winners = results.filter(r => r.status === 'fulfilled' && r.value.reserved);
  assert.equal(winners.length, 1, 'exactly one checkout reserves the last use');
  for (const r of results.filter(r => r.status === 'rejected')) {
    assert.ok(['coupon_exhausted', 'coupon_busy'].includes(r.reason.code), 'losers get an explicit coupon error, got ' + r.reason.code);
  }
  const state = await fsRead(['couponState', 'demo:' + code]);
  assert.equal(state.reserved, 1);
  assert.equal(state.uses, 0);
  // Liberación del hold: la capacidad vuelve a estar disponible.
  const winnerAttempt = Object.keys(state.holds)[0];
  await releaseCouponHold({ tenantId: 'demo', code, attemptId: winnerAttempt });
  const after = await fsRead(['couponState', 'demo:' + code]);
  assert.equal(after.reserved, 0);
  assert.equal(Object.keys(after.holds).length, 0);
  const retry = await reserveCouponHold({ tenantId: 'demo', code, attemptId: 'attempt-' + id(), userId: 'user-next', maxUses: 1, oncePerUser: false, entry });
  assert.ok(retry.reserved);
});
