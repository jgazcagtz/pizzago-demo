import Stripe from 'stripe';
import crypto from 'node:crypto';
import { AppError, jsonFetch } from './errors.js';
import { fsRead, fsCommit, fsCas } from './firestore.js';
import { seal, unseal } from './secrets.js';
import { hash } from './auth.js';
import { requestTimeout } from './deadline.js';

export const PROVIDERS = ['paypal', 'stripe', 'mercadopago'];
export function stripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) throw new AppError('stripe_not_configured', 503);
  return new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-08-26.dahlia', timeout: requestTimeout(15000), maxNetworkRetries: 0 });
}
function decrypted(doc) {
  try { return { ...doc, ...unseal(doc.secret) }; }
  catch (e) { if (e.code === 'integration_encryption_unconfigured') throw e; throw new AppError('integration_reconnect_required', 409); }
}
export async function credentials(tenantId, provider, integrationRef) {
  if (integrationRef) {
    const doc = await fsRead(['paymentIntegrations', integrationRef]);
    if (!doc || doc.provider !== provider || doc.tenantId !== tenantId) throw new AppError('integration_unavailable', 503);
    const config = decrypted(doc);
    return provider === 'mercadopago' ? refreshMercadoToken(config) : config;
  }
  const doc = await fsRead(['integrationSecrets', `${tenantId}_${provider}`]);
  if (doc?.connected === false) return null;
  if (doc && doc.connected !== false) { const config = decrypted(doc); return provider === 'mercadopago' ? refreshMercadoToken(config) : config; }
  if (tenantId !== 'platform') return null;
  if (provider === 'paypal' && process.env.PAYPAL_CLIENT_SECRET && process.env.PAYPAL_CLIENT_ID) return { clientId: process.env.PAYPAL_CLIENT_ID, clientSecret: process.env.PAYPAL_CLIENT_SECRET, webhookId: process.env.PAYPAL_WEBHOOK_ID, environment: process.env.PAYPAL_ENV === 'sandbox' ? 'sandbox' : 'live', merchantId: process.env.PAYPAL_MERCHANT_ID, sandboxVerified: process.env.PAYPAL_SANDBOX_VERIFIED === 'true', connected: true };
  if (provider === 'stripe' && process.env.STRIPE_SECRET_KEY) return { accountId: process.env.STRIPE_ACCOUNT_ID, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET, environment: process.env.STRIPE_ENV === 'live' ? 'live' : 'sandbox', sandboxVerified: process.env.STRIPE_SANDBOX_VERIFIED === 'true', connected: true };
  if (provider === 'mercadopago' && process.env.MERCADOPAGO_ACCESS_TOKEN) return { accessToken: process.env.MERCADOPAGO_ACCESS_TOKEN, merchantId: process.env.MERCADOPAGO_MERCHANT_ID, siteId: process.env.MERCADOPAGO_SITE_ID, webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET, environment: process.env.MERCADOPAGO_ENV === 'live' ? 'live' : 'sandbox', sandboxVerified: process.env.MERCADOPAGO_SANDBOX_VERIFIED === 'true', connected: true };
  return null;
}
export async function saveIntegration(tenantId, provider, values) {
  const ref = hash(`${tenantId}:${provider}:${values.accountId || values.merchantId || values.clientId}:${values.environment}`);
  const { secret: ignored, ...safeValues } = values;
  const data = { tenantId, provider, integrationRef: ref, connected: true, environment: values.environment, secret: seal(safeValues), updatedAt: new Date() };
  await fsCas(['paymentIntegrations', ref], () => data);
  await fsCas(['integrationSecrets', `${tenantId}_${provider}`], () => data);
  return { ...data, ...safeValues };
}
export async function paypalCall(config, path, method = 'GET', data, idempotencyKey) {
  const base = config.environment === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const token = await jsonFetch(base + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  return jsonFetch(base + path, { method, headers: { Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'PayPal-Request-Id': idempotencyKey } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }, 18000);
}
export async function mpCall(config, path, method = 'GET', data, idempotencyKey) {
  const usable = await refreshMercadoToken(config);
  return jsonFetch('https://api.mercadopago.com' + path, { method, headers: { Authorization: 'Bearer ' + usable.accessToken, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
}
export function validateMercadoSeller(config, user, currency = 'MXN') {
  if (!user?.id || String(user.id) !== String(config.merchantId) || user.site_id !== 'MLM' || currency !== 'MXN') throw new AppError('mercadopago_seller_mismatch', 409);
  return user;
}
export const mercadoOrderLookupPath = id => ['integrationLookup', 'mp_order_' + hash(id)];
export function mercadoEnvironment(resource, seller) {
  if (typeof resource?.live_mode === 'boolean') return resource.live_mode ? 'live' : 'sandbox';
  if (!Array.isArray(seller?.tags)) throw new AppError('mercadopago_environment_unverified', 409);
  return seller.tags.includes('test_user') ? 'sandbox' : 'live';
}
export async function refreshMercadoToken(config, deps = {}) {
  if (!config?.expiresAt) return config;
  const now = deps.now ?? Date.now();
  if (Date.parse(config.expiresAt) > now + 60000) return config;
  const read = deps.read || fsRead, commit = deps.commit || fsCommit, request = deps.request || jsonFetch;
  if (!config.integrationRef || !config.tenantId || !config.refreshToken || !process.env.MERCADOPAGO_CLIENT_ID || !process.env.MERCADOPAGO_CLIENT_SECRET) throw new AppError('mercadopago_reconnect_required', 409);
  const path = ['paymentIntegrations', config.integrationRef], owner = crypto.randomUUID();
  let current;
  for (let attempt = 0; attempt < 4; attempt++) {
    current = await read(path);
    if (!current) throw new AppError('integration_unavailable', 503);
    const latest = decrypted(current);
    if (Date.parse(latest.expiresAt) > now + 60000) return latest;
    if (new Date(current.refreshLeaseUntil).getTime() > now) throw new AppError('provider_refresh_in_progress', 503);
    try { await commit([{ path, updateTime: current._updateTime, data: { refreshLease: owner, refreshLeaseUntil: new Date(now + 60000) } }]); config = latest; break; }
    catch (e) { if (![409, 412].includes(e.status) || attempt === 3) throw e; }
  }
  try {
    const renewed = await request('https://api.mercadopago.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: process.env.MERCADOPAGO_CLIENT_ID, client_secret: process.env.MERCADOPAGO_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: config.refreshToken }) });
    if (!renewed.access_token || !renewed.refresh_token || !Number.isFinite(Number(renewed.expires_in)) || Number(renewed.expires_in) <= 60 || String(renewed.user_id) !== String(config.merchantId) || renewed.live_mode !== (config.environment === 'live')) throw new AppError('mercadopago_token_mismatch', 409);
    const seller = await request('https://api.mercadopago.com/users/me', { headers: { Authorization: 'Bearer ' + renewed.access_token } });
    validateMercadoSeller(config, seller);
    const refreshed = { ...config, accessToken: renewed.access_token, refreshToken: renewed.refresh_token, expiresAt: new Date(now + Number(renewed.expires_in) * 1000).toISOString(), siteId: seller.site_id };
    const { secret: previousEnvelope, id: documentId, refreshLease: previousLease, refreshLeaseUntil: previousLeaseUntil, ...secretValues } = refreshed;
    const secret = seal(secretValues);
    // If a document version changes, retry persistence of the already obtained
    // tokens. Never rotate the same refresh token a second time in that retry.
    for (let n = 0; n < 5; n++) {
      const historical = await read(path), activePath = ['integrationSecrets', config.tenantId + '_mercadopago'], active = await read(activePath);
      if (historical?.refreshLease !== owner) throw new AppError('provider_refresh_conflict', 503);
      const writes = [{ path, updateTime: historical._updateTime, data: { secret, refreshLeaseUntil: new Date(0), updatedAt: new Date() } }];
      if (active?.integrationRef === config.integrationRef) writes.push({ path: activePath, updateTime: active._updateTime, data: { secret, updatedAt: new Date() } });
      try { await commit(writes); return refreshed; } catch (e) { if (![409, 412].includes(e.status) || n === 4) throw e; }
    }
  } catch (e) {
    const latest = await read(path).catch(() => null);
    if (latest?.refreshLease === owner) await commit([{ path, updateTime: latest._updateTime, data: { refreshLeaseUntil: new Date(0) } }]).catch(() => {});
    if (e.code === 'upstream_error' && [400, 401, 403].includes(e.detail?.status)) throw new AppError('mercadopago_reconnect_required', 409);
    throw e;
  }
}
export async function readiness(tenantId, currency = 'USD', store, deps = {}) {
  const list = [];
  for (const id of PROVIDERS) {
    let c, credentialProblem;
    try { c = await (deps.credentials || credentials)(tenantId, id); }
    catch (e) {
      if (!['integration_reconnect_required', 'integration_unavailable', 'integration_encryption_unconfigured', 'mercadopago_reconnect_required', 'mercadopago_token_mismatch', 'mercadopago_seller_mismatch', 'provider_refresh_in_progress'].includes(e.code)) throw e;
      credentialProblem = 'Reconnect this provider in Settings; its credentials are unavailable.';
    }
    const sandboxAllowed = c?.environment === 'sandbox' && process.env.PAYMENTS_ALLOW_SANDBOX === 'true' && process.env.NODE_ENV !== 'production';
    let reason = credentialProblem || (!c ? 'Connect this provider in Settings.' : !process.env.INTEGRATION_ENCRYPTION_KEY ? 'Server encryption key is required.' : c.environment === 'sandbox' && !sandboxAllowed ? 'Sandbox checkout is restricted to an explicitly enabled test environment.' : !['sandbox', 'live'].includes(c.environment) ? 'Configure the payment environment.' : !c.sandboxVerified && !sandboxAllowed ? 'Sandbox verification is required before live activation.' : null);
    if (c && !reason) {
      if (id === 'paypal' && (!c.merchantId || !c.webhookId)) reason = 'Verified merchant identity and webhook are required.';
      if (id === 'stripe' && (!c.accountId || !c.webhookSecret)) reason = 'Verified Stripe account and webhook are required.';
      if (id === 'mercadopago' && (!c.merchantId || !c.webhookSecret)) reason = 'Verified seller and webhook are required.';
      if (id === 'mercadopago' && (currency !== 'MXN' || c.siteId !== 'MLM')) reason = 'A verified Mexico seller and an MXN price are required.';
    }
    list.push({ id, label: { paypal: 'PayPal', stripe: 'Stripe', mercadopago: 'Mercado Pago' }[id], connected: !!c, ready: !reason, reason });
  }
  if (tenantId !== 'platform') {
    list.push({ id: 'cash', label: 'Cash · pending collection', ready: store?.cashEnabled !== false, reason: store?.cashEnabled === false ? 'Cash is disabled.' : null });
    for (const [id, enabled, field, hosts] of [ ['paypalme', 'paypalMeEnabled', 'paypalMeLink', ['paypal.me', 'www.paypal.com']], ['stripe_link', 'stripeEnabled', 'stripeLink', ['buy.stripe.com']], ['mercadopago_link', 'mercadoPagoEnabled', 'mercadoPagoLink', ['mpago.la', 'link.mercadopago.com.mx']] ]) {
      const link = store?.[field]; let ready = false;
      try { const url = new URL(link); ready = store?.[enabled] === true && url.protocol === 'https:' && hosts.includes(url.hostname); } catch { /* absent link */ }
      list.push({ id, label: `${id} · manual confirmation`, ready, reason: ready ? 'Collection must be confirmed by the restaurant.' : 'Configure a valid manual payment link.', ...(ready ? { link } : {}) });
    }
  }
  return list;
}
export async function createProviderCheckout(attempt, config, urls, deps = {}) {
  const { id, provider, quote } = attempt;
  const paypal = deps.paypalCall || paypalCall, mp = deps.mpCall || mpCall;
  if (provider === 'paypal') {
    const p = await paypal(config, '/v2/checkout/orders', 'POST', { intent: 'CAPTURE', purchase_units: [{ reference_id: id, custom_id: id, invoice_id: id, amount: { currency_code: quote.currency, value: (quote.totalMinor / 100).toFixed(2) }, payee: { merchant_id: config.merchantId } }], payment_source: { paypal: { experience_context: { return_url: urls.success, cancel_url: urls.cancel, user_action: 'PAY_NOW' } } } }, id);
    if (!p.id) throw new AppError('invalid_provider_response', 502);
    return { providerId: p.id, paypalOrderId: p.id, redirectUrl: p.links?.find(l => ['approve', 'payer-action'].includes(l.rel))?.href || null };
  }
  if (provider === 'stripe') {
    const stripe = (deps.stripeClient || stripeClient)();
    const account = await stripe.v2.core.accounts.retrieve(config.accountId, { include: ['configuration.merchant'] }, { timeout: requestTimeout(15000), maxNetworkRetries: 0 });
    if (account.id !== config.accountId || account.livemode !== (config.environment === 'live')) throw new AppError('payment_environment_mismatch', 409);
    if (account.configuration?.merchant?.capabilities?.card_payments?.status !== 'active') throw new AppError('merchant_not_ready', 409);
    const p = await stripe.checkout.sessions.create({ mode: 'payment', integration_identifier: 'pizzago_abcdefgh', client_reference_id: id, metadata: { attemptId: id }, payment_intent_data: { metadata: { attemptId: id } }, line_items: quote.items.map(i => ({ quantity: i.quantity, price_data: { currency: quote.currency.toLowerCase(), unit_amount: i.unitPriceMinor, product_data: { name: i.name.slice(0, 120) } } })), success_url: urls.success, cancel_url: urls.cancel }, { idempotencyKey: id, timeout: requestTimeout(15000), maxNetworkRetries: 0, ...(quote.tenantId !== 'platform' ? { stripeAccount: config.accountId } : {}) });
    if (p.livemode !== (config.environment === 'live')) throw new AppError('payment_environment_mismatch', 409);
    return { providerId: p.id, redirectUrl: p.url };
  }
  if (provider !== 'mercadopago') throw new AppError('invalid_provider');
  const seller = validateMercadoSeller(config, await mp(config, '/users/me'), quote.currency);
  if (mercadoEnvironment(null, seller) !== config.environment) throw new AppError('payment_environment_mismatch', 409);
  const p = await mp(config, '/v1/orders', 'POST', { type: 'online', processing_mode: 'manual', capture_mode: 'automatic_async', total_amount: (quote.totalMinor / 100).toFixed(2), external_reference: id, items: quote.items.map(i => ({ title: i.name, quantity: i.quantity, unit_price: (i.unitPriceMinor / 100).toFixed(2) })), config: { online: { success_url: urls.success, failure_url: urls.cancel, pending_url: urls.success, auto_return: 'approved' } } }, id);
  if (!/^ORD[A-Z0-9]{8,80}$/.test(p.id || '') || String(p.user_id) !== String(config.merchantId) || p.currency !== quote.currency || p.external_reference !== id || decimalMinor(p.total_amount) !== quote.totalMinor || mercadoEnvironment(p, seller) !== config.environment) throw new AppError('invalid_provider_response', 502);
  let redirect; try { redirect = new URL(p.checkout_url); } catch { throw new AppError('invalid_provider_response', 502); }
  if (redirect.protocol !== 'https:' || !['www.mercadopago.com.mx', 'mercadopago.com.mx'].includes(redirect.hostname)) throw new AppError('invalid_provider_response', 502);
  return { providerId: p.id, providerApi: 'orders', checkoutUrl: p.checkout_url, redirectUrl: p.checkout_url };
}
function decimalMinor(value) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(String(value))) throw new AppError('payment_verification_mismatch', 409);
  const [whole, fraction = ''] = String(value).split('.'), minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw new AppError('payment_verification_mismatch', 409);
  return minor;
}
export function normalizeMercadoOrder(attempt, config, order, seller) {
  const mismatch = () => { throw new AppError('payment_verification_mismatch', 409); };
  if (order.id !== attempt.providerId || order.type !== 'online' || order.processing_mode !== 'manual') mismatch();
  const amountMinor = decimalMinor(order.total_amount), environment = mercadoEnvironment(order, seller);
  const payments = order.transactions?.payments || [], ids = new Set(), captured = [];
  if (!Array.isArray(payments)) mismatch();
  for (const payment of payments) {
    if (!payment?.id || ids.has(payment.id)) mismatch();
    ids.add(payment.id);
    if (['processed', 'refunded', 'charged_back', 'partially_refunded'].includes(payment.status)) captured.push(payment);
  }
  const disputed = order.status === 'charged_back' || order.status_detail === 'charged_back' || captured.some(p => p.status === 'charged_back') || (order.transactions?.chargebacks || []).some(c => ['in_process', 'settled', 'pending'].includes(c.status));
  const fullRefund = order.status === 'refunded' || order.status_detail === 'refunded';
  let state = disputed ? 'disputed' : fullRefund ? 'refunded' : order.status_detail === 'partially_refunded' ? 'partially_refunded' : order.status === 'processed' && order.status_detail === 'accredited' ? 'paid' : ['failed', 'canceled'].includes(order.status) ? 'failed' : 'pending';
  const refunds = order.transactions?.refunds || [], seenRefunds = new Set(); let refundedMinor = 0;
  if (!Array.isArray(refunds)) mismatch();
  for (const refund of refunds) {
    if (refund.status !== 'processed') continue;
    if (!refund.id || seenRefunds.has(refund.id) || !ids.has(refund.transaction_id)) mismatch();
    seenRefunds.add(refund.id); refundedMinor += decimalMinor(refund.amount);
  }
  if (refundedMinor > amountMinor) mismatch();
  let reconciliationRequired = false;
  if (fullRefund) refundedMinor = amountMinor;
  else if (state === 'partially_refunded' && !seenRefunds.size) { refundedMinor = null; reconciliationRequired = true; }
  else if (!disputed && refundedMinor) state = refundedMinor === amountMinor ? 'refunded' : 'partially_refunded';
  // A processed order alone is insufficient: authoritative transaction amounts
  // and total_paid_amount must both show the entire immutable quote was captured.
  if (['paid', 'partially_refunded'].includes(state)) {
    const capturedMinor = captured.reduce((sum, p) => sum + decimalMinor(p.paid_amount), 0);
    if (!captured.length || capturedMinor !== amountMinor || decimalMinor(order.total_paid_amount) !== amountMinor || captured.some(p => decimalMinor(p.amount) < decimalMinor(p.paid_amount))) mismatch();
  }
  return validatePayment(attempt, config, { id: order.id, transactionIds: captured.map(p => p.id), reference: order.external_reference, merchant: String(order.user_id), environment, currency: order.currency, amountMinor, state, refundedMinor, reconciliationRequired });
}
export function validatePayment(attempt, config, payment) {
  const merchant = config.accountId || config.merchantId;
  if (!merchant || !['live', 'sandbox'].includes(config.environment) || payment.reference !== attempt.id || payment.merchant !== String(merchant) || payment.environment !== config.environment || payment.currency !== attempt.quote.currency || !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor < 1 || payment.amountMinor !== attempt.quote.totalMinor || !payment.id || payment.refundedMinor != null && (!Number.isSafeInteger(payment.refundedMinor) || payment.refundedMinor < 0 || payment.refundedMinor > payment.amountMinor)) throw new AppError('payment_verification_mismatch', 409);
  return payment;
}
async function paypalRefundTotal(config, unit, captured, refundId, call) {
  const fullAmount = Math.round(Number(captured.amount?.value) * 100), currency = captured.amount?.currency_code;
  if (captured.status === 'REFUNDED') return { refundedMinor: fullAmount, reconciliationRequired: false };
  if (!['PARTIALLY_REFUNDED', 'REVERSED'].includes(captured.status)) return { refundedMinor: 0, reconciliationRequired: false };
  const ids = [...new Set([...(unit.payments?.refunds || []).map(r => r.id), refundId].filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)))];
  const totals = [];
  for (const id of ids.slice(0, 20)) {
    const refund = await call(config, '/v2/payments/refunds/' + encodeURIComponent(id));
    const related = refund.links?.some(link => { try { return link.rel === 'up' && new URL(link.href).pathname === '/v2/payments/captures/' + captured.id; } catch { return false; } });
    if (!related || refund.status !== 'COMPLETED' || refund.amount?.currency_code !== currency) continue;
    // PayPal's verified refund resource carries a cumulative total. Summing
    // individual refunds cannot prove completeness when an event is delayed.
    const cumulative = refund.seller_payable_breakdown?.total_refunded_amount;
    const minor = Math.round(Number(cumulative?.value) * 100);
    if (cumulative?.currency_code === currency && Number.isSafeInteger(minor) && minor > 0 && minor <= fullAmount) totals.push(minor);
  }
  return totals.length ? { refundedMinor: Math.max(...totals), reconciliationRequired: false } : { refundedMinor: null, reconciliationRequired: true };
}
export async function retrievePayment(attempt, config, { capture = false, paymentId, refundId, disputed = false } = {}, deps = {}) {
  const paypal = deps.paypalCall || paypalCall, mp = deps.mpCall || mpCall;
  if (attempt.provider === 'paypal') {
    let order = await paypal(config, '/v2/checkout/orders/' + encodeURIComponent(attempt.providerId));
    if (capture && order.status === 'APPROVED') order = await paypal(config, '/v2/checkout/orders/' + encodeURIComponent(attempt.providerId) + '/capture', 'POST', {}, attempt.id + '-capture');
    const unit = order.purchase_units?.[0], p = unit?.payments?.captures?.[0];
    if (!p) return null;
    const detailed = await paypal(config, '/v2/payments/captures/' + encodeURIComponent(p.id));
    const refund = await paypalRefundTotal(config, unit, { ...detailed, id: p.id }, refundId, paypal);
    return validatePayment(attempt, config, { id: p.id, reference: unit.custom_id || unit.reference_id, merchant: unit.payee?.merchant_id, environment: config.environment, currency: detailed.amount?.currency_code, amountMinor: Math.round(Number(detailed.amount?.value) * 100), state: disputed ? 'disputed' : ({ COMPLETED: 'paid', PENDING: 'pending', DECLINED: 'failed', DENIED: 'failed', FAILED: 'failed', REFUNDED: 'refunded', PARTIALLY_REFUNDED: 'partially_refunded', REVERSED: 'disputed' })[detailed.status] || 'pending', ...refund });
  }
  if (attempt.provider === 'stripe') {
    const stripe = (deps.stripeClient || stripeClient)(), options = { timeout: requestTimeout(15000), maxNetworkRetries: 0, ...(attempt.quote.tenantId !== 'platform' ? { stripeAccount: config.accountId } : {}) };
    const session = await stripe.checkout.sessions.retrieve(attempt.providerId, { expand: ['payment_intent.latest_charge'] }, options);
    if (!session.payment_intent) return null;
    const intent = session.payment_intent, charge = intent.latest_charge;
    return validatePayment(attempt, config, { id: intent.id, reference: session.client_reference_id, merchant: config.accountId, environment: session.livemode ? 'live' : 'sandbox', currency: session.currency?.toUpperCase(), amountMinor: session.amount_total, state: charge?.disputed ? 'disputed' : charge?.refunded ? 'refunded' : charge?.amount_refunded ? 'partially_refunded' : session.payment_status === 'paid' ? 'paid' : intent.status === 'canceled' ? 'failed' : 'pending', refundedMinor: charge?.amount_refunded || 0 });
  }
  let payment;
  if (attempt.provider !== 'mercadopago') throw new AppError('invalid_provider');
  if (attempt.providerApi === 'orders' || String(attempt.providerId).startsWith('ORD')) {
    const order = await mp(config, '/v1/orders/' + encodeURIComponent(attempt.providerId));
    const seller = typeof order.live_mode === 'boolean' ? null : validateMercadoSeller(config, await mp(config, '/users/me'), attempt.quote.currency);
    return normalizeMercadoOrder(attempt, config, order, seller);
  }
  if (paymentId) payment = await mp(config, '/v1/payments/' + encodeURIComponent(paymentId));
  else { const results = await mp(config, '/v1/payments/search?sort=date_created&criteria=desc&external_reference=' + encodeURIComponent(attempt.id)); payment = results.results?.find(p => p.status === 'approved') || results.results?.[0]; }
  if (!payment) return null;
  return validatePayment(attempt, config, { id: String(payment.id), reference: payment.external_reference, merchant: String(payment.collector_id), environment: payment.live_mode ? 'live' : 'sandbox', currency: payment.currency_id, amountMinor: Math.round(Number(payment.transaction_amount) * 100), state: ({ approved: payment.transaction_amount_refunded > 0 ? 'partially_refunded' : 'paid', authorized: 'pending', pending: 'pending', in_process: 'pending', rejected: 'failed', cancelled: 'failed', refunded: 'refunded', charged_back: 'disputed' })[payment.status] || 'pending', refundedMinor: Math.round(Number(payment.transaction_amount_refunded || 0) * 100) });
}
export function verifyMercadoSignature(req, secret, id) {
  const parts = Object.fromEntries(String(req.headers['x-signature'] || '').split(',').map(s => s.trim().split('=')));
  if (!/^\d{10,13}$/.test(parts.ts || '') || !/^[a-f0-9]{64}$/i.test(parts.v1 || '') || !id || typeof req.headers['x-request-id'] !== 'string' || !req.headers['x-request-id'] || Math.abs(Date.now() - Number(parts.ts) * (parts.ts.length < 12 ? 1000 : 1)) > 300000) throw new AppError('invalid_signature', 401);
  const manifest = `id:${String(id).toLowerCase()};request-id:${req.headers['x-request-id']};ts:${parts.ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest();
  const actual = Buffer.from(parts.v1, 'hex');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw new AppError('invalid_signature', 401);
}
