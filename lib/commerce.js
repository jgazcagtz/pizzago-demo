import '../core.js';
import { AppError } from './errors.js';
import { fsRead, fsAllDocs } from './firestore.js';
import { couponStatePath, liveUsage, legacyUsageFromEntry } from './coupons.js';
const { moneyMinor, isStoreEnabled, toMillis, couponProblem } = globalThis.PizzaGoCore;
const invalid = code => { throw new AppError(code); };
const minor = value => { try { return moneyMinor(Number(value)); } catch { invalid('invalid_catalog_price'); } };
const pick = (list, value, key) => {
  const matches = list.filter((v, i) => String(v.id ?? `${key}-${i}`) === String(value) || v.name === value || v.label === value);
  if (matches.length !== 1) invalid('reselect_product_options');
  return matches[0];
};
export function quoteItems(requested, catalog) {
  if (!Array.isArray(requested) || !requested.length || requested.length > 50) invalid('invalid_cart');
  return requested.map(line => {
    if (!line || typeof line !== 'object') invalid('invalid_cart');
    const product = catalog.find(p => String(p.id) === String(line.productId));
    if (!product || product.available === false || product.published === false) invalid('product_unavailable');
    const quantity = line.quantity ?? line.qty;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) invalid('invalid_quantity');
    const sizes = Array.isArray(product.sizes) ? product.sizes : [];
    let size = '', unitPriceMinor;
    if (sizes.length) { const selected = pick(sizes, line.sizeId ?? line.size, 'size'); size = selected.name; unitPriceMinor = minor(selected.price); }
    else { if (line.sizeId || line.size) invalid('reselect_product_options'); unitPriceMinor = minor(product.price); }
    if (line.options !== undefined && !Array.isArray(line.options)) invalid('invalid_options');
    const requestedOptions = line.options || [];
    if (requestedOptions.length > 80) invalid('invalid_options');
    const groups = Array.isArray(product.groups) ? product.groups : [];
    const options = [], selectedKeys = new Set();
    for (const selection of requestedOptions) {
      if (!selection || typeof selection !== 'object') invalid('invalid_options');
      const group = pick(groups, selection.groupId ?? selection.group, 'group');
      const groupIndex = groups.indexOf(group), groupId = String(group.id ?? `group-${groupIndex}`);
      const choices = Array.isArray(group.choices) ? group.choices : [];
      const choice = pick(choices, selection.choiceId ?? selection.label, 'choice');
      const choiceId = String(choice.id ?? `choice-${choices.indexOf(choice)}`), key = groupId + ':' + choiceId;
      if (selectedKeys.has(key)) invalid('duplicate_option');
      selectedKeys.add(key);
      if (group.type === 'radio' && options.some(o => o.groupId === groupId)) invalid('invalid_options');
      const priceMinor = minor(group.perUnit && group.type === 'check' ? group.perUnit : choice.price || 0);
      options.push({ groupId, choiceId, label: String(choice.label || choice.name), priceMinor }); unitPriceMinor += priceMinor;
    }
    groups.forEach((g, index) => { if (g.required && !options.some(o => o.groupId === String(g.id ?? `group-${index}`))) invalid('required_option_missing'); });
    const notes = line.notes ?? '';
    if (typeof notes !== 'string' || notes.length > 500) invalid('invalid_notes');
    const lineTotalMinor = unitPriceMinor * quantity;
    if (!Number.isSafeInteger(lineTotalMinor) || lineTotalMinor > 100000000) invalid('invalid_total');
    return { productId: String(product.id), name: String(product.name || ''), nameEn: String(product.nameEn || product.name || ''), namePt: String(product.namePt || product.name || ''), size, options, quantity, unitPriceMinor, lineTotalMinor, notes };
  });
}
export async function platformPrices() {
  const config = await fsRead(['platformPrivate', 'prices']);
  const result = { mensual: { USD: 4900 }, anual: { USD: 49000 }, source: { USD: 69900 } };
  for (const key of Object.keys(result)) { const amount = config?.prices?.[key]?.MXN; if (Number.isSafeInteger(amount) && amount > 0) result[key].MXN = amount; }
  return result;
}

