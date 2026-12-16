// The pages' modules under Node: translations, settings, Markdown, icons, menus and the documents.
// Run by `cargo xtask test --only js` (one `@@{json}` line per test).
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const load = (rel) => import(pathToFileURL(join(src, rel)).href);
const read = (p) => readFileSync(p, 'utf8');
const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

function files(dir, filter = () => true, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, filter, out); else if (filter(p)) out.push(p);
  }
  return out;
}

const { DICTIONARIES, t, setLanguage, formatBytes } = await load('i18n.js');
const en = DICTIONARIES.en;
const ko = DICTIONARIES.ko;
const sources = files(src, (p) => p.endsWith('.js') && !p.includes(`${join('src', 'i18n')}`));

await s.test('names: no other X server is named in the code or the documents', () => {
  // Built from pieces, so this file does not name them either.
  const pieces = [['xman', 'ager'], ['xmi', 'ng'], ['vcx', 'srv'], ['moba', 'xterm'], ['x-win', '32'], ['xquar', 'tz'], ['cygwin', '/x']];
  const banned = new RegExp(`\\b(${pieces.map((p) => p.join('')).join('|')})\\b`, 'i');
  const skip = new Set(['target', 'dist', 'release', 'test-results', '.git', 'gen']);
  const text = /\.(js|mjs|rs|toml|json|html|css|md|txt|cmd|sh|py|nsh|svg)$/i;
  const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (!skip.has(name)) walk(p, out); } else if (text.test(name)) out.push(p);
    }
    return out;
  };
  const bad = walk(root).filter((f) => banned.test(read(f))).map((f) => f.slice(root.length + 1));
  assert(!bad.length, bad.join('\n'));
});

await s.test('installer language: the first start opens in it once, and a reload keeps the user\'s later choice', async () => {
  const { applyInstallLanguage, loadSettings, storeSettings, STORAGE_KEY, INSTALL_KEY } = await load('settings.js');
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  assert(applyInstallLanguage(storage, undefined) === false && !store.size, 'nothing handed over');
  assert(applyInstallLanguage(storage, { language: 'fr', token: '1' }) === false, 'only ko and en');
  assert(applyInstallLanguage(storage, { language: 'ko', token: '1' }) === true, 'applied');
  assert(loadSettings(storage).language === 'ko' && store.get(INSTALL_KEY) === '1', 'Korean after installing');
  storeSettings({ ...loadSettings(storage), language: 'en', theme: loadSettings(storage).theme }, storage);
  assert(applyInstallLanguage(storage, { language: 'ko', token: '1' }) === false && loadSettings(storage).language === 'en', 'a reload keeps the choice');
  assert(applyInstallLanguage(storage, { language: 'ko', token: '2' }) === true && loadSettings(storage).language === 'ko', 'a new installation applies again');
  assert(JSON.parse(store.get(STORAGE_KEY)).language === 'ko', 'stored');
});

await s.test('translations: Korean and English have the same keys', () => {
  const a = Object.keys(en).filter((k) => !(k in ko));
  const b = Object.keys(ko).filter((k) => !(k in en));
  assert(!a.length && !b.length, `only English: ${a.join(', ')}; only Korean: ${b.join(', ')}`);
});

