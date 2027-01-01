// The presentation in other forms: pictures of the slides, a film with its effects and sound, moving pictures,
// the outline as rich text, handouts in the word processor, and everything packed for another computer.
import { prepareShapes, slideTitle } from './render.js';
import { slidePng, loadImage } from './picture.js';
import { slideRange } from './pages.js';
import { formats, makeMovie } from './movie.js';
import { openDialog, formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const options = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : {});
const base64Of = (url) => String(url).slice(String(url).indexOf(',') + 1);
const blobBase64 = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(base64Of(r.result)); r.onerror = reject; r.readAsDataURL(blob); });
const utf8 = (text) => { const b = new TextEncoder().encode(text); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };

/** Without encoders for single pictures: the slides as a WebM recording in real time (stills, a short fade between). */
async function recordStills(pres, { seconds = 3, width = 1280, fps = 30 } = {}) {
  if (typeof MediaRecorder === 'undefined') return null;
  const height = Math.round((width * pres.height) / pres.width / 2) * 2;
  const frames = [];
  for (const [i, s] of pres.slides.entries()) if (!s.hidden) frames.push({ img: await loadImage(await slidePng(pres, s, i + 1, width)), secs: s.transition?.advanceAfter > 0 ? s.transition.advanceAfter : seconds });
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d'); const stream = canvas.captureStream(fps);
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m));
  if (!type) return null;
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 }); const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise((resolve) => { rec.onstop = resolve; });
  const draw = (img, alpha = 1) => { g.globalAlpha = alpha; if (img) g.drawImage(img, 0, 0, width, height); g.globalAlpha = 1; };
  draw(frames[0]?.img); rec.start();
  for (const [k, { img, secs }] of frames.entries()) {
    const t0 = performance.now(); const total = Math.max(0.2, secs) * 1000;
    await new Promise((resolve) => { const tick = () => { const at = performance.now() - t0; draw(frames[k - 1]?.img ?? img); draw(img, k ? Math.min(1, at / 400) : 1); if (at >= total) resolve(); else setTimeout(tick, 1000 / fps); }; tick(); });
  }
  rec.stop(); await stopped;
  return new Blob(chunks, { type: type.split(';')[0] });
}

/** The outline as rich text: titles and the lines under them, level by level. */
export function outlineRtf(slides) {
  const word = (text) => [...String(text)].map((c) => { const n = c.codePointAt(0); if (c === '\\' || c === '{' || c === '}') return `\\${c}`; if (n < 128) return c === '\t' ? '\\tab ' : c; return n > 0xffff ? [...Array(c.length)].map((_, i) => `\\u${(c.charCodeAt(i) << 16) >> 16}?`).join('') : `\\u${(n << 16) >> 16}?`; }).join('');
  const body = slides.map((s, i) => [`{\\pard\\outlinelevel0\\s1\\sb${i ? 240 : 0}\\b\\fs28 ${word(s.title)}\\par}`, ...s.lines.map(({ level, text }) => `{\\pard\\outlinelevel${level + 1}\\s${level + 2}\\li${360 * (level + 1)}\\fs22 ${word(text)}\\par}`)].join('\n')).join('\n');
  return `{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0\\fnil Malgun Gothic;}}\n{\\stylesheet{\\s0 Normal;}${[1, 2, 3, 4, 5, 6].map((n) => `{\\s${n}\\outlinelevel${n - 1} heading ${n};}`).join('')}}\n${body}\n}`;
}
export const outlineOf = (pres) => pres.slides.map((s) => ({ title: slideTitle(s), lines: s.elements.filter((x) => x.text && ['body', 'subtitle', 'content'].includes(x.placeholder)).flatMap((x) => x.text.paragraphs ?? []).map((p) => ({ level: Math.min(4, p.level ?? 0), text: (p.runs ?? []).map((r) => r.text ?? '').join('') })).filter((p) => p.text.trim()) }));

