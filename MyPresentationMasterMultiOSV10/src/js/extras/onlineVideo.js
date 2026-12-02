// Package extras — Insert › Video › Online Video (PowerPoint / Keynote): a YouTube, Vimeo,
// Dailymotion or any embeddable address, or <iframe> embed code. The element shows its poster
// frame (the provider's thumbnail, fetched in the page or — when CORS blocks it — through the
// desktop's Rust fetch `dnd_fetch`; else a drawn placeholder) in the editor, thumbnails, export and
// print, and plays the embedded player in the slide show (extras/onlineVideoRender.js).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { makeElement } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, section, row, check, select, ibtn } from '../editor/controls.js';
import * as ops from '../editor/ops.js';
import * as P from '../io/platform.js';
import { parseVideoInput, thumbnailUrls, oembedUrl, formatTime, parseTime, normalizeOnlineVideo } from './extrasModel.js';

const stop = (e) => e.stopPropagation();
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const PROVIDERS = { youtube: 'YouTube', vimeo: 'Vimeo', dailymotion: 'Dailymotion', other: 'Web' };

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  return '';
}

/** Bytes of a URL: page fetch (CORS), else the desktop's Rust fetch. */
export async function fetchBytes(url) {
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) { const bytes = new Uint8Array(await r.arrayBuffer()); return { bytes, mime: sniff(bytes) || (r.headers.get('content-type') || '').split(';')[0] }; }
    if (r.status === 404) return null;
  } catch { /* CORS or offline */ }
  if (P.isDesktop) {
    try { const r = await P.invoke('dnd_fetch', { url }); const bytes = new Uint8Array(r); return bytes.length ? { bytes, mime: sniff(bytes) } : null; } catch { return null; }
  }
  return null;
}
async function fetchJson(url) {
  const r = await fetchBytes(url);
  if (!r) return null;
  try { return JSON.parse(new TextDecoder().decode(r.bytes)); } catch { return null; }
}

/** A drawn poster (no thumbnail available): provider colour, play button and the title. */
export async function placeholderPoster(info, w = 640, hgt = 360) {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const g = c.getContext('2d');
  const col = { youtube: ['#1f1f1f', '#3a0d0d'], vimeo: ['#0b2530', '#1ab7ea'], dailymotion: ['#0b1a33', '#0066dc'] }[info.provider] || ['#111827', '#374151'];
  const grad = g.createLinearGradient(0, 0, w, hgt);
  grad.addColorStop(0, col[0]); grad.addColorStop(1, col[1]);
  g.fillStyle = grad; g.fillRect(0, 0, w, hgt);
  g.fillStyle = '#e11d48cc';
  g.beginPath(); g.roundRect?.(w / 2 - 50, hgt / 2 - 35, 100, 70, 16); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(w / 2 - 14, hgt / 2 - 20); g.lineTo(w / 2 + 22, hgt / 2); g.lineTo(w / 2 - 14, hgt / 2 + 20); g.closePath(); g.fill();
  g.font = '600 22px Segoe UI, sans-serif'; g.textAlign = 'center';
  g.fillText(PROVIDERS[info.provider] || '', w / 2, hgt / 2 + 72);
  if (info.title) { g.font = '16px Segoe UI, sans-serif'; g.fillText(info.title.slice(0, 60), w / 2, hgt / 2 + 100); }
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' };
}

