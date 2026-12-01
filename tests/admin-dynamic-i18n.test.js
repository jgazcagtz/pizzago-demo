import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const languageSource = fs.readFileSync(new URL('../admin-i18n.js', import.meta.url), 'utf8');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function fixture() {
  const nodes = new Map(), events = new Map();
  class Element {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.children = []; this.dataset = {}; this.value = ''; this.hidden = false; this.disabled = false; this.isConnected = true; this.attrs = {}; this.listeners = new Map(); this._html = ''; const classes = new Set(); this.classList = { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value), toggle: (value, on) => on ? classes.add(value) : classes.delete(value) }; }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.children.map(child => child.nodeType === 3 ? child.data : child.textContent).join(''); }
    set textContent(value) { this.replaceChildren(); if (value !== '') this.append({ nodeType: 3, data: String(value) }); }
    get innerHTML() { return this._html; }
    set innerHTML(value) { this.replaceChildren(); this._html = String(value); }
    append(...children) { for (const child of children) { child.parentNode = this; this.children.push(child); } }
    appendChild(child) { this.append(child); }
    replaceChildren(...children) { for (const child of this.children) child.parentNode = null; this.children = []; this._html = ''; this.append(...children); }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    querySelectorAll() { return []; }
    querySelector() { return null; }
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    focus() { context.document.activeElement = this; }
  }
  const context = vm.createContext({ console, URL, URLSearchParams, Intl, Date, AbortController,
    setTimeout: () => 0, clearTimeout, setInterval, clearInterval,
    DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [{ id: 'pizzas', name: 'Pizzas' }], BRAND: { currency: { code: 'MXN' } },
    location: { origin: 'https://pizzago.test', href: 'https://pizzago.test/admin?attemptId=keep', search: '?attemptId=keep' },
    localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    addEventListener(name, callback) { events.set(name, [...(events.get(name) || []), callback]); }, dispatchEvent(event) { for (const callback of events.get(event.type) || []) callback(event); },
    document: { readyState: 'loading',
      // El cambio de idioma también refresca el control de tema: el documentElement falso acepta setAttribute.
      documentElement: { lang: 'es', attrs: {}, setAttribute(key, value) { this.attrs[key] = String(value); } },
      addEventListener() {}, querySelectorAll: () => [],
      querySelector(selector) { if (selector === '.view:not([hidden])') return { id: 'view-orders' }; if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); },
      getElementById(id) { return this.querySelector('#' + id); }, createElement: tag => new Element(tag) } });
  context.window = context;
  vm.runInContext(coreSource, context); vm.runInContext(languageSource, context); vm.runInContext(source, context);
  vm.runInContext(`globalThis.api={AT,setAdminCopy,refreshAdminCopy,refreshAdminLanguage,refreshAdminDialog,statusMeta,paymentStatusLabel,paymentMethodLabel,
    paymentMessage,actionCardHTML,sanitizeProduct,moneyAdmin,getPlans:()=>LICENSE_PLANS,
    setOrders(value){orders=value;},setOwner(value){me=value;},getOrders:()=>orders,
    setReturnFocus(value){modalReturnFocus=value;},getReturnFocus:()=>modalReturnFocus};`, context);
  return { context, api: context.api, nodes, create: tag => new Element(tag), setLocale: locale => context.PizzaGoAdminI18n.setLocale(locale) };
}

