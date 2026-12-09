// 3D transitions (ui/transition.js): the kinds and their keyframes, the settings that choose them
// (screen change, popups, each popup's own kind), and — in the test page's real DOM — the still copy
// of a screen, the screen change, the popup show and the Settings preview.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from '../../src/ui/transition.js';
import { defaultSettings, normalizeSettings } from '../../src/domain/settings.js';
import { POPUPS } from '../../src/platform/popups.js';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';
import { hasIcon } from '../../src/icons.js';

/**
 * Whether a keyframe's transform (after its perspective) leaves the element exactly in place: its functions
 * multiplied out as 4×4 matrices give the identity (so `translateZ(-r) rotateY(0deg) translateZ(r)` counts).
 */
function inPlace(transform) {
  const match = /^perspective\(\d+px\) (.*)$/.exec(transform ?? '');
  if (!match) return false;
  const mul = (a, b) => a.map((row, i) => row.map((_, j) => row.reduce((sum, _v, k) => sum + a[i][k] * b[k][j], 0)));
  const id = () => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  const rad = (v) => (parseFloat(v) * Math.PI) / 180;
  const len = (v) => { if (/%$/.test(v) && parseFloat(v) !== 0) return NaN; return parseFloat(v); };
  let m = id();
  for (const [, name, args] of match[1].matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = args.split(',').map((x) => x.trim());
    const t = id();
    const c = (deg) => Math.cos(rad(deg)); const s = (deg) => Math.sin(rad(deg));
    if (name === 'translateX') t[0][3] = len(v[0]);
    else if (name === 'translateY') t[1][3] = len(v[0]);
    else if (name === 'translateZ') t[2][3] = len(v[0]);
    else if (name === 'scale') { t[0][0] = parseFloat(v[0]); t[1][1] = parseFloat(v[1] ?? v[0]); }
    else if (name === 'scaleX') t[0][0] = parseFloat(v[0]);
    else if (name === 'scaleY') t[1][1] = parseFloat(v[0]);
    else if (name === 'rotateX') { t[1][1] = c(v[0]); t[1][2] = -s(v[0]); t[2][1] = s(v[0]); t[2][2] = c(v[0]); }
    else if (name === 'rotateY') { t[0][0] = c(v[0]); t[0][2] = s(v[0]); t[2][0] = -s(v[0]); t[2][2] = c(v[0]); }
    else if (name === 'rotateZ' || name === 'rotate') { t[0][0] = c(v[0]); t[0][1] = -s(v[0]); t[1][0] = s(v[0]); t[1][1] = c(v[0]); }
    else if (name === 'rotate3d') { if (parseFloat(v[3]) !== 0) return false; }
    else if (name === 'skewY') t[1][0] = Math.tan(rad(v[0]));
    else if (name === 'skewX') t[0][1] = Math.tan(rad(v[0]));
    else return false;
    m = mul(m, t);
  }
  return m.every((row, i) => row.every((x, j) => Math.abs(x - (i === j ? 1 : 0)) < 1e-9));
}

const last = (frames) => frames[frames.length - 1];
const first = (frames) => frames[0];

test('kinds: 14 movements plus random and none, each with its own existing icon', () => {
  assert.equal(T.TRANSITION_MOVES.length, 14);
  assert.deepEqual(T.TRANSITION_KINDS, [...T.TRANSITION_MOVES, 'random', 'none']);
  assert.deepEqual(Object.keys(T.TRANSITION_ICONS).sort(), [...T.TRANSITION_KINDS].sort());
  assert.equal(new Set(Object.values(T.TRANSITION_ICONS)).size, T.TRANSITION_KINDS.length, 'every kind has a different icon');
  for (const [kind, name] of Object.entries(T.TRANSITION_ICONS)) assert.ok(hasIcon(name), `${kind}: icon ${name} exists`);
});

