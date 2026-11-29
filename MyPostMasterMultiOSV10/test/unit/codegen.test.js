// Code snippet generators: every language/variant for a matrix of requests, escaping checks, and — where an
// interpreter is installed — the generated code is RUN against a local echo server and the received request is
// compared with the original (method, path+query, headers, body). Nothing leaves 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { LANGUAGES, generate, getOptions, toCurl } from '../../src/domain/codegen/index.js';

const SYNTAXES = ['shell', 'javascript', 'python', 'go', 'java', 'csharp', 'php', 'ruby', 'swift', 'kotlin', 'rust', 'c', 'objectivec', 'dart', 'r', 'ocaml', 'powershell', 'http'];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mypm-codegen-'));
const UPLOAD = path.join(TMP, 'upload.txt').replace(/\\/g, '/');
const BINARY = path.join(TMP, 'data.bin').replace(/\\/g, '/');
const UPLOAD_BYTES = Buffer.from('file content: é 😀 "q" $x\nsecond line\n', 'utf8');
const BINARY_BYTES = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
fs.writeFileSync(UPLOAD, UPLOAD_BYTES);
fs.writeFileSync(BINARY, BINARY_BYTES);
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

const JSON_BODY = '{\n  "msg": "héllo 世界 😀",\n  "q": "it\'s \\"quoted\\"",\n  "path": "C:\\\\dir\\\\$HOME",\n  "nl": "a\\nb",\n  "tick": "`x` #{y} ${z} %PATH%"\n}';
const TEXT_BODY = "Line1 'single' \"double\" \\backslash $HOME ${x} `tick` #{ruby} %PATH% !bang ?? @at\nLine2 € 😀\ttab\r\nend";
const XML_BODY = '<?xml version="1.0" encoding="UTF-8"?>\n<note a=\'1\'>Tom &amp; "Jerry" $x \\n</note>';

/** The request matrix. `url` uses BASE, replaced with the echo server address at run time. */
const CASES = [
  { id: 'get-query', req: { method: 'GET', url: 'BASE/get?foo=bar&q=hello%20world&empty=', headers: [{ key: 'Accept', value: 'application/json' }], body: null } },
  { id: 'post-json', req: { method: 'POST', url: 'BASE/post', headers: [{ key: 'Content-Type', value: 'application/json' }], body: { mode: 'raw', raw: JSON_BODY, language: 'json' } } },
  { id: 'urlencoded', req: { method: 'POST', url: 'BASE/form', headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
    body: { mode: 'urlencoded', urlencoded: [{ key: 'name', value: 'John Doe' }, { key: 'sym', value: 'a&b=c+d% "q"' }, { key: 'uni', value: '한글 é' }] } } },
  { id: 'multipart', req: { method: 'POST', url: 'BASE/upload', headers: [{ key: 'X-Trace', value: 'mp' }],
    body: { mode: 'formdata', formdata: [{ key: 'field', type: 'text', value: 'value with "quotes" & $dollar' }, { key: 'uni', type: 'text', value: 'é😀' }, { key: 'upload', type: 'file', src: UPLOAD }] } } },
  { id: 'raw-xml', req: { method: 'PUT', url: 'BASE/xml?v=2', headers: [{ key: 'Content-Type', value: 'application/xml' }], body: { mode: 'raw', raw: XML_BODY, language: 'xml' } } },
  { id: 'binary', req: { method: 'POST', url: 'BASE/bin', headers: [{ key: 'Content-Type', value: 'application/octet-stream' }], body: { mode: 'file', file: { src: BINARY } } } },
  { id: 'graphql', req: { method: 'POST', url: 'BASE/graphql', headers: [{ key: 'Content-Type', value: 'application/json' }],
    body: { mode: 'graphql', graphql: { query: 'query Q($id: ID!) {\n  user(id: $id) { name "x" }\n}', variables: '{"id": "1"}' } } } },
  { id: 'custom-method', req: { method: 'PROPFIND', url: 'BASE/dav/', headers: [{ key: 'Depth', value: '1' }, { key: 'Content-Type', value: 'text/plain' }], body: { mode: 'raw', raw: 'props', language: 'text' } } },
  { id: 'header-quotes', req: { method: 'GET', url: 'BASE/headers', headers: [{ key: 'X-Quote', value: 'he said "hi" & \'bye\'' }, { key: 'X-Dollar', value: '$HOME ${PATH} \\back\\slash' }, { key: 'X-Tick', value: '`cmd` #{x} %TEMP%' }], body: null } },
  { id: 'text-unicode', req: { method: 'POST', url: 'BASE/text', headers: [{ key: 'Content-Type', value: 'text/plain' }], body: { mode: 'raw', raw: TEXT_BODY, language: 'text' } } },
  { id: 'delete', req: { method: 'DELETE', url: 'BASE/items/42?force=true', headers: [{ key: 'Authorization', value: 'Bearer abc.def' }], body: null } },
];

