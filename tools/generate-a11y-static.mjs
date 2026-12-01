/* Genera el contenido estático para rastreadores sin JavaScript y lo inyecta
   entre marcadores en tienda.html y kb.html:
     - tienda.html: <noscript> con el menú semilla (menu-data.js).
     - kb.html:     <noscript> con el KB semántico + JSON-LD FAQPage (ES/EN/PT).
   Uso:  node tools/generate-a11y-static.mjs          (inyecta)
         node tools/generate-a11y-static.mjs --check  (verifica drift, CI) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = html => String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/* ---- cargar menu-data.js y el objeto KB de kb.html en un sandbox ---- */
function loadSeed(file, returnExpr) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  return new Function(src + `\nreturn (${returnExpr});`)();
}

const { MENU_CATEGORIES, MENU_ITEMS } = loadSeed('menu-data.js', '{ MENU_CATEGORIES, MENU_ITEMS }');

const kbSlice = (() => {
  const html = fs.readFileSync(path.join(root, 'kb.html'), 'utf8');
  const start = html.indexOf('const KB = {');
  const end = html.indexOf('/* ---------- render ---------- */');
  return new Function(html.slice(start, end) + '\nreturn KB;')();
})();

/* ---- tienda: menú semilla ---- */
function tiendaNoscript() {
  const catName = id => (MENU_CATEGORIES.find(c => c.id === id) || {}).name || id;
  const byCat = MENU_CATEGORIES.map(c => ({ ...c, items: MENU_ITEMS.filter(i => i.cat === c.id) })).filter(c => c.items.length);
  const item = it => {
    const price = it.sizes?.length
      ? `Desde ${(Math.min(...it.sizes.map(s => s.price))).toFixed(0)} MXN (${it.sizes.map(s => `${esc(s.name)} $${Number(s.price).toFixed(0)}`).join(', ')})`
      : `${Number(it.price).toFixed(0)} MXN`;
    const names = [it.nameEn && `EN: ${esc(it.nameEn)}`, it.namePt && `PT: ${esc(it.namePt)}`].filter(Boolean).join(' · ');
    return `      <article>
        <h3>${esc(it.name)}${it.badge === 'popular' ? ' — popular' : it.badge === 'nuevo' ? ' — nuevo' : it.badge === 'oferta' ? ' — oferta' : it.badge === 'veggie' ? ' — veggie' : ''}</h3>
        <p>${esc(it.desc || '')}${names ? '</p>\n        <p><small>' + names + '</small>' : ''}</p>
        <p><b>${price}</b></p>
      </article>`;
  };
  return `<!-- Generado por tools/generate-a11y-static.mjs — no editar a mano. -->
  <noscript>
  <section id="static-menu" aria-label="Menú PizzaGo (versión estática)">
    <h2>Menú PizzaGo! — pizzería demo (pickup y delivery)</h2>
    <p>PizzaGo! es el software de pedidos para pizzerías. Esta tienda de demostración muestra el menú de ejemplo; los precios están en pesos mexicanos (MXN). Con JavaScript activo puedes pedir en línea; sin JavaScript, este es el catálogo estático.</p>
${byCat.map(c => `    <section>\n      <h3>${esc(c.name)}</h3>\n${c.items.map(item).join('\n')}\n    </section>`).join('\n')}
    <h2>Sucursales</h2>
    <p>Demo Centro — Av. Siempre Viva 742, Centro · Lun–Dom 12:00–22:30 · delivery 35 MXN (mínimo 200 MXN)</p>
    <p>Demo Norte — Plaza Norte Local 14, Av. Norte 45 · Lun–Dom 13:00–23:00 · delivery 45 MXN (mínimo 250 MXN)</p>
  </section>
  </noscript>`;
}

/* ---- kb: contenido semántico + FAQPage JSON-LD ---- */
function kbNoscript() {
  const langName = { es: 'Español', en: 'English', pt: 'Português' };
  const langOf = l => `<section aria-label="${langName[l]}">
    <h2>Centro de ayuda PizzaGo — ${langName[l]}${l === 'es' ? '' : ' (summary)'}</h2>
${kbSlice[l].cats.map(c => `    <section>
      <h3>${esc(c.name)} — ${esc(c.sub)}</h3>
${c.items.map(a => `      <article>
        <h4>${esc(a.t)}</h4>
        <p>${esc(plain(a.b).slice(0, 600))}${plain(a.b).length > 600 ? '…' : ''}</p>
      </article>`).join('\n')}
    </section>`).join('\n')}
  </section>`;
  return `<!-- Generado por tools/generate-a11y-static.mjs — no editar a mano. -->
  <noscript>
  <section id="static-kb" aria-label="Centro de ayuda (versión estática)">
    <h2>Ayuda PizzaGo — ES · EN · PT</h2>
${['es', 'en', 'pt'].map(langOf).join('\n')}
  </section>
  </noscript>`;
}

function kbFaqJsonLd() {
  const q = a => ({
    '@type': 'Question',
    name: a.t,
    acceptedAnswer: { '@type': 'Answer', text: plain(a.b).slice(0, 2000) }
  });
  const faq = lang => ({
    '@type': 'FAQPage',
    '@id': `https://pizzago.online/kb#${lang}-faq`,
    inLanguage: lang,
    mainEntity: kbSlice[lang].cats.flatMap(c => c.items.map(q))
  });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': ['es', 'en', 'pt'].map(faq) }, null, 2);
}

/* ---- inyección entre marcadores ---- */
function inject(file, startMark, endMark, content) {
  const p = path.join(root, file);
  const html = fs.readFileSync(p, 'utf8');
  const start = html.indexOf(startMark), end = html.indexOf(endMark);
  if (start === -1 || end === -1 || end < start) throw new Error(`markers missing in ${file}`);
  const next = html.slice(0, start) + startMark + '\n' + content + '\n  ' + endMark + html.slice(end + endMark.length);
  if (check) {
    if (html !== next) { console.error(`DRIFT: ${file} — regenerated static blocks differ. Run: node tools/generate-a11y-static.mjs`); process.exit(1); }
    console.log(`ok: ${file} static blocks in sync`);
  } else {
    fs.writeFileSync(p, next);
    console.log(`injected: ${file} (${content.length} bytes)`);
  }
}

inject('tienda.html', '<!--static-menu:start-->', '<!--static-menu:end-->', tiendaNoscript());
inject('kb.html', '<!--static-kb:start-->', '<!--static-kb:end-->', kbNoscript());
inject('kb.html', '<!--kb-faq-jsonld:start-->', '<!--kb-faq-jsonld:end-->', `<script type="application/ld+json">\n    ${kbFaqJsonLd()}\n    </script>`);
