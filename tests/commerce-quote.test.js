import { test } from 'node:test';
import assert from 'node:assert/strict';
import { couponDiscount, deliveryTerms } from '../lib/commerce.js';
import '../core.js';

const COUPON = entry => ({ type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, ...entry });
const { couponProblem, splitCoupons } = globalThis.PizzaGoCore;

test('coupon percent discount is computed server-side from the subtotal', () => {
  const coupon = couponDiscount([COUPON({})], 'pizza10', 25000);
  assert.equal(coupon.code, 'PIZZA10');
  assert.equal(coupon.discountMinor, 2500);
});

test('coupon lookup ignores case and surrounding spaces', () => {
  assert.equal(couponDiscount([COUPON({})], '  pizza10 ', 25000).discountMinor, 2500);
});

test('coupon with empty request returns no discount', () => {
  assert.equal(couponDiscount([COUPON({})], '', 25000), null);
  assert.equal(couponDiscount([COUPON({})], undefined, 25000), null);
  assert.equal(couponDiscount([], '', 25000), null);
});

test('unknown, inactive and malformed coupons are rejected', () => {
  assert.throws(() => couponDiscount([COUPON({})], 'NOPE', 25000), /invalid_coupon/);
  assert.throws(() => couponDiscount([COUPON({ active: false })], 'PIZZA10', 25000), /invalid_coupon/);
  assert.throws(() => couponDiscount([COUPON({ kind: 'percent', value: 95 })], 'PIZZA10', 25000), /invalid_coupon/);
  assert.throws(() => couponDiscount([COUPON({ kind: 'mystery', value: 10 })], 'PIZZA10', 25000), /invalid_coupon/);
  assert.throws(() => couponDiscount('not-a-list', 'PIZZA10', 25000), /invalid_coupon/);
});

test('fixed coupons never exceed the subtotal', () => {
  const coupon = couponDiscount([COUPON({ kind: 'fixed', value: 50 })], 'PIZZA10', 2000);
  assert.equal(coupon.discountMinor, 2000);
});

test('coupon below its minimum throws coupon_min_not_met', () => {
  assert.throws(() => couponDiscount([COUPON({ minSubtotal: 300 })], 'PIZZA10', 200), /coupon_min_not_met/);
});

test('pickup mode has no delivery terms', () => {
  assert.equal(deliveryTerms({ deliveryEnabled: true, deliveryFee: 35, deliveryMinOrder: 200 }, 'pickup', ''), null);
  assert.equal(deliveryTerms({ deliveryEnabled: true }, undefined, 'Some address 123'), null);
});

test('delivery requires an enabled branch', () => {
  assert.throws(() => deliveryTerms({ deliveryEnabled: false }, 'delivery', 'Calle Falsa 123, Centro'), /delivery_unavailable/);
  assert.throws(() => deliveryTerms(null, 'delivery', 'Calle Falsa 123, Centro'), /delivery_unavailable/);
});

test('delivery address is validated, trimmed and collapsed', () => {
  const terms = deliveryTerms({ deliveryEnabled: true, deliveryFee: 35, deliveryMinOrder: 200 }, 'delivery', '   Calle   Falsa 123   Centro  ');
  assert.equal(terms.address, 'Calle Falsa 123 Centro');
  assert.equal(terms.feeMinor, 3500);
  assert.equal(terms.minOrderMinor, 20000);
  assert.throws(() => deliveryTerms({ deliveryEnabled: true }, 'delivery', 'corta'), /delivery_address_required/);
  assert.throws(() => deliveryTerms({ deliveryEnabled: true }, 'delivery', 'x'.repeat(301)), /delivery_address_required/);
});

test('delivery fee defaults to zero when the branch does not set one', () => {
  const terms = deliveryTerms({ deliveryEnabled: true }, 'delivery', 'Av. Siempre Viva 742, Centro');
  assert.equal(terms.feeMinor, 0);
  assert.equal(terms.minOrderMinor, 0);
});

test('coupon shape contract: percent is capped at 1–90 like the server discount math', () => {
  assert.equal(couponProblem(COUPON({})), null);
  assert.equal(couponProblem(COUPON({ value: 1 })), null);
  assert.equal(couponProblem(COUPON({ value: 90 })), null);
  for (const bad of [{ value: 0 }, { value: 90.5 }, { value: 91 }, { value: 'mucho' }]) assert.equal(couponProblem(COUPON(bad)), 'invalid_coupon');
  assert.equal(couponProblem(COUPON({ kind: 'fixed', value: 50 })), null);
  for (const bad of [{ kind: 'mystery' }, { code: 'CON ESPACIO' }, { code: '' }, { label: 'x'.repeat(81) }, { maxUses: 0 }, { maxUses: 1.5 }, { expiresAt: 'ayer' }, { type: 'promo' }]) assert.equal(couponProblem(COUPON(bad)), 'invalid_coupon');
  assert.equal(couponProblem(COUPON({ expiresAt: '2036-01-01T00:00:00.000Z', maxUses: 10, minSubtotal: 200, label: 'ok' })), null);
});

test('expired coupons stop quoting with a dedicated error code', () => {
  const coupon = COUPON({ expiresAt: '2026-01-01T00:00:00.000Z' });
  assert.throws(() => couponDiscount([coupon], 'PIZZA10', 25000, { now: Date.parse('2026-09-26') }), /expired_coupon/);
  assert.equal(couponDiscount([coupon], 'PIZZA10', 25000, { now: Date.parse('2025-12-31') }).discountMinor, 2500);
});

test('exhausted coupons (maxUses reached) are rejected; unused ones still work', () => {
  assert.throws(() => couponDiscount([COUPON({ maxUses: 10, uses: 10 })], 'PIZZA10', 25000), /coupon_exhausted/);
  assert.equal(couponDiscount([COUPON({ maxUses: 10, uses: 9 })], 'PIZZA10', 25000).discountMinor, 2500);
  assert.equal(couponDiscount([COUPON({ maxUses: 10 })], 'PIZZA10', 25000).discountMinor, 2500);
});

test('once-per-user coupons reject only customers who already redeemed them', () => {
  const coupon = COUPON({ oncePerUser: true, redeemedBy: { 'user-a': 1 } });
  assert.throws(() => couponDiscount([coupon], 'PIZZA10', 25000, { userId: 'user-a' }), /coupon_already_used/);
  assert.equal(couponDiscount([coupon], 'PIZZA10', 25000, { userId: 'user-b' }).discountMinor, 2500);
  // sin identidad (invitado) el tope no puede aplicarse; el estado queda registrado en redeemedBy
  assert.equal(couponDiscount([coupon], 'PIZZA10', 25000).discountMinor, 2500);
});

test('splitCoupons separates promo cards from coupons so the copilot cannot delete them', () => {
  const promos = [
    { id: 'ai0', title: '2x1', sub: 'martes' },
    COUPON({ code: 'PIZZA10', maxUses: 100, uses: 3, redeemedBy: { 'user-a': 1 } }),
    { id: 'ai1', title: 'Verano', sub: 'julio' },
    { type: 'coupon', code: 'FREESHIP', kind: 'fixed', value: 50, active: false }
  ];
  const { cards, coupons } = splitCoupons(promos);
  assert.deepEqual(cards.map(c => c.id), ['ai0', 'ai1']);
  assert.deepEqual(coupons.map(c => c.code), ['PIZZA10', 'FREESHIP']);
  // sin cupones previos no se inventa nada
  assert.deepEqual(splitCoupons([{ id: 'ai0' }]).coupons, []);
  assert.deepEqual(splitCoupons(null).cards, []);
});
