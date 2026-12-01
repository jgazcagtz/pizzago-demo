import fs from 'node:fs/promises';
import path from 'node:path';
const root = process.cwd(), output = path.join(root, '.build', 'public');
const files = ['index.html','index_en.html','index_pt.html','admin.html','tienda.html','kb.html','privacy.html','setup.html','employee.html','404.html','manifest.webmanifest','sw.js', 'styles.css','admin.css','config.js','core.js','icons.js','menu-data.js','script.js','admin-i18n.js','admin.js','chat.js','analytics.js','landing-checkout.js','scroll-fx.js','scroll-fx.css','robots.txt','sitemap.xml','feed.xml','llms.txt','llms-full.txt'];
// Only this generated directory is cleaned; the application source is never removed.
if (!output.startsWith(root + path.sep) || !output.endsWith(path.join('.build','public'))) throw Error('Invalid output directory');
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
for (const file of files) await fs.copyFile(path.join(root, file), path.join(output, file));
await fs.cp(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true, filter: file => !file.split(path.sep).some(p => p.startsWith('.')) });
await fs.cp(path.join(root, 'blog'), path.join(output, 'blog'), { recursive: true, filter: src => src === path.join(root, 'blog') || (path.extname(src) === '' && !path.basename(src).startsWith('.')) || src.endsWith('.html') });
const zip = await fs.stat(path.join(root, 'api', 'pizzago-source.zip'));
if (zip.size < 1000) throw Error('Source package missing');
console.log(`Static release: ${files.length} public files, assets; source archive ${zip.size} bytes bundled only with the API.`);