test('speed presets: five each, fastest last, inside the allowed range', () => {
  for (const [speeds, range] of [[T.SCREEN_SPEEDS, T.SCREEN_MS], [T.POPUP_SPEEDS, T.POPUP_MS]]) {
    assert.deepEqual(speeds.map(([id]) => id), ['verySlow', 'slow', 'normal', 'fast', 'veryFast']);
    const values = speeds.map(([, ms]) => ms);
    assert.deepEqual(values, [...values].sort((a, b) => b - a), 'slowest first');
    for (const ms of values) assert.ok(ms >= range.min && ms <= range.max, `${ms} ms in ${range.min}–${range.max}`);
  }
  assert.ok(T.POPUP_SPEEDS[2][1] < T.SCREEN_SPEEDS[2][1], 'a popup comes in quicker than the screen changes');
});

test('resolveKind: random never repeats the kind before, an unknown kind falls back to flip', () => {
  let previous = '';
  for (let i = 0; i < 200; i += 1) {
    const kind = T.resolveKind('random');
    assert.ok(T.TRANSITION_MOVES.includes(kind), kind);
    assert.notEqual(kind, previous, 'not the same twice in a row');
    previous = kind;
  }
  assert.equal(T.resolveKind('zoom'), 'zoom');
  assert.equal(T.resolveKind('none'), 'none');
  assert.equal(T.resolveKind('wobble'), 'flip');
  assert.equal(T.resolveKind(undefined), 'flip');
});

for (const kind of ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'drop']) {
  test(`screen change "${kind}": the screen leaves from its place, the new one ends exactly in place, both ways`, () => {
    for (const back of [false, true]) {
      const pair = T.screenFrames(kind, back);
      assert.ok(Array.isArray(pair) && pair.length === 2, 'leaving and coming keyframes');
      const [leaving, coming] = pair;
      assert.ok(inPlace(first(leaving).transform), `${back ? 'back' : 'forward'}: the leaving screen starts in place (${first(leaving).transform})`);
      assert.ok(inPlace(last(coming).transform), `${back ? 'back' : 'forward'}: the coming screen ends in place (${last(coming).transform})`);
      assert.notEqual(last(coming).opacity, 0, 'and is visible at the end');
      for (const frame of [...leaving, ...coming]) assert.match(frame.transform, /^perspective\(1600px\) /, 'every frame carries the perspective');
      for (const frames of pair) for (const frame of frames) if ('offset' in frame) assert.ok(frame.offset > 0 && frame.offset < 1);
    }
  });
  test(`popup show "${kind}": comes in from out of place and ends exactly in place, fully visible`, () => {
    const frames = T.popupFrames(kind);
    assert.ok(frames.length >= 2);
    assert.ok(!inPlace(first(frames).transform), 'starts out of place');
    assert.ok(inPlace(last(frames).transform), `ends in place (${last(frames).transform})`);
    assert.equal(last(frames).opacity, 1);
    assert.ok(Number(first(frames).opacity ?? 1) < 1, 'starts (partly) transparent');
  });
}

test('none: no keyframes; depth and scale change the perspective and the distances', () => {
  assert.equal(T.screenFrames('none'), null);
  assert.equal(T.popupFrames('none'), null);
  assert.equal(T.popupFrames('random'), null, 'random is resolved before (resolveKind)');
  assert.match(first(T.screenFrames('zoom', false, T.PERSPECTIVE.near)[0]).transform, /^perspective\(900px\)/);
  assert.match(first(T.screenFrames('zoom', false, T.PERSPECTIVE.far)[0]).transform, /^perspective\(2600px\)/);
  assert.match(last(T.screenFrames('zoom', false, 1600, 0.1)[0]).transform, /perspective\(160px\) translateZ\(42px\)/, 'the preview scales the depth');
  assert.equal(T.comingInFront('slide'), true);
  assert.equal(T.comingInFront('drop'), true);
  assert.equal(T.comingInFront('door'), false);
});

test('back: the screen change the other way mirrors the sideways movements', () => {
  const forward = T.screenFrames('flip', false)[0];
  const back = T.screenFrames('flip', true)[0];
  assert.match(last(forward).transform, /rotateY\(-180deg\)/);
  assert.match(last(back).transform, /rotateY\(180deg\)/);
});

