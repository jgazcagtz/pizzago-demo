import configHandler from '../server/config.js';
import checkout from '../server/checkout.js';
import integrations from '../server/integrations.js';
import webhooks from '../server/webhooks.js';
import aiChat from '../server/ai-chat.js';
import telegram from '../server/telegram.js';
import telegramSetup from '../server/tg-setup.js';
import leads from '../server/leads.js';
import download from '../server/download-code.js';
import legacy from '../server/plan-checkout.js';
export const config = { api: { bodyParser: false } };
export const maxDuration = 60;
const handlers = { config: configHandler, checkout, integrations, webhooks, 'ai-chat': aiChat, telegram, 'tg-setup': telegramSetup, leads, 'download-code': download, 'paypal-webhook': webhooks, 'paypal-capture': legacy, 'plan-checkout': legacy, 'code-checkout': legacy };
export default async function handler(req, res) {
  const endpoint = req.query?.endpoint;
  if (typeof endpoint !== 'string' || !/^[a-z-]+$/.test(endpoint)) return res.status(400).json({ error: 'invalid_endpoint' });
  const target = Object.hasOwn(handlers, endpoint) ? handlers[endpoint] : null;
  if (!target) return res.status(404).json({ error: 'not_found' });
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = []; let length = 0;
    for await (const chunk of req) { length += chunk.length; if (length > 1000000) return res.status(413).json({ error: 'request_too_large' }); chunks.push(chunk); }
    req.rawBody = Buffer.concat(chunks);
    if (['webhooks', 'paypal-webhook'].includes(endpoint)) req.body = req.rawBody;
    else if (req.rawBody.length) { try { req.body = JSON.parse(req.rawBody.toString('utf8')); } catch { return res.status(400).json({ error: 'invalid_json' }); } }
    else req.body = {};
  }
  return target(req, res);
}