export function exportPart(app, { ed, has, C, panelState }) {
  void panelState;
  const stem = () => (app.activeName?.() || 'presentation').replace(/\.[^.]+$/, '');
  /** Which slides: 'all' | 'current' | '1-3,5' → indexes (hidden ones only when asked for by number). */
  const which = (e, v) => (v.what === 'current' ? [e.index] : v.what === 'range' ? slideRange(v.range, e.pres.slides.length) : e.pres.slides.map((s, i) => (s.hidden ? -1 : i)).filter((i) => i >= 0));
  const whichFields = () => [
    { id: 'what', label: t('slide.ex.what'), icon: 'pagesPanel', type: 'select', value: 'all', options: [['all', t('slide.ex.all')], ['current', t('slide.ex.current')], ['range', t('slide.ex.range')]] },
    { id: 'range', label: t('slide.ex.numbers'), icon: 'slNumber', value: '', placeholder: '1-3, 5' },
  ];
  const ready = async (e) => { if (e.editing) e.finishEditing(); await prepareShapes(e.pres); };

  async function exportPictures(arg) {
    const e = ed(); const opts = options(arg);
    const v = given(arg) ?? (opts.keep ? { what: 'all' } : await formDialog({ title: t('slide.exportPictures'), icon: 'slExportPictures', fields: [
      { id: 'format', label: t('slide.ex.format'), icon: 'picture', type: 'select', value: 'png', options: [['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']] },
      { id: 'width', label: t('insp.width'), icon: 'sizeWidth', type: 'number', value: 1920, min: 100, max: 7680, step: 10, unit: 'px' },
      ...whichFields(),
    ] }));
    if (!v) return null;
    await ready(e);
    const format = v.format ?? 'png'; const width = Math.max(50, Math.min(7680, Number(v.width ?? opts.width) || 1920)); const files = [];
    const mime = { jpg: 'image/jpeg', webp: 'image/webp' }[format] ?? 'image/png';
    for (const i of which(e, v)) files.push({ name: `${stem()}-${String(i + 1).padStart(2, '0')}.${format}`, data: base64Of(await slidePng(e.pres, e.pres.slides[i], i + 1, width, mime)) });
    if (opts.keep || !files.length) return files;
    if (files.length === 1) await app.saveBytesAs(files[0].name, files[0].data, [{ name: format.toUpperCase(), extensions: [format] }]);
    else await app.saveBytesAs(`${stem()}-slides.zip`, await app.core('slide.pack', { files }), [{ name: 'ZIP', extensions: ['zip'] }]);
    return files;
  }

  /** Makes a film while a small window shows how far it is; Cancel stops it. */
  async function film(title, glyph, e, v, keep) {
    const stop = new AbortController(); let bar = null; let close = null; let out = null;
    const work = makeMovie(e.pres, { ...v, signal: stop.signal, onProgress: (p) => { if (bar) { bar.value = p; bar.nextElementSibling.textContent = `${Math.round(p * 100)} %`; } } });
    if (keep) return work;
    const shown = openDialog({ id: 'office', title, icon: glyph, width: 420, body: `<p class="dialog-note">${escapeHtml(t('slide.makingVideo'))}</p><div class="film-progress"><progress max="1" value="0"></progress><span>0 %</span></div>`, buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }], onMount: (box, done) => { bar = box.querySelector('progress'); close = done; } });
    shown.then((answer) => { if (answer !== 'done') stop.abort(); });
    try { out = await work; } catch (error) { if (error.name !== 'AbortError') { close?.('done'); throw error; } return undefined; }
    close?.('done');
    return out;
  }
  async function exportVideo(arg) {
    const e = ed(); const opts = options(arg);
    const can = await formats(1280, 720, 30);
    const kinds = ['mp4', 'webm'].filter((k) => can[k]);
    const v = given(arg) ?? await formDialog({ title: t('slide.exportVideo'), icon: 'slExportVideo', fields: [
      { id: 'format', label: t('slide.ex.format'), icon: 'slVideo', type: 'select', value: kinds[0] ?? 'webm', options: (kinds.length ? kinds : ['webm']).map((k) => [k, { mp4: 'MP4', webm: 'WebM' }[k]]) },
      { id: 'width', label: t('slide.ex.size'), icon: 'slSize', type: 'select', value: '1920', options: [3840, 2560, 1920, 1280, 854].map((w) => [String(w), `${w} × ${Math.round((w * e.pres.height) / e.pres.width / 2) * 2}`]) },
      { id: 'fps', label: t('slide.ex.fps'), icon: 'clock', type: 'select', value: '30', options: ['15', '24', '30', '60'].map((n) => [n, n]) },
      { id: 'seconds', label: t('slide.secondsPerSlide'), icon: 'clock', type: 'number', value: 5, min: 0.5, max: 600, step: 0.5, unit: 's' },
      { id: 'useTimings', label: t('slide.ex.timings'), icon: 'slRehearse', type: 'checkbox', value: true },
      { id: 'animations', label: t('slide.ex.effects'), icon: 'slAnimation', type: 'checkbox', value: true },
      { id: 'sound', label: t('slide.ex.sound'), icon: 'slAudio', type: 'checkbox', value: true },
    ] });
    if (!v) return null;
    await ready(e);
    const set = { format: v.format ?? (kinds.includes('webm') ? 'webm' : kinds[0] ?? 'webm'), width: Number(v.width ?? opts.width) || 1280, fps: Number(v.fps) || 30, seconds: Number(v.seconds) || 5, useTimings: v.useTimings !== false, animations: v.animations !== false, sound: v.sound !== false, slides: v.slides ?? null };
    let blob = await film(t('slide.exportVideo'), 'slExportVideo', e, set, opts.keep);
    if (blob === undefined) return null; // stopped
    blob ??= await recordStills(e.pres, set);
    if (!blob) { app.notify('warning', t('slide.noVideoRecorder')); return exportPictures(opts.keep ? opts : { values: { what: 'all' } }); }
    if (opts.keep) return blob;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    await app.saveBytesAs(`${stem()}.${ext}`, await blobBase64(blob), [{ name: ext.toUpperCase(), extensions: [ext] }]);
    return blob;
  }
  async function exportGif(arg) {
    const e = ed(); const opts = options(arg);
    const v = given(arg) ?? await formDialog({ title: t('slide.exportGif'), icon: 'slExportGif', fields: [
      { id: 'width', label: t('slide.ex.size'), icon: 'slSize', type: 'select', value: '640', options: [1280, 854, 640, 480, 320].map((w) => [String(w), `${w} × ${Math.round((w * e.pres.height) / e.pres.width / 2) * 2}`]) },
      { id: 'fps', label: t('slide.ex.fps'), icon: 'clock', type: 'select', value: '10', options: ['5', '10', '15', '20'].map((n) => [n, n]) },
      { id: 'seconds', label: t('slide.secondsPerSlide'), icon: 'clock', type: 'number', value: 2, min: 0.2, max: 60, step: 0.2, unit: 's' },
      { id: 'animations', label: t('slide.ex.effects'), icon: 'slAnimation', type: 'checkbox', value: true },
      ...whichFields(),
    ] });
    if (!v) return null;
    await ready(e);
    const blob = await film(t('slide.exportGif'), 'slExportGif', e, { format: 'gif', width: Number(v.width) || 640, fps: Number(v.fps) || 10, seconds: Number(v.seconds) || 2, useTimings: false, animations: v.animations !== false, slides: which(e, v) }, opts.keep);
    if (!blob || opts.keep) return blob ?? null;
    await app.saveBytesAs(`${stem()}.gif`, await blobBase64(blob), [{ name: 'GIF', extensions: ['gif'] }]);
    return blob;
  }

  async function exportOutline(arg) {
    const e = ed(); if (e.editing) e.finishEditing();
    const rtf = outlineRtf(outlineOf(e.pres));
    if (options(arg).keep) return rtf;
    await app.saveBytesAs(`${stem()}.rtf`, utf8(rtf), [{ name: 'RTF', extensions: ['rtf'] }]);
    return rtf;
  }

  const LAYOUTS = ['notesRight', 'linesRight', 'notesBelow', 'linesBelow', 'outline'];
  /** Handouts as a text document that can be edited. */
  async function handoutsToWord(arg) {
    const e = ed(); const opts = options(arg);
    const v = given(arg) ?? await formDialog({ title: t('slide.handoutsToWord'), icon: 'slHandoutsWord', fields: [{ id: 'layout', label: t('slide.ex.layout'), icon: 'slHandouts', type: 'select', value: 'notesRight', options: LAYOUTS.map((k) => [k, t(`slide.ex.${k}`)]) }] });
    if (!v) return null;
    await ready(e);
    const lines = (n) => Array.from({ length: n }, () => `<p>${'_'.repeat(34)}</p>`).join('');
    const notes = (s) => String(s.notes ?? '').split('\n').map((p) => `<p>${escapeHtml(p) || '&nbsp;'}</p>`).join('');
    let body = '';
    if (v.layout === 'outline') body = outlineOf(e.pres).map((s) => `<h1>${escapeHtml(s.title || t('slide.untitled'))}</h1>${s.lines.map((l) => `<p style="margin-left:${18 * (l.level + 1)}pt">${escapeHtml(l.text)}</p>`).join('')}`).join('');
    else {
      const below = v.layout.endsWith('Below'); const w = below ? 560 : 300; const h = Math.round((w * e.pres.height) / e.pres.width); const parts = [];
      for (const [i, s] of e.pres.slides.entries()) {
        if (s.hidden) continue;
        const img = `<img src="${await slidePng(e.pres, s, i + 1, w * 2, 'image/jpeg')}" width="${w}" height="${h}" alt="${escapeHtml(slideTitle(s) || t('slide.untitled'))}">`;
        const said = v.layout.startsWith('notes') ? notes(s) : lines(below ? 10 : 6);
        parts.push(below ? `<h2>${escapeHtml(t('slide.ex.slideN', { n: i + 1 }))}</h2><p>${img}</p>${said}` : `<tr><td style="width:60px"><p>${escapeHtml(t('slide.ex.slideN', { n: i + 1 }))}</p></td><td style="width:310px"><p>${img}</p></td><td>${said}</td></tr>`);
      }
      body = below ? parts.join('<p style="page-break-before:always"></p>') : `<table border="1">${parts.join('')}</table>`;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(stem())}</title></head><body>${body}</body></html>`;
    if (opts.keep) return html;
    await app.openBytes(`${stem()}.html`, utf8(html));
    return html;
  }

  /** Everything for another computer: the file, and the show as pictures that any browser plays. */
  async function packageShow(arg) {
    const e = ed(); const opts = options(arg);
    const v = given(arg) ?? await formDialog({ title: t('slide.package'), icon: 'slPackage', fields: [
      { id: 'odp', label: t('slide.ex.alsoOdp'), icon: 'slideFile', type: 'checkbox', value: false },
      { id: 'viewer', label: t('slide.ex.viewer'), icon: 'globe', type: 'checkbox', value: true },
      { id: 'width', label: t('insp.width'), icon: 'sizeWidth', type: 'number', value: 1600, min: 320, max: 3840, step: 80, unit: 'px' },
    ] });
    if (!v) return null;
    await ready(e);
    const name = stem().replace(/[\\/:*?"<>|]/g, '_'); const files = [{ name: `${name}.pptx`, data: await e.bytes('pptx') }];
    if (v.odp) files.push({ name: `${name}.odp`, data: await e.bytes('odp') });
    if (v.viewer !== false) {
      const pages = [];
      for (const [i, s] of e.pres.slides.entries()) {
        if (s.hidden) continue;
        const file = `slides/${String(i + 1).padStart(3, '0')}.jpg`;
        files.push({ name: file, data: base64Of(await slidePng(e.pres, s, i + 1, Number(v.width) || 1600, 'image/jpeg')) });
        pages.push({ file, title: slideTitle(s) || t('slide.untitled') });
      }
      files.push({ name: 'show.html', data: utf8(viewer(stem(), pages)) });
    }
    if (opts.keep) return files;
    await app.saveBytesAs(`${name}-package.zip`, await app.core('slide.pack', { files }), [{ name: 'ZIP', extensions: ['zip'] }]);
    return files;
  }

  const commands = {
    'sl.exportPictures': C('slide.exportPictures', 'slExportPictures', exportPictures),
    'sl.exportVideo': C('slide.exportVideo', 'slExportVideo', exportVideo),
    'sl.exportGif': C('slide.exportGif', 'slExportGif', exportGif),
    'sl.exportOutline': C('slide.exportOutline', 'slExportOutline', exportOutline),
    'sl.handoutsToWord': C('slide.handoutsToWord', 'slHandoutsWord', handoutsToWord),
    'sl.package': C('slide.package', 'slPackage', packageShow, { enabled: has }),
  };
  return { commands };
}

/** A page that shows the pictures one by one (keys, clicks, touch), without anything else. */
const viewer = (title, pages) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden;font:14px sans-serif}img{width:100vw;height:100vh;object-fit:contain;display:block}p{position:fixed;right:12px;bottom:8px;margin:0;color:#999}</style></head><body><img id="s" alt=""><p id="n"></p><script>
const P=${JSON.stringify(pages).replace(/</g, '\\u003c')};let i=Math.max(0,Math.min(P.length-1,(parseInt(location.hash.slice(1))||1)-1));
const go=(k)=>{i=Math.max(0,Math.min(P.length-1,k));document.getElementById('s').src=P[i].file;document.getElementById('s').alt=P[i].title;document.getElementById('n').textContent=(i+1)+' / '+P.length;history.replaceState(null,'','#'+(i+1))};
addEventListener('keydown',(e)=>{if(['ArrowRight','ArrowDown','PageDown',' ','Enter','n'].includes(e.key))go(i+1);else if(['ArrowLeft','ArrowUp','PageUp','Backspace','p'].includes(e.key))go(i-1);else if(e.key==='Home')go(0);else if(e.key==='End')go(P.length-1);else if(e.key==='f')document.documentElement.requestFullscreen()});
addEventListener('click',(e)=>go(i+(e.clientX<innerWidth/3?-1:1)));go(i);
</script></body></html>`;