test('settings: defaults for the screen change and the popups', () => {
  const s = defaultSettings('en');
  assert.deepEqual(T.screenOptions(s), { kind: 'flip', duration: 650, ease: 'smooth', depth: 'normal', back: false });
  assert.deepEqual(T.screenOptions(s, true).back, true);
  assert.deepEqual(T.popupOptions(s, 'settings'), { kind: 'zoom', duration: 380, ease: 'snappy', depth: 'normal' });
  assert.equal(s.screenTransitionBack, true);
  assert.deepEqual(s.popupTransitionKinds, {});
});

test('settings: out-of-range and unknown values are repaired', () => {
  const s = normalizeSettings({ screenTransition: 'wobble', screenTransitionMs: 99999, screenTransitionEase: 'x', screenTransitionDepth: 'deep', screenTransitionBack: 'yes',
    popupTransition: 7, popupTransitionMs: 1, popupTransitionEase: null, popupTransitionDepth: '', popupTransitionKinds: 'all' });
  assert.equal(s.screenTransition, 'flip');
  assert.equal(s.screenTransitionMs, T.SCREEN_MS.max);
  assert.equal(s.screenTransitionEase, 'smooth');
  assert.equal(s.screenTransitionDepth, 'normal');
  assert.equal(s.screenTransitionBack, true);
  assert.equal(s.popupTransition, 'zoom');
  assert.equal(s.popupTransitionMs, T.POPUP_MS.min);
  assert.equal(s.popupTransitionEase, 'snappy');
  assert.equal(s.popupTransitionDepth, 'normal');
  assert.deepEqual(s.popupTransitionKinds, {});
  assert.deepEqual(normalizeSettings({ popupTransitionKinds: ['door'] }).popupTransitionKinds, {}, 'an array is not a map');
});

test('each popup its own kind: kept when known, "default" and unknown values dropped, the rest follow the kind for all', () => {
  const s = normalizeSettings({ popupTransition: 'flip', popupTransitionKinds: { about: 'door', find: 'default', print: 'wobble', 'bad key': 'zoom', settings: 'none' } });
  assert.deepEqual(s.popupTransitionKinds, { about: 'door', settings: 'none' });
  assert.equal(T.popupOptions(s, 'about').kind, 'door');
  assert.equal(T.popupOptions(s, 'settings').kind, 'none');
  assert.equal(T.popupOptions(s, 'find').kind, 'flip', 'no own kind: the kind for all');
  assert.equal(T.popupOptions(s, 'unknown').kind, 'flip');
});

test('menus open the ordinary way, without the show effect of popup windows', () => {
  const s = normalizeSettings({ popupTransitionMs: 900, popupTransition: 'flip', popupTransitionKinds: { menu: 'cube' } });
  assert.equal(T.popupOptions(s, 'menu').kind, 'none');
  assert.equal(T.popupOptions(s, 'about').kind, 'flip');
  assert.equal(T.popupOptions(s, 'about').duration, 900);
});

test('every popup has a name for Settings › Popups in both languages', () => {
  for (const kind of Object.keys(POPUPS)) {
    assert.ok(ko[`fx.popup.${kind}`] && en[`fx.popup.${kind}`], `fx.popup.${kind}`);
  }
  for (const kind of T.TRANSITION_KINDS) for (const key of [`fx.kind.${kind}`, `fx.tip.${kind}`]) assert.ok(ko[key] && en[key], key);
  for (const ease of T.TRANSITION_EASES) assert.ok(ko[`fx.ease.${ease}`] && en[`fx.ease.${ease}`]);
  for (const depth of T.TRANSITION_DEPTHS) assert.ok(ko[`fx.depth.${depth}`] && en[`fx.depth.${depth}`]);
});

// ───────────────────────── in the test page's DOM

function screen(html, style = '') {
  const shell = document.createElement('div');
  shell.id = 'fx-shell';
  shell.className = 'fx-a fx-b';
  shell.setAttribute('style', `position:fixed;left:0;top:0;width:400px;height:300px;${style}`);
  shell.innerHTML = html;
  document.body.append(shell);
  return shell;
}

