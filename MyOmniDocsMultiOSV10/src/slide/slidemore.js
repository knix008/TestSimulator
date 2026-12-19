// More of the presentation's commands: diagrams, the master's drawing, sections, comments, sound and video,
// action buttons and zooms, motion paths and the animation pane, the presenter's view, rehearsed timings,
// pictures and video of the slides, handouts, headers and footers, equations, icons, table styles, a chart's
// data sheet, photo albums, slides from other files, the sorter and outline views, the grid and guides.
// A dialog command run with `{ values }` (the checks, scripts) takes them instead of asking.
import { slideHtml, SLIDE_CSS, todayText, plainText, slideTitle, fitText, prepareShapes } from './render.js';
import { runSlideshow } from './slideshow.js';
import { trimPlayer } from './clip.js';
import { newId, walk } from './slideeditor.js';
import { section, row, select, toggle, num, actions, empty } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { PRESETS } from '../ui/equationwindow.js';
import { showMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon, hasIcon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const CATEGORIES = ['list', 'process', 'cycle', 'hierarchy', 'relationship', 'matrix', 'pyramid'];
const CATEGORY_ICONS = { list: 'slDgList', process: 'slDgProcess', cycle: 'slDgCycle', hierarchy: 'slDgHierarchy', relationship: 'slDgRelationship', matrix: 'slDgMatrix', pyramid: 'slDgPyramid' };
const DIAGRAM_COLORS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'colorful', 'dark', 'light'];
const DIAGRAM_STYLES = ['flat', 'subtle', 'intense', 'outline', 'gradient'];
const ACTIONS = [['#next', 'actionButtonForwardNext'], ['#prev', 'actionButtonBackPrevious'], ['#first', 'actionButtonBeginning'], ['#last', 'actionButtonEnd'], ['#end', 'actionButtonReturn'], ['#home', 'actionButtonHome']];
const MOTION = {
  right: 'M0 0 L240 0', left: 'M0 0 L-240 0', down: 'M0 0 L0 160', up: 'M0 0 L0 -160',
  diagonal: 'M0 0 L200 120', arc: 'M0 0 C60 -140 200 -140 260 0', circle: 'M0 0 C0 -80 160 -80 160 0 C160 80 0 80 0 0',
  zigzag: 'M0 0 L50 -40 L100 0 L150 -40 L200 0', wave: 'M0 0 C40 -60 80 -60 120 0 C160 60 200 60 240 0',
};
const TABLE_STYLES = ['medium2-accent1', 'medium2-accent2', 'medium2-accent3', 'medium2-accent4', 'medium2-accent5', 'medium2-accent6', 'medium2-accent0', 'light1-accent1', 'light1-accent2', 'light1-accent3', 'light1-accent4', 'light1-accent5', 'light1-accent6', 'none'];
const GALLERY_ICONS = ['home', 'user', 'star', 'slIcHeart', 'check', 'clock', 'calendar', 'slIcMail', 'slIcPhone', 'globe', 'lock', 'key', 'search', 'gear', 'chartIcon', 'bulb', 'flag', 'slIcBell', 'slIcCamera', 'picture', 'slIcMusic', 'slIcCloud', 'comment', 'hyperlink', 'tag', 'info', 'warning', 'question', 'folder', 'file', 'slIcShield', 'slIcRocket', 'slIcTarget', 'slIcTrophy', 'slIcGift', 'slIcCart', 'money', 'slIcPin', 'sun', 'moon', 'slIcLeaf', 'slIcPlane', 'database', 'server', 'hourglass', 'percent', 'sparkles', 'eye'];
const MEDIA_EXT = { video: ['mp4', 'webm', 'ogv', 'mov', 'm4v'], audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'weba'] };
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', weba: 'audio/webm' };
const extOf = (name) => String(name ?? '').split('.').pop().toLowerCase();
/** The values a dialog command was run with (`{ values }`), else null. */
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);

