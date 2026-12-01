/* Isolated browser smoke checks. Never loads .env, real SDKs, or server handlers. */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'output', 'browser-smoke');
const publicFiles = new Set(['admin.html', 'admin.css', 'admin.js', 'admin-i18n.js', 'config.js', 'core.js', 'icons.js', 'menu-data.js', 'analytics.js', 'tienda.html', 'styles.css', 'script.js', 'chat.js', 'index.html', 'index_en.html', 'index_pt.html', 'scroll-fx.css', 'scroll-fx.js', 'landing-checkout.js']);
const report = { startedAt: new Date().toISOString(), isolation: 'Loopback only; synthetic Firebase/Auth; external requests and all data writes blocked. POST /api/checkout (quote), /api/ai-chat and /api/leads are canned contract stubs without side effects.', cases: [], blockedExternalRequests: 0, forbiddenRequests: [], failures: [] };

// Kept independent of menu-data.js: the app intentionally clears demo products for tenants.
const catalog = [{
    id: 'fixture-pizza', name: 'Pizza de prueba', nameEn: 'Test pizza', namePt: 'Pizza de teste',
    desc: 'Descripción de prueba', descEn: 'Test description', descPt: 'Descrição de teste',
    cat: 'pizzas', price: 120, available: true, badge: 'picante', kcal: 800,
    sizes: [{ id: 'size-grande', name: 'Grande', nameEn: 'Large', namePt: 'Grande PT', price: 120 }],
    groups: [{ id: 'group-extras', name: 'Extras', nameEn: 'Extras', namePt: 'Adicionais', type: 'check', required: false, choices: [{ id: 'choice-queso', label: 'Queso', labelEn: 'Cheese', labelPt: 'Queijo', price: 25 }] }]
}];
const branchesFixture = [{ id: 'centre', name: 'Fixture Centre', active: true, address: 'Synthetic address', hours: '12:00–22:00' }];
// Coupon expiry = último instante del día de negocio 2026-10-05 en America/Mexico_City.
const couponFixture = { type: 'coupon', code: 'TEST10', kind: 'percent', value: 10, minSubtotal: 0, label: 'Fixture', active: true, expiresAt: '2026-10-06T05:59:59.999Z' };
const ordersFixture = [
    { id: 'ord-1', tenantId: 'TENANT', orderId: 'ORD-aaaa0001', status: 'ready', paymentStatus: 'paid', currency: 'MXN', totalMinor: 25000, timestamp: new Date(Date.now() - 5 * 60e3), items: [{ name: 'Pizza de prueba', quantity: 2, unitPrice: 125 }], customerInfo: { name: 'Carla Fixture', phone: '5215500000000' }, branchName: 'Fixture Centre', branchId: 'centre', paymentMethod: 'cash' },
    { id: 'ord-2', tenantId: 'TENANT', orderId: 'ORD-bbbb0002', status: 'pending_review', paymentStatus: 'pending', currency: 'MXN', totalMinor: 12000, timestamp: new Date(Date.now() - 10 * 60e3), items: [{ name: 'Pizza de prueba', quantity: 1, unitPrice: 120 }], customerInfo: { name: 'Beto Fixture' }, branchName: 'Fixture Centre', branchId: 'centre', paymentMethod: 'cash' },
    { id: 'ord-3', tenantId: 'TENANT', orderId: 'ORD-cccc0003', status: 'completed', paymentStatus: 'completed', currency: 'MXN', totalMinor: 30000, timestamp: new Date(Date.now() - 30 * 86400e3), items: [{ name: 'Pizza de prueba', quantity: 3, unitPrice: 100 }], customerInfo: { name: 'Carla Fixture' }, branchName: 'Fixture Centre', branchId: 'centre', paymentMethod: 'cash' }
];

const fixture = `(() => {
    const params = new URLSearchParams(location.search);
    const mode = params.get('fixture') || 'login';
    const branchState = params.get('branches') || 'populated';   // populated | empty | error
    const ordersOn = params.get('orders') !== '0';
    const chatsError = params.get('chatsError') === '1';
    const ordersDelay = Number(params.get('ordersDelay') || 0);
    const expiredPlan = params.get('plan') === 'expired';
    const products = ${JSON.stringify(catalog)};
    const branchDocs = ${JSON.stringify(branchesFixture)};
    const coupons = ${JSON.stringify([couponFixture])};
    const orders = ${JSON.stringify(ordersFixture)}.map(o => ({ ...o, tenantId: 'fixture-owner', timestamp: new Date(o.timestamp) }));
    window.__fixture = { writes: 0, paths: [], authHandler: null };
    const blocked = () => { window.__fixture.writes++; throw Error('Browser fixture blocks all mutations'); };
    const makeUser = (uid, email) => ({ uid, email, emailVerified: mode !== 'verify', displayName: uid === 'fixture-owner' ? 'Ana Fixture' : 'Bruno Fixture', getIdToken: async () => 'fixture-only', reload: async () => {}, sendEmailVerification: blocked });
    const user = makeUser('fixture-owner', 'owner@example.invalid');
    const store = { storeName: 'Local QA Store', currency: 'MXN', cashEnabled: true, status: 'active', plan: 'anual', activeUntil: new Date(expiredPlan ? '2020-01-01' : '2099-01-01'), createdAt: new Date(expiredPlan ? '2025-01-01' : Date.now()), ai: { enabled: false }, telegram: { linked: false }, address: 'Synthetic fixture', hoursEs: '12:00–22:00', whatsapp: '5215512345678', promos: coupons };
    const toNum = value => value instanceof Date ? value.getTime() : (value && typeof value.toMillis === 'function' ? value.toMillis() : value);
    const matchesFilters = (row, filters) => filters.every(([key, op, value]) => {
        if (op === '==') return row[key] === value;
        if (op === 'in') return value.includes(row[key]);
        if (op === '>=') return toNum(row[key]) >= toNum(value);
        if (op === '<') return toNum(row[key]) < toNum(value);
        return true;
    });
    const snapshot = (name, isDoc, filters = []) => {
        if (isDoc) {
            const isStore = name.startsWith('stores/');
            const data = isStore || name === 'settings/store' ? store : name.startsWith('users/') ? { role: 'owner' } : name.startsWith('storePrivate/') ? { ownerEmail: user.email } : {};
            return { id: name.split('/').at(-1), exists: !name.includes('missing-tenant') && (mode !== 'onboarding' || !isStore), data: () => data };
        }
        let values = [];
        if (name.includes('missing-tenant')) values = [];
        else if (name.endsWith('/menu') || name === 'menu') values = products;
        else if (name.endsWith('/branches') || name === 'branches') values = branchState === 'populated' ? branchDocs : [];
        else if (name === 'orders') values = ordersOn ? orders : [];
        else if (name.startsWith('aiChats')) values = [];
        values = values.filter(row => matchesFilters(row, filters));
        const docs = values.map(data => ({ id: data.id, data: () => data }));
        return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn), docChanges: () => docs.map(doc => ({ type: 'added', doc })), metadata: { fromCache: false } };
    };
    const ref = (name, isDoc = false, filters = []) => ({
        id: name.split('/').at(-1), collection: n => ref(name + '/' + n), doc: n => ref(name + '/' + n, true),
        where(...filter) { return ref(name, isDoc, [...filters, filter]); }, orderBy() { return ref(name, isDoc, filters); }, limit() { return ref(name, isDoc, filters); }, startAfter() { return ref(name, isDoc, filters); },
        get: async () => { if (ordersDelay) await new Promise(resolve => setTimeout(resolve, ordersDelay)); return snapshot(name, isDoc, filters); },
        onSnapshot(fn, err) {
            window.__fixture.paths.push(name);
            let active = true;
            queueMicrotask(() => {
                if (!active) return;
                if (name.endsWith('/branches') && branchState === 'error') err ? err({ code: 'permission-denied' }) : fn(snapshot(name, isDoc, filters));
                else if (name === 'orders' && params.get('ordersError') === '1') err ? err({ code: 'unavailable' }) : fn(snapshot(name, isDoc, filters));
                else if (name.startsWith('aiChats') && chatsError) err ? err({ code: 'permission-denied' }) : fn(snapshot(name, isDoc, filters));
                else fn(snapshot(name, isDoc, filters));
            });
            return () => { active = false; };
        },
        set: blocked, update: blocked, delete: blocked, add: blocked
    });
    const db = { collection: n => ref(n), batch: () => ({ set: blocked, update: blocked, commit: blocked }), runTransaction: blocked };
    let signedIn = mode !== 'login';
    const auth = {
        get currentUser() { return signedIn ? user : null; },
        onAuthStateChanged(fn) { window.__fixture.authHandler = fn; if (signedIn) queueMicrotask(() => fn(user)); return () => {}; },
        getRedirectResult: async () => ({ user: null }), signOut: async () => { signedIn = false; window.__fixture.authHandler?.(null); },
        signInWithEmailAndPassword: blocked, createUserWithEmailAndPassword: blocked, signInWithPopup: blocked, signInWithRedirect: blocked, sendPasswordResetEmail: blocked
    };
    // Account-transition helper: same channel the real auth layer uses.
    window.__fixture.switchUser = next => { window.__fixture.authHandler?.(next); };
    window.__fixture.makeUser = makeUser;
    const firestore = Object.assign(() => db, { Timestamp: { fromDate: d => d }, FieldValue: { serverTimestamp: () => new Date() } });
    const authFactory = Object.assign(() => auth, { GoogleAuthProvider: class {}, FacebookAuthProvider: class {}, OAuthProvider: class {} });
    window.firebase = { apps: [], initializeApp() { this.apps.push({}); }, auth: authFactory, firestore };
})();`;

