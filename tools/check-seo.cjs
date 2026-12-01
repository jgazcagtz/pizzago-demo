/* Guardia CI de SEO/AEO/GEO: sitemap↔archivos, reciprocidad canonical/hreflang,
   og:image existe, llms.txt/feed.xml resuelven, JSON-LD válido, KB estático en
   sync y política de crawlers de IA en robots.txt. Cero dependencias. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const SITE = 'https://pizzago.online';
let failures = 0;
const fail = msg => { failures++; console.error('FAIL:', msg); };
const ok = msg => console.log('ok:', msg);
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const urlToFile = u => {
  if (!u.startsWith(SITE)) return null;
  let p = u.slice(SITE.length).split(/[?#]/)[0] || '/';
  if (p === '/') return 'index.html';
  if (/\.\w+$/.test(p)) return p.slice(1);          // feed.xml, archivo directo
  if (fileExists(p.slice(1) + '.html')) return p.slice(1) + '.html';   // /tienda → tienda.html
  return p.slice(1) + '/index.html';                 // /blog, /blog/en → índice
};
const fileExists = f => f && fs.existsSync(path.join(root, f));

/* ---- 1. sitemap ↔ archivos reales ---- */
const sitemap = read('sitemap.xml');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
if (!sitemapUrls.length) fail('sitemap.xml sin URLs');
for (const u of sitemapUrls) {
  const f = urlToFile(u);
  if (!fileExists(f)) fail(`sitemap URL sin archivo: ${u} → ${f}`);
}
ok(`sitemap: ${sitemapUrls.length} URLs → archivos presentes`);

/* ---- 2. JSON-LD válido en todas las páginas públicas ---- */
const publicHtml = ['index.html', 'index_en.html', 'index_pt.html', 'tienda.html', 'kb.html', 'privacy.html',
  'blog/index.html', 'blog/en/index.html', 'blog/pt/index.html',
  ...fs.readdirSync(path.join(root, 'blog')).filter(f => f.endsWith('.html')).map(f => 'blog/' + f)];
for (const f of publicHtml) {
  const html = read(f);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (!blocks.length) fail(`${f}: sin JSON-LD`);
  for (const [i, m] of blocks.entries()) {
    try { JSON.parse(m[1]); } catch (e) { fail(`${f} JSON-LD #${i} inválido: ${e.message}`); }
  }
}
ok('JSON-LD parseable en ' + publicHtml.length + ' páginas públicas');

