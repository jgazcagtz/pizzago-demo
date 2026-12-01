/* Verifica la demo (nombres PT, delivery, IA, cupon) con Playwright del repo. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const URL = process.argv[2] || 'http://localhost:3000/tienda?lang=pt';
const WANT = process.argv.slice(3);
/* Ruta explícita vía entorno; si falta, usa el Chromium más reciente instalado
   (sin rutas absolutas de una máquina concreta en el código). */
function resolveExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const root = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  try {
    const builds = fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d)).sort();
    for (const build of builds.reverse()) {
      const candidate = path.join(root, build, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* instalará Playwright de fábrica */ }
  return undefined;
}
(async () => {
  const browser = await chromium.launch({ executablePath: resolveExecutable() });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const text = await page.evaluate(() => document.body.innerText);
  let ok = true;
  for (const w of WANT) { const found = text.includes(w); if (!found) ok = false; console.log((found ? 'FOUND   ' : 'missing '), w); }
  await browser.close();
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('ERROR:', e.message); process.exit(2); });
