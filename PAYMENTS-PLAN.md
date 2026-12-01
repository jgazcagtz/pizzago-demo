# PizzaGo — Payments 2.0: owner-owned gateways + platform commission

Date: 2026-09-19. Source: code audit (payments path), gateway docs research, minitiendai.com competitor review. No code changed yet.

---

## Verdict

Yes — owners can connect their own payment accounts and you take a commission automatically. The right tools:

- **Mercado Pago Marketplace** (the MX must-have): seller OAuth → checkout preference with `marketplace_fee` → automatic 1:1 split. Money lands in seller's MP balance minus your fee.
- **Stripe Connect Express** (cards/global): hosted onboarding → Checkout Session with `transfer_data.destination` + `application_fee_amount` → automatic split to seller minus your fee. MX supported.
- **PayPal per-tenant with commission**: exists (`platform_fees`) but requires "PayPal for Platforms" business approval + per-seller KYC + sales negotiation. NOT worth it now. Keep PayPal as YOUR account for SaaS plan payments only.

MiniTiendAI (competitor) model: free platform, **1% commission on integrated payments**, MX/MXN pilot only, WhatsApp-first, no admin panel. We can match or beat with native integration + full SaaS.

---

## Audit: what payments do TODAY

| # | Finding | Evidence |
|---|---------|----------|
| A1 | Per-store PayPal EXISTS: owner pastes own client ID, tienda loads SDK with it, money goes directly to owner. But NO commission, and client-side `actions.order.create/capture` means amount tampering is possible; server-side `/api/paypal-capture` uses PLATFORM creds and CANNOT read another merchant's order (401) → self-connected stores never auto-confirm, stay `pending_payment` until owner checks PayPal manually. | `script.js:322-325`, `script.js:1409-1432`, `admin.js:1059-1077`, `api/paypal-capture.js` |
| A2 | Stripe + Mercado Pago are STATIC LINKS only: one URL pasted by owner, opens in new tab, no amount binding, no order↔payment linkage, no webhook, no verification, no commission. Order saved `pending_payment` then manually flipped. | `script.js:1379-1411`, `admin.js` settings |
| A3 | No commission/ledger infrastructure anywhere. No per-gateway webhooks except platform PayPal (`2CB26116E7863953X`). | repo-wide |
| A4 | SaaS plan purchases: license codes are manual (admin-issued). Your own PayPal exists but there is NO automated plan checkout flow. | licenses flow |
| A5 | Storefront checkout computes total CLIENT-side (`cartTotals()`); no server-side price authority. Server capture for platform-PayPal compares amounts, but Stripe/MP/own-PayPal paths have zero server pricing. | `script.js:1355`, `script.js:1417-1420` |

---

## Recommended architecture

### Commission model (business decision, recommend option 1)
1. **Transaction commission**: % of each order (suggest 1.5–2%, cap MXN ~15) automatically split by gateway. Plus existing subscriptions. MiniTiendAI charges 1% — match it for pitch parity, or waive commission for annual-plan subscribers ("commission included" selling point).
2. Flat MXN per order.
3. Commission only, no subscriptions (abandons existing license revenue — not recommended).

### Data model
```
stores/{uid}.gateways (PUBLIC, client-readable — storefront needs to know what's on):
  stripe: { accountId, chargesEnabled, payoutsEnabled, brand }
  mercadoPago: { userId, nickname, status }

gatewayCreds/{storeId} (SECRET, svc-only Firestore rules):
  mercadoPago: { accessToken, refreshToken, publicKey, expiresAt }
  stripe: { accountId }   // no secret keys ever stored; we use platform key only

commissions/{autoId} (svc write, god read):
  { orderId, storeId, gateway, gross, commission, currency, ts, status }
```

