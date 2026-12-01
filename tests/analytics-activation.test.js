import test from 'node:test';
import assert from 'node:assert/strict';

/* Medición de activación (M5): eventos mínimos detrás del mismo mecanismo de
   consentimiento, sin duplicados por snapshot, sin PII y sin emitir nada
   antes del consentimiento. Ejecuta el analytics.js real del repo. */

const moduleUrl = new URL('../analytics.js', import.meta.url).href;
let run = 0;

async function loadAnalytics({ consent = null, measurementId = null } = {}) {
  const dataLayer = [];
  const appended = [];
  globalThis.window = globalThis;
  globalThis.dataLayer = undefined;
  globalThis.location = { origin: 'https://pizzago.test', pathname: '/' };
  globalThis.localStorage = { getItem: () => consent, setItem() {} };
  globalThis.document = {
    documentElement: { lang: 'es' },
    createElement: () => ({ style: {}, append() {}, appendChild() {}, querySelector: () => null, setAttribute() {}, addEventListener() {} }),
    head: { appendChild: node => appended.push(node) },
    body: { append() {} },
    addEventListener() {},
  };
  globalThis.addEventListener = () => {};
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ analyticsMeasurementId: measurementId }) });
  run += 1;
  await import(moduleUrl + '?run=' + run);
  await new Promise(resolve => setTimeout(resolve, 0));   // la promesa de /api/config
  return {
    dataLayer,
    events: () => (globalThis.dataLayer || []).filter(entry => entry[0] === 'event').map(entry => [entry[1], entry[2]]),
    gtagDefined: typeof globalThis.gtag === 'function',
    appended,
  };
}

test('without consent no measurement starts and activation events are dropped', async () => {
  const api = await loadAnalytics({ consent: null, measurementId: 'G-TEST1234' });
  assert.equal(api.gtagDefined, false, 'gtag is never installed without consent');
  assert.deepEqual(api.events(), []);
  assert.equal(window.PizzaGoAnalytics.event('preview_intent'), false);
  assert.equal(api.appended.length, 0, 'the GA script tag is never injected without consent');
});

test('with denied consent nothing fires; with granted consent the page view fires once', async () => {
  const denied = await loadAnalytics({ consent: 'denied', measurementId: 'G-TEST1234' });
  assert.equal(denied.gtagDefined, false);
  assert.equal(window.PizzaGoAnalytics.event('preview_intent'), false);
  const granted = await loadAnalytics({ consent: 'granted', measurementId: 'G-TEST1234' });
  assert.equal(granted.gtagDefined, true);
  const names = granted.events().map(([name]) => name);
  assert.deepEqual(names.filter(name => name === 'page_view'), ['page_view']);
});

test('activation events fire once per session per step and reject unknown names, steps and reasons', async () => {
  const api = await loadAnalytics({ consent: 'granted', measurementId: 'G-TEST1234' });
  assert.equal(window.PizzaGoAnalytics.event('activation_step_done', { step: 'product' }), true);
  assert.equal(window.PizzaGoAnalytics.event('activation_step_done', { step: 'product' }), false, 'snapshot refreshes never duplicate a milestone');
  assert.equal(window.PizzaGoAnalytics.event('activation_step_done', { step: 'branch' }), true);
  assert.equal(window.PizzaGoAnalytics.event('activation_completed'), true);
  assert.equal(window.PizzaGoAnalytics.event('activation_completed'), false);
  assert.equal(window.PizzaGoAnalytics.event('first_paid_order_verified'), true);
  assert.equal(window.PizzaGoAnalytics.event('not_a_real_event'), false);
  assert.equal(window.PizzaGoAnalytics.event('activation_step_done', { step: 'email' }), false, 'unknown steps are rejected');
  assert.equal(window.PizzaGoAnalytics.event('activation_blocked', { reason: 'send_me_everything' }), false, 'unknown reasons are rejected');
  assert.equal(window.PizzaGoAnalytics.event('activation_blocked', { reason: 'branches_unavailable' }), true);
});

test('event payloads carry only the whitelisted keys — never content or identifiers', async () => {
  const api = await loadAnalytics({ consent: 'granted', measurementId: 'G-TEST1234' });
  window.PizzaGoAnalytics.event('activation_blocked', { reason: 'orders_listener', email: 'x@example.invalid', storeId: 'store-123', token: 'secret' });
  window.PizzaGoAnalytics.event('activation_step_done', { step: 'preview', message: 'free text', form: { phone: '55' } });
  const relevant = api.events().filter(([name]) => name !== 'page_view');
  for (const [name, payload] of relevant) {
    const keys = Object.keys(payload || {});
    assert.ok(keys.every(key => ['step', 'reason'].includes(key)), `${name}: only step/reason travel, got ${keys.join(',')}`);
  }
  const serialized = JSON.stringify(api.events());
  assert.doesNotMatch(serialized, /x@example\.invalid|store-123|secret|free text/);
});
