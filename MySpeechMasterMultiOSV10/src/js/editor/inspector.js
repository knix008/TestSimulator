// Right panel (inspector): Format · Animate · Slide · Document · AI.
import { store } from '../core/store.js';
import { t, L, getLang } from '../core/i18n.js';
import { uid, debounce, escapeHtml } from '../core/util.js';
import { resolveColor, LAYOUTS, THEME_COLOR_KEYS, SLIDE_SIZES, docStats, walkElements } from '../core/model.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { commonRunProp } from '../render/text.js';
import { chartSections } from '../charts/chartUi.js';   // package charts
import { SHAPES, shapeIconSvg } from '../render/shapes.js';
import { ANIM_EFFECTS, TRANSITIONS, DIRECTIONS, DIRECTIONAL } from '../show/effects.js';
import { icon } from './uiIcons.js';
import { h, section, row, numField, select, seg, check, ibtn, stepper, colorButton, fontSelect, liveFields } from './controls.js';
import { textFormat, paraFormat, run } from './commands.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import { layoutIcon } from './menus.js';
import { listFonts } from '../io/platform.js';
import { chartDataDialog, slideSizeDialog, linkDialog } from './insertDialogs.js';
import { linkSummary } from '../extras/links.js';   // package extras
import { onlineVideoSection } from '../extras/onlineVideo.js';   // package extras
import { pollSections } from '../online/pollUi.js';   // package online
import { addinSections } from '../online/addins.js';   // package online
import { diagramSection } from '../extras/diagramUi.js';   // package extras
import { renderAiPanel } from '../ai/aiPanel.js';
import { mediaSections, cameraSections, modelSections, slideMediaSections, documentMediaSections } from '../media/mediaInspector.js';   // package media
import { autoShowProperties, slidePropsPart, multiHint, objectStateSection, typeParts, initPaneTidy } from './inspectorExtra.js';   // package start
import { pictureSections } from '../pictures/picUI.js';   // package pictures
import { shapeStylesSection, shapeEffectsSection, textEffectsSection, textMoreSection, shapeToolsSection } from './textInspector.js';   // package text
import { equationSection } from './equationEditor.js';   // package text
import { animateTabParts, animPaneParts, transitionPanel, initAnimEditor } from './animPane.js';   // package show
import { zoomSection, dynamicBackgroundRows, defaultDynamicFill, actionSettingsDialog } from './showDialogs.js';   // package show
import { inkSections } from '../draw/inkInspector.js';   // package draw
import { backgroundOf, masterOf } from '../core/masters.js';   // package master
import { layoutGallery } from './masterView.js';   // package master
import { fillSectionFL, lineSectionFL, backgroundRowsFL } from './fillLinePane.js';   // package fillline
import { graphicsSection } from './graphicsPane.js';   // package fillline: SVG graphics
import { TM_PANES, mountPane as mountTmPane, tmFormatSections } from '../textmore/tmInit.js';   // package textmore
import { tableSections, worksheetSections } from '../tables/tablePane.js';   // package tables

let tab = 'format';
let fonts = [];
let selAnim = null;
const host = () => document.getElementById('inspector');

export async function initInspector() {
  fonts = await listFonts();
  const re = debounce(refreshInspector, 40);
  store.on('selection', re);
  store.on('selection', () => import('./ui.js').then(({ ui }) => autoShowProperties(ui, tab)));   // package start: selection shows its properties
  initPaneTidy();   // package start: even button rows in the Task Pane
  liveFields(document.getElementById('inspector'));   // every typed value applies at once (user rule 2026-12-04)
  store.on('slide', re);
  store.on('doc', re);
  // a change made from a field of the pane does not redraw the pane under the person typing — also not when
  // the change comes from leaving one field for another (the check runs when the redraw would, after focus moved);
  // the pane is redrawn once focus leaves it
  let pending = false;
  const typing = () => { const a = document.activeElement; return !!a && host()?.contains(a) && a.matches('input, textarea, select, [contenteditable="true"]'); };
  const reChange = debounce(() => { if (typing()) { pending = true; return; } pending = false; refreshInspector(); }, 40);
  store.on('change', (label) => { if (/undo/.test(label)) re(); else reChange(); });
  host()?.addEventListener('focusout', () => setTimeout(() => { if (pending && !host()?.contains(document.activeElement)) { pending = false; refreshInspector(); } }, 0));
  canvas.on('editStart', re); canvas.on('editEnd', re);
  refreshInspector();
}

export function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll('#right-tabs .panel-tab')) b.classList.toggle('active', b.dataset.tab === name);
  refreshInspector();
}

