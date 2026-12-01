import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function fixture(role = 'owner') {
  const events = [], profiles = [];
  const context = vm.createContext({ console, URL, Intl, Date, setTimeout, clearTimeout, setInterval, clearInterval,
    location: { origin: 'https://example.test', search: '' }, DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [], BRAND: {},
    document: { addEventListener() {}, querySelectorAll: () => [], querySelector: () => null }, events, profiles });
  context.window = context;
  vm.runInContext(fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8'), context);
  vm.runInContext(`db={}; me={role:${JSON.stringify(role)}}; scope='store-A';
    startMenuListener=()=>{events.push('menu:start');menuUnsub=()=>events.push('menu:stop');};
    startChatsListener=()=>{events.push('chats:start');chatsUnsub=()=>events.push('chats:stop');};
    startLeadsListener=()=>{events.push('leads:start');leadsUnsub=()=>events.push('leads:stop');adminPages.leads={};};
    startLicensesListener=()=>{events.push('licenses:start');licensesUnsub=()=>events.push('licenses:stop');adminPages.licenses={};};
    loadPrivateStoreProfiles=rows=>profiles.push(rows.length); godStores=[{id:'store-A'}];`, context);
  return { events, profiles, run: code => vm.runInContext(code, context) };
}

test('view changes subscribe only relevant collections and do not duplicate active listeners', () => {
  const f = fixture();
  f.run("syncViewListeners('dashboard');syncViewListeners('settings')");
  assert.deepEqual(f.events, []);
  f.run("syncViewListeners('menu');syncViewListeners('menu');syncViewListeners('copilot')");
  assert.deepEqual(f.events, ['menu:start']);
  f.run("syncViewListeners('ai');syncViewListeners('ai');syncViewListeners('orders')");
  assert.deepEqual(f.events, ['menu:start', 'menu:stop', 'chats:start', 'chats:stop']);
  f.run("syncViewListeners('menu')");
  assert.equal(f.events.at(-1), 'menu:start');
});

test('platform collections follow their view, private profiles are on demand, and staff cannot subscribe', () => {
  const god = fixture('god');
  god.run("syncViewListeners('leads');syncViewListeners('licenses');syncViewListeners('accounts')");
  assert.deepEqual(god.events, ['leads:start','leads:stop','licenses:start','licenses:stop']);
  assert.equal(god.run('Object.keys(adminPages).length'), 0);
  assert.deepEqual(god.profiles, [1]);
  for (const role of ['staff', 'owner']) {
    const f = fixture(role);
    f.run("syncViewListeners('leads');syncViewListeners('licenses');syncViewListeners('accounts')");
    assert.deepEqual(f.events, []); assert.deepEqual(f.profiles, []);
    if (role === 'staff') { f.run("syncViewListeners('menu');syncViewListeners('copilot');syncViewListeners('ai')"); assert.deepEqual(f.events, []); }
  }
});
