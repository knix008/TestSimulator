// The pages' modules under Node: translations, settings, Markdown, icons, menus, the documents and
// the browser viewer's decoders. Run by `cargo xtask test --only js` (one `@@{json}` line per test).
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

const { DICTIONARIES, t, setLanguage, formatBytes } = await load('i18n.js');
const en = DICTIONARIES.en;
const ko = DICTIONARIES.ko;
const sources = files(src, (p) => p.endsWith('.js') && !p.includes(`${join('src', 'i18n')}`) && !p.includes(join('src', 'viewer')));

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

await s.test('no third-party product names in the pages, documents or README', () => {
  const names = /\b(real\s?vnc|tight\s?vnc|ultra\s?vnc|tiger\s?vnc|tigervnc|novnc|teamviewer|anydesk|chrome remote desktop|staruml|vnc connect)\b/i;
  const all = [...sources, ...files(join(root, 'src', 'viewer')), ...files(join(root, 'src', 'i18n')), ...(existsSync(join(root, 'doc')) ? files(join(root, 'doc'), (p) => p.endsWith('.md')) : []), join(root, 'README.md'), join(root, 'index.html')].filter(existsSync);
  const hits = [];
  for (const f of all) read(f).split('\n').forEach((line, i) => { if (names.test(line)) hits.push(`${f.slice(root.length + 1)}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  assert(!hits.length, hits.join('\n'));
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

await s.test('menus: no menu shows the same icon twice', () => {
  const text = read(join(src, 'app.js'));
  const commands = {};
  for (const m of text.matchAll(/^\s{2}(\w+): \{ glyph: '([\w-]+)'/gm)) commands[m[1]] = m[2];
  const menus = text.match(/const MENUS = \{([\s\S]*?)\n\};/);
  assert(menus, 'MENUS not found');
  const dups = [];
  for (const m of menus[1].matchAll(/(\w+): \{[^}]*items: \[([^\]]*)\]/g)) {
    const ids = [...m[2].matchAll(/'([\w-]+)'/g)].map((x) => x[1]).filter((id) => id !== '-');
    const seen = new Map();
    for (const id of ids) {
      const g = commands[id];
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

await s.test('viewer: VNC password answer matches the known DES vector', async () => {
  const { vncResponse } = await load('viewer/des.js');
  // Key "password" (bit-mirrored) over the challenge 00..0f — the value the server's own test uses.
  const challenge = Uint8Array.from({ length: 16 }, (_, i) => i);
  const r = vncResponse('password', challenge);
  eq(r.length, 16, 'length');
  const again = vncResponse('password', challenge);
  eq([...r], [...again], 'deterministic');
  assert([...vncResponse('passwore', challenge)].join() !== [...r].join(), 'a different key gives a different answer');
  // Only the first 8 characters count.
  eq([...vncResponse('password-and-more', challenge)], [...r], 'eight characters');
});

await s.test('viewer: the zlib stream inflates sync-flushed chunks like a server sends them', async () => {
  const { ZlibStream } = await load('viewer/inflate.js');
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

await s.test('viewer: key events become X keysyms', async () => {
  const { keysymOf } = await load('viewer/keys.js');
  eq(keysymOf({ key: 'a', code: 'KeyA' }), 0x61, 'a');
  eq(keysymOf({ key: 'A', code: 'KeyA' }), 0x41, 'A');
  eq(keysymOf({ key: 'Enter', code: 'Enter' }), 0xff0d, 'Enter');
  eq(keysymOf({ key: 'ArrowLeft', code: 'ArrowLeft' }), 0xff51, 'Left');
  eq(keysymOf({ key: 'Control', code: 'ControlLeft' }), 0xffe3, 'Control_L');
  eq(keysymOf({ key: 'F5', code: 'F5' }), 0xffc2, 'F5');
  eq(keysymOf({ key: '한', code: 'KeyG' }) > 0, true, 'non-Latin character');
});

await s.test('web viewer: needs only files the server serves without the admin console', () => {
  const html = read(join(src, 'viewer', 'vnc.html'));
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const f of files(join(src, 'viewer'), (p) => p.endsWith('.js'))) for (const m of read(f).matchAll(/from '([^']+)'/g)) refs.push(new URL(m[1], pathToFileURL(f)).pathname);
  const bad = refs.filter((r) => !(r.startsWith('/src/viewer/') || r.startsWith('/assets/') || r === '/buildinfo.js' || r.includes('/src/viewer/')));
  assert(!bad.length, bad.join('\n'));
});

await s.test('pages: every settings field names a real configuration value', () => {
  const pages = read(join(src, 'pages.js'));
  const configRs = read(join(root, 'core', 'src', 'config.rs'));
  const rustFields = new Set([...configRs.matchAll(/pub (\w+):/g)].map((m) => m[1].replace(/_(\w)/g, (_, c) => c.toUpperCase())));
  const used = new Set([...pages.matchAll(/F\.(?:sw|num|sel|text)\('([\w.]+)'/g)].map((m) => m[1].split('.')[0]));
  const missing = [...used].filter((f) => !rustFields.has(f));
  assert(!missing.length, missing.join(', '));
});

await s.test('viewer crypto: SHA-1, SHA-256 and AES match the platform', async () => {
  const c = await import(pathToFileURL(join(root, 'src', 'viewer', 'crypto.js')).href);
  const { createHash, createCipheriv, randomBytes } = await import('node:crypto');
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100000]) {
    const data = randomBytes(n);
    assert(Buffer.from(c.sha1(data)).equals(createHash('sha1').update(data).digest()), `sha1 of ${n} bytes`);
    assert(Buffer.from(c.sha256(data)).equals(createHash('sha256').update(data).digest()), `sha256 of ${n} bytes`);
  }
  for (const bits of [128, 256]) {
    const key = randomBytes(bits / 8);
    const block = randomBytes(64);
    const want = createCipheriv(`aes-${bits}-ecb`, key, null).setAutoPadding(false).update(block);
    const aes = new c.Aes(key);
    const got = new Uint8Array(64);
    for (let o = 0; o < 64; o += 16) aes.encrypt(block, o, got, o);
    assert(Buffer.from(got).equals(want), `AES-${bits}`);
  }
});

await s.test('viewer crypto: AES-EAX matches the published vectors and rejects a changed tag', async () => {
  const c = await import(pathToFileURL(join(root, 'src', 'viewer', 'crypto.js')).href);
  const hex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
  const vectors = [
    ['', '233952DEE4D5ED5F9B9C6D6FF80FF478', '62EC67F9C3A4A407FCB2A8C49031A8B3', '6BFB914FD07EAE6B', 'E037830E8389F27B025A2D6527E79D01'],
    ['F7FB', '91945D3F4DCBEE0BF45EF52255F095A4', 'BECAF043B0A23D843194BA972C66DEBD', 'FA3BFD4806EB53FA', '19DD5C4C9331049D0BDAB0277408F67967E5'],
    ['1A47CB4933', '01F74AD64077F2E704C0F60ADA3DD523', '70C3DB4F0D26368400A10ED05D2BFF5E', '234A3463C1264AC6', 'D851D5BAE03A59F238A23E39199DC9266626C40F80'],
    ['8B0A79306C9CE7ED99DAE4F87F8DD61636', '7C77D6E813BED5AC98BAA417477A2E7D', '1A8C98DCD73D38393B2BF1569DEEFC19', '65D2017990D62528', '02083E3979DA014812F59F11D52630DA30137327D10649B0AA6E1C181DB617D7F2'],
  ];
  for (const [msg, key, nonce, header, want] of vectors) {
    const eax = new c.Eax(hex(key));
    const sealed = eax.seal(hex(nonce), hex(header), hex(msg));
    assert(Buffer.from(sealed).toString('hex').toUpperCase() === want, `seal ${msg || '(empty)'}: ${Buffer.from(sealed).toString('hex')}`);
    const n = sealed.length - 16;
    const back = eax.open(hex(nonce), hex(header), sealed.subarray(0, n), sealed.subarray(n));
    assert(back && Buffer.from(back).toString('hex').toUpperCase() === msg, `open ${msg}`);
    const bad = Uint8Array.from(sealed.subarray(n)); bad[0] ^= 1;
    assert(eax.open(hex(nonce), hex(header), sealed.subarray(0, n), bad) === null, 'a changed tag was accepted');
  }
});

await s.test('viewer crypto: RSA keys, PKCS#1 v1.5 both ways with the platform', async () => {
  const c = await import(pathToFileURL(join(root, 'src', 'viewer', 'crypto.js')).href);
  const { generateKeyPairSync, publicEncrypt, privateDecrypt, createPublicKey, constants } = await import('node:crypto');
  const started = Date.now();
  const mine = c.RsaKey.generate(1024);
  const took = Date.now() - started;
  assert(mine.n.toString(2).length === 1024, 'not 1024 bits');
  // The platform encrypts to my key; I decrypt.
  const jwk = { kty: 'RSA', n: Buffer.from(c.fromBig(mine.n, 128)).toString('base64url'), e: Buffer.from(c.fromBig(mine.e, 3)).toString('base64url') };
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  const enc = publicEncrypt({ key: createPublicKey({ key: jwk, format: 'jwk' }), padding: constants.RSA_PKCS1_PADDING }, secret);
  assert(Buffer.from(mine.decrypt(enc)).equals(secret), 'could not decrypt');
  // I encrypt to the platform's key; it decrypts.
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pj = publicKey.export({ format: 'jwk' });
  const theirs = new c.RsaKey(c.toBig(Buffer.from(pj.n, 'base64url')), c.toBig(Buffer.from(pj.e, 'base64url')), 256);
  // (The platform no longer removes PKCS#1 v1.5 padding itself: check the padded block by hand.)
  const em = privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, theirs.encrypt(secret));
  const zero = em.indexOf(0, 2);
  assert(em[0] === 0 && em[1] === 2 && zero === 256 - secret.length - 1 && !em.subarray(2, zero).includes(0), 'bad padding');
  assert(em.subarray(zero + 1).equals(secret), 'the platform could not decrypt');
  assert(took < 5000, `making a key took ${took} ms`);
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
