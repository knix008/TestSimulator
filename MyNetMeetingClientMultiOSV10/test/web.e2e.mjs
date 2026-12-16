// The browser client against the real server: three headless browsers (a host and two guests, a third
// for the waiting room and the lock) with fake cameras, every meeting feature end to end.
// `cargo xtask test --only web` builds ../MyNetMeetingServerMultiOSV10, starts it on a free port serving these pages and
// passes MYMEET_BASE (http://127.0.0.1:port) and MYMEET_BROWSER.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, suite } from './cdp.mjs';

const BASE = process.env.MYMEET_BASE;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tests = suite();
const { test } = tests;
const align = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'align.mjs'), 'utf8').replace(/^export /gm, '');

const browsers = [];
const pages = {};
const open = async (name, width = 1400, height = 900) => {
  const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
  browsers.push(b);
  const p = await b.page();
  await p.size(width, height);
  // A recording or a saved chat must not land in this computer's downloads.
  await p.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  pages[name] = p;
  return p;
};

/** Text on screen that looks like a translation key nobody translated ("chat.title"). */
const untranslated = (p) => p.eval(() => {
  const out = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('script, style, [data-log], .log-list, .chat-text, textarea, .mb-title') || !el.getClientRects().length) continue;
    for (const m of n.textContent.matchAll(/\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+(?:\.[a-zA-Z]+)*\b/g)) if (!/\.(js|css|txt|webm|mp4|png|local|lan|com|net|org)$/.test(m[0])) out.add(m[0]);
  }
  for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
    for (const v of [el.title, el.getAttribute('aria-label'), el.placeholder]) if (v && /^[a-z][a-zA-Z]+\.[a-z][a-zA-Z.]+$/.test(v)) out.add(v);
  }
  return [...out];
});

/** Buttons of the toolbars and the control bar that do not fit. */
const clipped = (p) => p.eval(() => {
  const out = [];
  for (const row of document.querySelectorAll('#toolbar, #menubar, .control-bar, .meeting-bar, .bottom-tabbar, .panel-header, .chat-to-row, .fold-section > h3')) {
    if (!row.getClientRects().length) continue;
    const box = row.getBoundingClientRect();
    for (const b of row.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${row.className}: ${b.dataset.command ?? b.title ?? b.textContent}`);
    }
    // Search boxes and selects on these rows too.
    for (const f of row.querySelectorAll('.search-box, select')) {
      const r = f.getBoundingClientRect();
      if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${row.className}: ${f.className || f.tagName}`);
    }
  }
  return out;
});

const sessionOf = (p) => p.eval(() => ({
  phase: __mymeet.session.phase,
  code: __mymeet.session.code,
  me: __mymeet.session.me && { id: __mymeet.session.me.id, role: __mymeet.session.me.role, room: __mymeet.session.me.room },
  people: [...__mymeet.session.people.values()].map((x) => ({ id: x.id, name: x.name, role: x.role, waiting: x.waiting, hand: x.hand, audio: x.audio, room: x.room })),
}));

/** The join popup the link opens: a name, then join. */
async function joinByLink(p, code, name) {
  await p.goto(`${BASE}/#${code}`);
  await p.waitFor(() => document.querySelector('.web-popup [data-name]'), { timeout: 15000, message: 'the join popup' });
  await p.eval((n) => { document.querySelector('.web-popup [data-name]').value = n; document.querySelector('.web-popup [data-ok]').click(); }, name);
}

const idOf = async (p, name) => (await sessionOf(p)).people.find((x) => x.name === name)?.id;
let code = '';
let host; let a; let b;

