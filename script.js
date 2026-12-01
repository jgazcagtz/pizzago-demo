/* ============================================================
   PizzaGo! — App core (2026 redesign)
   ============================================================ */
'use strict';

/* ---------- Config ---------- */
let FIREBASE_CONFIG = null;   // se carga de /api/config (sin credenciales en el repo)
const PAYPAL_CLIENT_ID = 'sb'; // sandbox — el panel admin lo sobrescribe desde settings

/* ---------- Multi-tenant: ?store=<uid> = tienda de un usuario ---------- */
const TENANT_ID = new URLSearchParams(location.search).get('store') || null;
const storageKey = name => `pizzago_${name}_v3:${TENANT_ID || 'demo'}`;
function readStorage(key, fallback = null) { try { return localStorage.getItem(key) || fallback; } catch (_) { return fallback; } }
function writeStorage(key, value) { try { localStorage.setItem(key, value); } catch (_) { /* storage may be unavailable */ } }
function preferredScrollBehavior() { return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth'; }
let catalogReady = !TENANT_ID;
if (TENANT_ID) MENU_ITEMS.length = 0;


const DEFAULT_GRADS = {
    combos: ['#7C5CFF', '#B15CFF'], pizzas: ['#FF9A3D', '#FF6B35'],
    premium: ['#FFC93D', '#FF8A3D'], sides: ['#F5B14C', '#E8833A'],
    drinks: ['#38BDF8', '#0EA5E9'], desserts: ['#FF7EB3', '#FF6B6B']
};

/* Términos de delivery semilla de la demo. En tiendas reales viven en el
   documento de cada sucursal; en la demo Firestore manda y esto rellena
   los huecos para que el modo delivery funcione sin sembrar la base. */
const DEMO_BRANCH_DELIVERY = {
    centro: { deliveryEnabled: true, deliveryFee: 35, deliveryMinOrder: 200 },
    norte: { deliveryEnabled: true, deliveryFee: 45, deliveryMinOrder: 250 }
};
const demoBranchTerms = b => TENANT_ID ? b : { ...(DEMO_BRANCH_DELIVERY[String(b.id)] || {}), ...b };

/* Semilla del catálogo para la demo: Firestore manda, pero los campos PT que
   falten en los documentos se rellenan desde aquí — mismo resultado que
   re-sembrar "Copiar menú demo" sin escribir datos de producción. */
const DEMO_MENU_SEED = TENANT_ID ? [] : MENU_ITEMS.map(it => JSON.parse(JSON.stringify(it)));
function overlayDemoTranslations(items) {
    for (const doc of items) {
        const seed = DEMO_MENU_SEED.find(s => String(s.id) === String(doc.id));
        if (!seed) continue;
        doc.namePt = doc.namePt || seed.namePt || doc.name;
        doc.descPt = doc.descPt || seed.descPt || doc.desc;
        if (Array.isArray(doc.sizes)) doc.sizes.forEach((s, i) => {
            s.namePt = s.namePt || seed.sizes?.[i]?.namePt || s.name;
        });
        if (Array.isArray(doc.groups)) doc.groups.forEach((g, gi) => {
            const seedGroup = seed.groups?.find(sg => sg.name === g.name) || seed.groups?.[gi];
            g.namePt = g.namePt || seedGroup?.namePt || g.name;
            if (Array.isArray(g.choices)) g.choices.forEach((c, ci) => {
                const seedChoice = seedGroup?.choices?.find(sc => sc.label === c.label) || seedGroup?.choices?.[ci];
                c.labelPt = c.labelPt || seedChoice?.labelPt || c.label;
            });
        });
    }
    return items;
}

/* ---------- State ---------- */
let auth = null, db = null, firebaseReady = false;
let currentUser = null;
let cart = [];               // {key, id, nameEs, nameEn, size, optionsTextEs, optionsTextEn, unitPrice, quantity, image, grad}
let currentLang = readStorage('pizzago_lang', 'es');
if (!['es', 'en', 'pt'].includes(currentLang)) currentLang = 'es';
let currentTheme = readStorage('pizzago_theme', window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
let ordersUnsubscribe = null;
let sheetItem = null;        // item abierto en la ficha
let sheetQty = 1;
let searchQuery = '';
let storeSettings = TENANT_ID ? {} : { ...DEFAULT_SETTINGS }; // Seed contact data is demo-only.
let branches = [];                             // sucursales (Firestore o semilla)
let selectedBranch = null;                     // sucursal elegida para pickup
let fulfillmentMode = readStorage(storageKey('fmode'), 'pickup');
if (!['pickup', 'delivery'].includes(fulfillmentMode)) fulfillmentMode = 'pickup';
let couponCode = '';                           // cupón en vivo durante el checkout
let menuUnsubscribe = null, settingsUnsubscribe = null, branchesUnsubscribe = null;
let paypalLoadedFor = null;
let tenantStore = null;        // documento stores/{uid} (tienda multi-tenant)
let tenantActive = !TENANT_ID;       // pasa la puerta: prueba vigente / licencia / no suspendida

/* ============================================================
   i18n
   ============================================================ */
const STRINGS = {
    es: {
        pickupMode: 'Pickup en tienda', pickupTime: 'Listo en 15–25 min · sin cargo', login: 'Entrar',
        heroTop: 'Sabor artesanal,', heroEm: 'listo en minutos',
        searchPh: 'Busca pepperoni, alitas, postres…', badgeFast: 'Pickup', badgeRated: 'Menú online',
        badgePay: 'Pago al finalizar', favTitle: 'Los favoritos', favSub: 'Lo que todos piden una y otra vez',
        noResults: 'No encontramos eso…', noResultsSub: 'Prueba con “pepperoni”, “alitas” o “postre”.', seeAll: 'Ver todo el menú',
        footerNote: 'Pizza artesanal hecha al momento. Solo pickup: calientita, sin esperas.',
        footerHours: 'Horario', footerContact: 'Contacto', footerMade: 'Hecho con corazón y mucha mozzarella',
        navHome: 'Inicio', navMenu: 'Menú', navOrders: 'Pedidos', navProfile: 'Perfil', viewCart: 'Ver carrito',
        yourCart: 'Tu carrito', cartEmptyTitle: 'Tu carrito está vacío', cartEmptySub: 'Una pizza te está esperando en el menú.',
        cartEmptyCta: 'Explorar el menú', subtotal: 'Subtotal', pickupFee: 'Pickup en tienda', free: '$0 · Gratis',
        total: 'Total', checkout: 'Continuar al pago', authTitle: 'Bienvenido a PizzaGo', myOrders: 'Mis pedidos',
        logout: 'Cerrar sesión', email: 'Email', password: 'Contraseña', loginCta: 'Iniciar sesión',
        noAccount: '¿No tienes cuenta?', signupHere: 'Regístrate aquí', signupCta: 'Crear cuenta',
        gmailNote: 'Regístrate con tu correo electrónico.',
        gmailOnly: 'El acceso con Google es para cuentas de Gmail (@gmail.com).',
        haveAccount: '¿Ya tienes cuenta?', loginHere: 'Inicia sesión aquí', orContinue: 'o continúa con',
        checkoutTitle: 'Finalizar pedido · Pickup', phone: 'Teléfono de contacto', payMethod: 'Método de pago',
        payOnline: 'Pago online seguro', payCash: 'Efectivo', payCashSub: 'Al recoger en tienda',
        payWithPaypalMe: 'Pagar con PayPal.me', payLinkNote: 'Tu pedido se registra de inmediato; completa el pago en la ventana que se abre.',
        confirmCash: 'Confirmar pedido (efectivo)', orderDone: 'Pedido recibido',
        orderDoneSub: 'Consulta el estado en Mis pedidos.', notifyWa: 'Notificar por WhatsApp',
        orderAgain: 'Hacer otro pedido', backToCart: 'Volver al carrito', updateData: 'Actualiza tus datos',
        updateDataSub: 'Para notificarte sobre tus pedidos necesitamos tu WhatsApp o teléfono.', saveContinue: 'Guardar y continuar',
        // JS-side
        size: 'Tamaño', notes: 'Notas especiales', notesPh: 'Sin cebolla, extra crujiente…', add: 'Agregar',
        added: 'añadido al carrito', removed: 'eliminado del carrito', loginNeeded: 'Inicia sesión para continuar con tu pedido',
        upsellTitle: '¿Completas tu pedido?', items: 'artículos', item: 'artículo',
        orderSummary: 'Resumen', edit: 'Editar', processing: 'Procesando…', whatsappMsg: 'Hola, acabo de realizar mi pedido PizzaGo!, orden #',
        ordersEmpty: 'Aún no tienes pedidos.', ordersError: 'Error cargando pedidos.',
        trkReceived: 'Recibido', trkReceivedSub: 'Confirmamos tu pedido', trkPreparing: 'Preparando',
        trkPreparingSub: 'En el horno', trkReady: 'Lista para recoger', trkReadySub: '¡Ven por ella!', trkDone: 'Entregado',
        trkDoneSub: '¡Gracias!', trkCancelled: 'Cancelado', eta: 'Hora estimada', single: 'Único',
        loadingOrders: 'Cargando pedidos…', demoMode: 'Modo demo: conexión no disponible',
        branchTitle: '¿Dónde recoges?', branchSub: 'Elige la sucursal más cercana. Tu pedido se prepara ahí.',
        modePickup: 'Recoger', modeDelivery: 'Domicilio', deliveryAddress: 'Dirección de entrega',
        deliveryAddressPh: 'Calle, número, colonia y referencias', couponPh: 'Código de descuento', couponApply: 'Aplicar',
        feeDelivery: 'Delivery', feeAtCheckout: 'Se calcula en el checkout',
        readyOnWay: 'En camino', readyOnWaySub: '¡Tu pedido va en camino!', deliveryTo: 'Entrega en',
    },
    en: {
        pickupMode: 'Store pickup', pickupTime: 'Ready in 15–25 min · free', login: 'Sign in',
        heroTop: 'Artisan flavor,', heroEm: 'ready in minutes',
        searchPh: 'Search pepperoni, wings, desserts…', badgeFast: 'Pickup', badgeRated: 'Online menu',
        badgePay: 'Pay at checkout', favTitle: 'Fan favorites', favSub: 'What everyone orders again and again',
        noResults: 'We couldn’t find that…', noResultsSub: 'Try “pepperoni”, “wings” or “dessert”.', seeAll: 'View full menu',
        footerNote: 'Artisan pizza made to order. Pickup only: hot, no waiting.',
        footerHours: 'Hours', footerContact: 'Contact', footerMade: 'Made with heart and lots of mozzarella',
        navHome: 'Home', navMenu: 'Menu', navOrders: 'Orders', navProfile: 'Profile', viewCart: 'View cart',
        yourCart: 'Your cart', cartEmptyTitle: 'Your cart is empty', cartEmptySub: 'A pizza is waiting for you on the menu.',
        cartEmptyCta: 'Browse the menu', subtotal: 'Subtotal', pickupFee: 'Store pickup', free: '$0 · Free',
        total: 'Total', checkout: 'Continue to payment', authTitle: 'Welcome to PizzaGo', myOrders: 'My orders',
        logout: 'Sign out', email: 'Email', password: 'Password', loginCta: 'Sign in',
        noAccount: 'No account yet?', signupHere: 'Sign up here', signupCta: 'Create account',
        gmailNote: 'Sign up with your email address.',
        gmailOnly: 'Google sign-in is for Gmail accounts (@gmail.com).',
        haveAccount: 'Already have an account?', loginHere: 'Sign in here', orContinue: 'or continue with',
        checkoutTitle: 'Checkout · Pickup', phone: 'Contact phone', payMethod: 'Payment method',
        payOnline: 'Secure online payment', payCash: 'Cash', payCashSub: 'Pay at pickup',
        payWithPaypalMe: 'Pay with PayPal.me', payLinkNote: 'Your order is registered immediately; complete the payment in the window that opens.',
        confirmCash: 'Confirm order (cash)', orderDone: 'Order received',
        orderDoneSub: 'Check the status in My orders.', notifyWa: 'Notify via WhatsApp',
        orderAgain: 'Order again', backToCart: 'Back to cart', updateData: 'Update your info',
        updateDataSub: 'To notify you about your orders we need your WhatsApp or phone number.', saveContinue: 'Save and continue',
        size: 'Size', notes: 'Special notes', notesPh: 'No onions, extra crispy…', add: 'Add',
        added: 'added to cart', removed: 'removed from cart', loginNeeded: 'Sign in to continue with your order',
        upsellTitle: 'Complete your order?', items: 'items', item: 'item',
        orderSummary: 'Summary', edit: 'Edit', processing: 'Processing…', whatsappMsg: 'Hi, I just placed my PizzaGo! order #',
        ordersEmpty: 'No orders yet.', ordersError: 'Error loading orders.',
        trkReceived: 'Received', trkReceivedSub: 'Order confirmed', trkPreparing: 'Preparing',
        trkPreparingSub: 'In the oven', trkReady: 'Ready for pickup', trkReadySub: 'Come get it!', trkDone: 'Delivered',
        trkDoneSub: 'Thanks!', trkCancelled: 'Cancelled', eta: 'Estimated time', single: 'Single',
        loadingOrders: 'Loading orders…', demoMode: 'Demo mode: connection unavailable',
        branchTitle: 'Where will you pick up?', branchSub: 'Choose the closest branch. Your order is prepared there.',
        modePickup: 'Pickup', modeDelivery: 'Delivery', deliveryAddress: 'Delivery address',
        deliveryAddressPh: 'Street, number, area and references', couponPh: 'Discount code', couponApply: 'Apply',
        feeDelivery: 'Delivery', feeAtCheckout: 'Calculated at checkout',
        readyOnWay: 'On its way', readyOnWaySub: 'Your order is on its way!', deliveryTo: 'Deliver to',
    },
    pt: {
        pickupMode: 'Retirada na loja', pickupTime: 'Pronto em 15–25 min · grátis', login: 'Entrar',
        heroTop: 'Sabor artesanal,', heroEm: 'pronto em minutos',
        searchPh: 'Busque pepperoni, asas, sobremesas…', badgeFast: 'Retirada', badgeRated: 'Cardápio online',
        badgePay: 'Pagamento no checkout', favTitle: 'Os favoritos', favSub: 'O que todo mundo pede sempre',
        noResults: 'Não encontramos isso…', noResultsSub: 'Tente “pepperoni”, “asas” ou “sobremesa”.', seeAll: 'Ver menu completo',
        footerNote: 'Pizza artesanal feita na hora. Só retirada: quentinha, sem esperas.',
        footerHours: 'Horário', footerContact: 'Contato', footerMade: 'Feito com coração e muita mussarela',
        navHome: 'Início', navMenu: 'Menu', navOrders: 'Pedidos', navProfile: 'Perfil', viewCart: 'Ver carrinho',
        yourCart: 'Seu carrinho', cartEmptyTitle: 'Seu carrinho está vazio', cartEmptySub: 'Uma pizza está esperando por você no menu.',
        cartEmptyCta: 'Explorar o menu', subtotal: 'Subtotal', pickupFee: 'Retirada na loja', free: '$0 · Grátis',
        total: 'Total', checkout: 'Ir para o pagamento', authTitle: 'Bem-vindo à PizzaGo', myOrders: 'Meus pedidos',
        logout: 'Sair', email: 'Email', password: 'Senha', loginCta: 'Entrar',
        noAccount: 'Ainda não tem conta?', signupHere: 'Cadastre-se aqui', signupCta: 'Criar conta',
        gmailNote: 'Cadastre-se com seu e-mail.',
        gmailOnly: 'O acesso com Google é para contas Gmail (@gmail.com).',
        haveAccount: 'Já tem conta?', loginHere: 'Entre aqui', orContinue: 'ou continue com',
        checkoutTitle: 'Finalizar pedido · Retirada', phone: 'Telefone de contato', payMethod: 'Forma de pagamento',
        payOnline: 'Pagamento online seguro', payCash: 'Dinheiro', payCashSub: 'Pague na retirada',
        payWithPaypalMe: 'Pagar com PayPal.me', payLinkNote: 'Seu pedido é registrado imediatamente; conclua o pagamento na janela que se abre.',
        confirmCash: 'Confirmar pedido (dinheiro)', orderDone: 'Pedido recebido',
        orderDoneSub: 'Consulte o status em Meus pedidos.', notifyWa: 'Notificar por WhatsApp',
        orderAgain: 'Pedir novamente', backToCart: 'Voltar ao carrinho', updateData: 'Atualize seus dados',
        updateDataSub: 'Para avisar sobre seus pedidos precisamos do seu WhatsApp ou telefone.', saveContinue: 'Salvar e continuar',
        size: 'Tamanho', notes: 'Observações', notesPh: 'Sem cebola, bem crocante…', add: 'Adicionar',
        added: 'adicionado ao carrinho', removed: 'removido do carrinho', loginNeeded: 'Entre para continuar com seu pedido',
        upsellTitle: 'Completa seu pedido?', items: 'itens', item: 'item',
        orderSummary: 'Resumo', edit: 'Editar', processing: 'Processando…', whatsappMsg: 'Olá, acabei de fazer meu pedido PizzaGo!, nº ',
        ordersEmpty: 'Você ainda não tem pedidos.', ordersError: 'Erro ao carregar pedidos.',
        trkReceived: 'Recebido', trkReceivedSub: 'Pedido confirmado', trkPreparing: 'Preparando',
        trkPreparingSub: 'No forno', trkReady: 'Pronto para retirada', trkReadySub: 'Venha buscar!', trkDone: 'Entregue',
        trkDoneSub: 'Obrigado!', trkCancelled: 'Cancelado', eta: 'Hora estimada', single: 'Único',
        loadingOrders: 'Carregando pedidos…', demoMode: 'Modo demo: conexão indisponível',
        branchTitle: 'Onde você vai retirar?', branchSub: 'Escolha a filial mais próxima. Seu pedido será preparado lá.',
        modePickup: 'Retirada', modeDelivery: 'Entrega', deliveryAddress: 'Endereço de entrega',
        deliveryAddressPh: 'Rua, número, bairro e referências', couponPh: 'Código de desconto', couponApply: 'Aplicar',
        feeDelivery: 'Entrega', feeAtCheckout: 'Calculado no checkout',
        readyOnWay: 'A caminho', readyOnWaySub: 'Seu pedido está a caminho!', deliveryTo: 'Entregar em',
    }
};
const L = k => (STRINGS[currentLang] && STRINGS[currentLang][k]) || STRINGS.es[k] || k;
/* Traducción inline de 3 vías para textos vivos en el JS */
const T = (es, en, pt) => currentLang === 'en' ? en : (currentLang === 'pt' ? (pt || es) : es);
const itemName = it => currentLang === 'en' ? (it.nameEn || it.name) : (currentLang === 'pt' ? (it.namePt || it.name) : it.name);
const itemDesc = it => currentLang === 'en' ? (it.descEn || it.desc) : (currentLang === 'pt' ? (it.descPt || it.desc) : it.desc);
const groupLabel = g => currentLang === 'en' ? (g.nameEn || g.name) : (currentLang === 'pt' ? (g.namePt || g.name) : g.name);
const choiceLabel = c => currentLang === 'en' ? (c.labelEn || c.label) : (currentLang === 'pt' ? (c.labelPt || c.label) : c.label);
const sizeLabel = s => {
    if (!s) return '';
    const demoLabels = !TENANT_ID && { 'Chica 25cm': ['Small 25cm', 'Pequena 25cm'], 'Mediana 30cm': ['Medium 30cm', 'Média 30cm'], 'Grande 40cm': ['Large 40cm', 'Grande 40cm'] }[s.name];
    return T(s.name, s.nameEn || demoLabels?.[0] || s.name, s.namePt || demoLabels?.[1] || s.name);
};
const catName = c => currentLang === 'en' ? (c.nameEn || c.name) : (currentLang === 'pt' ? (c.namePt || c.name) : c.name);

function applyI18n() {
    document.documentElement.lang = currentLang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = L(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = L(el.dataset.i18nPh); });
    const labels = { 'theme-toggle': T('Cambiar tema', 'Change theme', 'Mudar tema'), 'cart-icon': T('Ver carrito', 'View cart', 'Ver carrinho'), 'close-cart': T('Cerrar carrito', 'Close cart', 'Fechar carrinho'), 'pickup-pill': T('Cambiar sucursal', 'Change pickup branch', 'Mudar unidade'), 'branch-sheet': T('Sucursales', 'Pickup branches', 'Unidades'), 'item-sheet': T('Detalle de producto', 'Product details', 'Detalhes do produto'), 'ai-close': T('Cerrar chat', 'Close chat', 'Fechar chat'), 'orders-button': L('myOrders') };
    Object.entries(labels).forEach(([id, label]) => document.getElementById(id)?.setAttribute('aria-label', label));
    ['sheet-close', 'close-auth', 'close-orders', 'close-checkout', 'close-branch-sheet'].forEach(id => document.getElementById(id)?.setAttribute('aria-label', T('Cerrar', 'Close', 'Fechar')));
    const refresh = document.getElementById('checkout-refresh'); if (refresh) refresh.textContent = T('Verificar precios y pagos de nuevo', 'Recheck prices and payment methods', 'Verificar preços e pagamentos novamente');
    // widget IA
    document.querySelectorAll('[data-ai-fab-label]').forEach(el => { el.textContent = AIL('aiFab'); });
    const aiInput = document.getElementById('ai-input');
    if (aiInput) aiInput.placeholder = AIL('aiPh');
    const aiConfirm = document.getElementById('ai-confirm-btn');
    if (aiConfirm) aiConfirm.innerHTML = '<i class="fa-solid fa-check"></i> ' + AIL('aiConfirm');
    hydrateIcons();
    const langBtn = document.getElementById('lang-toggle');
    if (langBtn) langBtn.textContent = { es: 'EN', en: 'PT', pt: 'ES' }[currentLang] || 'EN';
    syncFulfillmentUI();
    document.title = (TENANT_ID && tenantStore && tenantStore.storeName)
        ? `${tenantStore.storeName} — ${T('Pide online', 'Order online', 'Peça online')} · ${T('Pickup en minutos', 'Pickup in minutes', 'Retirada em minutos')}`
        : currentLang === 'en'
            ? `${BRAND.name} — Premium Pizza · Pickup in minutes`
            : currentLang === 'pt'
                ? `${BRAND.name} — Pizza Premium · Retirada em minutos`
                : `${BRAND.name} — Pizza Premium · Pickup en minutos`;
}

/* idiomas soportados por la tienda (ciclo del botón) */
const LANGS = ['es', 'en', 'pt'];

/* Rellena elementos <el data-icon="nombre"> con su SVG */
function hydrateIcons(root) {
    (root || document).querySelectorAll('[data-icon]').forEach(el => {
        el.innerHTML = pgIcon(el.dataset.icon);
    });
}

/* ============================================================
   Helpers
   ============================================================ */
const $ = s => document.querySelector(s);
// moneda resuelta igual que el servidor (lib/commerce.js): string plano o
// mapa { code } del documento de la tienda; fallback BRAND.
const CUR = () => {
    const raw = storeSettings.currency, fallback = typeof BRAND !== 'undefined' ? BRAND.currency.code : 'MXN';
    const code = (/^[A-Z]{3}$/.test(String(raw || '')) && String(raw)) || (/^[A-Z]{3}$/.test(String(raw?.code || '')) && String(raw.code)) || fallback;
    return { ...(typeof BRAND !== 'undefined' ? BRAND.currency : { symbol: '$', code: 'MXN', position: 'before' }), code };
};
const money = n => window.PizzaGoCore.formatMoney(Math.round(Number(n || 0) * 100), CUR().code, currentLang);
const money2 = money;
const gradOf = it => Array.isArray(it.grad) && it.grad.length === 2 && it.grad.every(c => /^#[0-9a-f]{3,8}$/i.test(c)) ? it.grad : DEFAULT_GRADS[it.cat] || ['#FF9A3D', '#FF6B35'];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const itemById = id => MENU_ITEMS.find(i => String(i.id) === String(id) && i.available !== false);

const BADGES = {
    popular: { cls: 'tag-popular', es: 'Popular', en: 'Popular', pt: 'Popular' },
    nuevo: { cls: 'tag-new', es: 'Nuevo', en: 'New', pt: 'Novo' },
    oferta: { cls: 'tag-deal', es: 'Oferta', en: 'Deal', pt: 'Oferta' },
    picante: { cls: 'tag-spicy', es: 'Picante', en: 'Spicy', pt: 'Picante' },
    veggie: { cls: 'tag-veggie', es: 'Veggie', en: 'Veggie', pt: 'Veggie' }
};
const badgeTxt = b => currentLang === 'en' ? BADGES[b].en : (currentLang === 'pt' ? (BADGES[b].pt || BADGES[b].es) : BADGES[b].es);

function basePriceOf(it, sizeIdx) {
    if (it.sizes && it.sizes.length) return it.sizes[sizeIdx ?? 0].price;
    return it.price || 0;
}

function gradMarkSVG() { return `<span class="grad-mark">${pgIcon('pizza')}</span>`; }

function mediaHTML(it, mediaCls = 'item-media', imgAlt = '') {
    const grad = gradOf(it);
    return `
    <div class="${mediaCls}">
        <div class="grad-tile" style="background:var(--surface-2)">${gradMarkSVG()}</div>
        ${it.image ? `<img src="${esc(it.image)}" alt="${esc(imgAlt || itemName(it))}" loading="lazy"
            onload="this.classList.add('loaded')" onerror="this.closest('.${mediaCls}').classList.add('img-broken')">` : ''}
        ${BADGES[it.badge] ? `<div class="tag-row"><span class="tag ${BADGES[it.badge].cls}">${badgeTxt(it.badge)}</span></div>` : ''}
        ${it.strikePrice ? `<span class="tag-strike">${money(it.strikePrice)}</span>` : ''}
        ${!TENANT_ID ? `<span class="rating-chip">${T('Datos de ejemplo', 'Example data', 'Dados de exemplo')}</span>` : ''}
    </div>`;
}

/* ============================================================
   Init
   ============================================================ */
document.addEventListener('DOMContentLoaded', async () => {
    // lang from URL (?lang=en|es|pt) beats stored
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (LANGS.includes(urlLang)) { currentLang = urlLang; writeStorage('pizzago_lang', currentLang); }

    initTheme();
    applyI18n();
    renderPromos();
    renderCategoryNav();
    renderMenu();
    loadCart();
    updateCartUI();
    setupEventListeners();
    initializeDialogs();
    await loadFirebaseConfig();
    await globalThis.PizzaGoCore.loadFirebaseCompat().catch(() => {});
    initFirebase();
    // Tenant and language are part of the shareable storefront URL.
    initializeDialogs();
});

/* trae la config de Firebase del backend (generada sin credenciales en repo) */
async function loadFirebaseConfig() {
    try {
        const res = await fetch('/api/config');
        const data = await res.json();
        if (data && data.firebaseConfig) FIREBASE_CONFIG = data.firebaseConfig;
    } catch (e) { if (TENANT_ID) showTenantGate(T('No se pudo cargar la tienda. Recarga para volver a intentar.', 'Store unavailable. Reload to retry.', 'Não foi possível carregar a loja. Recarregue.')); }
}

function initFirebase() {
    try {
        if (typeof firebase === 'undefined' || !FIREBASE_CONFIG) throw new Error('SDK o config no disponible');
        if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
        auth = firebase.auth();
        db = firebase.firestore();
        firebaseReady = true;

        listenSettings();
        listenLiveMenu();
        listenBranches();

        auth.onAuthStateChanged(user => {
            if (user) {
                currentUser = user;
                updateAuthUI(user);
                checkUserPhone(user);
                recoverCheckout();
            } else {
                currentUser = null;
                updateAuthUI(null);
            }
        });
        auth.getRedirectResult().catch(err => {
            if (err && err.code && err.code !== 'auth/no-auth-event') console.warn('Redirect result:', err.code);
        });
    } catch (e) {
        console.warn('Firebase no disponible — modo demo:', e);
    }
}

/* ---------- Settings en vivo (panel admin → tienda) ---------- */
function listenSettings() {
    if (!db) return;
    if (settingsUnsubscribe) settingsUnsubscribe();
    const doc = TENANT_ID
        ? db.collection('stores').doc(TENANT_ID)
        : db.collection('settings').doc('store');
    settingsUnsubscribe = doc.onSnapshot(s => {
        const previousCurrency = CUR().code;
        storeSettings = { ...(TENANT_ID ? {} : DEFAULT_SETTINGS), ...(s.exists ? s.data() : {}) };
        applySettings();
        if (CUR().code !== previousCurrency) { renderMenu(); updateCartUI(); }
        if (TENANT_ID) applyTenantSnapshot(s); else initAiWidget();
    }, err => {
        console.warn('Settings listener:', err.code);
        if (TENANT_ID) {
            tenantActive = false;
            showTenantGate(T('No se pudo cargar la tienda', 'Store unavailable', 'Loja indisponível'));
        }
    });
}

/* The single store subscription updates settings, entitlement gate and AI together. */
function applyTenantSnapshot(doc) {
        tenantStore = doc.exists ? doc.data() : null;
        if (!tenantStore) { tenantActive = false; showTenantGate(T('Tienda no encontrada', 'Store not found', 'Loja não encontrada')); return; }
        tenantActive = tenantStoreEnabled(tenantStore);
        applyTenantBranding();
        applyGate();
        renderPromos();
        initAiWidget();
}

/* ¿la tienda puede vender? (trial 30d + bonus, licencia activa, no suspendida) */
function tenantStoreEnabled(s) { return window.PizzaGoCore.isStoreEnabled(s); }

function applyTenantBranding() {
    if (!tenantStore) return;
    const name = tenantStore.storeName;
    if (name) {
        document.title = `${name} — ${T('Pide online', 'Order online', 'Peça online')} · ${T('Pickup en minutos', 'Pickup in minutes', 'Retirada em minutos')}`;
        document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = name; });
    }
}

