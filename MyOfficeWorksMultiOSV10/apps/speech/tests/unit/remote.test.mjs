// Unit tests of the package "remote" (presenter remotes / USB pointers): key tokens, the saved
// configuration, the default key table, held-button debounce, the laser gestures, wheel throttle,
// learning keys, and the actions run on a show engine.
import assert from 'node:assert/strict';
import { REMOTE_ACTIONS, ACTION_IDS, REMOTE_DEFAULTS, remoteConfig, keyToken, eventTokens, matchAction, tokenLabel, canonToken, assignKey, removeKey, RemoteInput, defaultKeys } from '../../src/js/show/remoteKeys.js';
import { runRemoteAction, pausePlayback } from '../../src/js/show/remote.js';
import { STRINGS } from '../../src/js/core/strings.js';

const ev = (key, code = key, extra = {}) => ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, ...extra });
const CODES = { ' ': 'Space', '.': 'Period', ',': 'Comma' };
const k = (key, extra) => ev(key, extra?.code || CODES[key] || (key.length === 1 ? `Key${key.toUpperCase()}` : key), extra);

/** Fake clock + timers for RemoteInput. */
function clock() {
  let now = 0; let id = 0; const timers = new Map();
  return {
    now: () => now,
    setTimer: (f, ms) => { timers.set(++id, { f, at: now + ms }); return id; },
    clearTimer: (h) => timers.delete(h),
    advance(ms) { now += ms; for (const [h, x] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (x.at <= now) { timers.delete(h); x.f(); } },
  };
}

export const tests = [
  { name: '[F:RMT-009] key tokens: physical code, modifiers in a fixed order, Num Lock-off keypad, IME, lone modifiers ignored', run() {
    assert.equal(keyToken(k('PageDown')), 'PageDown');
    assert.equal(keyToken(k('b')), 'KeyB');
    assert.equal(keyToken(k('.')), 'Period');
    assert.equal(keyToken(ev('F5', 'F5', { shiftKey: true })), 'Shift+F5');
    assert.equal(keyToken(ev('l', 'KeyL', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+KeyL');
    assert.equal(keyToken(ev('PageDown', 'Numpad3')), 'PageDown', 'keypad with Num Lock off keeps its meaning');
    assert.equal(keyToken(ev('3', 'Numpad3')), 'Numpad3');
    assert.equal(keyToken(ev('Process', 'KeyB')), 'KeyB', 'Korean IME: the code still names the key');
    assert.equal(keyToken(ev('Shift', 'ShiftLeft', { shiftKey: true })), null);
    assert.equal(keyToken(ev('Control', 'ControlLeft', { ctrlKey: true })), null);
    assert.equal(keyToken(ev('b', '')), 'KeyB', 'no code: from the key');
    assert.equal(keyToken(ev('MediaTrackNext', 'MediaTrackNext')), 'MediaTrackNext');
    assert.ok(eventTokens(ev('b', 'KeyN')).has('KeyB'), 'another layout: the typed letter also counts');
    assert.equal(canonToken('shift+ctrl+keyl'), 'Ctrl+Shift+keyl');
    assert.equal(canonToken('Control+Shift+F5'), 'Ctrl+Shift+F5');
    assert.equal(tokenLabel('KeyB'), 'B');
    assert.equal(tokenLabel('Period'), '.');
    assert.equal(tokenLabel('Shift+F5'), 'Shift+F5');
    assert.equal(tokenLabel('ArrowRight'), '→');
    assert.equal(tokenLabel('Escape'), 'Esc');
  } },
  { name: '[F:RMT-001] saved configuration: defaults, clamped numbers, unknown values and broken key lists replaced', run() {
    const d = remoteConfig(undefined);
    assert.equal(d.enabled, true); assert.equal(d.repeatMs, REMOTE_DEFAULTS.repeatMs); assert.equal(d.mediaKeys, true); assert.equal(d.volumeKeys, false); assert.equal(d.wheel, true); assert.equal(d.gesture, 'off');
    assert.deepEqual(d.keys, defaultKeys());
    const c = remoteConfig({ enabled: false, repeatMs: 99999, gesture: 'triple', gestureAction: 'nonsense', holdMs: 'x', keys: { next: ['shift+keyn', 'PageDown', 'PageDown', 5], prev: 'bad' } });
    assert.equal(c.enabled, false); assert.equal(c.repeatMs, 5000); assert.equal(c.gesture, 'off'); assert.equal(c.gestureAction, 'black'); assert.equal(c.holdMs, REMOTE_DEFAULTS.holdMs);
    assert.deepEqual(c.keys.next, ['Shift+keyn', 'PageDown']);
    assert.deepEqual(c.keys.prev, defaultKeys().prev, 'a broken list keeps the default');
    for (const a of REMOTE_ACTIONS) assert.ok(STRINGS[`rmt.act.${a.id}`]?.[0] && STRINGS[`rmt.act.${a.id}`]?.[1], `name of ${a.id}`);
  } },
  { name: '[F:RMT-002] [F:RMT-003] default key table: what a presenter remote sends maps to the right action', run() {
    const cfg = remoteConfig(null);
    const table = [
      [k('PageDown'), 'next'], [k('ArrowRight'), 'next'], [k('ArrowDown'), 'next'], [k(' '), 'next'], [k('Enter'), 'next'], [ev('Enter', 'NumpadEnter'), 'next'], [k('Tab'), 'next'], [k('n'), 'next'],
      [k('PageUp'), 'prev'], [k('ArrowLeft'), 'prev'], [k('ArrowUp'), 'prev'], [k('Backspace'), 'prev'], [ev('Tab', 'Tab', { shiftKey: true }), 'prev'], [k('p'), 'prev'],
      [k('.'), 'black'], [k('b'), 'black'], [k('B', { code: 'KeyB' }), 'black'], [ev('.', 'NumpadDecimal'), 'black'], [k(','), 'white'], [k('w'), 'white'],
      [k('F5'), 'start'], [ev('F5', 'F5', { shiftKey: true }), 'startCurrent'], [k('Escape'), 'end'],
      [k('l'), 'laser'], [ev('l', 'KeyL', { ctrlKey: true }), 'laser'], [ev('p', 'KeyP', { ctrlKey: true }), 'pen'], [k('d'), 'pen'], [k('e'), 'eraseInk'], [k('Home'), 'first'], [k('End'), 'last'],
      [k('MediaTrackNext'), 'next'], [k('MediaTrackPrevious'), 'prev'], [k('MediaPlayPause'), 'pause'], [k('MediaStop'), 'end'],
      [k('AudioVolumeUp'), null], [k('x'), null], [ev('b', 'KeyB', { ctrlKey: true }), null], [ev('F5', 'F5', { ctrlKey: true }), null],
    ];
    for (const [e, want] of table) assert.equal(matchAction(cfg, e), want, `${e.key} / ${e.code}${e.shiftKey ? ' +Shift' : ''}${e.ctrlKey ? ' +Ctrl' : ''}`);
  } },
  { name: '[F:RMT-005] media and volume keys follow their options; off = nothing maps', run() {
    const cfg = remoteConfig({ mediaKeys: false, volumeKeys: true });
    assert.equal(matchAction(cfg, k('MediaTrackNext')), null);
    assert.equal(matchAction(cfg, k('AudioVolumeDown')), 'next');
    assert.equal(matchAction(cfg, k('AudioVolumeUp')), 'prev');
    assert.equal(matchAction(cfg, k('AudioVolumeMute')), 'black');
    assert.equal(matchAction(remoteConfig({ enabled: false }), k('PageDown')), null);
  } },
  { name: '[F:RMT-001] learning a key moves it to the new action; removing and clearing keys', run() {
    let keys = defaultKeys();
    keys = assignKey(keys, 'black', 'PageDown');
    assert.ok(keys.black.includes('PageDown'));
    assert.ok(!keys.next.includes('PageDown'), 'one button, one meaning');
    keys = assignKey(keys, 'black', 'PageDown');
    assert.equal(keys.black.filter((x) => x === 'PageDown').length, 1);
    keys = assignKey(keys, 'laser', 'shift+f7');
    assert.ok(keys.laser.includes('Shift+f7'));
    keys = removeKey(keys, 'black', 'KeyB');
    assert.ok(!keys.black.includes('KeyB'));
    const cfg = remoteConfig({ keys });
    assert.equal(matchAction(cfg, k('PageDown')), 'black');
    assert.equal(matchAction(cfg, k('b')), null);
    assert.deepEqual(Object.keys(keys).sort(), [...ACTION_IDS].sort());
  } },
  { name: '[F:RMT-004] a held button (key auto-repeat) runs its action once per repeat window, a new press always runs', run() {
    const c = clock(); const ran = [];
    const r = new RemoteInput(remoteConfig({ repeatMs: 500 }), { run: (a) => ran.push(a), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
    assert.deepEqual(r.keydown(k('PageDown')), { action: 'next', handled: true });
    for (let i = 0; i < 30; i++) { c.advance(33); const x = r.keydown(k('PageDown', { repeat: true })); assert.ok(x.handled, 'repeats are swallowed even when skipped'); }   // ~1 s held
    assert.equal(ran.length, 2, `held 1 s at 500 ms → 2 advances, got ${ran.length}`);
    c.advance(10); r.keydown(k('PageDown'));
    assert.equal(ran.length, 3, 'a fresh press is not debounced');
    assert.equal(r.keydown(k('x')), null, 'unmapped keys pass through');
    const z = new RemoteInput(remoteConfig({ repeatMs: 0 }), { run: (a) => ran.push(a), now: c.now });
    const n = ran.length; for (let i = 0; i < 5; i++) z.keydown(k('PageUp', { repeat: i > 0 }));
    assert.equal(ran.length - n, 5, 'repeatMs 0 = every repeat runs');
    const kiosk = new RemoteInput(remoteConfig(null), { run: (a) => ran.push(a), accept: (a) => a === 'end' });
    assert.equal(kiosk.keydown(k('PageDown')), null);
    assert.equal(kiosk.keydown(k('Escape')).action, 'end');
  } },
  { name: '[F:RMT-006] laser gesture: long press toggles the laser, a short press still runs the button; double press likewise', run() {
    const c = clock(); let ran = [];
    const long = new RemoteInput(remoteConfig({ gesture: 'long', gestureAction: 'black', holdMs: 700 }), { run: (a) => ran.push(a), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
    long.keydown(k('.')); c.advance(200); long.keyup(k('.'));
    assert.deepEqual(ran, ['black'], 'short press → black screen on release');
    ran = [];
    long.keydown(k('.')); for (let i = 0; i < 25; i++) { c.advance(33); long.keydown(k('.', { repeat: true })); } long.keyup(k('.'));
    assert.deepEqual(ran, ['laser'], 'held → laser only');
    ran = [];
    long.keydown(k('PageDown'));
    assert.deepEqual(ran, ['next'], 'other buttons are immediate');
    ran = [];
    const dbl = new RemoteInput(remoteConfig({ gesture: 'double', gestureAction: 'black', doubleMs: 300 }), { run: (a) => ran.push(a), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
    dbl.keydown(k('b')); dbl.keyup(k('b')); c.advance(120); dbl.keydown(k('b'));
    assert.deepEqual(ran, ['laser'], 'two presses → laser');
    c.advance(1000);
    assert.deepEqual(ran, ['laser'], 'and no black screen afterwards');
    dbl.keydown(k('b')); c.advance(299); assert.deepEqual(ran, ['laser']); c.advance(2);
    assert.deepEqual(ran, ['laser', 'black'], 'one press → black screen after the double-press window');
  } },
  { name: '[F:RMT-007] wheel: one slide per repeat window; wheel advance off swallows; remote off leaves the wheel alone', run() {
    const c = clock();
    const r = new RemoteInput(remoteConfig({ repeatMs: 400 }), { run() {}, now: c.now });
    const seen = []; for (let i = 0; i < 20; i++) { seen.push(r.wheel()); c.advance(50); }
    assert.equal(seen.filter(Boolean).length, 3, `1 s of wheel events → 3 turns, got ${seen.filter(Boolean).length}`);
    assert.equal(new RemoteInput(remoteConfig({ wheel: false }), { run() {} }).wheel(), false);
    const off = new RemoteInput(remoteConfig({ enabled: false }), { run() {} });
    assert.ok(off.wheel() && off.wheel());
  } },
  { name: '[F:RMT-002] [F:RMT-003] actions on a show engine: next / prev / screens / first / last / tools, End closes overlays first, start-stop ends', run() {
    const sent = [];
    const eng = { order: [0, 2, 3], tool: null, zoomK: 1, helpEl: null, navigatorEl: null, calls: [], toggleHelp(on) { this.helpEl = on ? {} : null; this.calls.push('help'); }, toggleNavigator() { this.navigatorEl = null; this.calls.push('nav'); }, zoomBy(f) { this.zoomK = f === 0 ? 1 : this.zoomK; this.calls.push('zoom'); }, setTool(x) { this.tool = this.tool === x ? null : x; this.calls.push('tool'); }, showLaser() {} };
    const send = (c) => sent.push(c);
    for (const a of ['next', 'prev', 'black', 'white', 'pen', 'eraseInk', 'first', 'last', 'start', 'startCurrent']) runRemoteAction(eng, a, send);
    assert.deepEqual(sent.map((c) => c.cmd), ['next', 'prev', 'black', 'white', 'pen', 'clearInk', 'goto', 'goto', 'end', 'end']);
    assert.equal(sent[6].index, 0); assert.equal(sent[7].index, 3);
    sent.length = 0;
    eng.helpEl = {}; eng.zoomK = 2; eng.tool = 'pen';
    runRemoteAction(eng, 'end', send); runRemoteAction(eng, 'end', send); runRemoteAction(eng, 'end', send);
    assert.deepEqual(eng.calls, ['help', 'zoom', 'tool'], 'Esc: help, then zoom, then the tool');
    assert.equal(sent.length, 0);
    runRemoteAction(eng, 'end', send);
    assert.deepEqual(sent, [{ cmd: 'end' }]);
  } },
  { name: '[F:RMT-005] play / pause: the narration when it is on, else the slide\'s media', run() {
    const cmds = [];
    assert.equal(pausePlayback({ narrator: { on: true, command: (c) => cmds.push(c) } }), 'narration');
    assert.deepEqual(cmds, [{ cmd: 'ttsPause' }]);
    const v = { paused: false, pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
    const eng = { layer: { querySelectorAll: () => [v] } };
    assert.equal(pausePlayback(eng), 'paused'); assert.equal(v.paused, true);
    assert.equal(pausePlayback(eng), 'playing'); assert.equal(v.paused, false);
    assert.equal(pausePlayback({ layer: { querySelectorAll: () => [] } }), null);
  } },
];
