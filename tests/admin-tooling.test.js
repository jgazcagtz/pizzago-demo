import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDevServer } from '../tools/dev-server.js';

function request(server, path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path, ...options }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('local server serves public clean routes and denies repository, secret, archive, and helper exposure', async t => {
  const server = createDevServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const page = await request(server, '/admin');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.body, /id="login-view"/);
  for (const path of ['/.env.local', '/%2Eenv.local', '/.git/config', '/api/_shared', '/api/pizzago-source.zip', '/lib/secrets.js', '/firestore.rules', '/package.json', '/tests/admin-contracts.test.js', '/assets/%2e%2e%2f.env.local']) {
    assert.equal((await request(server, path)).status, 404, path);
  }
  assert.equal((await request(server, '/admin', { method: 'POST' })).status, 405);
  assert.equal((await request(server, '/', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await request(server, '/core.js', { method: 'HEAD' })).body, '');
});
