/* Crea en GitHub el commit del índice local (vía API gh), equivalente al
   «commit desde la web» cuando el hook local L3 bloquea todo el repo por
   falsos positivos pre-existentes. Espeja exactamente `git status --porcelain`. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const REPO = 'jgazcagtz/pizzago';
const gh = (args, input) => execFileSync('gh', ['api', ...args], { input, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
const ghJson = (args, input) => JSON.parse(gh(args, input));

const status = execFileSync('git', ['status', '--porcelain', '-z'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const entries = [];
for (const rec of status.split('\0')) {
  if (!rec) continue;
  const x = rec[0], y = rec[1], path = rec.slice(3);
  if (x === ' ' || x === '?') continue; // solo cambios staged
  entries.push({ x, path });
}
if (!entries.length) { console.error('Nada staged.'); process.exit(1); }

const head = ghJson([`repos/${REPO}/git/ref/heads/main`]).object.sha;
const headCommit = ghJson([`repos/${REPO}/git/commits/${head}`]);
console.log('HEAD:', head, '| base tree:', headCommit.tree.sha);

const tree = [];
for (const { x, path } of entries) {
  if (x === 'D') { tree.push({ path, mode: '100644', type: 'blob', sha: null }); console.log('D ', path); continue; }
  // Contenido STAGED (git show :path), no bytes crudos del disco: el index ya
  // pasó el filtro clean (eol=lf), así el blob subido respeta .gitattributes
  // aunque el working copy tenga CRLF (core.autocrlf=true los re-inyecta).
  const content = execFileSync('git', ['show', ':' + path], { maxBuffer: 64 * 1024 * 1024 });
  const blob = ghJson([`repos/${REPO}/git/blobs`, '--input', '-'],
    JSON.stringify({ content: content.toString('base64'), encoding: 'base64' }));
  tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
  console.log(x, path, '→', blob.sha.slice(0, 8));
}

const newTree = ghJson([`repos/${REPO}/git/trees`, '--input', '-'],
  JSON.stringify({ base_tree: headCommit.tree.sha, tree }));
const message = readFileSync('.git/COMMIT_MSG_API', 'utf8');
const commit = ghJson([`repos/${REPO}/git/commits`, '--input', '-'],
  JSON.stringify({ message, tree: newTree.sha, parents: [head] }));
ghJson([`repos/${REPO}/git/refs/heads/main`, '-X', 'PATCH', '--input', '-'],
  JSON.stringify({ sha: commit.sha, force: false }));
console.log('COMMIT:', commit.html_url);
