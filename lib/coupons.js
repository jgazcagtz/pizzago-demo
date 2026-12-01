/* ============================================================
   Estado privado de cupones: contadores y reservas autoritativas.
   ------------------------------------------------------------
   Las identidades de canje (redeemedBy) y los contadores de uso
   viven en documentos privados gestionados por el servidor, nunca
   en el documento público de la tienda. Un canje se reserva de
   forma atómica (CAS por updateTime) antes de aceptar el pago y se
   contabiliza en el MISMO commit que crea el pedido, de modo que
   un cobro exitoso nunca pierde su actualización de uso.

   Documento couponState/{tenantId:CODE}:
     { uses, reserved, claims:{uid:n}, redeemedBy:{uid:n},
       holds:{attemptId:{userId,expiresAt}}, reconciliationRequired? }
   Documento couponSettlements/{tenantId:CODE:attemptId} (create-only):
   registro idempotente de cada canje contabilizado.

   Contrato de ciclo de vida:
   · Reserva (inicio del checkout) → reserved+1, claims+1 (tope por usuario).
   · Contabilización (fulfill, mismo commit que el pedido) → uses+1,
     redeemedBy+1, reserved-1. Idempotente por registro de settlement.
   · Liberación (intento cancelado/fallido o vencido) → reserved-1.
   · Vencimiento: cada reserva cadena a las 24 h; la poda es perezosa
     (cada reserva/contabilización ignora y elimina holds vencidos).
   · Un reembolso NO devuelve uso del cupón: el descuento se consumió
     con un pedido real; la recuperación del pago es independiente.
   · Si un hold vencido se podó y el pago llegó después, el uso se
     contabiliza igual y el estado queda marcado reconciliationRequired.
   ============================================================ */
import '../core.js';
import { AppError } from './errors.js';
import { fsRead, fsCommit } from './firestore.js';

const { toMillis } = globalThis.PizzaGoCore;
// Las quotes expiran a los 15 min y el pago se captura justo después; 2 h
// cubre con holgura cualquier flujo del proveedor sin dejar que un checkout
// abandonado bloquee el último uso de un cupón limitado durante un día.
export const COUPON_HOLD_TTL_MS = 2 * 3600 * 1000;
const CONFLICTS = [409, 412];
const norm = code => String(code || '').trim().toUpperCase();
const uidKey = uid => (typeof uid === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(uid) ? uid : null);

export function couponStatePath(tenantId, code) { return ['couponState', tenantId + ':' + norm(code)]; }
export function couponSettlementPath(tenantId, code, attemptId) { return ['couponSettlements', tenantId + ':' + norm(code) + ':' + attemptId]; }

function plain(doc) { if (!doc) return {}; const { _updateTime, id, ...rest } = doc; return rest; }
function bump(map, key, delta) {
  const next = { ...(map || {}) }, k = uidKey(key);
  if (!k) return next;
  const value = (Number.isSafeInteger(next[k]) ? next[k] : 0) + delta;
  if (value > 0) next[k] = value; else delete next[k];
  return next;
}
function holdLive(hold, now) { return hold && typeof hold === 'object' && toMillis(hold.expiresAt) > now; }

/* Uso legado leído de la entrada pública (semilla antes de que exista
   estado privado). Sanea tipos y repara uses cuando solo hay redeemedBy. */
export function legacyUsageFromEntry(entry) {
  const redeemedBy = {};
  const source = entry && typeof entry === 'object' && entry.redeemedBy && typeof entry.redeemedBy === 'object' && !Array.isArray(entry.redeemedBy) ? entry.redeemedBy : {};
  for (const [uid, count] of Object.entries(source)) {
    const k = uidKey(uid);
    if (k && Number.isSafeInteger(count) && count > 0) redeemedBy[k] = count;
  }
  let uses = Number.isSafeInteger(entry?.uses) && entry.uses > 0 ? entry.uses : 0;
  if (!uses) uses = Object.values(redeemedBy).reduce((sum, n) => sum + n, 0);
  return { uses, reserved: 0, claims: {}, redeemedBy, holds: {} };
}