// ---------- static generation ----------

test('LANGUAGES lists every Postman target with valid metadata', () => {
  const ids = LANGUAGES.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  const want = { c: ['libcurl'], csharp: ['httpclient', 'restsharp'], curl: ['curl'], dart: ['http', 'dio'], go: ['native'], http: ['http'], java: ['okhttp', 'unirest'],
    javascript: ['fetch', 'jquery', 'xhr'], kotlin: ['okhttp'], nodejs: ['axios', 'native', 'request', 'unirest'], objectivec: ['nsurlsession'], ocaml: ['cohttp'],
    php: ['curl', 'guzzle', 'http_request2', 'pecl_http'], powershell: ['restmethod'], python: ['http.client', 'requests'], r: ['httr', 'rcurl'], ruby: ['net_http'],
    rust: ['reqwest'], shell: ['httpie', 'wget'], swift: ['urlsession'] };
  for (const [id, vs] of Object.entries(want)) {
    const l = LANGUAGES.find((x) => x.id === id);
    assert.ok(l, id);
    assert.deepEqual(l.variants.map((v) => v.id), vs, id);
    assert.ok(SYNTAXES.includes(l.syntax), `${id} syntax ${l.syntax}`);
    for (const v of l.variants) for (const op of v.options) {
      assert.ok(op.id && op.label && ['boolean', 'number', 'enum'].includes(op.type), `${id}/${v.id} ${op.id}`);
      if (op.type === 'enum') assert.ok(op.values.includes(op.default), `${id}/${v.id} ${op.id} default`);
    }
  }
  assert.equal(LANGUAGES.reduce((n, l) => n + l.variants.length, 0), 34);
  const curlOpts = getOptions('curl', 'curl').map((o) => o.id);
  for (const k of ['multiLine', 'longFormat', 'lineContinuationCharacter', 'quoteType', 'requestTimeoutInSeconds', 'followRedirect', 'followOriginalHttpMethod', 'trimRequestBody', 'silent']) assert.ok(curlOpts.includes(k), k);
  assert.ok(getOptions('nodejs', 'axios').some((o) => o.id === 'ES6_enabled'));
  assert.ok(getOptions('python', 'requests').some((o) => o.id === 'requestTimeout'));
});

const OPTION_SETS = [{}, { indentType: 'Tab', indentCount: 1 }, { trimRequestBody: true, followRedirect: false, requestTimeout: 5000 }, { ES6_enabled: true, includeBoilerplate: true }];

test('every language/variant generates for every request and option set', () => {
  let n = 0;
  for (const l of LANGUAGES) for (const v of l.variants) for (const c of CASES) for (const o of OPTION_SETS) {
    const req = { ...c.req, url: c.req.url.replace('BASE', 'https://api.example.com:8443') };
    const s = generate(req, l.id, v.id, o);
    assert.equal(typeof s, 'string');
    assert.ok(s.length > 20, `${l.id}/${v.id}/${c.id}`);
    if (l.id !== 'http') assert.ok(s.includes('api.example.com'), `${l.id}/${v.id}/${c.id} url`);
    else assert.ok(s.includes('Host: api.example.com:8443'), 'http host');
    if (c.req.method === 'PROPFIND') assert.ok(s.toUpperCase().includes('PROPFIND'), `${l.id}/${v.id} custom method`);
    n++;
  }
  assert.equal(n, 34 * CASES.length * OPTION_SETS.length);
});

