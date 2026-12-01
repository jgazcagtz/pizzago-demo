/* Proxy de desarrollo hacia el agente (agent.pizzago.online).
   Solo lo registra tools/dev-server.js: api/route.js NO lo expone en
   producción, donde el widget habla directo con el agente (CORS por origen).
   Sin este proxy, probar el chat en localhost es imposible: el agente
   rechaza el preflight de http://localhost:3000. */

const UPSTREAMS = {
  chat: 'https://agent.pizzago.online/chat',
  lead: 'https://agent.pizzago.online/lead'
};

export default async function agentChat(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method_not_allowed' }); }
  const target = UPSTREAMS[req.query?.to || 'chat'] || null;
  if (!target) return res.status(404).json({ error: 'not_found' });
  try {
    const upstream = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    const text = await upstream.text();
    res.status(upstream.status).setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
    return res.send(text);
  } catch {
    return res.status(502).json({ error: 'agent_unreachable' });
  }
}
