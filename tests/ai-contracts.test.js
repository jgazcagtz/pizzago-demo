import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCart, validatedTurn, validateActions, customerPrompt, requireStore, consumeQuota, currencyOf } from '../lib/ai.js';
import { fsToFields, fsParseDoc } from '../lib/firestore.js';
import { validateLead } from '../server/leads.js';

const catalog = [{ id: 'pizza', name: 'Pizza', sizes: [{ name: 'Grande', price: 199.90 }], groups: [{ name: 'Masa', type: 'radio', required: true, choices: [{ label: 'Tradicional', price: 0 }, { label: 'Queso', price: 49 }] }] }];
const selected = { productId: 'pizza', size: 'Grande', options: [{ groupId: 'group-0', choiceId: 'choice-1' }], quantity: 2, unitPrice: 0.01 };

test('recursive menu codec preserves required choices for AI prompts', () => {
  const decoded = fsParseDoc({ name: 'projects/test/databases/(default)/documents/stores/store/menu/pizza', fields: fsToFields(catalog[0]) });
  assert.equal(decoded.groups[0].choices[1].price, 49);
  const prompt = customerPrompt({ storeName: 'Test' }, [decoded]);
  assert.match(prompt, /choice-1/);
  assert.match(prompt, /Queso/);
});
test('cart uses current catalog prices and round-trips canonical options', () => {
  const cart = normalizeCart([selected], catalog);
  assert.equal(cart[0].unitPriceMinor, 24890);
  assert.equal(cart[0].lineTotalMinor, 49780);
  assert.deepEqual(normalizeCart(cart, catalog), cart);
});
test('invented products, negative quantities and missing required options fail closed', () => {
  for (const bad of [{ ...selected, productId: 'invented' }, { ...selected, quantity: -1 }, { ...selected, options: [] }, { ...selected, quantity: '2' }]) assert.throws(() => normalizeCart([bad], catalog));
});
test('model cannot mark an incomplete customer ready or omit cart schema', () => {
  const turn = validatedTurn({ message: 'Ready', cart: [selected], stage: 'ready', customerName: 'Ana', customerPhone: 'nonsense' }, catalog);
  assert.equal(turn.stage, 'chatting');
  assert.equal(turn.customerPhone, null);
  assert.throws(() => validatedTurn({ message: 'Ready', stage: 'ready' }, catalog));
  const complete = validatedTurn({ message: 'Ready', cart: [selected], stage: 'ready', customerName: 'Ana', customerPhone: '+52 55 1234 5678' }, catalog, { currency: 'USD' });
  assert.equal(complete.stage, 'ready');
  assert.equal(complete.currency, 'USD');
});
test('copilot mutations require exact IDs and valid fields', () => {
  assert.throws(() => validateActions([{ type: 'delete_product', match: '' }], catalog));
  assert.throws(() => validateActions([{ type: 'update_product', productId: 'pizza', fields: { price: -1 } }], catalog));
  assert.throws(() => validateActions([{ type: 'update_product', productId: 'pizza', fields: { available: 'false' } }], catalog));
  assert.equal(validateActions([{ type: 'delete_product', productId: 'pizza' }], catalog)[0].productName, 'Pizza');
  assert.throws(() => validateActions([{ type: 'unknown' }], catalog));
});
test('copilot preserves Portuguese content while excluding identity and entitlement fields', () => {
  const actions = validateActions([
    { type: 'update_product', productId: 'pizza', fields: { namePt: 'Pizza grande', descPt: 'Massa fina', sizes: [{ name: 'Grande', nameEn: 'Large', namePt: 'Grande', price: 199.9 }], tenantId: 'other' } },
    { type: 'update_settings', fields: { hoursPt: 'Todos os dias', ownerUid: 'other', activeUntil: '2099-01-01' } },
    { type: 'set_promos', promos: [{ title: 'Oferta', titlePt: '<Oferta>', subPt: 'Peça agora', target: 'pizzas', ownerUid: 'other' }] }
  ], catalog);
  assert.deepEqual(actions[0].fields, { namePt: 'Pizza grande', descPt: 'Massa fina', sizes: [{ name: 'Grande', nameEn: 'Large', namePt: 'Grande', price: 199.9 }] });
  assert.deepEqual(actions[1].fields, { hoursPt: 'Todos os dias' });
  assert.equal(actions[2].promos[0].titlePt, 'Oferta');
  assert.equal(actions[2].promos[0].subPt, 'Peça agora');
  assert.equal('ownerUid' in actions[2].promos[0], false);
});
test('shared entitlement rejects expired/suspended stores; currencies preserve store setting', () => {
  assert.throws(() => requireStore({ ai: { enabled: true }, createdAt: '2000-01-01' }), /store_inactive/);
  assert.throws(() => requireStore({ ai: { enabled: true }, activeUntil: '2099-01-01', status: 'suspended' }), /store_inactive/);
  assert.doesNotThrow(() => requireStore({ ai: { enabled: true }, activeUntil: '2099-01-01' }));
  assert.equal(currencyOf({ currency: { code: 'BRL' } }), 'BRL');
});
test('durable quota retries version conflicts and never exceeds its limit', async () => {
  let doc = null, commits = 0;
  const deps = { now: 1000, read: async () => doc, commit: async writes => {
    if (++commits === 1) throw Object.assign(new Error('conflict'), { status: 409 });
    doc = { ...writes[0].data, _updateTime: String(commits) };
  } };
  await consumeQuota('tenant', 1, 10000, deps);
  await assert.rejects(consumeQuota('tenant', 1, 10000, deps), e => e.status === 429);
  assert.equal(doc.count, 1);
  assert.equal(commits, 2);
});
test('lead validation rejects unusable contact fields and bounds text', () => {
  assert.throws(() => validateLead({ name: 'Ana', business: 'Shop', phone: 'abc' }));
  assert.throws(() => validateLead({ name: 'Ana', business: 'Shop', phone: '5512345678', email: 'invalid' }));
  assert.equal(validateLead({ name: 'A'.repeat(100), business: 'Shop', phone: '5512345678', email: 'ANA@example.com' }).name.length, 80);
});