/** Title + poster bytes for a parsed video ({ title, poster: { bytes, mime }, fetched }). */
export async function fetchVideoMeta(info) {
  let title = '', poster = null;
  const oe = oembedUrl(info);
  const meta = oe && navigator.onLine !== false ? await fetchJson(oe) : null;
  if (meta) title = String(meta.title || '');
  const urls = [...(meta?.thumbnail_url ? [String(meta.thumbnail_url)] : []), ...thumbnailUrls(info)];
  for (const u of navigator.onLine === false ? [] : urls) {
    const r = await fetchBytes(u);
    if (r && r.bytes.length > 1200 && /^image\//.test(r.mime)) { poster = r; break; }
  }
  const fetched = !!poster;
  if (!poster) poster = await placeholderPoster({ ...info, title });
  return { title, poster, fetched };
}

/** Insert an online video element from an address / embed code (returns it, or null). */
export async function insertOnlineVideo(input, opts = {}) {
  const info = parseVideoInput(input);
  if (!info) { toast(t('xov.badAddress'), { kind: 'warn' }); return null; }
  const meta = opts.meta || await fetchVideoMeta(info);
  const poster = store.addMedia(meta.poster.bytes, meta.poster.mime, `${info.provider}-${info.videoId || 'video'}.${meta.poster.mime === 'image/png' ? 'png' : 'jpg'}`);
  const S = store.doc.size;
  const w = Math.min(S.w * 0.6, 800), hh = w * 9 / 16;
  const el = makeElement('onlineVideo', {
    ...info, name: meta.title || `${PROVIDERS[info.provider]} ${info.videoId || ''}`.trim(), title: meta.title || '', poster,
    x: (S.w - w) / 2, y: (S.h - hh) / 2, w, h: hh,
    start: opts.start ?? info.start, end: opts.end ?? info.end, startMode: opts.startMode || 'click', loop: !!opts.loop, muted: !!opts.muted,
  });
  ops.insertElement(normalizeOnlineVideo(el), { label: t('cmd.onlineVideo') });
  return el;
}

/** Insert › Video › Online Video… */
export function onlineVideoDialog() {
  const st = { start: '', end: '', startMode: 'click', loop: false, muted: false, info: null };
  const ta = h('textarea', { class: 'dlg-text', 'data-testid': 'xov-input', placeholder: t('xov.placeholder'), style: 'min-height:74px', onkeydown: stop });
  const det = h('div', { class: 'xov-detect', 'data-testid': 'xov-detect', style: 'display:flex;gap:10px;align-items:center;min-height:68px' });
  const startIn = h('input', { type: 'text', 'data-testid': 'xov-start', placeholder: '0:00', style: 'width:90px', onkeydown: stop, oninput: (e) => { st.start = e.target.value; } });
  const endIn = h('input', { type: 'text', 'data-testid': 'xov-end', placeholder: t('xov.toEnd'), style: 'width:90px', onkeydown: stop, oninput: (e) => { st.end = e.target.value; } });
  const detect = () => {
    st.info = parseVideoInput(ta.value);
    det.replaceChildren();
    if (!ta.value.trim()) return;
    if (!st.info) { det.append(h('span', { class: 'dlg-hint', text: t('xov.badAddress') })); return; }
    const th = thumbnailUrls(st.info)[1] || thumbnailUrls(st.info)[0];
    if (th) det.append(h('img', { src: th, alt: '', style: 'width:112px;height:63px;object-fit:cover;border-radius:4px;background:#000' }));
    det.append(h('div', {}, h('div', { style: 'font-weight:600', text: `${PROVIDERS[st.info.provider]}${st.info.videoId ? ` · ${st.info.videoId}` : ''}` }), h('div', { class: 'dlg-hint', style: 'word-break:break-all', text: st.info.embed })));
    if (st.info.start && !startIn.value) { startIn.value = formatTime(st.info.start); st.start = startIn.value; }
    if (st.info.end && !endIn.value) { endIn.value = formatTime(st.info.end); st.end = endIn.value; }
  };
  ta.addEventListener('input', detect);
  const body = form(
    h('div', { class: 'dlg-hint', text: t('xov.intro'), style: 'margin-bottom:6px' }),
    h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('xov.address') }), h('div', { class: 'dlg-ctl' }, ta)),
    frow('', det),
    frow(t('xov.start'), startIn, h('span', { class: 'dlg-hint', text: t('xov.end') }), endIn),
    frow(t('xov.play'), select([{ value: 'click', label: t('xov.onClick') }, { value: 'auto', label: t('xov.auto') }], 'click', (v) => { st.startMode = v; })),
    frow('', check(t('xov.loop'), false, (v) => { st.loop = v; }), check(t('xov.mute'), false, (v) => { st.muted = v; })),
    h('div', { class: 'dlg-hint', text: t('xov.note') }),
  );
  return openDialog({ id: 'onlinevideo', title: t('xov.title'), icon: 'onlineVideo', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlineVideo', id: 'xov-insert', action: async (ctx, btn) => {
      detect();
      if (!st.info) { toast(t('xov.badAddress'), { kind: 'warn' }); return false; }
      btn.disabled = true;
      try {
        const start = parseTime(st.start), end = parseTime(st.end);
        return await insertOnlineVideo(ta.value, { start: start ?? undefined, end: end ?? undefined, startMode: st.startMode, loop: st.loop, muted: st.muted });
      } finally { btn.disabled = false; }
    } },
  ] });
}

/** Re-fetch the poster frame (thumbnail) of an online video. */
export async function refreshPoster(id) {
  const e = store.slide.elements.find((x) => x.id === id);
  if (!e) return;
  const meta = await fetchVideoMeta(e);
  const poster = store.addMedia(meta.poster.bytes, meta.poster.mime, `${e.provider}-${e.videoId || 'video'}.jpg`);
  ops.updateEl(id, t('xov.refresh'), (x) => { x.poster = poster; if (meta.title && !x.title) x.title = meta.title; });
  toast(meta.fetched ? t('xov.posterOk') : t('xov.posterOffline'), { kind: meta.fetched ? 'ok' : 'warn' });
}

/** Format pane: Online Video options. */
export function onlineVideoSection(e) {
  const upd = (label, fn) => ops.updateEl(e.id, label, fn);
  const addr = h('input', { type: 'text', value: e.url, 'data-testid': 'xov-insp-url', onkeydown: stop, onchange: (ev) => {
    const info = parseVideoInput(ev.target.value);
    if (!info) { toast(t('xov.badAddress'), { kind: 'warn' }); ev.target.value = e.url; return; }
    upd(t('xov.address'), (x) => { Object.assign(x, { url: info.url, embed: info.embed, provider: info.provider, videoId: info.videoId, embedHtml: info.embedHtml }); });
    refreshPoster(e.id);
  } });
  const time = (k) => h('input', { type: 'text', value: formatTime(e[k]), placeholder: k === 'end' ? t('xov.toEnd') : '0:00', 'data-testid': `xov-insp-${k}`, style: 'width:80px', onkeydown: stop, onchange: (ev) => upd(t(`xov.${k}`), (x) => { const v = parseTime(ev.target.value); x[k] = k === 'end' ? v : v || 0; normalizeOnlineVideo(x); }) });
  return section(t('xov.section'), 'onlineVideo',
    row(t('xov.address'), addr),
    row(t('xov.start'), time('start')), row(t('xov.end'), time('end')),
    row(t('xov.play'), select([{ value: 'click', label: t('xov.onClick') }, { value: 'auto', label: t('xov.auto') }], e.startMode, (v) => upd(t('xov.play'), (x) => { x.startMode = v; }))),
    row('', check(t('xov.loop'), !!e.loop, (v) => upd(t('xov.loop'), (x) => { x.loop = v; })), check(t('xov.mute'), !!e.muted, (v) => upd(t('xov.mute'), (x) => { x.muted = v; }))),
    h('div', { class: 'ibtn-row', style: 'flex-wrap:wrap;gap:4px' },
      ibtn('refresh', t('xov.refresh'), () => refreshPoster(e.id)),
      ibtn('linkWeb', t('xov.openBrowser'), () => P.openExternal(e.url))));
}
