import test from 'node:test';
import assert from 'node:assert/strict';
import { llmChat } from '../server/_shared.js';
import { deadlineAt, remainingMs, runWithDeadline, requestTimeout } from '../lib/deadline.js';
import { jsonFetch } from '../lib/errors.js';

function isolate(t) {
  const before = { fetch: global.fetch, cerebras: process.env.CEREBRAS_API_KEY, deepseek: process.env.DEEPSEEK_API_KEY };
  process.env.CEREBRAS_API_KEY = 'test-cerebras';
  process.env.DEEPSEEK_API_KEY = 'test-deepseek';
  t.after(() => {
    global.fetch = before.fetch;
    for (const [key, value] of [['CEREBRAS_API_KEY', before.cerebras], ['DEEPSEEK_API_KEY', before.deepseek]]) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
}
test('same-provider JSON fallback occurs only for unsupported format', async t => {
  isolate(t); const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    if (calls.length === 1) return new Response('response_format json_object is not supported', { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"message":"ok"}' } }] }));
  };
  const result = await llmChat({ messages: [] });
  assert.equal(result.provider, 'cerebras');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, calls[1].url);
  assert.equal(calls[1].body.response_format, undefined);
});
test('authorization errors use the next provider without repeated same-provider calls or exposed body', async t => {
  isolate(t); const calls = [];
  global.fetch = async url => { calls.push(String(url)); return new Response('secret echoed body and private customer message', { status: 401 }); };
  await assert.rejects(llmChat({ messages: [] }), e => e.code === 'ai_unavailable' && !e.message.includes('secret'));
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0], calls[1]);
});
test('LLM timeout covers response body consumption and stops fallback at the shared budget', async t => {
  isolate(t); let calls = 0;
  global.fetch = async (_url, options) => {
    calls++;
    return { ok: true, json: () => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })), { once: true })) };
  };
  const start = Date.now();
  await assert.rejects(llmChat({ messages: [], deadlineAt: start + 35 }));
  assert.equal(calls, 1);
  assert.ok(Date.now() - start < 500);
});
test('HTTP helpers obey the async request deadline', async t => {
  isolate(t);
  global.fetch = async (_url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })), { once: true }));
  const start = Date.now();
  await assert.rejects(runWithDeadline(start + 30, () => jsonFetch('https://mock.invalid', {}, 12000)), e => e.status === 504);
  assert.ok(Date.now() - start < 500);
});
test('async deadlines are isolated and expired work fails before another network call', async () => {
  const now = Date.now();
  const values = await Promise.all([runWithDeadline(now + 5000, async () => { await Promise.resolve(); return deadlineAt(); }), runWithDeadline(now + 10000, async () => { await Promise.resolve(); return deadlineAt(); })]);
  assert.deepEqual(values, [now + 5000, now + 10000]);
  runWithDeadline(now - 1, () => { assert.equal(remainingMs(), 0); assert.throws(() => requestTimeout(), /request_deadline_exceeded/); });
});
