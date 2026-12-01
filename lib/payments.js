import crypto from 'node:crypto';
import '../core.js';
import { AppError } from './errors.js';
import { fsRead, fsCommit, fsCreateDoc, fsCas } from './firestore.js';
import { randomId, hash, verifyIdToken, requireUser, requireOwner, isGod } from './auth.js';
import { buildQuote, findCouponEntry } from './commerce.js';
import { consumeQuota } from './quota.js';
import { reserveCouponHold, releaseCouponHold, couponSettleWrites, couponUsageSummary } from './coupons.js';
import { credentials, readiness, saveIntegration, createProviderCheckout, retrievePayment, mercadoOrderLookupPath } from './providers.js';
const { toMillis, DAY, orderTransitionProblem } = globalThis.PizzaGoCore;
const CONFLICTS = [409, 412];
const REVOKED = ['refunded', 'disputed', 'cancelled'];
export async function purchaser(req, res, required = false) {
  const bearer = req.headers.authorization?.replace(/^Bearer /i, '');
  const user = bearer ? await verifyIdToken(bearer) : null;
  if (bearer && !user || required && !user) throw new AppError('authentication_required', 401);
  let secret = String(req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('pg_checkout='))?.slice(12);
  if (!/^[a-f0-9]{48}$/.test(secret || '')) {
    secret = randomId();
    res.setHeader('Set-Cookie', `pg_checkout=${secret}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  }
  return { uid: user?.uid || null, guestHash: hash(secret), user };
}
export function owns(record, owner) { return record.userId ? record.userId === owner.uid : !!record.guestHash && record.guestHash === owner.guestHash; }
export async function getAttempt(id, owner) {
  if (!/^[a-f0-9]{48,64}$/.test(id || '')) throw new AppError('invalid_attempt');
  const attempt = await fsRead(['checkoutAttempts', id]);
  if (!attempt || !owns(attempt, owner)) throw new AppError('checkout_not_found', 404);
  return attempt;
}
async function storeFor(tenantId) { return fsRead(tenantId === 'demo' ? ['settings', 'store'] : ['stores', tenantId]); }
export async function makeQuote(body, owner) {
  if (!['source', 'plan'].includes(body.product) && !owner.uid) throw new AppError('authentication_required', 401);
  await consumeQuota('checkout-quote:' + (owner.uid || owner.guestHash), 60, 15 * 60000);
  const quote = await buildQuote({ ...body, userId: owner.uid || null }), id = randomId();
  const expiresAt = new Date(Date.now() + 15 * 60000);
  await fsCreateDoc('checkoutQuotes', id, { ...quote, userId: owner.uid, guestHash: owner.guestHash, createdAt: new Date(), expiresAt, version: 1 });
  return { quote: { ...quote, id, expiresAt: expiresAt.toISOString() }, providers: await readiness(quote.tenantId, quote.currency, quote.kind === 'order' ? await storeFor(quote.tenantId) : null) };
}
function customerDetails(customer, owner, required = false) {
  const c = customer || {}, name = String(c.name || '').trim(), phone = String(c.phone || '').trim(), email = String(c.email || owner.user?.email || '').trim();
  if (name.length > 120 || phone.length > 40 || email.length > 254) throw new AppError('invalid_customer');
  if (required && (name.length < 2 || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) throw new AppError('customer_name_and_phone_required');
  return { name, phone, email };
}
export function returnUrls(req, attempt) {
  const trusted = process.env.PUBLIC_APP_URL || 'https://pizzago.online';
  const hosts = new Set([new URL(trusted).host, new URL(process.env.PUBLIC_SITE_URL || 'https://pizzago.online').host, new URL(process.env.ADMIN_APP_URL || 'https://app.pizzago.online').host, ...(process.env.VERCEL_URL ? [process.env.VERCEL_URL] : [])]);
  if (process.env.NODE_ENV === 'production' && !hosts.has(req.headers.host)) throw new AppError('invalid_host', 403);
  const origin = (process.env.NODE_ENV === 'production' ? 'https://' : 'http://') + req.headers.host;
  const route = attempt.quote.kind === 'order' ? '/tienda' : req.headers.host === new URL(process.env.ADMIN_APP_URL || 'https://app.pizzago.online').host ? '/admin' : '/';
  const u = new URL(route, origin);
  if (attempt.quote.kind === 'order' && attempt.quote.tenantId !== 'demo') u.searchParams.set('store', attempt.quote.tenantId);
  u.searchParams.set('attemptId', attempt.id); u.searchParams.set('payment', 'success');
  const success = u.href; u.searchParams.set('payment', 'cancelled');
  return { success, cancel: u.href, webhook: new URL('/api/webhooks?provider=' + attempt.provider + '&i=' + attempt.integrationRef, trusted).href };
}
export function viewAttempt(a) {
  const granted = a.status === 'fulfilled' && !REVOKED.includes(a.paymentStatus);
  return { attemptId: a.id, status: a.status, paymentStatus: a.paymentStatus, orderId: a.orderId || null, redirectUrl: a.redirectUrl || null, paypalOrderId: a.provider === 'paypal' ? a.providerId || null : null, licenseCode: granted ? a.licenseCode || null : null, code: granted ? a.licenseCode || null : null, downloadUrl: granted && a.downloadToken ? '/api/download-code?token=' + a.downloadToken : null, totalMinor: a.quote.totalMinor, currency: a.quote.currency, refundedMinor: a.refundedMinor ?? null, reconciliationRequired: a.reconciliationRequired === true, retryable: a.status === 'processing' };
}
export async function startCheckout(req, body, owner) {
  const quote = await fsRead(['checkoutQuotes', String(body.quoteId || '')]);
  if (!quote || !owns(quote, owner)) throw new AppError('quote_not_found', 404);
  const id = hash('checkout:' + quote.id);
  const existing = await fsRead(['checkoutAttempts', id]);
  if (existing) {
    if (existing.provider !== body.provider) throw new AppError('checkout_already_started', 409);
    return continueStart(req, existing);
  }
  if (toMillis(quote.expiresAt) <= Date.now()) throw new AppError('stale_checkout', 409);
  const customer = customerDetails(body.customer, owner, quote.kind === 'order');
  const store = quote.kind === 'order' ? await storeFor(quote.tenantId) : null;
  const allowed = (await readiness(quote.tenantId, quote.currency, store)).find(p => p.id === body.provider);
  if (!allowed?.ready) throw new AppError('provider_not_ready', 409);
  // Re-price immediately before accepting the immutable checkout snapshot.
  // The fulfillment mode, address, coupon and purchaser must round-trip: they
  // are part of the priced total and the coupon state, and omitting them
  // fails every delivery or coupon order.
  if (quote.kind === 'order') {
    const fresh = await buildQuote({ tenantId: quote.tenantId, items: quote.items, branchId: quote.branch.id, mode: quote.mode, address: quote.fulfillment?.address, coupon: quote.coupon?.code, userId: quote.userId || null });
    if (JSON.stringify(fresh.items) !== JSON.stringify(quote.items) || fresh.totalMinor !== quote.totalMinor || fresh.currency !== quote.currency) throw new AppError('stale_checkout', 409);
  }
  const manual = ['cash', 'paypalme', 'stripe_link', 'mercadopago_link'].includes(body.provider);
  await consumeQuota('checkout-start:' + (owner.uid || owner.guestHash), 30, 3600000);
  let integration;
  if (!manual) { const c = await credentials(quote.tenantId, body.provider); integration = c.integrationRef ? c : await saveIntegration(quote.tenantId, body.provider, c); }
  const data = { version: 1, quoteId: quote.id, quote: { ...quote }, userId: owner.uid, guestHash: owner.guestHash, provider: body.provider, integrationRef: integration?.integrationRef || null, customer, status: 'awaiting_payment', paymentStatus: 'pending', createdAt: new Date(), updatedAt: new Date(), ...(allowed.link ? { redirectUrl: allowed.link } : {}) };
  // Reserva atómica del canje ANTES de aceptar el pago: dos checkouts
  // concurrentes al último uso no pueden pasar ambos, y el uso por usuario
  // único se reclama en el mismo CAS. Si la creación del intento falla, la
  // reserva se libera; si el intento queda creado, la reserva sobrevive
  // (el cliente puede reintentar el pago con el mismo attemptId).
  let holdReserved = false;
  try {
    if (quote.kind === 'order' && quote.coupon?.code) {
      const entry = findCouponEntry(quote.tenantId, store, quote.coupon.code) || undefined;
      await reserveCouponHold({ tenantId: quote.tenantId, code: quote.coupon.code, attemptId: id, userId: owner.uid || null, maxUses: entry?.maxUses, oncePerUser: entry?.oncePerUser === true, entry });
      holdReserved = true;
    }
    await fsCreateDoc('checkoutAttempts', id, data);
  } catch (e) {
    if (holdReserved) await releaseCouponHold({ tenantId: quote.tenantId, code: quote.coupon.code, attemptId: id }).catch(() => {});
    throw e;
  }
  const created = await fsRead(['checkoutAttempts', id]);
  if (created.provider !== body.provider) throw new AppError('checkout_already_started', 409);
  return continueStart(req, created);
}
async function continueStart(req, attempt) {
  if (attempt.status === 'fulfilled' || REVOKED.includes(attempt.status) || attempt.providerId) return viewAttempt(attempt);
  if (['cash', 'paypalme', 'stripe_link', 'mercadopago_link'].includes(attempt.provider)) return viewAttempt(await fulfill(attempt.id, null));
  const lease = randomId();
  await fsCas(['checkoutAttempts', attempt.id], a => {
    if (a.providerId) return undefined;
    if (toMillis(a.createLeaseUntil) > Date.now()) throw new AppError('checkout_processing', 409);
    return { createLease: lease, createLeaseUntil: new Date(Date.now() + 60000) };
  });
  try {
    const current = await fsRead(['checkoutAttempts', attempt.id]);
    if (current.providerId) return viewAttempt(current);
    const config = await credentials(current.quote.tenantId, current.provider, current.integrationRef);
    const result = await createProviderCheckout(current, config, returnUrls(req, current));
    for (let n = 0; n < 5; n++) {
      const latest = await fsRead(['checkoutAttempts', current.id]);
      if (latest.providerId) break;
      const writes = [{ path: ['checkoutAttempts', current.id], updateTime: latest._updateTime, data: { ...result, updatedAt: new Date(), createLeaseUntil: new Date(0) } }];
      if (current.provider === 'mercadopago' && result.providerApi === 'orders') writes.push({ path: mercadoOrderLookupPath(result.providerId), create: true, data: { provider: current.provider, tenantId: current.quote.tenantId, attemptId: current.id, integrationRef: current.integrationRef } });
      try { await fsCommit(writes); break; } catch (error) { if (!CONFLICTS.includes(error.status) || n === 4) throw error; }
    }
    return viewAttempt(await fsRead(['checkoutAttempts', current.id]));
  } catch (e) {
    await fsCas(['checkoutAttempts', attempt.id], a => a.createLease === lease ? { createLeaseUntil: new Date(0), lastError: e.code || 'upstream_error' } : undefined);
    throw e;
  }
}
/* Contabilidad del cupón: las escrituras se componen en el commit de
   fulfill, de modo que pedido y uso se contabilizan atómicamente. Los
   cupones que no viven en el documento de la tienda (p. ej. los de demo
   en código) se resuelven con findCouponEntry. */
async function couponSettleFor(a) {
  if (a.quote.kind !== 'order' || !a.quote.coupon?.code) return [];
  const store = await storeFor(a.quote.tenantId);
  const entry = findCouponEntry(a.quote.tenantId, store, a.quote.coupon.code) || undefined;
  const settle = await couponSettleWrites({ tenantId: a.quote.tenantId, code: a.quote.coupon.code, attemptId: a.id, userId: a.userId || null, maxUses: entry?.maxUses, entry }, { read: fsRead });
  return settle.writes;
}
export function orderFromAttempt(a, payment) {
  const q = a.quote;
  return { version: 1, tenantId: q.tenantId, userId: a.userId || null, orderId: 'PG-' + a.id.slice(0, 12).toUpperCase(), items: q.items.map(i => ({ ...i, id: i.productId, price: i.unitPriceMinor / 100, unitPrice: i.unitPriceMinor / 100, total: i.lineTotalMinor / 100 })), totalMinor: q.totalMinor, total: q.totalMinor / 100, currency: q.currency, branchId: q.branch?.id || '', branchName: q.branch?.name || '', branchAddress: q.branch?.address || '', ...(q.mode === 'delivery' ? { mode: 'delivery', deliveryAddress: q.fulfillment?.address || '', deliveryFeeMinor: q.deliveryFeeMinor || 0, deliveryFee: (q.deliveryFeeMinor || 0) / 100 } : { mode: 'pickup' }), ...(q.coupon ? { couponCode: q.coupon.code, couponLabel: q.coupon.label, discountMinor: q.discountMinor || 0, discount: (q.discountMinor || 0) / 100 } : {}), customerInfo: a.customer, status: 'pending_review', paymentStatus: payment ? 'paid' : 'pending', paymentMethod: a.provider, paymentReference: payment?.id || null, checkoutAttemptId: a.id, timestamp: new Date(), lastUpdated: new Date(), collectedMinor: payment ? q.totalMinor : 0, refundedMinor: 0 };
}
export async function fulfill(attemptId, payment) {
  for (let retries = 0; retries < 5; retries++) {
    const a = await fsRead(['checkoutAttempts', attemptId]);
    if (!a) throw new AppError('checkout_not_found', 404);
    if (a.status === 'fulfilled') {
      if (payment && a.paymentReference !== payment.id) throw new AppError('duplicate_payment_requires_review', 409);
      return a;
    }
    if (REVOKED.includes(a.status) || REVOKED.includes(a.paymentStatus)) return a;
    if (payment && !['paid', 'partially_refunded'].includes(payment.state)) return a;
    const paymentKey = payment ? hash(`${a.provider}:${a.integrationRef}:${payment.id}`) : null;
    const receipt = paymentKey ? await fsRead(['paymentReceipts', paymentKey]) : null;
    if (receipt && receipt.attemptId !== a.id) throw new AppError('payment_already_claimed', 409);
    const result = { status: 'fulfilled', paymentStatus: payment ? 'paid' : 'pending', updatedAt: new Date(), paymentReference: payment?.id || null };
    const writes = [];
    if (a.quote.kind === 'order') {
      result.orderId = a.id;
      writes.push({ path: ['orders', a.id], data: orderFromAttempt(a, payment), create: true });
    } else if (a.quote.kind === 'plan') {
      if (!payment) throw new AppError('payment_required', 409);
      const code = 'PG-' + crypto.randomBytes(12).toString('hex').toUpperCase(); result.licenseCode = code;
      writes.push({ path: ['licenses', code], create: true, data: { status: 'unused', durationDays: a.quote.planKey === 'anual' ? 365 : 30, plan: a.quote.planKey, createdAt: new Date(), checkoutAttemptId: a.id, paymentReference: payment.id, purchaserId: a.userId, targetUid: a.userId, priceMinor: a.quote.totalMinor, currency: a.quote.currency } });
    } else {
      if (!payment) throw new AppError('payment_required', 409);
      const token = crypto.randomBytes(20).toString('hex'); result.downloadToken = token;
      writes.push({ path: ['codeSales', token], create: true, data: { status: 'active', downloads: 0, maxDownloads: 15, createdAt: new Date(), checkoutAttemptId: a.id, paymentReference: payment.id, purchaserId: a.userId, product: 'source', priceMinor: a.quote.totalMinor, currency: a.quote.currency } });
    }
    writes.push({ path: ['checkoutAttempts', a.id], data: result, updateTime: a._updateTime });
    if (paymentKey && !receipt) writes.push({ path: ['paymentReceipts', paymentKey], data: { attemptId: a.id, provider: a.provider, integrationRef: a.integrationRef, paymentId: payment.id, createdAt: new Date() }, create: true });
    // Pedido y uso del cupón en un solo commit: un cobro exitoso nunca
    // pierde su actualización de contadores.
    writes.push(...await couponSettleFor(a));
    try { await fsCommit(writes); return await fsRead(['checkoutAttempts', a.id]); }
    catch (e) { if (!CONFLICTS.includes(e.status) || retries === 4) throw e; }
  }
}
export async function syncAttempt(attempt, options = {}, deps = {}) {
  if (!attempt.providerId || ['cash', 'paypalme', 'stripe_link', 'mercadopago_link'].includes(attempt.provider)) return attempt;
  let payment;
  try {
    const config = await (deps.credentials || credentials)(attempt.quote.tenantId, attempt.provider, attempt.integrationRef);
    payment = await (deps.retrievePayment || retrievePayment)(attempt, config, options);
  } catch (error) {
    // A browser can recover an already durable purchase during provider outages.
    // Webhook delivery must still retry; it must never mark a failed fetch processed.
    if (options.allowCached && [429, 502, 503, 504].includes(error.status)) {
      const current = await fsRead(['checkoutAttempts', attempt.id]);
      if (current && (current.status === 'fulfilled' || REVOKED.includes(current.status))) return current;
    }
    throw error;
  }
  if (!payment) return attempt;
  if (options.disputed) payment.state = 'disputed';
  if (['paid', 'partially_refunded'].includes(payment.state)) attempt = await fulfill(attempt.id, payment);
  if (['refunded', 'disputed', 'partially_refunded'].includes(payment.state)) return applyReversal(attempt.id, payment);
  if (attempt.status !== 'fulfilled') await fsCas(['checkoutAttempts', attempt.id], a => a.status === 'fulfilled' || REVOKED.includes(a.status) || REVOKED.includes(a.paymentStatus) ? undefined : { status: payment.state === 'failed' ? 'failed' : 'processing', paymentStatus: payment.state, updatedAt: new Date() });
  // Un pago fallido no consume el descuento: la reserva del cupón se
  // libera (idempotente; el barrido de vencimiento es el respaldo).
  if (payment.state === 'failed' && attempt.quote.kind === 'order' && attempt.quote.coupon?.code) {
    await releaseCouponHold({ tenantId: attempt.quote.tenantId, code: attempt.quote.coupon.code, attemptId: attempt.id }).catch(() => {});
  }
  return fsRead(['checkoutAttempts', attempt.id]);
}
function reversalState(a, payment) {
  const total = a.quote.totalMinor;
  const known = Number.isSafeInteger(payment.refundedMinor) && payment.refundedMinor >= 0;
  const prior = Number.isSafeInteger(a.refundedMinor) ? a.refundedMinor : null;
  const full = a.status === 'refunded' || a.paymentStatus === 'refunded' || payment.state === 'refunded' || known && payment.refundedMinor === total;
  const state = full ? 'refunded' : a.status === 'disputed' || a.paymentStatus === 'disputed' || payment.state === 'disputed' ? 'disputed' : 'partially_refunded';
  return { status: state === 'partially_refunded' ? 'fulfilled' : state, paymentStatus: state, refundedMinor: full ? total : known ? Math.max(prior || 0, payment.refundedMinor) : prior, reconciliationRequired: a.entitlementReconciliationRequired === true || !full && (payment.reconciliationRequired === true || !known || a.reconciliationRequired === true && payment.refundedMinor < (prior || 0)), updatedAt: new Date() };
}
function entitlementInterval(license, store) {
  let start = toMillis(license.entitlementStart), end = toMillis(license.entitlementEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  for (const adjustment of (store.entitlementAdjustments || []).slice(license.entitlementRevision || 0)) {
    const from = toMillis(adjustment.start), to = toMillis(adjustment.end);
    const compress = value => value <= from ? value : value >= to ? value - (to - from) : from;
    start = compress(start); end = compress(end);
  }
  return { start, end };
}
export async function applyReversal(id, payment) {
  for (let n = 0; n < 5; n++) {
    const a = await fsRead(['checkoutAttempts', id]), writes = [];
    if (!a) throw new AppError('checkout_not_found', 404);
    if (a.paymentReference && a.paymentReference !== payment.id) throw new AppError('duplicate_payment_requires_review', 409);
    const data = { ...reversalState(a, payment), reversalVersion: 1 }, revoked = REVOKED.includes(data.status);
    if (a.reversalVersion === 1 && ['status', 'paymentStatus', 'refundedMinor', 'reconciliationRequired'].every(field => a[field] === data[field])) return a;
    const paymentKey = hash(`${a.provider}:${a.integrationRef}:${payment.id}`), receipt = await fsRead(['paymentReceipts', paymentKey]);
    if (receipt && receipt.attemptId !== id) throw new AppError('payment_already_claimed', 409);
    data.paymentReference = payment.id;
    if (!receipt) writes.push({ path: ['paymentReceipts', paymentKey], create: true, data: { attemptId: id, provider: a.provider, integrationRef: a.integrationRef, paymentId: payment.id, createdAt: new Date() } });
    writes.push({ path: ['checkoutAttempts', id], data, updateTime: a._updateTime });
    if (a.orderId) writes.push({ path: ['orders', a.orderId], data: { paymentStatus: data.paymentStatus, refundedMinor: data.refundedMinor, reconciliationRequired: data.reconciliationRequired, lastUpdated: new Date() } });
    // A later partial refund must never reactivate a previously revoked sale.
    if (a.downloadToken && revoked) writes.push({ path: ['codeSales', a.downloadToken], data: { status: 'revoked', updatedAt: new Date() } });
    if (a.licenseCode && revoked) {
      const license = await fsRead(['licenses', a.licenseCode]);
      if (license && license.status !== 'revoked') {
        writes.push({ path: ['licenses', a.licenseCode], data: { status: 'revoked', revokedAt: new Date() }, updateTime: license._updateTime });
        if (license.usedBy) {
          const store = await fsRead(['stores', license.usedBy]);
          const interval = store && entitlementInterval(license, store);
          if (interval) {
            const now = Date.now(), start = Math.max(now, interval.start), remaining = Math.max(0, interval.end - start);
            if (remaining) writes.push({ path: ['stores', license.usedBy], data: { activeUntil: new Date(Math.max(now, toMillis(store.activeUntil) - remaining)), entitlementAdjustments: [...(store.entitlementAdjustments || []), { start: new Date(start), end: new Date(interval.end) }], updatedAt: new Date() }, updateTime: store._updateTime });
          } else { data.reconciliationRequired = true; data.entitlementReconciliationRequired = true; }
        }
      }
    }
    try { await fsCommit(writes); return fsRead(['checkoutAttempts', id]); } catch (e) { if (!CONFLICTS.includes(e.status) || n === 4) throw e; }
  }
}
export async function redeemLicense(req, code) {
  const user = await requireUser(req, true);
  if (typeof code !== 'string' || !/^PG-[A-Z0-9-]{8,50}$/.test(code)) throw new AppError('invalid_license');
  for (let n = 0; n < 5; n++) {
    const license = await fsRead(['licenses', code]), store = await fsRead(['stores', user.uid]);
    if (!license || !store) throw new AppError('license_or_store_not_found', 404);
    if (license.targetUid && license.targetUid !== user.uid || license.storeId && license.storeId !== user.uid) throw new AppError('license_owned_by_another_account', 403);
    if (license.status === 'active' && license.usedBy === user.uid) return { activeUntil: store.activeUntil, code };
    if (license.status !== 'unused' || ![30, 365].includes(license.durationDays)) throw new AppError('license_unavailable', 409);
    const start = Math.max(Date.now(), toMillis(store.activeUntil) || 0), end = start + license.durationDays * DAY;
    try {
      await fsCommit([{ path: ['licenses', code], updateTime: license._updateTime, data: { status: 'active', usedBy: user.uid, usedAt: new Date(), entitlementStart: new Date(start), entitlementEnd: new Date(end), entitlementRevision: (store.entitlementAdjustments || []).length } }, { path: ['stores', user.uid], updateTime: store._updateTime, data: { plan: 'pro', activeUntil: new Date(end), updatedAt: new Date() } }]);
      return { activeUntil: new Date(end).toISOString(), code };
    } catch (e) { if (!CONFLICTS.includes(e.status) || n === 4) throw e; }
  }
}
export async function confirmManual(req, orderId) {
  let order = await fsRead(['orders', String(orderId || '')]);
  if (!order) throw new AppError('order_not_found', 404);
  const user = await requireOwner(req, order.tenantId);
  if (!['cash', 'paypalme', 'stripe_link', 'mercadopago_link'].includes(order.paymentMethod)) throw new AppError('not_manual_payment', 409);
  for (let n = 0; n < 5; n++) {
    if (order.paymentStatus === 'paid') return { orderId, paymentStatus: 'paid' };
    if (REVOKED.includes(order.paymentStatus)) throw new AppError('payment_requires_review', 409);
    if (!Number.isSafeInteger(order.totalMinor) || order.totalMinor <= 0 || !['MXN', 'USD', 'BRL'].includes(order.currency)) throw new AppError('order_amount_backfill_required', 409);
    try {
      await fsCommit([{ path: ['orders', orderId], updateTime: order._updateTime, data: { paymentStatus: 'paid', collectedMinor: order.totalMinor, lastUpdated: new Date() } }, { path: ['paymentAudit', hash(orderId + ':collected')], create: true, data: { orderId, tenantId: order.tenantId, actor: user.uid, action: 'manual_collection', amountMinor: order.totalMinor, currency: order.currency, createdAt: new Date() } }]);
      return { orderId, paymentStatus: 'paid' };
    } catch (e) { if (!CONFLICTS.includes(e.status) || n === 4) throw e; order = await fsRead(['orders', orderId]); }
  }
}
export async function convertChat(req, body) {
  const chat = await fsRead(['aiChats', String(body.sessionId || '')]);
  if (!chat) throw new AppError('chat_not_found', 404);
  const user = await requireOwner(req, chat.tenantId);
  if (chat.orderId) return { orderId: chat.orderId };
  const request = chat.orderRequestId ? await fsRead(['orderRequests', chat.orderRequestId]) : null;
  if (request?.orderId) return { orderId: request.orderId };
  const cart = request?.cart || chat.cart;
  const quote = await buildQuote({ tenantId: chat.tenantId, items: cart, branchId: body.branchId });
  const id = hash('chat:' + (chat.orderRequestId || chat.id));
  // El pedido convertido conserva el canal de origen de la conversación
  // (histórico: los registros con source 'chat' previos siguen renderizando).
  const source = chat.channel === 'telegram' || chat.source === 'telegram' ? 'telegram' : 'ai-chat';
  const a = { id, quote, userId: null, provider: 'cash', customer: { name: String(request?.customerName || chat.customerName || ''), phone: String(request?.customerPhone || chat.customerPhone || ''), email: '' } };
  const writes = [{ path: ['orders', id], create: true, data: { ...orderFromAttempt(a, null), source, convertedBy: user.uid } }, { path: ['aiChats', chat.id], updateTime: chat._updateTime, data: { stage: 'converted', orderId: id, updatedAt: new Date() } }];
  if (request) writes.push({ path: ['orderRequests', request.id], updateTime: request._updateTime, data: { state: 'converted', orderId: id, convertedAt: new Date() } });
  try { await fsCommit(writes); } catch (e) { if (!CONFLICTS.includes(e.status) || !(await fsRead(['orders', id]))) throw e; }
  return { orderId: id, paymentStatus: 'pending' };
}

/* ============================================================
   Operaciones del panel: estado de pedidos, cupones y promos.
   Mutaciones autoritativas autenticadas — el panel ya no escribe
   pedidos ni promos directamente; las reglas lo refuerzan.
   ============================================================ */
export async function updateOrderStatus(req, body) {
  // Autenticar antes de leer: un llamante sin sesión no debe distinguir
  // "pedido inexistente" de "sin permiso" (enumeración de IDs).
  const orderId = String(body.orderId || '');
  const user = await requireUser(req, true);
  let order = await fsRead(['orders', orderId]);
  if (!order) throw new AppError('order_not_found', 404);
  if (!isGod(user) && user.uid !== order.tenantId && !(user.email === 'employee@pizzago.com' && order.tenantId === 'demo')) throw new AppError('forbidden', 403);
  const status = String(body.status || '');
  for (let n = 0; n < 5; n++) {
    if (n) order = await fsRead(['orders', orderId]);
    if (!order) throw new AppError('order_not_found', 404);
    // Conflicto explícito: otro operador cambió el pedido desde que el
    // panel lo leyó. El borrador del operador se conserva en el cliente.
    if (body.from && order.status !== body.from) throw new AppError('order_changed_remotely', 409);
    const problem = orderTransitionProblem(order.status, status);
    if (problem) throw new AppError(problem, 409);
    const audit = await fsRead(['orderAudit', orderId]);
    const events = [...(Array.isArray(audit?.events) ? audit.events : []),
      { at: new Date(), actor: user.uid, actorEmail: user.email, tenantId: order.tenantId, from: order.status, to: status }].slice(-50);
    const writes = [
      { path: ['orders', orderId], updateTime: order._updateTime, data: { status, lastUpdated: new Date() } },
      { path: ['orderAudit', orderId], data: { tenantId: order.tenantId, orderId, events }, ...(audit ? { updateTime: audit._updateTime } : { create: true }) }
    ];
    try { await fsCommit(writes); return { orderId, status, previousStatus: events.at(-2)?.to || null }; }
    catch (e) { if (!CONFLICTS.includes(e.status) || n === 4) throw e; }
  }
  throw new AppError('order_busy', 503);
}

/* Bitácora de un pedido para el panel: la colección orderAudit es privada
   (solo svc), así que la lectura también pasa por el endpoint autenticado.
   Mismo contrato de roles que updateOrderStatus. */
export async function orderAuditTrail(req, body) {
  const orderId = String(body.orderId || '');
  const user = await requireUser(req, true);
  const order = await fsRead(['orders', orderId]);
  if (!order) throw new AppError('order_not_found', 404);
  if (!isGod(user) && user.uid !== order.tenantId && !(user.email === 'employee@pizzago.com' && order.tenantId === 'demo')) throw new AppError('forbidden', 403);
  const audit = await fsRead(['orderAudit', orderId]);
  return { orderId, events: Array.isArray(audit?.events) ? audit.events.slice(-50) : [] };
}

/* Resumen de uso de cupones para el dueño: definiciones públicas +
   contadores privados. Nunca expone identidades de clientes. */
export async function couponSummary(req, body) {
  const tenantId = String(body.tenantId || '');
  const user = await requireUser(req, true);
  if (!isGod(user) && user.uid !== tenantId && !(tenantId === 'demo' && user.email === 'employee@pizzago.com')) throw new AppError('forbidden', 403);
  const store = await storeFor(tenantId);
  const promos = Array.isArray(store?.promos) ? store.promos : [];
  return { promos, usage: await couponUsageSummary(tenantId, promos) };
}

/* Validación de entrada de cupón del lado servidor (definiciones). */
function cleanCouponEntry(entry) {
  if (!entry || typeof entry !== 'object' || entry.type !== 'coupon') throw new AppError('invalid_coupon');
  const code = String(entry.code || '').trim().toUpperCase();
  const kind = entry.kind === 'percent' || entry.kind === 'fixed' ? entry.kind : null;
  if (!kind || globalThis.PizzaGoCore.couponProblem({ ...entry, uses: null, redeemedBy: null })) throw new AppError('invalid_coupon');
  const next = { type: 'coupon', code, kind, value: Number(entry.value) };
  if (!Number.isFinite(next.value)) throw new AppError('invalid_coupon');
  next.minSubtotal = entry.minSubtotal == null || entry.minSubtotal === '' ? 0 : Number(entry.minSubtotal);
  next.label = String(entry.label || '').slice(0, 80);
  next.active = entry.active !== false;
  if (entry.expiresAt) next.expiresAt = String(entry.expiresAt);
  if (entry.maxUses != null && entry.maxUses !== '') {
    if (!Number.isSafeInteger(entry.maxUses) || entry.maxUses < 1) throw new AppError('invalid_coupon');
    next.maxUses = entry.maxUses;
  }
  if (entry.oncePerUser === true) next.oncePerUser = true;
  if (globalThis.PizzaGoCore.couponProblem(next)) throw new AppError('invalid_coupon');
  return next;
}

function couponIndex(promos, code) {
  const target = String(code || '').trim().toUpperCase();
  return (Array.isArray(promos) ? promos : []).findIndex(p => p && typeof p === 'object' && p.type === 'coupon' && String(p.code || '').trim().toUpperCase() === target);
}

/* Escrituras de promos seguras ante edición concurrente: read-modify-write
   con CAS en el documento de la tienda (servidor), reutilizando la
   validación compartida. Ops: save-coupon, toggle-coupon, delete-coupon,
   set-cards (tarjetas del copiloto conservando cupones). */
export async function writePromos(req, body) {
  const tenantId = String(body.tenantId || '');
  if (!/^[\w-]{1,128}$/.test(tenantId)) throw new AppError('invalid_tenant');
  const user = await requireUser(req, true);
  if (!isGod(user) && user.uid !== tenantId) throw new AppError('forbidden', 403);
  const path = tenantId === 'demo' ? ['settings', 'store'] : ['stores', tenantId];
  const store = await fsRead(path);
  if (!store) throw new AppError('store_not_found', 404);
  const op = String(body.op || '');
  const updated = await fsCas(path, doc => {
    const promos = Array.isArray(doc?.promos) ? doc.promos.slice() : [];
    if (op === 'save-coupon') {
      const entry = cleanCouponEntry(body.entry);
      const index = couponIndex(promos, entry.code);
      const previous = index >= 0 ? promos[index] : null;
      promos[index >= 0 ? index : promos.length] = { ...(previous && typeof previous === 'object' ? previous : {}), ...entry };
      // Los campos de uso nunca vuelven a la definición pública.
      delete promos[index >= 0 ? index : promos.length - 1].uses;
      delete promos[index >= 0 ? index : promos.length - 1].redeemedBy;
      if (index < 0 && promos.filter(p => p && p.type === 'coupon').length > 40) throw new AppError('too_many_coupons', 409);
    } else if (op === 'toggle-coupon') {
      const index = couponIndex(promos, body.code);
      if (index < 0) throw new AppError('coupon_not_found', 404);
      promos[index] = { ...promos[index], active: body.active === true };
    } else if (op === 'delete-coupon') {
      const index = couponIndex(promos, body.code);
      if (index < 0) throw new AppError('coupon_not_found', 404);
      promos.splice(index, 1);
    } else if (op === 'set-cards') {
      if (!Array.isArray(body.cards) || body.cards.length > 20) throw new AppError('invalid_promos');
      const plain = v => String(v ?? '').replace(/[<>]/g, '').slice(0, 90);
      const str = (value, max) => typeof value === 'string' && value.length ? value.slice(0, max) : null;
      const cards = body.cards.map((c, i) => ({
        id: 'ai' + i, title: plain(c.title), titleEn: plain(c.titleEn || c.title), titlePt: plain(c.titlePt),
        sub: plain(c.sub), subEn: plain(c.subEn || c.sub), subPt: plain(c.subPt),
        icon: ['tag', 'flame', 'sparkle', 'bolt'].includes(c.icon) ? c.icon : 'tag',
        ...(str(c.target, 40) ? { target: str(c.target, 40) } : {}),
        ...(str(c.grad, 60) ? { grad: str(c.grad, 60) } : {})
      }));
      // Las tarjetas conviven con cupones: se reemplazan solo las tarjetas.
      promos.splice(0, promos.length, ...cards, ...promos.filter(p => p && typeof p === 'object' && p.type === 'coupon'));
    } else throw new AppError('invalid_action');
    return { promos, updatedAt: new Date() };
  });
  return { promos: Array.isArray(updated?.promos) ? updated.promos : [] };
}