await fs.mkdir(output, { recursive: true });
const axeSource = await fs.readFile(require.resolve('axe-core/axe.min.js'));
const aiRequests = [];   // canned contract log: { mode, storeId, history, message }
let holdAiRequests = false;
let leadsMode = 'ok';       // 'ok' | 'fail' — canned /api/leads outcome
let checkoutMode = 'ok';    // 'ok' | 'fail' — canned /api/checkout outcome
const heldAi = [];
const server = http.createServer(async (req, res) => {
    try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const pathname = url.pathname;
        if (pathname === '/api/ai-chat' && req.method === 'POST') {
            let body = '';
            for await (const chunk of req) body += chunk;
            const parsed = JSON.parse(body || '{}');
            const entry = { mode: parsed.mode, storeId: parsed.storeId, history: parsed.history ?? null, message: parsed.message };
            aiRequests.push(entry);
            const answer = parsed.mode === 'copilot'
                ? { reply: 'Respuesta del copiloto (fixture)' }
                : { message: 'Respuesta del agente (fixture)' };
            if (holdAiRequests) heldAi.push(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); });
            else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); }
            return;
        }
        if (pathname === '/api/checkout' && req.method === 'POST') {
            if (checkoutMode === 'fail') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'service_unavailable' }));
                return;
            }
            // Legitimate subscription-quote contract, canned without side effects.
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ quote: { id: 'quote-fixture', totalMinor: 49000, currency: 'USD' }, providers: [{ id: 'paypal', label: 'PayPal', ready: false, reason: 'Synthetic fixture: payments disabled' }] }));
            return;
        }
        if (pathname === '/api/leads' && req.method === 'POST') {
            // Canned lead-form contract. Nothing is stored; failure mode is switchable.
            let body = '';
            for await (const chunk of req) body += chunk;
            if (leadsMode === 'fail') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Synthetic fixture: leads endpoint failed' }));
                return;
            }
            JSON.parse(body || '{}'); // malformed payloads surface as harness errors
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }
        if (pathname === '/__leads-mode') { leadsMode = url.searchParams.get('set') === 'fail' ? 'fail' : 'ok'; res.writeHead(200).end(leadsMode); return; }
        if (pathname === '/__checkout-mode') { checkoutMode = url.searchParams.get('set') === 'fail' ? 'fail' : 'ok'; res.writeHead(200).end(checkoutMode); return; }
        if (pathname === '/__hold-ai') { holdAiRequests = true; res.writeHead(200); res.end('holding'); return; }
        if (pathname === '/__release-ai') {
            holdAiRequests = false;
            const pending = heldAi.splice(0);
            res.writeHead(200); res.end(`released:${pending.length}`);
            setTimeout(() => pending.forEach(release => release()), 50);
            return;
        }
        if (pathname === '/__fixture-state') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ aiRequests, writes: 'see-per-page' }));
            return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            report.forbiddenRequests.push(`${req.method} ${pathname}`);
            res.writeHead(405); res.end('Fixture blocks mutations'); return;
        }
        let data, type = 'application/javascript; charset=utf-8';
        if (pathname === '/__fixture.js') data = fixture;
        else if (pathname === '/__axe.js') data = axeSource;
        else if (pathname === '/api/config') {
            data = JSON.stringify({ firebaseConfig: { apiKey: 'fixture', projectId: 'fixture-only' }, authProviders: { google: true, facebook: false, microsoft: false } }); type = 'application/json';
        } else if (pathname === '/api/integrations') {
            data = JSON.stringify({ currency: 'MXN', providers: ['paypal', 'stripe', 'mercadopago'].map(id => ({ id, label: id, ready: false, connected: false, reason: 'Synthetic fixture: payments disabled' })) }); type = 'application/json';
        } else {
            let file = decodeURIComponent(pathname.slice(1));
            // raíz e idiomas de la landing — mismos rewrites que Vercel sirve en producción
            if (file === '' || file === '/') file = 'index.html';
            if (file === 'index_en') file = 'index_en.html';
            if (file === 'index_pt') file = 'index_pt.html';
            if (!publicFiles.has(file) && !/^assets\/[a-zA-Z0-9_\/.-]+\.(png|jpg|jpeg|svg|webp|ico|woff2?|css|js)$/.test(file)) { res.writeHead(404); res.end('Not found'); return; }
            data = await fs.readFile(path.join(root, file));
            type = ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff' })[path.extname(file)] || type;
            if (file.endsWith('.html')) {
                data = data.toString().replace(/<script\b[^>]*\bsrc=["']https:\/\/www\.gstatic\.com\/firebasejs\/[^"']+["'][^>]*>\s*<\/script>/gi, '').replace('</head>', '<script defer src="/__fixture.js"></script></head>');
            }
        }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(data);
    } catch (error) { res.writeHead(404); res.end('Fixture resource unavailable'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const save = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const settle = (page, ms = 550) => page.waitForTimeout(ms); // Let real app transitions finish before focus/contrast checks.

async function scan(page, name, locale, width, allowedWrites = 0) {
    const result = await page.evaluate(async () => {
        const results = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
        return {
            lang: document.documentElement.lang, scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth,
            writes: window.__fixture.writes, subscriptions: window.__fixture.paths,
            violations: results.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })),
            incomplete: results.incomplete.map(v => ({ id: v.id, nodes: v.nodes.length }))
        };
    });
    if (result.scrollWidth > result.viewport + 1) {
        result.overflowSources = await page.evaluate(() => {
            const vw = document.documentElement.clientWidth;
            return [...document.querySelectorAll('body *')]
                .filter(el => el.getBoundingClientRect().right > vw + 1 && getComputedStyle(el).position !== 'fixed')
                .slice(0, 10)
                .map(el => `${el.tagName}.${String(el.className).slice(0, 40)}#${el.id} right=${Math.round(el.getBoundingClientRect().right)} text="${(el.textContent || '').trim().slice(0, 40)}"`);
        });
    }
    report.cases.push({ name, locale, width, ...result });
    await save();
    assert.equal(result.lang.split('-')[0], locale, `${name}: document language`);
    assert.ok(result.scrollWidth <= result.viewport + 1, `${name}: horizontal overflow ${result.scrollWidth}/${result.viewport}`);
    assert.equal(result.writes, allowedWrites, `${name}: attempted fixture mutation`);
    assert.deepEqual(result.violations, [], `${name}: axe accessibility violations (see report.json)`);
}

async function checkDialog(page, selector, expectedFirst) {
    const dialog = page.locator(selector);
    await settle(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), expectedFirst, `${selector}: initial focus`);
    const ids = await dialog.evaluate(el => {
        const nodes = [...el.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
            .filter(n => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
        nodes.forEach((n, i) => n.dataset.smokeFocus = String(i));
        return { first: nodes[0].dataset.smokeFocus, last: nodes.at(-1).dataset.smokeFocus };
    });
    await dialog.locator(`[data-smoke-focus="${ids.last}"]`).focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.smokeFocus), ids.first, `${selector}: forward focus wrap`);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.smokeFocus), ids.last, `${selector}: backward focus wrap`);
}

