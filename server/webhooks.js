import { withDeadline } from '../lib/deadline.js';
import { AppError, safeError } from '../lib/errors.js';
import { fsRead, fsCreateDoc, fsCas } from '../lib/firestore.js';
import { hash } from '../lib/auth.js';
import { credentials, stripeClient, paypalCall, mpCall, verifyMercadoSignature, mercadoOrderLookupPath } from '../lib/providers.js';
import { syncAttempt } from '../lib/payments.js';
export const config = { api: { bodyParser: false } };
export const maxDuration = 60;
async function rawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let bytes = 0;
  for await (const part of req) { bytes += part.length; if (bytes > 1000000) throw new AppError('request_too_large', 413); chunks.push(part); }
  return Buffer.concat(chunks);
}
async function resolveEvent(req, raw) {
  const provider = req.query?.provider || 'paypal';
  let event; try { event = JSON.parse(raw.toString('utf8')); } catch { throw new AppError('invalid_json'); }
  if (provider === 'stripe') {
    const connected = !!event.account;
    const secret = connected ? process.env.STRIPE_CONNECT_WEBHOOK_SECRET : process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new AppError('webhook_not_configured', 503);
    try { event = stripeClient().webhooks.constructEvent(raw, req.headers['stripe-signature'], secret); } catch { throw new AppError('invalid_signature', 401); }
    let object = event.data.object;
    const options = connected ? { stripeAccount: event.account } : {};
    if (object.object === 'refund' || object.object === 'dispute') object = await stripeClient().charges.retrieve(object.charge, {}, options);
    const attemptId = object.client_reference_id || object.metadata?.attemptId;
    if (!attemptId) return { eventId: event.id, provider, ignored: true };
    const attempt = await fsRead(['checkoutAttempts', attemptId]);
    if (!attempt || attempt.provider !== provider) throw new AppError('checkout_not_found', 409);
    const cfg = await credentials(attempt.quote.tenantId, provider, attempt.integrationRef);
    if (connected ? event.account !== cfg.accountId : attempt.quote.tenantId !== 'platform') throw new AppError('merchant_mismatch', 403);
    if (event.livemode !== (cfg.environment === 'live')) throw new AppError('environment_mismatch', 403);
    return { eventId: event.id, provider, attempt };
  }
  if (provider === 'mercadopago' && event.type === 'order') return resolveMercadoOrderEvent(req, event, raw);
  let c, integration;
  if (req.query?.i) { integration = await fsRead(['paymentIntegrations', req.query.i]); if (!integration || integration.provider !== provider) throw new AppError('integration_not_found', 404); c = await credentials(integration.tenantId, provider, integration.id); }
  else c = await credentials('platform', provider);
  if (!c) throw new AppError('webhook_not_configured', 503);
  if (provider === 'paypal') {
    if (!c.webhookId) throw new AppError('webhook_not_configured', 503);
    const verification = await paypalCall(c, '/v1/notifications/verify-webhook-signature', 'POST', { auth_algo: req.headers['paypal-auth-algo'], cert_url: req.headers['paypal-cert-url'], transmission_id: req.headers['paypal-transmission-id'], transmission_sig: req.headers['paypal-transmission-sig'], transmission_time: req.headers['paypal-transmission-time'], webhook_id: c.webhookId, webhook_event: event });
    if (verification.verification_status !== 'SUCCESS') throw new AppError('invalid_signature', 401);
    let orderId = event.resource?.supplementary_data?.related_ids?.order_id;
    if (event.event_type?.startsWith('CHECKOUT.ORDER.')) orderId = event.resource.id;
    let captureId = event.resource?.supplementary_data?.related_ids?.capture_id;
    if (event.event_type?.startsWith('CUSTOMER.DISPUTE.')) captureId = event.resource.disputed_transactions?.[0]?.seller_transaction_id;
    if (!orderId && captureId) { const capture = await paypalCall(c, '/v2/payments/captures/' + encodeURIComponent(captureId)); orderId = capture.supplementary_data?.related_ids?.order_id; }
    if (!orderId && event.resource?.links) {
      const up = event.resource.links.find(l => l.rel === 'up');
      const match = up?.href?.match(/\/v2\/payments\/captures\/([A-Z0-9]+)$/);
      if (match) { const capture = await paypalCall(c, '/v2/payments/captures/' + match[1]); orderId = capture.supplementary_data?.related_ids?.order_id; }
    }
    if (!orderId) return { eventId: event.id, provider, ignored: true };
    const order = await paypalCall(c, '/v2/checkout/orders/' + encodeURIComponent(orderId));
    const attemptId = order.purchase_units?.[0]?.custom_id || order.purchase_units?.[0]?.reference_id;
    const attempt = attemptId ? await fsRead(['checkoutAttempts', attemptId]) : null;
    if (!attempt) return { eventId: event.id, provider, ignored: true };
    if (attempt.provider !== provider || attempt.providerId !== orderId || integration && attempt.integrationRef !== integration.id) throw new AppError('payment_verification_mismatch', 403);
    return { eventId: event.id, provider, attempt, refundId: event.event_type === 'PAYMENT.CAPTURE.REFUNDED' ? event.resource?.id : undefined, disputed: event.event_type?.startsWith('CUSTOMER.DISPUTE.') && event.resource?.status !== 'RESOLVED' };
  }
  if (provider !== 'mercadopago' || !c.webhookSecret) throw new AppError('webhook_not_configured', 503);
  const paymentId = String(req.query?.['data.id'] || event.data?.id || '');
  verifyMercadoSignature(req, c.webhookSecret, paymentId);
  if (event.type !== 'payment') return { eventId: event.id, provider, ignored: true };
  const payment = await mpCall(c, '/v1/payments/' + encodeURIComponent(paymentId));
  const attempt = await fsRead(['checkoutAttempts', String(payment.external_reference || '')]);
  if (!attempt || attempt.provider !== provider || integration && attempt.integrationRef !== integration.id) throw new AppError('checkout_not_found', 409);
  return { eventId: String(event.id || hash(raw)), provider, attempt, paymentId };
}
export async function resolveMercadoOrderEvent(req, event, raw, deps = {}) {
  const read = deps.read || fsRead, getCredentials = deps.credentials || credentials, call = deps.mpCall || mpCall;
  const orderId = String(req.query?.['data.id'] || event.data?.id || '');
  if (!/^ORD[A-Z0-9]{8,80}$/i.test(orderId) || event.data?.id && String(event.data.id).toLowerCase() !== orderId.toLowerCase()) throw new AppError('invalid_order_notification', 400);
  let integration, config;
  if (req.query?.i) {
    integration = await read(['paymentIntegrations', req.query.i]);
    if (!integration || integration.provider !== 'mercadopago') throw new AppError('integration_not_found', 404);
    config = await getCredentials(integration.tenantId, 'mercadopago', integration.id);
  }
  const secret = config?.webhookSecret || process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!secret) throw new AppError('webhook_not_configured', 503);
  verifyMercadoSignature(req, secret, orderId);
  const lookup = await read(mercadoOrderLookupPath(orderId.toUpperCase()));
  if (!lookup || lookup.provider !== 'mercadopago') throw new AppError('checkout_lookup_pending', 409);
  const attempt = await read(['checkoutAttempts', lookup.attemptId]);
  if (!attempt || attempt.provider !== 'mercadopago' || attempt.providerId !== orderId.toUpperCase() || attempt.integrationRef !== lookup.integrationRef || attempt.quote.tenantId !== lookup.tenantId || integration && integration.id !== lookup.integrationRef) throw new AppError('checkout_not_found', 409);
  config ||= await getCredentials(lookup.tenantId, 'mercadopago', lookup.integrationRef);
  // Only the signed resource ID locates a purchase. Event data is never trusted
  // for merchant, amount, state, or environment; reread through the seller token.
  const order = await call(config, '/v1/orders/' + encodeURIComponent(attempt.providerId));
  if (order.id !== attempt.providerId || order.external_reference !== attempt.id || String(order.user_id) !== String(config.merchantId)) throw new AppError('payment_verification_mismatch', 409);
  return { eventId: String(event.id || hash(raw)), provider: 'mercadopago', attempt };
}
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') throw new AppError('method_not_allowed', 405);
    const raw = await rawBody(req), event = await resolveEvent(req, raw);
    const key = hash(`${event.provider}:${event.attempt?.integrationRef || 'unlinked'}:${event.eventId}`);
    const receipt = await fsRead(['paymentEvents', key]);
    if (receipt?.status === 'processed') return res.json({ received: true });
    await fsCreateDoc('paymentEvents', key, { provider: event.provider, eventId: event.eventId, attemptId: event.attempt?.id || null, status: 'processing', createdAt: new Date() });
    if (event.attempt) await syncAttempt(event.attempt, { paymentId: event.paymentId, refundId: event.refundId, disputed: event.disputed });
    await fsCas(['paymentEvents', key], () => ({ status: 'processed', processedAt: new Date(), ignored: event.ignored === true }));
    return res.json({ received: true });
  } catch (error) { return safeError(res, error); }
}

export default withDeadline(handler, 55000);
