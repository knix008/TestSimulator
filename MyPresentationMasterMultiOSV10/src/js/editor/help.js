// Help: the user's guide / tutorial window (a standalone window on the desktop), keyboard
// shortcuts, about, template and sample galleries, the welcome popup.
import { t, getLang, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { settings } from '../core/settings.js';
import { openDialog } from './dialogs.js';
import { h, ibtn } from './controls.js';
import { icon } from './uiIcons.js';
import { COMMANDS, keyLabel } from './commands.js';
import { appInfo, platformName, isDesktop } from '../io/platform.js';
import { renderScaled } from '../render/render.js';
import { openBuilt } from '../io/files.js';
import { sampleThumbUrl as sampleThumbUrlOf } from '../content/sampleFiles.js';   // samples are files in /samples

// ── tiny Markdown → HTML (headings, lists, tables, images, code, emphasis, links, quotes) ──
export function markdown(md, base = '') {
  const esc = (s) => escapeHtml(s);
  const inline = (s) => esc(s)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => `<img src="${/^(https?:|data:|\/)/.test(src) ? src : base + src}" alt="${alt}">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) => (href.startsWith('#') ? `<a data-anchor="${href.slice(1)}">${txt}</a>` : `<a href="${href}" target="_blank" rel="noopener">${txt}</a>`))
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
  const lines = String(md).replace(/\r/g, '').split('\n');
  const out = [];
  const toc = [];
  let i = 0;
  const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(esc(lines[i++])); i++; out.push(`<pre><code>${buf.join('\n')}</code></pre>`); continue; }
    const hm = /^(#{1,4})\s+(.*)$/.exec(l);
    if (hm) { const lv = hm[1].length, id = slug(hm[2]); if (lv >= 2 && lv <= 3) toc.push({ lv, id, text: hm[2] }); out.push(`<h${lv} id="${id}">${inline(hm[2])}</h${lv}>`); i++; continue; }
    if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r, k) => !(k === 1 && /^\|?\s*:?-+/.test(r)));
      out.push(`<table>${body.map((r, k) => `<tr>${cells(r).map((c) => (k === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('')}</table>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    if (/^>\s?/.test(l)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`); continue; }
    if (/^---+$/.test(l.trim())) { out.push('<hr>'); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#|```|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  return { html: out.join('\n'), toc };
}

/** The guide window: `doc` = 'guide' | 'tutorial'. */
export async function openGuide(doc = 'guide') {
  const lang = getLang();
  const file = doc === 'tutorial' ? (lang === 'en' ? 'Tutorial.en.md' : 'Tutorial.md') : (lang === 'en' ? 'UsersGuide.en.md' : 'UsersGuide.md');
  let md = '';
  try { md = await (await fetch(`help/${file}`)).text(); } catch { md = `# ${t('cmd.guide')}\n\n(help/${file})`; }
  const { html, toc } = markdown(md, 'help/');
  const tocEl = h('div', { class: 'help-toc' });
  const content = h('div', { class: 'help-content', html });
  for (const it of toc) {
    const a = h('a', { class: `h${it.lv}`, text: it.text });
    a.addEventListener('click', () => { content.querySelector(`#${CSS.escape(it.id)}`)?.scrollIntoView({ behavior: 'smooth' }); tocEl.querySelectorAll('a').forEach((x) => x.classList.remove('on')); a.classList.add('on'); });
    tocEl.appendChild(a);
  }
  content.addEventListener('click', (e) => { const a = e.target.closest('a[data-anchor]'); if (a) content.querySelector(`#${CSS.escape(a.dataset.anchor)}`)?.scrollIntoView(); });
  const layout = h('div', { class: 'help-layout' }, tocEl, content);
  const ctx = openDialog({ id: 'help', title: doc === 'tutorial' ? t('cmd.tutorial') : t('cmd.guide'), icon: doc === 'tutorial' ? 'lightbulb' : 'help', size: 'xl', className: 'help-box', bodyClass: 'no-pad', body: layout, buttons: [
    { label: doc === 'tutorial' ? t('cmd.guide') : t('cmd.tutorial'), icon: doc === 'tutorial' ? 'help' : 'lightbulb', left: true, action: () => { setTimeout(() => openGuide(doc === 'tutorial' ? 'guide' : 'tutorial'), 80); } },
    { label: t('btn.print'), icon: 'print', left: true, action: () => { printHelp(html, doc); return false; } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
  ctx.body.style.padding = '0';
  ctx.body.style.height = '600px';
}

/** Help printing goes through the same independent print window (printing.js style sheet). */
async function printHelp(html, doc) {
  const { openDocPrint } = await import('../io/docPrint.js');
  openDocPrint(doc === 'tutorial' ? t('cmd.tutorial') : t('cmd.guide'), html, 'help/');
}

export function shortcutsDialog() {
  const rows = Object.entries(COMMANDS).filter(([, c]) => c.key).map(([, c]) => `<tr><td>${icon(c.icon).replace('<svg ', '<svg width="16" height="16" style="vertical-align:middle;margin-right:6px" ')}${escapeHtml(t(c.label))}</td><td><kbd>${escapeHtml(keyLabel(c.key))}</kbd></td></tr>`).join('');
  const show = [['→ / Space / Enter', t('show.next')], ['← / Backspace', t('show.prev')], ['B / W', `${t('show.black')} / ${t('show.white')}`], ['D / L / E', `${t('show.pen')} / ${t('show.laser')} / ${t('show.clearInk')}`], ['1…9 + Enter', t('show.goto')], ['Esc', t('show.exit')]]
    .map(([k, v]) => `<tr><td>${escapeHtml(v)}</td><td><kbd>${escapeHtml(k)}</kbd></td></tr>`).join('');
  const edit = [['Shift + drag', getLang() === 'ko' ? '비율 유지 / 수평·수직 이동' : 'Keep ratio / move straight'], ['Alt + drag', getLang() === 'ko' ? '복제하며 이동 / 가운데 기준 크기' : 'Duplicate while moving / resize from centre'], ['Ctrl + wheel', t('cmd.zoomIn')], ['Arrows (Shift)', getLang() === 'ko' ? '1px (10px) 이동' : 'Nudge 1px (10px)'], ['Tab', getLang() === 'ko' ? '다음 개체 / 표의 다음 칸 / 들여쓰기' : 'Next object / next table cell / indent']]
    .map(([k, v]) => `<tr><td>${escapeHtml(v)}</td><td><kbd>${escapeHtml(k)}</kbd></td></tr>`).join('');
  const body = h('div', { style: 'max-height:560px;overflow:auto;display:grid;grid-template-columns:1fr 1fr;gap:18px', html: `<div><h4>${escapeHtml(t('menu.edit'))}</h4><table class="shortcut-table">${rows}</table></div><div><h4>${escapeHtml(t('menu.show'))}</h4><table class="shortcut-table">${show}</table><h4>${escapeHtml(t('set.editing'))}</h4><table class="shortcut-table">${edit}</table></div>` });
  openDialog({ id: 'shortcuts', title: t('cmd.shortcuts'), icon: 'keyboard', size: 'xl', body, buttons: [{ label: t('btn.close'), primary: true, value: null }] });
}

export async function aboutDialog() {
  const info = await appInfo();
  const body = h('div', { style: 'display:flex;gap:18px;align-items:flex-start', html: `<img src="./assets/icon.png" width="84" height="84" alt=""><div><div style="font-size:22px;font-weight:800">MySpeechMaster</div><div class="dlg-hint" style="margin-bottom:8px">${escapeHtml(t('app.desc'))}</div>`
    + `<table class="shortcut-table"><tr><td>${escapeHtml(t('about.version'))}</td><td>${escapeHtml(info.version || '1.0.0')}</td></tr><tr><td>${escapeHtml(t('about.platform'))}</td><td>${escapeHtml(`${info.os || platformName} ${info.arch || ''}`)}</td></tr><tr><td>${escapeHtml(t('about.engine'))}</td><td>${escapeHtml(isDesktop ? `Tauri ${info.tauri || '2'} + Rust core` : 'Web + WebAssembly core')}</td></tr></table>`
    + `<div class="dlg-hint" style="margin-top:8px">${escapeHtml(t('about.license'))}</div></div>` });
  openDialog({ id: 'about', title: t('about.title'), icon: 'info', size: 'm', body, buttons: [{ label: t('btn.close'), primary: true, value: null }] });
}

// ── templates / samples ──
async function content() {
  // the samples are real files in /samples (content/sampleFiles.js); templates are built in code
  const [tpl, smp] = await Promise.all([import('../content/templates.js'), import('../content/sampleFiles.js')]);
  return { TEMPLATES: tpl.TEMPLATES, CATS: tpl.TEMPLATE_CATS, SAMPLES: await smp.sampleList() };
}
/** Open a gallery item: a sample opens its file as an untitled copy, a template is built. */
export async function openGalleryItem(it) {
  if (it.sample) return (await import('../content/sampleFiles.js')).openSample(it, getLang());
  return openBuilt(it.build(getLang()), { title: L(it) });
}
/** A sample's thumbnail picture, fitted in the box (the size comes from samples/index.json). */
function sampleThumb(item, boxW, boxH, url) {
  const k = Math.min(boxW / (item.width || 1280), boxH / (item.height || 720));
  const img = h('img', { class: 'sample-thumb', alt: '', draggable: 'false', src: url });
  img.width = Math.round((item.width || 1280) * k);
  img.height = Math.round((item.height || 720) * k);
  img.decoding = 'async';
  img.style.display = 'block';
  return img;
}
const thumbCache = new Map();
export function itemThumb(item, width) {
  const key = `${item.id}|${getLang()}|${width}`;
  if (thumbCache.has(key)) return thumbCache.get(key).cloneNode(true);
  let node;
  try {
    const doc = item.build(getLang());
    node = renderScaled(doc.slides[0], doc, width, { mode: 'thumb' });
  } catch (e) { console.warn(item.id, e); node = h('div', { style: `width:${width}px;height:${width * 0.5625}px;background:#ddd` }); }
  thumbCache.set(key, node);
  return node.cloneNode(true);
}

export async function galleryDialog(kind = 'templates', cat = 'all') {
  const { TEMPLATES, CATS, SAMPLES } = await content();
  const items = kind === 'templates' ? TEMPLATES : SAMPLES;
  let current = cat;
  const filter = h('div', { class: 'sp-filter', style: 'margin:0 0 10px' });
  const grid = h('div', { class: 'pick-grid', style: 'grid-template-columns:repeat(5,1fr);max-height:540px;overflow:auto;align-content:start' });
  const draw = () => {
    filter.innerHTML = '';
    for (const c of [{ id: 'all', ko: t('cat.all'), en: t('cat.all') }, ...CATS]) {
      const b = h('button', { type: 'button', class: current === c.id ? 'on' : '', text: `${c.id === 'all' ? t('cat.all') : L(c)} ${items.filter((x) => c.id === 'all' || x.cat === c.id).length}` });   // count per category (package start)
      b.addEventListener('click', () => { current = c.id; draw(); });
      filter.appendChild(b);
    }
    grid.innerHTML = '';
    for (const it of items.filter((x) => current === 'all' || x.cat === current)) {
      const card = h('div', { class: 'pick-card', title: getLang() === 'ko' ? it.descKo : it.descEn });
      const prev = h('div', { class: 'pc-prev', style: 'height:118px;display:flex;align-items:center;justify-content:center;background:#e5e7eb' });
      prev.appendChild(fitThumb(it, 168, 112));
      card.dataset.id = it.id;
      card.append(prev, h('div', { class: 'pc-name', text: L(it) }), h('div', { class: 'pc-sub', text: getLang() === 'ko' ? it.descKo : it.descEn }));
      card.addEventListener('click', async () => { if (await openGalleryItem(it)) ctx.close(); });
      grid.appendChild(card);
    }
  };
  draw();
  const ctx = openDialog({ id: 'gallery', title: kind === 'templates' ? t('cmd.templates') : t('cmd.samples'), icon: kind === 'templates' ? 'template' : 'sample', size: 'xxl', body: h('div', {}, filter, grid), buttons: [{ label: t('btn.close'), primary: true, value: null }] });
}
/** A thumbnail that fits a box whatever the page orientation (posters, cards, letters). */
export function fitThumb(item, boxW, boxH) {
  if (item.sample) {
    const n = sampleThumb(item, boxW, boxH, sampleThumbUrlOf(item));
    n.style.boxShadow = '0 1px 4px rgba(0,0,0,.35)';
    return n;
  }
  let doc;
  try { doc = item.build(getLang()); } catch { return h('div'); }
  const k = Math.min(boxW / doc.size.w, boxH / doc.size.h);
  const key = `${item.id}|${getLang()}|${boxW}x${boxH}`;
  if (!thumbCache.has(key)) thumbCache.set(key, renderScaled(doc.slides[0], doc, Math.round(doc.size.w * k), { mode: 'thumb' }));
  const n = thumbCache.get(key).cloneNode(true);
  n.style.boxShadow = '0 1px 4px rgba(0,0,0,.35)';
  return n;
}
export const templatesDialog = (cat) => galleryDialog('templates', cat);
export const samplesDialog = (cat) => galleryDialog('samples', cat);

/**
 * The welcome window at startup — the same window as MyUMLMaker's (src/popup.js renderWelcome):
 * program icon, name and version, the welcome text; three pointers (tutorial, samples, user's
 * guide); "Show this again on the start screen" (also Settings › Start Screen); shown automatically only while the start screen is open; Later | Open a Sample | Start the
 * Tutorial. No screen picture. `force` opens it even when switched off (Help › Welcome Window).
 */
let welcomeShownOnce = false;
export function welcomeDialog(force = false) {
  if (!force) {
    // automatic: only on the start screen (never over an open document), once per launch (user)
    if (settings.get('welcomeSeen') || welcomeShownOnce) return;
    if (!document.body.classList.contains('home-open')) return;
    welcomeShownOnce = true;
  }
  const show = h('input', { type: 'checkbox', 'data-testid': 'tutorial-ask-show' });
  show.checked = !settings.get('welcomeSeen');
  show.addEventListener('change', () => settings.set('welcomeSeen', !show.checked));
  const appIcon = new URL('assets/icon.png', location.href).href;   // absolute: dialogs are about:blank windows
  const point = (ic, key) => h('li', { html: `${icon(ic)}<span>${escapeHtml(t(key))}</span>` });
  const body = h('div', { class: 'welcome', 'data-testid': 'tutorial-ask' },
    h('div', { class: 'about-top' },
      h('img', { class: 'about-icon small', src: appIcon, alt: '', draggable: 'false', 'data-testid': 'tutorial-ask-appicon' }),
      h('div', { class: 'about-text' },
        h('div', { class: 'about-name', html: `MySpeechMaster <span class="about-version">v1.0.0</span>` }),
        h('p', { class: 'about-description', text: t('tut.welcomeText') }))),
    h('ul', { class: 'welcome-list' }, point('lightbulb', 'tut.whereTutorial'), point('sample', 'tut.whereSamples'), point('help', 'tut.whereGuide')),
    h('label', { class: 'welcome-again', title: t('tut.showAtStartTip') }, show, h('span', { text: t('tut.showAtStart') })));
  openDialog({ id: 'welcome', title: t('tut.welcomeTitle'), icon: 'lightbulb', size: 'm', className: 'welcome-box', body, buttons: [
    { label: t('tut.later'), icon: 'close', left: true, value: null },
    { label: t('tut.sample'), icon: 'sample', action: () => { setTimeout(() => samplesDialog(), 80); } },
    { label: t('tut.start'), primary: true, icon: 'play', action: () => { setTimeout(() => openGuide('tutorial'), 80); } },
  ] });
}
export { ibtn };
