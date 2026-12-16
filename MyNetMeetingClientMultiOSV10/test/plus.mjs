// The second part of the feature catalogue (F95 …), run by features.e2e.mjs with its helpers: a part of
// the screen, a video file, the presenter over the slides, turning someone's slides, music in stereo,
// moving backgrounds, hand signs, team chat's files and threads, the whiteboard's pages and the boards
// kept on the server, surveys, poll files and chapters, questions about the meeting, sign language,
// two-step sign-in, what a group may do, notifications, and the narrow screen.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { togetherTests } from './together.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The code a phone's authenticator shows for a key at a time (RFC 6238, six digits). */
export function totp(secret, at = Date.now()) {
  const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac('sha1', key).update(count).digest();
  const i = mac[19] & 15;
  return String((mac.readUInt32BE(i) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export async function plusTests({ test, newPage, join2, waitIn, idOf, setMeeting, waitSetting, untranslated, popup, ownServer, pageOn, fill, retire, ai, align, OUT }) {
  const meeting = async (names, settings = {}) => {
    const list = [];
    for (const n of names) list.push(await newPage(n));
    await list[0].eval((s) => __mymeet.session.create({ address: '', title: 'Plus', settings: { waitingRoom: false, media: 'mesh', ...s } }).catch(String), settings);
    await waitIn(list[0], names[0]);
    const code = await list[0].eval(() => __mymeet.session.code);
    for (let i = 1; i < list.length; i += 1) { await join2(list[i], code); await waitIn(list[i], names[i]); }
    for (const p of list) await p.waitFor((n) => __mymeet.session.people.size === n, { timeout: 10000, message: 'everyone is in' }, list.length);
    return list;
  };
  /** The camera or the microphone of one who started the meeting by a call (not by the popup) is off at first. */
  const turnOn = async (p, what) => { await p.eval((w) => (w === 'audio' ? __mymeet.session.setAudio(true) : __mymeet.session.setVideo(true)), what); };
  const end = async (p) => { await p.eval(() => { __mymeet.session.endForAll(); }); };
  const click = (p, sel) => p.eval((s) => { const el = document.querySelector(s); if (!el) throw new Error(`no ${s}`); el.click(); }, sel);
  const shot = async (p, name) => writeFileSync(join(OUT, `plus-${name}.png`), await p.screenshot());
  const lined = async (p, sel, what) => assert.deepEqual(await p.eval(new Function(`${align}; return alignmentProblems(${JSON.stringify(sel)});`)), [], what);
  /** The shared screen as another person sees it: its size, and the colour at a place (0…1). */
  const seen = (p, x = 0.5, y = 0.5) => p.eval(([fx, fy]) => {
    const v = [...document.querySelectorAll('.stage .tile')].find((t) => t.dataset.kind === 'screen' && !t.classList.contains('self'))?.querySelector('video');
    if (!v?.videoWidth) return null;
    const c = Object.assign(document.createElement('canvas'), { width: 100, height: 100 });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, 100, 100);
    return { w: v.videoWidth, h: v.videoHeight, at: v.currentTime, color: [...g.getImageData(Math.round(fx * 99), Math.round(fy * 99), 1, 1).data].slice(0, 3) };
  }, [x, y]);
  const until = async (fn, ok, message, ms = 15000) => { const stop = Date.now() + ms; let v; while (Date.now() < stop) { v = await fn(); if (ok(v)) return v; await sleep(150); } throw new Error(`${message} (last: ${JSON.stringify(v)})`); };
  /** A still picture shared as the screen: red left half, blue right half. */
  const shareHalves = (p) => p.eval(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    const g = c.getContext('2d');
    const draw = () => { g.fillStyle = '#d01010'; g.fillRect(0, 0, 640, 720); g.fillStyle = '#1020d0'; g.fillRect(640, 0, 640, 720); };
    draw();
    globalThis.__halves = setInterval(draw, 100);
    navigator.mediaDevices.getDisplayMedia = async () => c.captureStream(15);
    await __mymeet.session.startScreen();
  });
  const red = (c) => c && c[0] > 150 && c[2] < 90;
  const blue = (c) => c && c[2] > 150 && c[0] < 90;
  const green = (c) => c && c[1] > 90 && c[1] > c[0] + 40 && c[1] > c[2] + 40;

  await test('F95 a part of the screen: the presenter picks it on a live picture, the others get only that part; all of it again', async () => {
    const [A, B] = await meeting(['Ada', 'Ben']);
    await shareHalves(A);
    await until(() => seen(B, 0.25), (v) => red(v?.color), 'the left half is red');
    assert.ok(blue((await seen(B, 0.75)).color), 'the right half is blue');
    await A.eval(() => { __mymeet.run('shareRegion'); });
    await A.waitFor(() => document.querySelector('[data-region-box]')?.offsetWidth > 50, { timeout: 5000, message: 'the picker' });
    await sleep(300);
    await shot(A, 'region');
    assert.deepEqual(await untranslated(A), []);
    // A new part is drawn over the blue half.
    const view = await A.eval(() => { const r = document.querySelector('[data-region-view]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const at = (x, y) => ({ x: view.x + view.w * x, y: view.y + view.h * y, button: 'left', clickCount: 1 });
    await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at(0.95, 0.05) });
    await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(0.7, 0.4), buttons: 1 });
    await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(0.55, 0.55), buttons: 1 });
    await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(0.55, 0.55) });
    await click(A, '.web-popup [data-ok]');
    await until(() => seen(B, 0.1), (v) => v && blue(v.color) && v.w < 800, 'only the blue part arrives');
    const r = await A.eval(() => __mymeet.session.share.region);
    assert.ok(Math.abs(r.x - 0.55) < 0.02 && Math.abs(r.w - 0.4) < 0.02, JSON.stringify(r));
    await A.waitFor(() => document.querySelector('[data-act="share-region"]')?.getAttribute('aria-pressed') === 'true', { timeout: 3000, message: 'the bar shows it' });
    await lined(A, '[data-share-bar]', 'the share bar');
    await shot(A, 'sharebar');
    await A.eval(() => { __mymeet.run('shareRegion'); });
    await A.waitFor(() => document.querySelector('[data-region-all]'), { message: 'the picker again' });
    await click(A, '[data-region-all]');
    await until(() => seen(B, 0.25), (v) => red(v?.color) && v.w >= 1200, 'all of it again');
    await click(A, '[data-act="share-stop"]');
    await B.waitFor(() => ![...document.querySelectorAll('.stage .tile')].some((t) => t.dataset.kind === 'screen'), { timeout: 8000, message: 'it stopped' });
    await end(A);
  });

  await test('F96 the presenter over the shared material: in a corner, another corner and shape, off again', async () => {
    const [A, B] = await meeting(['Amy', 'Bob']);
    await shareHalves(A);
    await until(() => seen(B, 0.9, 0.9), (v) => blue(v?.color), 'the corner is the material');
    await click(A, '[data-act="share-face"]');
    // The fake camera's picture is green.
    await until(() => seen(B, 0.89, 0.8), (v) => green(v?.color), 'the presenter stands in the lower right');
    await shot(B, 'presenter');
    await A.eval(() => { __mymeet.app.updateSettings({ shareFace: { corner: 'tl', size: 32, shape: 'rect' } }); });
    await A.eval(() => __mymeet.session.shareFace({ on: true, corner: 'tl', size: 32, shape: 'rect' }));
    await until(() => seen(B, 0.15, 0.15), (v) => green(v?.color), 'now in the upper left');
    assert.ok(blue((await seen(B, 0.89, 0.8)).color), 'and not in the lower right');
    await click(A, '[data-act="share-face-menu"]');
    await A.waitFor(() => document.querySelector('.app-menu, .menu-popup, [role="menu"]'), { timeout: 3000, message: 'the menu of shapes' });
    assert.deepEqual(await untranslated(A), []);
    await A.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await click(A, '[data-act="share-face"]');
    await until(() => seen(B, 0.15, 0.15), (v) => red(v?.color), 'the material alone');
    await end(A);
  });

  await test('F97 a video file played into the meeting: its picture and sound go out; paused, moved and played from the bar', async () => {
    const [A, B] = await meeting(['Ali', 'Bea']);
    await A.eval(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const g = c.getContext('2d');
      const began = performance.now();
      const draw = setInterval(() => { g.fillStyle = performance.now() - began < 1500 ? '#d01010' : '#1020d0'; g.fillRect(0, 0, 640, 360); }, 40);
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const out = ctx.createMediaStreamDestination();
      tone.connect(out); tone.start();
      const parts = [];
      const rec = new MediaRecorder(new MediaStream([...c.captureStream(25).getTracks(), ...out.stream.getTracks()]), { mimeType: 'video/webm;codecs=vp8,opus' });
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.start(200);
      await new Promise((r) => { setTimeout(r, 4000); });
      await new Promise((r) => { rec.onstop = r; rec.stop(); });
      clearInterval(draw);
      await ctx.close();
      __mymeet.run('shareVideo', { file: new File(parts, 'product film.webm', { type: 'video/webm' }) });
    });
    await until(() => seen(B), (v) => v && (red(v.color) || blue(v.color)), 'the film arrives');
    await A.waitFor(() => document.querySelector('[data-share-bar] .share-title b')?.textContent === 'product film.webm', { timeout: 5000, message: 'its name on the bar' });
    await B.waitFor(() => { const p = [...__mymeet.session.people.values()].find((x) => x.screen); const peer = __mymeet.session.mesh.peers.get(p?.id); return [...(peer?.streams.values() ?? [])].some((s) => s.getVideoTracks().length && s.getAudioTracks().length); }, { timeout: 8000, message: 'picture and sound' });
    await until(() => seen(B), (v) => blue(v?.color), 'it plays on');
    if (await A.eval(() => __mymeet.session.share.clock.playing)) await click(A, '[data-act="film-toggle"]');
    await A.waitFor(() => !__mymeet.session.share.clock.playing && document.querySelector('[data-act="film-toggle"] [data-icon="play"]'), { timeout: 4000, message: 'paused' });
    await lined(A, '[data-share-bar]', 'the film bar');
    await shot(A, 'film');
    await A.eval(() => { const r = document.querySelector('[data-film-seek]'); r.value = '5'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); });
    await until(() => seen(B), (v) => red(v?.color), 'back to the red part');
    assert.ok(await A.eval(() => __mymeet.session.share.clock.at < 1.2), 'the clock moved back');
    assert.ok(await A.eval(() => __mymeet.session.share.clock.length > 1), 'its length is known');
    // A file that is no video is refused.
    const bad = await A.eval(() => __mymeet.session.shareVideo(new File(['not a film'], 'x.mp4', { type: 'video/mp4' })).then(() => '', (e) => e.message));
    assert.equal(bad, 'share.badVideo');
    await end(A);
  });

  await test('F98 turning the presenter\'s slides: asked, allowed, next and previous reach the presenter, taken back', async () => {
    const [A, B] = await meeting(['Ann', 'Bo']);
    await shareHalves(A);
    const ann = await idOf(B, 'Ann');
    await B.waitFor((id) => __mymeet.session.people.get(id)?.screen, { timeout: 8000, message: 'Ann presents' }, ann);
    await B.eval((id) => { __mymeet.session.slides('request', id); }, ann);
    await A.waitFor(() => document.querySelector('.web-popup [data-choice="yes"]'), { timeout: 5000, message: 'Ann is asked' });
    assert.deepEqual(await untranslated(A), []);
    await click(A, '.web-popup [data-choice="yes"]');
    await B.waitFor(() => document.querySelector('[data-slides-bar] [data-value="next"]'), { timeout: 5000, message: 'Bo gets the buttons' });
    await sleep(600);
    await lined(B, '[data-slides-bar]', 'the slides bar');
    await shot(B, 'slides');
    for (const op of ['next', 'next', 'prev', 'last']) await click(B, `[data-slides-bar] [data-value="${op}"]`);
    await A.waitFor(() => (__ev.slides ?? []).filter((x) => x.turned).map((x) => x.op).join() === 'next,next,prev,last', { timeout: 5000, message: 'each press reached the presenter' });
    const bo = await idOf(A, 'Bo');
    await A.eval((id) => { __mymeet.session.slides('revoke', id); }, bo);
    await B.waitFor(() => !document.querySelector('[data-slides-bar]'), { timeout: 5000, message: 'taken back' });
    await B.eval((id) => { __mymeet.session.slides('next', id); }, ann);
    await sleep(400);
    assert.equal(await A.eval(() => __ev.slides.filter((x) => x.turned).length), 4, 'nothing after that');
    await end(A);
  });

  await test('F99 original sound: no cleaning of the sound, stereo and a high rate in the connection; speech again', async () => {
    const [A, B] = await meeting(['Art', 'Bix']);
    await turnOn(A, 'audio');
    await A.eval(() => { __mymeet.app.updateSettings({ originalSound: true, stereo: true }); });
    const sound = () => A.eval(() => { const pc = [...__mymeet.session.mesh.peers.values()][0].pc; const s = __mymeet.session.mic.raw?.getAudioTracks()[0]?.getSettings() ?? {}; return { fmtp: /a=fmtp:\d+ .*minptime.*/.exec(pc.remoteDescription?.sdp ?? '')?.[0] ?? '', clean: [s.echoCancellation, s.noiseSuppression, s.autoGainControl] }; });
    const v = await until(sound, (x) => /(^|[; ])stereo=1/.test(x.fmtp) && /maxaveragebitrate=\d{6}/.test(x.fmtp), 'stereo and a high rate');
    assert.deepEqual(v.clean, [false, false, false], 'the microphone is not cleaned');
    await B.waitFor(() => { const s = __mymeet.session; return [...s.mesh.peers.values()][0].pc.getReceivers().some((r) => r.track.kind === 'audio' && r.track.readyState === 'live'); }, { timeout: 5000, message: 'Bix hears' });
    await A.eval(() => { __mymeet.app.updateSettings({ originalSound: false }); });
    await until(sound, (x) => !/maxaveragebitrate/.test(x.fmtp), 'speech again');
    await end(A);
  });

  await test('F100 moving backgrounds: a drawn one and a video file of one\'s own go behind the person, chosen in the preferences', async () => {
    const [A] = await meeting(['Abe']);
    await turnOn(A, 'video');
    await A.eval(() => { __mymeet.app.updateSettings({ background: 'video', backgroundVideo: 'sea' }); });
    const camera = () => A.eval(() => {
      const t = __mymeet.session.localStream?.getVideoTracks()[0] ?? __mymeet.session.mesh.tracks.video;
      if (!t) return null;
      globalThis.__bgv ??= Object.assign(document.createElement('video'), { muted: true });
      if (__bgv.srcObject?.getVideoTracks()[0] !== t) { __bgv.srcObject = new MediaStream([t]); __bgv.play().catch(() => {}); }
      const c = Object.assign(document.createElement('canvas'), { width: 40, height: 40 });
      const g = c.getContext('2d');
      g.drawImage(__bgv, 0, 0, 40, 40);
      return [...g.getImageData(2, 20, 1, 1).data].slice(0, 3);
    });
    // The fake camera shows no person: all of it is background, and no green is left at the edge.
    await until(camera, (c) => c && c[0] + c[1] + c[2] > 20 && !green(c), 'the sea is behind', 30000);
    await A.eval(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
      const g = c.getContext('2d');
      const draw = setInterval(() => { g.fillStyle = '#d01010'; g.fillRect(0, 0, 320, 180); }, 40);
      const parts = [];
      const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm;codecs=vp8' });
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.start(100);
      await new Promise((r) => { setTimeout(r, 1500); });
      await new Promise((r) => { rec.onstop = r; rec.stop(); });
      clearInterval(draw);
      const { putFile } = await import('/src/meet/blobs.js');
      const { BACKGROUND_FILE } = await import('/src/meet/backdrops.js');
      await putFile(BACKGROUND_FILE, new File(parts, 'mine.webm', { type: 'video/webm' }));
      __mymeet.app.updateSettings({ background: 'video', backgroundVideo: 'file', backgroundVideoToken: 't1' });
    });
    await until(camera, (c) => red(c), 'one\'s own film is behind', 20000);
    await A.eval(() => { __mymeet.app.updateSettings({ background: 'none' }); });
    await until(camera, (c) => green(c), 'the camera as it is');
    await end(A);
  });

  await test('F101 hand signs: a sign held before the camera is sent as a reaction (read on this computer)', async () => {
    const [A, B] = await meeting(['Ava', 'Ben2']);
    const picture = `data:image/jpeg;base64,${readFileSync(join(HERE, 'pictures', 'victory.jpg')).toString('base64')}`;
    await A.eval(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const g = c.getContext('2d');
      setInterval(() => g.drawImage(img, 0, 0), 60);
      const stream = c.captureStream(15);
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (q) => (q?.video ? new MediaStream(stream.getVideoTracks().map((t) => t.clone())) : real(q));
      __mymeet.app.updateSettings({ gestures: true });
      await __mymeet.session.setVideo(false);
      await __mymeet.session.setVideo(true);
    }, picture);
    await B.waitFor(() => (__ev.react ?? []).some((r) => r.emoji === '✌️'), { timeout: 20000, message: 'the V sign arrives as a reaction' });
    await A.eval(() => { __mymeet.app.updateSettings({ gestures: false }); });
    await end(A);
  });

  await test('F102 team chat: a file, a thread, a reaction, a changed and a deleted message; both see the same', async () => {
    const A = await newPage('Tess');
    const B = await newPage('Theo');
    for (const p of [A, B]) await p.waitFor(() => __mymeet.session.team?.open, { timeout: 8000, message: 'team chat open' });
    const theo = await B.eval(() => __mymeet.session.team.me);
    await A.waitFor((k) => __mymeet.session.team.users.has(k), { timeout: 5000, message: 'Theo is known' }, theo);
    const ch = await A.eval((k) => __mymeet.session.teamDm(k), theo);
    await A.eval(() => { __mymeet.run('page:team'); });
    await A.eval((id) => { __mymeet.onAct('team-open', { dataset: { value: String(id) } }); }, ch);
    await A.waitFor(() => document.querySelector('[data-team-conv] [data-team-text]'), { timeout: 5000, message: 'the conversation' });
    await A.eval((id) => __mymeet.session.teamUpload(id, new File(['plan of the week'], 'plan.txt', { type: 'text/plain' }), { text: 'the plan' }), ch);
    await B.eval(() => { __mymeet.run('page:team'); });
    await B.eval((id) => { __mymeet.onAct('team-open', { dataset: { value: String(id) } }); }, ch);
    await B.waitFor(() => document.querySelector('.team-msg .chat-file'), { timeout: 6000, message: 'the file arrives' });
    const file = await B.eval((id) => __mymeet.session.team.messages.get(id).at(-1).file, ch);
    assert.deepEqual([file.name, file.size], ['plan.txt', 16]);
    assert.equal(await B.eval(async (f) => { const tok = __mymeet.session.token ?? __mymeet.session.welcome?.token; const r = await fetch(`/files/${f.id}?token=${tok}`); return r.ok ? r.text() : `${r.status}`; }, file), 'plan of the week');
    // A reaction and an answer in the thread.
    const id = await B.eval((c) => __mymeet.session.team.messages.get(c).at(-1).id, ch);
    await B.eval((m) => { __mymeet.onAct('team-reaction', { dataset: { value: `${m} 👍` } }); }, id);
    await A.waitFor((m) => document.querySelector(`[data-team-msg="${m}"] .chat-reaction`)?.textContent.includes('👍'), { timeout: 5000, message: 'the thumb' }, id);
    await B.eval((m) => { __mymeet.onAct('team-thread', { dataset: { value: String(m) } }); }, id);
    await B.waitFor(() => document.querySelector('[data-team-thread] [data-thread-text]'), { timeout: 5000, message: 'the thread opens' });
    await B.eval(() => { document.querySelector('[data-thread-text]').value = 'an answer'; document.querySelector('[data-act="thread-send"]').click(); });
    await A.waitFor((m) => document.querySelector(`[data-team-msg="${m}"] .team-replies`), { timeout: 5000, message: 'one answer shows under it' }, id);
    await click(A, '.team-replies');
    await A.waitFor(() => [...document.querySelectorAll('[data-thread-body] .team-msg')].some((x) => x.textContent.includes('an answer')), { timeout: 5000, message: 'Tess reads the thread' });
    await lined(A, '[data-team-conv], [data-team-thread]', 'the conversation and the thread');
    assert.deepEqual(await untranslated(A), []);
    await shot(A, 'thread');
    // Changed, then deleted.
    await A.eval((m) => { __mymeet.onAct('team-edit', { dataset: { value: String(m) } }); }, id);
    await A.waitFor(() => document.querySelector('[data-team-edit-text]'), { timeout: 3000, message: 'the box to change it' });
    await A.eval((m) => { const b = document.querySelector('[data-team-edit-text]'); b.value = 'the new plan'; b.dispatchEvent(new Event('input', { bubbles: true })); __mymeet.onAct('team-edit-save', { dataset: { value: String(m) } }); }, id);
    await B.waitFor((m) => document.querySelector(`[data-team-msg="${m}"]`)?.textContent.includes('the new plan'), { timeout: 5000, message: 'the change arrives' }, id);
    assert.equal(await B.eval((c, m) => { __mymeet.session.teamDelete(c, m); return true; }, ch, id), true);
    await sleep(400);
    assert.ok(await A.eval((c, m) => !__mymeet.session.team.messages.get(c).find((x) => x.id === m).deleted, ch, id), 'someone else\'s message stays');
    await A.eval((c, m) => { __mymeet.session.teamDelete(c, m); }, ch, id);
    await B.waitFor((m) => document.querySelector(`[data-team-msg="${m}"].deleted`), { timeout: 5000, message: 'deleted for both' }, id);
  });

  await test('F103 whiteboard pages: a new page, drawings stay on theirs, everyone taken to a page, a page deleted', async () => {
    const [A, B] = await meeting(['Wim', 'Wes']);
    for (const p of [A, B]) await p.eval(() => { __mymeet.run('whiteboard'); });
    const rect = (id) => ({ k: 'rect', id, x: 100, y: 100, ww: 200, hh: 100, c: '#111111', w: 3 });
    await A.eval((o) => { __mymeet.session.sendWb?.(o) ?? __mymeet.session.send({ t: 'wb', op: o }); }, { ...rect('r1'), page: 1 });
    await A.eval(() => { __mymeet.session.send({ t: 'wb', op: { k: 'addPage', name: 'Ideas', page: 1 } }); });
    await A.waitFor(() => __mymeet.session.wbPages.length === 2 && __mymeet.session.wbPage !== 1, { timeout: 5000, message: 'the maker is on the new page' });
    assert.equal(await B.eval(() => __mymeet.session.wbPage), 1, 'the others stay');
    const second = await A.eval(() => __mymeet.session.wbPage);
    await A.eval((o) => { __mymeet.session.send({ t: 'wb', op: o }); }, { ...rect('r2'), page: second });
    await B.waitFor(() => __mymeet.session.wbOps.length === 2, { timeout: 5000, message: 'both drawings known' });
    await A.eval((n) => { __mymeet.session.send({ t: 'wb', op: { k: 'go', page: n } }); }, second);
    await B.waitFor((n) => __mymeet.session.wbPage === n, { timeout: 5000, message: 'everyone on the second page' }, second);
    await sleep(300);
    await lined(A, '.wb-toolbar, .wb-pages, [data-wb-pages]', 'the board\'s pages');
    assert.deepEqual(await untranslated(A), []);
    await shot(A, 'board');
    await A.eval((n) => { __mymeet.session.send({ t: 'wb', op: { k: 'removePage', page: n } }); }, second);
    for (const p of [A, B]) await p.waitFor(() => __mymeet.session.wbPages.length === 1 && __mymeet.session.wbPage === 1 && __mymeet.session.wbOps.length === 1, { timeout: 5000, message: 'the page and its drawing are gone' });
    await end(A);
  });

  await test('F104 boards kept on the server: saved, opened in another meeting, shared with others, renamed, deleted', async () => {
    const [A, B] = await meeting(['Kai', 'Kim2']);
    for (const p of [A, B]) await p.waitFor(() => __mymeet.session.team?.open, { timeout: 8000, message: 'known to the server' });
    const none = await A.eval(() => __mymeet.session.boardSave('Empty').then(() => '', (e) => e.message));
    assert.equal(none, 'board.empty');
    await A.eval(() => { __mymeet.session.send({ t: 'wb', op: { k: 'rect', id: 'k1', x: 10, y: 10, ww: 100, hh: 80, c: '#222222', w: 2, page: 1 } }); });
    await A.waitFor(() => __mymeet.session.wbOps.length === 1, { timeout: 5000, message: 'drawn' });
    await A.eval(() => { __mymeet.run('boards'); });
    await A.waitFor(() => document.querySelector('[data-board-name]'), { timeout: 5000, message: 'the boards' });
    await A.eval(() => { document.querySelector('[data-board-name]').value = 'Road map'; document.querySelector('[data-board-act="new"]').click(); });
    await A.waitFor(() => document.querySelector('[data-board-row]')?.textContent.includes('Road map'), { timeout: 5000, message: 'it is in the list' });
    await sleep(250);
    await lined(A, '.web-popup', 'the boards popup');
    assert.deepEqual(await untranslated(A), []);
    await shot(A, 'boards');
    assert.equal(await B.eval(() => __mymeet.session.boardsList().then((m) => m.boards.length)), 0, 'nobody else sees it');
    await click(A, '[data-board-act="share"]');
    await B.waitFor(() => __mymeet.session.boardsList().then((m) => m.boards.some((x) => x.name === 'Road map' && !x.mine)), { timeout: 5000, interval: 400, message: 'shared' });
    await end(A);
    for (const p of [A, B]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'out' });
    // Another meeting, another day: the board comes back.
    await B.eval(() => __mymeet.session.create({ address: '', title: 'Next week', settings: { waitingRoom: false } }).catch(String));
    await waitIn(B, 'Kim2');
    assert.equal(await B.eval(() => __mymeet.session.wbOps.length), 0);
    await B.eval(async () => { const { boards } = await __mymeet.session.boardsList(); await __mymeet.session.boardOpen(boards[0].id, 'replace'); });
    await B.waitFor(() => __mymeet.session.wbOps.some((o) => o.k === 'rect'), { timeout: 5000, message: 'the drawing is there' });
    const mine = await A.eval(async () => { const s = __mymeet.session; const id = (await s.boardsList()).boards[0].id; await s.boardRename(id, 'Road map 2'); const name = (await s.boardsList()).boards[0].name; await s.boardDelete(id); return [name, (await s.boardsList()).boards.length]; });
    assert.deepEqual(mine, ['Road map 2', 0]);
    await end(B);
  });

  await test('F105 a survey after the meeting: the host writes it, everyone else answers as they leave, the host reads the counts', async () => {
    const [A, B] = await meeting(['Sue', 'Sam']);
    await A.eval(() => { __mymeet.run('survey'); });
    await A.waitFor(() => document.querySelectorAll('[data-survey-list] .survey-q').length === 2, { timeout: 5000, message: 'two questions to begin with' });
    await A.eval(() => {
      document.querySelector('[data-q-add]').click();
      document.querySelector('[data-survey-title]').value = 'How was it?';
      const q = document.querySelector('[data-q="2"]');
      q.querySelector('[data-q-text]').value = 'Again next week?';
      document.querySelector('.web-popup [data-ok]').click();
    });
    await A.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 3000, message: 'a choice needs options' });
    await A.eval(() => { document.querySelector('[data-q="2"] [data-q-options]').value = 'Yes\nNo'; });
    await sleep(200);
    await lined(A, '.web-popup', 'the survey editor');
    assert.deepEqual(await untranslated(A), []);
    await shot(A, 'survey-edit');
    await click(A, '.web-popup [data-ok]');
    await A.waitFor(() => __mymeet.session.m.settings.survey?.questions?.length === 3, { timeout: 5000, message: 'the survey is set' });
    const { code, hostKey } = await A.eval(() => ({ code: __mymeet.session.code, hostKey: __mymeet.session.hostKey }));
    await end(A);
    await B.waitFor(() => document.querySelector('.web-popup [data-star="4"]'), { timeout: 8000, message: 'Sam is asked' });
    assert.equal(await A.eval(() => Boolean(document.querySelector('.web-popup [data-star]'))), false, 'the host is not');
    await click(B, '.web-popup [data-ok]');
    await B.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 3000, message: 'the first must be answered' });
    await B.eval(() => { document.querySelector('[data-star="4"]').click(); document.querySelector('[data-item] textarea').value = 'More pictures'; document.querySelector('[data-item] input[type="radio"]').click(); });
    await sleep(200);
    await shot(B, 'survey');
    await lined(B, '.web-popup', 'the survey form');
    await click(B, '.web-popup [data-ok]');
    await B.waitFor(() => !document.querySelector('.web-popup [data-star]'), { timeout: 5000, message: 'sent' });
    const { runs } = await A.eval((c, k) => __mymeet.session.surveyResults({ code: c, hostKey: k }), code, hostKey);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].answers.length, 1);
    assert.deepEqual(Object.values(runs[0].answers[0].values).map((v) => JSON.stringify(v)).sort(), ['"More pictures"', '4', '[0]'].sort());
    assert.ok(runs[0].csv.includes('More pictures') && runs[0].csv.includes('Yes'));
    // A host comes back to it from the recent meetings.
    await A.eval((c) => { __mymeet.run('page:home'); }, code);
    await A.waitFor(() => document.querySelector('[data-act="survey-results"]'), { timeout: 5000, message: 'the button at the recent meeting' });
    await click(A, '[data-act="survey-results"]');
    await A.waitFor(() => document.querySelector('[data-run] .survey-bar'), { timeout: 5000, message: 'the counted answers' });
    await sleep(200);
    await lined(A, '.web-popup', 'the results');
    await shot(A, 'survey-results');
  });

  await test('F106 polls as a file, and chapters: the host marks them, everyone sees them in the meeting', async () => {
    const [A, B] = await meeting(['Pia', 'Pim']);
    await A.eval(() => { __mymeet.session.poll('create', { question: 'Tea, or coffee?', options: ['Tea', 'Coffee'], launch: true }); });
    await B.waitFor(() => __mymeet.session.m.polls?.length === 1, { timeout: 5000, message: 'the poll' });
    const id = await A.eval(() => __mymeet.session.m.polls[0].id);
    await B.eval((n) => { __mymeet.session.poll('vote', { id: n, choices: [1] }); }, id);
    await sleep(400);
    await A.eval(() => { __mymeet.run('pollExport'); });
    const csv = await A.waitFor(() => (__ev.pollCsv ?? [])[0]?.csv, { timeout: 5000, message: 'the file' });
    assert.ok(csv.includes('"Tea, or coffee?"') && csv.includes('Coffee'), csv);
    await A.eval(() => { __mymeet.run('chapter'); });
    await A.waitFor(() => document.querySelector('.web-popup input[type="text"]'), { timeout: 5000, message: 'the name of the chapter' });
    await A.eval(() => { const i = document.querySelector('.web-popup input[type="text"]'); i.value = 'Budget'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.web-popup [data-ok]').click(); });
    await B.waitFor(() => __mymeet.session.m.chapters?.at(-1)?.[1] === 'Budget', { timeout: 5000, message: 'the chapter' });
    await end(A);
  });

  await test('F107 questions about the meeting so far: answered from what was said and written, shown only to the one who asked', async () => {
    const [A, B] = await meeting(['Quin2', 'Rae']);
    await B.eval(() => { __mymeet.session.sendChat(0, 'The budget is 4200 euros and Rae sends the report on Friday.'); });
    await A.waitFor(() => __mymeet.session.chat.length > 0, { timeout: 5000, message: 'the chat' });
    const before = ai.seen.length;
    await A.eval(() => { __mymeet.run('ask'); });
    await A.waitFor(() => document.querySelector('[data-ask-text]'), { timeout: 5000, message: 'the popup' });
    await sleep(200);
    await lined(A, '.web-popup', 'the questions');
    assert.deepEqual(await untranslated(A), []);
    await A.eval(() => { document.querySelector('[data-ask-text]').value = 'What is the budget?'; document.querySelector('[data-ask-send]').click(); });
    await A.waitFor(() => __mymeet.session.answers[0]?.done, { timeout: 15000, message: 'the answer' });
    const a = await A.eval(() => __mymeet.session.answers[0]);
    assert.ok(a.text.length > 5 && !a.error, JSON.stringify(a));
    if (a.engine === 'ai') assert.ok(ai.seen.slice(before).some((s) => s.user?.includes('4200')), 'the service was given the chat');
    else assert.ok(a.text.includes('4200'), a.text);
    await shot(A, 'ask');
    assert.equal(await B.eval(() => __mymeet.session.answers.length), 0);
    await end(A);
  });

  await test('F108 sign language interpreters: chosen by the host, always in sight in a window that is moved, sized and hidden', async () => {
    const [A, B, C] = await meeting(['Lia', 'Lou', 'Len']);
    const lou = await idOf(A, 'Lou');
    await A.eval(() => { __mymeet.run('sign'); });
    await A.waitFor((id) => document.querySelector(`.web-popup input[value="${id}"]`), { timeout: 5000, message: 'the people to choose from' }, lou);
    await lined(A, '.web-popup', 'the popup');
    await A.eval((id) => { document.querySelector(`.web-popup input[value="${id}"]`).click(); document.querySelector('.web-popup [data-ok]').click(); }, lou);
    await C.waitFor((id) => document.querySelector(`.sign-view [data-sign="${id}"] video`)?.videoWidth > 0, { timeout: 15000, message: 'Len sees the interpreter' }, lou);
    const box = () => C.eval(() => { const r = document.querySelector('.sign-view').getBoundingClientRect(); const s = document.querySelector('.sign-view').parentElement.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, inside: r.left >= s.left - 1 && r.right <= s.right + 1 && r.bottom <= s.bottom + 1, dots: document.querySelectorAll('.sign-grip circle').length }; });
    const b0 = await box();
    assert.ok(b0.inside && b0.dots === 6, JSON.stringify(b0));
    const drag = async (x, y, dx, dy) => { for (const [type, k] of [['mousePressed', 0], ['mouseMoved', 0.5], ['mouseMoved', 1], ['mouseReleased', 1]]) await C.send('Input.dispatchMouseEvent', { type, x: x + dx * k, y: y + dy * k, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }); await sleep(150); };
    await drag(b0.x + 40, b0.y + 10, -200, -80);
    const b1 = await box();
    assert.ok(Math.abs(b1.x - (b0.x - 200)) < 6, `moved: ${b0.x} → ${b1.x}`);
    await drag(b1.x + b1.w - 6, b1.y + b1.h - 6, 90, 60);
    const b2 = await box();
    assert.ok(b2.w > b1.w + 60, `bigger: ${b1.w} → ${b2.w}`);
    await shot(C, 'sign');
    await C.eval(() => document.querySelector('[data-sign-hide]').click());
    await C.waitFor(() => !document.querySelector('.sign-view'), { timeout: 3000, message: 'hidden here' });
    assert.ok(await B.eval(() => __mymeet.session.m.sign.length === 1), 'the others keep it');
    await C.eval(() => { __mymeet.app.updateSettings({ showSign: true }); });
    await C.waitFor(() => document.querySelector('.sign-view'), { timeout: 3000, message: 'shown again' });
    assert.ok(Math.abs((await box()).w - b2.w) < 4, 'where and as big as it was');
    await end(A);
  });

  await test('F109 two-step sign-in: turned on with a code, asked at the next sign-in, a recovery code works once, turned off', async () => {
    const srv = await ownServer({ signUp: 'open' });
    try {
      const A = await pageOn(srv.base, 'Zed');
      await A.eval(() => { __mymeet.run('accountSignUp'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-f="again"]'), { timeout: 5000, message: 'the sign-up form' });
      await fill(A, { name: 'Zed Ro', email: 'zed@example.org', password: 'first-pass', again: 'first-pass' });
      await A.waitFor(() => __mymeet.session.account && !document.querySelector('.web-popup'), { timeout: 8000, message: 'signed up' });
      await A.eval(() => { __mymeet.run('twoStep'); });
      const secret = (await A.waitFor(() => document.querySelector('.web-popup [data-secret]')?.textContent, { timeout: 5000, message: 'the key' })).replace(/\s/g, '');
      await sleep(200);
      await lined(A, '.web-popup', 'the popup');
      assert.deepEqual(await untranslated(A), []);
      await shot(A, 'two-step');
      const enter = (v) => A.eval((x) => { const f = [...document.querySelectorAll('.web-popup')].pop(); f.querySelector('[data-code]').value = x; f.querySelector('[data-ok]').click(); }, v);
      await enter('000000');
      await A.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 5000, message: 'a wrong code is refused' });
      await enter(totp(secret));
      const recovery = (await A.waitFor(() => { const c = [...document.querySelectorAll('[data-recovery] code')].map((x) => x.textContent); return c.length ? c : null; }, { timeout: 5000, message: 'the recovery codes' }));
      assert.ok(recovery.length >= 8, `${recovery.length} codes`);
      await click(A, '.web-popup [data-action="close"]');
      assert.equal(await A.eval(() => __mymeet.session.account.twoFactor), true);
      const signIn = (code) => A.eval((c) => __mymeet.session.signInAccount('zed@example.org', 'first-pass', c).then((m) => m.name, (e) => e.message), code);
      assert.match(await signIn(''), /^account\./, 'the password alone is not enough');
      assert.equal(await signIn(recovery[0]), 'Zed Ro');
      assert.match(await signIn(recovery[0]), /^account\./, 'a recovery code works once');
      // The form asks for the code once the password was right.
      await A.eval(() => { __mymeet.run('accountSignIn'); });
      await A.waitFor(() => !__mymeet.session.account, { timeout: 5000, message: 'signed out' });
      await A.eval(() => { __mymeet.run('accountSignIn'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-f="password"]'), { timeout: 5000, message: 'the sign-in form' });
      const who = await A.eval(() => ['email', 'login', 'user', 'id'].find((k) => document.querySelector(`.web-popup [data-f="${k}"]`)));
      await fill(A, { [who]: 'zed@example.org', password: 'first-pass' });
      await A.waitFor(() => { const p = document.querySelector('.web-popup [data-code-part]'); return p && !p.hidden; }, { timeout: 5000, message: 'the code is asked' });
      await fill(A, { code: recovery[1] });
      await A.waitFor(() => __mymeet.session.account && !document.querySelector('.web-popup'), { timeout: 8000, message: 'signed in' });
      await A.eval((c) => __mymeet.session.totpOff(c), recovery[2]);
      await A.waitFor(() => !__mymeet.session.account.twoFactor, { timeout: 5000, message: 'off again' });
    } finally {
      await retire(['Zed']);
      await srv.stop();
    }
  });

  await test('F110 what a group may do: a feature taken from a group is off in their meetings, a fixed setting cannot be changed', async () => {
    const srv = await ownServer({ signUp: 'open' }, undefined, 0, ['--admin-password', 'admin']);
    try {
      const admin = async (cmd, args = {}, token = '') => (await fetch(`${srv.base}/api/admin/${cmd}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token }, body: JSON.stringify(args) })).json();
      const { token } = await admin('login', { user: 'admin', password: 'admin' });
      const added = await admin('addUser', { login: 'gil', name: 'Gil', email: 'gil@example.org', password: 'secret-12' }, token);
      const user = added.ok;
      assert.ok(user, JSON.stringify(added));
      const saved = await admin('saveGroup', { name: 'Students', members: [user.id], policy: { cloudRecord: false, live: false, settings: { allowRename: false } } }, token);
      assert.ok(saved.ok, JSON.stringify(saved));
      const A = await pageOn(srv.base, 'Gil');
      await A.eval(() => __mymeet.session.signInAccount('gil@example.org', 'secret-12').catch(String));
      await A.eval(() => __mymeet.session.create({ address: '', title: 'Class', settings: { waitingRoom: false } }).catch(String));
      await waitIn(A, 'Gil');
      const view = await A.eval(() => __mymeet.session.m.policy);
      assert.equal(view.cloudRecord, false);
      assert.deepEqual(view.locked, ['allowRename']);
      assert.equal(await A.eval(() => __mymeet.session.m.settings.allowRename), false);
      await setMeeting(A, 'allowRename', true);
      await sleep(400);
      assert.equal(await A.eval(() => __mymeet.session.m.settings.allowRename), false, 'the server keeps it');
      await A.eval(() => { __mymeet.run('security'); });
      await A.waitFor(() => document.querySelector('.web-popup .held'), { timeout: 5000, message: 'shown as fixed by the administrator' });
      await sleep(200);
      assert.deepEqual(await untranslated(A), []);
      await shot(A, 'held');
      await end(A);
    } finally {
      await retire(['Gil']);
      await srv.stop();
    }
  });

  await test('F111 notifications while no one looks: the service worker shows the server\'s message and opens its conversation', async () => {
    const A = await newPage('Nia');
    const { origin } = new URL(await A.eval(() => location.href));
    await A.send('Browser.grantPermissions', { origin, permissions: ['notifications'] });
    await A.eval(() => navigator.serviceWorker.ready.then(() => true));
    const id = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no service worker')), 8000);
      A.listeners.push((m) => { const r = m.method === 'ServiceWorker.workerRegistrationUpdated' && m.params.registrations.find((x) => !x.isDeleted); if (r) { clearTimeout(timer); resolve(r.registrationId); } });
      A.send('ServiceWorker.enable').catch(reject);
    });
    await A.send('ServiceWorker.deliverPushMessage', { origin, registrationId: id, data: JSON.stringify({ title: 'Noa', body: 'Are you there?', open: '/' }) });
    const shown = await A.waitFor(async () => { const r = await navigator.serviceWorker.ready; const [n] = await r.getNotifications(); return n && { title: n.title, body: n.body, open: n.data.open }; }, { timeout: 8000, message: 'the notification' });
    assert.deepEqual(shown, { title: 'Noa', body: 'Are you there?', open: '/' });
    assert.ok(['ask', 'on'].includes(await A.eval(() => __mymeet.session.pushState())), 'this browser and this server can');
    await popup(A, 'push');
    // The worker keeps what it passes on: the page, loaded again through it.
    await A.goto(await A.eval(() => location.href));
    await A.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: 'the page again' });
    await sleep(500);
    // The large hand sign reader is not kept for use without a connection.
    const kept = await A.eval(async () => { const out = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(new URL(r.url).pathname); return out; });
    assert.ok(kept.length > 10 && !kept.some((x) => x.includes('/assets/gesture/')), `${kept.length} files kept`);
  });

  await test('F112 the new windows and bars: in Korean and English, wide and on a phone, nothing cut off or untranslated', async () => {
    const [A, B] = await meeting(['Uma', 'Ugo']);
    await A.eval(() => { __mymeet.session.poll('create', { question: 'Q', options: ['a', 'b'], launch: true }); });
    for (const language of ['ko', 'en']) {
      await A.eval((l) => { __mymeet.app.updateSettings({ language: l }); }, language);
      for (const command of ['survey', 'boards', 'ask', 'sign', 'chapter']) await popup(A, command);
    }
    await shareHalves(A);
    for (const [w, h] of [[980, 700], [390, 780]]) {
      await A.size(w, h);
      await sleep(600);
      const bar = await A.eval(() => { const r = document.querySelector('[data-share-bar]')?.getBoundingClientRect(); return r && { left: r.left >= -1, right: r.right <= innerWidth + 1, cut: [...document.querySelectorAll('[data-share-bar] .share-button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width && (x.left < r.left - 1 || x.right > r.right + 1); }).length }; });
      if (!bar?.right) throw new Error('WIDE ' + JSON.stringify(await A.eval(() => [innerWidth, document.documentElement.scrollWidth, ...[...document.querySelectorAll('#app, #workspace, #workspace > *, [data-share-bar], [data-share-bar] > *')].map((e) => { const b = e.getBoundingClientRect(); return `${e.tagName}#${e.id}.${e.className} ${Math.round(b.left)}-${Math.round(b.right)}`; })])));
      await shot(A, `narrow-${w}`);
      assert.deepEqual(bar, { left: true, right: true, cut: 0 }, `the share bar at ${w}`);
      await shot(A, `narrow-${w}`);
    }
    await end(A);
    await B.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'out' });
  });
  await togetherTests({ test, newPage, meeting, end, click, shot, lined, until, untranslated, popup, waitIn, OUT });
  void waitSetting;
}