/* aplica la puerta de la tienda (overlay + deshabilitar compra) */
function applyGate() {
    const gate = document.getElementById('tenant-gate');
    if (!gate) return;
    if (tenantActive) { closeOverlay('tenant-gate'); return; }
    const suspended = tenantStore && tenantStore.status === 'suspended';
    const t = document.getElementById('gate-title'), m = document.getElementById('gate-msg');
    if (t) t.textContent = suspended
        ? T('Tienda no disponible', 'Store temporarily unavailable', 'Loja temporariamente indisponível')
        : T('Pedidos en pausa', 'Orders paused', 'Pedidos pausados');
    if (m) m.textContent = suspended
        ? T('Esta tienda está suspendida temporalmente. Contacta a soporte.',
            'This store is suspended. Contact support.',
            'Esta loja está suspensa temporariamente. Fale com o suporte.')
        : T('Esta tienda no está recibiendo pedidos por el momento. Vuelve pronto.',
            'This store is not accepting orders right now. Come back soon.',
            'Esta loja não está recebendo pedidos no momento. Volte em breve.');
    closeAiChat();
    openOverlay('tenant-gate');
}

function showTenantGate(msg) {
    const gate = document.getElementById('tenant-gate');
    if (!gate) return;
    const t = document.getElementById('gate-title'), m = document.getElementById('gate-msg');
    if (t) t.textContent = 'Ups…';
    if (m) m.textContent = msg;
    openOverlay('tenant-gate');
}

