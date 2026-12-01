import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

/* Regresiones de la auditoría del panel del 2026-10-05: conservación de
   datos de producto, alcance de la disponibilidad de cobro, estados del
   agente IA, límites de calendario por zona horaria, vencimiento de cupones,
   identidad de resultados de reportes y rebase de ajustes tras guardar. */
const adminSource = fs.readFileSync(new URL('../admin.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const coreSource = fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8');

function fixture() {
    const nodes = new Map();
    const node = (id = '') => ({
        id, type: 'text', value: '', checked: false, innerHTML: '', textContent: '', hidden: false, disabled: false,
        dataset: {}, children: [], style: {}, title: '', options: [], isConnected: true, className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {}, removeAttribute() {},
        querySelectorAll: () => [], querySelector: () => null,
        addEventListener(type, fn) { this.__listeners = this.__listeners || {}; (this.__listeners[type] = this.__listeners[type] || []).push(fn); },
        removeEventListener() {},
        click() { for (const fn of this.__listeners?.click || []) fn({ currentTarget: this }); },
        appendChild(c) { this.children.push(c); }, append(...i) { this.children.push(...i); },
        replaceChildren(...i) { this.children = i; }, remove() {}, focus() {}, select() {}, contains: () => false
    });
    const context = vm.createContext({
        console, URL, URLSearchParams, Intl, Date, setTimeout: () => 0, clearTimeout, setInterval: () => 0, clearInterval,
        location: { origin: 'https://pizzago.test', search: '' }, DEFAULT_SETTINGS: {}, MENU_CATEGORIES: [{ id: 'pizzas', name: 'Pizzas' }],
        BRAND: { currency: { code: 'MXN' }, name: 'PizzaGo' },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        crypto: { randomUUID: () => 'uuid-1' },
        navigator: {}, performance: { now: () => 0 },
        firebase: { firestore: { Timestamp: { fromDate: v => v }, FieldValue: { serverTimestamp: () => 'ts' } } },
        document: {
            addEventListener() {}, querySelectorAll: () => [], createElement: () => node(),
            querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, node(selector)); return nodes.get(selector); },
            getElementById(id) { return this.querySelector('#' + id); },
            activeElement: null
        }
    });
    context.window = context;
    vm.runInContext(coreSource, context);
    vm.runInContext(adminSource, context);
    return {
        context, nodes,
        node: id => context.document.querySelector(id),
        run: code => vm.runInContext(code, context),
        inject: (name, value) => { context[name] = value; },
        field(id, value, type = 'text', checked) {
            const el = context.document.querySelector(id);
            el.value = value; el.type = type;
            if (checked !== undefined) el.checked = checked;
            return el;
        }
    };
}

/* ---------- F3: edición ordinaria conserva kcal e identificadores ---------- */
test('product edits preserve kcal and the size/group/choice identities checkout depends on', () => {
    const f = fixture();
    const saved = f.run(`sanitizeProduct(${JSON.stringify({
        name: 'Pizza', cat: 'pizzas', price: 125, kcal: 780,
        sizes: [{ id: 'size-1', name: 'Grande', price: 125 }],
        groups: [{ id: 'grp-1', name: 'Extras', type: 'check', choices: [{ id: 'ch-1', label: 'Queso', price: 25 }] }]
    })})`);
    assert.equal(saved.kcal, 780, 'kcal survives serialization');
    assert.equal(saved.sizes[0].id, 'size-1', 'size id survives');
    assert.equal(saved.groups[0].id, 'grp-1', 'group id survives');
    assert.equal(saved.groups[0].choices[0].id, 'ch-1', 'choice id survives');
    assert.equal('kcal' in f.run(`sanitizeProduct({name:'Pizza', cat:'pizzas', price:20, sizes:[], groups:[]})`), false,
        'an edit without kcal never fabricates a 0 that would overwrite the stored value');
});

