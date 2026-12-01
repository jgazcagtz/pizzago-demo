import checkout from './checkout.js';
export default function handler(req, res) {
  if (!req.body?.action && !req.query?.attemptId) return res.status(409).json({ error: 'checkout_upgrade_required', message: 'Refresh this page before starting a payment. Contact support for an older completed purchase.' });
  return checkout(req, res);
}
