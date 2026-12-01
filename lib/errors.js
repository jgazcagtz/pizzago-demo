import crypto from 'node:crypto';
import { requestTimeout } from './deadline.js';
export class AppError extends Error {
  constructor(code, status = 400, detail) { super(code); this.code = code; this.status = status; this.detail = detail; }
}
export function fail(code, status = 400) { throw new AppError(code, status); }
export function safeError(res, error) {
  const correlationId = crypto.randomUUID();
  const status = Number(error.status) || 503;
  console.error(JSON.stringify({ correlationId, code: error.code || 'service_unavailable', status }));
  return res.status(status >= 400 && status <= 599 ? status : 503).json({ error: error.code || 'service_unavailable', correlationId, retryable: status >= 500 });
}
export function bodyOf(req) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') { if (body.length > 100000) fail('request_too_large', 413); try { body = JSON.parse(body); } catch { fail('invalid_json'); } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_request');
  return body;
}
export async function jsonFetch(url, options = {}, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeout(timeout));
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new AppError('upstream_error', res.status === 429 ? 429 : 503, { status: res.status, code: json.error?.status || json.error?.code || json.name });
    return json;
  } catch (e) { if (e.name === 'AbortError') throw new AppError('upstream_timeout', 504); throw e; }
  finally { clearTimeout(timer); }
}
