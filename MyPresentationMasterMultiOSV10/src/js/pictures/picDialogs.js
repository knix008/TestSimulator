// Picture windows: Remove Background (PowerPoint), Compress Pictures, Save as Picture,
// Photo Album (Insert › Photo Album) and Screenshot / Screen Clipping (Insert › Screenshot).
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { clamp, boundsOf, mimeOfName } from '../core/util.js';
import { findElement, walkElements } from '../core/model.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { openDialog, toast, alertBox, progressBox } from '../editor/dialogs.js';
import { h, select, check, ibtn } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { renderSlide } from '../render/render.js';
import * as P from '../io/platform.js';
import { runJob, decodeMedia, blobToBytes, picturesReady } from './picEngine.js';
import { selPics, setPic, cssNode, cleanPic } from './picUI.js';
import { vectorSvg } from './vectorSvg.js';
import { compressPlan, remapPoint, buildAlbum, rebuildAlbum, ALBUM_LAYOUTS, ALBUM_FRAMES } from './picModel.js';
import { applyDeckTheme } from '../core/model.js';
import { masterElementLists } from '../core/masters.js';   // package master

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const canvasOf = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
const toBlob = (cv, type = 'image/png', q = 0.92) => new Promise((res) => cv.toBlob(res, type, q));

