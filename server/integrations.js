import { withDeadline } from '../lib/deadline.js';
import { bodyOf, safeError, AppError, jsonFetch } from '../lib/errors.js';
import { requireOwner, requireUser, isGod, randomId, hash, trustedMutation } from '../lib/auth.js';
import { fsRead, fsCreateDoc, fsCas, fsCommit } from '../lib/firestore.js';
import { credentials, saveIntegration, readiness, paypalCall, mpCall, stripeClient } from '../lib/providers.js';
import { platformPrices } from '../lib/commerce.js';
import { seal, unseal } from '../lib/secrets.js';
import { telegramCall } from '../lib/telegram.js';
import '../core.js';

function baseUrl() { return process.env.PUBLIC_APP_URL || 'https://pizzago.online'; }
function adminUrl(query) { const url = new URL('/admin', process.env.ADMIN_APP_URL || 'https://app.pizzago.online'); url.searchParams.set('connection', query); return url.href; }

/* Diagnóstico dueño-autorizado: estados configurado/conectado/operativo
   separados y verificables. Nunca expone tokens ni secretos. */
async function storeReadiness(tenantId, store, providers) {
  const { isStoreEnabled } = globalThis.PizzaGoCore;
  const telegram = { connected: store?.telegram?.linked === true, username: store?.telegram?.username || null, configured: false, webhookOk: null, operational: null, pendingUpdates: null, lastError: null };
  if (tenantId !== 'demo' && telegram.connected) {
    try {
      const secretDoc = await fsRead(['integrationSecrets', tenantId + '_telegram']);
      const config = secretDoc?.enabled !== false && secretDoc?.secret ? unseal(secretDoc.secret) : null;
      if (config?.token) {
        telegram.configured = true;
        const info = await telegramCall(config.token, 'getWebhookInfo', {}, { timeoutMs: 4000 });
        telegram.pendingUpdates = Number(info?.pending_update_count) || 0;
        telegram.lastError = info?.last_error_message ? String(info.last_error_message).slice(0, 120) : null;
        const host = new URL(process.env.PUBLIC_APP_URL || 'https://app.pizzago.online').origin;
        telegram.webhookOk = typeof info?.url === 'string' && info.url.startsWith(host + '/api/telegram');
        telegram.operational = telegram.webhookOk && telegram.pendingUpdates < 100 && !telegram.lastError;
      }
    } catch (e) { telegram.webhookOk = false; telegram.operational = false; telegram.lastError = e.code || 'telegram_unavailable'; }
  }
  return {
    entitlement: { active: isStoreEnabled(store), suspended: store?.status === 'suspended', until: store?.activeUntil || null, plan: store?.plan || null },
    payments: { currency: store?.currency?.code || store?.currency || null, readyProviders: providers.filter(p => p.ready === true).map(p => p.id) },
    ai: {
      enabled: store?.ai?.enabled === true,
      configured: !!(store?.ai && (store.ai.name || store.ai.welcome || store.ai.persona)),
      providerAvailable: !!(process.env.CEREBRAS_API_KEY || process.env.DEEPSEEK_API_KEY)
    },
    telegram
  };
}
async function callback(req, res) {
  const state = String(req.query.state || '');
  if (!/^[a-f0-9]{48}$/.test(state)) throw new AppError('invalid_oauth_state', 403);
  const record = await fsRead(['oauthStates', hash(state)]);
  const cookie = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('pg_oauth='))?.slice(9);
  if (!record || record.used || new Date(record.expiresAt).getTime() < Date.now() || hash(cookie || '') !== record.cookieHash) throw new AppError('invalid_oauth_state', 403);
  if (req.query.error) throw new AppError('connection_cancelled', 409);
  const verifier = unseal(record.secret).verifier;
  const token = await jsonFetch('https://api.mercadopago.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: process.env.MERCADOPAGO_CLIENT_ID, client_secret: process.env.MERCADOPAGO_CLIENT_SECRET, grant_type: 'authorization_code', code: req.query.code, redirect_uri: record.callbackUri, code_verifier: verifier }) });
  const user = await mpCall({ accessToken: token.access_token }, '/users/me');
  const integration = await saveIntegration(record.tenantId, 'mercadopago', { merchantId: String(user.id), accessToken: token.access_token, refreshToken: token.refresh_token || null, expiresAt: new Date(Date.now() + Number(token.expires_in) * 1000).toISOString(), environment: token.live_mode ? 'live' : 'sandbox', webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET || '', sandboxVerified: false, siteId: user.site_id });
  await fsCommit([{ path: ['oauthStates', record.id], updateTime: record._updateTime, data: { used: true, integrationRef: integration.integrationRef } }]);
  return res.redirect(303, adminUrl('mercadopago'));
}
export const maxDuration = 60;
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET' && req.query?.callback === 'mercadopago') return await callback(req, res);
    const body = req.method === 'POST' ? bodyOf(req) : req.query || {};
    const tenantId = body.tenantId || 'platform';
    const user = await requireOwner(req, tenantId);
    if (req.method === 'GET') {
      const store = tenantId === 'platform' ? null : await fsRead(tenantId === 'demo' ? ['settings', 'store'] : ['stores', tenantId]);
      const currency = store?.currency?.code || store?.currency || 'USD';
      const providers = await readiness(tenantId, currency, store);
      const readinessReport = tenantId === 'platform' ? null : await storeReadiness(tenantId, store, providers);
      return res.json({ providers, currency, ...(readinessReport ? { readiness: readinessReport } : {}), ...(isGod(user) ? { platformPrices: await platformPrices() } : {}) });
    }
    if (req.method !== 'POST') throw new AppError('method_not_allowed', 405);
    trustedMutation(req);
    if (body.action === 'prices') {
      if (!isGod(user)) throw new AppError('forbidden', 403);
      const prices = {};
      for (const key of ['mensual', 'anual', 'source']) { const n = body.prices?.[key]?.MXN; if (!Number.isSafeInteger(n) || n < 1 || n > 100000000) throw new AppError('invalid_price'); prices[key] = { MXN: n }; }
      await fsCas(['platformPrivate', 'prices'], () => ({ prices, updatedAt: new Date(), updatedBy: user.uid }));
      return res.json({ platformPrices: await platformPrices() });
    }
    if (!['paypal', 'stripe', 'mercadopago'].includes(body.provider)) throw new AppError('invalid_provider');
    if (body.action === 'disconnect') {
      const path = ['integrationSecrets', `${tenantId}_${body.provider}`], current = await fsRead(path);
      if (current) await fsCommit([{ path, updateTime: current._updateTime, data: { connected: false, disconnectedAt: new Date() } }]);
      return res.json({ connected: false });
    }
    if (body.action !== 'connect') throw new AppError('invalid_action');
    if (body.provider === 'paypal') {
      for (const key of ['clientId', 'clientSecret', 'webhookId', 'merchantId']) if (typeof body[key] !== 'string' || !body[key].trim() || body[key].length > 1000) throw new AppError('missing_' + key);
      const config = { clientId: body.clientId.trim(), clientSecret: body.clientSecret.trim(), webhookId: body.webhookId.trim(), merchantId: body.merchantId.trim(), environment: body.environment === 'sandbox' ? 'sandbox' : 'live', sandboxVerified: false };
      // Verify access and the configured webhook through the merchant's own application.
      await paypalCall(config, '/v1/notifications/webhooks/' + encodeURIComponent(config.webhookId));
      const saved = await saveIntegration(tenantId, body.provider, config);
      return res.json({ connected: true, ready: false, reason: 'Complete sandbox verification before activation.', webhookUrl: new URL('/api/webhooks?provider=paypal&i=' + saved.integrationRef, baseUrl()).href });
    }
    if (body.provider === 'stripe') {
      if (tenantId === 'platform') throw new AppError('configure_platform_stripe_account_in_server_environment', 409);
      const stripe = stripeClient();
      let config = await credentials(tenantId, 'stripe');
      if (!config?.accountId) {
        const store = await fsRead(['stores', tenantId]);
        const account = await stripe.v2.core.accounts.create({ contact_email: user.email, display_name: store?.storeName || 'Restaurant', dashboard: 'full', identity: { country: String(body.country || 'MX').toLowerCase() }, configuration: { merchant: { capabilities: { card_payments: { requested: true } } } }, defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } }, include: ['configuration.merchant'] }, { idempotencyKey: hash('onboard:' + tenantId) });
        config = await saveIntegration(tenantId, 'stripe', { accountId: account.id, environment: process.env.STRIPE_ENV === 'live' ? 'live' : 'sandbox', webhookSecret: process.env.STRIPE_CONNECT_WEBHOOK_SECRET || '', sandboxVerified: false });
      }
      const link = await stripe.v2.core.accountLinks.create({ account: config.accountId, use_case: { type: 'account_onboarding', account_onboarding: { configurations: ['merchant'], refresh_url: adminUrl('retry'), return_url: adminUrl('stripe') } } });
      return res.json({ redirectUrl: link.url, connected: true });
    }
    if (!process.env.MERCADOPAGO_CLIENT_ID || !process.env.MERCADOPAGO_CLIENT_SECRET) throw new AppError('mercadopago_application_not_configured', 503);
    const state = randomId(), cookie = randomId(), verifier = randomId() + randomId();
    const origin = new URL(process.env.ADMIN_APP_URL || 'https://app.pizzago.online').origin;
    const callbackUri = new URL('/api/integrations?callback=mercadopago', origin).href;
    await fsCreateDoc('oauthStates', hash(state), { tenantId, userId: user.uid, cookieHash: hash(cookie), secret: seal({ verifier }), callbackUri, expiresAt: new Date(Date.now() + 10 * 60000), used: false });
    res.setHeader('Set-Cookie', `pg_oauth=${cookie}; HttpOnly; Secure; SameSite=Lax; Path=/api/integrations; Max-Age=600`);
    const url = new URL('https://auth.mercadopago.com.mx/authorization');
    const challenge = Buffer.from(hash(verifier), 'hex').toString('base64url');
    for (const [key, value] of Object.entries({ client_id: process.env.MERCADOPAGO_CLIENT_ID, response_type: 'code', platform_id: 'mp', state, code_challenge: challenge, code_challenge_method: 'S256', redirect_uri: callbackUri })) url.searchParams.set(key, value);
    return res.json({ redirectUrl: url.href });
  } catch (error) { return safeError(res, error); }
}

export default withDeadline(handler, 55000);