/* Poda perezosa de holds vencidos. Devuelve el estado saneado y el
   número liberado (pura; usada por reserva/contabilización). */
export function pruneHolds(state, now = Date.now()) {
  const holds = state?.holds && typeof state.holds === 'object' ? state.holds : {};
  const kept = {}; let released = 0;
  const claims = { ...(state?.claims || {}) };
  for (const [attemptId, hold] of Object.entries(holds)) {
    if (holdLive(hold, now)) kept[attemptId] = hold;
    else {
      released++;
      const k = uidKey(hold?.userId);
      if (k && claims[k]) { if (claims[k] > 1) claims[k] -= 1; else delete claims[k]; }
    }
  }
  const reserved = Object.values(kept).length;
  return { state: { ...state, holds: kept, claims, reserved }, released, reserved };
}
/* Uso en vivo (ignora holds vencidos aunque no se hayan podado). */
export function liveUsage(state, now = Date.now()) {
  const pruned = pruneHolds(state || {}, now);
  return { uses: Number.isSafeInteger(state?.uses) && state.uses > 0 ? state.uses : 0, reserved: pruned.reserved, claims: pruned.state.claims, redeemedBy: state?.redeemedBy && typeof state.redeemedBy === 'object' ? state.redeemedBy : {} };
}

async function readState(path, entry, read) {
  const doc = await read(path);
  return stateFrom(doc, entry);
}
function stateFrom(doc, entry) {
  return pruneHolds(doc ? { ...plain(doc) } : legacyUsageFromEntry(entry)).state;
}

function stateWrite(path, prior, next) {
  return { path, data: { ...next, updatedAt: new Date() }, ...(prior ? { updateTime: prior._updateTime } : { create: true }) };
}

/* Reserva atómica antes de aceptar un pago. Aplica los topes con el
   estado fresco en cada reintento: dos checkouts concurrentes al último
   uso no pueden pasar ambos. Idempotente por attemptId. */
export async function reserveCouponHold({ tenantId, code, attemptId, userId, maxUses, oncePerUser, entry }, deps = {}) {
  const read = deps.read || fsRead, commit = deps.commit || fsCommit;
  const now = deps.now || Date.now(), ttl = deps.holdTtlMs ?? COUPON_HOLD_TTL_MS;
  const normCode = norm(code);
  if (!normCode || typeof attemptId !== 'string' || !attemptId) throw new AppError('invalid_coupon');
  const path = couponStatePath(tenantId, normCode);
  for (let n = 0; n < 6; n++) {
    const doc = await read(path);
    const state = stateFrom(doc, entry);
    if (state.holds[attemptId]) return { reserved: true, idempotent: true };
    if (maxUses != null && state.uses + state.reserved >= maxUses) throw new AppError('coupon_exhausted', 409);
    const user = uidKey(userId);
    if (oncePerUser === true && user && ((state.claims[user] || 0) + (state.redeemedBy[user] || 0)) >= 1) throw new AppError('coupon_already_used', 409);
    const next = {
      ...state,
      reserved: state.reserved + 1,
      claims: user ? bump(state.claims, user, 1) : state.claims,
      holds: { ...state.holds, [attemptId]: { userId: user, createdAt: new Date(now), expiresAt: new Date(now + ttl) } }
    };
    try {
      await commit([stateWrite(path, doc, next)]);
      return { reserved: true };
    } catch (e) {
      if (!CONFLICTS.includes(e.status) || n === 5) throw e;
    }
  }
  throw new AppError('coupon_busy', 503);
}

/* Escrituras de contabilización para componer en el commit de fulfill
   (atomicidad pedido+uso). Devuelve { writes, skip } — skip cuando ya
   existe el registro de settlement (reintento/replay). */
