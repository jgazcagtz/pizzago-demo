import crypto from 'node:crypto';
import { withDeadline } from '../lib/deadline.js';
import { fsRead, fsCommit } from '../lib/firestore.js';
import { unseal } from '../lib/secrets.js';
import { loadStoreAndMenu, requireStore, customerTurn, consumeQuota, normalizeCart, textValue, plainDoc, problem, currencyOf } from '../lib/ai.js';
import { INTEGRATION_RE, matchesSecret, updatePath, claimRecord, releaseClaim, deliverPending } from '../lib/telegram.js';

export const maxDuration = 60;
export default withDeadline(handler, 55000);
const confirmation = /^(confirmar(?: pedido)?|confirm(?: order)?|sí|si)$/i;
const restart = /^(nuevo pedido|new order|novo pedido)$/i;
const cartAmount = cart => cart.reduce((sum, line) => sum + line.lineTotalMinor, 0);
function cartSummary(cart, currency) {
  const money = minor => new Intl.NumberFormat('es-MX', { style: 'currency', currency }).format(minor / 100);
  return cart.map(i => `${i.quantity}× ${i.name}${i.size ? ' (' + i.size + ')' : ''} — ${money(i.lineTotalMinor)}`).join('\n') + '\nTotal: ' + money(cartAmount(cart)) + ' ' + currency;
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  let updateClaim, sessionClaim;
  try {
    const integrationId = new URL(req.url, 'https://telegram.invalid').searchParams.get('i') || '';
    if (!INTEGRATION_RE.test(integrationId)) throw problem('invalid_integration', 401);
    const lookup = await fsRead(['integrationLookup', integrationId]);
    if (!lookup || lookup.provider !== 'telegram' || lookup.enabled === false) return res.status(200).json({ ok: true, ignored: true });
    const integration = await fsRead(['integrationSecrets', lookup.tenantId + '_telegram']);
    if (!integration || integration.enabled === false || integration.integrationId !== integrationId) return res.status(200).json({ ok: true, ignored: true });
    const config = unseal(integration.secret);
    if (!matchesSecret(req.headers['x-telegram-bot-api-secret-token'], config.webhookSecret)) throw problem('bad_secret', 401);
    let update = req.body;
    if (typeof update === 'string') { try { update = JSON.parse(update); } catch { throw problem('invalid_json'); } }
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) throw problem('invalid_update');
    const msg = update.message;
    if (!msg || typeof msg.text !== 'string' || msg.chat?.type !== 'private') return res.status(200).json({ ok: true, ignored: true });
    if (!Number.isSafeInteger(msg.chat.id)) throw problem('invalid_chat');
    const chatId = String(msg.chat.id);
    const tenantId = lookup.tenantId;
    updateClaim = await claimRecord(updatePath(integrationId, update.update_id), { tenantId, integrationId, updateId: update.update_id, expiresAt: new Date(Date.now() + 14 * 86400000) });
    if (updateClaim.completed) return res.status(200).json({ ok: true, duplicate: true });
    if (updateClaim.data.state === 'delivery_pending') {
      await deliverPending(updateClaim, config.token, chatId);
      return res.status(200).json({ ok: true });
    }
    const sessionId = 'tg_' + tenantId + '_' + chatId;
    sessionClaim = await claimRecord(['telegramClaims', sessionId], { tenantId });
    const { store, items } = await loadStoreAndMenu(tenantId);
    try { requireStore(store); }
    catch (e) {
      if (![402, 403, 404].includes(e.status)) throw e;
      await releaseClaim(updateClaim, { state: 'completed', ignored: e.code });
      return res.status(200).json({ ok: true, ignored: e.code });
    }
    const prev = await fsRead(['aiChats', sessionId]);
    const currency = currencyOf(store);
    const message = textValue(msg.text, 1200);
    const now = new Date();
    let next = { ...plainDoc(prev), tenantId, channel: 'telegram', telegramChatId: chatId, telegramUserName: textValue(msg.from?.username, 80) || null, storeName: textValue(store.storeName, 80), createdAt: prev?.createdAt || now, updatedAt: now };
    let replyText;
    const writes = [];
    let cartNeedsReselection = false;
    if (prev?.cart?.length && !['order_placed', 'converted'].includes(prev.stage)) {
      try { normalizeCart(prev.cart, items); } catch { cartNeedsReselection = true; }
    }
    if (cartNeedsReselection && !restart.test(message)) {
      next = { ...next, cart: [], stage: 'chatting', quoteId: null };
      replyText = 'El menú cambió y necesito que vuelvas a elegir los productos y opciones. No se ha enviado un pedido. ¿Qué te gustaría pedir?';
    } else if (['order_placed', 'converted'].includes(prev?.stage) && !restart.test(message)) {
      replyText = 'Tu solicitud ya está registrada para revisión de la tienda. Para iniciar otra, escribe “nuevo pedido”.';
    } else if (prev?.stage === 'ready' && prev.cart?.length && confirmation.test(message)) {
      if (!prev.customerName || !prev.customerPhone) throw problem('contact_required');
      const cart = normalizeCart(prev.cart, items);
      if (cartAmount(cart) !== cartAmount(prev.cart)) {
        next = { ...next, cart, quoteId: crypto.randomUUID(), stage: 'ready' };
        replyText = 'El precio cambió desde el resumen anterior. Revisa el nuevo total:\n' + cartSummary(cart, currency) + '\nEscribe “confirmar” para solicitarlo.';
      } else {
        const orderRequestId = sessionId + '_' + (prev.quoteId || String(update.update_id));
        const requestPath = ['orderRequests', orderRequestId];
        const existingRequest = await fsRead(requestPath);
        if (!existingRequest) writes.push({ path: requestPath, create: true, data: { tenantId, channel: 'telegram', chatId: sessionId, cart, customerName: prev.customerName, customerPhone: prev.customerPhone, totalMinor: cartAmount(cart), currency, state: 'pending_review', createdAt: now } });
        next = { ...next, cart, stage: 'order_placed', orderRequestId, orderRequestedAt: now };
        replyText = 'Tu solicitud quedó registrada para revisión de ' + (store.storeName || 'la tienda') + '. Te contactarán para confirmar disponibilidad.\n' + cartSummary(cart, currency);
      }
    } else {
      await consumeQuota('telegram-chat:' + tenantId + ':' + chatId, 20, 5 * 60000);
      await consumeQuota('ai-tenant:' + tenantId, Math.max(1, Number(process.env.AI_TENANT_DAILY_LIMIT) || 200), 86400000);
      const fresh = restart.test(message);
      const turn = await customerTurn({ store, items, message, history: fresh ? [] : prev?.messages || [], cart: fresh ? [] : prev?.cart || [], customerName: fresh ? null : prev?.customerName || textValue(msg.from?.first_name, 80), customerPhone: fresh ? null : prev?.customerPhone });
      next = { ...next, cart: turn.cart, stage: turn.stage, customerName: turn.customerName, customerPhone: turn.customerPhone, quoteId: turn.stage === 'ready' ? crypto.randomUUID() : null };
      if (fresh) Object.assign(next, { lastOrderRequestId: prev?.orderRequestId || prev?.lastOrderRequestId || null, orderRequestId: null, orderId: null, orderRequestedAt: null });
      replyText = turn.message + (turn.stage === 'ready' ? '\n\n' + cartSummary(turn.cart, currency) + '\nEscribe “confirmar” para enviar la solicitud a la tienda.' : '');
    }
    next.messages = [...(Array.isArray(prev?.messages) ? prev.messages : []), { role: 'user', content: message, at: now }, { role: 'assistant', content: replyText, at: now }].slice(-60);
    writes.push(
      { path: ['aiChats', sessionId], data: next, ...(prev ? { updateTime: prev._updateTime } : { create: true }) },
      { path: updateClaim.path, data: { ...plainDoc(updateClaim.data), state: 'delivery_pending', deliveryStatus: 'pending', replyText, chatId, updatedAt: now }, updateTime: updateClaim.updateTime }
    );
    await fsCommit(writes); // No success message can precede the durable request.
    await deliverPending(updateClaim, config.token, chatId);
    return res.status(200).json({ ok: true });
  } catch (e) {
    if (updateClaim && !updateClaim.completed) await releaseClaim(updateClaim, { lastError: e.code || 'telegram_unavailable' }).catch(() => {});
    console.error('telegram:', e.code || 'telegram_unavailable');
    if (e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter));
    return res.status(e.status >= 400 && e.status <= 599 ? e.status : 503).json({ ok: false, error: e.code || 'telegram_unavailable' });
  } finally { await releaseClaim(sessionClaim).catch(() => {}); }
}
