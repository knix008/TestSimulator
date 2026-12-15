// End-to-end cases of the recorder: game mode, the repeated schedule, live streaming, shortcuts. The
// shared screen is a moving picture made by the page, the servers are on this computer.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { mockServices } from './mock-services.mjs';
import { answering } from './services.suite.mjs';
import { until } from './tools.suite.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

/** Sound needs a press on the page first, as from a user. */
const press = async (app) => { for (const type of ['mousePressed', 'mouseReleased']) await app.main.send('Input.dispatchMouseEvent', { type, x: 700, y: 120, button: 'left', clickCount: 1 }); };
/** A shared screen of 640 × 360 with a tone, and what was asked for it. */
const SCREEN = `
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }); const g = canvas.getContext('2d'); let n = 0;
  const paint = () => { g.fillStyle = 'hsl(' + (n * 7) % 360 + ' 80% 50%)'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.fillRect((n * 5) % 600, 150, 40, 40); n += 1; }; paint(); window.__paint = setInterval(paint, 33);
  const sound = new AudioContext(); const heard = sound.createMediaStreamDestination(); const tone = sound.createOscillator(); const gain = sound.createGain(); gain.gain.value = 0.2; tone.connect(gain).connect(heard); tone.start();
  const askBefore = navigator.mediaDevices.getDisplayMedia; window.__asks = [];
  navigator.mediaDevices.getDisplayMedia = async (ask) => { window.__asks.push(ask); return new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...heard.stream.getAudioTracks()]); };
  window.__screenOff = () => { clearInterval(window.__paint); navigator.mediaDevices.getDisplayMedia = askBefore; sound.close(); };`;
