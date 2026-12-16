// npm run docs:pictures [ko|en] [name…]: the pictures of the guide and the tutorial, taken of the web
// build in a headless browser (doc/images/<language>/*.webp). Then run `npm run docs`.
import fs from 'node:fs';
import path from 'node:path';
import { at, main } from './lib.mjs';
import { buildPage } from './web.mjs';
import { sleep } from '../test/e2e/cdp.mjs';
import { App } from '../test/e2e/harness.mjs';
import { WebApp } from '../test/e2e/web.harness.mjs';

const SIZE = { width: 1400, height: 860 };
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const languages = ['ko', 'en'].filter((l) => !wanted.some((w) => ['ko', 'en'].includes(w)) || wanted.includes(l));
const names = wanted.filter((w) => !['ko', 'en'].includes(w));

main(import.meta.url, async () => {
  buildPage({ quiet: true });
  const app = new WebApp();
  await app.start();
  const V = (body) => app.main.eval(`(async () => { const w = window.__myvideoeditor; const a = w.actions; const api = w.api; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const media = async (name, type) => new File([await (await fetch('samples/media/' + name)).blob()], name, { type }); ${body} })()`, 240000);
  let folder = '';
  let lang = 'ko';
  const L = (ko, en) => JSON.stringify(lang === 'ko' ? ko : en);

  /** Saves the page, or the part a selector names, as WebP. */
  async function shot(name, selector = null) {
    if (names.length && !names.includes(name)) return;
    // Every video on screen has its frame (a decoder may take seconds to start).
    await V(`const end = Date.now() + 15000; while (Date.now() < end && [...api.library.videos.values()].some((v) => v.seeking || (v.currentSrc && v.readyState < 2))) await wait(100); await wait(200); return 1;`);
    const clip = selector ? await app.main.eval(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 }; })()`) : { x: 0, y: 0, ...SIZE, scale: 1 };
    const r = await app.main.send('Page.captureScreenshot', { format: 'webp', quality: 86, clip }, 60000);
    if (r.error) throw new Error(`${name}: ${r.error.message}`);
    fs.writeFileSync(path.join(folder, `${name}.webp`), Buffer.from(r.result.data, 'base64'));
    console.log(`  ${lang}/${name}.webp`);
  }
  const popupShot = async (name, kind, wait = 900) => { await app.waitFrame(kind); await sleep(wait); await shot(name, `.web-popup-${kind}`); await V('await w.popups.closeAll(); return 1;'); await sleep(200); };
  const reset = async () => {
    await V(`await w.popups.closeAll(); while (api.tabs.length > 1 || api.tabs[0].name) await api.closeTab(); await api.closeTab();
      a.updateSettings({ language: '${lang}', theme: 'dark', showLeftPanel: true, showRightPanel: true, showBottomPanel: true, leftRail: 'media', rightRail: 'clip', screenTransition: 'none', popupTransition: 'none' }); a.showStartPage(false); return 1;`);
    await sleep(400);
  };
  const sample = async (id, seek) => { await V(`a.openSample('${id}'); await wait(2200); api.seek(${seek}); await wait(600); return 1;`); };
  const rail = async (id) => { await V(`a.railOpen('${id}'); await wait(500); return 1;`); };
  const tab = async (id) => { await V(`api.updateSettings({ rightRail: '${id}' }, { quiet: true }); api.renderAll(); await wait(400); return 1;`); };
  const selectType = async (type, index = 0) => V(`const list = api.project().clips.filter((c) => c.type === '${type}'); const c = list[${index}]; a.select([c.id]); api.seek(c.start + Math.min(1, c.duration / 2)); await wait(500); return 1;`);
  const tool = async (id, params = '{}') => { await V(`await api.openTool('${id}', ${params}); await wait(700); return 1;`); };
  const files = (list) => `await Promise.all([${list.map(([n, t]) => `media('${n}', '${t}')`).join(', ')}])`;
  const VIDEOS = [['h264-aac-720p30.mp4', 'video/mp4'], ['vp9-opus-720p30.webm', 'video/webm'], ['still-1080p.png', 'image/png']];
  const act = (id, name, value) => app.main.eval(`(() => { const b = document.querySelector('.tool-${id} [data-act="${name}"]${value === undefined ? '' : `[data-value="${value}"]`}'); b?.click(); return Boolean(b); })()`);

  const steps = {
    async editor() {
      await reset();
      await V(`a.showStartPage(true); return 1;`); await sleep(1500); await shot('start');
      await V(`a.showStartPage(false); return 1;`); await sleep(400); await shot('emptytab');
      await V(`w.run('new'); return 1;`); await popupShot('newvideo', 'newvideo');
      await sample('brandPromo', 2.4); await V('a.select([]); return 1;'); await rail('media'); await shot('editor'); await shot('preview', '#preview-host'); await shot('timeline', '#timeline-host');
      await selectType('text'); await tab('clip'); await shot('inspector-clip', '#right-panel');
    },
    async library() {
      for (const id of ['text', 'graphics', 'backgrounds', 'audio', 'templates']) { await rail(id); await shot(`library-${id}`, '#left-panel'); }
    },
    async media() {
      await reset();
      await V(`await api.importFiles(${files([...VIDEOS, ['h264-vertical-9x16.mp4', 'video/mp4'], ['still-4x3.jpg', 'image/jpeg'], ['music-mp3.mp3', 'audio/mpeg']])}, { place: { at: 0 } }); await wait(1500); return 1;`);
      await rail('media'); await shot('library-media', '#left-panel');
      await selectType('video'); await tab('audio'); await shot('inspector-audio', '#right-panel'); await tab('effects'); await shot('inspector-effects', '#right-panel');
      await V(`const c = api.project().clips.find((x) => x.type === 'video'); api.apply('op.edit', (p) => { p.clips.find((x) => x.id === c.id).sphere = { yaw: 25, pitch: 5, roll: 0, fov: 95, mode: 'flat' }; }); return 1;`);
      await tab('clip'); await V(`document.querySelector('#right-panel .ins-body').scrollTop = 1e5; await wait(300); return 1;`); await shot('inspector-more', '#right-panel');
      await V(`const c = api.project().clips.find((x) => x.type === 'video'); api.apply('op.edit', (p) => { p.clips.find((x) => x.id === c.id).sphere = null; }); api.seek(0.5); await api.run('area:blur'); api.apply('op.edit', (p) => { p.clips.find((c) => c.shape?.area === 'blur').transform.x = 0.2; }); await api.run('area:magnify'); await wait(300); api.seek(0.6); await wait(1500); return 1;`);
      await shot('areas');
      await V(`const c = api.project().clips.find((x) => x.type === 'audio'); api.apply('op.edit', (p) => { p.clips = p.clips.filter((x) => x.type !== 'shape'); p.clips.find((x) => x.id === c.id).start = 0; }); a.select([c.id]); await api.run('beatMarkers'); api.seek(0); await wait(900); return 1;`); await shot('beats', '#timeline-host');
      await V(`api.packs.state.open = null; return 1;`); await rail('packs'); await V('await wait(3500); return 1;'); await shot('library-packs', '#left-panel');
      await V(`document.querySelector('#left-panel [data-pack="open"]').click(); await wait(3500); return 1;`); await shot('pack-open', '#left-panel');
      await rail('stock');
      await V(`const i = document.querySelector('[data-stock-query]'); i.value = 'mountain lake'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); const end = Date.now() + 30000; while (Date.now() < end && document.querySelectorAll('#left-panel img').length < 9) await wait(300); await wait(3000); return 1;`);
      await shot('library-stock', '#left-panel');
      await V(`w.run('exportVideo'); return 1;`); await popupShot('export', 'export');
      for (const [id, name] of [['video', 'settings'], ['ai', 'settings-ai'], ['engine', 'settings-engine']]) { await V(`w.popups.open('settings', { tab: '${id}' }); return 1;`); await popupShot(name, 'settings', 1200); }
    },
    async more() {
      await reset();
      await sample('codecTour', 1);
      await V(`a.select(api.project().clips.filter((c) => c.type === 'video').slice(0, 4).map((c) => c.id)); w.run('splitScreen'); return 1;`); await popupShot('splitscreen', 'form');
      await V(`w.popups.open('tts', { text: ${L('안녕하세요. 제주 여행 첫째 날 영상입니다.', 'Hello. This is the first day of our trip to the island.')} }); return 1;`); await popupShot('tts', 'tts');
      await V(`const { uploadServices } = await import('/src/features/upload.js'); w.popups.open('share', { file: { name: ${L('제주 여행.mp4', 'Island trip.mp4')}, size: 52e6 }, desktop: false, canShareFiles: false, hasProject: true, services: uploadServices(true) }); return 1;`); await popupShot('share', 'share');
    },
    async captions() { await reset(); await sample('captionsShow', 3); await rail('captions'); await shot('captions'); },
    async tutorial() {
      await reset();
      await V(`a.newProject({ silent: true }); await wait(500); return 1;`); await shot('tut-empty');
      await V(`await api.importFiles(${files(VIDEOS)}, { place: { at: 0 } }); await wait(1500); return 1;`); await rail('media'); await shot('tut-media');
      await V(`const v = api.project().clips.filter((c) => c.type === 'video').sort((x, y) => x.start - y.start)[1]; a.select([v.id]); api.seek(v.start + v.duration / 2); await api.run('split'); await wait(600); return 1;`); await shot('tut-split');
      await V(`const right = api.project().clips.filter((c) => c.type === 'video').sort((x, y) => x.start - y.start)[2]; a.select([right.id]); await api.run('rippleDelete');
        const second = api.project().clips.filter((c) => c.type === 'video').sort((x, y) => x.start - y.start)[1]; a.select([second.id]); a.railOpen('transitions'); api.apply('op.edit', (p) => { p.clips.find((c) => c.id === second.id).transition = { kind: 'dissolve', duration: 1 }; }); api.seek(second.start + 0.1); api.updateSettings({ rightRail: 'transition' }, { quiet: true }); api.renderAll(); await wait(700); return 1;`); await shot('tut-transition');
      await V(`api.seek(0); a.railOpen('text'); a.dropPayload({ kind: 'text', id: 'title' }); const id = [...api.selection][0]; api.apply('op.edit', (p) => { p.clips.find((c) => c.id === id).text.content = ${L('섬 여행', 'Island trip')}; }); api.updateSettings({ rightRail: 'text' }, { quiet: true }); api.seek(1.5); api.renderAll(); await wait(700); return 1;`); await shot('tut-title');
      await V(`const { addCaptions, cuesFromScript } = await import('/src/domain/captions.js'); api.apply('op.captions', (p) => addCaptions(p, cuesFromScript(${L('바다를 따라 걸었습니다. 바람이 시원했습니다. 또 오고 싶습니다.', 'We walked along the sea. The wind was cool. We want to come back.')}, 4, 16), {})); a.railOpen('captions'); api.seek(6); await wait(700); return 1;`); await shot('tut-captions');
      await V(`api.seek(0); a.railOpen('audio'); a.dropPayload({ kind: 'music', id: 'upbeat' }); api.updateSettings({ rightRail: 'audio' }, { quiet: true }); api.renderAll(); await wait(1800); return 1;`); await shot('tut-music');
      await V(`const i = api.project().clips.find((c) => c.type === 'image'); a.select([i.id]); api.apply('op.edit', (p) => { const c = p.clips.find((x) => x.id === i.id); c.motion = 'zoomIn'; c.effects = [{ id: 'glow', amount: 0.5 }]; }); api.updateSettings({ rightRail: 'effects' }, { quiet: true }); api.seek(i.start + 1); api.renderAll(); await wait(700); return 1;`); await shot('tut-effects');
    },
    async tools() {
      await reset();
      const sources = (list) => `{ sources: (${files(list)}).map((await import('/src/convert/engine.js')).sourceOf) }`;
      await tool('converter', sources([...VIDEOS, ['music-flac.flac', 'audio/flac']])); await sleep(2500); await shot('tool-converter');
      await tool('photo', sources([['still-4x3.jpg', 'image/jpeg']])); await sleep(1200); await shot('tool-photo');
      await V(`const L = await (await import('/src/pdf/lib.js')).writer(); const d = await L.PDFDocument.create(); d.registerFontkit((await import('/src/vendor/fontkit.js')).default); const face = async (n) => d.embedFont(await (await fetch('/src/vendor/fonts/' + n + '.ttf')).arrayBuffer(), { subset: true }); const bold = await face('NanumGothic-Bold'); const plain = await face('NanumGothic-Regular'); const photo = await d.embedJpg(await (await fetch('samples/media/still-4x3.jpg')).arrayBuffer()); const ink = L.rgb(0.1, 0.16, 0.3);
        for (const [head, lines] of ${L([['여름 캠프 안내', ['7월 24일부터 26일까지 사흘 동안 열립니다.', '물놀이, 별 보기, 모닥불 음악회를 준비했습니다.', '참가 신청은 7월 10일까지 받습니다.']], ['일정', ['첫째 날 — 천막 치기와 저녁 모임', '둘째 날 — 물놀이와 별 보기', '셋째 날 — 정리와 사진 찍기']], ['준비물', ['갈아입을 옷, 모자, 물병', '손전등과 침낭']]], [['Summer camp', ['Three days, from 24 to 26 July.', 'Swimming, stargazing and music by the campfire.', 'Please sign up by 10 July.']], ['Programme', ['Day one: tents and an evening together', 'Day two: swimming and stargazing', 'Day three: packing and photos']], ['What to bring', ['Spare clothes, a hat, a water bottle', 'A torch and a sleeping bag']]])}) { const p = d.addPage([595, 842]); p.drawText(head, { x: 60, y: 740, size: 34, font: bold, color: ink }); lines.forEach((t, i) => p.drawText(t, { x: 60, y: 690 - i * 26, size: 15, font: plain, color: ink })); p.drawImage(photo, { x: 60, y: 260, width: 475, height: 340 }); }
        const file = new File([await d.save()], 'camp.pdf', { type: 'application/pdf' }); const view = await api.openTool('pdf'); await view.open({ sources: [{ name: file.name, file, size: file.size }] }); await wait(1500); view.on_mode('edit'); await wait(1800); return 1;`); await shot('tool-pdf');
      await V(`const v = await api.openTool('pdf'); v.s = null; v.render(); return 1;`);
      await tool('player', sources([['h264-aac-1080p60.mp4', 'video/mp4'], ['music-mp3.mp3', 'audio/mpeg']])); await sleep(2500); await act('player', 'play'); await sleep(300); await shot('tool-player');
      await tool('recorder'); await act('recorder', 'prepare'); await sleep(2500); await shot('tool-recorder');
      await act('recorder', 'release');
      await tool('capture'); await act('capture', 'prepare'); await sleep(2500); await shot('tool-capture');
      await act('capture', 'release');
      await tool('burner'); await shot('tool-burner');
      await tool('gallery', sources([['still-1080p.png', 'image/png'], ['still-4x3.jpg', 'image/jpeg'], ['still-4x5.webp', 'image/webp'], ['h264-aac-720p30.mp4', 'video/mp4'], ['h264-vertical-9x16.mp4', 'video/mp4'], ['animated.gif', 'image/gif']])); await sleep(2000); await shot('tool-gallery');
    },
  };
  const failed = [];
  try {
    await app.main.send('Emulation.setDeviceMetricsOverride', { ...SIZE, deviceScaleFactor: 1, mobile: false });
    await V(`window.__myvideoeditorNoDownloads = true; const open = w.popups.open.bind(w.popups); w.popups.open = (k, x, o) => (k === 'confirm' ? Promise.resolve({ choice: x?.buttons?.some((b) => b.id === 'get') ? 'get' : 'discard' }) : open(k, x, o)); return 1;`);
    await sleep(1500);
    for (lang of languages) {
      folder = at('doc', 'images', lang);
      fs.mkdirSync(folder, { recursive: true });
      for (const [name, step] of Object.entries(steps)) try { await step(); } catch (error) { failed.push(`${lang} ${name}: ${error.message}`); }
    }
  } finally { await app.stop(); }
  // The picture of the disc burner shows the desktop app (the drives): it comes from the test build (npm test -- desktop).
  if (!names.length || names.includes('tool-burner')) await burner().catch((error) => failed.push(`burner: ${error.message}`));
  if (failed.length) throw new Error(failed.join('\n'));
});

async function burner() {
  const app = new App();
  try {
    await app.start();
    await app.main.send('Emulation.setDeviceMetricsOverride', { ...SIZE, deviceScaleFactor: 1, mobile: false });
    const paths = ['h264-aac-720p30.mp4', 'h264-aac-1080p60.mp4', 'vp9-opus-720p30.webm'].map((n) => at('samples', 'media', n));
    for (const language of languages) {
      await app.main.eval(`(async () => { const w = window.__myvideoeditor; await w.popups.closeAll(); w.actions.updateSettings({ language: '${language}', theme: 'dark' }); w.actions.showStartPage(false);
        const { sourceOf } = await import('/src/convert/engine.js'); const view = await w.api.openTool('burner'); view.o.target = 'iso'; await view.on_clear?.(); await view.open({ kind: 'video', sources: ${JSON.stringify(paths)}.map(sourceOf) }); view.render(); return 1; })()`, 60000);
      await sleep(4000);
      const r = await app.main.send('Page.captureScreenshot', { format: 'webp', quality: 86, clip: { x: 0, y: 0, ...SIZE, scale: 1 } }, 60000);
      fs.writeFileSync(at('doc', 'images', language, 'tool-burner.webp'), Buffer.from(r.result.data, 'base64'));
      console.log(`  ${language}/tool-burner.webp`);
    }
  } finally { await app.stop(); }
}