export function refreshInspector() {
  const el = host();
  if (!el) return;
  const titleEl = document.querySelector('#right-panel .panel-title');
  if (titleEl) titleEl.textContent = t('panel.taskPane');   // one umbrella title for every tab (package start)
  if (!store.doc) { el.innerHTML = ''; return; }
  if (tab === 'ai') { if (!el.querySelector('.ai-panel')) { el.innerHTML = ''; el.appendChild(renderAiPanel()); } return; }
  if (tab === 'review') { import('../proof/reviewPane.js').then((m) => { if (host() === el) m.mountReview(el); }); return; }   // package proof
  if (TM_PANES.includes(tab)) { if (!el.querySelector('.tm-pane')) el.innerHTML = ''; mountTmPane(tab, el); return; }   // package textmore: Reuse Slides, Styles, diagram graphic Text Pane
  // The pane keeps its scroll position (user rule: choosing something in it must not move the
  // contents up). The position is remembered per tab from the user's own scrolling and put back
  // after the redraw — again on the next frames, because sections added asynchronously (other
  // packages, galleries) make the pane tall enough only a moment later.
  // Design: the theme / variant / colour / font / effect / background galleries as cards (designfile/designPane.js)
  if (tab === 'design') {
    const keep = el.scrollTop;
    import('../designfile/designPane.js').then((m) => {
      if (host() !== el || tab !== 'design') return;
      el.innerHTML = '';
      el.append(...m.designTab(() => refreshInspector()).filter(Boolean));
      el.scrollTop = keep;
    });
    return;
  }
  keepScroll(el);
  const scroll = paneScroll[tab] ?? el.scrollTop;
  restoring = true;
  restoreTarget = scroll;
  el.innerHTML = '';
  const parts = tab === 'format' ? formatTab() : tab === 'animate' ? animateTab() : tab === 'animpane' ? animateTab() : tab === 'slide' ? slideTab() : documentTab();   // animpane: package show
  el.append(...parts.filter(Boolean));
  el.scrollTop = scroll;
  restoreApplied = el.scrollTop;
  const seq = ++restoreSeq;
  const again = () => { if (seq === restoreSeq && host() === el && Math.abs(el.scrollTop - scroll) > 1) { el.scrollTop = scroll; restoreApplied = el.scrollTop; } };
  requestAnimationFrame(() => { again(); requestAnimationFrame(again); });
  setTimeout(again, 120);
  setTimeout(() => { again(); if (seq === restoreSeq) restoring = false; }, 400);
}
const paneScroll = {};
let restoring = false, restoreSeq = 0, scrollWired = false, restoreTarget = 0, restoreApplied = 0;
function keepScroll(el) {
  if (scrollWired) return;
  scrollWired = true;
  // only the user's scrolling counts (wheel, scroll bar, keys); a redraw's own reset is ignored
  const mark = () => { restoring = false; restoreSeq++; };
  el.addEventListener('wheel', mark, { passive: true });
  el.addEventListener('pointerdown', (e) => { if (e.target === el) mark(); });
  el.addEventListener('keydown', (e) => { if (/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown)$/.test(e.key) && e.target === el) mark(); });
  el.addEventListener('scroll', () => {
    if (restoring) {
      // our own restore (or its clamp while the pane is still short) is ignored; any other scroll during the
      // restore window (a section scrolled into view, focus moving, the scroll bar) wins and is remembered —
      // before, the restore timers snapped it back, so a button moved away between pointing at it and the click
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      if (Math.abs(el.scrollTop - Math.min(restoreTarget, max)) <= 1 || Math.abs(el.scrollTop - restoreApplied) <= 1) return;
      mark();
    }
    paneScroll[tab] = el.scrollTop;
  }, { passive: true });
}

const sel = () => store.selected();
const upd = (label, fn, key) => ops.updateSel(label, fn, key);