/** A slide drawn as a PNG (data URL): its HTML in an SVG picture, drawn on a canvas. */
export async function slidePng(pres, slide, number, width = 1280) {
  const height = Math.round((width * pres.height) / pres.width);
  const host = document.createElement('div');
  host.innerHTML = slideHtml(pres, slide, width, { number });
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px`;
  document.body.append(host);
  fitText(host);
  const xhtml = new XMLSerializer().serializeToString(host.firstElementChild);
  host.remove();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px"><style>${SLIDE_CSS.replace(/</g, '&lt;')}</style>${xhtml}</div></foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode().catch(() => new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, width, height);
  try { g.drawImage(img, 0, 0, width, height); } catch { /* an empty picture */ }
  return canvas.toDataURL('image/png');
}

const base64Of = (dataUrl) => String(dataUrl).slice(String(dataUrl).indexOf(',') + 1);
const blobBase64 = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(base64Of(r.result)); r.onerror = reject; r.readAsDataURL(blob); });
const loadImage = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src; });

/** The slides as a WebM video (each `seconds` long, or its own timing; a short fade between). */
export async function slidesVideo(pres, { seconds = 3, width = 1280, fps = 30 } = {}) {
  if (typeof MediaRecorder === 'undefined') return null;
  const height = Math.round((width * pres.height) / pres.width / 2) * 2;
  const list = pres.slides.map((s, i) => ({ s, i })).filter(({ s }) => !s.hidden);
  const frames = [];
  for (const { s, i } of list) frames.push({ img: await loadImage(await slidePng(pres, s, i + 1, width)), secs: s.transition?.advanceAfter > 0 ? s.transition.advanceAfter : seconds });
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  const stream = canvas.captureStream(fps);
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const stopped = new Promise((resolve) => { rec.onstop = resolve; });
  const draw = (img, alpha = 1) => { g.globalAlpha = alpha; if (img) g.drawImage(img, 0, 0, width, height); else { g.fillStyle = '#000'; g.fillRect(0, 0, width, height); } g.globalAlpha = 1; };
  draw(frames[0]?.img);
  rec.start();
  const fade = 0.4;
  for (let k = 0; k < frames.length; k += 1) {
    const { img, secs } = frames[k];
    const t0 = performance.now();
    const total = Math.max(0.2, secs) * 1000;
    await new Promise((resolve) => {
      const tick = () => {
        const tt = performance.now() - t0;
        draw(frames[k - 1]?.img ?? img);
        draw(img, k > 0 ? Math.min(1, tt / (fade * 1000)) : 1);
        stream.getVideoTracks()[0]?.requestFrame?.();
        if (tt >= total) resolve(); else setTimeout(tick, 1000 / fps);
      };
      tick();
    });
  }
  rec.stop();
  await stopped;
  return new Blob(chunks, { type: 'video/webm' });
}

export function slideMore(app, { ed, has, hasSel, C, panelState, dataUrl, chartDialog, keepInk }) {
  const lang = () => getLanguage();
  const sel = () => ed()?.selected[0];
  const isDiagram = () => hasSel() && sel()?.type === 'diagram';
  const author = () => (typeof app.author === 'function' ? app.author() : app.author) || t('slide.comment.author');
  let layoutInfo = null;
  async function diagramLayouts() {
    if (!layoutInfo) layoutInfo = await app.core('slide.diagramLayouts', {}).catch(() => ({ layouts: [], colors: DIAGRAM_COLORS, styles: DIAGRAM_STYLES }));
    return layoutInfo;
  }

  // ───────────────────────── diagrams

  /** The diagram's shapes laid out again in its box (after its outline, layout or look changed). */
  async function layoutDiagram(e, el, patch = null) {
    const d = { ...clone(el.diagram ?? {}), ...(patch ?? {}) };
    const children = await app.core('slide.layoutDiagram', { diagram: d, x: el.x, y: el.y, w: el.w, h: el.h, theme: e.pres.theme, lang: lang(), id: newId('d') });
    return { diagram: d, children };
  }
  async function updateDiagram(label, patch, target = sel()) {
    const e = ed();
    if (!e || target?.type !== 'diagram') return;
    const id = target.id;
    const fresh = await layoutDiagram(e, target, patch);
    e.change(label, () => { const x = e.find(id); if (x) { x.diagram = fresh.diagram; x.children = fresh.children; } });
    e.select(id);
  }
  async function insertDiagram(layout, colors = 'accent1', style = 'flat') {
    const e = ed();
    const sample = await app.core('slide.diagramSample', { layout, lang: lang() });
    const w = Math.min(e.pres.width - 120, 640); const h = Math.min(e.pres.height - 140, 360);
    const box = { x: (e.pres.width - w) / 2, y: (e.pres.height - h) / 2 + 20, w, h };
    const { diagram, children } = await layoutDiagram(e, { ...box, diagram: { ...sample, colors, style } });
    return e.insert({ type: 'diagram', ...box, diagram, children, name: t(`slide.dg.${layout}`, null, layout) }, { label: 'diagram' });
  }
  async function diagramGallery(arg) {
    const v = given(arg);
    if (v) { await insertDiagram(v.layout ?? 'basicBlockList', v.colors, v.style); return; }
    const info = await diagramLayouts();
    const tiles = (cat) => info.layouts.filter((l) => l.category === cat).map((l, i) => `<button type="button" class="dg-tile ${cat === 'list' && i === 0 ? 'active' : ''}" data-layout="${l.id}" title="${escapeHtml(t(`slide.dg.${l.id}`, null, l.id))}">${icon(CATEGORY_ICONS[cat])}<span>${escapeHtml(t(`slide.dg.${l.id}`, null, l.id))}</span></button>`).join('');
    const picked = await bodyDialog({
      title: t('slide.diagram'), glyph: 'slDiagram', width: 720,
      body: `<div class="dg-gallery">${CATEGORIES.map((cat) => `<div class="dg-cat"><h4>${icon(CATEGORY_ICONS[cat])}<span>${escapeHtml(t(`slide.dgCat.${cat}`))}</span></h4><div class="dg-tiles">${tiles(cat)}</div></div>`).join('')}</div>${formRows([
        formRow('slDiagramColors', t('slide.dgColors'), `<select data-dg="colors">${DIAGRAM_COLORS.map((c) => opt(c, t(`slide.dgColor.${c}`), 'accent1')).join('')}</select>`),
        formRow('slShapes', t('slide.dgStyle'), `<select data-dg="style">${DIAGRAM_STYLES.map((c) => opt(c, t(`slide.dgLook.${c}`), 'flat')).join('')}</select>`),
      ], 140)}`,
      onMount: (box) => {
        box.addEventListener('click', (event) => { const b = event.target.closest('[data-layout]'); if (!b) return; box.querySelectorAll('.dg-tile').forEach((x) => x.classList.toggle('active', x === b)); });
        box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-layout]')) box.closest('.popup')?.querySelector('[data-dialog-button="ok"]')?.click(); });
      },
      read: (box) => ({ layout: box.querySelector('.dg-tile.active')?.dataset.layout ?? 'basicBlockList', colors: box.querySelector('[data-dg="colors"]').value, style: box.querySelector('[data-dg="style"]').value }),
    });
    if (picked) await insertDiagram(picked.layout, picked.colors, picked.style);
  }
  async function diagramLayoutMenu(anchor) {
    const info = await diagramLayouts();
    const current = sel()?.diagram?.layout;
    showMenu(CATEGORIES.map((cat) => ({ label: t(`slide.dgCat.${cat}`), icon: CATEGORY_ICONS[cat], items: info.layouts.filter((l) => l.category === cat).map((l) => ({ label: t(`slide.dg.${l.id}`, null, l.id), icon: CATEGORY_ICONS[cat], checked: l.id === current ? true : undefined, run: () => updateDiagram('diagramLayout', { layout: l.id }) })) })), anchor);
  }
  function diagramLookMenu(anchor) {
    const d = sel()?.diagram ?? {};
    showMenu([
      { label: t('slide.dgColors'), icon: 'slDiagramColors', items: DIAGRAM_COLORS.map((c) => ({ label: t(`slide.dgColor.${c}`), icon: 'fillColor', checked: d.colors === c ? true : undefined, run: () => updateDiagram('diagramColors', { colors: c }) })) },
      { label: t('slide.dgStyle'), icon: 'slShapes', items: DIAGRAM_STYLES.map((c) => ({ label: t(`slide.dgLook.${c}`), icon: 'slShapes', checked: d.style === c ? true : undefined, run: () => updateDiagram('diagramColors', { style: c }) })) },
    ], anchor);
  }
  /** The text pane: one line a node, Tab / Shift+Tab for the level. */
  async function diagramTextPane(arg, target = sel()) {
    if (target?.type !== 'diagram') return;
    const v = given(arg);
    let textValue = v?.text;
    if (textValue === undefined) {
      const current = await app.core('slide.diagramText', { diagram: target.diagram });
      textValue = await bodyDialog({
        title: t('slide.diagramText'), glyph: 'slDiagramText', width: 520,
        body: `<p class="dialog-note">${escapeHtml(t('slide.dgTextHelp'))}</p><textarea class="outline-text dg-text" data-dg="text" rows="12">${escapeHtml(current)}</textarea>`,
        onMount: (box) => {
          const area = box.querySelector('textarea');
          area.spellcheck = Boolean(app.spellcheck?.());
          area.addEventListener('keydown', (event) => {
            if (event.key !== 'Tab') return;
            event.preventDefault();
            const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
            if (event.shiftKey) { if (area.value[start] === '\t') area.setRangeText('', start, start + 1, 'end'); } else area.setRangeText('\t', start, start, 'end');
          });
        },
        read: (box) => box.querySelector('[data-dg="text"]').value,
      });
    }
    if (textValue === null || textValue === undefined) return;
    const nodes = await app.core('slide.diagramFromText', { text: textValue });
    if (!nodes.length) return;
    await updateDiagram('diagramText', { nodes }, target);
  }
  /** Node commands act on the node last clicked in the diagram (else the last node). */
  function nodeOp(op) {
    const e = ed(); const el = sel();
    if (el?.type !== 'diagram') return;
    const nodes = clone(el.diagram?.nodes ?? []);
    let i = e.diagramNode >= 0 && e.diagramNode < nodes.length ? e.diagramNode : nodes.length - 1;
    const node = nodes[i] ?? { text: '', level: 0 };
    if (op === 'add') { nodes.splice(i + 1, 0, { text: t('slide.dgNewNode'), level: node.level ?? 0 }); i += 1; }
    else if (op === 'delete') { if (nodes.length <= 1) return; nodes.splice(i, 1); i = Math.min(i, nodes.length - 1); }
    else if (op === 'promote') { if (!node.level) return; node.level -= 1; }
    else if (op === 'demote') { const prev = nodes[i - 1]; if (!prev || (node.level ?? 0) > (prev.level ?? 0)) return; node.level = (node.level ?? 0) + 1; }
    e.diagramNode = i;
    return updateDiagram(`diagram.${op}`, { nodes });
  }

  // ───────────────────────── sections, comments

  const sectionAt = (e) => { const list = (e.pres.sections ?? []).filter((s) => s.start <= e.index).sort((a, b) => b.start - a.start); return list[0] ?? null; };
  async function addSection(arg) {
    const e = ed();
    const v = given(arg) ?? await formDialog({ title: t('slide.addSection'), icon: 'slSectionAdd', fields: [{ id: 'name', label: t('slide.sectionName'), icon: 'tag', value: t('slide.sectionDefault'), autofocus: true }] });
    if (!v) return;
    e.change('section', () => {
      const list = (e.pres.sections ?? []).filter((s) => s.start !== e.index);
      list.push({ name: v.name || t('slide.sectionDefault'), start: e.index });
      e.pres.sections = list.sort((a, b) => a.start - b.start);
    });
    app.renderPanels('left');
  }
  async function renameSection(arg) {
    const e = ed();
    const s = sectionAt(e);
    if (!s) return;
    const v = given(arg) ?? await formDialog({ title: t('slide.renameSection'), icon: 'slSectionRename', fields: [{ id: 'name', label: t('slide.sectionName'), icon: 'tag', value: s.name, autofocus: true }] });
    if (!v?.name) return;
    e.change('section', () => { const x = e.pres.sections.find((y) => y.start === s.start); if (x) x.name = v.name; });
    app.renderPanels('left');
  }
  function removeSection() {
    const e = ed();
    const s = sectionAt(e);
    if (!s) return;
    e.change('section', () => { e.pres.sections = e.pres.sections.filter((x) => x.start !== s.start); });
    app.renderPanels('left');
  }
  async function addComment(arg) {
    const e = ed();
    const v = given(arg) ?? await formDialog({ title: t('slide.comment'), icon: 'slComment', fields: [{ id: 'text', label: t('slide.commentText'), icon: 'slComment', value: '', autofocus: true }] });
    if (!v?.text) return;
    const name = author();
    const box = e.selected[0];
    const at = box ? { x: Math.min(e.pres.width - 20, box.x + box.w), y: Math.max(0, box.y - 10) } : { x: 12 + (e.slide.comments?.length ?? 0) * 24, y: 12 };
    e.change('comment', () => {
      e.slide.comments = [...(e.slide.comments ?? []), { id: newId('c'), author: name, initials: name.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase(), text: v.text, date: new Date().toISOString().slice(0, 19), ...at }];
    });
    panelState.right = 'comments';
    app.showPanel('right');
    app.renderPanels('right');
  }

  // ───────────────────────── sound, video, links, zooms

  async function insertMedia(kind, arg) {
    const e = ed();
    let file = given(arg);
    if (!file) file = await app.chooseFile(MEDIA_EXT[kind]);
    if (!file?.data) return;
    const mime = MIME[extOf(file.name)] ?? (kind === 'audio' ? 'audio/mpeg' : 'video/mp4');
    const size = kind === 'audio' ? { w: 64, h: 64 } : { w: 480, h: 270 };
    return e.insert({ type: 'media', ...size, name: file.name, src: `data:${mime};base64,${file.data}`, media: { kind, mime, autoplay: false, loop: false } }, { label: kind });
  }
  function actionButtonMenu(anchor) {
    showMenu(ACTIONS.map(([link, shape]) => ({ label: t(`slide.action.${link.slice(1)}`), icon: 'slActionButton', run: () => insertActionButton(link, shape) })), anchor);
  }
  function insertActionButton(link, shape) {
    const e = ed();
    const theme = e.pres.theme?.colors ?? {};
    const at = (e.slide.elements.filter((x) => x.shape?.startsWith('actionButton')).length);
    return e.insert({ type: 'shape', shape, x: e.pres.width - 70 - at * 56, y: e.pres.height - 66, w: 48, h: 40, fill: { type: 'solid', color: theme.accent1 ?? '#4472c4' }, line: { color: theme.dk2 ?? '#1f3864', width: 1 }, link: link === '#home' ? '#first' : link, name: t(`slide.action.${link.slice(1)}`) }, { label: 'actionButton' });
  }
  function zoomMenu(anchor) {
    const e = ed();
    showMenu(e.pres.slides.map((s, i) => ({ label: `${i + 1}. ${slideTitle(s) || t('slide.untitled')}`, icon: 'slZoom', disabled: i === e.index, run: () => insertZoom(s.id) })), anchor);
  }
  function insertZoom(targetId, box = null) {
    const e = ed();
    const w = 240; const h = (w * e.pres.height) / e.pres.width;
    return e.insert({ type: 'zoom', zoom: targetId, ...(box ?? { w, h }), line: { color: e.pres.theme?.colors?.accent1 ?? '#4472c4', width: 1.5 } }, { label: 'zoom' });
  }
  /** A summary: a new slide with a zoom to the first slide of each section (or of every slide). */
  async function summaryZoom() {
    const e = ed();
    const starts = (e.pres.sections ?? []).length ? e.pres.sections.map((s) => s.start) : e.pres.slides.map((_, i) => i);
    const targets = starts.map((i) => e.pres.slides[i]?.id).filter(Boolean).slice(0, 12);
    await e.addSlide('titleOnly', 0);
    const n = targets.length;
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n * 1.6))));
    const rows = Math.ceil(n / cols);
    const gap = 16; const top = e.pres.height * 0.26; const left = e.pres.width * 0.06;
    const w = Math.min((e.pres.width * 0.88 - gap * (cols - 1)) / cols, (((e.pres.height - top - 24) - gap * (rows - 1)) / rows) * (e.pres.width / e.pres.height));
    const h = (w * e.pres.height) / e.pres.width;
    e.change('summaryZoom', () => {
      const title = e.slide.elements.find((x) => x.placeholder === 'title');
      if (title?.text?.paragraphs?.[0]) title.text.paragraphs = [{ ...title.text.paragraphs[0], runs: [{ ...(title.text.paragraphs[0].runs?.[0] ?? {}), text: t('slide.summaryTitle') }] }];
      targets.forEach((id, k) => e.slide.elements.push({ id: newId(), type: 'zoom', zoom: id, x: left + (k % cols) * (w + gap), y: top + Math.floor(k / cols) * (h + gap), w, h, line: { color: e.pres.theme?.colors?.accent1 ?? '#4472c4', width: 1.5 } }));
    });
    app.refresh();
  }

  // ───────────────────────── animation

  function motionMenu(anchor) {
    showMenu(Object.keys(MOTION).map((k) => ({ label: t(`slide.path.${k}`), icon: 'slMotionPath', run: () => addMotion(k) })), anchor);
  }
  function addMotion(kind) {
    const e = ed();
    const order = Math.max(-1, ...e.slide.elements.flatMap((x) => (x.anim ?? []).map((a) => a.order ?? 0))) + 1;
    e.updateSelected('animation', (x) => { x.anim = [...(x.anim ?? []), { kind: 'path', effect: 'path', path: MOTION[kind] ?? MOTION.right, trigger: 'click', duration: 2, delay: 0, order }]; });
    panelState.right = 'animation';
    app.renderPanels('right');
  }
  /** Every animation of the slide in play order: [{ el, a, i }] (i: its index in el.anim). */
  function animationList(e) {
    const list = [];
    let n = 0;
    for (const el of e.slide.elements) (el.anim ?? []).forEach((a, i) => { list.push({ el, a, i, n }); n += 1; });
    return list.sort((p, q) => (p.a.order ?? p.n) - (q.a.order ?? q.n) || p.n - q.n);
  }
  function moveAnimation(pos, dir) {
    const e = ed();
    e.change('animOrder', () => {
      const list = animationList(e);
      const to = pos + dir;
      if (to < 0 || to >= list.length) return;
      [list[pos], list[to]] = [list[to], list[pos]];
      list.forEach((item, k) => { item.a.order = k; });
    });
    app.renderPanels('right');
  }
  function animationPane(e) {
    const list = animationList(e);
    if (!list.length) return `<div class="insp-note">${escapeHtml(t('slide.noAnimationsOnSlide'))}</div>`;
    return `<div class="anim-pane">${list.map(({ el, a }, k) => `<div class="anim-pane-item ${e.selection.includes(el.id) ? 'active' : ''}"><span class="anim-pane-num">${a.trigger === 'click' ? k + 1 : ''}</span><button type="button" class="anim-pane-name" data-act="animPick:${escapeHtml(el.id)}"><span class="anim-kind ${a.kind}">${escapeHtml(t(`slide.anim.${a.kind}`))}</span><b>${escapeHtml(el.name || plainText(el.text).slice(0, 18) || t(`slide.type.${el.type}`, null, el.type))}</b><i>${escapeHtml(t(`slide.fx.${a.effect}`, null, a.effect))}</i></button>
      ${select(`paneTrigger:${k}`, a.trigger ?? 'click', [['click', t('slide.trigger.click')], ['with', t('slide.trigger.with')], ['after', t('slide.trigger.after')]])}
      ${num(`paneDelay:${k}`, a.delay ?? 0, 0, 60, 0.1, 's')}${num(`paneDuration:${k}`, a.duration ?? 0.5, 0.1, 60, 0.1, 's')}
      <button type="button" class="icon-button" data-act="animUp:${k}" title="${escapeHtml(t('slide.moveEarlier'))}" aria-label="${escapeHtml(t('slide.moveEarlier'))}">${icon('chevronUp')}</button><button type="button" class="icon-button" data-act="animDown:${k}" title="${escapeHtml(t('slide.moveLater'))}" aria-label="${escapeHtml(t('slide.moveLater'))}">${icon('chevronDown')}</button></div>`).join('')}</div>`;
  }

  // ───────────────────────── the show

  const labels = () => ({ prev: t('slide.prevSlide'), next: t('slide.nextSlide'), end: t('slide.endShow'), ended: t('slide.showEnded'), nextSlide: t('slide.presenter.next'), notes: t('slide.presenter.notes') });
  async function presenterView() {
    const e = ed();
    if (e.editing) e.finishEditing();
    await prepareShapes(e.pres);
    let inks = null;
    const at = await runSlideshow(e.pres, e.index, { labels: labels(), presenter: true, onInk: (m) => { inks = m; } });
    if (ed() !== e) return;
    e.go(at);
    if (inks) await keepInk(e, inks);
  }
  async function rehearse() {
    const e = ed();
    if (e.editing) e.finishEditing();
    await prepareShapes(e.pres);
    let times = null;
    await runSlideshow(e.pres, 0, { labels: labels(), rehearse: true, onTimings: (m) => { times = m; } });
    if (!times?.size) return;
    applyTimings(e, times);
  }
  function applyTimings(e, times) {
    e.change('timings', () => {
      for (const [i, secs] of times) { const s = e.pres.slides[i]; if (s) s.transition = { type: 'none', duration: 0.7, advanceOnClick: true, ...(s.transition ?? {}), advanceAfter: Math.max(1, Math.round(secs)) }; }
      e.pres.show = { loop: false, ...(e.pres.show ?? {}), useTimings: true };
    });
    app.notify('success', t('slide.timingsSaved', { n: times.size }));
  }
  async function setupShow(arg) {
    const e = ed();
    const s = e.pres.show ?? { loop: false, useTimings: true };
    const v = given(arg) ?? await formDialog({ title: t('slide.setupShow'), icon: 'slSetupShow', fields: [
      { id: 'loop', label: t('slide.loopShow'), icon: 'refresh', type: 'checkbox', value: Boolean(s.loop) },
      { id: 'useTimings', label: t('slide.useTimings'), icon: 'clock', type: 'checkbox', value: s.useTimings !== false },
    ] });
    if (!v) return;
    e.change('setupShow', () => { e.pres.show = { loop: Boolean(v.loop), useTimings: Boolean(v.useTimings) }; });
  }

  // ───────────────────────── pictures, video, handouts

  const stem = () => (app.activeName?.() || 'presentation').replace(/\.[^.]+$/, '');
  async function exportPictures(arg) {
    const e = ed();
    const opts = arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : {};
    if (e.editing) e.finishEditing();
    await prepareShapes(e.pres);
    const files = [];
    for (const [i, s] of e.pres.slides.entries()) {
      if (s.hidden) continue;
      files.push({ name: `${stem()}-${String(i + 1).padStart(2, '0')}.png`, data: base64Of(await slidePng(e.pres, s, i + 1, opts.width ?? 1920)) });
    }
    if (opts.keep) return files;
    const zip = await app.core('slide.pack', { files });
    await app.saveBytesAs(`${stem()}-slides.zip`, zip, [{ name: 'ZIP', extensions: ['zip'] }]);
    return files;
  }
  async function exportVideo(arg) {
    const e = ed();
    const opts = arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : {};
    const v = given(arg) ?? await formDialog({ title: t('slide.exportVideo'), icon: 'slExportVideo', fields: [{ id: 'seconds', label: t('slide.secondsPerSlide'), icon: 'clock', type: 'number', value: 3, min: 0.5, max: 60, step: 0.5, unit: 's' }] });
    if (!v) return null;
    if (e.editing) e.finishEditing();
    await prepareShapes(e.pres);
    app.notify('info', t('slide.makingVideo'));
    const blob = await slidesVideo(e.pres, { seconds: Number(v.seconds) || 3, width: opts.width ?? 1280 });
    if (!blob) {
      // No recorder here: the slides as pictures instead.
      app.notify('warning', t('slide.noVideoRecorder'));
      return exportPictures(opts);
    }
    if (opts.keep) return blob;
    await app.saveBytesAs(`${stem()}.webm`, await blobBase64(blob), [{ name: 'WebM', extensions: ['webm'] }]);
    return blob;
  }
  async function handouts(arg) {
    const v = given(arg) ?? await formDialog({ title: t('slide.handouts'), icon: 'slHandouts', fields: [
      { id: 'per', label: t('slide.perPage'), icon: 'slHandouts', type: 'select', value: '6', options: ['1', '2', '3', '4', '6', '9'].map((n) => [n, n]) },
      { id: 'lines', label: t('slide.noteLines'), icon: 'slNotes', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    if (arg?.keep) return handoutPages(ed(), Number(v.per) || 6, v.lines !== false);
    await app.print?.({ handouts: Number(v.per) || 6, lines: v.lines !== false });
  }
  /** Handout pages: `per` slides a page (A4 portrait), with ruled lines for notes beside them when 3 a page. */
  function handoutPages(e, per = 6, lines = true) {
    const list = e.pres.slides.map((s, i) => ({ s, i })).filter(({ s }) => !s.hidden);
    const cols = per <= 3 ? 1 : per <= 6 ? 2 : 3;
    const pages = [];
    for (let k = 0; k < list.length; k += per) {
      const items = list.slice(k, k + per).map(({ s, i }) => `<div class="handout-item"><div class="handout-slide">${slideHtml(e.pres, s, 1000, { number: i + 1 })}</div>${per === 3 && lines ? '<div class="handout-lines"><i></i><i></i><i></i><i></i><i></i><i></i></div>' : ''}</div>`).join('');
      pages.push(`<section class="print-handout"><div class="handout-head">${escapeHtml(e.pres.meta?.title || stem())}</div><div class="handout-grid" style="--cols:${cols};--rows:${Math.ceil(per / cols)}">${items}</div><div class="handout-foot">${k / per + 1}</div></section>`);
    }
    return pages;
  }

  // ───────────────────────── header and footer

  async function headerFooter(arg) {
    const e = ed();
    const first = e.pres.slides.find((s) => s.elements.some((x) => x.placeholder === 'footer'));
    const footerText = first ? plainText(first.elements.find((x) => x.placeholder === 'footer').text) : '';
    const v = given(arg) ?? await formDialog({ title: t('slide.headerFooter'), icon: 'slHeaderFooter', fields: [
      { id: 'date', label: t('slide.hfDate'), icon: 'calendar', type: 'checkbox', value: e.pres.slides.some((s) => s.elements.some((x) => x.placeholder === 'date')) },
      { id: 'dateText', label: t('slide.hfFixedDate'), icon: 'calendar', value: '', placeholder: todayText() },
      { id: 'number', label: t('slide.slideNumber'), icon: 'slNumber', type: 'checkbox', value: e.pres.slides.some((s) => s.elements.some((x) => x.placeholder === 'slideNumber')) },
      { id: 'footer', label: t('slide.hfFooter'), icon: 'textTool', type: 'checkbox', value: Boolean(first) },
      { id: 'footerText', label: t('slide.hfFooterText'), icon: 'textTool', value: footerText },
      { id: 'notOnTitle', label: t('slide.hfNotOnTitle'), icon: 'slLayoutTitle', type: 'checkbox', value: true },
      { id: 'all', label: t('slide.applyAll'), icon: 'pagesPanel', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    const W = e.pres.width; const H = e.pres.height;
    const color = e.pres.theme?.dark ? '#bfbfbf' : '#7f7f7f';
    const item = (placeholder, x, w, align, runs) => ({ id: newId(), type: 'text', placeholder, x: x * W, y: 0.9268 * H, w: w * W, h: 0.0532 * H, text: { paragraphs: [{ align, runs }], vAlign: 'middle', wrap: true } });
    e.change('headerFooter', () => {
      const targets = v.all === false ? [e.slide] : e.pres.slides;
      for (const s of targets) {
        s.elements = s.elements.filter((x) => !['footer', 'slideNumber', 'date'].includes(x.placeholder));
        if (v.notOnTitle !== false && s.layout === 'title') continue;
        if (v.date) s.elements.push(item('date', 0.06875, 0.225, 'left', [v.dateText ? { text: v.dateText, size: 12, color } : { text: '', field: 'datetime', size: 12, color }]));
        if (v.footer) s.elements.push(item('footer', 0.33125, 0.3375, 'center', [{ text: v.footerText ?? '', size: 12, color }]));
        if (v.number) s.elements.push(item('slideNumber', 0.70625, 0.225, 'right', [{ text: '', field: 'slidenum', size: 12, color }]));
      }
    });
    app.refresh();
  }

  // ───────────────────────── equations, icons, tables, charts

  async function equation(arg, target = null) {
    const e = ed();
    let tex = given(arg)?.latex;
    if (tex === undefined) {
      const presets = PRESETS.slice(0, 12).map(([id, value]) => `<button type="button" class="eq-preset" data-tex="${escapeHtml(value)}" title="${escapeHtml(value)}">${escapeHtml(t(`equation.preset.${id}`, null, id))}</button>`).join('');
      tex = await bodyDialog({
        title: t(target ? 'slide.editEquation' : 'slide.equation'), glyph: 'slEquation', width: 640,
        body: `<div class="eq-presets">${presets}</div><label class="field-label">${escapeHtml(t('slide.latex'))}</label><textarea class="eq-source" data-eq="tex" rows="3" spellcheck="false">${escapeHtml(target?.math?.latex ?? '')}</textarea><div class="eq-preview" data-eq="preview"></div>`,
        onMount: (box) => {
          const area = box.querySelector('[data-eq="tex"]');
          const preview = box.querySelector('[data-eq="preview"]');
          let timer = 0;
          const draw = () => { clearTimeout(timer); timer = setTimeout(async () => { preview.innerHTML = area.value.trim() ? await app.core('texToMathml', { tex: area.value, display: true }).catch(() => '') : ''; }, 150); };
          area.addEventListener('input', draw);
          box.addEventListener('click', (event) => { const b = event.target.closest('[data-tex]'); if (!b) return; area.setRangeText(b.dataset.tex, area.selectionStart, area.selectionEnd, 'end'); area.focus(); draw(); });
          draw();
        },
        read: (box) => box.querySelector('[data-eq="tex"]').value.trim() || null,
      });
    }
    if (!tex) return;
    const mathml = await app.core('texToMathml', { tex, display: true }).catch(() => '');
    if (target) { e.change('equation', () => { const x = e.find(target.id); if (x) x.math = { ...(x.math ?? {}), latex: tex, mathml }; }); return; }
    const size = 28;
    const w = Math.min(e.pres.width - 80, Math.max(120, tex.length * size * 0.42)); const h = size * 2.6;
    return e.insert({ type: 'math', w, h, math: { latex: tex, mathml, size } }, { label: 'equation' });
  }
  function iconMenu(anchor) {
    const names = GALLERY_ICONS.filter(hasIcon);
    showMenu(names.map((name) => ({ label: t(`slide.icon.${name}`, null, name), icon: name, run: () => insertIcon(name) })), anchor);
  }
  function insertIcon(name) {
    const e = ed();
    const color = e.pres.theme?.colors?.accent1 ?? '#4472c4';
    const svg = icon(name).replace(/<svg\b[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="240" height="240" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">`).replace(/currentColor/g, color);
    return e.insert({ type: 'image', w: 96, h: 96, src: `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`, name, alt: t(`slide.icon.${name}`, null, name) }, { label: 'icon' });
  }
  function tableStyleMenu(anchor) {
    const current = sel()?.table?.style;
    const theme = ed()?.pres.theme?.colors ?? {};
    const swatch = (id) => { const [, kind, n] = /^(medium2|light1|none)(?:-accent(\d))?/.exec(id) ?? []; const c = n === '0' ? theme.dk1 : theme[`accent${n}`]; return `<span class="menu-swatch" style="display:inline-block;width:14px;height:14px;border:1px solid #8888;border-radius:2px;background:${kind === 'none' ? 'transparent' : kind === 'light1' ? `linear-gradient(${c} 0 2px, #fff 2px)` : c ?? '#888'}"></span>`; };
    showMenu(TABLE_STYLES.map((id) => ({ label: t(`slide.tableStyle.${id.split('-')[0]}`, { n: id.split('accent')[1] ?? '' }), flag: swatch(id), checked: current === id ? true : undefined, run: () => setTableStyle(id) })), anchor);
  }
  const setTableStyle = (id) => ed().updateSelected('tableStyle', (x) => { if (x.table) x.table.style = id; });
  /** The chart's data as a sheet: series in rows, categories in columns. */
  async function chartData(arg) {
    const e = ed(); const el = sel();
    if (el?.type !== 'chart') return;
    const base = clone(el.chart);
    let value = given(arg)?.data;
    if (!value) {
      const grid = (c) => `<table class="data-sheet"><thead><tr><th></th>${c.categories.map((x, j) => `<th><input data-cat="${j}" value="${escapeHtml(x)}"/></th>`).join('')}</tr></thead><tbody>${c.series.map((s, i) => `<tr><th><input data-name="${i}" value="${escapeHtml(s.name)}"/></th>${c.categories.map((_, j) => `<td><input type="number" step="any" data-v="${i}:${j}" value="${s.values[j] ?? 0}"/></td>`).join('')}</tr>`).join('')}</tbody></table>`;
      value = await bodyDialog({
        title: t('slide.chartData'), glyph: 'slChartData', width: 680,
        body: `<div class="data-sheet-box" data-sheet>${grid(base)}</div><div class="insp-buttons"><button type="button" class="insp-cmd insp-button" data-sheet-add="row">${icon('rowBelow')}<span>${escapeHtml(t('slide.addSeries'))}</span></button><button type="button" class="insp-cmd insp-button" data-sheet-add="col">${icon('colRight')}<span>${escapeHtml(t('slide.addCategory'))}</span></button></div>`,
        onMount: (box) => {
          const read = () => {
            const c = clone(base);
            c.categories = [...box.querySelectorAll('[data-cat]')].map((x) => x.value);
            c.series = [...box.querySelectorAll('[data-name]')].map((x, i) => ({ ...(base.series[i] ?? {}), name: x.value, values: c.categories.map((_, j) => Number(box.querySelector(`[data-v="${i}:${j}"]`)?.value) || 0) }));
            return c;
          };
          box.addEventListener('click', (event) => {
            const b = event.target.closest('[data-sheet-add]');
            if (!b) return;
            const c = read();
            if (b.dataset.sheetAdd === 'row') c.series.push({ name: `${t('slide.series')} ${c.series.length + 1}`, values: c.categories.map(() => 0) });
            else { c.categories.push(`${t('slide.category')} ${c.categories.length + 1}`); c.series.forEach((s) => s.values.push(0)); }
            Object.assign(base, c);
            box.querySelector('[data-sheet]').innerHTML = grid(c);
          });
          box.readSheet = read;
        },
        read: (box) => box.readSheet(),
      });
    }
    if (!value) return;
    e.change('chartData', () => { const x = e.find(el.id); if (x) x.chart = { ...x.chart, categories: value.categories, series: value.series }; });
  }

  // ───────────────────────── photo album, reused slides

  async function photoAlbum(arg) {
    const e = ed();
    const v = given(arg);
    const files = v?.files ?? await app.chooseFiles(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
    if (!files?.length) return;
    const opts = v ?? await formDialog({ title: t('slide.photoAlbum'), icon: 'slPhotoAlbum', fields: [
      { id: 'per', label: t('slide.picturesPerSlide'), icon: 'picture', type: 'select', value: '1', options: [['1', '1'], ['2', '2'], ['4', '4']] },
      { id: 'captions', label: t('slide.captions'), icon: 'textTool', type: 'checkbox', value: true },
    ] });
    if (!opts) return;
    const per = Number(opts.per) || 1;
    const pics = [];
    for (const f of files) {
      const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[extOf(f.name)] ?? 'image/png';
      const src = f.data.startsWith('data:') ? f.data : `data:${mime};base64,${f.data}`;
      const img = await loadImage(src);
      pics.push({ src, name: f.name.replace(/\.[^.]+$/, ''), ratio: img ? img.naturalWidth / Math.max(1, img.naturalHeight) : 4 / 3 });
    }
    const W = e.pres.width; const H = e.pres.height;
    const at = e.index + 1;
    const pres = await app.core('slide.addSlide', { pres: e.pres, at, layout: 'title', lang: lang() });
    const cover = pres.slides[at];
    const ti = cover.elements.find((x) => x.placeholder === 'title');
    if (ti?.text?.paragraphs?.[0]) ti.text.paragraphs = [{ ...ti.text.paragraphs[0], runs: [{ ...(ti.text.paragraphs[0].runs?.[0] ?? {}), text: t('slide.photoAlbum') }] }];
    const sub = cover.elements.find((x) => x.placeholder === 'subtitle');
    if (sub?.text?.paragraphs?.[0]) sub.text.paragraphs = [{ ...sub.text.paragraphs[0], runs: [{ ...(sub.text.paragraphs[0].runs?.[0] ?? {}), text: author() }] }];
    const slides = [cover];
    const cols = per === 1 ? 1 : 2; const rows = per === 4 ? 2 : 1;
    const gap = 18; const capH = opts.captions ? 24 : 0;
    const cw = (W - 60 - gap * (cols - 1)) / cols; const ch = (H - 60 - gap * (rows - 1)) / rows - capH;
    for (let k = 0; k < pics.length; k += per) {
      const s = { id: newId('s'), layout: 'blank', elements: [], notes: '', hidden: false, background: { type: 'solid', color: '#111111' } };
      pics.slice(k, k + per).forEach((p, j) => {
        const cx = 30 + (j % cols) * (cw + gap); const cy = 30 + Math.floor(j / cols) * (ch + capH + gap);
        const w = Math.min(cw, ch * p.ratio); const h = w / p.ratio;
        s.elements.push({ id: newId(), type: 'image', x: cx + (cw - w) / 2, y: cy + (ch - h) / 2, w, h, src: p.src, name: p.name });
        if (opts.captions) s.elements.push({ id: newId(), type: 'text', x: cx, y: cy + ch + 2, w: cw, h: capH, text: { paragraphs: [{ align: 'center', runs: [{ text: p.name, size: 12, color: '#e6e6e6' }] }], vAlign: 'top', wrap: true } });
      });
      slides.push(s);
    }
    e.change('photoAlbum', () => { e.pres.slides.splice(at, 0, ...slides); e.shiftSections(at, slides.length); e.index = at; });
    app.refresh();
  }
  async function reuseSlides(arg) {
    const e = ed();
    const file = given(arg)?.file ?? await app.chooseFile(['pptx', 'pptm', 'ppsx', 'potx', 'odp', 'ppt']);
    if (!file?.data) return;
    const other = await app.core('slide.import', { name: file.name, data: file.data });
    if (!other?.slides?.length) return;
    let picked = given(arg)?.slides;
    if (!picked) {
      picked = await bodyDialog({
        title: t('slide.reuseSlides'), glyph: 'slReuse', width: 720,
        body: `<p class="dialog-note">${escapeHtml(t('slide.reuseHelp', { name: file.name }))}</p><div class="reuse-grid">${other.slides.map((s, i) => `<label class="reuse-item"><input type="checkbox" data-reuse="${i}" checked/><span class="reuse-box">${slideHtml(other, s, 160, { number: i + 1 })}</span><span class="reuse-num">${i + 1}</span></label>`).join('')}</div>${formRows([formRow('palette', t('slide.keepSourceLook'), '<label class="switch-wrap"><input type="checkbox" data-reuse-keep checked/><span class="switch"></span></label>')], 200)}`,
        read: (box) => ({ list: [...box.querySelectorAll('[data-reuse]:checked')].map((x) => Number(x.dataset.reuse)), keep: box.querySelector('[data-reuse-keep]').checked }),
      });
      if (!picked) return;
    } else picked = { list: picked, keep: true };
    const chosen = picked.list.map((i) => other.slides[i]).filter(Boolean).map((s) => {
      const c = clone(s);
      c.id = newId('s');
      walk(c.elements, (x) => { x.id = newId(); });
      // The other file's look: its background and master drawing go with the slide.
      if (picked.keep) {
        if (!c.background) c.background = clone(other.theme?.background ?? null) ?? undefined;
        if (other.master?.elements?.length && !c.hideMaster) { c.elements = [...clone(other.master.elements).map((x) => { walk([x], (k) => { k.id = newId(); }); return x; }), ...c.elements]; c.hideMaster = true; }
      }
      return c;
    });
    if (!chosen.length) return;
    const at = e.index + 1;
    e.change('reuseSlides', () => { e.pres.slides.splice(at, 0, ...chosen); e.shiftSections(at, chosen.length); e.index = at; });
    app.refresh();
  }

  // ───────────────────────── guides

  function addGuideMenu(anchor) {
    showMenu([
      { label: t('slide.guideH'), icon: 'slGuideAdd', run: () => addGuide('h') },
      { label: t('slide.guideV'), icon: 'slGuideAdd', run: () => addGuide('v') },
      'sep',
      { label: t('slide.clearGuides'), icon: 'clear', disabled: !ed()?.pres.guides?.length, run: () => ed().change('guide', () => { ed().pres.guides = []; }) },
    ], anchor);
  }
  function addGuide(dir) {
    const e = ed();
    e.showGuides = true;
    e.change('guide', () => { e.pres.guides = [...(e.pres.guides ?? []), { dir, pos: dir === 'h' ? e.pres.height / 2 : e.pres.width / 2 }]; });
  }

  // ───────────────────────── links inside the presentation

  /** Places in the presentation for the link dialog: [value, label]. */
  function placesIn(e) {
    return [['', t('slide.linkWeb')], ['#next', t('slide.action.next')], ['#prev', t('slide.action.prev')], ['#first', t('slide.action.first')], ['#last', t('slide.action.last')], ['#end', t('slide.action.end')],
      ...e.pres.slides.map((s, i) => [`#slide=${s.id}`, `${i + 1}. ${slideTitle(s) || t('slide.untitled')}`])];
  }

  // ───────────────────────── commands

  const view = (v) => () => { const e = ed(); e.setView(e.view === v ? 'normal' : v); };
  const commands = {
    'sl.diagram': C('slide.diagram', 'slDiagram', (arg) => diagramGallery(arg)),
    'sl.diagramLayout': C('slide.diagramLayout', 'slDiagramLayout', (arg) => (given(arg) ? updateDiagram('diagramLayout', { layout: given(arg).layout }) : diagramLayoutMenu(app.anchor('sl.diagramLayout'))), { enabled: isDiagram }),
    'sl.diagramColors': C('slide.diagramColors', 'slDiagramColors', (arg) => (given(arg) ? updateDiagram('diagramColors', given(arg)) : diagramLookMenu(app.anchor('sl.diagramColors'))), { enabled: isDiagram }),
    'sl.diagramText': C('slide.diagramText', 'slDiagramText', (arg) => diagramTextPane(arg), { enabled: isDiagram }),
    'sl.diagramAddNode': C('slide.diagramAddNode', 'slNodeAdd', () => nodeOp('add'), { enabled: isDiagram }),
    'sl.diagramDeleteNode': C('slide.diagramDeleteNode', 'slNodeDelete', () => nodeOp('delete'), { enabled: isDiagram }),
    'sl.diagramPromote': C('slide.diagramPromote', 'slNodePromote', () => nodeOp('promote'), { enabled: isDiagram }),
    'sl.diagramDemote': C('slide.diagramDemote', 'slNodeDemote', () => nodeOp('demote'), { enabled: isDiagram }),
    'sl.masterView': C('slide.masterView', 'slMaster', () => ed().setMasterMode(!ed().masterMode), { checked: () => has() && ed().masterMode }),
    'sl.hideMaster': C('slide.hideMaster', 'slHideMaster', () => ed().setSlide('hideMaster', { hideMaster: !ed().slide.hideMaster }), { enabled: () => has() && !ed().masterMode, checked: () => has() && Boolean(ed().slide?.hideMaster) }),
    'sl.addSection': C('slide.addSection', 'slSectionAdd', (arg) => addSection(arg), { enabled: () => has() && !ed().masterMode }),
    'sl.renameSection': C('slide.renameSection', 'slSectionRename', (arg) => renameSection(arg), { enabled: () => has() && Boolean(sectionAt(ed())) }),
    'sl.removeSection': C('slide.removeSection', 'slSectionRemove', () => removeSection(), { enabled: () => has() && Boolean(sectionAt(ed())) }),
    'sl.comment': C('slide.comment', 'slComment', (arg) => addComment(arg), { enabled: () => has() && !ed().masterMode }),
    'sl.deleteComments': C('slide.deleteComments', 'slCommentDelete', () => { ed().setSlide('comment', { comments: [] }); app.renderPanels('right'); }, { enabled: () => has() && Boolean(ed().slide?.comments?.length) }),
    'sl.video': C('slide.video', 'slVideo', (arg) => insertMedia('video', arg)),
    'sl.audio': C('slide.audio', 'slAudio', (arg) => insertMedia('audio', arg)),
    'sl.actionButton': C('slide.actionButton', 'slActionButton', (arg) => { const v = given(arg); if (!v) return actionButtonMenu(app.anchor('sl.actionButton')); const [link, shape] = ACTIONS.find(([l]) => l === v.link) ?? ACTIONS[0]; return insertActionButton(link, shape); }),
    'sl.zoom': C('slide.zoom', 'slZoom', (arg) => (given(arg) ? insertZoom(given(arg).target) : zoomMenu(app.anchor('sl.zoom'))), { enabled: () => has() && ed().pres.slides.length > 1 && !ed().masterMode }),
    'sl.summaryZoom': C('slide.summaryZoom', 'slSummaryZoom', () => summaryZoom(), { enabled: () => has() && ed().pres.slides.length > 1 && !ed().masterMode }),
    'sl.motionPath': C('slide.motionPath', 'slMotionPath', (arg) => (given(arg) ? addMotion(given(arg).path) : motionMenu(app.anchor('sl.motionPath'))), { enabled: hasSel }),
    'sl.animationPane': C('slide.animationPane', 'slAnimPane', () => { panelState.right = 'animation'; panelState.animPane = true; app.showPanel('right'); app.renderPanels('right'); }),
    'sl.presenterView': C('slide.presenterView', 'slPresenter', () => presenterView(), { key: 'Alt+F5' }),
    'sl.rehearse': C('slide.rehearse', 'slRehearse', () => rehearse()),
    'sl.setupShow': C('slide.setupShow', 'slSetupShow', (arg) => setupShow(arg)),
    'sl.exportPictures': C('slide.exportPictures', 'slExportPictures', (arg) => exportPictures(arg)),
    'sl.exportVideo': C('slide.exportVideo', 'slExportVideo', (arg) => exportVideo(arg)),
    'sl.handouts': C('slide.handouts', 'slHandouts', (arg) => handouts(arg)),
    'sl.headerFooter': C('slide.headerFooter', 'slHeaderFooter', (arg) => headerFooter(arg)),
    'sl.spelling': C('slide.spelling', 'spellcheck', () => { app.run('spellcheck'); }, { checked: () => Boolean(app.spellcheck?.()) }),
    'sl.equation': C('slide.equation', 'slEquation', (arg) => equation(arg)),
    'sl.icons': C('slide.icons', 'slIcons', (arg) => (given(arg) ? insertIcon(given(arg).name) : iconMenu(app.anchor('sl.icons')))),
    'sl.tableStyle': C('slide.tableStyle', 'slTableStyle', (arg) => (given(arg) ? setTableStyle(given(arg).style) : tableStyleMenu(app.anchor('sl.tableStyle'))), { enabled: () => hasSel() && sel()?.type === 'table' }),
    'sl.chartData': C('slide.chartDataSheet', 'slChartData', (arg) => chartData(arg), { enabled: () => hasSel() && sel()?.type === 'chart' }),
    'sl.photoAlbum': C('slide.photoAlbum', 'slPhotoAlbum', (arg) => photoAlbum(arg)),
    'sl.reuseSlides': C('slide.reuseSlides', 'slReuse', (arg) => reuseSlides(arg)),
    'sl.normalView': C('slide.normalView', 'slNormalView', () => { ed().setMasterMode(false); ed().setView('normal'); }, { checked: () => has() && ed().view === 'normal' && !ed().masterMode }),
    'sl.sorterView': C('slide.sorterView', 'slSorter', view('sorter'), { checked: () => has() && ed().view === 'sorter' }),
    'sl.outlineView': C('slide.outlineView', 'slOutlineView', view('outline'), { checked: () => has() && ed().view === 'outline' }),
    'sl.grid': C('slide.grid', 'slGrid', () => { const e = ed(); e.showGrid = !e.showGrid; e.drawSelection(); app.refresh(); }, { checked: () => has() && ed().showGrid }),
    'sl.guides': C('slide.guides', 'slGuides', () => { const e = ed(); e.showGuides = !e.showGuides; e.drawSelection(); app.refresh(); }, { checked: () => has() && ed().showGuides }),
    'sl.addGuide': C('slide.addGuide', 'slGuideAdd', (arg) => (given(arg) ? addGuide(given(arg).dir) : addGuideMenu(app.anchor('sl.addGuide')))),
  };

  // ───────────────────────── panels

  /** The format panel's part for a diagram, a clip, an equation or a zoom. */
  function formatSection(el) {
    if (el.type === 'diagram') {
      const d = el.diagram ?? {};
      const info = layoutInfo?.layouts ?? [];
      if (!layoutInfo) diagramLayouts().then(() => app.renderPanels('right'));
      return section('slDiagram', t('slide.diagram'), [
        row('slDiagramLayout', t('slide.diagramLayout'), select('dgLayout', d.layout, info.map((l) => [l.id, t(`slide.dg.${l.id}`, null, l.id), CATEGORY_ICONS[l.category]]), 'slDiagramLayout')),
        row('slDiagramColors', t('slide.dgColors'), select('dgColors', d.colors ?? 'accent1', DIAGRAM_COLORS.map((c) => [c, t(`slide.dgColor.${c}`)]), 'slDiagramColors')),
        row('slShapes', t('slide.dgStyle'), select('dgStyle', d.style ?? 'flat', DIAGRAM_STYLES.map((c) => [c, t(`slide.dgLook.${c}`)]), 'slShapes')),
        actions([['sl.diagramText', 'slDiagramText', t('slide.diagramText')], ['sl.diagramAddNode', 'slNodeAdd', t('slide.diagramAddNode')], ['sl.diagramDeleteNode', 'slNodeDelete', t('slide.diagramDeleteNode')], ['sl.diagramPromote', 'slNodePromote', t('slide.diagramPromote')], ['sl.diagramDemote', 'slNodeDemote', t('slide.diagramDemote')]]),
      ].join(''));
    }
    if (el.type === 'media') {
      const m = el.media ?? {};
      return section(m.kind === 'audio' ? 'slAudio' : 'slVideo', t(m.kind === 'audio' ? 'slide.audio' : 'slide.video'), [
        row('slPlay', t('slide.autoplay'), toggle('mediaAutoplay', Boolean(m.autoplay))),
        row('refresh', t('slide.loopClip'), toggle('mediaLoop', Boolean(m.loop))),
        actions([['mediaPoster', 'picture', t('slide.posterFrame')], ['mediaPlay', 'slPlayCurrent', t('slide.previewClip')]]),
      ].join(''));
    }
    if (el.type === 'math') {
      return section('slEquation', t('slide.equation'), [
        row('fontUp', t('sheet.fmt.size'), num('mathSize', el.math?.size ?? 28, 6, 200, 1, 'pt')),
        actions([['editMath', 'edit', t('slide.editEquation')]]),
      ].join(''));
    }
    if (el.type === 'zoom') {
      const e = ed();
      return section('slZoom', t('slide.zoom'), row('slZoom', t('slide.zoomTarget'), select('zoomTarget', el.zoom, e.pres.slides.map((s, i) => [s.id, `${i + 1}. ${slideTitle(s) || t('slide.untitled')}`]), 'slZoom')));
    }
    if (el.type === 'table') return actions([['sl.tableStyle', 'slTableStyle', t('slide.tableStyle')]]);
    if (el.type === 'chart') return actions([['sl.chartData', 'slChartData', t('slide.chartDataSheet')]]);
    return '';
  }
  /** The comments tab. */
  function commentsTab(e) {
    const list = e.slide?.comments ?? [];
    return [
      section('slComment', t('slide.panel.comments'), list.length ? `<div class="comment-list">${list.map((c, i) => `<div class="comment-item" data-comment-item="${i}"><div class="comment-head"><span class="comment-badge">${i + 1}</span><b>${escapeHtml(c.author ?? '')}</b><span class="comment-date">${escapeHtml(String(c.date ?? '').replace('T', ' ').slice(0, 16))}</span><button type="button" class="icon-button" data-act="commentDel:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div><div class="comment-text">${escapeHtml(c.text ?? '')}</div></div>`).join('')}</div>` : empty('slComment', t('slide.noComments'))),
      actions([['sl.comment', 'slComment', t('slide.comment')], ['sl.deleteComments', 'slCommentDelete', t('slide.deleteComments')]]),
    ].join('');
  }
  /** The slide tab's extra sections: the master, sections, show settings. */
  function slideTabExtra(e) {
    const sec = sectionAt(e);
    return [
      section('slMaster', t('slide.master'), [
        row('slHideMaster', t('slide.hideMaster'), toggle('hideMaster', Boolean(e.slide?.hideMaster))),
        actions([['sl.masterView', 'slMaster', t(e.masterMode ? 'slide.closeMaster' : 'slide.masterView')], ['sl.headerFooter', 'slHeaderFooter', t('slide.headerFooter')]]),
      ].join('')),
      section('slSectionAdd', t('slide.sections'), [
        sec ? row('tag', t('slide.sectionName'), `<code>${escapeHtml(sec.name)}</code>`) : '',
        actions([['sl.addSection', 'slSectionAdd', t('slide.addSection')], ...(sec ? [['sl.renameSection', 'slSectionRename', t('slide.renameSection')], ['sl.removeSection', 'slSectionRemove', t('slide.removeSection')]] : [])]),
      ].join('')),
      section('slSetupShow', t('slide.setupShow'), [
        row('refresh', t('slide.loopShow'), toggle('showLoop', Boolean(e.pres.show?.loop))),
        row('clock', t('slide.useTimings'), toggle('showTimings', e.pres.show?.useTimings !== false)),
        actions([['sl.rehearse', 'slRehearse', t('slide.rehearse')], ['sl.presenterView', 'slPresenter', t('slide.presenterView')]]),
      ].join('')),
    ].join('');
  }

  /** Panel buttons (data-act) this module answers; true when handled. */
  async function onAct(kind, arg, e) {
    const el = e.selected[0];
    switch (kind) {
      case 'commentDel': e.change('comment', () => { e.slide.comments.splice(Number(arg), 1); }); app.renderPanels('right'); return true;
      case 'animUp': moveAnimation(Number(arg), -1); return true;
      case 'animDown': moveAnimation(Number(arg), 1); return true;
      case 'animPick': e.select(arg); return true;
      case 'mediaPoster': { const file = await app.choosePicture(); if (file) { const src = await dataUrl(file); e.updateSelected('poster', (x) => { if (x.media) x.media.poster = src; }); } return true; }
      case 'mediaPlay': {
        const node = document.createElement(el?.media?.kind === 'audio' ? 'audio' : 'video');
        node.src = el?.src ?? '';
        trimPlayer(node, el?.media);
        node.play?.()?.catch?.(() => {});
        setTimeout(() => node.pause?.(), 4000);
        return true;
      }
      case 'editMath': if (el?.type === 'math') equation(null, el); return true;
      case 'section': e.go(Number(arg)); return true;
      default: return false;
    }
  }
  /** Panel fields (data-f) this module answers; true when handled. */
  function onField(key, value, input, e) {
    const checked = Boolean(input?.checked);
    const n = Number(value);
    if (key === 'dgLayout') { updateDiagram('diagramLayout', { layout: value }); return true; }
    if (key === 'dgColors') { updateDiagram('diagramColors', { colors: value }); return true; }
    if (key === 'dgStyle') { updateDiagram('diagramColors', { style: value }); return true; }
    if (key === 'mediaAutoplay' || key === 'mediaLoop') { e.updateSelected('media', (x) => { if (x.media) x.media[key === 'mediaAutoplay' ? 'autoplay' : 'loop'] = checked; }); return true; }
    if (key === 'mathSize') { if (n > 0) e.updateSelected('equation', (x) => { if (x.math) x.math.size = n; }); return true; }
    if (key === 'zoomTarget') { e.updateSelected('zoom', (x) => { x.zoom = value; }); return true; }
    if (key === 'hideMaster') { e.setSlide('hideMaster', { hideMaster: checked }); return true; }
    if (key === 'showLoop' || key === 'showTimings') { e.change('setupShow', () => { e.pres.show = { loop: false, useTimings: true, ...(e.pres.show ?? {}), [key === 'showLoop' ? 'loop' : 'useTimings']: checked }; }, { render: false }); return true; }
    const pane = /^pane(Trigger|Delay|Duration):(\d+)$/.exec(key);
    if (pane) {
      e.change('animation', () => {
        const item = animationList(e)[Number(pane[2])];
        if (!item) return;
        if (pane[1] === 'Trigger') item.a.trigger = value;
        if (pane[1] === 'Delay') item.a.delay = Math.max(0, n || 0);
        if (pane[1] === 'Duration') item.a.duration = n > 0 ? n : 0.5;
      }, { render: false, merge: true });
      return true;
    }
    return false;
  }

  return {
    commands,
    formatSection,
    commentsTab,
    slideTabExtra,
    animationPane,
    handoutPages,
    placesIn,
    onAct,
    onField,
    hooks: {
      editDiagram: (e, el) => { e.select(el.id); diagramTextPane(null, el); },
      editMath: (e, el) => equation(null, el),
      relayoutDiagram: (e, el) => updateDiagram('resize', null, el),
      showComment: () => { panelState.right = 'comments'; app.showPanel('right'); app.renderPanels('right'); },
    },
    applyTimings,
  };
}
