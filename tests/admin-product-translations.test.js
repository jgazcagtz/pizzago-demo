import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const markup = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function editor() {
  const nodes = new Map(), rows = [], writes = [], messages = [];
  const element = () => ({ value: '', checked: false, disabled: false, textContent: '', innerHTML: '', hidden: false,
    focus() {}, addEventListener() {}, setAttribute() {}, classList: { add() {}, remove() {} },
    append(...items) { this.children = [...(this.children || []), ...items]; },
    replaceChildren(...items) { this.children = items; },
    querySelector() { return null; }, querySelectorAll() { return []; } });
  // Búsqueda por clase en el árbol de nodos falsos: el editor visual de
  // grupos construye sus filas con createElement y las colecciones se leen
  // con selectores de clase, igual que en el DOM real.
  const byClassName = (root, className) => (root.children || []).filter(child => String(child.className).split(' ').includes(className));
  const deepCollect = (root, className) => {
    const found = [];
    for (const child of root.children || []) {
      if (String(child.className).split(' ').includes(className)) found.push(child);
      found.push(...deepCollect(child, className));
    }
    return found;
  };
  const deepFind = (root, selector) => {
    for (const child of root.children || []) {
      if (String(child.className).split(' ').includes(selector.slice(1))) return child;
      const found = deepFind(child, selector);
      if (found) return found;
    }
    return null;
  };
  const form = { reset() { for (const input of Object.values(this)) if (input && typeof input === 'object') { input.value = ''; input.checked = false; } } };
  const formHtml = markup.match(/<form id="product-form">([\s\S]*?)<\/form>/)[1];
  for (const match of formHtml.matchAll(/name="([^"]+)"/g)) form[match[1]] = element();
  nodes.set('#product-form', form);
  nodes.set('#pm-sizes', { set innerHTML(value) { if (value === '') rows.length = 0; }, appendChild(row) { rows.push(row); } });
  nodes.set('#pm-groups', element());
  const context = vm.createContext({ console, URL, Intl, setTimeout, clearTimeout, setInterval, clearInterval,
    DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [{ id: 'pizzas', name: 'Pizzas' }], BRAND: { currency: { code: 'MXN' } },
    document: { addEventListener() {}, querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); },
      querySelectorAll(selector) {
        if (selector === '#pm-sizes .size-row') return rows;
        if (selector === '#pm-groups .group-row') return byClassName(nodes.get('#pm-groups'), 'group-row');
        return [];
      },
      createElement() {
        const row = { fields: {}, children: [], className: '', hidden: false, type: '', min: '', step: '',
          querySelector(selector) { return this.fields[selector] || (selector.startsWith('.') ? deepFind(this, selector) : null); },
          querySelectorAll(selector) { return selector.startsWith('.') ? deepCollect(this, selector.slice(1)) : []; },
          append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; },
          setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} },
          remove() { rows.splice(rows.indexOf(this), 1); } };
        Object.defineProperty(row, 'innerHTML', { set(html) {
          this.html = html;
          for (const input of html.matchAll(/<input class="([^"]+)"[^>]*value="([^"]*)"/g)) this.fields['.' + input[1]] = { ...element(), value: input[2] };
          this.fields.button = element();
        } });
        return row;
      } },
    firebase: { firestore: { FieldValue: { serverTimestamp: () => 'server-time' } } },
    recordWrite: (id, data, options) => writes.push({ id, data: plain(data), options: plain(options) }),
    recordMessage: message => messages.push(message),
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8'), context);
  vm.runInContext(adminSource, context);
  vm.runInContext(`scope='demo'; me={role:'owner',uid:'demo'}; db={collection:()=>({doc:id=>({set:async(data,options)=>recordWrite(id,data,options)})})};
    openAdminModal=()=>{}; closeModal=()=>{}; toast=recordMessage;
    globalThis.productEditor={openProductModal,saveProduct,sanitizeProduct};`, context);
  return { api: context.productEditor, form, rows, writes, messages, nodes };
}