const READY = `const view = await api.openTool('recorder'); view.release(); Object.assign(view.o, { what: 'screen', mic: false, system: true, camera: false, countdown: 0, timed: false, format: 'webm', live: false, hot: false, hide: false }); view.option('game', false);`;
const OFF = `view.release(); Object.assign(view.o, { live: false, timed: false, repeat: 'once', startAt: '', minutes: 0 }); view.render(); window.__screenOff();`;
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export const cases = [
  {
    group: 'recorder', name: 'game mode asks for 60 pictures a second and gives the former choices back',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, `${SCREEN} ${READY}
        Object.assign(view.o, { fps: 24, quality: 'low', clicks: true }); view.option('game', true); await view.on_prepare();
        const on = { fps: view.o.fps, quality: view.o.quality, clicks: view.o.clicks, hint: view.screen.getVideoTracks()[0].contentHint, asked: window.__asks[0].video.frameRate.ideal, canvas: view.needsCanvas() };
        view.option('game', false); const off = [view.o.fps, view.o.quality, view.o.clicks]; ${OFF} return { on, off };`);
      assert.deepEqual(r, { on: { fps: 60, quality: 'top', clicks: false, hint: 'motion', asked: 60, canvas: false }, off: [24, 'low', true] });
      await noError(app, 'game mode');
    },
  },
  {
    group: 'recorder', name: 'a daily recording saves its file and waits for the next day with the screen still shared',
    run: async (app) => {
      await fresh(app);
      await press(app);
      const r = await W(app, answering([], `${SCREEN} ${READY}
        await view.on_prepare(); Object.assign(view.o, { timed: true, startAt: '03:00', repeat: 'daily', minutes: 0.03 });
        await view.on_start(); const first = view.startsAt; const waits = view.phase; view.startsAt = new Date(Date.now() - 1);
        const end = Date.now() + 40000; const before = view.results.length;
        while ((view.results.length === before || view.phase !== 'waiting') && Date.now() < end) await new Promise((x) => setTimeout(x, 100));
        const out = { waits, again: view.phase, hour: view.startsAt.getHours(), later: view.startsAt > new Date(), saved: view.results.length - before, size: view.results[0]?.source.size ?? 0, live: view.screen?.getVideoTracks()[0].readyState };
        await view.on_stop(); out.stopped = view.phase; ${OFF} return out;`));
      assert.ok(r.size > 2000, JSON.stringify(r));
      delete r.size;
      assert.deepEqual(r, { waits: 'waiting', again: 'waiting', hour: 3, later: true, saved: 1, live: 'live', stopped: 'ready' });
    },
  },
  {
    group: 'live', name: 'the screen goes live by WebRTC with the key; a wrong key is said; the session is closed at the end',
    run: async (app) => {
      await fresh(app);
      await press(app);
      // The server's side of the connection runs in the page: it takes the offer the mock was sent.
      const mock = await mockServices({}, {
        'POST /whip': async (call) => {
          if (call.headers.authorization !== 'Bearer good') return { status: 401, body: 'no' };
          await W(app, `const pc = window.__server = new RTCPeerConnection(); window.__got = { tracks: [] }; pc.ontrack = ({ track }) => { window.__got.tracks.push(track.kind); if (track.kind === 'video') { const v = document.createElement('video'); v.muted = true; v.srcObject = new MediaStream([track]); v.play(); window.__got.video = v; } };
            await pc.setRemoteDescription({ type: 'offer', sdp: ${JSON.stringify(call.body.toString('utf8'))} }); await pc.setLocalDescription(await pc.createAnswer()); await new Promise((x) => { if (pc.iceGatheringState === 'complete') x(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && x(); setTimeout(x, 2000); }); return 1;`);
          return { status: 201, type: 'application/sdp', headers: { Location: '/session/7' }, body: await app.main.eval('window.__server.localDescription.sdp') };
        },
        'DELETE /session/7': () => ({ status: 200, body: '' }),
      });
      try {
        const bad = await W(app, `${SCREEN} ${READY}
          await view.on_prepare(); Object.assign(view.o, { live: true, liveService: 'whip', liveServer: '${mock.url}/whip', liveSave: false }); view.option('liveKey', 'bad');
          await view.on_start(); const end = Date.now() + 9000; while (view.phase !== 'idle' && Date.now() < end) await new Promise((x) => setTimeout(x, 50)); return { phase: view.phase };`);
        assert.equal(bad.phase, 'idle', 'a refused stream that saves nothing ends');
        await W(app, `const view = await api.openTool('recorder'); await view.on_prepare(); view.option('liveKey', 'good'); view.o.liveSave = true; view.on_start(); return 1;`);
        await until(app, `window.__myvideoeditorLiveDone = window.__got?.video?.videoWidth > 0 && window.__server.connectionState === 'connected'`, 25000);
        await sleep(1500);
        const r = await W(app, answering([], `const view = await api.openTool('recorder'); const got = window.__got; const before = view.results.length;
          const out = { tracks: [...got.tracks].sort(), shape: got.video.videoWidth / got.video.videoHeight, state: view.air.state, said: view.host.querySelector('.rc-live')?.innerText };
          await view.on_stop(); out.saved = view.results.length - before; out.size = view.results[0]?.source.size; out.kept = api.settings().services.liveKeys.whip; view.option('liveKey', ''); window.__server.close(); ${OFF} return out;`));
        assert.deepEqual([r.tracks, r.state, r.saved, r.kept], [['audio', 'video'], 'live', 1, 'good']);
        assert.ok(Math.abs(r.shape - 16 / 9) < 0.05, `shape ${r.shape}`);
        assert.ok(r.size > 2000, `saved ${r.size} bytes`);
      assert.match(r.said, /방송 중/);
        assert.ok(mock.calls.some((c) => c.method === 'DELETE' && c.path === '/session/7'), 'the session was not closed');
      } finally { await mock.close(); }
    },
  },
  {
    group: 'live', name: 'the screen goes live by RTMP through FFmpeg and is saved at the same time', desktopOnly: true,
    run: async (app) => {
      await fresh(app);
      const port = await freePort();
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), 'got.flv');
      const server = spawn('ffmpeg', ['-v', 'error', '-y', '-listen', '1', '-i', `rtmp://127.0.0.1:${port}/app/secret`, '-c', 'copy', file], { stdio: 'ignore' });
      try {
        await sleep(800);
        const r = await W(app, answering([], `${SCREEN} ${READY}
          await view.on_prepare(); Object.assign(view.o, { live: true, liveService: 'rtmp', liveServer: 'rtmp://127.0.0.1:${port}/app', liveKbps: 1000, liveHeight: 180, liveSave: true }); view.option('liveKey', 'secret');
          const before = view.results.length; await view.on_start(); const states = new Set(); const end = Date.now() + 20000; let since = 0;
          while (Date.now() < end) { if (view.air) states.add(view.air.state); if (view.air?.state === 'live') since ||= Date.now(); if (since && Date.now() - since > 3000) break; await new Promise((x) => setTimeout(x, 60)); }
          const said = view.liveText(); await view.on_stop(); const out = { states: [...states], said, saved: view.results.length - before, size: view.results[0]?.source.size }; view.option('liveKey', ''); ${OFF} return out;`));
        assert.deepEqual([r.states, r.saved], [['connecting', 'live'], 1], JSON.stringify(r));
        await Promise.race([new Promise((resolve) => { server.once('exit', resolve); }), sleep(6000)]);
        const facts = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', file]).stdout);
        assert.deepEqual(facts.streams.map((s) => s.codec_name).sort(), ['aac', 'h264']);
        assert.equal(facts.streams.find((s) => s.codec_name === 'h264').height, 180);
        assert.ok(Number(facts.format.duration) > 1.5, `only ${facts.format.duration} s arrived`);
      } finally { server.kill(); fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
    },
  },
  {
    group: 'recorder', name: 'shortcuts are held by the system while the recorder is ready; a taken one is named', desktopOnly: true,
    run: async (app) => {
      await fresh(app);
      const r = await W(app, `const { holdShortcuts } = await import('/src/platform/shortcuts.js'); const native = await import('/src/platform/native.js');
        const first = await holdShortcuts({ record: 'Ctrl+Alt+Shift+F11', pause: 'Ctrl+Alt+Shift+F11', shot: 'nonsense' }, () => {}); await first.release();
        const again = await holdShortcuts({ record: 'Ctrl+Alt+Shift+F11' }, () => {}); await again.release();
        ${SCREEN} ${READY} Object.assign(view.o, { hot: true, hotRecord: 'Ctrl+Alt+F9', hotPause: 'Ctrl+Alt+F10', hotShot: 'Ctrl+Alt+S' }); await view.on_prepare();
        const held = view.held && [...view.held.failed]; const shots = view.results.length; await view.pressed('shot'); const shot = view.results.length - shots; const done = view.on_release(); await view.holding; const free = view.held; ${OFF}
        Object.assign(view.o, { hotRecord: 'F9', hotPause: 'F10', hotShot: 'F8' }); return { first: first.failed, again: again.failed, held, shot, free };`);
      assert.deepEqual(r, { first: ['pause', 'shot'], again: [], held: [], shot: 1, free: null });
    },
  },
  ...['ko', 'en'].map((language) => ({
    group: 'align', name: `the recorder lines up with every section open (${language === 'ko' ? 'Korean' : 'English'})`,
    run: async (app) => {
      await fresh(app, language);
      await W(app, `const view = await api.openTool('recorder'); Object.assign(view.o, { live: true, timed: true, startAt: '09:00', repeat: 'weekly', camera: true, pointer: true }); view.option('liveService', 'whip'); for (const d of view.host.querySelectorAll('details')) d.open = true; return 1;`);
      await sleep(200);
      const found = await problems(app, '.tool-view:not([hidden])');
      const cut = await app.main.eval(`[...document.querySelectorAll('.tk-side .tk-label span, .tk-side button, .rc-day span, .tk-side select')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim().slice(0, 40))`);
      if (process.env.FORM_SHOTS) { const { data } = (await app.main.send('Page.captureScreenshot', { format: 'png' })).result; fs.writeFileSync(path.join(process.env.FORM_SHOTS, `recorder-${language}.png`), Buffer.from(data, 'base64')); await W(app, `document.querySelector('.tk-side').scrollTop = 1e5; return 1;`); const b = (await app.main.send('Page.captureScreenshot', { format: 'png' })).result; fs.writeFileSync(path.join(process.env.FORM_SHOTS, `recorder-${language}-2.png`), Buffer.from(b.data, 'base64')); }
      await W(app, `const view = await api.openTool('recorder'); Object.assign(view.o, { live: false, timed: false, repeat: 'once', startAt: '', camera: false, pointer: false }); view.option('liveService', 'twitchWeb'); return 1;`);
      await fresh(app);
      assert.deepEqual([...found, ...cut], []);
    },
  })),
];