// ───────────────────────── Remove Background ─────────────────────────
export async function removeBackgroundDialog() {
  const e = selPics()[0];
  if (!e) { toast(t('pic.selectPicture')); return; }
  const id = e.id;
  const src = await decodeMedia(e.media);
  const old = e.pic?.bg || null;
  const st = { rect: old?.rect ? { ...old.rect } : { l: 0.05, t: 0.05, r: 0.05, b: 0.05 }, keep: (old?.keep || []).map((s) => [...s]), remove: (old?.remove || []).map((s) => [...s]),
    tool: 'keep', mask: null, mw: 0, mh: 0, maskBlob: null, busy: false, again: false, stroke: null };
  // display canvas
  const k = Math.min(860 / src.width, 450 / src.height, 1.5);
  const cv = canvasOf(src.width * k, src.height * k);
  cv.id = 'pic-bg-canvas';
  const g = cv.getContext('2d');
  const overlay = canvasOf(1, 1);
  const status = h('span', { class: 'dlg-hint', id: 'pic-bg-status', text: t('pic.working') });
  const toolBtn = (tool, ic, key) => { const b = ibtn(ic, t(key), () => { st.tool = tool; bar.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x.dataset.tool === tool)); }); b.dataset.tool = tool; if (tool === st.tool) b.classList.add('on'); return b; };
  const bar = h('div', { class: 'pf-bar' },
    toolBtn('keep', 'picKeep', 'pic.markKeep'), toolBtn('remove', 'picRemoveMark', 'pic.markRemove'), toolBtn('rect', 'picCropShape', 'pic.changeRect'),
    ibtn('undo', t('pic.undoMark'), () => { const last = st.lastKind ? st[st.lastKind] : null; if (last?.length) { last.pop(); segment(); } }),
    ibtn('eraser', t('pic.clearMarks'), () => { st.keep = []; st.remove = []; segment(); }),
    status);
  const wrap = h('div', { class: 'pf-canvas-wrap' }, cv);
  const body = h('div', { class: 'pf-wrap' }, cssNode(), bar, wrap, h('div', { class: 'dlg-hint', text: t('pic.bgHint') }));
  function draw() {
    g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(src, 0, 0, cv.width, cv.height);
    if (st.mask) g.drawImage(overlay, 0, 0, cv.width, cv.height);
    const R = st.rect;
    g.save(); g.setLineDash([6, 4]); g.strokeStyle = '#f59e0b'; g.lineWidth = 2;
    g.strokeRect(R.l * cv.width, R.t * cv.height, (1 - R.l - R.r) * cv.width, (1 - R.t - R.b) * cv.height); g.restore();
    const line = (s, color) => { if (s.length < 2) return; g.beginPath(); g.moveTo(s[0] * cv.width, s[1] * cv.height); for (let i = 2; i + 1 < s.length; i += 2) g.lineTo(s[i] * cv.width, s[i + 1] * cv.height); if (s.length === 2) g.lineTo(s[0] * cv.width + 0.1, s[1] * cv.height); g.stroke(); void color; };
    g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 4;
    g.strokeStyle = '#22c55e'; for (const s of st.keep) line(s);
    g.strokeStyle = '#ef4444'; for (const s of st.remove) line(s);
    if (st.stroke) { g.strokeStyle = st.stroke.kind === 'keep' ? '#22c55e' : '#ef4444'; line(st.stroke.pts); }
  }
  function paintOverlay() {
    overlay.width = st.mw; overlay.height = st.mh;
    const og = overlay.getContext('2d');
    const id2 = og.createImageData(st.mw, st.mh);
    for (let i = 0; i < st.mask.length; i++) if (!st.mask[i]) { id2.data[i * 4] = 200; id2.data[i * 4 + 1] = 0; id2.data[i * 4 + 2] = 200; id2.data[i * 4 + 3] = 150; }
    og.putImageData(id2, 0, 0);
  }
  async function segment() {
    if (st.busy) { st.again = true; return; }
    st.busy = true; status.textContent = t('pic.working');
    try {
      const r = await runJob('segment', { bitmap: await createImageBitmap(src), rect: st.rect, keep: st.keep, remove: st.remove, maxSide: 320 });
      st.mask = r.mask; st.mw = r.width; st.mh = r.height; st.maskBlob = r.blob;
      paintOverlay();
      const kept = st.mask.reduce((a, v) => a + (v ? 1 : 0), 0);
      status.textContent = t('pic.bgKept', { n: Math.round((kept / st.mask.length) * 100) });
      cv.dataset.ready = '1';
    } catch (err) { status.textContent = String(err.message || err); }
    st.busy = false;
    draw();
    if (st.again) { st.again = false; segment(); }
  }
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return { x: clamp((ev.clientX - r.left) / r.width, 0, 1), y: clamp((ev.clientY - r.top) / r.height, 0, 1) }; };
  cv.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    try { cv.setPointerCapture(ev.pointerId); } catch { /* */ }
    const p = pos(ev);
    if (st.tool === 'rect') st.stroke = { kind: 'rect', a: p };
    else st.stroke = { kind: st.tool, pts: [+p.x.toFixed(4), +p.y.toFixed(4)] };
    draw();
  });
  cv.addEventListener('pointermove', (ev) => {
    if (!st.stroke) return;
    const p = pos(ev);
    if (st.stroke.kind === 'rect') {
      const a = st.stroke.a;
      st.rect = { l: Math.min(a.x, p.x), t: Math.min(a.y, p.y), r: 1 - Math.max(a.x, p.x), b: 1 - Math.max(a.y, p.y) };
    } else st.stroke.pts.push(+p.x.toFixed(4), +p.y.toFixed(4));
    draw();
  });
  const end = () => {
    const s = st.stroke;
    st.stroke = null;
    if (!s) return;
    if (s.kind === 'rect') { if (1 - st.rect.l - st.rect.r < 0.03 || 1 - st.rect.t - st.rect.b < 0.03) st.rect = { l: 0.05, t: 0.05, r: 0.05, b: 0.05 }; }
    else { st[s.kind].push(s.pts); st.lastKind = s.kind; }
    segment();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  const ctx = openDialog({ id: 'pic-bg', title: t('pic.removeBg'), icon: 'picRemoveBg', size: 'xl', body, buttons: [
    { label: t('pic.discardAll'), icon: 'trash', left: true, id: 'pic-bg-discard', action: () => { setPic(t('pic.removeBg'), { bg: null }, null, [id]); return true; } },
    { label: t('btn.cancel'), value: null, id: 'pic-bg-cancel' },
    { label: t('pic.keepChanges'), primary: true, icon: 'check', id: 'pic-bg-keep', action: async () => {
      if (st.busy) await new Promise((r) => { const w = () => (st.busy ? setTimeout(w, 50) : r()); w(); });
      if (!st.maskBlob) return false;
      const mid = store.addMedia(await blobToBytes(st.maskBlob), 'image/png', 'background-mask.png');
      setPic(t('pic.removeBg'), { bg: { mask: mid, rect: st.rect, keep: st.keep, remove: st.remove } }, null, [id]);
      return true;
    } },
  ] });
  draw();
  segment();
  return ctx;
}

