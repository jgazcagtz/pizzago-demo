import crypto from 'node:crypto';
import { fsRead, fsCommit } from './firestore.js';
import { hashKey, plainDoc, conflict, problem } from './ai.js';
import { requestTimeout } from './deadline.js';

export const TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,100}$/;
export const INTEGRATION_RE = /^[a-f0-9]{48}$/;
export function matchesSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}
export function timestampMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  if (value && typeof value.seconds === 'number') return value.seconds * 1000;
  return 0;
}

// A lease has an owner token and a Firestore version: failed attempts can retry,
// and an expired worker cannot release or complete a newer worker's claim.
export async function claimRecord(path, initial = {}, deps = {}) {
  const read = deps.read || fsRead, commit = deps.commit || fsCommit;
  const now = deps.now ?? Date.now();
  for (let attempt = 0; attempt < 4; attempt++) {
    const prev = await read(path);
    if (prev?.state === 'completed') return { completed: true, data: prev };
    if (timestampMillis(prev?.leaseUntil) > now) throw problem('request_in_progress', 503);
    const owner = crypto.randomUUID();
    const data = { ...plainDoc(prev), ...initial, state: prev?.state === 'delivery_pending' ? 'delivery_pending' : 'processing', claimOwner: owner, leaseUntil: new Date(now + 75000), updatedAt: new Date(now) };
    try {
      await commit([{ path, data, ...(prev ? { updateTime: prev._updateTime } : { create: true }) }]);
      const claimed = await read(path);
      if (claimed?.claimOwner !== owner) throw problem('request_in_progress', 503);
      return { path, owner, data: claimed, updateTime: claimed._updateTime };
    } catch (e) { if (!conflict(e)) throw e; }
  }
  throw problem('request_in_progress', 503);
}
export async function releaseClaim(claim, changes = {}, deps = {}) {
  if (!claim?.path || !claim.owner) return;
  const read = deps.read || fsRead, commit = deps.commit || fsCommit;
  const current = await read(claim.path);
  if (!current || current.claimOwner !== claim.owner) return;
  await commit([{ path: claim.path, data: { ...plainDoc(current), ...changes, leaseUntil: new Date(0), updatedAt: new Date() }, updateTime: current._updateTime }]);
}
export function updatePath(integrationId, updateId) { return ['telegramUpdates', hashKey(integrationId + ':' + updateId)]; }

export async function telegramCall(token, method, payload = {}, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  if (!TOKEN_RE.test(token || '')) throw problem('provider_not_configured', 503);
  if (!['getMe', 'setWebhook', 'deleteWebhook', 'sendMessage', 'getWebhookInfo'].includes(method)) throw problem('invalid_telegram_method');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeout(timeoutMs));
  try {
    const url = new URL('https://api.telegram.org');
    url.pathname = '/bot' + token + '/' + method;
    const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      const error = problem('telegram_delivery_failed', response.status === 429 ? 429 : 502);
      error.telegramCode = Number(data.error_code) || response.status;
      error.description = String(data.description || '').slice(0, 200);
      error.retryAfter = Math.min(120, Number(data.parameters?.retry_after) || 0);
      throw error;
    }
    return data.result;
  } catch (e) {
    if (e.name === 'AbortError') throw problem('telegram_timeout', 503);
    throw e;
  } finally { clearTimeout(timer); }
}
export async function sendTelegram(token, chatId, text, options = {}) {
  const payload = { chat_id: chatId, text: String(text).slice(0, 4000), ...(options.parseMode ? { parse_mode: options.parseMode } : {}) };
  try { return await telegramCall(token, 'sendMessage', payload, options); }
  catch (e) {
    if (!payload.parse_mode || e.telegramCode !== 400 || !/parse|entit/i.test(e.description || '')) throw e;
    delete payload.parse_mode;
    return telegramCall(token, 'sendMessage', payload, options);
  }
}

// Reply generation/persistence occurs once. A Telegram delivery retry reuses the
// durable reply, never reruns the LLM or creates another order request.
export async function deliverPending(claim, token, chatId, deps = {}) {
  const read = deps.read || fsRead, release = deps.release || releaseClaim, send = deps.send || sendTelegram;
  const receipt = await read(claim.path);
  if (!receipt || receipt.claimOwner !== claim.owner || receipt.state !== 'delivery_pending' || !receipt.replyText) throw problem('invalid_delivery_state', 503);
  try {
    const result = await send(token, chatId, receipt.replyText);
    await release(claim, { state: 'completed', deliveryStatus: 'sent', telegramMessageId: result?.message_id || null, deliveredAt: new Date(), lastError: null }, deps);
  } catch (e) {
    await release(claim, { state: 'delivery_pending', deliveryStatus: 'failed', lastError: e.code || 'telegram_delivery_failed', deliveryAttempts: (receipt.deliveryAttempts || 0) + 1 }, deps).catch(() => {});
    throw e;
  }
}
