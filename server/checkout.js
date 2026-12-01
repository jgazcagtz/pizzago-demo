import { withDeadline } from '../lib/deadline.js';
import { bodyOf, safeError, AppError } from '../lib/errors.js';
import { trustedMutation } from '../lib/auth.js';
import { purchaser, makeQuote, startCheckout, getAttempt, syncAttempt, viewAttempt, redeemLicense, confirmManual, convertChat, updateOrderStatus, orderAuditTrail, couponSummary, writePromos } from '../lib/payments.js';
import { consumeQuota, hashKey } from '../lib/ai.js';
import { clientIp } from './_shared.js';
export const maxDuration = 60;
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    // Límite por IP 80/min, ahora durable (consumeQuota sobre Firestore) y en
    // namespace propio. Mantiene el contrato too_many_requests/429 y la IP del
    // primer salto del x-forwarded-for del proxy confiable del entorno.
    await consumeQuota('checkout-ip:' + hashKey(clientIp(req)), 80, 60000);
    if (req.method === 'GET') {
      const owner = await purchaser(req, res), attempt = await getAttempt(req.query?.attemptId, owner);
      return res.json(viewAttempt(await syncAttempt(attempt, { allowCached: true })));
    }
    if (req.method !== 'POST') throw new AppError('method_not_allowed', 405);
    trustedMutation(req);
    const body = bodyOf(req);
    if (body.action === 'redeem') return res.json(await redeemLicense(req, body.code));
    if (body.action === 'manual-payment') return res.json(await confirmManual(req, body.orderId));
    if (body.action === 'convert-chat') return res.json(await convertChat(req, body));
    if (body.action === 'order-status') return res.json(await updateOrderStatus(req, body));
    if (body.action === 'order-audit') return res.json(await orderAuditTrail(req, body));
    if (body.action === 'coupons') return res.json(await couponSummary(req, body));
    if (body.action === 'promos') return res.json(await writePromos(req, body));
    const owner = await purchaser(req, res);
    if (body.action === 'quote') return res.json(await makeQuote(body, owner));
    if (body.action === 'start') return res.json(await startCheckout(req, body, owner));
    if (body.action === 'capture') return res.json(viewAttempt(await syncAttempt(await getAttempt(body.attemptId, owner), { capture: true })));
    throw new AppError('invalid_action');
  } catch (error) { return safeError(res, error); }
}

export default withDeadline(handler, 55000);