test('saveProduct carries the existing kcal through an ordinary edit', async () => {
    const f = fixture();
    f.run(`scope='demo'; me={role:'owner',uid:'demo'}; authGeneration=1;
        productModalContext={uid:'demo',tenant:'demo',generation:1};
        editingProductId='p1'; menuProducts=[{_doc:'p1', name:'Pizza', cat:'pizzas', price:120, kcal:800}];
        globalThis.__writes=[];
        db={collection:()=>({doc:id=>({set:async(data)=>{globalThis.__writes.push({id,data});}})})};`);
    const form = f.node('#product-form');
    for (const key of ['nameEn', 'namePt', 'desc', 'descEn', 'descPt', 'badge', 'strikePrice', 'image', 'rating', 'reviews', 'mins', 'groupsJson'])
        form[key] = { value: '', checked: false };
    form.name = { value: 'Pizza editada', checked: false };
    form.cat = { value: 'pizzas', checked: false };
    form.price = { value: '120', checked: false };
    form.available = { value: '', checked: true };
    f.node('#pm-groups-advanced').checked = false;
    await f.run('saveProduct()');
    const write = f.run('__writes[0]');
    assert.equal(write.id, 'p1');
    assert.equal(write.data.kcal, 800, 'the stored kcal reaches the write payload');
});

/* ---------- F1: las mutaciones se ligan a la identidad de apertura ---------- */
test('a product draft never writes under another account or store after the editor context changes', async () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'owner-A'}; authGeneration=1;
        productModalContext={uid:'owner-A',tenant:'store-A',generation:1};
        editingProductId='p1'; menuProducts=[{_doc:'p1', name:'Pizza', cat:'pizzas', price:120}];
        globalThis.__writes=[];
        db={collection:()=>({doc:id=>({set:async(data)=>{globalThis.__writes.push({id,data});}})})};`);
    const form = f.node('#product-form');
    for (const key of ['nameEn', 'namePt', 'desc', 'descEn', 'descPt', 'badge', 'strikePrice', 'image', 'rating', 'reviews', 'mins', 'groupsJson'])
        form[key] = { value: '', checked: false };
    form.name = { value: 'Borrador cruzado', checked: false };
    form.cat = { value: 'pizzas', checked: false };
    form.price = { value: '1', checked: false };
    form.available = { value: '', checked: true };
    f.node('#pm-groups-advanced').checked = false;
    // B entra mientras el borrador de A sigue abierto.
    f.run("scope='store-B'; me={role:'owner',uid:'owner-B'};");
    await f.run('saveProduct()');
    assert.equal(f.run('__writes.length'), 0, 'no write under owner B');
    // La generación de autenticación también invalida el contexto.
    f.run("scope='store-A'; me={role:'owner',uid:'owner-A'}; authGeneration=2;");
    await f.run('saveProduct()');
    assert.equal(f.run('__writes.length'), 0, 'no write after a new auth generation');
});

/* ---------- F4: disponibilidad de cobro ligada a identidad/tienda/moneda ---------- */
test('activation payment readiness is scoped, invalidated and refreshed by TTL', () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'owner-A'}; myStore={currency:'MXN'};`);
    assert.equal(f.run('activationPaymentStale(0)'), true, 'initial loading state is stale');
    f.run(`activationPayment={state:'ready',ready:true,checkedAt:0,readyProviders:['paypal'],key:activationPaymentKey()}`);
    assert.equal(f.run('activationPaymentStale(0)'), false, 'fresh success keyed to this identity serves');
    assert.equal(f.run(`activationPaymentStale(${5 * 60000 + 1})`), true, 'successful results expire after their TTL');
    f.run(`activationPayment={state:'ready',ready:true,checkedAt:0,readyProviders:[],key:JSON.stringify(['other','store-B','MXN'])}`);
    assert.equal(f.run('activationPaymentStale(0)'), true, 'another tenant/identity/currency key never serves');
    f.run(`activationPayment={state:'error',ready:false,checkedAt:0,readyProviders:[],key:activationPaymentKey()}`);
    assert.equal(f.run('activationPaymentStale(0)'), false, 'errors retry inside the recheck window');
    assert.equal(f.run(`activationPaymentStale(${5 * 60000 + 1})`), true, 'errors also recheck after the window');
    // Un resultado listo de otra identidad no completa el checklist.
    f.run(`activationPayment={state:'ready',ready:true,checkedAt:0,readyProviders:['paypal'],key:'["x","y","Z"]'}; storeSettings={...storeSettings, cashEnabled:false};`);
    assert.equal(f.run('activationSteps().find(s=>s.id==="payment").done'), false, 'stale ready result cannot complete the payment step');
    // El reset de identidad lo devuelve a loading sin datos previos.
    f.run('resetOwnerTransientState()');
    assert.deepEqual(JSON.parse(f.run('JSON.stringify(activationPayment)')),
        { state: 'loading', ready: false, checkedAt: 0, readyProviders: [], key: null });
    // Tampocó sobreviven borradores de credenciales ni estado de cupones/chats.
    f.run(`providerDrafts.set('store-A',{clientId:'secretive'}); saveProviderDraft('store-B',{clientSecret:'x'});`);
    f.run('resetOwnerTransientState()');
    assert.equal(f.run('providerDrafts.size'), 0, 'provider drafts clear on identity change');
});