export async function couponSettleWrites({ tenantId, code, attemptId, userId, maxUses, entry }, deps = {}) {
  const read = deps.read || fsRead;
  const now = deps.now || Date.now();
  const normCode = norm(code);
  if (!normCode || typeof attemptId !== 'string' || !attemptId) return { writes: [], skip: true };
  const settlementPath = couponSettlementPath(tenantId, normCode, attemptId);
  if (await read(settlementPath)) return { writes: [], skip: true };
  const path = couponStatePath(tenantId, normCode);
  const doc = await read(path);
  const state = stateFrom(doc, entry);
  const held = state.holds[attemptId] || null;
  const user = uidKey(userId ?? held?.userId);
  const uses = state.uses + 1;
  const next = {
    ...state,
    uses,
    reserved: held ? Math.max(0, state.reserved - 1) : state.reserved,
    redeemedBy: user ? bump(state.redeemedBy, user, 1) : state.redeemedBy,
    claims: held && user ? bump(state.claims, user, -1) : state.claims,
    holds: { ...state.holds }
  };
  delete next.holds[attemptId];
  // Compromisos totales contra el tope: un canje tardío tras barrido puede
  // exceder maxUses con holds vivos; se marca y nunca se auto-desmarca.
  if (maxUses != null && uses + next.reserved > maxUses) next.reconciliationRequired = true;
  return {
    skip: false,
    writes: [
      { path: settlementPath, create: true, data: { tenantId, code: normCode, attemptId, userId: user, at: new Date(now) } },
      stateWrite(path, doc, next)
    ]
  };
}

/* Contabilización independiente (útil fuera de fulfill). */
export async function settleCouponUse(params, deps = {}) {
  const commit = deps.commit || fsCommit;
  const { writes, skip } = await couponSettleWrites(params, deps);
  if (skip) return { settled: true, idempotent: true };
  for (let n = 0; n < 6; n++) {
    try { await commit(writes); return { settled: true }; }
    catch (e) {
      if (!CONFLICTS.includes(e.status) || n === 5) throw e;
      const retry = await couponSettleWrites(params, deps);
      if (retry.skip) return { settled: true, idempotent: true };
      writes.splice(0, writes.length, ...retry.writes);
    }
  }
  throw new AppError('coupon_busy', 503);
}

/* Liberación de una reserva (intento cancelado/fallido). Idempotente. */
export async function releaseCouponHold({ tenantId, code, attemptId }, deps = {}) {
  const read = deps.read || fsRead, commit = deps.commit || fsCommit;
  const normCode = norm(code);
  const path = couponStatePath(tenantId, normCode);
  for (let n = 0; n < 6; n++) {
    const doc = await read(path);
    if (!doc) return { released: false };
    const state = stateFrom(doc, null);
    const held = state.holds[attemptId];
    if (!held) return { released: false };
    const user = uidKey(held.userId);
    const holds = { ...state.holds }; delete holds[attemptId];
    const next = { ...state, reserved: Math.max(0, state.reserved - 1), claims: user ? bump(state.claims, user, -1) : state.claims, holds };
    try { await commit([stateWrite(path, doc, next)]); return { released: true }; }
    catch (e) { if (!CONFLICTS.includes(e.status) || n === 5) throw e; }
  }
  throw new AppError('coupon_busy', 503);
}

/* Resumen para el dueño (sin exponer identidades de clientes). */
export async function couponUsageSummary(tenantId, promos, deps = {}) {
  const read = deps.read || fsRead;
  const now = deps.now || Date.now();
  const entries = (Array.isArray(promos) ? promos : []).filter(p => p && typeof p === 'object' && p.type === 'coupon');
  const rows = await Promise.all(entries.map(async entry => {
    const code = norm(entry.code);
    const doc = await read(couponStatePath(tenantId, code));
    const usage = liveUsage(doc ? { ...plain(doc) } : legacyUsageFromEntry(entry), now);
    return {
      code, maxUses: Number.isSafeInteger(entry.maxUses) ? entry.maxUses : null,
      oncePerUser: entry.oncePerUser === true,
      uses: usage.uses, reserved: usage.reserved,
      distinctCustomers: Object.keys(usage.redeemedBy || {}).length,
      source: doc ? 'private' : 'legacy',
      reconciliationRequired: doc?.reconciliationRequired === true
    };
  }));
  return rows;
}
