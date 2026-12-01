import test from 'node:test';
import assert from 'node:assert/strict';
import '../core.js';

const core = globalThis.PizzaGoCore;

/* ---------- política de transiciones de pedido ---------- */
test('order transition policy allows real flows and rejects jumps and reversals', () => {
  assert.equal(core.orderTransitionProblem('pending_review', 'preparing'), null);
  assert.equal(core.orderTransitionProblem('preparing', 'ready'), null);
  assert.equal(core.orderTransitionProblem('ready', 'completed'), null);
  assert.equal(core.orderTransitionProblem('completed', 'cancelled'), null);
  assert.equal(core.orderTransitionProblem('pending_payment', 'completed'), null, 'fulfillment is independent of payment');
  assert.equal(core.orderTransitionProblem('pending_review', 'completed'), null, 'a pending order can be closed directly');
  assert.equal(core.orderTransitionProblem('preparing', 'pending_review'), 'invalid_transition', 'no backwards hop');
  assert.equal(core.orderTransitionProblem('ready', 'preparing'), 'invalid_transition');
  assert.equal(core.orderTransitionProblem('cancelled', 'preparing'), 'invalid_transition');
  assert.equal(core.orderTransitionProblem('ready', 'invented'), 'invalid_status');
  assert.equal(core.allowedOrderTransitions('cancelled').length, 0);
});

test('legacy unknown statuses can still move to a known status', () => {
  assert.equal(core.orderTransitionProblem('legacy_state', 'preparing'), null);
  assert.deepEqual(core.allowedOrderTransitions('legacy_state'), core.FULFILLMENT_STATUSES);
});

/* ---------- zona horaria del negocio ---------- */
test('store timezone defaults safely and validates IANA identifiers', () => {
  assert.equal(core.storeTimezone({}), 'America/Mexico_City');
  assert.equal(core.storeTimezone({ timezone: 'America/Sao_Paulo' }), 'America/Sao_Paulo');
  assert.equal(core.storeTimezone({ timezone: 'Not/AZone' }), 'America/Mexico_City');
  assert.equal(core.storeTimezone({ timezone: 'x'.repeat(80) }), 'America/Mexico_City');
});

test('business day boundaries follow the store timezone, not the host clock', () => {
  // 2026-10-04 05:00 UTC = 2026-10-03 23:00 in Mexico City (UTC-6)
  const instant = new Date('2026-10-04T05:00:00Z').getTime();
  const start = core.tzDayStart('America/Mexico_City', new Date(instant));
  assert.equal(new Date(start).toISOString(), '2026-10-03T06:00:00.000Z', 'local midnight of Oct-3 CDMX is Oct-3 06:00Z');
  assert.equal(core.businessDayKey('America/Mexico_City', new Date(instant)), '2026-10-03');
  assert.equal(core.businessDayKey('America/Mexico_City', new Date('2026-10-04T07:00:00Z')), '2026-10-04');
  // Same instant in Tokyo is already the 4th: per-store, not per-browser.
  assert.equal(core.businessDayKey('Asia/Tokyo', new Date(instant)), '2026-10-04');
  const next = core.tzNextDayStart('America/Mexico_City', start);
  assert.equal(next - start, 86400000);
  assert.ok(next > instant);
});

test('tzDateFromInput parses report dates as store-local days', () => {
  const ms = core.tzDateFromInput('America/Mexico_City', '2026-10-04');
  assert.equal(new Date(ms).toISOString(), '2026-10-04T06:00:00.000Z');
  assert.ok(Number.isNaN(core.tzDateFromInput('America/Mexico_City', 'garbage')));
});

/* ---------- importes de formulario ---------- */
test('parseMoneyInput rejects invalid and non-finite values instead of coercing to zero', () => {
  assert.equal(core.parseMoneyInput('35'), 3500);
  assert.equal(core.parseMoneyInput('0'), 0);
  assert.equal(core.parseMoneyInput(''), null);
  assert.equal(core.parseMoneyInput('abc'), null);
  assert.equal(core.parseMoneyInput('-5'), null);
  assert.equal(core.parseMoneyInput('1e9'), null);
  assert.equal(core.parseMoneyInput('10.005'), null, 'more than two decimals is not money input');
});

/* ---------- motor de cupones (estado privado) ---------- */
const coupons = await import('../lib/coupons.js');

function fakeFirestore() {
  const docs = new Map();
  const read = async path => docs.get(path.join('/')) || null;
  const commit = async writes => {
    for (const w of writes) {
      const key = w.path.join('/');
      if (w.create && docs.has(key)) { const e = new Error('exists'); e.status = 409; e.code = 'database_already_exists'; throw e; }
    }
    for (const w of writes) {
      const key = w.path.join('/');
      if (w.updateTime && docs.get(key)?._updateTime !== w.updateTime) { const e = new Error('conflict'); e.status = 412; throw e; }
    }
    for (const w of writes) {
      const key = w.path.join('/');
      const previous = docs.get(key);
      docs.set(key, { ...w.data, _updateTime: 'v' + Math.random() });
      // masked update keeps untouched fields (like the real REST layer)
      if (previous && !w.create) docs.get(key).__merged = true;
    }
  };
  return { docs, read, commit };
}
const entry = { type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, minSubtotal: 0, maxUses: 1 };

