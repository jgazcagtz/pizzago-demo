# Isolated browser checks

Run from the repository root with Node 24:

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

Linux machines may need `npx playwright install --with-deps chromium`. Playwright and axe-core are pinned development dependencies, not production scripts. To use an existing compatible Chromium binary, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its absolute path. The default uses Playwright's installed browser.

The harness starts its own server on an ephemeral loopback port. It serves only an explicit public-file allowlist, replaces Firebase SDK scripts with synthetic read-only Auth/Firestore fixtures, and never loads `.env`, real server handlers, credentials, or the production project. All external requests and all non-read requests are blocked. Fixture writes throw and fail the checks. There are no real sign-ins, orders, payments, or messages.

Coverage includes Spanish, English and Portuguese at 390px; Spanish also runs at 1024px and 1440px. It exercises tenant menu loading, translated products, size/option/quantity totals, cart increments and tenant separation; admin login/signup, email verification, onboarding, language switching without losing login drafts, menu editing, and preserving translated product fields. Keyboard assertions check modal initial focus, both focus-trap boundaries, Escape and trigger-focus restoration. Axe checks WCAG 2/2.1 A/AA rules and document overflow for each recorded state. A failed assertion, browser exception, attempted write, or axe violation returns a nonzero exit code.

Reports and screenshots are written to ignored `output/browser-smoke/`. `report.json` includes individual states, subscriptions, axe violations and incomplete results, blocked request counts, and failures. A successful run is a synthetic browser regression check, not proof of live Firebase rules, OAuth configuration, provider checkout, email delivery, or production performance. External fonts and images are blocked, so production rendering still needs a separate visual review. Axe incomplete results need human review; passing these checks does not establish full WCAG conformance or replace screen-reader testing. Dark themes, short screens and browser zoom also require broader manual coverage.

The command is intentionally opt-in; it is not added to production builds or CI. Update the fixtures alongside data contracts, and keep mutation guards intact.