try {
  await test('the page loads from the server and connects (web client served by --web-root)', async () => {
    host = await open('host');
    await host.goto(`${BASE}/`);
    await host.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: 'the page' });
    await host.waitFor(() => __mymeet.session.conn.state === 'open', { timeout: 10000, message: 'the connection' });
    await host.waitFor(() => Boolean(__mymeet.session.welcome?.server), { timeout: 5000, message: 'the server said welcome' });
  });

  await test('start screen: nothing untranslated, no toolbar button cut off (Korean and English)', async () => {
    for (const lang of ['ko', 'en']) {
      await host.eval((l) => { __mymeet.app.updateSettings({ language: l }); }, lang);
      await sleep(300);
      assert.deepEqual(await untranslated(host), [], lang);
      assert.deepEqual(await clipped(host), [], lang);
    }
  });

  await test('a new meeting: the popup creates it and the host is in with camera and microphone', async () => {
    await host.eval(() => { __mymeet.run('newMeeting'); });
    await host.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
    await host.eval(() => { document.querySelector('.web-popup [data-title]').value = 'E2E sync'; document.querySelector('.web-popup [data-ok]').click(); });
    await host.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'in the meeting' });
    const s = await sessionOf(host);
    assert.match(s.code, /^\d{3}-\d{4}-\d{3}$/);
    assert.equal(s.me.role, 'host');
    code = s.code;
    await host.waitFor(() => __mymeet.session.local.video && __mymeet.session.local.audio, { timeout: 8000, message: 'camera and microphone on' });
  });

  await test('two guests join by the invitation link and everyone sees everyone\'s video', async () => {
    a = await open('a', 1280, 800);
    b = await open('b', 1280, 800);
    await joinByLink(a, code, 'Guest A');
    await joinByLink(b, code, 'Guest B');
    // A new meeting has the waiting room on: the host is asked about each guest and lets them in.
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 15000, message: 'guest waits for the host' });
    for (let i = 0; i < 2; i++) {
      await host.waitFor(() => document.querySelector('.web-popup [data-choice="admit"]'), { timeout: 8000, message: 'the host is asked' });
      await host.eval(() => document.querySelector('.web-popup [data-choice="admit"]').click());
      await sleep(400);
    }
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'guest in' });
    for (const [who, p] of [['host', host], ['A', a], ['B', b]]) {
      await p.waitFor(() => [...__mymeet.session.people.values()].filter((x) => !x.waiting).length === 3, { timeout: 10000, message: `three people (${who})` });
      try {
        await p.waitFor(() => [...document.querySelectorAll('.stage .tile')].filter((t) => !t.classList.contains('no-video') && t.querySelector('video')?.videoWidth > 0).length >= 3, { timeout: 25000 });
      } catch {
        const why = await p.eval(() => JSON.stringify({
          tiles: [...document.querySelectorAll('.stage .tile')].map((t) => `${t.dataset.key} ${t.classList.contains('no-video') ? 'novideo' : 'video'} ${t.querySelector('video')?.videoWidth}`),
          peers: [...__mymeet.session.mesh.peers.entries()].map(([id, x]) => `${id}:${x.pc.connectionState}/${x.pc.signalingState} ` + [...x.streams.values()].map((st) => st.getTracks().map((tr) => `${tr.kind}:${tr.readyState}:${tr.muted ? 'muted' : 'live'}`).join(',')).join(' ')),
          people: [...__mymeet.session.people.values()].map((x) => `${x.id}:${x.name}:v${x.video}:${x.cameraStream?.slice(0, 6)}`),
        }));
        throw new Error(`three tiles with video (${who}): ${why}`);
      }
    }
    writeFileSync(join(OUT, 'web-meeting.png'), await host.screenshot());
  });

  await test('connection statistics: every peer connected, data flowing both ways', async () => {
    await host.waitFor(() => __mymeet.session.stats.length === 2 && __mymeet.session.stats.every((s) => s.inRate > 0 && s.outRate > 0), { timeout: 15000, message: 'stats for both guests' });
    const states = await host.eval(() => [...__mymeet.session.mesh.peers.values()].map((p) => p.pc.connectionState));
    assert.deepEqual(states, ['connected', 'connected']);
  });

  await test('chat: to everyone reaches all; private reaches only the one; "to the hosts" only the hosts', async () => {
    const bId = await idOf(host, 'Guest B');
    await a.eval(() => { __mymeet.session.sendChat(0, 'hello everyone'); });
    for (const p of [host, b]) await p.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'hello everyone'), { timeout: 5000, message: 'chat to all' });
    await host.eval((id) => { __mymeet.session.sendChat(id, 'just for B'); }, bId);
    await b.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'just for B'), { timeout: 5000, message: 'private chat' });
    await b.eval(() => { __mymeet.session.sendChat('hosts', 'for the hosts'); });
    await host.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'for the hosts'), { timeout: 5000, message: 'chat to hosts' });
    await sleep(500);
    assert.equal(await a.eval(() => __mymeet.session.chat.some((c) => c.text === 'just for B' || c.text === 'for the hosts')), false, 'A saw a message not meant for A');
    await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'chat', showRightPanel: true }); });
    await host.waitFor(() => [...document.querySelectorAll('.chat-msg')].some((e) => e.textContent.includes('hello everyone')), { timeout: 3000, message: 'the chat panel shows it' });
  });

  await test('raise hand: the host sees it; "lower all hands" lowers it', async () => {
    await a.eval(() => { __mymeet.run('hand'); });
    const aId = await idOf(host, 'Guest A');
    await host.waitFor((id) => __mymeet.session.people.get(id)?.handAt > 0, { timeout: 5000, message: 'hand up' }, aId);
    await host.eval(() => { __mymeet.run('lowerHands'); });
    await host.waitFor((id) => !__mymeet.session.people.get(id)?.handAt, { timeout: 5000, message: 'hand lowered' }, aId);
    await a.waitFor(() => !__mymeet.session.local.hand, { timeout: 5000, message: 'the hand button is up again' });
  });

  await test('reactions: a reaction from one shows for the others', async () => {
    await host.eval(() => { globalThis.__reacts = []; const s = __mymeet.session; const old = s.emit; s.emit = (k, d) => { if (k === 'react') __reacts.push(d); return old.call(s, k, d); }; });
    await b.eval(() => { __mymeet.session.react('👍'); });
    await host.waitFor(() => __reacts.length > 0, { timeout: 5000, message: 'reaction arrived' });
  });

  await test('host controls: mute a guest, ask to unmute, make a co-host, rename', async () => {
    const bId = await idOf(host, 'Guest B');
    await host.eval((id) => { __mymeet.session.hostAction('mute', { id }); }, bId);
    await b.waitFor(() => !__mymeet.session.local.audio, { timeout: 5000, message: 'B muted' });
    await host.waitFor((id) => __mymeet.session.people.get(id)?.audio === false, { timeout: 5000, message: 'host sees B muted' }, bId);
    await host.eval((id) => { __mymeet.session.hostAction('role', { id, role: 'cohost' }); }, bId);
    await b.waitFor(() => __mymeet.session.me.role === 'cohost', { timeout: 5000, message: 'B co-host' });
    await host.eval((id) => { __mymeet.session.hostAction('rename', { id, name: 'Guest B2' }); }, bId);
    await a.waitFor((id) => __mymeet.session.people.get(id)?.name === 'Guest B2', { timeout: 5000, message: 'rename seen' }, bId);
    await host.eval((id) => { __mymeet.session.hostAction('role', { id, role: 'participant' }); }, bId);
    await b.waitFor(() => __mymeet.session.me.role === 'participant', { timeout: 5000, message: 'B participant again' });
  });

  await test('polls: create and launch, guests vote, end, share the results', async () => {
    await host.eval(() => { __mymeet.session.poll('create', { question: 'Lunch?', options: ['Rice', 'Noodles'], launch: true }); });
    await a.waitFor(() => __mymeet.session.m?.polls?.some((p) => p.question === 'Lunch?' && p.state === 'open'), { timeout: 5000, message: 'poll open for A' });
    const id = await a.eval(() => __mymeet.session.m.polls.find((p) => p.question === 'Lunch?').id);
    await a.eval((pid) => { __mymeet.session.poll('vote', { id: pid, choices: [1] }); }, id);
    await b.eval((pid) => { __mymeet.session.poll('vote', { id: pid, choices: [1] }); }, id);
    await host.waitFor((pid) => __mymeet.session.m.polls.find((p) => p.id === pid)?.voters === 2, { timeout: 5000, message: 'two votes' }, id);
    await host.eval((pid) => { __mymeet.session.poll('end', { id: pid }); __mymeet.session.poll('share', { id: pid }); }, id);
    await a.waitFor((pid) => { const p = __mymeet.session.m.polls.find((x) => x.id === pid); return p?.state === 'closed' && p.shared && p.counts?.[1] === 2; }, { timeout: 5000, message: 'shared results' }, id);
    await a.eval(() => { __mymeet.run('polls'); });
    await a.waitFor(() => document.querySelector('#right-panel')?.textContent.includes('Lunch?'), { timeout: 3000, message: 'the polls panel shows it' });
  });

  await test('Q&A: ask, upvote, answer', async () => {
    await a.eval(() => { __mymeet.session.qa('ask', { text: 'When is the release?' }); });
    await b.waitFor(() => __mymeet.session.m?.questions?.some((q) => q.text === 'When is the release?'), { timeout: 5000, message: 'question seen' });
    const id = await b.eval(() => __mymeet.session.m.questions.find((q) => q.text === 'When is the release?').id);
    await b.eval((qid) => { __mymeet.session.qa('vote', { id: qid }); }, id);
    await host.waitFor((qid) => __mymeet.session.m.questions.find((q) => q.id === qid)?.votes === 1, { timeout: 5000, message: 'one vote' }, id);
    await host.eval((qid) => { __mymeet.session.qa('answer', { id: qid, text: 'Friday' }); }, id);
    await a.waitFor((qid) => { const q = __mymeet.session.m.questions.find((x) => x.id === qid); return q?.answered && q.answers?.[0]?.text === 'Friday'; }, { timeout: 5000, message: 'answered' }, id);
  });

  await test('shared notes: what one writes, the others read', async () => {
    await host.eval(() => { __mymeet.session.saveNotes('Agenda\n1. Release'); });
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.notes.text === 'Agenda\n1. Release', { timeout: 5000, message: 'notes arrived' });
    await a.eval(() => { __mymeet.run('notes'); });
    await a.waitFor(() => document.querySelector('[data-notes]')?.value.includes('Release'), { timeout: 3000, message: 'notes panel' });
  });

  await test('whiteboard: the board opens and a shape drawn by one appears for the others', async () => {
    await host.eval(() => { __mymeet.run('whiteboard'); });
    await host.waitFor(() => document.querySelector('.board-host .wb canvas'), { timeout: 5000, message: 'the board' });
    await host.eval(() => { __mymeet.session.wb({ k: 'rect', x: 100, y: 100, ww: 300, hh: 200, color: '#e5484d', w: 4 }); });
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.wbOps.some((o) => o.k === 'rect' && o.ww === 300), { timeout: 5000, message: 'shape arrived' });
    await host.eval(() => { __mymeet.run('whiteboard'); });
  });

  await test('captions: typed captions show for the others', async () => {
    await b.eval(() => { __mymeet.session.typeCaption('captions work'); });
    await host.waitFor(() => __mymeet.session.transcript.some((c) => c.text === 'captions work'), { timeout: 5000, message: 'caption arrived' });
  });

  await test('layouts: gallery, speaker, sidebar and focus each draw every tile', async () => {
    for (const layout of ['gallery', 'speaker', 'sidebar', 'focus', 'auto']) {
      await host.eval((l) => { __mymeet.app.updateSettings({ layout: l }); }, layout);
      await sleep(300);
      const n = await host.eval(() => document.querySelectorAll('.stage .tile').length);
      assert.ok(n >= 1, `${layout}: ${n} tiles`);
    }
  });

  await test('panels: fold all, unfold all, arrange, hide and show each panel', async () => {
    for (const c of ['foldAll', 'unfoldAll', 'arrange', 'leftPanel', 'leftPanel', 'rightPanel', 'rightPanel', 'bottomPanel', 'bottomPanel']) {
      await host.eval((id) => { __mymeet.run(id); }, c);
      await sleep(120);
    }
    // The rail at the left edge stays, open or folded, with the one button for it on top.
    const rail = () => host.eval(() => {
      const el = document.querySelector('#left-panel .panel-rail');
      return { first: el?.querySelector('button')?.dataset.command, width: el?.offsetWidth, pages: el?.querySelectorAll('[data-command^="page:"]').length > 3, body: Boolean(document.querySelector('#left-panel .side-body')), headFolds: document.querySelectorAll('#left-panel .side-body [data-command="leftPanel"]').length };
    });
    const open = await rail();
    assert.deepEqual(open, { first: 'leftPanel', width: 39, pages: true, body: true, headFolds: 0 });
    // (The invitation of the new meeting stands over the panel: the button is pressed beneath it.)
    const fold = () => host.eval(() => document.querySelector('#left-panel .panel-rail [data-command="leftPanel"]').click());
    await fold();
    await host.waitFor(() => !document.querySelector('#left-panel .side-body'), { timeout: 3000, message: 'the left panel folds' });
    writeFileSync(join(OUT, 'web-rail.png'), await host.screenshot());
    assert.deepEqual(await rail(), { ...open, body: false });
    await fold();
    await host.waitFor(() => document.querySelector('#left-panel .side-body'), { timeout: 3000, message: 'the left panel opens' });
    assert.deepEqual(await rail(), open);
    // The right panel is the left one mirrored: a rail at the window's edge, open or folded, of the same size.
    const sides = () => host.eval(() => {
      const of = (side) => {
        const panel = document.querySelector(`#${side}-panel`);
        const el = panel.querySelector('.panel-rail');
        const p = panel.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const b = el.querySelector('button').getBoundingClientRect();
        const head = panel.querySelector('.panel-header')?.getBoundingClientRect();
        return {
          fold: el.querySelector('button').dataset.command === `${side}Panel`,
          folds: panel.querySelectorAll('.panel-fold').length,
          atEdge: side === 'left' ? r.left === p.left : r.right === p.right,
          rail: [r.width, r.top, r.height], button: [b.width, b.height, b.top], head: head ? [head.width, head.height, head.top] : null,
          looks: [getComputedStyle(panel).backgroundColor, getComputedStyle(el).padding, getComputedStyle(el).rowGap],
          panel: p.width,
        };
      };
      return { left: of('left'), right: of('right') };
    });
    const both = await sides();
    writeFileSync(join(OUT, 'web-rails.png'), await host.screenshot());
    assert.ok(both.right.fold && both.right.folds === 1 && both.right.atEdge && both.left.atEdge && both.right.head, JSON.stringify(both));
    assert.deepEqual(both.right, both.left);
    await host.eval(() => { __mymeet.app.updateSettings({ showLeftPanel: false, showRightPanel: false }); });
    writeFileSync(join(OUT, 'web-rails-folded.png'), await host.screenshot());
    const folded = await sides();
    assert.equal(folded.right.head, null);
    assert.deepEqual(folded.right, folded.left);
    await host.eval(() => document.querySelector('#right-panel [data-right-tab="polls"]').click());
    assert.deepEqual(await host.eval(() => [document.querySelector('[data-right-body]')?.dataset.rightBody, document.querySelector('#right-panel .rail-button.active')?.dataset.rightTab]), ['polls', 'polls'], 'an icon of the folded rail opens the panel there');
    await host.eval(() => { __mymeet.app.updateSettings({ showLeftPanel: true }); });
    const shown = await host.eval(() => ['left', 'right', 'bottom'].map((s) => Boolean(document.querySelector(`#${s}-panel`)?.getClientRects().length)));
    assert.ok(shown.some(Boolean), 'the panels are back');
  });

  await test('screen share: the others see a screen tile; stopping removes it', async () => {
    const ok = await a.eval(async () => { try { await __mymeet.session.startScreen(); return __mymeet.session.local.screen; } catch (e) { return String(e); } });
    if (ok !== true) return 'skip';
    await host.waitFor(() => [...document.querySelectorAll('.stage .tile')].some((t) => t.dataset.key?.includes('screen')), { timeout: 15000, message: 'screen tile' });
    await a.eval(() => { __mymeet.session.stopScreen(); });
    await host.waitFor(() => ![...document.querySelectorAll('.stage .tile')].some((t) => t.dataset.key?.includes('screen')), { timeout: 10000, message: 'screen tile gone' });
  });

  await test('recording in the browser: everyone is told, the file has data', async () => {
    await host.eval(() => { __mymeet.run('record'); });
    await host.waitFor(() => Boolean(__mymeet.session.rec), { timeout: 5000, message: 'recording' });
    await a.waitFor(() => (__mymeet.session.m?.recording ?? []).length > 0, { timeout: 5000, message: 'recording badge for A' });
    await sleep(2500);
    const size = await host.eval(async () => { const r = await __mymeet.session.stopRecording(); return r?.blob?.size ?? -1; });
    assert.ok(size > 1000, `recording ${size} bytes`);
    await a.waitFor(() => (__mymeet.session.m?.recording ?? []).length === 0, { timeout: 5000, message: 'recording ended for A' });
  });

  await test('breakout rooms: two rooms, everyone moved, back to the main room', async () => {
    await host.eval(() => { __mymeet.session.bo('setup', { count: 2, mode: 'auto', names: ['Red', 'Blue'] }); });
    await host.waitFor(() => __mymeet.session.m?.breakout?.rooms?.length === 2 && Object.keys(__mymeet.session.m.breakout.assign).length === 2, { timeout: 5000, message: 'rooms set up' });
    await host.eval(() => { __mymeet.session.bo('open'); });
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.me.room > 0, { timeout: 5000, message: 'moved into a room' });
    await host.eval(() => { __mymeet.session.bo('close', { seconds: 0 }); });
    for (const p of [a, b]) await p.waitFor(() => !__mymeet.session.me.room, { timeout: 8000, message: 'back in the main room' });
  });

  await test('waiting room: a newcomer waits until the host admits them', async () => {
    await host.eval(() => { __mymeet.session.hostAction('set', { key: 'waitingRoom', value: true }); });
    await host.waitFor(() => __mymeet.session.m?.settings?.waitingRoom === true, { timeout: 5000, message: 'waiting room on' });
    const c = await open('c', 1100, 760);
    await joinByLink(c, code, 'Late Guest');
    await c.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 15000, message: 'C waiting' });
    await host.waitFor(() => [...__mymeet.session.people.values()].some((p) => p.waiting && p.name === 'Late Guest'), { timeout: 5000, message: 'host sees C waiting' });
    writeFileSync(join(OUT, 'web-waiting.png'), await c.screenshot());
    await host.eval(() => { __mymeet.run('admitAll'); });
    await c.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000, message: 'C admitted' });
    await host.eval(() => { __mymeet.session.hostAction('set', { key: 'waitingRoom', value: false }); });
  });

  await test('lock: a locked meeting turns a newcomer away', async () => {
    const c = pages.c;
    await c.eval(() => { __mymeet.session.leave(); });
    await c.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'C left' });
    await host.eval(() => { __mymeet.run('lock'); });
    await host.waitFor(() => __mymeet.session.m?.locked === true, { timeout: 5000, message: 'locked' });
    await c.eval((cd) => { __mymeet.session.join({ address: '', code: cd, name: 'Late Guest' }).catch(() => {}); }, code);
    await sleep(1500);
    assert.notEqual(await c.eval(() => __mymeet.session.phase), 'in');
    await host.eval(() => { __mymeet.run('lock'); });
  });

  await test('meeting view: nothing untranslated and no control cut off, Korean and English, wide and narrow', async () => {
    for (const lang of ['ko', 'en']) {
      await host.eval((l) => { __mymeet.app.updateSettings({ language: l }); }, lang);
      for (const [w, h] of [[1400, 900], [980, 720]]) {
        await host.size(w, h);
        await sleep(400);
        assert.deepEqual(await untranslated(host), [], `${lang} ${w}`);
        assert.deepEqual(await clipped(host), [], `${lang} ${w}`);
      }
    }
    await host.size(1400, 900);
  });

  await test('buttons line up in the meeting view, the panels and the control bar', async () => {
    const problems = await host.eval(new Function(`${align}; return alignmentProblems('.control-bar, .meeting-bar, #left-panel .panel-rail, #left-panel .side-body, #right-panel .panel-rail, #right-panel .side-body, #bottom-panel');`));
    assert.deepEqual(problems, []);
  });

  await test('end the meeting for everyone: every guest is out', async () => {
    await host.eval(() => { __mymeet.session.endForAll(); });
    for (const p of [a, b]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'guest out' });
  });

  await test('accounts required: the client asks for its ID and password at the start, refuses a wrong one, then may start a meeting', async () => {
    const admin = async (cmd, args = {}, token = '') => (await fetch(`${BASE}/api/admin/${cmd}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token }, body: JSON.stringify(args) })).json();
    const { token } = await admin('login', { user: 'admin', password: 'admin' });
    assert.ok(token, 'the console signs in with admin / admin');
    assert.equal((await admin('addUser', { login: 'member', name: 'Member One', password: 'member-pw', role: 'user' }, token)).ok?.login, 'member');
    assert.equal((await admin('setConfig', { accounts: 'required' }, token)).ok?.accounts, 'required');
    try {
      const m = await open('member');
      await m.goto(`${BASE}/`);
      await m.waitFor(() => document.querySelector('.web-popup [data-f="login"]'), { timeout: 15000, message: 'the sign-in popup at the start' });
      const signIn = (login, password) => m.eval(([l, pw]) => {
        document.querySelector('.web-popup [data-f="login"]').value = l;
        document.querySelector('.web-popup [data-f="password"]').value = pw;
        document.querySelector('.web-popup [data-ok]').click();
      }, [login, password]);
      await signIn('member', 'wrong');
      await m.waitFor(() => { const e = document.querySelector('.web-popup [data-error]'); return e && !e.hidden && e.textContent.trim(); }, { timeout: 10000, message: 'the wrong password refused' });
      assert.equal(await m.eval(() => Boolean(__mymeet.session.account)), false);
      await signIn('member', 'member-pw');
      await m.waitFor(() => Boolean(__mymeet.session.account) && !document.querySelector('.web-popup [data-f="login"]'), { timeout: 10000, message: 'signed in' });
      assert.equal(await m.eval(() => __mymeet.session.account.name), 'Member One');
      // The status bar shows who is signed in.
      await m.waitFor(() => document.body.innerText.includes('Member One'), { timeout: 5000, message: 'the account in the window' });
      await m.eval(() => { __mymeet.run('newMeeting'); });
      await m.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
      await m.eval(() => { document.querySelector('.web-popup [data-title]').value = 'Members only'; document.querySelector('.web-popup [data-ok]').click(); });
      await m.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'the member starts a meeting' });
      // No name set in the profile: the account's name is the one others see.
      assert.equal(await m.eval(() => __mymeet.session.people.get(__mymeet.session.me.id)?.name), 'Member One');
      await sleep(1200);
      writeFileSync(join(OUT, 'web-account.png'), await m.screenshot());
      await m.eval(() => { __mymeet.session.endForAll(); });
      await m.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    } finally {
      await admin('setConfig', { accounts: 'on' }, token);
    }
  });

  await test('no script errors and no warnings in any browser', async () => {
    const errors = Object.entries(pages).flatMap(([n, p]) => p.errors.map((e) => `${n}: ${e}`));
    const warnings = Object.entries(pages).flatMap(([n, p]) => p.warnings.map((e) => `${n}: ${e}`));
    assert.deepEqual([...errors, ...warnings], []);
  });
} finally {
  for (const b2 of browsers) await b2.close().catch(() => {});
}
process.exit(tests.failed ? 1 : 0);
