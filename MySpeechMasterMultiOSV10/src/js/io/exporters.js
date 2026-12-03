// Exports: PDF (print engine), PNG / JPEG images, a self-contained HTML player, a WebM movie
// and the outline as text.
import { slideNotesHtml } from '../textmore/notesRender.js';   // package textmore: formatted notes in the HTML export
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml, bytesToBase64 } from '../core/util.js';
import { plainText, titleElement } from '../core/model.js';
import * as P from './platform.js';
import { slideToPng } from './rasterize.js';
import { openDialog, progressBox, toast, alertBox } from '../editor/dialogs.js';
import { h, row, select, numField, check } from '../editor/controls.js';
import { openPrint } from './printing.js';
import { zipStore } from './zip.js';

const getMedia = (id) => store.media.get(id);
const safe = (s) => String(s || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_');

export function exportPdf() { return openPrint({ pdf: true }); }

/** Range / options dialog. Resolves to { slides, scale, quality, ... } or null. */
function optionsDialog(title, ic, { scale = false, quality = false, seconds = false } = {}) {
  const state = { range: 'all', from: 1, to: store.doc.slides.length, hidden: false, scale: 1.5, quality: 90, seconds: 4, fps: 30 };
  const form = h('div', { class: 'dlg-form' });
  form.append(
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('dlg.range') }), h('div', { class: 'dlg-ctl' }, select([{ value: 'all', label: t('dlg.rangeAll') }, { value: 'current', label: t('dlg.rangeCurrent') }, { value: 'custom', label: t('dlg.rangeCustom') }], 'all', (v) => { state.range = v; }))),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: `${t('dlg.rangeCustom')}` }), h('div', { class: 'dlg-ctl' }, numField(1, { min: 1, max: store.doc.slides.length, onChange: (v) => { state.from = v; } }), '–', numField(store.doc.slides.length, { min: 1, max: store.doc.slides.length, onChange: (v) => { state.to = v; } }))),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: '' }), h('div', { class: 'dlg-ctl' }, check(t('dlg.includeHidden'), false, (v) => { state.hidden = v; }))),
  );
  if (scale) form.append(h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('dlg.scaleFactor') }), h('div', { class: 'dlg-ctl' }, select([0.5, 1, 1.5, 2, 3].map((v) => ({ value: String(v), label: `${v}× (${Math.round(store.doc.size.w * v)}×${Math.round(store.doc.size.h * v)})` })), '1.5', (v) => { state.scale = Number(v); }))));
  if (quality) form.append(h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('dlg.quality') }), h('div', { class: 'dlg-ctl' }, numField(90, { min: 10, max: 100, unit: '%', onChange: (v) => { state.quality = v; } }))));
  if (seconds) form.append(
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('dlg.secondsPerSlide') }), h('div', { class: 'dlg-ctl' }, numField(4, { min: 1, max: 60, unit: 's', onChange: (v) => { state.seconds = v; } }))),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('dlg.fps') }), h('div', { class: 'dlg-ctl' }, select(['24', '30', '60'].map((v) => ({ value: v, label: v })), '30', (v) => { state.fps = Number(v); }))),
  );
  return openDialog({ id: 'export-opts', title, icon: ic, size: 'm', body: form, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => state }] }).result.then((r) => {
    if (!r) return null;
    const d = store.doc;
    let slides = d.slides;
    if (r.range === 'current') slides = [store.slide];
    else if (r.range === 'custom') slides = d.slides.slice(Math.min(r.from, r.to) - 1, Math.max(r.from, r.to));
    if (!r.hidden && r.range !== 'current') slides = slides.filter((s) => !s.hidden);
    return { ...r, slides };
  });
}

export async function exportImages(fmt = 'png') {
  const o = await optionsDialog(t(fmt === 'png' ? 'cmd.exportPng' : 'cmd.exportJpg'), 'png', { scale: true, quality: fmt === 'jpeg' });
  if (!o || !o.slides.length) return;
  const d = store.doc;
  const ext = fmt === 'png' ? 'png' : 'jpg';
  let dir = null;
  if (P.isDesktop) { dir = await P.pickFolder(); if (!dir) return; }
  const pg = progressBox(t('dlg.exporting'));
  const out = [];
  try {
    for (let i = 0; i < o.slides.length; i++) {
      if (pg.signal.aborted) return;
      pg.set(i / o.slides.length, t('dlg.rendering', { n: i + 1, total: o.slides.length }));
      const bytes = await slideToPng(o.slides[i], d, getMedia, Math.round(d.size.w * o.scale), fmt === 'png' ? 'image/png' : 'image/jpeg', (o.quality || 90) / 100);
      const name = `${safe(d.title)}-${String(d.slides.indexOf(o.slides[i]) + 1).padStart(2, '0')}.${ext}`;
      if (dir) await P.writeFile(P.joinPath(dir, name), bytes);
      else out.push({ name, data: bytes });
    }
    if (!dir) {
      if (out.length === 1) await P.writeFile({ download: out[0].name }, out[0].data, `image/${fmt}`);
      else await P.writeFile({ download: `${safe(d.title)}-${ext}.zip` }, zipStore(out), 'application/zip');
    }
    pg.set(1, '');
    toast(t('dlg.exported', { path: dir || `${o.slides.length}` }), { kind: 'ok' });
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); } finally { pg.close(); }
}