test('dynamic copy has three languages with matching placeholders and unchanged HTML contracts', () => {
  // JavaScript string syntax only; no runtime/user expressions are evaluated.
  const literal = /(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/.source;
  const calls = [...source.matchAll(new RegExp(String.raw`\bAT\(\s*(${literal})\s*,\s*(${literal})\s*,\s*(${literal})`, 'g'))];
  assert.ok(calls.length > 350, 'all dynamically generated surfaces have explicit translations');
  const markup = text => [...text.matchAll(/<\/?[A-Za-z][^>]*>/g)].map(match => match[0]
    .replace(/\s+(?:title|aria-label|placeholder|alt)="[^"]*"/g, '').replace(/\s+/g, ' '));
  const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const match of calls) {
    const [es, en, pt] = match.slice(1).map(value => vm.runInNewContext(value));
    assert.ok(en.length && pt.length, `missing translation: ${es}`);
    assert.deepEqual(placeholders(en), placeholders(es), es); assert.deepEqual(placeholders(pt), placeholders(es), es);
    assert.deepEqual(markup(en), markup(es), `English markup changed: ${es}`);
    assert.deepEqual(markup(pt), markup(es), `Portuguese markup changed: ${es}`);
  }
});

test('locale changes refresh order, payment and validation UI without altering data or escaping', () => {
  const { api, nodes, setLocale } = fixture();
  const order = { id: 'opaque-order', orderId: 'PG-12345678', status: 'ready', paymentStatus: 'paid', paymentMethod: 'cash', totalMinor: 12550,
    currency: 'MXN', customerInfo: { name: 'Cliente <img src=x onerror=alert(1)>' }, items: [] };
  api.setOrders([order]); api.setOwner({ role: 'owner', uid: 'owner' });
  setLocale('en');
  assert.match(nodes.get('#orders-grid').innerHTML, /View details/); assert.match(nodes.get('#orders-grid').innerHTML, /Cash/);
  assert.match(nodes.get('#orders-grid').innerHTML, /Cliente &lt;img/); assert.doesNotMatch(nodes.get('#orders-grid').innerHTML, /<img/);
  assert.equal(api.statusMeta('ready').label, 'Ready'); assert.equal(api.paymentStatusLabel('paid'), 'Paid');
  assert.match(api.paymentMessage('provider_unavailable'), /not ready/);
  assert.throws(() => api.sanitizeProduct({ name: '', cat: 'pizzas', price: 1 }), /empty or too long/i);
  setLocale('pt');
  assert.match(nodes.get('#orders-grid').innerHTML, /Ver detalhes/); assert.match(nodes.get('#orders-grid').innerHTML, /Dinheiro/);
  assert.equal(api.statusMeta('ready').label, 'Pronto'); assert.equal(api.paymentStatusLabel('paid'), 'Pago');
  const action = api.actionCardHTML({ type: 'add_products', products: [{ name: '<script>bad()</script>', price: 12, cat: 'pizzas' }] });
  assert.match(action, /Adicionar produtos/); assert.match(action, /&lt;script&gt;/); assert.doesNotMatch(action, /<script>/);
  assert.equal(order.status, 'ready'); assert.equal(order.paymentStatus, 'paid'); assert.equal(order.customerInfo.name, 'Cliente <img src=x onerror=alert(1)>');
  assert.equal(api.getPlans().mensual.label, 'Mensual · $49 USD/mes');
  assert.match(api.getPlans().mensual.displayLabel, /Mensal/);
});

test('refreshing explicit copy preserves appended credential controls, values and listeners', () => {
  const { api, create, setLocale } = fixture();
  const label = create('label'), credential = create('input'); credential.value = 'typed-but-unsaved';
  let fired = 0; credential.addEventListener('input', () => fired++);
  api.setAdminCopy(label, () => api.AT('Entorno de la cuenta', 'Account environment', 'Ambiente da conta'));
  label.append(credential);
  const box = create('div'), form = create('form'); form.append(label);
  api.setAdminCopy(box, () => api.AT('Cargando', 'Loading', 'Carregando')); box.replaceChildren(form);
  setLocale('en');
  assert.equal(label.firstChild.data, 'Account environment'); assert.equal(label.children[1], credential);
  assert.equal(credential.value, 'typed-but-unsaved'); credential.listeners.get('input')(); assert.equal(fired, 1);
  assert.equal(box.firstChild, form, 'obsolete loading bindings cannot replace the live form');
  setLocale('pt'); assert.equal(label.firstChild.data, 'Ambiente da conta'); assert.equal(credential.value, 'typed-but-unsaved');
});

test('dialog repaint preserves unsaved selection, new control handlers and the original return focus', () => {
  const { api, create } = fixture();
  const modal = create(), trigger = create('button'), original = create('select');
  modal.classList.add('active'); original.value = 'preparing'; original.checked = false;
  let fields = [original], saved = 0; modal.querySelectorAll = () => fields; api.setReturnFocus(trigger);
  api.refreshAdminDialog(modal, () => {
    const replacement = create('select'); replacement.value = 'ready'; replacement.addEventListener('change', () => saved++);
    fields = [replacement]; api.setReturnFocus(original);
  });
  assert.notEqual(fields[0], original); assert.equal(fields[0].value, 'preparing');
  fields[0].listeners.get('change')(); assert.equal(saved, 1);
  assert.equal(api.getReturnFocus(), trigger);
});
