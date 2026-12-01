import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import { validatePayment, validateMercadoSeller, createProviderCheckout, retrievePayment, readiness, refreshMercadoToken, verifyMercadoSignature, normalizeMercadoOrder, mercadoOrderLookupPath } from '../lib/providers.js';
import { resolveMercadoOrderEvent } from '../server/webhooks.js';
import { seal, unseal } from '../lib/secrets.js';
import { runWithDeadline } from '../lib/deadline.js';
import { consumeQuota } from '../lib/quota.js';
import fs from 'node:fs';

const checkoutSource = fs.readFileSync(new URL('../server/checkout.js', import.meta.url), 'utf8');

const attempt = { id: 'a'.repeat(64), provider: 'paypal', providerId: 'ORDER', quote: { tenantId: 'tenant', currency: 'MXN', totalMinor: 39900, items: [{ name: 'Pizza', quantity: 2, unitPriceMinor: 19950 }] } };
const config = { merchantId: 'seller1', environment: 'sandbox' };
const valid = { id: 'capture1', reference: attempt.id, merchant: 'seller1', environment: 'sandbox', currency: 'MXN', amountMinor: 39900, state: 'paid', refundedMinor: 0 };
const urls = { success: 'https://pizzago.online/success', cancel: 'https://pizzago.online/cancel', webhook: 'https://pizzago.online/api/webhooks' };
function env(t, values) { const before = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]])); Object.assign(process.env, values); t.after(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }); }

test('verified payment rejects wrong merchant, total, currency, environment, reference and refund bounds', () => {
  assert.equal(validatePayment(attempt, config, valid), valid);
  for (const patch of [{ merchant: 'other' }, { amountMinor: 1 }, { amountMinor: NaN }, { currency: 'USD' }, { environment: 'live' }, { reference: 'another' }, { id: '' }, { refundedMinor: -1 }, { refundedMinor: 40000 }]) assert.throws(() => validatePayment(attempt, config, { ...valid, ...patch }), /payment_verification_mismatch/);
});
test('PayPal checkout creation binds amount, recipient, reference, return URLs and idempotency key', async () => {
  let payload, key;
  const result = await createProviderCheckout(attempt, config, urls, { paypalCall: async (_config, path, method, data, idempotencyKey) => { assert.equal(path, '/v2/checkout/orders'); assert.equal(method, 'POST'); payload = data; key = idempotencyKey; return { id: 'ORDER', links: [{ rel: 'approve', href: 'https://paypal.com/approve' }] }; } });
  assert.equal(payload.purchase_units[0].amount.value, '399.00');
  assert.equal(payload.purchase_units[0].amount.currency_code, 'MXN');
  assert.equal(payload.purchase_units[0].payee.merchant_id, 'seller1');
  assert.equal(payload.purchase_units[0].custom_id, attempt.id);
  assert.equal(key, attempt.id);
  assert.equal(result.providerId, 'ORDER');
});
test('Stripe Accounts v2 readiness and direct-charge session use tenant context and remaining deadline', async () => {
  const calls = [];
  const fake = { v2: { core: { accounts: { retrieve: async (...args) => { calls.push(args); return { id: 'acct_1', livemode: false, configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } } }; } } } }, checkout: { sessions: { create: async (...args) => { calls.push(args); return { id: 'cs_1', url: 'https://checkout.stripe.com/pay', livemode: false }; } } } };
  const result = await runWithDeadline(Date.now() + 1000, () => createProviderCheckout({ ...attempt, provider: 'stripe' }, { accountId: 'acct_1', environment: 'sandbox' }, urls, { stripeClient: () => fake }));
  assert.deepEqual(calls[0][1], { include: ['configuration.merchant'] });
  assert.equal(calls[1][1].stripeAccount, 'acct_1');
  assert.equal(calls[1][1].idempotencyKey, attempt.id);
  assert.equal(calls[1][1].maxNetworkRetries, 0);
  assert.ok(calls[1][1].timeout <= 1000);
  assert.equal(calls[1][0].line_items[0].price_data.unit_amount, 19950);
  assert.equal(result.providerId, 'cs_1');
});
test('Mercado Pago creates Checkout Pro Orders with verified Mexico seller, decimal amounts and idempotency', async () => {
  const calls = [];
  const mpCall = async (_config, path, method, data, key) => { calls.push({ path, data, key }); return path === '/users/me' ? { id: 'seller1', site_id: 'MLM', tags: ['test_user'] } : { id: 'ORDTST123456789', user_id: 'seller1', currency: 'MXN', total_amount: '399.00', external_reference: attempt.id, checkout_url: 'https://www.mercadopago.com.mx/checkout/v1/redirect?order_id=ORDTST123456789' }; };
  const result = await createProviderCheckout({ ...attempt, provider: 'mercadopago' }, config, urls, { mpCall });
  assert.equal(calls[1].path, '/v1/orders');
  assert.equal(calls[1].data.type, 'online');
  assert.equal(calls[1].data.processing_mode, 'manual');
  assert.equal(calls[1].data.total_amount, '399.00');
  assert.equal(calls[1].data.external_reference, attempt.id);
  assert.equal(calls[1].data.items[0].unit_price, '199.50');
  assert.equal(calls[1].data.config.online.success_url, urls.success);
  assert.equal(calls[1].key, attempt.id);
  assert.equal(result.providerApi, 'orders'); assert.match(result.redirectUrl, /order_id=ORD/);
  assert.throws(() => validateMercadoSeller(config, { id: 'other', site_id: 'MLM' }));
  assert.throws(() => validateMercadoSeller(config, { id: 'seller1', site_id: 'MLB' }));
  assert.throws(() => validateMercadoSeller(config, { id: 'seller1', site_id: 'MLM' }, 'USD'));
});