async function open(page, pathname) {
    await page.goto(origin + pathname, { waitUntil: 'load' });
    await page.addScriptTag({ url: origin + '/__axe.js' });
    await settle(page);
}

/* Navegación como usuario real: en móvil las secciones no prioritarias se
   alcanzan por la hoja "Más", igual que haría el dueño. */
const MORE_SHEET_VIEWS = ['ai', 'copilot', 'reports', 'branches', 'kitchen', 'accounts', 'licenses', 'leads'];
async function gotoView(page, view, width) {
    if (width > 900 || !MORE_SHEET_VIEWS.includes(view)) {
        await page.locator(`.side-link[data-view="${view}"]`).click();
    } else {
        await page.locator('#more-nav-btn').click();
        await settle(page, 250);
        await page.locator(`#more-nav-grid .side-link[data-view="${view}"]`).click();
    }
    await settle(page);
}

async function storefront(page, locale, width) {
    await open(page, `/tienda.html?store=fixture-owner&lang=${locale}`);
    const card = page.locator('.item-card').first();
    await card.waitFor();
    assert.match(await card.innerText(), new RegExp({ es: 'Pizza de prueba', en: 'Test pizza', pt: 'Pizza de teste' }[locale]));
    await scan(page, 'store-menu', locale, width);
    // Single tenant metadata subscription is part of the bounded read contract.
    assert.equal(await page.evaluate(() => __fixture.paths.filter(p => p === 'stores/fixture-owner').length), 1);
    await card.click();
    await checkDialog(page, '#item-sheet', 'sheet-close');
    await scan(page, 'store-product-dialog', locale, width);
    await page.locator('#sheet-body [data-group]').click();
    assert.ok(await page.locator('#sheet-body [data-group] input').isChecked());
    await page.locator('#qty-plus').click();
    assert.equal(await page.locator('#qty-val').innerText(), '2');
    await page.locator('#sheet-add').click();
    await settle(page);
    assert.equal(await page.locator('#cart-count').innerText(), '2');
    await page.locator('#cart-icon').click();
    await settle(page);
    assert.equal(await page.locator('.cart-mini-qty span').innerText(), '2');
    const expectedTotal = await page.evaluate(lang => PizzaGoCore.formatMoney(29000, 'MXN', lang), locale);
    const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('pizzago_cart_v3:fixture-owner')));
    assert.equal(cart[0].unitPrice, 145);
    assert.equal(cart[0].quantity, 2);
    assert.equal(await page.locator('#cart-total').innerText(), expectedTotal);
    await page.locator('[data-inc="0"]').click();
    assert.equal(await page.locator('.cart-mini-qty span').innerText(), '3');
    assert.match(await page.locator('#cart-total').innerText(), /435/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#cart-sidebar').getAttribute('aria-hidden'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'cart-icon');
    await page.screenshot({ path: path.join(output, `store-${locale}-${width}.png`), fullPage: true });
    await open(page, `/tienda.html?store=missing-tenant&lang=${locale}`);
    assert.equal(await page.locator('#tenant-gate').getAttribute('aria-hidden'), 'false');
    assert.equal(await page.locator('.item-card').count(), 0, 'Missing tenant must never expose the demo catalog');
    assert.equal(await page.locator('#cart-count').innerText(), '0', 'Cart must be scoped to tenant');
}

/* ===== Landing cinematográfica (ES/EN/PT): nav, capas, estados y contratos ===== */
const LANDING_PATH = { es: '/', en: '/index_en', pt: '/index_pt' };

async function landing(page, locale, width) {
    await open(page, LANDING_PATH[locale]);
    await settle(page, 2000); // las entradas cinematográficas deben terminar antes de medir contraste
    // La capa sfx se construye igual en los tres idiomas (paridad de mejora progresiva).
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('sfx')), true, 'cinematic layer builds');
    if (width >= 1024) {
        assert.equal(await page.locator('#features .sfx-lane').count(), 2, 'two feature lanes on desktop');
        assert.equal(await page.evaluate(() => [...document.querySelectorAll('#features .feat')].every(c => !c.closest('[aria-hidden="true"]'))), true, 'feature cards stay in the accessibility tree');
    } else {
        assert.equal(await page.locator('#features .sfx-lane').count(), 0, 'no pinned lanes on mobile');
    }
    // Menú disclosure: un único umbral (burger ≤1100) con foco y scroll restituidos.
    const burgerVisible = width <= 1100;
    assert.equal(await page.locator('#nav-burger').isVisible(), burgerVisible, 'burger matches the 1100px CSS breakpoint');
    if (burgerVisible) {
        await page.click('#nav-burger');
        assert.equal(await page.locator('#nav-sheet').isVisible(), true, 'sheet opens');
        assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden', 'sheet locks body scroll');
        const fits = await page.evaluate(() => document.getElementById('nav-sheet').getBoundingClientRect().height <= innerHeight + 1);
        assert.equal(fits, true, 'sheet never exceeds the dynamic viewport');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#nav-sheet').isHidden(), true, 'Escape closes the sheet');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'nav-burger', 'Escape restores the trigger focus');
        assert.equal(await page.evaluate(() => document.body.style.overflow), '', 'body scroll unlocked after close');
    }
    // Selector de idioma: tres destinos fijos y exactamente el actual marcado.
    const langs = await page.locator('.lang-sw a').evaluateAll(els => els.map(a => [a.getAttribute('href'), a.hasAttribute('aria-current')]));
    assert.deepEqual(langs, [
        ['/', locale === 'es'], ['/index_en', locale === 'en'], ['/index_pt', locale === 'pt']
    ], 'language targets and current page');
    // Destinos de CTA preservados: prueba → app, demo → tienda.
    assert.equal(await page.locator('.hero-cta .btn-primary').getAttribute('href'), 'https://app.pizzago.online', 'trial CTA destination preserved');
    assert.equal(await page.locator('.hero-cta .btn-ghost').getAttribute('href'), '/tienda', 'demo CTA destination preserved');
    // FAQ disclosure
    const faq = page.locator('.faq details').first();
    await faq.locator('summary').click();
    assert.equal(await faq.evaluate(d => d.open), true, 'FAQ details expand');
    // Chat: abrir/cerrar con foco contenido (sin enviar nada al agente real).
    await page.click('.pg-chat-fab');
    await settle(page, 300);
    assert.equal(await page.locator('.pg-chat-panel').isVisible(), true, 'chat panel opens');
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('pg-chat-input')), true, 'chat focuses the input');
    assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.pg-chat-input')).fontSize) >= 16), true, 'chat input renders at ≥16px');
    await page.keyboard.press('Escape');
    await settle(page, 200);
    assert.equal(await page.locator('.pg-chat-panel').isHidden(), true, 'Escape closes the chat');
    // Navegación por ancla predecible con offset del nav (misma ruta que un usuario).
    if (burgerVisible) await page.click('#nav-burger');
    await page.locator(burgerVisible ? '#nav-sheet a[href="#pricing"] >> nth=0' : '.nav-links a[href="#pricing"]').click();
    await settle(page, 1200);
    assert.ok(await page.evaluate(() => document.getElementById('pricing').getBoundingClientRect().top > -120), 'anchor navigation lands with the sticky-nav offset');
    assert.equal(await page.evaluate(() => document.getElementById('nav-sheet').hidden), true, 'anchor selection closes the sheet');
    await scan(page, 'landing', locale, width);
    await page.screenshot({ path: path.join(output, `landing-${locale}-${width}.png`), fullPage: false });
}

async function landingReducedMotion(page, locale, width) {
    await open(page, LANDING_PATH[locale]);
    await settle(page, 900);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('sfx')), false, 'reduced motion at load: no cinematic layer');
    const hidden = await page.evaluate(() => [...document.querySelectorAll('.reveal')].filter(el => getComputedStyle(el).opacity !== '1').length);
    assert.equal(hidden, 0, 'all revealed content is visible under reduced motion');
    await scan(page, 'landing-reduced-motion', locale, width);
}

