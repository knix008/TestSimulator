// Prints the text keys the sources use that the dictionaries lack (literal keys, and dynamic prefixes).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const src = path.resolve('src');
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const f = path.join(d, n); if (statSync(f).isDirectory()) { if (!['i18n', 'runtime', 'protocols', 'codegen', 'convert'].includes(n)) walk(f); } else if (n.endsWith('.js')) files.push(f); } };
walk(src);
const { collectKeys } = await import(pathToFileURL(path.resolve('scripts/i18n-check.mjs')).href);
const { used, prefixes } = collectKeys(files);
globalThis.document = undefined;
const ko = (await import(pathToFileURL(path.resolve('src/i18n/ko.js')).href)).default;
const base = (await import(pathToFileURL(path.resolve('src/i18n/base-texts.js')).href)).ko;
let app = {};
for (const f of ['src/i18n/app-texts.js', 'src/i18n/more-texts.js']) try { const s = readFileSync(f, 'utf8'); for (const m of s.matchAll(/'([a-zA-Z0-9_.-]+)':\s*\[/g)) app[m[1]] = 1; } catch { /* none */ }
const have = new Set([...Object.keys(ko), ...Object.keys(base), ...Object.keys(app)]);
const missing = [...used].filter((k) => !have.has(k)).sort();
console.log(missing.join('\n'));
console.error(`missing ${missing.length}; dynamic prefixes: ${[...prefixes].sort().join(' ')}`);
