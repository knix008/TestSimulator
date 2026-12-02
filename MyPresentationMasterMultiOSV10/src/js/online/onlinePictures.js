// Package online — Insert › Online Pictures / Stock Images / Stock Videos / Online 3D Models.
// One dialog with tabs (Images, Illustrations, Icons, Stickers, Videos, 3D Models): key-less search
// of Openverse and Wikimedia Commons, filters (type, licence, orientation, colour, size, Creative
// Commons only), a lazily loaded thumbnail grid, a preview with title / author / licence / source,
// multi-select, and insertion with the attribution as alt text and an optional caption. Offline →
// a clear message and the built-in image library instead.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { makeElement } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, ibtn, check, select } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { searchOnline, downloadItem, fetchBytes, colorSummary, isOffline } from './onlineSearch.js';
import { attributionText, sourceRecord, mediaName, colorMatches, SEARCH_COLORS } from './onlineModel.js';

const stop = (e) => e.stopPropagation();
export const TABS = [
  { id: 'images', icon: 'onlPictures', media: 'image', type: 'all' },
  { id: 'illustrations', icon: 'onlStock', media: 'image', type: 'illustration' },
  { id: 'icons', icon: 'icons', media: 'image', type: 'icon' },
  { id: 'stickers', icon: 'onlLorem', media: 'image', type: 'sticker' },
  { id: 'videos', icon: 'onlStockVideo', media: 'video' },
  { id: 'models', icon: 'onl3d', media: 'model' },
];
const SUGGEST = ['business', 'nature', 'technology', 'education', 'people', 'food', 'travel', 'science', 'sports', 'animals', 'city', 'space'];
const DLG_CSS = `
.onl-dlg{display:flex;flex-direction:column;gap:8px;min-height:540px}
.onl-tabs{display:flex;gap:4px;flex-wrap:wrap}
.onl-tabs button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid var(--border,#cbd5e1);border-radius:6px;background:var(--panel,#fff);color:inherit;cursor:pointer}
.onl-tabs button svg{width:16px;height:16px}
.onl-tabs button.on{border-color:var(--accent,#2563eb);box-shadow:inset 0 -2px 0 var(--accent,#2563eb);font-weight:600}
.onl-bar{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px;align-items:center}
.onl-bar input{height:28px;box-sizing:border-box}
.onl-src{display:flex;border:1px solid var(--border,#cbd5e1);border-radius:6px;overflow:hidden;height:28px}
.onl-src button{border:0;background:transparent;color:inherit;padding:0 10px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
.onl-src button svg{width:14px;height:14px}
.onl-src button.on{background:var(--accent,#2563eb);color:#fff}
.onl-filters{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;align-items:end}
.onl-filters label.onl-f{display:flex;flex-direction:column;gap:2px;font-size:11px;opacity:.9;min-width:0}
.onl-filters select{height:26px;min-width:0}
.onl-filters .dlg-check{height:26px;align-self:end}
.onl-main{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:8px;min-height:0}
.onl-grid{height:400px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));grid-auto-rows:110px;gap:6px;align-content:start;padding:2px;border:1px solid var(--border,#cbd5e1);border-radius:6px}
.onl-tile{position:relative;border:2px solid transparent;border-radius:6px;overflow:hidden;background:#94a3b822;cursor:pointer;padding:0}
.onl-tile img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
.onl-tile.sel{border-color:var(--accent,#2563eb)}
.onl-tile.sel::after{content:'✓';position:absolute;right:4px;top:4px;width:20px;height:20px;border-radius:50%;background:var(--accent,#2563eb);color:#fff;font:700 13px/20px sans-serif;text-align:center}
.onl-tile .onl-lic{position:absolute;left:0;right:0;bottom:0;font-size:10px;padding:1px 4px;background:#000a;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
.onl-tile .onl-dur{position:absolute;right:4px;bottom:16px;font-size:10px;padding:0 4px;border-radius:3px;background:#000b;color:#fff}
.onl-more{grid-column:1/-1;height:28px}
.onl-chips{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px;align-content:flex-start;padding:6px}
.onl-chips button{height:28px;padding:0 12px;border-radius:14px;border:1px solid var(--border,#cbd5e1);background:var(--panel,#fff);color:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.onl-chips button svg{width:14px;height:14px}
.onl-msg{grid-column:1/-1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:30px 10px;text-align:center;opacity:.9}
.onl-msg svg{width:42px;height:42px}
.onl-prev{border:1px solid var(--border,#cbd5e1);border-radius:6px;padding:8px;display:flex;flex-direction:column;gap:6px;min-width:0;height:400px;box-sizing:border-box;overflow:auto}
.onl-prev .onl-pimg{width:100%;height:150px;object-fit:contain;background:#94a3b822;border-radius:4px}
.onl-prev b{overflow-wrap:anywhere}
.onl-prev .onl-meta{display:grid;grid-template-columns:70px minmax(0,1fr);gap:3px 6px;font-size:12px}
.onl-prev .onl-meta span:nth-child(odd){opacity:.7}
.onl-prev .onl-meta span{overflow-wrap:anywhere}
.onl-prev a{color:var(--accent,#2563eb);cursor:pointer;text-decoration:underline}
.onl-status{min-height:18px;font-size:12px;opacity:.85;display:flex;align-items:center;gap:8px}
`;

