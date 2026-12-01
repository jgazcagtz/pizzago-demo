import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

/* Seguridad (item de remediación 1): el copiloto (/api/ai-chat, mode=copilot)
   debe renderizar data.reply y data.actions sin crear nodos ejecutables.
   Ejecuta el copilotBubble/actionCardHTML/sendCopilot reales de admin.js con
   el esc() real del mismo archivo, no copias. */
const source = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
const escLine = source.match(/^const esc = .+$/m)[0];
const copilotSource = source.slice(source.indexOf('function copilotBubble'), source.indexOf('function wireNewActionCards'));

class PanelElement {
  constructor() { this.children = []; this.value = ''; this.disabled = false; this.html = []; }
  insertAdjacentHTML(_position, html) { this.html.push(html); this.children.push({ textContent: html }); }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  remove() {}
}

function copilotFixture(reply, actions, ok = true) {
  const log = new PanelElement(), input = new PanelElement(), send = new PanelElement();
  const nodes = { '#copilot-log': log, '#copilot-input': input, '#copilot-send': send };
  let requestBody = null;
  const context = vm.createContext({
    AT: (es, en) => en,
    $: key => nodes[key] || null,
    moneyAdmin: v => '$' + Number(v || 0).toFixed(2),
    asList: v => Array.isArray(v) ? v : [],
    amount: v => Number(v) || 0,
    AbortController,
    me: { uid: 'owner-a' },
    auth: { currentUser: { getIdToken: async () => 'id-token' } },
    scope: 'store-a',
    // actionCardHTML ahora consulta helpers del módulo (producto actual y
    // ajustes) para la revisión antes/después; el slice necesita stubs.
    findProduct: () => null,
    storeSettings: {},
    copilotSessions: new Map(), copilotAbort: null,
    wireNewActionCards: () => {},
    fetch: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return { ok, json: async () => (ok ? { reply, actions } : { detail: reply }) };
    }
  });
  context.window = context;
  new vm.Script(escLine).runInContext(context);
  new vm.Script(copilotSource).runInContext(context);
  return { log, context, requestBody: () => requestBody };
}

test('copilot reply with an XSS payload renders literally, never as an executable node', async () => {
  const payload = '<img src=x onerror=alert(1)>';
  const { log, context, requestBody } = copilotFixture(payload, []);
  await context.sendCopilot('arma mi menu');
  assert.equal(requestBody().mode, 'copilot');
  assert.equal(requestBody().storeId, 'store-a');
  const joined = log.html.join('\n');
  assert.ok(joined.includes('&lt;img src=x onerror=alert(1)&gt;'), 'la respuesta se muestra literal y escapada');
  assert.ok(!/<img\s/i.test(joined), 'ningún nodo <img> ejecutable llega al DOM');
});

test('copilot action cards escape every model-controlled field', async () => {
  const payload = '<img src=x onerror=alert(1)>';
  const actions = [
    { type: 'add_products', products: [{ name: payload, price: 5 }] },
    { type: 'update_settings', fields: { [payload]: payload } },
    { type: payload }
  ];
  const { log, context } = copilotFixture('ok', actions);
  await context.sendCopilot('configura promos');
  const joined = log.html.join('\n');
  assert.match(joined, /action-card/, 'las tarjetas de acción se renderizan');
  assert.ok(!/<img\s/i.test(joined), 'ningún campo de acción inyecta HTML ejecutable');
  assert.ok((joined.match(/&lt;img src=x onerror=alert\(1\)&gt;/g) || []).length >= 3, 'los campos controlados por el modelo quedan escapados');
});

test('copilot HTTP error path also escapes the surfaced message', async () => {
  const { log, context } = copilotFixture('<img src=x onerror=alert(1)>', null, false);
  await context.sendCopilot('hola');
  assert.ok(log.html.join('\n').includes('&lt;img src=x onerror=alert(1)&gt;'), 'el mensaje de error del servidor se muestra escapado');
});
