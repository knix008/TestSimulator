// The library (left panel): a rail of categories and the chosen one's content — your media, recording,
// templates, text styles, captions, shapes and stickers, backgrounds and overlays, music and sound
// effects, transitions and the brand kit. Every item can be dragged onto the timeline (it lands at the
// pointer) or added with its + button (at the playhead). The app handles the clicks (data-lib*).
import { mediaOf } from '../domain/project.js';
import { BACKGROUNDS, MUSIC, nameOf, OVERLAYS, SHAPES, SOUNDS, STICKERS, TEXT_STYLES, TRANSITIONS } from '../domain/presets.js';
import { TEMPLATES } from '../domain/templates.js';
import { ASPECTS } from '../domain/project.js';
import { drawGenerator, drawShape, drawSticker } from '../render/graphics.js';
import { drawText, measureText } from '../render/textdraw.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { DRAG_TYPE, timecode } from './timeline.js';

export const RAILS = [
  ['media', 'railMedia'], ['record', 'railRecord'], ['templates', 'railTemplates'], ['text', 'railText'], ['captions', 'railCaptions'],
  ['graphics', 'railGraphics'], ['backgrounds', 'railBackgrounds'], ['audio', 'railAudio'], ['transitions', 'railTransitions'], ['brand', 'railBrand'],
];
export const RAIL_IDS = RAILS.map(([id]) => id);
const MEDIA_FILTERS = [['all', 'filter'], ['video', 'exportVideo'], ['audio', 'music'], ['image', 'exportFrame']];

const json = (value) => escapeHtml(JSON.stringify(value));

/** A draggable tile: a picture (a canvas painted later, or an icon), its name and a + button. */
function tile(payload, label, { preview = '', glyph = '', sub = '', cls = '', tip = '' } = {}) {
  return `<div class="lib-tile ${cls}" draggable="true" data-drag="${json(payload)}" title="${escapeHtml(tip || label)}">
    <button class="lib-pic" data-lib-add="${json(payload)}" aria-label="${escapeHtml(label)}">${preview || icon(glyph || 'plus')}</button>
    <span class="lib-name">${escapeHtml(label)}</span>${sub ? `<small class="lib-sub">${escapeHtml(sub)}</small>` : ''}
    <button class="lib-plus" data-lib-add="${json(payload)}" title="${escapeHtml(tip || label)}" aria-label="${escapeHtml(label)}">${icon('plus')}</button>
  </div>`;
}

const canvasPreview = (kind, id, w = 96, h = 54) => `<canvas class="lib-canvas" width="${w * 2}" height="${h * 2}" data-preview="${kind}:${id}"></canvas>`;

const section = (glyph, title, body, extra = '') => `<section class="lib-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span><span class="grow"></span>${extra}</h3>${body}</section>`;

