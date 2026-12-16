// The server GUI's modules under Node: both languages complete (every key, every family of keys the
// pages build), every icon drawn, every page drawn from a server's state, every setting the server
// takes shown on a settings page, the defaults the same as the server's, and the storage keys apart
// from the meeting app's (the two share one origin on a server).
// One `@@{json}` line per test (see cdp.mjs suite()).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './cdp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'gui', 'src');
const load = (rel) => import(pathToFileURL(join(SRC, rel)).href);
const { test } = suite();
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : []; });
const sources = files(SRC).filter((f) => !f.includes(`${join('src', 'i18n')}`)).map((f) => ({ file: f.slice(SRC.length + 1).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));
const rust = (name) => readFileSync(join(ROOT, 'src', name), 'utf8');

const { DICTIONARIES, t, setLanguage } = await load('i18n.js');
const { hasIcon } = await load('icons.js');
const pages = await load('pages.js');
const settings = await load('settings.js');
const { ko, en } = DICTIONARIES;

/** A server as the pages see it: two meetings (one waiting person, one by phone), bookings, history, recordings. */
function fakeApp({ desktop = true, running = true, draft = null } = {}) {
  const now = Date.now();
  const cfg = draft ?? { ...pages.DEFAULTS, name: 'Test server', iceServers: [{ urls: ['turn:relay.example:3478'], username: 'u', credential: 'c' }], adminPasswordSet: false, createPasswordSet: false, aiKeySet: true };
  return {
    desktop,
    version: '1.0.0',
    primaryAddress: () => '192.168.0.10',
    watching: () => '',
    joinLink: (code) => `https://127.0.0.1:47800/#${code}`,
    serverUrl: (path = '/') => `https://127.0.0.1:47800${path}`,
    state: {
      status: { name: 'Test server', port: 47800, listening: running, public: false, fingerprint: 'AB:CD', startedAt: now - 3_600_000, meetings: 2, people: 4, clients: 5, scheduled: 1, recordings: 1, recordingBytes: 5_000_000, sipPort: 5060, ai: true, webClient: false, addresses: ['192.168.0.10'], customCertificate: false, dataDir: 'C:/data' },
      draft: cfg,
      config: cfg,
      dirty: false,
      program: { autostart: false, startServer: true },
      adminDefault: true,
      adminUser: 'admin',
      users: [{ id: 'u1', login: 'kim', email: 'kim@example.org', name: 'Kim', role: 'admin', disabled: false, lastLogin: now - 60_000 }],
      clips: [{ id: 'k1', title: 'How <to>', by: 'Kim', at: now, bytes: 4_000_000, ms: 61_000, everyone: true, link: true, people: 2, views: 3, held: true }],
      docs: [{ id: 'd1', title: '', by: 'Kim', at: now, changedBy: 'Lee', chars: 1200, everyone: '', people: 0, held: false }],
      retention: {
        holds: [{ id: 'h1', kind: 'person', target: 'x', name: 'Kim', reason: '', by: 'admin', at: now }, { id: 'h2', kind: 'all', target: '', name: '', reason: 'Audit', by: 'admin', at: now }],
        log: ['recordings', 'messages', 'history', 'surveys', 'clips', 'holdAdded', 'holdLifted'].map((what) => ({ at: now, what, count: 2, by: '', name: '' })),
        due: { recordings: 1, messages: 0, history: 0, surveys: 0, clips: 0 }, kept: { recordings: 2, messages: 1, history: 1, surveys: 0, clips: 1 },
      },
      database: { kind: 'sqlite', chosen: 'sqlite', version: 'SQLite 3.50.2', records: ['accounts.json'], error: '', on: true, location: 'C:/data/mymeet.db' },
      cluster: { on: false, id: 'c1', url: 'https://127.0.0.1:47800', fingerprint: 'AB:CD', peers: [] },
      settings: settings.defaultSettings('ko'),
      selected: { kind: 'meeting', id: '123-4567-890' },
      historyFilter: '',
      aiTesting: false,
      aiResult: '',
      meetings: [
        { code: '123-4567-890', title: 'Weekly <b>', startedAt: now - 600_000, locked: true, hasPasscode: true, recording: true, live: true, breakout: true, scheduled: false, people: [
          { id: 1, name: 'Host', role: 'host', address: '10.0.0.1', device: 'desktop', audio: true, video: true, screen: true, waiting: false, joinedAt: now - 600_000 },
          { id: 2, name: 'Guest', role: 'participant', address: '10.0.0.2', device: 'web', audio: false, video: false, screen: false, waiting: false, joinedAt: now - 300_000 },
          { id: 3, name: 'Late', role: 'participant', address: '10.0.0.3', device: 'web', audio: false, video: false, screen: false, waiting: true, joinedAt: now - 10_000 },
        ] },
        { code: '987-6543-210', title: '', startedAt: now - 60_000, locked: false, hasPasscode: false, recording: false, live: false, breakout: false, scheduled: true, people: [
          { id: 4, name: 'Phone 555', role: 'participant', address: '10.0.0.4', device: 'phone', audio: true, video: false, screen: false, waiting: false, joinedAt: now - 60_000 },
        ] },
      ],
      clients: [{ id: 1, name: 'Host', address: '10.0.0.1', device: 'desktop', meeting: '123-4567-890', connectedAt: now - 700_000 }, { id: 9, name: '', address: '10.0.0.9', device: 'web', meeting: null, connectedAt: now }],
      scheduled: [{ code: '555-0000-111', title: 'Plan', start: now + 86_400_000, minutes: 30, repeat: 'weekly', owner: 'Host', hasPasscode: true }, { code: '555-0000-222', title: 'Room', start: 0, minutes: 60, repeat: 'always', owner: '', hasPasscode: false }],
      history: [{ code: '111-2222-333', title: 'Past', startedAt: now - 86_400_000, endedAt: now - 82_800_000, people: 3, hasSummary: true }],
      recordings: [{ id: 'r1', code: '111-2222-333', title: 'Past', startedAt: now - 86_400_000, endedAt: now - 85_000_000, bytes: 5_000_000, by: 'Host', live: false, url: '/recordings/r1?key=k', textUrl: '/recordings/r1.txt?key=k', file: 'C:/data/r1.webm', folder: 'C:/data' }],
      logs: [],
    },
  };
}

await test('translations: Korean and English have the same keys and the same {placeholders}, none empty', () => {
  assert.deepEqual([Object.keys(ko).filter((k) => !(k in en)), Object.keys(en).filter((k) => !(k in ko))], [[], []]);
  const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  assert.deepEqual(Object.keys(ko).filter((k) => holes(ko[k]) !== holes(en[k])), []);
  assert.deepEqual(Object.keys(ko).filter((k) => !String(ko[k]).trim() || !String(en[k]).trim()), []);
});

await test('translations: every key the GUI names by a literal is there in both languages', () => {
  const missing = new Set();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w]*(?:\.[\w-]+)+)'/g)) if (!(m[1] in ko) || !(m[1] in en)) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/\b(?:label|key|hint|title): '([a-z][\w]*(?:\.[\w-]+)+)'/g)) if (!(m[1] in ko) && !/\.(js|png|svg|v1)$/.test(m[1]) && !m[1].startsWith('mymeet')) missing.add(`${m[1]} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

/** Settings that are lists: drawn as rows of their own (iceServers.0.urls), not as one labelled field. */
const LISTS = new Set(['iceServers', 'webhooks', 'clusterPeers']);
await test('translations: every page, its description and the settings each shows have words', () => {
  const missing = [];
  for (const p of pages.PAGES) for (const k of [`page.${p.id}`, `page.${p.id}.desc`]) if (!(k in ko)) missing.push(k);
  for (const keys of Object.values(pages.PAGE_KEYS)) for (const k of keys) for (const key of [`cfg.${k}`, `cfg.${k}.hint`]) if (!LISTS.has(k) && !(key in ko)) missing.push(key);
  for (const k of ['admin', 'create', 'aiKey', 'ssoSecret', 'smtp', 'cluster', 'ldap']) for (const key of [`secret.${k}`, `secret.${k}.title`, `secret.${k}.hint`, `confirm.clear.${k}`]) if (!(key in ko)) missing.push(key);
  for (const k of ['host', 'cohost', 'participant', 'viewer']) if (!(`role.${k}` in ko)) missing.push(`role.${k}`);
  for (const k of ['desktop', 'web', 'phone']) if (!(`device.${k}` in ko)) missing.push(`device.${k}`);
  for (const k of ['none', 'daily', 'weekly', 'monthly', 'always']) if (!(`repeat.${k}` in ko)) missing.push(`repeat.${k}`);
  for (const k of ['stopped', 'adminDefault', 'noCreatePassword', 'localOnly', 'noWebClient', 'recordingsFull']) if (!(`check.${k}` in ko)) missing.push(`check.${k}`);
  assert.deepEqual(missing, []);
});

await test('translations: every error code the server answers with has words', () => {
  const codes = new Set();
  for (const f of ['admin.rs', 'http.rs', 'tls.rs', 'outnet.rs', 'ai.rs', 'lib.rs']) {
    let text = '';
    try { text = rust(f); } catch { continue; }
    for (const m of text.matchAll(/"((?:server|meeting|client|cloud|cert|ai|config|admin)\.[a-zA-Z]+)(?::[^"]*)?"/g)) if (!/\.(pem|der|json)$/.test(m[1])) codes.add(m[1]);
  }
  const missing = [...codes].filter((c) => !(`error.${c}` in ko) && !(`login.error.${c}` in ko));
  assert.ok(codes.size > 10, `found ${codes.size} codes`);
  assert.deepEqual(missing, []);
});

await test('translations: a placeholder is filled, an unknown key shows itself, the meeting app\'s words are gone', () => {
  setLanguage('en');
  assert.ok(t('confirm.kick', { name: 'Zed' }).includes('Zed'));
  assert.equal(t('no.such.key'), 'no.such.key');
  setLanguage('ko');
  const leftovers = Object.entries(en).filter(([k, v]) => /\bVNC\b|\bviewers?\b/i.test(v) && !k.startsWith('fx.') && !k.startsWith('role.')).map(([k]) => k);
  assert.deepEqual(leftovers, []);
});

await test('icons: every icon the GUI names by a literal is drawn', () => {
  const missing = new Set();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\bicon\(\s*'([a-zA-Z][\w]*)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/\b(?:iconButton|button)\(\s*'[\w-]+',\s*'([a-zA-Z][\w]*)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/\bglyph: '([a-zA-Z][\w]*)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
  }
  for (const p of pages.PAGES) if (!hasIcon(p.glyph)) missing.add(`${p.glyph} (page ${p.id})`);
  assert.deepEqual([...missing], []);
});

await test('settings: every setting the server takes is on a settings page (or set by its own button)', () => {
  const taken = new Set([...rust('config.rs').matchAll(/\b[snb]\("([a-z][a-zA-Z]+)"\)/g)].map((m) => m[1]));
  const onPage = new Set(Object.values(pages.PAGE_KEYS).flat());
  // The secret popups (admin password, creation password, AI key, SSO client secret, SMTP password, cluster secret, directory password).
  const ownButton = new Set(['aiKey', 'ssoClientSecret', 'smtpPassword', 'clusterSecret', 'ldapBindPassword']);
  assert.deepEqual([...taken].filter((k) => !onPage.has(k) && !ownButton.has(k)), []);
  assert.ok(taken.size >= 20, `the server takes ${taken.size} settings`);
});

const MIGRATED = { accounts: 'required', signUp: 'admin' };
await test('settings: the pages\' defaults are the server\'s (config.rs Config::default)', () => {
  const migrate = rust('config.rs').slice(rust('config.rs').indexOf('pub fn migrate'));
  for (const [k, v] of Object.entries(MIGRATED)) assert.ok(migrate.includes(`"${v}"`), `migrate sets ${k} = ${v}`);
  const text = rust('config.rs');
  const block = text.slice(text.indexOf('impl Default for Config'), text.indexOf('pub fn host_name'));
  const camel = (s) => s.replace(/_(\w)/g, (_, c) => c.toUpperCase());
  const differ = [];
  for (const m of block.matchAll(/^\s*([a-z_]+): ([^,]+),$/gm)) {
    const key = camel(m[1]);
    if (!(key in pages.DEFAULTS)) continue;
    let value = m[2].trim();
    value = value === 'String::new()' || value === 'Vec::new()' ? (Array.isArray(pages.DEFAULTS[key]) ? [] : '') : /^"(.*)"\.into\(\)$/.test(value) ? value.slice(1, value.lastIndexOf('"')) : value === 'true' || value === 'false' ? value === 'true' : Number(value);
    // settings_version 2 (Config::migrate) makes every saved server ask for accounts: the page's defaults are those.
    if (MIGRATED[key] !== undefined) value = MIGRATED[key];
    if (JSON.stringify(value) !== JSON.stringify(pages.DEFAULTS[key])) differ.push(`${key}: ${JSON.stringify(pages.DEFAULTS[key])} ≠ ${JSON.stringify(value)}`);
  }
  assert.deepEqual(differ, []);
});

await test('pages: every page draws from a server\'s state, in both languages, desktop and web', () => {
  for (const language of ['ko', 'en']) {
    setLanguage(language);
    for (const desktop of [true, false]) {
      const app = fakeApp({ desktop });
      for (const p of pages.PAGES) {
        const html = pages.pageHtml(app, p.id);
        assert.ok(html.includes(`data-page="${p.id}"`), p.id);
        assert.ok(!/\bundefined\b|\bNaN\b|\[object Object\]/.test(html.replace(/<[^>]+>/g, ' ')), `${p.id}: ${html.replace(/<[^>]+>/g, ' ').match(/.{0,40}(undefined|NaN|\[object Object\]).{0,40}/)?.[0]}`);
        const keys = [...html.matchAll(/>([a-z]+\.[a-zA-Z.]+)</g)].map((m) => m[1]).filter((k) => k in ko === false && !/\d/.test(k));
        assert.deepEqual(keys, [], `${p.id}: untranslated keys`);
      }
    }
  }
  setLanguage('ko');
});

await test('pages: the dashboard shows the meetings, the numbers and what to check', () => {
  const app = fakeApp({ running: false });
  app.state.draft.public = false;
  const html = pages.pageHtml(app, 'dashboard');
  assert.ok(html.includes('123-4567-890') && html.includes('data-command="start"'));
  assert.ok(html.includes('Weekly &lt;b&gt;'), 'titles are escaped');
  const keys = pages.checks(app).map((c) => c[0]);
  for (const k of ['stopped', 'adminDefault', 'localOnly', 'noWebClient']) assert.ok(keys.includes(k), k);
  const meetings = pages.pageHtml(fakeApp(), 'meetings');
  assert.equal((meetings.match(/data-page-action="kick"/g) ?? []).length, 4);
  assert.ok(meetings.includes('data-page-action="end-meeting"'));
});

await test('pages: every settings field is drawn with the value of the draft', () => {
  const app = fakeApp();
  Object.assign(app.state.draft, { maxParticipants: 77, sipNumber: '+1 555 0100', aiModel: 'm-1', rtpPortMin: 40000, rtpPortMax: 40100,
    webhooks: [{ id: 'w1', url: 'https://hooks.example/a', events: ['meeting.started'], on: true, secret: 'whsec_1' }], clusterPeers: [{ url: 'https://meet2.example:47800', fingerprint: 'AB' }] });
  let all = Object.keys(pages.PAGE_KEYS).map((id) => pages.pageHtml(app, id)).join('');
  // Sign-in shows the fields of the protocol chosen: SAML's too.
  app.state.draft.ssoProtocol = 'saml';
  all += pages.pageHtml(app, 'security');
  for (const keys of Object.values(pages.PAGE_KEYS)) for (const k of keys) if (!LISTS.has(k)) assert.ok(all.includes(`data-field="${k}"`) || all.includes(`data-stepper="${k}"`), k);
  for (const f of ['iceServers.0.urls', 'webhooks.0.url', 'webhooks.0.events', 'webhooks.0.on', 'clusterPeers.0.url', 'clusterPeers.0.fingerprint']) assert.ok(all.includes(`data-field="${f}"`), f);
  // The database card: each engine's own fields.
  for (const kind of ['mysql', 'mssql']) {
    app.state.draft.dbKind = kind;
    const storage = pages.pageHtml(app, 'storage');
    for (const f of ['host', 'database', 'user', 'password', 'tls']) assert.ok(storage.includes(`data-field="dbConnections.${kind}.${f}"`), `${kind} ${f}`);
  }
  for (const v of ['77', '+1 555 0100', 'm-1', '40000', '40100', 'https://hooks.example/a', 'meeting.started']) assert.ok(all.includes(`value="${v}"`), v);
});

await test('pages: a bad RTP range is caught before Apply', () => {
  assert.equal(pages.draftProblem({ rtpPortMin: 0, rtpPortMax: 0 }), '');
  assert.equal(pages.draftProblem({ rtpPortMin: 40000, rtpPortMax: 40100 }), '');
  assert.notEqual(pages.draftProblem({ rtpPortMin: 40100, rtpPortMax: 40000 }), '');
  assert.notEqual(pages.draftProblem({ rtpPortMin: 80, rtpPortMax: 90 }), '');
});

await test('GUI settings: defaults, bad values put right, the refresh rate one of the offered', () => {
  const d = settings.defaultSettings('en');
  assert.equal(d.language, 'en');
  assert.ok(settings.REFRESH_RATES.includes(d.refreshSeconds));
  const n = settings.normalizeSettings({ refreshSeconds: 7, fontSize: 99, theme: 'nope' }, 'ko');
  assert.ok(settings.REFRESH_RATES.includes(n.refreshSeconds));
  assert.ok(n.fontSize <= settings.FONT_SIZE.max);
});

await test('storage keys: the server GUI\'s are apart from the meeting app\'s (one origin on a server)', () => {
  const mine = new Set();
  for (const { text } of sources) for (const m of text.matchAll(/'(my(?:net)?meet[a-z]*\.[\w.]+)'/g)) mine.add(m[1]);
  const client = new Set();
  const clientSrc = join(ROOT, '..', 'MyNetMeetingClientMultiOSV10', 'src');
  try { for (const f of files(clientSrc)) for (const m of readFileSync(f, 'utf8').matchAll(/'(my(?:net)?meet[a-z]*\.[\w.]+)'/g)) client.add(m[1]); } catch { return 'skip'; }
  assert.ok(mine.size >= 3);
  assert.deepEqual([...mine].filter((k) => client.has(k) || !/^(mynetmeetingserver|mymeetserver)\./.test(k)), []);
});

await test('no third-party product names in the GUI, its styles, the docs or the protocol', () => {
  const banned = ['zo' + 'om meeting', 'zo' + 'om app', 'zo' + 'om video', 'goo' + 'gle meet', 'microsoft team' + 's', 'web' + 'ex', 'skyp' + 'e', 'tight' + 'vnc', 'ultra' + 'vnc', 'real' + 'vnc'];
  const docs = join(ROOT, 'gui', 'doc');
  const more = ['gui/index.html', 'PROTOCOL.md', 'README.md'].map((f) => join(ROOT, f));
  try { for (const f of readdirSync(docs)) if (f.endsWith('.md')) more.push(join(docs, f)); } catch { /* no docs yet */ }
  const all = [...files(SRC), ...readdirSync(SRC).filter((f) => f.endsWith('.css')).map((f) => join(SRC, f)), ...more].filter((f) => { try { return statSync(f).isFile(); } catch { return false; } });
  const hits = [];
  for (const f of all) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const b of banned) if (new RegExp(`\\b${b}\\b`).test(text)) hits.push(`${b} in ${f.slice(ROOT.length + 1)}`);
  }
  assert.deepEqual(hits, []);
});

