// The way into meetings, and the right-click menus (F121–F124): called by plus.mjs.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function flowTests({ test, newPage, waitIn, untranslated, OUT }) {
  const closeAll = (p) => p.eval(() => { for (const x of document.querySelectorAll('.web-popup')) (x.querySelector('[data-action="close"]') ?? x.querySelector('[data-choice]'))?.click(); });
  const shot = async (p, name) => writeFileSync(join(OUT, `flow-${name}.png`), await p.screenshot());
  /** A real right click in the middle of an element; the labels of the menu that opened. */
  const right = async (p, selector) => {
    await p.eval(() => { if (!globalThis.__ctx) { globalThis.__ctx = []; addEventListener('contextmenu', (e) => __ctx.push(e.defaultPrevented)); } __ctx.length = 0; });
    const at = await p.waitFor((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r?.width && { x: r.left + Math.min(r.width / 2, 120), y: r.top + r.height / 2 }; }, { timeout: 6000, message: selector }, selector);
    await p.click(at.x, at.y, { button: 'right' });
    const labels = await p.waitFor(() => { const m = [...document.querySelectorAll('.popup-menu .menu-item')]; return m.length && m.map((x) => x.querySelector('.menu-label').textContent); }, { timeout: 4000, message: `the menu of ${selector}` });
    assert.ok((await p.eval(() => __ctx)).every(Boolean), `the system's own menu does not open on ${selector}`);
    assert.deepEqual(await untranslated(p), []);
    const inside = await p.eval(() => { const r = document.querySelector('.popup-menu').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
    assert.ok(inside, `the menu of ${selector} is inside the window`);
    return labels;
  };
  const pick = (p, label) => p.eval((l) => { [...document.querySelectorAll('.popup-menu .menu-item')].find((x) => x.querySelector('.menu-label').textContent === l).click(); }, label);
  const esc = (p) => p.eval(() => { document.querySelector('.menu-shield')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  /** The change of screens is over (it moves everything while it runs). */
  const settle = (p) => p.eval(() => new Promise((r) => { setTimeout(r, 1200); }));
  const newPopup = async (p, title) => {
    await p.eval(() => { __mymeet.run('newMeeting'); });
    await p.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
    await p.eval((x) => { document.querySelector('.web-popup [data-title]').value = x; }, title);
  };

  await test('F121 a meeting made is entered at once, its link in sight; a guest asks and is let in; one\'s own link and one\'s own list go straight in', async () => {
    const A = await newPage('Nari');
    await A.eval(() => { __mymeet.app.updateSettings({ language: 'ko' }); });
    await newPopup(A, 'Flow');
    await shot(A, 'new');
    await A.clickOn('.web-popup [data-ok]');
    await waitIn(A, 'Nari');
    assert.equal(await A.eval(() => __mymeet.session.me.role), 'host', 'in as the host, without waiting');
    await A.waitFor(() => document.querySelector('.web-popup [data-invite-note]'), { timeout: 5000, message: 'the invitation says what comes next' });
    await shot(A, 'ready');
    const hidden = await A.eval(() => document.querySelector('.web-popup .invite-text').value + document.querySelector('.web-popup code.link').title);
    assert.ok(!hidden.includes('hk='), 'the invitation never carries the host key');
    const own = await A.eval(() => document.querySelector('.web-popup [data-host-link] + [data-copy]').dataset.copy);
    const { code, link } = await A.eval(() => ({ code: __mymeet.session.code, link: document.querySelector('.web-popup code.link').title }));
    await closeAll(A);
    // The link stays in sight: over the stage and in the meeting's information.
    assert.ok((await A.eval(() => document.querySelector('[data-meeting-link]').title)).includes(link));
    await A.eval(() => { __mymeet.app.updateSettings({ rightTab: 'info', showRightPanel: true }); });
    assert.equal(await A.eval(() => document.querySelector('[data-info-link]').textContent), link);
    await A.eval(() => new Promise((r) => { setTimeout(r, 800); }));
    await shot(A, 'meeting');

    // A guest: told that the host is asked, then the steps while waiting.
    const G = await newPage('Gun');
    await G.goto('about:blank');
    await G.goto(`${new URL(await A.eval(() => location.href)).origin}/#${link.split('#')[1]}`);
    await G.waitFor(() => document.querySelector('.web-popup [data-join-how]'), { timeout: 20000, message: 'how one gets in' });
    assert.equal(await G.eval(() => document.querySelector('[data-join-how]').classList.contains('own')), false);
    await shot(G, 'join');
    await G.clickOn('.web-popup [data-ok]');
    await G.waitFor(() => __mymeet.session.phase === 'waiting' && document.querySelectorAll('.flow-steps li').length === 3, { timeout: 10000, message: 'waiting, with the steps' });
    await shot(G, 'waiting');
    // The host sees the list of requests; one more person joins it while it is open; one is turned away.
    const rows = (p, n, message) => p.waitFor((k) => { const r = [...document.querySelectorAll('.web-popup [data-request] .person-name')].map((x) => x.textContent); return r.length === k && r; }, { timeout: 10000, message }, n);
    const [guestName] = await rows(A, 1, 'the host is asked');
    const N = await newPage('Nobody');
    await N.eval((c) => { __mymeet.session.join({ address: '', code: c }); }, code);
    assert.deepEqual((await rows(A, 2, 'the second request joins the list')).sort(), [guestName, 'Nobody'].sort());
    await settle(A);
    await shot(A, 'asked');
    assert.deepEqual(await untranslated(A), []);
    const denyAt = await A.eval(() => { const r = [...document.querySelectorAll('[data-request]')].find((x) => x.textContent.includes('Nobody')).querySelector('[data-choice="deny"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await A.click(denyAt.x, denyAt.y);
    await rows(A, 1, 'turned away');
    await N.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'told so' });
    // "Later" does not ask again; the bar over the meeting opens the list, the panel lets in.
    await A.clickOn('.web-popup [data-later]');
    await A.eval(() => new Promise((r) => { setTimeout(r, 900); }));
    assert.equal(await A.eval(() => document.querySelectorAll('.popup-kind-admit-ask').length), 0, 'asked once');
    await A.clickOn('#meeting-bar [data-command="joinRequests"], [data-command="joinRequests"]');
    await rows(A, 1, 'the list again');
    await shot(A, 'again');
    await A.clickOn('.web-popup [data-later]');
    const labels = await right(A, '#left-panel .person-row.waiting');
    assert.equal(labels.length, 2, labels.join());
    await pick(A, labels[0]);
    await waitIn(G, 'Gun let in');
    await A.waitFor(() => !document.querySelector('[data-command="joinRequests"]'), { timeout: 5000, message: 'no request is left' });

    // The same person in another browser, with their own link: no waiting room, as a host.
    const B = await newPage('NariTwo');
    await B.goto('about:blank');
    await B.goto(`${new URL(await A.eval(() => location.href)).origin}/#${own.split('#')[1]}`);
    await B.waitFor(() => document.querySelector('.web-popup [data-join-how].own'), { timeout: 20000, message: 'known as one\'s own meeting' });
    assert.ok(!(await B.eval(() => location.href)).includes('hk='), 'the key leaves the address row');
    await settle(B); // (the popup grew by that line)
    await B.clickOn('.web-popup [data-ok]');
    await waitIn(B, 'the maker\'s second browser');
    assert.equal(await B.eval(() => __mymeet.session.me.role), 'cohost');

    // Out and back in by the list of recent meetings: at once, with no questions.
    await A.eval(() => { __mymeet.session.leave(); });
    await A.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'left' });
    await A.eval(() => { __mymeet.app.updateSettings({ page: 'home' }); });
    await closeAll(A);
    await A.waitFor(() => document.querySelector('[data-act="meeting-link"]'), { timeout: 5000, message: 'the link button in the list' });
    await A.clickOn('[data-act="meeting-link"]');
    assert.equal(await A.waitFor(() => document.querySelector('.web-popup code.link')?.title, { timeout: 6000, message: 'the link again' }), link);
    await closeAll(A);
    await A.clickOn('.meeting-row [data-act="rejoin"]');
    await waitIn(A, 'Nari again');
    assert.ok(['host', 'cohost'].includes(await A.eval(() => __mymeet.session.me.role)));
    assert.equal(await A.eval(() => __mymeet.session.code), code);

    // Over for everyone: the list offers a new one under the same title, never an error.
    await B.eval(() => { __mymeet.session.hostAction('role', { id: 0, role: 'host' }); });
    await (await A.eval(() => __mymeet.session.isHost) ? A : B).eval(() => { __mymeet.session.endForAll(); });
    await A.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    await closeAll(A);
    await A.waitFor(() => document.querySelector('.meeting-row [data-act="rejoin"]'), { timeout: 5000, message: 'the list' });
    await A.clickOn('.meeting-row [data-act="rejoin"]');
    await A.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 6000, message: 'a new one is offered' });
    await A.clickOn('.web-popup [data-confirm="yes"]');
    await waitIn(A, 'the new one');
    assert.deepEqual(await A.eval(() => [__mymeet.session.title, __mymeet.session.me.role]), ['Flow', 'host']);
    await A.eval(() => { __mymeet.session.endForAll(); });
  });

  await test('F122 a meeting booked is entered from its invitation, also with the waiting room on; people who came before the host are asked about', async () => {
    const A = await newPage('Bora');
    await A.eval(() => { __mymeet.run('schedule'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-date]'), { timeout: 5000, message: 'the booking' });
    await A.eval(() => { document.querySelector('.web-popup [data-title]').value = 'Booked'; document.querySelector('.web-popup [data-setting="waitingRoom"]').checked = true; });
    await settle(A);
    await A.clickOn('.web-popup [data-ok]');
    const link = await A.waitFor(() => document.querySelector('.web-popup [data-enter-now]') && document.querySelector('.web-popup code.link').title, { timeout: 8000, message: 'enter now' });
    await shot(A, 'booked');
    const G = await newPage('Early');
    await G.eval((c) => { __mymeet.session.join({ address: '', code: c }); }, link.split('#')[1].slice(0, 12));
    await G.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 8000, message: 'the guest waits' });
    await A.clickOn('.web-popup [data-enter-now]');
    await waitIn(A, 'Bora');
    assert.equal(await A.eval(() => __mymeet.session.me.role), 'host');
    await A.waitFor(() => document.querySelector('.web-popup [data-choice="admit"]'), { timeout: 8000, message: 'asked about the one who came first' });
    await A.eval(() => { document.querySelector('.web-popup [data-choice="admit"]').click(); });
    await waitIn(G, 'Early');
    await A.eval(() => { __mymeet.session.endForAll(); });
  });

  await test('F123 right-click menus of the program\'s own everywhere: text fields, messages, meetings, panels, popups', async () => {
    const A = await newPage('Menu');
    const { origin } = new URL(await A.eval(() => location.href));
    await A.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await A.eval(() => { __mymeet.app.updateSettings({ showStartPage: false, language: 'en' }); if (__mymeet.state.showStart) __mymeet.run('home'); });
    await settle(A);
    // Text being written: copy, cut, paste go through the field (its input event, the clipboard).
    await A.eval(() => { const i = document.querySelector('[data-home-code]'); i.value = 'abc'; i.focus(); i.select(); });
    assert.deepEqual(await right(A, '[data-home-code]'), ['Undo', 'Cut', 'Copy', 'Paste', 'Delete', 'Select all']);
    await shot(A, 'field');
    await pick(A, 'Select all');
    await right(A, '[data-home-code]');
    // (A right click keeps what is selected only when it is on it: select all again first.)
    await esc(A);
    await A.eval(() => navigator.clipboard.writeText('123-4567-890'));
    await A.eval(() => { const i = document.querySelector('[data-home-code]'); i.value = ''; });
    await right(A, '[data-home-code]');
    await pick(A, 'Paste');
    await A.waitFor(() => document.querySelector('[data-home-code]').value === '123-4567-890', { timeout: 3000, message: 'pasted' });
    await A.eval(() => { document.querySelector('[data-home-code]').value = ''; });
    // The empty part of a page, the bars and the panels.
    for (const s of ['.page-head', '#toolbar', '#menubar', '#statusbar', '#left-panel', '#right-panel', '#bottom-panel']) { assert.ok((await right(A, s)).length > 1, s); await esc(A); }
    await A.eval(() => { __mymeet.run('home'); });
    await A.waitFor(() => !document.querySelector('#start-page').hidden, { timeout: 4000, message: 'the start page' });
    await A.eval(() => new Promise((r) => { setTimeout(r, 1200); }));
    assert.ok((await right(A, '#start-page')).includes('New meeting'));
    await esc(A);
    await A.eval(() => { __mymeet.run('home'); });
    await settle(A);

    await A.eval(() => __mymeet.session.create({ address: '', title: 'Menus', settings: { waitingRoom: false } }));
    await waitIn(A, 'Menu');
    await closeAll(A);
    await A.eval(() => { __mymeet.app.updateSettings({ rightTab: 'chat', showRightPanel: true, bottomTab: 'log', showBottomPanel: true }); __mymeet.session.sendChat(0, 'Hello menu'); });
    await A.eval(() => { const x = document.querySelector('[data-chat-text]'); if (![...document.querySelectorAll('.chat-msg')].length) { x.value = 'Hello menu'; x.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-act="chat-send"]').click(); } });
    await A.waitFor(() => document.querySelector('.chat-msg'), { timeout: 5000, message: 'the message' });
    await A.eval(() => new Promise((r) => { setTimeout(r, 900); }));
    const msg = await right(A, '.chat-msg .chat-body');
    assert.ok(msg.includes('Copy the message') && msg.includes('React') && msg.includes('Delete the message'), msg.join());
    await shot(A, 'message');
    await pick(A, 'Copy the message');
    await A.waitFor(() => navigator.clipboard.readText().then((x) => x === 'Hello menu'), { timeout: 3000, message: 'the message on the clipboard' });
    assert.ok((await right(A, '.control-bar')).includes('Copy the link'));
    await shot(A, 'stage');
    await esc(A);
    assert.ok((await right(A, '.log-row')).includes('Copy this line'));
    await esc(A);
    await right(A, '.tile.self');
    await esc(A);
    // In a popup: its own buttons, not the window's.
    await A.eval(() => { __mymeet.run('invite'); });
    await A.waitFor(() => document.querySelector('.web-popup .invite-text'), { timeout: 4000, message: 'the invitation' });
    await A.eval(() => new Promise((r) => { setTimeout(r, 700); }));
    const inv = await right(A, '.web-popup code.link');
    assert.ok(inv.includes('Copy the link') && inv.includes('Copy the invitation') && !inv.includes('New meeting'), inv.join());
    await esc(A);
    await closeAll(A);
    await A.eval(() => { __mymeet.run('whiteboard'); });
    await A.waitFor(() => document.querySelector('.wb-canvas'), { timeout: 5000, message: 'the board' });
    assert.ok((await right(A, '.wb-canvas')).length >= 3);
    await esc(A);
    await A.eval(() => { __mymeet.session.endForAll(); });
  });

  await test('F124 the meeting and the sharing managed together or handed on: co-hosts, the sharing passed or shared along, the next host chosen on leaving', async () => {
    const A = await newPage('Hana');
    await A.eval(() => { __mymeet.app.updateSettings({ language: 'ko' }); return __mymeet.session.create({ address: '', title: 'Together', settings: { waitingRoom: false } }).catch(String); });
    await waitIn(A, 'Hana');
    await closeAll(A);
    const code = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Bin');
    await B.eval((c) => { __mymeet.session.join({ address: '', code: c }); }, code);
    await waitIn(B, 'Bin');
    const C = await newPage('Cho');
    await C.eval((c) => { __mymeet.session.join({ address: '', code: c }); }, code);
    await waitIn(C, 'Cho');
    await settle(A);
    const idB = await B.eval(() => __mymeet.session.myId);
    const idC = await C.eval(() => __mymeet.session.myId);
    const sharers = (p, want, message) => p.waitFor((k) => [...__mymeet.session.people.values()].filter((x) => x.screen).map((x) => x.name).sort().join() === k, { timeout: 15000, message }, want);
    const accept = async (p, message) => { await p.waitFor(() => document.querySelector('.popup-kind-ask-share [data-choice="yes"]'), { timeout: 8000, message }); await settle(p); await p.clickOn('.popup-kind-ask-share [data-choice="yes"]'); };

    // The list of roles: Bin becomes a co-host and has the host's tools.
    await A.eval(() => { __mymeet.run('roles'); });
    await A.waitFor(() => document.querySelectorAll('.web-popup [data-role-row]').length === 3, { timeout: 5000, message: 'everyone in the list' });
    await settle(A);
    await shot(A, 'roles');
    assert.deepEqual(await untranslated(A), []);
    assert.deepEqual(await A.eval(() => [...document.querySelectorAll('.web-popup [data-role-row]')].filter((r) => r.scrollWidth > r.clientWidth + 1 || [...r.querySelectorAll('button')].some((b) => b.scrollWidth > b.clientWidth + 1)).length), 0, 'nothing is cut off');
    const setRole = (p, id, role) => p.eval(({ id: i, role: r }) => { const el = document.querySelector(`[data-role-row="${i}"] [data-role]`); el.value = r; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, role });
    await setRole(A, idB, 'cohost');
    await B.waitFor(() => __mymeet.session.isMod, { timeout: 5000, message: 'Bin manages too' });
    await closeAll(A);

    // Hana shares and passes it to Cho: Cho is asked, starts, and Hana's stops.
    await A.eval(() => __mymeet.session.startScreen({}));
    await sharers(C, 'Hana', 'Hana shares');
    await A.waitFor(() => document.querySelector('[data-share-bar] [data-act="share-pass"]'), { timeout: 5000, message: 'the bar of the sharing' });
    await settle(A);
    await shot(A, 'sharebar');
    await A.clickOn('[data-share-bar] [data-act="share-pass"]');
    await A.waitFor(() => document.querySelectorAll('.popup-menu .menu-item').length === 2, { timeout: 4000, message: 'whom to pass it to' });
    await pick(A, 'Cho');
    await accept(C, 'Cho is asked');
    await sharers(B, 'Cho', 'Cho shares, Hana no more');
    // Cho (no host) asks Hana along: both screens stay.
    await C.eval((i) => { __mymeet.app.passShare(i, true); }, await A.eval(() => __mymeet.session.myId));
    await accept(A, 'Hana is asked along');
    await sharers(B, 'Cho,Hana', 'two screens at once');
    await B.waitFor(() => document.querySelectorAll('.tile[data-kind="screen"]').length === 2 || document.querySelectorAll('.tile[data-key$=":screen"]').length === 2, { timeout: 10000, message: 'both are shown' });
    await shot(B, 'together');
    for (const p of [A, C]) await p.eval(() => { __mymeet.session.stopScreen(); });
    await sharers(B, '', 'nobody shares');

    // Leaving, the host chooses who runs the meeting next: Cho, though Bin is a co-host.
    await A.eval(() => { __mymeet.run('leave'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-next-host]'), { timeout: 5000, message: 'the next host is asked for' });
    await settle(A);
    await shot(A, 'leave');
    await A.eval((i) => { const el = document.querySelector('[data-next-host]'); el.value = String(i); document.querySelector('.web-popup [data-choice="leave"]').click(); }, idC);
    await C.waitFor(() => __mymeet.session.isHost, { timeout: 8000, message: 'Cho is the host' });
    assert.equal(await B.eval(() => __mymeet.session.me.role), 'cohost');
    // And the host made over during the meeting: one stays a co-host.
    await C.eval(() => { __mymeet.run('roles'); });
    await C.waitFor((i) => document.querySelector(`[data-role-row="${i}"] [data-role]`), { timeout: 5000, message: 'Cho\'s list' }, idB);
    await setRole(C, idB, 'host');
    await C.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 5000, message: 'asked first' });
    await C.clickOn('.web-popup [data-confirm="yes"]');
    await B.waitFor(() => __mymeet.session.isHost, { timeout: 8000, message: 'Bin is the host' });
    assert.equal(await C.eval(() => __mymeet.session.me.role), 'cohost');
    await B.eval(() => { __mymeet.session.endForAll(); });
  });
}
