import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import handler from '../api/route.js';

function response() {
  return { code: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(v) { this.code = v; return this; }, json(v) { this.body = v; return this; } };
}
test('API dispatch rejects duplicate, object and inherited endpoints', async () => {
  for (const endpoint of [['checkout','config'], { toString: () => 'config' }, '__proto__', 'constructor', undefined]) {
    const req = Readable.from([]); Object.assign(req, { method: 'GET', query: { endpoint }, headers: {} });
    const res = response(); await handler(req, res);
    assert.ok([400,404].includes(res.code));
  }
});
test('API enforces JSON and bounded request size before dispatch', async () => {
  for (const [body, status] of [['{broken', 400], ['x'.repeat(1000001), 413]]) {
    const req = Readable.from([Buffer.from(body)]); Object.assign(req, { method: 'POST', query: { endpoint: 'checkout' }, headers: {} });
    const res = response(); await handler(req, res); assert.equal(res.code, status);
  }
});
test('public configuration exposes only Firebase Web configuration fields', async () => {
  const previous = process.env.FIREBASE_CONFIG_JSON;
  try {
    process.env.FIREBASE_CONFIG_JSON = JSON.stringify({ projectId: 'demo-pizzago', apiKey: 'public-test-key', private_key: 'test-private-value', client_email: 'private@example.com' });
    const res = response(); await handler({ method: 'GET', query: { endpoint: 'config' }, headers: {} }, res);
    assert.deepEqual(res.body.firebaseConfig, { apiKey: 'public-test-key', projectId: 'demo-pizzago' });
  } finally { if (previous === undefined) delete process.env.FIREBASE_CONFIG_JSON; else process.env.FIREBASE_CONFIG_JSON = previous; }
});