function applySettings() {
    const hours = $('#footer-hours'); if (hours) hours.textContent = (currentLang === 'en' ? storeSettings.hoursEn : currentLang === 'pt' ? storeSettings.hoursPt : storeSettings.hoursEs) || storeSettings.hoursEs || '';
    renderBranchPill();
    // footer
    const fa = $('#footer-address'); if (fa) fa.textContent = storeSettings.address || '';
    const fw = $('#footer-whatsapp');
    if (fw) {
        const phone = String(storeSettings.whatsapp || '').replace(/\D/g, '');
        const valid = /^\d{10,15}$/.test(phone);
        fw.hidden = !valid;
        fw.textContent = valid ? '+' + phone.replace(/^(\d{2})(\d+)/, '$1 $2 ') : '';
        if (valid) fw.setAttribute('href', 'https://wa.me/' + phone);
        else fw.removeAttribute('href');
    }

}

/* ---------- Sucursales en vivo ---------- */
function listenBranches() {
    if (!db) { branches = TENANT_ID ? [] : DEFAULT_BRANCHES.map(demoBranchTerms); renderBranchPill(); return; }
    const col = TENANT_ID
        ? db.collection('stores').doc(TENANT_ID).collection('branches')
        : db.collection('branches');
    branchesUnsubscribe = col.onSnapshot(snap => {
        branches = snap.empty
            ? (TENANT_ID ? [] : DEFAULT_BRANCHES.map(demoBranchTerms))
            : snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(b => b.active !== false).map(demoBranchTerms);
        // valida la selección guardada
        const saved = readStorage(storageKey('branch'));
        selectedBranch = branches.find(b => b.id === saved) || branches[0] || null;
        enforceDeliveryMode();
        renderBranchPill();
    }, err => {
        console.warn('Sucursales:', err.code);
        branches = TENANT_ID ? [] : DEFAULT_BRANCHES.map(demoBranchTerms);
        selectedBranch = branches[0];
        enforceDeliveryMode();
        renderBranchPill();
    });
}

function renderBranchPill() {
    const pill = $('#pickup-pill');
    if (!pill) return;
    const b = selectedBranch;
    const nameEl = pill.querySelector('.pickup-pill-txt b');
    const subEl = pill.querySelector('.pickup-pill-txt small');
    if (b) {
        if (nameEl) nameEl.textContent = b.name;
        if (subEl) subEl.textContent = b.hours || T('Pickup en tienda', 'Store pickup', 'Retirada na loja');
    } else {
        if (nameEl) nameEl.textContent = T('Sin sucursal disponible', 'No pickup branch available', 'Nenhuma unidade disponível');
        if (subEl) subEl.textContent = T('Contacta a la tienda', 'Contact the store', 'Entre em contato com a loja');
    }
}

function openBranchSheet() {
    const list = $('#branch-list');
    if (!list) return;
    if (!branches.length) { toast(L('demoMode'), 'fa-wifi', true); return; }
    list.innerHTML = branches.map(b => {
        const deliveryLine = b.deliveryEnabled === true
            ? `<small class="muted"><i class="fa-solid fa-motorcycle"></i> ${T('Delivery', 'Delivery', 'Entrega')}: ${Number(b.deliveryFee) > 0 ? esc(money(b.deliveryFee)) : T('sin costo', 'no fee', 'sem custo')} · ${T('mín.', 'min.', 'mín.')} ${esc(money(b.deliveryMinOrder || 0))}</small>`
            : '';
        return `
        <button class="branch-card ${selectedBranch && selectedBranch.id === b.id ? 'selected' : ''}" type="button" data-branch="${esc(b.id)}">
            <span class="branch-ic">${pgIcon('pin')}</span>
            <span class="branch-info">
                <b>${esc(b.name)}</b>
                <small>${esc(b.address || '')}</small>
                <small class="muted">${esc(b.hours || '')}</small>
                ${deliveryLine}
            </span>
            <span class="c-check"><i class="fa-solid fa-check"></i></span>
        </button>`;
    }).join('');
    list.querySelectorAll('[data-branch]').forEach(btn => btn.addEventListener('click', () => {
        selectedBranch = branches.find(b => b.id === btn.dataset.branch);
        writeStorage(storageKey('branch'), selectedBranch.id);
        enforceDeliveryMode();
        renderBranchPill();
        syncFulfillmentUI();
        closeOverlay('branch-sheet');
        if (dialogStack.includes('checkout-modal')) refreshCheckoutQuote();
        toast(selectedBranch.name, 'fa-location-dot');
    }));
    openOverlay('branch-sheet');
}

/* ---------- Menú en vivo (panel admin → tienda) ---------- */
function normalizeMenuProduct(value) {
    if (!value || value.available === false || typeof value.name !== 'string' || !value.name.trim()) return null;
    const groups = value.groups || [];
    if (!Array.isArray(groups) || groups.some(g => !g || typeof g.name !== 'string' || !['radio', 'check'].includes(g.type) || !Array.isArray(g.choices) || !g.choices.length || g.choices.some(c => !c || typeof c.label !== 'string' || (c.price != null && (!Number.isFinite(c.price) || c.price < 0))))) return null;
    const sizes = value.sizes || [];
    if (!Array.isArray(sizes) || sizes.some(size => !size || typeof size.name !== 'string' || !Number.isFinite(size.price) || size.price < 0)) return null;
    if (!sizes.length && (!Number.isFinite(value.price) || value.price < 0)) return null;
    return { ...value, id: String(value.id), groups, sizes, desc: value.desc || '', badge: BADGES[value.badge] ? value.badge : null };
}
function listenLiveMenu() {
    if (!db) return;
    const col = TENANT_ID
        ? db.collection('stores').doc(TENANT_ID).collection('menu')
        : db.collection('menu');
    menuUnsubscribe = col.onSnapshot(snap => {
        if (snap.empty && !TENANT_ID) { catalogReady = true; return; }
        const remote = snap.docs.map(d => normalizeMenuProduct({ ...d.data(), id: String(d.id) })).filter(Boolean);
        catalogReady = true;
        MENU_ITEMS.length = 0;
        MENU_ITEMS.push(...(TENANT_ID ? remote : overlayDemoTranslations(remote)));
        reconcileCart();
        renderMenu();
        updateCartUI();
    }, err => { if (TENANT_ID) { catalogReady = false; MENU_ITEMS.length = 0; renderMenu(); } console.warn('Menú en vivo:', err.code); });
}


/* ---------- Theme ---------- */
function initTheme() {
    document.documentElement.setAttribute('data-theme', currentTheme);
    syncThemeUI();
}
function syncThemeUI() {
    const btn = $('#theme-toggle');
    if (btn) btn.innerHTML = currentTheme === 'dark' ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    const meta = $('#theme-color-meta');
    if (meta) meta.content = currentTheme === 'dark' ? '#131009' : '#FF6B35';
}
function toggleTheme() {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    writeStorage('pizzago_theme', currentTheme);
    document.documentElement.setAttribute('data-theme', currentTheme);
    syncThemeUI();
}

/* ============================================================
   Render: promos, categorías, menú
   ============================================================ */
function renderPromos() {
    const track = $('#promo-track');
    if (!track) return;
    // la tienda multi-tenant puede definir sus propias promos (Copiloto IA).
    // El contenido llega de Firestore (dueño/LLM) → TODO texto se escapa y
    // target/grad/icon se validan antes de tocar HTML o style.
    // Los cupones (type:'coupon') viven en la misma lista pero no son tarjetas.
    const source = ((TENANT_ID && tenantStore && Array.isArray(tenantStore.promos) && tenantStore.promos.length)
        ? tenantStore.promos : (TENANT_ID ? [] : PROMOS)).filter(p => !(p && typeof p === 'object' && p.type === 'coupon'));
    const safeTarget = t => /^[a-z0-9-]{1,30}$/i.test(String(t || '')) ? String(t) : 'pizzas';
    const HEX_RE = /^#[0-9a-f]{3,8}$/i;
    const safeGrad = g => (Array.isArray(g) && g.length === 2 && HEX_RE.test(g[0]) && HEX_RE.test(g[1]))
        ? g : (DEFAULT_GRADS[safeTarget()] || ['#FF9A3D', '#FF6B35']);
    track.innerHTML = source.map(p => {
        const target = safeTarget(p.target);
        const grad = DEFAULT_GRADS[target] ? DEFAULT_GRADS[target] : safeGrad(p.grad);
        return `
        <button class="promo-card" type="button" data-target="${esc(target)}"
            style="background:var(--surface-2)">
            <span class="promo-emoji">${pgIcon(p.icon || 'tag')}</span>
            <span class="promo-txt">
                <b>${esc(T(p.title, p.titleEn || p.title, p.titlePt || p.title))}</b>
                <small>${esc(T(p.sub, p.subEn || p.sub, p.subPt || p.sub))}</small>
            </span>
            <i class="fa-solid fa-arrow-right arrow"></i>
        </button>`;
    }).join('');
    track.querySelectorAll('.promo-card').forEach(c => c.addEventListener('click', () => {
        const s = document.getElementById('section-' + c.dataset.target);
        if (s) s.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
    }));
}

function renderCategoryNav() {
    const chips = $('#cat-track'), rail = $('#cat-rail');
    if (chips) {
        chips.innerHTML = MENU_CATEGORIES.map(c => `
            <button class="cat-chip" type="button" data-cat="${c.id}"><span>${pgIcon(c.icon)}</span>${esc(catName(c))}</button>`).join('');
        chips.querySelectorAll('.cat-chip').forEach(ch => ch.addEventListener('click', () => {
            scrollToCat(ch.dataset.cat);
        }));
    }
    if (rail) {
        rail.innerHTML = MENU_CATEGORIES.map(c => `
            <button class="rail-item" type="button" data-cat="${c.id}"><span>${pgIcon(c.icon)}</span>${esc(catName(c))}</button>`).join('');
        rail.querySelectorAll('.rail-item').forEach(r => r.addEventListener('click', () => {
            scrollToCat(r.dataset.cat);
        }));
    }
}

function scrollToCat(catId) {
    const s = document.getElementById('section-' + catId);
    if (s) s.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
}

function scrollToMenuStart() {
    const target = document.querySelector('.menu-section:not([hidden]) .item-card')?.closest('.menu-section') || $('#menu-content');
    target?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'start' });
}

function itemCardHTML(it) {
    const hasOptions = (it.sizes && it.sizes.length) || (it.groups && it.groups.length);
    const priceHTML = it.strikePrice
        ? `<div class="item-price"><b>${money(it.price)}</b><s>${money(it.strikePrice)}</s></div>`
        : it.sizes && it.sizes.length
            ? `<div class="item-price"><b>${money(it.sizes[1] ? it.sizes[1].price : it.sizes[0].price)}</b><small>${T('desde', 'from', 'a partir de')} ${money(it.sizes[0].price)}</small></div>`
            : `<div class="item-price"><b>${money(it.price)}</b></div>`;
    return `
    <article class="item-card" data-id="${esc(it.id)}">
        ${mediaHTML(it)}
        <div class="item-body">
            <h3 class="item-name"><button class="item-open" type="button">${esc(itemName(it))}</button></h3>
            <p class="item-desc">${esc(itemDesc(it))}</p>
            <div class="item-meta">
                ${it.nutritionVerified ? `<span>${esc(it.kcal)} kcal</span>` : ''}
                ${it.preparationVerified ? `<span>${esc(it.mins)} min</span>` : ''}
            </div>
            <div class="item-foot">
                ${priceHTML}
                <button class="add-btn" type="button" aria-label="${T('Agregar', 'Add', 'Adicionar')} ${esc(itemName(it))}">
                    <i class="fa-solid fa-plus"></i>
                </button>
            </div>
        </div>
    </article>`;
}

function sectionHTML(cat) {
    const items = MENU_ITEMS.filter(i => i.available !== false && i.cat === cat.id);
    if (!items.length) return '';
    return `
    <section class="menu-section" id="section-${cat.id}" data-cat="${cat.id}">
        <header class="section-head">
            <h2><span class="h2-ic">${pgIcon(cat.icon)}</span> ${esc(catName(cat))}</h2>
            <span class="section-count">${items.length} ${T('productos', items.length === 1 ? 'item' : 'items', 'produtos')}</span>
            <p>${sectionSubtitle(cat.id)}</p>
        </header>
        <div class="item-grid">
            ${items.map(itemCardHTML).join('')}
        </div>
    </section>`;
}

function sectionSubtitle(catId) {
    const subs = {
        es: { combos: 'Ahorra pidiendo juntos', pizzas: 'Nuestras clásicas de siempre, hechas al momento', premium: 'Ingredientes seleccionados, para antojo serio', sides: 'Porque ninguna pizza va sola', drinks: 'Bien frías', desserts: 'El final feliz' },
        pt: { combos: 'Economize nos combos', pizzas: 'Clássicas feitas na hora', premium: 'Ingredientes selecionados', sides: 'Acompanhamentos', drinks: 'Bebidas geladas', desserts: 'Sobremesas' },
        en: { combos: 'Save when you bundle', pizzas: 'The classics, made to order', premium: 'Selected ingredients for serious cravings', sides: 'Because no pizza rides alone', drinks: 'Ice cold', desserts: 'The happy ending' }
    };
    return (subs[currentLang] || subs.es)[catId] || '';
}