/* ---------- F5: guardado del agente IA fusiona, no reemplaza ---------- */
test('saveAiConfig merges the remote ai map and labels unsaved toggles honestly', async () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'store-A'}; authGeneration=1;
        myStore={ai:{enabled:false, name:'Lupe', persona:'amigable', welcome:'hola', model:{provider:'demo'}}};
        globalThis.__updates=[];
        db={collection:()=>({doc:id=>({update:async(data)=>{globalThis.__updates.push({id,data});}})})};`);
    f.field('#ai-enabled', '', 'checkbox', true);
    f.field('#ai-name', 'Nueva');
    f.field('#ai-persona', 'profesional', 'select-one');
    f.field('#ai-welcome', 'bienvenido');
    await f.run('saveAiConfig()');
    const update = f.run('__updates[0]');
    assert.equal(update.id, 'store-A');
    assert.equal(update.data.ai.enabled, true);
    assert.equal(update.data.ai.model.provider, 'demo', 'unrelated remote fields survive the save');
    assert.equal(update.data.ai.persona, 'profesional');
    // Honestidad del estado: un toggle sin guardar nunca dice "guardado".
    f.run(`aiBaseline=['x']; aiBaselineRemote=null;`);
    f.run('renderAiReadiness()');
    assert.match(f.node('#ai-readiness').textContent, /sin guardar|not saved|não salvo/i);
    assert.doesNotMatch(f.node('#ai-readiness').textContent, /Guardado y activado|Saved and enabled|Salvo e ativado/i);
    // Navegar con borrador sucio sin cambio remoto no inventa conflicto.
    f.run(`aiBaselineRemote=canonicalRemoteMap(remoteAiConfig());`);
    f.node('#ai-conflict').hidden = true;
    f.run('fillAiConfigForm()');
    assert.equal(f.node('#ai-conflict').hidden, true, 'no false newer-version conflict without a remote change');
});

/* ---------- F7: límites de calendario en la zona de la tienda ---------- */
test('report ranges end at the next business day start (23/25-hour DST days included)', () => {
    const f = fixture();
    f.run(`myStore={timezone:'America/New_York'};`);
    const from = f.node('#report-from'), to = f.node('#report-to');
    from.value = '2026-03-08'; to.value = '2026-03-08';   // 8-mar-2026: el día dura 23 h (adelanto)
    const spring = f.run('reportRange()');
    assert.equal(spring.end - spring.start, 23 * 3600000, 'US spring-forward business day spans 23 hours');
    from.value = '2026-11-01'; to.value = '2026-11-01';   // 1-nov-2026: el día dura 25 h (atraso)
    const fall = f.run('reportRange()');
    assert.equal(fall.end - fall.start, 25 * 3600000, 'US fall-back business day spans 25 hours');
    from.value = '2026-10-31'; to.value = '2026-11-01';   // dos días con el atraso dentro
    const across = f.run('reportRange()');
    assert.equal(across.end - across.start, 49 * 3600000, 'a two-day range across fall-back spans 49 hours');
});

test('"This month" starts on the calendar month of the store timezone', () => {
    const f = fixture();
    f.run(`myStore={timezone:'America/Sao_Paulo'};`);
    f.node('#report-preset').value = 'month';
    f.node('#report-from').value = ''; f.node('#report-to').value = '';
    f.run('applyReportPreset()');
    const todayKey = f.run(`window.PizzaGoCore.businessDayKey('America/Sao_Paulo', new Date())`);
    assert.equal(f.node('#report-from').value, todayKey.slice(0, 8) + '01', 'month preset selects day 1, not today minus 31 days');
    assert.equal(f.node('#report-to').value, todayKey);
});

test('order search bounds use store-timezone next-day edges, not a fixed +24h', () => {
    const f = fixture();
    f.run(`myStore={timezone:'America/New_York'}; orderSearch.text=''; orderSearch.payment=''; orderSearch.source=''; orderSearch.from='2026-03-08'; orderSearch.to='2026-03-08';`);
    const bounds = f.run('orderSearchBounds()');
    const dayStart = f.run(`window.PizzaGoCore.tzDateFromInput('America/New_York','2026-03-08')`);
    assert.equal(bounds.from, dayStart);
    assert.equal(bounds.to - dayStart, 23 * 3600000, 'upper bound is the next business-day start (23h DST day)');
});

test('a late canonical timezone replaces only the today query, not the other listeners', () => {
    const f = fixture();
    f.run(`scope='t1'; me={role:'owner',uid:'t1'}; myStore=null;`);
    const subs = [];
    f.inject('__q', {
        where() { return this; }, orderBy() { return this; }, limit() { return this; },
        onSnapshot(callback) { subs.push(callback); callback({ docs: [], size: 0, metadata: { fromCache: false } }); return () => { subs.removed = (subs.removed || 0) + 1; }; }
    });
    f.inject('__dblike', { collection: () => f.context.__q });
    f.run('db=globalThis.__dblike');
    f.run('startOrdersListener()');
    const historySubs = subs.length;
    assert.equal(f.run('todayWindowTz'), 'America/Mexico_City', 'fallback window before the store loads');
    // Llega la zona canónica de la tienda (São Paulo): solo la suscripción de
    // "hoy" se rehace; historial y cola abierta siguen vivos.
    f.run(`myStore={timezone:'America/Sao_Paulo'}; syncTodayBusinessWindow();`);
    assert.equal(f.run('todayWindowTz'), 'America/Sao_Paulo', 'today window follows the canonical timezone');
    assert.equal(f.run('ordersUnsub !== null && openOrdersUnsub !== null'), true, 'history and open listeners survive');
    assert.equal(subs.length, historySubs + 1, 'exactly one new today subscription');
    // Sin cambio de zona no se duplica nada.
    f.run('syncTodayBusinessWindow()');
    assert.equal(subs.length, historySubs + 1);
});

/* ---------- F8: vencimiento de cupones estable en la zona de la tienda ---------- */
test('coupon expiry encodes and decodes the same business day in the store timezone', () => {
    const f = fixture();
    f.run(`myStore={timezone:'America/Mexico_City'};`);
    assert.equal(f.run(`couponExpiryFromInput('2026-10-05')`), '2026-10-06T05:59:59.999Z', 'CDMX end of the Oct 5 business day');
    assert.equal(f.run(`couponExpiryInputValue('2026-10-06T05:59:59.999Z')`), '2026-10-05', 'round trip returns the same day');
    // Repetir abrir→guardar nunca avanza la fecha.
    let stored = '2026-10-06T05:59:59.999Z';
    for (let i = 0; i < 3; i++) stored = f.run(`couponExpiryFromInput(couponExpiryInputValue(${JSON.stringify(stored)}))`);
    assert.equal(stored, '2026-10-06T05:59:59.999Z', 'repeated edit cycles keep the expiry stable');
    // Día de 25 h (fin del horario de verano en NY): el día de negocio termina
    // en la medianoche local siguiente (EST = UTC-5).
    f.run(`myStore={timezone:'America/New_York'};`);
    assert.equal(f.run(`couponExpiryFromInput('2026-11-01')`), '2026-11-02T04:59:59.999Z', '25-hour business day ends at next local midnight');
    assert.equal(f.run(`couponExpiryInputValue('2026-11-02T04:59:59.999Z')`), '2026-11-01');
    assert.equal(f.run(`couponExpiryInputValue(null)`), '', 'missing expiry stays empty');
});

/* ---------- F9/F10: identidad de reportes y comparación honesta ---------- */
function reportQuery(hostGet) {
    return { where() { return this; }, orderBy() { return this; }, limit() { return this; }, startAfter() { return this; }, get: hostGet };
}
const reportSnapshot = {
    docs: [{ id: 'o1', data: () => ({ tenantId: 'store-A', timestamp: new Date('2026-10-01T15:00:00Z'), status: 'completed', paymentStatus: 'paid', currency: 'MXN', totalMinor: 10000, items: [] }) }],
    size: 1
};

test('report comparison failures surface as unavailable instead of zero previous revenue', async () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'store-A'}; myStore={timezone:'America/Mexico_City'};`);
    f.node('#report-from').value = '2026-10-01';
    f.node('#report-to').value = '2026-10-02';
    let gets = 0;
    f.inject('__query', reportQuery(async () => { gets++; if (gets === 1) return reportSnapshot; throw new Error('previous-period read failed'); }));
    f.run('db={collection:()=>__query}');
    await f.run('loadReportOrders()');
    assert.equal(gets, 2, 'current range read, comparison attempted');
    assert.equal(f.run('reportCache.previousState'), 'error', 'comparison failure keeps its own state');
    assert.equal(f.run('reportCache.rows.length'), 1, 'the successful current range still renders');
    const summary = f.node('#reports-summary').innerHTML;
    assert.match(summary, /no disponible|unavailable|indisponível/i, 'comparison is reported unavailable');
    assert.doesNotMatch(summary, /sin cobros en el período anterior|no collections in the previous period/, 'a failed read is never claimed as zero previous revenue');
});

