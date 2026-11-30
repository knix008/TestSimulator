// Lists icon names used in src that no icon module defines.
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.argv[2] ?? 'src');
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(root);
const used = new Set();
const defined = new Set();
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\bicon\(\s*'([A-Za-z0-9-]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/\bicon:\s*'([A-Za-z0-9-]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/glyph:\s*'([A-Za-z0-9-]+)'/g)) used.add(m[1]);
  if (/icons|ICONS|registerIcons/.test(f) || /registerIcons/.test(s)) for (const m of s.matchAll(/^\s{2}'?([A-Za-z0-9-]+)'?:\s*(?:'<|`|sym\(|label\(|[A-Z_]+[,+])/gm)) defined.add(m[1]);
}
const missing = [...used].filter((n) => !defined.has(n)).sort();
console.log(JSON.stringify({ used: used.size, defined: defined.size, missing }, null, 0));
