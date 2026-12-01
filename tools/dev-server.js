import http from 'node:http';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env.local')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

const PUBLIC_FILES = new Set(['index.html', 'index_en.html', 'index_pt.html', 'tienda.html', 'admin.html', 'kb.html', 'employee.html', 'setup.html', 'privacy.html', '404.html', 'analytics.js',
  'styles.css', 'admin.css', 'config.js', 'core.js', 'icons.js', 'menu-data.js', 'script.js', 'admin-i18n.js', 'admin.js', 'chat.js', 'landing-checkout.js', 'scroll-fx.js', 'scroll-fx.css',
  'manifest.webmanifest', 'manifest.json', 'sw.js', 'robots.txt', 'sitemap.xml', 'feed.xml', 'llms.txt', 'llms-full.txt']);
const BLOG_FILE = /^blog\/[\w-]+(?:\/index)?\.html$/;
const API_ROUTES = new Set(['config', 'checkout', 'integrations', 'webhooks', 'ai-chat', 'telegram', 'tg-setup', 'leads',
  'paypal-capture', 'paypal-webhook', 'plan-checkout', 'code-checkout', 'download-code', 'agent-chat']);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const ASSET_EXTENSIONS = new Set(['.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.ico', '.woff', '.woff2', '.ttf']);

function respond(res, code, text) {
  if (res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

async function readBody(req, limit = 1024 * 1024) {
  const chunks = []; let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) { const error = new Error('request_too_large'); error.status = 413; throw error; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decorateResponse(res) {
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (name, value) => setHeader(name, name.toLowerCase() === 'cache-control' ? 'no-store' : value);
  res.setHeader('Cache-Control', 'no-store');
  res.status = status => { res.statusCode = status; return res; };
  res.json = value => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); return res; };
  res.send = value => { if (typeof value === 'object' && !Buffer.isBuffer(value)) return res.json(value); res.end(value); return res; };
  res.redirect = (status, destination) => { if (typeof status === 'string') { destination = status; status = 302; }
    res.statusCode = status; res.setHeader('Location', destination); res.end(); return res; };
}

export function createDevServer() {
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Avoid exposing an authenticated local API through DNS rebinding or another host name.
    const host = String(req.headers.host || '').split(':')[0];
    if (!['localhost', '127.0.0.1', '['].includes(host)) return respond(res, 403, 'Local host required');
    let url, pathname;
    try { url = new URL(req.url, 'http://localhost'); pathname = decodeURIComponent(url.pathname); }
    catch { return respond(res, 400, 'Invalid URL'); }
    if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').some(p => p === '..' || p.startsWith('.'))) return respond(res, 404, 'Not found');
    try {
      if (pathname.startsWith('/api/')) {
        const route = pathname.slice(5).replace(/\.js$/, '');
        if (!API_ROUTES.has(route)) return respond(res, 404, 'Not found');
        const entry = path.join(ROOT, 'server', route + '.js');
        try { await fs.access(entry); } catch { return respond(res, 404, 'Not found'); }
        req.query = Object.fromEntries(url.searchParams);
        req.cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map(value => value.trim().split(/=(.*)/s)).filter(([key]) => key));
        req.rawBody = await readBody(req);
        req.body = req.rawBody;
        if (req.rawBody.length && String(req.headers['content-type'] || '').includes('application/json')) {
          try { req.body = JSON.parse(req.rawBody.toString('utf8')); }
          catch { return respond(res, 400, 'Invalid JSON'); }
        }
        decorateResponse(res);
        const module = await import(pathToFileURL(entry).href);
        if (module.config?.api?.bodyParser === false) req.body = req.rawBody;
        await module.default(req, res);
        if (!res.writableEnded) res.end();
        return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return respond(res, 405, 'Method not allowed'); }
      let relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      // Clean URLs: una ruta sin extensión resuelve a <ruta>.html (raíz y posts)
      // o a <ruta>/index.html (índices del blog), siempre dentro de la allowlist.
      const isAllowed = rel => PUBLIC_FILES.has(rel) ||
        (rel.startsWith('assets/') && ASSET_EXTENSIONS.has(path.extname(rel).toLowerCase())) ||
        BLOG_FILE.test(rel);
      let candidates = [relative];
      if (!path.extname(relative)) {
          candidates = relative.includes('/')
              ? [relative + '.html', relative.replace(/\/+$/, '') + '/index.html']
              : [relative === 'blog' ? 'blog/index.html' : relative + '.html'];
      }
      candidates = candidates.filter(isAllowed);
      let actual = null;
      for (const candidate of candidates) {
          try {
              const resolved = await fs.realpath(path.resolve(ROOT, candidate));
              if (resolved.startsWith(ROOT + path.sep) && (await fs.stat(resolved)).isFile()) { actual = resolved; break; }
          } catch { /* probar el siguiente candidato */ }
      }
      if (!actual) {
        // Paridad con Vercel: las rutas desconocidas sirven el 404 de marca.
        const branded = path.resolve(ROOT, '404.html');
        try {
          const stat = await fs.stat(branded);
          res.writeHead(404, { 'Content-Type': MIME['.html'], 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
          if (req.method === 'HEAD') return res.end(); else return createReadStream(branded).pipe(res);
        } catch { return respond(res, 404, 'Not found'); }
      }
      const stat = await fs.stat(actual);
      // config.js local: el chat habla con el proxy same-origen (/api/agent-chat)
      // porque el agente rechaza el preflight CORS de http://localhost. Producción
      // (Vercel) sirve config.js sin tocar.
      if (relative === 'config.js') {
        const patched = (await fs.readFile(actual, 'utf8'))
          .replace(/(chat:\s*\{[^}]*endpoint:\s*)"[^"]*"/, '$1"/api/agent-chat?to=chat", leadEndpoint: "/api/agent-chat?to=lead"');
        res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
        if (req.method === 'HEAD') return res.end();
        return res.end(patched);
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(actual).toLowerCase()] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') res.end(); else createReadStream(actual).pipe(res);
    } catch (error) {
      if (error.code === 'ENOENT') return respond(res, 404, 'Not found');
      // Never echo credential-bearing upstream exceptions or environment values.
      console.error('Local request failed:', req.method, pathname, error.code || error.name);
      respond(res, error.status === 413 ? 413 : 500, error.status === 413 ? 'Request too large' : 'Local API unavailable; check configuration');
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  createDevServer().listen(port, '127.0.0.1', () => console.log(`PizzaGo local: http://localhost:${port} (restart after API changes)`));
}