async function landingNoIO(page, locale, width) {
    await open(page, LANDING_PATH[locale]);
    await settle(page, 700);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('sfx')), false, 'no IntersectionObserver: cinematic layer declines');
    const hidden = await page.evaluate(() => [...document.querySelectorAll('.reveal')].filter(el => getComputedStyle(el).opacity !== '1').length);
    assert.equal(hidden, 0, 'unsupported observers still reveal all content');
    await scan(page, 'landing-no-io', locale, width);
}

async function landingShortHeight(page, locale) {
    await open(page, LANDING_PATH[locale]);
    await settle(page, 1200);
    // 400px de alto: la escena sticky no cabe → flujo normal, pasos legibles.
    assert.equal(await page.locator('#how .sfx-stage').count(), 0, 'short viewport falls back to the flowing layout');
    assert.equal(await page.locator('#how .how-step').count(), 4, 'all onboarding steps render');
    await scan(page, 'landing-short-height', locale, 1280);
}

async function landingLeads(page, locale) {
    await open(page, LANDING_PATH[locale]);
    await page.evaluate(u => fetch(u), origin + '/__leads-mode?set=fail');
    await settle(page, 700);
    await page.locator('#lead-form [name="name"]').fill('Ana Fixture');
    await page.locator('#lead-form [name="business"]').fill('Pizzería Fixture');
    await page.locator('#lead-form [name="phone"]').fill('55 1234 5678');
    await page.locator('#lead-submit').click();
    await page.locator('#lead-note:not([hidden])').waitFor();
    assert.match(await page.locator('#lead-note').innerText(), /automá|automat|autom/i, 'lead failure surfaces an explicit fallback');
    assert.equal(await page.locator('#lead-note a').count(), 1, 'failure fallback offers a direct contact link');
    assert.equal(await page.locator('#lead-note').getAttribute('role'), 'status', 'lead status is a polite live region');
    await page.evaluate(u => fetch(u), origin + '/__leads-mode?set=ok');
    await page.locator('#lead-submit').click();
    await page.waitForFunction(() => /Recibido|Got it|Recebido|recebido/i.test(document.getElementById('lead-note').textContent || ''));
    assert.equal(await page.evaluate(() => __fixture.writes), 0, 'lead path performs no data writes');
    // El botón "hablar con ventas" enfoca el formulario cuando el scroll termina.
    await page.locator('[data-lead-plan]').first().click();
    await page.waitForFunction(() => document.activeElement && document.activeElement.name === 'name', null, { timeout: 4000 });
    const planPreset = await page.locator('#lead-plan-select').inputValue();
    assert.ok(planPreset.length > 0, 'plan preselection survives the handoff');
    await settle(page, 900); // el escalonado del formulario debe terminar antes del contraste
    await scan(page, 'landing-lead-form', locale, 390);
}

async function landingCheckoutStates(page, locale) {
    await open(page, LANDING_PATH[locale]);
    await page.evaluate(u => fetch(u), origin + '/__checkout-mode?set=fail');
    await settle(page, 700);
    await page.locator('[data-open-checkout="plan"][data-plan="mensual"]').click();
    await settle(page, 600);
    const dialog = page.locator('#platform-checkout');
    assert.equal(await dialog.evaluate(d => d.open), true, 'checkout dialog opens');
    const retry = dialog.locator('.btn-secondary', { hasText: /Reintentar|Retry|Tentar/i });
    await retry.waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement.closest('#platform-checkout') !== null), true, 'focus starts inside the dialog');
    // Reintento tras recuperar el servicio: la cotización vuelve sin recargar.
    await page.evaluate(u => fetch(u), origin + '/__checkout-mode?set=ok');
    await retry.click();
    await dialog.locator('.checkout-quote').waitFor({ timeout: 5000 });
    assert.match(await dialog.locator('.checkout-quote').innerText(), /Total:/, 'quote renders after retry');
    assert.equal(await dialog.locator('.provider-buttons button:disabled').count(), 1, 'unconfigured provider stays disabled with its reason');
    await page.locator('#platform-checkout-close').click();
    await settle(page, 200);
    assert.equal(await dialog.evaluate(d => d.open), false, 'dialog closes');
    assert.equal(await page.evaluate(() => __fixture.writes), 0, 'checkout exploration performs no writes');
}


async function loginStates(page, locale, width) {
    await open(page, `/admin.html?fixture=login&lang=${locale}`);
    await page.locator('#email').fill('draft@example.invalid');
    await page.locator('#password').fill('draft-untouched');
    await page.locator('#admin-language').selectOption(locale === 'pt' ? 'en' : 'pt');
    await page.locator('#admin-language').selectOption(locale);
    assert.equal(await page.locator('#email').inputValue(), 'draft@example.invalid');
    assert.equal(await page.locator('#password').inputValue(), 'draft-untouched');
    // Social-login flags come from /api/config: unavailable providers stay hidden.
    assert.equal(await page.locator('#google-login-btn').isVisible(), true, 'google provider visible per config');
    assert.equal(await page.locator('#facebook-login-btn').isHidden(), true, 'facebook provider hidden per config');
    assert.equal(await page.locator('#microsoft-login-btn').isHidden(), true, 'microsoft provider hidden per config');
    await scan(page, 'admin-login', locale, width);
    await page.locator('#show-signup-link').click();
    await scan(page, 'admin-signup', locale, width);
    if (width === 390) {
        await open(page, `/admin.html?fixture=verify&lang=${locale}`);
        await page.locator('#verify-view').waitFor({ state: 'visible' });
        await scan(page, 'admin-email-verification', locale, width);
        await open(page, `/admin.html?fixture=onboarding&lang=${locale}`);
        await page.locator('#onboarding-view').waitFor({ state: 'visible' });
        await scan(page, 'admin-onboarding', locale, width);
    }
}

async function emptyOwnerState(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&orders=0&branches=empty&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    // Honest empty dashboard: zeros are never presented before data loads.
    assert.equal(await page.locator('#stat-today').innerText(), '0', 'empty owner shows the real zero after load');
    const activation = page.locator('#activation-checklist');
    assert.equal(await activation.isVisible(), true, 'activation checklist is visible for a new owner');
    const checklistText = await activation.innerText();
    assert.match(checklistText, /sucursal/i, 'branch step pending on an empty store');
    await page.screenshot({ path: path.join(output, `admin-empty-owner-dashboard-${locale}-${width}.png`), fullPage: true });
    await gotoView(page, 'branches', width);
    const emptyBranches = await page.locator('#branches-list').innerText();
    assert.match(emptyBranches, /no tiene sucursales guardadas|has no saved branches|não tem unidades salvas/i, 'genuine empty branch state');
    assert.doesNotMatch(emptyBranches, /Fixture Centre/, 'demo examples never masquerade as saved branches');
    await scan(page, 'admin-empty-owner-branches', locale, width);
    await page.screenshot({ path: path.join(output, `admin-empty-owner-${locale}-${width}.png`), fullPage: true });
}

async function branchErrorState(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&branches=error&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'branches', width);
    const errorText = await page.locator('#branches-list').innerText();
    assert.match(errorText, /no se pudieron cargar|could not be loaded|não foi possível/i, 'branch error state is explicit');
    assert.equal(await page.locator('#branches-list .btn-secondary').count(), 1, 'retry control offered');
    assert.doesNotMatch(errorText, /Fixture Centre/, 'errors never fabricate demo branches');
    await scan(page, 'admin-branches-error', locale, width);
    await page.screenshot({ path: path.join(output, `admin-branches-error-${locale}-${width}.png`), fullPage: true });
}