const action = (id, glyph, label, tip = '', extra = '') => `<button class="button lib-action" data-lib-action="${id}" title="${escapeHtml(tip || label)}" ${extra}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;

export function libraryHtml(app) {
  const t = app.t;
  const rail = app.settings().leftRail;
  const current = RAIL_IDS.includes(rail) ? rail : 'media';
  const rails = RAILS.map(([id, glyph]) => `<button class="lib-rail-item ${id === current ? 'active' : ''}" data-rail="${id}" title="${escapeHtml(`${t(`rail.${id}`)} — ${t(`rail.${id}Tip`)}`)}" aria-label="${escapeHtml(t(`rail.${id}`))}" aria-pressed="${id === current}">${icon(glyph)}<span>${escapeHtml(t(`rail.${id}`))}</span></button>`).join('');
  const body = { media: mediaBody, record: recordBody, templates: templatesBody, text: textBody, captions: captionsBody, graphics: graphicsBody, backgrounds: backgroundsBody, audio: audioBody, transitions: transitionsBody, brand: brandBody }[current](app);
  return `<nav class="lib-rail" aria-label="${escapeHtml(t('panel.library'))}">${rails}</nav>
    <div class="lib-body" data-lib-body="${current}">
      <h2 class="lib-title">${icon(RAILS.find(([id]) => id === current)[1])}<span>${escapeHtml(t(`rail.${current}Title`))}</span></h2>
      <div class="lib-scroll">${body}</div>
    </div>`;
}

// ───────────────────────── your media

function mediaBody(app) {
  const t = app.t;
  const project = app.project();
  const filter = app.state.mediaFilter ?? 'all';
  const items = (project?.media ?? []).filter((m) => filter === 'all' || m.kind === filter);
  const used = new Set((project?.clips ?? []).map((c) => c.mediaId));
  const lib = app.library;
  const tiles = items.map((m) => {
    const missing = lib.missing.has(m.id);
    const thumb = lib.thumbs.get(m.id);
    const pic = thumb ? `<img src="${thumb}" alt="" />` : icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'exportFrame' : 'exportVideo');
    const sub = [m.kind === 'image' ? `${m.width}×${m.height}` : timecode(m.duration, { short: m.duration >= 60 }), used.has(m.id) ? t('media.used') : ''].filter(Boolean).join(' · ');
    return `<div class="lib-tile media-tile kind-${m.kind} ${missing ? 'missing' : ''}" draggable="true" data-drag="${json({ kind: 'media', id: m.id })}" data-media="${m.id}" title="${escapeHtml(`${m.name}${m.path ? `\n${m.path.replace(/^sample:/, '')}` : ''}${missing ? `\n${t('media.missing')}` : ''}`)}">
      <button class="lib-pic" data-lib-add="${json({ kind: 'media', id: m.id })}" aria-label="${escapeHtml(m.name)}">${pic}${missing ? `<span class="lib-warn">${icon('warning')}</span>` : ''}</button>
      <span class="lib-name">${escapeHtml(m.name)}</span><small class="lib-sub">${escapeHtml(sub)}</small>
      <button class="lib-plus" data-lib-add="${json({ kind: 'media', id: m.id })}" title="${escapeHtml(t('media.addTip'))}" aria-label="${escapeHtml(t('media.addTip'))}">${icon('plus')}</button>
    </div>`;
  }).join('');
  const filters = `<span class="segmented small">${MEDIA_FILTERS.map(([id, glyph]) => `<button class="segment ${filter === id ? 'active' : ''}" data-media-filter="${id}" title="${escapeHtml(t(`media.filter.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`media.filter.${id}`))}</span></button>`).join('')}</span>`;
  // Thumbnails come when ready (the app redraws this panel when the library says so).
  for (const m of items) if (!lib.thumbs.has(m.id) && m.kind !== 'audio' && !lib.missing.has(m.id)) lib.thumbnail(m);
  return `<div class="lib-actions">
      ${action('import', 'importMedia', t('action.importMedia'), t('tip.importMedia'), 'data-primary')}
      ${action('record-screen', 'recordScreen', t('action.recordScreen'))}
      ${action('auto-video', 'autoVideo', t('action.autoVideo'), t('tip.autoVideo'), project?.media.some((m) => m.kind !== 'audio') ? '' : 'disabled')}
    </div>
    <div class="lib-filter">${filters}</div>
    ${items.length ? `<div class="lib-grid media-grid">${tiles}</div>` : `<div class="lib-empty">${icon('drop')}<span>${escapeHtml(t('media.empty'))}</span></div>`}
    ${project?.media.length ? `<div class="lib-foot muted">${escapeHtml(t('media.count', { count: project.media.length }))}${[...lib.missing].some((id) => project.media.some((m) => m.id === id)) ? ` · <button class="link-button" data-lib-action="relink">${escapeHtml(t('media.relinkAll'))}</button>` : ''}</div>` : ''}`;
}

// ───────────────────────── record and create

