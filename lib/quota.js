import crypto from 'node:crypto';
import { AppError } from './errors.js';
import { fsRead, fsCommit } from './firestore.js';

// Keep the original private collection so quota documents and its TTL remain compatible.
export async function consumeQuota(key, maximum, windowMs, deps = {}) {
  const read = deps.read || fsRead, commit = deps.commit || fsCommit;
  const now = deps.now ?? Date.now(), bucket = Math.floor(now / windowMs);
  const path = ['aiQuotas', crypto.createHash('sha256').update(key + ':' + bucket).digest('hex')];
  for (let attempt = 0; attempt < 5; attempt++) {
    const prev = await read(path);
    if ((prev?.count || 0) >= maximum) throw new AppError('too_many_requests', 429);
    const data = { count: (prev?.count || 0) + 1, expiresAt: new Date((bucket + 2) * windowMs) };
    try { await commit([{ path, data, ...(prev ? { updateTime: prev._updateTime } : { create: true }) }]); return; }
    catch (e) { if (![409, 412].includes(e?.status)) throw e; }
  }
  throw new AppError('quota_busy', 503);
}