function renderMenu() {
    const wrap = $('#menu-content');
    if (!wrap) return;
    // keep favorites + empty state, replace category sections
    wrap.querySelectorAll('.menu-section:not(#section-favorites)').forEach(s => s.remove());

    const anchor = $('#search-empty');
    let state = $('#catalog-state');
    if (!state) { state = document.createElement('p'); state.id = 'catalog-state'; state.setAttribute('role', 'status'); wrap.prepend(state); }
    state.hidden = !!MENU_ITEMS.length;
    state.dataset.loading = String(!catalogReady);
    state.textContent = catalogReady ? T('Esta tienda aún no tiene productos disponibles.', 'This store has no available products yet.', 'Esta loja ainda não tem produtos disponíveis.') : T('Cargando menú…', 'Loading menu…', 'Carregando cardápio…');
    MENU_CATEGORIES.forEach(cat => {
        anchor.insertAdjacentHTML('beforebegin', sectionHTML(cat));
    });

    renderFavorites();
    wireItemCards();
    applySearch();
    observeReveals();
    setupScrollSpy();
}

function renderFavorites() {
    const track = $('#fav-track');
    if (!track) return;
    const favs = MENU_ITEMS.filter(i => i.available !== false && i.badge === 'popular').slice(0, 10);
    track.innerHTML = favs.map(itemCardHTML).join('');
}

function wireItemCards(scope) {
    (scope || document).querySelectorAll('.item-card').forEach(card => {
        if (card.dataset.wired) return;
        card.dataset.wired = '1';
        const open = () => { const it = itemById(card.dataset.id); if (it) openItemSheet(it); };
        card.addEventListener('click', e => {
            if (e.target.closest('.add-btn')) return;
            open();
        });
        card.addEventListener('keydown', e => { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } });
        const addBtn = card.querySelector('.add-btn');
        if (addBtn) addBtn.addEventListener('click', e => {
            e.stopPropagation();
            const it = itemById(card.dataset.id);
            if (!it) return;
            const needsSheet = (it.sizes && it.sizes.length) || (it.groups && it.groups.length);
            if (needsSheet) { openItemSheet(it); return; }
            addToCart(it, {});
            quickAddFeedback(addBtn);
        });
    });
}

function quickAddFeedback(btn) {
    btn.classList.add('success');
    btn.innerHTML = '<i class="fa-solid fa-check"></i>';
    setTimeout(() => { btn.classList.remove('success'); btn.innerHTML = '<i class="fa-solid fa-plus"></i>'; }, 900);
}

/* ---------- Reveal on scroll ---------- */
let revealObserver = null;
function observeReveals() {
    if (!('IntersectionObserver' in window)) {
        document.querySelectorAll('.item-card').forEach(c => c.classList.add('in'));
        return;
    }
    if (!revealObserver) {
        revealObserver = new IntersectionObserver(entries => {
            entries.forEach(en => {
                if (en.isIntersecting) {
                    en.target.classList.add('in');
                    revealObserver.unobserve(en.target);
                }
            });
        }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
    }
    document.querySelectorAll('.item-card:not(.in)').forEach((c, i) => {
        c.style.transitionDelay = Math.min(i % 8, 7) * 45 + 'ms';
        revealObserver.observe(c);
    });
}

/* ---------- Scroll spy ---------- */
let spyObserver = null, heroObserver = null;
function setupScrollSpy() {
    if (!('IntersectionObserver' in window)) return;
    if (spyObserver) spyObserver.disconnect();
    spyObserver = new IntersectionObserver(entries => {
        entries.forEach(en => {
            if (en.isIntersecting) {
                const cat = en.target.dataset.cat;
                setActiveCat(cat);
                setBottomNav('menu');
            }
        });
    }, { rootMargin: '-28% 0px -62% 0px' });
    document.querySelectorAll('.menu-section[data-cat]').forEach(s => spyObserver.observe(s));

    // hero observer → home
    const hero = document.querySelector('.hero');
    if (hero) {
        if (heroObserver) heroObserver.disconnect();
        heroObserver = new IntersectionObserver(ens => {
            ens.forEach(en => { if (en.isIntersecting) setBottomNav('home'); });
        }, { threshold: .3 });
        heroObserver.observe(hero);
    }
}

function setActiveCat(catId) {
    document.querySelectorAll('.cat-chip').forEach(c => c.classList.toggle('active', c.dataset.cat === catId));
    document.querySelectorAll('.rail-item').forEach(r => r.classList.toggle('active', r.dataset.cat === catId));
    const active = document.querySelector(`.cat-chip[data-cat="${catId}"]`);
    if (active) active.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'nearest', inline: 'center' });
}

function setBottomNav(which) {
    document.querySelectorAll('.bottom-nav .nav-item').forEach(n => {
        n.classList.toggle('active', n.dataset.nav === which);
    });
}

/* ============================================================
   Search
   ============================================================ */
function matchesSearch(it, q) {
    const cat = MENU_CATEGORIES.find(c => c.id === it.cat);
    const hay = [it.name, it.nameEn, it.desc, it.descEn, cat && cat.name, cat && cat.nameEn]
        .filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
}

function applySearch() {
    const q = searchQuery.trim().toLowerCase();
    const emptyState = $('#search-empty');
    const favSection = $('#section-favorites');
    let visibleCount = 0;

    if (!q) {
        document.querySelectorAll('.menu-section[data-cat]').forEach(s => { s.hidden = false; });
        if (favSection) favSection.hidden = !favSection.querySelector('#fav-track .item-card');
        document.querySelectorAll('.item-card').forEach(c => { c.style.display = ''; });
        if (emptyState) emptyState.hidden = true;
        return;
    }

    if (favSection) favSection.hidden = true;
    document.querySelectorAll('.menu-section[data-cat]').forEach(section => {
        let sectionVisible = 0;
        section.querySelectorAll('.item-card').forEach(card => {
            const it = itemById(card.dataset.id);
            const show = it && matchesSearch(it, q);
            card.style.display = show ? '' : 'none';
            if (show) { sectionVisible++; card.classList.add('in'); }
        });
        section.hidden = sectionVisible === 0;
        visibleCount += sectionVisible;
    });

    if (emptyState) emptyState.hidden = visibleCount > 0;
}

/* ============================================================
   Item sheet (detalle de producto)
   ============================================================ */
const sheetState = { sizeIdx: 0, selections: {} }; // selections[groupId] = Set(labels) | label

function openItemSheet(it) {
    if (it.available === false) return;
    sheetItem = it;
    sheetQty = 1;
    // defaults
    sheetState.sizeIdx = it.sizes && it.sizes.length ? (it.sizes.length > 1 ? 1 : 0) : -1; // Mediana por defecto
    sheetState.selections = {};
    (it.groups || []).forEach(g => { sheetState.selections[g.name] = new Set(g.required && g.type === 'radio' && g.choices?.length ? [g.choices[0].label] : []); });

    renderSheet();
    openOverlay('item-sheet');
    $('#sheet-body').scrollTop = 0;
}

function renderSheet() {
    const it = sheetItem;
    if (!it) return;

    // media area (sheet variant: full-bleed behind the handle)
    $('#sheet-media').innerHTML = `
        <div class="sheet-handle"></div>
        <div class="item-media sheet-media-bg" style="position:absolute;inset:0;border-radius:inherit">
            <div class="grad-tile" style="background:var(--surface-2)">${gradMarkSVG()}</div>
            ${it.image ? `<img src="${esc(it.image)}" alt="${esc(itemName(it))}" onload="this.classList.add('loaded')" onerror="this.closest('.item-media').classList.add('img-broken')">` : ''}
            ${BADGES[it.badge] ? `<div class="tag-row"><span class="tag ${BADGES[it.badge].cls}">${badgeTxt(it.badge)}</span></div>` : ''}
        </div>`;

    // ---- body
    let html = `
        <div class="sheet-title-wrap">
            <h3>${esc(itemName(it))}</h3>
        </div>
        <p class="sheet-desc">${esc(itemDesc(it))}</p>
        <div class="sheet-meta">
            ${it.nutritionVerified ? `<span class="meta-chip">${esc(it.kcal)} kcal</span>` : ''}
            ${it.preparationVerified ? `<span class="meta-chip">${esc(it.mins)} min</span>` : ''}
        </div>`;

    // size group
    if (it.sizes && it.sizes.length) {
        html += `<div class="opt-group">
            <div class="opt-group-title"><h4>${L('size')}</h4><span class="req-pill">${T('Requerido', 'Required', 'Obrigatório')}</span></div>
            ${it.sizes.map((s, i) => `
                <label class="choice radio ${i === sheetState.sizeIdx ? 'selected' : ''}" data-size="${i}">
                    <input type="radio" name="sheet-size" ${i === sheetState.sizeIdx ? 'checked' : ''}>
                    <span class="c-check"><i class="fa-solid fa-check"></i></span>
                    <span class="c-label">${esc(sizeLabel(s))}</span>
                    <span class="c-price">${money(s.price)}</span>
                </label>`).join('')}
        </div>`;
    }

    // groups
    (it.groups || []).forEach((g, gi) => {
        const sel = sheetState.selections[g.name];
        html += `<div class="opt-group" style="animation-delay:${gi * 60}ms">
            <div class="opt-group-title">
                <h4>${esc(groupLabel(g))}</h4>
                ${g.required ? `<span class="req-pill">${T('Requerido', 'Required', 'Obrigatório')}</span>` : ''}
                ${g.perUnit ? `<span class="opt-note">+$${g.perUnit} ${currentLang === 'en' ? 'each' : 'c/u'}</span>` : ''}
            </div>
            ${g.choices.map(c => {
                const active = sel.has(c.label);
                return `
                <label class="choice ${g.type} ${active ? 'selected' : ''}" data-group="${esc(g.name)}" data-label="${esc(c.label)}">
                    <input type="${g.type === 'radio' ? 'radio' : 'checkbox'}" name="grp-${gi}" ${active ? 'checked' : ''}>
                    <span class="c-check"><i class="fa-solid fa-check"></i></span>
                    <span class="c-label">${esc(choiceLabel(c))}</span>
                    <span class="c-price ${c.price > 0 ? 'plus' : ''}">${c.price > 0 ? '+' + money(c.price) : (g.type === 'radio' && g.required ? '' : '')}</span>
                </label>`;
            }).join('')}
        </div>`;
    });

    // notes
    html += `<div class="opt-group notes-field">
        <div class="opt-group-title"><h4>${L('notes')}</h4></div>
        <textarea id="sheet-notes" rows="2" placeholder="${L('notesPh')}"></textarea>
    </div>`;

    $('#sheet-body').innerHTML = html;
    wireSheetChoices();
    renderSheetFoot();
}

function wireSheetChoices() {
    const it = sheetItem;
    // sizes
    document.querySelectorAll('#sheet-body .choice[data-size]').forEach(el => {
        el.querySelector('input').addEventListener('change', () => {
            sheetState.sizeIdx = parseInt(el.dataset.size);
            document.querySelectorAll('#sheet-body .choice[data-size]').forEach(x => x.classList.remove('selected'));
            el.classList.add('selected');
            renderSheetFoot();
        });
    });
    // option groups
    document.querySelectorAll('#sheet-body .choice[data-group]').forEach(el => {
        el.querySelector('input').addEventListener('change', e => {
            const g = (it.groups || []).find(gr => gr.name === el.dataset.group);
            if (!g) return;
            const sel = sheetState.selections[g.name];
            if (g.type === 'radio') {
                sel.clear(); sel.add(el.dataset.label);
                document.querySelectorAll(`#sheet-body .choice[data-group="${CSS.escape(g.name)}"]`).forEach(x => x.classList.remove('selected'));
                el.classList.add('selected');
            } else {
                if (sel.has(el.dataset.label)) { sel.delete(el.dataset.label); el.classList.remove('selected'); }
                else { sel.add(el.dataset.label); el.classList.add('selected'); }
            }
            renderSheetFoot();
        });
    });
}

function sheetPrice() {
    const it = sheetItem;
    if (!it) return 0;
    let total = basePriceOf(it, sheetState.sizeIdx);
    (it.groups || []).forEach(g => {
        const sel = sheetState.selections[g.name] || new Set();
        if (g.perUnit && g.type === 'check') {
            total += sel.size * g.perUnit;
        }
        g.choices.forEach(c => { if (sel.has(c.label) && !g.perUnit) total += (c.price || 0); });
    });
    return total;
}

function renderSheetFoot() {
    const total = sheetPrice() * sheetQty;
    $('#sheet-foot').innerHTML = `
        <div class="qty-stepper">
            <button class="qty-btn" id="qty-minus" type="button" ${sheetQty <= 1 ? 'disabled' : ''} aria-label="-"><i class="fa-solid fa-minus"></i></button>
            <span class="qty-val" id="qty-val">${sheetQty}</span>
            <button class="qty-btn" id="qty-plus" type="button" aria-label="+"><i class="fa-solid fa-plus"></i></button>
        </div>
        <button class="btn btn-primary btn-lg sheet-add-btn" id="sheet-add" type="button">
            <span>${L('add')} · ${sheetQty} ${sheetQty === 1 ? L('item') : L('items')}</span>
            <span class="price-in-btn">${money2(total)}</span>
        </button>`;
    $('#qty-minus')?.addEventListener('click', () => { if (sheetQty > 1) { sheetQty--; qtyBump(); } });
    $('#qty-plus')?.addEventListener('click', () => { sheetQty++; qtyBump(); });
    $('#sheet-add')?.addEventListener('click', commitSheet);
}

function qtyBump() {
    renderSheetFoot();
    const v = $('#qty-val');
    if (v) { v.classList.add('bump'); setTimeout(() => v.classList.remove('bump'), 320); }
}

function commitSheet() {
    const it = sheetItem;
    if (!it) return;

    // required validation (radio groups have defaults; check groups with required)
    for (const g of (it.groups || [])) {
        if (g.required && (sheetState.selections[g.name] || new Set()).size === 0) {
            toast(`${groupLabel(g)}: ${T('elige al menos uno', 'pick at least one', 'escolha pelo menos uma opção')}`, 'fa-triangle-exclamation');
            return;
        }
    }

    const sizeName = it.sizes && it.sizes.length ? it.sizes[sheetState.sizeIdx].name : '';
    const selectedParts = [];
    (it.groups || []).forEach(g => {
        const sel = sheetState.selections[g.name];
        if (sel && sel.size) selectedParts.push(`${groupLabel(g)}: ${[...sel].map(l => choiceLabel(g.choices.find(c => c.label === l))).join(', ')}`);
    });
    const notes = ($('#sheet-notes') && $('#sheet-notes').value.trim()) || '';
    if (notes) selectedParts.push('📝 ' + notes);

    addToCart(it, {
        size: sizeName,
        optionsText: selectedParts.join(' · '),
        unitPrice: sheetPrice(), quantity: sheetQty, notes,
        options: (it.groups || []).flatMap(g => [...(sheetState.selections[g.name] || [])].map(label => ({ group: g.name, label })))
    });

    closeOverlay('item-sheet');
}

/* ============================================================
   Cart
   ============================================================ */
function cartKey(it, size, optionsText) {
    return `${it.id}|${size}|${optionsText}`;
}

