/* Genera las portadas Open Graph 1200×630 (assets/og/og-{es,en,pt}.jpg)
   renderizando una tarjeta de marca en Chromium headless. Uso:
     node tools/make-og-covers.mjs
   Salida versionada: el sitio la referencia como imagen social real. */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, '..', 'assets', 'og');
await fs.mkdir(outDir, { recursive: true });
const logo = 'data:image/jpeg;base64,' + (await fs.readFile(path.join(root, '..', 'assets', 'logo.jpg'))).toString('base64');

const covers = [
  { lang: 'es', title: 'El sistema completo para pizzerías', sub: 'Tienda online con tu marca · delivery · panel en vivo · agente IA · pagos propios', tag: 'Prueba 30 días gratis · sin tarjeta' },
  { lang: 'en', title: 'The complete system for pizzerias', sub: 'Branded online store · delivery · live dashboard · AI order agent · your own payments', tag: '30-day free trial · no card' },
  { lang: 'pt', title: 'O sistema completo para pizzarias', sub: 'Loja online com sua marca · entrega · painel ao vivo · agente IA · pagamentos próprios', tag: 'Teste grátis por 30 dias · sem cartão' }
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const cover of covers) {
  const html = `<!DOCTYPE html><html lang="${cover.lang}"><head><meta charset="utf-8"><style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { width:1200px; height:630px; overflow:hidden; font-family:'Segoe UI', system-ui, sans-serif;
      background:linear-gradient(135deg,#FFA723 0%,#FF6B35 55%,#F04E12 100%); color:#17130E;
      display:flex; flex-direction:column; justify-content:center; padding:0 84px; position:relative; }
    .blob { position:absolute; border-radius:50%; background:rgba(255,255,255,.14); }
    .b1 { width:520px; height:520px; right:-160px; top:-200px; }
    .b2 { width:340px; height:340px; right:120px; bottom:-180px; }
    .brand { display:flex; align-items:center; gap:22px; margin-bottom:34px; }
    .brand img { width:92px; height:92px; border-radius:26px; box-shadow:0 10px 30px rgba(23,19,14,.28); }
    .brand b { font-size:44px; letter-spacing:-.02em; }
    .brand b span { color:#fff; }
    h1 { font-size:64px; line-height:1.08; letter-spacing:-.025em; max-width:880px; margin-bottom:26px; }
    p { font-size:26px; font-weight:600; max-width:860px; margin-bottom:34px; color:#3D1503; }
    .tag { display:inline-block; align-self:flex-start; background:#17130E; color:#FFF3E6;
      font-size:24px; font-weight:800; padding:16px 30px; border-radius:999px; }
  </style></head><body>
    <div class="blob b1"></div><div class="blob b2"></div>
    <div class="brand"><img src="${logo}" alt=""><b>PizzaGo<span>!</span> System</b></div>
    <h1>${cover.title}</h1>
    <p>${cover.sub}</p>
    <span class="tag">${cover.tag}</span>
  </body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  const out = path.join(outDir, `og-${cover.lang}.jpg`);
  await page.screenshot({ path: out, type: 'jpeg', quality: 90, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  console.log('og cover:', path.relative(process.cwd(), out));
}
await browser.close();