test('legacy usage snapshot sanitizes public fields and heals partial data', () => {
  const healed = coupons.legacyUsageFromEntry({ uses: 0, redeemedBy: { 'u1': 2, 'bad uid!': 3, 'u2': 'x' } });
  assert.equal(healed.uses, 2, 'redeemedBy counts reconstruct uses when missing');
  assert.deepEqual(healed.redeemedBy, { u1: 2 });
  const clean = coupons.legacyUsageFromEntry({ uses: 5, redeemedBy: 'garbage' });
  assert.equal(clean.uses, 5);
});

test('concurrent last-use reservations admit exactly one checkout', async () => {
  const fs = fakeFirestore();
  const results = await Promise.allSettled([
    coupons.reserveCouponHold({ tenantId: 't', code: 'pizza10', attemptId: 'a1', userId: 'u1', maxUses: 1, entry }, fs),
    coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a2', userId: 'u2', maxUses: 1, entry }, fs)
  ]);
  const codes = results.map(r => r.status === 'fulfilled' ? 'ok' : r.reason.code);
  assert.deepEqual(codes.sort(), ['coupon_exhausted', 'ok']);
});

test('once-per-user claims block a second concurrent checkout by the same user', async () => {
  const fs = fakeFirestore();
  const once = { ...entry, maxUses: undefined, oncePerUser: true };
  const results = await Promise.allSettled([
    coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', oncePerUser: true, entry: once }, fs),
    coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a2', userId: 'u1', oncePerUser: true, entry: once }, fs)
  ]);
  const codes = results.map(r => r.status === 'fulfilled' ? 'ok' : r.reason.code);
  assert.deepEqual(codes.sort(), ['coupon_already_used', 'ok']);
});

test('settlement composes atomically, is replay-proof, and counts distinct customers', async () => {
  const fs = fakeFirestore();
  await coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', maxUses: 5, entry }, fs);
  const first = await coupons.couponSettleWrites({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', maxUses: 5, entry }, fs);
  assert.equal(first.skip, false);
  assert.equal(first.writes.length, 2, 'settlement record + counter update in ONE commit');
  await fs.commit(first.writes);
  const replay = await coupons.couponSettleWrites({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', entry }, fs);
  assert.equal(replay.skip, true, 'a replayed settlement never double counts');
  const state = fs.docs.get('couponState/t:PIZZA10');
  assert.equal(state.uses, 1);
  assert.equal(state.reserved, 0);
  assert.deepEqual(state.redeemedBy, { u1: 1 });
  const summary = await coupons.couponUsageSummary('t', [entry], fs);
  assert.equal(summary[0].distinctCustomers, 1);
  assert.equal(summary[0].uses, 1);
  assert.equal(summary[0].source, 'private');
});

test('expired holds are pruned lazily and free the capacity for a new checkout', async () => {
  const fs = fakeFirestore();
  const expired = { uses: 1, reserved: 1, claims: { u9: 1 }, redeemedBy: {}, holds: { old: { userId: 'u9', expiresAt: new Date(Date.now() - 1000).toISOString() } } };
  fs.docs.set('couponState/t:EXPIRE', { ...expired, _updateTime: 'v0' });
  const result = await coupons.reserveCouponHold({ tenantId: 't', code: 'EXPIRE', attemptId: 'fresh', userId: 'u9', maxUses: 2, entry: { ...entry, code: 'EXPIRE', maxUses: 2 } }, fs);
  assert.equal(result.reserved, true);
  const state = fs.docs.get('couponState/t:EXPIRE');
  assert.equal(state.reserved, 1, 'the expired hold no longer occupies capacity');
  assert.equal(state.holds.old, undefined);
});

test('release frees a held reservation and is idempotent', async () => {
  const fs = fakeFirestore();
  await coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', maxUses: 1, entry }, fs);
  assert.equal((await coupons.releaseCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1' }, fs)).released, true);
  assert.equal((await coupons.releaseCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1' }, fs)).released, false);
  const state = fs.docs.get('couponState/t:PIZZA10');
  assert.equal(state.reserved, 0);
  assert.deepEqual(state.claims, {});
  // capacity is back: a new checkout fits again
  await coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a2', userId: 'u2', maxUses: 1, entry }, fs);
});

test('a swept hold that settles later still counts the use and flags reconciliation', async () => {
  const fs = fakeFirestore();
  await coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', maxUses: 1, entry }, fs);
  // simula el vencimiento del hold (barrido) sin liberar el cupo mentalmente
  const state = fs.docs.get('couponState/t:PIZZA10');
  state.holds.a1.expiresAt = new Date(Date.now() - 1000);
  const second = await coupons.reserveCouponHold({ tenantId: 't', code: 'PIZZA10', attemptId: 'a2', userId: 'u2', maxUses: 1, entry }, fs);
  assert.equal(second.reserved, true, 'sweep freed the last use');
  // el pago del primer intento llega después: el uso se contabiliza y se marca
  const settle = await coupons.couponSettleWrites({ tenantId: 't', code: 'PIZZA10', attemptId: 'a1', userId: 'u1', maxUses: 1, entry }, fs);
  await fs.commit(settle.writes);
  assert.equal(fs.docs.get('couponState/t:PIZZA10').reconciliationRequired, true);
  assert.equal(fs.docs.get('couponState/t:PIZZA10').uses, 1);
});