test('captureScreen: a still copy in its own shadow layer at the same place, unseen by the page\'s queries', () => {
  const shell = screen('<main id="fx-work" style="position:absolute;left:20px;top:30px;width:200px;height:100px;background:rgb(1, 2, 3)"><b class="fx-item">a</b><canvas width="10" height="10"></canvas></main>');
  const work = shell.querySelector('#fx-work');
  work.querySelector('canvas').getContext('2d').fillRect(0, 0, 10, 10);
  const capture = T.captureScreen(work, shell);
  try {
    assert.ok(capture?.host?.shadowRoot, 'a shadow root holds the copy');
    assert.equal(document.querySelectorAll('.fx-item').length, 1, 'document queries see the live screen only');
    assert.equal(capture.host.shadowRoot.querySelectorAll('.fx-item').length, 1, 'the copy has the content');
    assert.equal(capture.wrap.id, 'fx-shell', 'the copy keeps the shell id its CSS needs');
    assert.match(capture.wrap.className, /fx-a fx-b/);
    const box = capture.layer.getBoundingClientRect();
    assert.deepEqual([box.left, box.top, box.width, box.height], [20, 30, 200, 100], 'the same place and size');
    const pixel = capture.layer.querySelector('canvas').getContext('2d').getImageData(5, 5, 1, 1).data;
    assert.equal(pixel[3], 255, 'canvases are copied as pictures');
    assert.equal(getComputedStyle(capture.host).pointerEvents, 'none', 'the copy never takes a click');
  } finally {
    T.dropCapture(capture);
    shell.remove();
  }
  assert.equal(document.querySelector('.screen-change-host'), null, 'dropCapture removes it');
  assert.equal(T.captureScreen(null, null), null);
});

test('playScreen: both screens move together, the live one ends in place with its own styles back', async () => {
  const shell = screen('<main id="fx-work2" style="width:300px;height:200px">live</main>');
  const work = shell.querySelector('#fx-work2');
  const capture = T.captureScreen(work, shell);
  const playing = T.playScreen(capture.layer, work, { kind: 'cube', duration: 120 });
  assert.equal(T.screenChanging(), true, 'running while it plays');
  assert.equal(work.dataset.screenChange, 'cube');
  const kind = await playing;
  assert.equal(kind, 'cube');
  assert.equal(T.screenChanging(), false);
  assert.equal(work.getAnimations().length, 0, 'no animation left behind');
  assert.equal(work.style.zIndex, '', 'z-index restored');
  assert.equal(work.style.position, '', 'position restored');
  assert.equal(work.dataset.screenChange, undefined);
  T.dropCapture(capture);
  shell.remove();
});

test('playScreen: "none" and "random" — none plays nothing, random plays one of the movements', async () => {
  const shell = screen('<main id="fx-work3" style="width:300px;height:200px">live</main>');
  const work = shell.querySelector('#fx-work3');
  const capture = T.captureScreen(work, shell);
  assert.equal(await T.playScreen(capture.layer, work, { kind: 'none' }), 'none');
  assert.ok(T.TRANSITION_MOVES.includes(await T.playScreen(capture.layer, work, { kind: 'random', duration: 60 })));
  T.dropCapture(capture);
  shell.remove();
});

test('playPopup: the popup comes in and stays in place, nothing left behind', async () => {
  const box = screen('<div class="fx-popup-box" style="width:200px;height:120px">popup</div>').firstElementChild;
  const playing = T.playPopup(box, { kind: 'door', duration: 100, delay: 10 });
  assert.equal(box.dataset.popupShow, 'door');
  assert.equal(await playing, 'door');
  assert.equal(box.getAnimations().length, 0);
  assert.equal(box.dataset.popupShow, undefined);
  assert.equal(await T.playPopup(box, { kind: 'none' }), 'none');
  box.parentElement.remove();
});

test('preview: plays there and back (screen) or once (popup), a newer play stops the one before', async () => {
  const holder = screen(`${T.previewHtml({ start: 'S', main: 'M' })}${T.previewHtml({ start: 'M', main: 'P' }, 'popup')}`);
  const [screenBox, popupBox] = holder.querySelectorAll('.transition-preview');
  assert.ok(screenBox.querySelector('.tp-start') && screenBox.querySelector('.tp-main'));
  assert.ok(popupBox.classList.contains('popup-mode') && popupBox.querySelector('.tp-popup'));
  const first = T.playPreview(screenBox, { kind: 'flip', duration: 400 });
  assert.equal(T.previewRunning(screenBox), true);
  const second = T.playPreview(screenBox, { kind: 'zoom', duration: 40 });
  await Promise.all([first, second]);
  assert.equal(T.previewRunning(screenBox), false, 'over');
  assert.equal(screenBox.dataset.playing, undefined);
  await T.playPreview(popupBox, { kind: 'swing', duration: 40 }, 'popup');
  assert.equal(T.previewRunning(popupBox), false);
  holder.remove();
});

