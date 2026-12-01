import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, orderBy, limit, writeBatch, serverTimestamp, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');

const PRIVATE = ['checkoutQuotes', 'checkoutAttempts', 'paymentReceipts', 'paymentIntegrations', 'integrationSecrets', 'integrationLookup', 'oauthStates', 'paymentEvents', 'paymentAudit', 'platformPrivate', 'aiQuotas', 'aiTurns', 'telegramUpdates', 'telegramClaims', 'orderRequests', 'leadSubmissions', 'codePayments', 'codeSales', 'payments', 'webhookEvents', 'couponState', 'couponSettlements', 'orderAudit'];
let env;
const authenticated = (uid, email = `${uid}@example.com`, verified = true) => env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const owner = () => authenticated('owner-a');
const otherOwner = () => authenticated('owner-b');
const customer = () => authenticated('customer-a', 'customer@example.com', false);
const god = verified => authenticated('god', 'superadmin@pizzago.com', verified !== false);
const staff = () => authenticated('staff', 'employee@pizzago.com');
const service = verified => authenticated('service', 'gascagtz+svcapi@gmail.com', verified !== false);
const now = Timestamp.fromMillis(Date.now());
function initialStore(overrides = {}) {
  return { storeName: 'Test store', whatsapp: '525512345678', address: '', currency: 'MXN', cashEnabled: true,
    plan: 'trial', status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    paypalEnabled: false, paypalClientId: 'sb', paypalMeEnabled: false, paypalMeLink: '', paypalMeCurrency: 'USD',
    stripeEnabled: false, stripeLink: '', mercadoPagoEnabled: false, mercadoPagoLink: '',
    telegram: { linked: false, username: null }, ai: { enabled: false, name: '', persona: 'amigable', welcome: '' }, promos: [], ...overrides };
}

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run npm run test:rules; these tests must only use the Firestore emulator.');
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  env = await initializeTestEnvironment({ projectId: 'demo-pizzago', firestore: { host, port: Number(port), rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') } });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore(); const batch = writeBatch(db);
    batch.set(doc(db, 'stores/owner-a'), { storeName: 'A', currency: 'MXN', createdAt: now, updatedAt: now, plan: 'trial', status: 'active', legacyPublicField: true });
    batch.set(doc(db, 'stores/owner-b'), { storeName: 'B', currency: 'USD', createdAt: now, updatedAt: now, plan: 'trial', status: 'active' });
    batch.set(doc(db, 'storePrivate/owner-a'), { ownerEmail: 'owner-a@example.com', licenseCode: 'PRIVATE', updatedAt: now });
    batch.set(doc(db, 'users/owner-a'), { name: 'Owner A', role: 'owner', email: 'owner-a@example.com', createdAt: now });
    batch.set(doc(db, 'menu/demo-pizza'), { name: 'Demo', price: 10 });
    batch.set(doc(db, 'branches/demo-branch'), { name: 'Demo', active: true });
    batch.set(doc(db, 'stores/owner-a/menu/pizza'), { name: 'Pizza', price: 10 });
    batch.set(doc(db, 'settings/store'), { storeName: 'Demo', paypalClientId: 'legacy-public-client-id' });
    const order = { tenantId: 'owner-a', userId: 'customer-a', status: 'pending_review', paymentStatus: 'pending', totalMinor: 1000, total: 10, currency: 'MXN', items: [{ productId: 'pizza', quantity: 1, unitPriceMinor: 1000 }], timestamp: now, lastUpdated: now };
    batch.set(doc(db, 'orders/a'), order);
    batch.set(doc(db, 'orders/b'), { ...order, tenantId: 'owner-b', userId: 'customer-b' });
    batch.set(doc(db, 'orders/demo'), { ...order, tenantId: 'demo', userId: 'demo-customer' });
    batch.set(doc(db, 'orders/preparing-a'), { ...order, tenantId: 'owner-a', userId: 'customer-a', status: 'preparing' });
    batch.set(doc(db, 'orders/done-a'), { ...order, tenantId: 'owner-a', userId: 'customer-a', status: 'completed' });
    batch.set(doc(db, 'stores/owner-a'), { storeName: 'A', currency: 'MXN', createdAt: now, updatedAt: now, plan: 'trial', status: 'active', legacyPublicField: true, promos: [{ type: 'coupon', code: 'TEN', kind: 'percent', value: 10 }] }, { merge: true });
    batch.set(doc(db, 'aiChats/a'), { tenantId: 'owner-a', stage: 'ready', updatedAt: now });
    batch.set(doc(db, 'aiChats/b'), { tenantId: 'owner-b', stage: 'ready', updatedAt: now });
    batch.set(doc(db, 'licenses/unused'), { status: 'unused', durationDays: 30, code: 'unused' });
    batch.set(doc(db, 'licenses/active'), { status: 'active', usedBy: 'owner-a', durationDays: 30, usedAt: now });
    batch.set(doc(db, 'leads/a'), { status: 'nuevo', name: 'Lead', createdAt: now });
    for (const name of PRIVATE) batch.set(doc(db, `${name}/private`), { tenantId: 'owner-a', secret: 'test-secret', state: 'pending' });
    await batch.commit();
  });
});
after(async () => { if (env) await env.cleanup(); });

