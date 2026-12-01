import { AppError, jsonFetch } from './errors.js';
import crypto from 'node:crypto';
export const GOD_EMAILS = ['superadmin@pizzago.com', 'admin@pizzago.com'];
export async function verifyIdToken(token) {
  if (typeof token !== 'string' || !token || token.length > 6000) return null;
  if (!process.env.FIREBASE_API_KEY) throw new AppError('auth_not_configured', 503);
  try {
    const d = await jsonFetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(process.env.FIREBASE_API_KEY), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }) });
    const u = d.users?.[0];
    return u ? { uid: u.localId, email: (u.email || '').toLowerCase(), emailVerified: u.emailVerified === true } : null;
  } catch (e) { if ([400, 401, 403].includes(e.detail?.status)) return null; throw e; }
}
export async function requireUser(req, verified = false) {
  const user = await verifyIdToken(req.headers.authorization?.replace(/^Bearer /i, ''));
  if (!user) throw new AppError('authentication_required', 401);
  if (verified && !user.emailVerified) throw new AppError('email_verification_required', 403);
  return user;
}
export function isGod(user) { return user?.emailVerified && GOD_EMAILS.includes(user.email); }
export async function requireOwner(req, tenantId) {
  const user = await requireUser(req, true);
  if (!isGod(user) && user.uid !== tenantId) throw new AppError('forbidden', 403);
  return user;
}
/* Operadores de pedidos: dueño de la tienda, administrador de plataforma y
   personal de demo (solo la tienda demo). Mismo contrato que las reglas. */
export async function requireOperator(req, tenantId) {
  const user = await requireUser(req, true);
  if (!isGod(user) && user.uid !== tenantId && !(user.email === 'employee@pizzago.com' && tenantId === 'demo')) throw new AppError('forbidden', 403);
  return user;
}
export const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
export const randomId = () => crypto.randomBytes(24).toString('hex');
export function trustedMutation(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin) { let url; try { url = new URL(origin); } catch { throw new AppError('invalid_origin', 403); }
    if (url.host !== host) throw new AppError('invalid_origin', 403);
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new AppError('invalid_origin', 403);
}
