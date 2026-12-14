// Help: the user's guide / tutorial window (a standalone window on the desktop), keyboard
// shortcuts, about, template and sample galleries, the welcome popup.
import { t, getLang, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { settings } from '../core/settings.js';
import { openDialog, toast } from './dialogs.js';
import { h, ibtn } from './controls.js';
import { icon, flag } from './uiIcons.js';
import { STRINGS } from '../core/strings.js';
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

// ── the user's guide / tutorial window ──
// Laid out like the document viewers of the other My… apps: a toolbar on top (Guide | Tutorial,
// text smaller · size % · larger, the document's language with its flag, Print) over the table
// of contents and the document. On the desktop it is a window of its own (dialogWindow.js
// STANDALONE); the body is a flex column, so the toolbar and the document always fit the window.
// The language buttons switch the document only (the app's language stays), as in the other apps.
// Print opens the program's own print window (printer, page setup, preview) — io/docPrint.js.
const HV_MIN = 70, HV_MAX = 200, HV_STEP = 10;
const HV_CSS = `
.dialog-box.help-box{width:1000px;max-width:calc(100vw - 24px);min-width:0;height:720px;max-height:calc(100vh - 24px)}
html.dialog-window .dialog-box.help-box{max-width:none!important;max-height:none!important;min-width:0}
.help-box>.dialog-body.help-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:0;overflow:hidden}
.help-bar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--bg-secondary)}
.help-bar .hv-grow{flex:1 1 0;min-width:0}
.help-bar .hv-seg{display:inline-flex;flex:none}
.help-bar button{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;min-width:0;width:auto;padding:0 9px;margin:0;border:1px solid var(--border);border-radius:4px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;font-size:12.5px;white-space:nowrap;flex:none}
.help-bar button:hover{border-color:var(--accent)}
.help-bar button[aria-disabled=true]{opacity:.45;cursor:default}
.help-bar .hv-seg>button{border-radius:0}
.help-bar .hv-seg>button:first-child{border-radius:4px 0 0 4px}
.help-bar .hv-seg>button:last-child{border-radius:0 4px 4px 0}
.help-bar .hv-seg>button+button{margin-left:-1px}
.help-bar button.on{background:var(--bg-selected);border-color:var(--accent);font-weight:600;position:relative}
.help-bar button>svg{width:16px;height:16px;flex:none}
.help-bar button>.flag-icon{width:auto;height:13px;border:1px solid rgba(0,0,0,.25)}
.help-bar .hv-size{min-width:54px;font-variant-numeric:tabular-nums}
.help-body>.help-root{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.help-root>.help-layout{flex:1 1 auto;min-height:0;height:auto}
.help-body .help-content{--hv-scale:1;font-size:calc(14px * var(--hv-scale));min-width:0}
.help-body .help-content h1{font-size:1.72em}
.help-body .help-content h2{font-size:1.36em}
.help-body .help-content h3{font-size:1.15em}
.help-body .help-content h4{font-size:1em}
.help-body .help-content code,.help-body .help-content pre{font-size:.92em}
`;
const tIn = (key, lang) => { const pair = STRINGS[key]; return pair ? pair[lang === 'en' ? 1 : 0] : key; };
const guideFile = (doc, lang) => (doc === 'tutorial' ? (lang === 'en' ? 'Tutorial.en.md' : 'Tutorial.md') : (lang === 'en' ? 'UsersGuide.en.md' : 'UsersGuide.md'));
const clampScale = (n) => Math.max(HV_MIN, Math.min(HV_MAX, Math.round((Number(n) || 100) / HV_STEP) * HV_STEP));
// The User's Guide and the Tutorial Document are two windows of their own (user rule 2026-12-03), each
// one at a time: guide → dialog 'help', tutorial → dialog 'tutorial'.
const guideWins = { guide: null, tutorial: null };   // each open window's state ({ ctx, show(lang), … })
const guideOpening = { guide: null, tutorial: null };   // a window being built (F1 pressed twice): the second call waits for it

async function loadGuide(doc, lang) {
  const file = guideFile(doc, lang);
  let md = '';
  try {
    const r = await fetch(`help/${file}`);
    if (!r.ok) throw new Error(String(r.status));
    md = await r.text();
  } catch { md = `# ${tIn(doc === 'tutorial' ? 'cmd.tutorial' : 'cmd.guide', lang)}\n\n(help/${file})`; }
  return markdown(md, 'help/');
}

/** The User's Guide (`doc` 'guide') or the Tutorial Document ('tutorial'), each in its own window; an open one comes forward. */
export async function openGuide(doc = 'guide', { lang: docLang } = {}) {
  doc = doc === 'tutorial' ? 'tutorial' : 'guide';
  if (guideOpening[doc]) await guideOpening[doc].catch(() => {});
  const open = guideWins[doc];
  // (a desktop window closed by the system — Alt+F4 — only hides the overlay: open a new one)
  if (open && !open.closed && open.ctx.el.style.display === 'none') open.ctx.close(null);
  if (guideWins[doc] && !guideWins[doc].closed) {
    const w = guideWins[doc];
    await w.show(doc, docLang || w.lang);
    try { w.ctx.el.ownerDocument.defaultView?.focus(); } catch { /* */ }
    return w.ctx;
  }
  const st = { doc, lang: docLang === 'en' || docLang === 'ko' ? docLang : (getLang() === 'en' ? 'en' : 'ko'), html: '', closed: false, token: 0 };
  // Built completely before the window opens: no late size change (the desktop window is sized
  // once from this box, then fills itself — see dialogWindow.js)
  guideOpening[doc] = loadGuide(st.doc, st.lang);
  let first;
  try { first = await guideOpening[doc]; } finally { guideOpening[doc] = null; }
  const tocEl = h('nav', { class: 'help-toc', 'data-testid': 'help-toc' });
  const content = h('div', { class: 'help-content', 'data-testid': 'help-content', tabindex: '-1' });
  const btn = (ic, cls, act, tipKey, labelKey, extra = {}) => h('button', { type: 'button', class: cls, 'data-hv': act, title: t(tipKey), 'aria-label': t(labelKey || tipKey), ...extra, html: `${ic}${labelKey ? `<span>${escapeHtml(t(labelKey))}</span>` : ''}` });
  const docSeg = h('span', { class: 'hv-seg', role: 'radiogroup', title: t('hv.doc'), 'aria-label': t('hv.doc') },
    btn(icon('help'), '', 'doc', 'cmd.guide', 'cmd.guide', { 'data-value': 'guide', role: 'radio' }),
    btn(icon('lightbulb'), '', 'doc', 'cmd.tutorial', 'cmd.tutorial', { 'data-value': 'tutorial', role: 'radio' }));
  const sizeBtn = btn(icon('helpFontReset'), 'hv-size', 'font-reset', 'hv.fontResetTip', '');
  const fontSeg = h('span', { class: 'hv-seg', role: 'group', title: t('hv.fontReset') },
    btn(icon('helpFontDown'), '', 'font-down', 'hv.fontDownTip', ''),
    sizeBtn,
    btn(icon('helpFontUp'), '', 'font-up', 'hv.fontUpTip', ''));
  const langSeg = h('span', { class: 'hv-seg', role: 'radiogroup', title: t('hv.language'), 'aria-label': t('hv.language') },
    btn(flag('ko'), '', 'lang', 'hv.koTip', 'hv.ko', { 'data-value': 'ko', role: 'radio', lang: 'ko' }),
    btn(flag('en'), '', 'lang', 'hv.enTip', 'hv.en', { 'data-value': 'en', role: 'radio', lang: 'en' }));
  const printBtn = btn(icon('print'), 'hv-print', 'print', 'hv.printTip', 'hv.print');
  const bar = h('div', { class: 'help-bar', role: 'toolbar', 'aria-label': t('hv.toolbar'), 'data-testid': 'help-bar' },
    docSeg, h('span', { class: 'hv-grow' }), fontSeg, langSeg, printBtn);
  const layout = h('div', { class: 'help-layout' }, tocEl, content);
  const body = h('div', { class: 'help-root' }, h('style', { text: HV_CSS }), bar, layout);

  const applyScale = (pct) => {
    const v = clampScale(pct);
    content.style.setProperty('--hv-scale', String(v / 100));
    content.dataset.scale = String(v);
    sizeBtn.querySelector('span')?.remove();
    sizeBtn.appendChild(h('span', { text: `${v}%` }));
    // aria-disabled, not disabled: a disabled button drops the focus and the keys (Ctrl+0)
    // would go to the editor behind instead of this window
    bar.querySelector('[data-hv="font-down"]').setAttribute('aria-disabled', String(v <= HV_MIN));
    bar.querySelector('[data-hv="font-up"]').setAttribute('aria-disabled', String(v >= HV_MAX));
    return v;
  };
  const setScale = (pct) => { const v = applyScale(pct); if (settings.get('helpFontScale') !== v) settings.set('helpFontScale', v); };
  const title = () => tIn(st.doc === 'tutorial' ? 'cmd.tutorial' : 'cmd.guide', st.lang);
  const render = ({ html, toc }) => {
    st.html = html;
    content.innerHTML = html;
    content.lang = st.lang;
    content.scrollTop = 0;
    tocEl.innerHTML = '';
    for (const it of toc) {
      const a = h('a', { class: `h${it.lv}`, text: it.text, href: `#${it.id}` });
      a.addEventListener('click', (e) => { e.preventDefault(); content.querySelector(`#${CSS.escape(it.id)}`)?.scrollIntoView({ behavior: 'smooth' }); tocEl.querySelectorAll('a').forEach((x) => x.classList.remove('on')); a.classList.add('on'); });
      tocEl.appendChild(a);
    }
    for (const b of bar.querySelectorAll('[data-hv="doc"], [data-hv="lang"]')) {
      const on = b.dataset.value === (b.dataset.hv === 'doc' ? st.doc : st.lang);
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    ctx?.setTitle(title());
    const ic = ctx?.q('.dialog-title-icon');
    if (ic) ic.innerHTML = icon(st.doc === 'tutorial' ? 'lightbulb' : 'help');
    // the desktop window's own title (taskbar)
    try { const d = ctx?.el.ownerDocument; if (d && d !== document) d.title = `${title()} — MyOfficeWorks`; } catch { /* */ }
  };
  st.show = async (d, l) => {
    const want = { doc: st.doc, lang: l === 'en' ? 'en' : 'ko' };   // the window keeps its document; only the language changes
    if (want.doc === st.doc && want.lang === st.lang && st.html) return;
    const token = ++st.token;
    Object.assign(st, want);
    const got = await loadGuide(st.doc, st.lang);
    if (token !== st.token || st.closed) return;
    render(got);
  };
  st.print = () => printHelp(st.html, st.doc, st.lang);
  content.addEventListener('click', (e) => { const a = e.target.closest('a[data-anchor]'); if (a) content.querySelector(`#${CSS.escape(a.dataset.anchor)}`)?.scrollIntoView(); });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-hv]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const cur = clampScale(settings.get('helpFontScale'));
    switch (b.dataset.hv) {
      case 'doc': if (b.dataset.value !== st.doc) openGuide(b.dataset.value, { lang: st.lang }); break;   // the other document opens in its own window
      case 'lang': st.show(st.doc, b.dataset.value); break;
      case 'font-down': setScale(cur - HV_STEP); break;
      case 'font-up': setScale(cur + HV_STEP); break;
      case 'font-reset': setScale(100); break;
      case 'print': st.print(); break;
      default: break;
    }
  });
  // Ctrl + wheel over the document: text size, like the other viewers
  content.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setScale(clampScale(settings.get('helpFontScale')) + (e.deltaY < 0 ? HV_STEP : -HV_STEP));
  }, { passive: false });

  const ctx = openDialog({ id: doc === 'tutorial' ? 'tutorial' : 'help', title: title(), icon: st.doc === 'tutorial' ? 'lightbulb' : 'help', size: 'help', className: 'help-box', bodyClass: 'no-pad help-body', body, focus: '.help-content',
    onClose: () => { st.closed = true; if (guideWins[st.doc] === st) guideWins[st.doc] = null; } });
  st.ctx = ctx;
  // Keys of the window: Ctrl+P print, Ctrl + / - / 0 text size (kept from the editor behind)
  ctx.el.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key;
    let done = true;
    if (k === 'p' || k === 'P') st.print();
    else if (k === '+' || k === '=') setScale(clampScale(settings.get('helpFontScale')) + HV_STEP);
    else if (k === '-' || k === '_') setScale(clampScale(settings.get('helpFontScale')) - HV_STEP);
    else if (k === '0') setScale(100);
    else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  });
  applyScale(settings.get('helpFontScale'));
  render(first);
  guideWins[doc] = st;
  return ctx;
}

