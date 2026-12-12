// The pages' modules under Node: translations, settings and addresses, keys, frames and scaling,
// icons, menus, the documents and the web edition's protocol helpers. Run by
// `cargo xtask test --only js` (one `@@{json}` line per test).
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync, constants as zc, createDeflate } from 'node:zlib';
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
const rustFiles = () => files(join(root, 'core', 'src'), (p) => p.endsWith('.rs')).concat(files(join(root, 'src-tauri', 'src'), (p) => p.endsWith('.rs')));

const { DICTIONARIES, t, setLanguage, formatBytes } = await load('i18n.js');
const en = DICTIONARIES.en;
const ko = DICTIONARIES.ko;
const sources = files(src, (p) => p.endsWith('.js') && !p.includes(join('src', 'i18n')) && !p.includes(join('src', 'web')));
const has = (key) => key in en && key in ko;

await s.test('names: no other VNC product is named in the code or the documents', () => {
  // Built from pieces, so this file does not name them either.
  const banned = new RegExp(`\\b(${['tig', 'ht?'].join('')}|${['re', 'al'].join('')})[\\s_.-]*${'vn'}c`, 'i');
  const skip = new Set(['target', 'dist', 'release', 'test-results', 'node_modules', '.git', 'gen']);
  const text = /\.(js|mjs|cjs|rs|toml|json|html|css|md|txt|cmd|sh|ps1|nsh|svg|yml|yaml|xml|desktop|plist)$/i;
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
    const sure = new Set([...text.matchAll(/\bt\(\s*'([a-zA-Z]+\.[\w.]+)'/g), ...text.matchAll(/\b(?:label|tip|title|hint|desc|labelKey|tipKey):\s*'([a-zA-Z]+\.[\w.]+)'/g)].map((m) => m[1]));
    for (const m of text.matchAll(/['"`]([a-z][a-zA-Z]*\.[a-zA-Z][\w.]*)['"`]/g)) {
      const key = m[1];
      // data-m="view.scale" names a field of the popup's model, not a text.
      if (text.slice(0, m.index).endsWith('data-m=')) continue;
      if (!sure.has(key) && (!prefixes.has(key.split('.')[0]) || /\.(js|css|html|md|png|svg|json|vnc)$/.test(key))) continue;
      if (!(key in en) && !Object.keys(en).some((k) => k.startsWith(`${key}.`))) missing.add(`${key}  (${f.slice(root.length + 1)})`);
    }
  }
  assert(!missing.size, [...missing].join('\n'));
});

await s.test('translations: the keys made from values (states, stages, modes, keys …) exist', async () => {
  const S = await load('settings.js');
  const K = await load('keys.js');
  const want = [
    ...['connecting', 'connected', 'closed'].map((x) => `state.${x}`),
    ...['connecting', 'securing', 'authenticating'].map((x) => `stage.${x}`),
    ...S.SCALE_MODES.map((x) => `scale.${x}`),
    ...S.LOCAL_CURSORS.map((x) => `cursor.${x}`),
    ...S.ENCODING_NAMES.map((x) => `enc.${x}`),
    ...S.ENCRYPTION_MODES.flatMap((x) => [`encryption.${x}`, `encryption.${x}.hint`]),
    ...S.COLOR_LEVELS.map((x) => `color.${x}`),
    ...['low', 'medium', 'high', 'best'].map((x) => `quality.${x}`),
    ...['all', 'error', 'warn', 'info', 'debug'].map((x) => `level.${x}`),
    ...['name', 'recent', 'group'].map((x) => `book.sort.${x}`),
    ...['tls', 'rsa'].map((x) => `identity.kind.${x}`),
    ...['files', 'fileChanges', 'chat', 'extClipboard', 'qemuKeys', 'extDesktopSize', 'continuous', 'fence'].flatMap((x) => [`feature.${x}`, `feature.${x}.tip`]),
    ...['connection', 'view', 'session', 'tools', 'help'].map((x) => `menu.${x}`),
    ...K.SPECIAL_KEYS.map((k) => `keys.${k.id}`),
    ...K.MODIFIERS.map((m) => `keys.hold.${m.id}`),
    ...S.ANIMATIONS.map((x) => `animation.${x}`),
  ];
  const missing = want.filter((k) => !has(k));
  assert(!missing.length, missing.join('\n'));
});

await s.test('translations: every reason a connection or transfer ends has a message (both engines)', async () => {
  const codes = new Set(['closedByUser', 'closedByServer', 'authFailed', 'tooManyAttempts', 'closed']);
  for (const f of rustFiles()) {
    const text = read(f);
    for (const m of text.matchAll(/Failure::new\("([a-zA-Z]+)"/g)) codes.add(m[1]);
    for (const m of text.matchAll(/fail_all\("([a-zA-Z]+)"/g)) codes.add(m[1]);
  }
  // The web edition's engine: its reasons, as platform/api.js passes them on.
  const { WEB_CLOSE_CODES } = await load('platform/api.js');
  for (const m of read(join(src, 'web', 'rfb.js')).matchAll(/'error\.(\w+)'/g)) codes.add(WEB_CLOSE_CODES[m[1]] ?? m[1]);
  const missing = [...codes].filter((c) => !has(`error.${c}`));
  assert(!missing.length, missing.map((c) => `error.${c}`).join('\n'));
});

await s.test('translations: every log message of the engine is translated', () => {
  const bad = [];
  for (const f of rustFiles()) for (const m of read(f).matchAll(/\blog\("\w+",\s*"(log\.[a-zA-Z]+)"/g)) if (!has(m[1])) bad.push(`${m[1]} (${f.slice(root.length + 1)})`);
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

await s.test('no third-party product names in the pages, documents or README', () => {
  const names = /\b(real\s?vnc|tight\s?vnc|ultra\s?vnc|tiger\s?vnc|tigervnc|novnc|teamviewer|anydesk|chrome remote desktop|staruml|vnc connect|vnc viewer plus)\b/i;
  const all = [...sources, ...files(join(src, 'web')), ...files(join(src, 'i18n')), ...(existsSync(join(root, 'doc')) ? files(join(root, 'doc'), (p) => p.endsWith('.md')) : []), join(root, 'README.md'), join(root, 'index.html'), ...rustFiles(), join(root, 'src-tauri', 'tauri.conf.json')].filter(existsSync);
  const hits = [];
  for (const f of all) read(f).split('\n').forEach((line, i) => { if (names.test(line)) hits.push(`${f.slice(root.length + 1)}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  assert(!hits.length, hits.join('\n'));
});

await s.test('settings: defaults survive normalising, bad values are repaired', async () => {
  const { defaultSettings, normalizeSettings, PANEL_MIN, normalizeOptions, defaultOptions, normalizeView } = await load('settings.js');
  const d = defaultSettings('en');
  eq(normalizeSettings(d, 'en'), d, 'defaults');
  const fixed = normalizeSettings({ ...d, sideWidth: 5, fontSize: 999, theme: 42, reconnectSeconds: 7, bookView: 'x' }, 'en');
  assert(fixed.sideWidth >= PANEL_MIN.left, `sideWidth ${fixed.sideWidth}`);
  assert(fixed.fontSize <= 20, `fontSize ${fixed.fontSize}`);
  assert(d.showWelcome === true, 'the tutorial offer is on by default');
  eq(normalizeSettings({ ...d, showWelcome: false }, 'en').showWelcome, false, 'the tutorial offer stays off');
  eq(normalizeOptions(defaultOptions()), defaultOptions(), 'connection options');
  const v = normalizeView({ scale: 'nonsense', zoom: -5 });
  assert(['fit', 'actual', 'zoom'].includes(v.scale) && v.zoom > 0, JSON.stringify(v));
});

await s.test('addresses: hosts, displays, ports, IPv6 and WebSocket URLs', async () => {
  const { parseAddress, formatAddress } = await load('settings.js');
  const cases = [
    ['office-pc', { host: 'office-pc', port: 5900 }],
    ['office-pc:1', { host: 'office-pc', port: 5901 }],
    ['office-pc::5999', { host: 'office-pc', port: 5999 }],
    ['10.0.0.5:5902', { host: '10.0.0.5', port: 5902 }],
    ['vnc://host.example/', { host: 'host.example', port: 5900 }],
    ['[fe80::1]:2', { host: 'fe80::1', port: 5902 }],
    ['[::1]::6000', { host: '::1', port: 6000 }],
    ['fe80::1', { host: 'fe80::1', port: 5900 }],
    ['ws://127.0.0.1:5800/', { host: 'ws://127.0.0.1:5800/', port: 0, url: 'ws://127.0.0.1:5800/' }],
  ];
  for (const [text, want] of cases) eq(parseAddress(text), want, text);
  for (const bad of ['', '   ', 'host:abc', 'host::0', 'host::70000', '[fe80::1']) eq(parseAddress(bad), null, `"${bad}"`);
  eq(formatAddress('office-pc', 5900), 'office-pc', 'default port');
  eq(formatAddress('office-pc', 5901), 'office-pc:1', 'display');
  eq(formatAddress('office-pc', 7000), 'office-pc::7000', 'port');
  eq(formatAddress('fe80::1', 5902), '[fe80::1]:2', 'IPv6');
  for (const [text] of cases.slice(0, 8)) {
    const a = parseAddress(text);
    eq(parseAddress(formatAddress(a.host, a.port)), a, `round trip ${text}`);
  }
});

await s.test('keys: key events become X keysyms and scan codes', async () => {
  const { keysymOf, scancodeOf } = await load('keys.js');
  eq(keysymOf({ key: 'a', code: 'KeyA' }), 0x61, 'a');
  eq(keysymOf({ key: 'A', code: 'KeyA' }), 0x41, 'A');
  eq(keysymOf({ key: 'Enter', code: 'Enter' }), 0xff0d, 'Enter');
  eq(keysymOf({ key: 'ArrowLeft', code: 'ArrowLeft' }), 0xff51, 'Left');
  eq(keysymOf({ key: 'Control', code: 'ControlLeft' }), 0xffe3, 'Control_L');
  eq(keysymOf({ key: 'F5', code: 'F5' }), 0xffc2, 'F5');
  assert(keysymOf({ key: '한', code: 'KeyG' }) > 0, 'non-Latin character');
  eq(scancodeOf({ code: 'KeyA' }), 0x1e, 'scan code of A');
  eq(scancodeOf({ code: 'ArrowLeft' }) & 0x80, 0x80, 'extended keys');
});

await s.test('keys: typed combinations and the special keys', async () => {
  const { parseCombo, SPECIAL_KEYS, KEYSYM } = await load('keys.js');
  eq(parseCombo('Ctrl+Alt+Del'), [KEYSYM.ControlLeft, KEYSYM.AltLeft, KEYSYM.Delete], 'Ctrl+Alt+Del');
  eq(parseCombo('win + r'), [KEYSYM.MetaLeft, 0x72], 'Win+R');
  eq(parseCombo('Shift+F10'), [KEYSYM.ShiftLeft, 0xffc7], 'Shift+F10');
  eq(parseCombo('Ctrl+Nonsense'), null, 'unknown name');
  eq(parseCombo(''), null, 'empty');
  const ids = SPECIAL_KEYS.map((k) => k.id);
  eq(new Set(ids).size, ids.length, 'unique ids');
  assert(SPECIAL_KEYS.every((k) => k.keys.length && k.keys.every((x) => Number.isInteger(x) && x > 0)), 'every special key sends keys');
});

await s.test('frames: the engine\'s update buffer is read back rectangle by rectangle', async () => {
  const { parseFrame } = await load('viewer.js');
  const rects = [[0, 0, 2, 1], [10, 20, 1, 2]];
  const size = 4 + rects.reduce((n, [, , w, h]) => n + 16 + w * h * 4, 0);
  const buf = new ArrayBuffer(size);
  const view = new DataView(buf);
  view.setUint32(0, rects.length, true);
  let o = 4;
  rects.forEach(([x, y, w, h], i) => {
    [x, y, w, h].forEach((v, j) => view.setUint32(o + j * 4, v, true));
    o += 16;
    new Uint8Array(buf, o, w * h * 4).fill(i + 1);
    o += w * h * 4;
  });
  const out = parseFrame(buf);
  eq(out.map((r) => [r.x, r.y, r.w, r.h]), rects, 'rectangles');
  eq([...out[1].rgba], Array(8).fill(2), 'pixels');
  eq(parseFrame(new ArrayBuffer(2)), [], 'too short');
  eq(parseFrame(buf.slice(0, size - 3)).length, 1, 'a cut-off rectangle is dropped');
});

await s.test('scaling: fit, actual size and zoom', async () => {
  const { fitSize, buttonMask } = await load('viewer.js');
  eq(fitSize('fit', 100, 1920, 1080, 960, 1080), { width: 960, height: 540, scale: 0.5 }, 'fit');
  eq(fitSize('actual', 300, 800, 600, 100, 100), { width: 800, height: 600, scale: 1 }, 'actual');
  eq(fitSize('zoom', 150, 800, 600, 100, 100), { width: 1200, height: 900, scale: 1.5 }, 'zoom');
  eq(fitSize('fit', 100, 0, 0, 100, 100).width, 0, 'no screen yet');
  eq(buttonMask(1), 1, 'left'); eq(buttonMask(2), 4, 'right'); eq(buttonMask(4), 2, 'middle'); eq(buttonMask(7), 7, 'all');
});

await s.test('markdown: headings, tables, lists, code and links', async () => {
  const { renderMarkdown } = await load('markdown.js');
  const html = renderMarkdown('# Title\n\nSome **bold** and `code`.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```\nx < y\n```\n\n[link](https://example.com) ![pic](images/a.png)\n', 'doc/');
  for (const part of ['<h1', '<strong>bold</strong>', '<code>code</code>', '<table', '<td>1</td>', '<li>one</li>', 'x &lt; y', 'href="https://example.com"', 'src="doc/images/a.png"']) assert(html.includes(part), `missing ${part}\n${html}`);
});

await s.test('icons: every icon the pages ask for exists', async () => {
  const { hasIcon } = await load('icons.js');
  const K = await load('keys.js');
  const missing = new Set();
  for (const f of sources) {
    const text = read(f);
    for (const m of text.matchAll(/\bicon\(\s*'([\w-]+)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${f.slice(root.length + 1)})`);
    for (const m of text.matchAll(/\b(?:glyph|data-icon=)['":\s]*'?([\w-]+)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${f.slice(root.length + 1)})`);
  }
  for (const k of K.SPECIAL_KEYS) if (!hasIcon(k.glyph)) missing.add(`${k.glyph} (keys.js)`);
  assert(!missing.size, [...missing].join('\n'));
});

await s.test('menus: every item is a command, and no menu shows the same icon twice', () => {
  const text = read(join(src, 'app.js'));
  const commands = {};
  for (const m of text.matchAll(/^\s{2}(\w+): \{ glyph: '([\w-]+)'/gm)) commands[m[1]] = m[2];
  const menus = text.match(/const MENUS = \{([\s\S]*?)\n\};/);
  assert(menus, 'MENUS not found');
  const bad = [];
  for (const m of menus[1].matchAll(/(\w+): \[([^\]]*)\]/g)) {
    const ids = [...m[2].matchAll(/'([\w-]+)'/g)].map((x) => x[1]).filter((id) => id !== '-');
    const seen = new Map();
    for (const id of ids) {
      const g = commands[id];
      if (!g) { if (!['theme', 'language'].includes(id)) bad.push(`${m[1]}: "${id}" is not a command`); continue; }
      if (seen.has(g)) bad.push(`${m[1]}: ${seen.get(g)} and ${id} both use "${g}"`);
      seen.set(g, id);
    }
  }
  assert(!bad.length, bad.join('\n'));
});

await s.test('shortcuts: no two commands share a key', () => {
  const text = read(join(src, 'app.js'));
  const keys = new Map();
  const dups = [];
  for (const m of text.matchAll(/^\s{2}(\w+): \{ glyph: '[\w-]+'[^\n]*?\bkey: '([^']+)'/gm)) {
    if (keys.has(m[2])) dups.push(`${m[2]}: ${keys.get(m[2])} and ${m[1]}`);
    keys.set(m[2], m[1]);
  }
  assert(keys.size > 5, `only ${keys.size} shortcuts found`);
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
    for (const m of read(join(doc, f)).matchAll(/\*\*([^*]+ › [^*]+)\*\*/g)) {
      for (const part of m[1].split(' › ')) if (!texts.has(part.trim())) bad.push(`${f}: "${part.trim()}" in ${m[1]}`);
    }
  }
  assert(!bad.length, bad.join('\n'));
});

await s.test('desktop commands: every command the page calls is registered in the app', () => {
  const lib = read(join(root, 'src-tauri', 'src', 'lib.rs'));
  const handler = lib.match(/generate_handler!\[([\s\S]*?)\]/);
  assert(handler, 'generate_handler not found');
  const registered = new Set(handler[1].split(',').map((x) => x.trim()).filter(Boolean));
  const used = new Set();
  for (const f of sources) for (const m of read(f).matchAll(/\b(?:call|host)\(\s*'(\w+)'/g)) used.add(m[1]);
  const webOnly = new Set(['book_set_thumbnail']);
  const missing = [...used].filter((c) => !registered.has(c) && !webOnly.has(c));
  assert(!missing.length, missing.join(', '));
});

await s.test('web edition: every desktop command has a stand-in or is known to be desktop-only', async () => {
  const api = read(join(src, 'platform', 'api.js'));
  const lib = read(join(root, 'src-tauri', 'src', 'lib.rs'));
  const registered = lib.match(/generate_handler!\[([\s\S]*?)\]/)[1].split(',').map((x) => x.trim().split('::').pop()).filter(Boolean);
  // Local files, the window and the start-up hand-over exist only on the desktop; the web edition
  // answers them with the error "desktopOnly" (call() in platform/api.js). The help and print windows and
  // the printers are asked for only on the desktop (helpwin.js and printwin.js check desktop() first).
  const desktopOnly = new Set(['book_import', 'book_export', 'vnc_file_read', 'take_pending_open', 'frontend_ready', 'show_window', 'app_exit', 'set_fullscreen', 'open_url', 'save_text_file', 'window_drag', 'set_min_size', 'open_window', 'window_ready', 'window_close', 'refresh_windows', 'list_printers', 'print_direct', 'print_pages_to_pdf', 'record_start', 'record_append']);
  const missing = registered.filter((c) => !desktopOnly.has(c) && !new RegExp(`\\b${c}\\s*[:(]`).test(api));
  assert(!missing.length, missing.join(', '));
  assert(has('error.desktopOnly'), 'error.desktopOnly has no message');
});

await s.test('recording: the clock reads m:ss or h:mm:ss, WebM is preferred, and nothing records without MediaRecorder', async () => {
  const { clock, VIDEO_TYPES, canRecord, videoType } = await load('recorder.js');
  assert(clock(0) === '0:00' && clock(7.9) === '0:07' && clock(750) === '12:30' && clock(3723) === '1:02:03', 'clock');
  assert(clock(-5) === '0:00', 'negative time');
  assert(VIDEO_TYPES.every((type) => type.startsWith('video/webm')), 'WebM only');
  assert(videoType() === '' && canRecord() === false, 'node has no MediaRecorder');
  globalThis.MediaRecorder = { isTypeSupported: (type) => type === 'video/webm;codecs=vp8' };
  try { assert(videoType() === 'video/webm;codecs=vp8', 'first supported type'); } finally { delete globalThis.MediaRecorder; }
});

await s.test('web edition: VNC password answer is DES with mirrored key bits', async () => {
  const { vncResponse } = await load('web/des.js');
  const challenge = Uint8Array.from({ length: 16 }, (_, i) => i);
  const r = vncResponse('password', challenge);
  eq(r.length, 16, 'length');
  // The same vector as the engine's own test (core/src/vncauth.rs).
  const { createCipheriv } = await import('node:crypto');
  const key = Buffer.from([...Buffer.from('password')].map((b) => parseInt(b.toString(2).padStart(8, '0').split('').reverse().join(''), 2)));
  let want;
  try { want = createCipheriv('des-ecb', key, null).setAutoPadding(false).update(Buffer.from(challenge)); } catch { want = null; }
  if (want) eq(Buffer.from(r).toString('hex'), want.toString('hex'), 'DES');
  eq([...vncResponse('password-and-more', challenge)], [...r], 'eight characters');
});

await s.test('web edition: the zlib stream inflates sync-flushed chunks like a server sends them', async () => {
  const { ZlibStream } = await load('web/inflate.js');
  const chunks = [];
  const deflate = createDeflate({ level: 6 });
  deflate.on('data', (c) => chunks.push(c));
  const parts = [Buffer.alloc(5000, 7), Buffer.from('hello hello hello world'.repeat(300)), Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 31) & 255))];
  const flushed = [];
  for (const p of parts) {
    deflate.write(p);
    await new Promise((r) => deflate.flush(zc.Z_SYNC_FLUSH, r));
    flushed.push(Buffer.concat(chunks.splice(0)));
  }
  const z = new ZlibStream();
  parts.forEach((p, i) => {
    const out = z.inflate(new Uint8Array(flushed[i]), p.length);
    assert(Buffer.compare(Buffer.from(out), p) === 0, `chunk ${i} differs`);
  });
  const fresh = new ZlibStream();
  const one = fresh.inflate(new Uint8Array(deflateSync(parts[1], { level: 9 })), parts[1].length);
  assert(Buffer.compare(Buffer.from(one), parts[1]) === 0, 'whole stream');
});

await s.test('web edition: SHA, AES and AES-EAX match the platform and the published vectors', async () => {
  const c = await load('web/crypto.js');
  const { createHash, createCipheriv, randomBytes } = await import('node:crypto');
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
    const data = randomBytes(n);
    assert(Buffer.from(c.sha1(data)).equals(createHash('sha1').update(data).digest()), `sha1 of ${n} bytes`);
    assert(Buffer.from(c.sha256(data)).equals(createHash('sha256').update(data).digest()), `sha256 of ${n} bytes`);
  }
  const key = randomBytes(16);
  const block = randomBytes(16);
  const out = new Uint8Array(16);
  new c.Aes(key).encrypt(block, 0, out, 0);
  assert(Buffer.from(out).equals(createCipheriv('aes-128-ecb', key, null).setAutoPadding(false).update(block)), 'AES-128');
  const hex = (x) => Uint8Array.from(Buffer.from(x, 'hex'));
  const sealed = new c.Eax(hex('91945D3F4DCBEE0BF45EF52255F095A4')).seal(hex('BECAF043B0A23D843194BA972C66DEBD'), hex('FA3BFD4806EB53FA'), hex('F7FB'));
  eq(Buffer.from(sealed).toString('hex').toUpperCase(), '19DD5C4C9331049D0BDAB0277408F67967E5', 'EAX vector');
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
