/* ============================================================
   PizzaGo! — Self-checkout de plataforma (landing ES/EN/PT)
   ------------------------------------------------------------
   Compartido por index.html / index_en.html / index_pt.html.
   Toda emisión se verifica en el servidor contra la API de
   PayPal/Stripe/Mercado Pago vía /api/checkout: el cliente
   nunca decide precios ni guarda credenciales.
   El idioma se toma de <html lang> (es por defecto).
   ============================================================ */
'use strict';
(() => {
    const dialog = document.getElementById('platform-checkout');
    if (!dialog) return; // página sin panel de compra

    const LANG = ['en', 'pt'].includes(document.documentElement.lang) ? document.documentElement.lang : 'es';
    const M = {
        es: {
            messages: {
                service_not_configured: 'Los pagos en línea todavía no están configurados. Puedes contactar a ventas.',
                service_unavailable: 'El servicio no está disponible en este momento. Vuelve a intentarlo.',
                provider_unavailable: 'Este proveedor aún no está listo para cobrar. Revisa su configuración.',
                merchant_not_ready: 'La cuenta de comercio necesita completar su verificación.',
                price_not_configured: 'Todavía no hay un precio publicado para esta moneda.',
                currency_price_not_configured: 'Todavía no hay un precio publicado para esta moneda.',
                currency_not_supported: 'El proveedor no admite esta moneda.',
                quote_expired: 'El precio venció. Actualiza los medios de pago antes de continuar.',
                email_verification_required: 'Verifica tu email y actualiza la sesión para continuar.',
                integration_encryption_unconfigured: 'El administrador debe completar la configuración segura de los pagos.',
                mercadopago_application_not_configured: 'El administrador debe configurar la aplicación de Mercado Pago.',
                upstream_timeout: 'La confirmación está tardando. Consulta el estado antes de pagar otra vez.',
                'Connect this provider in Settings.': 'La cuenta del proveedor aún no está conectada.',
                'Server encryption key is required.': 'El administrador debe completar la configuración segura de los pagos.',
                'Sandbox verification is required before live activation.': 'Faltan las pruebas de pago y webhooks antes de activar los cobros reales.',
                'Sandbox checkout is restricted to an explicitly enabled test environment.': 'Esta cuenta de prueba solo puede usarse en un entorno de pruebas habilitado.',
                'Verified merchant identity and webhook are required.': 'Completa el ID de comercio verificado y el webhook de esta cuenta.',
                'Verified Stripe account and webhook are required.': 'Completa la cuenta Stripe verificada y su webhook.',
                'Verified seller and webhook are required.': 'Completa la cuenta de comercio verificada y su webhook.',
                'A verified Mexico seller and an MXN price are required.': 'Mercado Pago requiere una cuenta verificada de México y un precio MXN.',
                'Reconnect this provider in Settings; its credentials are unavailable.': 'Vuelve a conectar este proveedor: sus credenciales no están disponibles.'
            },
            genericFallback: 'No se pudo completar la operación. Revisa la configuración o contacta a soporte.',
            plainFallback: 'No se pudo completar la operación',
            badRedirect: 'El proveedor devolvió un enlace no válido',
            status: {
                awaiting_payment: 'El pago aún no está confirmado.',
                processing: 'Estamos verificando el pago. Puedes volver a consultar sin pagar otra vez.',
                fulfilled: 'Pago confirmado.',
                failed: 'El pago no se completó. Revisa el estado antes de volver a pagar.',
                cancelled: 'El pago se canceló.',
                refunded: 'Este pago fue reembolsado.',
                disputed: 'Este pago está en revisión.'
            },
            statusDefault: 'Consultando el estado del pago.',
            quoteLoading: 'Consultando precio y medios de pago…',
            noOnline: 'Pago en línea no disponible por ahora. ',
            contactUs: 'Contacta a PizzaGo',
            notReadyNote: 'Los cobros en línea estarán disponibles cuando la cuenta y sus webhooks hayan completado la configuración y las pruebas de verificación.',
            payWith: 'Pagar con ',
            defaultReason: 'Este medio todavía no está configurado para esta moneda.',
            preparing: 'Preparando el pago…',
            noAttempt: 'No se pudo crear el intento de pago',
            startFailed: 'No se pudo iniciar el pago',
            noPrice: 'No hay un precio publicado para esta moneda',
            quoteFailed: 'No se pudo consultar el precio',
            retry: 'Reintentar',
            checkAgain: 'Volver a consultar',
            recoverNote: 'Consultando tu pago…',
            recoverFailed: 'No se pudo verificar el pago. Conserva esta página y vuelve a consultar. ',
            subSource: 'Licencia de código · pago único con un medio disponible.',
            subPlan: 'Suscripción de tu tienda · elige periodicidad y moneda.',
            unavailable: 'No disponible'
        },
        en: {
            messages: {
                service_not_configured: 'Online payments are not set up yet. You can contact sales.',
                service_unavailable: 'The service is unavailable right now. Please try again.',
                provider_unavailable: 'This provider is not ready to charge yet. Check its configuration.',
                merchant_not_ready: 'The merchant account needs to complete its verification.',
                price_not_configured: 'There is no published price for this currency yet.',
                currency_price_not_configured: 'There is no published price for this currency yet.',
                currency_not_supported: 'The provider does not support this currency.',
                quote_expired: 'The price expired. Refresh the payment methods before continuing.',
                email_verification_required: 'Verify your email and refresh the session to continue.',
                integration_encryption_unconfigured: 'The administrator must complete the secure payment setup.',
                mercadopago_application_not_configured: 'The administrator must configure the Mercado Pago application.',
                upstream_timeout: 'Confirmation is taking a while. Check the status before paying again.',
                'Connect this provider in Settings.': 'The provider account is not connected yet.',
                'Server encryption key is required.': 'The administrator must complete the secure payment setup.',
                'Sandbox verification is required before live activation.': 'Payment and webhook tests are required before activating live charges.',
                'Sandbox checkout is restricted to an explicitly enabled test environment.': 'This test account can only be used in an enabled test environment.',
                'Verified merchant identity and webhook are required.': 'Complete the verified merchant ID and webhook for this account.',
                'Verified Stripe account and webhook are required.': 'Complete the verified Stripe account and its webhook.',
                'Verified seller and webhook are required.': 'Complete the verified merchant account and its webhook.',
                'A verified Mexico seller and an MXN price are required.': 'Mercado Pago requires a verified Mexico account and an MXN price.',
                'Reconnect this provider in Settings; its credentials are unavailable.': 'Reconnect this provider: its credentials are unavailable.'
            },
            genericFallback: 'We could not complete the operation. Check the configuration or contact support.',
            plainFallback: 'We could not complete the operation',
            badRedirect: 'The provider returned an invalid link',
            status: {
                awaiting_payment: 'The payment is not confirmed yet.',
                processing: 'We are verifying the payment. You can check again without paying twice.',
                fulfilled: 'Payment confirmed.',
                failed: 'The payment did not go through. Check the status before paying again.',
                cancelled: 'The payment was cancelled.',
                refunded: 'This payment was refunded.',
                disputed: 'This payment is under review.'
            },
            statusDefault: 'Checking the payment status.',
            quoteLoading: 'Fetching price and payment methods…',
            noOnline: 'Online payment is unavailable right now. ',
            contactUs: 'Contact PizzaGo',
            notReadyNote: 'Online charges become available once the account and its webhooks complete the setup and verification tests.',
            payWith: 'Pay with ',
            defaultReason: 'This method is not configured for this currency yet.',
            preparing: 'Preparing the payment…',
            noAttempt: 'Could not create the payment attempt',
            startFailed: 'Could not start the payment',
            noPrice: 'There is no published price for this currency',
            quoteFailed: 'Could not fetch the price',
            retry: 'Retry',
            checkAgain: 'Check again',
            recoverNote: 'Checking your payment…',
            recoverFailed: 'We could not verify the payment. Keep this page open and check again. ',
            subSource: 'Code license · one-time payment with an available method.',
            subPlan: 'Your store subscription · choose the billing cycle and currency.',
            unavailable: 'Unavailable'
        },
        pt: {
            messages: {
                service_not_configured: 'Os pagamentos online ainda não estão configurados. Você pode falar com vendas.',
                service_unavailable: 'O serviço não está disponível neste momento. Tente novamente.',
                provider_unavailable: 'Este provedor ainda não está pronto para cobrar. Verifique a configuração.',
                merchant_not_ready: 'A conta de comércio precisa concluir a verificação.',
                price_not_configured: 'Ainda não há preço publicado para esta moeda.',
                currency_price_not_configured: 'Ainda não há preço publicado para esta moeda.',
                currency_not_supported: 'O provedor não aceita esta moeda.',
                quote_expired: 'O preço expirou. Atualize os meios de pagamento antes de continuar.',
                email_verification_required: 'Verifique seu e-mail e atualize a sessão para continuar.',
                integration_encryption_unconfigured: 'O administrador precisa concluir a configuração segura dos pagamentos.',
                mercadopago_application_not_configured: 'O administrador precisa configurar o aplicativo do Mercado Pago.',
                upstream_timeout: 'A confirmação está demorando. Consulte o status antes de pagar novamente.',
                'Connect this provider in Settings.': 'A conta do provedor ainda não está conectada.',
                'Server encryption key is required.': 'O administrador precisa concluir a configuração segura dos pagamentos.',
                'Sandbox verification is required before live activation.': 'Faltam os testes de pagamento e webhooks antes de ativar cobranças reais.',
                'Sandbox checkout is restricted to an explicitly enabled test environment.': 'Esta conta de teste só pode ser usada em um ambiente de testes habilitado.',
                'Verified merchant identity and webhook are required.': 'Conclua o ID de comércio verificado e o webhook desta conta.',
                'Verified Stripe account and webhook are required.': 'Conclua a conta Stripe verificada e o webhook.',
                'Verified seller and webhook are required.': 'Conclua a conta de vendedor verificada e o webhook.',
                'A verified Mexico seller and an MXN price are required.': 'O Mercado Pago exige uma conta verificada do México e um preço em MXN.',
                'Reconnect this provider in Settings; its credentials are unavailable.': 'Reconecte este provedor: as credenciais não estão disponíveis.'
            },
            genericFallback: 'Não foi possível concluir a operação. Verifique a configuração ou fale com o suporte.',
            plainFallback: 'Não foi possível concluir a operação',
            badRedirect: 'O provedor retornou um link inválido',
            status: {
                awaiting_payment: 'O pagamento ainda não está confirmado.',
                processing: 'Estamos verificando o pagamento. Você pode consultar novamente sem pagar duas vezes.',
                fulfilled: 'Pagamento confirmado.',
                failed: 'O pagamento não foi concluído. Verifique o status antes de pagar novamente.',
                cancelled: 'O pagamento foi cancelado.',
                refunded: 'Este pagamento foi reembolsado.',
                disputed: 'Este pagamento está em análise.'
            },
            statusDefault: 'Consultando o status do pagamento.',
            quoteLoading: 'Consultando preço e meios de pagamento…',
            noOnline: 'Pagamento online indisponível no momento. ',
            contactUs: 'Fale com a PizzaGo',
            notReadyNote: 'As cobranças online estarão disponíveis quando a conta e seus webhooks concluírem a configuração e os testes de verificação.',
            payWith: 'Pagar com ',
            defaultReason: 'Este meio ainda não está configurado para esta moeda.',
            preparing: 'Preparando o pagamento…',
            noAttempt: 'Não foi possível criar a tentativa de pagamento',
            startFailed: 'Não foi possível iniciar o pagamento',
            noPrice: 'Não há preço publicado para esta moeda',
            quoteFailed: 'Não foi possível consultar o preço',
            retry: 'Tentar novamente',
            checkAgain: 'Consultar novamente',
            recoverNote: 'Consultando seu pagamento…',
            recoverFailed: 'Não foi possível verificar o pagamento. Mantenha esta página aberta e consulte novamente. ',
            subSource: 'Licença de código · pagamento único com um meio disponível.',
            subPlan: 'Assinatura da sua loja · escolha o período e a moeda.',
            unavailable: 'Indisponível'
        }
    }[LANG];

    function paymentMessage(value) {
        return Object.prototype.hasOwnProperty.call(M.messages, value) ? M.messages[value]
            : (/^[a-z]+(?:_[a-z0-9]+)+$/.test(String(value)) ? M.genericFallback : String(value || M.plainFallback));
    }

    function verifiedPaymentUrl(value) {
        const url = new URL(String(value), location.origin);
        const allowed = ['paypal.com', 'stripe.com', 'mercadopago.com', 'mercadopago.com.mx', 'mercadopago.com.br', 'mercadopago.com.ar', 'mercadopago.cl', 'mercadopago.com.co', 'mercadopago.com.pe', 'mercadopago.com.uy'];
        if (url.origin === location.origin && url.pathname.startsWith('/api/')) return url.href;
        if (url.protocol !== 'https:' || !allowed.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) throw new Error(M.badRedirect);
        return url.href;
    }
    function storePlatformAttempt(value) { try { sessionStorage.setItem('pizzago_platform_attempt', JSON.stringify(value)); } catch (_) {} }
    function readPlatformAttempt() { try { return JSON.parse(sessionStorage.getItem('pizzago_platform_attempt') || 'null'); } catch (_) { return null; } }
    function platformStatusText(status) { return M.status[status] || M.statusDefault; }

    async function recoverPlatformPayment(api, onFulfilled, note) {
        const params = new URLSearchParams(location.search), saved = readPlatformAttempt();
        const attemptId = params.get('attemptId') || saved?.attemptId;
        if (!attemptId || !/^[A-Za-z0-9_-]{8,180}$/.test(attemptId)) return;
        // El regreso del proveedor abre el panel para mostrar el estado real del pago.
        openPlatformCheckout(saved?.product === 'source' ? 'source' : 'plan');
        if (note) note.textContent = M.recoverNote;
        try {
            let data = await api('/api/checkout?attemptId=' + encodeURIComponent(attemptId));
            if (params.get('payment') === 'success' && data.status === 'awaiting_payment' && (data.paypalOrderId || saved?.provider === 'paypal' || params.has('PayerID'))) {
                data = await api('/api/checkout', { action: 'capture', attemptId });
            }
            if (note) note.textContent = platformStatusText(data.status);
            if (data.status === 'fulfilled') { onFulfilled(data); }
            else if (note && ['awaiting_payment', 'processing'].includes(data.status)) {
                const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'btn btn-secondary btn-sm'; retry.textContent = M.checkAgain;
                retry.addEventListener('click', () => recoverPlatformPayment(api, onFulfilled, note)); note.append(document.createTextNode(' '), retry);
            }
        } catch (error) { if (note) note.textContent = M.recoverFailed + error.message; }
    }

    async function mountPlatformCheckout({ box, product, planKey, currency, api, onFulfilled, valid = () => true }) {
        if (!box) return; box.textContent = M.quoteLoading;
        try {
            const result = await api('/api/checkout', { action: 'quote', product, ...(planKey ? { planKey } : {}), currency });
            if (!valid()) return;
            const quote = result.quote || result;
            if (!quote.id || !Number.isSafeInteger(quote.totalMinor) || quote.totalMinor <= 0 || !['USD', 'MXN'].includes(quote.currency)) throw new Error(M.noPrice);
            box.replaceChildren();
            const total = document.createElement('p'); total.className = 'checkout-quote'; total.textContent = 'Total: ' + window.PizzaGoCore.formatMoney(quote.totalMinor, quote.currency); box.append(total);
            const note = document.createElement('p'); note.setAttribute('role', 'status'); note.className = 'muted';
            const providerBox = document.createElement('div'); providerBox.className = 'provider-buttons'; box.append(providerBox, note);
            const providers = Array.isArray(result.providers) ? result.providers : [];
            if (!providers.length) {
                note.replaceChildren(M.noOnline);
                const contact = document.createElement('a'); contact.href = 'mailto:agent@pizzago.online'; contact.textContent = M.contactUs;
                note.append(contact);
                return;
            }
            if (!providers.some(provider => provider.ready)) note.textContent = M.notReadyNote;
            for (const provider of providers) {
                if (!['paypal', 'stripe', 'mercadopago'].includes(provider.id)) continue;
                const wrap = document.createElement('div');
                const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-primary'; button.textContent = M.payWith + String(provider.label || provider.id); button.disabled = !provider.ready;
                wrap.append(button);
                if (!provider.ready) { const reason = document.createElement('p'); reason.className = 'muted'; reason.textContent = paymentMessage(provider.reason || M.defaultReason); wrap.append(reason); }
                providerBox.append(wrap);
                let idempotencyKey; try { const key = 'pg_checkout_' + quote.id + '_' + provider.id; idempotencyKey = sessionStorage.getItem(key) || crypto.randomUUID(); sessionStorage.setItem(key, idempotencyKey); } catch (_) { idempotencyKey = crypto.randomUUID(); }
                button.addEventListener('click', async () => {
                    if (button.disabled || !valid()) return;
                    providerBox.querySelectorAll('button').forEach(b => b.disabled = true); note.textContent = M.preparing;
                    try {
                        const started = await api('/api/checkout', { action: 'start', quoteId: quote.id, provider: provider.id, idempotencyKey });
                        if (!started.attemptId) throw new Error(M.noAttempt);
                        storePlatformAttempt({ attemptId: started.attemptId, product, provider: provider.id });
                        if (started.status === 'fulfilled') { onFulfilled(started); note.textContent = platformStatusText(started.status); return; }
                        if (started.redirectUrl) { location.assign(verifiedPaymentUrl(started.redirectUrl)); return; }
                        note.textContent = platformStatusText(started.status); await recoverPlatformPayment(api, onFulfilled, note);
                    } catch (error) { note.textContent = error.message || M.startFailed; providerBox.querySelectorAll('button').forEach(b => { const p = providers.find(x => b.textContent === M.payWith + String(x.label || x.id)); b.disabled = !p?.ready; }); }
                });
            }
        } catch (error) {
            if (valid()) {
                box.replaceChildren();
                const message = document.createElement('p'); message.setAttribute('role', 'status'); message.textContent = error.message || M.quoteFailed; box.append(message);
                const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'btn btn-secondary'; retry.textContent = M.retry;
                retry.addEventListener('click', () => mountPlatformCheckout({ box, product, planKey, currency, api, onFulfilled, valid })); box.append(retry);
            }
        }
    }

    async function publicCheckoutApi(path, data) {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 25000);
        try {
            const res = await fetch(path, { method: data ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}), signal: controller.signal });
            const result = await res.json();
            if (!res.ok) throw new Error(paymentMessage(result.message || result.error || M.plainFallback));
            return result;
        } finally { clearTimeout(timer); }
    }

    function showPlatformPurchase(data) {
        if (data.licenseCode || data.code) { document.getElementById('saas-code-result').hidden = false; document.getElementById('saas-code-val').textContent = data.licenseCode || data.code; document.getElementById('saas-code-copy').onclick = () => navigator.clipboard?.writeText(data.licenseCode || data.code); }
        if (data.downloadUrl) { const url = new URL(data.downloadUrl, location.origin); if (url.origin === location.origin && url.pathname === '/api/download-code') { document.getElementById('code-result').hidden = false; document.getElementById('code-download-btn').href = url.href; } }
    }

    let checkoutVersion = 0, checkoutRefresh = Promise.resolve();
    function platformProduct() { return dialog.dataset.product === 'source' ? 'source' : 'plan'; }
    function refreshPublicCheckouts() {
        const version = ++checkoutVersion;
        const currency = document.getElementById('platform-currency').value;
        const product = platformProduct();
        const planKey = document.querySelector('input[name="saasPlan"]:checked')?.value;
        checkoutRefresh = checkoutRefresh.catch(() => {}).then(async () => {
            if (version !== checkoutVersion) return;
            if (product === 'plan') {
                await mountPlatformCheckout({ box: document.getElementById('saas-paypal-container'), product: 'plan', planKey, currency, api: publicCheckoutApi, onFulfilled: showPlatformPurchase, valid: () => version === checkoutVersion });
            } else {
                await mountPlatformCheckout({ box: document.getElementById('code-paypal-container'), product: 'source', currency, api: publicCheckoutApi, onFulfilled: showPlatformPurchase, valid: () => version === checkoutVersion });
            }
        });
        return checkoutRefresh;
    }
    // Un único panel de pago: la tarjeta de origen decide producto y plan precargado.
    function openPlatformCheckout(product, planKey) {
        dialog.dataset.product = product;
        document.getElementById('pc-plan-pick').hidden = product !== 'plan';
        document.getElementById('saas-paypal-container').hidden = product !== 'plan';
        document.getElementById('code-paypal-container').hidden = product !== 'source';
        document.getElementById('platform-checkout-sub').textContent = product === 'source' ? M.subSource : M.subPlan;
        if (planKey) { const radio = document.querySelector('input[name="saasPlan"][value="' + planKey + '"]'); if (radio) radio.checked = true; }
        if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.hidden = false;
        refreshPublicCheckouts();
    }

    document.querySelectorAll('[data-open-checkout]').forEach(b => b.addEventListener('click', () => openPlatformCheckout(b.dataset.openCheckout, b.dataset.plan)));
    document.getElementById('platform-checkout-close').addEventListener('click', () => { if (dialog.close) dialog.close(); else dialog.hidden = true; });
    document.querySelectorAll('input[name="saasPlan"]').forEach(el => el.addEventListener('change', () => { if (dialog.open || !dialog.hidden) refreshPublicCheckouts(); }));
    document.getElementById('platform-currency').addEventListener('change', () => { if (dialog.open || !dialog.hidden) refreshPublicCheckouts(); });
    recoverPlatformPayment(publicCheckoutApi, showPlatformPurchase, document.getElementById('platform-payment-status'));
})();