function addToCart(it, { size = null, optionsText = '', unitPrice = null, quantity = 1, options = [], notes = '' } = {}) {
    if (!it || it.available === false) return;
    quantity = Math.min(99, Math.max(1, Math.trunc(Number(quantity) || 1)));
    const finalSize = size || (it.sizes?.length ? it.sizes[0].name : '');
    const price = unitPrice != null ? unitPrice : basePriceOf(it, 0);
    const key = cartKey(it, finalSize, JSON.stringify({ options, notes }));

    const existing = cart.find(c => c.key === key);
    if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
    else cart.push({
        key, id: String(it.id), options, notes,
        nameEs: it.name, nameEn: it.nameEn || it.name, namePt: it.namePt || it.name,
        size: finalSize,
        optionsTextEs: optionsText, optionsTextEn: optionsText,
        unitPrice: price, quantity,
        image: it.image || null, grad: gradOf(it)
    });

    saveCart();
    updateCartUI();
    toast(`${itemName(it)} ${L('added')}`, 'fa-basket-shopping');
    bounceCartBadge();
}

function cartName(c) { return T(c.nameEs, c.nameEn || c.nameEs, c.namePt || c.nameEs); }

function cartDetails(c) {
    const product = itemById(c.id);
    const size = product?.sizes?.find(s => s.name === c.size);
    const parts = [size ? sizeLabel(size) : c.size];
    const groups = new Map();
    (c.options || []).forEach(option => {
        const group = product?.groups?.find((g, index) => option.groupId ? String(g.id || `group-${index}`) === String(option.groupId) : g.name === option.group);
        const choice = group?.choices?.find((ch, index) => option.choiceId ? String(ch.id || `choice-${index}`) === String(option.choiceId) : ch.label === option.label);
        const label = group ? groupLabel(group) : (option.group || '');
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(choice ? choiceLabel(choice) : (option.label || ''));
    });
    groups.forEach((choices, group) => parts.push(`${group ? group + ': ' : ''}${choices.filter(Boolean).join(', ')}`));
    if (!c.options?.length && c.optionsTextEs && !c.notes) parts.push(T(c.optionsTextEs, c.optionsTextEn || c.optionsTextEs, c.optionsTextPt || c.optionsTextEs));
    if (c.notes) parts.push('📝 ' + c.notes);
    return parts.filter(Boolean).join(' · ');
}

function saveCart() { writeStorage(storageKey('cart'), JSON.stringify(cart)); checkoutQuote = null; }
// El carrito vuelve de localStorage (editable por el cliente): un gradiente solo
// llega al style si es un par hex válido; igual contrato que safeGrad en promos.
const CART_HEX_RE = /^#[0-9a-f]{3,8}$/i;
const safeCartGrad = g => (Array.isArray(g) && g.length === 2 && [g[0], g[1]].every(v => typeof v === 'string' && CART_HEX_RE.test(v))) ? g : ['#FF9A3D', '#FF6B35'];
function loadCart() {
    try { const data = JSON.parse(readStorage(storageKey('cart'), '[]')); cart = Array.isArray(data) ? data.filter(c => c && typeof c.id === 'string' && Number.isInteger(c.quantity) && c.quantity > 0 && c.quantity <= 99 && Number.isFinite(c.unitPrice) && c.unitPrice >= 0 && Array.isArray(c.options)).map(c => ({ ...c, grad: safeCartGrad(c.grad) })) : []; }
    catch (_) { cart = []; }
    if (catalogReady) reconcileCart();
}
function reconcileCart() {
    cart = cart.filter(c => { const it = itemById(c.id); if (!it) return false; if (it.sizes?.length && !it.sizes.some(s => s.name === c.size)) return false; return true; });
    saveCart();
}

function cartTotals() {
    const count = cart.reduce((s, c) => s + c.quantity, 0);
    const subtotal = cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0);
    return { count, subtotal };
}

function updateCartUI() {
    const { count, subtotal } = cartTotals();
    const cc = $('#cart-count'), mcc = $('#float-cart-count');
    if (cc) cc.textContent = count;
    if (mcc) mcc.textContent = count;

    const float = $('#float-cart');
    if (float) {
        float.classList.toggle('show', count > 0);
        float.setAttribute('aria-hidden', String(count === 0)); float.tabIndex = count > 0 ? 0 : -1;
        const t = $('#float-cart-total');
        if (t) t.textContent = money(subtotal);
    }

    const empty = $('#empty-cart');
    const itemsWrap = $('#cart-items');
    const upsell = $('#cart-upsell');
    const foot = $('#cart-foot');

    if (!cart.length) {
        if (empty) empty.style.display = 'block';
        if (itemsWrap) itemsWrap.innerHTML = '';
        if (upsell) upsell.innerHTML = '';
        if (foot) foot.style.display = 'none';
        return;
    }
    if (empty) empty.style.display = 'none';
    if (foot) foot.style.display = 'block';

    itemsWrap.innerHTML = cart.map((c, i) => `
        <div class="cart-item">
            <div class="cart-thumb">
                <div class="grad-tile" style="background:var(--surface-2)">${gradMarkSVG()}</div>
                ${c.image ? `<img src="${esc(c.image)}" alt="" onerror="this.remove()">` : ''}
            </div>
            <div class="cart-item-info">
                <div class="cart-item-name">${esc(cartName(c))}</div>
                <div class="cart-item-opts">${esc(cartDetails(c))}</div>
                <div class="cart-item-price">${money(c.unitPrice * c.quantity)}</div>
            </div>
            <div class="cart-item-right">
                <div class="cart-mini-qty">
                    <button data-dec="${i}" aria-label="-"><i class="fa-solid fa-minus"></i></button>
                    <span>${c.quantity}</span>
                    <button data-inc="${i}" aria-label="+"><i class="fa-solid fa-plus"></i></button>
                </div>
                <button class="cart-remove" data-del="${i}" aria-label="Remove"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        </div>`).join('');

    itemsWrap.querySelectorAll('[data-inc]').forEach(b => b.addEventListener('click', () => { cart[+b.dataset.inc].quantity = Math.min(99, cart[+b.dataset.inc].quantity + 1); saveCart(); updateCartUI(); }));
    itemsWrap.querySelectorAll('[data-dec]').forEach(b => b.addEventListener('click', () => {
        const idx = +b.dataset.dec;
        if (cart[idx].quantity > 1) cart[idx].quantity--;
        else { toast(`${cartName(cart[idx])} ${L('removed')}`, 'fa-trash-can'); cart.splice(idx, 1); }
        saveCart(); updateCartUI();
    }));
    itemsWrap.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
        toast(`${cartName(cart[+b.dataset.del])} ${L('removed')}`, 'fa-trash-can');
        cart.splice(+b.dataset.del, 1); saveCart(); updateCartUI();
    }));

    // upsell
    const alreadyIn = new Set(cart.map(c => c.id));
    const upsells = CART_UPSELL_IDS.map(itemById).filter(i => i && !alreadyIn.has(i.id));
    upsell.innerHTML = upsells.length ? `
        <div class="cart-upsell">
            <h4>${L('upsellTitle')}</h4>
            <div class="upsell-track">
                ${upsells.map(u => `
                    <button class="upsell-card" type="button" data-upsell="${esc(u.id)}">
                        <div class="upsell-thumb">
                            <div class="grad-tile" style="background:var(--surface-2)">${gradMarkSVG()}</div>
                            ${u.image ? `<img src="${esc(u.image)}" alt="" onerror="this.remove()">` : ''}
                        </div>
                        <b>${esc(itemName(u))}</b>
                        <span>+ ${money(u.price)}</span>
                    </button>`).join('')}
            </div>
        </div>` : '';
    upsell.querySelectorAll('[data-upsell]').forEach(el => el.addEventListener('click', () => {
        const it = itemById(el.dataset.upsell);
        if (!it) return;
        if ((it.groups && it.groups.length) || (it.sizes && it.sizes.length)) { closeCart(); openItemSheet(it); return; }
        addToCart(it, {});
    }));

    $('#cart-subtotal').textContent = money(subtotal);
    $('#cart-total').textContent = money2(subtotal);
    const checkoutBtn = $('#checkout-btn');
    checkoutBtn.disabled = !catalogReady || (TENANT_ID && !tenantActive);
    checkoutBtn.classList.remove('btn-disabled');
}

function bounceCartBadge() {
    const cc = $('#cart-count');
    if (cc) { cc.classList.add('bounce'); setTimeout(() => cc.classList.remove('bounce'), 520); }
}

/* ============================================================
   Overlay / modal manager
   ============================================================ */
const dialogIds = ['cart-sidebar', 'item-sheet', 'branch-sheet', 'auth-modal', 'orders-modal', 'checkout-modal', 'phone-update-modal', 'ai-drawer', 'tenant-gate'];
const dialogStack = [];
const dialogReturnFocus = new Map();
function initializeDialogs() {
    dialogIds.forEach(id => { const el = document.getElementById(id); if (!el) return; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.tabIndex = -1; if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) { const title = el.querySelector('h2,h3,b'); if (title) { title.id ||= `${id}-title`; el.setAttribute('aria-labelledby', title.id); } } });
    syncDialogs();
}
function syncDialogs() {
    const top = dialogStack[dialogStack.length - 1];
    dialogIds.forEach(id => { const el = document.getElementById(id); if (!el) return; const active = id === top; el.inert = !active; el.setAttribute('aria-hidden', String(!active)); });
    [...document.body.children].forEach(el => { if (['SCRIPT', 'STYLE'].includes(el.tagName) || el.id === 'toasts' || el.id === 'overlay') return; if (!dialogIds.includes(el.id)) { if (top) { if (!el.hasAttribute('data-dialog-inert')) { el.dataset.dialogInert = String(el.inert); } el.inert = true; } else if (el.hasAttribute('data-dialog-inert')) { el.inert = el.dataset.dialogInert === 'true'; delete el.dataset.dialogInert; } } });
    $('#overlay')?.classList.toggle('active', !!top && !['item-sheet', 'branch-sheet', 'phone-update-modal', 'ai-drawer', 'tenant-gate'].includes(top));
    document.body.classList.toggle('no-scroll', !!top);
    document.dispatchEvent(new CustomEvent('pizzago:overlay', { detail: { open: !!top, id: top || null } }));
}
function openOverlay(id) {
    const el = document.getElementById(id); if (!el) return;
    if (!dialogStack.includes(id)) { dialogReturnFocus.set(id, document.activeElement); dialogStack.push(id); }
    document.activeElement?.blur?.();
    el.classList.add('active'); syncDialogs();
    const focusDialog = () => {
        if (dialogStack[dialogStack.length - 1] !== id || el.contains(document.activeElement)) return;
        const focusable = [...el.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex="0"]')].find(node => node.getClientRects().length && !node.closest('[inert]'));
        (focusable || el).focus({ preventScroll: true });
    };
    focusDialog();
    // Visibility transitions can reject focus in the same frame the sheet opens.
    requestAnimationFrame(() => requestAnimationFrame(focusDialog));
    el.addEventListener('transitionend', focusDialog, { once: true });
}
function closeOverlay(id) {
    const el = document.getElementById(id); if (el?.contains(document.activeElement)) document.activeElement?.blur?.(); el?.classList.remove('active');
    const index = dialogStack.indexOf(id); if (index >= 0) dialogStack.splice(index, 1);
    syncDialogs();
    const back = dialogReturnFocus.get(id); dialogReturnFocus.delete(id);
    if (back?.isConnected && !back.closest('[inert]')) back.focus({ preventScroll: true });
    if (id === 'orders-modal' && ordersUnsubscribe) { ordersUnsubscribe(); ordersUnsubscribe = null; }
}
document.addEventListener('keydown', e => {
    const id = dialogStack[dialogStack.length - 1]; if (!id) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (id !== 'tenant-gate') closeOverlay(id); return; }
    if (e.key !== 'Tab') return;
    const el = document.getElementById(id);
    const nodes = [...el.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex="0"]')].filter(n => n.getClientRects().length && !n.closest('[inert]'));
    if (!nodes.length) { e.preventDefault(); el.focus(); return; }
    const first = nodes[0], last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === el || !el.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
}, true);

/* ---------- Auth modal ---------- */
function openAuthModal() {
    // show profile or forms depending on session
    updateAuthUI(currentUser);
    openOverlay('auth-modal');
}
function closeAuthModal() { closeOverlay('auth-modal'); }

function openCart() { openOverlay('cart-sidebar'); }
function closeCart() { closeOverlay('cart-sidebar'); }

window.openAuthModal = openAuthModal;
window.openCart = openCart;
window.openOrdersModal = openOrdersModal;

/* ============================================================
   Auth UI + flows
   ============================================================ */

function updateAuthUI(user) {
    const authBtn = $('#auth-button');
    const userInfo = $('#user-info');
    const ordersBtn = $('#orders-button');
    const profileView = $('#profile-view');
    const authForms = $('#auth-forms-container');

    if (user) {
        const displayName = user.displayName || (user.email ? user.email.split('@')[0] : 'User');
        const initial = displayName.charAt(0).toUpperCase();
        if (authBtn) authBtn.innerHTML = '<i class="fa-solid fa-arrow-right-from-bracket"></i><span>' + L('logout') + '</span>';
        if (userInfo) { $('#user-avatar').textContent = initial; $('#user-name').textContent = displayName; userInfo.style.display = 'flex'; }
        if (ordersBtn) ordersBtn.style.display = 'inline-flex';

        if (profileView && authForms) {
            profileView.style.display = 'block';
            authForms.style.display = 'none';
            $('#profile-name').textContent = displayName;
            $('#profile-email').textContent = user.email || '';
            $('#profile-avatar').textContent = initial;
            const lo = $('#modal-logout-btn');
            if (lo) lo.onclick = () => { if (auth) auth.signOut(); closeAuthModal(); };
        }
    } else {
        if (authBtn) authBtn.innerHTML = '<i class="fa-solid fa-user"></i><span>' + L('login') + '</span>';
        if (userInfo) userInfo.style.display = 'none';
        if (ordersBtn) ordersBtn.style.display = 'none';
        if (profileView && authForms) { profileView.style.display = 'none'; authForms.style.display = 'block'; }
    }
}

function checkUserPhone(user) {
    if (!db) return;
    db.collection('users').doc(user.uid).get()
        .then(doc => {
            if (!doc.exists || !doc.data().phone) {
                openOverlay('phone-update-modal');
            } else {
                const phoneInput = $('#phone');
                if (phoneInput) phoneInput.value = doc.data().phone;
            }
        })
        .catch(err => console.warn('Error checking user profile:', err));
}

/* ============================================================
   Event listeners
   ============================================================ */