test('popup close: every kind leaves the way it came (the show movement backwards), ending where the show began', () => {
  for (const kind of T.TRANSITION_MOVES) {
    const show = T.popupFrames(kind);
    const exit = T.exitFrames(kind);
    assert.equal(exit.length, show.length, kind);
    assert.deepEqual(first(exit), last(show), `${kind}: starts in place`);
    assert.deepEqual(last(exit), first(show), `${kind}: ends where the show began`);
    for (const frame of exit) if ('offset' in frame) assert.ok(frame.offset > 0 && frame.offset < 1, `${kind}: offsets mirrored`);
  }
  assert.equal(T.exitFrames('none'), null);
});

test('no effect turns a popup or a screen past edge-on while it is meant to be seen (its back face is hidden: it would vanish)', () => {
  const turns = (frame) => [...String(frame.transform).matchAll(/rotate([XY])\((-?[\d.]+)deg\)/g)].map((m) => Math.abs(Number(m[2])));
  for (const kind of T.TRANSITION_MOVES) {
    for (const frame of T.popupFrames(kind)) for (const deg of turns(frame)) assert.ok(deg <= 90, `popup ${kind}: ${frame.transform}`);
    for (const back of [false, true]) {
      const [leaving, coming] = T.screenFrames(kind, back);
      // The arriving screen and the leaving one while still opaque stay short of 90° (flip and flipUp turn
      // the whole card over on purpose: their faces swap at the middle, each fading on its far side).
      if (kind === 'flip' || kind === 'flipUp') continue;
      for (const frame of coming) for (const deg of turns(frame)) assert.ok(deg <= 90, `screen ${kind}${back ? ' back' : ''} (coming): ${frame.transform}`);
      for (const frame of leaving) if (Number(frame.opacity ?? 1) > 0) for (const deg of turns(frame)) assert.ok(deg <= 90, `screen ${kind}${back ? ' back' : ''} (leaving): ${frame.transform}`);
    }
  }
});

test('playPopup exit: the element stays at the last frame (the window goes right after), clearPopupEffect starts it clean', async () => {
  const box = screen('<div style="width:200px;height:120px">popup</div>').firstElementChild;
  assert.equal(await T.playPopup(box, { kind: 'fold', duration: 60, exit: true }), 'fold');
  assert.equal(box.dataset.popupHide, 'fold');
  assert.equal(getComputedStyle(box).opacity, String(T.popupFrames('fold')[0].opacity), 'held at the end of the movement (where the show began)');
  T.clearPopupEffect(box);
  assert.equal(box.getAnimations().length, 0);
  assert.equal(getComputedStyle(box).opacity, '1', 'back in place for the next show');
  assert.equal(box.dataset.popupHide, undefined);
  box.parentElement.remove();
});

test('playScreen: a change started while another still plays takes over; the screen ends with its own styles', async () => {
  const shell = screen('<main id="fx-work4" style="width:300px;height:200px;z-index:3">live</main>');
  const work = shell.querySelector('#fx-work4');
  const one = T.captureScreen(work, shell);
  const first = T.playScreen(one.layer, work, { kind: 'door', duration: 2000 });
  const two = T.captureScreen(work, shell);
  const second = T.playScreen(two.layer, work, { kind: 'zoom', duration: 80 });
  assert.equal(work.dataset.screenChange, 'zoom', 'the newer change is the one on show');
  await Promise.all([first, second]);
  assert.equal(T.screenChanging(), false);
  assert.equal(work.style.zIndex, '3', 'its own z-index back, not the first change\'s');
  assert.equal(work.style.position, '');
  assert.equal(work.dataset.screenChange, undefined);
  T.dropCapture(one);
  T.dropCapture(two);
  shell.remove();
});
