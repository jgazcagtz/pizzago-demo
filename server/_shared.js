import { deadlineAt as requestDeadline, requestTimeout } from '../lib/deadline.js';
/* ============================================================
   PizzaGo! — helpers compartidos para las funciones serverless
   LLM multi-proveedor + prompts + auth de servicio para Firestore.
   ============================================================ */

/* ---------- LLM: Cerebras primero, DeepSeek de respaldo ---------- */
/* URLs y hosts fijos; las keys llegan por variables de entorno. */
const PROVIDERS = [
  {
    name: 'cerebras',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    key: () => process.env.CEREBRAS_API_KEY,
    model: () => process.env.CEREBRAS_MODEL || 'gpt-oss-120b',
    extra: { reasoning_effort: 'low' }
  },
  {
    name: 'deepseek',
    url: 'https://api.deepseek.com/chat/completions',
    key: () => process.env.DEEPSEEK_API_KEY,
    model: () => process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    extra: {}
  }
];

/**
 * Llama al primer proveedor disponible; si falla, intenta el siguiente.
 * devuelve { text, provider } o lanza el último error.
 */
async function llmChat({ messages, maxTokens = 1200, temperature = 0.5, jsonMode = true, deadlineAt: requestedDeadline = Infinity }) {
  const end = Math.min(Date.now() + 40000, requestDeadline(15000), requestedDeadline);
  const configured = PROVIDERS.filter(p => p.key());
  if (!configured.length) throw Object.assign(new Error('provider_not_configured'), { code: 'provider_not_configured', status: 503 });
  for (const provider of configured) {
    let useJson = jsonMode;
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = requestTimeout(18000, 0, end);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      let retryWithoutFormat = false;
      try {
        const body = { model: provider.model(), messages, max_tokens: maxTokens, temperature, ...provider.extra };
        if (useJson) body.response_format = { type: 'json_object' };
        const response = await fetch(provider.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + provider.key() }, body: JSON.stringify(body), signal: controller.signal });
        if (!response.ok) {
          const errorBody = await response.text();
          // Only a known unsupported format warrants the same-provider retry.
          // Never include upstream bodies (which can echo prompts/secrets) in logs.
          retryWithoutFormat = useJson && response.status === 400 && /response_format|json_object|json mode/i.test(errorBody) && /unsupported|not supported|invalid|not available/i.test(errorBody);
        } else {
          const data = await response.json();
          const content = data?.choices?.[0]?.message?.content;
          if (typeof content === 'string' && content.trim()) return { text: content.trim().slice(0, 40000), provider: provider.name };
        }
      } catch { /* next provider; request and body consumption share a deadline */ }
      finally { clearTimeout(timer); }
      if (!retryWithoutFormat) break;
      useJson = false;
    }
  }
  throw Object.assign(new Error('ai_unavailable'), { code: 'ai_unavailable', status: 503 });
}

/** Extrae el primer objeto JSON de un texto (tolerante a fences y prosa). */
function extractJson(text) {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced && fenced[1], text];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.indexOf('{');
    const end = c.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    const slice = c.slice(start, end + 1);
    try { return JSON.parse(slice); } catch (e) { /* siguiente candidato */ }
  }
  return null;
}

/* ---------- CORS ---------- */
/* Nota: con el split de dominios (pizzago.online + app.pizzago.online)
   conviene restringir este origen; '*' se mantiene mientras existan
   tiendas con dominios propios. */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};
function withCors(res) { Object.entries(CORS_HEADERS).forEach(([k, v]) => res.setHeader(k, v)); }

/* ---------- Rate limit en memoria (best-effort por instancia) ----------
   Vercel puede reciclar la instancia → el contador se reinicia. Evita el
   abuso casual; para límites duros usar Redis/Upstash. */
const rlBuckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  if (rlBuckets.size > 5000) {
    for (const [k, b] of rlBuckets) if (b.reset < now) rlBuckets.delete(k);
  }
  let b = rlBuckets.get(key);
  if (!b || b.reset < now) {
    b = { count: 0, reset: now + windowMs };
    rlBuckets.set(key, b);
  }
  b.count += 1;
  return b.count <= max;
}
function clientIp(req) {
  // Último salto del x-forwarded-for: el proxy de confianza del entorno
  // (Vercel, nginx) añade la IP real al final; el primer salto es editable
  // por el cliente y acuñaba cuotas por IP a voluntad.
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') {
    const hops = xff.split(',').map(h => h.trim()).filter(Boolean);
    if (hops.length) return hops.at(-1);
  }
  return 'unknown';
}

export { verifyIdToken, GOD_EMAILS } from '../lib/auth.js';
export { FS_HOST, getSvcToken, fsGetDoc, fsRead, fsListDocs, fsCommit, fsCas, fsCreateDoc, fsPatchDoc, fsAuthHeaders, fsParseDoc, fsReadFields, fsReadValue, fsToFields, fsToValue } from '../lib/firestore.js';

export { llmChat, extractJson, withCors, rateLimit, clientIp };