const mpAttempt = { ...attempt, provider: 'mercadopago', providerApi: 'orders', providerId: 'ORDTST123456789' };
const mpOrder = () => ({ id: mpAttempt.providerId, type: 'online', processing_mode: 'manual', status: 'processed', status_detail: 'accredited', user_id: config.merchantId, live_mode: false, external_reference: attempt.id, total_amount: '399.00', total_paid_amount: '399.00', currency: 'MXN', transactions: { payments: [{ id: 'PAY123', amount: '399.00', paid_amount: '399.00', status: 'processed', status_detail: 'accredited' }], refunds: [] } });

test('Orders payment verification requires bound seller/reference/environment and actual complete capture', () => {
  const order = mpOrder(), normalize = value => normalizeMercadoOrder(mpAttempt, config, value);
  assert.equal(normalize(order).state, 'paid');
  assert.equal(normalize(order).id, order.id);
  assert.deepEqual(normalize(order).transactionIds, ['PAY123']);
  for (const patch of [{ id: 'ORDOTHER123456' }, { user_id: 'other' }, { currency: 'USD' }, { live_mode: true }, { external_reference: 'other' }, { total_amount: '3.99' }, { total_amount: '399.001' }, { total_paid_amount: '0.00' }, { transactions: { payments: [] } }, { transactions: { payments: [{ id: 'PAY123', amount: '399.00', paid_amount: '0.00', status: 'processed' }] } }]) assert.throws(() => normalize({ ...order, ...patch }), /payment_verification_mismatch/);
  assert.equal(normalize({ ...order, status: 'action_required', status_detail: 'waiting_capture' }).state, 'pending');
  const withoutMode = { ...order }; delete withoutMode.live_mode;
  assert.throws(() => normalize(withoutMode), /mercadopago_environment_unverified/);
  assert.equal(normalizeMercadoOrder(mpAttempt, config, withoutMode, { tags: ['test_user'] }).environment, 'sandbox');
  assert.throws(() => normalizeMercadoOrder(mpAttempt, config, withoutMode, { tags: ['normal'] }), /payment_verification_mismatch/);
});

test('Orders refunds and chargebacks use fetched transaction state and complete linked refund totals', () => {
  const order = mpOrder(), partial = { ...order, status_detail: 'partially_refunded' };
  assert.equal(normalizeMercadoOrder(mpAttempt, config, partial).refundedMinor, null);
  const refund = { id: 'REF123', transaction_id: 'PAY123', amount: '50.25', status: 'processed' };
  partial.transactions = { ...order.transactions, refunds: [refund] };
  assert.equal(normalizeMercadoOrder(mpAttempt, config, partial).refundedMinor, 5025);
  assert.throws(() => normalizeMercadoOrder(mpAttempt, config, { ...partial, transactions: { ...partial.transactions, refunds: [{ ...refund, transaction_id: 'UNRELATED' }] } }), /payment_verification_mismatch/);
  assert.equal(normalizeMercadoOrder(mpAttempt, config, { ...order, status_detail: 'refunded' }).refundedMinor, 39900);
  assert.equal(normalizeMercadoOrder(mpAttempt, config, { ...order, status: 'charged_back' }).state, 'disputed');
  assert.equal(normalizeMercadoOrder(mpAttempt, config, { ...order, transactions: { ...order.transactions, chargebacks: [{ id: 'CBK123', status: 'in_process' }] } }).state, 'disputed');
});