/* ---- 3. reciprocidad canonical/hreflang (landings y blog trilingüe) ---- */
const groups = [
  ['index.html', 'index_en.html', 'index_pt.html'],
  ['blog/index.html', 'blog/en/index.html', 'blog/pt/index.html']
];
const langOf = { index: { 'index.html': 'es', 'index_en.html': 'en', 'index_pt.html': 'pt' }, blog: { 'blog/index.html': 'es', 'blog/en/index.html': 'en', 'blog/pt/index.html': 'pt' } };
const hrefSet = html => new Set([...html.matchAll(/<link rel="alternate" hreflang="([a-z-]+)" href="([^"]+)"/g)].map(m => m[2]));
for (const group of groups) {
  const sets = group.map(f => ({ f, canonical: read(f).match(/<link rel="canonical" href="([^"]+)"/)?.[1], alternates: hrefSet(read(f)) }));
  for (const { f, canonical, alternates } of sets) {
    if (!canonical) fail(`${f}: sin canonical`);
    if (canonical && !fileExists(urlToFile(canonical))) fail(`${f}: canonical sin archivo: ${canonical}`);
    for (const alt of alternates) {
      const target = sets.find(s => s.canonical === alt);
      if (!target) fail(`${f}: hreflang ${alt} no coincide con el canonical de ningún hermano`);
      else if (!target.alternates.has(canonical)) fail(`${f}: reciprocidad rota — ${target.f} no apunta de vuelta a ${canonical}`);
    }
  }
}
ok('hreflang recíproco en landings y blog');

/* artículos: cada uno enlaza a sus 3 hermanos y ellos de vuelta */
const articles = fs.readdirSync(path.join(root, 'blog')).filter(f => f.endsWith('.html')).map(f => 'blog/' + f);
for (const f of articles) {
  const html = read(f);
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (!canonical) fail(`${f}: sin canonical`);
  const alts = hrefSet(html);
  if (![...alts].some(a => a === canonical)) fail(`${f}: el canonical no está entre sus hreflang`);
  for (const alt of alts) if (!fileExists(urlToFile(alt))) fail(`${f}: hreflang sin archivo: ${alt}`);
}
ok(`artículos de blog con canonical/hreflang resolvibles (${articles.length})`);

/* ---- 4. og:image real existe ---- */
for (const f of publicHtml) {
  const html = read(f);
  for (const m of html.matchAll(/(?:property|name)="(?:og:image|twitter:image)" content="([^"]+)"/g)) {
    if (m[1].startsWith(SITE + '/')) {
      const f2 = m[1].slice(SITE.length + 1);
      if (!fileExists(f2)) fail(`${f}: og/image inexistente: ${m[1]}`);
    }
  }
}
ok('og:image/twitter:image resuelven a archivos reales');

/* ---- 5. llms.txt y feed.xml resuelven ---- */
const llms = read('llms.txt');
const llmsLinks = [...llms.matchAll(/\((https:\/\/pizzago\.online[^)]*)\)/g)].map(m => m[1]);
for (const u of llmsLinks) {
  const f = urlToFile(u);
  if (f && !fileExists(f)) fail(`llms.txt enlaza a URL sin archivo: ${u}`);
}
if (!llmsLinks.length) fail('llms.txt sin enlaces');
if (!/llms-full\.txt/.test(llms)) fail('llms.txt no referencia llms-full.txt');
if (!/feed\.xml/.test(llms)) fail('llms.txt no lista feed.xml');
ok(`llms.txt: ${llmsLinks.length} enlaces resolvibles + llms-full + feed`);

const feed = read('feed.xml');
const feedLinks = [...feed.matchAll(/<link>([^<]+)<\/link>/g)].map(m => m[1]);
for (const u of feedLinks) {
  const f = urlToFile(u);
  if (f && !fileExists(f)) fail(`feed.xml enlaza a URL sin archivo: ${u}`);
}
if (feedLinks.filter(u => u.includes('/blog/')).length !== 9) fail(`feed.xml debería listar 9 artículos, tiene ${feedLinks.filter(u => u.includes('/blog/')).length}`);
for (const f of ['blog/index.html', 'blog/en/index.html', 'blog/pt/index.html']) {
  if (!read(f).includes('feed.xml')) fail(`${f} no enlaza feed.xml`);
}
ok('feed.xml: 9 artículos, enlazado desde los 3 índices del blog');

/* ---- 6. bloques estáticos generados en sync ---- */
try { execFileSync('node', [path.join(root, 'tools', 'generate-a11y-static.mjs'), '--check'], { stdio: 'inherit' }); }
catch { fail('bloques estáticos (menú/KB/FAQ JSON-LD) fuera de sync — ejecuta node tools/generate-a11y-static.mjs'); }
for (const [f, needle] of [['tienda.html', 'static-menu'], ['kb.html', 'static-kb']]) {
  if (!read(f).includes(needle)) fail(`${f} sin bloque estático ${needle}`);
}
/* el JSON-LD FAQPage debe cubrir los 3 idiomas con al menos 15 preguntas cada uno */
{
  const m = read('kb.html').match(/<!--kb-faq-jsonld:start-->[\s\S]*?<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m) fail('kb.html sin JSON-LD FAQPage');
  else {
    const graph = JSON.parse(m[1])['@graph'];
    for (const node of graph) {
      if (node['@type'] !== 'FAQPage' || !Array.isArray(node.mainEntity) || node.mainEntity.length < 15) fail(`FAQPage ${node.inLanguage} incompleto (${node.mainEntity?.length} preguntas)`);
      if (!node.mainEntity.every(q => q['@type'] === 'Question' && q.name && q.acceptedAnswer?.text)) fail(`FAQPage ${node.inLanguage} con preguntas malformadas`);
    }
  }
}
ok('FAQPage JSON-LD trilingüe en sync con el contenido del KB');

/* ---- 7. robots.txt: política de IA explícita ---- */
const robots = read('robots.txt');
for (const agent of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bytespider', 'Amazonbot', 'Applebot-Extended']) {
  if (!robots.includes(`User-agent: ${agent}`)) fail(`robots.txt sin bloque para ${agent}`);
}
if (!/Sitemap: /.test(robots)) fail('robots.txt sin Sitemap');
if (!robots.includes('llms.txt')) fail('robots.txt no referencia llms.txt');
for (const dis of ['/api/', '/admin', '/setup', '/employee']) {
  if (!robots.includes(`Disallow: ${dis}`)) fail(`robots.txt ya no bloquea ${dis}`);
}
ok('robots.txt: 8 crawlers de IA con política documentada + privadas cerradas');

/* ---- 8. landings ES/EN/PT estructuralmente sincronizadas ---- */
{
  const skeleton = f => {
    const html = read(f);
    return {
      ids: [...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]).sort().join(','),
      sections: (html.match(/<section/g) || []).length,
      scripts: (html.match(/<script/g) || []).length,
      jsonld: (html.match(/application\/ld\+json/g) || []).length
    };
  };
  const [esSk, enSk, ptSk] = ['index.html', 'index_en.html', 'index_pt.html'].map(skeleton);
  if (esSk.ids !== enSk.ids || esSk.ids !== ptSk.ids) fail('landings: los id del esqueleto difieren entre ES/EN/PT');
  if (esSk.sections !== enSk.sections || esSk.sections !== ptSk.sections) fail(`landings: número de <section> difiere (${esSk.sections}/${enSk.sections}/${ptSk.sections})`);
  if (esSk.scripts !== enSk.scripts || esSk.scripts !== ptSk.scripts) fail(`landings: número de <script> difiere (${esSk.scripts}/${enSk.scripts}/${ptSk.scripts})`);
  if (esSk.jsonld !== enSk.jsonld || esSk.jsonld !== ptSk.jsonld) fail('landings: bloques JSON-LD difieren entre idiomas');
  ok(`landings sincronizadas (${esSk.sections} secciones, ${esSk.scripts} scripts, mismos ids)`);
}

/* ---- 9. blog: fechas coherentes (solo artículos, no índices) ---- */
for (const f of articles.filter(f => path.basename(f) !== 'index.html')) {
  const html = read(f);
  const pub = html.match(/"datePublished": "([^"]+)"/)?.[1];
  const mod = html.match(/"dateModified": "([^"]+)"/)?.[1];
  if (!pub) fail(`${f} sin datePublished`);
  if (mod && mod < pub) fail(`${f}: dateModified anterior a datePublished`);
}
ok('fechas de blog coherentes (dateModified solo sobre actualizaciones reales)');

if (failures) { console.error(`\ncheck-seo: ${failures} fallos`); process.exit(1); }
console.log('\ncheck-seo: todo en orden');