// ───────────────────────── Compress Pictures ─────────────────────────
export function compressDialog() {
  const hasSel = selPics().length > 0;
  const st = { onlySel: hasSel, deleteCrop: true, ppi: 150 };
  const radios = h('div', { style: 'display:flex;flex-direction:column;gap:6px' });
  const opt = [[330, 'pic.ppi330'], [220, 'pic.ppi220'], [150, 'pic.ppi150'], [96, 'pic.ppi96'], [0, 'pic.ppiDefault']];
  for (const [v, key] of opt) {
    const inp = h('input', { type: 'radio', name: 'pic-ppi', value: String(v) });
    if (v === st.ppi) inp.checked = true;
    inp.addEventListener('change', () => { st.ppi = v || 220; });
    radios.append(h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;cursor:pointer' }, inp, t(key)));
  }
  const body = form(
    frow(t('pic.compressOptions'), h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
      check(t('pic.onlySelected'), st.onlySel, (v) => { st.onlySel = v; }), check(t('pic.deleteCropped'), st.deleteCrop, (v) => { st.deleteCrop = v; }))),
    frow(t('pic.resolution'), radios),
    h('div', { class: 'dlg-hint', text: t('pic.compressHint') }),
  );
  if (!hasSel) body.querySelector('input[type=checkbox]').disabled = true;
  return openDialog({ id: 'pic-compress', title: t('pic.compress'), icon: 'picCompress', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, icon: 'picCompress', id: 'pic-compress-ok', action: () => { compressPictures(st); } }] }).result;
}

/** Re-encode pictures at a resolution (real re-encoding; cropped parts removed on request). */
export async function compressPictures({ onlySel = true, deleteCrop = true, ppi = 150 } = {}) {
  const doc = store.doc;
  const targets = [];
  if (onlySel) for (const e of selPics()) targets.push(e.id);
  else {
    const visit = (e) => { if (e.type === 'image' && e.media) targets.push(e.id); };
    for (const s of doc.slides) walkElements(s.elements, visit);
    for (const list of masterElementLists(doc)) walkElements(list, visit);   // package master
  }
  const find = (id) => { for (const s of [...doc.slides, ...masterElementLists(doc).map((elements) => ({ elements }))]) { const f = findElement(s, id); if (f) return f.el; } return null; };
  const pg = progressBox(t('pic.compress'));
  let before = 0, after = 0, done = 0;
  const updates = [];
  try {
    for (let i = 0; i < targets.length; i++) {
      if (pg.signal.aborted) return;
      pg.set(i / targets.length, `${i + 1} / ${targets.length}`);
      const e = find(targets[i]);
      const m = e && store.media.get(e.media);
      if (!m || /svg/.test(m.mime)) continue;
      const bmp = await decodeMedia(e.media);
      const plan = compressPlan(e, { w: bmp.width, h: bmp.height }, ppi, deleteCrop);
      if (!plan.change && m.data.length < 200000) continue;
      const png = m.mime === 'image/png' || m.mime === 'image/gif' || m.mime === 'image/webp';
      const r = await runJob('reencode', { bitmap: await createImageBitmap(bmp), crop: plan.cut, width: plan.width, height: plan.height, type: png ? 'image/png' : 'image/jpeg', quality: 0.85 });
      let bytes = await blobToBytes(r.blob);
      if (bytes.length >= m.data.length && plan.scale >= 0.97 && !(deleteCrop && plan.cut.l + plan.cut.r + plan.cut.t + plan.cut.b > 0)) continue;
      // mask of a removed background: cut the same way
      let maskId = e.pic?.bg?.mask || null;
      if (maskId && deleteCrop && store.media.has(maskId)) {
        const mb = await decodeMedia(maskId);
        const mr = await runJob('reencode', { bitmap: await createImageBitmap(mb), crop: plan.cut, width: Math.max(1, mb.width * plan.keepX), height: Math.max(1, mb.height * plan.keepY), type: 'image/png', quality: 1 });
        maskId = store.addMedia(await blobToBytes(mr.blob), 'image/png', 'background-mask.png');
      }
      before += m.data.length; after += bytes.length;
      const id = store.addMedia(bytes, r.blob.type || 'image/jpeg', m.name || 'picture');
      bytes = null;
      updates.push({ eid: e.id, id, w: r.width, h: r.height, plan, maskId });
      done++;
    }
    pg.set(1, '');
  } finally { pg.close(); }
  if (!updates.length) { toast(t('pic.compressNone')); return 0; }
  store.change(t('pic.compress'), () => {
    for (const u of updates) {
      const x = find(u.eid);
      if (!x) continue;
      x.media = u.id; x.natW = u.w; x.natH = u.h; x.picOut = null;
      if (deleteCrop) {
        x.crop = u.plan.crop;
        if (x.pic) {
          const p = { ...x.pic };
          if (p.alpha) p.alpha = p.alpha.map((a) => { const q = remapPoint(a.x, a.y, u.plan.cut, u.plan.keepX, u.plan.keepY); return q ? { ...a, ...q } : null; }).filter(Boolean);
          if (p.bg) p.bg = { ...p.bg, mask: u.maskId, keep: [], remove: [], rect: { l: 0, t: 0, r: 0, b: 0 } };
          x.pic = cleanPic(p);
        }
      }
    }
  });
  toast(t('pic.compressed', { n: done, before: Math.round(before / 1024), after: Math.round(after / 1024) }), { kind: 'ok' });
  return done;
}