async function settingsTour(page, locale, width) {
    await gotoView(page, 'settings', width);
    await settle(page, 900);
    // Store URL renders as an input value (never textContent).
    const storeUrl = await page.locator('#store-url').inputValue();
    assert.match(storeUrl, /store=fixture-owner/, 'store URL input carries the tenant link');
    // Subscription quote contract renders from the stub without errors.
    // (The card sits in a collapsible <details> on mobile: textContent works
    // regardless of the disclosure state, innerText would report ''. )
    await settle(page, 600);
    const subscription = await page.locator('#sub-paypal-container').textContent();
    assert.match(subscription, /Total:|USD|medios de pago|payment methods/i, 'subscription quote area renders');
    // Conflict bars stay hidden while nothing is dirty.
    assert.equal(await page.locator('#settings-conflict').isHidden(), true);
    // Draft preservation: edit, then let a fresh snapshot arrive.
    await page.locator('#set-storeName').fill('Edited Draft Name');
    await page.evaluate(() => window.dispatchEvent(new Event('pizzago:admin-language-change')));
    await page.locator('#admin-language').selectOption(locale === 'es' ? 'en' : 'es');
    await page.locator('#admin-language').selectOption(locale);
    assert.equal(await page.locator('#set-storeName').inputValue(), 'Edited Draft Name', 'locale switch preserves the draft');
    // Trilingual hours + branding/timezone settings exist and keep drafts too.
    assert.equal(await page.locator('#set-hours-en').count(), 1, 'EN hours input present');
    assert.equal(await page.locator('#set-hours-pt').count(), 1, 'PT hours input present');
    assert.equal(await page.locator('#set-tz').count(), 1, 'store timezone select present');
    await page.locator('#set-hours-en').fill('Mon–Sun 12:00–22:00');
    await page.evaluate(() => window.dispatchEvent(new Event('pizzago:admin-language-change')));
    assert.equal(await page.locator('#set-hours-en').inputValue(), 'Mon–Sun 12:00–22:00', 'hours drafts survive copy refresh');
    await scan(page, 'admin-settings', locale, width);
    await page.locator('details.settings-collapse').first().evaluate(d => d.open = true);
    await page.screenshot({ path: path.join(output, `admin-settings-${locale}-${width}.png`), fullPage: true });
}

async function reportsTour(page, locale, width) {
    await gotoView(page, 'reports', width);
    await settle(page, 700);
    await scan(page, 'admin-reports', locale, width);
}

async function aiAndCopilotTour(page, locale, width) {
    await gotoView(page, 'ai', width);
    await settle(page);
    // Readiness copy distinguishes saved/enabled from actually tested.
    const readiness = await page.locator('#ai-readiness').innerText();
    assert.match(readiness, /desactivado|disabled|desativado/i, 'AI readiness states the disabled truth');
    await page.locator('#ai-enabled').click();
    await settle(page, 200);
    // Un toggle sin guardar JAMÁS se anuncia como guardado.
    const unsaved = await page.locator('#ai-readiness').innerText();
    assert.match(unsaved, /pruébalo|test it|teste/i, 'enabled agent asks for a real test');
    assert.doesNotMatch(unsaved, /Guardado y activado|Saved and enabled|Salvo e ativado/i, 'unsaved toggle is labeled as a draft');
    // Navegar fuera y volver con un borrador sucio NO inventa un conflicto
    // de "versión guardada más reciente" (no hubo cambio remoto).
    await gotoView(page, 'settings', width);
    await gotoView(page, 'ai', width);
    await settle(page, 300);
    assert.equal(await page.locator('#ai-conflict').isHidden(), true, 'no false conflict without a remote change');
    assert.equal(await page.locator('#ai-enabled').isChecked(), true, 'draft toggle survives navigation');
    await page.locator('#ai-test-input').fill('quiero una pizza');
    await page.locator('#ai-test-form [type="submit"]').click();
    await page.locator('#ai-test-log .chat-msg.them', { hasText: 'agente' }).first().waitFor({ timeout: 5000 });
    // axe congela las animaciones en su punto actual: sin este settle mide el
    // contraste de la entrada rowIn a media opacidad (~0.6) y falla en falso.
    await settle(page, 450);
    assert.match(await page.locator('#ai-readiness').innerText(), /Última prueba|Last successful|Último teste/i, 'only a real test marks the agent as tested');
    await scan(page, 'admin-ai', locale, width);
    await page.screenshot({ path: path.join(output, `admin-ai-${locale}-${width}.png`), fullPage: true });
    // Copilot: conversation is keyboard-reachable and identity-scoped.
    await gotoView(page, 'copilot', width);
    await settle(page);
    const log = page.locator('#copilot-log');
    assert.equal(await log.getAttribute('tabindex'), '0', 'copilot log is keyboard accessible');
    assert.equal(await log.getAttribute('role'), 'log', 'copilot log has log semantics');
    await page.locator('#copilot-input').fill('crea una promo de prueba');
    await page.locator('#copilot-send').click();
    await log.locator('.chat-msg.them', { hasText: 'copiloto' }).first().waitFor({ timeout: 5000 });
    const before = await log.innerText();
    assert.match(before, /crea una promo de prueba/);
    // Account switch mid-session: nothing from A survives into B's view.
    await page.evaluate(() => __fixture.switchUser(__fixture.makeUser('fixture-owner-b', 'owner-b@example.invalid')));
    await settle(page, 700);
    assert.equal((await log.innerText()).trim(), '', 'copilot conversation clears when the account changes');
    assert.equal(await page.locator('#copilot-input').inputValue(), '', 'copilot draft clears when the account changes');
    await scan(page, 'admin-copilot-switched', locale, width);
}

/* ===== Regresiones de auditoría 2026-10-05 (transiciones de cuenta,
   validación del editor de grupos, tema, candado de plan, estados de
   conversaciones/disponibilidad, identidad de reportes) ===== */

async function adminAccountTransitions(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'menu', width);
    // Dueño A abre el editor con un borrador a medio escribir.
    await page.locator('#menu-table [data-edit]').first().click();
    await page.locator('#pm-name-pt, [name="namePt"]').first().fill('Borrador de A');
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'false');
    // Cambio de identidad A→B: capas, borradores y foco se descartan.
    await page.evaluate(() => __fixture.switchUser(__fixture.makeUser('fixture-owner-b', 'owner-b@example.invalid')));
    await settle(page, 900);
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'true', 'editor dialog closes on account change');
    assert.equal(await page.evaluate(() => document.getElementById('panel-view').inert), false, 'background inertness released');
    // El editor de B arranca limpio (ningún contenido de A expuesto).
    await gotoView(page, 'menu', width);
    await page.locator('#menu-table [data-edit]').first().click();
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'false');
    assert.equal(await page.locator('#pm-name-pt, [name="namePt"]').first().inputValue(), 'Pizza de teste',
        'the editor loads the stored product, never A’s draft');
    // Confirmación apilada sobre un editor sucio: cancelar conserva, aceptar descarta.
    await page.locator('#pm-name-pt, [name="namePt"]').first().fill('Borrador de B');
    await page.locator('#pm-close').click();
    await settle(page, 300);
    assert.equal(await page.locator('#confirm-modal').getAttribute('aria-hidden'), 'false', 'dirty editor asks before discarding');
    assert.equal((await page.locator('#cd-cancel').innerText()).length > 0, true, 'confirm cancel button has a label');
    assert.equal((await page.locator('#cd-accept').innerText()).length > 0, true, 'confirm accept button has a label');
    await page.locator('#cd-cancel').click();
    await settle(page, 250);
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'false', 'keeping the draft leaves the editor open');
    await page.locator('#pm-close').click();
    await settle(page, 250);
    await page.locator('#cd-accept').click();
    await settle(page, 250);
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'true', 'discard closes the editor');
    // Confirm sin cancelLabel explícito (eliminar producto) mantiene nombres accesibles.
    await page.locator('#menu-table [data-del]').first().click();
    await settle(page, 250);
    assert.equal(await page.locator('#confirm-modal').getAttribute('aria-hidden'), 'false');
    assert.ok((await page.locator('#cd-cancel').innerText()).trim().length > 0, 'default cancel label is localized text');
    await page.keyboard.press('Escape');
    await settle(page, 250);
    assert.equal(await page.locator('#confirm-modal').getAttribute('aria-hidden'), 'true', 'Escape cancels the confirm');
    await scan(page, 'admin-account-transitions', locale, width);
}

