// More formats (TSV, JSON Lines, XML, YAML, RTF, ODT, PPTX) and the Read / Save node's sources and targets:
// folders, full paths, web APIs, the clipboard, command output, base64, text encodings, several formats at
// once, numbered / time-stamped names, appending, and sending to a webhook.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCore } from '../../core/app.js';
import { defaultConfig } from '../../core/nodes/defs.js';
import { parse, render, formatOf, sniff, FORMATS, unzip } from '../../core/formats.js';
import { parseXml, toXml, parseYaml, toYaml, rtfText, writeRtf, readOdt, writeOdt, readPptx, writePptx, slidesOf } from '../../core/formats-more.js';
import { IO_EXECUTORS, decodeText, listFolder } from '../../core/nodes/io.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'myagents-iomore-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'myagents-outside-'));
const clip = path.join(work, '..', `myagents-clip-${process.pid}.txt`);
process.env.MYAGENTS_CLIPBOARD_FILE = clip;
const core = createCore({ mode: 'test', dataDir: null, mockDelay: 1, samples: false });
core.settings.update({ workDir: work, allowShell: true });
const seen = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  seen.push({ method: req.method, url: req.url, headers: req.headers, body });
  if (req.url === '/api/items') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization ?? null, got: body.toString('utf8') ? JSON.parse(body.toString('utf8')) : null, items: [{ id: 1 }, { id: 2 }] })); return; }
  if (req.url === '/hook') { res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ received: body.length, type: req.headers['content-type'] })); return; }
  res.writeHead(404); res.end('no');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => { server.close(); await core.close(); fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); fs.rmSync(clip, { force: true }); delete process.env.MYAGENTS_CLIPBOARD_FILE; });

const flow = (nodes, payload = {}) => core.engine.runAndWait({ id: 'f', name: 'f', nodes: [{ id: 't', type: 'trigger.manual', name: 't', config: {} }, ...nodes.map((n, i) => ({ id: `n${i}`, name: `N${i}`, type: n.type, config: { ...defaultConfig(n.type), ...n.config } }))], edges: nodes.map((_, i) => ({ id: `e${i}`, from: i ? `n${i - 1}` : 't', fromPort: 'out', to: `n${i}` })) }, { kind: 'manual', payload });
const ok = async (...a) => { const r = await flow(...a); assert.equal(r.status, 'succeeded', r.error?.message); return r; };
const out = (r, i) => r.steps[i + 1].output;
const MD = '# 분기 보고\n\n- 매출 **12%** 증가\n- 신규 고객 31\n\n## 다음 단계\n\n| 지역 | 금액 |\n|---|---|\n| 서울 | 100 |\n\n```\ncode()\n```';
const ROWS = [{ 지역: '서울', 금액: 100, note: 'a, "b"' }, { 지역: '부산', 금액: 70.5, note: '' }];

// ───────────────────────── formats