/** Where inserted media go: an empty picture placeholder (the target or the selected one) or the slide. */
function placeholderTarget(targetId) {
  const els = store.slide?.elements || [];
  const ph = targetId ? els.find((e) => e.id === targetId) : els.find((e) => store.selection.includes(e.id) && e.type === 'image' && e.placeholder && !e.media);
  return ph && ph.type === 'image' && !ph.media ? ph : null;
}
async function naturalSize(bytes, mime, it) {
  if (/svg/.test(mime) || !globalThis.createImageBitmap) return { w: it.width || 800, h: it.height || 600 };
  try { const b = await createImageBitmap(new Blob([bytes], { type: mime })); const s = { w: b.width, h: b.height }; b.close?.(); return s; } catch { return { w: it.width || 800, h: it.height || 600 }; }
}
const captionOf = (text) => ({ text, on: true, size: 10, color: 'theme:text', align: 'center', bold: false, italic: false });

/** Inserts one search result (image / video / 3D model). opts: { at: {x,y}|null, target, caption, offset } → the element. */
export async function insertOnlineItem(it, opts = {}) {
  const lang = getLang();
  const attr = attributionText(it, lang);
  const alt = { text: `${it.title}${it.title ? ' — ' : ''}${attr}`.slice(0, 1000), decorative: false };
  const extra = { alt, online: sourceRecord(it), ...(opts.caption ? { objCaption: captionOf(attr) } : {}) };
  const { bytes, mime } = await downloadItem(it);
  const S = store.doc.size;
  const off = (opts.offset || 0) * 24;
  if (it.kind === 'model') {
    const mo = await import('../media/mediaOps.js');
    const el = await mo.insertModelBytes(bytes, mediaName(it, 'stl'), opts.at ? { x: opts.at.x + off, y: opts.at.y + off } : null);
    if (el) store.change(t('onl.insertModel'), () => { const x = store.slide.elements.find((e) => e.id === el.id); if (x) Object.assign(x, extra); });
    return el;
  }
  const ext = /ogg/.test(mime) ? 'ogv' : /webm/.test(mime) ? 'webm' : /png/.test(mime) ? 'png' : /svg/.test(mime) ? 'svg' : /gif/.test(mime) ? 'gif' : /webp/.test(mime) ? 'webp' : 'jpg';
  const media = store.addMedia(bytes, mime, mediaName(it, ext));
  if (it.kind === 'video') {
    const w = Math.min(S.w * 0.6, 760), hh = Math.round((w * (it.height || 9)) / (it.width || 16));
    const p = opts.at ? { x: Math.round(opts.at.x - w / 2) + off, y: Math.round(opts.at.y - hh / 2) + off } : { x: Math.round((S.w - w) / 2) + off, y: Math.round((S.h - hh) / 2) + off };
    const el = makeElement('media', { ...p, w: Math.round(w), h: hh, media, kind: 'video', name: it.title || 'Video', ...extra });
    store.change(t('onl.insertVideo'), () => { store.slide.elements.push(el); });
    store.select([el.id]);
    import('../media/mediaOps.js').then((m) => m.prepareMedia?.(el.id)).catch(() => {});
    return el;
  }
  const nat = await naturalSize(bytes, mime, it);
  const ph = placeholderTarget(opts.target);
  if (ph && !off) {
    store.change(t('onl.insertPicture'), () => {
      const x = store.slide.elements.find((e) => e.id === ph.id);
      x.media = media; x.natW = nat.w; x.natH = nat.h; Object.assign(x, extra);
      const ar = nat.w / nat.h, br = x.w / x.h;
      if (ar > br) { const keep = br / ar; x.crop = { l: (1 - keep) / 2, r: (1 - keep) / 2, t: 0, b: 0 }; } else { const keep = ar / br; x.crop = { t: (1 - keep) / 2, b: (1 - keep) / 2, l: 0, r: 0 }; }
    });
    store.select([ph.id]);
    return ph;
  }
  const k = Math.min(1, (S.w * 0.6) / nat.w, (S.h * 0.6) / nat.h);
  const w = Math.max(16, Math.round(nat.w * k)), hh = Math.max(16, Math.round(nat.h * k));
  const p = opts.at ? { x: Math.round(opts.at.x - w / 2) + off, y: Math.round(opts.at.y - hh / 2) + off } : { x: Math.round((S.w - w) / 2) + off, y: Math.round((S.h - hh) / 2) + off };
  const el = makeElement('image', { ...p, w, h: hh, media, natW: nat.w, natH: nat.h, name: it.title || 'Picture', ...extra });
  store.change(t('onl.insertPicture'), () => { store.slide.elements.push(el); });
  store.select([el.id]);
  return el;
}

