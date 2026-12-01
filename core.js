/* Shared, dependency-free contracts for browser and Node. */
(function (root) {
  'use strict';
  const DAY = 86400000;
  const moneyFormats = new Map();
  function toMillis(value) {
    if (value == null) return NaN;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value === 'object' && Number.isFinite(value.seconds ?? value._seconds))
      return (value.seconds ?? value._seconds) * 1000 + (value.nanoseconds ?? value._nanoseconds ?? 0) / 1e6;
    return typeof value === 'string' ? Date.parse(value) : NaN;
  }
  function isStoreEnabled(store, now = Date.now()) {
    if (!store || store.status === 'suspended') return false;
    if (toMillis(store.activeUntil) > now) return true;
    const created = toMillis(store.createdAt);
    const bonus = Number(store.trialBonusDays || 0);
    return Number.isFinite(created) && Number.isFinite(bonus) && bonus >= 0 && now < created + (30 + bonus) * DAY;
  }
  function moneyMinor(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 10000000) throw new Error('invalid_amount');
    const minor = Math.round((n + Number.EPSILON) * 100);
    if (Math.abs(n * 100 - minor) > 0.00001) throw new Error('invalid_amount_precision');
    return minor;
  }
  function formatMoney(minor, currency = 'MXN', locale = 'es-MX') {
    const key = locale + ':' + currency;
    if (!moneyFormats.has(key)) {
      if (moneyFormats.size >= 32) moneyFormats.delete(moneyFormats.keys().next().value);
      moneyFormats.set(key, new Intl.NumberFormat(locale, { style: 'currency', currency }));
    }
    return moneyFormats.get(key).format(Number(minor || 0) / 100);
  }
  /* Contrato compartido de cupones (admin valida antes de escribir; el
     servidor revalida en lib/commerce.js): { type:'coupon', code ≤40,
     kind:'percent' (1–90) | 'fixed' (0–10M), minSubtotal ≥0, label ≤80,
     active?, expiresAt? (ISO), maxUses? ≥1, oncePerUser? }. Devuelve un
     código de problema o null. Los límites son la única fuente de verdad
     para cliente y servidor. */
  const COUPON_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
  function couponProblem(entry) {
    if (!entry || typeof entry !== 'object' || entry.type !== 'coupon') return 'invalid_coupon';
    if (typeof entry.code !== 'string' || !COUPON_CODE_RE.test(entry.code.trim().toUpperCase())) return 'invalid_coupon';
    if (entry.kind === 'percent') { const pct = Number(entry.value); if (!Number.isFinite(pct) || pct < 1 || pct > 90) return 'invalid_coupon'; }
    else if (entry.kind === 'fixed') { const v = Number(entry.value); if (!Number.isFinite(v) || v < 0 || v > 10000000) return 'invalid_coupon'; }
    else return 'invalid_coupon';
    const min = Number(entry.minSubtotal || 0);
    if (!Number.isFinite(min) || min < 0 || min > 10000000) return 'invalid_coupon';
    if (entry.label != null && String(entry.label).length > 80) return 'invalid_coupon';
    if (entry.expiresAt != null && entry.expiresAt !== '' && !Number.isFinite(toMillis(entry.expiresAt))) return 'invalid_coupon';
    if (entry.maxUses != null && (!Number.isSafeInteger(entry.maxUses) || entry.maxUses < 1)) return 'invalid_coupon';
    if (entry.uses != null && !Number.isSafeInteger(entry.uses)) return 'invalid_coupon';
    return null;
  }
  /* El Copiloto reescribe las tarjetas promocionales de store.promos; esta
     partición conserva intactas las entradas type:'coupon' que conviven en
     la misma lista. */
  function splitCoupons(promos) {
    const list = Array.isArray(promos) ? promos : [];
    return {
      cards: list.filter(e => e && typeof e === 'object' && e.type !== 'coupon'),
      coupons: list.filter(e => e && typeof e === 'object' && e.type === 'coupon')
    };
  }
  /* ---------- Política compartida de transiciones de pedido ----------
     Única fuente de verdad para el panel, la API y las reglas: el estado de
     preparación es independiente del pago, así que una transición nunca
     implica marcar cobrado. Estados históricos desconocidos siguen
     permitiendo salir hacia un estado conocido (datos legados). */
  const FULFILLMENT_STATUSES = ['pending_payment', 'pending_review', 'preparing', 'ready', 'completed', 'cancelled'];
  const ORDER_TRANSITIONS = Object.freeze({
    pending_payment: ['pending_review', 'preparing', 'ready', 'completed', 'cancelled'],
    pending_review: ['preparing', 'ready', 'completed', 'cancelled'],
    preparing: ['ready', 'completed', 'cancelled'],
    ready: ['completed', 'cancelled'],
    completed: ['cancelled'],
    cancelled: []
  });
  function orderTransitionProblem(from, to) {
    if (!FULFILLMENT_STATUSES.includes(to)) return 'invalid_status';
    if (!Object.prototype.hasOwnProperty.call(ORDER_TRANSITIONS, String(from || ''))) return null;
    return ORDER_TRANSITIONS[from].includes(to) ? null : 'invalid_transition';
  }
  function allowedOrderTransitions(from) {
    return Object.prototype.hasOwnProperty.call(ORDER_TRANSITIONS, String(from || '')) ? ORDER_TRANSITIONS[from].slice() : FULFILLMENT_STATUSES.slice();
  }
  /* ---------- Zona horaria del negocio ----------
     Los días de negocio (hoy, informes, etiquetas de fecha) se calculan en
         la zona horaria validada de la tienda, no en la del navegador. */
  const DEFAULT_STORE_TIMEZONE = 'America/Mexico_City';
  function validTimezone(tz) {
    if (typeof tz !== 'string' || !tz.length || tz.length > 64) return '';
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return ''; }
  }
  function storeTimezone(store) { return validTimezone(store?.timezone) || DEFAULT_STORE_TIMEZONE; }
  function tzOffsetMs(tz, date) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(date).map(p => [p.type, p.value]));
    const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) === 24 ? 0 : Number(parts.hour), Number(parts.minute), Number(parts.second));
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
  }
  /* Milisegundos UTC del inicio (medianoche local) del día de `date` en `tz`. */
  function tzDayStart(tz, date = new Date()) {
    const zone = validTimezone(tz) || DEFAULT_STORE_TIMEZONE;
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(p => [p.type, p.value]));
    const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
    let guess = Date.UTC(y, m - 1, d);
    for (let i = 0; i < 2; i++) guess = Date.UTC(y, m - 1, d) - tzOffsetMs(zone, new Date(guess));
    return guess;
  }
  function tzNextDayStart(tz, from) {
    let next = tzDayStart(tz, new Date(from + DAY));
    if (next <= from) next = tzDayStart(tz, new Date(from + 2 * DAY));
    return next <= from ? from + DAY : next;
  }
  /* Clave de día de negocio (YYYY-MM-DD en la zona de la tienda) para agrupar. */
  function businessDayKey(tz, date) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: validTimezone(tz) || DEFAULT_STORE_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date ? new Date(date) : new Date()).map(p => [p.type, p.value]));
    return parts.year + '-' + parts.month + '-' + parts.day;
  }
  function tzDateFromInput(tz, value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return NaN;
    const [y, m, d] = value.split('-').map(Number);
    const zone = validTimezone(tz) || DEFAULT_STORE_TIMEZONE;
    let guess = Date.UTC(y, m - 1, d);
    for (let i = 0; i < 2; i++) guess = Date.UTC(y, m - 1, d) - tzOffsetMs(zone, new Date(guess));
    return guess;
  }
  /* ---------- Importes de formulario ----------
     Conversión compartida y estricta para entradas de dinero: nunca convierte
         silenciosamente texto inválido en cero ni acepta no finitos. */
  function parseMoneyInput(value, max = 10000000) {
    if (value === '' || value == null) return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max) return null;
    try { return moneyMinor(n); } catch { return null; }
  }
  /* Carga diferida del SDK compat de Firebase: las páginas dejan de
     descargar ~1 MB de scripts en <head> y los piden solo cuando la app
     va a inicializar Firebase (el shell ya pintó). Si un entorno ya
     provee un `firebase` global (tests/fixture), no toca la red. */
  function loadFirebaseCompat(version) {
    return new Promise((resolve, reject) => {
      if (typeof firebase !== 'undefined') return resolve();
      if (typeof document === 'undefined' || !document.head) return reject(new Error('no-document'));
      const base = 'https://www.gstatic.com/firebasejs/' + (version || '9.22.0') + '/';
      const files = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js'];
      const next = i => {
        if (i >= files.length) return typeof firebase !== 'undefined' ? resolve() : reject(new Error('firebase-sdk-unavailable'));
        const s = document.createElement('script');
        s.src = base + files[i];
        s.onload = () => next(i + 1);
        s.onerror = () => reject(new Error('firebase-sdk-load-failed:' + files[i]));
        document.head.appendChild(s);
      };
      next(0);
    });
  }
  root.PizzaGoCore = Object.freeze({ toMillis, isStoreEnabled, moneyMinor, formatMoney, couponProblem, splitCoupons, loadFirebaseCompat, DAY,
    FULFILLMENT_STATUSES, ORDER_TRANSITIONS, orderTransitionProblem, allowedOrderTransitions,
    DEFAULT_STORE_TIMEZONE, validTimezone, storeTimezone, tzDayStart, tzNextDayStart, businessDayKey, tzDateFromInput, parseMoneyInput });
})(globalThis);