function recordBody(app) {
  const t = app.t;
  const rec = app.state.recording;
  const can = app.recordSupport();
  const modes = [['screen', 'recordScreen'], ['camera', 'recordCamera'], ['screenCamera', 'recordScreenCam'], ['audio', 'recordMic']];
  if (rec) {
    return `<div class="rec-live">
      <div class="rec-badge">${icon('recordDot')}<b id="rec-time">${escapeHtml(timecode(rec.elapsed ?? 0, { short: true }))}</b><span>${escapeHtml(t(`record.${rec.mode}`))}</span></div>
      <div class="rec-preview" id="rec-preview"></div>
      <div class="lib-actions">${rec.started ? action('record-stop', 'stop', t('record.stop'), '', 'data-danger') : action('record-start', 'recordDot', t('record.start'), '', 'data-danger')}${action('record-cancel', 'close', t('common.cancel'))}</div>
    </div>`;
  }
  return section('railRecord', t('record.title'), `<div class="lib-list">${modes.map(([mode, glyph]) => `<button class="lib-row" data-lib-action="record:${mode}" ${can[mode] ? '' : 'disabled'} title="${escapeHtml(can[mode] ? t(`record.${mode}Tip`) : t('record.unsupported'))}">${icon(glyph)}<span><b>${escapeHtml(t(`record.${mode}`))}</b><small>${escapeHtml(t(`record.${mode}Tip`))}</small></span></button>`).join('')}</div>
      <label class="check-row"><input type="checkbox" data-lib-setting="recordMic" ${app.state.recordMic !== false ? 'checked' : ''} /><span>${escapeHtml(t('record.withMic'))}</span></label>`)
    + section('speech', t('tts.title'), `<p class="muted small">${escapeHtml(app.desktop ? t('tts.blurb') : t('tts.desktopOnly'))}</p>${action('tts', 'speech', t('action.textToSpeech'), '', app.desktop ? '' : 'disabled')}`);
}

// ───────────────────────── templates

function templatesBody(app) {
  const t = app.t;
  return `<p class="muted small">${escapeHtml(t('templates.blurb'))}</p><div class="lib-grid template-grid">${TEMPLATES.map(([id, glyph, aspect]) => `<div class="lib-tile template" title="${escapeHtml(t(`template.${id}.desc`))}">
    <button class="lib-pic" data-lib-template="${id}" aria-label="${escapeHtml(t(`template.${id}`))}"><span class="template-frame" style="aspect-ratio:${ASPECTS[aspect].width} / ${ASPECTS[aspect].height}">${icon(glyph)}</span></button>
    <span class="lib-name">${escapeHtml(t(`template.${id}`))}</span><small class="lib-sub">${escapeHtml(aspect)}</small></div>`).join('')}</div>`;
}

// ───────────────────────── text

function textBody(app) {
  const L = app.language();
  const t = app.t;
  return `<div class="lib-actions">${action('add-text', 'textTitle', t('action.addText'))}</div>
    <div class="lib-grid text-grid">${TEXT_STYLES.map((s) => tile({ kind: 'text', id: s.id }, nameOf(s, L), { preview: canvasPreview('text', s.id, 96, 54), cls: 'wide' })).join('')}</div>`;
}

// ───────────────────────── captions

function captionsBody(app) {
  const t = app.t;
  const project = app.project();
  const cues = (project?.clips ?? []).filter((c) => c.type === 'caption').sort((a, b) => a.start - b.start);
  const rows = cues.map((c) => `<div class="cue-row ${app.selection.has(c.id) ? 'selected' : ''}" data-cue="${c.id}">
      <button class="cue-time" data-cue-seek="${c.id}" title="${escapeHtml(t('captions.seek'))}">${escapeHtml(timecode(c.start, { short: true }))}</button>
      <input type="text" value="${escapeHtml(c.text?.content ?? '')}" data-cue-text="${c.id}" aria-label="${escapeHtml(t('captions.cueText'))}" />
      <button class="icon-button tiny" data-cue-delete="${c.id}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button>
    </div>`).join('');
  return `<div class="lib-actions wrap">
      ${action('caption-add', 'captions', t('captions.add'))}
      ${action('caption-script', 'captionScript', t('captions.fromScript'))}
      ${action('caption-import', 'captionImport', t('captions.import'))}
      ${action('caption-export', 'captionExport', t('captions.export'), '', cues.length ? '' : 'disabled')}
    </div>
    ${section('captions', t('captions.list', { count: cues.length }), cues.length ? `<div class="cue-list">${rows}</div>` : `<div class="lib-empty">${icon('info')}<span>${escapeHtml(t('captions.empty'))}</span></div>`)}`;
}

// ───────────────────────── graphics

