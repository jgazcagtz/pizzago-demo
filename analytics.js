(function () {
  'use strict';
  const KEY = 'pizzago.analyticsConsent';
  /* Medición de activación (panel de dueños), sobre el mismo consentimiento:
     eventos mínimos, sin datos personales. Documentación del contrato:
       activation_step_done {step}  — un paso de la lista de activación se
                                      confirma con datos guardados (business|
                                      product|branch|payment|preview). Una vez
                                      por sesión y paso; los snapshots nunca
                                      duplican.
       activation_completed         — todos los pasos confirmados.
       preview_intent               — el dueño abrió la vista previa de su
                                      tienda. Es una intención, no un pedido.
       share_intent                 — el dueño copió/compartió su enlace.
       first_paid_order_verified    — se observó un pedido cobrado en datos
                                      reales de pedidos (no se simula nunca).
       activation_blocked {reason}  — categoría de fallo (branches_unavailable|
                                      orders_listener|menu_check_failed), sin
                                      contenido del error ni identificadores.
     Nunca viajan: email, teléfono, IDs de tienda, tokens, identificadores de
     pago, credenciales, contenido de conversaciones ni datos de formularios.
     No se emite nada antes del consentimiento ni sin consentimiento otorgado. */
  const catalog = {
    es: ['Privacidad', '¿Permites medición de visitas con Google Analytics?', 'Permitir', 'Rechazar', 'Aviso de privacidad', 'Guardar elección', 'Privacidad y medición'],
    en: ['Privacy', 'Allow page-visit measurement with Google Analytics?', 'Allow', 'Decline', 'Privacy notice', 'Save choice', 'Privacy & measurement'],
    pt: ['Privacidade', 'Permitir a medição de visitas com Google Analytics?', 'Permitir', 'Recusar', 'Aviso de privacidade', 'Salvar escolha', 'Privacidade e medição']
  };
  const words = catalog[document.documentElement.lang] || catalog.es;
  let consent, measurementId, started = false;
  try { consent = localStorage.getItem(KEY); } catch { consent = null; }
  function start() {
    if (started || consent !== 'granted' || !/^G-[A-Z0-9]+$/.test(measurementId || '')) return;
    started = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.gtag('js', new Date());
    // Payment recovery secrets, store identifiers and form content never enter page metadata.
    window.gtag('config', measurementId, { page_location: location.origin + location.pathname, page_referrer: '', allow_google_signals: false, allow_ad_personalization_signals: false, send_page_view: false });
    window.gtag('event', 'page_view', { page_location: location.origin + location.pathname, page_referrer: '' });
    const script = document.createElement('script'); script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(measurementId);
    document.head.appendChild(script);
  }
  const panel = document.createElement('section'); panel.setAttribute('aria-label', words[0]); panel.hidden = true;
  panel.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;max-width:510px;z-index:12000;background:#fff;color:#242424;border:1px solid #ccc;border-radius:12px;padding:16px;box-shadow:0 4px 25px #0003;font:14px/1.5 system-ui';
  const text = document.createElement('p'); text.textContent = words[1]; panel.append(text);
  function choice(value) { consent = value; try { localStorage.setItem(KEY, value); } catch {} panel.hidden = true;
    if (window.gtag) window.gtag('consent', 'update', { analytics_storage: value === 'granted' ? 'granted' : 'denied' });
    if (measurementId) window['ga-disable-' + measurementId] = value !== 'granted';
    start();
  }
  const buttons = [];
  for (const [label, value] of [[words[2], 'granted'], [words[3], 'denied']]) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.style.cssText = 'padding:10px 16px;margin:4px;border:1px solid #8c3410;border-radius:8px;color:#752b0c;background:#fff;cursor:pointer';
    button.addEventListener('click', () => choice(value)); panel.append(button);
    buttons.push(button);
  }
  const policy = document.createElement('a'); policy.href = '/privacy'; policy.textContent = words[4]; policy.style.cssText = 'margin:8px;color:#752b0c'; panel.append(policy);
  // La píldora reabre este panel: rótulo distinto del enlace "Privacidad" del pie.
  const settings = document.createElement('button'); settings.type = 'button'; settings.textContent = words[6]; settings.setAttribute('aria-label', words[4]);
  settings.style.cssText = 'display:block;margin:12px auto;padding:8px 12px;color:inherit;background:transparent;border:1px solid currentColor;border-radius:8px;font:12px system-ui;cursor:pointer';
  settings.addEventListener('click', () => { panel.hidden = !panel.hidden; if (!panel.hidden) panel.querySelector('button').focus(); });
  document.body.append(panel, settings);
  function refreshCopy() {
    const current = catalog[document.documentElement.lang] || catalog.es;
    panel.setAttribute('aria-label', current[0]); text.textContent = current[1];
    buttons.forEach((button, index) => { button.textContent = current[index + 2]; });
    policy.textContent = current[4]; settings.textContent = current[6]; settings.setAttribute('aria-label', current[4]);
  }
  // Refresh only our own labels; keep consent, focus and event handlers intact.
  window.addEventListener('pizzago:admin-language-change', refreshCopy);
  document.addEventListener('pizzago:language', refreshCopy);
  document.addEventListener('DOMContentLoaded', refreshCopy, { once: true });
  fetch('/api/config').then(r => r.ok ? r.json() : {}).then(config => {
    measurementId = config.analyticsMeasurementId;
    if (!measurementId) return;
    if (!consent) panel.hidden = false;
    start();
  }).catch(() => { /* Analytics never blocks the application. */ });

  /* API de eventos de activación para admin.js. Solo eventos permitidos por
     el catálogo anterior, con consentimiento otorgado, medición iniciada y
     sin duplicados por nombre+paso dentro de la sesión. */
  const ALLOWED_EVENTS = new Set(['activation_step_done', 'activation_completed', 'preview_intent', 'share_intent', 'first_paid_order_verified', 'activation_blocked']);
  const ALLOWED_STEPS = new Set(['business', 'product', 'branch', 'payment', 'preview']);
  const ALLOWED_REASONS = new Set(['branches_unavailable', 'orders_listener', 'menu_check_failed']);
  const emitted = new Set();
  function activationEvent(name, params = {}) {
    if (!ALLOWED_EVENTS.has(name)) return false;
    if (name === 'activation_step_done' && !ALLOWED_STEPS.has(params.step)) return false;
    if (name === 'activation_blocked' && !ALLOWED_REASONS.has(params.reason)) return false;
    if (started !== true || consent !== 'granted' || typeof window.gtag !== 'function') return false;
    const dedupeKey = name + ':' + String(params.step || params.reason || '');
    if (emitted.has(dedupeKey)) return false;
    emitted.add(dedupeKey);
    // Solo claves permitidas llegan a la plataforma: jamás contenido libre.
    const payload = {};
    if (params.step) payload.step = params.step;
    if (params.reason) payload.reason = params.reason;
    window.gtag('event', name, payload);
    return true;
  }
  window.PizzaGoAnalytics = Object.freeze({ event: activationEvent });
})();
