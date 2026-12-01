import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function widget(fetchImpl) {
  class Element {
    constructor(tag = 'div') { this.tag = tag; this.children = []; this.nodes = new Map(); this.events = {}; this.value = ''; this.style = {}; this.classList = { add() {} }; }
    querySelector(selector) { if (selector === 'p') return this.children.find(n => n.tag === 'p'); if (!this.nodes.has(selector)) this.nodes.set(selector, new Element()); return this.nodes.get(selector); }
    appendChild(child) { child.parent = this; this.children.push(child); }
    addEventListener(name, callback) { this.events[name] = callback; }
    setAttribute() {}
    focus() {}
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); }
    set innerHTML(value) { this.children = []; }
    get innerHTML() { return ''; }
  }
  const document = { createElement: tag => new Element(tag), addEventListener() {}, readyState: 'loading', documentElement: { lang: 'es' } };
  const context = vm.createContext({ document, fetch: fetchImpl, AbortController, URL, URLSearchParams, setTimeout, clearTimeout, console });
  context.window = context;
  let source = fs.readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
  source = source.replace("    if (document.readyState === 'loading')", "    window.chatTest = { send, reset, setLang, input, form, getMessages: () => messages, getLog: () => log.children, endpoint };\n    if (document.readyState === 'loading')");
  vm.runInContext(source, context);
  return context.chatTest;
}

test('reset aborts the pending public chat and rejects its eventual stale reply', async () => {
  let resolve, signal;
  const chat = widget((_url, options) => { signal = options.signal; return new Promise(r => { resolve = r; }); });
  const pending = chat.send('old question');
  chat.reset();
  assert.equal(signal.aborted, true);
  resolve({ ok: true, json: async () => ({ reply: 'stale reply' }) });
  await pending;
  assert.equal(chat.getMessages().some(m => m.content === 'stale reply'), false);
  assert.equal(chat.getMessages().length, 1);
});

test('Enter/submit while busy preserves the next draft', async () => {
  let resolve;
  const chat = widget(() => new Promise(r => { resolve = r; }));
  const pending = chat.send('first question');
  chat.input.value = 'my next question';
  chat.form.events.submit({ preventDefault() {} });
  assert.equal(chat.input.value, 'my next question');
  resolve({ ok: true, json: async () => ({ reply: 'answer' }) }); await pending;
  assert.equal(chat.input.value, 'my next question');
});

test('failed message is restored and retry sends it only once', async () => {
  const bodies = [];
  const chat = widget(async (_url, options) => { bodies.push(JSON.parse(options.body)); return bodies.length === 1 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ reply: 'answer' }) }; });
  await chat.send('question');
  assert.equal(chat.input.value, 'question');
  await chat.send(chat.input.value);
  assert.equal(bodies[1].messages.filter(m => m.role === 'user').length, 1);
  assert.equal(chat.getMessages().filter(m => m.role === 'assistant').length, 1);
  assert.equal(chat.endpoint, 'https://agent.pizzago.online/chat');
});

test('language changes cancel the prior request and seed the selected language', async () => {
  let resolve;
  const chat = widget(() => new Promise(r => { resolve = r; }));
  const pending = chat.send('question');
  chat.setLang('pt');
  resolve({ ok: true, json: async () => ({ reply: 'old language' }) }); await pending;
  assert.match(chat.getMessages()[0].content, /Olá/);
  assert.equal(chat.getMessages().length, 1);
});

test('an email in a successful reply is captured outside the chat history', async () => {
  const chatBodies = [], guardBodies = [];
  const chat = widget(async (url, options) => {
    if (url === 'https://agent.pizzago.online/lead') {
      guardBodies.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ status: 'ok' }) };
    }
    chatBodies.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ reply: 'answer' }) };
  });
  await chat.send('Write to ana@example.com, please.');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(guardBodies, [{
    nombre: '',
    email: 'ana@example.com',
    resumen: 'Write to ana@example.com, please.',
    idioma: 'es',
    conversation_id: guardBodies[0].conversation_id
  }]);
  assert.equal(chatBodies[0].messages.some(m => m.content.includes('Registramos')), false);
  const confirmations = chat.getLog().filter(node => node.className.includes('system'));
  assert.equal(confirmations.length, 1);
  assert.match(confirmations[0].children[0].textContent, /Registramos tu solicitud/);
});

test('a failed capture shows an honest confirmation without adding an agent reply', async () => {
  const chat = widget(async (url, options) => {
    if (url === 'https://agent.pizzago.online/lead') return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ reply: 'answer' }) };
  });
  await chat.send('Write to ana@example.com, please.');
  await new Promise(resolve => setTimeout(resolve, 0));
  const last = chat.getLog().at(-1);
  assert.equal(last.className.includes('system'), true);
  assert.match(last.children[0].textContent, /No pudimos registrar/);
  assert.equal(chat.getMessages().some(m => m.content.includes('No pudimos registrar')), false);
});
