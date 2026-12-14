// package designfile — Video Format UI: Corrections, Color, Video Styles (dialog with galleries),
// Compress Media, Optimize Media Compatibility, Save Media As.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { walkElements, findElement, resolveColor } from '../core/model.js';
import { openDialog, toast, alertBox, progressBox } from '../editor/dialogs.js';
import { h, range, ibtn, select } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { VIDEO_STYLES, RECOLORS, BC_PRESETS, SAT_PRESETS, applyVideoStyle, reencode, fmtBytes, pickRecorderMime, videoFxCss } from './videoFormat.js';

export const selVideo = () => { const e = store.selected()[0]; return e && e.type === 'media' && e.kind !== 'audio' ? e : null; };
export const selMedia = () => { const e = store.selected()[0]; return e && e.type === 'media' && e.media ? e : null; };
function changeSel(label, fn, mergeKey) {
  const id = store.selection[0];
  store.change(label, (d) => { for (const s of d.slides) { const f = findElement(s, id); if (f) { fn(f.el); return; } } }, mergeKey ? { mergeKey } : undefined);
}
export function setVideoFx(patch, label = t('df.vf.corrections')) {
  changeSel(label, (e) => { e.videoFx = { brightness: 0, contrast: 0, saturation: 100, recolor: null, style: null, ...(e.videoFx || {}), ...patch }; }, `vfx-${store.selection[0]}`);
}
export function setVideoStyle(id) { changeSel(t('df.vf.styles'), (e) => applyVideoStyle(e, id)); }

function swatchFx(fx, theme) {
  const { filter, defs } = videoFxCss({ videoFx: fx }, theme, `sw${Math.random().toString(36).slice(2, 7)}`);
  return `${defs}<div class="df-vf-sw" style="filter:${filter || 'none'}"><svg viewBox="0 0 48 32" width="48" height="32"><rect width="48" height="32" fill="#7dd3fc"/><rect y="20" width="48" height="12" fill="#22c55e"/><circle cx="36" cy="9" r="5" fill="#facc15"/><path d="M4 22l10-10 9 10z" fill="#64748b"/></svg></div>`;
}
function styleThumb(s, theme) {
  const p = s.p;
  const r = p.mask === 'ellipse' ? 'border-radius:50%;' : p.radius ? `border-radius:${Math.round(p.radius / 3)}px;` : '';
  const b = p.line?.width ? `border:${Math.max(1, Math.round(p.line.width / 3))}px ${p.line.dash === 'dash' ? 'dashed' : 'solid'} ${resolveColor(p.line.color, theme)};` : '';
  const sh = p.shadow ? 'box-shadow:0 3px 6px #0006;' : p.glow ? `box-shadow:0 0 6px 2px ${resolveColor(p.glow.color, theme)};` : '';
  const tr = p.rot3d ? `transform:perspective(80px) rotateY(${p.rot3d.x || 0}deg) rotateX(${p.rot3d.y || 0}deg) rotate(${p.rot3d.z || 0}deg);` : '';
  const clip = p.mask && p.mask !== 'ellipse' ? (p.mask === 'hexagon' ? 'clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);' : 'clip-path:polygon(0 0,85% 0,100% 15%,100% 100%,15% 100%,0 85%);') : '';
  return `<div class="df-vs-th" style="width:52px;height:34px;background:linear-gradient(#7dd3fc 60%,#22c55e 60%);box-sizing:border-box;${r}${b}${sh}${tr}${clip}${p.softEdge ? 'filter:blur(.6px);' : ''}"></div>`;
}

