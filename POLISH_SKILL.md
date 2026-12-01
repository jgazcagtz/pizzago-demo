---
name: pizzago-frontend-polish
description: Polish PizzaGo's marketing homepage, customer storefront, and owner dashboard within the existing vanilla HTML/CSS/JavaScript system, with isolated responsive and accessibility verification.
---

# PizzaGo frontend polish

## Role and design bar
Work as a senior frontend designer/engineer at the 2026–2030 bar. Use flat surfaces, hairline borders, typography and whitespace for hierarchy, and one elevated overlay per view. Preserve the existing orange palette, Plus Jakarta Sans, information density, and every feature. Use the existing semantic tokens; reserve accent for actions, focus and selection. Headings use clamp() and -0.02 to -0.04em tracking; body line-height is at least 1.55. Motion uses transform/opacity for 150–320ms and is disabled under reduced motion. Controls have 44px targets and mobile text inputs use at least 16px. Keep loading, empty, error/retry, and success states usable.

## Hard scope: exactly three surfaces
1. Marketing homepage: `index.html` (maintained inline CSS and scripts; Spanish only).
2. Customer storefront: `tienda.html`, `styles.css`, `script.js` (Spanish, English, Portuguese; light/dark).
3. Owner dashboard and its existing panels/dialogs: `admin.html`, `admin.css`, `admin.js`, `admin-i18n.js` (Spanish, English, Portuguese; light only).

Shared `config.js` is the existing brand source. It also serves excluded pages, so leave its runtime behavior unchanged. setup.html also loads admin.css: scope all dashboard polish to .admin-polish on admin.html. Do not add a styling regime, icon library, or parallel token namespace.

Never manually edit `.build/**`, `api/pizzago-source.zip`, ZIP-internal `SOURCE-MANIFEST.json`, `node_modules/**`, `.vercel/**`, minified dependencies, or generated screenshot/report artifacts. Regenerate them through their source tools. `index_en.html` and `index_pt.html` are the English/Portuguese landings (static translations of `index.html`): keep them in sync when the ES landing changes structurally. Exclude `kb.html`, `privacy.html`, `setup.html`, `employee.html`, backend/API, Firebase rules, payments and infrastructure.

## Repo rules and commands
This is native global CSS and vanilla JS, with direct HTML entrypoints and Vercel rewrites. There is no compiler, CSS bundler, Tailwind, React, or page generator. `npm run build` copies all surfaces to `.build/public`; the build is shared, not per-page.

Token authority: `config.js` owns runtime brand values (`--primary`, `--primary-600`, `--primary-700`, `--secondary`); do not override its palette choices. Existing surface/theme defaults live in the top `:root` and `[data-theme="dark"]` blocks of `styles.css`, top `:root` of `admin.css`, and the inline `:root` of `index.html`. Keep surface-specific semantic values there rather than hardcoding them in components. The admin body intentionally uses a darker orange text token for contrast. Do not create a second set of token names; migrate landing aliases to existing names when practical.

Storefront i18n is in `script.js` and data-i18n attributes; dashboard i18n is `admin-i18n.js` with data-i18n attributes and AT() for dynamic ES/EN/PT copy. Preserve ES/EN/PT parity, interpolation/escaping, locale switching without clearing drafts, and product translations. Marketing has only ES. Font Awesome 6.4.0 and the existing `icons.js` inline SVG registry coexist: reuse them, do not add a third system. Preserve all IDs, data attributes, inert/focus traps, tenant query parameters, cart scoping, and payment/auth contracts.

Actual gates: `npm run verify` (syntax/JSON, `npm test`, deterministic source ZIP), `npm run test:browser` (isolated browser contracts), `npm run build`, `python make-source-zip.py --check`, `git diff --check`. `npm run test:rules` and `npm run test:payments` are real emulator suites for security/payment changes, not prerequisites for a CSS-only pass; document if not rerun. Never edit or weaken assertions to pass. If an assertion conflicts with a justified change, present the exact conflict and options to the user.

Never use `npm start` for isolated QA: it loads `.env.local` and real API handlers. Reuse `tools/browser-smoke.js`'s loopback, synthetic Firebase/Auth fixture with all writes blocked. Put temporary visual tooling and captures under ignored `output/playwright/polish/`. Fixture screenshots prove rendering, not real sign-in/payment/provider operation. Fonts/icons may be loaded read-only from known CDNs; report any blocked or unavailable assets.

## Responsive-first method
Use 390px as the base; enhance at min-width 768/1024/1280 where useful. Preserve established breakpoints needed by existing navigation and dialogs. Verify 390×844, 768×1024, and 1280×800 in every supported locale/theme. Also check 320px and short-height layouts when controls change. Storefront uses `pizzago_theme` / `data-theme`; admin and marketing have no dark mode. Capture system-dark preference for those pages as compatibility evidence, explicitly labeled as light-only, without inventing unsupported theme behavior.

Preserve safe-area-inset, `--sat`, dvh, sticky headers, horizontally scrollable mobile navigation and modal focus containment. Check visible focus, 44px targets, 16px mobile inputs, zero horizontal overflow, reduced-motion silence, forced-colors selection/borders, and parity for changed elements. A background image or disabled animation must not hide required information.

## Working loop
Audit → propose at most five ranked improvements → baseline screenshots → tokens first → one surface at a time → screenshot and keyboard check before moving on → full matrix → rebuild and real gates → report.

Pause only for brand hue, font choice, density philosophy, feature removal, or an actual test conflict. Existing authorization for scoped implementation is sufficient. No commit, push, deploy, production writes, or provider changes are part of this skill.

## Known terrain — 2026-09-21
- `README.md:9–20`, `package.json:7–16`: native entrypoints, Firebase/Vercel, direct copy build and check scripts.
- `index.html:16–226`: local token aliases and CSS; gradient text/buttons, radial hero effects, hover lifts, no reduced-motion/focus-visible/forced-colors baseline. Landings exist in ES/EN (`index_en.html`) and PT (`index_pt.html`).
- `styles.css:7–75`: tokens and dark theme. `styles.css:1026–1028` and `1124–1126`: duplicate reduced-motion overrides that already disable smooth scroll but shorten rather than disable infinite animation. Baseline: six !important declarations and 90 hex literals.
- `admin.css:4–34`: local tokens and deliberate darker primary text. Baseline: one !important declaration and 51 hex literals; no dark theme or reduced-motion rule. `admin.css:342–367` preserves horizontally scrolling bottom navigation on mobile.
- `index.html` baseline has 53 hex literals and 39 inline style attributes. Flat treatment, readable muted text, mobile preview wrapping, focus and input sizes are high-value fixes.
- `config.js:61–80` applies brand tokens at runtime, including a gradient and brand shadow; styling components with semantic flat colors avoids these old effects without changing other pages.
- `tools/build-static.js:4–12` copies sources; `tools/browser-smoke.js:1–14` defines safe isolated verification. No workspace skills mechanism exists, so this file is intentionally `POLISH_SKILL.md` at the repository root.
