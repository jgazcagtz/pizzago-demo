import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['.git', '.vercel', '.mimosa', '.playwright-cli', 'node_modules', 'output', '.codex']);
let checked = 0, failed = 0;

function check(code, name, module = false) {
  const result = spawnSync(process.execPath, ['--check', ...(module ? ['--input-type=module'] : [])], { input: code, encoding: 'utf8', cwd: ROOT });
  checked++;
  if (result.status !== 0) { failed++; console.error(name + '\n' + (result.stderr || result.error?.message || 'Syntax check failed')); }
}

async function walk(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name) || entry.isSymbolicLink()) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { await walk(file); continue; }
    const relative = path.relative(ROOT, file);
    if (/\.(m?js|cjs)$/.test(entry.name)) {
      const code = await fs.readFile(file, 'utf8');
      check(code, relative, !entry.name.endsWith('.cjs'));
    } else if (entry.name.endsWith('.html')) {
      const html = await fs.readFile(file, 'utf8'); let index = 0;
      for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        index++;
        if (/\bsrc\s*=/.test(match[1])) continue;
        const type = match[1].match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1] || '';
        if (type && !['module', 'text/javascript', 'application/javascript'].includes(type.toLowerCase())) continue;
        check(match[2], `${relative}:inline-script-${index}`, type === 'module');
      }
    } else if (entry.name.endsWith('.json') && !['package-lock.json'].includes(entry.name)) {
      try { JSON.parse(await fs.readFile(file, 'utf8')); checked++; }
      catch (error) { failed++; console.error(relative + ': invalid JSON: ' + error.message); }
    }
  }
}

await walk(ROOT);
console.log(`${checked} JavaScript/inline-script/JSON checks; ${failed} failures`);
if (failed) process.exitCode = 1;
