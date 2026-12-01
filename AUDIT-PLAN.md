# PizzaGo — End-to-End Audit & Build Plan (2026-09-18)

Source: 3 independent audit agents (backend/data, frontend UX/UI, code quality). All findings have file:line evidence in agent reports. No code was changed yet.

---

## Verdict

App is a real, working SaaS with a surprisingly modern storefront design system. But:

- **5 critical security holes** (tenant isolation, billing bypass, free-LLL faucet, PayPal webhook stub, admin takeover).
- **Revenue leaks in checkout funnel** (login wall kills cart, branch picker invisible on mobile).
- **Home delivery: nothing exists** — hardcoded pickup in 16+ places across data, UI, AI prompts.
- **White-label promise broken** (9 hardcoded MXN, theming leaks, un-themed `--primary-soft`).
- **No framework, no build, no tests** — two monoliths (90KB + 103KB JS), 85 `innerHTML` sinks, 3 divergent copies of the billing clock.

---

## PHASE 0 — Security hotfixes (do first, ~1 day)

| # | Fix | Where |
|---|-----|-------|
| 0.1 | `aiChats` world-writable → cross-tenant CRM poisoning. Restrict create/update (server-side via REST with env creds for web/telegram writers, or signed session check). | `firestore.rules:162-166` |
| 0.2 | License-mirror branch lets owner write arbitrary store fields (`trialBonusDays: 36500` = free forever). Add `hasOnly(['activeUntil','activeUntilLicense','updatedAt'])`; reject expired licenses. | `firestore.rules:74-85` |
| 0.3 | `/api/ai-chat` = anonymous unlimited LLM faucet. Verify Firebase ID token (pattern exists in `tg-setup.js:21-35`), verify store server-side (pattern in `telegram.js:75-89`), require owner token for copilot mode, add per-IP rate limit. | `api/ai-chat.js:71-120` |
| 0.4 | `orders.create` trusts client: require `userId == request.auth.uid`, lock initial `status`, drop client-set `paymentStatus:'completed'`. Longer term: PayPal capture server-side (client can pay $0.01 for any cart today). | `firestore.rules:101-105`, `script.js:1418-1471` |
| 0.5 | PayPal webhook has NO signature verification (commented stub). Implement `verify-webhook-signature` + event-id dedup BEFORE wiring its TODO write. | `api/paypal-webhook.js:11-13` |
| 0.6 | `setup.html` lets anyone claim `superadmin@pizzago.com` if GOD accounts don't exist. Verify accounts exist, then remove from deploys (`.vercelignore`). Require `email_verified` in `isGod/isStaff`. | `firestore.rules:9-23`, `setup.html` |
| 0.7 | Telegram webhook: fail closed when secret token absent; dedup `update_id`; stop swallowing errors with 200. | `api/telegram.js:40-44,160-164` |
| 0.8 | Stored XSS: `renderPromos` interpolates owner/LLM-written `promos` unescaped into every customer's storefront. Escape all 4 fields + sanitize copilot `set_promos`. | `script.js:463-472`, `admin.js:1866-1875` |
| 0.9 | Remove hardcoded Firebase web key from landing; route lead capture through serverless endpoint. | `index.html:431` |

## PHASE 1 — `app.pizzago.online` dashboard split (~half day + DNS)

Single Vercel project + host-based rewrites (keeps `/api/*` working on all hosts):