/** Format Video: Corrections, Color, Video Styles (one dialog, live on the slide). */
export function formatVideoDialog() {
  const e = selVideo();
  if (!e) { toast(t('df.vf.selectVideo')); return null; }
  const theme = store.doc.theme;
  const fx = { brightness: 0, contrast: 0, saturation: 100, recolor: null, ...(e.videoFx || {}) };
  const bRange = range(fx.brightness, { min: -100, max: 100, onChange: (v) => { fx.brightness = v; setVideoFx({ brightness: v }); } });
  const cRange = range(fx.contrast, { min: -100, max: 100, onChange: (v) => { fx.contrast = v; setVideoFx({ contrast: v }); } });
  const sRange = range(fx.saturation, { min: 0, max: 400, onChange: (v) => { fx.saturation = v; setVideoFx({ saturation: v }, t('df.vf.color')); } });
  bRange.classList.add('df-vf-b'); cRange.classList.add('df-vf-c'); sRange.classList.add('df-vf-s');
  const setRange = (r, v) => { const i = r.querySelector('input[type=range]') || r; i.value = v; const n = r.querySelector('input[type=number], .range-val'); if (n) { if ('value' in n) n.value = v; else n.textContent = v; } };
  const bc = h('div', { class: 'df-vf-grid df-vf-bc' });
  for (const c of BC_PRESETS) for (const b of BC_PRESETS) {
    const cell = h('button', { type: 'button', class: 'df-vf-cell', title: `${t('df.vf.brightness')} ${b}% · ${t('df.vf.contrast')} ${c}%`, 'data-b': b, 'data-c': c });
    cell.innerHTML = swatchFx({ brightness: b, contrast: c }, theme);
    cell.addEventListener('click', () => { fx.brightness = b; fx.contrast = c; setRange(bRange, b); setRange(cRange, c); setVideoFx({ brightness: b, contrast: c }); });
    bc.appendChild(cell);
  }
  const rc = h('div', { class: 'df-vf-grid df-vf-recolor' });
  RECOLORS.forEach((r, i) => {
    const cell = h('button', { type: 'button', class: 'df-vf-cell', 'data-i': i, title: r ? (r.kind === 'duotone' ? `${t('df.vf.duotone')} ${r.color.replace('theme:', '')}` : t(`df.vf.rc.${r.kind}`)) : t('df.vf.noRecolor') });
    cell.innerHTML = swatchFx({ recolor: r }, theme);
    cell.addEventListener('click', () => setVideoFx({ recolor: r }, t('df.vf.color')));
    rc.appendChild(cell);
  });
  const sat = h('div', { class: 'df-vf-grid df-vf-sat' });
  for (const v of SAT_PRESETS) {
    const cell = h('button', { type: 'button', class: 'df-vf-cell', title: `${t('df.vf.saturation')} ${v}%` });
    cell.innerHTML = swatchFx({ saturation: v }, theme);
    cell.addEventListener('click', () => { fx.saturation = v; setRange(sRange, v); setVideoFx({ saturation: v }, t('df.vf.color')); });
    sat.appendChild(cell);
  }
  const styles = h('div', { class: 'df-vf-grid df-vs-grid' });
  for (const s of VIDEO_STYLES) {
    const cell = h('button', { type: 'button', class: `df-vf-cell df-vs-cell${e.videoFx?.style === s.id ? ' active' : ''}`, 'data-style': s.id, title: L(s) });
    cell.innerHTML = styleThumb(s, theme);
    cell.addEventListener('click', () => { setVideoStyle(s.id); styles.querySelectorAll('.df-vs-cell').forEach((x) => x.classList.toggle('active', x === cell)); });
    styles.appendChild(cell);
  }
  const sec = (title, ic, ...c) => h('div', { class: 'df-vf-sec' }, h('div', { class: 'dlg-section-title' }, h('span', { html: icon(ic) }), h('span', { text: title })), ...c);
  const row = (label, ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ctl));
  const body = h('div', { class: 'df-vf' },
    sec(t('df.vf.corrections'), 'dfVideoCorrections', bc, row(t('df.vf.brightness'), bRange), row(t('df.vf.contrast'), cRange)),
    sec(t('df.vf.color'), 'dfVideoColor', h('div', { class: 'dlg-label', text: t('df.vf.recolor') }), rc, h('div', { class: 'dlg-label', text: t('df.vf.saturation') }), sat, row(t('df.vf.saturation'), sRange)),
    sec(t('df.vf.styles'), 'dfVideoStyles', styles),
  );
  return openDialog({ id: 'df-videoformat', title: t('cmd.dfFormatVideo'), icon: 'dfVideoStyles', size: 'l', body, buttons: [
    { label: t('df.vf.reset'), left: true, icon: 'refresh', action: () => { changeSel(t('df.vf.reset'), (x) => { x.videoFx = { brightness: 0, contrast: 0, saturation: 100, recolor: null, style: null }; }); setRange(bRange, 0); setRange(cRange, 0); setRange(sRange, 100); return false; } },
    { label: t('btn.close'), primary: true, value: true }] }).result;
}