/* Cupones: entradas { type:'coupon', code, kind:'percent'|'fixed', value,
   minSubtotal?, label?, active?, expiresAt? (ISO), maxUses?, oncePerUser? }
   dentro de store.promos (lista pública con las DEFINICIONES solamente).
   El servidor recalcula el descuento; el cliente solo envía el código.

   Los contadores de uso autoritativos viven en documentos privados
   couponState/{tenant:CODE} (lib/coupons.js). Cuando context.usage trae
   ese estado, los topes maxUses/oncePerUser se aplican con él; el fallback
   a los campos legados públicos uses/redeemedBy solo cubre datos aún no
   migrados. La reserva atómica del canje ocurre en el inicio del checkout
   (lib/payments.js): esta validación es la comprobación temprana de UX.
   context.userId habilita el tope oncePerUser; context.now permite pruebas. */
export function couponDiscount(promos, requestedCode, subtotalMinor, context = {}) {
  const code = String(requestedCode || '').trim();
  if (!code) return null;
  if (code.length > 40) invalid('invalid_coupon');
  const list = Array.isArray(promos) ? promos : [];
  const coupon = list.find(entry => entry && typeof entry === 'object' && entry.type === 'coupon' &&
    entry.active !== false && String(entry.code || '').trim().toLowerCase() === code.toLowerCase());
  if (!coupon) invalid('invalid_coupon');
  if (couponProblem(coupon)) invalid('invalid_coupon');
  const now = Number.isFinite(context.now) ? context.now : Date.now();
  if (coupon.expiresAt != null && coupon.expiresAt !== '' && now > toMillis(coupon.expiresAt)) invalid('expired_coupon');
  const usage = context.usage || null;
  if (usage) {
    if (coupon.maxUses != null && usage.uses + usage.reserved >= coupon.maxUses) invalid('coupon_exhausted');
    if (coupon.oncePerUser === true && context.userId &&
      (((usage.claims || {})[context.userId] || 0) + (((usage.redeemedBy || {})[context.userId]) || 0)) >= 1) invalid('coupon_already_used');
  } else {
    if (coupon.maxUses != null && (Number.isSafeInteger(coupon.uses) ? coupon.uses : 0) >= coupon.maxUses) invalid('coupon_exhausted');
    if (coupon.oncePerUser === true && context.userId && ((coupon.redeemedBy || {})[context.userId] || 0) >= 1) invalid('coupon_already_used');
  }
  if (subtotalMinor < minor(coupon.minSubtotal || 0)) invalid('coupon_min_not_met');
  let discountMinor;
  if (coupon.kind === 'percent') {
    const pct = Number(coupon.value);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 90) invalid('invalid_coupon');
    discountMinor = Math.floor(subtotalMinor * pct / 100);
  } else if (coupon.kind === 'fixed') {
    discountMinor = minor(coupon.value);
  } else invalid('invalid_coupon');
  if (discountMinor > subtotalMinor) discountMinor = subtotalMinor;
  return { code: String(coupon.code).trim().toUpperCase(), label: String(coupon.label || coupon.code).slice(0, 80), discountMinor };
}

/* Definición pública de un cupón por código (para reservar/contabilizar). */
export function couponDefinition(promos, requestedCode) {
  const code = String(requestedCode || '').trim().toLowerCase();
  const list = Array.isArray(promos) ? promos : [];
  return list.find(entry => entry && typeof entry === 'object' && entry.type === 'coupon' &&
    entry.active !== false && String(entry.code || '').trim().toLowerCase() === code) || null;
}
/* Entrada de cupón para un tenant, incluyendo los cupones demo en código. */
export function findCouponEntry(tenantId, store, requestedCode) {
  const demo = tenantId === 'demo';
  const promos = demo ? [...(Array.isArray(store?.promos) ? store.promos : []), ...DEMO_COUPONS] : store?.promos;
  return couponDefinition(promos, requestedCode);
}

/* Delivery por sucursal: campos { deliveryEnabled, deliveryFee,
   deliveryMinOrder } del documento de sucursal (mayores unidades de la
   moneda de la tienda). */