test('public visitors see only storefront data, never private contacts or orders', async () => {
  const db = env.unauthenticatedContext().firestore();
  for (const path of ['stores/owner-a', 'stores/owner-a/menu/pizza', 'menu/demo-pizza', 'branches/demo-branch', 'settings/store']) await assertSucceeds(getDoc(doc(db, path)));
  for (const path of ['storePrivate/owner-a', 'users/owner-a', 'orders/a', 'aiChats/a', 'licenses/unused', 'leads/a', 'settings/secret']) await assertFails(getDoc(doc(db, path)));
});

test('verified owner bootstrap is atomic and stores contact information privately', async () => {
  const db = authenticated('new-owner'); const batch = writeBatch(db);
  batch.set(doc(db, 'users/new-owner'), { name: 'New', email: 'new-owner@example.com', role: 'owner', createdAt: serverTimestamp() });
  batch.set(doc(db, 'stores/new-owner'), initialStore());
  batch.set(doc(db, 'storePrivate/new-owner'), { ownerEmail: 'new-owner@example.com', updatedAt: serverTimestamp() });
  await assertSucceeds(batch.commit());
  const snap = await assertSucceeds(getDoc(doc(db, 'stores/new-owner')));
  assert.equal(snap.data().ownerEmail, undefined);
  await assertFails(setDoc(doc(authenticated('unverified', 'unverified@example.com', false), 'stores/unverified'), initialStore()));
  await assertFails(setDoc(doc(authenticated('unverified', 'unverified@example.com', false), 'storePrivate/unverified'), { ownerEmail: 'unverified@example.com', updatedAt: serverTimestamp() }));
});

test('store creation rejects entitlement, secret, public email, and forged creation time injection', async () => {
  const payloads = [ { activeUntil: Timestamp.fromMillis(Date.now() + 1e12) }, { trialBonusDays: 9999 }, { licenseCode: 'forged' }, { ownerEmail: 'stolen@example.com' }, { stripeSecretKey: 'sk_test_fake' }, { telegram: { linked: false, username: null, token: 'fake-token' } }, { createdAt: Timestamp.fromMillis(1) }, { plan: 'pro' }, { paypalEnabled: true } ];
  for (let i = 0; i < payloads.length; i++) {
    const uid = `tamper-${i}`;
    await assertFails(setDoc(doc(authenticated(uid), `stores/${uid}`), initialStore(payloads[i])));
  }
});

