import { withCors, clientIp } from './_shared.js';
import { withDeadline } from '../lib/deadline.js';
import { fsRead, fsCommit } from '../lib/firestore.js';
import { consumeQuota, hashKey, textValue, problem, conflict } from '../lib/ai.js';

export const maxDuration = 15;
const GUARD_LEAD_URL = 'https://agent.pizzago.online/lead';
const LANGUAGES = new Set(['es', 'en', 'pt']);
export default withDeadline(handler, 13000);
export function validateLead(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem('invalid_request');
  const name = textValue(body.name, 80), business = textValue(body.business, 80);
  const phone = textValue(body.phone, 32), digits = phone.replace(/\D/g, '');
  const email = textValue(body.email, 120).toLowerCase();
  if (!name || !business || digits.length < 7 || digits.length > 15) throw problem('invalid_contact');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw problem('invalid_email');
  return { name, business, phone, email, branches: textValue(body.branches, 40), plan: textValue(body.plan, 60), message: textValue(body.message, 500) };
}

export function buildGuardPayload(lead, submissionId, idioma) {
  const resumen = [
    lead.business,
    lead.branches,
    lead.plan,
    lead.message
  ].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim().slice(0, 500);
  return {
    nombre: lead.name,
    email: lead.email,
    resumen,
    interes: lead.plan || '',
    empresa: lead.business,
    telefono: lead.phone,
    idioma: LANGUAGES.has(idioma) ? idioma : 'es',
    conversation_id: submissionId
  };
}

async function notifyGuard(payload) {
  let status;
  try {
    const response = await fetch(GUARD_LEAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
    status = response.status;
    if (response.ok) {
      const data = await response.json().catch(() => null);
      if (data?.status === 'partial') status = 'partial';
    }
    if (status !== 200) console.error('[leads] guard notify failed:', status);
  } catch {
    console.error('[leads] guard notify failed:', 'network');
  }
}
async function handler(req, res) {
  withCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw problem('invalid_json'); } }
    if (textValue(body?.website, 100)) return res.status(200).json({ ok: true });
    const lead = validateLead(body);
    const submissionId = textValue(body.submissionId, 100);
    if (submissionId && !/^[A-Za-z0-9_-]{16,100}$/.test(submissionId)) throw problem('invalid_submission_id');
    // Older clients get a stable short-window key; current clients keep a UUID
    // until the response succeeds, making timeout/retry submissions idempotent.
    const fingerprint = hashKey(JSON.stringify(lead));
    const key = hashKey(submissionId || fingerprint + ':' + Math.floor(Date.now() / 600000));
    const path = ['leadSubmissions', key];
    const previous = await fsRead(path);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw problem('submission_conflict', 409);
      return res.status(200).json({ ok: true });
    }
    await consumeQuota('lead-ip:' + hashKey(clientIp(req)), 5, 10 * 60000);
    try {
      await fsCommit([
        { path: ['leads', 'lead-' + key], create: true, data: { ...lead, status: 'nuevo', createdAt: new Date() } },
        { path, create: true, data: { fingerprint, createdAt: new Date(), expiresAt: new Date(Date.now() + 7 * 86400000) } }
      ]);
    } catch (e) {
      if (!conflict(e)) throw e;
      const saved = await fsRead(path);
      if (saved?.fingerprint !== fingerprint) throw e;
    }
    await notifyGuard(buildGuardPayload(lead, submissionId, textValue(body?.idioma, 5)));
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('leads:', e.code || 'service_unavailable');
    return res.status(e.status >= 400 && e.status <= 599 ? e.status : 503).json({ error: e.code || 'service_unavailable' });
  }
}
