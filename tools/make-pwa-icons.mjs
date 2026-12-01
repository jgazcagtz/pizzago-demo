/* Genera los iconos PWA (assets/icons/icon-192.png, icon-512.png) a partir
   del logo sobre fondo de marca. Uso: node tools/make-pwa-icons.mjs */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'assets', 'icons');
await fs.mkdir(outDir, { recursive: true });
const logo = 'data:image/jpeg;base64,' + (await fs.readFile(path.join(root, 'assets', 'logo.jpg'))).toString('base64');

const browser = await chromium.launch();
for (const size of [192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<!DOCTYPE html><html><head><style>
    * { margin:0; padding:0; } body { width:${size}px; height:${size}px; overflow:hidden;
    background:linear-gradient(135deg,#FFA723 0%,#FF6B35 55%,#F04E12 100%);
    display:flex; align-items:center; justify-content:center; }
    img { width:${Math.round(size * 0.72)}px; height:${Math.round(size * 0.72)}px;
    border-radius:${Math.round(size * 0.18)}px; box-shadow:0 ${size / 48}px ${size / 16}px rgba(23,19,14,.3); }
  </style></head><body><img src="${logo}" alt=""></body></html>`, { waitUntil: 'load' });
  const out = path.join(outDir, `icon-${size}.png`);
  await page.screenshot({ path: out, type: 'png', clip: { x: 0, y: 0, width: size, height: size } });
  console.log('icon:', path.relative(process.cwd(), out));
  await page.close();
}
await browser.close();