test('owner settings remain editable after legacy migration but protected fields stay immutable', async () => {
  await assertSucceeds(updateDoc(doc(owner(), 'stores/owner-a'), { storeName: 'Updated', currency: 'BRL', updatedAt: serverTimestamp() }));
  for (const patch of [{ activeUntil: now }, { plan: 'pro' }, { trialBonusDays: 30 }, { createdAt: serverTimestamp() }, { ownerEmail: 'leak@example.com' }, { paypalClientId: 'rogue-merchant' }, { telegram: { linked: true, username: 'rogue' } }, { ai: { enabled: true, token: 'secret' } }]) await assertFails(updateDoc(doc(owner(), 'stores/owner-a'), patch));
  await assertFails(updateDoc(doc(otherOwner(), 'stores/owner-a'), { storeName: 'Hijack', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(authenticated('owner-a', 'owner-a@example.com', false), 'stores/owner-a'), { storeName: 'Unverified edit', updatedAt: serverTimestamp() }));
});

test('private owner email must match the verified authenticated owner and cannot overwrite entitlements', async () => {
  await assertSucceeds(getDoc(doc(owner(), 'storePrivate/owner-a')));
  await assertFails(getDoc(doc(otherOwner(), 'storePrivate/owner-a')));
  await assertFails(updateDoc(doc(owner(), 'storePrivate/owner-a'), { ownerEmail: 'other@example.com', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(owner(), 'storePrivate/owner-a'), { licenseCode: 'forged', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(owner(), 'storePrivate/owner-a'), { ownerEmail: 'owner-a@example.com', updatedAt: serverTimestamp() }));
});

test('public catalog writes are tenant scoped and demo writes are GOD only', async () => {
  await assertSucceeds(setDoc(doc(owner(), 'stores/owner-a/menu/new'), { name: 'Own item', price: 10 }));
  await assertFails(setDoc(doc(otherOwner(), 'stores/owner-a/menu/new'), { name: 'Foreign item', price: 1 }));
  await assertFails(setDoc(doc(staff(), 'menu/demo-pizza'), { name: 'No staff edit', price: 1 }));
  await assertSucceeds(updateDoc(doc(god(), 'menu/demo-pizza'), { available: false }));
});

test('customers, owners, staff and GOD cannot create browser orders', async () => {
  for (const db of [customer(), owner(), otherOwner(), staff(), god()]) await assertFails(setDoc(doc(db, 'orders/client-forged'), { tenantId: 'owner-a', userId: 'customer-a', status: 'pending_review', paymentStatus: 'pending', total: 0.01 }));
  await assertSucceeds(setDoc(doc(service(), 'orders/server-created'), { tenantId: 'owner-a', userId: 'customer-a', status: 'pending_review', total: 10 }));
});

test('order reads enforce customer ownership, tenant ownership and demo-only staff scope', async () => {
  await assertSucceeds(getDoc(doc(customer(), 'orders/a')));
  await assertSucceeds(getDoc(doc(owner(), 'orders/a')));
  await assertFails(getDoc(doc(customer(), 'orders/b')));
  await assertFails(getDoc(doc(otherOwner(), 'orders/a')));
  await assertFails(getDoc(doc(staff(), 'orders/a')));
  await assertSucceeds(getDoc(doc(staff(), 'orders/demo')));
  await assertSucceeds(getDocs(query(collection(staff(), 'orders'), where('tenantId', '==', 'demo'), orderBy('timestamp', 'desc'), limit(25))));
  await assertFails(getDocs(query(collection(staff(), 'orders'), orderBy('timestamp', 'desc'), limit(25))));
  await assertSucceeds(getDocs(query(collection(customer(), 'orders'), where('userId', '==', 'customer-a'), where('tenantId', '==', 'owner-a'), orderBy('timestamp', 'desc'), limit(10))));
  await assertSucceeds(getDocs(query(collection(owner(), 'orders'), where('tenantId', '==', 'owner-a'), orderBy('timestamp', 'desc'), limit(25))));
  await assertSucceeds(getDoc(doc(god(), 'orders/b')));
  await assertFails(getDocs(query(collection(owner(), 'orders'), orderBy('timestamp', 'desc'), limit(25))));
  await assertFails(getDocs(query(collection(customer(), 'orders'), orderBy('timestamp', 'desc'), limit(25))));
});

test('orders are read-only for browsers; only the service identity writes them', async () => {
  // All status changes go through the authenticated server endpoint (which
  // appends orderAudit); no browser write may bypass that audit.
  for (const db of [owner(), otherOwner(), staff(), god(), customer()]) {
    await assertFails(updateDoc(doc(db, 'orders/a'), { status: 'preparing', lastUpdated: serverTimestamp() }));
  }
  for (const patch of [{ total: 0.01 }, { paymentStatus: 'paid' }, { tenantId: 'owner-b' }]) await assertFails(updateDoc(doc(owner(), 'orders/a'), patch));
  await assertFails(deleteDoc(doc(owner(), 'orders/a')));
  await assertSucceeds(updateDoc(doc(service(), 'orders/a'), { status: 'preparing', lastUpdated: serverTimestamp(), paymentStatus: 'paid' }));
});

test('email role spoofing and profile privilege escalation are rejected', async () => {
  await assertFails(getDoc(doc(god(false), 'orders/b')));
  await assertFails(getDoc(doc(service(false), 'integrationSecrets/private')));
  await assertFails(updateDoc(doc(owner(), 'users/owner-a'), { role: 'god' }));
  await assertFails(setDoc(doc(authenticated('spoof'), 'users/spoof'), { email: 'superadmin@pizzago.com', role: 'owner', createdAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(customer(), 'users/customer-a'), { name: 'Customer', email: 'customer@example.com', phone: '525512345678', createdAt: serverTimestamp() }));
});

test('chat histories and conversion markers are server owned', async () => {
  await assertSucceeds(getDoc(doc(owner(), 'aiChats/a')));
  await assertFails(getDoc(doc(otherOwner(), 'aiChats/a')));
  await assertFails(getDoc(doc(customer(), 'aiChats/a')));
  for (const db of [owner(), customer(), god()]) {
    await assertFails(setDoc(doc(db, 'aiChats/new'), { tenantId: 'owner-a', stage: 'ready', messages: [] }));
    await assertFails(updateDoc(doc(db, 'aiChats/a'), { stage: 'converted' }));
  }
  await assertSucceeds(updateDoc(doc(service(), 'aiChats/a'), { stage: 'converted' }));
});

test('all private ledgers and credentials allow service access exclusively', async () => {
  for (const name of PRIVATE) {
    for (const db of [owner(), god(), staff(), customer(), env.unauthenticatedContext().firestore()]) await assertFails(getDoc(doc(db, `${name}/private`)));
    await assertFails(setDoc(doc(owner(), `${name}/forged`), { tenantId: 'owner-a', state: 'fulfilled' }));
    await assertSucceeds(getDoc(doc(service(), `${name}/private`)));
    await assertSucceeds(updateDoc(doc(service(), `${name}/private`), { updatedByServer: true }));
  }
});

test('license activation cannot be replayed or forged by any browser', async () => {
  await assertSucceeds(getDoc(doc(owner(), 'licenses/active')));
  await assertFails(getDoc(doc(otherOwner(), 'licenses/active')));
  await assertFails(getDoc(doc(owner(), 'licenses/unused')));
  for (const db of [owner(), customer(), god()]) await assertFails(updateDoc(doc(db, 'licenses/unused'), { status: 'active', usedBy: 'owner-a', usedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(god(), 'licenses/manual'), { code: 'manual', plan: 'mensual', durationDays: 30, priceLabel: 'Monthly', storeId: 'owner-a', status: 'unused', createdBy: 'superadmin@pizzago.com', createdAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(service(), 'licenses/unused'), { status: 'active', usedBy: 'owner-a', usedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(god(), 'licenses/active')));
});

test('order status transition policy is enforced by the endpoint, never by browser writes', async () => {
  await assertSucceeds(setDoc(doc(service(), 'orders/staff-demo-fresh'), { tenantId: 'demo', userId: 'customer-a', status: 'pending_review', paymentStatus: 'pending', totalMinor: 1000, currency: 'MXN', items: [], timestamp: now, lastUpdated: now }));
  // Incluso transiciones válidas están prohibidas desde el navegador.
  await assertFails(updateDoc(doc(owner(), 'orders/staff-demo-fresh'), { status: 'preparing', lastUpdated: serverTimestamp() }));
  await assertFails(updateDoc(doc(staff(), 'orders/staff-demo-fresh'), { status: 'preparing', lastUpdated: serverTimestamp() }));
  await assertFails(updateDoc(doc(god(), 'orders/staff-demo-fresh'), { status: 'preparing', lastUpdated: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(service(), 'orders/staff-demo-fresh'), { status: 'preparing', lastUpdated: serverTimestamp() }));
});

test('coupon definitions and promo cards are server-written; counters and audits stay private', async () => {
  // Ningún cliente (dueño, god, staff) puede reemplazar la lista promos:
  // definiciones y tarjetas pasan por la API con CAS del servidor.
  await assertFails(updateDoc(doc(owner(), 'stores/owner-a'), { promos: [{ type: 'coupon', code: 'FORGED', kind: 'percent', value: 90 }], updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(god(), 'settings/store'), { promos: [], updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(staff(), 'settings/store'), { promos: [], updatedAt: serverTimestamp() }));
  // Otros ajustes del dueño siguen editables (compatibilidad legada).
  await assertSucceeds(updateDoc(doc(owner(), 'stores/owner-a'), { instagram: 'pizzeria', timezone: 'America/Mexico_City', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(owner(), 'stores/owner-a'), { timezone: 'Not/AZone'.padEnd(70, 'x'), updatedAt: serverTimestamp() }));
});

test('GOD account suspension and lead-stage controls survive the stricter boundary', async () => {
  await assertSucceeds(updateDoc(doc(god(), 'stores/owner-b'), { status: 'suspended', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(otherOwner(), 'stores/owner-b'), { status: 'active', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(god(), 'leads/a'), { status: 'contactado', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(owner(), 'leads/a'), { status: 'ganado', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'leads/spam'), { status: 'nuevo' }));
});