function setupEventListeners() {
    // topbar scroll state
    window.addEventListener('scroll', () => {
        $('#topbar').classList.toggle('scrolled', window.scrollY > 8);
    }, { passive: true });

    // selector de sucursal
    $('#pickup-pill')?.addEventListener('click', openBranchSheet);
    // pickup / delivery + cupón
    $('#mode-pickup')?.addEventListener('click', () => setFulfillmentMode('pickup'));
    $('#mode-delivery')?.addEventListener('click', () => setFulfillmentMode('delivery'));
    $('#coupon-apply')?.addEventListener('click', applyCouponCode);
    $('#coupon-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyCouponCode(); } });
    $('#delivery-address')?.addEventListener('change', e => { writeStorage(storageKey('faddress'), String(e.target.value || '').trim().slice(0, 300)); if (dialogStack.includes('checkout-modal')) refreshCheckoutQuote(); });
    $('#checkout-branch')?.addEventListener('click', openBranchSheet);
    $('#checkout-refresh')?.addEventListener('click', () => refreshCheckoutQuote());
    $('#close-branch-sheet')?.addEventListener('click', () => closeOverlay('branch-sheet'));

    // preloader
    window.addEventListener('load', () => setTimeout(hidePreloader, 350));
    setTimeout(hidePreloader, 1900); // hard cap

    // theme / lang
    $('#theme-toggle')?.addEventListener('click', toggleTheme);
    $('#lang-toggle')?.addEventListener('click', () => {
        currentLang = LANGS[(LANGS.indexOf(currentLang) + 1) % LANGS.length] || 'es';
        writeStorage('pizzago_lang', currentLang);
        applyI18n();
        applySettings();
        const url = new URL(location.href); url.searchParams.set('lang', currentLang); history.replaceState(null, '', url);
        document.dispatchEvent(new CustomEvent('pizzago:language', { detail: { lang: currentLang } }));
        renderPromos();
        renderCategoryNav();
        renderMenu();
        updateCartUI();
        if (sheetItem) renderSheet();
    });

    // auth button
    $('#auth-button')?.addEventListener('click', () => {
        if (currentUser) { if (auth) auth.signOut(); }
        else openAuthModal();
    });
    $('#user-info')?.addEventListener('click', openAuthModal);
    $('#user-info')?.addEventListener('keydown', e => { if (e.key === 'Enter') openAuthModal(); });
    $('#close-auth')?.addEventListener('click', closeAuthModal);
    $('#orders-button')?.addEventListener('click', openOrdersModal);
    $('#nav-orders')?.addEventListener('click', e => { e.preventDefault(); currentUser ? openOrdersModal() : openAuthModal(); });
    $('#nav-profile')?.addEventListener('click', e => { e.preventDefault(); openAuthModal(); });

    // Firebase provider availability is controlled in Firebase Authentication.
    const providerLogin = async providerId => {
        if (!firebaseReady) { toast(L('demoMode'), 'fa-wifi', true); return; }
        const button = document.querySelector(`[data-auth-provider="${providerId}"]`);
        if (button) button.disabled = true;
        const status = $('#oauth-status');
        try {
            const provider = providerId === 'google.com' ? new firebase.auth.GoogleAuthProvider() : providerId === 'facebook.com' ? new firebase.auth.FacebookAuthProvider() : new firebase.auth.OAuthProvider('microsoft.com');
            await auth.signInWithPopup(provider); closeAuthModal();
        } catch (error) {
            const message = error.code === 'auth/operation-not-allowed' ? T('Este proveedor aún no está configurado. Usa email u otro proveedor.', 'This provider is not configured yet. Use email or another provider.', 'Este provedor ainda não está configurado. Use email ou outro provedor.') : error.code === 'auth/account-exists-with-different-credential' ? T('Usa el método original de tu cuenta para iniciar sesión.', 'Use your original account sign-in method.', 'Use o método original da sua conta para entrar.') : error.code === 'auth/popup-blocked' ? T('Permite ventanas emergentes para iniciar sesión.', 'Allow popups to sign in.', 'Permita popups para entrar.') : error.code === 'auth/popup-closed-by-user' ? T('Inicio de sesión cancelado.', 'Sign-in cancelled.', 'Login cancelado.') : T('No se pudo iniciar sesión. Intenta de nuevo o usa email.', 'Unable to sign in. Retry or use email.', 'Não foi possível entrar. Tente novamente ou use email.');
            if (status) status.textContent = message; else toast(message, 'fa-triangle-exclamation', true);
        } finally { if (button) button.disabled = false; }
    };
    document.querySelectorAll('[data-auth-provider]').forEach(button => button.addEventListener('click', () => providerLogin(button.dataset.authProvider)));

    $('#login-form')?.addEventListener('submit', e => {
        e.preventDefault();
        if (!firebaseReady) { toast(L('demoMode'), 'fa-wifi', true); return; }
        auth.signInWithEmailAndPassword(e.target.email.value, e.target.password.value)
            .then(() => closeAuthModal())
            .catch(err => toast(err.message, 'fa-triangle-exclamation', true));
    });

    $('#signup-form')?.addEventListener('submit', e => {
        e.preventDefault();
        if (!firebaseReady) { toast(L('demoMode'), 'fa-wifi', true); return; }
        const f = e.target;
        auth.createUserWithEmailAndPassword(f.email.value, f.password.value)
            .then(cred => cred.user.updateProfile({ displayName: f.name.value })
                .then(() => db.collection('users').doc(cred.user.uid).set({
                    name: f.name.value, email: f.email.value, phone: f.phone.value,
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                })))
            .then(() => { updateAuthUI(auth.currentUser); closeAuthModal(); })
            .catch(err => toast(err.message, 'fa-triangle-exclamation', true));
    });

    $('#show-signup')?.addEventListener('click', e => { e.preventDefault(); $('#login-container').style.display = 'none'; $('#signup-container').style.display = 'block'; });
    $('#show-login')?.addEventListener('click', e => { e.preventDefault(); $('#signup-container').style.display = 'none'; $('#login-container').style.display = 'block'; });

    // phone update
    $('#update-phone-form')?.addEventListener('submit', e => {
        e.preventDefault();
        const phone = $('#update-phone-input').value;
        if (currentUser && db) {
            db.collection('users').doc(currentUser.uid).set({
                phone, email: currentUser.email, name: currentUser.displayName || ''
            }, { merge: true })
                .then(() => {
                    closeOverlay('phone-update-modal');
                    const p = $('#phone'); if (p) p.value = phone;
                    toast(currentLang === 'en' ? 'Info updated!' : '¡Datos actualizados!', 'fa-check');
                })
                .catch(err => toast(err.message, 'fa-triangle-exclamation', true));
        }
    });

    // cart
    $('#cart-icon')?.addEventListener('click', openCart);
    $('#close-cart')?.addEventListener('click', closeCart);
    $('#float-cart')?.addEventListener('click', openCart);
    $('#empty-cart-cta')?.addEventListener('click', () => {
        closeCart();
        scrollToMenuStart();
    });
    document.querySelector('.bottom-nav [data-nav="menu"]')?.addEventListener('click', e => {
        e.preventDefault();
        scrollToMenuStart();
    });

    // sheet
    $('#sheet-close')?.addEventListener('click', () => closeOverlay('item-sheet'));

    // checkout
    $('#checkout-btn')?.addEventListener('click', openCheckoutModal);
    $('#close-checkout')?.addEventListener('click', () => closeOverlay('checkout-modal'));
    $('#back-to-cart')?.addEventListener('click', () => { closeOverlay('checkout-modal'); openCart(); });
    $('#cash-payment-btn')?.addEventListener('click', processCashOrder);
    $('#stripe-payment-btn')?.addEventListener('click', () => processLinkOrder('stripe'));
    $('#mp-payment-btn')?.addEventListener('click', () => processLinkOrder('mp'));
    $('#paypalme-payment-btn')?.addEventListener('click', () => processLinkOrder('paypalme'));
    document.querySelectorAll('input[name="paymentMethod"]').forEach(r =>
        r.addEventListener('change', togglePaymentMethod));

    $('#orders-close')?.addEventListener('click', () => closeOverlay('orders-modal'));
    $('#close-orders')?.addEventListener('click', () => closeOverlay('orders-modal'));

    // overlay click: close everything except mandatory phone modal
    $('#overlay')?.addEventListener('click', () => {
        if ($('#phone-update-modal')?.classList.contains('active')) return;
        ['cart-sidebar', 'item-sheet', 'auth-modal', 'orders-modal', 'checkout-modal'].forEach(id => {
            const el = document.getElementById(id);
            if (el && el.classList.contains('active')) closeOverlay(id);
        });
    });

    // escape closes topmost
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        for (const id of ['item-sheet', 'checkout-modal', 'orders-modal', 'auth-modal', 'cart-sidebar']) {
            const el = document.getElementById(id);
            if (el && el.classList.contains('active')) { closeOverlay(id); break; }
        }
    });

    // search
    let searchTimer;
    const searchInput = $('#search-input');
    searchInput?.addEventListener('input', e => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            searchQuery = e.target.value;
            $('#search-clear').hidden = !searchQuery;
            applySearch();
        }, 140);
    });
    $('#search-clear')?.addEventListener('click', () => {
        searchInput.value = ''; searchQuery = '';
        $('#search-clear').hidden = true;
        applySearch();
        searchInput.focus();
    });
    $('#search-reset')?.addEventListener('click', () => {
        searchInput.value = ''; searchQuery = '';
        $('#search-clear').hidden = true;
        applySearch();
    });

    $('#year') && ($('#year').textContent = new Date().getFullYear());
}

let preloaderHidden = false;
function hidePreloader() {
    if (preloaderHidden) return;
    preloaderHidden = true;
    const p = $('#preloader');
    if (p) { p.classList.add('fade-out'); setTimeout(() => p.style.display = 'none', 500); }
}

/* ============================================================
   Checkout
   ============================================================ */