const R = (req) => ({ ...req, url: req.url.replace('BASE', 'http://h.test') });
const jsonReq = R(CASES.find((c) => c.id === 'post-json').req);
const textReq = R(CASES.find((c) => c.id === 'text-unicode').req);

test('escaping: $ and interpolation markers are escaped in languages that interpolate', () => {
  const body = { method: 'POST', url: 'http://h.test/', headers: [], body: { mode: 'raw', raw: 'a $x ${y} #{z} "q" \\ `t`\u0001', language: 'text' } };
  const php = generate(body, 'php', 'curl');
  assert.ok(php.includes('"a \\$x \\${y} #{z} \\"q\\" \\\\ `t`\\u{1}"'), php);
  assert.ok(generate(body, 'kotlin', 'okhttp').includes('"a \\$x \\${y} #{z} \\"q\\" \\\\ `t`\\u0001"'));
  assert.ok(generate(body, 'dart', 'http').includes('"a \\$x \\${y} #{z} \\"q\\" \\\\ `t`\\u0001"'));
  assert.ok(generate(body, 'ruby', 'net_http').includes('"a $x ${y} \\#{z} \\"q\\" \\\\ `t`\\u{1}"'));
  assert.ok(generate(body, 'powershell', 'restmethod').includes('"a `$x `${y} #{z} `"q`" \\ ``t``$([char]0x01)"'));
  assert.ok(generate(body, 'swift', 'urlsession').includes('"a $x ${y} #{z} \\"q\\" \\\\ `t`\\u{1}"'));
  assert.ok(generate(body, 'rust', 'reqwest').includes('"a $x ${y} #{z} \\"q\\" \\\\ `t`\\u{1}"'));
  assert.ok(generate(body, 'c', 'libcurl').includes('"a $x ${y} #{z} \\"q\\" \\\\ `t`\\001"'));
  assert.ok(generate(body, 'ocaml', 'cohttp').includes('"a $x ${y} #{z} \\"q\\" \\\\ `t`\\001"'));
  assert.ok(generate(body, 'java', 'okhttp').includes('"a $x ${y} #{z} \\"q\\" \\\\ `t`\\u0001"'));
  assert.ok(generate(body, 'shell', 'httpie').includes("$'a $x ${y} #{z} \"q\" \\\\ `t`\\x01'"), 'ANSI-C quoting for control characters');
  // PowerShell treats typographic quotes as quote characters
  assert.ok(generate({ ...body, body: { mode: 'raw', raw: 'x\u201Cy\u201D', language: 'text' } }, 'powershell', 'restmethod').includes('"x`\u201Cy`\u201D"'));
  // C trigraphs are broken up
  assert.ok(generate({ ...body, body: { mode: 'raw', raw: 'a??=b', language: 'text' } }, 'c', 'libcurl').includes('"a?\\?=b"'));
});

test('escaping: string literals in JSON-compatible languages decode back to the original', () => {
  for (const [lang, variant] of [['javascript', 'fetch'], ['nodejs', 'axios'], ['python', 'requests'], ['go', 'native'], ['csharp', 'httpclient'], ['java', 'okhttp'], ['r', 'httr']]) {
    const s = generate(textReq, lang, variant);
    const lit = JSON.stringify(TEXT_BODY);
    assert.ok(s.includes(lit), `${lang}/${variant} has the body literal`);
    assert.equal(JSON.parse(lit), TEXT_BODY);
  }
});