test('a cancelled comparison is a distinct state from an error', async () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'store-A'}; myStore={timezone:'America/Mexico_City'};`);
    f.node('#report-from').value = '2026-10-01';
    f.node('#report-to').value = '2026-10-02';
    let release;
    const firstRead = new Promise(resolve => { release = resolve; });
    let gets = 0;
    f.inject('__query', reportQuery(async () => {
        gets++;
        if (gets === 1) return await firstRead;
        throw new Error('cancelled mid-flight');
    }));
    f.run('db={collection:()=>__query}');
    const loading = f.run('loadReportOrders()');
    await new Promise(resolve => setImmediate(resolve));
    f.run('reportCancelFlag=true');   // el dueño cancela durante la comparación
    release(reportSnapshot);
    await loading;
    assert.equal(f.run('reportCache.previousState'), 'cancelled');
    assert.match(f.node('#reports-summary').innerHTML, /cancelad/i);
});

test('a replacement report request while busy is queued and runs after the current one', async () => {
    const f = fixture();
    f.run(`scope='store-A'; me={role:'owner',uid:'store-A'}; myStore={timezone:'America/Mexico_City'};`);
    let gets = 0;
    f.inject('__query', reportQuery(async () => { gets++; return { docs: [], size: 0 }; }));
    f.run('db={collection:()=>__query}');
    f.node('#report-from').value = '2026-10-01';
    f.node('#report-to').value = '2026-10-02';
    const first = f.run('loadReportOrders()');
    // Mientras la primera vuela, el dueño cambia el rango y vuelve a pedir:
    // la solicitud de reemplazo se encola (no se pierde ni se confunde).
    f.node('#report-from').value = '2026-09-01';
    f.node('#report-to').value = '2026-09-30';
    f.run('loadReportOrders()');
    assert.equal(f.run('reportQueued'), true, 'replacement request is queued, not dropped');
    await first;
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(gets >= 4, `the queued request re-queried both ranges (got ${gets} reads)`);
    assert.equal(f.run('reportCache.start'), f.run(`window.PizzaGoCore.tzDateFromInput('America/Mexico_City','2026-09-01')`),
        'the displayed result belongs to the replacement range');
});

/* ---------- F11: rebase de ajustes tras un guardado confirmado ---------- */
test('saving settings rebases acknowledged fields so later saves do not conflict with themselves', async () => {
    const f = fixture();
    f.run(`scope='demo'; me={role:'owner',uid:'demo'}; authGeneration=1;`);
    f.run(`storeSettings={storeName:'Old', whatsapp:'5215512345678', address:'Calle 1', hoursEs:'12', hoursEn:'', hoursPt:'', instagram:'', primaryColor:'', logo:'', timezone:'America/Mexico_City', cashEnabled:true, currency:'MXN'};`);
    f.run('fillSettingsForm()');
    f.field('#set-storeName', 'New');
    f.run(`globalThis.__writes=[]; db={collection:()=>({doc:()=>({set:async(data,o)=>{globalThis.__writes.push({data,o});}})})};`);
    await f.run('saveSettings()');
    assert.equal(f.run('__writes.length'), 1);
    assert.equal(JSON.parse(f.run('JSON.stringify(__writes[0].data)')).storeName, 'New');
    // El snapshot echo llega con el valor guardado; el dueño edita la dirección.
    f.run(`storeSettings={...storeSettings, storeName:'New'};`);
    f.field('#set-address', 'Avenida 2');
    f.run(`globalThis.__conflict=false; showFormConflict=(id,dirty)=>{ if(dirty) globalThis.__conflict=true; };`);
    await f.run('saveSettings()');
    assert.equal(f.run('__conflict'), false, 'own acknowledged save never raises an editing conflict');
    const second = JSON.parse(f.run('JSON.stringify(__writes[1].data)'));
    assert.deepEqual(Object.keys(second).filter(key => key !== 'updatedAt'), ['address'], 'the second save writes only the newly edited field');
});

/* ---------- F12: etiquetas accesibles por defecto ---------- */
test('confirmDialog always renders localized accept and cancel labels', () => {
    const f = fixture();
    f.run('openAdminModal=()=>{}; closeModal=()=>{};');
    f.run(`confirmDialog({ title: '¿Eliminar?', body: 'contenido' })`);
    assert.ok((f.node('#cd-cancel').textContent || '').trim().length > 0, 'cancel defaults to localized text');
    assert.ok((f.node('#cd-accept').textContent || '').trim().length > 0, 'accept defaults to localized text');
    assert.equal(f.node('#cd-cancel').textContent, 'Cancelar');
    assert.equal(f.node('#cd-accept').textContent, 'Aceptar');
    // Etiquetas explícitas se preservan.
    f.run(`confirmDialog({ title:'t', body:'b', confirmLabel:'Sí, eliminar', cancelLabel:'Conservar' })`);
    assert.equal(f.node('#cd-cancel').textContent, 'Conservar');
    assert.equal(f.node('#cd-accept').textContent, 'Sí, eliminar');
});
