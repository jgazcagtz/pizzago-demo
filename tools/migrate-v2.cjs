// Resumable, compare-and-swap migration using the operator's existing Firebase CLI login.
// No new project or database is created. Dry-run is the default.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const auth = require('firebase-tools/lib/auth.js');
const { Client } = require('firebase-tools/lib/apiv2.js');
const project = process.env.FIREBASE_PROJECT_ID;
if (!project || !/^[a-z][a-z0-9-]{4,62}$/.test(project)) throw Error('Set FIREBASE_PROJECT_ID explicitly before migration.');
const apply = process.argv.includes('--apply');
const account = auth.getGlobalDefaultAccount();
if (!account) throw Error('Sign in with the Firebase CLI first.');
auth.setRefreshToken(account.tokens.refresh_token);
const api = new Client({ urlPrefix: 'https://firestore.googleapis.com' });
const prefix = `/v1/projects/${project}/databases/(default)/documents`;
const backup = path.resolve(process.env.PIZZAGO_BACKUP_DIR || 'output/preflight', `migration-${Date.now()}`);
fs.mkdirSync(backup, { recursive: true });
async function request(method, endpoint, body) { return (await api.request({ method, path: endpoint, ...(body ? { body } : {}), skipLog: { body: true, resBody: true } })).body; }
async function list(collection) {
  let pageToken, docs = [];
  do { const data = await request('GET', prefix + '/' + collection + '?pageSize=1000' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '')); docs.push(...(data.documents || [])); pageToken = data.nextPageToken; } while (pageToken);
  return docs;
}
const val = v => v?.stringValue ?? v?.integerValue ?? v?.doubleValue ?? v?.timestampValue ?? v?.booleanValue ?? null;
function timestamp(v) {
  if (v?.timestampValue) return v;
  let t;
  if (v?.mapValue) { const fields = v.mapValue.fields; t = Number(val(fields.seconds || fields._seconds)) * 1000; }
  else { const s = val(v); t = typeof s === 'string' && !/^\d+$/.test(s) ? Date.parse(s) : Number(s); }
  return Number.isFinite(t) && t > 0 ? { timestampValue: new Date(t).toISOString() } : null;
}
const str = value => ({ stringValue: value });
const integer = value => ({ integerValue: String(value) });
async function main() {
  const report = { project, apply, collections: {}, updates: 0, ambiguousOrders: 0, invalidTimestamps: 0, privateStores: 0 };
  for (const collection of ['stores','storePrivate','orders','aiChats','licenses','codeSales','payments','codePayments','settings','menu','branches','users']) {
    const docs = await list(collection);
    fs.writeFileSync(path.join(backup, collection + '.json'), JSON.stringify(docs));
    report.collections[collection] = docs.length;
    if (!['orders','stores','aiChats'].includes(collection)) continue;
    for (const doc of docs) {
      const fields = doc.fields || {}, updated = {}, remove = [], writes = [];
      if (collection === 'orders') {
        if (!fields.tenantId || val(fields.tenantId) === null) updated.tenantId = str('demo');
        if (!fields.userId) updated.userId = { nullValue: null };
        // Missing historical currency cannot safely be inferred from today's store settings.
        if (!fields.currency) updated.currencyReviewRequired = { booleanValue: true };
        if (!fields.paymentStatus) updated.paymentStatus = str('unknown');
        if (!fields.totalMinor && Number.isFinite(Number(val(fields.total))) && fields.total) updated.totalMinor = integer(Math.round(Number(val(fields.total)) * 100));
        if (!fields.paymentReference && !fields.checkoutAttemptId) {
          report.ambiguousOrders++;
          if (!fields.reconciliationRequired) updated.reconciliationRequired = { booleanValue: true };
          if (!fields.migrationReview) updated.migrationReview = str('Legacy payment evidence requires review. Existing fulfillment and financial fields preserved.');
        }
      }
      for (const field of collection === 'orders' ? ['timestamp','lastUpdated'] : ['createdAt','updatedAt']) {
        if (fields[field] && !fields[field].timestampValue) { const t = timestamp(fields[field]); if (t) updated[field] = t; else report.invalidTimestamps++; }
      }
      if (collection === 'stores') {
        const privateFields = {};
        for (const key of ['ownerEmail','licenseCode','activeUntilLicense']) if (fields[key]) { privateFields[key] = fields[key]; remove.push(key); }
        if (Object.keys(privateFields).length) {
          report.privateStores++;
          const name = doc.name.replace('/stores/', '/storePrivate/');
          // Masked upsert preserves any existing private integration/billing fields.
          writes.push({ update: { name, fields: privateFields }, updateMask: { fieldPaths: Object.keys(privateFields) } });
        }
      }
      const keys = [...Object.keys(updated), ...remove];
      if (!keys.length) continue;
      writes.push({ update: { name: doc.name, fields: updated }, updateMask: { fieldPaths: keys }, currentDocument: { updateTime: doc.updateTime } });
      report.updates++;
      if (apply) await request('POST', prefix + ':commit', { writes });
    }
  }
  const manifests = fs.readdirSync(backup).map(name => ({ name, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(backup,name))).digest('hex') }));
  fs.writeFileSync(path.join(backup,'manifest.json'),JSON.stringify({report,manifests},null,2));
  console.log(JSON.stringify({ ...report, backup }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