export async function exportHtml() {
  const o = await optionsDialog(t('cmd.exportHtml'), 'html', { scale: true });
  if (!o || !o.slides.length) return;
  const d = store.doc;
  const target = await P.pickSavePath(`${safe(d.title)}.html`, P.FILTERS.html);
  if (!target) return;
  const pg = progressBox(t('dlg.exporting'));
  try {
    const slides = [];
    for (let i = 0; i < o.slides.length; i++) {
      if (pg.signal.aborted) return;
      pg.set(i / o.slides.length, t('dlg.rendering', { n: i + 1, total: o.slides.length }));
      const png = await slideToPng(o.slides[i], d, getMedia, Math.round(d.size.w * o.scale), 'image/jpeg', 0.9);
      slides.push({ img: `data:image/jpeg;base64,${bytesToBase64(png)}`, notes: o.slides[i].notes || '', nh: slideNotesHtml(o.slides[i], { theme: d.theme }), fx: o.slides[i].transition?.effect || 'none', after: o.slides[i].transition?.advance?.after ?? null });
    }
    const html = playerHtml(d.title || t('untitled'), d.size, slides);
    await P.writeFile(target, new TextEncoder().encode(html), 'text/html');
    toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); } finally { pg.close(); }
}

export function playerHtml(title, size, slides) {   // exported: package exportdoc (File › Export… › HTML › Presentation player)
  const data = JSON.stringify(slides).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>html,body{margin:0;height:100%;background:#111;color:#eee;font-family:Segoe UI,Malgun Gothic,sans-serif;overflow:hidden}
#stage{position:absolute;inset:0 0 46px 0;display:flex;align-items:center;justify-content:center}#frame{position:relative;aspect-ratio:${size.w}/${size.h};max-width:100%;max-height:100%;width:100%;}
#frame img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transition:opacity .6s, transform .6s}
#bar{position:absolute;left:0;right:0;bottom:0;height:46px;display:flex;gap:8px;align-items:center;justify-content:center;background:#000a}
button{background:#333;color:#fff;border:1px solid #555;border-radius:6px;height:30px;min-width:40px;cursor:pointer}#notes{position:absolute;right:10px;bottom:52px;max-width:40%;max-height:40%;overflow:auto;background:#000c;padding:10px;border-radius:8px;white-space:pre-wrap;display:none}</style></head>
<body><div id="stage"><div id="frame"></div></div><div id="notes"></div><div id="bar"><button id="p">◀</button><span id="n"></span><button id="x">▶</button><button id="f">⛶</button><button id="o">✎</button></div>
<script>const S=${data};let i=0,timer=null;const fr=document.getElementById('frame');
function show(k,dir){if(k<0||k>=S.length)return;const im=new Image();im.src=S[k].img;im.style.opacity=0;const fx=S[k].fx;if(fx==='push'||fx==='cover')im.style.transform='translateX('+(dir<0?'-':'')+'100%)';if(fx==='zoom')im.style.transform='scale(.5)';fr.appendChild(im);requestAnimationFrame(()=>requestAnimationFrame(()=>{im.style.opacity=1;im.style.transform='none';}));
setTimeout(()=>{while(fr.children.length>1)fr.firstChild.remove();},fx==='none'?0:650);if(fx==='none'){im.style.transition='none';}
i=k;document.getElementById('n').textContent=(i+1)+' / '+S.length;document.getElementById('notes').innerHTML=S[i].nh||'';clearTimeout(timer);if(S[i].after!=null)timer=setTimeout(()=>show(i+1,1),S[i].after*1000);}
document.getElementById('p').onclick=()=>show(i-1,-1);document.getElementById('x').onclick=()=>show(i+1,1);fr.onclick=()=>show(i+1,1);
document.getElementById('f').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
document.getElementById('o').onclick=()=>{const n=document.getElementById('notes');n.style.display=n.style.display==='block'?'none':'block';};
addEventListener('keydown',e=>{if(['ArrowRight','PageDown',' ','Enter'].includes(e.key))show(i+1,1);if(['ArrowLeft','PageUp','Backspace'].includes(e.key))show(i-1,-1);if(e.key==='Home')show(0,-1);if(e.key==='End')show(S.length-1,1);if(e.key==='f')document.getElementById('f').click();});show(0,1);</script></body></html>`;
}

/** Movie: MP4 (H.264) or WebM with transitions, builds, media sound and narrations — media/exportMedia.js. */
export async function exportMovie() { return (await import('../media/exportMedia.js')).exportVideo(); }

export async function exportOutline() {
  const d = store.doc;
  const lines = [];
  d.slides.forEach((s, i) => {
    const title = titleElement(s);
    lines.push(`# ${i + 1}. ${title ? plainText(title.text) : ''}`);
    for (const e of s.elements) {
      if (!e.text || e === title) continue;
      for (const p of e.text.paragraphs) { const txt = p.runs.map((r) => r.text).join(''); if (txt.trim()) lines.push(`${'  '.repeat(p.level || 0)}- ${txt}`); }
    }
    if (s.notes) lines.push('', `> ${s.notes.replace(/\n/g, '\n> ')}`);
    lines.push('');
  });
  const target = await P.pickSavePath(`${safe(d.title)}.md`, P.FILTERS.text);
  if (!target) return;
  await P.writeFile(target, new TextEncoder().encode(lines.join('\n')), 'text/markdown');
  toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
}
