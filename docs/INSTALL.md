# Install an independent PizzaGo instance

PizzaGo uses vanilla browser JavaScript, Firebase Authentication/Firestore, and Node.js APIs on Vercel. A static file server alone cannot run checkout, AI, integrations, or authenticated downloads. The source license does not include the seller's cloud projects, merchant accounts, credentials, hosted chat service, domains, or subscriptions.

## Prerequisites and source verification

Use Node.js 24, npm, and Python 3.10 or newer. Java is needed only for Firestore emulator tests; use the version required by the locked Firebase CLI. The archive contains `SOURCE-MANIFEST.json` with the size and SHA-256 of each included file. Validate these before changing source; never run an archive from an untrusted sender. Install reproducible dependencies with `npm ci`.

Create your own Firebase project, Vercel project, domain, and payment-provider applications. Select each target explicitly. Do not deploy this distribution into a project that serves unrelated applications without first reviewing and merging its existing rules and indexes.

## Firebase and identity

1. Create a Firebase Web app and Firestore database. Supply that Web app configuration through `FIREBASE_CONFIG_JSON`; its project ID must match `FIREBASE_PROJECT_ID`, the service identity, and `FIREBASE_API_KEY` used by the API.
2. Configure the server service identity using the environment contract in `server/_shared.js` and `lib/firestore.js`. Keep private keys in server environment variables only. Grant the minimum permissions needed for the selected project.
3. Enable email/password login. Configure Google, Facebook, and Microsoft separately with your own provider credentials and callback URLs. Add your actual development and production hosts to Firebase Auth authorized domains. A visible login button does not enable its provider.
4. Set the authorized administrator identities consistently in server authorization and Firestore rules before publishing. An owner verifies their email and then explicitly creates a store. Public store documents do not contain owner email or integration secrets; private owner details live in `storePrivate/{uid}`.
5. Review the entire deployed rule set, preserve other applications' rules, and deploy this project's rules/indexes only to your selected target. For an isolated new project the command is `firebase deploy --project YOUR_PROJECT_ID --only firestore:rules,firestore:indexes`. Wait for every required composite index to become ready before exercising the relevant queries.

The demo settings document is `settings/store`. New demo orders must include `tenantId: "demo"`. Existing data requires the documented migration and a backup before stricter rules are enabled. The setup page is informational; it never grants an administrator role.

## Branding, hosts, and local configuration

Edit `config.js` for branding, contact details, currency, and `BRAND.landing.url`. Review the host redirects in `vercel.json`, absolute links, canonical URLs, OAuth callbacks, and payment return URLs for your own domains. Configure `PUBLIC_APP_URL`, `PUBLIC_SITE_URL`, and `ADMIN_APP_URL` consistently with your deployment. A new logo alone does not configure hosting or identity.

The floating sales assistant's external endpoint in `BRAND.chat.endpoint` is a separate hosted service. Replace it with a service you own or disable it; it is not implemented by the included restaurant AI API.

Create an ignored `.env.local` with your development configuration. Use `.env.example` when present and confirm the actual names in `server/config.js`, `server/_shared.js`, and `lib/`. Never put service credentials in `config.js`, browser code, documentation, or an archive. Core environment groups are:

- Firebase Web configuration, API key, project ID, and server service identity.
- Canonical public/admin site URLs and server authorization identities.
- `INTEGRATION_ENCRYPTION_KEY`: exactly 32 random bytes encoded as 64 hexadecimal characters or base64. Back it up securely; losing or replacing it without migration makes stored merchant secrets unreadable.
- Optional AI provider credentials and tenant usage limits.
- Payment provider credentials, webhook verification keys, environment, and separately verified merchant/account identifiers.

The included local server loads `.env.local`, listens only on `127.0.0.1`, serves an explicit public-file allowlist, and routes local `/api/*` requests. It denies source archives, private configuration, rules, test files, and unknown API helpers. Use `npm start`, then open `http://localhost:3000`. Restart after changing API code or environment variables. Use an isolated test Firebase project: local API requests use the configured project and can write real data. Production OAuth callbacks and secure cookies may require a configured HTTPS preview instead of localhost.

## Payments: separate business accounts

Restaurant orders use each owner's connected merchant account. Platform subscriptions and source licenses use the platform's own accounts. Do not configure the platform account as a substitute for a restaurant account. Quotes, price validation, order creation, capture, webhook processing, and fulfillment are server operations; browsers cannot declare a purchase paid.

- PayPal: provide a matching merchant account ID, Client ID, Client Secret, webhook ID, and sandbox/live environment. Configure the exact webhook URL returned when connecting the account.
- Stripe: configure the platform application and webhook secrets first, then use hosted onboarding for each restaurant's own account. Separate connected-account webhook handling from platform payments.
- Mercado Pago: configure the application's OAuth client and callback URL, webhook secret, and platform account when selling platform products. Restaurant owners authorize their own accounts through OAuth.
- Cash and external payment links remain pending until an authorized operator confirms payment through the server. Selecting either option is not proof of payment.

Readiness is explicit. Missing configuration, incompatible currency, incomplete onboarding, or missing sandbox evidence keeps a provider unavailable. Run approved test payments and verify signed webhooks, merchant identity, amount/currency, duplicate delivery, cancellation, refunds, disputes, and interrupted-return recovery before enabling live readiness. Never set a verification flag solely to bypass the readiness check. Configure platform MXN prices separately in the administrator interface; USD prices are not exchange-rate conversions. Never assume a provider supports every store currency.

## Checks and release

Run `node tools/check-source.js` and `npm test`. Run `npm run test:rules` with the local Firestore emulator; the script uses the isolated `demo-pizzago` project ID. Complete browser checks for verified/unverified auth, onboarding, owner isolation, cart/options, every enabled payment method, receipt recovery, order history, report dates/currency, keyboard modals, and mobile navigation. Unit tests do not prove real OAuth or real provider readiness.

Before a production migration, export data and record the current deployed rules, indexes, Git SHA, Vercel project/aliases, integration versions, and environment-variable names. Apply compatible additive migrations and ready indexes first. Release APIs compatible with existing clients, then the updated client, and enable restrictive rules only after migrated data and current client behavior pass. Audit rollback compatibility for data and payments independently from code rollback.

Run `npm run verify`, then `python make-source-zip.py --check`. The packaging script includes only approved source paths, rejects known secret patterns, and embeds a hash manifest. Unknown files are excluded. The generated `api/pizzago-source.zip` must be bundled only with the authenticated download function, never exposed as a static file. Rebuild it after any distributed source change.

Link your own Vercel project, configure environment variables for the correct environments, and check the current plan's function/runtime limits. Validate a preview, then publish the exact verified Git SHA. Confirm apex, `www`, and app aliases and their intended redirects, public routes, authentication, logs, and payment webhook URLs. Keep a tested rollback ready; reverting code does not undo a payment or a data migration.
