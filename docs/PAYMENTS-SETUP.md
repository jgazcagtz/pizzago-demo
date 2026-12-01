# Payment activation

All prices and fulfillment decisions belong to the server. Food preparation and delivery status are independent of payment status. The platform sells prepaid 30-day and 365-day licenses and source access; it never creates an automatically renewing subscription or adds a commission to a restaurant's charge.

## Current activation prerequisites

The implementation supports PayPal orders/capture, Stripe Checkout with direct charges to connected merchants, and Mercado Pago Orders with seller OAuth. Existing Mercado Pago Preferences attempts retain recovery support. Provider code and intercepted contract tests are not evidence of a live merchant account being ready.

At release preparation, live activation remains disabled. PayPal needs its matching merchant identifier and a completed sandbox evidence record. Stripe needs the matching account, secret, webhook configuration, merchant capabilities and completed sandbox payment tests. Mercado Pago has passed actual sandbox order creation and retrieval, but still needs the test payment, signed callback/refund verification, OAuth client configuration and administrator-approved MXN prices. No USD amount is silently relabeled as MXN.

## Configure and verify

1. Set the platform credential groups from `.env.example` in the server's environment only. Keep sandbox and live credentials distinct. Restaurant integrations use authenticated owner endpoints and encrypted private records; their credentials never belong in public store documents.
2. Set the exact webhook URL `/api/webhooks?provider=stripe` or `mercadopago`. Stripe Connect event handling requires the connected-account webhook signing secret as well as the platform secret. PayPal owner connection returns a URL containing the opaque integration reference; configure it on that merchant's app. Preserve the raw request bytes when proxying webhooks.
3. Set the Mercado Pago callback to `ADMIN_APP_URL/api/integrations?callback=mercadopago`. Register that exact URL in the provider console. OAuth uses a scoped cookie, random state and PKCE. The integration must identify a Mexico seller for MXN checkout.
4. In an isolated local/test environment, enable `PAYMENTS_ALLOW_SANDBOX=true`, `NODE_ENV=test`, the encryption key and test credentials. Production deliberately refuses sandbox checkout even if that flag is accidentally set. Never copy test credentials into live activation fields.
5. Exercise successful, declined, pending and cancelled checkout; close the browser after payment and recover by attempt; deliver signed duplicate/out-of-order notifications; simulate a database failure; check full/partial refunds and disputes from the provider dashboard. Verify the merchant, environment, exact integer amount, currency and immutable reference. Do not make live refund requests as part of validation.
6. Record the tested environment, merchant identifiers, case results and provider event IDs in a restricted operational record. Only after this evidence is complete may an operator set the corresponding platform `*_SANDBOX_VERIFIED` flag or update the encrypted merchant verification record. There is deliberately no client-controlled activation switch.
7. Obtain live capabilities and matching live credentials separately, then inspect readiness again. A created account, a test Checkout URL, or a disabled button does not establish live readiness.

Cash and existing external links are manual collection methods. The owner confirms collection through the audited API; customer selection alone never marks an order paid. Refunds revoke future source downloads and update license entitlement history without erasing financial records. Ambiguous legacy payments require reconciliation.

## Recovery and secrets

Keep the original encryption key backed up with restricted access. Disconnecting an integration stops new checkouts but preserves encrypted historical integration versions so existing payments and later refunds remain recoverable. Do not delete payment receipts or reuse their identifiers. The authenticated status endpoint reuses a durable checkout attempt rather than creating a replacement purchase.

Never put API secrets in browser code, logs, support messages, screenshots, source archives or Git. If a secret is exposed, rotate it with the provider and update its server configuration before activation.