test('every new format is listed, named by extension and MIME, and found from the bytes', () => {
  for (const f of ['tsv', 'jsonl', 'xml', 'yaml', 'rtf', 'odt', 'pptx']) assert.ok(FORMATS.includes(f), f);
  assert.deepEqual(['a.tsv', 'b.jsonl', 'c.ndjson', 'd.xml', 'e.yml', 'f.yaml', 'g.rtf', 'h.odt', 'i.pptx'].map((n) => formatOf(n)), ['tsv', 'jsonl', 'jsonl', 'xml', 'yaml', 'yaml', 'rtf', 'odt', 'pptx']);
  assert.equal(formatOf('', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'), 'pptx');
  assert.equal(formatOf('', 'application/atom+xml'), 'xml');
  assert.equal(sniff(writePptx('# A')), 'pptx');
  assert.equal(sniff(writeOdt('# A')), 'odt');
  assert.equal(sniff(Buffer.from(writeRtf('x'), 'latin1')), 'rtf');
  assert.equal(sniff(Buffer.from('<?xml version="1.0"?><a><b>1</b></a>')), 'xml');
});

test('TSV and JSON Lines round-trip rows', () => {
  for (const f of ['tsv', 'jsonl']) {
    const back = parse(render(ROWS, f).bytes, f);
    assert.deepEqual(back.items.map((r) => r.지역), ['서울', '부산'], f);
    assert.equal(String(back.items[1].금액), '70.5', f);
  }
  assert.match(render(ROWS, 'tsv').bytes.toString('utf8'), /^지역\t금액\tnote\n/);
  assert.throws(() => parse('{"a":1}\nnot json', 'jsonl'), /Line 2/);
});

test('XML: attributes, repeated elements, text, CDATA; values written back read the same', () => {
  const data = parseXml('<?xml version="1.0"?><!-- c --><feed lang="ko"><entry id="1"><title>첫 &amp; 글</title><n>3</n></entry><entry id="2"><title><![CDATA[<b>둘</b>]]></title></entry><note>hi<i>x</i></note></feed>');
  assert.equal(data.feed['@lang'], 'ko');
  assert.equal(data.feed.entry.length, 2);
  assert.equal(data.feed.entry[0].title, '첫 & 글');
  assert.equal(data.feed.entry[0].n, 3);
  assert.equal(data.feed.entry[1].title, '<b>둘</b>');
  assert.equal(data.feed.note['#text'], 'hi');
  const again = parseXml(toXml(data));
  assert.deepEqual(again, data);
  const rows = parse(render(ROWS, 'xml').bytes, 'xml').data.items.item;
  assert.equal(rows[1].지역, '부산');
});

test('YAML: maps, lists of maps, scalars, quotes, comments, block text, flow lists', () => {
  const y = parseYaml(`# settings
name: "My agent"   # comment
count: 3
ratio: 0.5
on: yes
none: ~
tags: [a, "b c", 3]
inline: {x: 1, y: two}
people:
  - name: Kim
    age: 30
  - name: 'O''Brien'
    langs:
      - ko
      - en
notes: |
  line 1
  line 2
folded: >
  one
  two
`);
  assert.deepEqual(y, { name: 'My agent', count: 3, ratio: 0.5, on: true, none: null, tags: ['a', 'b c', 3], inline: { x: 1, y: 'two' }, people: [{ name: 'Kim', age: 30 }, { name: "O'Brien", langs: ['ko', 'en'] }], notes: 'line 1\nline 2\n', folded: 'one two\n' });
  for (const v of [y, ROWS, { a: [], b: {}, c: 'x: y', d: '010', e: 'true', f: 'multi\nline' }]) assert.deepEqual(parseYaml(toYaml(v)), JSON.parse(JSON.stringify(v)));
  assert.throws(() => parseYaml('a: 1\n  b: 2'), /YAML line 2/);
});

test('RTF: Korean and symbols as \\uN, headings bold, read back as text', () => {
  const rtf = writeRtf(MD, { title: '보고' });
  assert.match(rtf, /^\{\\rtf1/);
  assert.ok(/^[\x00-\x7f]*$/.test(rtf), 'RTF is plain ASCII');
  const text = rtfText(rtf);
  for (const s of ['분기 보고', '매출 12% 증가', '서울\t100', 'code()']) assert.ok(text.includes(s), s);
  assert.equal(rtfText('{\\rtf1{\\fonttbl{\\f0 Arial;}}\\f0 caf\\\'e9 \\u54620?\\u44544? {\\*\\ignored x}ok\\par next}'), 'café 한글 ok\nnext');
});

test('ODT: the mimetype entry comes first and is stored; headings, lists, tables and code read back', () => {
  const bytes = writeOdt(MD, { title: '보고' });
  assert.equal(bytes.subarray(30, 38).toString('latin1'), 'mimetype');
  assert.equal(bytes.readUInt16LE(8), 0, 'stored, not deflated');
  assert.equal(bytes.subarray(38, 38 + 39).toString('latin1'), 'application/vnd.oasis.opendocument.text');
  const files = unzip(bytes);
  assert.match(files.get('content.xml')().toString('utf8'), /<table:table /);
  const r = readOdt(bytes);
  assert.match(r.markdown, /^# 분기 보고/);
  assert.match(r.markdown, /## 다음 단계/);
  for (const s of ['매출 12% 증가', '서울', '100', 'code()']) assert.ok(r.text.includes(s), s);
});

test('PPTX: a slide per heading with bullets; long slides continue; read back slide by slide', () => {
  const bytes = writePptx(MD, { title: '보고' });
  const files = unzip(bytes);
  for (const p of ['[Content_Types].xml', 'ppt/presentation.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml']) assert.ok(files.has(p), p);
  const r = readPptx(bytes);
  assert.equal(r.count, 2);
  assert.deepEqual(r.slides.map((s) => s.title), ['분기 보고', '다음 단계']);
  assert.match(r.slides[0].text, /매출 12% 증가\n신규 고객 31/);
  const many = slidesOf(`# Long\n${Array.from({ length: 30 }, (_, i) => `- item ${i}`).join('\n')}`);
  assert.deepEqual(many.map((s) => s.title), ['Long', 'Long (2)', 'Long (3)']);
  assert.equal(slidesOf('just text', 'T')[0].title, 'T');
});

// ───────────────────────── Read: sources

test('Read a folder: matching files (several patterns, subfolders), each parsed, errors kept per file', async () => {
  fs.mkdirSync(path.join(work, 'docs/sub'), { recursive: true });
  fs.writeFileSync(path.join(work, 'docs/a.md'), '# A\n\ntext a');
  fs.writeFileSync(path.join(work, 'docs/b.csv'), 'x,y\n1,2');
  fs.writeFileSync(path.join(work, 'docs/skip.log'), 'no');
  fs.writeFileSync(path.join(work, 'docs/bad.json'), '{oops');
  fs.writeFileSync(path.join(work, 'docs/sub/c.md'), '# C');
  assert.deepEqual(listFolder(path.join(work, 'docs'), '*.md', { recursive: true }).map((f) => path.basename(f)), ['a.md', 'c.md']);
  const r = await ok([{ type: 'io.read', config: { source: 'folder', folder: 'docs', pattern: '*.md;*.csv;*.json', recursive: false } }]);
  const o = out(r, 0);
  assert.deepEqual(o.files.map((f) => f.name), ['a.md', 'b.csv', 'bad.json']);
  assert.equal(o.files[1].items[0].y, 2);
  assert.match(o.files[2].error, /Not JSON/);
  assert.match(o.text, /## a\.md\n\n# A/);
  const deep = out(await ok([{ type: 'io.read', config: { source: 'folder', folder: 'docs', pattern: '*.md', recursive: true, limit: 1 } }]), 0);
  assert.equal(deep.count, 1);
});

test('Read a full path outside the work folder only when commands are allowed', async () => {
  const file = path.join(outside, '외부.txt');
  fs.writeFileSync(file, '밖의 파일');
  assert.equal(out(await ok([{ type: 'io.read', config: { source: 'path', fullPath: file } }]), 0).text, '밖의 파일');
  assert.equal((await flow([{ type: 'io.read', config: { source: 'file', path: file } }])).error.code, 'PATH_OUTSIDE', 'the work-folder source still refuses it');
  core.settings.update({ allowShell: false });
  try {
    const r = await flow([{ type: 'io.read', config: { source: 'path', fullPath: file } }]);
    assert.equal(r.error.code, 'SHELL_DISABLED');
  } finally { core.settings.update({ allowShell: true }); }
});

test('Read a web API with method, headers and a JSON body', async () => {
  const r = await ok([{ type: 'io.read', config: { source: 'api', url: `${base}/api/items`, method: 'POST', headers: [{ key: 'Authorization', value: 'Bearer {{ input.token }}' }], body: '{{ input.query }}' } }], { token: 'abc', query: { q: '찾기' } });
  const o = out(r, 0);
  assert.equal(o.format, 'json');
  assert.equal(o.status, 200);
  assert.deepEqual(o.data, { method: 'POST', auth: 'Bearer abc', got: { q: '찾기' }, items: [{ id: 1 }, { id: 2 }] });
  assert.equal(seen.at(-1).headers['content-type'], 'application/json');
  assert.equal((await flow([{ type: 'io.read', config: { source: 'api', url: `${base}/missing` } }])).error.code, 'HTTP_404');
});

test('Read the clipboard, a command\'s output, base64 and data: URLs', async () => {
  fs.writeFileSync(clip, 'a,b\n1,2', 'utf8');
  assert.deepEqual(out(await ok([{ type: 'io.read', config: { source: 'clipboard', format: 'csv' } }]), 0).items, [{ a: 1, b: 2 }]);
  const cmd = out(await ok([{ type: 'io.read', config: { source: 'command', command: 'node -e "console.log(JSON.stringify({n:42}))"', format: 'json' } }]), 0);
  assert.deepEqual(cmd.data, { n: 42 });
  assert.equal(cmd.exitCode, 0);
  const b64 = Buffer.from('# 제목', 'utf8').toString('base64');
  assert.equal(out(await ok([{ type: 'io.read', config: { source: 'base64', data: b64, format: 'markdown' } }]), 0).headings[0].text, '제목');
  assert.equal(out(await ok([{ type: 'io.read', config: { source: 'base64', data: `data:text/csv;base64,${Buffer.from('x\n5').toString('base64')}` } }]), 0).items[0].x, 5);
  assert.equal((await flow([{ type: 'io.read', config: { source: 'base64', data: '***' } }])).error.code, 'BAD_BASE64');
});

test('the clipboard is refused on a web server (not this computer)', async () => {
  const ctx = { config: { source: 'clipboard' }, value: () => '', log: () => {}, services: { isLocal: () => false, allowShell: () => false, workDir: () => work } };
  await assert.rejects(IO_EXECUTORS['io.read'](ctx), (err) => err.code === 'NOT_LOCAL');
});

test('Read text in another encoding (EUC-KR CSV); binary files are left alone', async () => {
  const eucKr = Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb3, 0xaa, 0xc0, 0xcc, 0x0a, 0xb1, 0xe8, 0x2c, 0x33, 0x30]); // 이름,나이\n김,30
  fs.writeFileSync(path.join(work, 'old.csv'), eucKr);
  const o = out(await ok([{ type: 'io.read', config: { source: 'file', path: 'old.csv', encoding: 'euc-kr' } }]), 0);
  assert.deepEqual(o.items, [{ 이름: '김', 나이: 30 }]);
  const pdf = render('# x', 'pdf').bytes;
  assert.equal(decodeText(pdf, 'euc-kr', 'auto', 'a.pdf'), pdf);
});

// ───────────────────────── Save: targets and modes

test('Save in several formats at once, then read each back', async () => {
  const r = await ok([{ type: 'io.write', config: { value: '{{ input.md }}', format: 'docx', also: ['pdf', 'pptx', 'odt', 'rtf', 'html', 'docx'], path: 'multi/report' } }], { md: MD });
  const o = out(r, 0);
  assert.deepEqual(o.files.map((f) => path.extname(f.path)), ['.docx', '.pdf', '.pptx', '.odt', '.rtf', '.html']);
  for (const f of o.files) {
    const back = parse(fs.readFileSync(f.path), 'auto', { name: f.path });
    assert.ok(back.text.includes('분기 보고'), `${f.format}: ${back.text.slice(0, 60)}`);
  }
});

test('Save modes: overwrite, numbered new names, time stamps, appending rows', async () => {
  const save = (config) => ok([{ type: 'io.write', config: { format: 'text', path: 'modes/log', ...config } }]);
  await save({ value: 'one' });
  await save({ value: 'two' });
  assert.equal(fs.readFileSync(path.join(work, 'modes/log.txt'), 'utf8'), 'two');
  const n2 = out(await save({ value: 'three', mode: 'number' }), 0);
  const n3 = out(await save({ value: 'four', mode: 'number' }), 0);
  assert.deepEqual([path.basename(n2.path), path.basename(n3.path)], ['log (2).txt', 'log (3).txt']);
  const ts = out(await save({ value: 'x', mode: 'timestamp' }), 0);
  assert.match(path.basename(ts.path), /^log-\d{8}-\d{6}\.txt$/);
  const rows = (items) => ok([{ type: 'io.write', config: { value: '{{ input.items }}', format: 'csv', path: 'modes/table', mode: 'append' } }], { items });
  await rows([{ a: 1, b: 2 }]);
  await rows([{ a: 3, b: 4 }]);
  assert.equal(fs.readFileSync(path.join(work, 'modes/table.csv'), 'utf8').trim(), 'a,b\n1,2\n3,4');
  const jl = (v) => ok([{ type: 'io.write', config: { value: '{{ input.v }}', format: 'jsonl', path: 'modes/events', mode: 'append' } }], { v });
  await jl({ e: 1 });
  await jl([{ e: 2 }, { e: 3 }]);
  assert.deepEqual(parse(fs.readFileSync(path.join(work, 'modes/events.jsonl')), 'jsonl').items, [{ e: 1 }, { e: 2 }, { e: 3 }]);
  assert.equal((await flow([{ type: 'io.write', config: { value: 'x', format: 'pdf', path: 'modes/x', mode: 'append' } }])).error.code, 'CANNOT_APPEND');
});

test('Save with a UTF-8 BOM (CSV for Excel), to a full path, to the clipboard and to a webhook', async () => {
  const bom = out(await ok([{ type: 'io.write', config: { value: '{{ input.rows }}', format: 'csv', path: 'bom/t', bom: true } }], { rows: ROWS }), 0);
  assert.equal(fs.readFileSync(bom.path).subarray(0, 3).toString('hex'), 'efbbbf');
  const full = path.join(outside, 'deep', 'result');
  const p = out(await ok([{ type: 'io.write', config: { value: '# 밖', format: 'markdown', target: 'path', fullPath: full } }]), 0);
  assert.equal(p.path, `${full}.md`);
  assert.equal(fs.readFileSync(p.path, 'utf8'), '# 밖');
  await ok([{ type: 'io.write', config: { value: '{{ input.rows }}', format: 'tsv', target: 'clipboard' } }], { rows: ROWS });
  assert.match(fs.readFileSync(clip, 'utf8'), /^지역\t금액\tnote\n서울\t100/);
  const hook = out(await ok([{ type: 'io.write', config: { value: '{{ input.md }}', format: 'pptx', target: 'http', url: `${base}/hook`, headers: [{ key: 'X-Key', value: 'k1' }] } }], { md: MD }), 0);
  assert.equal(hook.status, 201);
  assert.equal(hook.response.type, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  const sent = seen.at(-1);
  assert.equal(sent.headers['x-key'], 'k1');
  assert.equal(readPptx(sent.body).count, 2);
});

// ───────────────────────── Convert & save (several formats)

test('Convert & save: the previous output in several formats, a Save step\'s file, a ZIP bundle', async () => {
  const r = await ok([{ type: 'io.convert', config: { value: '{{ input.md }}', formats: ['pdf', 'docx', 'pptx', 'odt', 'yaml'], folder: 'conv', name: '보고서' } }], { md: MD });
  const o = out(r, 0);
  assert.deepEqual(o.files.map((f) => path.basename(f.path)), ['보고서.pdf', '보고서.docx', '보고서.pptx', '보고서.odt', '보고서.yaml']);
  for (const f of o.files.filter((x) => x.format !== 'yaml')) assert.ok(parse(fs.readFileSync(f.path), 'auto', { name: f.path }).text.includes('분기 보고'), f.format);
  // after a Save node: the file it wrote is read and converted, named like it
  const chain = await ok([{ type: 'io.write', config: { value: '{{ input.rows }}', format: 'xlsx', path: 'conv/src/sales' } }, { type: 'io.convert', config: { formats: ['csv', 'json', 'html'], folder: 'conv/out' } }], { rows: ROWS });
  const c = out(chain, 1);
  assert.deepEqual(c.files.map((f) => path.basename(f.path)), ['sales.csv', 'sales.json', 'sales.html']);
  assert.deepEqual(JSON.parse(fs.readFileSync(c.files[1].path, 'utf8')).map((x) => x.지역), ['서울', '부산']);
  const again = out(await ok([{ type: 'io.convert', config: { source: 'file', path: 'conv/src/sales.xlsx', formats: ['csv'], folder: 'conv/out', mode: 'number' } }]), 0);
  assert.equal(path.basename(again.path), 'sales (2).csv');
  const z = out(await ok([{ type: 'io.convert', config: { value: '{{ input.md }}', formats: ['markdown', 'rtf', 'pptx'], folder: 'conv', name: 'bundle', zip: true } }], { md: MD }), 0);
  assert.equal(path.basename(z.path), 'bundle.zip');
  assert.deepEqual([...unzip(fs.readFileSync(z.path)).keys()], ['bundle.md', 'bundle.rtf', 'bundle.pptx']);
  assert.equal((await flow([{ type: 'io.convert', config: { value: 'x', formats: [] } }])).error.code, 'NO_FORMATS');
});
