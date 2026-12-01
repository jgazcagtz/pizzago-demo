import crypto from 'node:crypto';
import { withDeadline } from '../lib/deadline.js';
import { withCors, verifyIdToken, GOD_EMAILS } from './_shared.js';
import { fsRead, fsCommit } from '../lib/firestore.js';
import { seal, unseal } from '../lib/secrets.js';
import { UID_RE, requireStore, problem, consumeQuota, plainDoc } from '../lib/ai.js';
import { TOKEN_RE, telegramCall } from '../lib/telegram.js';

export const maxDuration = 30;
export default withDeadline(handler, 27000);
function webhookHost() {
  const url = new URL(process.env.PUBLIC_APP_URL || 'https://app.pizzago.online');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw problem('invalid_webhook_host', 503);
  return url.origin;
}
const webhook = id => webhookHost() + '/api/telegram?i=' + id;

async function handler(req, res) {
  withCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw problem('invalid_json'); } }
    const { idToken, token, action = 'connect', agentId } = body || {};
    if (!UID_RE.test(agentId || '') || !['connect', 'disconnect'].includes(action)) throw problem('invalid_request');
    const owner = await verifyIdToken(idToken || String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!owner?.emailVerified) throw problem('unauthorized', 401);
    if (owner.uid !== agentId && !GOD_EMAILS.includes(owner.email)) throw problem('forbidden', 403);
    await consumeQuota('telegram-setup:' + owner.uid, 10, 10 * 60000);
    const store = await fsRead(['stores', agentId]);
    if (!store) throw problem('store_not_found', 404);
    const path = ['integrationSecrets', agentId + '_telegram'];
    const previous = await fsRead(path);
    const oldConfig = previous?.secret ? unseal(previous.secret) : null;
    if (action === 'disconnect') {
      if (previous?.enabled !== false && oldConfig?.token) await telegramCall(oldConfig.token, 'deleteWebhook', { drop_pending_updates: false });
      const writes = [{ path: ['stores', agentId], data: { ...plainDoc(store), telegram: { linked: false, username: null }, updatedAt: new Date() }, updateTime: store._updateTime }];
      if (previous) writes.push({ path, data: { ...plainDoc(previous), enabled: false, updatedAt: new Date() }, updateTime: previous._updateTime });
      if (previous?.integrationId) {
        const lookup = await fsRead(['integrationLookup', previous.integrationId]);
        if (lookup) writes.push({ path: ['integrationLookup', previous.integrationId], data: { ...plainDoc(lookup), enabled: false }, updateTime: lookup._updateTime });
      }
      await fsCommit(writes);
      return res.status(200).json({ ok: true, disconnected: true });
    }
    requireStore(store, { ai: false });
    if (!TOKEN_RE.test(token || '')) throw problem('invalid_bot_token');
    const integrationId = crypto.randomBytes(24).toString('hex');
    const config = { token, webhookSecret: crypto.randomBytes(32).toString('hex') };
    const secret = seal(config); // Validate encryption configuration before touching Telegram.
    const me = await telegramCall(token, 'getMe');
    if (!me?.id || !me?.username) throw problem('invalid_bot_token');
    const botClaimPath = ['integrationLookup', 'bot_' + me.id];
    const botClaim = await fsRead(botClaimPath);
    if (botClaim && botClaim.tenantId !== agentId) throw problem('bot_already_connected', 409);
    const targetUrl = webhook(integrationId);
    await telegramCall(token, 'setWebhook', { url: targetUrl, secret_token: config.webhookSecret, allowed_updates: ['message'], drop_pending_updates: false, max_connections: 1 });
    try {
      const writes = [
        { path, data: { provider: 'telegram', tenantId: agentId, secret, integrationId, enabled: true, botId: String(me.id), botUsername: me.username, updatedAt: new Date() }, ...(previous ? { updateTime: previous._updateTime } : { create: true }) },
        { path: ['integrationLookup', integrationId], data: { tenantId: agentId, provider: 'telegram', enabled: true }, create: true },
        { path: botClaimPath, data: { tenantId: agentId, provider: 'telegram', enabled: true }, ...(botClaim ? { updateTime: botClaim._updateTime } : { create: true }) },
        { path: ['stores', agentId], data: { ...plainDoc(store), telegram: { linked: true, username: me.username }, updatedAt: new Date() }, updateTime: store._updateTime }
      ];
      if (previous?.integrationId) {
        const oldLookup = await fsRead(['integrationLookup', previous.integrationId]);
        if (oldLookup) writes.push({ path: ['integrationLookup', previous.integrationId], data: { ...plainDoc(oldLookup), enabled: false }, updateTime: oldLookup._updateTime });
      }
      await fsCommit(writes);
    } catch (e) {
      // Restore a same-bot integration if persistence failed; otherwise remove
      // the new unpersisted webhook so it cannot falsely appear operational.
      if (oldConfig?.token === token && previous?.enabled !== false) {
        await telegramCall(token, 'setWebhook', { url: webhook(previous.integrationId), secret_token: oldConfig.webhookSecret, allowed_updates: ['message'], drop_pending_updates: false }).catch(() => {});
      } else await telegramCall(token, 'deleteWebhook', { drop_pending_updates: false }).catch(() => {});
      throw e;
    }
    return res.status(200).json({ ok: true, botUsername: me.username, botName: me.first_name || '', webhook: targetUrl });
  } catch (e) {
    console.error('tg-setup:', e.code || 'telegram_unavailable');
    return res.status(e.status >= 400 && e.status <= 599 ? e.status : 503).json({ error: e.code || 'telegram_unavailable' });
  }
}