function graphicsBody(app) {
  const L = app.language();
  const t = app.t;
  return section('shapes', t('library.shapes'), `<div class="lib-grid small-grid">${SHAPES.map((s) => tile({ kind: 'shape', id: s.id }, nameOf(s, L), { preview: canvasPreview('shape', s.id, 56, 56), cls: 'small' })).join('')}</div>`)
    + section('stickers', t('library.stickers'), `<div class="lib-grid small-grid">${STICKERS.map((s) => tile({ kind: 'sticker', id: s.id }, nameOf(s, L), { preview: canvasPreview('sticker', s.id, 56, 56), cls: 'small' })).join('')}</div>`);
}

function backgroundsBody(app) {
  const L = app.language();
  const t = app.t;
  const solids = BACKGROUNDS.filter((b) => !b.animated);
  const moving = BACKGROUNDS.filter((b) => b.animated);
  return section('backgroundMenu', t('library.colours'), `<div class="lib-grid colour-grid">${solids.map((b) => tile({ kind: 'background', id: b.id }, nameOf(b, L), { preview: canvasPreview('background', b.id, 32, 32), cls: 'small swatch', tip: `${nameOf(b, L)} ${(b.generator?.colors ?? []).join(' → ')}` })).join('')}</div>`)
    + section('animBokeh', t('library.moving'), `<div class="lib-grid">${moving.map((b) => tile({ kind: 'background', id: b.id }, nameOf(b, L), { preview: canvasPreview('background', b.id) })).join('')}</div>`)
    + section('layoutPip', t('library.overlays'), `<div class="lib-grid">${OVERLAYS.map((b) => tile({ kind: 'overlay', id: b.id }, nameOf(b, L), { preview: canvasPreview('overlay', b.id) })).join('')}</div>`);
}

// ───────────────────────── music and sound effects

function audioBody(app) {
  const L = app.language();
  const t = app.t;
  const playing = app.state.listening;
  const row = (kind, item, sub) => `<div class="lib-row audio-row" draggable="true" data-drag="${json({ kind, id: item.id })}" title="${escapeHtml(nameOf(item, L))}">
      <button class="icon-button" data-lib-listen="${kind}:${item.id}" title="${escapeHtml(t(playing === `${kind}:${item.id}` ? 'library.stopListen' : 'library.listen'))}" aria-label="${escapeHtml(t('library.listen'))}">${icon(playing === `${kind}:${item.id}` ? 'stop' : 'play')}</button>
      <span><b>${escapeHtml(nameOf(item, L))}</b><small>${escapeHtml(sub)}</small></span>
      <button class="icon-button" data-lib-add="${json({ kind, id: item.id })}" title="${escapeHtml(t('library.addAudio'))}" aria-label="${escapeHtml(t('library.addAudio'))}">${icon('plus')}</button>
    </div>`;
  return `<div class="lib-actions">${action('import-audio', 'importMedia', t('library.importAudio'))}</div>`
    + section('music', t('library.music'), `<div class="lib-list">${MUSIC.map((m) => row('music', m, `${m.bpm} BPM · ${timecode(m.seconds, { short: true })}`)).join('')}</div>`)
    + section('volume', t('library.sounds'), `<div class="lib-list">${SOUNDS.map((s) => row('sound', s, `${s.seconds.toFixed(1)} s`)).join('')}</div>`);
}

// ───────────────────────── transitions

function transitionsBody(app) {
  const L = app.language();
  const t = app.t;
  return `<p class="muted small">${escapeHtml(t('library.transitionsBlurb'))}</p>
    <div class="lib-grid small-grid">${TRANSITIONS.map((tr) => tile({ kind: 'transition', id: tr.id }, nameOf(tr, L), { glyph: tr.icon, cls: 'small', tip: `${nameOf(tr, L)} — ${t('library.transitionTip')}` })).join('')}</div>`;
}

// ───────────────────────── brand kit