async function adminGroupsValidation(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'menu', width);
    await page.locator('#menu-table [data-edit]').first().click();
    await settle(page, 250);
    const nameInput = page.locator('#pm-groups .gp-name').first();
    const errorBox = page.locator('#pm-groups-error');
    // Nombre de grupo vacío: error visible + foco en el campo + cero escrituras.
    await nameInput.fill('');
    await settle(page, 200);
    await page.locator('#pm-save').click();
    await settle(page, 300);
    assert.equal(await errorBox.isHidden(), false, 'inline groups error is visible');
    assert.match(await errorBox.innerText(), /nombre|name/i);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gp-name', 'focus lands on the offending field');
    assert.equal(await nameInput.getAttribute('aria-invalid'), 'true', 'field is marked invalid');
    assert.equal(await page.evaluate(() => __fixture.writes), 0, 'invalid editor never attempts a write');
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'false', 'draft stays open');
    // Cambio visual→JSON bloqueado mientras el editor es inválido.
    await page.locator('#pm-groups-advanced').click();
    await settle(page, 250);
    assert.equal(await page.locator('#pm-groups-advanced').isChecked(), false, 'mode switch blocked while invalid');
    assert.equal(await page.locator('#pm-groups').isHidden(), false, 'visual editor stays visible');
    // Quitar la última opción: mismo bloqueo.
    await nameInput.fill('Salsas');
    await settle(page, 200);
    await page.locator('#pm-groups .group-choice .btn-danger').first().click();
    await settle(page, 200);
    assert.equal(await errorBox.isHidden(), false, 'last-choice removal shows the error');
    await page.locator('#pm-save').click();
    await settle(page, 300);
    assert.equal(await page.evaluate(() => __fixture.writes), 0);
    // Restaurar una opción válida y alternar modos correctamente.
    await page.locator('#pm-groups .group-row-foot .btn-secondary').first().click();
    await page.locator('#pm-groups .ch-label').last().fill('Extra');
    await settle(page, 250);
    assert.equal(await errorBox.isHidden(), true, 'valid editor clears the error');
    await page.locator('#pm-groups-advanced').click();
    await settle(page, 250);
    assert.equal(await page.locator('#pm-groups-advanced').isChecked(), true, 'valid editor switches to JSON');
    const json = await page.locator('#admin-field-17').inputValue();
    assert.match(json, /Salsas/, 'JSON mirrors the visual editor');
    // JSON malformado: el regreso a visual se bloquea y el error queda visible.
    await page.locator('#admin-field-17').fill('{bad json');
    await page.locator('#pm-groups-advanced').click();
    await settle(page, 250);
    assert.equal(await page.locator('#pm-groups-advanced').isChecked(), true, 'invalid JSON stays in advanced mode');
    assert.equal(await errorBox.isHidden(), false, 'invalid JSON error is shown');
    // JSON válido: ida y vuelta correcta.
    await page.locator('#admin-field-17').fill(json);
    await page.locator('#pm-groups-advanced').click();
    await settle(page, 250);
    assert.equal(await page.locator('#pm-groups-advanced').isChecked(), false, 'valid JSON returns to the visual editor');
    // Guardar válido: la escritura se intenta una vez (bloqueada por el
    // fixture) y el borrador se conserva tras el fallo.
    await page.locator('#pm-name-pt, [name="namePt"]').first().fill('Borrador válido');
    await page.locator('#pm-save').click();
    await settle(page, 400);
    assert.equal(await page.evaluate(() => __fixture.writes), 1, 'exactly one write attempted for the valid draft');
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'false', 'failed save keeps the editor open');
    assert.equal(await page.locator('#pm-name-pt, [name="namePt"]').first().inputValue(), 'Borrador válido', 'draft preserved after a failed save');
    await scan(page, 'admin-groups-validation', locale, width, 1);
}

async function adminThemeControl(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    const button = page.locator('#theme-toggle-admin');
    // El control sigue siendo un icono: nunca texto largo dentro de 38px.
    assert.equal(await button.locator('i.fa-solid').count(), 1, 'theme toggle keeps its icon');
    const startTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const otherLabel = startTheme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro';
    const startLabel = startTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    assert.equal(await button.getAttribute('aria-label'), startLabel, 'accessible name is localized and directional');
    assert.equal(await button.getAttribute('title'), startLabel, 'title is localized and directional');
    // El nombre accesible sigue el idioma activo.
    await page.locator('#admin-language').selectOption('es');
    await settle(page, 300);
    assert.equal(await button.getAttribute('aria-label'), otherLabel, 'label follows the locale');
    await page.locator('#admin-language').selectOption('en');
    await settle(page, 300);
    assert.equal(await button.getAttribute('aria-label'), startLabel, 'label returns with the locale');
    // Click real: alterna el tema, el icono y el nombre direccional.
    await button.click();
    await settle(page, 250);
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), startTheme === 'dark' ? 'light' : 'dark');
    assert.equal(await button.locator('i.fa-solid').count(), 1, 'icon survives the toggle');
    assert.equal(await button.getAttribute('aria-label'), startTheme === 'dark' ? 'Switch to dark theme' : 'Switch to light theme');
    // Activación por teclado y cierre del ciclo.
    await button.focus();
    await page.keyboard.press('Enter');
    await settle(page, 250);
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), startTheme, 'keyboard activation toggles back');
    // El pie sigue alcanzable por debajo de la barra móvil fija.
    const footerLink = page.locator('.admin-footer a');
    await footerLink.scrollIntoViewIfNeeded();
    assert.equal(await footerLink.isVisible(), true, 'footer privacy link is reachable');
    const geometry = await page.evaluate(() => {
        const link = document.querySelector('.admin-footer a').getBoundingClientRect();
        const nav = document.querySelector('.side').getBoundingClientRect();
        return { linkBottom: Math.round(link.bottom), navTop: Math.round(nav.top), viewportH: innerHeight };
    });
    assert.ok(geometry.linkBottom <= geometry.navTop + 1 || geometry.linkBottom <= geometry.viewportH,
        `footer link (${geometry.linkBottom}) stays above the fixed nav (${geometry.navTop}) or inside the viewport`);
    await scan(page, 'admin-theme-control', locale, width);
}

async function adminPlanLock(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&plan=expired&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    const lock = page.locator('#plan-lock');
    await lock.waitFor({ state: 'visible' });
    // Semántica de diálogo, foco contenido y fondo inerte.
    assert.equal(await lock.getAttribute('aria-hidden'), 'false');
    assert.equal(await page.locator('#plan-lock .plan-lock-card').getAttribute('role'), 'dialog');
    assert.equal(await page.locator('#plan-lock .plan-lock-card').getAttribute('aria-modal'), 'true');
    assert.equal(await page.evaluate(() => document.getElementById('panel-view').inert), true, 'panel behind the lock is inert');
    assert.equal(await page.evaluate(() => document.activeElement.closest('#plan-lock') !== null), true, 'focus starts inside the lock');
    // Escape no esquiva el candado.
    await page.keyboard.press('Escape');
    await settle(page, 250);
    assert.equal(await lock.getAttribute('aria-hidden'), 'false', 'Escape cannot dismiss the plan lock');
    // Control de renovación: lleva a Ajustes sin romper el entitlement.
    await page.locator('#lock-online-btn').click();
    await settle(page, 400);
    assert.equal(await lock.getAttribute('aria-hidden'), 'true', 'lock hides for settings');
    assert.equal(await page.locator('#view-settings').isVisible(), true, 'settings view is reachable');
    assert.equal(await page.evaluate(() => document.getElementById('panel-view').inert), false);
    // Al salir de Ajustes el candado reaparece (el entitlement sigue vigente).
    await page.locator('.side-link[data-view="dashboard"]').first().click();
    await settle(page, 400);
    assert.equal(await lock.getAttribute('aria-hidden'), 'false', 'lock returns when leaving settings');
    await scan(page, 'admin-plan-lock', locale, width);
    await page.screenshot({ path: path.join(output, `admin-plan-lock-${locale}-${width}.png`), fullPage: true });
}

async function adminChatsAndAvailability(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&chatsError=1&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'ai', width);
    await settle(page, 400);
    const chats = await page.locator('#ai-chats-list').innerText();
    assert.match(chats, /No se pudo confirmar|could not be confirmed|Não foi possível confirmar/i, 'read failure is explicit');
    assert.doesNotMatch(chats, /Sin conversaciones todavía|No conversations yet|Ainda não há conversas/i, 'a failed read is never "empty"');
    assert.equal(await page.locator('#ai-chats-list .btn-secondary').count(), 1, 'retry control offered for chats');
    // La disponibilidad fallida revierte el interruptor al valor persistido.
    await gotoView(page, 'menu', width);
    const toggle = page.locator('#menu-table [data-avail]').first();
    assert.equal(await toggle.isChecked(), true, 'product starts available');
    // El input del switch es visualmente oculto (el control es la etiqueta):
    // el clic nativo dispara el cambio como lo haría la etiqueta.
    await toggle.evaluate(el => el.click());
    await settle(page, 400);
    assert.equal(await toggle.isChecked(), true, 'failed availability write reverts the checkbox');
    assert.equal(await toggle.isDisabled(), false, 'control is usable again after the failure');
    await scan(page, 'admin-chats-availability', locale, width, 1);
}

