// The third part of the feature catalogue (F113 …), run by plus.mjs with its helpers: documents written
// together, clips, and team chat whose old messages the server no longer keeps.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEYS = { Enter: ['Enter', 13], Backspace: ['Backspace', 8], Tab: ['Tab', 9], ArrowLeft: ['ArrowLeft', 37], End: ['End', 35], Home: ['Home', 36] };

export async function togetherTests({ test, newPage, meeting, end, click, shot, lined, until, untranslated, OUT }) {
  /** A window whose person team chat knows by this name. */
  const person = async (name) => {
    const p = await newPage(name);
    await named(p, name);
    return p;
  };
  const named = async (p, name) => {
    // (The change from the start page is a moving picture: places on the page are measured after it.)
    await p.eval(() => { __mymeet.app.updateSettings({ screenTransition: 'none' }); });
    await p.eval((n) => __mymeet.app.setProfileName(n), name);
    await p.waitFor((n) => { const tm = __mymeet.session.team; return tm?.open && tm.users.get(tm.me)?.name === n; }, { timeout: 8000, message: `${name} in team chat` }, name);
  };
  const go = async (p, page) => {
    await p.eval((x) => { __mymeet.run(`page:${x}`); }, page);
    await p.waitFor((x) => document.querySelector(`.page[data-page="${x}"]`), { timeout: 5000, message: `the page ${page}` }, page);
  };
  const type = (p, text) => p.send('Input.insertText', { text });
  const press = async (p, name, modifiers = 0) => {
    const [code, keyCode] = KEYS[name] ?? [`Key${name.toUpperCase()}`, name.toUpperCase().charCodeAt(0)];
    const base = { key: name, code, windowsVirtualKeyCode: keyCode, modifiers };
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(name === 'Enter' ? { type: 'keyDown', text: '\r' } : {}) });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const CTRL = 2;
  /** What the page shows of the document: its lines. */
  const lines = (p) => p.eval(() => [...document.querySelectorAll('.docs-page .doc-text > .dl')].map((l) => l.textContent));
  const same = (p, want, what) => until(() => lines(p), (v) => JSON.stringify(v) === JSON.stringify(want), what, 8000);
  const saved = (p) => p.waitFor(() => document.querySelector('[data-doc-state]')?.dataset.state === 'saved', { timeout: 8000, message: 'saved' });
  const newDoc = async (p, title) => {
    await go(p, 'docs');
    await p.waitFor(() => document.querySelector('[data-doc="new"]:not(:disabled)'), { timeout: 8000, message: 'a new document may be made' });
    await click(p, '[data-doc="new"]');
    await p.waitFor(() => document.querySelector('.doc-text')?.isContentEditable && document.activeElement?.matches('.doc-text'), { timeout: 8000, message: 'the document is open, the cursor in it' });
    if (title) {
      await p.eval((x) => { const i = document.querySelector('[data-doc-title]'); i.value = x; i.dispatchEvent(new Event('change', { bubbles: true })); }, title);
      await p.waitFor((x) => __mymeet.docs.open.doc.title === x, { timeout: 5000, message: 'its title' }, title);
    }
    return p.eval(() => __mymeet.docs.open.id);
  };
  const openDoc = async (p, id, title) => {
    await go(p, 'docs');
    await p.waitFor((x) => document.querySelector(`[data-doc-row="${x}"]`), { timeout: 8000, message: `"${title}" in the list` }, id);
    await click(p, `[data-doc-row="${id}"] .doc-open`);
    await p.waitFor(() => __mymeet.docs.open?.sync.ready && __mymeet.docs.open.sync.online, { timeout: 8000, message: `"${title}" is open` });
  };
  const share = async (p, everyone) => {
    await click(p, '.doc-head [data-doc="share"]');
    await p.waitFor(() => document.querySelector('.popup-kind-doc-share'), { timeout: 5000, message: 'the sharing window' });
    await p.eval((v) => { const s = document.querySelector('.popup-kind-doc-share [data-everyone]'); s.value = v; document.querySelector('.popup-kind-doc-share [data-ok]').click(); }, everyone);
    await p.waitFor((v) => __mymeet.docs.open?.doc.everyone === v, { timeout: 5000, message: 'shared' }, everyone);
  };
  const caret = (p, at) => p.eval((n) => { const e = __mymeet.docs.open.editor; e.text.focus(); e.select(n < 0 ? e.end : n); }, at);

  await test('F113 a document written together: two people write in it at the same moment, see each other\'s cursor, and undo only their own', async () => {
    const A = await person('Ada');
    const B = await person('Bea');
    const id = await newDoc(A, 'Trip plan');
    await type(A, 'Plan for Monday');
    await press(A, 'Enter');
    await type(A, 'Bring maps');
    await same(A, ['Plan for Monday', 'Bring maps'], 'what Ada wrote');
    await saved(A);
    await share(A, 'edit');
    await openDoc(B, id, 'Trip plan');
    await same(B, ['Plan for Monday', 'Bring maps'], 'Bea reads it');
    assert.equal(await B.eval(() => document.querySelector('[data-doc-title]').value), 'Trip plan');
    // Both at once: Ada in the first line, Bea at the end of the second.
    await caret(A, 15);
    await caret(B, -1);
    await Promise.all([(async () => { for (const c of ' and Tuesday') { await type(A, c); await sleep(25); } })(), (async () => { for (const c of ' and snacks') { await type(B, c); await sleep(31); } })()]);
    const both = ['Plan for Monday and Tuesday', 'Bring maps and snacks'];
    await same(A, both, 'Ada sees both');
    await same(B, both, 'Bea sees both');
    // Each sees the other's cursor where it is.
    await A.waitFor(() => document.querySelector('.doc-caret b')?.textContent === 'Bea', { timeout: 5000, message: 'Bea\'s cursor' });
    await B.waitFor(() => document.querySelector('.doc-caret b')?.textContent === 'Ada', { timeout: 5000, message: 'Ada\'s cursor' });
    const place = await until(() => A.eval(() => { const c = document.querySelector('.doc-caret').getBoundingClientRect(); const line = document.querySelectorAll('.doc-text > .dl')[1]; const r = document.createRange(); r.selectNodeContents(line); const b = r.getBoundingClientRect(); return [Math.round(c.left - b.right), Math.round(c.top - b.top)]; }), ([x, y]) => Math.abs(x) <= 3 && Math.abs(y) <= 8, 'Bea\'s cursor stands at the end of her line');
    assert.ok(place);
    assert.deepEqual(await A.eval(() => [...document.querySelectorAll('.doc-person')].map((x) => x.textContent)), ['B']);
    await shot(A, 'doc-two');
    // Undo takes back what Ada wrote, not what Bea did since.
    await caret(A, 0);
    for (let i = 0; i < 6 && (await lines(A))[0].includes('Tuesday'); i += 1) { await press(A, 'z', CTRL); await sleep(80); }
    const after = await lines(A);
    assert.ok(!after[0].includes('Tuesday') && after[1] === 'Bring maps and snacks', JSON.stringify(after));
    await same(B, after, 'the same for Bea');
    // Deleting it: Bea is told and is back at the list.
    await click(A, '[data-doc="back"]');
    await A.waitFor((x) => document.querySelector(`[data-doc-row="${x}"] [data-doc="delete"]`), { timeout: 5000, message: 'in Ada\'s list' }, id);
    await shot(A, 'doc-list');
    await click(A, `[data-doc-row="${id}"] [data-doc="delete"]`);
    await A.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 3000, message: 'asked' });
    await click(A, '.web-popup [data-confirm="yes"]');
    await B.waitFor(() => !__mymeet.docs.open && document.querySelector('[data-doc-list]'), { timeout: 5000, message: 'Bea is back at the list' });
    await A.waitFor((x) => !document.querySelector(`[data-doc-row="${x}"]`), { timeout: 5000, message: 'gone from the list' }, id);
  });

  await test('F114 formatting a document: the toolbar, shortcuts at the start of a line, Korean being composed while another writes, files to take away', async () => {
    const A = await person('Ana');
    const B = await person('Bo');
    const id = await newDoc(A, '');
    const cls = () => A.eval(() => [...document.querySelectorAll('.doc-text > .dl')].map((l) => l.className.replace(/^dl ?/, '')));
    const keys = async (text) => { for (const c of text) await type(A, c); };
    await keys('# Heading');
    await press(A, 'Enter');
    await keys('- one');
    await press(A, 'Enter');
    await keys('two');
    await press(A, 'Tab');
    await press(A, 'Enter');
    await press(A, 'Enter');
    await press(A, 'Enter');
    await keys('1. first');
    await press(A, 'Enter');
    await keys('second');
    await press(A, 'Enter');
    await press(A, 'Enter');
    await keys('[] todo');
    await press(A, 'Enter');
    await press(A, 'Enter');
    await keys('see https://example.org/a now');
    assert.deepEqual(await lines(A), ['Heading', 'one', 'two', 'first', 'second', 'todo', 'see https://example.org/a now']);
    assert.deepEqual(await cls(), ['h1', 'li bullet', 'li bullet in1', 'li number', 'li number', 'li check', '']);
    assert.deepEqual(await A.eval(() => [...document.querySelectorAll('.doc-text .number')].map((x) => x.dataset.n)), ['1.', '2.']);
    assert.equal(await A.eval(() => document.querySelector('.doc-text .dk')?.textContent), 'https://example.org/a', 'an address becomes a link');
    // The toolbar: the word "Heading" bold and red, the last line centred; the buttons show what is on.
    await A.eval(() => { __mymeet.docs.open.editor.select(0, 7); });
    await click(A, '.doc-tools [data-doc="f:i"]');
    await click(A, '.doc-tools [data-doc="fg"]');
    await A.waitFor(() => document.querySelector('.doc-colors .menu-item'), { timeout: 3000, message: 'the colours' });
    await shot(A, 'doc-colors');
    await A.eval(() => { document.querySelectorAll('.doc-colors .menu-item')[1].click(); });
    await A.waitFor(() => document.querySelector('.doc-text .h1 .di')?.style.color === 'rgb(229, 72, 77)', { timeout: 3000, message: 'red and italic' });
    assert.deepEqual(await A.eval(() => [...document.querySelectorAll('.doc-tools .active')].map((b) => `${b.dataset.doc}${b.dataset.value ?? ''}`)), ['f:i', 'fg', 'f:align']);
    assert.match(await A.eval(() => document.querySelector('[data-doc-style]').textContent), /1$/, 'a heading');
    await caret(A, -1);
    await click(A, '.doc-tools [data-doc="f:align"][data-value="center"]');
    assert.equal((await cls()).at(-1), 'al-center');
    // A click on the box of the checklist.
    const box = await A.eval(() => { const b = document.querySelector('.doc-text .check').getBoundingClientRect(); return [b.left + 11, b.top + 12]; });
    for (const kind of ['mousePressed', 'mouseReleased']) await A.send('Input.dispatchMouseEvent', { type: kind, x: box[0], y: box[1], button: 'left', clickCount: 1 });
    await A.waitFor(() => document.querySelector('.doc-text .checked'), { timeout: 3000, message: `done ${box} ${JSON.stringify(await A.eval(([x, y]) => { const e = document.elementFromPoint(x, y); return [e?.className, e?.outerHTML.slice(0, 120)]; }, box))}` });
    // Korean: the syllable is composed in the page while Bo writes above it.
    await saved(A);
    await share(A, 'edit');
    await openDoc(B, id, 'the document');
    await caret(A, -1);
    await press(A, 'Enter');
    await A.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    await A.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
    await caret(B, 7);
    await type(B, '!!');
    await sleep(400);
    await A.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
    await A.send('Input.insertText', { text: '한' });
    await sleep(100);
    await A.send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
    await A.send('Input.insertText', { text: '글' });
    const want = ['Heading!!', 'one', 'two', 'first', 'second', 'todo', 'see https://example.org/a now', '한글'];
    await same(A, want, 'Korean once, Bo\'s words in their place');
    await same(B, want, 'the same for Bo');
    await saved(A);
    // Paste from another program; then as Markdown.
    await A.eval(() => {
      const d = new DataTransfer();
      d.setData('text/html', '<p>Pasted <b>bold</b></p><ul><li>x</li><li>y</li></ul>');
      d.setData('text/plain', 'Pasted bold');
      document.querySelector('.doc-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    });
    await A.waitFor(() => /Pasted bold/.test(document.querySelector('.doc-text').textContent), { timeout: 3000, message: 'pasted' });
    await shot(A, 'doc-formatted');
    const files = await A.eval(async () => {
      const out = [];
      const real = URL.createObjectURL;
      URL.createObjectURL = (b) => { out.push(b); return real.call(URL, b); };
      for (const label of [0, 1]) {
        document.querySelector('[data-doc="more"]').click();
        await new Promise((r) => { setTimeout(r, 60); });
        document.querySelectorAll('.in-page-menu .menu-item')[label].click();
        await new Promise((r) => { setTimeout(r, 120); });
      }
      URL.createObjectURL = real;
      return Promise.all(out.map((b) => b.text()));
    });
    assert.match(files[0], /^# \*Heading\*!!|^# \*Heading!!\*/, files[0]);
    assert.match(files[0], /- one\n {2}- two\n[\s\S]*1\. first\n2\. second\n[\s\S]*- \[x\] todo/);
    assert.match(files[1], /<h1[^>]*>[\s\S]*Heading/);
    writeFileSync(join(OUT, 'document.html'), files[1]);
    const uneven = await A.eval(() => [...document.querySelectorAll('.doc-group')].filter((g) => new Set([...g.children].map((b) => { const r = b.getBoundingClientRect(); return `${Math.round(r.top)} ${Math.round(r.height)}`; })).size > 1).length);
    assert.equal(uneven, 0, 'the buttons of a group stand in one row');
  });

  await test('F115 a document through a lost connection, its versions, and who may do what: a reader, the people of a meeting', async () => {
    const [A, B] = await meeting(['Ida', 'Jon']);
    for (const [p, n] of [[A, 'Ida'], [B, 'Jon']]) await named(p, n);
    await newDoc(A, 'Minutes');
    await type(A, 'First draft');
    await saved(A);
    // "With this meeting": Jon is asked and opens it.
    await click(A, '.doc-head [data-doc="share"]');
    await A.waitFor(() => document.querySelector('.popup-kind-doc-share [data-meeting]'), { timeout: 5000, message: 'the sharing window' });
    await sleep(300);
    await lined(A, '.popup-kind-doc-share', 'the sharing window is lined up');
    await shot(A, 'doc-share');
    await click(A, '.popup-kind-doc-share [data-meeting]');
    await B.waitFor(() => document.querySelector('.popup-kind-doc-invite [data-confirm="yes"]'), { timeout: 5000, message: 'Jon is asked' });
    await shot(B, 'doc-invited');
    await click(B, '.popup-kind-doc-invite [data-confirm="yes"]');
    await same(B, ['First draft'], 'Jon reads it');
    assert.equal(await B.eval(() => __mymeet.session.phase), 'in', 'still in the meeting');
    // A version with a name, then everything is written over, then the version is back.
    await click(A, '[data-doc="versions"]');
    await A.waitFor(() => document.querySelector('.popup-kind-doc-versions [data-keep]'), { timeout: 5000, message: 'the versions' });
    await click(A, '.popup-kind-doc-versions [data-keep]');
    await A.waitFor(() => document.querySelector('.popup-kind-prompt [data-value]'), { timeout: 5000, message: 'its name is asked' });
    await A.eval(() => { const p = document.querySelector('.popup-kind-prompt'); p.querySelector('[data-value]').value = 'Good one'; p.querySelector('[data-ok]').click(); });
    await A.waitFor(() => /Good one/.test(document.querySelector('.doc-version')?.textContent ?? ''), { timeout: 5000, message: 'the version is listed' });
    await click(A, '.popup-kind-doc-versions [data-action="close"]');
    await A.eval(() => { const e = __mymeet.docs.open.editor; e.text.focus(); e.select(0, e.end); });
    await type(A, 'Spoilt');
    await same(B, ['Spoilt'], 'written over');
    await click(A, '[data-doc="versions"]');
    await A.waitFor(() => [...document.querySelectorAll('.doc-version')].some((v) => /Good one/.test(v.textContent)), { timeout: 5000, message: 'the versions again' });
    await A.eval(() => { [...document.querySelectorAll('.doc-version')].find((v) => /Good one/.test(v.textContent)).click(); });
    await A.waitFor(() => document.querySelector('.doc-version-text .doc-text')?.textContent === 'First draft', { timeout: 5000, message: 'what it was' });
    await shot(A, 'doc-versions');
    await lined(A, '.popup-kind-doc-versions', 'the versions are lined up');
    await click(A, '.popup-kind-doc-versions [data-restore]');
    await same(A, ['First draft'], 'restored');
    await same(B, ['First draft'], 'restored for Jon');
    // Jon's connection goes; both write; it is back: nothing is lost, nothing is there twice.
    await caret(B, -1);
    await B.send('Network.enable');
    await B.eval(() => { globalThis.__open = WebSocket; globalThis.WebSocket = class extends globalThis.__open { constructor() { super('ws://127.0.0.1:1'); } }; __mymeet.session.link.ws.close(); });
    await B.waitFor(() => document.querySelector('[data-doc-state]')?.dataset.state === 'offline', { timeout: 8000, message: 'Jon is offline' });
    await type(B, ' by Jon');
    await caret(A, 0);
    await type(A, 'The ');
    await sleep(300);
    assert.deepEqual(await lines(A), ['The First draft']);
    await B.eval(() => { globalThis.WebSocket = globalThis.__open; });
    await until(() => lines(A), (v) => v[0] === 'The First draft by Jon', 'Jon\'s words arrive', 20000).catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(await B.eval(() => { const o = __mymeet.docs.open; return { conn: __mymeet.session.conn.state, team: __mymeet.session.team.open, online: o?.sync.online, rev: o?.sync.rev, sent: o?.sync.sent, next: o?.sync.next, text: o?.sync.text, err: (__ev.doc ?? []).slice(-6) }; }))}`); });
    await same(B, ['The First draft by Jon'], 'and Ida\'s reach Jon');
    await saved(B);
    // A reader only: the toolbar is off and keys do nothing; not shared: back to the list.
    const jon = await A.eval(() => [...__mymeet.session.team.users.values()].find((u) => u.name === 'Jon').key);
    await A.eval((k) => __mymeet.session.docAsk({ op: 'share', id: __mymeet.docs.open.id, everyone: '', members: { [k]: 'view' } }), jon);
    await B.waitFor(() => document.querySelector('.doc-text')?.contentEditable === 'false' && document.querySelector('.doc-tools [data-doc="f:b"]').disabled, { timeout: 5000, message: 'only to read' });
    await B.eval(() => { document.querySelector('.doc-text').focus(); });
    await type(B, 'x');
    await sleep(200);
    assert.deepEqual(await lines(A), ['The First draft by Jon']);
    await shot(B, 'doc-reader');
    await A.eval(() => __mymeet.session.docAsk({ op: 'share', id: __mymeet.docs.open.id, everyone: '', members: {} }));
    await B.waitFor(() => !__mymeet.docs.open, { timeout: 5000, message: 'shown out' });
    await end(A);
  });

  await test('F116 a clip: filmed with a pause, sent with its picture, watched and talked about by another, its link and its end', async () => {
    const A = await person('Cal');
    const B = await person('Dee');
    await go(A, 'clips');
    await A.waitFor(() => document.querySelector('[data-clip="start"]:not(:disabled)'), { timeout: 8000, message: 'a clip may be made' });
    await sleep(300);
    await shot(A, 'clips-empty');
    await click(A, '[data-clip="kind"][data-value="camera"]');
    await click(A, '[data-clip="start"]');
    await A.waitFor(() => __mymeet.clips.recording?.ms > 1500, { timeout: 15000, message: 'filming' });
    await shot(A, 'clip-recording');
    // Another page: it goes on, and the status bar says so.
    await go(A, 'home');
    await A.waitFor(() => document.querySelector('#statusbar [data-clip-clock]'), { timeout: 3000, message: 'the clock in the status bar' });
    await go(A, 'clips');
    await click(A, '[data-clip="pause"]');
    const at = await A.eval(() => __mymeet.clips.rec.ms);
    await sleep(900);
    assert.equal(await A.eval(() => __mymeet.clips.rec.ms), at, 'no time passes in a pause');
    await click(A, '[data-clip="pause"]');
    await A.waitFor((x) => __mymeet.clips.rec.ms > x + 1500, { timeout: 8000, message: 'going on' }, at);
    await click(A, '[data-clip="stop"]');
    await A.waitFor(() => document.querySelector('[data-film-title]'), { timeout: 8000, message: 'the film to look at' });
    await A.eval(() => { const i = document.querySelector('[data-film-title]'); i.value = 'How to fold'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(300);
    await shot(A, 'clip-ready');
    await click(A, '[data-clip="send"]');
    await A.waitFor(() => __mymeet.clips.watching?.title === 'How to fold', { timeout: 20000, message: 'on the server, and shown' });
    const clip = await A.eval(() => ({ ...__mymeet.clips.watching }));
    const sees = await A.waitFor(() => { const v = document.querySelector('[data-film]'); return v?.readyState >= 1 && { w: v.videoWidth, d: v.duration }; }, { timeout: 8000, message: 'it plays' });
    assert.ok(sees.w > 100 && Number.isFinite(sees.d) && sees.d > 2.5 && Math.abs(sees.d - clip.ms / 1000) < 0.5, `a length the player knows: ${JSON.stringify({ sees, ms: clip.ms, at })}`);
    assert.ok(clip.ms < at + 4500, 'without the pause');
    // Shared with everyone: Dee finds it with its picture, watches a later moment and says something.
    await click(A, '[data-clip="share"]');
    await A.waitFor(() => document.querySelector('.popup-kind-clip-share'), { timeout: 5000, message: 'the sharing window' });
    await click(A, '.popup-kind-clip-share [data-everyone]');
    await click(A, '.popup-kind-clip-share [data-link]');
    const url = await A.waitFor(() => document.querySelector('.popup-kind-clip-share [data-url]').value, { timeout: 5000, message: 'the link' });
    await sleep(200);
    await shot(A, 'clip-share');
    await lined(A, '.popup-kind-clip-share', 'the sharing window is lined up');
    await click(A, '.popup-kind-clip-share [data-ok]');
    await A.waitFor(() => __mymeet.clips.watching.everyone && __mymeet.clips.watching.link, { timeout: 5000, message: 'shared' });
    await go(B, 'clips');
    await B.waitFor((x) => document.querySelector(`[data-clip="watch"][data-value="${x}"] img`)?.naturalWidth > 100, { timeout: 8000, message: 'the clip with its picture' }, clip.id);
    await shot(B, 'clips-list');
    await click(B, `[data-clip="watch"][data-value="${clip.id}"]`);
    await B.waitFor(() => document.querySelector('[data-film]')?.readyState >= 1, { timeout: 8000, message: 'Dee watches' });
    await B.eval(() => { document.querySelector('[data-film]').currentTime = 2; });
    await B.waitFor(() => { const v = document.querySelector('[data-film]'); return !v.seeking && Math.abs(v.currentTime - 2) < 0.2 && v.readyState >= 2; }, { timeout: 8000, message: 'a later moment' });
    await B.eval(() => { document.querySelector('[data-comment]').focus(); });
    await type(B, 'Nice fold here');
    await press(B, 'Enter');
    await A.waitFor(() => /0:02[\s\S]*Dee[\s\S]*Nice fold here/.test(document.querySelector('.clip-comment')?.textContent ?? ''), { timeout: 8000, message: 'Cal reads it' });
    assert.ok(await A.eval(() => __mymeet.clips.watching.views) >= 1, 'it was watched');
    await A.eval(() => { const v = document.querySelector('[data-film]'); v.muted = true; document.querySelector('.clip-comment [data-clip="go"]').click(); });
    await A.waitFor(() => document.querySelector('[data-film]').currentTime >= 2, { timeout: 5000, message: 'to that moment' });
    await shot(A, 'clip-watch');
    // Dee may not delete or share it; the link opens its page without the program.
    assert.equal(await B.eval(() => document.querySelector('[data-clip="delete"]')), null);
    const page = await A.eval(async (u) => { const r = await fetch(new URL(u).pathname + new URL(u).search); return [r.status, await r.text()]; }, url);
    assert.ok(page[0] === 200 && page[1].includes('How to fold') && page[1].includes('<video'), page[1].slice(0, 200));
    // Into a conversation of team chat.
    const channel = await A.eval(() => new Promise((r) => { __mymeet.session.teamWait = r; __mymeet.session.send({ t: 'team', op: 'create', name: 'crafts', public: true, members: [] }); }));
    await click(A, '[data-clip="post"]');
    await A.waitFor(() => document.querySelector('.in-page-menu .menu-item'), { timeout: 3000, message: 'the conversations' });
    await click(A, '.in-page-menu .menu-item');
    await A.waitFor((c) => __mymeet.session.team.channels.get(c)?.last?.text?.includes('/clip/'), { timeout: 5000, message: 'posted' }, channel);
    // Deleted: Dee is told.
    await click(A, '[data-clip="delete"]');
    await A.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 3000, message: 'asked' });
    await click(A, '.web-popup [data-confirm="yes"]');
    await B.waitFor(() => !__mymeet.clips.watching && !document.querySelector('[data-clip="watch"]'), { timeout: 8000, message: 'gone for Dee' });
  });

  await test('F117 a clip of the screen with one\'s face in the corner; the browser\'s "stop sharing" ends it, and it can be thrown away', async () => {
    const A = await person('Eve');
    await go(A, 'clips');
    await A.waitFor(() => document.querySelector('[data-clip="start"]:not(:disabled)'), { timeout: 8000, message: 'a clip may be made' });
    await A.eval(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
      const g = c.getContext('2d');
      g.fillStyle = '#d01010';
      g.fillRect(0, 0, 1280, 720);
      navigator.mediaDevices.getDisplayMedia = async () => { const s = c.captureStream(5); globalThis.__screen = s.getVideoTracks()[0]; g.fillRect(0, 0, 1280, 720); return s; };
    });
    await click(A, '[data-clip="kind"][data-value="both"]');
    await click(A, '[data-clip="start"]');
    await A.waitFor(() => __mymeet.clips.recording?.ms > 2200, { timeout: 15000, message: 'filming' });
    // As the browser does it: the track ends and says so.
    await A.eval(() => { __screen.stop(); __screen.dispatchEvent(new Event('ended')); });
    await A.waitFor(() => __mymeet.clips.film && document.querySelector('video.clip-preview')?.readyState >= 2, { timeout: 8000, message: 'the film' });
    const dots = await A.eval(async () => {
      const v = document.querySelector('video.clip-preview');
      const c = Object.assign(document.createElement('canvas'), { width: 100, height: 100 });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(v, 0, 0, 100, 100);
      const px = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3);
      return { screen: px(20, 20), face: px(87, 78) };
    });
    assert.ok(dots.screen[0] > 150 && dots.screen[1] < 80, `the screen, though nothing moved on it: ${dots.screen}`);
    assert.ok(!(dots.face[0] > 150 && dots.face[1] < 80 && dots.face[2] < 80), `the face over it: ${dots.face}`);
    await shot(A, 'clip-face');
    await click(A, '[data-clip="drop"]');
    await A.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 3000, message: 'asked first' });
    await click(A, '.web-popup [data-confirm="yes"]');
    await A.waitFor(() => !__mymeet.clips.film && document.querySelector('[data-clip="start"]'), { timeout: 3000, message: 'thrown away' });
    // Another one, of the screen alone, goes to the server and plays there from beginning to end.
    await click(A, '[data-clip="kind"][data-value="screen"]');
    await click(A, '[data-clip="start"]');
    await A.waitFor(() => __mymeet.clips.recording?.ms > 6000, { timeout: 15000, message: 'filming the screen' });
    await click(A, '[data-clip="stop"]');
    await A.waitFor(() => document.querySelector('[data-clip="send"]'), { timeout: 8000, message: 'the film' });
    await click(A, '[data-clip="send"]');
    await A.waitFor(() => document.querySelector('[data-film]')?.readyState >= 1 || document.querySelector('[data-film]')?.error, { timeout: 20000, message: 'on the server' });
    await sleep(800);
    const played = await A.eval(() => new Promise((r) => { const v = document.querySelector('[data-film]'); const say = () => r({ error: v.error?.message ?? '', at: Math.round(v.currentTime), of: Math.round(v.duration), ended: v.ended }); if (v.error) { say(); return; } v.onended = say; v.onerror = say; v.muted = true; v.playbackRate = 4; v.play().catch(() => {}); setTimeout(say, 6000); }));
    if (played.error) writeFileSync(join(OUT, 'bad-clip.webm'), Buffer.from(await A.eval(async () => { const b = new Uint8Array(await (await fetch(document.querySelector('[data-film]').src)).arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); }), 'base64'));
    assert.deepEqual({ error: played.error, ended: played.ended }, { error: '', ended: true }, JSON.stringify(played));
  });

  await test('F118 team chat whose old messages the server deleted by its rule: the windows read it again and show what is kept', async () => {
    const A = await person('Fay');
    const channel = await A.eval(() => new Promise((r) => { __mymeet.session.teamWait = r; __mymeet.session.send({ t: 'team', op: 'create', name: 'old-news', public: true, members: [] }); }));
    await go(A, 'team');
    await A.eval((c) => { __mymeet.onAct('team-open', { dataset: { value: String(c) } }); __mymeet.session.teamPost(c, { text: 'kept' }); }, channel);
    await A.waitFor((c) => __mymeet.session.team.messages.get(c)?.length === 1, { timeout: 5000, message: 'a message' }, channel);
    // An old one is shown still; then the server says that old ones are gone.
    await A.eval((c) => { const tm = __mymeet.session.team; tm.messages.get(c).unshift({ id: 1, from: 'x', name: 'Old', text: 'long ago', at: 1 }); __mymeet.session.onTeam({ t: 'team', op: 'expired', channels: [...tm.channels.values()] }); }, channel);
    await A.waitFor((c) => { const m = __mymeet.session.team.messages.get(c); return m?.length === 1 && m[0].text === 'kept'; }, { timeout: 5000, message: 'read again' }, channel);
    await A.waitFor(() => !/long ago/.test(document.querySelector('[data-team-body]').textContent) && /kept/.test(document.querySelector('[data-team-body]').textContent), { timeout: 5000, message: 'and shown' });
  });

  await test('F119 documents and clips in Korean and English, in a dark theme, wide and on a phone: nothing cut off or untranslated', async () => {
    const A = await person('Gus');
    const themes = await A.eval(() => __mymeet.app.state.settings.theme);
    const id = await newDoc(A, 'Notes');
    await type(A, 'Some words');
    const look = async (name) => {
      await sleep(350);
      assert.deepEqual(await untranslated(A), [], `${name}: untranslated`);
      const wide = await A.eval(() => { const page = document.querySelector('.page'); const r = page.getBoundingClientRect(); return [...page.querySelectorAll('button, input, h2, h3, .doc-paper, .clip-stage, .clip-side, .page-card')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && !e.closest('.doc-tools') && (b.right > r.right + 1 || b.left < r.left - 1); }).map((e) => e.className || e.tagName); });
      await shot(A, name);
      assert.deepEqual(wide, [], `${name}: cut off`);
    };
    for (const [w, h, size] of [[1400, 900, 'wide'], [390, 780, 'phone']]) {
      await A.size(w, h);
      if (size === 'phone') await A.eval(() => { __mymeet.app.updateSettings({ showLeftPanel: false, showRightPanel: false, theme: 'midnight' }); });
      for (const language of ['ko', 'en']) {
        await A.eval((l) => { __mymeet.app.updateSettings({ language: l }); }, language);
        await go(A, 'docs');
        if (!await A.eval(() => Boolean(__mymeet.docs.open))) await openDoc(A, id, 'Notes');
        await look(`doc-${size}-${language}`);
        assert.deepEqual(await lines(A), ['Some words'], 'the text stays when the language changes');
        await click(A, '[data-doc="back"]');
        await A.waitFor(() => document.querySelector('.doc-row'), { timeout: 5000, message: 'the list' });
        await look(`docs-${size}-${language}`);
        await go(A, 'clips');
        await look(`clips-${size}-${language}`);
      }
    }
    await A.eval((x) => { __mymeet.app.updateSettings({ theme: x }); }, themes);
  });
}
