import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../admin-i18n.js', import.meta.url), 'utf8');

function harness({ search = '', stored = {}, storageFails = false } = {}) {
  const storage = new Map(Object.entries(stored)), nodes = [], events = [], urls = [];
  for (const match of html.matchAll(/<[^>]+(?:data-i18n|data-admin-locale-link)[^>]*>/g)) {
    const attrs = Object.fromEntries([...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]));
    nodes.push({ attrs, textContent: '', value: 'untouched customer draft', dataset: { i18n: attrs['data-i18n'] },
      getAttribute: key => attrs[key], setAttribute: (key, value) => { attrs[key] = value; } });
  }
  const select = { value: '', addEventListener(name, fn) { this[name] = fn; } };
  const document = { readyState: 'complete', documentElement: { lang: 'es' },
    querySelectorAll(selector) { return nodes.filter(node => node.attrs[selector.slice(1, -1)] != null); },
    getElementById(id) { return id === 'admin-language' ? select : null; } };
  const context = vm.createContext({ document, URLSearchParams, URL,
    location: { search, href: 'https://app.pizzago.online/admin' + search },
    history: { replaceState(a, b, url) { urls.push(url); } },
    localStorage: { getItem(key) { if (storageFails) throw Error('blocked'); return storage.get(key); }, setItem(key, value) { if (storageFails) throw Error('blocked'); storage.set(key, value); } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    dispatchEvent: event => events.push(event),
  });
  context.window = context;
  vm.runInContext(source, context);
  return { api: context.PizzaGoAdminI18n, nodes, select, document, storage, events, urls };
}

test('all marked admin copy has ES/EN/PT translations, including attributes and preset commands', () => {
  const { api, nodes } = harness();
  assert.ok(nodes.length > 250);
  for (const node of nodes) for (const [attr, key] of Object.entries(node.attrs)) {
    if (!attr.startsWith('data-i18n')) continue;
    const entry = api.catalog[key];
    assert.equal(entry?.length, 3, key);
    assert.ok(entry.every(text => typeof text === 'string' && text.length > 0), key);
  }
  for (const locale of ['en', 'pt', 'es']) {
    assert.equal(api.setLocale(locale), true);
    const index = ['es', 'en', 'pt'].indexOf(locale);
    for (const node of nodes) {
      if (node.dataset.i18n) assert.equal(node.textContent, api.catalog[node.dataset.i18n][index]);
      for (const attr of ['placeholder', 'title', 'aria-label', 'data-q']) {
        const key = node.attrs['data-i18n-' + attr];
        if (key) assert.equal(node.attrs[attr], api.catalog[key][index]);
      }
      assert.equal(node.value, 'untouched customer draft');
      if (node.attrs['data-admin-locale-link']) assert.equal(new URL(node.attrs.href).searchParams.get('lang'), locale);
    }
  }
});

test('language choice persists, preserves return parameters, and emits one event without changing forms', () => {
  const { api, select, storage, events, urls, document } = harness({ search: '?attemptId=attempt-123&lang=en' });
  assert.equal(api.locale(), 'en');
  assert.equal(document.documentElement.lang, 'en');
  select.change({ target: { value: 'pt' } });
  assert.equal(api.t('Hola {name}', 'Hi {name}', 'Olá {name}', { name: '<b>Ana</b>' }), 'Olá <b>Ana</b>');
  assert.equal(storage.get('pizzago_admin_lang'), 'pt');
  assert.equal(select.value, 'pt');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'pizzago:admin-language-change');
  assert.equal(events[0].detail.locale, 'pt');
  const url = new URL(urls.at(-1));
  assert.equal(url.searchParams.get('attemptId'), 'attempt-123');
  assert.equal(url.searchParams.get('lang'), 'pt');
  api.setLocale('pt');
  assert.equal(events.length, 1);
  assert.equal(api.setLocale('xx'), false);
  assert.equal(api.locale(), 'pt');
});

test('admin boots with saved locale or safely uses Spanish when storage is unavailable', () => {
  assert.equal(harness({ stored: { pizzago_admin_lang: 'pt', pizzago_lang: 'en' } }).api.locale(), 'pt');
  assert.equal(harness({ stored: { pizzago_lang: 'en' } }).api.locale(), 'en');
  const blocked = harness({ search: '?lang=invalid', storageFails: true });
  assert.equal(blocked.api.locale(), 'es');
  assert.equal(blocked.api.setLocale('en'), true);
  assert.equal(blocked.api.t('Fallback'), 'Fallback');
});

test('static dialogs have named close buttons and unsupported new-license durations are absent', () => {
  for (const id of ['om-close', 'chatm-close', 'lm-close', 'pm-close', 'bm-close']) {
    const tag = html.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'))?.[0];
    assert.match(tag, /aria-label="[^"]+"/);
    assert.match(tag, /data-i18n-aria-label="[^"]+"/);
  }
  assert.match(html, /<h3 id="lm-title">/);
  assert.doesNotMatch(html, /value="(?:trimestral|semestral)"/);
  assert.doesNotMatch(html, /cuentas de Gmail|se activa automáticamente/);
});