// ───────────────────────── Save as Picture ─────────────────────────
const RCSS = `.slide .tp{margin:0}.slide .img-ph,.slide .video-badge,.slide .audio-badge{display:none}*{box-sizing:border-box}`;
function dataUrl(m) {
  let s = '';
  for (let i = 0; i < m.data.length; i += 0x8000) s += String.fromCharCode.apply(null, m.data.subarray(i, i + 0x8000));
  return `data:${m.mime};base64,${btoa(s)}`;
}
/** The selection (or the slide) as an SVG document string and its size. */
export function selectionSvg(els, { margin = 24, scale = 1 } = {}) {
  const doc = store.doc;
  const b = els.length ? boundsOf(els) : { x: 0, y: 0, w: doc.size.w, h: doc.size.h };
  const m = els.length ? margin : 0;
  const W = Math.ceil(b.w + 2 * m), H = Math.ceil(b.h + 2 * m);
  const dx = m - b.x, dy = m - b.y;
  const copies = els.length ? JSON.parse(JSON.stringify(els)) : JSON.parse(JSON.stringify(store.slide.elements));
  if (els.length) for (const c of copies) { c.x += dx; c.y += dy; if (c.type === 'group') walkElements(c.children, (k) => { k.x += dx; k.y += dy; }); }
  const mini = { ...doc, size: { w: W, h: H }, master: els.length ? { background: { type: 'none' }, elements: [] } : doc.master };
  const slide = { ...(els.length ? {} : store.slide), id: 'save-pic', layout: 'blank', background: els.length ? { type: 'none' } : store.slide.background, elements: copies, animations: [], comments: [], hideMaster: els.length ? true : store.slide.hideMaster };
  const cache = new Map();
  const el = renderSlide(slide, mini, { mode: 'print', mediaUrl: (id) => { const mm = store.media.get(id); if (!mm || !mm.mime.startsWith('image/')) return ''; if (!cache.has(id)) cache.set(id, dataUrl(mm)); return cache.get(id); } });
  el.querySelectorAll('video,audio').forEach((v) => v.remove());
  el.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const html = new XMLSerializer().serializeToString(el);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * scale)}" height="${Math.round(H * scale)}" viewBox="0 0 ${W} ${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${RCSS}</style>${html}</div></foreignObject></svg>`;
  return { svg, W, H };
}
/** The selection (or the slide) as real vector SVG (pictures embedded as <image>). */
export function selectionVectorSvg(els, { margin = 24, scale = 1 } = {}) {
  const doc = store.doc;
  const cache = new Map();
  const mediaUrl = (id) => { const mm = store.media.get(id); if (!mm || !mm.mime.startsWith('image/')) return ''; if (!cache.has(id)) cache.set(id, dataUrl(mm)); return cache.get(id); };
  if (!els.length) return vectorSvg({ doc, slide: store.slide, mediaUrl, box: { x: 0, y: 0, w: doc.size.w, h: doc.size.h }, scale });
  const b = boundsOf(els);
  return vectorSvg({ doc, slide: store.slide, els, mediaUrl, box: { x: b.x - margin, y: b.y - margin, w: b.w + 2 * margin, h: b.h + 2 * margin }, scale });
}
export async function selectionImage(els, { type = 'image/png', scale = 2, background = null } = {}) {
  await picturesReady();
  const { svg, W, H } = selectionSvg(els, { scale });
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('render failed')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const cv = canvasOf(W * scale, H * scale);
  const g = cv.getContext('2d');
  if (background || type === 'image/jpeg') { g.fillStyle = background || '#ffffff'; g.fillRect(0, 0, cv.width, cv.height); }
  g.drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await toBlob(cv, type, 0.92);
  return new Uint8Array(await blob.arrayBuffer());
}

export function saveAsPictureDialog() {
  const els = store.selected();
  const st = { fmt: 'png', scale: 2, transparent: true };
  const body = form(
    frow(t('pic.format'), select([{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'svg', label: 'SVG' }], 'png', (v) => { st.fmt = v; })),
    frow(t('dlg.scaleFactor'), select([1, 2, 3, 4].map((v) => ({ value: String(v), label: `${v}×` })), '2', (v) => { st.scale = Number(v); })),
    frow('', check(t('pic.transparentBg'), true, (v) => { st.transparent = v; })),
    h('div', { class: 'dlg-hint', text: els.length ? t('pic.saveSelHint', { n: els.length }) : t('pic.saveSlideHint') }),
  );
  return openDialog({ id: 'pic-save', title: t('pic.saveAs'), icon: 'picSave', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.save'), primary: true, icon: 'save', id: 'pic-save-ok', action: () => { savePicture(els, st); } }] }).result;
}
export async function savePicture(els, { fmt = 'png', scale = 2, transparent = true } = {}) {
  try {
    const base = (els.length === 1 ? els[0].name : '') || t('pic.pictureName');
    const ext = fmt === 'jpeg' ? 'jpg' : fmt;
    const target = await P.pickSavePath(`${base.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.[a-z]+$/i, '')}.${ext}`, fmt === 'svg' ? [{ name: 'SVG', extensions: ['svg'] }] : fmt === 'png' ? P.FILTERS.png : P.FILTERS.jpg);
    if (!target) return null;
    let bytes, mime;
    if (fmt === 'svg') { await picturesReady(); bytes = new TextEncoder().encode(selectionVectorSvg(els).svg); mime = 'image/svg+xml'; }
    else { mime = fmt === 'png' ? 'image/png' : 'image/jpeg'; bytes = await selectionImage(els, { type: mime, scale, background: fmt === 'png' && !transparent ? '#ffffff' : null }); }
    await P.writeFile(target, bytes, mime);
    toast(t('pic.saved'), { kind: 'ok' });
    return bytes;
  } catch (err) { alertBox(String(err.message || err), { kind: 'error' }); return null; }
}

// ───────────────────────── Screenshot ─────────────────────────
/** One frame of a getDisplayMedia stream → canvas. */
export async function grabDisplayFrame() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error(t('pic.noCapture'));
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'never' }, audio: false });
  try {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = stream;
    await v.play();
    await new Promise((r) => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => r()) : setTimeout(r, 250)));
    const cv = canvasOf(v.videoWidth, v.videoHeight);
    cv.getContext('2d').drawImage(v, 0, 0);
    return cv;
  } finally { for (const tr of stream.getTracks()) tr.stop(); }
}
/** Raw capture from Rust: u32 w | u32 h | RGBA → canvas. */
function rawToCanvas(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const w = dv.getUint32(0, true), hh = dv.getUint32(4, true);
  const cv = canvasOf(w, hh);
  const id = new ImageData(new Uint8ClampedArray(u8.buffer, u8.byteOffset + 8, w * hh * 4), w, hh);
  cv.getContext('2d').putImageData(id, 0, 0);
  return cv;
}
async function insertCanvas(cv, name = 'Screenshot.png') {
  const bytes = new Uint8Array(await (await toBlob(cv, 'image/png')).arrayBuffer());
  const files = await import('../io/files.js');
  return files.addImageBytes(bytes, name);
}

/** Insert › Screenshot: available windows (desktop) / the browser's screen picker (web). */
export async function screenshotDialog() {
  if (P.isDesktop) {
    let wins = [];
    try { wins = await P.invoke('screen_list_windows'); } catch (err) { console.warn(err); }
    if (wins && wins.length) return windowsPicker(wins);
  }
  try { const cv = await grabDisplayFrame(); return clipDialog(cv, { title: t('pic.screenshot') }); } catch (err) { if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') alertBox(String(err.message || err), { kind: 'error' }); return null; }
}
function windowsPicker(wins) {
  const grid = h('div', { class: 'pf-grid', style: 'grid-template-columns:repeat(auto-fill,minmax(170px,1fr))' });
  const body = h('div', { class: 'pf-wrap' }, cssNode(), h('div', { class: 'pf-head', text: t('pic.availableWindows') }), grid);
  const ctx = openDialog({ id: 'pic-shot', title: t('pic.screenshot'), icon: 'picScreenshot', size: 'xl', body, buttons: [
    { label: t('pic.browserPicker'), icon: 'monitor', left: true, action: async () => { try { const cv = await grabDisplayFrame(); clipDialog(cv, { title: t('pic.screenshot') }); } catch (err) { if (err?.name !== 'NotAllowedError') alertBox(String(err.message || err), { kind: 'error' }); } } },
    { label: t('pic.screenClip'), icon: 'picClip', left: true, action: () => { screenClipping(); } },
    { label: t('btn.close'), value: null }] });
  for (const w of wins) {
    const th = h('div', { class: 'pf-th', style: 'height:100px' });
    const cell = h('button', { type: 'button', class: 'pf-cell', title: w.title }, th, h('span', { text: w.title || w.app || '—' }));
    cell.addEventListener('click', async () => {
      try { const cv = rawToCanvas(await P.invoke('screen_capture_window', { id: w.id })); ctx.close(); await insertCanvas(cv, `${(w.title || 'Window').slice(0, 40)}.png`); } catch (err) { alertBox(String(err.message || err), { kind: 'error' }); }
    });
    grid.append(cell);
    P.invoke('screen_capture_window', { id: w.id, maxSide: 340 }).then((raw) => { const cv = rawToCanvas(raw); cv.style.cssText = 'max-width:100%;max-height:100%'; th.append(cv); }).catch(() => { th.append(h('span', { html: icon('window') })); });
  }
  return ctx;
}
/** Screen Clipping: capture the whole screen (this window hidden), then drag the region to keep. */
export async function screenClipping() {
  let cv = null;
  if (P.isDesktop) { try { cv = rawToCanvas(await P.invoke('screen_capture_screen', { hideMain: true })); } catch (err) { console.warn(err); } }
  if (!cv) { try { cv = await grabDisplayFrame(); } catch (err) { if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') alertBox(String(err.message || err), { kind: 'error' }); return null; } }
  return clipDialog(cv, { title: t('pic.screenClip'), clip: true });
}
/** Show a captured frame; drag a rectangle to clip it, Insert puts it on the slide. */
export function clipDialog(src, { title, clip = false } = {}) {
  const k = Math.min(900 / src.width, 470 / src.height, 1);
  const cv = canvasOf(src.width * k, src.height * k);
  cv.id = 'pic-clip-canvas';
  const g = cv.getContext('2d');
  let sel = null, a = null;
  const draw = () => {
    g.drawImage(src, 0, 0, cv.width, cv.height);
    if (sel) {
      g.fillStyle = 'rgba(0,0,0,.45)';
      g.beginPath(); g.rect(0, 0, cv.width, cv.height); g.rect(sel.x, sel.y, sel.w, sel.h); g.fill('evenodd');
      g.strokeStyle = '#3b82f6'; g.lineWidth = 2; g.setLineDash([6, 3]); g.strokeRect(sel.x, sel.y, sel.w, sel.h); g.setLineDash([]);
    }
  };
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return { x: ((ev.clientX - r.left) / r.width) * cv.width, y: ((ev.clientY - r.top) / r.height) * cv.height }; };
  cv.addEventListener('pointerdown', (ev) => { a = pos(ev); sel = null; try { cv.setPointerCapture(ev.pointerId); } catch { /* */ } });
  cv.addEventListener('pointermove', (ev) => { if (!a) return; const p = pos(ev); sel = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) }; draw(); });
  cv.addEventListener('pointerup', () => { a = null; if (sel && (sel.w < 4 || sel.h < 4)) sel = null; draw(); });
  draw();
  const body = h('div', { class: 'pf-wrap' }, cssNode(), h('div', { class: 'dlg-hint', text: t(clip ? 'pic.clipHint' : 'pic.shotHint') }), h('div', { class: 'pf-canvas-wrap', style: 'height:auto;min-height:200px' }, cv));
  return openDialog({ id: 'pic-clip', title, icon: 'picClip', size: 'xl', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.insert'), primary: true, icon: 'picScreenshot', id: 'pic-clip-insert', action: async () => {
    let out = src;
    if (sel) { out = canvasOf(sel.w / k, sel.h / k); out.getContext('2d').drawImage(src, sel.x / k, sel.y / k, sel.w / k, sel.h / k, 0, 0, out.width, out.height); }
    await insertCanvas(out, clip ? 'Screen Clipping.png' : 'Screenshot.png');
  } }] });
}

// ───────────────────────── Photo Album ─────────────────────────
const albumThumb = (bitmap) => {
  const k = Math.min(96 / bitmap.width, 72 / bitmap.height);
  const tc = canvasOf(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
  tc.getContext('2d').drawImage(bitmap, 0, 0, tc.width, tc.height);
  return tc.toDataURL('image/jpeg', 0.8);
};
/** Insert › Photo Album (new document) or, with { edit: true }, Edit Photo Album of the open album. */
export async function photoAlbumDialog({ edit = false } = {}) {
  const meta = edit ? store.doc?.settings?.photoAlbum : null;
  if (edit && !meta) { toast(t('pic.albumNone')); return null; }
  const items = [];
  let cur = -1;
  const st = meta ? { layout: meta.layout, frame: meta.frame, captions: meta.captions, bw: meta.bw, theme: store.doc.theme?.id || meta.theme }
    : { layout: '1', frame: 'rect', captions: false, bw: false, theme: store.doc?.theme?.id || DECK_THEMES[0].id };
  if (meta) {
    for (const it of meta.items) {
      if (it.kind !== 'pic') { items.push({ ...it }); continue; }
      try { const bitmap = await decodeMedia(it.media); items.push({ ...it, bitmap, thumb: albumThumb(bitmap) }); } catch (err) { console.warn('album: missing picture', it.media, err); }
    }
    if (items.length) cur = 0;
  }
  const list = h('div', { class: 'pf-list', id: 'pic-album-list' });
  const pv = canvasOf(360, 250);
  pv.style.cssText = 'width:100%;max-height:250px;object-fit:contain;background:#0002;border-radius:6px';
  const info = h('div', { class: 'dlg-hint', id: 'pic-album-count' });
  const drawPreview = () => {
    const g = pv.getContext('2d');
    g.clearRect(0, 0, pv.width, pv.height);
    const it = items[cur];
    if (!it) return;
    if (it.kind === 'text') { g.fillStyle = '#888'; g.font = '20px sans-serif'; g.textAlign = 'center'; g.fillText(it.text, pv.width / 2, pv.height / 2); return; }
    const quarter = (it.rot / 90) % 2 !== 0;
    const w = quarter ? it.h : it.w, hh = quarter ? it.w : it.h, k = Math.min(pv.width / w, pv.height / hh);
    g.save(); g.translate(pv.width / 2, pv.height / 2); g.rotate((it.rot * Math.PI) / 180);
    g.filter = `brightness(${100 + it.brightness}%) contrast(${100 + it.contrast}%)${st.bw ? ' grayscale(1)' : ''}`;
    g.drawImage(it.bitmap, (-it.w * k) / 2, (-it.h * k) / 2, it.w * k, it.h * k);
    g.restore();
  };
  const drawList = () => {
    list.innerHTML = '';
    items.forEach((it, i) => {
      const row = h('div', { class: `pf-item${i === cur ? ' on' : ''}` }, h('span', { text: String(i + 1) }), it.kind === 'pic' ? h('img', { src: it.thumb, alt: '' }) : h('span', { html: icon('text') }), h('span', { text: it.kind === 'pic' ? it.name : it.text, style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }));
      row.addEventListener('click', () => { cur = i; drawList(); drawPreview(); });
      list.append(row);
    });
    info.textContent = t('pic.albumCount', { n: items.filter((x) => x.kind === 'pic').length });
  };
  const addFiles = async (files) => {
    for (const f of files) {
      const mime = mimeOfName(f.name);
      if (!mime.startsWith('image/')) continue;
      try {
        const bitmap = await createImageBitmap(new Blob([f.bytes], { type: mime }));
        items.push({ kind: 'pic', name: f.name, bytes: f.bytes, mime, bitmap, w: bitmap.width, h: bitmap.height, rot: 0, brightness: 0, contrast: 0, thumb: albumThumb(bitmap) });
      } catch (err) { console.warn('album: cannot read', f.name, err); }
    }
    if (cur < 0 && items.length) cur = 0;
    drawList(); drawPreview();
  };
  const move = (d) => { const j = cur + d; if (cur < 0 || j < 0 || j >= items.length) return; [items[cur], items[j]] = [items[j], items[cur]]; cur = j; drawList(); };
  const adj = (key, d) => { const it = items[cur]; if (!it || it.kind !== 'pic') return; if (key === 'rot') it.rot = (it.rot + d + 360) % 360; else it[key] = clamp(it[key] + d, -100, 100); drawPreview(); };
  const layoutSel = select(ALBUM_LAYOUTS.map((l) => ({ value: l, label: t(`pic.album.${l}`) })), st.layout, (v) => { st.layout = v; });
  const frameSel = select(ALBUM_FRAMES.map((f) => ({ value: f.id, label: t(`pic.frame.${f.id}`) })), st.frame, (v) => { st.frame = v; });
  const themeSel = select(DECK_THEMES.map((th) => ({ value: th.id, label: L(th) })), st.theme, (v) => { st.theme = v; });
  layoutSel.id = 'pic-album-layout';
  const left = h('div', { style: 'display:flex;flex-direction:column;gap:8px;min-width:0' },
    h('div', { class: 'pf-bar' }, ibtn('image', t('pic.albumAddFiles'), async () => addFiles(await P.pickFiles({ filters: P.FILTERS.image, multiple: true }))),
      ibtn('text', t('pic.albumAddText'), () => { items.splice(cur + 1, 0, { kind: 'text', text: t('pic.albumTextBox') }); cur++; drawList(); drawPreview(); })),
    list,
    h('div', { class: 'pf-bar' }, ibtn('upload', t('cmd.moveUp'), () => move(-1)), ibtn('download', t('cmd.moveDown'), () => move(1)),
      ibtn('trash', t('i.remove'), () => { if (cur < 0) return; items.splice(cur, 1); cur = Math.min(cur, items.length - 1); drawList(); drawPreview(); })),
    info);
  const right = h('div', { style: 'display:flex;flex-direction:column;gap:8px;min-width:0' },
    pv,
    h('div', { class: 'pf-bar' }, ibtn('picRotL', '', () => adj('rot', -90), { title: t('cmd.rotateL') }), ibtn('picRotR', '', () => adj('rot', 90), { title: t('cmd.rotateR') }),
      ibtn('picContrastUp', '', () => adj('contrast', 10), { title: t('pic.moreContrast') }), ibtn('picContrastDown', '', () => adj('contrast', -10), { title: t('pic.lessContrast') }),
      ibtn('picBrightUp', '', () => adj('brightness', 10), { title: t('pic.moreBright') }), ibtn('picBrightDown', '', () => adj('brightness', -10), { title: t('pic.lessBright') })),
    form(
      frow(t('pic.albumOptions'), h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, check(t('pic.albumCaptions'), st.captions, (v) => { st.captions = v; }), check(t('pic.albumBw'), st.bw, (v) => { st.bw = v; drawPreview(); }))),
      frow(t('pic.albumLayout'), layoutSel), frow(t('pic.albumFrame'), frameSel), frow(t('i.theme'), themeSel)));
  const body = h('div', { class: 'pf-wrap' }, cssNode(), h('div', { class: 'pf-cols' }, left, right));
  const ctx = openDialog({ id: 'pic-album', title: t(edit ? 'pic.editAlbum' : 'pic.album'), icon: 'picAlbum', size: 'xl', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t(edit ? 'pic.albumUpdate' : 'pic.albumCreate'), primary: true, icon: 'picAlbum', id: 'pic-album-create', action: async () => {
    if (!items.some((x) => x.kind === 'pic')) { toast(t('pic.albumEmpty')); return false; }
    if (edit) {
      // new pictures become media of this document; the rest keep theirs
      for (const it of items) if (it.kind === 'pic' && !it.media) it.media = store.addMedia(it.bytes, it.mime, it.name);
      const plain = items.map(({ bitmap, thumb, bytes, ...rest }) => rest);
      let made = [];
      store.change(t('pic.editAlbum'), (d) => { made = rebuildAlbum(d, plain, { ...st, title: meta.title }, applyDeckTheme); });
      if (made[0]) store.goto(made[0].id);
      toast(t('pic.albumUpdated', { n: made.length }), { kind: 'ok' });
      return true;
    }
    const { doc, media } = buildAlbum(items, { ...st, title: t('pic.album'), author: (await import('../core/settings.js')).settings.get('author') || '' });
    const files = await import('../io/files.js');
    await files.loadIntoTab(doc, { origin: 'built', media });
    toast(t('pic.albumMade', { n: doc.slides.length }), { kind: 'ok' });
    return true;
  } }] });
  list.__add = addFiles;   // tests: the file picker cannot be driven headless
  drawList();
  return ctx;
}
export { compressPlan, remapPoint, buildAlbum, ALBUM_LAYOUTS, ALBUM_FRAMES };