1. DNS: `pizzago.online` A `76.76.21.21`; `app` CNAME `cname.vercel-dns.com`. Add both in Vercel → Settings → Domains.
2. New `vercel.json`: host-conditional rewrites — `app.pizzago.online/*` → `/admin.html`, plus redirects `pizzago.online/admin*` → `https://app.pizzago.online/`.
3. **Firebase Console → Auth → Authorized domains: add both domains** (login breaks with `auth/unauthorized-domain` otherwise — popup + redirect flows).
4. Pin `tg-setup.js:79-82` webhook host to `app.pizzago.online` (don't trust request Host header).
5. `storeUrl()` (`admin.js:478`) → absolute `https://pizzago.online/tienda.html?store=`.
6. Add `login.html`, `setup.html` to `.vercelignore` (login.html is broken legacy — delete it).

## PHASE 2 — Home delivery, end-to-end (~1 week)

**Data model** (new): `stores/{uid}.delivery{enabled, fee, freeFrom, minOrder, etaMinutes}` + `stores/{uid}/zones/{id}{name, radiusKm|postcodes, fee, minOrder, eta}` + rules extension. Order fields: `deliveryType`, `deliveryAddress{street,int,colonia,zip,refs,geo}`, `deliveryFee`, `zoneName`, `driverId`, `deliveryStatus`. New indexes: `orders(tenantId,deliveryStatus,timestamp)`, `orders(driverId,timestamp)`.

**Storefront** (`tienda.html`, `script.js`):
- Pickup/Delivery segmented control (replaces pickup-only pill, `tienda.html:51`).
- Checkout address form (street/int/colonia/referencia + "usar mi ubicación"), phone validation while we're there (`tienda.html:309`).
- Zone validation → fee + ETA shown before payment; total = subtotal + fee (PayPal `createOrder` amount too, `script.js:1420`).
- Tracker: delivery steps (on its way / delivered), courier name/phone.
- Fix while touching checkout: resume checkout after login wall (`script.js:1314-1321`), branch picker reachable on mobile (`styles.css:992`).

**Admin** (`admin.html`, `admin.js`):
- Settings → "Envío" section: enable, global fee, radius, free-delivery threshold.
- Branch editor: zones, per-zone fee/min/ETA.
- Orders: delivery/pickup filter chips, address block + map link in order modal, `dispatched/out_for_delivery/delivered` states in `STATUS_META` (`admin.js:700-708`), CSV columns.
- Driver role + driver queue view (my deliveries, one-tap status, WhatsApp customer — pattern exists `admin.js:818`). Phase 2b — after core delivery ships.
- Reports: pickup vs delivery split.

**AI agent** (`api/_shared.js:126-141`, `api/telegram.js:99-131`): teach prompt delivery + zones + fee + minimum; require address before `stage:'ready'`; add address to JSON contract; include fee in Telegram confirmation.

## PHASE 3 — Dashboard optimization (~2-3 days)

1. Missing indexes: `orders(userId,timestamp DESC)` (shipped with runtime fallback today!), `aiChats(tenantId,updatedAt DESC)` + add `orderBy` to admin query (`firestore.indexes.json`, `admin.js:1550`).
2. Fix listener/interval leaks: `setInterval` per login (`admin.js:255`), license listener resubscribe (`admin.js:514`), hero observer churn (`script.js:648`).
3. Admin mobile: bottom bar renders 11 items in a non-scrolling row — collapse to 5 + "Más" sheet. Owners manage from phones.
4. Replace 6 native `confirm()` with branded destructive dialog + undo (`admin.js:915,1015,1178,1218,1337,1455`).
5. Pagination: god `limit(200)` stores, `limit(100)` orders, unbounded `leads` listener.
6. License redemption atomic (3-step client sequence today, `admin.js:596-634`); unify `aiChats.updatedAt` types (Timestamp vs ISO string — CRM sorts randomly today).
7. Forgot-password flow + honest error messages on admin login.
8. Kill client-side cross-tenant orders subscription in demo scope (`admin.js:670-680`).

## PHASE 4 — Design modernization (~3-4 days)

1. **One token source**: `tokens.css` shared by all pages (today 5 drifted `:root` blocks). Derive tints with `color-mix()` so white-label actually works. Delete blue Poppins `login.html`.
2. **One icon system**: drop FontAwesome CDN (~100KB + render-blocking), extend `icons.js` inline SVG set to full coverage.
3. **Fonts**: self-host Plus Jakarta Sans variable woff2; add display face for hero only (Baloo 2 / Fredoka — pizza warmth).
4. **Dark mode**: fix invisible footer (`styles.css:775` — text == background today) and hero glow `#FFE9C9` (`:261`); extend dark to admin.
5. **Contrast/type**: `--muted` to ≥4.5:1; kill the .62–.72rem micro-type layer; consolidate 78 inline styles into classes.
6. **A11y**: `:focus-visible` ring everywhere (zero today), keyboard-operable payment radios + admin toggles (`admin.css:232` kills keyboard), label bindings, focus trap in modals, `aria-live` on admin toasts, fix permanently-`aria-hidden` float cart.
7. **Polish**: skeleton loaders (menu, orders), toasts everywhere, cart-remove animation, view transitions in admin, branded dialogs.
8. **PWA**: `manifest.json` + minimal service worker (none exist); replace 463KB `logo.png.jpg` + imgur hotlinks with local optimized assets.
9. **Currency**: all totals through `money2()` + `CUR().code`; kill 9 MXN literals.

## PHASE 5 — Vite + Vue 3 + TypeScript monorepo (incremental, legacy keeps running)

Chosen over vanilla-TS and no-build-JSDoc: admin panel (10 list/modal views) is exactly Vue's shape; declarative templates kill most of the 85 XSS sinks and all render-then-rebind code; 3 apps need a shared design system + shared core, which is a monorepo problem.

```
apps/
  landing/   → pizzago.online
  admin/     → app.pizzago.online
  tienda/    → shared storefront (route/subdomain-ready)
packages/
  core/      → firebase (modular, lazy), order schema + zod, cart, ONE trial/license clock, i18n, money, esc/toast
  ui/        → tokens.css + PgButton/PgModal/PgSheet/PgToast/PgBadge
  brand/     → white-label config
api/         → unchanged Vercel serverless
```

**Sequence** (each step ships independently):
1. `packages/core` — extract 10 duplicated helper pairs (order schema ×3, trial clock ×3, esc, toast, config fetch…). Legacy untouched.
2. Firebase compat 9.22.0 → modular lazy-loaded (biggest payload win; today ~1MB SDK render-blocking in `<head>`).
3. `apps/landing` → replaces `index.html` at root domain.
4. `apps/admin` view-by-view → `app.pizzago.online`; legacy `/admin.html` stays live until parity. Add Vitest (trial clock, cart, schema) + Playwright order smoke.
5. `apps/tienda` last (revenue path, SEO risk), with `tienda.html?store=X` redirect compat.
6. Cutover: delete legacy files, rewrites for old paths.

Vercel: root project keeps `api/*` (CORS already open); each app = own project with `rootDirectory`. Absolute API base during transition.

---

## Execution order

**0 → 1 → 2 → 3 → 4 → 5.** Phase 0 is urgent (active abuse vectors). Phases 2-4 can interleave. Phase 5 is the long game — do phases 2-4 on legacy first so features land fast, migrate after.

## STATUS

- **Phase 0 (security): DONE + DEPLOYED to production — 2026-09-18.**
  - Rules + indexes live (compiled clean). Anonymous `aiChats`/`leads` writes now 403.
  - Svc account `gascagtz+svcapi@gmail.com` created + force-verified via admin REST; `FIREBASE_SVC_EMAIL`/`FIREBASE_SVC_PASSWORD` set in Vercel. E2E verified: svc REST write 200, anon 403.
  - God/staff emails (`superadmin@`/`admin@`/`employee@pizzago.com`) force-verified via admin REST — GOD powers intact under new rules.
  - `/api/ai-chat` (server-side store verify + copilot auth + rate limit), `/api/paypal-capture`, `/api/paypal-webhook`, `/api/leads` all live and fail-closed tested on prod.
  - **PayPal: DONE + LIVE — 2026-09-19.** Live secret obtained (app `AQe8LeR6wMMQ…` "PizzaGo"), webhook `2CB26116E7863953X` created via REST API (`PAYMENT.CAPTURE.COMPLETED` → `https://pizzago.online/api/paypal-webhook`), both envs set in Vercel production, redeployed.
  - Proof: forged POST → **401** (config present, signature rejected); PayPal `simulate-event` deliveries arrived at prod (seen in Vercel logs) and were rejected 401 — correct, since PayPal simulator events are unsigned by design (community-documented). Real signed events use the same verified code path (OAuth token → `verify-webhook-signature` → verdict honored).
  - Optional final check: one real ~$1 live order (refundable via API) to watch a genuine `completed` flip.
- **Phase 1 (app.pizzago.online): DONE + LIVE.**
  - Domain added in Vercel, resolving, serving panel; apex serves landing; `pizzago.online/admin` → `app.pizzago.online/admin.html`; deep links on app host rewrite to panel.
  - Firebase authorized domains: `app.pizzago.online` + `pizzago.vercel.app` added (via Identity Toolkit admin REST).
  - `PUBLIC_APP_URL` env set; Telegram webhook host pinned to app domain.
- Phases 2-5: not started.

Biggest risks: Phase 0.4 (server-side PayPal capture) touches money flow — needs careful testing; Phase 5 tienda migration risks SEO — keep URLs + redirects.