/** Help printing goes through the same independent print window (printing.js style sheet). */
async function printHelp(html, doc, lang = getLang()) {
  const { openDocPrint } = await import('../io/docPrint.js');
  openDocPrint(tIn(doc === 'tutorial' ? 'cmd.tutorial' : 'cmd.guide', lang), html, 'help/');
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

/** About — laid out as MyUMLMaker's (src/popup.js renderAbout): icon, name and version, tagline, description,
 *  then the build information table (an icon per row); Copy and Done. */
export async function aboutDialog() {
  const info = await appInfo();
  const appIcon = new URL('assets/icon.png', location.href).href;   // absolute: dialogs may be about:blank windows
  const date = info.buildTime ? new Date(info.buildTime * 1000).toLocaleString(getLang() === 'ko' ? 'ko-KR' : 'en-US') : '-';
  const rows = [
    ['info', t('about.version'), String(info.version || '1.0.0')],
    ['clock', t('about.buildDate'), date],
    ['link', t('about.commit'), info.commit || '-'],
    ['grid', t('about.target'), info.target || '-'],
    ['settings', t('about.profile'), info.profile || '-'],
    ['play', t('about.runtime'), info.web || !isDesktop ? t('about.webBuild') : `Tauri ${info.tauri || ''} · ${info.rustc || ''}`.trim()],
    ['monitor', t('about.platform'), `${info.os || platformName || '-'} / ${info.arch || '-'}`],
    ['user', t('about.author'), 'SHKWON(knix008@naver.com)'],
  ];
  const body = h('div', { class: 'about', 'data-testid': 'about', html:
    `<div class="about-top"><img class="about-icon" src="${appIcon}" alt="" draggable="false"><div class="about-text">`
    + `<div class="about-name">MyOfficeWorks <span class="about-version">v${escapeHtml(String(info.version || '1.0.0'))}</span></div>`
    + `<div class="about-tagline">${escapeHtml(t('about.tagline'))}</div><p class="about-description">${escapeHtml(t('about.description'))}</p></div></div>`
    + `<h3 class="about-section">${icon('settings')}<span>${escapeHtml(t('about.buildInfo'))}</span></h3>`
    + `<dl class="about-table">${rows.map(([ic, label, value]) => `<dt title="${escapeHtml(label)}">${icon(ic)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl>` });
  const text = ['MyOfficeWorks', ...rows.map(([, label, value]) => `${label}: ${value}`)].join('\n');
  openDialog({ id: 'about', title: t('about.title'), icon: 'info', size: 'l', className: 'about-box', body, buttons: [   // wide and low (user rule 2026-12-05)
    { label: t('about.copy'), icon: 'copy', action: async () => { try { await navigator.clipboard.writeText(text); toast(t('about.copied')); } catch { /* */ } return false; } },
    { label: t('about.done'), icon: 'check', primary: true, value: null },
  ] });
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
    // Inside MyOfficeWorks the welcome window is the start screen's only (Help › Welcome still opens this one).
    if (globalThis.__OFFICEWORKS__) return;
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
        h('div', { class: 'about-name', html: `MyOfficeWorks <span class="about-version">v1.0.0</span>` }),
        h('p', { class: 'about-description', text: t('tut.welcomeText') }))),
    h('ul', { class: 'welcome-list' }, point('lightbulb', 'tut.whereTutorial'), point('sample', 'tut.whereSamples'), point('help', 'tut.whereGuide')),
    h('label', { class: 'welcome-again', title: t('tut.showAtStartTip') }, show, h('span', { text: t('tut.showAtStart') })));
  openDialog({ id: 'welcome', title: t('tut.welcomeTitle'), icon: 'lightbulb', size: 'm', className: 'welcome-box', body, buttons: [
    { label: t('tut.later'), icon: 'close', left: true, value: null },
    { label: t('tut.sample'), icon: 'sample', action: () => { setTimeout(() => samplesDialog(), 80); } },
    { label: t('tut.start'), primary: true, icon: 'play', action: () => { setTimeout(() => import('./tour.js').then((m) => m.startTour()), 80); } },   // the guided tour, not the document
  ] });
}
export { ibtn };