function brandBody(app) {
  const t = app.t;
  const brand = app.settings().brand;
  return section('logo', t('brand.logo'), `<div class="brand-logo">${brand.logo ? `<img src="${brand.logo}" alt="" draggable="true" data-drag="${json({ kind: 'logo' })}" />` : `<span class="muted">${escapeHtml(t('brand.noLogo'))}</span>`}</div>
      <div class="lib-actions wrap">${action('brand-logo', 'importMedia', t('brand.chooseLogo'))}${brand.logo ? action('brand-logo-add', 'plus', t('brand.addLogo')) + action('brand-logo-clear', 'trash', t('brand.clearLogo')) : ''}</div>`)
    + section('brandColors', t('brand.colours'), `<div class="brand-colours">${brand.colors.map((c, i) => `<label class="brand-swatch" title="${escapeHtml(c)}"><input type="color" value="${escapeHtml(c)}" data-brand-color="${i}" aria-label="${escapeHtml(t('brand.colour', { n: i + 1 }))}" /><span style="background:${escapeHtml(c)}"></span></label>`).join('')}
      <button class="icon-button" data-lib-action="brand-color-add" title="${escapeHtml(t('brand.addColour'))}" aria-label="${escapeHtml(t('brand.addColour'))}" ${brand.colors.length >= 8 ? 'disabled' : ''}>${icon('plus')}</button></div>
      <div class="lib-actions wrap">${action('brand-apply', 'brandKit', t('brand.apply'), t('brand.applyTip'))}</div>`)
    + section('textStyle', t('brand.font'), `<select data-brand-font data-icon="font" aria-label="${escapeHtml(t('brand.font'))}">${app.fontOptions().map(([value, label]) => `<option value="${escapeHtml(value)}" ${brand.font === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`);
}

// ───────────────────────── previews

const PREVIEW_PROJECT = { width: 1920, height: 1080 };

/** Paints every preview canvas in `host` (text styles, shapes, stickers, backgrounds). */
export function paintPreviews(host, { language = 'ko' } = {}) {
  for (const canvas of host.querySelectorAll('canvas[data-preview]')) {
    if (canvas.dataset.painted) continue;
    canvas.dataset.painted = '1';
    const [kind, id] = canvas.dataset.preview.split(':');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    try {
      if (kind === 'background' || kind === 'overlay') {
        const bg = [...BACKGROUNDS, ...OVERLAYS].find((b) => b.id === id);
        if (kind === 'overlay') { ctx.fillStyle = '#3b4252'; ctx.fillRect(0, 0, w, h); }
        drawGenerator(ctx, bg.generator, w, h, 1.2);
      } else if (kind === 'shape') {
        // Shapes and stickers draw in a box from (0, 0): put that box in the middle of the picture.
        ctx.translate(w * 0.14, h * 0.14);
        drawShape(ctx, { kind: id, fill: '#3b82f6', stroke: '', strokeWidth: 0 }, w * 0.72, h * 0.72);
      } else if (kind === 'sticker') {
        ctx.translate(w * 0.1, h * 0.1);
        drawSticker(ctx, { kind: id }, w * 0.8, h * 0.8, 1.2, 3);
      } else if (kind === 'text') {
        const style = TEXT_STYLES.find((s) => s.id === id);
        ctx.fillStyle = '#4b5563';
        ctx.fillRect(0, 0, w, h);
        const text = { ...style.text, content: style.text.content ?? (language === 'en' ? style.en : style.ko), width: 0.95 };
        // On one line, scaled down until it fits the picture both ways (never past its edges).
        const wide = { ...PREVIEW_PROJECT, width: 100000 };
        const size = measureText(ctx, { ...text, width: 1 }, wide);
        const k = Math.min(1, (w * 0.86) / Math.max(1, size.w + (text.strokeWidth ?? 0) * 2), (h * 0.6) / Math.max(1, size.h));
        ctx.translate(w / 2, h / 2);
        ctx.scale(k, k);
        drawText(ctx, { ...text, width: 1, align: 'center' }, wide);
      }
    } catch { /* a preview is decoration */ }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

/** Starts a drag of a library item (the timeline reads the payload). */
export function bindLibraryDrag(host) {
  host.addEventListener('dragstart', (event) => {
    const item = event.target.closest?.('[data-drag]');
    if (!item) return;
    event.dataTransfer.setData(DRAG_TYPE, item.dataset.drag);
    event.dataTransfer.effectAllowed = 'copy';
    const pic = item.querySelector('canvas, img');
    if (pic) event.dataTransfer.setDragImage(pic, 20, 20);
  });
}

export { mediaOf };
