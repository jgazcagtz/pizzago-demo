#!/usr/bin/env node
/* ============================================================
   Migración de datos públicos de canje de cupones → estado privado.
   ============================================================
   Antes de esta versión, `uses` y `redeemedBy` (identidades de clientes)
   vivían dentro de `store.promos`, legible públicamente. El servidor ahora
   mantiene contadores y reservas autoritativos en documentos privados
   `couponState/{tenantId:CODE}` (lib/coupons.js).

   Esta herramienta:
   1. Copia el uso legible de cada cupón a su documento privado.
   2. Elimina `uses`/`redeemedBy` de las definiciones públicas.

   Uso (requiere emulator o credenciales de servicio del proyecto elegido):
     node tools/migrate-coupon-state.mjs --project <id>            → simulación (dry-run)
     node tools/migrate-coupon-state.mjs --project <id> --apply    → escribe la migración
   Con el emulador: FIRESTORE_EMULATOR_HOST=localhost:8080 y NODE_ENV!=production.

   Límites y decisiones documentadas:
   · No crea reservas (holds) para checkouts en vuelo: los intentos previos
     ya committearon su contabilidad con el esquema anterior o se ignoraron;
     el tope por usuario se restaura desde redeemedBy legado.
   · Idempotente: una tienda con documento privado existente no se re-migra
     (el uso legado se conserva como semilla solo la primera vez).
   · Ejecutar ANTES de desplegar reglas que bloqueen escrituras de promos
     desde clientes, y con la tienda sin canjes activos en curso.
   · No toca cupones sin uso registrado (solo los limpia de campos privados).
   ============================================================ */
import { fsRead, fsCommit, fsAllDocs } from '../lib/firestore.js';
import { legacyUsageFromEntry, couponStatePath } from '../lib/coupons.js';
import '../core.js';
const { splitCoupons } = globalThis.PizzaGoCore;

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const projectIndex = args.indexOf('--project');
if (projectIndex >= 0 && args[projectIndex + 1]) process.env.FIREBASE_PROJECT_ID = args[projectIndex + 1];
const STORES = [{ id: 'demo', path: ['settings', 'store'] }];

function couponEntries(promos) { return splitCoupons(promos).coupons; }
function stripUsage(list) {
  return list.map(entry => {
    if (!entry || typeof entry !== 'object' || entry.type !== 'coupon') return entry;
    const { uses, redeemedBy, ...rest } = entry;
    return rest;
  });
}

const plan = [];
let failures = 0;

// Tiendas de usuarios
for (const doc of await fsAllDocs(['stores'])) STORES.push({ id: doc.id, path: ['stores', doc.id], data: doc });

for (const store of STORES) {
  try {
    const doc = store.data ?? await fsRead(store.path);
    if (!doc) { plan.push({ store: store.id, action: 'skip', reason: 'missing store doc' }); continue; }
    const promos = Array.isArray(doc.promos) ? doc.promos : [];
    const coupons = couponEntries(promos);
    if (!coupons.length) { plan.push({ store: store.id, action: 'skip', reason: 'no coupons' }); continue; }
    const actions = [];
    for (const entry of coupons) {
      const code = String(entry.code || '').trim().toUpperCase();
      const legacy = legacyUsageFromEntry(entry);
      const hasPublicUsage = entry.uses != null || entry.redeemedBy != null;
      if (!hasPublicUsage) { actions.push({ code, action: 'skip', reason: 'no legacy usage' }); continue; }
      const statePath = couponStatePath(store.id, code);
      const existing = await fsRead(statePath);
      if (existing) { actions.push({ code, action: 'skip-private-exists', uses: existing.uses ?? 0 }); continue; }
      actions.push({
        code, action: apply ? 'migrated' : 'would-migrate',
        uses: legacy.uses, distinctCustomers: Object.keys(legacy.redeemedBy || {}).length
      });
      if (apply) {
        await fsCommit([{
          path: statePath, create: true,
          data: { uses: legacy.uses, reserved: 0, claims: {}, redeemedBy: legacy.redeemedBy, holds: {}, tenantId: store.id, code, migratedAt: new Date(), migratedFrom: 'publicPromos' }
        }]);
      }
    }
    const needsStrip = promos.some(e => e && typeof e === 'object' && e.type === 'coupon' && (e.uses != null || e.redeemedBy != null));
    if (needsStrip) {
      actions.push({ action: apply ? 'stripped-public-usage' : 'would-strip-public-usage' });
      if (apply) await fsCommit([{ path: store.path, updateTime: doc._updateTime, data: { promos: stripUsage(promos) } }]);
    }
    plan.push({ store: store.id, action: apply ? 'processed' : 'planned', details: actions });
  } catch (e) {
    failures++;
    plan.push({ store: store.id, action: 'error', reason: e.code || e.message });
  }
}

console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY-RUN', failures, plan }, null, 2));
if (failures) process.exitCode = 1;