/** The dialog. opts: { tab: 'images'|'illustrations'|'icons'|'stickers'|'videos'|'models', stock: bool, target, at } */
export function onlineMediaDialog(opts = {}) {
  if (!store.doc) return null;
  const pref = settings.get('onlineSearch') || {};
  const st = {
    tab: TABS.some((x) => x.id === opts.tab) ? opts.tab : 'images',
    source: pref.source || 'openverse', q: '', page: 1, items: [], more: false, busy: false, seq: 0,
    license: pref.license || 'any', orientation: 'any', color: 'any', size: 'any', ccOnly: pref.ccOnly !== false, caption: pref.caption !== false,
    selected: [], focus: null, summaries: new Map(), error: null,
  };
  const tabDef = () => TABS.find((x) => x.id === st.tab);
  const save = () => settings.set('onlineSearch', { source: st.source, license: st.license, ccOnly: st.ccOnly, caption: st.caption });
  let ctxRef = null;

  const tabs = h('div', { class: 'onl-tabs', role: 'tablist' });
  const srcBox = h('div', { class: 'onl-src', 'data-testid': 'onl-source' });
  const input = h('input', { type: 'search', 'data-testid': 'onl-q', placeholder: t('onl.searchPh'), onkeydown: (e) => { stop(e); if (e.key === 'Enter') { e.preventDefault(); run(); } } });
  const goBtn = ibtn('onlSearch', t('onl.search'), () => run(), { cls: 'primary' });
  goBtn.dataset.testid = 'onl-go';
  const filterSel = (key, values, labelKey) => {
    const s = select(values.map((v) => ({ value: v, label: t(`onl.${key}.${v}`) })), st[key], (v) => { st[key] = v; if (key === 'license') save(); if (st.q) run(); else render(); });
    s.dataset.testid = `onl-f-${key}`;
    return h('label', { class: 'onl-f' }, h('span', { text: t(labelKey) }), s);
  };
  const ccBox = check(t('onl.ccOnly'), st.ccOnly, (v) => { st.ccOnly = v; save(); if (st.q) run(); });
  ccBox.dataset.testid = 'onl-cc';
  const filters = h('div', { class: 'onl-filters' });
  const grid = h('div', { class: 'onl-grid', 'data-testid': 'onl-grid', tabindex: '0' });
  const prev = h('div', { class: 'onl-prev', 'data-testid': 'onl-preview' });
  const status = h('div', { class: 'onl-status', 'data-testid': 'onl-status' });
  const capBox = check(t('onl.addCaption'), st.caption, (v) => { st.caption = v; save(); });
  capBox.dataset.testid = 'onl-caption';
  const body = h('div', { class: 'onl-dlg' }, h('style', { text: DLG_CSS }), tabs, h('div', { class: 'onl-bar' }, srcBox, input, goBtn), filters, h('div', { class: 'onl-main' }, grid, prev), status);

  function renderTabs() {
    tabs.replaceChildren(...TABS.map((x) => {
      const b = h('button', { type: 'button', class: x.id === st.tab ? 'on' : '', 'data-tab': x.id, html: `${icon(x.icon)}<span>${t(`onl.tab.${x.id}`)}</span>` });
      b.addEventListener('click', () => { if (st.tab === x.id) return; st.tab = x.id; st.selected = []; st.focus = null; renderTabs(); renderBar(); if (st.q) run(); else render(); });
      return b;
    }));
    ctxRef?.setTitle(t(tabDef().media === 'video' ? 'onl.titleVideos' : tabDef().media === 'model' ? 'onl.titleModels' : opts.stock ? 'onl.titleStock' : 'onl.title'));
  }
  function renderBar() {
    const media = tabDef().media;
    srcBox.replaceChildren();
    const srcs = media === 'image' ? ['openverse', 'commons', 'both'] : ['commons'];
    if (!srcs.includes(st.source)) st.source = srcs[0];
    for (const s of srcs) {
      const b = h('button', { type: 'button', class: (media === 'image' ? st.source : 'commons') === s ? 'on' : '', 'data-src': s, html: `${icon(s === 'openverse' ? 'onlLicense' : s === 'commons' ? 'linkWeb' : 'onlPictures')}<span>${t(`onl.src.${s}`)}</span>` });
      b.addEventListener('click', () => { if (media !== 'image') return; st.source = s; save(); renderBar(); if (st.q) run(); });
      srcBox.append(b);
    }
    filters.replaceChildren(
      filterSel('license', ['any', 'commercial', 'modify', 'both'], 'onl.f.license'),
      filterSel('orientation', ['any', 'wide', 'tall', 'square'], 'onl.f.orientation'),
      media === 'image' ? filterSel('color', SEARCH_COLORS, 'onl.f.color') : h('span'),
      media === 'image' ? filterSel('size', ['any', 'small', 'medium', 'large'], 'onl.f.size') : h('span'),
      h('span'), ccBox);
  }
  function selectedItems() { return st.selected.map((id) => st.items.find((x) => x.id === id)).filter(Boolean); }
  function updateInsertBtn() {
    const b = ctxRef?.q('#onl-insert');
    if (!b) return;
    const n = st.selected.length;
    b.disabled = !n || st.busy;
    const span = b.querySelector('span:last-child');
    if (span) span.textContent = n > 1 ? t('onl.insertN', { n }) : t('btn.insert');
  }
  function renderPreview() {
    const it = st.items.find((x) => x.id === st.focus);
    prev.replaceChildren();
    if (!it) { prev.append(h('div', { class: 'dlg-hint', text: t('onl.previewHint') })); return; }
    const link = (text, url) => { const a = h('a', { text, title: url, onclick: (e) => { e.preventDefault(); P.openExternal(url); } }); return a; };
    prev.append(
      h('img', { class: 'onl-pimg', src: it.thumb, alt: it.title, referrerpolicy: 'no-referrer' }),
      h('b', { text: it.title }),
      h('div', { class: 'onl-meta' },
        h('span', { text: t('onl.creator') }), h('span', { text: it.creator || '—' }),
        h('span', { text: t('onl.license') }), it.licenseUrl ? link(it.license || '—', it.licenseUrl) : h('span', { text: it.license || '—' }),
        h('span', { text: t('onl.source') }), link(it.provider || it.source, it.landing),
        h('span', { text: t('onl.dims') }), h('span', { text: it.width && it.height ? `${it.width} × ${it.height}` : '—' }),
        ...(it.kind === 'video' && it.duration ? [h('span', { text: t('onl.duration') }), h('span', { text: `${Math.round(it.duration)} s` })] : [])),
      h('div', { class: 'dlg-hint', 'data-testid': 'onl-attr', text: attributionText(it, getLang()) }),
      capBox);
  }
  function tile(it) {
    const sel = st.selected.includes(it.id);
    const b = h('button', { type: 'button', class: `onl-tile${sel ? ' sel' : ''}`, 'data-id': it.id, title: `${it.title}\n${it.creator ? `${it.creator} · ` : ''}${it.license}` });
    const sum = st.color !== 'any' ? st.summaries.get(it.id) : null;
    if (sum && !colorMatches(sum, st.color)) b.hidden = true;   // analysed before this redraw
    b.append(h('img', { 'data-src': it.thumb, alt: it.title, referrerpolicy: 'no-referrer' }), h('span', { class: 'onl-lic', text: it.license || '?' }));
    if (it.kind === 'video' && it.duration) b.append(h('span', { class: 'onl-dur', text: `${Math.floor(it.duration / 60)}:${String(Math.round(it.duration % 60)).padStart(2, '0')}` }));
    b.addEventListener('click', (e) => {
      const multi = e.ctrlKey || e.metaKey || e.shiftKey;
      if (multi) st.selected = st.selected.includes(it.id) ? st.selected.filter((x) => x !== it.id) : [...st.selected, it.id];
      else st.selected = st.selected.length === 1 && st.selected[0] === it.id ? [] : [it.id];
      st.focus = it.id;
      for (const n of grid.querySelectorAll('.onl-tile')) n.classList.toggle('sel', st.selected.includes(n.dataset.id));
      renderPreview(); updateInsertBtn();
    });
    b.addEventListener('dblclick', () => { st.selected = [it.id]; st.focus = it.id; doInsert(); });
    return b;
  }
  /** Lazy thumbnails: only tiles in (or near) the visible part of the grid load. */
  function lazy() {
    const gr = grid.getBoundingClientRect();
    for (const img of grid.querySelectorAll('img[data-src]')) {
      const r = img.parentElement.getBoundingClientRect();
      if (r.bottom < gr.top - 200 || r.top > gr.bottom + 200) continue;
      const it = st.items.find((x) => x.id === img.parentElement.dataset.id);
      img.src = img.dataset.src;
      img.removeAttribute('data-src');
      if (st.color !== 'any' && it && !st.summaries.has(it.id)) {
        st.summaries.set(it.id, null);
        // the grid may have been redrawn meanwhile (next page): hide the tile that is there now
        const hide = () => { const n = grid.querySelector(`.onl-tile[data-id="${CSS.escape(it.id)}"]`); if (n) n.hidden = true; };
        fetchBytes(it.thumb).then((b) => colorSummary(b)).then((s) => { st.summaries.set(it.id, s); if (!colorMatches(s, st.color)) hide(); }).catch(() => { st.summaries.set(it.id, { dominant: '', names: [], gray: false }); hide(); });
      }
    }
    const more = grid.querySelector('.onl-more');
    if (more && !st.busy && more.getBoundingClientRect().top < gr.bottom + 40) loadMore();
  }
  grid.addEventListener('scroll', lazy, { passive: true });
  function render() {
    grid.replaceChildren();
    if (st.error) {
      const offline = st.error === 'offline';
      grid.append(h('div', { class: 'onl-msg', 'data-testid': offline ? 'onl-offline' : 'onl-error' },
        h('span', { html: icon(offline ? 'onlOffline' : 'warning') }),
        h('b', { text: t(offline ? 'onl.offline' : 'onl.failed') }),
        h('span', { class: 'dlg-hint', text: t(offline ? 'onl.offlineHint' : 'onl.failedHint') }),
        h('div', { class: 'ibtn-row', style: 'display:flex;gap:6px' },
          ibtn('refresh', t('btn.retry'), () => run()),
          tabDef().media === 'image' ? ibtn('imgLib', t('onl.useLibrary'), () => { ctxRef?.close(null); import('../editor/commands.js').then((m) => m.run('imageLibrary')); }) : null)));
      return;
    }
    if (!st.q) {
      grid.append(h('div', { class: 'onl-chips', 'data-testid': 'onl-chips' }, ...SUGGEST.map((k) => {
        const b = h('button', { type: 'button', html: `${icon('onlSearch')}<span>${t(`onl.sug.${k}`)}</span>` });
        b.addEventListener('click', () => { input.value = t(`onl.sug.${k}`); run(); });
        return b;
      })));
      return;
    }
    if (!st.items.length && !st.busy) { grid.append(h('div', { class: 'onl-msg', 'data-testid': 'onl-empty' }, h('span', { html: icon('onlSearch') }), h('b', { text: t('onl.noResults') }))); return; }
    grid.append(...st.items.map(tile));
    if (st.more) { const m = ibtn('download', t('onl.more'), () => loadMore(), { cls: 'onl-more' }); grid.append(m); }
    requestAnimationFrame(lazy);
  }
  function setStatus(text, ic) { status.innerHTML = ''; if (ic) status.append(h('span', { html: icon(ic), style: 'width:16px;height:16px;display:inline-flex' })); status.append(h('span', { text })); }
  async function run(page = 1) {
    st.q = input.value.trim();
    st.page = page;
    if (page === 1) { st.items = []; st.selected = []; st.focus = null; st.summaries.clear(); renderPreview(); }
    st.error = null;
    if (!st.q) { setStatus(''); render(); updateInsertBtn(); return; }
    if (isOffline()) { st.error = 'offline'; setStatus(t('onl.offline'), 'onlOffline'); render(); return; }
    const seq = ++st.seq;
    st.busy = true; setStatus(t('onl.searching'), 'onlSearch'); updateInsertBtn();
    try {
      const td = tabDef();
      const r = await searchOnline(st.q, { source: st.source, media: td.media, type: td.type, license: st.license, orientation: st.orientation, size: st.size, ccOnly: st.ccOnly, page });
      if (seq !== st.seq) return;
      const known = new Set(st.items.map((x) => x.id));
      st.items.push(...r.items.filter((x) => !known.has(x.id)));
      st.more = r.more;
      setStatus(st.items.length ? t('onl.results', { n: st.items.length }) : t('onl.noResults'), 'onlLicense');
    } catch (e) {
      if (seq !== st.seq) return;
      st.error = isOffline() || /network|fetch|connect|resolve|dns|timed? ?out|os error/i.test(String(e?.message || e)) ? 'offline' : 'failed';
      setStatus(String(e?.message || e), 'warning');
      console.warn('online search', e);
    } finally { if (seq === st.seq) { st.busy = false; render(); updateInsertBtn(); } }
  }
  function loadMore() { if (!st.busy && st.more) run(st.page + 1); }
  async function doInsert() {
    const list = selectedItems();
    if (!list.length || st.busy) return false;
    st.busy = true; updateInsertBtn();
    const out = [];
    try {
      for (let i = 0; i < list.length; i++) {
        setStatus(t('onl.downloading', { i: i + 1, n: list.length }), 'download');
        out.push(await insertOnlineItem(list[i], { at: opts.at || null, target: opts.target, caption: st.caption, offset: i }));
      }
    } catch (e) {
      st.busy = false; updateInsertBtn();
      setStatus(t('onl.downloadFailed'), 'warning');
      toast(`${t('onl.downloadFailed')} ${String(e?.message || e)}`, { kind: 'error' });
      return false;
    }
    st.busy = false;
    ctxRef?.close(out);
    return out;
  }

  renderTabs(); renderBar(); renderPreview(); render();
  const ctx = openDialog({ id: 'onlinemedia', title: t(opts.stock ? 'onl.titleStock' : 'onl.title'), icon: opts.stock ? 'onlStock' : 'onlPictures', size: 'xl', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'plus', id: 'onl-insert', action: async () => { const r = await doInsert(); return r === false ? false : r; } },
  ] });
  ctxRef = ctx;
  renderTabs();
  updateInsertBtn();
  setTimeout(() => input.focus(), 60);
  window.__onl = { st, run, input };   // tests
  return ctx.result;
}
