/* Genera el set de favicon y la versión WebP del logo a partir de assets/logo.jpg
   (canvas en Chromium). Uso: node tools/make-favicons.mjs */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = 'data:image/jpeg;base64,' + (await fs.readFile(path.join(root, 'assets', 'logo.jpg'))).toString('base64');

const browser = await chromium.launch();
const page = await browser.newPage();
const png = await page.evaluate(async (dataUrl) => {
  const img = new Image();
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = dataUrl; });
  const canvas = size => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/png');
  };
  const webp = size => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    c.getContext('2d').drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/webp', 0.9);
  };
  return {
    16: canvas(16), 32: canvas(32), 48: canvas(48), 180: canvas(180),
    webp512: webp(512), webp192: webp(192)
  };
}, logo);

const dataUrlBytes = dataUrl => Buffer.from(dataUrl.split(',')[1], 'base64');
await fs.mkdir(path.join(root, 'assets', 'icons'), { recursive: true });
for (const size of [16, 32, 48, 180]) {
  const name = size === 180 ? 'apple-touch-icon.png' : `favicon-${size}.png`;
  await fs.writeFile(path.join(root, 'assets', 'icons', name), dataUrlBytes(png[size]));
  console.log('icon:', name);
}
await fs.writeFile(path.join(root, 'assets', 'logo.webp'), dataUrlBytes(png.webp512));
console.log('logo:', 'assets/logo.webp', (dataUrlBytes(png.webp512).length / 1024).toFixed(0) + 'KB (antes 456KB)');

/* favicon.ico empaquetando el PNG de 32 (formato ICO admite PNG embebido) */
const png32 = dataUrlBytes(png[32]);
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
const entry = Buffer.alloc(16);
entry.writeUInt8(32, 0); entry.writeUInt8(32, 1); entry.writeUInt8(0, 2); entry.writeUInt8(0, 3);
entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(png32.length, 8); entry.writeUInt32LE(22, 12);
await fs.writeFile(path.join(root, 'assets', 'icons', 'favicon.ico'), Buffer.concat([header, entry, png32]));
console.log('icon: favicon.ico');
await browser.close();
