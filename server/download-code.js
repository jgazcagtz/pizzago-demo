import { promises as fs } from 'node:fs';
import crypto from 'node:crypto';
import { fsCas } from '../lib/firestore.js';
import { AppError, safeError } from '../lib/errors.js';
import { withDeadline } from '../lib/deadline.js';
import { consumeQuota, hashKey } from '../lib/ai.js';
import { clientIp } from './_shared.js';
export const maxDuration = 30;
export async function claimDownload(token) {
  return fsCas(['codeSales', token], sale => {
    if (!sale) throw new AppError('purchase_not_found', 404);
    if (['revoked','refunded','disputed'].includes(sale.status)) throw new AppError('download_revoked', 410);
    const downloads = Number(sale.downloads || 0), max = Number(sale.maxDownloads || 15);
    if (!Number.isSafeInteger(downloads) || !Number.isSafeInteger(max) || max < 1 || downloads >= max) throw new AppError('download_limit_reached', 410);
    return { downloads: downloads + 1, lastDownloadAt: new Date() };
  });
}
async function handler(req, res) {
  res.setHeader('Cache-Control','no-store'); res.setHeader('Referrer-Policy','no-referrer');
  try {
    if (req.method !== 'GET') throw new AppError('method_not_allowed',405);
    // Cuota durable por IP (10/día): el límite por venta no basta para frenar
    // descargas masivas de un mismo origen; el conteo sobrevive instancias.
    await consumeQuota('download-ip:' + hashKey(clientIp(req)), 10, 24 * 3600000);
    const token = String(req.query?.token || '');
    if (!/^[a-f0-9]{40}$/.test(token)) throw new AppError('invalid_download_token');
    // A module-relative literal also lets Vercel's file tracer identify the private asset.
    const zipPath = new URL('../api/pizzago-source.zip', import.meta.url);
    let zip;
    try { zip = await fs.readFile(zipPath); } catch { throw new AppError('source_package_unavailable',503); }
    const sale = await claimDownload(token);
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition','attachment; filename="pizzago-system-v2.zip"');
    res.setHeader('Content-Length',String(zip.length));
    res.setHeader('X-Content-SHA256',crypto.createHash('sha256').update(zip).digest('hex'));
    res.setHeader('X-Downloads-Remaining',String(sale.maxDownloads - sale.downloads));
    return res.status(200).end(zip);
  } catch (e) { return safeError(res,e); }
}
export default withDeadline(handler,27000);
