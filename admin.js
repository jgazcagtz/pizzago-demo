/* ============================================================
   PizzaGo! — Panel de administración (multi-tenant)
   ------------------------------------------------------------
   ROLES:
   · god   → dueño de la plataforma: ve TODAS las tiendas (selector),
             genera códigos de licencia, administra cuentas y leads.
   · staff → personal de la tienda demo: dashboard + pedidos.
   · owner → dueño de una tienda creada por usuarios: su propio
             panel (menú, pedidos, sucursales, agente IA, copiloto).
   Prueba gratis 30 días anclada a stores/{uid}.createdAt; se activa
   con un código de licencia generado por el god.
   ============================================================ */
'use strict';

// Only application-owned copy is localized. Customer/product text and stored
// payment, status, role and action values always keep their original values.
function AT(es, en, pt, vars = {}) {
    return window.PizzaGoAdminI18n?.t(es, en, pt, vars)
        ?? String(es).replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(vars, key) ? String(vars[key]) : match);
}
function adminLocale() { return { es: 'es-MX', en: 'en-US', pt: 'pt-BR' }[window.PizzaGoAdminI18n?.locale()] || 'es-MX'; }
function adminCatalogName(value) {
    return (window.PizzaGoAdminI18n?.locale() === 'en' ? value?.nameEn : window.PizzaGoAdminI18n?.locale() === 'pt' ? value?.namePt : value?.name) || value?.name || '';
}
function paymentStatusLabel(value) {
    const labels = {
        pending: AT('Pendiente', 'Pending', 'Pendente'), awaiting_payment: AT('Pago pendiente', 'Payment pending', 'Pagamento pendente'),
        processing: AT('Verificando', 'Verifying', 'Verificando'), paid: AT('Pagado', 'Paid', 'Pago'), completed: AT('Pagado', 'Paid', 'Pago'), captured: AT('Pagado', 'Paid', 'Pago'),
        partially_refunded: AT('Reembolso parcial', 'Partially refunded', 'Reembolso parcial'), refunded: AT('Reembolsado', 'Refunded', 'Reembolsado'),
        disputed: AT('En disputa', 'Disputed', 'Em disputa'), failed: AT('Fallido', 'Failed', 'Falhou'), cancelled: AT('Cancelado', 'Cancelled', 'Cancelado')
    };
    return Object.hasOwn(labels, value) ? labels[value] : String(value || '—');
}
function paymentMethodLabel(value) {
    if (['cash', 'efectivo'].includes(value)) return AT('Efectivo', 'Cash', 'Dinheiro');
    if (['link', 'external_link', 'paypal.me'].includes(value)) return AT('Enlace externo', 'External link', 'Link externo');
    return ({ paypal: 'PayPal', stripe: 'Stripe', mercadopago: 'Mercado Pago' })[value] || String(value || '—');
}
const adminCopyBindings = new Map();
function setAdminCopy(element, render, html = false) {
    if (!element) return '';
    const value = render();
    element[html ? 'innerHTML' : 'textContent'] = value;
    adminCopyBindings.set(element, { render, html, textNode: html ? null : element.firstChild, value });
    return value;
}

function refreshAdminCopy() {
    for (const [element, binding] of adminCopyBindings) {
        if (element.isConnected === false) { adminCopyBindings.delete(element); continue; }
        const property = binding.html ? 'innerHTML' : 'textContent';
        // A text binding owns only its original text node. Appending a form
        // control to its label must never let a language change remove it.
        if (!binding.html && binding.textNode?.nodeType === 3) {
            if (binding.textNode.parentNode !== element) { adminCopyBindings.delete(element); continue; }
            binding.value = binding.render(); binding.textNode.data = binding.value;
        } else if (element[property] === binding.value) {
            binding.value = binding.render(); element[property] = binding.value;
        } else adminCopyBindings.delete(element);
    }
}

function refreshAdminDialog(modal, render) {
    if (!modal?.classList.contains('active')) return;
    const fields = [...modal.querySelectorAll('input,select,textarea')].map((node, index) => ({ index, value: node.value, checked: node.checked }));
    const focusedId = document.activeElement?.id, returnFocus = modalReturnFocus;
    render();
    [...modal.querySelectorAll('input,select,textarea')].forEach((node, index) => {
        const saved = fields.find(field => field.index === index); if (!saved) return;
        node.value = saved.value; if (typeof saved.checked === 'boolean') node.checked = saved.checked;
    });
    modalReturnFocus = returnFocus;
    if (focusedId) document.getElementById(focusedId)?.focus();
}

function refreshAdminLanguage() {
    refreshAdminCopy();
    applyAdminTheme();
    if (me) {
        updatePlanBanner();
        const view = document.querySelector('.view:not([hidden])')?.id;
        const render = {
            'view-dashboard': () => { updateStats(); renderRecent(); }, 'view-orders': renderOrders, 'view-kitchen': renderKitchenView,
            'view-menu': renderMenuTable, 'view-branches': renderBranchesList, 'view-reports': renderReports,
            'view-accounts': renderAccounts, 'view-licenses': renderLicensesTable, 'view-leads': renderLeads, 'view-ai': renderChatsList
        }[view];
        render?.();
    }
    const orderModal = $('#order-modal'), chatModal = $('#chat-modal');
    if (orderModal?.dataset.orderId) refreshAdminDialog(orderModal, () => openOrderModal(orderModal.dataset.orderId));
    if (chatModal?.dataset.chatId) refreshAdminDialog(chatModal, () => openChatModal(aiChats.find(chat => chat.id === chatModal.dataset.chatId)));
    // Existing editor inputs and provider credentials keep their DOM nodes,
    // values and event handlers. Only their explicit labels are refreshed.
    for (const [selector, label] of [
        ['.sz-name', AT('Nombre del tamaño (ES)', 'Size name (ES)', 'Nome do tamanho (ES)')],
        ['.sz-name-en', AT('Nombre del tamaño (EN)', 'Size name (EN)', 'Nome do tamanho (EN)')],
        ['.sz-name-pt', AT('Nombre del tamaño (PT)', 'Size name (PT)', 'Nome do tamanho (PT)')],
        ['.sz-price', AT('Precio del tamaño', 'Size price', 'Preço do tamanho')]
    ]) document.querySelectorAll('#pm-sizes ' + selector).forEach(node => node.setAttribute('aria-label', label));
    document.querySelectorAll('#pm-sizes .btn-danger').forEach(node => node.title = AT('Quitar', 'Remove', 'Remover'));
    refreshGroupsEditorLabels();
    for (const selector of ['#menu-cat-filter', '#pm-cat']) {
        const select = $(selector);
        for (const option of select?.options || []) {
            const category = MENU_CATEGORIES.find(item => item.id === option.value);
            if (category) option.textContent = adminCatalogName(category);
            else if (!option.value) option.textContent = AT('Todas las categorías', 'All categories', 'Todas as categorias');
        }
    }
    const branchPlaceholder = $('#order-branch-filter')?.querySelector('option[value=""]');
    if (branchPlaceholder) branchPlaceholder.textContent = AT('Todas las sucursales', 'All branches', 'Todas as unidades');
    const demoOption = $('#tenant-picker')?.querySelector('option[value="demo"]');
    if (demoOption) demoOption.textContent = AT('🍕 Tienda demo (tuya)', '🍕 Your demo store', '🍕 Sua loja de demonstração');
    document.querySelectorAll('[data-admin-greeting]').forEach(node => node.textContent = adminCopilotGreeting());
    const typing = $('#copilot-typing'); if (typing) typing.textContent = AT('Pensando…', 'Thinking…', 'Pensando…');
    document.querySelectorAll('.action-card[data-wired]').forEach(card => {
        const action = cardActions.get(card); if (!action) return;
        const title = card.querySelector('.ac-head b'); if (title) title.textContent = ACTION_META[action.type]?.label || action.type;
        const apply = card.querySelector('[data-act="apply"]'), discard = card.querySelector('[data-act="discard"]');
        if (apply) apply.textContent = AT('Aplicar', 'Apply', 'Aplicar');
        if (discard) discard.textContent = AT('Descartar', 'Discard', 'Descartar');
        const result = card.querySelector('.ac-foot span');
        if (result) result.textContent = card.dataset.applied === '1' ? AT('Aplicada', 'Applied', 'Aplicada') : AT('Descartada', 'Discarded', 'Descartada');
    });
}
window.addEventListener?.('pizzago:admin-language-change', refreshAdminLanguage);

const GOD_EMAILS = ['superadmin@pizzago.com', 'admin@pizzago.com'];
const STAFF_EMAILS = ['superadmin@pizzago.com', 'admin@pizzago.com', 'employee@pizzago.com'];

const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
const googleProvider = () => new firebase.auth.GoogleAuthProvider();

/* ---------- Estado ---------- */
let FIREBASE_CONFIG = null;   // se carga de /api/config (sin credenciales en el repo)
let auth = null, db = null;
let me = null;                 // { uid, email, role: 'god'|'staff'|'owner' }
let scope = 'demo';            // tienda activa en el panel ('demo' o uid del dueño)
let myStore = null;            // documento stores/{uid} (propietario / suplantación)
let planInfo = null;           // { ok, mode, daysLeft, until }
let orders = [];               // órdenes en vivo del scope
let menuProducts = [];         // productos del scope
let adminBranches = [];        // sucursales del scope
let godStores = [];            // todas las tiendas (vista Cuentas + selector)
let licenses = [];             // códigos generados (god)
let aiChats = [];              // conversaciones del agente (scope)
let ordersUnsub = null, menuUnsub = null, settingsUnsub = null, branchesUnsub = null,
    leadsUnsub = null, storesUnsub = null, licensesUnsub = null, chatsUnsub = null, licenseDocUnsub = null;
let planBannerTimer = null;   // setInterval del banner de plan (uno solo, siempre limpiado)
let leads = [];
let leadFilter = 'nuevo';
let knownOrderIds = new Set();
let currentFilter = 'all';
let orderBranchFilter = '';
let editingProductId = null;
let editingBranchId = null;
let storeSettings = { ...DEFAULT_SETTINGS };
// El copiloto es privado por cuenta y tienda: cada sesión vive en este mapa
// (clave uid|scope) y nada cruza entre identificadores ni sucursales.
let copilotSessions = new Map();  // key uid|scope → { history, busy, generation }
let copilotAbort = null;          // controlador de la solicitud en vuelo

const TRIAL_DAYS = 30;

/* The configured currency is only a default for catalog prices, never historical orders. */
const configuredCurrency = () => myStore?.currency ?? storeSettings.currency ?? (typeof BRAND !== 'undefined' ? BRAND.currency?.code : null) ?? 'MXN';
const CUR_CODE = () => validCurrency(configuredCurrency());


const amount = value => { const n = Number(value); return Number.isFinite(n) && n >= 0 ? n : 0; };
const quantity = value => Math.min(999, Math.max(0, Math.floor(amount(value))));
const asList = value => Array.isArray(value) ? value : [];
const SUPPORTED_CURRENCIES = ['MXN', 'USD', 'BRL'];
const currencyValue = value => String((value && typeof value === 'object' ? value.code : value) ?? '').trim().toUpperCase();
const validCurrency = value => /^[A-Z]{3}$/.test(currencyValue(value)) ? currencyValue(value) : '';
const whenMs = value => window.PizzaGoCore.toMillis(value) || 0;
const moneyAdmin = (value, currency = CUR_CODE()) => {
    if (value == null) return AT("Importe no registrado", "Amount not recorded", "Valor não registrado");
    const code = validCurrency(currency);
    return code ? window.PizzaGoCore.formatMoney(Math.round(amount(value)*100), code, adminLocale()) : amount(value).toFixed(2)+AT(" · moneda no registrada", " · currency not recorded", " · moeda não registrada");
};
const storedAmount = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const minorAmount = value => Number.isSafeInteger(value) && value >= 0 ? value / 100 : null;
const orderTotal = o => minorAmount(o.totalMinor) ?? storedAmount(o.total);
const itemQuantity = item => quantity(item.quantity ?? item.qty);
const itemUnitPrice = item => minorAmount(item.unitPriceMinor) ?? storedAmount(item.price ?? item.unitPrice);
const itemTotal = item => minorAmount(item.lineTotalMinor) ?? (itemUnitPrice(item) === null ? null : itemUnitPrice(item)*itemQuantity(item));
const itemOptions = item => Array.isArray(item.options) ? item.options.map(option => typeof option === 'string' ? option : option?.label || '').filter(Boolean).join(', ') : typeof item.options === 'string' ? item.options : '';
const paidOrder = o => ['paid', 'completed', 'captured', 'partially_refunded', 'refunded'].includes(String(o.paymentStatus || '').toLowerCase()) && o.status !== 'disputed';
const revenueAmount = o => {
    if(o.reconciliationRequired===true||o.refundedMinor===null)return null;
    if(!paidOrder(o))return 0;
    const total = minorAmount(o.collectedMinor) ?? orderTotal(o);
    if (total === null) return null;
    const collected=Math.round(total*100);
    const refunded=Number.isSafeInteger(o.refundedMinor)&&o.refundedMinor>=0?o.refundedMinor:['partially_refunded','refunded'].includes(o.paymentStatus)||o.status==='refunded'?null:0;
    return refunded===null?null:Math.max(0,collected-refunded)/100;
};
const safeImage = value => { try { const u = new URL(String(value || ''), location.origin); return ['https:', 'http:'].includes(u.protocol) && (u.protocol === 'https:' || u.origin === location.origin) ? u.href : ''; } catch { return ''; } };
let authGeneration = 0;
let historyCursor = null, historyMore = true, historyBusy = false, historyOrders = [];
let orderListenerGeneration = 0;
let openOrdersUnsub = null, todayOrdersUnsub = null, currentOpenOrders = [], todayOrders = [];
let ordersQueryContext = null;      // contexto de las suscripciones en vivo (rehace "hoy" si cambia la zona)
let todayWindowTz = null;           // zona horaria con la que se creó la suscripción de hoy
let reportOrders = [], reportBusy = false, reportGeneration = 0, reportQueued = false;
let chatsCursor = null, chatsMore = true, chatsBusy = false;
let chatsListState = 'loading';     // loading | ready | error (lista de conversaciones)

/* Contexto de mutación: cada editor guarda la identidad/tienda/generación que
   lo abrió y ninguna escritura puede completarse bajo otra. */
let productModalContext = null, branchModalContext = null, couponModalContext = null;
let productEditorSnapshot = null;   // foto del formulario al abrir (cierre con borrador sucio)
let branchEditorBaseline = null, couponEditorBaseline = null;
let groupsEditorInvalid = null;     // último error de validación del editor visual (con .field)
function adminMutationContext() { return { uid: me?.uid ?? null, tenant: scope, generation: authGeneration }; }
function adminMutationCurrent(context) {
    return !!context && context.tenant === scope && context.uid === (me?.uid ?? null) && context.generation === authGeneration;
}
function staleMutationToast() {
    toast(AT('La cuenta o la tienda cambió mientras editabas: vuelve a abrir el editor para guardar.',
        'The account or store changed while you were editing: reopen the editor to save.',
        'A conta ou a loja mudou durante a edição: abra o editor novamente para salvar.'), true);
}
let privateStoreProfiles = new Map();
const adminPages = {};
let modalReturnFocus = null;
let modalFocusVersion = 0;

async function adminApi(path, data) {
    const token = await auth.currentUser?.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
        const res = await fetch(path, { method: data ? 'POST' : 'GET', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
            ...(data ? { body: JSON.stringify(data) } : {}), signal: controller.signal });
        const result = await res.json();
        if (!res.ok) {
            const error = new Error(paymentMessage(result.message || result.error || AT("No se pudo completar la solicitud", "The request could not be completed", "Não foi possível concluir a solicitação")));
            error.code = typeof result.error === 'string' ? result.error : null;
            throw error;
        }
        return result;
    } finally { clearTimeout(timer); }
}

async function handleAdminUser(user) {
    const generation = ++authGeneration;
    stopListeners();
    // Ninguna capa del dueño anterior sobrevive al cambio de identidad: los
    // confirmaciones pendientes se resuelven como canceladas, el fondo
    // recupera su interactividad y los borradores/IDs de editor se borran.
    dismissAllDialogs();
    clearOwnerEditorState();
    me = null; myStore = null; privateStoreProfiles.clear(); orders = []; menuProducts = []; adminBranches = []; godStores = []; licenses = []; aiChats = [];
    // Cada identidad arranca sin conversación previa: el historial, borrador,
    // tarjetas de acción y solicitudes en vuelo del dueño anterior se abortan.
    resetCopilotSession();
    resetOwnerTransientState();
    syncAgentTestView();
    if (!user) { showLogin(); return; }
    const email = String(user.email || '').toLowerCase();
    if (!user.emailVerified) { showVerification(user); return; }
    document.getElementById('verify-view').hidden = true;
    if (GOD_EMAILS.includes(email)) me = { uid: user.uid, email, role: 'god' };
    else if (STAFF_EMAILS.includes(email)) me = { uid: user.uid, email, role: 'staff' };
    else {
        try {
            const [profileDoc, storeDoc] = await Promise.all([db.collection('users').doc(user.uid).get(), db.collection('stores').doc(user.uid).get()]);
            if (generation !== authGeneration) return;
            const profile = profileDoc.exists ? profileDoc.data() : null;
            if (profile?.role === 'owner' && storeDoc.exists) me = { uid: user.uid, email, role: 'owner' };
            else { showOnboarding(user, profile); return; }
        } catch (error) {
            // Un rechazo atrasado de la identidad anterior nunca esconde el
            // panel ya cargado de la identidad actual.
            if (generation !== authGeneration) return;
            showLogin(); showLoginError(AT("No pudimos cargar tu cuenta. Vuelve a iniciar sesión.", "We could not load your account. Sign in again.", "Não foi possível carregar sua conta. Entre novamente.")); return;
        }
    }
    if (generation !== authGeneration) return;
    scope = me.role === 'owner' ? me.uid : 'demo';
    syncAgentTestView();
    showPanel();
    recoverPlanPayment();
}

function showVerification(user) {
    ['login-view', 'panel-view', 'onboarding-view'].forEach(id => document.getElementById(id).hidden = true);
    const view = document.getElementById('verify-view');
    view.hidden = false;
    document.getElementById('verify-email').textContent = user.email || '';
}

/* Proveedores sociales disponibles según /api/config: un proveedor no
   configurado nunca se muestra como opción operativa. Contrato: flags
   booleanas; servidores sin la clave conservan el comportamiento previo
   (solo Google); un objeto malformado desactiva todos. */
let authProviders = { google: true, facebook: false, microsoft: false };

function applyAuthProviders() {
    [['#google-login-btn', 'google'], ['#facebook-login-btn', 'facebook'], ['#microsoft-login-btn', 'microsoft']].forEach(([selector, id]) => {
        const button = $(selector);
        if (button) button.hidden = authProviders[id] !== true;
    });
}

/* trae la config de Firebase del backend (sin credenciales en el repo) */
async function loadFirebaseConfig() {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error(AT("config endpoint no disponible", "Configuration endpoint unavailable", "Endpoint de configuração indisponível"));
    const data = await res.json();
    if (!data || !data.firebaseConfig) throw new Error(AT("config no configurada", "Configuration missing", "Configuração ausente"));
    FIREBASE_CONFIG = data.firebaseConfig;
    const flags = data.authProviders && typeof data.authProviders === 'object' ? data.authProviders : null;
    authProviders = {
        google: flags ? flags.google === true : true,
        facebook: flags?.facebook === true,
        microsoft: flags?.microsoft === true
    };
    applyAuthProviders();
}

/* ============================================================
   Init
   ============================================================ */
document.addEventListener('DOMContentLoaded', async () => {
    try {
        await loadFirebaseConfig();
        await globalThis.PizzaGoCore.loadFirebaseCompat(); // falla → aviso de reconexión (catch de abajo)
        if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
        auth = firebase.auth();
        db = firebase.firestore();
    } catch (e) {
        showLoginError(AT("El inicio de sesión no está disponible en este momento. Reintenta la conexión.", "Sign-in is currently unavailable. Retry the connection.", "O acesso está indisponível no momento. Tente conectar novamente."));
        $('#login-form-wrap').hidden = true;
        const retry=document.createElement('button');retry.type='button';retry.className='btn btn-primary';setAdminCopy(retry, () => AT("Reintentar conexión", "Retry connection", "Tentar conexão novamente"));retry.addEventListener('click',()=>location.reload());$('#login-error').append(retry);
        return;
    }

    auth.onAuthStateChanged(handleAdminUser);

    setupLogin();
    setupOnboarding();
    setupPanel();
});

/* ============================================================
   Login / alta de tiendas
   ============================================================ */
function showLogin() {
    document.getElementById('verify-view').hidden = true;
    $('#login-view').hidden = false;
    $('#panel-view').hidden = true;
    $('#onboarding-view').hidden = true;
    applyAuthProviders();
    stopListeners();
    syncAgentTestView();
}

function showLoginError(msg) {
    const el = $('#login-error');
    if (el) { el.textContent = msg; el.hidden = false; }
    const btn = $('#login-btn');
    if (btn) { btn.disabled = false; setAdminCopy(btn, () => AT("Ingresar al panel", "Sign in to the dashboard", "Entrar no painel")); }
}

function setupLogin() {
    $('#verify-resend')?.addEventListener('click', async () => {
        try { await auth.currentUser?.sendEmailVerification(); setAdminCopy($('#verify-note'), () => AT("Enlace enviado. Revisa tu correo y spam.", "Link sent. Check your inbox and spam folder.", "Link enviado. Confira sua caixa de entrada e o spam.")); }
        catch { setAdminCopy($('#verify-note'), () => AT("No se pudo enviar. Espera un momento antes de reintentar.", "Could not send. Wait a moment before retrying.", "Não foi possível enviar. Aguarde um momento antes de tentar novamente.")); }
    });
    $('#verify-refresh')?.addEventListener('click', async () => {
        try { await auth.currentUser?.reload(); await auth.currentUser?.getIdToken(true); await handleAdminUser(auth.currentUser); }
        catch { setAdminCopy($('#verify-note'), () => AT("No se pudo actualizar tu sesión. Inténtalo de nuevo.", "Your session could not be refreshed. Try again.", "Não foi possível atualizar sua sessão. Tente novamente.")); }
    });
    $('#verify-signout')?.addEventListener('click', () => auth.signOut());
    $('#login-form')?.addEventListener('submit', e => {
        e.preventDefault();
        const btn = $('#login-btn');
        btn.disabled = true;
        setAdminCopy(btn, () => AT("Verificando…", "Verifying…", "Verificando…"));
        $('#login-error').hidden = true;
        auth.signInWithEmailAndPassword($('#email').value.trim(), $('#password').value)
            .catch(err => showLoginError(AT("Credenciales incorrectas o error de conexión.", "Incorrect credentials or a connection error.", "Credenciais incorretas ou erro de conexão.")));
    });

    $('#google-login-btn')?.addEventListener('click', () => {
        $('#login-error').hidden = true;
        auth.signInWithPopup(googleProvider())
            .catch(err => {
                if (err.code === 'auth/popup-blocked') {
                    auth.signInWithRedirect(googleProvider());
                } else {
                    showLoginError('Google: ' + err.message);
                }
            });
    });

    [['facebook-login-btn',()=>new firebase.auth.FacebookAuthProvider()],['microsoft-login-btn',()=>new firebase.auth.OAuthProvider('microsoft.com')]].forEach(([id,create])=>{
        $('#'+id)?.addEventListener('click',async()=>{try{await auth.signInWithPopup(create());}catch(error){
            if(error.code==='auth/popup-blocked'){await auth.signInWithRedirect(create());return;}
            if(['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(error.code))return;
            showLoginError(error.code==='auth/operation-not-allowed'?AT("Este proveedor aún no está configurado. Usa otro método.", "This provider is not configured yet. Use another method.", "Este provedor ainda não está configurado. Use outro método."):error.code==='auth/account-exists-with-different-credential'?AT("Este email ya usa otro método. Inicia sesión con el método original.", "This email already uses another method. Sign in with the original method.", "Este email já usa outro método. Entre com o método original."):AT("No se pudo iniciar sesión. Inténtalo de nuevo.", "Could not sign in. Try again.", "Não foi possível entrar. Tente novamente."));
        }});
    });
    // alternar iniciar sesión / crear tienda
    $('#show-signup-link')?.addEventListener('click', e => {
        e.preventDefault();
        $('#login-form-wrap').hidden = true;
        $('#signup-wrap').hidden = false;
        $('#login-error').hidden = true;
    });

    // recuperación de contraseña
    $('#forgot-link')?.addEventListener('click', e => {
        e.preventDefault();
        const email = $('#email').value.trim();
        if (!email) { showLoginError(AT("Escribe tu email arriba y vuelve a tocar \"¿Olvidaste tu contraseña?\".", "Enter your email above, then select \"Forgot your password?\" again.", "Digite seu email acima e selecione \"Esqueceu sua senha?\" novamente.")); return; }
        auth.sendPasswordResetEmail(email)
            .then(() => toast(AT("📩 Te enviamos un enlace para restablecer tu contraseña. Revisa tu correo (y spam).", "📩 We sent a password reset link. Check your inbox (and spam folder).", "📩 Enviamos um link para redefinir sua senha. Confira sua caixa de entrada (e o spam).")))
            .catch(() => showLoginError(AT("No se pudo enviar el enlace — verifica tu correo e inténtalo de nuevo.", "Could not send the link — check your email and try again.", "Não foi possível enviar o link — confira seu email e tente novamente.")));
    });
    $('#show-login-link')?.addEventListener('click', e => {
        e.preventDefault();
        $('#signup-wrap').hidden = true;
        $('#login-form-wrap').hidden = false;
    });

    $('#signup-form')?.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = $('#signup-btn');
        const f = e.target;
        if (!validEmail(f.email.value)) {
            showLoginError(AT("Escribe un email válido que puedas verificar.", "Enter a valid email you can verify.", "Digite um email válido que você possa verificar."));
            return;
        }
        btn.disabled = true; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-spinner fa-spin\"></i> Creando tu tienda…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Creating your store…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Criando sua loja…"), true);
        try {
            const cred = await auth.createUserWithEmailAndPassword(f.email.value.trim(), f.password.value);
            await cred.user.updateProfile({ displayName: f.name.value.trim() });
            await cred.user.sendEmailVerification();
            $('#ob-name').value = f.name.value.trim();
            $('#ob-storename').value = f.storeName.value.trim();
            $('#ob-whatsapp').value = f.whatsapp.value.trim();
            showVerification(cred.user);
        } catch (err) {
            showLoginError(err.code === 'auth/email-already-in-use'
                ? AT("Ese email ya tiene cuenta: inicia sesión y crea tu tienda desde el onboarding.", "That email already has an account. Sign in to set up your store.", "Esse email já tem uma conta. Entre para configurar sua loja.")
                : AT("Error: ", "Error: ", "Erro: ") + (err.message || err.code));
        } finally {
            btn.disabled = false; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-rocket\"></i> Crear mi tienda · empezar gratis", "<i class=\"fa-solid fa-rocket\"></i> Create my store · start free", "<i class=\"fa-solid fa-rocket\"></i> Criar minha loja · começar grátis"), true);
        }
    });
}

/* ---------- Onboarding (usuario autenticado sin tienda) ---------- */
function showOnboarding(user, profile) {
    $('#login-view').hidden = true;
    $('#panel-view').hidden = true;
    $('#verify-view').hidden = true;
    $('#onboarding-view').hidden = false;
    $('#ob-email').textContent = user.email || '';
    if (profile?.phone) $('#ob-whatsapp').value = profile.phone;
    if (user.displayName) $('#ob-name').value = user.displayName;
}

function setupOnboarding() {
    $('#onboarding-form')?.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = $('#ob-btn');
        btn.disabled = true; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-spinner fa-spin\"></i> Preparando tu tienda…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Preparing your store…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Preparando sua loja…"), true);
        try {
            await createOwnerStore({
                name: $('#ob-name').value.trim(),
                storeName: $('#ob-storename').value.trim(),
                whatsapp: $('#ob-whatsapp').value.replace(/\s+/g, ''),
                email: me ? me.email : ($('#ob-email').textContent || '')
            });
        } catch (err) {
            toast(AT("Error: ", "Error: ", "Erro: ") + (err.message || err.code), true);
            btn.disabled = false; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-rocket\"></i> Crear mi tienda · 30 días gratis", "<i class=\"fa-solid fa-rocket\"></i> Create my store · 30 days free", "<i class=\"fa-solid fa-rocket\"></i> Criar minha loja · 30 dias grátis"), true);
        }
    });
    $('#ob-signout')?.addEventListener('click', () => auth.signOut());
}

/* crea users/{uid}.role=owner + stores/{uid} con prueba de 30 días */
async function createOwnerStore({ name, storeName, whatsapp, email }) {
    if (!auth.currentUser?.emailVerified) throw new Error(AT("Verifica tu email antes de crear tu tienda", "Verify your email before creating your store", "Verifique seu email antes de criar sua loja"));
    const uid = auth.currentUser.uid;
    if ((await db.collection('stores').doc(uid).get()).exists) { await handleAdminUser(auth.currentUser); return; }
    const batch = db.batch();
    batch.set(db.collection('users').doc(uid), {
        name, email, phone: whatsapp, role: 'owner',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    batch.set(db.collection('stores').doc(uid), {
        storeName,
        whatsapp,
        address: '',
        hoursEs: 'Lun–Dom 12:00–22:00',
        hoursEn: 'Mon–Sun 12:00–22:00',
        instagram: '',
        cashEnabled: true, paypalEnabled: false, paypalClientId: 'sb',
        paypalMeEnabled: false, paypalMeLink: '', paypalMeCurrency: 'USD',
        stripeEnabled: false, stripeLink: '', mercadoPagoEnabled: false, mercadoPagoLink: '',
        promos: [],
        ai: { enabled: false, name: '', persona: 'amigable', welcome: '' },
        telegram: { linked: false, username: null },
        plan: 'trial',
        status: 'active',
        currency: SUPPORTED_CURRENCIES.includes(CUR_CODE()) ? CUR_CODE() : 'MXN',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    batch.set(db.collection('storePrivate').doc(uid), { ownerEmail: email, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
    await handleAdminUser(auth.currentUser);
    // La cuenta existe, pero la tienda aún no puede recibir pedidos:
    // la lista de activación del panel guía los pasos que faltan.
    toast(AT("Cuenta y tienda creadas. Sigue los pasos del panel para abrirla · prueba gratis por 30 días 🎉", "Account and store created. Follow the dashboard steps to open it · free 30-day trial 🎉", "Conta e loja criadas. Siga as etapas do painel para abri-la · teste grátis de 30 dias 🎉"));
}

/* ============================================================
   Panel
   ============================================================ */
function showPanel() {
    $('#login-view').hidden = true;
    $('#onboarding-view').hidden = true;
    $('#panel-view').hidden = false;

    const name = String(me.email || AT("Cuenta", "Account", "Conta")).split('@')[0];
    $('#side-name').textContent = me.role === 'owner' ? (myStoreName() || name) : name;
    setAdminCopy($('#side-role'), () => me.role === 'god' ? AT("GOD MODE", "Platform administrator", "Administrador da plataforma") : (me.role === 'owner' ? AT("Dueño de tienda", "Store owner", "Proprietário da loja") : AT("Staff", "Staff", "Equipe")));
    $('#side-avatar').textContent = name.charAt(0).toUpperCase();

    applyRoleVisibility();
    startScopeListeners();
    switchView(me.role === 'owner' ? 'dashboard' : 'dashboard');
    updateNotifyButton();
    if (planBannerTimer) clearInterval(planBannerTimer);
    planBannerTimer = setInterval(computePlan, 60000);
}

function myStoreName() { return (myStore && myStore.storeName) || null; }

/* visibility por rol */
function viewVisibility() {
    const role = me.role;
    const tenantScope = scope !== 'demo';
    return {
        kitchen: true,
        reports: role !== 'staff',
        leads: role === 'god',
        menu: role !== 'staff',
        branches: role !== 'staff',
        ai: role === 'owner' || (role === 'god' && tenantScope),
        copilot: role === 'owner' || (role === 'god' && tenantScope),
        settings: role !== 'staff',
        accounts: role === 'god',
        licenses: role === 'god',
        tenantPicker: role === 'god',
        ownerOnly: role === 'owner'
    };
}

function applyRoleVisibility() {
    const show = viewVisibility();
    document.querySelectorAll('[data-role-show]').forEach(el => {
        const keys = el.dataset.roleShow.split(',');
        el.style.display = keys.some(k => show[k]) ? '' : 'none';
    });
    // etiqueta de la tienda activa en la barra lateral
    const lbl = $('#scope-label');
    if (lbl) setAdminCopy(lbl, () => scope !== 'demo' ? (myStoreName() || AT("Tienda", "Store", "Loja")) : AT("Tienda demo", "Demo store", "Loja de demonstração"));
}

/* ---- hoja "Más": resto de secciones en móvil ---- */
const MORE_NAV_VIEWS = [
    ['kitchen', 'fa-utensils', () => AT("Cocina", "Kitchen", "Cozinha")],
    ['ai', 'fa-robot', () => AT("Agente IA", "AI Agent", "Agente IA")],
    ['copilot', 'fa-wand-magic-sparkles', () => AT("Copiloto IA", "AI Copilot", "Copiloto IA")],
    ['reports', 'fa-chart-line', () => AT("Reportes", "Reports", "Relatórios")],
    ['branches', 'fa-store', () => AT("Sucursales", "Branches", "Unidades")],
    ['accounts', 'fa-users', () => AT("Cuentas", "Accounts", "Contas")],
    ['licenses', 'fa-key', () => AT("Licencias", "Licenses", "Licenças")],
    ['leads', 'fa-envelope-open-text', () => AT("Leads", "Leads", "Contatos")]
];
function openMoreNav() {
    const show = viewVisibility();
    const grid = $('#more-nav-grid');
    if (!grid) return;
    grid.replaceChildren();
    MORE_NAV_VIEWS.forEach(([view, icon, label]) => {
        if (!show[view]) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'side-link';
        btn.dataset.view = view;
        btn.innerHTML = `<i class="fa-solid ${icon}"></i> <span></span>`;
        setAdminCopy(btn.querySelector('span'), label);
        btn.addEventListener('click', () => { closeModal(); switchView(view); });
        grid.append(btn);
    });
    openAdminModal($('#more-nav-modal'));
}

/* ---- tema del panel (misma clave que la tienda pública) ---- */
function adminThemeLabel(dark) {
    return dark
        ? AT('Cambiar a tema claro', 'Switch to light theme', 'Mudar para tema claro')
        : AT('Cambiar a tema oscuro', 'Switch to dark theme', 'Mudar para tema escuro');
}
function applyAdminTheme() {
    let theme = 'light';
    try { theme = localStorage.getItem('pizzago_theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch (_) {}
    document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
    const icon = $('#theme-toggle-admin i');
    if (icon) icon.className = 'fa-solid ' + (theme === 'dark' ? 'fa-sun' : 'fa-moon');
    // El control permanece un icono de 38px: solo su nombre accesible cambia
    // (el texto largo jamás cabe dentro del botón). Se localiza en el idioma
    // activo y se refresca al cambiar de idioma.
    const button = $('#theme-toggle-admin');
    if (button) {
        const label = adminThemeLabel(theme === 'dark');
        button.title = label;
        button.setAttribute('aria-label', label);
    }
}
function toggleAdminTheme() {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    try { localStorage.setItem('pizzago_theme', dark ? 'light' : 'dark'); } catch (_) {}
    applyAdminTheme();
}

/* ---------- selector de tienda (GOD MODE) ---------- */
async function fillTenantPicker() {
    const sel = $('#tenant-picker');
    if (!sel || me.role !== 'god') return;
    const cur = scope;
    let html = AT("<option value=\"demo\">🍕 Tienda demo (tuya)</option>", "<option value=\"demo\">🍕 Your demo store</option>", "<option value=\"demo\">🍕 Sua loja de demonstração</option>");
    godStores.forEach(s => {
        html += `<option value="${esc(s.id)}">${esc(s.storeName || s.id)}${s.status === 'suspended' ? ' ⚠' : ''}</option>`;
    });
    sel.innerHTML = html;
    sel.value = cur;
    if (sel.value !== cur) { sel.value = 'demo'; switchScope('demo'); }
}

function switchScope(newScope) {
    stopListeners();
    // El cambio de tienda también descarta capas y borradores: un editor
    // abierto para la tienda anterior nunca escribe en la nueva.
    dismissAllDialogs();
    clearOwnerEditorState();
    scope = newScope;
    syncAgentTestView();
    orders = []; menuProducts = []; adminBranches = []; aiChats = []; myStore = null; planInfo = null;
    knownOrderIds = new Set();
    storeSettings = { ...DEFAULT_SETTINGS };
    settingsBaseline = null; aiBaseline = null; aiBaselineRemote = null; settingsBaselineRemote = null;
    reportCache = null; reportOrders = [];
    resetCopilotSession();
    resetOwnerTransientState();
    applyRoleVisibility();
    startScopeListeners();
    planBannerTimer=setInterval(computePlan,60000);
    switchView('dashboard');
    toast(scope === 'demo' ? AT("Viendo la tienda demo", "Viewing the demo store", "Exibindo a loja de demonstração") : AT("GOD MODE: ", "Platform administrator: ", "Administrador da plataforma: ") + (myStoreName() || scope));
}

function startScopeListeners() {
    startOrdersListener();
    startBranchesListener();
    if (scope !== 'demo') {
        startTenantDocListener();
    } else startSettingsListener();
    // Orders, branches and store access drive the persistent shell. The GOD
    // store selector also remains live; other collections follow their view.
    if (me.role === 'god') startStoresListener();
    else startLicenseDocListener();
    updatePlanBanner();
    evaluateActivation();
}

function syncViewListeners(name) {
    if (!db || !me) return;
    const menuNeeded = me.role !== 'staff' && ['menu', 'copilot'].includes(name);
    if (menuNeeded && !menuUnsub) startMenuListener();
    else if (!menuNeeded && menuUnsub) { menuUnsub(); menuUnsub = null; }
    const chatsNeeded = scope !== 'demo' && name === 'ai' && me.role !== 'staff';
    if (chatsNeeded && !chatsUnsub) startChatsListener();
    else if (!chatsNeeded && chatsUnsub) { chatsUnsub(); chatsUnsub = null; }
    const leadsNeeded = me.role === 'god' && name === 'leads';
    if (leadsNeeded && !leadsUnsub) startLeadsListener();
    else if (!leadsNeeded && leadsUnsub) { leadsUnsub(); leadsUnsub = null; delete adminPages.leads; }
    const licensesNeeded = me.role === 'god' && name === 'licenses';
    if (licensesNeeded && !licensesUnsub) startLicensesListener();
    else if (!licensesNeeded && licensesUnsub) { licensesUnsub(); licensesUnsub = null; delete adminPages.licenses; }
    if (name === 'accounts' && me.role === 'god') loadPrivateStoreProfiles(godStores);
}

function stopListeners() {
    orderListenerGeneration++;
    ordersQueryContext = null; todayWindowTz = null;
    if (todayRolloverTimer) { clearTimeout(todayRolloverTimer); todayRolloverTimer = null; }
    [openOrdersUnsub, todayOrdersUnsub, ordersUnsub, menuUnsub, settingsUnsub, branchesUnsub, leadsUnsub,
     storesUnsub, licensesUnsub, chatsUnsub, licenseDocUnsub].forEach(u => { if (u) u(); });
    ordersUnsub = menuUnsub = settingsUnsub = branchesUnsub = leadsUnsub =
    storesUnsub = licensesUnsub = chatsUnsub = licenseDocUnsub = null;
    Object.keys(adminPages).forEach(key=>delete adminPages[key]);
    openOrdersUnsub = todayOrdersUnsub = null; historyCursor = chatsCursor = null; historyOrders = []; currentOpenOrders = []; todayOrders = []; reportOrders = []; reportGeneration++; reportCache = null;
    if (planBannerTimer) { clearInterval(planBannerTimer); planBannerTimer = null; }
}

function setupPanel() {
    // navegación
    document.querySelectorAll('.side-link').forEach(btn => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('#logout-btn')?.addEventListener('click', () => auth.signOut());
    $('#tenant-picker')?.addEventListener('change', e => switchScope(e.target.value));

    // filtros de pedidos
    document.querySelectorAll('#order-filters .filter-chip').forEach(chip => {
        chip.addEventListener('click', () => {
            document.querySelectorAll('#order-filters .filter-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            currentFilter = chip.dataset.f;
            renderOrders();
        });
    });

    // filtros de leads + exportación CSV
    document.querySelectorAll('#lead-filters .filter-chip').forEach(chip => {
        chip.addEventListener('click', () => {
            document.querySelectorAll('#lead-filters .filter-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            leadFilter = chip.dataset.lf;
            renderLeads();
        });
    });
    $('#export-csv-btn')?.addEventListener('click', exportOrdersCSV);
    $('#orders-more')?.addEventListener('click', loadMoreOrders);
    // Búsqueda de pedidos: filtrar lo cargado es inmediato; consultar el
    // historial es explícito (botón) y acotado por rango de fechas.
    $('#orders-search')?.addEventListener('input', e => { orderSearch.text = e.target.value.trim().slice(0, 60); renderOrders(); });
    $('#orders-payment-filter')?.addEventListener('change', e => { orderSearch.payment = e.target.value; renderOrders(); });
    $('#orders-source-filter')?.addEventListener('change', e => { orderSearch.source = e.target.value; renderOrders(); });
    $('#orders-from')?.addEventListener('change', e => { orderSearch.from = e.target.value; renderOrders(); });
    $('#orders-to')?.addEventListener('change', e => { orderSearch.to = e.target.value; renderOrders(); });
    $('#orders-search-history')?.addEventListener('click', searchOrderHistory);
    $('#orders-clear-search')?.addEventListener('click', () => {
        orderSearch.text = ''; orderSearch.payment = ''; orderSearch.source = ''; orderSearch.from = ''; orderSearch.to = '';
        const search = $('#orders-search'); if (search) search.value = '';
        ['#orders-payment-filter', '#orders-source-filter'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        ['#orders-from', '#orders-to'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        renderOrders();
    });
    $('#reports-refresh')?.addEventListener('click', loadReportOrders);
    $('#report-preset')?.addEventListener('change', applyReportPreset);
    $('#report-channel')?.addEventListener('change', e => { reportFilter.channel = e.target.value; reportCache = null; renderReports(); });
    $('#report-payment')?.addEventListener('change', e => { reportFilter.payment = e.target.value; reportCache = null; renderReports(); });
    $('#reports-cancel')?.addEventListener('click', () => { reportCancelFlag = true; });
    $('#reports-print')?.addEventListener('click', printReports);
    $('#chats-more')?.addEventListener('click', loadMoreChats);
    $('#providers-refresh')?.addEventListener('click', loadProviderSettings);
    $('#set-currency')?.addEventListener('change', updateCurrencyNote);
    $('#save-platform-prices')?.addEventListener('click', savePlatformPrices);
    [['stores','accounts-more'],['licenses','licenses-more'],['leads','leads-more']].forEach(([collection,id])=>$('#'+id)?.addEventListener('click',()=>loadAdminPage(collection)));

    // modal pedido
    $('#om-close')?.addEventListener('click', closeModal);
    $('#order-modal')?.addEventListener('click', e => { if (e.target.id === 'order-modal') closeModal(); });

    // menú
    $('#new-product-btn')?.addEventListener('click', () => openProductModal(null));
    $('#pm-close')?.addEventListener('click', () => maybeCloseEditorModal($('#product-modal')));
    $('#pm-cancel')?.addEventListener('click', () => maybeCloseEditorModal($('#product-modal')));
    $('#pm-add-size')?.addEventListener('click', () => addSizeRow('', ''));
    $('#pm-save')?.addEventListener('click', saveProduct);
    $('#product-modal')?.addEventListener('click', e => { if (e.target.id === 'product-modal') maybeCloseEditorModal(e.target); });
    $('#seed-menu-btn')?.addEventListener('click', seedMenuToFirestore);
    $('#menu-bulk-enable')?.addEventListener('click', () => bulkSetAvailability(true));
    $('#menu-bulk-disable')?.addEventListener('click', () => bulkSetAvailability(false));
    $('#menu-search')?.addEventListener('input', renderMenuTable);
    $('#menu-cat-filter')?.addEventListener('change', renderMenuTable);

    // settings
    $('#save-settings-btn')?.addEventListener('click', saveSettings);
    $('#copy-store-url')?.addEventListener('click', copyStoreUrl);
    $('#open-store-url')?.addEventListener('click', openStoreUrl);
    $('#share-store-url')?.addEventListener('click', shareStoreUrl);

    // sucursales
    $('#new-branch-btn')?.addEventListener('click', () => openBranchModal(null));
    $('#seed-branches-btn')?.addEventListener('click', seedBranchesToFirestore);
    $('#bm-close')?.addEventListener('click', () => maybeCloseEditorModal($('#branch-modal')));
    $('#bm-cancel')?.addEventListener('click', () => maybeCloseEditorModal($('#branch-modal')));
    $('#bm-save')?.addEventListener('click', saveBranch);
    $('#branch-modal')?.addEventListener('click', e => { if (e.target.id === 'branch-modal') maybeCloseEditorModal(e.target); });
    $('#br-delivery')?.addEventListener('change', () => { const f = $('#br-delivery-fields'); if (f) f.hidden = !$('#br-delivery').checked; });

    // cupones
    $('#new-coupon-btn')?.addEventListener('click', () => openCouponModal(null));
    $('#cm-close')?.addEventListener('click', () => maybeCloseEditorModal($('#coupon-modal')));
    $('#cm-cancel')?.addEventListener('click', () => maybeCloseEditorModal($('#coupon-modal')));
    $('#cm-save')?.addEventListener('click', saveCoupon);
    $('#coupon-modal')?.addEventListener('click', e => { if (e.target.id === 'coupon-modal') maybeCloseEditorModal(e.target); });
    $('#confirm-modal')?.addEventListener('click', e => { if (e.target.id === 'confirm-modal') closeModal(); });

    // Protección de borrador al cerrar (Escape incluido): los tres editores
    // preguntan antes de descartar cambios sin guardar.
    editorDirtyGuards.set($('#product-modal'), () => productEditorSnapshot != null && snapshotProductEditor() !== productEditorSnapshot);
    editorDirtyGuards.set($('#branch-modal'), () => branchEditorBaseline != null && formStateChanged(branchEditorBaseline, BRANCH_EDITOR_FIELDS));
    editorDirtyGuards.set($('#coupon-modal'), () => couponEditorBaseline != null && formStateChanged(couponEditorBaseline, COUPON_EDITOR_FIELDS));

    // navegación móvil "Más" + tema del panel
    $('#more-nav-btn')?.addEventListener('click', openMoreNav);
    $('#mn-close')?.addEventListener('click', closeModal);
    $('#more-nav-modal')?.addEventListener('click', e => { if (e.target.id === 'more-nav-modal') closeModal(); });
    $('#theme-toggle-admin')?.addEventListener('click', toggleAdminTheme);
    applyAdminTheme();
    $('#order-branch-filter')?.addEventListener('change', e => {
        orderBranchFilter = e.target.value;
        renderOrders();
        renderRecent();
        updateStats();
        renderKitchenView();
    });

    // plan / licencia (owner)
    $('#redeem-form')?.addEventListener('submit', e => {
        e.preventDefault();
        redeemLicense($('#redeem-code').value.trim().toUpperCase(), $('#redeem-btn'), $('#redeem-code'));
    });
    $('#contact-sales-btn')?.addEventListener('click', contactSales);
    $('#lock-contact-btn')?.addEventListener('click', contactSales);
    // El candado se retira solo cambiando de vista: el propio renderPlanUI
    // decide si sigue bloqueado (los controles de renovación no saltan la
    // verificación de entitlement).
    $('#lock-online-btn')?.addEventListener('click', () => switchView('settings'));
    document.querySelectorAll('input[name="subPlan"]').forEach(el=>el.addEventListener('change',initPlanCheckout));
    $('#sub-currency')?.addEventListener('change',initPlanCheckout);

    // licencias (god)
    $('#gen-license-btn')?.addEventListener('click', generateLicense);
    $('#licenses-search')?.addEventListener('input', renderLicensesTable);
    $('#open-license-modal-btn')?.addEventListener('click', () => openLicenseModal(''));
    $('#lm-close')?.addEventListener('click', closeModal);
    $('#license-modal')?.addEventListener('click', e => { if (e.target.id === 'license-modal') closeModal(); });
    $('#lm-copy')?.addEventListener('click', () => {
        copyTextToClipboard($('#lm-code-val').textContent).then(result => { if (result === 'copied') toast(AT("Código copiado", "Code copied", "Código copiado")); });
    });

    // cuentas (god)
    $('#accounts-search')?.addEventListener('input', renderAccounts);

    // canje desde ajustes (owner)
    $('#redeem-btn-panel')?.addEventListener('click', () =>
        redeemLicense($('#redeem-code-panel').value.trim().toUpperCase(), $('#redeem-btn-panel'), $('#redeem-code-panel')));
    $('#contact-sales-panel')?.addEventListener('click', contactSales);

    // agente IA
    $('#ai-save-btn')?.addEventListener('click', saveAiConfig);
    $('#ai-enabled')?.addEventListener('change', renderAiReadiness);
    $('#tg-connect-btn')?.addEventListener('click', connectTelegram);
    $('#tg-disconnect-btn')?.addEventListener('click', disconnectTelegram);
    $('#tg-diagnose-btn')?.addEventListener('click', renderTelegramDiagnostics);
    $('#chatm-close')?.addEventListener('click', closeModal);
    $('#chat-modal')?.addEventListener('click', e => { if (e.target.id === 'chat-modal') closeModal(); });

    // copiloto
    $('#copilot-form')?.addEventListener('submit', e => {
        e.preventDefault();
        sendCopilot($('#copilot-input').value);
    });
    document.querySelectorAll('#copilot-presets .chip').forEach(c =>
        c.addEventListener('click', () => sendCopilot(c.dataset.q)));

    // chat de prueba del agente
    $('#ai-test-form')?.addEventListener('submit', e => {
        e.preventDefault();
        sendAgentTest($('#ai-test-input').value);
    });

    // avisos de pedidos (acción explícita del panel)
    $('#notify-btn')?.addEventListener('click', requestOrderNotifications);

    // conflictos de edición concurrente
    $('#settings-conflict-reload')?.addEventListener('click', () => fillSettingsForm(true));
    $('#settings-conflict-keep')?.addEventListener('click', () => showFormConflict('settings-conflict', false));
    $('#ai-conflict-reload')?.addEventListener('click', () => fillAiConfigForm(true));
    $('#ai-conflict-keep')?.addEventListener('click', () => showFormConflict('ai-conflict', false));

    // editor visual de grupos: cambio de modo validado en ambas direcciones
    $('#pm-add-group')?.addEventListener('click', () => {
        $('#pm-groups')?.append(buildGroupRow());
        syncGroupsEditorToJson();
    });
    $('#pm-groups-advanced')?.addEventListener('change', e => {
        const textarea = $('#admin-field-17'), visual = $('#pm-groups'), add = $('#pm-add-group');
        if (!textarea || !visual) return;
        if (e.target.checked) {
            // visual → JSON: el editor visible debe ser válido; si no, el
            // cambio se bloquea (el foco va al campo responsable) y el JSON
            // atrasado nunca reemplaza al borrador.
            try {
                const groups = collectGroupsFromEditor();
                textarea.value = JSON.stringify(groups, null, 1);
                groupsEditorInvalid = null;
                showGroupsError('');
                visual.hidden = true; if (add) add.hidden = true; textarea.hidden = false;
            } catch (error) {
                e.target.checked = false;
                groupsEditorInvalid = error;
                showGroupsError(error.message, error.field);
                error.field?.focus?.();
            }
        } else {
            // JSON → visual: JSON ilegible o estructuralmente inválido mantiene
            // el modo avanzado con el error visible.
            try {
                const parsed = JSON.parse(textarea.value || '[]');
                if (!Array.isArray(parsed)) throw new Error(AT('Debe ser una lista de grupos', 'Must be a list of groups', 'Deve ser uma lista de grupos'));
                loadGroupsEditor(parsed);
                collectGroupsFromEditor();
                groupsEditorInvalid = null;
                showGroupsError('');
                visual.hidden = false; if (add) add.hidden = false; textarea.hidden = true;
            } catch (error) {
                e.target.checked = true;
                showGroupsError(AT('JSON de grupos no válido: ', 'Invalid groups JSON: ', 'JSON de grupos inválido: ') + error.message);
                if (error.field?.focus) error.field.focus();
            }
        }
    });

    // escape cierra modales; los editores con borrador sucio preguntan antes
    // de descartar y el candado de plan no es descartable
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        const top = modalStack.at(-1);
        if (!top) return;
        if (top.id === 'plan-lock') return;   // overlay de bloqueo: Escape no lo cierra
        if (editorDirtyGuards.has(top)) maybeCloseEditorModal(top);
        else closeModal(top);
    });
}

function switchView(name) {
    syncViewListeners(name);
    document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + name);
    document.querySelectorAll('.side-link').forEach(b => { b.classList.toggle('active', b.dataset.view === name); b.setAttribute('aria-current', b.dataset.view === name ? 'page' : 'false'); });
    if(planInfo)renderPlanUI();
    if (name === 'dashboard') evaluateActivation();
    if (name === 'kitchen') renderKitchenView();
    if (name === 'reports') loadReportOrders();
    if (name === 'accounts') renderAccounts();
    if (name === 'licenses') renderLicensesTable();
    if (name === 'ai') fillAiConfigForm();
    if (name === 'copilot') initCopilotGreeting();
    if (name === 'settings') { initPlanCheckout(); loadProviderSettings(); renderCoupons(); loadCouponsUsage(); } // PayPal de self-checkout (perezoso)
}

/* ============================================================
   Paths según scope (demo vs tienda multi-tenant)
   ============================================================ */
const menuCol = () => scope === 'demo'
    ? db.collection('menu')
    : db.collection('stores').doc(scope).collection('menu');
const branchCol = () => scope === 'demo'
    ? db.collection('branches')
    : db.collection('stores').doc(scope).collection('branches');

function storeUrl(uid) {
    // la tienda pública siempre vive en el dominio principal (no en app.*)
    const base = (typeof BRAND !== 'undefined' && BRAND.landing?.url) || location.origin;
    return new URL('/tienda?store=' + encodeURIComponent(uid || scope), base).href;
}

/* ============================================================
   Trial / licencia (owner)
   ============================================================ */
let lastLicenseCode = null;
function startTenantDocListener() {
    settingsUnsub = db.collection('stores').doc(scope).onSnapshot(doc => {
        myStore = doc.exists ? { ...doc.data(), id: doc.id } : null;
        storeSettings = myStore ? { ...DEFAULT_SETTINGS, ...pickStoreSettings(myStore) } : { ...DEFAULT_SETTINGS };
        // La zona horaria canónica puede llegar después que las suscripciones
        // en vivo: la ventana de "hoy" se rehace sin duplicar las otras.
        syncTodayBusinessWindow();
        computePlan();
        fillSettingsForm();
        fillStoreUrlCard();
        updatePlanBanner();
        renderActivationChecklist();
        // Moneda o proveedores cambiaron: la disponibilidad de cobro guardada
        // ya no es vigente y se re-verifica (acotado por TTL/generación).
        evaluateActivation();
        const nameEl = $('#side-name');
        if (nameEl && me.role === 'owner') nameEl.textContent = myStoreName() || nameEl.textContent;
        const lbl = $('#scope-label');
        if (lbl) setAdminCopy(lbl, () => myStoreName() || AT("Tienda", "Store", "Loja"));
        if (me.role === 'owner') fillAiConfigForm();
        // (re)escucha la licencia propia cuando cambia el puntero
        const code = myStore?.licenseCode || null;
        if (code !== lastLicenseCode) { lastLicenseCode = code; startLicenseDocListener(); }
    }, err => console.warn('stores doc:', err.code));
}

function pickStoreSettings(s) {
    return {
        storeName: s.storeName, whatsapp: s.whatsapp, address: s.address, currency:s.currency,
        hoursEs: s.hoursEs, hoursEn: s.hoursEn, hoursPt: s.hoursPt,
        instagram: s.instagram, primaryColor: s.primaryColor, logo: s.logo, timezone: s.timezone,
        cashEnabled: s.cashEnabled, paypalEnabled: s.paypalEnabled, paypalClientId: s.paypalClientId,
        paypalMeEnabled: s.paypalMeEnabled, paypalMeLink: s.paypalMeLink, paypalMeCurrency: s.paypalMeCurrency,
        stripeEnabled: s.stripeEnabled, stripeLink: s.stripeLink,
        mercadoPagoEnabled: s.mercadoPagoEnabled, mercadoPagoLink: s.mercadoPagoLink
    };
}

/* lee la licencia propia para vigencia exacta */
function startLicenseDocListener() {
    if (licenseDocUnsub) { licenseDocUnsub(); licenseDocUnsub = null; }
    if (!myStore || !myStore.licenseCode) { computePlan(); return; }
    const code = myStore.licenseCode;
    licenseDocUnsub = db.collection('licenses').doc(code).onSnapshot(doc => {
        if (doc.exists && doc.data().usedBy === me.uid) {
            const d = doc.data();
            const usedMs = whenMs(d.usedAt);
            if(!planInfo)computePlan();
            planInfo.license = { code, plan: d.plan || '', durationDays: d.durationDays || 0,
                expiresMs: usedMs + (d.durationDays || 0) * 86400000 };
        } else {
            if (planInfo) planInfo.license = null;
        }
        computePlan();
    }, err => { console.warn('license doc:', err.code); if (planInfo) planInfo.license = null; computePlan(); });
}

function computePlan() {
    const now = Date.now();
    const info = { ok: true, mode: 'god', daysLeft: null, until: null, license: planInfo?.license || null };

    if (me && me.role !== 'owner') { planInfo = info; renderPlanUI(); return; }

    // licencia reflejada + doc real
    const mirrored = whenMs(myStore?.activeUntil);
    const fromLicense = info.license && info.license.expiresMs;
    const licensedUntil = Math.max(isNaN(mirrored) ? 0 : mirrored, fromLicense || 0);

    if (licensedUntil > now) {
        Object.assign(info, { mode: 'licensed', daysLeft: Math.ceil((licensedUntil - now) / 86400000), until: new Date(licensedUntil) });
    } else if (myStore && myStore.createdAt) {
        const created = myStore.createdAt.toMillis ? myStore.createdAt.toMillis() : Date.parse(myStore.createdAt);
        const bonus = Number(myStore.trialBonusDays || 0);
        const trialEnd = created + (TRIAL_DAYS + bonus) * 86400000;
        if (now < trialEnd) {
            Object.assign(info, { mode: 'trial', daysLeft: Math.ceil((trialEnd - now) / 86400000), until: new Date(trialEnd) });
        } else {
            Object.assign(info, { ok: false, mode: 'expired', daysLeft: 0 });
        }
    } else if (myStore) {
        Object.assign(info, { ok: false, mode: 'expired', daysLeft: 0 });
    }
    if (myStore && !window.PizzaGoCore.isStoreEnabled(myStore)) info.ok=false;
    planInfo = info;
    renderPlanUI();
}

function renderPlanUI() {
    if (!planInfo || !me) return;

    // candado total: usa el mecanismo modal existente (semántica de diálogo,
    // foco atrapado, fondo inerte y cierre solo por decisión de la app).
    const lock = $('#plan-lock');
    if (lock) {
        const locked = me.role === 'owner' && myStore && planInfo && !planInfo.ok;
        const settingsOpen = !$('#view-settings')?.hidden;
        const shouldShow = locked && !settingsOpen;
        if (shouldShow && !lock.classList.contains('active')) {
            $('#lock-store-name').textContent = myStoreName() || '';
            openAdminModal(lock);
        } else if (!shouldShow && lock.classList.contains('active')) closeModal(lock);
    }
    updatePlanBanner();
}

function updatePlanBanner() {
    const bar = $('#plan-banner');
    if (!bar) return;
    if (me.role !== 'owner' || !myStore || !planInfo || !planInfo.ok) { bar.hidden = true; return; }
    bar.hidden = false;
    const days = planInfo.daysLeft;
    /* horizonte largo: la fecha concreta dice más que un contador enorme
       ("vence en 364 días" → "vence el 12 ago 2027"); cerca del vencimiento
       el contador sí comunica urgencia */
    const until = planInfo.until instanceof Date ? planInfo.until : null;
    const untilTxt = until ? until.toLocaleDateString(adminLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const dayUnit = AT(" día", " day", " dia");
    const label = planInfo.mode === 'licensed'
        ? (days > 45 && untilTxt
            ? AT("Plan activo ✓ — vence el ", "Active plan ✓ — expires on ", "Plano ativo ✓ — expira em ") + untilTxt
            : `${AT("Plan activo ✓ — vence en ", "Active plan ✓ — expires in ", "Plano ativo ✓ — expira em ")}${days}${dayUnit}${days === 1 ? '' : 's'}`)
        : `${AT("Prueba gratis: ", "Free trial: ", "Teste grátis: ")}${days}${dayUnit}${days === 1 ? '' : 's'}${AT(" restantes", " remaining", " restantes")}`;
    const el = $('#plan-banner-txt');
    if (el) el.textContent = label;
    if (untilTxt) bar.title = AT("Vence el ", "Expires on ", "Expira em ") + untilTxt;
    bar.classList.toggle('warn', planInfo.mode === 'trial' && days <= 7);
}

/* ============================================================
   Activación del negocio (dueños): lista derivada de datos
   guardados reales. Crear la cuenta no equivale a estar listo:
   cada paso se confirma con la configuración persistida, nunca
   con botones pulsados, y el primer cobro confirmado se separa
   de la configuración.
   ============================================================ */
let activationGeneration = 0;
const activationMenuCache = new Map();     // scope → { ok, at } confirmación de producto vendible
const ACTIVATION_RECHECK_MS = 5 * 60000;   // re-verificación acotada de producto
let activationPreviewSeen = false;
/* Disponibilidad de cobros por moneda de la tienda (API de integraciones):
   estados loading/ready/error explícitos; nunca se deduce de un botón.
   El resultado se liga a identidad+tienda+moneda: no sobrevive a un cambio de
   cuenta, se invalida al cambiar proveedor/moneda y hasta los éxitos expiran
   (un "listo" de hace una hora no certifica la configuración actual). */
const ACTIVATION_PAYMENT_TTL_MS = 5 * 60000;
let activationPayment = { state: 'loading', ready: false, checkedAt: 0, readyProviders: [], key: null };
function activationPaymentKey() { return JSON.stringify([me?.uid ?? null, scope, CUR_CODE()]); }
function activationPaymentStale(now = Date.now()) {
    if (activationPayment.key !== activationPaymentKey()) return true;
    if (activationPayment.state === 'loading') return true;
    if (activationPayment.state === 'error') return now - activationPayment.checkedAt > ACTIVATION_RECHECK_MS;
    return now - activationPayment.checkedAt > ACTIVATION_PAYMENT_TTL_MS;
}

/* Borradores no enviados de credenciales de proveedores: solo en memoria y
   por tenant (una reconstrucción del formulario no los pierde). Jamás se
   escriben a almacenamiento persistente, logs, reportes o capturas. */
const providerDrafts = new Map();   // tenant → { campo: valor }
function saveProviderDraft(tenant, fields) {
    const clean = {};
    for (const [key, value] of Object.entries(fields || {})) if (String(value ?? '') !== '') clean[key] = String(value);
    if (Object.keys(clean).length) providerDrafts.set(tenant, clean); else providerDrafts.delete(tenant);
}

/* Estado transitorio del dueño que jamás cruza identidades: borradores de
   ajustes, resultado de pruebas del agente y progreso de activación. */
function resetOwnerTransientState() {
    settingsBaseline = null;
    aiBaseline = null;
    aiBaselineRemote = null;
    settingsBaselineRemote = null;
    agentTestLastResult = null;
    activationPreviewSeen = false;
    activationMenuCache.clear();
    firstPaidOrderSeen = false;
    activationPayment = { state: 'loading', ready: false, checkedAt: 0, readyProviders: [], key: null };
    providerDrafts.clear();
    couponsUsage = { state: 'loading', rows: new Map(), at: 0 };
    chatsListState = 'loading';
}

function activationPreviewKey() { return 'pg_activation_preview:' + (me?.uid || ''); }

function activationPreviewDone() {
    if (activationPreviewSeen) return true;
    try { activationPreviewSeen = sessionStorage.getItem(activationPreviewKey()) === '1'; } catch { /* storage no disponible */ }
    return activationPreviewSeen;
}

/* Intento honesto de vista previa: se marca al abrir la tienda desde el
   panel. Es una intención del dueño, no una configuración del negocio. */
function markStorePreviewed() {
    const first = !activationPreviewSeen;
    activationPreviewSeen = true;
    try { sessionStorage.setItem(activationPreviewKey(), '1'); } catch { /* solo memoria */ }
    if (first) window.PizzaGoAnalytics?.event('preview_intent');
    renderActivationChecklist();
}

function activationSteps() {
    const business = !!(myStore?.storeName && /^\d{10,15}$/.test(String(myStore?.whatsapp || '').replace(/\D/g, '')));
    const product = activationMenuCache.get(scope)?.ok === true;
    // La sucursal debe cumplir lo que el checkout exige: activa y con nombre.
    const branchReady = branchListState === 'ready' && adminBranches.some(b => b.active !== false && String(b.name || '').trim());
    // Cobro listo = efectivo habilitado O proveedor listo para la MONEDA de
    // la tienda (la copia del paso siempre dijo "o proveedor conectado").
    // Un resultado ligado a otra identidad/tienda/moneda jamás completa esta
    // lista aunque siga en memoria.
    const payment = storeSettings.cashEnabled === true
        || (activationPayment.state === 'ready' && activationPayment.key === activationPaymentKey() && activationPayment.ready === true);
    return [
        { id: 'business', done: business, view: 'settings' },
        { id: 'product', done: product, view: 'menu' },
        { id: 'branch', done: branchReady, view: 'branches' },
        { id: 'payment', done: payment, view: 'settings' },
        { id: 'preview', done: activationPreviewDone(), view: null }
    ];
}

/* Un producto cuenta cuando el checkout realmente lo vendería: disponible,
   publicado y con precio válido (tamaño con precio o base finita). */
function isPurchasableProduct(doc) {
    if (!doc || doc.available === false || doc.published === false) return false;
    const sizes = Array.isArray(doc.sizes) ? doc.sizes : [];
    if (sizes.length) return sizes.some(size => Number.isFinite(Number(size?.price)) && Number(size.price) >= 0);
    const base = Number(doc.price);
    return Number.isFinite(base) && base >= 0;
}

async function evaluateActivation() {
    renderActivationChecklist();
    if (me?.role !== 'owner' || scope === 'demo') return;
    const generation = ++activationGeneration;
    const tenant = scope;
    const uid = me.uid;
    const needsMenu = activationMenuCache.get(tenant)?.ok !== true || Date.now() - (activationMenuCache.get(tenant)?.at || 0) > ACTIVATION_RECHECK_MS;
    // Éxitos y errores expiran por igual: la disponibilidad de cobro es un
    // dato fresco, no un cacheo indefinido.
    if (activationPaymentStale()) {
        activationPayment = { state: 'loading', ready: false, checkedAt: 0, readyProviders: [], key: activationPaymentKey() };
        renderActivationChecklist();
        adminApi('/api/integrations?tenantId=' + encodeURIComponent(tenant)).then(data => {
            if (generation !== activationGeneration || scope !== tenant || me?.uid !== uid) return;
            const ready = asList(data?.providers).filter(provider => provider?.ready === true).map(provider => provider.id);
            activationPayment = { state: 'ready', ready: ready.length > 0, readyProviders: ready, checkedAt: Date.now(), key: activationPaymentKey() };
            renderActivationChecklist();
        }).catch(() => {
            if (generation !== activationGeneration || scope !== tenant || me?.uid !== uid) return;
            activationPayment = { state: 'error', ready: false, readyProviders: [], checkedAt: Date.now(), key: activationPaymentKey() };
            renderActivationChecklist();
        });
    }
    if (!needsMenu) return;
    try {
        // Lectura acotada (limit 5, servidor): suficiente para validar un
        // producto vendible sin suscribirse a toda la colección.
        const snap = await menuCol().limit(5).get({ source: 'server' });
        if (generation !== activationGeneration || scope !== tenant) return;
        const docs = snap.docs.map(d => d.data());
        activationMenuCache.set(tenant, { ok: docs.some(isPurchasableProduct), at: Date.now() });
        renderActivationChecklist();
    } catch { /* sin confirmación: el paso sigue pendiente y se reintenta al entrar al panel */
        if (generation === activationGeneration) window.PizzaGoAnalytics?.event('activation_blocked', { reason: 'menu_check_failed' });
    }
}

function renderActivationChecklist() {
    const wrap = $('#activation-checklist');
    if (!wrap || !me) return;
    if (me.role !== 'owner' || scope === 'demo') { wrap.hidden = true; wrap.replaceChildren(); return; }
    const steps = activationSteps();
    const pending = steps.filter(s => !s.done);
    steps.forEach(s => { if (s.done) window.PizzaGoAnalytics?.event('activation_step_done', { step: s.id }); });
    if (!pending.length) window.PizzaGoAnalytics?.event('activation_completed');
    const configReady = !pending.length;
    const paidSeen = [...todayOrders, ...historyOrders].some(paidOrder);

    wrap.replaceChildren();
    wrap.hidden = false;
    // Resumen operativo primero: con la configuración completa la lista se
    // pliega (accesible en <details>) y no compite con las métricas del día.
    const container = configReady ? document.createElement('details') : document.createElement('div');
    container.className = 'activation-box';
    if (configReady) {
        const summary = document.createElement('summary');
        setAdminCopy(summary, () => AT('✓ Tu tienda está configurada — ver los pasos', '✓ Your store is set up — view the steps', '✓ Sua loja está configurada — ver as etapas'));
        container.append(summary);
    }
    const head = document.createElement('h3');
    setAdminCopy(head, () => configReady
        ? AT('Checklist de activación', 'Activation checklist', 'Checklist de ativação')
        : AT('Prepara tu tienda para recibir pedidos', 'Get your store ready to take orders', 'Prepare sua loja para receber pedidos'));
    container.append(head);
    const note = document.createElement('p');
    note.className = 'muted';
    setAdminCopy(note, () => configReady
        ? AT('Los pasos se confirmaron con tu configuración guardada.', 'The steps were confirmed against your saved configuration.', 'As etapas foram confirmadas com a sua configuração salva.')
        : AT('Estos pasos se confirman con datos guardados, no con botones. Tu tienda recibe pedidos cuando estén completos.', 'Steps are confirmed with saved data, not clicked buttons. Your store takes orders once they are complete.', 'Estas etapas são confirmadas com dados salvos, não com cliques. Sua loja recebe pedidos quando estiverem completas.'));
    container.append(note);

    const list = document.createElement('ul');
    list.className = 'activation-list';
    const LABELS = {
        business: () => AT('Datos del negocio completos (nombre y WhatsApp)', 'Business details complete (name and WhatsApp)', 'Dados do negócio completos (nome e WhatsApp)'),
        product: () => activationMenuCache.get(scope)?.ok === false && activationMenuCache.get(scope)?.at
            ? AT('Al menos un producto vendible guardado (disponible y con precio)', 'At least one purchasable product saved (available and priced)', 'Ao menos um produto vendável salvo (disponível e com preço)')
            : AT('Al menos un producto vendible guardado', 'At least one purchasable product saved', 'Ao menos um produto vendável salvo'),
        branch: () => branchListState === 'error'
            ? AT('Sucursal activa (no se pudo verificar)', 'Active branch (could not be verified)', 'Unidade ativa (não foi possível verificar)')
            : AT('Al menos una sucursal activa guardada', 'At least one active branch saved', 'Ao menos uma unidade ativa salva'),
        payment: () => activationPayment.state === 'error'
            ? AT('Forma de cobro (no se pudo verificar el estado de los proveedores)', 'Payment method (provider status could not be verified)', 'Forma de pagamento (não foi possível verificar o estado dos provedores)')
            : AT('Forma de cobro lista (efectivo habilitado o proveedor conectado para tu moneda)', 'Payment method ready (cash enabled or a provider connected for your currency)', 'Forma de pagamento pronta (dinheiro ativo ou provedor conectado para sua moeda)'),
        preview: () => AT('Vista previa de la tienda abierta (intención, no prueba de compra)', 'Store preview opened (intent, not proof of checkout)', 'Prévia da loja aberta (intenção, não prova de compra)')
    };
    for (const step of steps) {
        const item = document.createElement('li');
        const status = document.createElement('span');
        status.className = 'activation-status ' + (step.done ? 'done' : 'todo');
        status.textContent = step.done ? '✓' : '•';
        const label = document.createElement('span');
        setAdminCopy(label, LABELS[step.id]);
        item.append(status, label);
        if (!step.done) {
            const action = document.createElement('button');
            action.type = 'button'; action.className = 'btn btn-secondary btn-sm';
            if (step.view) {
                setAdminCopy(action, () => ({ settings: AT('Ajustes', 'Settings', 'Ajustes'), menu: AT('Menú', 'Menu', 'Menu'), branches: AT('Sucursales', 'Branches', 'Unidades') })[step.view]);
                action.addEventListener('click', () => switchView(step.view));
            } else {
                setAdminCopy(action, () => AT('Abrir tienda', 'Open store', 'Abrir loja'));
                action.addEventListener('click', () => { openStoreUrl(); });
            }
            item.append(action);
        }
        list.append(item);
    }
    container.append(list);
    wrap.append(container);

    const footer = document.createElement('p');
    footer.className = 'muted';
    setAdminCopy(footer, () => {
        if (!configReady) return AT('Configuración lista: ', 'Configuration ready: ', 'Configuração pronta: ') + (steps.length - pending.length) + AT(' de ', ' of ', ' de ') + steps.length;
        if (paidSeen) return AT('Primer pedido cobrado confirmado con datos reales de pedidos.', 'First collected order confirmed with real order data.', 'Primeiro pedido recebido confirmado com dados reais de pedidos.');
        return AT('Configuración completa (no es prueba de compra). Comparte tu enlace: el primer pedido cobrado aparecerá aquí cuando ocurra.', 'Configuration complete (not proof of checkout). Share your link: the first collected order will appear here when it happens.', 'Configuração completa (não é prova de compra). Compartilhe seu link: o primeiro pedido cobrado aparecerá aqui quando acontecer.');
    });
    wrap.append(footer);
}

/* ============================================================
   Self-checkout de planes con PayPal (cuenta de la plataforma)
   El dueño paga desde su panel: el servidor verifica el cobro
   (/api/plan-checkout) y emite el código de activación.
   ============================================================ */
let planCheckoutGeneration = 0;
async function initPlanCheckout() {
    if (me?.role !== 'owner') return;
    const generation=++planCheckoutGeneration;
    const box=$('#sub-paypal-container');
    const planKey=$('input[name="subPlan"]:checked')?.value||'mensual';
    const currency=$('#sub-currency')?.value||'USD';
    await mountPlatformCheckout({box,product:'plan',planKey,currency,api:adminApi,onFulfilled:showPurchasedCode,valid:()=>generation===planCheckoutGeneration});
}

async function recoverPlanPayment() {
    if(!auth.currentUser)return;
    await recoverPlatformPayment(adminApi,data=>{if(data.licenseCode||data.code)showPurchasedCode(data.licenseCode||data.code);},$('#sub-pay-note'));
}

function showPurchasedCode(value) {
    const code = typeof value === 'string' ? value : value?.licenseCode || value?.code;
    if(!code)return;
    setAdminCopy($('#sub-pay-note'), () => AT("¡Listo! Activa tu plan con este código:", "Ready! Activate your plan with this code:", "Pronto! Ative seu plano com este código:"));
    const box = $('#sub-code-result');
    if (box) {
        box.hidden = false;
        $('#sub-code-val').textContent = code;
        $('#sub-code-copy').onclick = () =>
            copyTextToClipboard(code).then(result => { if (result === 'copied') toast(AT("Código copiado", "Code copied", "Código copiado")); });
    }
    // auto-activa en esta tienda si es posible; si no, queda listo para pegar
    const input = $('#redeem-code-panel');
    if (input) input.value = code;
    if (scope !== 'demo') {
        redeemLicense(code, $('#redeem-btn-panel'), $('#redeem-code-panel'));
    }
    toast(AT("🎉 Pago confirmado — código ", "🎉 Payment confirmed — code ", "🎉 Pagamento confirmado — código ") + code);
}

function contactSales() {
    const store = myStoreName() || AT("mi tienda", "my store", "minha loja");
    const contact = platformContact(`${AT("Hola! Quiero activar mi plan de ", "Hi! I want to activate the plan for ", "Olá! Quero ativar o plano de ")}${store}${AT(" en PizzaGo. Mi email: ", " on PizzaGo. My email: ", " no PizzaGo. Meu email: ")}${me ? me.email : ''}`);
    window.open(contact.href, '_blank', 'noopener');
}

/* canjea un código de licencia: batch license→active + store→pro */
async function redeemLicense(codeRaw, btnEl, inputEl) {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!/^PG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) { toast(AT("Escribe un código de activación válido", "Enter a valid activation code", "Digite um código de ativação válido"), true); return; }
    const btn=btnEl||$('#redeem-btn-panel'); if(btn?.disabled)return;
    if(btn)btn.disabled=true;
    try { await adminApi('/api/checkout',{action:'redeem',code}); if(inputEl)inputEl.value='';toast(AT("Plan activado", "Plan activated", "Plano ativado")); }
    catch(error){toast(error.message,true);}finally{if(btn)btn.disabled=false;}
}

/* ============================================================
   Pedidos (tiempo real, por scope)
   ============================================================ */
/* Estado real por consulta: history (últimos), open (cola abierta) y today
   (día de negocio) cargan de forma independiente. Ninguna consulta
   sobrescribe el error de otra y cada métrica espera a SU consulta antes de
   presentar cifras (los ceros iniciales no son métricas confirmadas; los
   datos en caché nunca se anuncian como tiempo real). */
const orderQueries = {
    history: { state: 'loading', loaded: false },
    open: { state: 'loading', loaded: false },
    today: { state: 'loading', loaded: false }
};
let firstPaidOrderSeen = false;   // medición de activación: primer cobro real observado
let todayRolloverTimer = null;    // rehecha la consulta de hoy al medianoche de la tienda

/* Día de negocio en la zona horaria validada de la tienda (legacy:
   America/Mexico_City), nunca la medianoche del navegador. */
const storeTz = () => window.PizzaGoCore.storeTimezone(myStore);
function businessDayWindow() {
    const tz = storeTz();
    const start = window.PizzaGoCore.tzDayStart(tz);
    return { tz, start, end: window.PizzaGoCore.tzNextDayStart(tz, start) };
}

function renderLiveStatus() {
    const states = Object.values(orderQueries).map(q => q.state);
    // El estado del shell se deriva: cualquier error manda; mientras alguna
    // consulta cargue no se anuncia tiempo real; caché solo si nada está vivo.
    const state = states.includes('error') ? 'error'
        : states.includes('loading') ? 'loading'
        : states.includes('stale') ? 'stale' : 'live';
    const labels = {
        loading: () => AT('Conectando…', 'Connecting…', 'Conectando…'),
        live: () => AT('Tiempo real', 'Live', 'Tempo real'),
        stale: () => AT('En caché · sin confirmación en vivo', 'Cached · not confirmed live', 'Em cache · sem confirmação em tempo real'),
        error: () => AT('Sin conexión en vivo', 'Live connection unavailable', 'Sem conexão em tempo real')
    };
    document.querySelectorAll('.live-dot').forEach(dot => {
        dot.classList.remove('is-live', 'is-stale', 'is-error', 'is-loading');
        dot.classList.add('is-' + state);
        setAdminCopy(dot.querySelector('span') || dot, labels[state]);
        let button = dot.querySelector('button');
        if (state === 'error') {
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-secondary btn-sm live-retry';
                dot.append(button);
            }
            setAdminCopy(button, () => AT('Reintentar', 'Retry', 'Tentar novamente'));
            button.onclick = () => restartOrdersListeners();
        } else button?.remove();
    });
}

/* Reemplaza las tres suscripciones en vivo sin perder datos utilizables:
   el historial cargado se conserva (se fusiona por id) y knownOrderIds
   sobrevive para no repetir avisos tras una reconexión. */
function stopOrdersListeners() {
    orderListenerGeneration++;
    [ordersUnsub, openOrdersUnsub, todayOrdersUnsub].forEach(u => { if (u) u(); });
    ordersUnsub = openOrdersUnsub = todayOrdersUnsub = null;
    if (todayRolloverTimer) { clearTimeout(todayRolloverTimer); todayRolloverTimer = null; }
}
function restartOrdersListeners() {
    if (!db || !me) return;
    stopOrdersListeners();
    startOrdersListener({ keepData: true });
}

function startOrdersListener({ keepData = false } = {}) {
    if (!db || !me) return;
    stopOrdersListeners();
    if (!keepData) { historyOrders = []; historyCursor = null; historyMore = true; currentOpenOrders = []; todayOrders = []; }
    for (const query of Object.values(orderQueries)) { query.state = 'loading'; query.loaded = false; }
    renderLiveStatus();
    setAdminCopy($('#dashboard-note'), () => AT("Cargando pedidos de hoy…", "Loading today’s orders…", "Carregando os pedidos de hoje…"));
    const tenant = scope;
    const generation = orderListenerGeneration;
    const isCurrent = () => scope === tenant && generation === orderListenerGeneration;
    const markQuery = (name, snap) => {
        orderQueries[name].state = snap?.metadata?.fromCache ? 'stale' : 'live';
        orderQueries[name].loaded = true;
        renderLiveStatus();
    };
    const failQuery = name => {
        orderQueries[name].state = 'error';
        renderLiveStatus();
    };
    const openVersions = new Map();
    const base = db.collection('orders').where('tenantId', '==', tenant);
    const combine = () => {
        if (!isCurrent()) return;
        orders = [...new Map([...historyOrders, ...currentOpenOrders, ...todayOrders].map(o => [o.id, o])).values()]
            .sort((a, b) => whenMs(b.timestamp) - whenMs(a.timestamp));
        // Cobro real confirmado por datos de pedidos: se mide una sola vez por
        // sesión y se distingue de las intenciones de vista previa/compartir.
        if (!firstPaidOrderSeen && orders.some(paidOrder)) {
            firstPaidOrderSeen = true;
            window.PizzaGoAnalytics?.event('first_paid_order_verified');
        }
        updateStats(); renderOrders(); renderRecent(); renderActivationChecklist();
        syncOpenOrderModal(); renderKitchenView();
    };
    const parse = snap => snap.docs.map(d => ({ ...d.data(), id: d.id }));
    ordersQueryContext = { base, tenant, generation, isCurrent, markQuery, failQuery, combine, parse };
    const reconcileRemoved = async removed => {
        for (let offset = 0; offset < removed.length; offset += 5) {
            if (!isCurrent()) return;
            await Promise.all(removed.slice(offset, offset + 5).map(async ({ id, version }) => {
            try {
                // Leaving the open query can mean completion, deletion, or its
                // limit moving. Read the document instead of retaining an old
                // history copy or inferring the new status from query removal.
                const doc = await db.collection('orders').doc(id).get({ source: 'server' });
                if (!isCurrent() || openVersions.get(id) !== version) return;
                const current = historyOrders.find(order => order.id === id);
                const updated = doc.exists ? { ...doc.data(), id: doc.id } : null;
                if (updated && updated.tenantId !== tenant) return;
                if (updated && current && whenMs(current.lastUpdated) > whenMs(updated.lastUpdated)) return;
                historyOrders = historyOrders.filter(order => order.id !== id);
                if (updated) historyOrders.push(updated);
                combine();
            } catch {
                if (isCurrent() && openVersions.get(id) === version) toast(AT("No se pudo actualizar un pedido que salió de la cola. Recarga el historial.", "An order that left the queue could not be refreshed. Reload the history.", "Não foi possível atualizar um pedido que saiu da fila. Recarregue o histórico."), true);
            }
            }));
        }
    };
    ordersUnsub = base.orderBy('timestamp', 'desc').limit(100).onSnapshot(snap => {
        if (!isCurrent()) return;
        markQuery('history', snap);
        const page = parse(snap);
        historyOrders = [...new Map([...historyOrders, ...page].map(o => [o.id, o])).values()];
        if (!historyCursor) { historyCursor = snap.docs.at(-1) || null; historyMore = snap.size === 100; }
        const fresh = page.filter(o => !knownOrderIds.has(o.id));
        if (knownOrderIds.size && fresh.length) alertNewOrders(fresh);
        page.forEach(o => knownOrderIds.add(o.id));
        combine(); syncMoreButtons();
    }, err => { failQuery('history'); window.PizzaGoAnalytics?.event('activation_blocked', { reason: 'orders_listener' }); toast(AT("No se pudieron cargar los pedidos: ", "Could not load orders: ", "Não foi possível carregar os pedidos: ") + err.code, true); });
    openOrdersUnsub = base.where('status', 'in', ['pending_payment', 'pending_review', 'preparing', 'ready'])
        .orderBy('timestamp', 'asc').limit(500).onSnapshot(snap => {
            if (!isCurrent()) return;
            markQuery('open', snap);
            const previous = currentOpenOrders;
            currentOpenOrders = parse(snap);
            const currentIds = new Set(currentOpenOrders.map(order => order.id));
            const removed = previous.filter(order => !currentIds.has(order.id)).map(({ id }) => ({ id, version: (openVersions.get(id) || 0) + 1 }));
            currentOpenOrders.forEach(({ id }) => openVersions.set(id, (openVersions.get(id) || 0) + 1));
            removed.forEach(({ id, version }) => openVersions.set(id, version));
            // Do not show an obsolete open status while its authoritative read
            // is pending (or if that read fails).
            const removedIds = new Set(removed.map(order => order.id));
            historyOrders = historyOrders.filter(order => !removedIds.has(order.id));
            combine();
            setAdminCopy($('#orders-note'), () => snap.size >= 500 ? AT("Mostrando los 500 pedidos abiertos más antiguos. Usa el historial para revisar el resto.", "Showing the 500 oldest open orders. Use history to review the rest.", "Exibindo os 500 pedidos abertos mais antigos. Use o histórico para revisar os demais.") : AT("Pedidos abiertos y últimos pedidos. Carga el historial para ver más.", "Open and recent orders. Load history to see more.", "Pedidos abertos e recentes. Carregue o histórico para ver mais."));
            return reconcileRemoved(removed);
        }, err => { failQuery('open'); toast(AT("No se pudo cargar la cola de pedidos abiertos: ", "Could not load the open-order queue: ", "Não foi possível carregar a fila de pedidos abertos: ") + err.code, true); });
    // Hoy = día de negocio en la zona horaria de la tienda, con ventana
    // cerrada y rollover automático al siguiente medianoche local. La
    // suscripción vive en su propia función: la zona canónica puede llegar
    // después y rehacer solo esta ventana.
    startTodayOrdersQuery(ordersQueryContext);
}

function startTodayOrdersQuery(context) {
    if (todayOrdersUnsub) { todayOrdersUnsub(); todayOrdersUnsub = null; }
    if (todayRolloverTimer) { clearTimeout(todayRolloverTimer); todayRolloverTimer = null; }
    const day = businessDayWindow();
    todayWindowTz = day.tz;
    orderQueries.today.state = 'loading';
    orderQueries.today.loaded = false;
    renderLiveStatus();
    todayOrdersUnsub = context.base.where('timestamp', '>=', firebase.firestore.Timestamp.fromDate(new Date(day.start)))
        .where('timestamp', '<', firebase.firestore.Timestamp.fromDate(new Date(day.end)))
        .orderBy('timestamp', 'desc').limit(1000).onSnapshot(snap => {
            if (!context.isCurrent()) return;
            context.markQuery('today', snap);
            todayOrders = context.parse(snap); context.combine();
            setAdminCopy($('#dashboard-note'), () => snap.size >= 1000 ? AT("Resumen parcial: 1,000 pedidos recientes de hoy. Usa Reportes para el total completo.", "Partial summary: today’s 1,000 most recent orders. Use Reports for the complete total.", "Resumo parcial: os 1.000 pedidos mais recentes de hoje. Use Relatórios para o total completo.") : AT("Ingresos cobrados; monedas separadas. Los pagos pendientes no cuentan como ingreso.", "Collected revenue; currencies shown separately. Pending payments are not revenue.", "Receita recebida; moedas separadas. Pagamentos pendentes não contam como receita."));
        }, err => { if (!context.isCurrent()) return; context.failQuery('today'); toast(AT("No se pudo cargar el resumen de hoy: ", "Could not load today’s summary: ", "Não foi possível carregar o resumo de hoje: ") + err.code, true); });
    scheduleTodayRollover(day.end);
}

/* La suscripción de "hoy" se creó con la zona horaria de respaldo (CDMX)
   antes de cargar la tienda: al llegar la zona canónica —o al cambiarla en
   ajustes— la ventana se rehace sin duplicar historial ni cola abierta. */
function syncTodayBusinessWindow() {
    if (!ordersQueryContext || !db || !me) return;
    const tz = storeTz();
    if (todayWindowTz && todayWindowTz !== tz) startTodayOrdersQuery(ordersQueryContext);
}

function scheduleTodayRollover(atMs) {
    if (todayRolloverTimer) clearTimeout(todayRolloverTimer);
    const delay = Math.min(Math.max(atMs - Date.now() + 500, 1000), 2147483000);
    todayRolloverTimer = setTimeout(() => {
        todayRolloverTimer = null;
        if (me && db) restartOrdersListeners();
    }, delay);
}

/* Varias llegadas en una misma instantánea: se anuncian hasta 3 pedidos y
   el resto se resume. Los duplicados por reconexión los filtra
   knownOrderIds, que sobrevive a los reintentos. */
function alertNewOrders(fresh) {
    fresh.slice(0, 3).forEach(order => alertNewOrder(order));
    if (fresh.length > 3) toast(AT("+", "+", "+") + (fresh.length - 3) + AT(" pedidos nuevos más", " more new orders", " pedidos novos a mais"));
}

function syncMoreButtons() {
    const button = $('#orders-more');
    if (button) { button.hidden = !historyMore; button.disabled = historyBusy; }
    const chatsButton = $('#chats-more');
    if (chatsButton) { chatsButton.hidden = !chatsMore; chatsButton.disabled = chatsBusy; }
}

async function loadMoreOrders() {
    if (historyBusy || !historyMore || !historyCursor) return;
    historyBusy = true; syncMoreButtons(); const tenant = scope;
    try {
        const snap = await db.collection('orders').where('tenantId', '==', tenant).orderBy('timestamp', 'desc').startAfter(historyCursor).limit(100).get();
        if (scope !== tenant) return;
        historyCursor = snap.docs.at(-1) || historyCursor; historyMore = snap.size === 100;
        historyOrders = [...new Map([...historyOrders, ...snap.docs.map(d => ({ ...d.data(), id: d.id }))].map(o => [o.id, o])).values()];
        orders = [...new Map([...historyOrders, ...currentOpenOrders, ...todayOrders].map(o => [o.id, o])).values()].sort((a,b) => whenMs(b.timestamp)-whenMs(a.timestamp));
        renderOrders(); renderRecent();
    } catch (error) { toast(AT("No se pudo cargar el historial. Inténtalo de nuevo.", "Could not load history. Try again.", "Não foi possível carregar o histórico. Tente novamente."), true); }
    finally { historyBusy = false; syncMoreButtons(); }
}

function revenueTotals(list) {
    const totals = new Map();
    let unknown=0, unknownCurrency=0;
    list.forEach(o => {
        const net=revenueAmount(o); if(net===null)unknown++;
        if(!paidOrder(o))return;
        const currency=validCurrency(o.currency); if(!currency){unknownCurrency++;return;}
        if(net!==null)totals.set(currency,(totals.get(currency)||0)+net);
    });
    const known=[...totals].map(([currency,total])=>moneyAdmin(total,currency)).join(' · ');
    return [known||(!unknown&&!unknownCurrency?AT("Sin ingresos cobrados", "No collected revenue", "Nenhuma receita recebida"):''),unknown?unknown+AT(" importe(s) por conciliar", " amount(s) to reconcile", " valor(es) para conciliar"):'',unknownCurrency?unknownCurrency+AT(" cobro(s) sin moneda registrada", " payment(s) without a recorded currency", " pagamento(s) sem moeda registrada"):''].filter(Boolean).join(' · ');
}

function reportRange() {
    const fromInput = $('#report-from'), toInput = $('#report-to');
    const tz = storeTz();
    const localDate = d => window.PizzaGoCore.businessDayKey(tz, d);
    if (!fromInput.value || !toInput.value) {
        const to = new Date(); const from = new Date(to.getTime() - 6 * 86400000);
        if (!fromInput.value) fromInput.value = localDate(from);
        if (!toInput.value) toInput.value = localDate(to);
    }
    // Las fechas del formulario son días de negocio en la zona horaria de la
    // tienda, no del navegador del operador. El límite superior es el inicio
    // del día siguiente en esa zona (días de 23/25 horas por DST incluidos).
    const startMs = window.PizzaGoCore.tzDateFromInput(tz, fromInput.value);
    let endMs = window.PizzaGoCore.tzDateFromInput(tz, toInput.value);
    if (Number.isFinite(endMs)) endMs = window.PizzaGoCore.tzNextDayStart(tz, endMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || (endMs - startMs) / 86400000 > 367) throw new Error(AT("Selecciona un rango válido de hasta 366 días", "Select a valid range of up to 366 days", "Selecione um período válido de até 366 dias"));
    return { start: new Date(startMs), end: new Date(endMs) };
}

function applyReportPreset() {
    const preset = $('#report-preset')?.value;
    if (!preset) return;
    const tz = storeTz();
    const todayKey = window.PizzaGoCore.businessDayKey(tz, new Date());
    const end = todayKey;
    // "Este mes" es el mes calendario de la zona de la tienda: del 1 del mes
    // actual al día de hoy (nunca una resta fija de 31 días).
    const startMs = preset === 'month'
        ? window.PizzaGoCore.tzDateFromInput(tz, todayKey.slice(0, 8) + '01')
        : window.PizzaGoCore.tzDayStart(tz, new Date(Date.now() - (Number(preset) - 1) * 86400000));
    const from = $('#report-from'), to = $('#report-to');
    if (from) from.value = window.PizzaGoCore.businessDayKey(tz, new Date(startMs));
    if (to) to.value = end;
    loadReportOrders();
}

async function fetchOrdersRange(tenant, start, end, options = {}) {
    const maxRows = options.limit || 20000;
    const base = db.collection('orders').where('tenantId','==',tenant).where('timestamp','>=',firebase.firestore.Timestamp.fromDate(start))
        .where('timestamp','<',firebase.firestore.Timestamp.fromDate(end)).orderBy('timestamp','asc');
    let cursor = null; const rows = [];
    do {
        if (options.isCancelled?.()) throw new Error(AT('Consulta cancelada.', 'Query cancelled.', 'Consulta cancelada.'));
        const page = await (cursor ? base.startAfter(cursor) : base).limit(250).get();
        if (tenant !== scope) throw new Error(AT("La tienda cambió; repite la consulta", "The store changed; run the query again", "A loja mudou; repita a consulta"));
        rows.push(...page.docs.map(d => ({ ...d.data(), id:d.id })));
        options.onProgress?.(rows.length);
        if (rows.length >= maxRows) throw new Error(AT('Demasiados pedidos en el rango (máximo ' + maxRows + '). Acota las fechas.', 'Too many orders in the range (max ' + maxRows + '). Narrow the dates.', 'Pedidos demais no período (máximo ' + maxRows + '). Reduza as datas.'));
        cursor = page.size === 250 ? page.docs.at(-1) : null;
    } while (cursor);
    return rows;
}

let reportFilter = { channel: '', payment: '' };
let reportCancelFlag = false;
let reportCache = null;   // { tenant, start, end, branch, channel, payment, rows, previous, at }

async function loadReportOrders() {
    if (reportBusy) {
        // Una solicitud de reemplazo durante una consulta en curso no se
        // ignora: se encola y arranca al terminar la actual. El resultado
        // mostrado siempre pertenece al rango que se consultó por última vez.
        reportQueued = true;
        return;
    }
    reportBusy = true; reportCancelFlag = false; const generation = ++reportGeneration;
    const cancelButton = $('#reports-cancel'); if (cancelButton) cancelButton.hidden = false;
    setAdminCopy($('#reports-note'), () => AT("Consultando todos los pedidos del rango…", "Loading all orders in the date range…", "Consultando todos os pedidos do período…"));
    try {
        const {start,end} = reportRange();
        // Reuso de resultado solo con misma tienda/rango/filtros y frescura.
        const cacheKey = { tenant: scope, start: +start, end: +end, branch: orderBranchFilter, channel: reportFilter.channel, payment: reportFilter.payment };
        const fresh = reportCache && Date.now() - reportCache.at < 120000 &&
            Object.entries(cacheKey).every(([k, v]) => reportCache[k] === v);
        if (fresh) { renderReports(); setAdminCopy($('#reports-note'), () => reportCache.rows.length + AT(' pedidos (resultado reciente reutilizado).', ' orders (recent result reused).', ' pedidos (resultado recente reutilizado).')); return; }
        const rows = await fetchOrdersRange(scope, start, end, {
            onProgress: count => { if (generation === reportGeneration) setAdminCopy($('#reports-note'), () => AT('Consultando… ' + count + ' pedidos', 'Loading… ' + count + ' orders', 'Consultando… ' + count + ' pedidos')); },
            isCancelled: () => reportCancelFlag
        });
        if (generation !== reportGeneration) return;
        // Comparación con el período anterior equivalente (misma duración).
        // Su resultado tiene estado propio: un fallo no se convierte en "sin
        // cobros anteriores" ni permite porcentajes inventados.
        const duration = end - start;
        let previous = [], previousState = 'loading';
        try {
            previous = await fetchOrdersRange(scope, new Date(start.getTime() - duration), start, { isCancelled: () => reportCancelFlag });
            previousState = 'ok';
        } catch (error) {
            previous = [];
            previousState = reportCancelFlag ? 'cancelled' : 'error';
        }
        if (generation !== reportGeneration) return;
        reportOrders = rows;
        reportCache = { ...cacheKey, rows, previous, previousState, at: Date.now() };
        renderReports();
        setAdminCopy($('#reports-note'), () => rows.length+AT(" pedidos consultados. Ingresos netos de reembolsos conocidos; importes pendientes de conciliación se indican aparte. Monedas separadas.", " orders loaded. Revenue is net of known refunds; amounts awaiting reconciliation are shown separately. Currencies are separate.", " pedidos consultados. Receita líquida dos reembolsos conhecidos; valores pendentes de conciliação são indicados separadamente. Moedas separadas."));
    } catch (error) { setAdminCopy($('#reports-note'), () => error.message); }
    finally {
        reportBusy = false;
        const cancelButton = $('#reports-cancel'); if (cancelButton) cancelButton.hidden = true;
        if (reportQueued) { reportQueued = false; loadReportOrders(); }
    }
}

function startOfToday() { return new Date(window.PizzaGoCore.tzDayStart(storeTz())); }

function updateStats() {
    const todays = todayOrders.filter(o => !orderBranchFilter || o.branchId === orderBranchFilter);
    const open = currentOpenOrders.filter(o => !orderBranchFilter || o.branchId === orderBranchFilter);
    const pending = open.filter(o => ['pending_review','pending_payment'].includes(o.status)).length;
    // Cada métrica espera a SU consulta: el resumen de hoy no se confirma con
    // la cola abierta (ni viceversa), y un error de una consulta no presenta
    // ceros de la otra como métricas reales.
    const todayReady = orderQueries.today.loaded && orderQueries.today.state !== 'error';
    const openReady = orderQueries.open.loaded && orderQueries.open.state !== 'error';
    $('#stat-today').textContent = todayReady ? todays.length : '—';
    $('#stat-revenue').textContent = todayReady ? revenueTotals(todays) : '—';
    $('#stat-pending').textContent = openReady ? pending : '—';
    $('#stat-ready').textContent = openReady ? open.filter(o => o.status === 'ready').length : '—';
    const pill = $('#side-pending'); if (pill) { pill.hidden = !openReady || pending === 0; if (openReady) pill.textContent = pending; }
}

const STATUS_META = {
    pending_payment: { get label() { return AT("Pago pendiente", "Payment pending", "Pagamento pendente"); }, cls: 'st-pending' },
    pending_review:  { get label() { return AT("Pendiente", "Pending", "Pendente"); },      cls: 'st-pending_review' },
    preparing:       { get label() { return AT("Preparando", "Preparing", "Preparando"); },     cls: 'st-preparing' },
    ready:           { get label() { return AT("Listo", "Ready", "Pronto"); },          cls: 'st-ready' },
    completed:       { get label() { return AT("Entregado", "Delivered", "Entregue"); },      cls: 'st-completed' },
    cancelled:       { get label() { return AT("Cancelado", "Cancelled", "Cancelado"); },      cls: 'st-cancelled' }
};
const statusMeta = s => Object.prototype.hasOwnProperty.call(STATUS_META,s) ? STATUS_META[s] : { label:String(s||'—'),cls:'st-pending_review' };

const orderSearch = { text: '', payment: '', source: '', from: '', to: '' };
function orderSearchBounds() {
    const tz = storeTz();
    const from = orderSearch.from ? window.PizzaGoCore.tzDateFromInput(tz, orderSearch.from) : NaN;
    const toDayStart = orderSearch.to ? window.PizzaGoCore.tzDateFromInput(tz, orderSearch.to) : NaN;
    // Límite superior = inicio del día siguiente en la zona de la tienda
    // (un día de negocio puede durar 23 o 25 horas por DST).
    const to = Number.isFinite(toDayStart) ? window.PizzaGoCore.tzNextDayStart(tz, toDayStart) : NaN;
    return { from, to };
}
function orderMatchesFilter(o) {
    if (orderBranchFilter && o.branchId !== orderBranchFilter) return false;
    if (currentFilter === 'pending') { if (!['pending_review', 'pending_payment'].includes(o.status)) return false; }
    else if (currentFilter !== 'all' && o.status !== currentFilter) return false;
    if (orderSearch.payment && String(o.paymentStatus || '') !== orderSearch.payment) return false;
    if (orderSearch.source) {
        const source = o.source === 'chat' ? 'ai-chat' : (o.source || '');
        if (orderSearch.source === 'web' ? source !== '' : source !== orderSearch.source) return false;
    }
    const { from, to } = orderSearchBounds();
    const at = whenMs(o.timestamp);
    if (Number.isFinite(from) && at < from) return false;
    if (Number.isFinite(to) && at >= to) return false;
    if (orderSearch.text) {
        const q = orderSearch.text.toLowerCase();
        const haystack = [o.orderId, o.id, o.customerInfo?.name, o.customerInfo?.phone].map(v => String(v || '').toLowerCase());
        if (!haystack.some(value => value.includes(q))) return false;
    }
    return true;
}
/* Búsqueda explícita en historial: consulta por rango de fecha (índice
   tenantId+timestamp) y luego filtra localmente; distingue de los datos ya
   cargados y nunca pretende ser búsqueda de texto completo. */
async function searchOrderHistory() {
    const button = $('#orders-search-history');
    if (button?.disabled) return;
    const fromInput = $('#orders-from')?.value, toInput = $('#orders-to')?.value;
    const tz = storeTz();
    const toDayStart = Number.isFinite(window.PizzaGoCore.tzDateFromInput(tz, toInput || '')) ? window.PizzaGoCore.tzDateFromInput(tz, toInput) : window.PizzaGoCore.tzNextDayStart(tz, window.PizzaGoCore.tzDayStart(tz));
    const to = new Date(toDayStart);
    const fromMs = window.PizzaGoCore.tzDateFromInput(tz, fromInput || '');
    const from = Number.isFinite(fromMs) ? new Date(fromMs) : new Date(to.getTime() - 30 * 86400000);
    if (to <= from || (to - from) / 86400000 > 366) { toast(AT('Rango de búsqueda: hasta 366 días.', 'Search range: up to 366 days.', 'Intervalo de busca: até 366 dias.'), true); return; }
    if (button) { button.disabled = true; setAdminCopy(button, () => AT('Consultando…', 'Querying…', 'Consultando…')); }
    const tenant = scope;
    try {
        const rows = await fetchOrdersRange(tenant, from, to, { limit: 5000 });
        if (scope !== tenant) return;
        historyOrders = [...new Map([...historyOrders, ...rows].map(o => [o.id, o])).values()].sort((a, b) => whenMs(b.timestamp) - whenMs(a.timestamp));
        orders = [...new Map([...historyOrders, ...currentOpenOrders, ...todayOrders].map(o => [o.id, o])).values()].sort((a, b) => whenMs(b.timestamp) - whenMs(a.timestamp));
        renderOrders(); renderRecent();
        const matched = rows.filter(orderMatchesFilter).length;
        toast(rows.length + AT(' pedidos consultados en el rango · ' + matched + ' coinciden con los filtros actuales.', ' orders queried in range · ' + matched + ' match the current filters.', ' pedidos consultados no período · ' + matched + ' correspondem aos filtros atuais.'));
    } catch (error) { toast(error.message, true); }
    finally { if (button) { button.disabled = false; setAdminCopy(button, () => AT('Buscar en historial', 'Search history', 'Buscar no histórico')); } }
}

function sourceBadge(o) {
    // 'chat' es el valor histórico de las conversiones anteriores a la
    // preservación del canal de origen; se sigue renderizando como IA.
    if (o.source === 'ai-chat' || o.source === 'chat') return AT("<span class=\"status-badge st-ai\" title=\"Pedido tomado por el agente IA\"><i class=\"fa-solid fa-wand-magic-sparkles\"></i> IA</span> ", "<span class=\"status-badge st-ai\" title=\"Order taken by the AI assistant\"><i class=\"fa-solid fa-wand-magic-sparkles\"></i> IA</span> ", "<span class=\"status-badge st-ai\" title=\"Pedido recebido pelo assistente de IA\"><i class=\"fa-solid fa-wand-magic-sparkles\"></i> IA</span> ");
    if (o.source === 'telegram') return AT("<span class=\"status-badge st-tg\" title=\"Pedido desde Telegram\"><i class=\"fa-brands fa-telegram\"></i> Telegram</span> ", "<span class=\"status-badge st-tg\" title=\"Order from Telegram\"><i class=\"fa-brands fa-telegram\"></i> Telegram</span> ", "<span class=\"status-badge st-tg\" title=\"Pedido do Telegram\"><i class=\"fa-brands fa-telegram\"></i> Telegram</span> ");
    return '';
}

function sourceLabel(value) {
    if (value === 'telegram') return 'Telegram';
    if (value === 'ai-chat' || value === 'chat') return AT('Agente IA', 'AI agent', 'Agente IA');
    return String(value || '—');
}

function renderOrders() {
    const grid = $('#orders-grid');
    if (!grid) return;
    const list = orders.filter(orderMatchesFilter);
    const note = $('#orders-search-note');
    if (note) setAdminCopy(note, () => orders.length
        ? AT('Filtrando ' + list.length + ' de ' + orders.length + ' pedidos cargados. Usa "Buscar en historial" para consultar fechas más antiguas.', 'Filtering ' + list.length + ' of ' + orders.length + ' loaded orders. Use "Search history" for older dates.', 'Filtrando ' + list.length + ' de ' + orders.length + ' pedidos carregados. Use "Buscar no histórico" para datas mais antigas.')
        : '');
    if (!list.length) {
        grid.innerHTML = `${AT("<div class=\"empty-row\" style=\"grid-column:1/-1\">No hay pedidos en esta vista.</div>", "<div class=\"empty-row\" style=\"grid-column:1/-1\">No orders in this view.</div>", "<div class=\"empty-row\" style=\"grid-column:1/-1\">Nenhum pedido nesta visualização.</div>")}`;
        return;
    }
    grid.innerHTML = list.map((o, i) => {
        const m = statusMeta(o.status);
        const date = whenMs(o.timestamp) ? new Date(whenMs(o.timestamp)) : null;
        const itemsCount = asList(o.items).reduce((sum, it) => sum + itemQuantity(it), 0);
        return `
        <div class="order-card" style="animation-delay:${Math.min(i * 40, 400)}ms" data-oid="${esc(o.id)}">
            <div class="oc-top"><b>#${esc(String(o.orderId || o.id).substring(4, 12))}</b>
                <span class="status-badge ${m.cls}">${esc(m.label)}</span></div>
            <div class="oc-customer">${sourceBadge(o)}<i class="fa-regular fa-user"></i> ${esc(o.customerInfo?.name || AT("Cliente", "Customer", "Cliente"))}
                ${o.customerInfo?.phone ? ' · ' + esc(o.customerInfo.phone) : ''}</div>
            <div class="oc-items">${o.branchName ? '<i class="fa-solid fa-location-dot"></i> ' + esc(o.branchName) + ' · ' : ''}${itemsCount}${AT(" artículo(s) · ", " item(s) · ", " item(ns) · ")}${esc(paymentMethodLabel(o.paymentMethod))}
                ${date ? ' · ' + date.toLocaleDateString(adminLocale()) + ' ' + date.toLocaleTimeString(adminLocale(), { hour: '2-digit', minute: '2-digit' }) : ''}</div>
            <div class="oc-foot">
                <span class="oc-total">${esc(moneyAdmin(orderTotal(o),validCurrency(o.currency)))}</span>
                <button class="btn btn-secondary btn-sm" data-open="${esc(o.id)}${AT("\">Ver detalles</button>\n            </div>\n        </div>", "\">View details</button>\n            </div>\n        </div>", "\">Ver detalhes</button>\n            </div>\n        </div>")}`;
    }).join('');
    // El control semántico es el botón "Ver detalles" (teclado incluido);
    // la tarjeta no anida un segundo interactivo (axe nested-interactive).
    grid.querySelectorAll('[data-open]').forEach(b => {
        const order = list.find(x => x.id === b.dataset.open);
        if (order) b.setAttribute('aria-label', AT('Ver pedido #{id} · {status} · {customer}', 'View order #{id} · {status} · {customer}', 'Ver pedido #{id} · {status} · {customer}', { id: String(order.orderId || order.id).substring(4, 12), status: statusMeta(order.status).label, customer: order.customerInfo?.name || AT('Cliente', 'Customer', 'Cliente') }));
        b.addEventListener('click', () => openOrderModal(b.dataset.open));
    });
}

/* Vista de cocina: columnas pendiente/preparando/listo desde la cola abierta
   en vivo, con tiempo transcurrido y acciones con la MISMA política de
   transiciones. No promete avisos push: se actualiza con el panel abierto. */
function kitchenAdvance(o) {
    const next = { pending_payment: 'preparing', pending_review: 'preparing', preparing: 'ready', ready: 'completed' }[o.status];
    if (!next || window.PizzaGoCore.orderTransitionProblem(o.status, next)) return null;
    return next;
}
async function kitchenAdvanceOrder(o) {
    const next = kitchenAdvance(o);
    if (!next || o._kitchenBusy) return;
    o._kitchenBusy = true;
    renderKitchenView();
    try {
        await adminApi('/api/checkout', { action: 'order-status', orderId: o.id, status: next, from: o.status });
        toast('#' + String(o.orderId || o.id).substring(4, 12) + ' → ' + statusMeta(next).label);
    } catch (error) {
        toast(error.message, true, { label: AT('Recargar', 'Reload', 'Recarregar'), run: () => openOrderModal(o.id) });
    } finally { o._kitchenBusy = false; renderKitchenView(); }
}
function renderKitchenView() {
    const wrap = $('#kitchen-board');
    if (!wrap || $('#view-kitchen')?.hidden === true) return;
    const open = currentOpenOrders.filter(o => !orderBranchFilter || o.branchId === orderBranchFilter);
    const columns = [
        ['pending', ['pending_payment', 'pending_review'], 'fa-clock', AT('Pendientes', 'Pending', 'Pendentes')],
        ['preparing', ['preparing'], 'fa-fire-burner', AT('Preparando', 'Preparing', 'Preparando')],
        ['ready', ['ready'], 'fa-bell-concierge', AT('Listos', 'Ready', 'Prontos')]
    ];
    wrap.replaceChildren();
    let any = false;
    for (const [id, statuses, iconClass, label] of columns) {
        const column = document.createElement('section');
        column.className = 'kitchen-column';
        const head = document.createElement('h4');
        const icon = document.createElement('i');
        icon.className = 'fa-solid ' + iconClass;
        const labelSpan = document.createElement('span');
        setAdminCopy(labelSpan, () => label);
        const list = open.filter(o => statuses.includes(o.status));
        const count = document.createElement('span');
        count.className = 'kitchen-count';
        count.textContent = list.length;
        head.append(icon, labelSpan, count);
        column.append(head);
        for (const o of list) {
            any = true;
            const card = document.createElement('div');
            card.className = 'kitchen-card';
            const elapsedMs = Date.now() - whenMs(o.timestamp);
            const elapsed = Number.isFinite(elapsedMs) && elapsedMs >= 0
                ? (elapsedMs >= 3600000 ? Math.floor(elapsedMs / 3600000) + 'h ' + Math.floor(elapsedMs % 3600000 / 60000) + 'm' : Math.max(0, Math.floor(elapsedMs / 60000)) + ' min')
                : '—';
            const body = document.createElement('div');
            body.className = 'kitchen-card-body';
            const title = document.createElement('b');
            title.textContent = '#' + String(o.orderId || o.id).substring(4, 12) + ' · ' + (o.customerInfo?.name || AT('Cliente', 'Customer', 'Cliente'));
            const detail = document.createElement('small');
            detail.textContent = asList(o.items).map(it => itemQuantity(it) + '× ' + (it.name || '')).join(', ').slice(0, 140) || '—';
            const meta = document.createElement('small');
            meta.className = 'muted';
            meta.textContent = elapsed + AT(' · ', ' · ', ' · ') + paymentMethodLabel(o.paymentMethod) + (o.mode === 'delivery' ? AT(' · entrega', ' · delivery', ' · entrega') : AT(' · recogida', ' · pickup', ' · retirada'));
            body.append(title, detail, meta);
            card.append(body);
            const openBtn = document.createElement('button');
            openBtn.type = 'button'; openBtn.className = 'icon-btn'; openBtn.title = AT('Ver pedido', 'View order', 'Ver pedido');
            openBtn.innerHTML = '<i class="fa-regular fa-comments"></i>';
            openBtn.addEventListener('click', () => openOrderModal(o.id));
            card.append(openBtn);
            const next = kitchenAdvance(o);
            if (next) {
                const advance = document.createElement('button');
                advance.type = 'button'; advance.className = 'btn btn-primary btn-sm';
                advance.disabled = o._kitchenBusy === true;
                setAdminCopy(advance, () => AT('Pasar a ', 'Move to ', 'Passar para ') + statusMeta(next).label);
                advance.addEventListener('click', () => kitchenAdvanceOrder(o));
                card.append(advance);
            }
            column.append(card);
        }
        wrap.append(column);
    }
    const note = $('#kitchen-note');
    if (note) setAdminCopy(note, () => !any
        ? AT('Sin pedidos abiertos ahora. La vista se actualiza mientras el panel esté abierto (sin avisos push).', 'No open orders right now. The view updates while the dashboard is open (no push notifications).', 'Sem pedidos abertos agora. A visão atualiza enquanto o painel está aberto (sem avisos push).')
        : AT('Vista en vivo de la cola abierta · actualiza mientras el panel esté abierto.', 'Live view of the open queue · updates while the dashboard is open.', 'Visão ao vivo da fila aberta · atualiza enquanto o painel está aberto.'));
}

function renderRecent() {
    const wrap = $('#dash-recent');
    if (!wrap) return;
    const list = orders.slice(0, 6);
    if (!list.length) {
        const empty = document.createElement('div'); empty.className = 'empty-row';
        const message = document.createElement('p');
        message.textContent = AT('Aún no hay pedidos. ¡Comparte la tienda!', 'No orders yet. Share your store!', 'Ainda não há pedidos. Compartilhe sua loja!');
        const action = document.createElement('a'); action.className = 'btn btn-secondary';
        const destination = new URL(storeUrl(me?.role === 'owner' ? me.uid : scope));
        if (me?.role !== 'owner' && scope === 'demo') destination.searchParams.delete('store');
        destination.searchParams.set('lang', window.PizzaGoAdminI18n?.locale() || 'es');
        action.href = destination.href;
        action.target = '_blank'; action.rel = 'noopener';
        action.textContent = AT('Abrir tienda', 'Open store', 'Abrir loja');
        action.addEventListener('click', () => markStorePreviewed());
        empty.append(message, action); wrap.replaceChildren(empty); return;
    }
    wrap.innerHTML = list.map(o => {
        const m = statusMeta(o.status);
        const date = whenMs(o.timestamp) ? new Date(whenMs(o.timestamp)) : null;
        return `<div class="recent-row">
            <b>#${esc(String(o.orderId || o.id).substring(4, 12))}</b>
            <span class="rr-name">${esc(o.customerInfo?.name || AT("Cliente", "Customer", "Cliente"))} · ${asList(o.items).length}${AT(" artículo(s)</span>\n            <span class=\"status-badge ", " item(s)</span>\n            <span class=\"status-badge ", " item(ns)</span>\n            <span class=\"status-badge ")}${m.cls}">${esc(m.label)}</span>
            <span class="rr-total">${esc(moneyAdmin(orderTotal(o),validCurrency(o.currency)))}</span>
            ${date ? `<small class="muted">${date.toLocaleTimeString(adminLocale(), { hour: '2-digit', minute: '2-digit' })}</small>` : ''}
        </div>`;
    }).join('');
}

/* Estado del modal de pedido: expectativa de concurrencia (expectedStatus),
   envío en curso y borrador del operador. Otro operador puede cambiar el
   pedido mientras el modal está abierto: los conflictos son explícitos y el
   borrador nunca se descarta en silencio. */
const orderModalState = { orderId: null, expectedStatus: null, submitting: false, dirty: false };

function allowedStatusOptions(o) {
    return window.PizzaGoCore.allowedOrderTransitions(o.status)
        .filter(k => Object.prototype.hasOwnProperty.call(STATUS_META, k))
        .map(k => [k, STATUS_META[k]]);
}

/* Refresca el modal abierto cuando su pedido cambia por fuera; si el
   operador tiene una selección sin guardar, avisa sin pisarla. */
function syncOpenOrderModal() {
    const modal = $('#order-modal');
    if (!modal?.dataset?.orderId) return;
    if (typeof modal.classList?.contains === 'function' && !modal.classList.contains('active')) return;
    const current = orders.find(x => x.id === modal.dataset.orderId);
    if (!current || current.status === orderModalState.expectedStatus) return;
    if (orderModalState.dirty && $('#om-status') && $('#om-status').value !== current.status) {
        const note = $('#om-status-note');
        if (note) {
            note.hidden = false;
            setAdminCopy(note, () => AT("Otro operador movió este pedido a: ", "Another operator moved this order to: ", "Outro operador moveu este pedido para: ") + statusMeta(current.status).label + AT(". Revisa antes de guardar.", ". Review before saving.", ". Revise antes de salvar."));
        }
        return;
    }
    openOrderModal(modal.dataset.orderId);
}

function openOrderModal(oid) {
    const o = orders.find(x => x.id === oid);
    if (!o) return;
    $('#order-modal').dataset.orderId = oid;
    orderModalState.orderId = oid;
    orderModalState.expectedStatus = o.status;
    orderModalState.submitting = false;
    orderModalState.dirty = false;
    setAdminCopy($('#om-title'), () => AT("Pedido #", "Order #", "Pedido #") + String(o.orderId || o.id).substring(4, 12));

    const date = whenMs(o.timestamp) ? new Date(whenMs(o.timestamp)) : null;
    const orderFee = minorAmount(o.deliveryFeeMinor) ?? storedAmount(o.deliveryFee);
    const orderDiscount = minorAmount(o.discountMinor) ?? storedAmount(o.discount);
    const items = asList(o.items).map(it => `
        <div class="om-item">
            <div><b>${itemQuantity(it)}× ${esc(it.name)}</b><small>${esc(it.size || '')}${itemOptions(it) ? ' · ' + esc(itemOptions(it)) : ''}${it.notes ? ' · ' + esc(it.notes) : ''}</small></div>
            <b>${esc(moneyAdmin(itemTotal(it),validCurrency(o.currency)))}</b>
        </div>`).join('') || AT("<p class=\"muted\">Sin artículos.</p>", "<p class=\"muted\">No items.</p>", "<p class=\"muted\">Sem itens.</p>");

    // Política compartida de transiciones (core.js): solo se ofrecen los
    // estados a los que este pedido puede pasar realmente.
    const allowed = allowedStatusOptions(o);
    const updateSection = allowed.length ? `
        <div class="om-sec">
            <h4>${esc(AT("Actualizar estado", "Update status", "Atualizar status"))}</h4>
            <select class="status-select" id="om-status" aria-label="${esc(AT("Nuevo estado del pedido", "New order status", "Novo status do pedido"))}">
                ${allowed.map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
            </select>
            <p class="muted" id="om-status-note" role="status" hidden style="margin:6px 0 0;font-size:.78rem"></p>
        </div>` : `
        <div class="om-sec">
            <h4>${esc(AT("Actualizar estado", "Update status", "Atualizar status"))}</h4>
            <p class="muted">${esc(AT("Este pedido está cancelado y ya no puede cambiar de estado.", "This order is cancelled and can no longer change status.", "Este pedido está cancelado e não pode mais mudar de status."))}</p>
        </div>`;
    const auditSection = `
        <div class="om-sec">
            <h4>${esc(AT("Bitácora de cambios", "Change trail", "Histórico de mudanças"))}</h4>
            <div id="om-audit" class="muted" style="font-size:.78rem"><p class="muted" style="margin:0">${esc(AT("Cargando bitácora…", "Loading trail…", "Carregando histórico…"))}</p></div>
        </div>`;

    $('#om-body').innerHTML = `${AT("\n        <div class=\"om-sec\">\n            <h4>Estado · Pago</h4>\n            <p class=\"om-meta\"><b>Método:</b> ", "\n        <div class=\"om-sec\">\n            <h4>Status · Payment</h4>\n            <p class=\"om-meta\"><b>Method:</b> ", "\n        <div class=\"om-sec\">\n            <h4>Status · Pagamento</h4>\n            <p class=\"om-meta\"><b>Método:</b> ")}${esc(paymentMethodLabel(o.paymentMethod))}${AT(" ·\n                <b>Estado de pago:</b> ", " ·\n                <b>Payment status:</b> ", " ·\n                <b>Status do pagamento:</b> ")}${esc(paymentStatusLabel(o.paymentStatus))}<br>
                ${o.paypalOrderId ? `${AT("<b>Transacción:</b> ", "<b>Transaction:</b> ", "<b>Transação:</b> ")}${esc(o.paypalOrderId)}<br>` : ''}
                ${o.source ? `${AT("<b>Origen:</b> ", "<b>Source:</b> ", "<b>Origem:</b> ")}${esc(sourceLabel(o.source))}<br>` : ''}${AT("\n                <b>Recibido:</b> ", "\n                <b>Received:</b> ", "\n                <b>Recebido:</b> ")}${date ? date.toLocaleString(adminLocale()) : '—'}${AT("</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Sucursal de recogida</h4>\n            <p class=\"om-meta\"><b>", "</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Pickup branch</h4>\n            <p class=\"om-meta\"><b>", "</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Unidade de retirada</h4>\n            <p class=\"om-meta\"><b>")}${esc(o.branchName || '—')}</b>${o.branchAddress ? '<br>' + esc(o.branchAddress) : ''}${o.mode === 'delivery' ? AT("<br><i class=\"fa-solid fa-motorcycle\"></i> <b>Entrega:</b> ", "<br><i class=\"fa-solid fa-motorcycle\"></i> <b>Delivery:</b> ", "<br><i class=\"fa-solid fa-motorcycle\"></i> <b>Entrega:</b> ") + esc(o.deliveryAddress || '—') : ''}${AT("</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Cliente</h4>\n            <p class=\"om-meta\"><b>", "</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Customer</h4>\n            <p class=\"om-meta\"><b>", "</p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Cliente</h4>\n            <p class=\"om-meta\"><b>")}${esc(o.customerInfo?.name || '—')}</b><br>
                ${esc(o.customerInfo?.email || '')}<br>
                ${esc(o.customerInfo?.phone || AT("sin teléfono", "no phone", "sem telefone"))}<br>
                <small class="muted">${esc(o.userId || '')}${AT("</small></p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Artículos</h4>\n            ", "</small></p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Items</h4>\n            ", "</small></p>\n        </div>\n        <div class=\"om-sec\">\n            <h4>Itens</h4>\n            ")}${items}
            ${o.mode === 'delivery' ? AT("<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-motorcycle\"></i> Envío</span><b>", "<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-motorcycle\"></i> Delivery</span><b>", "<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-motorcycle\"></i> Entrega</span><b>") + esc(moneyAdmin(orderFee ?? 0, validCurrency(o.currency))) + "</b></div>" : ''}
            ${o.couponCode ? AT("<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-tag\"></i> Cupón ", "<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-tag\"></i> Coupon ", "<div class=\"om-meta\" style=\"display:flex;justify-content:space-between\"><span><i class=\"fa-solid fa-tag\"></i> Cupom ") + esc(String(o.couponCode)) + (o.couponLabel ? ' · ' + esc(String(o.couponLabel)) : '') + AT("</span><b>−", "</span><b>−", "</span><b>−") + esc(moneyAdmin(orderDiscount ?? 0, validCurrency(o.currency))) + "</b></div>" : ''}
            <div class="om-total"><span>Total</span><span>${esc(moneyAdmin(orderTotal(o),validCurrency(o.currency)))}${AT("</span></div>\n        </div>\n        ", "</span></div>\n        </div>\n        ", "</span></div>\n        </div>\n        ")}${updateSection}${auditSection}`;

    const waBtn = o.customerInfo?.phone
        ? `<button class="btn btn-secondary" onclick="window.open('https://wa.me/${esc(o.customerInfo.phone.replace(/\D/g, ''))}','_blank')"><i class="fa-brands fa-whatsapp" style="color:#22C55E"></i> WhatsApp</button>`
        : '';
    $('#om-foot').innerHTML = `
        ${waBtn}
        ${!paidOrder(o) && /cash|efectivo|link|paypal\.me/i.test(String(o.paymentMethod)) ? AT("<button class=\"btn btn-secondary\" id=\"om-paid\">Confirmar pago recibido</button>", "<button class=\"btn btn-secondary\" id=\"om-paid\">Confirm payment received</button>", "<button class=\"btn btn-secondary\" id=\"om-paid\">Confirmar pagamento recebido</button>") : ''}${AT("\n        <button class=\"btn btn-secondary\" id=\"om-print\"><i class=\"fa-solid fa-print\"></i> Comanda</button>\n        <button class=\"btn btn-secondary\" id=\"om-cancel\">", "\n        <button class=\"btn btn-secondary\" id=\"om-print\"><i class=\"fa-solid fa-print\"></i> Kitchen ticket</button>\n        <button class=\"btn btn-secondary\" id=\"om-cancel\">", "\n        <button class=\"btn btn-secondary\" id=\"om-print\"><i class=\"fa-solid fa-print\"></i> Comanda</button>\n        <button class=\"btn btn-secondary\" id=\"om-cancel\">").concat(esc(AT("Cerrar", "Close", "Fechar"))).concat("</button>\n        <button class=\"btn btn-primary\" id=\"om-save-status\"").concat(allowed.length ? "" : " disabled").concat("><i class=\"fa-solid fa-check\"></i> ").concat(esc(AT("Guardar estado", "Save status", "Salvar status"))).concat("</button>")}`;

    $('#om-print').addEventListener('click', () => printTicket(o));
    $('#om-paid')?.addEventListener('click',async e=>{if(!(await confirmDialog({title:AT("Confirmar pago", "Confirm payment", "Confirmar pagamento"),body:AT("¿Confirmas que recibiste este pago? El pedido quedará marcado como pagado.", "Do you confirm you received this payment? The order will be marked as paid.", "Você confirma que recebeu este pagamento? O pedido ficará marcado como pago."),confirmLabel:AT("Sí, confirmar", "Yes, confirm", "Sim, confirmar")})))return;e.currentTarget.disabled=true;try{await adminApi('/api/checkout',{action:'manual-payment',orderId:o.id});toast(AT("Pago confirmado", "Payment confirmed", "Pagamento confirmado"));closeModal();}catch(error){toast(error.message,true);e.currentTarget.disabled=false;}});

    $('#om-cancel').addEventListener('click', closeModal);
    const statusSelect = $('#om-status');
    const statusNote = $('#om-status-note');
    statusSelect?.addEventListener('change', () => {
        orderModalState.dirty = true;
        if (statusNote) {
            if (statusSelect.value === 'cancelled' && paidOrder(o)) {
                statusNote.hidden = false;
                setAdminCopy(statusNote, () => AT("Cancelar cierra la preparación, no el dinero: el pago sigue cobrado y el reembolso se gestiona con el proveedor.", "Cancelling closes fulfillment, not the money: the payment stays collected and refunds are handled with the provider.", "Cancelar encerra o preparo, não o dinheiro: o pagamento segue recebido e o reembolso é tratado com o provedor."));
            } else statusNote.hidden = true;
        }
    });
    $('#om-save-status')?.addEventListener('click', async () => {
        if (orderModalState.submitting || !statusSelect?.value) return;
        const status = statusSelect.value;
        const problem = window.PizzaGoCore.orderTransitionProblem(o.status, status);
        if (problem) {
            toast(paymentMessage(problem), true);
            openOrderModal(oid);
            return;
        }
        orderModalState.submitting = true;
        const button = $('#om-save-status');
        if (button) button.disabled = true;
        try {
            // Mutación autoritativa autenticada: valida la transición en el
            // servidor, escribe con commit condicional y guarda auditoría.
            await adminApi('/api/checkout', { action: 'order-status', orderId: oid, status, from: orderModalState.expectedStatus });
            toast(AT("Estado actualizado a: ", "Status updated to: ", "Status atualizado para: ") + statusMeta(status).label);
            orderModalState.dirty = false;
            closeModal();
        } catch (error) {
            const reload = { label: AT('Recargar pedido', 'Reload order', 'Recarregar pedido'), run: () => openOrderModal(oid) };
            if (error.code === 'order_changed_remotely') toast(AT("Otro operador cambió este pedido. Tu selección se conservó; recárgalo para revisar el estado nuevo.", "Another operator changed this order. Your selection was kept; reload to review the new status.", "Outro operador alterou este pedido. Sua seleção foi mantida; recarregue para revisar o novo status."), true, reload);
            else if (error.code === 'invalid_transition' || error.code === 'invalid_status') toast(AT("Ese cambio de estado ya no es válido desde el estado actual del pedido.", "That status change is no longer valid from the order's current status.", "Essa mudança de status não é mais válida a partir do status atual do pedido."), true, reload);
            else toast(error.message, true);
        } finally {
            orderModalState.submitting = false;
            const saveButton = $('#om-save-status');
            if (saveButton && saveButton.isConnected) saveButton.disabled = !allowedStatusOptions(orders.find(x => x.id === oid) || o).length;
        }
    });

    openAdminModal($('#order-modal'));
    loadOrderAudit(oid);
}

/* Bitácora del pedido: orderAudit es una colección privada (solo svc),
   así que la lectura pasa por el endpoint autenticado. La nota de error
   vive en su propio contenedor y sobrevive a la carga de eventos. */
async function loadOrderAudit(oid) {
    const wrap = $('#om-audit');
    if (!wrap || $('#order-modal')?.dataset.orderId !== oid) return;
    try {
        const { events } = await adminApi('/api/checkout', { action: 'order-audit', orderId: oid });
        if (!wrap.isConnected || $('#order-modal')?.dataset.orderId !== oid) return;
        if (!Array.isArray(events) || !events.length) {
            setAdminCopy(wrap, () => AT("Sin cambios registrados todavía.", "No changes recorded yet.", "Sem mudanças registradas ainda."));
            return;
        }
        wrap.classList.remove('muted');
        wrap.innerHTML = events.map(ev => {
            const ms = whenMs(ev.at);
            const when = ms ? new Date(ms).toLocaleString(adminLocale(), { timeZone: storeTz() }) : '—';
            return `<div class="om-audit-row"><small>${esc(when)}</small><span>${esc(String(ev.actorEmail || ev.actor || '—'))}</span><b>${esc(statusMeta(ev.from).label)} → ${esc(statusMeta(ev.to).label)}</b></div>`;
        }).join('');
    } catch {
        if (!wrap.isConnected || $('#order-modal')?.dataset.orderId !== oid) return;
        wrap.innerHTML = `<p class="muted" style="margin:0">${esc(AT("No pudimos cargar la bitácora de este pedido.", "We could not load this order's trail.", "Não foi possível carregar o histórico deste pedido."))} <button type="button" class="btn btn-secondary" id="om-audit-retry" style="font-size:.75rem;padding:2px 10px">${esc(AT("Reintentar", "Retry", "Tentar novamente"))}</button></p>`;
        $('#om-audit-retry')?.addEventListener('click', () => {
            if (!wrap.isConnected || $('#order-modal')?.dataset.orderId !== oid) return;
            wrap.innerHTML = `<p class="muted" style="margin:0">${esc(AT("Cargando bitácora…", "Loading trail…", "Carregando histórico…"))}</p>`;
            loadOrderAudit(oid);
        });
    }
}

/* ============================================================
   Menú (CRUD en el scope activo)
   ============================================================ */
let menuListState = 'loading';   // loading | ready | error

function startMenuListener() {
    if (!db) return;
    if (menuUnsub) { menuUnsub(); menuUnsub = null; }
    menuListState = 'loading';
    renderMenuTable();
    const catSel = $('#menu-cat-filter'), pmCat = $('#pm-cat');
    if (catSel) catSel.innerHTML = AT("<option value=\"\">Todas las categorías</option>", "<option value=\"\">All categories</option>", "<option value=\"\">Todas as categorias</option>") +
        MENU_CATEGORIES.map(c => `<option value="${c.id}">${esc(adminCatalogName(c))}</option>`).join('');
    if (pmCat) pmCat.innerHTML = MENU_CATEGORIES.map(c => `<option value="${c.id}">${esc(adminCatalogName(c))}</option>`).join('');

    menuUnsub = menuCol().onSnapshot(snap => {
        menuProducts = snap.docs.map(d => ({ ...d.data(), _doc: d.id }))
            .sort((a, b) => (a.cat || '').localeCompare(b.cat || '') || (a.name || '').localeCompare(b.name || ''));
        menuListState = 'ready';
        // El catálogo cambió: la confirmación de "producto vendible" de la
        // activación ya no es vigente y se re-verifica (acotado).
        if (activationMenuCache.has(scope)) activationMenuCache.delete(scope);
        renderMenuTable();
    }, err => {
        console.warn(AT("Menú:", "Menu:", "Cardápio:"), err.code);
        menuListState = 'error';
        renderMenuTable();
        toast(AT("No se pudo cargar tu menú. Inténtalo de nuevo; si continúa, contacta a soporte.", "Your menu could not be loaded. Try again; if it persists, contact support.", "Não foi possível carregar seu menu. Tente novamente; se persistir, fale com o suporte."), true);
    });
}

function renderMenuError(wrap) {
    wrap.replaceChildren();
    const box = document.createElement('div'); box.className = 'empty-row';
    const message = document.createElement('p');
    message.textContent = AT('No se pudo cargar tu menú. Lo que ves no es tu lista real.', 'Your menu could not be loaded. This is not your real list.', 'Não foi possível carregar seu menu. Esta não é sua lista real.');
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'btn btn-secondary';
    setAdminCopy(retry, () => AT('Reintentar', 'Retry', 'Tentar novamente'));
    retry.addEventListener('click', () => startMenuListener());
    box.append(message, retry); wrap.replaceChildren(box);
}

/* Insignias del catálogo: se muestran localizadas; el valor guardado se
   conserva intacto (solo presentación). */
function badgeLabel(value) {
    const labels = {
        popular: AT('Popular', 'Popular', 'Popular'), nuevo: AT('Nuevo', 'New', 'Novo'),
        oferta: AT('Oferta', 'Offer', 'Oferta'), picante: AT('Picante', 'Spicy', 'Apimentado'),
        veggie: AT('Veggie', 'Vegetarian', 'Vegetariano')
    };
    return Object.hasOwn(labels, value) ? labels[value] : String(value || '');
}

/* Predicado compartido de búsqueda del menú: cubre las tres traducciones del
   nombre (la lista y la operación masiva filtran exactamente lo mismo). */
function menuRowMatchesFilters(product, query, category) {
    if (category && product.cat !== category) return false;
    if (!query) return true;
    const q = String(query).toLowerCase();
    return [product.name, product.nameEn, product.namePt]
        .some(value => String(value || '').toLowerCase().includes(q));
}

function renderMenuTable() {
    const table = $('#menu-table');
    if (!table) return;
    if (menuListState === 'error') { renderMenuError(table); return; }
    if (menuListState === 'loading') {
        table.innerHTML = `${AT("<div class=\"empty-row\">Cargando menú…</div>", "<div class=\"empty-row\">Loading menu…</div>", "<div class=\"empty-row\">Carregando menu…</div>")}`;
        return;
    }
    const q = ($('#menu-search')?.value || '').trim();
    const cat = $('#menu-cat-filter')?.value || '';
    const list = menuProducts.filter(p => menuRowMatchesFilters(p, q, cat));

    if (!list.length) {
        table.innerHTML = menuProducts.length
            ? `${AT("<div class=\"empty-row\">Sin resultados para tu búsqueda.</div>", "<div class=\"empty-row\">No results for your search.</div>", "<div class=\"empty-row\">Nenhum resultado para sua busca.</div>")}`
            : `${AT("<div class=\"empty-row\">Tu menú está vacío.<br>\n               Usa <b>“Copiar menú demo”</b> para arrancar con 32 productos listos,<br>\n               pídeselo al <b>Copiloto IA</b>, o crea tu primer producto con <b>“Nuevo producto”</b>.</div>", "<div class=\"empty-row\">Your menu is empty.<br>\n               Use <b>“Copy demo menu”</b> to start with 32 prepared products,<br>\n               ask the <b>AI copilot</b>, or create your first product with <b>“New product”</b>.</div>", "<div class=\"empty-row\">Seu cardápio está vazio.<br>\n               Use <b>“Copiar cardápio de demonstração”</b> para começar com 32 produtos prontos,<br>\n               peça ao <b>Copiloto de IA</b>, ou crie seu primeiro produto com <b>“Novo produto”</b>.</div>")}`;
        return;
    }

    table.innerHTML = list.map((p, i) => {
        const price = asList(p.sizes).length ? `${AT("desde ", "from ", "a partir de ")}${moneyAdmin(Math.min(...p.sizes.map(s => amount(s.price))))}` : moneyAdmin(amount(p.price));
        const catName = adminCatalogName(MENU_CATEGORIES.find(c => c.id === p.cat) || {}) || p.cat || '—';
        return `
        <div class="menu-row ${p.available === false ? 'unavailable' : ''}" style="animation-delay:${Math.min(i * 30, 300)}ms">
            <div class="mr-thumb">${safeImage(p.image) ? `<img src="${esc(safeImage(p.image))}" alt="" onerror="this.remove()">` : pgIcon('pizza')}</div>
            <div class="mr-info"><b>${esc(p.name)}</b><small>${esc(catName)}${p.badge ? ' · ' + esc(badgeLabel(p.badge)) : ''}</small></div>
            <span class="mr-price">${esc(price)}</span>
            <label class="switch-row" style="padding:0" title="${esc(AT('Disponible', 'Available', 'Disponível'))}">
                <input type="checkbox" data-avail="${esc(p._doc)}" aria-label="${esc(AT('Disponible: {name}', 'Available: {name}', 'Disponível: {name}', { name: p.name }))}" ${p.available === false ? '' : 'checked'}><i class="sw"></i>
            </label>
            <div class="mr-actions">
                <button class="icon-btn" data-edit="${esc(p._doc)}${AT("\" title=\"Editar\"><i class=\"fa-solid fa-pen\"></i></button>\n                ", "\" title=\"Edit\"><i class=\"fa-solid fa-pen\"></i></button>\n                ", "\" title=\"Editar\"><i class=\"fa-solid fa-pen\"></i></button>\n                ")}<button class="icon-btn" data-dup="${esc(p._doc)}" title="${esc(AT('Duplicar', 'Duplicate', 'Duplicar'))}"><i class="fa-solid fa-copy"></i></button>
                <button class="icon-btn" data-del="${esc(p._doc)}${AT("\" title=\"Eliminar\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>", "\" title=\"Delete\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>", "\" title=\"Excluir\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>")}`;
    }).join('');

    table.querySelectorAll('[data-avail]').forEach(sw => sw.addEventListener('change', async () => {
        // La escritura se liga al tenant que renderizó la fila; si falla, el
        // control vuelve al valor persistido (nunca queda mostrando un cambio
        // que no ocurrió) y los envíos duplicados se bloquean mientras vuela.
        const tenant = scope, docId = sw.dataset.avail, next = sw.checked;
        sw.disabled = true;
        try {
            await menuCol().doc(docId).update({ available: next });
            toast(next ? AT("Producto disponible", "Product available", "Produto disponível") : AT("Producto oculto en la tienda", "Product hidden from the store", "Produto oculto na loja"));
        } catch (err) {
            if (scope === tenant) sw.checked = !next;
            toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true);
        } finally { sw.disabled = false; }
    }));
    table.querySelectorAll('[data-dup]').forEach(b => b.addEventListener('click', () => {
        const source = menuProducts.find(p => p._doc === b.dataset.dup);
        if (!source) return;
        const { _doc, ...copy } = source;
        openProductModal({ ...copy, name: (copy.name || '').slice(0, 92) + AT(' (copia)', ' (copy)', ' (cópia)') });
    }));
    table.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
        openProductModal(menuProducts.find(p => p._doc === b.dataset.edit));
    }));
    table.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
        const p = menuProducts.find(x => x._doc === b.dataset.del);
        if (!p) return;
        const accepted = await confirmDialog({
            title: AT("Eliminar producto", "Delete product", "Excluir produto"),
            body: `${p.name} — ${AT("se quitará del menú. Podrás restaurarlo desde el aviso unos segundos.", "it will be removed from the menu. You can restore it from the notice for a few seconds.", "será removido do cardápio. É possível restaurá-lo pelo aviso por alguns segundos.")}`,
            confirmLabel: AT("Eliminar", "Delete", "Excluir")
        });
        if (!accepted) return;
        try {
            const { _doc, ...data } = p;
            await menuCol().doc(_doc).delete();
            toast(AT("Producto eliminado.", "Product deleted.", "Produto excluído."), false, {
                label: AT("Deshacer", "Undo", "Desfazer"),
                run: () => { menuCol().doc(_doc).set(data)
                    .then(() => toast(AT("Producto restaurado", "Product restored", "Produto restaurado")))
                    .catch(err => toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true)); }
            });
        } catch (err) { toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true); }
    }));
}

/* ---- editor de producto ---- */
function addSizeRow(name = '', price = '', translations = {}) {
    const row = document.createElement('div');
    row.className = 'size-row';
    row.innerHTML = `${AT("\n        <div class=\"f-group\">\n            <input class=\"sz-name\" aria-label=\"Nombre del tamaño (ES)\" maxlength=\"60\" placeholder=\"Mediana 30cm (ES)\" value=\"", "\n        <div class=\"f-group\">\n            <input class=\"sz-name\" aria-label=\"Size name (ES)\" maxlength=\"60\" placeholder=\"Mediana 30cm (ES)\" value=\"", "\n        <div class=\"f-group\">\n            <input class=\"sz-name\" aria-label=\"Nome do tamanho (ES)\" maxlength=\"60\" placeholder=\"Mediana 30cm (ES)\" value=\"")}${esc(name)}${AT("\">\n            <input class=\"sz-name-en\" aria-label=\"Size name (EN)\" maxlength=\"60\" placeholder=\"Medium 30cm (EN)\" value=\"", "\">\n            <input class=\"sz-name-en\" aria-label=\"Size name (EN)\" maxlength=\"60\" placeholder=\"Medium 30cm (EN)\" value=\"", "\">\n            <input class=\"sz-name-en\" aria-label=\"Nome do tamanho (EN)\" maxlength=\"60\" placeholder=\"Medium 30cm (EN)\" value=\"")}${esc(translations.nameEn || '')}${AT("\">\n            <input class=\"sz-name-pt\" aria-label=\"Nome do tamanho (PT)\" maxlength=\"60\" placeholder=\"Média 30cm (PT)\" value=\"", "\">\n            <input class=\"sz-name-pt\" aria-label=\"Size name (PT)\" maxlength=\"60\" placeholder=\"Média 30cm (PT)\" value=\"", "\">\n            <input class=\"sz-name-pt\" aria-label=\"Nome do tamanho (PT)\" maxlength=\"60\" placeholder=\"Média 30cm (PT)\" value=\"")}${esc(translations.namePt || '')}${AT("\">\n        </div>\n        <input class=\"sz-price\" aria-label=\"Precio del tamaño\" type=\"number\" min=\"0\" step=\"0.01\" placeholder=\"199\" value=\"", "\">\n        </div>\n        <input class=\"sz-price\" aria-label=\"Size price\" type=\"number\" min=\"0\" step=\"0.01\" placeholder=\"199\" value=\"", "\">\n        </div>\n        <input class=\"sz-price\" aria-label=\"Preço do tamanho\" type=\"number\" min=\"0\" step=\"0.01\" placeholder=\"199\" value=\"")}${esc(price)}${AT("\">\n        <button type=\"button\" class=\"btn btn-danger\" title=\"Quitar\">×</button>", "\">\n        <button type=\"button\" class=\"btn btn-danger\" title=\"Remove\">×</button>", "\">\n        <button type=\"button\" class=\"btn btn-danger\" title=\"Remover\">×</button>")}`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    $('#pm-sizes').appendChild(row);
}

/* ---- editor visual de grupos de opciones (radio/check + traducciones) ----
   El contrato lo sigue validando sanitizeProduct; aquí solo se construye la
   misma estructura { name, nameEn, namePt, type, required, choices[...] }.
   Los campos desconocidos de datos existentes se conservan: cada fila guarda
   el objeto original y al serializar se mezclan (los campos conocidos ganan). */
const groupRawSources = new WeakMap();   // fila → objeto original (con campos desconocidos)
const choiceRawSources = new WeakMap();

const GROUP_ARIA = () => ({
    name: AT('Nombre del grupo (ES)', 'Group name (ES)', 'Nome do grupo (ES)'),
    nameEn: AT('Nombre del grupo (EN)', 'Group name (EN)', 'Nome do grupo (EN)'),
    namePt: AT('Nombre del grupo (PT)', 'Group name (PT)', 'Nome do grupo (PT)'),
    type: AT('Tipo de selección', 'Selection type', 'Tipo de seleção'),
    required: AT('Selección obligatoria', 'Required selection', 'Seleção obrigatória'),
    perUnit: AT('Precio por unidad del grupo', 'Group per-unit price', 'Preço por unidade do grupo'),
    choice: AT('Opción (ES)', 'Choice (ES)', 'Opção (ES)'),
    choiceEn: AT('Opción (EN)', 'Choice (EN)', 'Opção (EN)'),
    choicePt: AT('Opción (PT)', 'Choice (PT)', 'Opção (PT)'),
    price: AT('Precio adicional de la opción', 'Choice extra price', 'Preço adicional da opção')
});

function buildChoiceRow(choice = {}) {
    const row = document.createElement('div');
    row.className = 'group-choice';
    if (choice && typeof choice === 'object') choiceRawSources.set(row, choice);
    const aria = GROUP_ARIA();
    const input = (cls, value, placeholder, ariaKey, type = 'text') => {
        const el = document.createElement('input');
        el.className = cls; el.type = type; el.value = String(value ?? '');
        el.placeholder = placeholder; el.setAttribute('aria-label', aria[ariaKey]);
        if (type === 'number') { el.min = '0'; el.step = '0.01'; }
        el.addEventListener('input', syncGroupsEditorToJson);
        return el;
    };
    row.append(
        input('ch-label', choice.label, AT('Ej: Extra queso', 'E.g. Extra cheese', 'Ex.: Queijo extra'), 'choice'),
        input('ch-label-en', choice.labelEn, 'EN', 'choiceEn'),
        input('ch-label-pt', choice.labelPt, 'PT', 'choicePt'),
        input('ch-price', choice.price ?? '', AT('0', '0', '0'), 'price', 'number')
    );
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'btn btn-danger'; remove.title = AT('Quitar', 'Remove', 'Remover');
    remove.setAttribute('aria-label', AT('Quitar opción', 'Remove choice', 'Remover opção'));
    remove.textContent = '×';
    remove.addEventListener('click', () => { row.remove(); syncGroupsEditorToJson(); });
    row.append(remove);
    return row;
}

function buildGroupRow(group = {}) {
    const row = document.createElement('div');
    row.className = 'group-row';
    if (group && typeof group === 'object') groupRawSources.set(row, group);
    const aria = GROUP_ARIA();
    const input = (cls, value, placeholder, ariaKey) => {
        const el = document.createElement('input');
        el.className = cls; el.value = String(value ?? ''); el.placeholder = placeholder;
        el.setAttribute('aria-label', aria[ariaKey]);
        el.addEventListener('input', syncGroupsEditorToJson);
        return el;
    };
    const names = document.createElement('div');
    names.className = 'group-names';
    names.append(
        input('gp-name', group.name, AT('Grupo: Salsas', 'Group: Sauces', 'Grupo: Molhos'), 'name'),
        input('gp-name-en', group.nameEn, 'EN', 'nameEn'),
        input('gp-name-pt', group.namePt, 'PT', 'namePt')
    );
    const type = document.createElement('select');
    type.className = 'gp-type';
    type.setAttribute('aria-label', aria.type);
    [['radio', () => AT('Elegir una (radio)', 'Pick one (radio)', 'Escolher um (rádio)')], ['check', () => AT('Varias (casillas)', 'Multiple (checkboxes)', 'Várias (caixas)')]].forEach(([value, label]) => {
        const option = document.createElement('option');
        option.value = value; setAdminCopy(option, label); type.append(option);
    });
    type.value = ['radio', 'check'].includes(group.type) ? group.type : 'radio';
    type.addEventListener('change', syncGroupsEditorToJson);
    const requiredLabel = document.createElement('label');
    requiredLabel.className = 'group-required';
    const required = document.createElement('input');
    required.type = 'checkbox'; required.className = 'gp-required';
    required.setAttribute('aria-label', aria.required);
    required.checked = group.required === true;
    required.addEventListener('change', syncGroupsEditorToJson);
    const requiredText = document.createElement('span');
    setAdminCopy(requiredText, () => AT('Obligatorio', 'Required', 'Obrigatório'));
    requiredLabel.append(required, requiredText);
    const perUnit = document.createElement('input');
    perUnit.type = 'number'; perUnit.className = 'gp-perunit'; perUnit.min = '0'; perUnit.step = '0.01';
    perUnit.value = group.perUnit != null ? String(group.perUnit) : '';
    perUnit.placeholder = AT('por unidad', 'per unit', 'por unidade');
    perUnit.setAttribute('aria-label', aria.perUnit);
    perUnit.addEventListener('input', syncGroupsEditorToJson);
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'btn btn-danger'; remove.title = AT('Quitar grupo', 'Remove group', 'Remover grupo');
    remove.setAttribute('aria-label', AT('Quitar grupo de opciones', 'Remove option group', 'Remover grupo de opções'));
    remove.textContent = '×';
    remove.addEventListener('click', () => { row.remove(); syncGroupsEditorToJson(); });
    const controls = document.createElement('div');
    controls.className = 'group-controls';
    controls.append(type, requiredLabel, perUnit, remove);
    row.append(names, controls);

    const choices = document.createElement('div');
    choices.className = 'group-choices';
    (Array.isArray(group.choices) ? group.choices : []).forEach(choice => choices.append(buildChoiceRow(choice)));
    row.append(choices);
    const foot = document.createElement('div');
    foot.className = 'group-row-foot';
    const addChoice = document.createElement('button');
    addChoice.type = 'button'; addChoice.className = 'btn btn-secondary btn-sm';
    setAdminCopy(addChoice, () => AT('+ Agregar opción', '+ Add choice', '+ Adicionar opção'));
    addChoice.addEventListener('click', () => { choices.append(buildChoiceRow()); syncGroupsEditorToJson(); });
    const up = document.createElement('button');
    up.type = 'button'; up.className = 'icon-btn'; up.title = AT('Subir grupo', 'Move group up', 'Subir grupo');
    up.setAttribute('aria-label', AT('Subir grupo', 'Move group up', 'Subir grupo'));
    up.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
    up.addEventListener('click', () => { const prev = row.previousElementSibling; if (prev) row.parentNode.insertBefore(row, prev); syncGroupsEditorToJson(); });
    const down = document.createElement('button');
    down.type = 'button'; down.className = 'icon-btn'; down.title = AT('Bajar grupo', 'Move group down', 'Baixar grupo');
    down.setAttribute('aria-label', AT('Bajar grupo', 'Move group down', 'Baixar grupo'));
    down.innerHTML = '<i class="fa-solid fa-arrow-down"></i>';
    down.addEventListener('click', () => { const next = row.nextElementSibling; if (next) row.parentNode.insertBefore(next, row); syncGroupsEditorToJson(); });
    foot.append(addChoice, up, down);
    row.append(foot);
    return row;
}

let lastGroupsErrorField = null;   // último campo marcado inválido (se limpia al validar)
function showGroupsError(message, field) {
    const box = $('#pm-groups-error');
    if (box) { box.textContent = message || ''; box.hidden = !message; }
    // El error se asocia al campo concreto (aria-invalid + descripción); la
    // marca del campo anterior siempre se retira para no ensuciar campos
    // que ya volvieron a ser válidos.
    if (lastGroupsErrorField && lastGroupsErrorField !== field) lastGroupsErrorField.removeAttribute?.('aria-invalid');
    lastGroupsErrorField = field || null;
    if (field) {
        field.setAttribute?.('aria-invalid', 'true');
        field.setAttribute?.('aria-describedby', 'pm-groups-error');
    }
}

/* Lee el editor visual y devuelve la lista de grupos. Mezcla los objetos
   originales para no descartar campos desconocidos de datos existentes.
   Los errores llevan el campo responsable (error.field) para enfocarlo. */
function collectGroupsFromEditor() {
    const aria = GROUP_ARIA();
    const text = (value, field, kind) => {
        const v = String(value ?? '').trim();
        if (!v) { const error = new Error(AT('Escribe el nombre en ', 'Enter the name in ', 'Escreva o nome em ') + kind); error.field = field; throw error; }
        return v;
    };
    return [...document.querySelectorAll('#pm-groups .group-row')].map(row => {
        const raw = groupRawSources.get(row) || {};
        const next = { ...raw };
        next.name = text(row.querySelector('.gp-name').value, row.querySelector('.gp-name'), AT('del grupo', 'of the group', 'do grupo'));
        next.nameEn = row.querySelector('.gp-name-en').value.trim() || next.name;
        next.namePt = row.querySelector('.gp-name-pt').value.trim();
        next.type = row.querySelector('.gp-type').value;
        next.required = row.querySelector('.gp-required').checked;
        const perUnitRaw = row.querySelector('.gp-perunit').value;
        if (perUnitRaw === '') delete next.perUnit;
        else {
            const perUnit = Number(perUnitRaw);
            if (!Number.isFinite(perUnit) || perUnit < 0) { const error = new Error(AT('Precio por unidad inválido', 'Invalid per-unit price', 'Preço por unidade inválido')); error.field = row.querySelector('.gp-perunit'); throw error; }
            next.perUnit = perUnit;
        }
        next.choices = [...row.querySelectorAll('.group-choice')].map(choiceRow => {
            const rawChoice = choiceRawSources.get(choiceRow) || {};
            const nextChoice = { ...rawChoice };
            nextChoice.label = text(choiceRow.querySelector('.ch-label').value, choiceRow.querySelector('.ch-label'), AT('de la opción', 'of the choice', 'da opção'));
            nextChoice.labelEn = choiceRow.querySelector('.ch-label-en').value.trim() || nextChoice.label;
            nextChoice.labelPt = choiceRow.querySelector('.ch-label-pt').value.trim();
            const priceRaw = choiceRow.querySelector('.ch-price').value;
            const price = priceRaw === '' ? 0 : Number(priceRaw);
            if (!Number.isFinite(price) || price < 0) { const error = new Error(AT('Precio de opción inválido', 'Invalid choice price', 'Preço de opção inválido')); error.field = choiceRow.querySelector('.ch-price'); throw error; }
            nextChoice.price = price;
            return nextChoice;
        });
        if (!next.choices.length) {
            const error = new Error(AT('Cada grupo necesita al menos una opción (', 'Each group needs at least one choice (', 'Cada grupo precisa de ao menos uma opção (') + next.name + ')');
            error.field = row.querySelector('.gp-name');
            throw error;
        }
        return next;
    });
}

function syncGroupsEditorToJson() {
    const advanced = $('#pm-groups-advanced')?.checked;
    if (advanced) return;   // en modo JSON, el área de texto manda
    try {
        const groups = collectGroupsFromEditor();
        const textarea = $('#admin-field-17');
        if (textarea) textarea.value = JSON.stringify(groups, null, 1);
        groupsEditorInvalid = null;
        showGroupsError('');
    } catch (error) {
        // El JSON anterior se conserva como borrador, pero queda marcado como
        // inválido: saveProduct valida el editor visible y nunca guarda este
        // estado (no se persiste un JSON válido atrasado).
        groupsEditorInvalid = error;
        showGroupsError(error.message, error.field);
    }
}

function loadGroupsEditor(groups) {
    const wrap = $('#pm-groups');
    if (!wrap) return;
    wrap.replaceChildren();
    (Array.isArray(groups) ? groups : []).forEach(group => {
        if (group && typeof group === 'object') wrap.append(buildGroupRow(group));
    });
    showGroupsError('');
}

function refreshGroupsEditorLabels() {
    const aria = GROUP_ARIA();
    const bind = (selector, key) => document.querySelectorAll(selector).forEach(node => node.setAttribute('aria-label', aria[key]));
    bind('#pm-groups .gp-name', 'name'); bind('#pm-groups .gp-name-en', 'nameEn'); bind('#pm-groups .gp-name-pt', 'namePt');
    bind('#pm-groups .gp-type', 'type'); bind('#pm-groups .gp-required', 'required'); bind('#pm-groups .gp-perunit', 'perUnit');
    bind('#pm-groups .ch-label', 'choice'); bind('#pm-groups .ch-label-en', 'choiceEn'); bind('#pm-groups .ch-label-pt', 'choicePt');
    bind('#pm-groups .ch-price', 'price');
}

function openProductModal(p) {
    editingProductId = p ? p._doc : null;
    productModalContext = adminMutationContext();
    setAdminCopy($('#pm-title'), () => p ? AT("Editar: ", "Edit: ", "Editar: ") + p.name : AT("Nuevo producto", "New product", "Novo produto"));
    const f = $('#product-form');
    f.reset();
    $('#pm-sizes').innerHTML = '';

    f.name.value = p?.name || '';
    f.nameEn.value = p?.nameEn || '';
    f.namePt.value = p?.namePt || '';
    f.desc.value = p?.desc || '';
    f.descEn.value = p?.descEn || '';
    f.descPt.value = p?.descPt || '';
    f.cat.value = p?.cat || 'pizzas';
    f.badge.value = p?.badge || '';
    f.price.value = p?.price ?? '';
    f.strikePrice.value = p?.strikePrice ?? '';
    f.image.value = p?.image || '';
    f.rating.value = p?.rating ?? 0;
    f.reviews.value = p?.reviews ?? 0;
    f.mins.value = p?.mins ?? 15;
    f.groupsJson.value = p?.groups ? JSON.stringify(p.groups, null, 1) : '';
    f.available.checked = p ? p.available !== false : true;
    (p?.sizes || []).forEach(s => addSizeRow(s.name, s.price, s));
    // editor visual de grupos: parte de los mismos datos que el JSON avanzado
    const advancedToggle = $('#pm-groups-advanced');
    if (advancedToggle) advancedToggle.checked = false;
    loadGroupsEditor(p?.groups || []);
    const visual = $('#pm-groups'), addGroup = $('#pm-add-group'), textarea = $('#admin-field-17');
    if (visual) visual.hidden = false;
    if (addGroup) addGroup.hidden = false;
    if (textarea) textarea.hidden = true;
    groupsEditorInvalid = null;
    showGroupsError('');
    productEditorSnapshot = snapshotProductEditor();

    // Vista previa honesta de la tienda (con tenant e idioma preservados):
    // no afirma que el producto ya se publicó; muestra la tienda actual.
    const preview = $('#pm-preview');
    if (preview) {
        try {
            const url = new URL(storeUrl(me?.role === 'owner' ? me?.uid : scope));
            url.searchParams.set('lang', window.PizzaGoAdminI18n?.locale() || 'es');
            preview.onclick = () => window.open(url.href, '_blank', 'noopener');
        } catch { /* sin URL utilizable: el botón simplemente no hace nada */ }
    }
    openAdminModal($('#product-modal'));
}

/* Foto del editor de producto: campos del formulario + filas de tamaños y
   grupos (los botones estructurales solo cambian esta lista de campos). */
function snapshotProductEditor() {
    const form = $('#product-form');
    if (!form) return null;
    try {
        return [...form.querySelectorAll('input,select,textarea')].map(el => (el.type === 'checkbox' ? el.checked : el.value)).join('\u0001');
    } catch { return null; }
}

/* Disponibilidad masiva acotada: solo la lista filtrada visible, máximo 200
   documentos por operación, con conteos y errores honestos. */
async function bulkSetAvailability(available) {
    const q = ($('#menu-search')?.value || '').trim();
    const cat = $('#menu-cat-filter')?.value || '';
    const visible = menuProducts.filter(p => menuRowMatchesFilters(p, q, cat));
    const eligible = visible.filter(p => (p.available === false) !== !available);
    const targets = eligible.slice(0, 200);
    const beyondLimit = Math.max(0, eligible.length - targets.length);
    const alreadyInState = visible.length - eligible.length;
    const skipped = beyondLimit + alreadyInState;
    if (!targets.length) { toast(available ? AT('Todos los productos visibles ya están disponibles.', 'All visible products are already available.', 'Todos os produtos visíveis já estão disponíveis.') : AT('Todos los productos visibles ya están ocultos.', 'All visible products are already hidden.', 'Todos os produtos visíveis já estão ocultos.')); return; }
    const context = adminMutationContext();
    if (!(await confirmDialog({
        title: available ? AT('Habilitar productos', 'Enable products') : AT('Ocultar productos', 'Hide products', 'Ocultar produtos'),
        body: targets.length + AT(' producto(s) filtrado(s) cambiarán de disponibilidad' + (skipped ? '; ' + skipped + ' ya están en ese estado o fuera del límite' : '') + '.', ' filtered product(s) will change availability' + (skipped ? '; ' + skipped + ' are already in that state or beyond the limit' : '') + '.', ' produto(s) filtrado(s) mudarão de disponibilidade' + (skipped ? '; ' + skipped + ' já estão nesse estado ou além do limite' : '') + '.'),
        confirmLabel: AT('Continuar', 'Continue', 'Continuar'), danger: false, icon: 'fa-layer-group'
    }))) return;
    // Revalidación tras el confirm asíncrono: la tienda y la identidad
    // siguen siendo las de cuando se pidió la operación.
    if (!adminMutationCurrent(context)) { staleMutationToast(); return; }
    let done = 0, failed = 0;
    for (let offset = 0; offset < targets.length; offset += 400) {
        const batch = db.batch();
        targets.slice(offset, offset + 400).forEach(p => batch.update(menuCol().doc(p._doc), { available }));
        try { await batch.commit(); done += Math.min(400, targets.length - offset); }
        catch { failed += Math.min(400, targets.length - offset); }
    }
    if (failed) toast(done + AT(' actualizado(s), ' + failed + ' con error. Revisa la lista.', ' updated, ' + failed + ' failed. Check the list.', ' atualizado(s), ' + failed + ' com erro. Confira a lista.'), true);
    else toast(done + AT(' producto(s) actualizado(s)', ' product(s) updated', ' produto(s) atualizado(s)'));
}

async function saveProduct() {
    const f = $('#product-form'), btn = $('#pm-save');
    if (btn.disabled) return;
    // La escritura pertenece a la identidad/tienda que abrió el editor: un
    // borrador nunca cae en la colección de otra cuenta o tienda.
    if (!adminMutationCurrent(productModalContext)) { staleMutationToast(); return; }
    try {
        const sizes = [...document.querySelectorAll('#pm-sizes .size-row')].map(r => ({ name: r.querySelector('.sz-name').value.trim(),
            nameEn: r.querySelector('.sz-name-en').value, namePt: r.querySelector('.sz-name-pt').value, price: Number(r.querySelector('.sz-price').value) }));
        if (!sizes.length && f.price.value === '') throw new Error(AT("Define un precio base o al menos un tamaño", "Set a base price or at least one size", "Defina um preço base ou pelo menos um tamanho"));
        let groups = [];
        if ($('#pm-groups-advanced')?.checked) {
            if (f.groupsJson.value.trim()) {
                try { groups = JSON.parse(f.groupsJson.value); }
                catch { throw new Error(AT("El JSON de grupos no es válido. Revisa el modo avanzado.", "The groups JSON is invalid. Check the advanced mode.", "O JSON de grupos é inválido. Confira o modo avançado.")); }
                if (!Array.isArray(groups)) throw new Error(AT("Los grupos de opciones deben ser una lista", "Option groups must be a list", "Os grupos de opções devem ser uma lista"));
            }
        } else {
            // El editor VISIBLE es la fuente de verdad: se valida aquí, nunca
            // se guarda el último JSON válido sincronizado antes de un fallo.
            try {
                groups = collectGroupsFromEditor();
                groupsEditorInvalid = null;
                showGroupsError('');
            } catch (error) {
                groupsEditorInvalid = error;
                showGroupsError(error.message, error.field);
                error.field?.focus?.();
                throw error;
            }
        }
        // Metadatos legítimos que el formulario no edita se conservan tal
        // cual estaban en el producto existente (kcal, publicado, etc.).
        const existing = editingProductId ? menuProducts.find(p => p._doc === editingProductId) : null;
        const data = sanitizeProduct({ name: f.name.value, nameEn: f.nameEn.value, namePt: f.namePt.value, desc: f.desc.value, descEn: f.descEn.value, descPt: f.descPt.value,
            cat: f.cat.value, badge: f.badge.value, image: f.image.value, rating: f.rating.value, reviews: f.reviews.value, mins: f.mins.value,
            price: f.price.value === '' ? null : Number(f.price.value), strikePrice: f.strikePrice.value, sizes,
            groups, available: f.available.checked, ...(existing?.kcal != null ? { kcal: existing.kcal } : {}) });
        btn.disabled = true;
        // Revalidación tras los pasos asíncronos: la tienda y la identidad
        // siguen siendo las del editor que se abrió.
        if (!adminMutationCurrent(productModalContext)) { staleMutationToast(); return; }
        const ref = editingProductId ? menuCol().doc(editingProductId) : menuCol().doc();
        await ref.set({ ...data, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
        toast(editingProductId ? AT("Producto actualizado", "Product updated", "Produto atualizado") : AT("Producto creado", "Product created", "Produto criado")); closeModal();
    } catch (err) { toast(err.message || AT("Producto inválido", "Invalid product", "Produto inválido"), true); }
    finally { btn.disabled = false; }
}

/* ---- seed: copia el menú demo al scope actual ---- */
async function seedMenuToFirestore() {
    const label = scope === 'demo' ? AT("la colección \"menu\"", "the \"menu\" collection", "a coleção \"menu\"") : AT("tu tienda", "your store", "sua loja");
    if (!(await confirmDialog({title:AT("Copiar menú demo", "Copy demo menu", "Copiar cardápio demo"),body:`${MENU_ITEMS.length}${AT(" productos se escribirán en ", " products will be written to ", " produtos serão gravados em ")}${label}.`,confirmLabel:AT("Continuar", "Continue", "Continuar"),danger:false,icon:'fa-cloud-arrow-up'}))) return;
    const btn = $('#seed-menu-btn');
    btn.disabled = true;
    setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-spinner fa-spin\"></i> Sincronizando…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Syncing…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Sincronizando…"), true);
    try {
        const col = menuCol();
        for (let i = 0; i < MENU_ITEMS.length; i += 400) {
            const slice = MENU_ITEMS.slice(i, i + 400);
            const batch = db.batch();
            slice.forEach(it => {
                const { id, ...rest } = it;
                batch.set(col.doc(String(id)), { ...rest, available: true });
            });
            await batch.commit();
        }
        toast(AT("Menú sincronizado: ", "Menu synced: ", "Cardápio sincronizado: ") + MENU_ITEMS.length + AT(" productos", " products", " produtos"));
    } catch (err) {
        toast(AT("Error: ", "Error: ", "Erro: ") + err.message + (err.code === 'permission-denied' ? AT(" — publica las reglas (README).", " — publish the rules (README).", " — publique as regras (README).") : ''), true);
    } finally {
        btn.disabled = false;
        setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-cloud-arrow-up\"></i> Copiar menú demo", "<i class=\"fa-solid fa-cloud-arrow-up\"></i> Copy demo menu", "<i class=\"fa-solid fa-cloud-arrow-up\"></i> Copiar cardápio de demonstração"), true);
    }
}

/* ============================================================
   Ajustes (settings/store demo · stores/{uid} multi-tenant)
   ============================================================ */
function startSettingsListener() {
    if (!db || scope !== 'demo') return;
    settingsUnsub = db.collection('settings').doc('store').onSnapshot(doc => {
        storeSettings = doc.exists ? { ...DEFAULT_SETTINGS, ...doc.data() } : { ...DEFAULT_SETTINGS };
        syncTodayBusinessWindow();
        fillSettingsForm();
    }, err => console.warn('Settings:', err.code));
}

/* normaliza el link de PayPal.me: URL completa, @usuario o usuario → usuario limpio */
function normalizePayPalMe(raw) {
    const s = String(raw || '').trim()
        .replace(/^https?:\/\/(www\.)?paypal\.me\//i, '')
        .replace(/^(www\.)?paypal\.me\//i, '');
    return (s.split(/[/?#]/)[0] || '').replace(/^@/, '').replace(/[^A-Za-z0-9._-]/g, '');
}

/* ---------- edición concurrente: los snapshots nunca pisan borradores ----------
   Cada formulario guarda su línea base (última lectura/sincronización). Si un
   snapshot remoto llega con el formulario sucio, se conserva el borrador y se
   ofrece la decisión de recargar; al guardar, la base vuelve a alinearse. */
const SETTINGS_FIELDS = ['set-storeName', 'set-whatsapp', 'set-address', 'set-hours', 'set-hours-en', 'set-hours-pt',
    'set-instagram', 'set-color', 'set-logo', 'set-tz', 'set-cashEnabled', 'set-currency'];
const SETTINGS_FIELD_KEYS = { 'set-storeName': 'storeName', 'set-whatsapp': 'whatsapp', 'set-address': 'address',
    'set-hours': 'hoursEs', 'set-hours-en': 'hoursEn', 'set-hours-pt': 'hoursPt', 'set-instagram': 'instagram',
    'set-color': 'primaryColor', 'set-logo': 'logo', 'set-tz': 'timezone', 'set-cashEnabled': 'cashEnabled', 'set-currency': 'currency' };
let settingsFieldValues = {};   // última foto remota por clave de ajuste (base del merge)
const AI_FIELDS = ['ai-enabled', 'ai-name', 'ai-persona', 'ai-welcome'];
let settingsBaseline = null;
let aiBaseline = null;
let aiBaselineRemote = null;        // mapa ai remoto con el que se capturó la línea base del formulario
let settingsBaselineRemote = null;  // ajustes remotos con los que se capturó la línea base del formulario
const canonicalRemoteMap = source => JSON.stringify(Object.keys(source || {}).sort().map(key => [key, source[key] === undefined ? null : source[key]]));
const remoteAiConfig = () => (scope !== 'demo' && myStore?.ai) || {};

function readFormState(ids) {
    return ids.map(id => {
        const el = document.getElementById(id);
        if (!el) return null;
        // `.checked` existe (booleano) en TODOS los HTMLInputElement, también
        // en los de texto: distinguir por tipo evita perder borradores de
        // texto/selección al comparar estados del formulario.
        return el.type === 'checkbox' || el.type === 'radio' ? el.checked : String(el.value);
    });
}
function formStateChanged(baseline, ids) {
    return Array.isArray(baseline) && JSON.stringify(readFormState(ids)) !== JSON.stringify(baseline);
}
function showFormConflict(id, dirty) {
    const box = document.getElementById(id);
    if (box) box.hidden = !dirty;
}

function fillSettingsForm(force = false) {
    const g=id=>document.getElementById(id); if(!g('set-storeName'))return;
    // El aviso de conflicto solo existe con un cambio remoto REAL desde la
    // última línea base: un borrador sucio sin cambio remoto se conserva en
    // silencio (navegar entre vistas nunca inventa un conflicto).
    const remoteChanged = settingsBaselineRemote == null || canonicalRemoteMap(storeSettings) !== settingsBaselineRemote;
    if (!force && formStateChanged(settingsBaseline, SETTINGS_FIELDS)) {
        if (remoteChanged) showFormConflict('settings-conflict', true);
        return;
    }
    ['storeName','whatsapp','address'].forEach(k=>g('set-'+k).value=String(storeSettings[k]||''));
    g('set-hours').value=storeSettings.hoursEs||'';
    // Horarios por idioma: el guardado ES ya no deja horas EN/PT desactualizadas.
    const setIf = (id, value) => { const el = g(id); if (el) el.value = value; };
    setIf('set-hours-en', storeSettings.hoursEn || '');
    setIf('set-hours-pt', storeSettings.hoursPt || '');
    setIf('set-instagram', String(storeSettings.instagram || ''));
    setIf('set-color', /^#[0-9a-fA-F]{6}$/.test(String(storeSettings.primaryColor || '')) ? String(storeSettings.primaryColor) : '');
    setIf('set-logo', String(storeSettings.logo || ''));
    const tzOptions = g('set-tz');
    if (tzOptions && typeof tzOptions.options?.[Symbol.iterator] === 'function') {
        const current = window.PizzaGoCore.storeTimezone(storeSettings);
        const known = [...tzOptions.options].some(o => o.value === current);
        if (!known) { const o = document.createElement('option'); o.value = current; o.textContent = current; tzOptions.append?.(o); }
        tzOptions.value = current;
    }
    g('set-cashEnabled').checked=!!storeSettings.cashEnabled;
    const currency=currencyValue(configuredCurrency()), select=g('set-currency');
    select.replaceChildren();
    if(!SUPPORTED_CURRENCIES.includes(currency)) {
        const option=document.createElement('option');option.value=currency;setAdminCopy(option, () => (currency||AT("Sin moneda registrada", "Currency not recorded", "Moeda não registrada"))+AT(" · no admitida para nuevos cobros", " · not supported for new charges", " · não aceita para novas cobranças"));option.disabled=true;select.append(option);
    }
    SUPPORTED_CURRENCIES.forEach(code=>{const option=document.createElement('option');option.value=code;option.textContent=code;select.append(option);});
    select.value=currency; updateCurrencyNote();
    fillStoreUrlCard();
    settingsBaseline = readFormState(SETTINGS_FIELDS);
    settingsBaselineRemote = canonicalRemoteMap(storeSettings);
    settingsFieldValues = { storeName:storeSettings.storeName??'', whatsapp:storeSettings.whatsapp??'', address:storeSettings.address??'',
        hoursEs:storeSettings.hoursEs??'', hoursEn:storeSettings.hoursEn??'', hoursPt:storeSettings.hoursPt??'',
        instagram:storeSettings.instagram??'', primaryColor:storeSettings.primaryColor??'', logo:storeSettings.logo??'',
        timezone:window.PizzaGoCore.storeTimezone(storeSettings), cashEnabled:storeSettings.cashEnabled===true, currency:currencyValue(configuredCurrency()) };
    showFormConflict('settings-conflict', false);
}

function updateCurrencyNote() {
    const currency=$('#set-currency').value, note=$('#set-currency-note');
    if(!note)return;
    setAdminCopy(note, () => SUPPORTED_CURRENCIES.includes(currency)
        ? AT("Admitidas: MXN, USD y BRL. Mercado Pago requiere MXN y una cuenta de México. Cambiar moneda no convierte precios ni modifica pedidos anteriores.", "Supported: MXN, USD and BRL. Mercado Pago requires MXN and a Mexican account. Changing currency does not convert prices or modify previous orders.", "Aceitas: MXN, USD e BRL. Mercado Pago exige MXN e uma conta do México. Mudar a moeda não converte preços nem altera pedidos anteriores.")
        : AT("La moneda guardada no está admitida para nuevos cobros. Se conserva al guardar otros ajustes. Selecciona MXN, USD o BRL y revisa tus precios; los pedidos anteriores conservan su moneda.", "The saved currency is not supported for new charges. It is preserved when other settings are saved. Select MXN, USD or BRL and review prices; previous orders keep their currency.", "A moeda salva não é aceita para novas cobranças. Ela é preservada ao salvar outras configurações. Selecione MXN, USD ou BRL e revise os preços; pedidos anteriores mantêm sua moeda."));
}

function currencySettingsPatch(selection, current) {
    if(SUPPORTED_CURRENCIES.includes(selection))return {currency:selection};
    if(selection===currencyValue(current))return {};
    throw new Error(AT("Selecciona MXN, USD o BRL para nuevos cobros", "Select MXN, USD or BRL for new charges", "Selecione MXN, USD ou BRL para novas cobranças"));
}

/* Normaliza un handle/URL de Instagram a nombre de usuario seguro. */
function normalizeInstagram(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    try {
        const url = new URL(value.startsWith('http') ? value : 'https://instagram.com/' + value.replace(/^@/, ''));
        if (!/^(www\.)?(instagram\.com|instagr\.am)$/i.test(url.hostname)) return '';
        return (url.pathname.replace(/\//g, '').split('/')[0] || '').replace(/[^A-Za-z0-9.__-]/g, '').slice(0, 100);
    } catch { return ''; }
}

async function saveSettings() {
    const g=id=>document.getElementById(id),button=g('save-settings-btn');if(button.disabled)return;
    const context = adminMutationContext();
    const whatsapp=g('set-whatsapp').value.replace(/\D/g,'');
    if(!/^\d{10,15}$/.test(whatsapp)){toast(AT("Escribe un WhatsApp válido con código de país", "Enter a valid WhatsApp number with country code", "Digite um WhatsApp válido com código do país"),true);return;}
    let currencyPatch;try{currencyPatch=currencySettingsPatch(g('set-currency').value,configuredCurrency());}catch(error){toast(error.message,true);return;}
    const hours={hoursEs:g('set-hours').value.trim(),hoursEn:g('set-hours-en')?.value.trim()||'',hoursPt:g('set-hours-pt')?.value.trim()||''};
    for(const [key,value] of Object.entries(hours)){
        if(value.length>300){toast(AT("El horario ", "The ", "O horário ")+({hoursEs:'ES',hoursEn:'EN',hoursPt:'PT'})[key]+AT(" no puede superar 300 caracteres.", " hours cannot exceed 300 characters.", " não pode passar de 300 caracteres."),true);return;}
    }
    const instagram=normalizeInstagram(g('set-instagram')?.value||'');
    if((g('set-instagram')?.value||'').trim()&&!instagram){toast(AT("Instagram: escribe un nombre de usuario o URL de instagram.com", "Instagram: enter a username or instagram.com URL", "Instagram: digite um nome de usuário ou URL do instagram.com"),true);return;}
    const color=(g('set-color')?.value||'').trim();
    if(color&&!/^#[0-9a-fA-F]{6}$/.test(color)){toast(AT("El color principal debe ser un hex #RRGGBB", "The primary color must be #RRGGBB hex", "A cor principal deve ser hex #RRGGBB"),true);return;}
    const logo=(g('set-logo')?.value||'').trim();
    if(logo&&!safeImage(logo)){toast(AT("El logo debe ser una URL HTTPS válida", "The logo must be a valid HTTPS URL", "O logo deve ser uma URL HTTPS válida"),true);return;}
    const tz=g('set-tz')?.value||'';
    if(tz&&!window.PizzaGoCore.validTimezone(tz)){toast(AT("Zona horaria no válida", "Invalid timezone", "Fuso horário inválido"),true);return;}
    const desired={storeName:g('set-storeName').value.trim().slice(0,100)||'Mi tienda',whatsapp,address:g('set-address').value.trim().slice(0,500),
        ...hours,instagram,primaryColor:color,logo,cashEnabled:g('set-cashEnabled').checked,
        ...(tz?{timezone:window.PizzaGoCore.validTimezone(tz)}:{}),...currencyPatch};
    // Merge honesto: solo se escriben los campos que el dueño EDITÓ. Los
    // campos que cambiaron en remoto y no se editaron aquí se conservan; si
    // un campo se editó Y cambió en remoto, se exige decisión explícita.
    const editedKeys=Object.keys(desired).filter(key=>JSON.stringify(desired[key])!==JSON.stringify(settingsFieldValues[key]??''));
    if(!editedKeys.length){toast(AT("Sin cambios por guardar", "Nothing to save", "Nada para salvar"));return;}
    const conflicts=editedKeys.filter(key=>{
        const remote=storeSettings[key];
        const remoteValue=key==='timezone'?window.PizzaGoCore.storeTimezone(storeSettings):key==='cashEnabled'?remote===true:remote??'';
        return JSON.stringify(remoteValue)!==JSON.stringify(settingsFieldValues[key]??'');
    });
    if(conflicts.length){
        const keepMine=await confirmDialog({title:AT("Conflicto de edición", "Editing conflict", "Conflito de edição"),
            body:AT("Estos campos cambiaron en otro dispositivo mientras los editabas: ", "These fields changed on another device while you were editing: ", "Estes campos mudaram em outro dispositivo enquanto você editava: ")+conflicts.join(', ')+AT(". ¿Guardar TUS valores o conservar tu borrador sin escribir?", ". Save YOUR values or keep your draft without writing?", ". Salvar SEUS valores ou manter seu rascunho sem gravar?"),
            confirmLabel:AT("Guardar mis valores", "Save my values", "Salvar meus valores"),danger:false,icon:'fa-code-merge'});
        if(!keepMine)return;
        // Revalidación tras el confirm: la identidad/tienda del guardado no
        // cambió mientras el dueño decidía.
        if (!adminMutationCurrent(context)) { staleMutationToast(); return; }
    }
    const data={...Object.fromEntries(editedKeys.map(key=>[key,desired[key]])),updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
    button.disabled=true;
    try {
        await (scope==='demo'?db.collection('settings').doc('store'):db.collection('stores').doc(scope)).set(data,{merge:true});
        toast(AT("Ajustes guardados", "Settings saved", "Configurações salvas"));
        // Rebase tras el ack: los campos guardados dejan de compararse contra
        // la foto remota anterior (el propio guardado nunca es un "conflicto
        // concurrente" después). Los cambios remotos que llegaron durante la
        // solicitud y los campos no editados se conservan intactos.
        const acknowledged = Object.fromEntries(editedKeys.map(key => [key, desired[key]]));
        storeSettings = { ...storeSettings, ...acknowledged };
        settingsFieldValues = { ...settingsFieldValues, ...acknowledged };
        settingsBaselineRemote = canonicalRemoteMap(storeSettings);
        settingsBaseline = readFormState(SETTINGS_FIELDS);
        showFormConflict('settings-conflict', false);
        await loadProviderSettings();
    }
    catch(error){toast(error.message,true);}
    finally { button.disabled=false; }
}

let providerSettingsGeneration = 0;
async function loadProviderSettings() {
    const box=$('#provider-readiness'); if(!box||!me)return;
    const generation = ++providerSettingsGeneration;
    setAdminCopy(box, () => AT("Consultando conexiones de pago…", "Loading payment connections…", "Consultando conexões de pagamento…"));const tenant=scope;
    try {
        const data=await adminApi('/api/integrations?tenantId='+encodeURIComponent(tenant));
        if(tenant!==scope||generation!==providerSettingsGeneration)return;
        box.replaceChildren();
        asList(data.providers).forEach(provider=>{
            const card=document.createElement('div');card.className='provider-card';
            const title=document.createElement('h4');title.textContent=String(provider.label||provider.id);card.append(title);
            const status=document.createElement('p');setAdminCopy(status, () => provider.ready?AT("Listo para cobrar en la cuenta de tu negocio.", "Ready to accept payments into your business account.", "Pronto para receber pagamentos na conta do seu negócio."):paymentMessage(provider.reason||AT("Conecta y completa la verificación de tu cuenta.", "Connect and complete your account verification.", "Conecte e conclua a verificação da sua conta.")));status.setAttribute('role','status');card.append(status);
            if(provider.id==='paypal'){
                const form=document.createElement('form');form.autocomplete='off';
                // El borrador no enviado sobrevive a reconstrucciones del
                // formulario (volver a Ajustes, refrescar conexiones, guardar
                // otros ajustes): se conserva en memoria por tenant y jamás
                // se persiste ni se registra.
                const draft = providerDrafts.get(tenant) || {};
                [['merchantId',()=>AT("ID de cuenta de comercio PayPal", "PayPal merchant account ID", "ID da conta comercial do PayPal")],['clientId',()=>AT("Client ID", "Client ID", "ID do cliente")],['clientSecret',()=>AT("Client Secret", "Client secret", "Segredo do cliente")],['webhookId',()=>AT("Webhook ID", "Webhook ID", "ID do webhook")]].forEach(([key,label])=>{
                    const wrap=document.createElement('label');const labelText=document.createElement('span');setAdminCopy(labelText, label);wrap.append(labelText);const input=document.createElement('input');input.name=key;input.type=key==='clientSecret'?'password':'text';input.autocomplete='new-password';input.required=true;if(draft[key])input.value=String(draft[key]);wrap.append(input);form.append(wrap);
                });
                const environmentLabel=document.createElement('label');setAdminCopy(environmentLabel, () => AT("Entorno de la cuenta", "Account environment", "Ambiente da conta"));const environment=document.createElement('select');environment.name='environment';[['sandbox',()=>AT("Sandbox (pruebas)", "Sandbox (testing)", "Sandbox (testes)")],['live',()=>AT("Live (producción)", "Live (production)", "Live (produção)")]].forEach(([value,label])=>{const option=document.createElement('option');option.value=value;setAdminCopy(option,label);environment.append(option);});if(draft.environment)environment.value=String(draft.environment);environmentLabel.append(environment);form.append(environmentLabel);
                form.addEventListener('input', () => {
                    const fields = {};
                    ['merchantId','clientId','clientSecret','webhookId','environment'].forEach(key => { fields[key] = form.elements[key]?.value || ''; });
                    saveProviderDraft(tenant, fields);
                });
                const explanation=document.createElement('p');setAdminCopy(explanation, () => AT("Usa las credenciales y el ID de comercio de la misma cuenta y entorno. La conexión requiere comprobar pagos de prueba y webhooks antes de activarse.", "Use credentials and merchant ID from the same account and environment. Test payments and webhooks must be verified before activation.", "Use as credenciais e o ID comercial da mesma conta e ambiente. Pagamentos de teste e webhooks precisam ser verificados antes da ativação."));form.append(explanation);
                const button=document.createElement('button');button.className='btn btn-secondary';button.type='submit';setAdminCopy(button, () => provider.connected?AT("Actualizar conexión PayPal", "Update PayPal connection", "Atualizar conexão do PayPal"):AT("Conectar PayPal", "Connect PayPal", "Conectar PayPal"));form.append(button);
                form.addEventListener('submit',async event=>{event.preventDefault();const fields=new FormData(form);const saved=await connectProvider(provider.id,{merchantId:fields.get('merchantId'),clientId:fields.get('clientId'),clientSecret:fields.get('clientSecret'),webhookId:fields.get('webhookId'),environment:fields.get('environment')},button);if(saved){providerDrafts.delete(tenant);form.reset();}});card.append(form);
            }else if(['stripe','mercadopago'].includes(provider.id)){
                const button=document.createElement('button');button.type='button';button.className='btn btn-secondary';setAdminCopy(button, () => provider.connected?AT("Revisar conexión", "Review connection", "Revisar conexão"):AT("Conectar ", "Connect ", "Conectar ")+String(provider.label||provider.id));button.addEventListener('click',()=>connectProvider(provider.id,{},button));card.append(button);
            }
            if(provider.connected){const button=document.createElement('button');button.type='button';button.className='btn btn-danger';setAdminCopy(button, () => AT("Desconectar", "Disconnect", "Desconectar"));button.addEventListener('click',async()=>{if(!(await confirmDialog({title:AT("Desconectar proveedor", "Disconnect provider", "Desconectar provedor"),body:AT("¿Desconectar ", "Disconnect ", "Desconectar ")+String(provider.label||provider.id)+AT(" de esta tienda? Los pedidos en curso no se ven afectados.", " from this store? In-flight orders are not affected.", " desta loja? Pedidos em andamento não são afetados."),confirmLabel:AT("Desconectar", "Disconnect", "Desconectar")})))return;button.disabled=true;try{await adminApi('/api/integrations',{action:'disconnect',provider:provider.id,tenantId:tenant});await loadProviderSettings();}catch(error){toast(error.message,true);button.disabled=false;}});card.append(button);}
            box.append(card);
        });
        const pricing=$('#platform-prices');pricing.hidden=me.role!=='god';
        if(me.role==='god'&&data.platformPrices){['mensual','anual','source'].forEach(key=>$('#price-'+key).value=data.platformPrices[key]?.MXN!=null?String(data.platformPrices[key].MXN/100):'');}
    }catch(error){setAdminCopy(box, () => AT("No se pudo consultar la conexión: ", "Could not load the connection: ", "Não foi possível consultar a conexão: ")+error.message);}
}

async function connectProvider(provider,credentials,button) {
    if(button.disabled)return;button.disabled=true;
    try {const data=await adminApi('/api/integrations',{action:'connect',provider,tenantId:scope,...credentials});
        if(data.redirectUrl){location.assign(verifiedPaymentUrl(data.redirectUrl));return;}
        if(data.needsAdminConfiguration)throw new Error(data.reason||AT("El administrador de la plataforma debe configurar este proveedor antes de conectarlo.", "The platform administrator must configure this provider before it can be connected.", "O administrador da plataforma precisa configurar este provedor antes da conexão."));
        // Conexión confirmada: el borrador de credenciales ya no aplica y la
        // reconstrucción del formulario no debe rellenarlo.
        providerDrafts.delete(scope);
        toast(data.reason||AT("Conexión guardada; revisa su estado de activación", "Connection saved; review its activation status", "Conexão salva; confira o status de ativação"));await loadProviderSettings();return true;
    }catch(error){toast(error.message,true);return false;}finally{button.disabled=false;}
}

async function savePlatformPrices() {
    const button=$('#save-platform-prices');if(me?.role!=='god'||button.disabled)return;
    try {const prices={};for(const key of ['mensual','anual','source']){const raw=$('#price-'+key).value;const value=Number(raw);if(!raw||!Number.isFinite(value)||value<=0)throw new Error(AT("Define los tres precios MXN positivos", "Set all three MXN prices to positive amounts", "Defina valores positivos para os três preços em MXN"));prices[key]={MXN:Math.round(value*100)};}
        button.disabled=true;await adminApi('/api/integrations',{action:'prices',prices});toast(AT("Precios MXN guardados", "MXN prices saved", "Preços em MXN salvos"));
    }catch(error){toast(error.message,true);}finally{button.disabled=false;}
}

/* ---------- tarjeta "tu tienda online" ---------- */
function fillStoreUrlCard() {
    const el = $('#store-url');
    if (!el) return;
    const url = storeUrl(me.role === 'owner' ? me.uid : scope);
    // <input> muestra su valor en .value; textContent nunca se renderiza.
    el.value = url;
    el.disabled = false;
}

/* Copiar sin depender de la API de portapapeles: clipboard → execCommand →
   selección manual. Devuelve 'copied' | 'manual'. */
function copyTextToClipboard(text, inputSelector) {
    const manual = () => {
        const input = inputSelector ? $(inputSelector) : null;
        if (input) { input.focus(); input.select?.(); }
        return Promise.resolve('manual');
    };
    if (navigator.clipboard?.writeText) {
        return navigator.clipboard.writeText(text).then(() => 'copied').catch(() => {
            try {
                const area = document.createElement('textarea');
                area.value = text; area.setAttribute('readonly', '');
                area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
                document.body.append(area); area.select();
                const legacy = document.execCommand('copy');
                area.remove();
                return legacy ? 'copied' : manual();
            } catch { return manual(); }
        });
    }
    return manual();
}

function sharedStoreUrl() {
    const url = new URL(storeUrl(me.role === 'owner' ? me.uid : scope));
    // El enlace compartido conserva tenant e idioma del panel.
    url.searchParams.set('lang', window.PizzaGoAdminI18n?.locale() || 'es');
    return url.href;
}

function copyStoreUrl() {
    const url = sharedStoreUrl();
    window.PizzaGoAnalytics?.event('share_intent');
    copyTextToClipboard(url, '#store-url').then(result => {
        if (result === 'copied') toast(AT("Enlace copiado", "Link copied", "Link copiado"));
        else toast(AT("No se pudo copiar automáticamente: el enlace quedó seleccionado para copiarlo a mano.", "Could not copy automatically: the link is selected for manual copying.", "Não foi possível copiar automaticamente: o link ficou selecionado para copiar à mão."), true);
    });
}

/* Compartir nativo donde exista; copiar con respaldo donde no. */
async function shareStoreUrl() {
    const url = sharedStoreUrl();
    window.PizzaGoAnalytics?.event('share_intent');
    if (navigator.share) {
        try { await navigator.share({ title: storeSettings.storeName || BRAND.name, url }); return; }
        catch (e) { if (e?.name === 'AbortError') return; /* compartir falló → copiar */ }
    }
    copyStoreUrl();
}
function openStoreUrl() {
    markStorePreviewed();
    window.open(storeUrl(me.role === 'owner' ? me.uid : scope), '_blank', 'noopener');
}

/* ============================================================
   Sucursales
   ============================================================ */
/* Estados honestos de la lista: loading → ready | empty | error.
   Nunca se sustituyen datos demo por una colección vacía ni por un
   error: el checkout exige una sucursal real guardada y activa. */
let branchListState = 'loading';

function startBranchesListener() {
    if (!db) return;
    if (branchesUnsub) { branchesUnsub(); branchesUnsub = null; }
    branchListState = 'loading';
    adminBranches = [];
    fillBranchFilter();
    renderBranchesList();
    const tenant = scope;
    branchesUnsub = branchCol().onSnapshot(snap => {
        if (scope !== tenant) return;
        branchListState = snap.empty ? 'empty' : 'ready';
        adminBranches = snap.empty ? [] : snap.docs.map(d => ({ ...d.data(), id: d.id }));
        fillBranchFilter();
        renderBranchesList();
        renderActivationChecklist();
        if (!$('#view-reports').hidden) renderReports();
    }, err => {
        if (scope !== tenant) return;
        console.warn(AT("Sucursales:", "Branches:", "Unidades:"), err.code);
        branchListState = 'error';
        adminBranches = [];
        fillBranchFilter();
        renderBranchesList();
        window.PizzaGoAnalytics?.event('activation_blocked', { reason: 'branches_unavailable' });
    });
}

function fillBranchFilter() {
    const sel = $('#order-branch-filter');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = AT("<option value=\"\">Todas las sucursales</option>", "<option value=\"\">All branches</option>", "<option value=\"\">Todas as unidades</option>") +
        adminBranches.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    sel.value = cur;
}

function renderBranchesList() {
    const wrap = $('#branches-list');
    if (!wrap) return;
    if (branchListState === 'loading') {
        wrap.innerHTML = `${AT("<div class=\"empty-row\">Cargando sucursales…</div>", "<div class=\"empty-row\">Loading branches…</div>", "<div class=\"empty-row\">Carregando unidades…</div>")}`;
        return;
    }
    if (branchListState === 'error') {
        wrap.replaceChildren();
        const box = document.createElement('div'); box.className = 'empty-row';
        const message = document.createElement('p');
        message.textContent = AT('No se pudieron cargar tus sucursales. Lo que ves aquí no es la lista real.', 'Your branches could not be loaded. This is not the real list.', 'Não foi possível carregar suas unidades. Esta não é a lista real.');
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary';
        setAdminCopy(retry, () => AT('Reintentar', 'Retry', 'Tentar novamente'));
        retry.addEventListener('click', () => startBranchesListener());
        box.append(message, retry); wrap.replaceChildren(box); return;
    }
    if (!adminBranches.length) {
        wrap.replaceChildren();
        const box = document.createElement('div'); box.className = 'empty-row';
        const message = document.createElement('p');
        message.textContent = AT('Tu tienda todavía no tiene sucursales guardadas. El checkout exige al menos una sucursal activa para tomar pedidos. Usa “Nueva sucursal” o carga los ejemplos con el botón naranja de arriba.',
            'Your store has no saved branches yet. Checkout requires at least one active branch to take orders. Use “New branch” or load the examples with the button above.',
            'Sua loja ainda não tem unidades salvas. O checkout exige ao menos uma unidade ativa para receber pedidos. Use “Nova unidade” ou carregue os exemplos pelo botão acima.');
        box.append(message);
        wrap.replaceChildren(box);
        return;
    }
    wrap.innerHTML = adminBranches.map((b, i) => `
        <div class="menu-row ${b.active === false ? 'unavailable' : ''}" style="animation-delay:${Math.min(i * 40, 300)}ms">
            <div class="mr-thumb" style="background:var(--primary-soft);color:var(--primary)">${pgIcon('pin')}</div>
            <div class="mr-info">
                <b>${esc(b.name)}</b>
                <small>${esc(b.address || AT("Sin dirección", "No address", "Sem endereço"))} · ${esc(b.hours || AT("Sin horario", "No hours set", "Sem horário"))}${b.deliveryEnabled === true ? AT(" · <i class=\"fa-solid fa-motorcycle\"></i> Delivery ", " · <i class=\"fa-solid fa-motorcycle\"></i> Delivery ", " · <i class=\"fa-solid fa-motorcycle\"></i> Entrega ") + esc(moneyAdmin(Number(b.deliveryFee) || 0, configuredCurrency())) + AT(" · mín. ", " · min. ", " · mín. ") + esc(moneyAdmin(Number(b.deliveryMinOrder) || 0, configuredCurrency())) : ''}</small>
            </div>
            <span class="mr-price muted" style="font-size:.78rem">${esc(b.phone || '')}${AT("</span>\n            <label class=\"switch-row\" style=\"padding:0\" title=\"Activa\">\n                <input type=\"checkbox\" aria-label=\"", "</span>\n            <label class=\"switch-row\" style=\"padding:0\" title=\"Active\">\n                <input type=\"checkbox\" aria-label=\"", "</span>\n            <label class=\"switch-row\" style=\"padding:0\" title=\"Ativa\">\n                <input type=\"checkbox\" aria-label=\"")}${esc(AT('Sucursal activa: {name}', 'Branch active: {name}', 'Unidade ativa: {name}', { name: b.name || b.id }))}" data-bactive="${esc(b.id)}" ${b.active === false ? '' : 'checked'}><i class="sw"></i>
            </label>
            <div class="mr-actions">
                <button class="icon-btn" data-bedit="${esc(b.id)}${AT("\" title=\"Editar\"><i class=\"fa-solid fa-pen\"></i></button>\n                <button class=\"icon-btn\" data-bdel=\"", "\" title=\"Edit\"><i class=\"fa-solid fa-pen\"></i></button>\n                <button class=\"icon-btn\" data-bdel=\"", "\" title=\"Editar\"><i class=\"fa-solid fa-pen\"></i></button>\n                <button class=\"icon-btn\" data-bdel=\"")}${esc(b.id)}${AT("\" title=\"Eliminar\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>", "\" title=\"Delete\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>", "\" title=\"Excluir\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>\n            </div>\n        </div>")}`).join('');

    wrap.querySelectorAll('[data-bactive]').forEach(sw => sw.addEventListener('change', async () => {
        const tenant = scope, branchId = sw.dataset.bactive, next = sw.checked;
        if (!next) {
            const inFlight = openOrdersForBranch(branchId);
            if (inFlight.length && !(await confirmDialog({
                title: AT("Desactivar sucursal con pedidos abiertos", "Disable a branch with open orders", "Desativar unidade com pedidos abertos"),
                body: inFlight.length + AT(" pedido(s) abierto(s) usan esta sucursal. Se desactivará igual; los pedidos existentes conservan sus datos.", " open order(s) use this branch. It will still be disabled; existing orders keep their data.", " pedido(s) aberto(s) usam esta unidade. Ela será desativada mesmo assim; pedidos existentes mantêm seus dados."),
                confirmLabel: AT("Desactivar", "Disable", "Desativar")
            }))) { sw.checked = true; return; }
        }
        sw.disabled = true;
        try {
            await branchCol().doc(branchId).update({ active: next });
            toast(next ? AT("Sucursal activa", "Branch active", "Unidade ativa") : AT("Sucursal oculta en la tienda", "Branch hidden from the store", "Unidade oculta na loja"));
        } catch (err) {
            // Escritura fallida: el interruptor vuelve al valor persistido.
            if (scope === tenant) sw.checked = !next;
            toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true);
        } finally { sw.disabled = false; }
    }));
    wrap.querySelectorAll('[data-bedit]').forEach(b => b.addEventListener('click', () => {
        openBranchModal(adminBranches.find(x => x.id === b.dataset.bedit));
    }));
    wrap.querySelectorAll('[data-bdel]').forEach(b => b.addEventListener('click', async () => {
        const br = adminBranches.find(x => x.id === b.dataset.bdel);
        const inFlight = br ? openOrdersForBranch(br.id) : [];
        if (br && await confirmDialog({
            title: AT("Eliminar sucursal", "Delete branch", "Excluir unidade"),
            body: `${br.name} — ${inFlight.length ? AT(inFlight.length + " pedido(s) abierto(s) la usan; deberás reasignarlos manualmente. ", inFlight.length + " open order(s) use it; you will need to reassign them manually. ", inFlight.length + " pedido(s) aberto(s) a usam; será preciso reatribuí-los manualmente. ") : ''}${AT("los pedidos anteriores conservan su etiqueta.", "previous orders keep their label.", "pedidos anteriores mantêm sua identificação.")}`,
            confirmLabel: AT("Eliminar", "Delete", "Excluir")
        })) {
            branchCol().doc(b.dataset.bdel).delete()
                .then(() => toast(AT("Sucursal eliminada", "Branch deleted", "Unidade excluída")))
                .catch(err => toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true));
        }
    }));
}

const BRANCH_EDITOR_FIELDS = ['br-name', 'br-address', 'br-phone', 'br-hours', 'br-active', 'br-delivery', 'br-delivery-fee', 'br-delivery-min'];

function openBranchModal(b) {
    editingBranchId = b ? b.id : null;
    branchModalContext = adminMutationContext();
    setAdminCopy($('#bm-title'), () => b ? AT("Editar: ", "Edit: ", "Editar: ") + b.name : AT("Nueva sucursal", "New branch", "Nova unidade"));
    $('#br-name').value = b?.name || '';
    $('#br-address').value = b?.address || '';
    $('#br-phone').value = b?.phone || '';
    $('#br-hours').value = b?.hours || '';
    $('#br-active').checked = b ? b.active !== false : true;
    $('#br-delivery').checked = b ? b.deliveryEnabled === true : false;
    $('#br-delivery-fee').value = b?.deliveryFee ?? '';
    $('#br-delivery-min').value = b?.deliveryMinOrder ?? '';
    const deliveryFields = $('#br-delivery-fields'); if (deliveryFields) deliveryFields.hidden = !$('#br-delivery').checked;
    branchEditorBaseline = readFormState(BRANCH_EDITOR_FIELDS);
    openAdminModal($('#branch-modal'));
}

/* Importes de sucursal validados con el contrato compartido: nada de
   coerción silenciosa a cero ni valores no finitos. */
function branchMoney(input, label) {
    if (input === '' || input == null) return 0;
    const minor = window.PizzaGoCore.parseMoneyInput(input);
    if (minor === null) throw new Error(label);
    return minor / 100;
}
function openOrdersForBranch(branchId) {
    return currentOpenOrders.filter(o => o.branchId === branchId && ['pending_payment','pending_review','preparing','ready'].includes(o.status));
}

async function saveBranch() {
    const name=$('#br-name').value.trim(),button=$('#bm-save');if(button.disabled)return;
    if (!adminMutationCurrent(branchModalContext)) { staleMutationToast(); return; }
    if(!name||name.length>100){toast(AT("Escribe un nombre de hasta 100 caracteres", "Enter a name of up to 100 characters", "Digite um nome com até 100 caracteres"),true);return;}
    const address=$('#br-address').value.trim();
    if(!address||address.length>300){toast(AT("Escribe una dirección de recogida (hasta 300 caracteres); el checkout la muestra al cliente", "Enter a pickup address (up to 300 characters); checkout shows it to the customer", "Digite um endereço de retirada (até 300 caracteres); o checkout mostra ao cliente"),true);return;}
    const phoneDigits=$('#br-phone').value.replace(/\D/g,'');
    if($('#br-phone').value.trim()&&(phoneDigits.length<7||phoneDigits.length>15)){toast(AT("Teléfono de sucursal: 7 a 15 dígitos (o déjalo vacío)", "Branch phone: 7 to 15 digits (or leave empty)", "Telefone da unidade: 7 a 15 dígitos (ou deixe vazio)"),true);return;}
    const deliveryEnabled=$('#br-delivery').checked;
    let deliveryFee=0,deliveryMinOrder=0;
    if(deliveryEnabled){
        try{
            deliveryFee=branchMoney($('#br-delivery-fee').value,AT("Tarifa de entrega: importe inválido (0–10,000,000)", "Delivery fee: invalid amount (0–10,000,000)", "Taxa de entrega: valor inválido (0–10.000.000)"));
            deliveryMinOrder=branchMoney($('#br-delivery-min').value,AT("Pedido mínimo de entrega: importe inválido (0–10,000,000)", "Delivery minimum: invalid amount (0–10,000,000)", "Mínimo de entrega: valor inválido (0–10.000.000)"));
        }catch(error){toast(error.message,true);return;}
    }
    if(editingBranchId){
        const inFlight=openOrdersForBranch(editingBranchId);
        if(inFlight.length&&$('#br-active').checked===false&&!(await confirmDialog({title:AT("Desactivar sucursal con pedidos abiertos", "Disable a branch with open orders", "Desativar unidade com pedidos abertos"),body:inFlight.length+AT(" pedido(s) abierto(s) usan esta sucursal. Podrás reactivarla; los pedidos existentes conservan sus datos.", " open order(s) use this branch. You can re-enable it; existing orders keep their data.", " pedido(s) aberto(s) usam esta unidade. Você pode reativá-la; pedidos existentes mantêm seus dados."),confirmLabel:AT("Desactivar", "Disable", "Desativar")})))return;
        // Revalidación tras el confirm asíncrono.
        if (!adminMutationCurrent(branchModalContext)) { staleMutationToast(); return; }
    }
    const data={name,address,phone:phoneDigits.slice(0,15),hours:$('#br-hours').value.trim().slice(0,200),active:$('#br-active').checked,deliveryEnabled,deliveryFee,deliveryMinOrder,updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
    button.disabled=true;
    try{const ref=editingBranchId?branchCol().doc(editingBranchId):branchCol().doc();await ref.set(data,{merge:true});toast(editingBranchId?AT("Sucursal actualizada", "Branch updated", "Unidade atualizada"):AT("Sucursal creada", "Branch created", "Unidade criada"));closeModal();}catch(error){toast(error.message,true);}finally{button.disabled=false;}
}

async function seedBranchesToFirestore() {
    if (!(await confirmDialog({title:AT("Cargar ejemplos", "Load examples", "Carregar exemplos"),body:`${DEFAULT_BRANCHES.length}${AT(" sucursales de ejemplo se escribirán. ¿Continuar?", " example branches will be written. Continue?", " unidades de ejemplo serán gravadas. Continuar?")}`,confirmLabel:AT("Continuar", "Continue", "Continuar"),danger:false,icon:'fa-cloud-arrow-up'}))) return;
    const btn = $('#seed-branches-btn');
    btn.disabled = true;
    setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-spinner fa-spin\"></i> Sincronizando…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Syncing…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Sincronizando…"), true);
    try {
        const batch = db.batch();
        DEFAULT_BRANCHES.forEach(b => {
            const { id, ...rest } = b;
            batch.set(branchCol().doc(String(id)), rest);
        });
        await batch.commit();
        toast(AT("Sucursales de ejemplo cargadas", "Example branches loaded", "Unidades de exemplo carregadas"));
    } catch (err) {
        toast(AT("Error: ", "Error: ", "Erro: ") + err.message + (err.code === 'permission-denied' ? AT(" — publica las reglas (README).", " — publish the rules (README).", " — publique as regras (README).") : ''), true);
    } finally {
        btn.disabled = false;
        setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-cloud-arrow-up\"></i> Cargar ejemplos", "<i class=\"fa-solid fa-cloud-arrow-up\"></i> Load examples", "<i class=\"fa-solid fa-cloud-arrow-up\"></i> Carregar exemplos"), true);
    }
}

/* ============================================================
   Cupones (entradas type:'coupon' dentro de store.promos)
   Contrato en core.js (couponProblem): code ≤40 mayúsculas,
   percent 1–90 | fixed 0–10M, minSubtotal ≥0, label ≤80.
   uses/redeemedBy los mantiene el servidor (fulfill); el editor
   los conserva intactos al guardar.
   ============================================================ */
let editingCouponCode = null;
/* Uso autoritativo (contadores privados vía API dueño-autorizada): estados
   de carga/error explícitos; las definiciones públicas ya no llevan uses. */
let couponsUsage = { state: 'loading', rows: new Map(), at: 0 };
let couponsGeneration = 0;
function couponEntries() {
    const source = scope === 'demo' ? storeSettings.promos : myStore?.promos;
    return (Array.isArray(source) ? source : []).filter(p => p && typeof p === 'object' && p.type === 'coupon');
}
async function loadCouponsUsage() {
    const generation = ++couponsGeneration;
    couponsUsage = { ...couponsUsage, state: 'loading' };
    renderCoupons();
    try {
        const data = await adminApi('/api/checkout', { action: 'coupons', tenantId: scope });
        if (generation !== couponsGeneration) return;
        couponsUsage = { state: 'ready', rows: new Map(asList(data.usage).map(row => [String(row.code || '').toUpperCase(), row])), at: Date.now() };
    } catch (error) {
        if (generation !== couponsGeneration) return;
        couponsUsage = { state: 'error', rows: couponsUsage.rows, at: Date.now() };
        couponsUsage.error = error.message;
    }
    renderCoupons();
}
function couponUsageLine(c) {
    const code = String(c.code || '').toUpperCase();
    if (couponsUsage.state === 'loading') return AT('consultando uso…', 'checking usage…', 'verificando uso…');
    const row = couponsUsage.rows.get(code);
    if (!row) return '';
    const parts = [];
    if (row.maxUses != null) parts.push(row.uses + (row.reserved ? '+' + row.reserved : '') + '/' + row.maxUses + AT(' usos', ' uses', ' usos'));
    else if (row.uses) parts.push(row.uses + AT(' usos', ' uses', ' usos'));
    if (row.reserved) parts.push(row.reserved + AT(' en curso', ' in progress', ' em andamento'));
    if (row.oncePerUser === true) parts.push(row.distinctCustomers + AT(' cliente(s)', ' customer(s)', ' cliente(s)'));
    if (row.reconciliationRequired === true) parts.push(AT('⚠ por conciliar', '⚠ needs reconciliation', '⚠ a conciliar'));
    if (row.source === 'legacy') parts.push(AT('uso legado pendiente de migrar', 'legacy usage pending migration', 'uso legado pendente de migração'));
    return parts.join(' · ');
}
function couponValueLabel(c) {
    if (c.kind === 'percent') return `${Number(c.value)}%`;
    return moneyAdmin(Number(c.value) || 0, configuredCurrency());
}
function renderCoupons() {
    const wrap = $('#coupons-list');
    if (!wrap) return;
    const coupons = couponEntries();
    // La nota de error se mantiene como hermana de la lista: sustituir el
    // contenedor entero con innerHTML la destruía justo cuando importa.
    const children = [];
    if (couponsUsage.state === 'error') {
        const note = document.createElement('p');
        note.className = 'muted';
        note.setAttribute('role', 'status');
        setAdminCopy(note, () => AT('No se pudo consultar el uso real de los cupones. Las definiciones siguen vigentes.', 'Coupon usage could not be loaded. Definitions remain in force.', 'Não foi possível consultar o uso real dos cupons. As definições seguem válidas.'));
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary btn-sm';
        setAdminCopy(retry, () => AT('Reintentar', 'Retry', 'Tentar novamente'));
        retry.addEventListener('click', () => loadCouponsUsage());
        note.append(document.createTextNode(' '), retry);
        children.push(note);
    }
    if (!coupons.length) {
        if (children.length) { wrap.replaceChildren(...children); return; }
        const empty = document.createElement('p');
        empty.className = 'muted';
        setAdminCopy(empty, () => AT("Sin cupones todavía. Crea el primero y compártelo con tus clientes.", "No coupons yet. Create the first one and share it with your customers.", "Ainda não há cupons. Crie o primeiro e compartilhe com seus clientes."));
        wrap.replaceChildren(empty);
        return;
    }
    const list = document.createElement('div');
    list.innerHTML = coupons.map(c => {
        const code = esc(String(c.code || ''));
        const limits = [
            c.minSubtotal ? AT("mín. ", "min. ", "mín. ") + esc(moneyAdmin(Number(c.minSubtotal) || 0, configuredCurrency())) : '',
            c.expiresAt ? AT("vence ", "expires ", "vence ") + esc(couponExpiryInputValue(c.expiresAt)) : '',
            couponUsageLine(c),
            c.oncePerUser === true ? AT("1 por cliente", "1 per customer", "1 por cliente") : ''
        ].filter(Boolean).join(' · ');
        return `<div class="menu-row ${c.active === false ? 'unavailable' : ''}">
            <div class="mr-thumb" style="background:var(--primary-soft);color:var(--primary)">${pgIcon('tag')}</div>
            <div class="mr-info"><b>${code}</b>
                <small>${esc(couponValueLabel(c))}${c.label ? ' · ' + esc(String(c.label)) : ''}${limits ? '<br>' + limits : ''}</small>
            </div>
            <label class="switch-row" style="padding:0" title="${esc(AT('Activo', 'Active', 'Ativo'))}">
                <input type="checkbox" data-cactive="${code}" ${c.active === false ? '' : 'checked'}><i class="sw"></i>
            </label>
            <div class="mr-actions">
                <button class="icon-btn" data-cedit="${code}" title="${esc(AT('Editar', 'Edit', 'Editar'))}"><i class="fa-solid fa-pen"></i></button>
                <button class="icon-btn" data-cdel="${code}" title="${esc(AT('Eliminar', 'Delete', 'Excluir'))}" style="color:var(--red)"><i class="fa-solid fa-trash"></i></button>
            </div>
        </div>`;
    }).join('');
    children.push(list);
    wrap.replaceChildren(...children);
    list.querySelectorAll('[data-cactive]').forEach(sw => sw.addEventListener('change', () => toggleCoupon(sw.dataset.cactive, sw.checked, sw)));
    list.querySelectorAll('[data-cedit]').forEach(b => b.addEventListener('click', () => openCouponModal(couponEntries().find(c => String(c.code) === b.dataset.cedit))));
    list.querySelectorAll('[data-cdel]').forEach(b => b.addEventListener('click', async () => {
        const coupon = couponEntries().find(c => String(c.code) === b.dataset.cdel);
        if (coupon && await confirmDialog({title:AT("Eliminar cupón", "Delete coupon", "Excluir cupom"),body:`${AT("El cupón ", "Coupon ", "O cupom ")}${coupon.code}${AT(" se eliminará. Los pedidos anteriores conservan su descuento.", " will be deleted. Previous orders keep their discount.", " será excluído. Pedidos anteriores mantêm o desconto.")}`,confirmLabel:AT("Eliminar", "Delete", "Excluir")})) deleteCoupon(String(coupon.code));
    }));
}
/* Fecha de vencimiento como día de negocio de la tienda: el último instante
   del día seleccionado en la zona horaria del negocio. La ida y vuelta es
   estable (abrir→guardar→abrir nunca avanza la fecha) aunque el navegador
   del operador viva en otra zona. */
function couponExpiryFromInput(value) {
    if (!value) return null;
    const tz = storeTz();
    const dayStart = window.PizzaGoCore.tzDateFromInput(tz, value);
    if (!Number.isFinite(dayStart)) return null;
    return new Date(window.PizzaGoCore.tzNextDayStart(tz, dayStart) - 1).toISOString();
}
function couponExpiryInputValue(stored) {
    const ms = whenMs(stored);
    if (!ms) return '';
    return window.PizzaGoCore.businessDayKey(storeTz(), new Date(ms));
}
const COUPON_EDITOR_FIELDS = ['cm-code', 'cm-kind', 'cm-value', 'cm-min', 'cm-label', 'cm-expires', 'cm-maxuses', 'cm-once', 'cm-active'];
function openCouponModal(coupon) {
    editingCouponCode = coupon ? String(coupon.code) : null;
    couponModalContext = adminMutationContext();
    setAdminCopy($('#cm-title'), () => coupon ? AT("Editar cupón: ", "Edit coupon: ", "Editar cupom: ") + coupon.code : AT("Nuevo cupón", "New coupon", "Novo cupom"));
    $('#cm-code').value = coupon?.code || '';
    $('#cm-code').disabled = !!coupon;
    $('#cm-kind').value = coupon?.kind || 'percent';
    $('#cm-value').value = coupon?.value ?? '';
    $('#cm-min').value = coupon?.minSubtotal ?? '';
    $('#cm-label').value = coupon?.label || '';
    $('#cm-expires').value = couponExpiryInputValue(coupon?.expiresAt);
    $('#cm-maxuses').value = coupon?.maxUses ?? '';
    $('#cm-once').checked = coupon?.oncePerUser === true;
    $('#cm-active').checked = coupon ? coupon.active !== false : true;
    couponEditorBaseline = readFormState(COUPON_EDITOR_FIELDS);
    openAdminModal($('#coupon-modal'));
    $('#cm-code').focus();
}
function couponFormEntry() {
    const code = String($('#cm-code').value || '').trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) throw new Error(AT("Código: 1–40 caracteres, letras/números (sin espacios). Ej: PIZZA10", "Code: 1–40 characters, letters/numbers (no spaces). E.g. PIZZA10", "Código: 1–40 caracteres, letras/números (sem espaços). Ex: PIZZA10"));
    const kind = $('#cm-kind').value;
    const rawValue = Number($('#cm-value').value);
    if (kind === 'percent' && (!Number.isFinite(rawValue) || rawValue < 1 || rawValue > 90)) throw new Error(AT("Porcentaje del cupón: entre 1 y 90.", "Coupon percentage: between 1 and 90.", "Porcentagem do cupom: entre 1 e 90."));
    if (kind === 'fixed' && (!Number.isFinite(rawValue) || rawValue < 0 || rawValue > 10000000)) throw new Error(AT("Monto del cupón inválido.", "Invalid coupon amount.", "Valor do cupom inválido."));
    const minRaw = Number($('#cm-min').value);
    if ($('#cm-min').value !== '' && (!Number.isFinite(minRaw) || minRaw < 0 || minRaw > 10000000)) throw new Error(AT("Mínimo de compra inválido.", "Invalid purchase minimum.", "Mínimo de compra inválido."));
    const label = String($('#cm-label').value || '').trim();
    if (label.length > 80) throw new Error(AT("La descripción no puede superar 80 caracteres.", "The description cannot exceed 80 characters.", "A descrição não pode passar de 80 caracteres."));
    const expiresRaw = $('#cm-expires').value ? couponExpiryFromInput($('#cm-expires').value) : null;
    if ($('#cm-expires').value && !expiresRaw) throw new Error(AT("Fecha de vencimiento inválida.", "Invalid expiration date.", "Data de validade inválida."));
    const maxUsesRaw = $('#cm-maxuses').value === '' ? null : Number($('#cm-maxuses').value);
    if (maxUsesRaw !== null && (!Number.isSafeInteger(maxUsesRaw) || maxUsesRaw < 1)) throw new Error(AT("Usos máximos debe ser un entero ≥ 1.", "Maximum uses must be an integer ≥ 1.", "Usos máximos deve ser um inteiro ≥ 1."));
    const entry = { type: 'coupon', code, kind, value: kind === 'percent' ? Math.round(rawValue) : Math.round(rawValue * 100) / 100, minSubtotal: $('#cm-min').value === '' ? 0 : Math.round(minRaw * 100) / 100, label: label.slice(0, 80), active: $('#cm-active').checked };
    if (expiresRaw) entry.expiresAt = expiresRaw;
    if (maxUsesRaw !== null) entry.maxUses = maxUsesRaw;
    if ($('#cm-once').checked) entry.oncePerUser = true;
    if (globalThis.PizzaGoCore.couponProblem(entry)) throw new Error(AT("Datos del cupón inválidos.", "Invalid coupon data.", "Dados do cupom inválidos."));
    return entry;
}
async function saveCoupon() {
    const button = $('#cm-save');
    if (button.disabled) return;
    if (!adminMutationCurrent(couponModalContext)) { staleMutationToast(); return; }
    let entry;
    try { entry = couponFormEntry(); }
    catch (error) { toast(error.message, true); return; }
    const context = adminMutationContext();
    button.disabled = true;
    try {
        // Escritura CAS en el servidor: las ediciones concurrentes de cupones
        // y tarjetas ya no se pisan entre sí y los contadores quedan privados.
        await adminApi('/api/checkout', { action: 'promos', op: 'save-coupon', tenantId: context.tenant, entry });
        if (!adminMutationCurrent(context)) return;
        toast(AT(`✓ Cupón ${entry.code} guardado`, `✓ Coupon ${entry.code} saved`, `✓ Cupom ${entry.code} salvo`));
        closeModal();
        loadCouponsUsage();
    } catch (error) { toast(AT("Error: ", "Error: ", "Erro: ") + error.message, true); }
    finally { button.disabled = false; }
}
async function toggleCoupon(code, active, control) {
    const context = adminMutationContext();
    control.disabled = true;
    try {
        await adminApi('/api/checkout', { action: 'promos', op: 'toggle-coupon', tenantId: context.tenant, code, active });
        toast(active ? AT("Cupón activado", "Coupon enabled", "Cupom ativado") : AT("Cupón desactivado", "Coupon disabled", "Cupom desativado"));
    } catch (error) { if (adminMutationCurrent(context)) control.checked = !active; toast(AT("Error: ", "Error: ", "Erro: ") + error.message, true); }
    finally { control.disabled = false; }
}
async function deleteCoupon(code) {
    const context = adminMutationContext();
    try {
        await adminApi('/api/checkout', { action: 'promos', op: 'delete-coupon', tenantId: context.tenant, code });
        toast(AT("Cupón eliminado", "Coupon deleted", "Cupom excluído"));
        loadCouponsUsage();
    } catch (error) { toast(AT("Error: ", "Error: ", "Erro: ") + error.message, true); }
}

/* ============================================================
   GOD: cuentas de tiendas + licencias
   ============================================================ */
function startStoresListener() {
    if (!db || me?.role !== 'god') return;
    godStores=[];
    storesUnsub=startAdminPage('stores','accounts-more',rows=>{
        godStores=rows;renderAccounts();fillTenantPicker();
        if ($('#view-accounts')?.hidden === false) loadPrivateStoreProfiles(rows);
    });
}

function startAdminPage(collection,buttonId,render) {
    const state={cursor:null,more:true,busy:false,rows:[],buttonId,render};adminPages[collection]=state;
    const query=db.collection(collection).orderBy('createdAt','desc');state.query=query;
    return query.limit(50).onSnapshot(snap=>{
        if(adminPages[collection]!==state)return;
        const page=snap.docs.map(d=>({...d.data(),id:d.id}));
        state.rows=[...new Map([...state.rows,...page].map(row=>[row.id,row])).values()].sort((a,b)=>whenMs(b.createdAt)-whenMs(a.createdAt));
        if(!state.cursor){state.cursor=snap.docs.at(-1)||null;state.more=snap.size===50;}
        render(state.rows);const button=$('#'+buttonId);if(button){button.hidden=!state.more;button.disabled=state.busy;}
    },error=>toast(AT("No se pudo consultar ", "Could not load ", "Não foi possível consultar ")+collection+': '+error.code,true));
}

async function loadAdminPage(collection) {
    const state=adminPages[collection];if(!state||state.busy||!state.more||!state.cursor)return;
    state.busy=true;const button=$('#'+state.buttonId);if(button)button.disabled=true;
    try{
        const snap=await state.query.startAfter(state.cursor).limit(50).get();if(adminPages[collection]!==state)return;
        state.rows=[...new Map([...state.rows,...snap.docs.map(d=>({...d.data(),id:d.id}))].map(row=>[row.id,row])).values()].sort((a,b)=>whenMs(b.createdAt)-whenMs(a.createdAt));
        state.cursor=snap.docs.at(-1)||state.cursor;state.more=snap.size===50;state.render(state.rows);
    }catch(error){toast(AT("No se pudo cargar la página. Intenta de nuevo.", "Could not load the page. Try again.", "Não foi possível carregar a página. Tente novamente."),true);}finally{state.busy=false;if(button){button.disabled=false;button.hidden=!state.more;}}
}

async function loadPrivateStoreProfiles(stores) {
    if(me?.role!=='god')return;
    await Promise.all(stores.filter(store=>!privateStoreProfiles.has(store.id)).map(async store=>{
        privateStoreProfiles.set(store.id,null);
        try{const doc=await db.collection('storePrivate').doc(store.id).get();if(doc.exists)privateStoreProfiles.set(store.id,{ownerEmail:String(doc.data().ownerEmail||'')});}catch{privateStoreProfiles.delete(store.id);}
    }));
    if(me?.role==='god')renderAccounts();
}

function storeStatusOf(s) {
    if (s.status === 'suspended') return { label: AT("Suspendida", "Suspended", "Suspensa"), cls: 'st-cancelled' };
    const now = Date.now();
    const au = s.activeUntil ? whenMs(s.activeUntil) : NaN;
    if (!isNaN(au) && au > now) {
        return { label: `${AT("Pro · vence ", "Pro · expires ", "Pro · vence ")}${new Date(au).toLocaleDateString(adminLocale())}`, cls: 'st-ready' };
    }
    if (s.createdAt) {
        const created = s.createdAt.seconds ? s.createdAt.seconds * 1000 : Date.parse(s.createdAt);
        const bonus = Number(s.trialBonusDays || 0);
        const end = created + (TRIAL_DAYS + bonus) * 86400000;
        if (now < end) {
            const days = Math.ceil((end - now) / 86400000);
            return { label: `${AT("Prueba · ", "Trial · ", "Teste · ")}${days}d`, cls: days <= 7 ? 'st-pending' : 'st-preparing' };
        }
    }
    return { label: AT("Expirada", "Expired", "Expirada"), cls: 'st-pending_review' };
}

function renderAccounts() {
    const wrap = $('#accounts-list');
    if (!wrap) return;
    const q = ($('#accounts-search')?.value || '').toLowerCase();
    const list = godStores.filter(s =>
        !q || (s.storeName || '').toLowerCase().includes(q) || (privateStoreProfiles.get(s.id)?.ownerEmail || '').includes(q));
    setAdminCopy($('#accounts-count'), () => godStores.length === 1
        ? AT('1 tienda cargada', '1 store loaded', '1 loja carregada')
        : godStores.length ? AT('{count} tiendas cargadas', '{count} stores loaded', '{count} lojas carregadas', { count: godStores.length }) : '');
    if (!list.length) {
        wrap.innerHTML = `<div class="empty-row">${godStores.length ? AT("Sin resultados.", "No results.", "Nenhum resultado.") :
            AT("Aún no hay tiendas de usuarios. Comparte la landing para captar dueños.", "No stores yet. Share the homepage to reach restaurant owners.", "Ainda não há lojas. Compartilhe a página inicial para alcançar donos de restaurantes.")}</div>`;
        return;
    }
    wrap.innerHTML = list.map((s, i) => {
        const st = storeStatusOf(s);
        const wa = s.whatsapp ? String(s.whatsapp).replace(/\D/g, '') : '';
        return `
        <div class="account-row" style="animation-delay:${Math.min(i * 30, 300)}ms">
            <div class="mr-thumb" style="background:var(--primary-soft);color:var(--primary);font-weight:800">${esc((s.storeName || '?').charAt(0).toUpperCase())}</div>
            <div class="mr-info">
                <b>${esc(s.storeName || s.id)}</b>
                <small>${esc(privateStoreProfiles.get(s.id)?.ownerEmail || '')} ${s.whatsapp ? '· +' + esc(s.whatsapp) : ''}</small>
            </div>
            <span class="status-badge ${st.cls}">${esc(st.label)}</span>
            <div class="mr-actions">
                <button class="icon-btn" data-acc-view="${esc(s.id)}${AT("\" title=\"Abrir su panel (GOD MODE)\"><i class=\"fa-solid fa-user-lock\"></i></button>\n                <button class=\"icon-btn\" data-acc-store=\"", "\" title=\"Open their dashboard (platform admin)\"><i class=\"fa-solid fa-user-lock\"></i></button>\n                <button class=\"icon-btn\" data-acc-store=\"", "\" title=\"Abrir o painel (administrador da plataforma)\"><i class=\"fa-solid fa-user-lock\"></i></button>\n                <button class=\"icon-btn\" data-acc-store=\"")}${esc(s.id)}${AT("\" title=\"Ver su tienda online\"><i class=\"fa-solid fa-store\"></i></button>\n                <button class=\"icon-btn\" data-acc-wa=\"", "\" title=\"View their online store\"><i class=\"fa-solid fa-store\"></i></button>\n                <button class=\"icon-btn\" data-acc-wa=\"", "\" title=\"Ver a loja online\"><i class=\"fa-solid fa-store\"></i></button>\n                <button class=\"icon-btn\" data-acc-wa=\"")}${esc(s.id)}${AT("\" title=\"WhatsApp al dueño\" style=\"color:#22C55E\"><i class=\"fa-brands fa-whatsapp\"></i></button>\n                <button class=\"icon-btn\" data-acc-code=\"", "\" title=\"Message the owner on WhatsApp\" style=\"color:#22C55E\"><i class=\"fa-brands fa-whatsapp\"></i></button>\n                <button class=\"icon-btn\" data-acc-code=\"", "\" title=\"Falar com o dono pelo WhatsApp\" style=\"color:#22C55E\"><i class=\"fa-brands fa-whatsapp\"></i></button>\n                <button class=\"icon-btn\" data-acc-code=\"")}${esc(s.id)}${AT("\" title=\"Generar código de activación\" style=\"color:var(--primary)\"><i class=\"fa-solid fa-key\"></i></button>\n                <button class=\"icon-btn\" data-acc-susp=\"", "\" title=\"Generate activation code\" style=\"color:var(--primary)\"><i class=\"fa-solid fa-key\"></i></button>\n                <button class=\"icon-btn\" data-acc-susp=\"", "\" title=\"Gerar código de ativação\" style=\"color:var(--primary)\"><i class=\"fa-solid fa-key\"></i></button>\n                <button class=\"icon-btn\" data-acc-susp=\"")}${esc(s.id)}" title="${s.status === 'suspended' ? AT("Reactivar", "Reactivate", "Reativar") : AT("Suspender", "Suspend", "Suspender")}"
                    style="color:${s.status === 'suspended' ? 'var(--green)' : 'var(--red)'}">
                    <i class="fa-solid fa-${s.status === 'suspended' ? 'play' : 'ban'}"></i></button>
            </div>
        </div>`;
    }).join('');

    wrap.querySelectorAll('[data-acc-view]').forEach(b => b.addEventListener('click', () => {
        switchScope(b.dataset.accView);
    }));
    wrap.querySelectorAll('[data-acc-store]').forEach(b => b.addEventListener('click', () => {
        window.open(storeUrl(b.dataset.accStore), '_blank');
    }));
    wrap.querySelectorAll('[data-acc-wa]').forEach(b => b.addEventListener('click', () => {
        const s = godStores.find(x => x.id === b.dataset.accWa);
        const phone = (s?.whatsapp || '').replace(/\D/g, '');
        const msg = encodeURIComponent(`${AT("Hola! Te escribe el equipo de PizzaGo sobre tu tienda ", "Hi! The PizzaGo team is contacting you about your store ", "Olá! A equipe PizzaGo está entrando em contato sobre sua loja ")}${s?.storeName || ''}`);
        if (!phone) { toast(AT("Esta tienda no tiene un WhatsApp registrado", "This store has no WhatsApp number registered", "Esta loja não tem um número de WhatsApp cadastrado"), true); return; }
        window.open(`https://wa.me/${phone}?text=${msg}`, '_blank', 'noopener');
    }));
    wrap.querySelectorAll('[data-acc-code]').forEach(b => b.addEventListener('click', () => {
        openLicenseModal(b.dataset.accCode);
    }));
    wrap.querySelectorAll('[data-acc-susp]').forEach(b => b.addEventListener('click', async () => {
        const s = godStores.find(x => x.id === b.dataset.accSusp);
        const suspending = s?.status !== 'suspended';
        if (!(await confirmDialog({
            title: suspending ? AT("Suspender tienda", "Suspend store", "Suspender loja") : AT("Reactivar tienda", "Reactivate store", "Reativar loja"),
            body: suspending
                ? `${AT("¿Suspender \"", "Suspend \"", "Suspender \"")}${s.storeName}${AT("\"? Su tienda dejará de recibir pedidos.", "\"? Their store will stop accepting orders.", "\"? A loja deixará de receber pedidos.")}`
                : `${AT("¿Reactivar \"", "Reactivate \"", "Reativar \"")}${s.storeName}"?`,
            confirmLabel: suspending ? AT("Suspender", "Suspend", "Suspender") : AT("Reactivar", "Reactivate", "Reativar")
        }))) return;
        try {
            await db.collection('stores').doc(b.dataset.accSusp)
                .update({ status: suspending ? 'suspended' : 'active', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
            toast(suspending ? AT("Tienda suspendida", "Store suspended", "Loja suspensa") : AT("Tienda reactivada", "Store reactivated", "Loja reativada"));
        } catch (err) { toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true); }
    }));
}

/* ---- licencias ---- */
const LICENSE_PLANS = {
    mensual:    { label: 'Mensual · $49 USD/mes', get displayLabel() { return AT("Mensual · $49 USD/mes", "Monthly · USD 49/month", "Mensal · USD 49/mês"); },    days: 30 },
    trimestral: { label: 'Trimestral · 3 meses', get displayLabel() { return AT("Trimestral · 3 meses", "Quarterly · 3 months", "Trimestral · 3 meses"); },      days: 90 },
    semestral:  { label: 'Semestral · 6 meses', get displayLabel() { return AT("Semestral · 6 meses", "Half-year · 6 months", "Semestral · 6 meses"); },       days: 180 },
    anual:      { label: 'Anual · $490 USD/año', get displayLabel() { return AT("Anual · $490 USD/año", "Annual · USD 490/year", "Anual · USD 490/ano"); },      days: 365 }
};

function startLicensesListener() {
    if (!db || me?.role !== 'god') return;
    licenses=[];licensesUnsub=startAdminPage('licenses','licenses-more',rows=>{licenses=rows;renderLicensesTable();});
}

function openLicenseModal(storeId) {
    const modal = $('#license-modal');
    openAdminModal(modal);
    $('#lm-code').hidden = true;
    $('#gen-license-btn').hidden = false;
    modal.dataset.store = storeId || '';
    const s = godStores.find(x => x.id === storeId);
    $('#lm-store').textContent = s ? s.storeName || s.id : '—';
    $('#lm-store-wa').textContent = s?.whatsapp ? '+' + s.whatsapp : '';
}

function genCode() {
    const cs = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const blk = () => [...crypto.getRandomValues(new Uint8Array(4))].map(b => cs[b % cs.length]).join('');
    return `PG-${blk()}-${blk()}-${blk()}`;
}

async function generateLicense() {
    const modal = $('#license-modal');
    const planKey = $('#lm-plan').value;
    if (!['mensual', 'anual'].includes(planKey)) { toast(AT('Selecciona un plan mensual o anual', 'Select a monthly or annual plan', 'Selecione um plano mensal ou anual'), true); return; }
    const plan = LICENSE_PLANS[planKey];
    const code = genCode();
    const btn = $('#gen-license-btn');
    btn.disabled = true; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-spinner fa-spin\"></i> Generando…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Generating…", "<i class=\"fa-solid fa-spinner fa-spin\"></i> Gerando…"), true);
    try {
        await db.collection('licenses').doc(code).set({
            code,
            plan: planKey,
            durationDays: plan.days,
            priceLabel: plan.label,
            storeId: modal.dataset.store || null,
            status: 'unused',
            createdBy: me.email,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        $('#lm-code-val').textContent = code;
        $('#lm-code').hidden = false;
        $('#gen-license-btn').hidden = true;

        // WhatsApp al dueño con el código y las instrucciones
        const s = godStores.find(x => x.id === modal.dataset.store);
        const phone = (s?.whatsapp || '').replace(/\D/g, '');
        const msg = encodeURIComponent(
            `${AT("¡Gracias por pagar tu plan ", "Thank you for paying for your ", "Obrigado por pagar seu plano ")}${plan.displayLabel || plan.label}${AT(" en PizzaGo! 🍕\n\n", " plan on PizzaGo! 🍕\n\n", " na PizzaGo! 🍕\n\n")}` +
            `${AT("Tu código de activación:\n*", "Your activation code:\n*", "Seu código de ativação:\n*")}${code}*\n\n` +
            `${AT("Actívalo en tu panel → Ajustes → \"Ya pagué, tengo un código\".\nVigencia: ", "Activate it in your dashboard → Settings → \"I paid, I have a code\".\nValid for: ", "Ative no painel → Configurações → \"Já paguei, tenho um código\".\nValidade: ")}${plan.days}${AT(" días desde la activación.", " days from activation.", " dias a partir da ativação.")}`);
        const waBtn = $('#lm-wa-send');
        if (phone) {
            waBtn.href = `https://wa.me/${phone}?text=${msg}`;
            waBtn.hidden = false;
        } else {
            waBtn.hidden = true;
        }
        toast(AT("Código generado: ", "Code generated: ", "Código gerado: ") + code);
    } catch (err) {
        toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true);
    } finally {
        btn.disabled = false; setAdminCopy(btn, () => AT("<i class=\"fa-solid fa-bolt\"></i> Generar código", "<i class=\"fa-solid fa-bolt\"></i> Generate code", "<i class=\"fa-solid fa-bolt\"></i> Gerar código"), true);
    }
}

function renderLicensesTable() {
    const wrap = $('#licenses-list');
    if (!wrap) return;
    const q = ($('#licenses-search')?.value || '').toUpperCase();
    const list = licenses.filter(l => !q || l.id.includes(q) || (l.usedBy || '').includes(q));
    if (!list.length) {
        wrap.innerHTML = `${AT("<div class=\"empty-row\">Sin códigos todavía. Genera el primero arriba o desde Cuentas.</div>", "<div class=\"empty-row\">No codes yet. Generate one above or from Accounts.</div>", "<div class=\"empty-row\">Ainda não há códigos. Gere o primeiro acima ou em Contas.</div>")}`;
        return;
    }
    wrap.innerHTML = list.map((l, i) => {
        const st = l.status === 'active'
            ? { label: AT("Usado · ", "Used · ", "Usado · ") + (l.usedAt ? new Date(whenMs(l.usedAt)).toLocaleDateString(adminLocale()) : ''), cls: 'st-ready' }
            : { label: AT("Disponible", "Available", "Disponível"), cls: 'st-pending' };
        return `
        <div class="menu-row" style="animation-delay:${Math.min(i * 25, 250)}ms">
            <div class="mr-thumb" style="background:var(--primary-soft);color:var(--primary)"><i class="fa-solid fa-key"></i></div>
            <div class="mr-info"><b style="font-family:ui-monospace,monospace;letter-spacing:.06em">${esc(l.id)}</b>
                <small>${esc(LICENSE_PLANS[l.plan]?.displayLabel || l.priceLabel || l.plan)} ${l.usedBy ? '· ' + esc(l.usedBy) : ''}</small></div>
            <span class="status-badge ${st.cls}">${esc(st.label)}</span>
            <div class="mr-actions">
                <button class="icon-btn" data-lic-copy="${esc(l.id)}${AT("\" title=\"Copiar código\"><i class=\"fa-regular fa-copy\"></i></button>\n                ", "\" title=\"Copy code\"><i class=\"fa-regular fa-copy\"></i></button>\n                ", "\" title=\"Copiar código\"><i class=\"fa-regular fa-copy\"></i></button>\n                ")}${l.status === 'unused' ? `<button class="icon-btn" data-lic-del="${esc(l.id)}${AT("\" title=\"Eliminar\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>", "\" title=\"Delete\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>", "\" title=\"Excluir\" style=\"color:var(--red)\"><i class=\"fa-solid fa-trash\"></i></button>")}` : ''}
            </div>
        </div>`;
    }).join('');
    wrap.querySelectorAll('[data-lic-copy]').forEach(b => b.addEventListener('click', () => {
        copyTextToClipboard(b.dataset.licCopy).then(result => { if (result === 'copied') toast(AT("Código copiado", "Code copied", "Código copiado")); });
    }));
    wrap.querySelectorAll('[data-lic-del]').forEach(b => b.addEventListener('click', async () => {
        if (await confirmDialog({
            title: AT("Eliminar código", "Delete code", "Excluir código"),
            body: `${AT("¿Eliminar el código ", "Delete code ", "Excluir o código ")}${b.dataset.licDel}?`,
            confirmLabel: AT("Eliminar", "Delete", "Excluir")
        })) {
            db.collection('licenses').doc(b.dataset.licDel).delete()
                .then(() => toast(AT("Código eliminado", "Code deleted", "Código excluído")))
                .catch(err => toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true));
        }
    }));
}

/* ============================================================
   Agente IA (configuración por tienda)
   ============================================================ */
let agentTestLastResult = null;   // { ok, at } de la última prueba real del dueño

/* Estado del agente en tres niveles: guardado (interruptor), disponible
   (el servicio responde) y probado (el dueño hizo una prueba real esta
   sesión). Activar el interruptor nunca anuncia que fue guardado ni
   probado: el borrador se etiqueta como borrador. */
function aiUnsavedChanges() { return formStateChanged(aiBaseline, AI_FIELDS); }

function renderAiReadiness() {
    const box = $('#ai-readiness');
    if (!box) return;
    const enabled = $('#ai-enabled')?.checked === true;
    if (!enabled) {
        setAdminCopy(box, () => aiUnsavedChanges()
            ? AT('Interruptor desactivado sin guardar: los clientes siguen viendo el chat hasta que guardes.', 'Toggle disabled without saving: customers still see the chat until you save.', 'Interruptor desativado sem salvar: os clientes ainda veem o chat até salvar.')
            : AT('Agente desactivado: los clientes no ven el chat.', 'Agent disabled: customers do not see the chat.', 'Agente desativado: os clientes não veem o chat.'));
        return;
    }
    setAdminCopy(box, () => {
        const base = aiUnsavedChanges()
            ? AT('Activado en este borrador (todavía sin guardar). Guárdalo y pruébalo como cliente antes de depender de él.',
                'Enabled in this draft (not saved yet). Save it and test it as a customer before relying on it.',
                'Ativado neste rascunho (ainda não salvo). Salve e teste como cliente antes de depender dele.')
            : AT('Guardado y activado. El chat se muestra a tus clientes cuando el servicio de IA responde; pruébalo abajo antes de depender de él.',
                'Saved and enabled. Customers see the chat when the AI service responds; test it below before relying on it.',
                'Salvo e ativado. Os clientes veem o chat quando o serviço de IA responde; teste abaixo antes de depender dele.');
        if (!agentTestLastResult) return base;
        if (agentTestLastResult.ok) return base + ' ' + AT('Última prueba correcta: ', 'Last successful test: ', 'Último teste com sucesso: ') + new Date(agentTestLastResult.at).toLocaleTimeString(adminLocale());
        return base + ' ' + AT('La última prueba falló: revisa el proveedor o vuelve a intentar.', 'The last test failed: check the provider or retry.', 'O último teste falhou: confira o provedor ou tente novamente.');
    });
}

function fillAiConfigForm(force = false) {
    const remoteAi = remoteAiConfig();
    // El aviso de conflicto exige un cambio remoto REAL contra la copia con
    // la que se capturó la línea base: navegar entre vistas con un borrador
    // sucio nunca inventa una "versión guardada más reciente".
    const remoteChanged = aiBaselineRemote == null || canonicalRemoteMap(remoteAi) !== aiBaselineRemote;
    if (!force && formStateChanged(aiBaseline, AI_FIELDS)) {
        if (remoteChanged) showFormConflict('ai-conflict', true);
        return;
    }
    $('#ai-enabled').checked = remoteAi.enabled === true;
    $('#ai-name').value = remoteAi.name || '';
    $('#ai-persona').value = remoteAi.persona || 'amigable';
    $('#ai-welcome').value = remoteAi.welcome || '';
    aiBaseline = readFormState(AI_FIELDS);
    aiBaselineRemote = canonicalRemoteMap(remoteAi);
    showFormConflict('ai-conflict', false);
    renderAiReadiness();
    renderTelegramCard();
    renderChatsList();
    // WhatsApp de la tienda
    const wa = String(storeSettings.whatsapp || '').replace(/\D/g, '');
    setAdminCopy($('#ai-wa-num'), () => wa ? '+' + wa : AT("sin configurar", "not configured", "não configurado"));
    $('#ai-wa-test').href = wa ? `https://wa.me/${wa}` : '#';
    const tgOpen = $('#tg-open');
    if (tgOpen) tgOpen.href = myStore?.telegram?.username
        ? `https://t.me/${myStore.telegram.username}` : 'https://t.me';
}

async function saveAiConfig() {
    if (scope === 'demo') { toast(AT("El agente IA es para tiendas de usuarios", "The AI agent is available for registered stores", "O agente de IA está disponível para lojas cadastradas"), true); return; }
    const button = $('#ai-save-btn');
    if (button?.disabled) return;
    const context = adminMutationContext();
    const draft = {
        enabled: $('#ai-enabled').checked,
        name: $('#ai-name').value.trim() || AT("Asistente", "Assistant", "Assistente"),
        persona: $('#ai-persona').value,
        welcome: $('#ai-welcome').value.trim()
    };
    if (button) button.disabled = true;
    try {
        // Fusión con el mapa remoto conocido: los campos ajenos a este
        // formulario sobreviven al guardado (el mapa nunca se reemplaza
        // desde un borrador parcial).
        const merged = { ...remoteAiConfig(), ...draft };
        await db.collection('stores').doc(context.tenant).update({
            ai: merged, updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        if (!adminMutationCurrent(context)) return;
        // El guardado solo confirma la preferencia; la disponibilidad real la
        // confirma la prueba como cliente, no este botón.
        toast(draft.enabled
            ? AT("Agente guardado y activado. Haz una prueba como cliente para confirmar que responde.", "Agent saved and enabled. Run a customer test to confirm it responds.", "Agente salvo e ativado. Faça um teste como cliente para confirmar a resposta.")
            : AT("Agente IA desactivado", "AI agent disabled", "Agente de IA desativado"));
        aiBaseline = readFormState(AI_FIELDS);
        aiBaselineRemote = canonicalRemoteMap(merged);
        showFormConflict('ai-conflict', false);
        renderAiReadiness();
    } catch (err) { toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true); }
    finally { if (button) button.disabled = false; }
}

/* ---- telegram ---- */
function renderTelegramCard() {
    const tg = (scope !== 'demo' && myStore?.telegram) || {};
    const connected = tg.linked === true;
    $('#tg-status-connected').hidden = !connected;
    $('#tg-status-disconnected').hidden = connected;
    $('#tg-username').textContent = connected ? ('@' + (tg.username || '')) : '';
    $('#tg-token').value = '';
    if (!connected) hideTelegramDiagnostics();
}

/* Diagnóstico de Telegram (dueño-autorizado, sin enviar mensajes): estados
   configurado/conectado/operativo separados, webhook y actualizaciones
   pendientes. La prueba real la hace el dueño escribiendo a su bot. */
function hideTelegramDiagnostics() {
    const box = $('#tg-diagnostics');
    if (box) box.hidden = true;
}
async function renderTelegramDiagnostics() {
    const box = $('#tg-diagnostics');
    if (!box || scope === 'demo' || !me) return;
    box.hidden = false;
    setAdminCopy(box, () => AT('Consultando diagnóstico de Telegram…', 'Checking Telegram diagnostics…', 'Consultando diagnóstico do Telegram…'));
    const tenant = scope;
    try {
        const data = await adminApi('/api/integrations?tenantId=' + encodeURIComponent(tenant));
        if (tenant !== scope) return;
        const tg = data?.readiness?.telegram;
        if (!tg) { setAdminCopy(box, () => AT('Diagnóstico no disponible para esta tienda.', 'Diagnostics unavailable for this store.', 'Diagnóstico indisponível para esta loja.')); return; }
        const lines = [];
        lines.push(tg.connected === true ? AT('✓ Conectado', '✓ Connected', '✓ Conectado') : AT('✗ Sin conexión', '✗ Not connected', '✗ Sem conexão'));
        lines.push(tg.configured === true ? AT('✓ Credenciales guardadas', '✓ Credentials stored', '✓ Credenciais salvas') : tg.connected ? AT('… Credenciales no verificables ahora', '… Credentials not verifiable now', '… Credenciais não verificáveis agora') : AT('— Sin credenciales', '— No credentials', '— Sem credenciais'));
        if (tg.webhookOk === true) lines.push(AT('✓ Webhook registrado', '✓ Webhook registered', '✓ Webhook registrado'));
        else if (tg.webhookOk === false) lines.push(AT('✗ Webhook con problemas', '✗ Webhook has problems', '✗ Webhook com problemas'));
        if (tg.pendingUpdates != null && tg.pendingUpdates > 0) lines.push(tg.pendingUpdates + AT(' actualización(es) pendiente(s)', ' pending update(s)', ' atualização(ões) pendente(s)'));
        if (tg.lastError) lines.push(AT('Último error: ', 'Last error: ', 'Último erro: ') + tg.lastError);
        lines.push(tg.operational === true
            ? AT('Estado operativo: el bot recibió configuración completa. Pruébalo escribiéndole.', 'Operational: the bot has complete configuration. Test it by messaging it.', 'Operacional: o bot tem configuração completa. Teste escrevendo para ele.')
            : tg.operational === false ? AT('Estado operativo: NO confirmado — verifica los puntos anteriores.', 'Operational: NOT confirmed — check the points above.', 'Operacional: NÃO confirmado — verifique os pontos acima.')
            : AT('Estado operativo: sin verificar (usa la prueba real).', 'Operational: unverified (use a real test).', 'Operacional: não verificado (use um teste real).'));
        box.replaceChildren();
        const list = document.createElement('ul');
        list.style.cssText = 'margin:6px 0 0;padding-left:18px;font-size:.8rem';
        for (const line of lines) { const li = document.createElement('li'); setAdminCopy(li, () => line); list.append(li); }
        box.append(list);
    } catch (error) {
        if (tenant !== scope) return;
        setAdminCopy(box, () => AT('No se pudo consultar el diagnóstico: ', 'Diagnostics could not be loaded: ', 'Não foi possível consultar o diagnóstico: ') + error.message);
    }
}

async function tgSetup(action) {
    const token = $('#tg-token').value.trim();
    const btnId = action === 'connect' ? '#tg-connect-btn' : '#tg-disconnect-btn';
    const btn = $(btnId);
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> …';
    try {
        const idToken = await auth.currentUser.getIdToken(true);
        const res = await fetch('/api/tg-setup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken, token, action, agentId: scope })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.detail || data.error || AT("Error de conexión", "Connection error", "Erro de conexão"));
        if (action === 'connect') {
            // Reporta exactamente lo que la conexión verificó: token válido
            // (getMe) y webhook registrado. Nada más. No se anuncia que los
            // clientes ya pueden pedir: eso lo prueba una prueba real.
            toast(`Bot @${data.botUsername}${AT(" conectado: token verificado y webhook registrado. Envíale un mensaje real a tu bot para probarlo antes de anunciarlo.", " connected: token verified and webhook registered. Send your bot a real message to test it before announcing it.", " conectado: token verificado e webhook registrado. Envie uma mensagem real ao seu bot para testá-lo antes de anunciar.")}`);
            renderTelegramDiagnostics();
        } else {
            toast(AT("Bot desconectado", "Bot disconnected", "Bot desconectado"));
        }
        $('#tg-token').value = '';
    } catch (err) {
        toast('Telegram: ' + err.message, true);
    } finally {
        btn.disabled = false; btn.innerHTML = old;
    }
}
const connectTelegram = () => tgSetup('connect');
const disconnectTelegram = () => tgSetup('disconnect');

/* ---- conversaciones del agente (CRM) ---- */
function startChatsListener() {
    if (!db || scope === 'demo') return;
    // Reintento/suscripción repetida: la anterior siempre se retira primero.
    if (chatsUnsub) { chatsUnsub(); chatsUnsub = null; }
    const tenant = scope; chatsCursor = null; chatsMore = true; aiChats = [];
    chatsListState = 'loading';
    renderChatsList(); syncMoreButtons();
    chatsUnsub = db.collection('aiChats').where('tenantId','==',tenant).orderBy('updatedAt','desc').limit(40).onSnapshot(snap=>{
        if (scope!==tenant) return;
        chatsListState = 'ready';
        const page=snap.docs.map(d=>({...d.data(),id:d.id}));
        aiChats=[...new Map([...aiChats,...page].map(c=>[c.id,c])).values()].sort((a,b)=>whenMs(b.updatedAt)-whenMs(a.updatedAt));
        if (!chatsCursor) {chatsCursor=snap.docs.at(-1)||null;chatsMore=snap.size===40;}
        renderChatsList();syncMoreButtons();
    },error=>{
        if (scope!==tenant) return;
        // Lectura fallida ≠ "sin conversaciones": estado de error explícito con
        // reintento, conservando el historial ya cargado si existe.
        chatsListState = 'error';
        renderChatsList();
        toast(AT("No se pudieron cargar las conversaciones: ", "Could not load conversations: ", "Não foi possível carregar as conversas: ")+error.code,true);
    });
}

async function loadMoreChats() {
    if (chatsBusy||!chatsMore||!chatsCursor) return;
    chatsBusy=true;syncMoreButtons();const tenant=scope;
    try {
        const snap=await db.collection('aiChats').where('tenantId','==',tenant).orderBy('updatedAt','desc').startAfter(chatsCursor).limit(40).get();
        if(tenant!==scope)return;
        aiChats=[...new Map([...aiChats,...snap.docs.map(d=>({...d.data(),id:d.id}))].map(c=>[c.id,c])).values()].sort((a,b)=>whenMs(b.updatedAt)-whenMs(a.updatedAt));
        chatsCursor=snap.docs.at(-1)||chatsCursor;chatsMore=snap.size===40;renderChatsList();
    } catch(error){toast(AT("No se pudo cargar más historial", "Could not load more history", "Não foi possível carregar mais histórico"),true);} finally{chatsBusy=false;syncMoreButtons();}
}

const CHANEL_ICONS = { web: 'fa-desktop', telegram: 'fa-telegram' };

function renderChatsList() {
    const wrap = $('#ai-chats-list');
    if (!wrap) return;
    // Estados honestos: cargando, vacío confirmado, error con reintento.
    // El historial ya cargado sigue visible sobre la nota de error.
    if (chatsListState === 'loading' && !aiChats.length) {
        wrap.innerHTML = `<div class="empty-row">${esc(AT('Cargando conversaciones…', 'Loading conversations…', 'Carregando conversas…'))}</div>`;
        return;
    }
    const children = [];
    if (chatsListState === 'error') {
        const note = document.createElement('p');
        note.className = 'muted';
        note.setAttribute('role', 'status');
        setAdminCopy(note, () => AT('No se pudo confirmar la lista de conversaciones.', 'The conversation list could not be confirmed.', 'Não foi possível confirmar a lista de conversas.'));
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-secondary btn-sm';
        setAdminCopy(retry, () => AT('Reintentar', 'Retry', 'Tentar novamente'));
        retry.addEventListener('click', () => startChatsListener());
        note.append(document.createTextNode(' '), retry);
        children.push(note);
    }
    if (!aiChats.length) {
        if (chatsListState === 'ready') {
            const empty = document.createElement('div');
            empty.className = 'empty-row';
            setAdminCopy(empty, () => AT('Sin conversaciones todavía. Comparte tu tienda: el agente registra aquí cada chat y los pedidos que pidan confirmar.', 'No conversations yet. Share your store: the agent records chats and order requests here.', 'Ainda não há conversas. Compartilhe sua loja: o agente registra aqui as conversas e os pedidos de confirmação.'));
            children.push(empty);
        }
        wrap.replaceChildren(...children);
        return;
    }
    const list = document.createElement('div');
    list.innerHTML = aiChats.map((c, i) => {
        const ch = c.channel === 'telegram' ? 'fa-brands fa-telegram' : 'fa-solid fa-desktop';
        const last = asList(c.messages).slice(-1)[0];
        const placed = c.stage === 'order_placed';
        const when = c.updatedAt ? new Date(whenMs(c.updatedAt)).toLocaleString(adminLocale(), {
            day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        return `
        <div class="menu-row ${placed ? 'chat-placed' : ''}" style="animation-delay:${Math.min(i * 25, 250)}ms">
            <div class="mr-thumb" style="background:${placed ? 'var(--green-soft)' : 'var(--primary-soft)'};color:${placed ? 'var(--green)' : 'var(--primary)'}">
                <i class="${ch}"></i></div>
            <div class="mr-info">
                <b>${esc(c.customerName || c.telegramUserName || AT("Cliente", "Customer", "Cliente"))} ${placed ? AT("· <span style=\"color:var(--green)\">¡quiere ordenar!</span>", "· <span style=\"color:var(--green)\">wants to order!</span>", "· <span style=\"color:var(--green)\">quer fazer um pedido!</span>") : ''}
                    ${c.customerPhone ? '· ' + esc(c.customerPhone) : ''}</b>
                <small>${esc((last && last.content || '').slice(0, 80))}</small>
            </div>
            <span class="mr-price muted" style="font-size:.72rem">${when}</span>
            <div class="mr-actions">
                <button class="icon-btn" data-chat-open="${esc(c.id)}${AT("\" title=\"Ver conversación\"><i class=\"fa-regular fa-comments\"></i></button>\n                ", "\" title=\"View conversation\"><i class=\"fa-regular fa-comments\"></i></button>\n                ", "\" title=\"Ver conversa\"><i class=\"fa-regular fa-comments\"></i></button>\n                ")}${c.customerPhone ? `<button class="icon-btn" data-chat-wa="${esc(c.id)}" title="WhatsApp" style="color:#22C55E"><i class="fa-brands fa-whatsapp"></i></button>` : ''}
                ${placed ? `<button class="btn btn-primary btn-sm" data-chat-order="${esc(c.id)}${AT("\"><i class=\"fa-solid fa-plus\"></i> Crear pedido</button>", "\"><i class=\"fa-solid fa-plus\"></i> Create order</button>", "\"><i class=\"fa-solid fa-plus\"></i> Criar pedido</button>")}` : ''}
            </div>
        </div>`;
    }).join('');
    children.push(list);
    wrap.replaceChildren(...children);
    list.querySelectorAll('[data-chat-open]').forEach(b => b.addEventListener('click', () => {
        openChatModal(aiChats.find(c => c.id === b.dataset.chatOpen));
    }));
    list.querySelectorAll('[data-chat-wa]').forEach(b => b.addEventListener('click', () => {
        const c = aiChats.find(x => x.id === b.dataset.chatWa);
        const phone = String(c?.customerPhone || '').replace(/\D/g, '');
        window.open(`https://wa.me/${phone}`, '_blank');
    }));
    list.querySelectorAll('[data-chat-order]').forEach(b => b.addEventListener('click', () => {
        createOrderFromChat(aiChats.find(c => c.id === b.dataset.chatOrder));
    }));
}

/* Prerrequisitos reales de conversión: carrito no vacío, sucursal elegida y
   datos de contacto del cliente. El botón se habilita solo con ellos. */
function chatConversionReady(c) {
    const cart = asList(c?.cart);
    const hasContact = String(c?.customerName || '').trim().length >= 2 && String(c?.customerPhone || '').replace(/\D/g, '').length >= 7;
    return { hasCart: cart.length > 0, hasContact, branchSelected: !!(c?._convertBranchId) };
}

function openChatModal(c) {
    if (!c) return;
    $('#chat-modal').dataset.chatId = c.id;
    setAdminCopy($('#chatm-title'), () => AT("Conversación · ", "Conversation · ", "Conversa · ") + (c.customerName || c.telegramUserName || AT("Cliente", "Customer", "Cliente")));
    const log = asList(c.messages).map(m => `
        <div class="chat-msg ${m.role === 'assistant' ? 'them' : 'me'}">${esc(m.content)}</div>`).join('');
    // Importes canónicos en unidades menores con moneda registrada (o la de la
    // tienda como estimación); variantes, opciones, cantidades y notas. El
    // total se etiqueta como estimación: el servidor represaría al convertir.
    const chatCurrency = validCurrency(c.currency) || configuredCurrency();
    const cartRows = asList(c.cart).map(i => {
        const unit = itemUnitPrice(i);
        const line = itemTotal(i);
        return `<div class="om-item"><div><b>${itemQuantity(i)}× ${esc(i.name)}</b><small>${esc(i.size || '')}${itemOptions(i) ? ' · ' + esc(itemOptions(i)) : ''}${i.notes ? ' · ' + esc(i.notes) : ''}</small></div>
        <b>${esc(unit === null ? AT('Precio no registrado', 'Price not recorded', 'Preço não registrado') : moneyAdmin(line, chatCurrency))}</b></div>`;
    });
    const cartHasKnown = cartRows.length && asList(c.cart).every(i => itemTotal(i) !== null);
    const cartTotal = cartHasKnown ? asList(c.cart).reduce((sum, i) => sum + itemTotal(i), 0) : null;
    const channel = c.channel === 'telegram' ? AT('Telegram', 'Telegram', 'Telegram') : AT('Web (agente)', 'Web (agent)', 'Web (agente)');
    const stageLabels = { new: AT('Nueva', 'New', 'Nova'), browsing: AT('Navegando', 'Browsing', 'Navegando'), order_placed: AT('Quiere ordenar', 'Wants to order', 'Quer pedir'), converted: AT('Convertida en pedido', 'Converted to order', 'Convertida em pedido') };
    const infoHtml = `<div class="om-sec"><h4>${esc(AT('Cliente · Canal', 'Customer · Channel', 'Cliente · Canal'))}</h4>
        <p class="om-meta"><b>${esc(c.customerName || c.telegramUserName || '—')}</b> · ${esc(c.customerPhone || AT('sin teléfono', 'no phone', 'sem telefone'))}<br>
        ${esc(AT('Canal', 'Channel', 'Canal'))}: <b>${esc(channel)}</b> · ${esc(AT('Etapa', 'Stage', 'Etapa'))}: <b>${esc(stageLabels[c.stage] || String(c.stage || '—'))}</b>
        ${c.orderId ? `<br>${esc(AT('Pedido convertido', 'Converted order', 'Pedido convertido'))}: <b>${esc(c.orderId)}</b>` : ''}</p></div>`;
    const cartHtml = cartRows.length ? `${AT("\n        <div class=\"om-sec\"><h4>Carrito propuesto</h4>\n        ", "\n        <div class=\"om-sec\"><h4>Proposed cart</h4>\n        ", "\n        <div class=\"om-sec\"><h4>Carrinho proposto</h4>\n        ")}${cartRows.join('')}
        <div class="om-total"><span>${esc(AT('Total estimado', 'Estimated total', 'Total estimado'))}</span><span>${esc(cartTotal === null ? AT('Importes por confirmar en el servidor', 'Amounts to be confirmed by the server', 'Valores a confirmar no servidor') : moneyAdmin(cartTotal, chatCurrency))}</span></div></div>` : '';
    $('#chatm-body').innerHTML = `${infoHtml}<div class="chat-log chat-log-static">${log}</div>${cartHtml}`;
    const ready = chatConversionReady(c);
    const convertible = c.stage !== 'converted' && ready.hasCart && ready.hasContact;
    const reason = !convertible
        ? (c.stage === 'converted' ? AT('Ya tiene un pedido convertido.', 'Already converted to an order.', 'Já foi convertida em um pedido.')
            : !ready.hasCart ? AT('Sin carrito propuesto.', 'No proposed cart.', 'Sem carrinho proposto.')
            : AT('Faltan nombre o teléfono del cliente.', 'Customer name or phone is missing.', 'Faltam nome ou telefone do cliente.'))
        : '';
    $('#chatm-foot').innerHTML = `${c.orderId && orders.some(o => o.id === c.orderId) ? `<button class="btn btn-secondary" id="chat-open-order">${esc(AT('Ver pedido convertido', 'View converted order', 'Ver pedido convertido'))}</button>` : ''}${AT("<label for=\"chat-convert-branch\">Sucursal</label><select id=\"chat-convert-branch\"><option value=\"\">Selecciona</option>", "<label for=\"chat-convert-branch\">Branch</label><select id=\"chat-convert-branch\"><option value=\"\">Select</option>", "<label for=\"chat-convert-branch\">Filial</label><select id=\"chat-convert-branch\"><option value=\"\">Selecione</option>")}${adminBranches.filter(b=>b.active!==false).map(b=>`<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}${AT("</select><button class=\"btn btn-primary\" id=\"chat-convert\">Crear pedido</button><button class=\"btn btn-secondary\" id=\"chatm-close2\">Cerrar</button>", "</select><button class=\"btn btn-primary\" id=\"chat-convert\">Create order</button><button class=\"btn btn-secondary\" id=\"chatm-close2\">Close</button>", "</select><button class=\"btn btn-primary\" id=\"chat-convert\">Criar pedido</button><button class=\"btn btn-secondary\" id=\"chatm-close2\">Fechar</button>")}<p class="muted" id="chat-convert-note" role="status" style="margin:6px 0 0;font-size:.78rem"></p>`;
    $('#chat-open-order')?.addEventListener('click', () => openOrderModal(c.orderId));
    const convertBtn = $('#chat-convert');
    if (!convertible) { convertBtn.disabled = true; setAdminCopy($('#chat-convert-note'), () => reason); }
    else convertBtn.addEventListener('click', () => createOrderFromChat(c));
    $('#chat-convert-branch').addEventListener('change', e => { c._convertBranchId = e.target.value; });
    if (c._convertBranchId) $('#chat-convert-branch').value = c._convertBranchId;
    $('#chatm-close2').addEventListener('click', closeModal);
    openAdminModal($('#chat-modal'));
}

/* convierte una conversación confirmada en pedido real: antes de escribir
   se pide cotización fresca al servidor y se muestra cualquier cambio */
async function createOrderFromChat(c) {
    if (!c || c._converting) return;
    const ready = chatConversionReady(c);
    if (!ready.hasCart || !ready.hasContact) { openChatModal(c); return; }
    const branchId = $('#chat-convert-branch')?.value || orderBranchFilter;
    const branch = adminBranches.find(b=>b.id===branchId&&b.active!==false);
    if (!branch) { openChatModal(c); toast(AT("Selecciona la sucursal para este pedido", "Select a branch for this order", "Selecione a filial para este pedido"),true); return; }
    c._converting = true;
    const button = $('#chat-convert'); if (button) button.disabled = true;
    const tenant = scope;
    try {
        const quote = await adminApi('/api/checkout', { action: 'quote', tenantId: tenant, items: c.cart, branchId: branch.id });
        if (scope !== tenant) return;
        const fresh = quote?.quote || quote;
        const confirmed = await confirmDialog({
            title: AT('Crear pedido de esta conversación', 'Create order from this conversation', 'Criar pedido desta conversa'),
            body: AT('Total fresco del servidor: ', 'Fresh server total: ', 'Total novo do servidor: ') + (fresh?.totalMinor != null ? moneyAdmin(fresh.totalMinor / 100, validCurrency(fresh.currency) || configuredCurrency()) : '—') +
                AT('. La conversión final represaría y validaría disponibilidad otra vez. ¿Continuar?', '. Final conversion re-prices and re-validates availability once more. Continue?', '. A conversão final repete o preço e valida a disponibilidade de novo. Continuar?'),
            confirmLabel: AT('Crear pedido', 'Create order', 'Criar pedido'), danger: false, icon: 'fa-cart-plus'
        });
        if (!confirmed) return;
        await adminApi('/api/checkout',{action:'convert-chat',sessionId:c.id,branchId:branch.id});
        closeModal();
        toast(AT("Pedido creado o recuperado de esta conversación", "Order created or recovered from this conversation", "Pedido criado ou recuperado desta conversa"));
    } catch(error){toast(error.message,true);}
    finally{c._converting=false; const btn=$('#chat-convert'); if (btn && chatConversionReady({...c, _convertBranchId: branchId}).hasCart) btn.disabled=false;}
}

/* ---- chat de prueba del agente (en la vista IA) ---- */
const agentTestStates = new Map();
let displayedAgentTestState = null;

function currentAgentTestKey() {
    return me?.uid && scope && scope !== 'demo' ? JSON.stringify([me.uid, scope]) : null;
}

function getAgentTestState() {
    const key = currentAgentTestKey();
    if (!key) return null;
    if (!agentTestStates.has(key)) {
        const storageKey = 'pg_admin_ai_test:' + key;
        let saved;
        try { saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { /* Storage can be disabled. */ }
        const sessionId = /^[A-Za-z0-9_-]{16,180}$/.test(saved?.sessionId || '') ? saved.sessionId : null;
        const pending = sessionId && typeof saved?.pending?.message === 'string' && saved.pending.message.trim() && saved.pending.message.length <= 1200
            && /^[A-Za-z0-9_-]{16,100}$/.test(saved.pending.requestId || '') ? saved.pending : null;
        agentTestStates.set(key, { key, storageKey, tenantId: scope, sessionId, pending, busy: false, turns: [], draft: pending?.message || '' });
    }
    return agentTestStates.get(key);
}

function persistAgentTestState(state) {
    try { sessionStorage.setItem(state.storageKey, JSON.stringify({ sessionId: state.sessionId, pending: state.pending })); } catch { /* In-memory continuity still works. */ }
}

function renderAgentTestState(state) {
    if (state !== displayedAgentTestState || state?.key !== currentAgentTestKey()) return;
    const log = $('#ai-test-log');
    if (!log) return;
    log.textContent = '';
    const bubble = (kind, text) => {
        const element = document.createElement('div');
        element.className = 'chat-msg ' + kind;
        element.textContent = text;
        log.appendChild(element);
    };
    for (const turn of state.turns) {
        bubble('me', turn.message);
        if (turn.reply) bubble('them', turn.reply);
        if (turn.error) bubble('them', '⚠ ' + AT('No se pudo confirmar la respuesta. Reenvía el mismo mensaje para reintentar.', 'The response could not be confirmed. Send the same message again to retry.', 'Não foi possível confirmar a resposta. Envie a mesma mensagem novamente para tentar outra vez.'));
    }
    if (state.busy) bubble('them typing', '…');
    const submit = $('#ai-test-form')?.querySelector?.('[type="submit"]');
    if (submit) submit.disabled = state.busy;
    log.scrollTop = log.scrollHeight;
}

function syncAgentTestView() {
    const state = getAgentTestState();
    const input = $('#ai-test-input');
    if (state !== displayedAgentTestState) {
        if (displayedAgentTestState && input) displayedAgentTestState.draft = input.value;
        displayedAgentTestState = state;
        if (input) input.value = state?.draft || '';
    }
    if (state) renderAgentTestState(state);
    else {
        const log = $('#ai-test-log');
        if (log) log.textContent = '';
        const submit = $('#ai-test-form')?.querySelector?.('[type="submit"]');
        if (submit) submit.disabled = false;
    }
}

window.addEventListener?.('pizzago:admin-language-change', () => {
    if (displayedAgentTestState) renderAgentTestState(displayedAgentTestState);
});

async function sendAgentTest(text) {
    const message = String(text || '').trim().slice(0, 1200);
    if (!message || !currentAgentTestKey()) return;
    syncAgentTestView();
    const state = displayedAgentTestState;
    if (state.busy) return;
    state.sessionId ||= crypto.randomUUID();
    const requestId = state.pending?.message === message ? state.pending.requestId : crypto.randomUUID();
    state.pending = { message, requestId };
    state.busy = true;
    state.draft = '';
    let turn = state.turns.find(value => value.requestId === requestId);
    if (!turn) {
        turn = { message, requestId };
        state.turns.push(turn);
        state.turns = state.turns.slice(-30);
    }
    turn.error = false;
    persistAgentTestState(state);
    $('#ai-test-input').value = '';
    renderAgentTestState(state);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 65000);
    try {
        const res = await fetch('/api/ai-chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ mode: 'customer', message, storeId: state.tenantId, sessionId: state.sessionId, requestId })
        });
        const data = await res.json();
        if (!res.ok || typeof data.message !== 'string' || !data.message.trim()) throw new Error('ai_unavailable');
        turn.reply = data.message;
        state.pending = null;
        agentTestLastResult = { ok: true, at: Date.now() };
        persistAgentTestState(state);
    } catch {
        // An interrupted response may already be durable; retry the same ID.
        turn.error = true;
        agentTestLastResult = { ok: false, at: Date.now() };
        if (state === displayedAgentTestState && state.key === currentAgentTestKey() && !$('#ai-test-input').value) $('#ai-test-input').value = message;
        if (!state.draft) state.draft = message;
    } finally {
        clearTimeout(timeout);
        state.busy = false;
        renderAgentTestState(state);
        renderAiReadiness();
    }
}

/* ============================================================
   Copiloto IA del dueño
   ============================================================ */
function initCopilotGreeting() {
    const log = $('#copilot-log');
    if (!log || log.children.length || scope === 'demo') return;
    log.insertAdjacentHTML('beforeend', copilotBubble('assistant',
        adminCopilotGreeting()));
    if (log.lastElementChild) log.lastElementChild.dataset.adminGreeting = 'true';
}

function adminCopilotGreeting() {
    return AT('¡Hola{store}! 👋 Soy tu copiloto: puedo crear productos, armar tu menú completo, escribir descripciones, configurar promos, horarios y sucursales. Pídeme por ejemplo "arma mi menú completo de pizzería".',
        'Hello{store}! 👋 I am your copilot. I can create products, build your menu, write descriptions, and configure promotions, hours and branches. To start, try "build my full pizza menu".',
        'Olá{store}! 👋 Sou seu copiloto. Posso criar produtos, montar seu cardápio, escrever descrições e configurar promoções, horários e unidades. Para começar, peça "monte meu cardápio completo de pizzaria".', { store: myStoreName() ? ', ' + myStoreName() : '' });
}

/* Cierra la conversación visible: identidad o tienda cambiaron. Aborta la
   solicitud en vuelo y borra historial, borrador y tarjetas pendientes para
   que ninguna sesión herede contexto de otra. */
function resetCopilotSession() {
    copilotAbort?.abort();
    copilotAbort = null;
    copilotSessions = new Map();
    const log = $('#copilot-log');
    if (log) log.innerHTML = '';
    $('#copilot-typing')?.remove();
    const input = $('#copilot-input');
    if (input) input.value = '';
    const send = $('#copilot-send');
    if (send) send.disabled = false;
}

function copilotBubble(role, text) {
    return `<div class="chat-msg ${role === 'assistant' ? 'them' : 'me'}">${esc(text)}</div>`;
}

function copilotSessionKey() {
    return me?.uid && scope && scope !== 'demo' ? me.uid + '|' + scope : null;
}

function copilotSession() {
    const key = copilotSessionKey();
    if (!key) return null;
    let session = copilotSessions.get(key);
    if (!session) { session = { history: [], busy: false, generation: 0 }; copilotSessions.set(key, session); }
    return session;
}

async function sendCopilot(text) {
    if (scope === 'demo') { toast(AT("El copiloto es para tiendas de usuarios", "The copilot is available for registered stores", "O copiloto está disponível para lojas cadastradas"), true); return; }
    const message = String(text || '').trim();
    if (!message) return;
    const session = copilotSession();
    if (!session || session.busy) return;
    const sessionKey = copilotSessionKey();
    const requestGeneration = ++session.generation;
    const isCurrent = () => copilotSessionKey() === sessionKey && session.generation === requestGeneration;
    session.busy = true;
    const log = $('#copilot-log');
    $('#copilot-input').value = '';
    log.insertAdjacentHTML('beforeend', copilotBubble('user', message));
    log.scrollTop = log.scrollHeight;
    $('#copilot-send').disabled = true;
    log.insertAdjacentHTML('beforeend', `${AT("<div class=\"chat-msg them typing\" id=\"copilot-typing\">Pensando…</div>", "<div class=\"chat-msg them typing\" id=\"copilot-typing\">Thinking…</div>", "<div class=\"chat-msg them typing\" id=\"copilot-typing\">Pensando…</div>")}`);
    log.scrollTop = log.scrollHeight;
    copilotAbort?.abort();
    const controller = new AbortController();
    copilotAbort = controller;
    try {
        // el copiloto exige idToken del dueño (uid == storeId) verificado en el servidor
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch('/api/ai-chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
                mode: 'copilot',
                message,
                history: session.history.slice(-8),
                storeId: scope,
                idToken
            })
        });
        const data = await res.json();
        if (!isCurrent()) return;
        $('#copilot-typing')?.remove();
        if (!res.ok) throw new Error(data.detail || data.error || AT("El copiloto no está disponible", "The copilot is unavailable", "O copiloto está indisponível"));
        session.history.push({ role: 'user', content: message }, { role: 'assistant', content: data.reply });
        if (session.history.length > 30) session.history = session.history.slice(-30);
        log.insertAdjacentHTML('beforeend', copilotBubble('assistant', data.reply));
        if (Array.isArray(data.actions) && data.actions.length) {
            log.insertAdjacentHTML('beforeend', data.actions.filter(a=>a&&typeof a==='object').map(actionCardHTML).join(''));
            wireNewActionCards(log, data.actions.filter(a=>a&&typeof a==='object'));
        }
    } catch (e) {
        if (!isCurrent()) return;
        $('#copilot-typing')?.remove();
        log.insertAdjacentHTML('beforeend', copilotBubble('assistant', '⚠ ' + e.message));
    } finally {
        if (copilotAbort === controller) copilotAbort = null;
        // Una respuesta tardía nunca cambia el estado busy de la sesión nueva.
        if (isCurrent()) {
            session.busy = false;
            $('#copilot-send').disabled = false;
            log.scrollTop = log.scrollHeight;
        }
    }
}

const ACTION_META = {
    add_products:   { icon: 'fa-pizza-slice', get label() { return AT("Agregar productos", "Add products", "Adicionar produtos"); } },
    update_product: { icon: 'fa-pen', get label() { return AT("Actualizar producto", "Update product", "Atualizar produto"); } },
    delete_product: { icon: 'fa-trash', get label() { return AT("Eliminar producto", "Delete product", "Excluir produto"); } },
    update_settings:{ icon: 'fa-gear', get label() { return AT("Actualizar ajustes", "Update settings", "Atualizar configurações"); } },
    add_branch:     { icon: 'fa-store', get label() { return AT("Nueva sucursal", "New branch", "Nova unidade"); } },
    set_promos:     { icon: 'fa-tags', get label() { return AT("Actualizar promos", "Update promotions", "Atualizar promoções"); } }
};

const cardActions = new WeakMap();

function actionCardHTML(a) {
    if(!a||typeof a!=='object')return '';
    const meta = (Object.prototype.hasOwnProperty.call(ACTION_META,a.type) ? ACTION_META[a.type] : null) || { icon: 'fa-wand-magic-sparkles', label: a.type };
    let detail = '';
    if (a && a.type === 'add_products' && Array.isArray(a.products)) {
        detail = a.products.map(p =>
            `<div class="ac-item"><b>${esc(p.name)}</b><small>${esc(p.cat || '')} · ${esc(moneyAdmin(p.price ?? (asList(p.sizes).length ? Math.min(...p.sizes.map(s=>amount(s.price))) : 0)))}</small></div>`).join('');
    } else if (a.type === 'update_product') {
        const current = findProduct(a.productId || a.id);
        detail = `<div class="ac-item"><b>${esc(current?.name || a.productId || a.id || AT("Selecciona un producto por su ID", "Select a product by its ID", "Selecione um produto pelo ID"))}${current ? '' : ' · ' + esc(AT('ID no encontrado todavía', 'ID not found yet', 'ID ainda não encontrado'))}</b></div>` +
            Object.entries(a.fields || {}).map(([k, v]) => {
                const before = current ? copilotFieldPreview(current[k]) : '';
                return `<div class="ac-item"><b>${esc(k)}</b><small>${before !== '' ? esc(AT('antes ', 'before ', 'antes ')) + before + esc(AT(' → ahora ', ' → now ', ' → agora ')) : ''}${copilotFieldPreview(v)}</small></div>`;
            }).join('');
    } else if (a.type === 'delete_product') {
        const current = findProduct(a.productId || a.id);
        detail = `<div class="ac-item"><b>${esc(current?.name || a.productId || a.id || AT("Selecciona un producto por su ID", "Select a product by its ID", "Selecione um produto pelo ID"))}</b><small>${current ? esc(current.name) : esc(AT('ID no encontrado todavía', 'ID not found yet', 'ID ainda não encontrado'))}</small></div>`;
    } else if (a.type === 'update_settings') {
        detail = Object.entries(a.fields || {}).map(([k, v]) =>
            `<div class="ac-item"><b>${esc(k)}</b><small>${esc(AT('antes ', 'before ', 'antes ')) + copilotFieldPreview((scope === 'demo' ? storeSettings : storeSettings)?.[k]) + esc(AT(' → ahora ', ' → now ', ' → agora ')) + copilotFieldPreview(v)}</small></div>`).join('');
    } else if (a.type === 'add_branch') {
        const b = a.branch || {};
        detail = `<div class="ac-item"><b>${esc(b.name || '')}</b><small>${esc(b.address || '')}</small></div>`;
    } else if (a.type === 'set_promos' && Array.isArray(a.promos)) {
        detail = a.promos.map(p => `<div class="ac-item"><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></div>`).join('') +
            `<div class="ac-item"><small>${a.promos.length}${AT(" tarjeta(s) · los cupones existentes se conservan", " card(s) · existing coupons are preserved", " card(s) · cupons existentes são preservados")}</small></div>`;
    }
    return `
    <div class="action-card">
        <div class="ac-head"><i class="fa-solid ${meta.icon}"></i> <b>${esc(meta.label)}</b></div>
        <div class="ac-body">${detail}${AT("</div>\n        <div class=\"ac-foot\">\n            <button class=\"btn btn-secondary btn-sm\" data-act=\"discard\">Descartar</button>\n            <button class=\"btn btn-primary btn-sm\" data-act=\"apply\"><i class=\"fa-solid fa-check\"></i> Aplicar</button>\n        </div>\n    </div>", "</div>\n        <div class=\"ac-foot\">\n            <button class=\"btn btn-secondary btn-sm\" data-act=\"discard\">Discard</button>\n            <button class=\"btn btn-primary btn-sm\" data-act=\"apply\"><i class=\"fa-solid fa-check\"></i> Apply</button>\n        </div>\n    </div>", "</div>\n        <div class=\"ac-foot\">\n            <button class=\"btn btn-secondary btn-sm\" data-act=\"discard\">Descartar</button>\n            <button class=\"btn btn-primary btn-sm\" data-act=\"apply\"><i class=\"fa-solid fa-check\"></i> Aplicar</button>\n        </div>\n    </div>")}`;
}

function copilotFieldPreview(value) {
    if (value == null) return '—';
    if (typeof value === 'object') return esc(JSON.stringify(value).slice(0, 120));
    return esc(String(value).slice(0, 120));
}

function wireNewActionCards(container, actions) {
    const cards = container.querySelectorAll('.action-card:not([data-wired])');
    actions.forEach((action, i) => {
        const card = cards[i];
        if (!card) return;
        card.dataset.wired = '1';
        // actionId determinista: reintentar una aplicación con fallo ambiguo
        // reescribe los mismos documentos en vez de duplicarlos.
        const wired = { ...action, _scope: scope, _uid: me?.uid ?? null, _actionId: crypto.randomUUID() };
        // Captura "antes" para revisión con valores y detección de conflictos.
        if (action.type === 'update_product' || action.type === 'delete_product') {
            const current = findProduct(action.productId || action.id);
            wired._beforeName = current?.name ?? null;
            if (action.type === 'update_product' && current) {
                wired._before = {};
                Object.keys(action.fields || {}).forEach(key => { wired._before[key] = current[key]; });
            }
        }
        cardActions.set(card, wired);
        card.querySelector('[data-act="apply"]')?.addEventListener('click', () => applyCopilotAction(card, cardActions.get(card)));
        card.querySelector('[data-act="discard"]')?.addEventListener('click', () => {
            card.querySelector('.ac-foot').innerHTML = AT("<span class=\"muted\" style=\"font-size:.78rem\">Descartada</span>", "<span class=\"muted\" style=\"font-size:.78rem\">Discarded</span>", "<span class=\"muted\" style=\"font-size:.78rem\">Descartada</span>");
        });
    });
}

async function applyCopilotAction(card, action) {
    if (!action || card.dataset.pending === '1' || card.dataset.applied === '1') return;
    if (action._scope !== scope || action._uid !== (me?.uid ?? null)) { toast(AT("Esta propuesta pertenece a otra cuenta o tienda", "This proposal belongs to another account or store", "Esta propuesta pertenece a otra cuenta o loja"),true); return; }
    card.dataset.pending='1';card.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
        const t = firebase.firestore.FieldValue.serverTimestamp();
        if (action.type === 'add_products' && Array.isArray(action.products)) {
            const batch = db.batch();
            if (!action.products.length || action.products.length > 50) throw new Error(AT("La propuesta debe contener entre 1 y 50 productos", "The proposal must contain between 1 and 50 products", "A proposta deve conter entre 1 e 50 produtos"));
            action.products.forEach((p, i) => {
                const clean = sanitizeProduct(p);
                // ID determinista por acción+índice: un reintento tras fallo
                // ambiguo reescribe el mismo documento, no duplica.
                if (clean) batch.set(menuCol().doc('cp-' + action._actionId + '-' + i),
                    { ...clean, available: true, copilotActionId: action._actionId, updatedAt: t });
            });
            await batch.commit();
            toast(`✓ ${action.products.length}${AT(" producto(s) agregados al menú", " product(s) added to the menu", " produto(s) adicionados ao cardápio")}`);
        } else if (action.type === 'update_product') {
            const p = findProduct(action.productId || action.id);
            if (!p) throw new Error(AT("No encontré ese producto", "Product not found", "Produto não encontrado"));
            const fields = {};
            ['name', 'nameEn', 'namePt', 'desc', 'descEn', 'descPt', 'price', 'sizes', 'badge', 'available', 'mins', 'kcal', 'cat'].forEach(k => {
                if (action.fields && action.fields[k] !== undefined) fields[k] = action.fields[k];
            });
            // Conflicto explícito: el producto cambió desde que se generó la
            // propuesta; se requiere confirmación antes de sobrescribir.
            if (action._beforeName != null && action._beforeName !== p.name) {
                if (!(await confirmDialog({ title: AT("El producto cambió", "The product changed", "O produto mudou"),
                    body: AT("Se llamaba \"" + action._beforeName + "\" cuando se generó la propuesta y ahora es \"" + p.name + "\". ¿Aplicar igualmente sobre el estado actual?", "It was \"" + action._beforeName + "\" when the proposal was generated and is now \"" + p.name + "\". Apply anyway on the current state?", "Era \"" + action._beforeName + "\" quando a proposta foi gerada e agora é \"" + p.name + "\". Aplicar mesmo assim sobre o estado atual?"),
                    confirmLabel: AT("Aplicar igualmente", "Apply anyway", "Aplicar mesmo assim"), danger: false, icon: 'fa-code-merge' })))
                    throw new Error(AT("Cambio descartado", "Change discarded", "Mudança descartada"));
            }
            await menuCol().doc(p._doc).update({ ...sanitizeProduct({ ...p, ...fields }), updatedAt: t });
            toast(AT("✓ Producto actualizado", "✓ Product updated", "✓ Produto atualizado"));
        } else if (action.type === 'delete_product') {
            const p = findProduct(action.productId || action.id);
            if (!p) throw new Error(AT("No encontré ese producto", "Product not found", "Produto não encontrado"));
            if (!(await confirmDialog({title:AT("Eliminar producto", "Delete product", "Excluir produto"),body:AT("¿Eliminar ", "Delete ", "Excluir ")+String(p.name)+'?',confirmLabel:AT("Eliminar", "Delete", "Excluir")}))) throw new Error(AT("Eliminación cancelada", "Deletion cancelled", "Exclusão cancelada"));
            await menuCol().doc(p._doc).delete();
            toast(AT("✓ Producto eliminado", "✓ Product deleted", "✓ Produto excluído"));
        } else if (action.type === 'update_settings') {
            const allowed = ['storeName', 'whatsapp', 'address', 'hoursEs', 'hoursEn', 'hoursPt'];
            const fields = {};
            allowed.forEach(k => { if (action.fields && action.fields[k] !== undefined) fields[k] = String(action.fields[k]).trim().slice(0,k==='address'?300:200); });
            if (scope === 'demo') await db.collection('settings').doc('store').set(fields, { merge: true });
            else await db.collection('stores').doc(scope).update({ ...fields, updatedAt: t });
            toast(AT("✓ Ajustes actualizados", "✓ Settings updated", "✓ Configurações atualizadas"));
        } else if (action.type === 'add_branch' && action.branch) {
            const b = action.branch;
            // ID determinista: reintentar tras fallo ambiguo no duplica la sucursal.
            await branchCol().doc('cp-' + action._actionId).set({
                name: String(b.name||AT("Sucursal", "Branch", "Filial")).trim().slice(0,100), address: String(b.address||'').trim().slice(0,300), phone: String(b.phone||'').replace(/\D/g,'').slice(0,15),
                hours: String(b.hours||'').slice(0,200), active: true, copilotActionId: action._actionId, updatedAt: t
            }, { merge: true });
            toast(AT("✓ Sucursal creada", "✓ Branch created", "✓ Filial criada"));
        } else if (action.type === 'set_promos' && Array.isArray(action.promos)) {
            // el LLM no es confiable: texto plano (sin HTML) y campos validados
            const plain = v => String(v || '').replace(/[<>]/g, '').slice(0, 90);
            const cards = action.promos.slice(0, 6).map((p, i) => {
                const target = MENU_CATEGORIES.some(c => c.id === p.target) ? p.target : 'pizzas';
                return {
                    id: 'ai' + i, title: plain(p.title), titleEn: plain(p.titleEn || p.title), titlePt: plain(p.titlePt),
                    sub: plain(p.sub), subEn: plain(p.subEn || p.sub), subPt: plain(p.subPt),
                    icon: ['tag', 'flame', 'sparkle', 'bolt'].includes(p.icon) ? p.icon : 'tag',
                    target,
                    grad: DEFAULT_GRADS[target] || DEFAULT_GRADS.pizzas
                };
            });
            // Revisión con conteos exactos antes de aplicar: qué tarjetas se
            // agregan/quitan/modifican y cuántos cupones se conservan.
            const currentCards = globalThis.PizzaGoCore.splitCoupons(scope === 'demo' ? storeSettings.promos : myStore?.promos).cards;
            const currentTitles = new Set(currentCards.map(c => String(c?.title || '')));
            const nextTitles = new Set(cards.map(c => c.title));
            const added = [...nextTitles].filter(title => !currentTitles.has(title)).length;
            const removed = [...currentTitles].filter(title => !nextTitles.has(title)).length;
            const couponCount = couponEntries().length;
            if (!(await confirmDialog({
                title: AT("Actualizar promos", "Update promotions", "Atualizar promoções"),
                body: cards.length + AT(" tarjeta(s) quedarán (" + added + " nuevas, " + removed + " eliminadas). Se conservan " + couponCount + " cupón(es) sin cambios.", " card(s) will remain (" + added + " new, " + removed + " removed). " + couponCount + " coupon(s) are preserved unchanged.", " card(s) permanecerão (" + added + " novas, " + removed + " removidas). " + couponCount + " cupom(ns) são preservados sem mudanças."),
                confirmLabel: AT("Aplicar", "Apply", "Aplicar"), danger: false, icon: 'fa-tags'
            }))) throw new Error(AT("Cambio descartado", "Change discarded", "Mudança descartada"));
            // La escritura CAS del servidor conserva cupones y evita perder
            // ediciones concurrentes de tarjetas o cupones.
            await adminApi('/api/checkout', { action: 'promos', op: 'set-cards', tenantId: scope, cards });
            toast(AT("✓ Promos actualizadas", "✓ Promotions updated", "✓ Promoções atualizadas"));
            loadCouponsUsage();
        } else {
            throw new Error(AT("Tipo de acción desconocido", "Unknown action type", "Tipo de ação desconhecido"));
        }
        card.dataset.applied='1';
        card.querySelector('.ac-foot').innerHTML = AT("<span style=\"color:var(--green);font-size:.8rem;font-weight:700\"><i class=\"fa-solid fa-check\"></i> Aplicada</span>", "<span style=\"color:var(--green);font-size:.8rem;font-weight:700\"><i class=\"fa-solid fa-check\"></i> Applied</span>", "<span style=\"color:var(--green);font-size:.8rem;font-weight:700\"><i class=\"fa-solid fa-check\"></i> Aplicada</span>");
    } catch (err) { toast(err.message, true); }
    finally { card.dataset.pending='0'; if(card.dataset.applied!=='1')card.querySelectorAll('button').forEach(b=>b.disabled=false); }
}

function findProduct(id) {
    if (typeof id !== 'string' || !id) return null;
    return menuProducts.find(p=>p._doc===id) || null;
}

function sanitizeProduct(p) {
    if (!p || typeof p !== 'object') throw new Error(AT("Producto inválido", "Invalid product", "Produto inválido"));
    const text = (value, max, required = false) => { const v = String(value ?? '').trim(); if (v.length > max || (required && !v)) throw new Error(AT("Texto de producto vacío o demasiado largo", "Product text is empty or too long", "Texto do produto vazio ou muito longo")); return v; };
    const num = (value, max = 1000000) => { const n = Number(value); if (!Number.isFinite(n) || n < 0 || n > max) throw new Error(AT("Precio o cantidad inválidos", "Invalid price or quantity", "Preço ou quantidade inválidos")); return n; };
    const array = (v, max) => { if (v != null && !Array.isArray(v)) throw new Error(AT("Opciones inválidas", "Invalid options", "Opções inválidas")); if ((v || []).length > max) throw new Error(AT("Demasiadas opciones", "Too many options", "Opções demais")); return v || []; };
    // Identificadores estables de tamaños/grupos/opciones: el checkout los
    // usa como identidad (sizeId/groupId/choiceId); una edición ordinaria
    // nunca los regenera ni los pierde.
    const stableId = value => value == null ? null : String(value).replace(/[^\w-]/g, '').slice(0, 64);
    if (!MENU_CATEGORIES.some(c => c.id === p.cat)) throw new Error(AT("Categoría inválida", "Invalid category", "Categoria inválida"));
    const sizes = array(p.sizes, 12).map(s => {
        const id = stableId(s.id);
        return { ...(id ? { id } : {}), name: text(s.name, 60, true), nameEn: text(s.nameEn, 60), namePt: text(s.namePt, 60), price: num(s.price) };
    });
    const groups = array(p.groups, 12).map(g => {
        if (!['radio', 'check'].includes(g.type)) throw new Error(AT("Tipo de grupo inválido", "Invalid group type", "Tipo de grupo inválido"));
        const choices = array(g.choices, 30).map(c => {
            const id = stableId(c.id);
            return { ...(id ? { id } : {}), label: text(c.label, 80, true), labelEn: text(c.labelEn || c.label, 80), labelPt: text(c.labelPt, 80), price: num(c.price ?? 0) };
        });
        if (!choices.length) throw new Error(AT("El grupo requiere opciones", "The group needs options", "O grupo precisa de opções"));
        const groupId = stableId(g.id);
        return { ...(groupId ? { id: groupId } : {}), name: text(g.name, 80, true), nameEn: text(g.nameEn || g.name, 80), namePt: text(g.namePt, 80), type: g.type, required: g.required === true,
            choices, ...(g.perUnit != null ? { perUnit: num(g.perUnit) } : {}) };
    });
    const image = p.image ? safeImage(p.image) : null;
    if (p.image && !image) throw new Error(AT("La imagen debe usar una URL HTTPS", "The image must use an HTTPS URL", "A imagem deve usar uma URL HTTPS"));
    return { name: text(p.name, 100, true), nameEn: text(p.nameEn || p.name, 100), namePt: text(p.namePt, 100), desc: text(p.desc, 500), descEn: text(p.descEn || p.desc, 500), descPt: text(p.descPt, 500),
        cat: p.cat, price: p.price == null && sizes.length ? Math.min(...sizes.map(x => x.price)) : num(p.price),
        strikePrice: p.strikePrice == null || p.strikePrice === '' ? null : num(p.strikePrice), sizes, groups, image,
        rating: num(p.rating ?? 0, 5), reviews: Math.floor(num(p.reviews ?? 0, 1000000)),
        // kcal solo se emite cuando existe: una edición sin kcal no fabrica un 0
        // que sobrescriba el valor real (merge:true conserva lo ausente).
        ...(p.kcal != null && Number.isFinite(Number(p.kcal)) ? { kcal: num(p.kcal, 100000) } : {}),
        mins: num(p.mins ?? 15, 1440),
        badge: ['popular', 'nuevo', 'oferta', 'picante', 'veggie'].includes(p.badge) ? p.badge : null, available: p.available !== false };
}

/* ============================================================
   Reportes (rango completo consultado, separado por moneda)
   ============================================================ */
function reportRowMatches(o) {
    if (orderBranchFilter && o.branchId !== orderBranchFilter) return false;
    if (reportFilter.channel) {
        const source = o.source === 'chat' ? 'ai-chat' : (o.source || '');
        if (reportFilter.channel === 'web' ? source !== '' : source !== reportFilter.channel) return false;
    }
    if (reportFilter.payment && String(o.paymentStatus || '') !== reportFilter.payment) return false;
    return true;
}

function netRevenueByCurrency(list) {
    const totals = new Map(); let reconcile = 0;
    list.forEach(o => {
        const net = revenueAmount(o);
        if (net === null) { if (paidOrder(o)) reconcile++; return; }
        if (!paidOrder(o)) return;
        const currency = validCurrency(o.currency);
        if (!currency) return;
        totals.set(currency, (totals.get(currency) || 0) + net);
    });
    return { totals, reconcile };
}

function renderReports() {
    const tz = storeTz();
    const tzLabel = $('#reports-tz');
    if (tzLabel) setAdminCopy(tzLabel, () => AT('Días de negocio en la zona horaria de la tienda: ', 'Business days in the store timezone: ', 'Dias de negócio no fuso horário da loja: ') + tz
        + (reportCache ? AT(' · Rango cargado: ', ' · Loaded range: ', ' · Período carregado: ')
            + window.PizzaGoCore.businessDayKey(tz, new Date(reportCache.start)) + ' → '
            + window.PizzaGoCore.businessDayKey(tz, new Date(reportCache.end - 1)) : ''));
    const list = reportOrders.filter(reportRowMatches);
    const paid = list.filter(paidOrder);
    const days = new Map(), products = new Map(), branches = new Map();
    paid.forEach(o => {
        const net=revenueAmount(o);if(net===null)return;
        const currency = validCurrency(o.currency); if(!currency)return;
        // Días de negocio cronológicos en la zona de la tienda (no del navegador).
        const day = window.PizzaGoCore.businessDayKey(tz, new Date(whenMs(o.timestamp)));
        const dayKey = day+' · '+currency; days.set(dayKey,(days.get(dayKey)||0)+net);
        // Agrupación por IDs estables: nombres iguales no fusionan entidades.
        const branchKey = String(o.branchId || o.branchName || AT("Sin sucursal", "No branch", "Sem filial"))+' · '+currency;
        const branchEntry = branches.get(branchKey) || { total: 0, name: String(o.branchName || AT("Sin sucursal", "No branch", "Sem filial")) };
        branchEntry.total += net; branches.set(branchKey, branchEntry);
        asList(o.items).forEach(it => {
            const key = String(it.productId || it.id || it.name || AT("Producto", "Product", "Produto"))+' · '+currency;
            const v = products.get(key) || { qty: 0, name: String(it.name || AT("Producto", "Product", "Produto")) };
            v.qty += itemQuantity(it); products.set(key, v);
        });
    });
    const sortedDays = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const { totals: netTotals } = netRevenueByCurrency(list);
    // Ticket promedio cobrado por moneda (solo pedidos con neto conocido).
    const averages = new Map();
    paid.forEach(o => {
        const net = revenueAmount(o); if (net === null) return;
        const currency = validCurrency(o.currency); if (!currency) return;
        const entry = averages.get(currency) || { sum: 0, count: 0 };
        entry.sum += net; entry.count++; averages.set(currency, entry);
    });
    const row = (label,value) => `<div class="top-row"><div class="top-info"><b>${esc(label)}</b></div><span class="top-num">${esc(value)}</span></div>`;
    $('#chart-bars').classList.add('report-ledger');
    $('#chart-bars').innerHTML = sortedDays.map(([key,total]) => row(key,moneyAdmin(total,key.slice(-3)))).join('') || AT("<p class=\"muted\">Sin pagos cobrados en este rango.</p>", "<p class=\"muted\">No payments collected in this date range.</p>", "<p class=\"muted\">Nenhum pagamento recebido neste período.</p>");
    $('#top-products').innerHTML = [...products].sort((a,b)=>b[1].qty-a[1].qty).slice(0,10).map(([key,v])=>row(v.name+' · '+key.slice(-3),v.qty+AT(" unidades pedidas", " units ordered", " unidades pedidas"))).join('');
    $('#branch-revenue').innerHTML = [...branches].map(([key,v])=>row(v.name+' · '+key.slice(-3),moneyAdmin(v.total,key.slice(-3)))).join('');
    // Comparación con el período anterior equivalente (por moneda). Solo se
    // declaran porcentajes (o "sin cobros anteriores") tras una lectura
    // exitosa; un fallo o cancelación se muestra como dato no disponible.
    const compareLine = (() => {
        if (!reportCache) return '';
        if (reportCache.previousState === 'error') return AT('Comparación con el período anterior no disponible: la consulta falló. Vuelve a consultar el rango para reintentar.', 'Previous-period comparison unavailable: the query failed. Load the range again to retry.', 'Comparação com o período anterior indisponível: a consulta falhou. Consulte o período novamente para repetir.');
        if (reportCache.previousState === 'cancelled') return AT('Comparación con el período anterior cancelada.', 'Previous-period comparison cancelled.', 'Comparação com o período anterior cancelada.');
        const previous = reportCache.previous || [];
        const { totals: prevTotals } = netRevenueByCurrency(previous.filter(reportRowMatches));
        const currencies = new Set([...netTotals.keys(), ...prevTotals.keys()]);
        if (!currencies.size) return '';
        return [...currencies].map(currency => {
            const current = netTotals.get(currency) || 0, before = prevTotals.get(currency) || 0;
            const delta = before > 0 ? Math.round((current - before) / before * 100) : null;
            return currency + ': ' + moneyAdmin(current, currency) + (before > 0 ? ' (' + (delta >= 0 ? '+' : '') + delta + '% ' + AT('vs período anterior', 'vs previous period', 'vs período anterior') + ')' : before === 0 ? AT(' (sin cobros en el período anterior)', ' (no collections in the previous period)', ' (sem cobranças no período anterior)') : '');
        }).join(' · ');
    })();
    $('#reports-summary').innerHTML = row(AT("Pedidos en el rango", "Orders in range", "Pedidos no período"),list.length)
        +row(AT("Pedidos con cobro", "Orders with payment", "Pedidos com pagamento"),paid.length)
        +row(AT("Ingresos netos conocidos", "Known net revenue", "Receita líquida conhecida"),revenueTotals(list))
        +([...averages].length ? row(AT("Ticket promedio cobrado", "Average collected order value", "Ticket médio cobrado"),[...averages].map(([currency,e])=>moneyAdmin(e.sum/e.count,currency)).join(' · ')) : '')
        +(compareLine ? row(AT("Comparación con período anterior", "Comparison with previous period", "Comparação com período anterior"),compareLine) : '')
        +row(AT("Importes por conciliar", "Amounts to reconcile", "Valores para conciliar"),list.filter(o=>revenueAmount(o)===null).length)
        +row(AT("Cobros sin moneda registrada", "Collections with no currency recorded", "Recebimentos sem moeda registrada"),paid.filter(o=>!validCurrency(o.currency)).length)
        +row(AT("Pagos en disputa", "Disputed payments", "Pagamentos em disputa"),list.filter(o=>o.paymentStatus==='disputed').length)
        +row(AT("Pendientes de pago", "Awaiting payment", "Pagamentos pendentes"),list.filter(o=>['pending','awaiting_payment','processing'].includes(o.paymentStatus)).length);
}

/* Informe imprimible: resumen + totales diarios, monedas separadas. */
function printReports() {
    const win = window.open('', '_blank', 'width=800,height=900');
    if (!win) { toast(AT("Permite las ventanas emergentes para imprimir", "Allow pop-ups to print", "Permita pop-ups para imprimir"), true); return; }
    const tz = storeTz();
    const rows = [...document.querySelectorAll('#reports-summary .top-row')].map(r => {
        const cells = [...r.querySelectorAll('b, .top-num')].map(c => esc(c.textContent));
        return '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>';
    }).join('');
    const daily = [...document.querySelectorAll('#chart-bars .top-row')].map(r => {
        const cells = [...r.querySelectorAll('b, .top-num')].map(c => esc(c.textContent));
        return '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>';
    }).join('');
    // El rango impreso es el del RESULTADO cargado, no el de las entradas en
    // vivo (pueden haber cambiado después de la última consulta).
    const range = reportCache
        ? window.PizzaGoCore.businessDayKey(tz, new Date(reportCache.start)) + ' → ' + window.PizzaGoCore.businessDayKey(tz, new Date(reportCache.end - 1))
        : (($('#report-from')?.value || '') + ' → ' + ($('#report-to')?.value || ''));
    win.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(AT('Informe', 'Report', 'Relatório')) + '</title>' +
        '<style>body{font-family:Arial,Helvetica,sans-serif;margin:24px;color:#111}h1{font-size:18px}h2{font-size:14px;margin-top:18px}table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #999;padding:4px 8px;text-align:left}th{background:#f3f3f3}.muted{color:#666;font-size:11px}@media print{button{display:none}}</style></head><body>' +
        '<h1>' + esc(storeSettings.storeName || BRAND.name) + ' · ' + esc(AT('Informe de pedidos', 'Order report', 'Relatório de pedidos')) + '</h1>' +
        '<p class="muted">' + esc(range) + ' · ' + esc(AT('Zona horaria de la tienda: ', 'Store timezone: ', 'Fuso horário da loja: ')) + esc(tz) + '</p>' +
        '<h2>' + esc(AT('Resumen', 'Summary', 'Resumo')) + '</h2><table><tr><th>' + esc(AT('Métrica', 'Metric', 'Métrica')) + '</th><th>' + esc(AT('Valor', 'Value', 'Valor')) + '</th></tr>' + rows + '</table>' +
        '<h2>' + esc(AT('Totales por día (cobros netos conocidos)', 'Daily totals (known net collections)', 'Totais por dia (cobranças líquidas conhecidas)')) + '</h2><table><tr><th>' + esc(AT('Día · moneda', 'Day · currency', 'Dia · moeda')) + '</th><th>' + esc(AT('Total', 'Total', 'Total')) + '</th></tr>' + (daily || '<tr><td colspan="2">—</td></tr>') + '</table>' +
        '<button onclick="window.print()">' + esc(AT('Imprimir', 'Print', 'Imprimir')) + '</button><script>window.onload = () => window.print()</script></body></html>');
    win.document.close();
}

/* ============================================================
   Alertas de pedidos nuevos
   ============================================================ */
function alertNewOrder(order) {
    try {
        const ctx = alertNewOrder._ctx || (alertNewOrder._ctx = new (window.AudioContext || window.webkitAudioContext)());
        [0, .18].forEach(delay => {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sine'; osc.frequency.value = delay ? 988 : 784;
            gain.gain.setValueAtTime(.001, ctx.currentTime + delay);
            gain.gain.exponentialRampToValueAtTime(.4, ctx.currentTime + delay + .02);
            gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + delay + .16);
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(ctx.currentTime + delay); osc.stop(ctx.currentTime + delay + .18);
        });
    } catch (e) { /* audio bloqueado hasta primer clic: no es crítico */ }

    toast(AT("Nuevo pedido: #", "New order: #", "Novo pedido: #") + String(order.orderId || '').substring(4, 12) +
        ' — ' + (order.customerInfo?.name || AT("Cliente", "Customer", "Cliente")), false, {
        label: AT("Ver pedido", "View order", "Ver pedido"),
        run: () => openOrderModal(order.id)
    });

    if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(AT("Nuevo pedido ", "New order ", "Novo pedido ") + BRAND.name, {
            body: '#' + String(order.orderId || '').substring(4, 12) + ' · ' + moneyAdmin(orderTotal(order),validCurrency(order.currency))
        });
    }
}
/* Los avisos de pedidos se piden solo desde el botón explícito del panel
   autenticado — nunca en el primer clic, el login o la navegación — y solo
   prometen lo que la app hace: avisos locales mientras el panel está abierto. */
function updateNotifyButton() {
    const button = $('#notify-btn'), status = $('#notify-status');
    if (!button) return;
    const supported = 'Notification' in window;
    const permission = supported ? Notification.permission : 'unsupported';
    button.hidden = !supported || permission !== 'default';
    if (!status) return;
    if (permission === 'denied') setAdminCopy(status, () => AT('Los avisos están bloqueados para este sitio. Habilítalos desde la información del sitio de tu navegador.', 'Notifications are blocked for this site. Enable them from your browser’s site info.', 'As notificações estão bloqueadas para este site. Ative-as nas informações do site do navegador.'));
    else if (permission === 'granted') setAdminCopy(status, () => AT('Avisos activados: verás nuevos pedidos en este navegador mientras el panel esté abierto.', 'Notifications enabled: you will see new orders in this browser while the dashboard is open.', 'Notificações ativadas: você verá novos pedidos neste navegador enquanto o painel estiver aberto.'));
    else setAdminCopy(status, () => '');
}
async function requestOrderNotifications() {
    const status = $('#notify-status');
    if (!('Notification' in window)) { if (status) setAdminCopy(status, () => AT('Tu navegador no admite avisos.', 'Your browser does not support notifications.', 'Seu navegador não suporta notificações.')); return; }
    try {
        const result = await Notification.requestPermission();
        updateNotifyButton();
        if (result === 'granted') toast(AT('Avisos de pedidos activados en este navegador', 'Order notifications enabled in this browser', 'Notificações de pedidos ativadas neste navegador'));
        else if (status) setAdminCopy(status, () => AT('No se activaron los avisos. Puedes habilitarlos después desde la información del sitio.', 'Notifications were not enabled. You can allow them later from the site info.', 'As notificações não foram ativadas. Você pode permiti-las depois nas informações do site.'));
    } catch { if (status) setAdminCopy(status, () => AT('No se pudo solicitar el permiso de avisos.', 'The notification permission could not be requested.', 'Não foi possível solicitar a permissão de notificações.')); }
}

/* ============================================================
   Leads (CRM de ventas) — god
   ============================================================ */
function startLeadsListener() {
    if (!db || me?.role !== 'god') return;
    leads=[];leadsUnsub=startAdminPage('leads','leads-more',rows=>{
        leads=rows;const count=leads.filter(l=>(l.status||'nuevo')==='nuevo').length;
        const pill=$('#side-leads');if(pill){pill.hidden=count===0;pill.textContent=count+'+';pill.title=AT("Leads nuevos en las páginas cargadas", "New leads in loaded pages", "Novos contatos nas páginas carregadas");}renderLeads();
    });
}

const LEAD_STAGES = {
    nuevo:      { get label() { return AT("Nuevo", "New", "Novo"); },      cls: 'st-pending' },
    contactado: { get label() { return AT("Contactado", "Contacted", "Contatado"); }, cls: 'st-preparing' },
    ganado:     { get label() { return AT("Ganado", "Won", "Ganho"); },     cls: 'st-ready' },
    perdido:    { get label() { return AT("Perdido", "Lost", "Perdido"); },    cls: 'st-cancelled' }
};

function renderLeads() {
    const wrap = $('#leads-list');
    if (!wrap) return;
    const list = leads.filter(l => leadFilter === 'todos' || (l.status || 'nuevo') === leadFilter);
    if (!list.length) {
        wrap.innerHTML = `${AT("<div class=\"empty-row\">Sin leads en esta etapa. Comparte tu landing: los formularios caen aquí solos.</div>", "<div class=\"empty-row\">No leads at this stage. Share your homepage: submitted forms appear here.</div>", "<div class=\"empty-row\">Nenhum contato nesta etapa. Compartilhe sua página inicial: os formulários enviados aparecem aqui.</div>")}`;
        return;
    }
    wrap.innerHTML = list.map((l, i) => {
        const stage = LEAD_STAGES[l.status || 'nuevo'];
        const date = l.createdAt ? new Date(whenMs(l.createdAt)).toLocaleString(adminLocale()) : '—';
        return `
        <div class="lead-card" style="animation-delay:${Math.min(i * 40, 300)}ms">
            <div class="lead-main">
                <b>${esc(l.name || AT("Sin nombre", "Unnamed", "Sem nome"))} <span class="muted" style="font-weight:600">· ${esc(l.business || '')}</span></b>
                <small>${esc(l.email || '')} ${l.phone ? ' · ' + esc(l.phone) : ''} · ${date}</small>
                <p>${esc(l.message || '')}</p>
                <div class="lead-meta">
                    <span class="status-badge ${stage.cls}">${stage.label}</span>
                    ${l.plan ? `${AT("<span class=\"muted\" style=\"font-size:.74rem;font-weight:700\">Interés: ", "<span class=\"muted\" style=\"font-size:.74rem;font-weight:700\">Interest: ", "<span class=\"muted\" style=\"font-size:.74rem;font-weight:700\">Interesse: ")}${esc(l.plan)}</span>` : ''}
                    ${l.branches ? `<span class="muted" style="font-size:.74rem;font-weight:700">${esc(l.branches)} sucursales</span>` : ''}
                </div>
            </div>
            <div class="lead-actions">
                ${l.phone ? `<a class="icon-btn" style="color:#22C55E" title="WhatsApp" target="_blank"
                    href="https://wa.me/${esc(String(l.phone).replace(/\D/g, ''))}"><i class="fa-brands fa-whatsapp"></i></a>` : ''}
                ${l.email ? `<a class="icon-btn" title="Email" href="mailto:${esc(l.email)}?subject=${encodeURIComponent(AT("PizzaGo! System — tu solicitud", "PizzaGo! — your request", "PizzaGo! — sua solicitação"))}"><i class="fa-solid fa-envelope"></i></a>` : ''}
                <select class="branch-filter" data-lead="${esc(l.id)}" style="padding:7px 12px;">
                    ${Object.entries(LEAD_STAGES).map(([k, v]) =>
                        `<option value="${k}" ${(l.status || 'nuevo') === k ? 'selected' : ''}>${v.label}</option>`).join('')}
                </select>
            </div>
        </div>`;
    }).join('');
    wrap.querySelectorAll('[data-lead]').forEach(sel => sel.addEventListener('change', async () => {
        try {
            await db.collection('leads').doc(sel.dataset.lead).update({
                status: sel.value, updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            toast(AT("Lead → ", "Lead → ", "Contato → ") + LEAD_STAGES[sel.value].label);
        } catch (err) { toast(AT("Error: ", "Error: ", "Erro: ") + err.message, true); }
    }));
}

/* ============================================================
   Exportar pedidos a CSV
   ============================================================ */
async function exportOrdersCSV() {
    const button = $('#export-csv-btn'); if (button.disabled) return; button.disabled = true;
    try {
        const {start,end} = reportRange();
        const all = await fetchOrdersRange(scope,start,end,{limit:20000});
        const records = all.filter(o => !orderBranchFilter || o.branchId === orderBranchFilter);
        if (!records.length) { toast(AT("Sin pedidos en el rango elegido en Reportes", "No orders in the date range selected in Reports", "Nenhum pedido no período selecionado em Relatórios")); return; }
        const rows = orderCSVRows(records);
        const csv = '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
        const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})); const link=document.createElement('a');
        link.href=url; link.download='pedidos-'+scope+'-'+start.toISOString().slice(0,10)+'.csv'; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
        toast(AT("Exportación completa: ", "Export complete: ", "Exportação concluída: ")+records.length+' pedidos');
    } catch(error) { toast(error.message,true); } finally { button.disabled=false; }
}

function orderCSVRows(records) {
    const rows=[['pedido','fecha','estado','estado_pago','sucursal','cliente','telefono','email','metodo_pago','moneda','total','ingreso_neto_conocido','conciliacion','articulos']];
    records.forEach(o=>{
        const net=revenueAmount(o), total=orderTotal(o), currency=validCurrency(o.currency);
        const issues=[net===null?'importe_por_conciliar':'',!currency?'moneda_no_registrada':'',total===null?'total_no_registrado':''].filter(Boolean).join(' | ');
        rows.push([o.orderId||o.id,whenMs(o.timestamp)?new Date(whenMs(o.timestamp)).toISOString():'',statusMeta(o.status).label,o.paymentStatus||'',o.branchName||'',o.customerInfo?.name||'',o.customerInfo?.phone||'',o.customerInfo?.email||'',o.paymentMethod||'',currencyValue(o.currency),total===null?'':total.toFixed(2),net===null||!currency?'':net.toFixed(2),issues,asList(o.items).map(it=>`${itemQuantity(it)}x ${it.name} (${it.size||''})${itemOptions(it)?' '+itemOptions(it):''}`).join(' | ')]);
    });
    return rows;
}

function csvCell(value) {
    let text=String(value??''); if (/^[\s]*[=+@-]/.test(text)) text="'"+text;
    return '"'+text.replace(/"/g,'""')+'"';
}

/* ============================================================
   Comanda imprimible (ticket de cocina)
   ============================================================ */
function printTicket(o) {
    const win = window.open('', '_blank', 'width=380,height=640');
    if (!win) { toast(AT("Permite las ventanas emergentes para imprimir", "Allow pop-ups to print", "Permita pop-ups para imprimir"), true); return; }
    const date = o.timestamp ? new Date(whenMs(o.timestamp)).toLocaleString(adminLocale()) : '—';
    win.document.write(`${AT("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Comanda</title>\n        <style>\n            body { font-family: 'Courier New', monospace; margin: 14px; width: 300px; }\n            h1 { font-size: 16px; text-align: center; margin-bottom: 2px; }\n            .hd { text-align: center; font-size: 11px; margin-bottom: 10px; }\n            .meta { font-size: 12px; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 6px 0; margin-bottom: 8px; }\n            .it { display: flex; justify-content: space-between; font-size: 13px; margin: 4px 0; }\n            .it small { display: block; font-size: 10px; color: #444; }\n            .tot { border-top: 1px dashed #000; margin-top: 8px; padding-top: 6px; font-size: 15px; font-weight: bold; display: flex; justify-content: space-between; }\n            @media print { button { display: none; } }\n            button { width: 100%; padding: 10px; margin-top: 14px; font-size: 14px; }\n        </style></head><body>\n        <h1>", "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Kitchen ticket</title>\n        <style>\n            body { font-family: 'Courier New', monospace; margin: 14px; width: 300px; }\n            h1 { font-size: 16px; text-align: center; margin-bottom: 2px; }\n            .hd { text-align: center; font-size: 11px; margin-bottom: 10px; }\n            .meta { font-size: 12px; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 6px 0; margin-bottom: 8px; }\n            .it { display: flex; justify-content: space-between; font-size: 13px; margin: 4px 0; }\n            .it small { display: block; font-size: 10px; color: #444; }\n            .tot { border-top: 1px dashed #000; margin-top: 8px; padding-top: 6px; font-size: 15px; font-weight: bold; display: flex; justify-content: space-between; }\n            @media print { button { display: none; } }\n            button { width: 100%; padding: 10px; margin-top: 14px; font-size: 14px; }\n        </style></head><body>\n        <h1>", "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>Comanda</title>\n        <style>\n            body { font-family: 'Courier New', monospace; margin: 14px; width: 300px; }\n            h1 { font-size: 16px; text-align: center; margin-bottom: 2px; }\n            .hd { text-align: center; font-size: 11px; margin-bottom: 10px; }\n            .meta { font-size: 12px; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 6px 0; margin-bottom: 8px; }\n            .it { display: flex; justify-content: space-between; font-size: 13px; margin: 4px 0; }\n            .it small { display: block; font-size: 10px; color: #444; }\n            .tot { border-top: 1px dashed #000; margin-top: 8px; padding-top: 6px; font-size: 15px; font-weight: bold; display: flex; justify-content: space-between; }\n            @media print { button { display: none; } }\n            button { width: 100%; padding: 10px; margin-top: 14px; font-size: 14px; }\n        </style></head><body>\n        <h1>")}${esc(storeSettings.storeName || BRAND.name)}${AT("</h1>\n        <div class=\"hd\">COMANDA · ", "</h1>\n        <div class=\"hd\">KITCHEN TICKET · ", "</h1>\n        <div class=\"hd\">COMANDA · ")}${esc(o.branchName || '')}${AT("</div>\n        <div class=\"meta\">\n            Pedido: <b>", "</div>\n        <div class=\"meta\">\n            Order: <b>", "</div>\n        <div class=\"meta\">\n            Pedido: <b>")}${esc(String(o.orderId || o.id).substring(4, 12))}${AT("</b><br>\n            Fecha: ", "</b><br>\n            Date: ", "</b><br>\n            Data: ")}${date}${AT("<br>\n            Cliente: ", "<br>\n            Customer: ", "<br>\n            Cliente: ")}${esc(o.customerInfo?.name || '')}<br>
            Tel: ${esc(o.customerInfo?.phone || '')}${AT("<br>\n            Pago: ", "<br>\n            Payment: ", "<br>\n            Pagamento: ")}${esc(paymentMethodLabel(o.paymentMethod))} · ${esc(paymentStatusLabel(o.paymentStatus))}<br>
            ${esc(AT('Modalidad', 'Fulfillment', 'Modalidade'))}: ${esc(o.mode === 'delivery' ? AT('Entrega a domicilio', 'Home delivery', 'Entrega') : AT('Recogida en sucursal', 'Pickup at branch', 'Retirada'))}
        </div>
        ${asList(o.items).map(it => `<div class="it"><span>${itemQuantity(it)}× ${esc(it.name)}
            <small>${esc(it.size || '')}${itemOptions(it) ? ' · ' + esc(itemOptions(it)) : ''}${it.notes ? ' · ' + esc(it.notes) : ''}</small></span>
            <span>${itemTotal(it) === null ? esc(AT('importe no registrado', 'amount not recorded', 'valor não registrado')) : esc(moneyAdmin(itemTotal(it),validCurrency(o.currency)))}</span></div>`).join('')}
        ${o.mode === 'delivery' ? `<div class="it"><span>${esc(AT('ENVÍO A DOMICILIO', 'HOME DELIVERY', 'ENTREGA'))}<small>${esc(o.deliveryAddress || '—')}</small></span></div>` : ''}
        ${o.couponCode ? `<div class="it"><span>${esc(AT('Cupón', 'Coupon', 'Cupom'))} ${esc(String(o.couponCode))}${o.couponLabel ? ' · ' + esc(String(o.couponLabel)) : ''}</span><span>−${minorAmount(o.discountMinor) != null || storedAmount(o.discount) != null ? esc(moneyAdmin(minorAmount(o.discountMinor) ?? storedAmount(o.discount), validCurrency(o.currency))) : esc(AT('descuento no registrado', 'discount not recorded', 'desconto não registrado'))}</span></div>` : ''}
        ${o.mode === 'delivery' ? `<div class="it"><span>${esc(AT('Envío', 'Delivery', 'Entrega'))}</span><span>${minorAmount(o.deliveryFeeMinor) != null || storedAmount(o.deliveryFee) != null ? esc(moneyAdmin(minorAmount(o.deliveryFeeMinor) ?? storedAmount(o.deliveryFee), validCurrency(o.currency))) : esc(AT('importe no registrado', 'amount not recorded', 'valor não registrado'))}</span></div>` : ''}
        <div class="tot"><span>TOTAL</span><span>${orderTotal(o) === null ? esc(AT('importe no registrado', 'amount not recorded', 'valor não registrado')) : esc(moneyAdmin(orderTotal(o),validCurrency(o.currency)))}${AT("</span></div>\n        <button onclick=\"window.print()\">Imprimir</button>\n        <script>window.onload = () => window.print()</script>\n        </body></html>", "</span></div>\n        <button onclick=\"window.print()\">Print</button>\n        <script>window.onload = () => window.print()</script>\n        </body></html>", "</span></div>\n        <button onclick=\"window.print()\">Imprimir</button>\n        <script>window.onload = () => window.print()</script>\n        </body></html>")}`);
    win.document.close();
}

/* ============================================================
   Utilidades
   ============================================================ */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(message, isError = false, action = null) {
    const box = $('#toasts');
    if (!box) return;
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' error' : '');
    t.innerHTML = `<i class="fa-solid ${isError ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i><span>${esc(message)}</span>`;
    // Contrato: action = { label, run }. Cualquier otra cosa (p. ej. una
    // duración numérica) se ignora en lugar de renderizar un botón roto.
    if (action && typeof action === 'object' && typeof action.run === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-action';
        setAdminCopy(btn, () => action.label);
        btn.addEventListener('click', () => { action.run(); t.classList.add('out'); setTimeout(() => t.remove(), 320); });
        t.appendChild(btn);
    }
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, action ? 6500 : 3400);
    while (box.children.length > 3) box.firstChild.remove();
}

/* ============================================================
   Diálogo de confirmación de marca (reemplaza window.confirm)
   Promesa: true = aceptar; cerrar por Escape/fondo/cancelar = false.
   Ambas etiquetas siempre tienen texto accesible localizado, con o sin
   valores explícitos.
   ============================================================ */
let confirmResolver = null;
const modalStack = [];   // capas abiertas, de base a tope: un confirm apilado nunca cierra al padre
function confirmDialog({ title, body, confirmLabel, cancelLabel, danger = true, icon = 'fa-triangle-exclamation' } = {}) {
    return new Promise(resolve => {
        confirmResolver = resolve;
        setAdminCopy($('#cd-title'), () => title);
        $('#cd-text').textContent = body;
        $('#cd-icon').className = 'fa-solid ' + (danger ? icon : 'fa-circle-question');
        $('#cd-accept').className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
        setAdminCopy($('#cd-accept'), () => confirmLabel || AT('Aceptar', 'Confirm', 'Confirmar'));
        setAdminCopy($('#cd-cancel'), () => cancelLabel || AT('Cancelar', 'Cancel', 'Cancelar'));
        openAdminModal($('#confirm-modal'));
        $('#cd-accept').onclick = () => { const r = confirmResolver; confirmResolver = null; closeModal($('#confirm-modal')); r?.(true); };
        $('#cd-cancel').onclick = () => closeModal($('#confirm-modal'));
    });
}

/* Cierra todas las capas abiertas resolviendo los confirmaciones pendientes
   como canceladas (cambio de identidad/tienda: ninguna decisión del dueño
   anterior sobrevive) y libera la inercia del fondo. */
function dismissAllDialogs() {
    while (modalStack.length) closeModal(modalStack.at(-1));
    ['panel-view','login-view','onboarding-view','verify-view','admin-locale-bar'].forEach(id=>{const el=document.getElementById(id);if(el)el.inert=false;});
    const pageFooter = document.querySelector('footer');
    if (pageFooter) pageFooter.inert = false;
}

/* Cierre con protección de borrador: los editores con cambios sin guardar
   preguntan antes de descartar; cancelar mantiene el borrador abierto. */
async function maybeCloseEditorModal(overlay) {
    if (!overlay || !overlay.classList.contains('active')) return;
    const isDirty = editorDirtyGuards.get(overlay);
    if (isDirty && isDirty()) {
        const discard = await confirmDialog({
            title: AT('Descartar cambios', 'Discard changes', 'Descartar alterações'),
            body: AT('Este editor tiene cambios sin guardar. ¿Cerrar y descartarlos?', 'This editor has unsaved changes. Close and discard them?', 'Este editor tem alterações não salvas. Fechar e descartá-las?'),
            confirmLabel: AT('Descartar y cerrar', 'Discard and close', 'Descartar e fechar'),
            danger: true
        });
        if (!discard) return;
    }
    closeModal(overlay);
}

/* Estado de editor ligado a una capa: predicado "¿borrador sucio?". */
const editorDirtyGuards = new Map();

/* Borradores e IDs de editor del dueño: se borran al cambiar de identidad o
   tienda para que ningún contenido previo quede expuesto o escribible. */
function clearOwnerEditorState() {
    editingProductId = null; editingBranchId = null; editingCouponCode = null;
    productModalContext = null; branchModalContext = null; couponModalContext = null;
    productEditorSnapshot = null; branchEditorBaseline = null; couponEditorBaseline = null;
    groupsEditorInvalid = null;
    Object.assign(orderModalState, { orderId: null, expectedStatus: null, submitting: false, dirty: false });
    for (const id of ['order-modal', 'chat-modal']) {
        const modal = document.getElementById(id);
        if (modal?.dataset) { delete modal.dataset.orderId; delete modal.dataset.chatId; }
    }
    for (const id of ['om-body', 'om-foot', 'chatm-body', 'chatm-foot']) {
        const element = document.getElementById(id);
        if (element) element.innerHTML = '';
    }
    const productForm = $('#product-form');
    if (productForm && typeof productForm.reset === 'function') productForm.reset();
    for (const id of ['br-name', 'br-address', 'br-phone', 'br-hours', 'br-delivery-fee', 'br-delivery-min',
        'cm-code', 'cm-value', 'cm-min', 'cm-label', 'cm-expires', 'cm-maxuses']) {
        const element = document.getElementById(id);
        if (element) element.value = '';
    }
    for (const id of ['br-active', 'br-delivery', 'cm-once', 'cm-active']) {
        const element = document.getElementById(id);
        if (element) element.checked = false;
    }
    const sizes = $('#pm-sizes');
    if (sizes?.replaceChildren) sizes.replaceChildren();
    const groups = $('#pm-groups');
    if (groups?.replaceChildren) groups.replaceChildren();
    const toasts = $('#toasts');
    if (toasts?.replaceChildren) toasts.replaceChildren();
}

function closeModal(target) {
    // Sin elemento explícito (Escape, botones, referencias de manejador que
    // reciben el evento) se retira solo la capa superior del stack.
    const overlay = target instanceof Element
        ? (target.closest('.modal-overlay') || (target.classList?.contains('modal-overlay') ? target : null))
        : modalStack.at(-1);
    if (!overlay || !overlay.classList.contains('active')) return;
    overlay.classList.remove('active');
    overlay.setAttribute('aria-hidden', 'true');
    const index = modalStack.indexOf(overlay);
    if (index >= 0) modalStack.splice(index, 1);
    if (overlay.id === 'confirm-modal' && confirmResolver) { const r = confirmResolver; confirmResolver = null; r(false); }
    modalFocusVersion++;
    if (modalStack.length) {
        const top = modalStack.at(-1);
        (top.querySelector('.modal') || top).focus();
        return;
    }
    ['panel-view','login-view','onboarding-view','verify-view','admin-locale-bar'].forEach(id=>{const el=document.getElementById(id);if(el)el.inert=false;});
    const pageFooter = document.querySelector('footer');
    if (pageFooter) pageFooter.inert = false;
    if(modalReturnFocus?.isConnected)modalReturnFocus.focus();modalReturnFocus=null;
}

function openAdminModal(modal) {
    if(!modal)return;
    const focusVersion = ++modalFocusVersion;
    if (!modalStack.includes(modal)) {
        // El foco de retorno es del flujo que abrió la primera capa: los
        // confirms apilados devuelven el foco al dialogo padre, no al body.
        if (!modalStack.length) modalReturnFocus = document.activeElement;
        modalStack.push(modal);
    }
    modal.classList.add('active');modal.setAttribute('aria-hidden','false');
    const dialog=modal.querySelector('.modal')||modal;dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('tabindex','-1');
    const title=dialog.querySelector('h3');if(title?.id)dialog.setAttribute('aria-labelledby',title.id);
    ['panel-view','login-view','onboarding-view','verify-view','admin-locale-bar'].forEach(id=>{const el=document.getElementById(id);if(el)el.inert=true;});
    const pageFooter = document.querySelector('footer');
    if (pageFooter) pageFooter.inert = true;
    const focusables=()=>[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')].filter(el=>el.getClientRects().length&&!el.hidden);
    dialog.onkeydown=e=>{if(e.key!=='Tab')return;const items=focusables(),first=items[0],last=items.at(-1);if(!first){e.preventDefault();dialog.focus();}else if(e.shiftKey&&(document.activeElement===first||document.activeElement===dialog)){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}};
    (focusables()[0]||dialog).focus();
    // Visibility/transform transitions can reject the first focus request.
    // Do not steal focus if the user already entered the active dialog.
    const ensureFocus = () => {
        if (focusVersion !== modalFocusVersion || !modal.classList.contains('active') || dialog.contains(document.activeElement)) return;
        (focusables()[0] || dialog).focus();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(ensureFocus);
    setTimeout(ensureFocus, 340);
}


function paymentMessage(value) {
    const messages={
        service_not_configured:AT("Los pagos en línea todavía no están configurados. Puedes contactar a ventas.", "Online payments are not configured yet. You can contact sales.", "Os pagamentos online ainda não estão configurados. Fale com a equipe de vendas."),
        service_unavailable:AT("El servicio no está disponible en este momento. Vuelve a intentarlo.", "The service is unavailable right now. Try again.", "O serviço está indisponível no momento. Tente novamente."),
        provider_unavailable:AT("Este proveedor aún no está listo para cobrar. Revisa su configuración.", "This provider is not ready to accept payments. Check its settings.", "Este provedor ainda não está pronto para receber pagamentos. Confira as configurações."),
        merchant_not_ready:AT("La cuenta de comercio necesita completar su verificación.", "The merchant account needs to complete verification.", "A conta do vendedor precisa concluir a verificação."),
        price_not_configured:AT("Todavía no hay un precio publicado para esta moneda.", "No price has been published for this currency yet.", "Ainda não há preço publicado para esta moeda."),
        currency_not_supported:AT("El proveedor no admite esta moneda.", "The provider does not support this currency.", "O provedor não aceita esta moeda."),
        quote_expired:AT("El precio venció. Actualiza los medios de pago antes de continuar.", "The quote expired. Refresh the payment methods before continuing.", "O preço expirou. Atualize as formas de pagamento antes de continuar."),
        email_verification_required:AT("Verifica tu email y actualiza la sesión para continuar.", "Verify your email and refresh your session to continue.", "Verifique seu email e atualize a sessão para continuar."),
        integration_encryption_unconfigured:AT("El administrador debe completar la configuración segura de los pagos.", "The administrator must complete secure payment setup.", "O administrador deve concluir a configuração segura dos pagamentos."),
        mercadopago_application_not_configured:AT("El administrador debe configurar la aplicación de Mercado Pago.", "The administrator must configure the Mercado Pago application.", "O administrador deve configurar o aplicativo do Mercado Pago."),
        upstream_timeout:AT("La confirmación está tardando. Consulta el estado antes de pagar otra vez.", "Confirmation is taking longer. Check the status before paying again.", "A confirmação está demorando. Consulte o status antes de pagar novamente."),
        'Connect this provider in Settings.':AT("La cuenta del proveedor aún no está conectada.", "The provider account is not connected yet.", "A conta do provedor ainda não está conectada."),
        'Server encryption key is required.':AT("El administrador debe completar la configuración segura de los pagos.", "The administrator must complete secure payment setup.", "O administrador deve concluir a configuração segura dos pagamentos."),
        'Sandbox verification is required before live activation.':AT("Faltan las pruebas de pago y webhooks antes de activar los cobros reales.", "Payment and webhook tests must pass before live payments can be enabled.", "Os testes de pagamento e webhooks devem passar antes de ativar cobranças reais."),
        'Sandbox checkout is restricted to an explicitly enabled test environment.':AT("Esta cuenta de prueba solo puede usarse en un entorno de pruebas habilitado.", "This test account can only be used in an enabled test environment.", "Esta conta de teste só pode ser usada em um ambiente de testes habilitado."),
        'Verified merchant identity and webhook are required.':AT("Completa el ID de comercio verificado y el webhook de esta cuenta.", "Complete the verified merchant ID and this account’s webhook.", "Complete o ID verificado do vendedor e o webhook desta conta."),
        'Verified Stripe account and webhook are required.':AT("Completa la cuenta Stripe verificada y su webhook.", "Complete the verified Stripe account and its webhook.", "Complete a conta Stripe verificada e seu webhook."),
        'Verified seller and webhook are required.':AT("Completa la cuenta de comercio verificada y su webhook.", "Complete the verified merchant account and its webhook.", "Complete a conta do vendedor verificada e seu webhook."),
        'A verified Mexico seller and an MXN price are required.':AT("Mercado Pago requiere una cuenta verificada de México y un precio MXN.", "Mercado Pago requires a verified Mexican account and an MXN price.", "O Mercado Pago requer uma conta mexicana verificada e um preço em MXN."),
        'Reconnect this provider in Settings; its credentials are unavailable.':AT("Vuelve a conectar este proveedor: sus credenciales no están disponibles.", "Reconnect this provider: its credentials are unavailable.", "Reconecte este provedor: suas credenciais estão indisponíveis.")
    };
    return Object.prototype.hasOwnProperty.call(messages,value)?messages[value]:(/^[a-z]+(?:_[a-z0-9]+)+$/.test(String(value))?AT("No se pudo completar la operación. Revisa la configuración o contacta a soporte.", "Could not complete the operation. Check the settings or contact support.", "Não foi possível concluir a operação. Confira as configurações ou fale com o suporte."):String(value||AT("No se pudo completar la operación", "Could not complete the operation", "Não foi possível concluir a operação")));
}

function verifiedPaymentUrl(value) {
    const url=new URL(String(value),location.origin);
    const allowed=['paypal.com','stripe.com','mercadopago.com','mercadopago.com.mx','mercadopago.com.br','mercadopago.com.ar','mercadopago.cl','mercadopago.com.co','mercadopago.com.pe','mercadopago.com.uy'];
    if(url.origin===location.origin && url.pathname.startsWith('/api/'))return url.href;
    if(url.protocol!=='https:'||!allowed.some(host=>url.hostname===host||url.hostname.endsWith('.'+host)))throw new Error(AT("El proveedor devolvió un enlace no válido", "The provider returned an invalid link", "O provedor retornou um link inválido"));
    return url.href;
}
function storePlatformAttempt(value) {try{sessionStorage.setItem('pizzago_platform_attempt',JSON.stringify(value));}catch{}}
function readPlatformAttempt() {try{return JSON.parse(sessionStorage.getItem('pizzago_platform_attempt')||'null');}catch{return null;}}
function platformStatusText(status) {
    return ({awaiting_payment:AT("El pago aún no está confirmado.", "Payment is not confirmed yet.", "O pagamento ainda não foi confirmado."),processing:AT("Estamos verificando el pago. Puedes volver a consultar sin pagar otra vez.", "We are verifying the payment. You can check again without paying again.", "Estamos verificando o pagamento. Você pode consultar novamente sem pagar outra vez."),fulfilled:AT("Pago confirmado.", "Payment confirmed.", "Pagamento confirmado."),failed:AT("El pago no se completó. Revisa el estado antes de volver a pagar.", "Payment was not completed. Check its status before paying again.", "O pagamento não foi concluído. Consulte o status antes de pagar novamente."),cancelled:AT("El pago se canceló.", "Payment was cancelled.", "O pagamento foi cancelado."),refunded:AT("Este pago fue reembolsado.", "This payment was refunded.", "Este pagamento foi reembolsado."),disputed:AT("Este pago está en revisión.", "This payment is under review.", "Este pagamento está em análise.")})[status]||AT("Consultando el estado del pago.", "Checking payment status.", "Consultando o status do pagamento.");
}
async function recoverPlatformPayment(api,onFulfilled,note) {
    const params=new URLSearchParams(location.search),saved=readPlatformAttempt();
    const attemptId=params.get('attemptId')||saved?.attemptId;
    if(!attemptId||!/^[A-Za-z0-9_-]{8,180}$/.test(attemptId))return;
    if(note)setAdminCopy(note, () => AT("Consultando tu pago…", "Checking your payment…", "Consultando seu pagamento…"));
    try{
        let data=await api('/api/checkout?attemptId='+encodeURIComponent(attemptId));
        if(params.get('payment')==='success'&&data.status==='awaiting_payment'&&(data.paypalOrderId||saved?.provider==='paypal'||params.has('PayerID'))){
            data=await api('/api/checkout',{action:'capture',attemptId});
        }
        if(note)setAdminCopy(note,()=>platformStatusText(data.status));
        if(data.status==='fulfilled'){onFulfilled(data);}
        else if(note&&['awaiting_payment','processing'].includes(data.status)){
            const retry=document.createElement('button');retry.type='button';retry.className='btn btn-secondary btn-sm';setAdminCopy(retry, () => AT("Volver a consultar", "Check again", "Consultar novamente"));
            retry.addEventListener('click',()=>recoverPlatformPayment(api,onFulfilled,note));note.append(document.createTextNode(' '),retry);
        }
    }catch(error){if(note)setAdminCopy(note, () => AT("No se pudo verificar el pago. Conserva esta página y vuelve a consultar. ", "Could not verify the payment. Keep this page and check again. ", "Não foi possível verificar o pagamento. Mantenha esta página e consulte novamente. ")+error.message);}
}
async function mountPlatformCheckout({box,product,planKey,currency,api,onFulfilled,valid=()=>true}) {
    if(!box)return;setAdminCopy(box, () => AT("Consultando precio y medios de pago…", "Checking price and payment methods…", "Consultando preço e formas de pagamento…"));
    try{
        const result=await api('/api/checkout',{action:'quote',product,...(planKey?{planKey}:{}),currency});
        if(!valid())return;
        const quote=result.quote||result;
        if(!quote.id||!Number.isSafeInteger(quote.totalMinor)||quote.totalMinor<=0||!['USD','MXN'].includes(quote.currency))throw new Error(AT("No hay un precio publicado para esta moneda", "No price is published for this currency", "Não há preço publicado para esta moeda"));
        box.replaceChildren();
        const total=document.createElement('p');total.className='checkout-quote';setAdminCopy(total,()=>AT('Total: ', 'Total: ', 'Total: ')+window.PizzaGoCore.formatMoney(quote.totalMinor,quote.currency,adminLocale()));box.append(total);
        const note=document.createElement('p');note.setAttribute('role','status');note.className='muted';
        const providerBox=document.createElement('div');providerBox.className='provider-buttons';box.append(providerBox,note);
        const providers=Array.isArray(result.providers)?result.providers:[];
        if(!providers.length){setAdminCopy(note, () => AT("No hay medios de pago disponibles. Contacta a ventas.", "No payment methods available. Contact sales.", "Não há formas de pagamento disponíveis. Fale com a equipe de vendas."));return;}
        if(!providers.some(provider=>provider.ready))setAdminCopy(note, () => AT("Los cobros en línea estarán disponibles cuando la cuenta y sus webhooks hayan completado la configuración y las pruebas de verificación.", "Online payments will be available after account and webhook setup and verification tests are complete.", "Os pagamentos online estarão disponíveis após concluir a configuração e os testes de verificação da conta e dos webhooks."));
        for(const provider of providers){
            if(!['paypal','stripe','mercadopago'].includes(provider.id))continue;
            const wrap=document.createElement('div');
            const button=document.createElement('button');button.type='button';button.className='btn btn-primary';button.dataset.provider=provider.id;setAdminCopy(button,()=>AT("Pagar con ", "Pay with ", "Pagar com ")+String(provider.label||provider.id));button.disabled=!provider.ready;
            wrap.append(button);
            if(!provider.ready){const reason=document.createElement('p');reason.className='muted';setAdminCopy(reason, () => paymentMessage(provider.reason||AT("Este medio todavía no está configurado para esta moneda.", "This method is not configured for this currency yet.", "Esta forma de pagamento ainda não está configurada para esta moeda.")));wrap.append(reason);}
            providerBox.append(wrap);
            let idempotencyKey;try{const key='pg_checkout_'+quote.id+'_'+provider.id;idempotencyKey=sessionStorage.getItem(key)||crypto.randomUUID();sessionStorage.setItem(key,idempotencyKey);}catch{idempotencyKey=crypto.randomUUID();}
            button.addEventListener('click',async()=>{
                if(button.disabled||!valid())return;
                providerBox.querySelectorAll('button').forEach(b=>b.disabled=true);setAdminCopy(note,()=>AT("Preparando el pago…", "Preparing payment…", "Preparando o pagamento…"));
                try{
                    const started=await api('/api/checkout',{action:'start',quoteId:quote.id,provider:provider.id,idempotencyKey});
                    if(!started.attemptId)throw new Error(AT("No se pudo crear el intento de pago", "Could not create a payment attempt", "Não foi possível criar a tentativa de pagamento"));
                    storePlatformAttempt({attemptId:started.attemptId,product,provider:provider.id});
                    if(started.status==='fulfilled'){onFulfilled(started);setAdminCopy(note,()=>platformStatusText(started.status));return;}
                    if(started.redirectUrl){location.assign(verifiedPaymentUrl(started.redirectUrl));return;}
                    setAdminCopy(note,()=>platformStatusText(started.status));await recoverPlatformPayment(api,onFulfilled,note);
                }catch(error){setAdminCopy(note, () => error.message||AT("No se pudo iniciar el pago", "Could not start payment", "Não foi possível iniciar o pagamento"));providerBox.querySelectorAll('button').forEach(b=>{const p=providers.find(x=>b.dataset.provider===x.id);b.disabled=!p?.ready;});}
            });
        }
    }catch(error){if(valid()){box.replaceChildren();const message=document.createElement('p');message.setAttribute('role','status');setAdminCopy(message, () => error.message||AT("No se pudo consultar el precio", "Could not load the price", "Não foi possível consultar o preço"));box.append(message);const retry=document.createElement('button');retry.type='button';retry.className='btn btn-secondary';setAdminCopy(retry, () => AT('Reintentar', 'Retry', 'Tentar novamente'));retry.addEventListener('click',()=>mountPlatformCheckout({box,product,planKey,currency,api,onFulfilled,valid}));box.append(retry);}}
}