// ── Compress Media / Optimize Media Compatibility / Save Media As ──
/** Media elements of the deck: [{ id (media id), kind, name, size, mime }]. */
export function deckMedia() {
  const out = new Map();
  for (const s of store.doc.slides) walkElements(s.elements, (e) => { if (e.type === 'media' && e.media && store.media.get(e.media)) { const m = store.media.get(e.media); out.set(e.media, { id: e.media, kind: e.kind === 'audio' ? 'audio' : 'video', name: m.name || e.name || e.media, size: m.data.length, mime: m.mime }); } });
  return [...out.values()];
}
async function runConvert(list, { quality, mp4, label }) {
  const pg = progressBox(label);
  const report = [];
  try {
    for (let i = 0; i < list.length; i++) {
      if (pg.signal.aborted) break;
      const m = list[i];
      const src = store.media.get(m.id);
      pg.set(i / list.length, `${m.name} (${i + 1}/${list.length})`);
      try {
        const r = await reencode(src.data, src.mime, { kind: m.kind, quality, mp4, signal: pg.signal, onProgress: (k) => pg.set((i + k) / list.length, `${m.name} — ${Math.round(k * 100)}%`) });
        const keep = mp4 ? true : r.data.length < src.data.length;   // compress: only when it got smaller
        report.push({ name: m.name, before: src.data.length, after: keep ? r.data.length : src.data.length, mime: keep ? r.mime : src.mime, kept: !keep });
        if (keep) replaceMediaBytes(m.id, r.data, r.mime);
      } catch (e) { if (!pg.signal.aborted) report.push({ name: m.name, error: String(e.message || e) }); }
    }
  } finally { pg.close(); }
  return report;
}
/** Replaces a media file's bytes (same id: every element using it follows), undoable as a doc change. */
export function replaceMediaBytes(id, data, mime) {
  const old = store.media.get(id);
  if (old?.url) try { URL.revokeObjectURL(old.url); } catch { /* */ }
  const name = (old?.name || id).replace(/\.[^.]+$/, '') + (mime.includes('mp4') ? '.mp4' : mime.includes('webm') ? '.webm' : '');
  store.media.set(id, { mime, name, data, url: URL.createObjectURL(new Blob([data], { type: mime })) });
  store.change(t('cmd.dfCompressMedia'), (d) => { d.media[id] = { mime, name }; });
  store.emit('slide');
}
function reportBox(title, report) {
  const total = (k) => report.reduce((a, r) => a + (r[k] || 0), 0);
  const rows = report.map((r) => `<tr><td>${escapeHtml(r.name)}</td>${r.error ? `<td colspan="2" class="bad">${escapeHtml(r.error)}</td>` : `<td>${fmtBytes(r.before)}</td><td>${fmtBytes(r.after)}${r.kept ? ` (${escapeHtml(t('df.vf.kept'))})` : ''}</td>`}</tr>`).join('');
  const body = h('div', { class: 'df-vf-report', html: `<table class="df-table"><thead><tr><th>${escapeHtml(t('df.vf.file'))}</th><th>${escapeHtml(t('df.vf.before'))}</th><th>${escapeHtml(t('df.vf.after'))}</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><th>${escapeHtml(t('df.vf.total'))}</th><th>${fmtBytes(total('before'))}</th><th>${fmtBytes(total('after'))}</th></tr></tfoot></table>` });
  return openDialog({ id: 'df-vf-report', title, icon: 'dfCompress', size: 'm', body, buttons: [{ label: t('btn.ok'), primary: true, value: true }] }).result;
}
export async function compressMediaDialog() {
  const list = deckMedia();
  if (!list.length) { toast(t('df.vf.noMedia')); return null; }
  const st = { quality: 'hd' };
  const opts = ['fullhd', 'hd', 'standard'].map((q) => {
    const b = h('button', { type: 'button', class: `df-cq${q === st.quality ? ' active' : ''}`, 'data-q': q });
    b.innerHTML = `${icon(q === 'fullhd' ? 'dfQualityHigh' : q === 'hd' ? 'dfQualityMid' : 'dfQualityLow')}<b>${escapeHtml(t(`df.vf.q.${q}`))}</b><span>${escapeHtml(t(`df.vf.qd.${q}`))}</span>`;
    b.addEventListener('click', () => { st.quality = q; body.querySelectorAll('.df-cq').forEach((x) => x.classList.toggle('active', x === b)); });
    return b;
  });
  const total = list.reduce((a, m) => a + m.size, 0);
  const body = h('div', { class: 'df-compress' }, ...opts, h('div', { class: 'dlg-hint', text: t('df.vf.mediaInfo', { n: list.length, size: fmtBytes(total) }) }));
  const ok = await openDialog({ id: 'df-compress', title: t('cmd.dfCompressMedia'), icon: 'dfCompress', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('df.vf.compress'), primary: true, icon: 'dfCompress', value: true }] }).result;
  if (!ok) return null;
  const report = await runConvert(list, { quality: st.quality, mp4: false, label: t('cmd.dfCompressMedia') });
  await reportBox(t('df.vf.compressDone'), report);
  return report;
}
export async function optimizeCompatibility() {
  const list = deckMedia();
  if (!list.length) { toast(t('df.vf.noMedia')); return null; }
  if (!pickRecorderMime('video', true)?.includes('mp4')) { alertBox(t('df.vf.noMp4'), { kind: 'warn' }); return null; }
  const todo = list.filter((m) => !/mp4|mpeg|m4a|aac/i.test(m.mime));
  if (!todo.length) { toast(t('df.vf.allCompatible'), { kind: 'ok' }); return []; }
  const report = await runConvert(todo, { quality: 'fullhd', mp4: true, label: t('cmd.dfOptimizeMedia') });
  await reportBox(t('df.vf.optimizeDone'), report);
  return report;
}
export async function saveMediaAs() {
  const e = selMedia();
  if (!e) { toast(t('df.vf.selectMedia')); return false; }
  const m = store.media.get(e.media);
  if (!m) return false;
  const ext = (m.name || '').match(/\.([a-z0-9]+)$/i)?.[1] || (m.mime.split('/')[1] || 'bin').replace('mpeg', 'mp3').replace('quicktime', 'mov');
  const base = (m.name || e.name || 'media').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_');
  const target = await P.pickSavePath(`${base}.${ext}`, [{ name: e.kind === 'audio' ? 'Audio' : 'Video', extensions: [ext] }]);
  if (!target) return false;
  await P.writeFile(target, m.data, m.mime);
  toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
  return true;
}
void select; void ibtn;