// ───────────── Format ─────────────
function formatTab() {
  const els = sel();
  if (!els.length) return [h('div', { class: 'insp-empty', html: `${icon('format')}<br>${escapeHtml(t('i.noSelection'))}` }), ...slideQuickPart()];
  const e = els[0];
  const types = new Set(els.map((x) => x.type));
  const out = [];
  if (els.length === 1) out.push(section(t('i.name'), 'document', h('input', { type: 'text', value: e.name || '', onchange: (ev) => upd(t('i.name'), (x) => { x.name = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
  // a selected group: styles, fill, line and text show what its objects have and change all of them
  // (ops.updateSel hands formatting on a group to the objects inside it)
  const fe = els.flatMap((x) => ops.leavesOf(x));
  const ftypes = new Set(fe.map((x) => x.type));
  const f0 = fe.find((x) => ['shape', 'text', 'freeform'].includes(x.type)) || fe[0] || e;
  if (ftypes.has('shape') || ftypes.has('text') || ftypes.has('freeform')) out.push(shapeStylesSection(f0));   // package text
  if ([...ftypes].some((x) => ['shape', 'text', 'freeform'].includes(x))) out.push(fillSection(f0));
  if ([...ftypes].some((x) => ['shape', 'text', 'line', 'freeform', 'image'].includes(x))) out.push(lineSection(fe.find((x) => ['shape', 'text', 'line', 'freeform', 'image'].includes(x.type)) || f0));
  if (fe.some((x) => x.text) || canvas.editing || ftypes.has('table')) out.push(textSection(fe.find((x) => x.text) || e));
  if (fe.some((x) => x.text) || canvas.editing) { const te = fe.find((x) => x.text) || e; out.push(textMoreSection(te), h('div', { class: 'tx-effects-anchor' }), textEffectsSection(te)); }   // package text
  if (types.has('equation') && els.length === 1) out.push(equationSection(e));   // package text
  if (types.has('image')) out.push(...pictureSections(els.find((x) => x.type === 'image') || e, imageSection));   // package pictures
  if (types.has('image')) { const gs = graphicsSection(els.find((x) => x.type === 'image') || e, section); if (gs) out.push(gs); }   // package fillline
  if (types.has('table')) out.push(...tableSections(els.find((x) => x.type === 'table') || e));   // package tables (tables/tablePane.js)
  if (types.has('worksheet') && els.length === 1) out.push(...worksheetSections(e));   // package tables
  if (types.has('chart')) out.push(...chartSections(e));   // package charts: Chart Design · Chart Elements · Format
  if (types.has('media')) out.push(...mediaSections(e));   // media package
  if (types.has('camera') && els.length === 1) out.push(...cameraSections(e));
  if (types.has('model3d') && els.length === 1) out.push(...modelSections(e));
  if (types.has('icon')) out.push(section(t('i.color'), 'icons', row(t('i.color'), colorButton(e.color, (v) => upd(t('i.color'), (x) => { if (x.type === 'icon') x.color = v || 'theme:text'; }), { allowNone: false }))));
  if (types.has('shape') && els.length === 1) out.push(shapeSwapSection(e));
  if (types.has('zoom') && els.length === 1) out.push(zoomSection(e, { section }));   // package show
  if (types.has('onlineVideo') && els.length === 1) out.push(onlineVideoSection(e));   // package extras
  if (types.has('addin') && els.length === 1) out.push(...(e.addin === 'poll' ? pollSections(e) : addinSections(e)));   // package online
  if (els.length === 1 && diagramSection(e)) out.push(diagramSection(e));   // package extras
  out.push(...tmFormatSections());   // package textmore: Diagram Graphic Design
  if (types.has('ink')) out.push(...inkSections(els));   // package draw
  out.unshift(multiHint(els)); out.push(...typeParts(els, { fillSection, lineSection, shown: out }));   // package start
  if ([...types].some((x) => ['shape', 'freeform', 'text', 'image', 'icon'].includes(x))) out.push(shapeToolsSection(els));   // package text
  out.push(shapeEffectsSection(e), arrangeSection(e), objectStateSection(els), linkSection(e));
  return out;
}

const QUICK = [
  { fill: 'theme:accent1', line: null, text: '#ffffff' }, { fill: 'theme:accent2', line: null, text: '#ffffff' }, { fill: 'theme:accent3', line: null, text: '#ffffff' },
  { fill: 'theme:accent4', line: null, text: '#ffffff' }, { fill: 'theme:accent5', line: null, text: '#ffffff' }, { fill: 'theme:accent6', line: null, text: '#ffffff' },
  { fill: null, line: 'theme:accent1', text: 'theme:accent1' }, { fill: null, line: 'theme:accent2', text: 'theme:accent2' }, { fill: '#ffffff', line: 'theme:text', text: 'theme:text' },
  { fill: 'theme:text', line: null, text: 'theme:bg' }, { grad: ['theme:accent1', 'theme:accent5'], text: '#ffffff' }, { grad: ['theme:accent2', 'theme:accent4'], text: '#ffffff' },
];
function styleSection() {
  const theme = store.doc.theme;
  const grid = h('div', { class: 'style-swatches' });
  QUICK.forEach((q) => {
    const bg = q.grad ? `linear-gradient(135deg, ${resolveColor(q.grad[0], theme)}, ${resolveColor(q.grad[1], theme)})` : q.fill ? resolveColor(q.fill, theme) : 'transparent';
    const sw = h('div', { class: 'style-swatch', style: `background:${bg};color:${resolveColor(q.text, theme)};border:2px solid ${q.line ? resolveColor(q.line, theme) : 'transparent'}`, text: 'Aa' });
    sw.addEventListener('click', () => upd(t('i.shapeStyles'), (x) => {
      if (x.fill === undefined) return;
      x.fill = q.grad ? { type: 'gradient', kind: 'linear', angle: 135, stops: [{ pos: 0, color: q.grad[0] }, { pos: 1, color: q.grad[1] }] } : q.fill ? { type: 'solid', color: q.fill } : { type: 'none' };
      x.line = { ...(x.line || {}), color: q.line || x.line?.color || 'theme:text', width: q.line ? 3 : 0 };
      if (x.text) for (const p of x.text.paragraphs) for (const r of p.runs) r.color = q.text;
    }));
    grid.appendChild(sw);
  });
  return section(t('i.shapeStyles'), 'format', grid);
}

function fillSection(e) {
  return fillSectionFL(e, section);   // package fillline: Format Shape › Fill (every OOXML fill type)
}
function fillSectionBasic(e) {   // (before package fillline)
  const f = e.fill || { type: 'none' };
  const out = section(t('i.fill'), 'background', row(t('i.fill'), seg([
    { value: 'none', label: t('i.none') }, { value: 'solid', label: t('i.solid') }, { value: 'gradient', label: t('i.gradient') }, { value: 'image', label: t('i.picture') },
  ], f.type, (v) => setFillType(v))));
  if (f.type === 'solid') out.append(row(t('i.color'), colorButton(f.color, (v) => upd(t('i.fill'), (x) => { x.fill = v ? { type: 'solid', color: v } : { type: 'none' }; }))));
  if (f.type === 'gradient') {
    out.append(
      row(t('i.color'), colorButton(f.stops?.[0]?.color, (v) => upd(t('i.gradient'), (x) => { x.fill.stops[0].color = v || '#ffffff00'; }), { allowNone: false })),
      row(t('i.color2'), colorButton(f.stops?.at(-1)?.color, (v) => upd(t('i.gradient'), (x) => { x.fill.stops.at(-1).color = v || '#ffffff00'; }), { allowNone: false })),
      row(t('i.angle'), numField(f.angle ?? 90, { min: 0, max: 360, step: 15, unit: '°', onChange: (v) => upd(t('i.gradient'), (x) => { x.fill.angle = v; }, 'grad-angle') })),
      row('', seg([{ value: 'linear', label: t('i.linear') }, { value: 'radial', label: t('i.radial') }], f.kind || 'linear', (v) => upd(t('i.gradient'), (x) => { x.fill.kind = v; }))),
    );
  }
  if (f.type === 'image') out.append(row(t('i.picture'), ibtn('image', t('cmd.replaceImage'), () => import('../io/files.js').then((m) => m.pickImageForFill()))));
  return out;
}
function setFillType(v) {
  upd(t('i.fill'), (x) => {
    const cur = x.fill?.color || x.fill?.stops?.[0]?.color || 'theme:accent1';
    if (v === 'none') x.fill = { type: 'none' };
    else if (v === 'solid') x.fill = { type: 'solid', color: cur };
    else if (v === 'gradient') x.fill = { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: cur }, { pos: 1, color: 'theme:accent5' }] };
  });
  if (v === 'image') import('../io/files.js').then((m) => m.pickImageForFill());
}

function lineSection(e) {
  if (e.type !== 'image') return lineSectionFL(e, section);   // package fillline: Format Shape › Line
  const ln = e.line || { width: 0 };
  const out = section(t('i.line'), 'line',
    row(t('i.color'), colorButton(ln.width ? ln.color : null, (v) => upd(t('i.line'), (x) => { x.line = { ...(x.line || {}), color: v || x.line?.color || '#000000', width: v ? Math.max(1, x.line?.width || 0) : 0 }; }))),
    row(t('i.width'), numField(ln.width || 0, { min: 0, max: 100, step: 0.5, decimals: 1, unit: 'px', onChange: (v) => upd(t('i.width'), (x) => { x.line = { ...(x.line || { color: 'theme:text' }), width: v }; }, 'line-w') })),
    row(t('i.dash'), select(['solid', 'dash', 'dot', 'dashDot', 'longDash'].map((d) => ({ value: d, label: t(`dash.${d}`) })), ln.dash || 'solid', (v) => upd(t('i.dash'), (x) => { x.line = { ...(x.line || {}), dash: v }; }))),
  );
  if (e.type === 'line' || e.type === 'freeform') {
    const heads = ['none', 'arrow', 'triangle', 'stealth', 'oval', 'diamond'].map((d) => ({ value: d, label: t(`arrow.${d}`) }));
    out.append(row(t('i.head'), select(heads, ln.head || 'none', (v) => upd(t('i.head'), (x) => { x.line.head = v; }))), row(t('i.tail'), select(heads, ln.tail || 'none', (v) => upd(t('i.tail'), (x) => { x.line.tail = v; }))));
    if (e.type === 'line') out.append(row(t('cmd.line'), seg([{ value: 'straight', label: '—' }, { value: 'elbow', label: '┘' }, { value: 'curved', label: '∿' }], e.lineKind || 'straight', (v) => upd(t('cmd.line'), (x) => { x.lineKind = v; if (x.connector) x.connector.kind = v; }))));
  }
  return out;
}

function textSection(e) {
  const tb = e.text || e.rows?.[0]?.cells?.[0]?.text;
  const p0 = tb?.paragraphs?.[0] || {};
  const r = (k) => (tb ? commonRunProp(tb, k) : undefined);
  const out = section(t('i.text'), 'text');
  const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72, 88, 96, 120];
  // font, size, styles, colours, alignment and lists: the second tool bar (formatBar.js); the finer settings stay here
  if (p0.bullet?.type === 'num') out.append(row(t('cmd.numbering'), select(['1.', '1)', '(1)', 'a.', 'A.', 'i.', 'I.'].map((s) => ({ value: s, label: s })), p0.bullet.style, (v) => paraFormat({ bullet: { ...p0.bullet, style: v } }))));
  if (p0.bullet?.type === 'char') out.append(row(t('cmd.bullets'), select(['•', '◦', '▪', '–', '➢', '✓', '★', '◆', '→'].map((s) => ({ value: s, label: s })), p0.bullet.char, (v) => paraFormat({ bullet: { type: 'char', char: v } }))));
  out.append(
    row(t('i.spacing'), numField(p0.lineHeight ?? 1.15, { min: 0.5, max: 4, step: 0.05, decimals: 2, unit: '×', onChange: (v) => paraFormat({ lineHeight: v }) })),
    row(t('i.before'), numField(p0.spaceBefore ?? 0, { min: 0, max: 200, step: 2, unit: 'pt', onChange: (v) => paraFormat({ spaceBefore: v }) })),
    row(t('i.after'), numField(p0.spaceAfter ?? 0, { min: 0, max: 200, step: 2, unit: 'pt', onChange: (v) => paraFormat({ spaceAfter: v }) })),
    row('', h('div', { class: 'ibtn-row' },
      ibtn('', 'Aa', () => textFormat({ caps: !r('caps') }), { title: 'CAPS', cls: r('caps') ? 'on' : '' }),
      ibtn('shadow', '', () => textFormat({ shadow: !r('shadow') }), { title: t('i.shadow'), cls: r('shadow') ? 'on' : '' }),
      ibtn('artText', '', () => textFormat({ outline: r('outline') ? null : { width: 1.5, color: '#000000' } }), { title: 'Outline', cls: r('outline') ? 'on' : '' }))),
  );
  if (e.text) {
    out.append(
      row(t('i.autofit'), select([{ value: 'none', label: t('i.autofitNone') }, { value: 'shrink', label: t('i.autofitShrink') }, { value: 'resize', label: t('i.autofitResize') }], e.text.autofit || 'none', (v) => upd(t('i.autofit'), (x) => { if (x.text) { x.text.autofit = v; if (v !== 'shrink') delete x.text.fit; } }))),
      row(t('i.columns'), numField(e.text.columns || 1, { min: 1, max: 6, onChange: (v) => upd(t('i.columns'), (x) => { if (x.text) x.text.columns = v; }) })),
      row(t('i.inset'), numField(e.text.inset?.l ?? 10, { min: 0, max: 200, unit: 'px', onChange: (v) => upd(t('i.inset'), (x) => { if (x.text) x.text.inset = { l: v, r: v, t: Math.round(v * 0.6), b: Math.round(v * 0.6) }; }) })),
      row('', check(t('i.wrap'), e.text.wrap !== false, (v) => upd(t('i.wrap'), (x) => { if (x.text) x.text.wrap = v; }))),
    );
  }
  return out;
}
function tbtn(ic, labelKey, on) {
  const cmd = { bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strike', sup: 'sup', sub: 'sub', bullets: 'bullets', numbering: 'numbering', indent: 'indent', outdent: 'outdent' }[ic];
  return ibtn(ic, '', () => run(cmd), { title: t(labelKey), cls: on ? 'on' : '' });
}

function imageSection(e) {
  const f = e.filters || {};
  const fl = (key, label, min, max, def) => row(label, stepper(f[key] ?? def, { min, max, onChange: (v, { live }) => upd(label, (x) => { if (x.type === 'image') x.filters = { ...(x.filters || {}), [key]: v }; }, live ? `flt-${key}` : `flt-${key}`) }));
  return section(t('i.filters'), 'image',
    fl('brightness', t('i.brightness'), 0, 200, 100), fl('contrast', t('i.contrast'), 0, 200, 100), fl('saturate', t('i.saturation'), 0, 200, 100),
    fl('grayscale', t('i.grayscale'), 0, 100, 0), fl('sepia', t('i.sepia'), 0, 100, 0), fl('hue', t('i.hue'), 0, 360, 0), fl('blur', t('i.blur'), 0, 20, 0),
    row(t('i.cornerRadius'), numField(e.radius || 0, { min: 0, max: 1000, unit: 'px', onChange: (v) => upd(t('i.cornerRadius'), (x) => { x.radius = v; }) })),
    row(t('cmd.maskShape'), select([{ value: '', label: t('i.none') }, ...['ellipse', 'roundRect', 'triangle', 'diamond', 'hexagon', 'star5', 'heart', 'cloud', 'teardrop', 'octagon'].map((s) => ({ value: s, label: L(SHAPES.find((x) => x.id === s)) || s }))], e.mask || '', (v) => upd(t('cmd.maskShape'), (x) => { x.mask = v || null; }))),
    row('', h('div', { class: 'ibtn-row' }, ibtn('crop', t('cmd.crop'), () => run('crop')), ibtn('image', t('cmd.replaceImage'), () => run('replaceImage')),
      ibtn('refresh', t('cmd.resetImage'), () => upd(t('cmd.resetImage'), (x) => { x.filters = {}; x.crop = { l: 0, t: 0, r: 0, b: 0 }; x.mask = null; x.radius = 0; if (x.natW) { const k = x.w / x.natW; x.h = x.natH * k; } })))),
  );
}

function tableSection(e) {
  const st = e.style || {};
  const cell = canvas.editing?.cell || { r: 0, c: 0 };
  const T = (label, fn) => ops.updateEl(e.id, label, (x) => fn(x));
  const blankCell = (proto) => ({ text: { ...JSON.parse(JSON.stringify(proto.text)), paragraphs: [{ ...proto.text.paragraphs[0], runs: [{ ...proto.text.paragraphs[0].runs[0], text: '' }] }] }, fill: null, rowSpan: 1, colSpan: 1, merged: false });
  return section(t('i.table'), 'table',
    row('', check(t('i.header'), st.header, (v) => T(t('i.header'), (x) => { x.style.header = v; }))),
    row('', check(t('i.banded'), st.banded, (v) => T(t('i.banded'), (x) => { x.style.banded = v; }))),
    row('', check(t('i.firstCol'), st.firstCol, (v) => T(t('i.firstCol'), (x) => { x.style.firstCol = v; }))),
    row(t('i.color'), colorButton(st.accent || 'theme:accent1', (v) => T(t('i.color'), (x) => { x.style.accent = v || 'theme:accent1'; }), { allowNone: false })),
    row(t('i.border'), colorButton(st.borderColor || '#bfc5cc', (v) => T(t('i.border'), (x) => { x.style.borderColor = v || '#00000000'; })), numField(st.borderWidth ?? 1, { min: 0, max: 10, width: 90, onChange: (v) => T(t('i.border'), (x) => { x.style.borderWidth = v; }) })),
    row(t('i.cellFill'), colorButton(e.rows[cell.r]?.cells[cell.c]?.fill?.color || null, (v) => T(t('i.cellFill'), (x) => { x.rows[cell.r].cells[cell.c].fill = v ? { type: 'solid', color: v } : null; }))),
    h('div', { class: 'insp-grid2', style: 'margin-top:6px' },
      ibtn('plus', t('i.addRowAbove'), () => T(t('i.addRowAbove'), (x) => { const row = { h: x.rows[cell.r].h, cells: x.rows[cell.r].cells.map(blankCell) }; x.rows.splice(cell.r, 0, row); x.h += row.h; })),
      ibtn('plus', t('i.addRowBelow'), () => T(t('i.addRowBelow'), (x) => { const row = { h: x.rows[cell.r].h, cells: x.rows[cell.r].cells.map(blankCell) }; x.rows.splice(cell.r + 1, 0, row); x.h += row.h; })),
      ibtn('plus', t('i.addColLeft'), () => T(t('i.addColLeft'), (x) => { const w = x.cols[cell.c]; x.cols.splice(cell.c, 0, w); x.rows.forEach((r) => r.cells.splice(cell.c, 0, blankCell(r.cells[cell.c]))); x.w += w; })),
      ibtn('plus', t('i.addColRight'), () => T(t('i.addColRight'), (x) => { const w = x.cols[cell.c]; x.cols.splice(cell.c + 1, 0, w); x.rows.forEach((r) => r.cells.splice(cell.c + 1, 0, blankCell(r.cells[cell.c]))); x.w += w; })),
      ibtn('minus', t('i.delRow'), () => T(t('i.delRow'), (x) => { if (x.rows.length < 2) return; x.h -= x.rows[cell.r].h; x.rows.splice(cell.r, 1); })),
      ibtn('minus', t('i.delCol'), () => T(t('i.delCol'), (x) => { if (x.cols.length < 2) return; x.w -= x.cols[cell.c]; x.cols.splice(cell.c, 1); x.rows.forEach((r) => r.cells.splice(cell.c, 1)); })),
      ibtn('group', t('i.merge'), () => T(t('i.merge'), (x) => { const c = x.rows[cell.r].cells; if (cell.c + 1 >= c.length) return; const span = c[cell.c].colSpan || 1; if (cell.c + span >= c.length) return; c[cell.c + span].merged = true; c[cell.c].colSpan = span + 1; })),
      ibtn('ungroup', t('i.split'), () => T(t('i.split'), (x) => { const c = x.rows[cell.r].cells; const span = c[cell.c].colSpan || 1; for (let i = 1; i < span; i++) c[cell.c + i].merged = false; c[cell.c].colSpan = 1; })),
    ),
    h('div', { class: 'dlg-hint', style: 'margin-top:6px', text: `R${cell.r + 1} C${cell.c + 1}` }),
  );
}

function shapeSwapSection(e) {
  const btn = ibtn('', t('i.changeShape'), (ev) => {
    const items = SHAPES.map((s) => ({ label: L(s), icon: shapeIconSvg(s.id), action: () => upd(t('i.changeShape'), (x) => { if (x.type === 'shape') { x.shape = s.id; x.adj = null; } }) }));
    const r = ev.currentTarget.getBoundingClientRect();
    ContextMenu.show(r.left, r.bottom + 2, items);
  });
  btn.innerHTML = `${shapeIconSvg(e.shape)}<span>${escapeHtml(t('i.changeShape'))}</span>`;
  return section(t('i.shape'), 'shape', row(t('i.shape'), btn));
}

function effectsSection(e) {
  const sh = e.shadow;
  const out = section(t('i.effects'), 'shadow',
    row(t('i.opacity'), stepper(Math.round((e.opacity ?? 1) * 100), { min: 0, max: 100, unit: '%', onChange: (v) => upd(t('i.opacity'), (x) => { x.opacity = v / 100; }, 'opacity') })),
    row('', check(t('i.shadow'), !!sh, (v) => upd(t('i.shadow'), (x) => { x.shadow = v ? { color: '#00000066', blur: 12, dx: 4, dy: 6 } : null; }))),
  );
  if (sh) out.append(
    row(t('i.color'), colorButton(sh.color, (v) => upd(t('i.shadow'), (x) => { x.shadow.color = v || '#00000066'; }), { allowNone: false })),
    row(t('i.blur'), numField(sh.blur, { min: 0, max: 100, unit: 'px', onChange: (v) => upd(t('i.shadow'), (x) => { x.shadow.blur = v; }, 'sh-blur') })),
    row(t('i.offset'), numField(sh.dy, { min: -100, max: 100, unit: 'px', onChange: (v) => upd(t('i.shadow'), (x) => { x.shadow.dy = v; x.shadow.dx = Math.round(v * 0.66); }, 'sh-off') })),
  );
  out.append(row('', check(t('i.reflection'), !!e.reflection, (v) => upd(t('i.reflection'), (x) => { x.reflection = v ? { opacity: 0.35, gap: 2, size: 40 } : null; }))));
  return out;
}

function arrangeSection(e) {
  const P = (k) => (v) => upd(t('i.position'), (x) => {
    if (x.type === 'group' && (k === 'x' || k === 'y')) ops.moveEl(x, k === 'x' ? v - x.x : 0, k === 'y' ? v - x.y : 0);
    else if (k === 'w' && x.keepRatio) { x.h = x.h * (v / x.w); x.w = v; }
    else x[k] = v;
  });
  return section(t('i.arrange'), 'front',
    h('div', { class: 'insp-grid2' },
      numField(Math.round(e.x), { label: 'X', onChange: P('x') }), numField(Math.round(e.y), { label: 'Y', onChange: P('y') }),
      numField(Math.round(e.w), { label: 'W', min: 1, onChange: P('w') }), numField(Math.round(e.h), { label: 'H', min: 0, onChange: P('h') })),
    row(t('i.rotation'), numField(Math.round(e.rot || 0), { min: -360, max: 360, step: 15, unit: '°', onChange: (v) => upd(t('i.rotation'), (x) => { x.rot = ((v % 360) + 360) % 360; }) })),
    row('', check(t('i.keepRatio'), !!e.keepRatio, (v) => upd(t('i.keepRatio'), (x) => { x.keepRatio = v; }))),
    h('div', { class: 'ibtn-row', style: 'margin-top:6px' }, ...['front', 'forward', 'backward', 'back', 'flipH', 'flipV', 'group', 'ungroup', 'lock'].map((c) => cmdBtn(c))),
    h('div', { class: 'ibtn-row', style: 'margin-top:4px' }, ...['alignL', 'alignC', 'alignR', 'alignT', 'alignM', 'alignB', 'distH', 'distV'].map((c) => cmdBtn(c))),
  );
}
function cmdBtn(id) {
  return ibtn(({ front: 'front', forward: 'forward', backward: 'backward', back: 'back', flipH: 'flipH', flipV: 'flipV', group: 'group', ungroup: 'ungroup', lock: 'lock', alignL: 'alignL', alignC: 'alignC', alignR: 'alignR', alignT: 'alignT', alignM: 'alignM', alignB: 'alignB', distH: 'distH', distV: 'distV' })[id], '', () => run(id), { title: t(`cmd.${id}`) });
}

function linkSection(e) {
  const l = e.link;
  return section(t('i.link'), 'link', row(t('i.link'), h('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px', text: l ? linkSummary(e) : t('i.none'), title: l?.tip || '' }), ibtn('link', '', () => linkDialog(), { title: t('cmd.link') }), ibtn('action', '', () => actionSettingsDialog(e.id), { title: t('cmd.actionSettings') })));   // action: package show
}

// ───────────── Animate ─────────────
function animateTab() { initAnimEditor(); return animateTabParts(); }   // package show: galleries, timing, transitions (editor/animPane.js)

// ───────────── Slide ─────────────
function slideQuickPart() { return slidePropsPart(backgroundSection); }   // package start
function slideTab() {
  const s = store.slide;
  const out = [];
  if (!s.isMaster) {
    const grid = h('div', { class: 'layout-grid' });
    for (const l of LAYOUTS) {
      const it = h('div', { class: `layout-item${s.layout === l.id ? ' on' : ''}`, html: `${layoutIcon(l.id).replace('<svg ', '<svg width="100%" ')}<span>${escapeHtml(L(l))}</span>` });
      it.addEventListener('click', () => ops.setLayout(l.id));
      grid.appendChild(it);
    }
    out.push(section(t('i.layout'), 'layout', store.doc.masters ? layoutGallery(s, (l, m) => ops.setLayout(l, [s.id], m)) : grid, h('div', { class: 'ibtn-row', style: 'margin-top:6px' }, ibtn('refresh', t('cmd.resetSlide'), () => run('resetSlide')))));
  }
  out.push(backgroundSection(s));
  if (!s.isMaster) {
    out.push(transitionSection());
    out.push(section(t('menu.slide'), 'slide',
      row('', check(t('i.hiddenSlide'), s.hidden, () => ops.toggleHidden([s.id]))),
      row('', check(t('i.hideMaster'), s.hideMaster, (v) => ops.setSlideProp((x) => { x.hideMaster = v; }))),
    ));
  }
  out.push(...slideMediaSections(s));   // media package: recorded narration / timings
  return out;
}

export function backgroundSection(s, { forDialog = false } = {}) {
  const bg = s.background;
  const doc = store.doc;
  const B = (label, fn) => {
    if (s.isMaster) store.change(label, () => { fn(s); });   // package master: the master or layout shown (store.masterSlide)
    else ops.setSlideProp((x) => fn(x), label, [s.id]);
  };
  const out = section(t('i.background'), 'background');
  out.append(row('', check(t('i.useMasterBg'), !bg, (v) => B(t('i.background'), (x) => { x.background = v ? null : JSON.parse(JSON.stringify(backgroundOf(doc, { ...s, background: null }) || doc.theme.background)); }))));
  if (bg) out.append(...backgroundRowsFL(s, bg, B, { dynamicRows: dynamicBackgroundRows, defaultDynamic: defaultDynamicFill }));   // package fillline: Format Background
  if (bg && false) {
    out.append(row(t('i.fill'), seg([{ value: 'solid', label: t('i.solid') }, { value: 'gradient', label: t('i.gradient') }, { value: 'image', label: t('i.picture') }, { value: 'dynamic', label: t('dyn.title') }], bg.type, (v) => {
      if (v === 'image') { import('../io/files.js').then((m) => m.pickImageForBackground(s)); return; }
      if (v === 'dynamic') { B(t('i.background'), (x) => { x.background = defaultDynamicFill(); }); return; }   // package show: dynamic backgrounds
      B(t('i.background'), (x) => { const c = x.background.color || x.background.stops?.[0]?.color || '#ffffff'; x.background = v === 'solid' ? { type: 'solid', color: c } : { type: 'gradient', kind: 'linear', angle: 135, stops: [{ pos: 0, color: c }, { pos: 1, color: 'theme:accent1' }] }; });
    })));
    if (bg.type === 'solid') out.append(row(t('i.color'), colorButton(bg.color, (v) => B(t('i.background'), (x) => { x.background.color = v || '#ffffff'; }), { allowNone: false })));
    if (bg.type === 'dynamic') out.append(...dynamicBackgroundRows(bg, B));   // package show
    if (bg.type === 'gradient') out.append(
      row(t('i.color'), colorButton(bg.stops[0].color, (v) => B(t('i.background'), (x) => { x.background.stops[0].color = v; }), { allowNone: false })),
      row(t('i.color2'), colorButton(bg.stops.at(-1).color, (v) => B(t('i.background'), (x) => { x.background.stops.at(-1).color = v; }), { allowNone: false })),
      row(t('i.angle'), numField(bg.angle ?? 135, { min: 0, max: 360, step: 15, unit: '°', onChange: (v) => B(t('i.background'), (x) => { x.background.angle = v; }) })),
      row('', seg([{ value: 'linear', label: t('i.linear') }, { value: 'radial', label: t('i.radial') }], bg.kind || 'linear', (v) => B(t('i.background'), (x) => { x.background.kind = v; }))));
    if (bg.type === 'image') out.append(row(t('i.picture'), ibtn('image', t('cmd.replaceImage'), () => import('../io/files.js').then((m) => m.pickImageForBackground(s)))),
      row('', seg([{ value: 'cover', label: 'Cover' }, { value: 'stretch', label: 'Stretch' }, { value: 'tile', label: 'Tile' }], bg.mode || 'cover', (v) => B(t('i.background'), (x) => { x.background.mode = v; }))));
  }
  if (!s.isMaster && !forDialog) out.append(h('div', { class: 'ibtn-row', style: 'margin-top:6px' }, ibtn('check', t('i.applyAll'), () => store.change(t('i.applyAll'), (d) => { for (const x of d.slides) x.background = s.background ? JSON.parse(JSON.stringify(s.background)) : null; }))));
  return out;
}

function transitionSection() { return transitionPanel(); }   // package show: every transition (editor/animPane.js)

// ───────────── Document ─────────────
function documentTab() {
  const d = store.doc;
  const out = [];
  const cards = h('div', { class: 'theme-cards' });
  for (const th of DECK_THEMES) {
    const bg = th.background.type === 'gradient' ? `linear-gradient(${th.background.angle ?? 135}deg, ${th.background.stops.map((s) => s.color).join(',')})` : th.background.color || th.colors.bg;
    const c = h('div', { class: `theme-card${d.theme.id === th.id ? ' on' : ''}`, title: L(th), html: `<div class="tc-prev" style="background:${bg}"><div class="tc-t" style="color:${th.colors.title};font-family:${escapeHtml(th.fonts.heading)}">Aa 가나</div><div class="tc-bar">${['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((k) => `<i style="background:${th.colors[k]}"></i>`).join('')}</div></div><div class="tc-name">${escapeHtml(L(th))}</div>` });
    c.addEventListener('click', () => ops.setDeckTheme(th.id));
    cards.appendChild(c);
  }
  out.push(section(t('i.theme'), 'theme', cards));
  // colours & fonts of this document's theme
  const tc = section(t('i.themeColors'), 'theme');
  for (const k of THEME_COLOR_KEYS) tc.append(row(k, colorButton(d.theme.colors[k], (v) => store.change(t('i.themeColors'), (doc) => { doc.theme.colors[k] = v; }), { allowNone: false, allowTheme: false })));
  tc.append(row(t('i.heading'), fontSelect(d.theme.fonts.heading, fonts, (v) => store.change(t('i.themeFonts'), (doc) => { doc.theme.fonts.heading = v || 'sans-serif'; }))),
    row(t('i.body'), fontSelect(d.theme.fonts.body, fonts, (v) => store.change(t('i.themeFonts'), (doc) => { doc.theme.fonts.body = v || 'sans-serif'; }))));
  out.push(tc);
  out.push(section(t('i.slideSize'), 'sizeSlide', row(t('i.slideSize'), h('span', { style: 'flex:1;font-size:12px', text: `${d.size.preset || 'custom'} · ${d.size.w}×${d.size.h}` }), ibtn('sizeSlide', '', () => slideSizeDialog(), { title: t('cmd.slideSize') }))));
  out.push(section(t('i.docInfo'), 'document',
    row(t('i.title'), h('input', { type: 'text', value: d.title || '', onchange: (ev) => store.change(t('i.title'), (doc) => { doc.title = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })),
    row(t('i.author'), h('input', { type: 'text', value: d.author || '', onchange: (ev) => store.change(t('i.author'), (doc) => { doc.author = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })),
  ));
  out.push(section(t('i.showSettings'), 'play',
    row('', check(t('i.loopShow'), d.settings.loop, (v) => store.change(t('i.showSettings'), (doc) => { doc.settings.loop = v; }))),
    row('', check(t('i.kiosk'), d.settings.kiosk, (v) => store.change(t('i.showSettings'), (doc) => { doc.settings.kiosk = v; }))),
    row('', check(t('set.showPresenter'), d.settings.usePresenter !== false, (v) => store.change(t('i.showSettings'), (doc) => { doc.settings.usePresenter = v; }))),
  ));
  const st = docStats(d);
  out.push(section(t('i.stats'), 'chart', h('div', { class: 'dlg-hint', html: Object.entries(st).map(([k, v]) => `${escapeHtml(k)}: <b>${v}</b>`).join(' · ') })));
  out.push(...documentMediaSections(d));   // media package: soundtrack, recordings
  void walkElements; void SLIDE_SIZES; void getLang;
  return out;
}
