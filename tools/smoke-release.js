// Read-only HTTP checks for an already deployed candidate or production domain.
import assert from 'node:assert/strict';
const bases = process.argv.slice(2);
if (!bases.length) throw Error('Usage: node tools/smoke-release.js https://your-domain');
const paths = [
  ['/', 200, 'text/html'], ['/tienda', 200, 'text/html'], ['/kb', 200, 'text/html'], ['/privacy', 200, 'text/html'],
  ['/admin.js', 200, 'javascript'], ['/admin-i18n.js', 200, 'javascript'], ['/script.js', 200, 'javascript'], ['/core.js', 200, 'javascript'], ['/analytics.js', 200, 'javascript'],
  ['/assets/logo.jpg', 200, 'image/'], ['/robots.txt', 200, 'text/plain'], ['/sitemap.xml', 200, 'xml'],
  ['/api/config', 200, 'application/json'], ['/api/checkout?attemptId=invalid', 400, 'application/json'],
  ['/api/integrations', 401, 'application/json'], ['/api/download-code?token=invalid', 400, 'application/json'],
  // The all-zero fixture has never been issued. Its 404 also proves the private ZIP
  // was readable and the server reached the entitlement lookup instead of failing.
  ['/api/download-code?token=' + '0'.repeat(40), 404, 'application/json']
];
for (const input of bases) {
  const base = new URL(input); assert.equal(base.protocol, 'https:');
  for (const [route, status, type] of paths) {
    const response = await fetch(new URL(route, base), { signal: AbortSignal.timeout(25000) });
    assert.equal(response.status, status, `${base.host}${route}: status`);
    assert.ok(response.headers.get('content-type')?.includes(type), `${route}: content type`);
    if (route === '/api/config') {
      const data = await response.json(); assert.ok(data.firebaseConfig?.projectId && data.firebaseConfig?.appId);
      assert.equal(Object.hasOwn(data.firebaseConfig, 'private_key'), false);
    }
  }
  for (const route of ['/api/pizzago-source.zip','/server/_shared.js','/lib/firestore.js','/.env','/firestore.rules','/package.json']) {
    const response = await fetch(new URL(route, base), { signal: AbortSignal.timeout(25000) });
    assert.ok([400,403,404].includes(response.status), `${route}: private asset must be denied`);
  }
  console.log(`${base.origin}: ${paths.length + 6} HTTP checks passed`);
}