await s.test('translations: no empty text and the same {placeholders} in both languages', () => {
  const bad = [];
  for (const [k, v] of Object.entries(en)) {
    if (!String(v).trim() || !String(ko[k] ?? '').trim()) bad.push(`${k} empty`);
    const holes = (x) => [...String(x).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    if (k in ko && holes(v) !== holes(ko[k])) bad.push(`${k}: {${holes(v)}} vs {${holes(ko[k])}}`);
  }
  assert(!bad.length, bad.join('\n'));
});

await s.test('translations: every key the pages use exists', () => {
  const prefixes = new Set(Object.keys(en).map((k) => k.split('.')[0]));
  const missing = new Set();
  for (const f of sources) {
    const text = read(f);
    // Keys in t('…') and in label / tip / title / hint fields always; other dotted strings when their prefix is a key prefix.
    const sure = new Set([...text.matchAll(/\bt\(\s*'([a-zA-Z]+\.[\w.]+)'/g), ...text.matchAll(/\b(?:label|tip|title|hint|desc|labelKey|tipKey):\s*'([a-zA-Z]+\.[\w.]+)'/g)].map((m) => m[1]));
    for (const m of text.matchAll(/['"`]([a-z][a-zA-Z]*\.[a-zA-Z][\w.]*)['"`]/g)) {
      const key = m[1];
      if (!sure.has(key) && (!prefixes.has(key.split('.')[0]) || /\.(js|css|html|md|png|svg|json)$/.test(key))) continue;
      if (!(key in en) && !Object.keys(en).some((k) => k.startsWith(`${key}.`))) missing.add(`${key}  (${f.slice(root.length + 1)})`);
    }
  }
  assert(!missing.size, [...missing].join('\n'));
});

await s.test('translations: every log message of the server is translated with its values', () => {
  const rust = files(join(root, 'core', 'src'), (p) => p.endsWith('.rs')).concat(files(join(root, 'src-tauri', 'src'), (p) => p.endsWith('.rs')));
  const bad = [];
  for (const f of rust) {
    const text = read(f);
    for (const m of text.matchAll(/"(log\.[a-zA-Z]+)",\s*json!\(\{([^}]*)\}\)/g)) {
      const [, key, args] = m;
      if (!(key in en)) { bad.push(`${key} missing (${f.slice(root.length + 1)})`); continue; }
      const given = new Set([...args.matchAll(/"(\w+)":/g)].map((x) => x[1]));
      for (const hole of [...en[key].matchAll(/\{(\w+)\}/g)].map((x) => x[1])) if (!given.has(hole)) bad.push(`${key}: {${hole}} is not sent`);
    }
  }
  assert(!bad.length, bad.join('\n'));
});

await s.test('translations: t() fills placeholders and falls back to the key', () => {
  setLanguage('en');
  const key = Object.keys(en).find((k) => /\{\w+\}/.test(en[k]));
  const name = en[key].match(/\{(\w+)\}/)[1];
  assert(t(key, { [name]: 'XYZ' }).includes('XYZ'), `${key} not filled`);
  eq(t('no.such.key'), 'no.such.key', 'fallback');
  assert(/KB/.test(formatBytes(1536)) && /MB/.test(formatBytes(5 * 1048576)), `${formatBytes(1536)} ${formatBytes(5 * 1048576)}`);
});

await s.test('settings: defaults survive normalising, bad values are repaired', async () => {
  const { defaultSettings, normalizeSettings, PANEL_MIN } = await load('settings.js');
  const d = defaultSettings('en');
  eq(normalizeSettings(d, 'en'), d, 'defaults');
  const fixed = normalizeSettings({ ...d, sideWidth: 5, fontSize: 999, theme: 42 }, 'en');
  assert(fixed.sideWidth >= PANEL_MIN.left, `sideWidth ${fixed.sideWidth}`);
  assert(fixed.fontSize <= 20, `fontSize ${fixed.fontSize}`);
  assert(d.showWelcome === true, 'the tutorial offer is on by default');
  eq(normalizeSettings({ ...d, showWelcome: false }, 'en').showWelcome, false, 'the tutorial offer stays off');
});

await s.test('markdown: headings, tables, lists, code and links', async () => {
  const { renderMarkdown } = await load('markdown.js');
  const html = renderMarkdown('# Title\n\nSome **bold** and `code`.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```\nx < y\n```\n\n[link](https://example.com) ![pic](images/a.png)\n|\n', 'doc/');
  for (const part of ['<h1', '<strong>bold</strong>', '<code>code</code>', '<table', '<td>1</td>', '<li>one</li>', 'x &lt; y', 'href="https://example.com"', 'src="doc/images/a.png"']) assert(html.includes(part), `missing ${part}\n${html}`);
});

await s.test('start page: all cards get one size and stand in line', async () => {
  const L = await load('ui/startlayout.js');
  const ids = ['a', 'b', 'c'];
  const span = { a: 3, b: 3, c: 3 };
  const natural = { a: 60, b: 106, c: 80 };
  const cells = L.shownCells(L.cardsOf(null, ids, span, natural), natural);
  eq(ids.map((id) => [cells[id].col, cells[id].w, cells[id].h, cells[id].row]), [[0, 3, 106, 0], [0, 3, 106, 106], [0, 3, 106, 212]], 'default');
  // One the user made too tall ends where its content ends: no empty lines.
  const sized = L.layoutValue(L.place(L.cardsOf(null, ids, span, natural), 'c', { h: 200, fit: false }));
  eq(L.shownCells(L.cardsOf(sized, ids, span, natural), natural).c.h, 80, 'sized by the user');
});

await s.test('start page: tiles leave no hole in their last row', async () => {
  const { tileColumns } = await load('ui/startlayout.js');
  eq([1600, 900, 600, 300].map((w) => 24 % tileColumns(w)), [0, 0, 0, 0]);
  eq([900, 600, 300].map(tileColumns), [6, 3, 2]);
});

await s.test('icons: every icon the pages ask for exists', async () => {
  const { hasIcon } = await load('icons.js');
  const missing = new Set();
  for (const f of sources) {
    const text = read(f);
    for (const m of text.matchAll(/\bicon\(\s*'([\w-]+)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${f.slice(root.length + 1)})`);
    for (const m of text.matchAll(/\bglyph:\s*'([\w-]+)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${f.slice(root.length + 1)})`);
  }
  assert(!missing.size, [...missing].join('\n'));
});

await s.test('menus: no menu shows the same icon twice', async () => {
  const { PAGES } = await load('pages.js');
  const pageIcon = (id) => PAGES.find((p) => p.id === id)?.glyph;
  const text = read(join(src, 'app.js'));
  const commands = {};
  for (const m of text.matchAll(/^\s{2}(\w+): \{ glyph: '([\w-]+)'/gm)) commands[m[1]] = m[2];
  const menus = text.match(/const MENUS = \{([\s\S]*?)\n\};/);
  assert(menus, 'MENUS not found');
  const dups = [];
  const found = [...menus[1].matchAll(/(\w+): \[([^\n]*)\],?$/gm)];
  assert(found.length === 5, `${found.length} menus read`);
  for (const m of found) {
    const ids = [...m[2].matchAll(/'([\w:-]+)'/g)].map((x) => x[1]).filter((id) => id !== '-');
    const seen = new Map();
    for (const id of ids) {
      const g = commands[id] ?? (id.startsWith('page:') ? pageIcon(id.slice(5)) : null);
      if (!g) continue;
      if (seen.has(g)) dups.push(`${m[1]}: ${seen.get(g)} and ${id} both use "${g}"`);
      seen.set(g, id);
    }
  }
  assert(!dups.length, dups.join('\n'));
});

await s.test('documents: Korean and English tutorial and user guide, their pictures exist', () => {
  const doc = join(root, 'doc');
  const missing = [];
  for (const f of ['Tutorial.md', 'Tutorial.en.md', 'UsersGuide.md', 'UsersGuide.en.md']) {
    if (!existsSync(join(doc, f))) { missing.push(f); continue; }
    for (const m of read(join(doc, f)).matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!existsSync(join(doc, m[1]))) missing.push(`${f}: ${m[1]}`);
  }
  assert(!missing.length, missing.join('\n'));
});

await s.test('documents: the guide names only menu items that exist', () => {
  const doc = join(root, 'doc');
  const bad = [];
  for (const [f, dict] of [['UsersGuide.md', ko], ['UsersGuide.en.md', en], ['Tutorial.md', ko], ['Tutorial.en.md', en]]) {
    if (!existsSync(join(doc, f))) continue;
    const texts = new Set(Object.values(dict).map((v) => String(v).trim()));
    // **Menu › Item** paths name real menu and command labels.
    for (const m of read(join(doc, f)).matchAll(/\*\*([^*]+ › [^*]+)\*\*/g)) {
      for (const part of m[1].split(' › ')) if (!texts.has(part.trim())) bad.push(`${f}: "${part.trim()}" in ${m[1]}`);
    }
  }
  assert(!bad.length, bad.join('\n'));
});

await s.test('pages: every settings field names a real configuration value', () => {
  const pages = read(join(src, 'pages.js'));
  const configRs = read(join(root, 'src-tauri', 'src', 'engine.rs')).match(/pub struct Settings \{[\s\S]*?\n\}/)[0];
  const rustFields = new Set([...configRs.matchAll(/pub (\w+):/g)].map((m) => m[1].replace(/_(\w)/g, (_, c) => c.toUpperCase())));
  const used = new Set([...pages.matchAll(/F\.(?:sw|num|sel|text)\('([\w.]+)'/g)].map((m) => m[1].split('.')[0]));
  const missing = [...used].filter((f) => !rustFields.has(f));
  assert(used.size >= 7 && !missing.length, missing.join(', '));
});

await s.test('preferences: every icon of the settings differs, and so does every item of each list', async () => {
  const D = await load('dialogs.js');
  const { defaultSettings } = await load('settings.js');
  const { optionIcon } = await load('ui/dropdown.js');
  const { hasIcon } = await load('icons.js');
  const settings = defaultSettings('en');
  const view = D.preferencesView({ settings: () => settings, update() {}, reset() {}, redraw() {}, desktop: true, autostart: () => false, setAutostart: async () => false });
  const iconsAfter = (html, marker) => [...html.matchAll(new RegExp(`${marker}[^>]*>\\s*<svg class="[^"]*" data-icon="([^"]+)"`, 'g'))].map((m) => m[1]);
  const problems = [];
  const seen = new Map();
  const note = (glyph, where) => { if (seen.has(glyph)) problems.push(`${glyph}: ${seen.get(glyph)} and ${where}`); else seen.set(glyph, where); };
  for (const glyph of iconsAfter(view.body, 'data-tab="[^"]+"')) note(glyph, 'a tab');
  for (const glyph of iconsAfter(view.foot, '<button')) note(glyph, 'the buttons');
  assert(seen.size >= view.tabs.length + 2, `only ${seen.size} icons in the tabs and buttons`);
  for (const tab of view.tabs) {
    const html = view.bodyOf(tab);
    for (const glyph of iconsAfter(html, 'class="(?:row-label|section-title|popup-hint)"')) note(glyph, `the ${tab} tab`);
    for (const m of html.matchAll(/<select([^>]*)>([\s\S]*?)<\/select>/g)) {
      const holder = { dataset: { icon: /data-icon="([^"]+)"/.exec(m[1])?.[1], iconPrefix: /data-icon-prefix="([^"]+)"/.exec(m[1])?.[1] } };
      const items = [...m[2].matchAll(/<option value="([^"]*)"(?: data-icon="([^"]+)")?/g)].map((o) => optionIcon(holder, { value: o[1], dataset: { icon: o[2] } }));
      if (new Set(items).size !== items.length) problems.push(`${tab}: a list repeats icons: ${items.join(' ')}`);
      for (const glyph of items) if (!hasIcon(glyph)) problems.push(`${tab}: no icon ${glyph}`);
    }
  }
  assert(!problems.length, problems.join('\n'));
});

await s.test('print: the page setup is kept within its ranges; sheet sizes and the printed range', async () => {
  const { normalizeSetup, sheetSize, printedPages, defaultSetup } = await load('ui/printwin.js');
  eq(normalizeSetup({}), defaultSetup(), 'empty setup');
  const odd = normalizeSetup({ copies: 500, paper: 'Q9', orientation: 'sideways', margins: { top: -4, left: 99 }, scale: 10, range: 'pages', from: 0, to: 3, printer: 7, header: false });
  eq([odd.copies, odd.paper, odd.orientation, odd.margins.top, odd.margins.left, odd.margins.right, odd.scale, odd.from, odd.printer, odd.header, odd.footer], [99, 'A4', 'portrait', 0, 50, 15, 50, 1, '', false, true], 'clamped');
  eq(sheetSize(normalizeSetup({ paper: 'A4' })), [210, 297], 'A4 portrait');
  eq(sheetSize(normalizeSetup({ paper: 'Letter', orientation: 'landscape' })), [279.4, 215.9], 'Letter landscape');
  eq(printedPages(normalizeSetup({}), 7), [1, 7], 'all pages');
  eq(printedPages(normalizeSetup({ range: 'pages', from: 3, to: 5 }), 7), [3, 5], 'pages 3-5');
  eq(printedPages(normalizeSetup({ range: 'pages', from: 6, to: 2 }), 4), [4, 4], 'a range past the end');
});

process.exit(s.failed ? 1 : 0);
