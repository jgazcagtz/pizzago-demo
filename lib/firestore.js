import { AppError } from './errors.js';
import { requestTimeout } from './deadline.js';

export const FS_HOST = 'https://firestore.googleapis.com';
const project = () => {
  const id = process.env.FIREBASE_PROJECT_ID;
  if (!id || !/^[a-z][a-z0-9-]{4,62}$/.test(id)) throw new AppError('database_project_not_configured', 503);
  return id;
};
const prefix = () => `projects/${project()}/databases/(default)/documents`;
const validParts = parts => parts.map(p => {
  const s = String(p);
  if (!s || s.length > 1500 || s.includes('/') || s === '.' || s === '..') throw new AppError('invalid_document_path');
  return s;
});
let serviceToken, serviceExpiry = 0, servicePending;
export async function getSvcToken() {
  if (process.env.FIRESTORE_EMULATOR_HOST && process.env.NODE_ENV !== 'production') return 'owner';
  if (serviceToken && serviceExpiry > Date.now() + 60000) return serviceToken;
  if (servicePending) return servicePending;
  servicePending = (async () => {
    const { FIREBASE_SVC_EMAIL: email, FIREBASE_SVC_PASSWORD: password, FIREBASE_API_KEY: apiKey } = process.env;
    if (!email || !password || !apiKey) throw new AppError('service_not_configured', 503);
    const result = await request(new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(apiKey)), { method: 'POST', body: JSON.stringify({ email, password, returnSecureToken: true }) });
    if (!result.idToken) throw new AppError('service_auth_failed', 503);
    serviceToken = result.idToken; serviceExpiry = Date.now() + Number(result.expiresIn || 3600) * 1000;
    return serviceToken;
  })();
  try { return await servicePending; } finally { servicePending = null; }
}
export async function fsAuthHeaders() { return { Authorization: 'Bearer ' + await getSvcToken() }; }
async function request(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeout(12000));
  try {
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers }, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      // Firestore REST encodes failed compare-and-set preconditions as HTTP 400.
      // Give every optimistic transaction the same retryable conflict contract.
      const upstream = data.error?.status;
      const status = upstream === 'FAILED_PRECONDITION' ? 412 : ['ABORTED', 'ALREADY_EXISTS'].includes(upstream) ? 409 : response.status;
      throw new AppError('database_' + (upstream || response.status).toString().toLowerCase(), status, { upstream });
    }
    return data;
  } catch (e) { if (e.name === 'AbortError') throw new AppError('database_timeout', 504); throw e; }
  finally { clearTimeout(timer); }
}
function urlFor(parts = [], suffix = '') {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (emulator && process.env.NODE_ENV === 'production') throw new AppError('invalid_database_configuration', 503);
  if (emulator && !/^(localhost|127\.0\.0\.1):\d+$/.test(emulator)) throw new AppError('invalid_emulator_host');
  return new URL('/v1/' + prefix() + (parts.length ? '/' + validParts(parts).map(encodeURIComponent).join('/') : '') + suffix, emulator ? 'http://' + emulator : FS_HOST);
}
export function fsReadValue(v) {
  if (!v || 'nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) return fsReadFields(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsReadValue);
  return null;
}
export function fsReadFields(fields) { return Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, fsReadValue(v)])); }
export function fsParseDoc(doc) {
  if (!doc?.name) return null;
  const result = { ...fsReadFields(doc.fields), id: doc.name.split('/').pop() };
  Object.defineProperty(result, '_updateTime', { value: doc.updateTime, enumerable: false });
  return result;
}
export function fsToValue(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number' && Number.isFinite(v)) return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsToValue) } };
  if (v && typeof v === 'object') return { mapValue: { fields: fsToFields(v) } };
  throw new AppError('invalid_document_value');
}
export function fsToFields(data) { return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, fsToValue(v)])); }
export async function fsRead(parts) {
  try { return fsParseDoc(await request(urlFor(parts), { headers: await fsAuthHeaders() })); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
export const fsGetDoc = fsRead;
export async function fsListDocs(parts, { pageSize = 100, pageToken } = {}) {
  const url = urlFor(typeof parts === 'string' ? [parts] : parts);
  url.searchParams.set('pageSize', String(Math.min(300, pageSize)));
  if (pageToken) url.searchParams.set('pageToken', pageToken);
  const result = await request(url, { headers: await fsAuthHeaders() });
  return { documents: (result.documents || []).map(fsParseDoc), nextPageToken: result.nextPageToken || null };
}
export async function fsAllDocs(parts) {
  const documents = []; let pageToken;
  do { const page = await fsListDocs(parts, { pageToken }); documents.push(...page.documents); pageToken = page.nextPageToken; } while (pageToken);
  return documents;
}
export async function fsCommit(writes) {
  if (!writes.length || writes.length > 400) throw new AppError('invalid_commit');
  const encoded = writes.map(w => {
    const name = prefix() + '/' + validParts(w.path).join('/');
    const currentDocument = w.create ? { exists: false } : w.updateTime ? { updateTime: w.updateTime } : { exists: true };
    if (w.delete) return { delete: name, currentDocument };
    const update = { name, fields: fsToFields(w.data) };
    return { update, currentDocument, ...(w.create ? {} : { updateMask: { fieldPaths: Object.keys(w.data).map(k => '`' + k.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`') } }) };
  });
  return request(urlFor([], ':commit'), { method: 'POST', headers: await fsAuthHeaders(), body: JSON.stringify({ writes: encoded }) });
}
export async function fsCreateDoc(collection, docId, data) {
  try { await fsCommit([{ path: [...(Array.isArray(collection) ? collection : [collection]), docId], data, create: true }]); return true; }
  catch (e) { if (e.status === 409 && e.code === 'database_already_exists') return false; throw e; }
}
export async function fsPatchDoc(path, data) { await fsCommit([{ path, data }]); return true; }
export async function fsCas(path, transform, retries = 5) {
  for (let i = 0; i < retries; i++) {
    const doc = await fsRead(path), data = await transform(doc);
    if (data === undefined) return doc;
    try { await fsCommit([{ path, data, ...(doc ? { updateTime: doc._updateTime } : { create: true }) }]); return await fsRead(path); }
    catch (e) { if (![409, 412].includes(e.status) || i === retries - 1) throw e; }
  }
}