let checkoutQuote = null;
let checkoutProviders = [];
let checkoutBusy = false;
let checkoutAttempt = null;
let checkoutIdempotencyKey = null;
let checkoutCartFingerprint = '';
let checkoutFromAi = false;
let checkoutQuoteSequence = 0;
const randomRequestId = () => crypto.randomUUID();
function quoteItems(items = cart) {
    return items.map(c => ({ productId: String(c.productId || c.id), ...(c.size ? { size: c.size } : {}), options: c.options || [], quantity: c.quantity || c.qty, notes: c.notes || '' }));
}
async function checkoutRequest(action, body = {}) {
    if (!auth?.currentUser) throw new Error(T('Inicia sesión para continuar.', 'Sign in to continue.', 'Entre para continuar.'));
    const token = await auth.currentUser.getIdToken();
    const response = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action, ...body }) });
    const data = await response.json();
    if (!response.ok) throw new Error(checkoutErrorText(data.message || data.error) || T('No se pudo continuar. Intenta de nuevo.', 'Unable to continue. Please retry.', 'Não foi possível continuar. Tente novamente.'));
    return data;
}
function checkoutMessage(text, error = false) { const el = $('#checkout-status'); if (el) { el.textContent = text; el.classList.toggle('checkout-error', error); } }
function checkoutCustomer() {
    const phone = ($('#phone')?.value || '').trim();
    if (!/^[+()\d\s-]{8,25}$/.test(phone) || phone.replace(/\D/g, '').length < 8) throw new Error(T('Ingresa un teléfono válido.', 'Enter a valid phone number.', 'Digite um telefone válido.'));
    return { name: currentUser.displayName || currentUser.email || '', email: currentUser.email || '', phone };
}
function checkoutErrorText(raw) {
    const map = {
        invalid_coupon: T('Ese cupón no es válido.', 'That discount code is not valid.', 'Este código de desconto não é válido.'),
        coupon_min_not_met: T('Tu carrito no alcanza el mínimo del cupón.', 'Your cart does not reach the coupon minimum.', 'Seu carrinho não atinge o mínimo do cupom.'),
        delivery_unavailable: T('Esta sucursal no tiene entrega a domicilio.', 'This branch does not offer home delivery.', 'Esta unidade não oferece entrega.'),
        delivery_address_required: T('Escribe una dirección de entrega completa.', 'Enter a complete delivery address.', 'Digite um endereço de entrega completo.'),
        delivery_min_not_met: T('Tu carrito no alcanza el mínimo de delivery de la sucursal.', 'Your cart does not reach the branch delivery minimum.', 'Seu carrinho não atinge o mínimo de entrega da unidade.'),
        expired_coupon: T('Ese cupón ya expiró.', 'That coupon has expired.', 'Esse cupom já expirou.'),
        coupon_exhausted: T('Ese cupón ya no tiene usos disponibles.', 'That coupon has no uses left.', 'Esse cupom não tem mais usos disponíveis.'),
        coupon_already_used: T('Ya usaste ese cupón una vez.', 'You have already used that coupon once.', 'Você já usou esse cupom uma vez.'),
        stale_checkout: T('Tu pago venció o el menú cambió. Vuelve a iniciar el pago.', 'Your checkout expired or the menu changed. Please start the payment again.', 'Seu pagamento expirou ou o menu mudou. Inicie o pagamento novamente.')
    };
    return map[raw] || raw;
}
function deliveryAvailable() {
    // la exigencia es por sucursal (el servidor rechaza deliveryTerms si la
    // sucursal elegida no tiene deliveryEnabled); sin sucursal elegida,
    // basta con que alguna la ofrezca.
    if (selectedBranch) return selectedBranch.deliveryEnabled === true;
    return branches.some(b => b.deliveryEnabled === true);
}
function enforceDeliveryMode() {
    if (fulfillmentMode === 'delivery' && !deliveryAvailable()) {
        fulfillmentMode = 'pickup'; writeStorage(storageKey('fmode'), fulfillmentMode);
        toast(T('Esa sucursal no tiene entrega a domicilio; pasamos a recogida en tienda.', "That branch has no home delivery; switching to store pickup.", 'Essa unidade não tem entrega; mudamos para retirada na loja.'), 'fa-motorcycle', true);
    }
}
function setFulfillmentMode(mode) {
    if (mode !== 'pickup' && mode !== 'delivery') return;
    if (mode === 'delivery' && !deliveryAvailable()) { toast(T('Esta sucursal no tiene entrega a domicilio.', 'This branch has no home delivery.', 'Esta unidade não tem entrega.'), 'fa-motorcycle', true); return; }
    if (fulfillmentMode === mode) return;
    fulfillmentMode = mode; writeStorage(storageKey('fmode'), mode);
    syncFulfillmentUI();
    if (dialogStack.includes('checkout-modal')) refreshCheckoutQuote();
}
function syncFulfillmentUI() {
    const pickupBtn = $('#mode-pickup'), deliveryBtn = $('#mode-delivery'), group = $('#delivery-address-group');
    if (pickupBtn) pickupBtn.classList.toggle('on', fulfillmentMode === 'pickup');
    if (deliveryBtn) { deliveryBtn.classList.toggle('on', fulfillmentMode === 'delivery'); deliveryBtn.disabled = !deliveryAvailable(); }
    if (group) group.hidden = fulfillmentMode !== 'delivery';
    // fila de tarifa del carrito
    const label = $('#cart-fee-label'), value = $('#cart-fee-value');
    if (label && value) {
        if (fulfillmentMode === 'delivery') { label.textContent = L('feeDelivery'); value.textContent = L('feeAtCheckout'); }
        else { label.textContent = L('pickupFee'); value.textContent = L('free'); }
    }
}
function applyCouponCode() {
    const input = $('#coupon-input');
    if (!input) return;
    const next = input.value.trim().toUpperCase().slice(0, 40);
    if (next === couponCode) { if (next && dialogStack.includes('checkout-modal')) refreshCheckoutQuote(); return; }
    couponCode = next;
    if (dialogStack.includes('checkout-modal')) refreshCheckoutQuote();
}
async function openCheckoutModal(fromAi = false) {
    checkoutFromAi = fromAi === true;
    if (!cart.length) return;
    if (!currentUser) { closeCart(); openAuthModal(); toast(L('loginNeeded'), 'fa-user-lock'); return; }
    if (!firebaseReady || !catalogReady || (TENANT_ID && !tenantActive)) { toast(L('demoMode'), 'fa-wifi', true); return; }
    closeCart(); $('#checkout-form').style.display = 'block'; $('#checkout-footer').style.display = 'flex'; $('#confirmation').style.display = 'none';
    openOverlay('checkout-modal'); renderCheckoutSummary();
    syncFulfillmentUI();
    const couponInput = $('#coupon-input'); if (couponInput) couponInput.value = couponCode;
    const addressInput = $('#delivery-address'); if (addressInput && !addressInput.value) addressInput.value = readStorage(storageKey('faddress')) || '';
    await refreshCheckoutQuote();
}
async function refreshCheckoutQuote(items = cart) {
    const sequence = ++checkoutQuoteSequence;
    checkoutQuote = null; checkoutProviders = []; checkoutIdempotencyKey = null;
    $('#pay-cards').replaceChildren(); $('#paypal-button-container').replaceChildren();
    checkoutMessage(T('Verificando productos, precios y pagos…', 'Checking products, prices and payment methods…', 'Verificando produtos, preços e pagamentos…'));
    if (!selectedBranch) { checkoutMessage(T('Selecciona una sucursal disponible.', 'Choose an available pickup branch.', 'Escolha uma unidade disponível.'), true); return; }
    try {
        const data = await checkoutRequest('quote', { tenantId: TENANT_ID, items: quoteItems(items), branchId: selectedBranch.id, mode: fulfillmentMode, ...(fulfillmentMode === 'delivery' ? { address: $('#delivery-address')?.value || '' } : {}), ...(couponCode ? { coupon: couponCode } : {}) });
        if (sequence !== checkoutQuoteSequence) return;
        checkoutQuote = data.quote; checkoutProviders = data.providers || [];
        checkoutCartFingerprint = JSON.stringify(items); checkoutIdempotencyKey = randomRequestId();
        renderCheckoutSummary(); renderCheckoutProviders();
        checkoutMessage(T('Precios verificados. Elige cómo pagar.', 'Prices verified. Choose a payment method.', 'Preços verificados. Escolha como pagar.'));
    } catch (error) { if (sequence === checkoutQuoteSequence) checkoutMessage(checkoutErrorText(error.message) || error.message, true); }
}
function renderCheckoutSummary() {
    const format = value => window.PizzaGoCore.formatMoney(value, checkoutQuote?.currency || CUR().code, currentLang);
    const items = checkoutQuote?.items || cart.map(c => ({ name: cartName(c), quantity: c.quantity, size: c.size, lineTotalMinor: Math.round(c.unitPrice * c.quantity * 100) }));
    const itemsMinor = checkoutQuote ? checkoutQuote.items.reduce((s, c) => s + c.lineTotalMinor, 0) : Math.round(cartTotals().subtotal * 100);
    const feeMinor = checkoutQuote?.deliveryFeeMinor || 0;
    const discountMinor = checkoutQuote?.discountMinor || 0;
    const showDelivery = checkoutQuote ? checkoutQuote.mode === 'delivery' : fulfillmentMode === 'delivery';
    const feeLine = showDelivery
        ? `<div class="co-line"><span><i class="fa-solid fa-motorcycle"></i> ${esc(L('feeDelivery'))}</span><b>${esc(checkoutQuote ? format(feeMinor) : L('feeAtCheckout'))}</b></div>` : '';
    const couponLine = checkoutQuote?.coupon
        ? `<div class="co-line"><span><i class="fa-solid fa-tag"></i> ${esc(T('Cupón', 'Coupon', 'Cupom'))} ${esc(checkoutQuote.coupon.code)}</span><b>−${esc(format(discountMinor))}</b></div>` : '';
    $('#checkout-summary').innerHTML = `<h4>${L('orderSummary')}</h4>${items.map(c => `<div class="co-line"><span>${c.quantity}× ${esc(T(c.name, c.nameEn || c.name, c.namePt || c.name))} ${esc(c.size || '')}</span><b>${esc(format(c.lineTotalMinor))}</b></div>`).join('')}${feeLine}${couponLine}<div class="co-line"><b>${L('total')}</b><b>${esc(format(checkoutQuote?.totalMinor ?? itemsMinor))}</b></div>`;
    const branch = $('#checkout-branch'); if (branch) branch.textContent = selectedBranch ? `${selectedBranch.name} — ${selectedBranch.address || ''}` : T('Elegir sucursal', 'Choose pickup branch', 'Escolher unidade');
}
function renderCheckoutProviders() {
    const container = $('#pay-cards'); container.replaceChildren();
    checkoutProviders.forEach(provider => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-secondary'; button.disabled = !provider.ready;
        const labels = { cash: T('Efectivo · pago al recoger', 'Cash · pay at pickup', 'Dinheiro · pague na retirada'), paypalme: 'PayPal.me', stripe_link: T('Enlace de Stripe · confirmación manual', 'Stripe link · manual confirmation', 'Link Stripe · confirmação manual'), mercadopago_link: T('Enlace de Mercado Pago · confirmación manual', 'Mercado Pago link · manual confirmation', 'Link Mercado Pago · confirmação manual') };
        button.textContent = labels[provider.id] || provider.label || provider.id; if (!provider.ready) button.title = provider.reason || T('No disponible', 'Unavailable', 'Indisponível');
        button.addEventListener('click', () => startCheckout(provider.id)); container.appendChild(button);
    });
    if (!checkoutProviders.some(p => p.ready)) checkoutMessage(T('Esta tienda no tiene pagos disponibles. Contacta a la tienda.', 'This store has no available payment methods. Contact the store.', 'Esta loja não tem pagamentos disponíveis. Entre em contato.'), true);
}
async function startCheckout(provider) {
    if (checkoutBusy || !checkoutQuote) return;
    checkoutBusy = true; document.querySelectorAll('#pay-cards button').forEach(b => b.disabled = true);
    try {
        const customer = checkoutCustomer();
        const data = await checkoutRequest('start', { quoteId: checkoutQuote.id, provider, customer, idempotencyKey: checkoutIdempotencyKey });
        checkoutAttempt = data.attemptId; writeStorage(storageKey('attempt'), JSON.stringify({ attemptId: data.attemptId, fingerprint: checkoutCartFingerprint, userId: currentUser.uid, aiSessionId: checkoutFromAi ? aiSessionId : null }));
        renderCheckoutAttempt(data);
    } catch (error) { checkoutMessage(error.message, true); }
    finally { checkoutBusy = false; renderCheckoutProviders(); }
}
function renderCheckoutAttempt(data) {
    if (data.status === 'fulfilled' && data.orderId) {
        if (JSON.stringify(cart) === checkoutCartFingerprint) { cart = []; saveCart(); updateCartUI(); }
        showConfirmation(data.orderId, data.paymentStatus, data.redirectUrl); return;
    }
    const status = { awaiting_payment: T('Pedido pendiente de pago.', 'Payment is pending.', 'Pagamento pendente.'), processing: T('Estamos verificando el pago. Puedes consultar de nuevo.', 'We are verifying payment. You can check again.', 'Estamos verificando o pagamento. Consulte novamente.'), failed: T('No se completó el pago.', 'Payment did not complete.', 'O pagamento não foi concluído.'), cancelled: T('Pago cancelado.', 'Payment cancelled.', 'Pagamento cancelado.') };
    checkoutMessage(status[data.status] || T('Consulta el estado del pago.', 'Check your payment status.', 'Consulte o status do pagamento.'));
    const next = $('#checkout-next'); next.replaceChildren();
    if (data.redirectUrl) { const url = new URL(data.redirectUrl, location.origin); if (url.protocol === 'https:') { const link = document.createElement('a'); link.className = 'btn btn-primary'; link.href = url.href; link.target = '_blank'; link.rel = 'noopener'; link.textContent = T('Continuar al pago', 'Continue to payment', 'Continuar para pagamento'); next.appendChild(link); } }
    const check = document.createElement('button'); check.type = 'button'; check.className = 'btn btn-secondary'; check.textContent = T('Consultar estado', 'Check status', 'Consultar status'); check.onclick = () => recoverCheckout(true); next.appendChild(check);
}
async function recoverCheckout(visible = false) {
    try {
        const saved = JSON.parse(readStorage(storageKey('attempt'), 'null'));
        const requested = new URLSearchParams(location.search).get('attemptId');
        const attemptId = requested || (saved?.userId === currentUser?.uid ? saved.attemptId : null); if (!attemptId || !auth?.currentUser) return;
        checkoutAttempt = attemptId; checkoutCartFingerprint = saved?.fingerprint || '';
        checkoutFromAi = !!saved?.aiSessionId;
        const token = await auth.currentUser.getIdToken();
        const response = await fetch(`/api/checkout?attemptId=${encodeURIComponent(attemptId)}`, { headers: { Authorization: `Bearer ${token}` } });
        let data = await response.json(); if (!response.ok) throw new Error(data.message || data.error || 'Unable to recover payment');
        if (data.paypalOrderId && data.status !== 'fulfilled' && (visible || new URLSearchParams(location.search).get('payment') === 'success')) data = await checkoutRequest('capture', { attemptId });
        if (visible || requested) { openOverlay('checkout-modal'); renderCheckoutAttempt(data); }
        else if (data.status === 'fulfilled' && data.orderId && JSON.stringify(cart) === checkoutCartFingerprint) { cart = []; saveCart(); updateCartUI(); if (checkoutFromAi) resetConfirmedAiSession(); }
    } catch (error) { if (visible) checkoutMessage(error.message, true); }
}

function togglePaymentMethod() { /* Provider readiness comes from the server quote. */ }
function processCashOrder() { return startCheckout('cash'); }
function processLinkOrder(method) { return startCheckout({ mp: 'mercadopago_link', stripe: 'stripe_link' }[method] || method); }
window.togglePaymentMethod = togglePaymentMethod;
window.openCart = openCart;
function resetConfirmedAiSession() {
    aiSessionId = null; aiHistory = []; aiCart = []; aiStage = 'chatting'; aiPendingRequest = null;
    try { sessionStorage.removeItem(storageKey('ai_session')); } catch (_) {}
    $('#ai-log')?.replaceChildren(); renderAiCartReset(); checkoutFromAi = false;
}
function showConfirmation(orderId, paymentStatus, redirectUrl) {
    if (checkoutFromAi) resetConfirmedAiSession();
    $('#checkout-form').style.display = 'none'; $('#checkout-footer').style.display = 'none'; $('#confirmation').style.display = 'block';
    $('#order-id').textContent = /^[a-f0-9]{48,64}$/i.test(orderId) ? 'PG-' + orderId.slice(0, 12).toUpperCase() : orderId;
    const paymentLink = $('#confirmation-payment'); if (paymentLink) { paymentLink.replaceChildren(); if (redirectUrl && paymentStatus === 'pending') { try { const url = new URL(redirectUrl); if (url.protocol === 'https:') { const link = document.createElement('a'); link.href = url.href; link.className = 'btn btn-primary'; link.target = '_blank'; link.rel = 'noopener'; link.textContent = T('Abrir enlace de pago', 'Open payment link', 'Abrir link de pagamento'); paymentLink.appendChild(link); } } catch (_) {} } }
    $('#confirmation h2').textContent = T('Pedido recibido', 'Order received', 'Pedido recebido');
    $('#confirmation > p').textContent = paymentStatus === 'completed' || paymentStatus === 'paid' ? T('Pago verificado. La tienda preparará tu pedido.', 'Payment verified. The store will prepare your order.', 'Pagamento verificado. A loja preparará seu pedido.') : T('Pago pendiente. Confirma el pago con la tienda.', 'Payment pending. Confirm payment with the store.', 'Pagamento pendente. Confirme o pagamento com a loja.');
    const branch = $('#confirmation-branch');
    const deliveryAddress = fulfillmentMode === 'delivery' ? ($('#delivery-address')?.value || '').trim() : '';
    if (deliveryAddress) {
        branch.style.display = 'block';
        branch.textContent = `${L('deliveryTo')}: ${deliveryAddress}${selectedBranch ? ` · ${selectedBranch.name}` : ''}`;
    } else {
        branch.style.display = selectedBranch ? 'block' : 'none';
        branch.textContent = selectedBranch ? `${selectedBranch.name} — ${selectedBranch.address || ''}` : '';
    }
    const phone = String(storeSettings.whatsapp || '').replace(/\D/g, '');
    const whatsapp = $('#whatsapp-btn');
    whatsapp.hidden = !/^\d{10,15}$/.test(phone);
    whatsapp.onclick = whatsapp.hidden ? null : () => window.open(`https://wa.me/${phone}?text=${encodeURIComponent(L('whatsappMsg') + orderId)}`, '_blank', 'noopener');
    $('#new-order').onclick = () => { closeOverlay('checkout-modal'); $('#confirmation').style.display = 'none'; $('#checkout-form').style.display = 'block'; $('#checkout-footer').style.display = 'flex'; };
}

function fireConfetti() {
    const box = $('#confetti');
    if (!box) return;
    const colors = ['#FF6B35', '#FFA723', '#22C55E', '#38BDF8', '#B15CFF', '#FF7EB3'];
    box.innerHTML = '';
    for (let i = 0; i < 26; i++) {
        const p = document.createElement('i');
        p.style.background = colors[i % colors.length];
        p.style.setProperty('--cx', (Math.random() * 340 - 170) + 'px');
        p.style.setProperty('--cy', (Math.random() * -260 - 60) + 'px');
        p.style.setProperty('--cr', (Math.random() * 720 - 360) + 'deg');
        p.style.animationDelay = (Math.random() * .3) + 's';
        p.style.left = (50 + Math.random() * 10 - 5) + '%';
        box.appendChild(p);
    }
    setTimeout(() => { if (box) box.innerHTML = ''; }, 2200);
}

/* ============================================================
   Orders
   ============================================================ */
function openOrdersModal() {
    if (!currentUser) { openAuthModal(); return; }
    openOverlay('orders-modal');
    startOrdersListener();
}

function startOrdersListener() {
    const list = $('#orders-list');
    if (!list || !db) return;
    list.innerHTML = `<div class="loading-inline"><div class="spinner"></div></div>`;
    if (ordersUnsubscribe) ordersUnsubscribe();

    ordersUnsubscribe = db.collection('orders')
        .where('userId', '==', currentUser.uid)
        .where('tenantId', '==', TENANT_ID || 'demo')
        .orderBy('timestamp', 'desc')
        .limit(10)
        .onSnapshot(snapshot => renderOrders(snapshot), error => {
            console.warn('Query con índice falló, usando fallback:', error.code);
            // fallback sin orderBy (no requiere índice compuesto)
            ordersUnsubscribe = db.collection('orders')
                .where('userId', '==', currentUser.uid)
                .where('tenantId', '==', TENANT_ID || 'demo')
                .limit(30)
                .onSnapshot(snap => renderOrders(snap), err2 => {
                    console.error(err2);
                    list.innerHTML = `<div class="empty-state"><span class="empty-ic">${pgIcon('alert')}</span><h3>${L('ordersError')}</h3></div>`;
                });
        });
}