test('Orders retrieve uses stored order ID and never accepts a webhook payment ID override', async () => {
  const calls = [];
  const payment = await retrievePayment(mpAttempt, config, { paymentId: 'malicious' }, { mpCall: async (_config, path) => { calls.push(path); return mpOrder(); } });
  assert.deepEqual(calls, ['/v1/orders/' + mpAttempt.providerId]);
  assert.equal(payment.state, 'paid');
});

test('thin Orders webhook authenticates the resource ID then resolves the seller lookup and fetches authority', async t => {
  const secret = 'webhook-fixture', orderId = mpAttempt.providerId, ts = String(Date.now()), requestId = 'delivery123';
  env(t, { MERCADOPAGO_WEBHOOK_SECRET: secret });
  const signature = crypto.createHmac('sha256', secret).update(`id:${orderId.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  const req = { query: { 'data.id': orderId }, headers: { 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${signature}` } };
  const event = { id: 'event123', type: 'order', data: { id: orderId }, live_mode: true }; // Untrusted envelope cannot change verified mode.
  const record = { ...mpAttempt, integrationRef: 'seller-ref' }, reads = [];
  const deps = { read: async path => { reads.push(path); return path[0] === 'integrationLookup' ? { provider: 'mercadopago', tenantId: attempt.quote.tenantId, attemptId: attempt.id, integrationRef: 'seller-ref' } : record; }, credentials: async (tenant, provider, ref) => { assert.equal(tenant, attempt.quote.tenantId); assert.equal(provider, 'mercadopago'); assert.equal(ref, 'seller-ref'); return config; }, mpCall: async (_config, path) => { assert.equal(path, '/v1/orders/' + orderId); return mpOrder(); } };
  const resolved = await resolveMercadoOrderEvent(req, event, Buffer.from('{}'), deps);
  assert.equal(resolved.attempt.id, attempt.id); assert.deepEqual(reads[0], mercadoOrderLookupPath(orderId));
  await assert.rejects(resolveMercadoOrderEvent(req, { ...event, data: { id: 'ORDDIFFERENT123' } }, Buffer.from('{}'), deps), /invalid_order_notification/);
  await assert.rejects(resolveMercadoOrderEvent(req, event, Buffer.from('{}'), { ...deps, read: async () => null }), /checkout_lookup_pending/);
  await assert.rejects(resolveMercadoOrderEvent(req, event, Buffer.from('{}'), { ...deps, mpCall: async () => ({ ...mpOrder(), user_id: 'other' }) }), /payment_verification_mismatch/);
  await assert.rejects(resolveMercadoOrderEvent({ ...req, headers: { ...req.headers, 'x-signature': 'ts=' + ts + ',v1=' + '0'.repeat(64) } }, event, Buffer.from('{}'), deps), /invalid_signature/);
});
function paypalFixture(status = 'COMPLETED', refund = null) {
  return async (_config, path) => {
    if (path.startsWith('/v2/checkout/orders/')) return { status: 'COMPLETED', purchase_units: [{ custom_id: attempt.id, payee: { merchant_id: 'seller1' }, payments: { captures: [{ id: 'capture1' }], refunds: refund ? [{ id: 'refund1' }] : [] } }] };
    if (path.startsWith('/v2/payments/captures/')) return { id: 'capture1', status, amount: { currency_code: 'MXN', value: '399.00' } };
    if (path.startsWith('/v2/payments/refunds/')) return refund;
    assert.fail('Unexpected PayPal path');
  };
}
test('PayPal partial refund is unknown until a capture-linked authoritative cumulative amount is available', async () => {
  const unknown = await retrievePayment(attempt, config, {}, { paypalCall: paypalFixture('PARTIALLY_REFUNDED') });
  assert.equal(unknown.refundedMinor, null);
  assert.equal(unknown.reconciliationRequired, true);
  const refund = { id: 'refund1', status: 'COMPLETED', amount: { currency_code: 'MXN', value: '25.00' }, seller_payable_breakdown: { total_refunded_amount: { currency_code: 'MXN', value: '50.00' } }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/capture1' }] };
  const known = await retrievePayment(attempt, config, {}, { paypalCall: paypalFixture('PARTIALLY_REFUNDED', refund) });
  assert.equal(known.refundedMinor, 5000);
  assert.equal(known.reconciliationRequired, false);
  const unrelated = await retrievePayment(attempt, config, {}, { paypalCall: paypalFixture('PARTIALLY_REFUNDED', { ...refund, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/OTHER' }] }) });
  assert.equal(unrelated.refundedMinor, null);
});
test('PayPal full refund, reversed capture and verified dispute remain distinct from paid', async () => {
  assert.equal((await retrievePayment(attempt, config, {}, { paypalCall: paypalFixture('REFUNDED') })).refundedMinor, 39900);
  assert.equal((await retrievePayment(attempt, config, {}, { paypalCall: paypalFixture('REVERSED') })).state, 'disputed');
  assert.equal((await retrievePayment(attempt, config, { disputed: true }, { paypalCall: paypalFixture() })).state, 'disputed');
});
test('provider readiness isolates stale credentials while preserving database outages', async t => {
  env(t, { INTEGRATION_ENCRYPTION_KEY: 'a'.repeat(64), PAYMENTS_ALLOW_SANDBOX: 'true', NODE_ENV: 'test' });
  const deps = { credentials: async (_tenant, provider) => { if (provider === 'stripe') throw Object.assign(new Error('bad'), { code: 'integration_reconnect_required' }); return provider === 'paypal' ? { ...config, webhookId: 'wh', sandboxVerified: false } : null; } };
  const list = await readiness('tenant', 'MXN', { cashEnabled: true }, deps);
  assert.equal(list.find(p => p.id === 'cash').ready, true);
  assert.equal(list.find(p => p.id === 'paypal').ready, true);
  assert.equal(list.find(p => p.id === 'stripe').ready, false);
  await assert.rejects(readiness('tenant', 'MXN', {}, { credentials: async () => { throw Object.assign(new Error('offline'), { code: 'database_unavailable' }); } }), /offline/);
  process.env.NODE_ENV = 'production';
  assert.equal((await readiness('tenant', 'MXN', {}, deps)).find(p => p.id === 'paypal').ready, false);
});
test('Mercado OAuth refresh validates identity/site and atomically persists rotated credentials once', async t => {
  env(t, { INTEGRATION_ENCRYPTION_KEY: 'a'.repeat(64), MERCADOPAGO_CLIENT_ID: 'app', MERCADOPAGO_CLIENT_SECRET: 'secret' });
  const now = Date.now(), cfg = { ...config, provider: 'mercadopago', tenantId: 'tenant', integrationRef: 'ref', accessToken: 'expired', refreshToken: 'old-refresh', expiresAt: new Date(now - 1).toISOString() };
  const docs = new Map(); let version = 1, refreshes = 0;
  for (const path of ['paymentIntegrations/ref', 'integrationSecrets/tenant_mercadopago']) docs.set(path, { tenantId: 'tenant', provider: 'mercadopago', integrationRef: 'ref', secret: seal(cfg), _updateTime: '1' });
  const deps = { now, read: async path => docs.get(path.join('/')), commit: async writes => { for (const w of writes) { const p = w.path.join('/'), current = docs.get(p); assert.equal(current._updateTime, w.updateTime); docs.set(p, { ...current, ...w.data, _updateTime: String(++version) }); } }, request: async (url, options) => {
    if (url.endsWith('/oauth/token')) { refreshes++; assert.equal(JSON.parse(options.body).grant_type, 'refresh_token'); return { access_token: 'fresh', refresh_token: 'new-refresh', expires_in: 3600, user_id: 'seller1', live_mode: false }; }
    return { id: 'seller1', site_id: 'MLM' };
  } };
  const renewed = await refreshMercadoToken(cfg, deps);
  assert.equal(renewed.accessToken, 'fresh');
  assert.equal(unseal(docs.get('integrationSecrets/tenant_mercadopago').secret).refreshToken, 'new-refresh');
  await refreshMercadoToken(cfg, deps);
  assert.equal(refreshes, 1);
});
test('Mercado webhook signature validates body ID, request ID, timestamp freshness and digest', () => {
  const secret = 'test-webhook-secret', id = 'ABC123', ts = Math.floor(Date.now() / 1000).toString(), requestId = 'request-1';
  const sign = time => crypto.createHmac('sha256', secret).update(`id:abc123;request-id:${requestId};ts:${time};`).digest('hex');
  const req = { headers: { 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${sign(ts)}` } };
  assert.doesNotThrow(() => verifyMercadoSignature(req, secret, id));
  assert.throws(() => verifyMercadoSignature(req, secret, 'OTHER'));
  assert.throws(() => verifyMercadoSignature({ headers: { ...req.headers, 'x-request-id': '' } }, secret, id));
  const old = String(Number(ts) - 1000);
  assert.throws(() => verifyMercadoSignature({ headers: { ...req.headers, 'x-signature': `ts=${old},v1=${sign(old)}` } }, secret, id));
});
test('installed Stripe SDK validates raw-body webhook signatures and rejects tampering', () => {
  const stripe = new Stripe('sk_test_mock'), secret = 'whsec_mock', payload = JSON.stringify({ id: 'evt1', object: 'event', type: 'checkout.session.completed', data: { object: {} } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(stripe.webhooks.constructEvent(Buffer.from(payload), signature, secret).id, 'evt1');
  assert.throws(() => stripe.webhooks.constructEvent(Buffer.from(payload + ' '), signature, secret));
});

/* Item de remediación 4: el limitador por IP de /api/checkout es durable
   (consumeQuota sobre Firestore), con namespace propio, límite 80/min y el
   contrato de error original. */
function fakeFirestore() {
  const docs = new Map();
  const read = async path => docs.get(path.join('/'));
  const commit = async writes => { for (const w of writes) { if (w.updateTime && docs.get(w.path.join('/'))?._updateTime !== w.updateTime) { const e = new Error('conflict'); e.status = 409; throw e; } docs.set(w.path.join('/'), { ...w.data, _updateTime: Symbol('t') }); } };
  return { docs, read, commit };
}
const opts = (store, now) => ({ read: store.read, commit: store.commit, now });

test('durable quota: independent keys, exact limit, excess rejects with the original 429 contract', async () => {
  const store = fakeFirestore();
  for (let i = 0; i < 80; i++) await consumeQuota('checkout-ip:a', 80, 60000, opts(store, 1000));
  await assert.rejects(consumeQuota('checkout-ip:a', 80, 60000, opts(store, 2000)), e => e.code === 'too_many_requests' && e.status === 429);
  // otra IP no comparte cubeta
  await consumeQuota('checkout-ip:b', 80, 60000, opts(store, 2000));
  // namespace propio: la cuota de checkout no choca con la de leads
  await consumeQuota('lead-ip:a', 1, 60000, opts(store, 2000));
  await assert.rejects(consumeQuota('lead-ip:a', 1, 60000, opts(store, 2000)), /too_many_requests/);
});
test('durable quota: window expiry resets the bucket, state survives across instances, contention retries, firestore failure does not bypass', async () => {
  const store = fakeFirestore();
  const windowMs = 60000, t0 = 1_700_000_000_000;
  for (let i = 0; i < 80; i++) await consumeQuota('checkout-ip:shared', 80, windowMs, opts(store, t0));
  await assert.rejects(consumeQuota('checkout-ip:shared', 80, windowMs, opts(store, t0 + 1000)), /too_many_requests/);
  // vencimiento de ventana: nueva cubeta
  await consumeQuota('checkout-ip:shared', 80, windowMs, opts(store, t0 + windowMs + 1));
  // persistencia entre instancias: una segunda instancia ve el contador de la primera
  const secondInstance = { read: store.read, commit: store.commit };
  await assert.rejects(consumeQuota('checkout-ip:shared', 1, windowMs, opts(secondInstance, t0 + windowMs + 2)), /too_many_requests/);
  // concurrencia: 409 reintenta y termina cobrando, nunca pasa el límite
  let conflicts = 2;
  const flaky = { read: store.read, commit: async writes => { if (conflicts-- > 0) { const e = new Error('conflict'); e.status = 409; throw e; } return store.commit(writes); } };
  await consumeQuota('checkout-ip:retry', 1, windowMs, { read: store.read, commit: flaky.commit, now: t0 });
  // fallo de Firestore: el error se propaga (fail-closed), sin bypass silencioso
  const broken = async () => { const e = new Error('firestore_down'); e.status = 500; throw e; };
  await assert.rejects(consumeQuota('checkout-ip:broken', 80, windowMs, { read: broken, commit: store.commit, now: t0 }), /firestore_down/);
});
test('checkout handler wires the durable limiter with namespace, exact limit and window', () => {
  assert.match(checkoutSource, /consumeQuota\('checkout-ip:' \+ hashKey\(clientIp\(req\)\), 80, 60000\)/, 'llamada durable con namespace y límite original');
  assert.doesNotMatch(checkoutSource, /rateLimit/, 'el limitador en memoria ya no se usa en checkout');
  assert.match(checkoutSource, /import \{ consumeQuota, hashKey \} from '\.\.\/lib\/ai\.js';/, 'usa el mismo consumeQuota reexportado que el resto del servidor');
});