export function deliveryTerms(branch, mode, address) {
  if (mode !== 'delivery') return null;
  if (!branch || branch.deliveryEnabled !== true) invalid('delivery_unavailable');
  const clean = String(address || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 10 || clean.length > 300) invalid('delivery_address_required');
  return { mode: 'delivery', address: clean, feeMinor: branch.deliveryFee === undefined ? 0 : minor(branch.deliveryFee), minOrderMinor: minor(branch.deliveryMinOrder || 0) };
}

/* Cupón de la demo: vive en código porque la tienda de muestra no siempre
   tiene el documento de ajustes sincronizado con cupones. */
const DEMO_COUPONS = [{ type: 'coupon', code: 'PIZZA10', kind: 'percent', value: 10, minSubtotal: 0, label: '10% demo' }];

export async function buildQuote(body) {
  if (body.product === 'plan' || body.product === 'source') {
    const planKey = body.product === 'source' ? 'source' : body.planKey;
    if (!['mensual', 'anual', 'source'].includes(planKey)) invalid('invalid_plan');
    const currency = body.currency || 'USD', prices = await platformPrices(), totalMinor = prices[planKey][currency];
    if (!totalMinor) invalid('currency_price_not_configured');
    return { kind: body.product, tenantId: 'platform', planKey, currency, totalMinor, items: [{ name: `PizzaGo ${planKey}`, quantity: 1, unitPriceMinor: totalMinor, lineTotalMinor: totalMinor }] };
  }
  const tenantId = body.tenantId || 'demo';
  if (typeof tenantId !== 'string' || !/^[\w-]{1,128}$/.test(tenantId)) invalid('invalid_tenant');
  const demo = tenantId === 'demo', store = await fsRead(demo ? ['settings', 'store'] : ['stores', tenantId]);
  if (!demo && (!isStoreEnabled(store) || store.published === false)) throw new AppError('store_unavailable', 409);
  const currency = store?.currency?.code || store?.currency || 'MXN';
  if (!['USD', 'MXN', 'BRL'].includes(currency)) invalid('currency_not_supported');
  const catalog = await fsAllDocs(demo ? ['menu'] : ['stores', tenantId, 'menu']);
  const items = quoteItems(body.items, catalog);
  const branches = await fsAllDocs(demo ? ['branches'] : ['stores', tenantId, 'branches']);
  const branch = branches.find(b => String(b.id) === String(body.branchId) && b.active !== false && b.available !== false);
  if (!branch) invalid('pickup_location_required');
  const delivery = deliveryTerms(branch, body.mode, body.address);
  const itemsSubtotal = items.reduce((sum, item) => sum + item.lineTotalMinor, 0);
  if (delivery && itemsSubtotal < delivery.minOrderMinor) invalid('delivery_min_not_met');
  const promos = demo ? [...(Array.isArray(store?.promos) ? store.promos : []), ...DEMO_COUPONS] : store?.promos;
  const requestedEntry = couponDefinition(promos, body.coupon);
  // Estado privado autoritativo del cupón (contadores y reservas). Sin
  // documento privado aún, se semilla del uso legado público.
  const stateDoc = requestedEntry ? await fsRead(couponStatePath(tenantId, String(requestedEntry.code).trim().toUpperCase())) : null;
  const usage = requestedEntry ? liveUsage(stateDoc ?? legacyUsageFromEntry(requestedEntry)) : null;
  const coupon = couponDiscount(promos, body.coupon, itemsSubtotal, { userId: typeof body.userId === 'string' ? body.userId : null, usage });
  const quote = { kind: 'order', tenantId, currency, items, totalMinor: itemsSubtotal + (delivery?.feeMinor || 0) - (coupon?.discountMinor || 0), branch: { id: branch.id, name: String(branch.name || branch.nombre || ''), address: String(branch.address || '') } };
  if (delivery) { quote.mode = 'delivery'; quote.fulfillment = { mode: 'delivery', address: delivery.address }; quote.deliveryFeeMinor = delivery.feeMinor; }
  if (coupon) { quote.coupon = { code: coupon.code, label: coupon.label }; quote.discountMinor = coupon.discountMinor; }
  return quote;
}