async function adminCouponRoundTrip(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'settings', width);
    await page.locator('details.settings-collapse').first().evaluate(d => d.open = true);
    await settle(page, 300);
    await page.locator('#coupons-list [data-cedit]').first().click();
    await settle(page, 300);
    // El vencimiento guardado (fin del día de negocio CDMX 2026-10-05) se
    // decodifica como ese mismo día de negocio, no como el 6 de octubre.
    assert.equal(await page.locator('#cm-expires').inputValue(), '2026-10-05', 'coupon expiry decodes to the stored business day');
    await scan(page, 'admin-coupon-roundtrip', locale, width);
}

async function adminReportsIdentity(page, locale, width) {
    await open(page, `/admin.html?fixture=owner&ordersDelay=700&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    await gotoView(page, 'reports', width);
    await settle(page, 200);
    // Cambio de preajuste mientras la consulta por defecto sigue en vuelo:
    // la solicitud de reemplazo se encola y el resultado final es del rango
    // nuevo (nunca los datos viejos bajo fechas nuevas).
    await page.locator('#report-preset').selectOption('month');
    await page.waitForFunction(() => /consultados|orders loaded/.test(document.getElementById('reports-note').textContent || ''), null, { timeout: 15000 });
    await settle(page, 300);
    const monthStart = await page.evaluate(() => {
        const tz = window.PizzaGoCore.storeTimezone(null);
        const today = window.PizzaGoCore.businessDayKey(tz, new Date());
        return today.slice(0, 8) + '01';
    });
    assert.equal(await page.locator('#report-from').inputValue(), monthStart, 'queued request loads the month range');
    const tzLabel = await page.locator('#reports-tz').innerText();
    assert.match(tzLabel, /Rango cargado|Loaded range|Período carregado/, 'rendered result declares its loaded range');
    assert.match(tzLabel, new RegExp(monthStart), 'loaded range matches the requested identity');
    // Impresión ligada al resultado cargado, no a las entradas en vivo.
    await page.evaluate(() => {
        window.__printed = [];
        window.open = () => ({ document: { write: html => window.__printed.push(html), close() {} }, print() {} });
    });
    await page.locator('#reports-print').click();
    await settle(page, 300);
    const printed = await page.evaluate(() => window.__printed.join(''));
    assert.match(printed, new RegExp(monthStart), 'printed report carries the loaded range');
    await scan(page, 'admin-reports-identity', locale, width);
}


async function admin(page, locale, width) {
    await loginStates(page, locale, width);
    await open(page, `/admin.html?fixture=owner&lang=${locale}`);
    await page.locator('#panel-view').waitFor({ state: 'visible' });
    await settle(page, 900);
    // Configured dashboard: real loaded values, activation progress, live state.
    assert.equal(await page.locator('#stat-today').innerText(), '2', 'orders today reflect loaded data');
    const checklist = await page.locator('#activation-checklist').innerText();
    assert.match(checklist, /configurada|set up|configurada/i, 'configured store shows a complete checklist');
    assert.equal(await page.locator('.live-dot.is-live').count(), 2, 'live indicator reflects the connected state');
    await scan(page, 'admin-dashboard', locale, width);
    await page.screenshot({ path: path.join(output, `admin-dashboard-${locale}-${width}.png`), fullPage: true });
    await gotoView(page, 'branches', width);
    assert.equal(await page.locator('#branches-list .menu-row').count(), 1, 'saved branches render');
    const switchName = await page.locator('#branches-list [data-bactive]').getAttribute('aria-label');
    assert.match(switchName, /Fixture Centre/, 'branch switch has an accessible name naming the branch');
    await scan(page, 'admin-branches', locale, width);

    // Order modal: only policy-allowed transitions are offered (read-only check;
    // authorized mutations are covered by the emulator suites).
    await gotoView(page, 'orders', width);
    await page.locator('#orders-grid [data-open]').first().click();
    await checkDialog(page, '#order-modal', 'om-close');
    const statusOptions = await page.locator('#om-status option').count();
    assert.ok(statusOptions >= 1 && statusOptions < 6, `order modal offers only allowed transitions (got ${statusOptions})`);
    if (locale === 'en') {
        // Pie del pedido localizado: "Comanda"/"Cerrar" nunca quedan en español.
        const foot = await page.locator('#om-foot').innerText();
        assert.match(foot, /Kitchen ticket/, 'order footer ticket label is localized');
        assert.match(foot, /\bClose\b/, 'order footer close label is localized');
        assert.doesNotMatch(foot, /Comanda|Cerrar/, 'no Spanish leftovers in the order footer');
    }
    await page.locator('#om-cancel').click();
    await settle(page, 200);
    // Loaded-order search is honest about filtering only what is loaded.
    await page.locator('#orders-search').fill('zzz-no-match');
    await settle(page, 250);
    assert.match(await page.locator('#orders-search-note').innerText(), /0 de \d+|0 of \d+|0 de \d+/i, 'search note reports filtered vs loaded counts');
    await page.locator('#orders-clear-search').click();
    await settle(page, 200);
    await scan(page, 'admin-orders-search', locale, width);

    // Kitchen board: live columns from the open queue, keyboard-reachable actions.
    await gotoView(page, 'kitchen', width);
    await settle(page, 450);
    assert.equal(await page.locator('#kitchen-board .kitchen-column').count(), 3, 'kitchen renders pending/preparing/ready columns');
    assert.ok(await page.locator('#kitchen-board .kitchen-card').count() >= 1, 'open fixture order appears on the board');
    assert.ok(await page.locator('#kitchen-board .kitchen-card .btn, #kitchen-board .kitchen-card .icon-btn').count() >= 1, 'kitchen actions are reachable buttons');
    await scan(page, 'admin-kitchen', locale, width);
    await page.screenshot({ path: path.join(output, `admin-kitchen-${locale}-${width}.png`), fullPage: true });

    await page.locator('.side-link[data-view="menu"]').click();
    await settle(page);
    if (locale === 'en') {
        // Categoría e insignia localizadas (el valor guardado no cambia).
        const row = await page.locator('#menu-table .menu-row').first().innerText();
        assert.match(row, /Spicy/, 'badge renders localized');
        assert.doesNotMatch(row, /picante/, 'raw badge value never leaks');
    }
    // La búsqueda compartida cubre las tres traducciones del nombre.
    await page.locator('#menu-search').fill(locale === 'es' ? 'Pizza de teste' : 'Pizza de teste');
    await settle(page, 300);
    assert.equal(await page.locator('#menu-table .menu-row').count(), 1, 'PT name matches the shared menu search');
    await page.locator('#menu-search').fill('');
    await settle(page, 300);
    await scan(page, 'admin-menu', locale, width);
    await page.locator('#menu-table [data-edit]').first().click();
    await checkDialog(page, '#product-modal', 'pm-close');
    assert.equal(await page.locator('#pm-name-pt').inputValue(), 'Pizza de teste');
    // Visual option-group editor mirrors the stored JSON contract.
    assert.equal(await page.locator('#pm-groups .group-row').count(), 1, 'existing option groups load into the visual editor');
    assert.equal(await page.locator('#admin-field-17').isHidden(), true, 'raw JSON stays in advanced mode only');
    await page.locator('#pm-groups-advanced').click();
    assert.equal(await page.locator('#admin-field-17').isHidden(), false, 'advanced mode reveals the JSON');
    const json = await page.locator('#admin-field-17').inputValue();
    assert.match(json, /"Extras"/, 'advanced JSON matches the visual editor content');
    await page.locator('#pm-groups-advanced').click();
    await scan(page, 'admin-product-dialog', locale, width);
    await page.screenshot({ path: path.join(output, `admin-${locale}-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#product-modal').getAttribute('aria-hidden'), 'true');
    assert.ok(await page.evaluate(() => document.activeElement.hasAttribute('data-edit')), 'Product dialog must restore the trigger focus');

    if (width === 390) {
        // barra móvil: hoja "Más" alcanza las secciones fuera de las prioridades
        await page.locator('#more-nav-btn').click();
        await checkDialog(page, '#more-nav-modal', 'mn-close');
        const first = page.locator('#more-nav-grid .side-link').first();
        const target = await first.evaluate(b => b.dataset.view);
        await first.click();
        await settle(page);
        assert.ok(await page.locator('#view-' + target).isVisible(), 'More sheet must switch to the chosen view');
        await page.locator('.side-link[data-view="menu"]').click();
    }
}

/* Recorrido completo del panel por combinación: estados base siempre;
   tours largos (sucursales vacías/error, ajustes, reportes, IA y copiloto)
   en ES con todo el ancho, y ajustes también en EN/PT por las traducciones. */
async function adminRun(page, locale, width, fullTour) {
    await admin(page, locale, width);
    if (fullTour) {
        await emptyOwnerState(page, locale, width);
        await branchErrorState(page, locale, width);
        await reportsTour(page, locale, width);
        await aiAndCopilotTour(page, locale, width);
    }
    await settingsTour(page, locale, width);
}

try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
    const runCombo = async (name, exercise, width, locale, contextOptions = {}, initExtra = null, allowWrites = 0) => {
        if (process.env.SMOKE_ONLY && !name.includes(process.env.SMOKE_ONLY)) return;   // debug filter
        const context = await browser.newContext({ viewport: { width, height: 844 }, locale: { es: 'es-MX', en: 'en-US', pt: 'pt-BR' }[locale], serviceWorkers: 'block', ...contextOptions });
        await context.addInitScript(() => localStorage.setItem('pizzago.analyticsConsent', 'denied'));
        if (initExtra) await context.addInitScript(initExtra);
        await context.route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin) { report.blockedExternalRequests++; return route.abort(); }
            const isStubbedContract = request.method() === 'POST' && ['/api/ai-chat', '/api/checkout', '/api/leads'].includes(url.pathname);
            if (!isStubbedContract && !['GET', 'HEAD'].includes(request.method())) { report.forbiddenRequests.push(`${request.method()} ${url.pathname}`); return route.abort(); }
            return route.continue();
        });
        const page = await context.newPage(), errors = [];
        page.setDefaultTimeout(10000);
        page.on('pageerror', error => errors.push(error.message));
        try {
            await exercise(page, locale, width);
            assert.deepEqual(errors, [], 'Uncaught browser errors');
            assert.equal(await page.evaluate(() => __fixture.writes), allowWrites, `fixture mutation attempts (expected ${allowWrites})`);
            console.log(`PASS ${name} ${locale} ${width}px`);
        } catch (error) {
            report.failures.push({ name, locale, width, error: error.message, pageErrors: errors });
            await page.screenshot({ path: path.join(output, `FAIL-${name}-${locale}-${width}.png`), fullPage: true }).catch(() => {});
            console.error(`FAIL ${name} ${locale} ${width}px: ${error.message.split('\n')[0]}`);
        } finally { await context.close(); }
    };
    // Storefront regression (out of the dashboard-audit scope): baseline widths.
    for (const [width, locale] of [[390, 'es'], [390, 'en'], [390, 'pt'], [1024, 'es'], [1440, 'es']]) {
        await runCombo('storefront', storefront, width, locale);
    }
    // ===== Landing cinematográfica: matriz de anchos/idiomas + variantes de acceso =====
    for (const [width, locale] of [[320, 'es'], [390, 'es'], [390, 'en'], [390, 'pt'], [768, 'es'], [1024, 'es'], [1280, 'es'], [1440, 'es'], [1440, 'en'], [1440, 'pt']]) {
        await runCombo('landing', landing, width, locale);
    }
    await runCombo('landing-reduced-motion', landingReducedMotion, 390, 'es', { reducedMotion: 'reduce' });
    await runCombo('landing-reduced-motion', landingReducedMotion, 1440, 'es', { reducedMotion: 'reduce' });
    await runCombo('landing-no-io', landingNoIO, 1280, 'es', {}, () => { try { delete window.IntersectionObserver; } catch (_) { /* viejos navegadores */ } });
    await runCombo('landing-short-height', landingShortHeight, 1280, 'es', { viewport: { width: 1280, height: 400 } });
    await runCombo('landing-landscape', landing, 844, 'es', { viewport: { width: 844, height: 390 } });
    await runCombo('landing-leads', landingLeads, 390, 'es');
    await runCombo('landing-checkout-states', landingCheckoutStates, 1280, 'es');
    // Sin JavaScript: la landing entrega todo su contenido estático (capa .js ausente).
    {
        const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) { report.blockedExternalRequests++; return route.abort(); }
            return route.continue();
        });
        const page = await context.newPage();
        try {
            await page.goto(origin + '/', { waitUntil: 'load' });
            const content = await page.content();
            assert.match(content, /Sucursales ilimitadas/, 'no-JS landing keeps real feature copy');
            assert.doesNotMatch((content.match(/<html[^>]*>/) || [''])[0], /class="[^"]*\bjs\b/, 'js class never applied without JavaScript');
            await page.screenshot({ path: path.join(output, 'landing-nojs-390.png'), fullPage: true });
            console.log('PASS landing-no-js es 390px');
        } catch (error) {
            report.failures.push({ name: 'landing-no-js', locale: 'es', width: 390, error: error.message });
            console.error(`FAIL landing-no-js es 390px: ${error.message.split('\n')[0]}`);
        } finally { await context.close(); }
    }
    // Dashboard: 320/390/768/1024/1440 with all three locales on mobile.
    for (const [width, locale] of [[320, 'es'], [390, 'es'], [390, 'en'], [390, 'pt'], [768, 'es'], [1024, 'es'], [1440, 'es']]) {
        // The configured store has opened its preview before (per-session flag).
        await runCombo('admin', (page, loc) => adminRun(page, loc, width, loc === 'es'), width, locale, {}, () => sessionStorage.setItem('pg_activation_preview:fixture-owner', '1'));
    }
    // ===== Auditoría 2026-10-05: transiciones de cuenta, validación de
    // grupos, tema/candado, estados honestos e identidad de reportes =====
    await runCombo('admin-transitions', adminAccountTransitions, 390, 'es');
    await runCombo('admin-groups-validation', adminGroupsValidation, 768, 'es', {}, null, 1);
    await runCombo('admin-theme-control', adminThemeControl, 390, 'en');
    await runCombo('admin-theme-control', adminThemeControl, 390, 'en', { colorScheme: 'dark' });
    await runCombo('admin-plan-lock', adminPlanLock, 390, 'es', { viewport: { width: 390, height: 560 } });
    await runCombo('admin-chats-availability', adminChatsAndAvailability, 768, 'es', {}, null, 1);
    await runCombo('admin-coupon-roundtrip', adminCouponRoundTrip, 768, 'es');
    await runCombo('admin-reports-identity', adminReportsIdentity, 1024, 'es');
    // Short screen and dark theme compatibility for the dashboard shell.
    await runCombo('admin-short-screen', async page => {
        await open(page, `/admin.html?fixture=owner&lang=es`);
        await page.locator('#panel-view').waitFor({ state: 'visible' });
        await settle(page, 900);
        await page.locator('.side-link[data-view="menu"]').click();
        await settle(page);
        await scan(page, 'admin-menu-short-screen', 'es', 390);
        await page.screenshot({ path: path.join(output, 'admin-menu-short-screen.png'), fullPage: true });
    }, 390, 'es', { viewport: { width: 390, height: 520 } });
    await runCombo('admin-dark-theme', async page => {
        await open(page, `/admin.html?fixture=owner&lang=es`);
        await page.locator('#panel-view').waitFor({ state: 'visible' });
        await settle(page, 900);
        assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark', 'dark preference applies to the dashboard');
        await page.locator('.side-link[data-view="menu"]').click();
        await settle(page);
        await scan(page, 'admin-menu-dark-theme', 'es', 390);
        await page.screenshot({ path: path.join(output, 'admin-menu-dark-theme.png'), fullPage: true });
    }, 390, 'es', { colorScheme: 'dark' }, () => localStorage.setItem('pizzago_theme', 'dark'));
    assert.deepEqual(report.forbiddenRequests, [], 'Browser attempted a non-read request outside the two canned contract stubs');
} catch (error) { report.failures.push({ name: 'harness', error: error.message }); console.error(error.message); }
finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    report.finishedAt = new Date().toISOString();
    await save();
}
console.log(`${report.cases.length} accessibility states; ${report.failures.length} failed flows. Artifacts: ${path.relative(root, output)}`);
if (report.failures.length) process.exitCode = 1;