function renderOrders(snapshot) {
    const list = $('#orders-list');
    if (!list) return;

    if (snapshot.empty) {
        list.innerHTML = `<div class="empty-state"><span class="empty-ic">${pgIcon('receipt')}</span><h3>${L('ordersEmpty')}</h3></div>`;
        return;
    }

    snapshot.docChanges().forEach(change => {
        if (change.type === 'modified') {
            const order = change.doc.data();
            if (order.status === 'ready') {
                const readyText = order.mode === 'delivery'
                    ? (currentLang === 'en' ? 'ON ITS WAY!' : currentLang === 'pt' ? 'A CAMINHO!' : '¡EN CAMINO!')
                    : (currentLang === 'en' ? 'READY FOR PICKUP!' : '¡LISTA PARA RECOGER!');
                toast(`#${String(order.orderId).substring(4, 12)} — ${readyText}`, 'fa-bell');
            }
        }
    });

    const docs = snapshot.docs.map(d => d.data())
        .sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));

    list.innerHTML = '';
    docs.forEach((order, i) => list.appendChild(orderCard(order, i)));
}

function orderCard(order, i) {
    const timestamp = window.PizzaGoCore.toMillis(order.timestamp);
    const date = Number.isFinite(timestamp) ? new Date(timestamp) : new Date();
    const readyAt = order.readyAt ? new Date(window.PizzaGoCore.toMillis(order.readyAt)) : null;
    const timeStr = readyAt ? readyAt.toLocaleTimeString(currentLang, { hour: '2-digit', minute: '2-digit' }) : '';
    const idShort = String(order.orderId || '').substring(4, 12);

    const div = document.createElement('div');
    div.className = 'order-card-item';
    div.style.animationDelay = (i * 70) + 'ms';
    div.innerHTML = `
        <div class="order-top">
            <b>#${idShort}</b>
            <small>${date.toLocaleDateString(currentLang)} · ${date.toLocaleTimeString(currentLang, { hour: '2-digit', minute: '2-digit' })}</small>
        </div>
        ${timeStr ? `<span class="eta-chip">${L('eta')}: ${timeStr}</span>` : ''}
        <div class="order-items">
            ${(order.items || []).map(it => `<div>${it.quantity}× ${esc(T(it.name, it.nameEn || it.name, it.namePt || it.name))} (${esc(it.size || '')})</div>`).join('')}
        </div>
        <div class="order-total-row"><span>${L('total')}</span><span>${window.PizzaGoCore.formatMoney(Number.isFinite(order.totalMinor) ? order.totalMinor : Math.round(Number(order.total || 0) * 100), order.currency || CUR().code, currentLang)}</span></div>
        <div class="tracker">${trackerHTML(order)}</div>`;
    return div;
}

function trackerHTML(order) {
    const status = typeof order === 'string' ? order : order.status;
    const delivery = typeof order === 'object' && order !== null && order.mode === 'delivery';
    if (status === 'pending_payment') return `<span class="eta-chip">${T('Pago pendiente', 'Payment pending', 'Pagamento pendente')}</span>`;
    if (status === 'cancelled') return `<span class="cancelled-badge">${L('trkCancelled')}</span>`;
    const steps = [
        { id: 'pending_review', icon: 'fa-clipboard-check', label: L('trkReceived'), sub: L('trkReceivedSub') },
        { id: 'preparing', icon: 'fa-fire-burner', label: L('trkPreparing'), sub: L('trkPreparingSub') },
        delivery
            ? { id: 'ready', icon: 'fa-motorcycle', label: L('readyOnWay'), sub: L('readyOnWaySub') }
            : { id: 'ready', icon: 'fa-store', label: L('trkReady'), sub: L('trkReadySub') },
        { id: 'completed', icon: 'fa-circle-check', label: L('trkDone'), sub: L('trkDoneSub') }
    ];
    const map = { pending_payment: 0, pending_review: 0, preparing: 1, ready: 2, completed: 3 };
    const cur = map[status] !== undefined ? map[status] : 0;

    return steps.map((s, i) => `
        <div class="trk-step ${i < cur ? 'done' : ''} ${i === cur ? 'now' : ''}">
            <div class="trk-dot"><i class="fa-solid ${s.icon}"></i></div>
            <div class="trk-info"><b>${s.label}</b><small>${s.sub}</small></div>
        </div>`).join('');
}

/* ============================================================
   Toasts
   ============================================================ */
function toast(message, icon = 'fa-circle-check', isError = false) {
    const box = $('#toasts');
    if (!box) return;
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' error' : '');
    t.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(message)}</span>`;
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, 2600);
    while (box.children.length > 3) box.firstChild.remove();
}

/* ============================================================
   Agente IA de pedidos (tiendas multi-tenant y demo)
   El dueño lo activa en su panel; la demo lo trae encendido.
   ============================================================ */
let aiPendingRequest = null;
let aiSessionId = null, aiHistory = [], aiCart = [], aiStage = 'chatting',
    aiCustomerName = null, aiCustomerPhone = null, aiBusy = false;

const AI_STRINGS = {
    es: { aiFab: 'Ordena con IA', aiTitle: 'Asistente', aiPh: 'Escribe tu pedido…',
        aiConfirm: 'Revisar pedido', aiTotal: 'Total', aiEmpty: 'Carrito vacío',
        aiHandoff: 'Pedir por WhatsApp', aiLogin: 'Inicia sesión para confirmar',
        aiSending: 'Enviando…', aiDone: '¡Pedido enviado! Te avisamos cuando esté listo.' },
    en: { aiFab: 'Order with AI', aiTitle: 'Assistant', aiPh: 'Type your order…',
        aiConfirm: 'Review order', aiTotal: 'Total', aiEmpty: 'Empty cart',
        aiHandoff: 'Order via WhatsApp', aiLogin: 'Sign in to confirm',
        aiSending: 'Sending…', aiDone: 'Order sent! We\'ll let you know when it\'s ready.' },
    pt: { aiFab: 'Peça com IA', aiTitle: 'Assistente', aiPh: 'Digite seu pedido…',
        aiConfirm: 'Revisar pedido', aiTotal: 'Total', aiEmpty: 'Carrinho vazio',
        aiHandoff: 'Pedir por WhatsApp', aiLogin: 'Entre para confirmar',
        aiSending: 'Enviando…', aiDone: 'Pedido enviado! Avisamos quando estiver pronto.' }
};
const AIL = k => (AI_STRINGS[currentLang] && AI_STRINGS[currentLang][k]) || AI_STRINGS.es[k] || k;

function initAiWidget() {
    const fab = document.getElementById('ai-fab');
    if (!fab) return;
    const aiConfig = TENANT_ID ? tenantStore?.ai : (storeSettings?.ai || DEFAULT_SETTINGS.ai);
    const show = TENANT_ID
        ? !!(tenantStore && aiConfig && aiConfig.enabled === true && tenantActive)
        : !!(aiConfig && aiConfig.enabled !== false);
    fab.style.display = show ? '' : 'none';
    if (show) {
        const aiName = aiConfig?.name || AIL('aiTitle');
        const nameEl = document.getElementById('ai-drawer-name');
        if (nameEl) nameEl.textContent = aiName;
        const av = document.getElementById('ai-drawer-avatar');
        if (av && aiConfig?.name) av.textContent = aiName.charAt(0).toUpperCase();
        const welcomeEl = document.getElementById('ai-log');
        if (welcomeEl && !welcomeEl.children.length) {
            const w = aiConfig?.welcome ||
                T('¡Hola! Puedo ayudarte a preparar tu pedido. ¿Qué se te antoja?', 'Hi! I can help prepare your order. What would you like?', 'Olá! Posso ajudar a preparar seu pedido. O que você gostaria?');
            aiBubble('them', w);
        }
    }
    if (show && !aiSessionId) {
        try { aiSessionId = sessionStorage.getItem(storageKey('ai_session')); } catch (_) {}
        aiSessionId ||= 'web_' + (TENANT_ID || 'demo') + '_' + crypto.randomUUID();
        try { sessionStorage.setItem(storageKey('ai_session'), aiSessionId); } catch (_) {}
    }
}

function aiBubble(role, text) {
    const log = document.getElementById('ai-log');
    if (!log) return;
    const div = document.createElement('div');
    div.className = 'ai-msg ' + (role === 'me' ? 'ai-me' : 'ai-them');
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
}

function openAiChat() {
    if (!tenantActive) return;
    const d = document.getElementById('ai-drawer');
    if (!d) return;
    openOverlay('ai-drawer');
    initAiWidget();
    setTimeout(() => document.getElementById('ai-input')?.focus(), 250);
}
function closeAiChat() {
    closeOverlay('ai-drawer');
}

async function sendAiMessage(text) {
    const aiEnabled = TENANT_ID ? !!(tenantStore?.ai?.enabled === true && tenantActive) : (storeSettings?.ai?.enabled !== false);
    if (!text || !text.trim() || aiBusy || !aiEnabled) return;
    const input = document.getElementById('ai-input');
    if (input) input.value = '';
    aiBubble('me', text.trim());
    aiBusy = true;
    const sendButton = document.querySelector('#ai-form button'); if (sendButton) sendButton.disabled = true;
    const typing = aiBubble('them', '···');
    typing.classList.add('ai-typing');

    const renderCart = () => {
        const box = document.getElementById('ai-cart');
        const list = document.getElementById('ai-cart-list');
        const totalEl = document.getElementById('ai-cart-total');
        if (!box || !list) return;
        if (!aiCart.length) { box.style.display = 'none'; return; }
        box.style.display = 'block';
        list.innerHTML = aiCart.map(i => `<li><span>${i.qty}× ${esc(i.name)}${i.size ? ' <small>(' + esc(i.size) + ')</small>' : ''}</span><b>${money((i.unitPrice || 0) * (i.qty || 1))}</b></li>`).join('');
        const total = aiCart.reduce((s, i) => s + (i.unitPrice || 0) * (i.qty || 1), 0);
        if (totalEl) totalEl.textContent = money2(total);
        const btn = document.getElementById('ai-confirm-btn');
        if (btn) btn.style.display = aiStage === 'ready' ? '' : 'none';
    };
    renderCart();

    if (!aiPendingRequest || aiPendingRequest.text !== text.trim()) aiPendingRequest = { text: text.trim(), id: randomRequestId() };
    try {
        const res = await fetch('/api/ai-chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                mode: 'customer',
                storeId: TENANT_ID || 'demo', sessionId: aiSessionId, requestId: aiPendingRequest.id, lang: currentLang,
                message: text.trim(),
                history: aiHistory,
                cart: aiCart,
                customerName: aiCustomerName,
                customerPhone: aiCustomerPhone
            })
        });
        const data = await res.json();
        typing.remove();
        if (!res.ok) {
            aiBubble('them', data.error === 'store_inactive'
                ? T('Esta tienda no recibe pedidos por ahora.', 'This store is not taking orders right now.', 'Esta loja não recebe pedidos no momento.')
                : T('Se cayó la conexión — intenta de nuevo.', 'Connection hiccup — try again.', 'Falha na conexão — tente novamente.'));
        } else {
            aiPendingRequest = null;
            aiBubble('them', data.message);
            aiHistory.push({ role: 'user', content: text.trim() }, { role: 'assistant', content: data.message });
            aiHistory = aiHistory.slice(-16);
            aiCart = Array.isArray(data.cart) ? data.cart : [];
            aiStage = data.stage || 'chatting';
            aiCustomerName = data.customerName || aiCustomerName;
            aiCustomerPhone = data.customerPhone || aiCustomerPhone;
            if (data.sessionId) aiSessionId = data.sessionId;
            renderCart();
            // Conversation persistence is server-owned.
        }
    } catch (e) {
        typing.remove();
        aiBubble('them', T('Error de conexión. Intenta de nuevo.', 'Connection error. Please retry.', 'Erro de conexão. Tente novamente.'));
        if (input && !input.value) input.value = text;
    } finally {
        aiBusy = false;
        const sendButton = document.querySelector('#ai-form button'); if (sendButton) sendButton.disabled = false;
    }
}

/* AI confirmation uses the same server quote and checkout as the menu. */
async function confirmAiOrder() {
    if (!aiCart.length || aiBusy || aiStage !== 'ready' || !tenantActive) return;
    if (!currentUser) {
        const wa = String(storeSettings.whatsapp || '').replace(/\D/g, '');
        if (!wa) { closeAiChat(); openAuthModal(); return; }
        const summary = aiCart.map(i => `${i.quantity || i.qty}× ${i.name}${i.size ? ' (' + i.size + ')' : ''}`).join('\n');
        const msg = `${T('Hola, quiero consultar este pedido:', 'Hi, I would like to request this order:', 'Olá, gostaria de solicitar este pedido:')}\n${summary}\n${aiCustomerName || ''} ${aiCustomerPhone || ''}`;
        window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
        aiBubble('them', T('Envía el mensaje y espera la confirmación de la tienda. Aún no se creó un pedido.', 'Send the message and wait for the store to confirm. No order has been created yet.', 'Envie a mensagem e aguarde a confirmação da loja. Nenhum pedido foi criado.'));
        return;
    }
    try {
        const nextCart = aiCart.map(i => {
            const it = itemById(i.productId); if (!it) throw new Error(T('Un producto cambió. Revisa el menú.', 'A product changed. Please check the menu.', 'Um produto mudou. Confira o cardápio.'));
            return { key: cartKey(it, i.size || '', JSON.stringify(i.options || [])), id: String(i.productId), nameEs: it.name, nameEn: it.nameEn || it.name, namePt: it.namePt || it.name, size: i.size || '', options: i.options || [], notes: i.notes || '', optionsTextEs: '', optionsTextEn: '', unitPrice: Number(i.unitPriceMinor) / 100, quantity: i.quantity || i.qty, image: it.image || null, grad: gradOf(it) };
        });
        cart = nextCart; saveCart(); updateCartUI();
        if (aiCustomerPhone && $('#phone')) $('#phone').value = aiCustomerPhone;
        closeAiChat(); await openCheckoutModal(true);
    } catch (error) { toast(error.message, 'fa-triangle-exclamation', true); }
}

function renderAiCartReset() {
    const box = document.getElementById('ai-cart');
    if (box) box.style.display = 'none';
    const btn = document.getElementById('ai-confirm-btn');
    if (btn) btn.style.display = 'none';
}

/* listeners del widget (delegación, se montan una vez) */
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ai-fab')?.addEventListener('click', openAiChat);
    document.getElementById('ai-close')?.addEventListener('click', closeAiChat);
    document.getElementById('ai-form')?.addEventListener('submit', e => {
        e.preventDefault();
        sendAiMessage(document.getElementById('ai-input').value);
    });
    document.getElementById('ai-confirm-btn')?.addEventListener('click', confirmAiOrder);
    // PWA: shell offline + actualizaciones stale-while-revalidate (sw.js)
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(err => console.warn('SW:', err.message));
    }
});