### New endpoints (api/)
- `POST /api/gateway/mp/connect` — owner idToken → MP OAuth URL (`state` = signed storeId, one-time). App type: **Marketplace**.
- `GET /api/gateway/mp/callback` — MP redirects with `code` → exchange for seller tokens → save to `gatewayCreds`, set public status. 
- `POST /api/gateway/stripe/onboard` — owner idToken → create Express account + Account Link → return hosted onboarding URL.
- `GET /api/gateway/stripe/return` — read back `charges_enabled` → flip public flags.
- `POST /api/checkout/create` — THE core: storefront sends `{storeId, idToken, cart, deliveryInfo?}` → **server recomputes total from menu DB** (kills A5 amount tampering for ALL gateways, shares logic with Phase-2 delivery fees) → routes: MP → create Checkout Pro preference w/ `marketplace_fee` = commission → return init_point; Stripe → Checkout Session w/ `application_fee_amount` + destination → return URL. Order doc created `pending_payment`.
- `POST /api/webhooks/mp` — MP IPN/webhook, validate `x-signature` (HMAC of body with MP webhook secret env), dedup event.id via existing `webhookEvents` pattern → flip order to `completed`, write `commissions` ledger row.
- `POST /api/webhooks/stripe` — `Stripe-Signature` (t + v1 HMAC, STRIPE_WEBHOOK_SECRET env), handle `checkout.session.completed` / `payment_intent.payment_failed` → same flip + ledger.

### Storefront (tienda)
- Payment cards stay, but "Pagar" → `POST /api/checkout/create` → open returned hosted URL (MP/Stripe handle cards, OXXO, SPEI, transfers, meses sin intereses natively). Success `back_urls` land on tienda confirmation page which polls order status (webhook flips it).
- Own-PayPal (A1) path: keep but rebrand as "PayPal (verificación manual)" OR hide for MX stores; commission impossible without Platforms approval → document honestly.

### Admin (app.pizzago.online)
- Settings → **Pagos**: connect MP (green "Conectar Mercado Pago" → OAuth), connect Stripe (hosted onboarding), status chips (charges enabled / restricted), disconnect (revoke), commission explainer. Legacy PayPal client-ID + Stripe/MP link inputs moved under "Avanzado (deprecated)".
- GOD panel → **Comisiones**: ledger table (period, store, gateway, gross, commission, running total), CSV export. Reuses leads-CRM table pattern.

### Security invariants
- Seller tokens NEVER in client-readable docs (rules: `gatewayCreds` svc-only).
- OAuth `state`: signed (HMAC storeId+nonce), single-use, 10-min TTL — blocks CSRF account linking.
- Webhooks fail closed (no secret → 503), signature-verified, idempotent via `webhookEvents` dedup — same discipline as paypal-webhook.
- Server-side pricing authority for every gateway (`/api/checkout/create`).
- Rate limits on connect + checkout endpoints.

### Money/legal shape
- You are NOT merchant of record for food money (sellers receive own funds minus gateway fee minus your commission). Taxes stay with sellers — position PizzaGo as software + payment facilitation via gateway marketplace programs. Keep `commissions` ledger as your invoice trail.

---

## Phases

| Phase | Scope | Est. |
|-------|-------|------|
| **P1 — Mercado Pago Marketplace** | MP marketplace app (dev dashboard), OAuth connect endpoints, checkout/create w/ server pricing, webhook + ledger, admin UI connect/status, storefront pay card rewire | ~3-4 d |
| **P2 — Stripe Connect Express** | Express onboarding, Checkout Session w/ application_fee, webhook, admin UI | ~3-4 d |
| **P3 — Commission dashboard + polish** | GOD ledger view + CSV, disconnect/reconnect flows, deprecated-link migration, copy (pricing page: "1.5% o incluido en plan anual") | ~1-2 d |
| **P4 — SaaS plan self-checkout** | Buy plan with YOUR MP/Stripe → auto-issue license code (close A4, remove WhatsApp sales bottleneck) | ~2 d |
| **P5 — (optional, later) PayPal per-tenant** | Only if pursuing PayPal for Platforms approval (sales call, KYC). Not now. | gated |

Do P1 first: MP dominates MX food payments (OXXO/SPEI/cards/installments), it's the seller ask.

## Prereqs (console steps, like last time)
1. MP dev account → create application type **Mercado Pago Marketplace** → get app ID + redirect URI `https://pizzago.online/api/gateway/mp/callback` → prod credentials. Env: `MP_APP_ID`, `MP_CLIENT_SECRET`, `MP_WEBHOOK_SECRET`.
2. Stripe account (MX) → enable Connect → platform key. Env: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_ACCOUNT` (platform express/dashboard).
3. Decide commission number (1% parity vs 1.5–2%).

## Dependencies / synergy
- `/api/checkout/create` server pricing = same foundation Phase 2 (delivery) needs for fee+total authority. Build once, reuse.
- Ledger + GOD table = pattern exists (leads CRM).