const product = {
  _doc: 'opaque-product', cat: 'pizzas', name: 'Pizza de queso', nameEn: 'Cheese pizza', namePt: 'Pizza de queijo',
  desc: 'Con albahaca', descEn: 'With basil', descPt: 'Com manjericão', price: 125,
  sizes: [{ name: 'Mediana', nameEn: 'Medium', namePt: 'Média', price: 125.5 }],
  groups: [{ name: 'Masa', nameEn: 'Dough', namePt: 'Massa', type: 'radio', required: true,
    choices: [{ label: 'Delgada', labelEn: 'Thin', labelPt: 'Fina', price: 0 }] }],
};

test('opening and saving a product after an unrelated edit preserves Portuguese and English nested text', async () => {
  const { api, form, rows, writes, messages } = editor();
  api.openProductModal(product);
  assert.equal(form.namePt.value, 'Pizza de queijo');
  assert.equal(form.descPt.value, 'Com manjericão');
  assert.equal(rows[0].fields['.sz-name-pt'].value, 'Média');
  form.available.checked = false;
  await api.saveProduct();
  assert.equal(writes.length, 1, messages.join(', '));
  assert.equal(writes[0].id, 'opaque-product');
  assert.equal(writes[0].data.namePt, product.namePt);
  assert.equal(writes[0].data.descPt, product.descPt);
  assert.deepEqual(writes[0].data.sizes, product.sizes);
  assert.deepEqual(writes[0].data.groups, product.groups);
  assert.equal(writes[0].data.available, false);
});

test('Portuguese edits, clearing optional translations, and option JSON changes reach the saved product', async () => {
  const { api, form, rows, writes, messages, nodes } = editor();
  api.openProductModal(product);
  form.namePt.value = '  Pizza especial  ';
  form.descPt.value = '';
  rows[0].fields['.sz-name-pt'].value = 'Média especial';
  // La edición directa del JSON es el contrato del modo avanzado: el
  // interruptor se activa antes de guardar (el editor visible ya no es la
  // fuente de verdad cuando el modo JSON está activo).
  nodes.get('#pm-groups-advanced').checked = true;
  const groups = JSON.parse(form.groupsJson.value);
  groups[0].namePt = 'Tipo de massa';
  groups[0].choices[0].labelPt = 'Bem fina';
  form.groupsJson.value = JSON.stringify(groups);
  await api.saveProduct();
  assert.equal(writes.length, 1, messages.join(', '));
  const saved = writes[0].data;
  assert.equal(saved.namePt, 'Pizza especial');
  assert.equal(saved.descPt, '');
  assert.equal(saved.sizes[0].namePt, 'Média especial');
  assert.equal(saved.groups[0].namePt, 'Tipo de massa');
  assert.equal(saved.groups[0].choices[0].labelPt, 'Bem fina');
  api.openProductModal({ ...saved, _doc: product._doc });
  assert.equal(form.namePt.value, 'Pizza especial');
  assert.equal(form.descPt.value, '');
});

test('Portuguese fields enforce the same length limits without requiring translations for Spanish-only products', () => {
  const { api } = editor();
  assert.equal(api.sanitizeProduct({ name: 'Pizza', cat: 'pizzas', price: 20 }).namePt, '');
  for (const patch of [{ namePt: 'x'.repeat(101) }, { descPt: 'x'.repeat(501) },
    { sizes: [{ name: 'M', namePt: 'x'.repeat(61), price: 20 }] },
    { groups: [{ ...product.groups[0], namePt: 'x'.repeat(81) }] },
    { groups: [{ ...product.groups[0], choices: [{ label: 'Queso', labelPt: 'x'.repeat(81) }] }] }]) {
    assert.throws(() => api.sanitizeProduct({ ...product, ...patch }), /Texto de producto/);
  }
});