test('cURL options: long/short form, multi/single line, quote types, continuation characters', () => {
  const long = generate(jsonReq, 'curl', 'curl');
  assert.match(long, /^curl --location 'http:\/\/h\.test\/post' \\\n--header 'Content-Type: application\/json' \\\n--data '/);
  assert.ok(long.includes("\"q\": \"it'\\''s"), 'single quote escaped for bash');
  const short = generate(jsonReq, 'curl', 'curl', { longFormat: false, multiLine: false });
  assert.ok(short.startsWith("curl -L 'http://h.test/post' -H 'Content-Type: application/json' -d '"));
  assert.ok(!short.includes(' \\\n'));
  const dq = generate({ ...textReq, body: { ...textReq.body, raw: textReq.body.raw.replace(/\r/g, '') } }, 'curl', 'curl', { quoteType: 'double' });
  assert.ok(dq.includes('"Line1 \'single\' \\"double\\" \\\\backslash \\$HOME \\${x} \\`tick\\`'));
  assert.ok(generate(textReq, 'curl', 'curl').includes("--data $'Line1 \\'single\\'"), 'CR forces ANSI-C quoting');
  const cmd = generate(jsonReq, 'curl', 'curl', { lineContinuationCharacter: '^' });
  assert.ok(cmd.includes(' ^\n--header "Content-Type: application/json"'));
  const ps = generate(jsonReq, 'curl', 'curl', { lineContinuationCharacter: '`' });
  assert.ok(ps.startsWith("curl.exe --location 'http://h.test/post' `\n"));
  assert.ok(ps.includes("it''s"));
  const t = generate(jsonReq, 'curl', 'curl', { requestTimeoutInSeconds: 7, silent: true, followRedirect: false });
  assert.ok(t.startsWith("curl --silent 'http://h.test/post' \\\n--max-time 7"));
  assert.ok(generate(R(CASES[0].req), 'curl', 'curl').startsWith("curl --location 'http://h.test/get?foo=bar&q=hello%20world&empty='"));
  assert.ok(generate({ method: 'GET', url: 'http://h.test/a?x[]=1', headers: [] }, 'curl', 'curl').includes('--globoff'));
  assert.ok(generate({ method: 'HEAD', url: 'http://h.test/', headers: [] }, 'curl', 'curl').includes('--head'));
  assert.ok(generate(R(CASES.find((c) => c.id === 'custom-method').req), 'curl', 'curl').includes('--request PROPFIND'));
  assert.equal(toCurl(jsonReq), long);
});

test('GraphQL bodies become JSON {query, variables}', () => {
  const g = R(CASES.find((c) => c.id === 'graphql').req);
  const s = generate(g, 'curl', 'curl');
  const m = /--data '(.*)'$/s.exec(s);
  assert.deepEqual(JSON.parse(m[1]), { query: g.body.graphql.query, variables: { id: '1' } });
  const ws = generate({ ...g, headers: [] }, 'http', 'http');
  assert.ok(ws.includes('Content-Type: application/json'));
});

test('trimRequestBody and indentation options apply', () => {
  const req = { method: 'POST', url: 'http://h.test/', headers: [], body: { mode: 'raw', raw: '  padded  ', language: 'text' } };
  assert.ok(generate(req, 'python', 'requests', { trimRequestBody: true }).includes('payload = "padded"'));
  assert.ok(generate(req, 'python', 'requests').includes('payload = "  padded  "'));
  assert.ok(generate(jsonReq, 'javascript', 'fetch', { indentType: 'Tab', indentCount: 1 }).includes('\n\tmethod: "POST"'));
  assert.ok(generate(jsonReq, 'javascript', 'fetch', { indentCount: 4 }).includes('\n    method: "POST"'));
  assert.ok(generate(jsonReq, 'python', 'requests', { requestTimeout: 2500, followRedirect: false }).includes('allow_redirects=False, timeout=2.5'));
});

test('HTTP raw message has Host, Content-Length in UTF-8 bytes and the exact body', () => {
  const s = generate(jsonReq, 'http', 'http');
  const [head, body] = [s.slice(0, s.indexOf('\n\n')), s.slice(s.indexOf('\n\n') + 2)];
  assert.ok(head.startsWith('POST /post HTTP/1.1\nHost: h.test\n'));
  assert.equal(body, JSON_BODY);
  assert.ok(head.includes(`Content-Length: ${Buffer.byteLength(JSON_BODY)}`));
});

// ---------- running the generated code ----------

const which = (cmd, args = ['--version']) => { try { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000, windowsHide: true }); return r.status === 0 && !r.error; } catch { return false; } };
const GIT_BASH = ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p));
const BASH = process.platform === 'win32' ? GIT_BASH : 'bash';
const PYTHON = ['python3', 'python', 'py'].find((p) => which(p, ['-c', 'import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)']));
const HAS = {
  curl: !!BASH && which('curl'),
  python: !!PYTHON,
  requests: !!PYTHON && spawnSync(PYTHON, ['-c', 'import requests'], { windowsHide: true }).status === 0,
  powershell: process.platform === 'win32' && which('powershell', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']),
  go: which('go', ['version']),
  dotnet: (() => { const r = spawnSync('dotnet', ['--version'], { encoding: 'utf8', windowsHide: true }); return r.status === 0 && Number(r.stdout.split('.')[0]) >= 10; })(),
};

function startEcho() {
  return new Promise((resolve) => {
    const got = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        got.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${srv.address().port}`, port: srv.address().port, got, close: () => new Promise((r) => srv.close(r)) }));
  });
}

function run(cmd, args, { cwd, timeout = 120000, env } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => p.kill(), timeout);
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: String(e) }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

function parseMultipart(ct, body) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(ct || '');
  assert.ok(m, `multipart boundary in ${ct}`);
  const sep = Buffer.from('--' + (m[1] || m[2]));
  const parts = {};
  let i = body.indexOf(sep);
  while (i >= 0) {
    const start = i + sep.length;
    if (body.slice(start, start + 2).toString() === '--') break;
    const next = body.indexOf(sep, start);
    let chunk = body.slice(start + 2, next < 0 ? body.length : next - 2); // skip CRLF after boundary, CRLF before next
    const he = chunk.indexOf('\r\n\r\n');
    const head = chunk.slice(0, he).toString('utf8');
    const content = chunk.slice(he + 4);
    const name = /name="?([^";\r\n]+)"?/i.exec(head)?.[1];
    const filename = /filename="?([^";\r\n]+)"?/i.exec(head)?.[1];
    parts[name] = { head, content, filename };
    i = next;
  }
  return parts;
}

function checkReceived(c, got, { skipHeaders = [] } = {}) {
  assert.equal(got.length, 1, `exactly one request (got ${got.length})`);
  const g = got[0];
  const req = c.req;
  assert.equal(g.method, req.method, 'method');
  const pq = req.url.replace('BASE', '');
  assert.equal(g.url, pq, 'path and query');
  for (const h of req.headers) {
    const k = h.key.toLowerCase();
    if (skipHeaders.includes(k)) continue;
    if (k === 'content-type' && req.body?.mode === 'formdata') continue;
    const v = g.headers[k];
    assert.ok(v !== undefined, `header ${h.key} missing`);
    if (k === 'content-type') assert.equal(String(v).split(';')[0].trim().toLowerCase(), h.value.toLowerCase(), 'content-type');
    else assert.equal(v, h.value, `header ${h.key}`);
  }
  const b = req.body;
  if (!b) { assert.equal(g.body.length, 0, 'no body'); return; }
  if (b.mode === 'raw') assert.equal(g.body.toString('utf8'), b.raw, 'raw body');
  else if (b.mode === 'file') assert.ok(g.body.equals(BINARY_BYTES), `binary body (${g.body.length} bytes)`);
  else if (b.mode === 'graphql') {
    const j = JSON.parse(g.body.toString('utf8'));
    assert.deepEqual(j, { query: b.graphql.query, variables: JSON.parse(b.graphql.variables) });
  } else if (b.mode === 'urlencoded') {
    assert.match(String(g.headers['content-type']), /^application\/x-www-form-urlencoded/);
    const got2 = [...new URLSearchParams(g.body.toString('utf8'))];
    assert.deepEqual(got2, b.urlencoded.map((p) => [p.key, p.value]));
  } else if (b.mode === 'formdata') {
    assert.match(String(g.headers['content-type']), /^multipart\/form-data/);
    const parts = parseMultipart(g.headers['content-type'], g.body);
    for (const p of b.formdata) {
      const got3 = parts[p.key];
      assert.ok(got3, `part ${p.key}`);
      if (p.type === 'file') {
        assert.equal(got3.filename, path.basename(p.src), 'filename');
        assert.ok(got3.content.equals(UPLOAD_BYTES), 'file part content');
      } else assert.equal(got3.content.toString('utf8'), p.value, `part ${p.key} value`);
    }
  }
}

/** Write the snippet and run it; `runner(file) → [cmd, args]`. */
async function runCase(label, c, lang, variant, opts, ext, runner, { skipHeaders, bom } = {}) {
  const echo = await startEcho();
  try {
    const req = { ...c.req, url: c.req.url.replace('BASE', echo.base) };
    const code = generate(req, lang, variant, opts);
    const dir = fs.mkdtempSync(path.join(TMP, `${lang}-${variant.replace(/\W/g, '')}-${c.id}-`));
    const file = path.join(dir, `main${ext}`);
    fs.writeFileSync(file, (bom ? '\uFEFF' : '') + code, 'utf8');
    const [cmd, args] = runner(file, dir);
    const r = await run(cmd, args, { cwd: dir });
    assert.equal(r.code, 0, `${label} exited ${r.code}\n${r.err || r.out}\n---\n${code}`);
    try { checkReceived(c, echo.got, { skipHeaders }); } catch (e) { e.message += `\n---\n${code}`; throw e; }
  } finally { await echo.close(); }
}

async function pool(items, n, fn) {
  const queue = items.slice();
  const errors = [];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) { const it = queue.shift(); try { await fn(it); } catch (e) { errors.push(e); } }
  }));
  if (errors.length) throw new AggregateError(errors, errors.map((e) => e.message).join('\n\n=====\n\n'));
}

function suite(name, available, list, conc = 4) {
  test(`run: ${name}`, { skip: available ? false : `${name}: interpreter not installed`, timeout: 600000 }, async () => {
    await pool(list, conc, (x) => x());
  });
}

const casesExcept = (...ids) => CASES.filter((c) => !ids.includes(c.id));

// curl.exe on Windows reads its arguments in the ANSI code page, so non-ASCII text in arguments is lost there
// (the snippet itself is right for a UTF-8 shell); on Windows the run uses ASCII stand-ins for those characters.
const asciiCase = (c) => (process.platform !== 'win32' ? c : JSON.parse(JSON.stringify(c, (k, v) => (typeof v === 'string' && k !== 'src' ? v.replace(/[^ -~\t\n\r]/gu, 'u') : v))));
const CURL_CASES = CASES.map(asciiCase);
suite('cURL (bash)', HAS.curl, [
  ...CURL_CASES.map((c) => () => runCase(`curl ${c.id}`, c, 'curl', 'curl', {}, '.sh', (f) => [BASH, [f]])),
  ...CURL_CASES.map((c) => () => runCase(`curl short ${c.id}`, c, 'curl', 'curl', { longFormat: false, multiLine: false }, '.sh', (f) => [BASH, [f]])),
  ...CURL_CASES.map((c) => () => runCase(`curl dq ${c.id}`, c, 'curl', 'curl', { quoteType: 'double' }, '.sh', (f) => [BASH, [f]])),
]);

suite('NodeJs Native', true, [
  ...CASES.map((c) => () => runCase(`node native ${c.id}`, c, 'nodejs', 'native', {}, '.cjs', (f) => [process.execPath, [f]])),
  ...CASES.map((c) => () => runCase(`node native es6 ${c.id}`, c, 'nodejs', 'native', { ES6_enabled: true }, '.cjs', (f) => [process.execPath, [f]])),
]);

// Browser Fetch runs in Node 22 too; file inputs (fileInput.files[0]) do not exist outside a page.
suite('JavaScript Fetch (Node 22)', true, casesExcept('multipart', 'binary').map((c) => () => runCase(`fetch ${c.id}`, c, 'javascript', 'fetch', {}, '.mjs', (f) => [process.execPath, [f]])));

test('syntax: JavaScript jQuery / XHR and NodeJs Axios / Request / Unirest parse', { timeout: 300000 }, async () => {
  const jobs = [];
  for (const [l, v] of [['javascript', 'jquery'], ['javascript', 'xhr'], ['nodejs', 'axios'], ['nodejs', 'request'], ['nodejs', 'unirest']])
    for (const c of CASES) for (const o of [{}, { ES6_enabled: true }]) jobs.push(async () => {
      const dir = fs.mkdtempSync(path.join(TMP, 'check-'));
      const file = path.join(dir, 'x.cjs');
      const code = generate({ ...c.req, url: c.req.url.replace('BASE', 'http://127.0.0.1:1') }, l, v, o);
      fs.writeFileSync(file, code);
      const r = await run(process.execPath, ['--check', file]);
      assert.equal(r.code, 0, `${l}/${v}/${c.id}: ${r.err}\n${code}`);
    });
  await pool(jobs, 6, (x) => x());
});

const py = (f) => [PYTHON, ['-X', 'utf8', f]];
suite('Python http.client', HAS.python, CASES.map((c) => () => runCase(`http.client ${c.id}`, c, 'python', 'http.client', {}, '.py', py)));
suite('Python Requests', HAS.requests, CASES.map((c) => () => runCase(`requests ${c.id}`, c, 'python', 'requests', {}, '.py', py)));

// Windows PowerShell 5.1: no -CustomMethod and no HttpContent bodies (multipart) — those need PowerShell 6+.
const psVersion = HAS.powershell ? Number(spawnSync('powershell', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8', windowsHide: true }).stdout.trim()) : 0;
suite('PowerShell Invoke-RestMethod', HAS.powershell, (psVersion >= 6 ? CASES : casesExcept('multipart', 'custom-method')).map((c) => () =>
  runCase(`powershell ${c.id}`, c, 'powershell', 'restmethod', {}, '.ps1', (f) => ['powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f]], { bom: true })), 3);

suite('Go net/http', HAS.go, CASES.map((c) => () => runCase(`go ${c.id}`, c, 'go', 'native', {}, '.go', (f) => ['go', ['run', f]])), 3);

suite('C# HttpClient (dotnet run file.cs)', HAS.dotnet, CASES.map((c) => () => runCase(`csharp ${c.id}`, c, 'csharp', 'httpclient', {}, '.cs', (f) => ['dotnet', ['run', f]])), 3);

// The raw HTTP message, sent as-is over a socket (header lines with CRLF).
suite('HTTP raw message', true, casesExcept('multipart', 'binary').map((c) => async () => {
  const echo = await startEcho();
  try {
    const msg = generate({ ...c.req, url: c.req.url.replace('BASE', echo.base) }, 'http', 'http');
    const cut = msg.indexOf('\n\n');
    const wire = Buffer.concat([Buffer.from(msg.slice(0, cut).split('\n').join('\r\n') + '\r\nConnection: close\r\n\r\n'), Buffer.from(msg.slice(cut + 2), 'utf8')]);
    await new Promise((resolve, reject) => {
      const s = net.connect(echo.port, '127.0.0.1', () => s.end(wire));
      s.on('data', () => {}); s.on('close', resolve); s.on('error', reject);
    });
    checkReceived(c, echo.got);
  } finally { await echo.close(); }
}));