await test('documents: the guide and the tutorial in both languages, same sections, every picture there', () => {
  const docs = join(ROOT, 'gui', 'doc');
  for (const name of ['UsersGuide', 'Tutorial']) {
    const ko = readFileSync(join(docs, `${name}.md`), 'utf8');
    const en = readFileSync(join(docs, `${name}.en.md`), 'utf8');
    const heads = (s) => (s.match(/^#{1,3} /gm) ?? []).length;
    assert.equal(heads(ko), heads(en), `${name}: the same number of headings`);
    const pics = (s) => [...s.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(pics(ko).length >= 5, `${name} has pictures`);
    assert.deepEqual(pics(ko).map((p) => p.replace('/ko/', '/')), pics(en).map((p) => p.replace('/en/', '/')), `${name}: the same pictures`);
    for (const p of [...pics(ko), ...pics(en)]) assert.ok(statSync(join(docs, p)).size > 1000, p);
  }
});

await test('QR codes: the sizes of the versions, the fixed patterns, and a picture an independent reader has read', async () => {
  const { qrMatrix, qrSvg } = await load('ui/qr.js');
  assert.equal(qrMatrix('a', 'L').length, 21);
  assert.equal(qrMatrix('x'.repeat(2000), 'L').length, 33 * 4 + 17);
  const m = qrMatrix('https://192.168.0.10:47800/#123-4567-890', 'M');
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) {
    assert.equal([...Array(7).keys()].map((i) => m[y].slice(x, x + 7).map((d, j) => Number(m[y + i][x + j])).join('')).join('/'), '1111111/1000001/1011101/1011101/1011101/1000001/1111111');
  }
  const hash = createHash('sha256').update(m.map((r) => r.map(Number).join('')).join('')).digest('hex').slice(0, 16);
  assert.equal(hash, 'b728d53e5f9bb0f6', 'the picture that a reader (ZXing) read back as this text');
  assert.throws(() => qrMatrix('x'.repeat(3000)), RangeError);
  assert.match(qrSvg('a', { label: 'a "b"' }), /^<svg [^>]*aria-label="a &#34;b&#34;"/);
});

await test('the banned word is nowhere: code, tests, tools, settings files and documents', () => {
  const word = new RegExp(`${'zo' + 'om'}|(?<![가-힣])${'\uc90c'}(?![가-힣])`, 'i');
  const top = ROOT;
  const skip = new Set(['target', 'dist', 'gen', 'node_modules', 'test-results', '.git']);
  const hits = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (word.test(e.name)) hits.push(p.slice(top.length + 1));
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(p); } else if (/\.(js|mjs|css|html|md|rs|toml|json|webmanifest|nsh|cmd|sh|ps1|txt|svg)$/.test(e.name)) {
        readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (word.test(line)) hits.push(`${p.slice(top.length + 1)}:${i + 1}`); });
      }
    }
  };
  walk(top);
  assert.deepEqual(hits, []);
});
