// The library (left panel): a rail of categories and the chosen one's content — your media, recording,
// templates, text styles, captions, shapes and stickers, backgrounds and overlays, music and sound
// effects, transitions and the brand kit. Every item can be dragged onto the timeline (it lands at the
// pointer) or added with its + button (at the playhead). The app handles the clicks (data-lib*).
import { BLOCK_GROUPS, READY_BLOCKS } from '../domain/blocks.js';
import { mediaOf } from '../domain/project.js';
import { creditTip } from '../domain/credits.js';
import { fontOptionAttrs } from '../domain/fonts.js';
import { BACKGROUNDS, backgroundById, nameOf, OVERLAYS, SHAPES, STICKERS, TEXT_STYLES, TRANSITIONS } from '../domain/presets.js';
import { TRANSITION_CATEGORIES } from '../domain/presets-looks.js';
import { TEXT_CATEGORIES, TEXT_CATEGORY_IDS } from '../domain/presets-text.js';
import { MUSIC_CATEGORIES, SOUND_CATEGORIES } from '../domain/presets-audio.js';
import { groupBackgrounds, normalizeCustomBackgrounds } from '../domain/presets-backgrounds.js';
import { TEMPLATES } from '../domain/templates.js';
import { ASPECTS } from '../domain/project.js';
import { drawGenerator, drawShape, drawSticker, graphicSize } from '../render/graphics.js';
import { graphicGroups, SHAPE_CATEGORIES, STICKER_CATEGORIES } from '../domain/presets-graphics.js';
import { drawText, measureText } from '../render/textdraw.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { DRAG_TYPE, timecode } from './timeline.js';

export const RAILS = [
  ['media', 'railMedia'], ['stock', 'railStock'], ['packs', 'packBox'], ['record', 'railRecord'], ['templates', 'railTemplates'], ['text', 'railText'], ['captions', 'railCaptions'],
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

// `lazy`: painted when it scrolls into view (long lists such as the text styles).
const canvasPreview = (kind, id, w = 96, h = 54, lazy = false) => `<canvas class="lib-canvas" width="${w * 2}" height="${h * 2}" data-preview="${kind}:${id}"${lazy ? ' data-lazy' : ''}></canvas>`;

const section = (glyph, title, body, extra = '') => `<section class="lib-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span><span class="grow"></span>${extra}</h3>${body}</section>`;

const action = (id, glyph, label, tip = '', extra = '') => `<button class="button lib-action" data-lib-action="${id}" title="${escapeHtml(tip || label)}" ${extra}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;

export function libraryHtml(app) {
  const t = app.t;
  const rail = app.settings().leftRail;
  const current = RAIL_IDS.includes(rail) ? rail : 'media';
  const rails = RAILS.map(([id, glyph]) => `<button class="lib-rail-item ${id === current ? 'active' : ''}" data-rail="${id}" title="${escapeHtml(`${t(`rail.${id}`)} — ${t(`rail.${id}Tip`)}`)}" aria-label="${escapeHtml(t(`rail.${id}`))}" aria-pressed="${id === current}">${icon(glyph)}<span>${escapeHtml(t(`rail.${id}`))}</span></button>`).join('');
  const body = { media: mediaBody, stock: (a) => a.stock.html(), packs: (a) => a.packs.html(), record: recordBody, templates: templatesBody, text: textBody, captions: captionsBody, graphics: graphicsBody, backgrounds: backgroundsBody, audio: audioBody, transitions: transitionsBody, brand: brandBody }[current](app);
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
    // No picture (audio, or a format this system cannot draw): the icon and the file type.
    const ext = (m.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toUpperCase();
    const pic = thumb ? `<img src="${thumb}" alt="" />` : `${icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'exportFrame' : 'exportVideo')}${ext ? `<span class="lib-ext">${escapeHtml(ext)}</span>` : ''}`;
    const sub = m.kind === 'image' ? `${m.width}×${m.height}` : timecode(m.duration, { short: m.duration >= 60 });
    const usedBadge = used.has(m.id) ? `<span class="lib-used" title="${escapeHtml(t('media.used'))}">${icon('check')}</span>` : '';
    return `<div class="lib-tile media-tile kind-${m.kind} ${missing ? 'missing' : ''}" draggable="true" data-drag="${json({ kind: 'media', id: m.id })}" data-media="${m.id}" title="${escapeHtml(`${m.name}${m.credit ? `\n${creditTip(m.credit, { creator: t('stock.creator'), license: t('stock.license'), unknown: t('stock.unknown') })}` : ''}${m.path && !m.credit ? `\n${m.path.replace(/^sample:/, '')}` : ''}${missing ? `\n${t('media.missing')}` : ''}`)}">
      <button class="lib-pic" data-lib-add="${json({ kind: 'media', id: m.id })}" aria-label="${escapeHtml(m.name)}${used.has(m.id) ? ` (${escapeHtml(t('media.used'))})` : ''}">${pic}${usedBadge}${missing ? `<span class="lib-warn">${icon('warning')}</span>` : ''}</button>
      <span class="lib-name">${escapeHtml(m.name)}</span><small class="lib-sub">${escapeHtml(sub)}</small>
      <button class="lib-plus" data-lib-add="${json({ kind: 'media', id: m.id })}" title="${escapeHtml(t('media.addTip'))}" aria-label="${escapeHtml(t('media.addTip'))}">${icon('plus')}</button>
    </div>`;
  }).join('');
  const filters = `<span class="segmented small">${MEDIA_FILTERS.map(([id, glyph]) => `<button class="segment ${filter === id ? 'active' : ''}" data-media-filter="${id}" title="${escapeHtml(t(`media.filter.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`media.filter.${id}`))}</span></button>`).join('')}</span>`;
  // Thumbnails come when ready (the app redraws this panel when the library says so).
  for (const m of items) if (!lib.thumbs.has(m.id) && m.kind !== 'audio' && !lib.missing.has(m.id)) lib.thumbnail(m);
  return `<div class="lib-actions">
      ${action('import', 'importMedia', t('action.importMedia'), t('tip.importMedia'), 'data-primary')}
      ${action('command:importLink', 'fromLink', t('net.menu'))}
      ${action('record-screen', 'recordScreen', t('action.recordScreen'))}
      ${action('auto-video', 'autoVideo', t('action.autoVideo'), t('tip.autoVideo'), project?.media.some((m) => m.kind !== 'audio') ? '' : 'disabled')}
      ${project?.media.some((m) => m.credit) ? action('credits-copy', 'copy', t('credits.copy'), t('credits.copyTip')) + action('credits-card', 'notes', t('credits.card'), t('credits.cardTip')) : ''}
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
  const modes = [['screen', 'recordScreen'], ['camera', 'recordCamera'], ['screenCamera', 'recordScreenCam'], ['audio', 'recordMic'], ['photo', 'snapshot'], ['screenshot', 'exportFrame']];
  if (rec) {
    return `<div class="rec-live">
      <div class="rec-badge">${icon('recordDot')}<b id="rec-time">${escapeHtml(timecode(rec.elapsed ?? 0, { short: true }))}</b><span>${escapeHtml(t(`record.${rec.mode}`))}</span></div>
      <div class="rec-preview" id="rec-preview"></div>
      <div class="lib-actions">${['photo', 'screenshot'].includes(rec.mode) ? action('record-still', 'snapshot', t('record.takeStill')) : rec.started ? action('record-stop', 'stop', t('record.stop'), '', 'data-danger') : action('record-start', 'recordDot', t('record.start'), '', 'data-danger')}${action('record-cancel', 'close', t('common.cancel'))}</div>
    </div>`;
  }
  return section('railRecord', t('record.title'), `<div class="lib-list">${modes.map(([mode, glyph]) => `<button class="lib-row" data-lib-action="record:${mode}" ${can[mode] ? '' : 'disabled'} title="${escapeHtml(can[mode] ? t(`record.${mode}Tip`) : t('record.unsupported'))}">${icon(glyph)}<span><b>${escapeHtml(t(`record.${mode}`))}</b><small>${escapeHtml(t(`record.${mode}Tip`))}</small></span></button>`).join('')}</div>
      <label class="check-row"><input type="checkbox" data-lib-setting="recordMic" ${app.state.recordMic !== false ? 'checked' : ''} /><span>${escapeHtml(t('record.withMic'))}</span></label>`)
    + section('speech', t('tts.title'), `<p class="muted small">${escapeHtml(t('tts.blurb'))}</p>${action('tts', 'speech', t('action.textToSpeech'))}`);
}

// ───────────────────────── templates

function templatesBody(app) {
  const t = app.t;
  const { blocks } = app.settings();
  const mine = section('saveBlock', t('blocks.mine'), `${blocks.length ? '' : `<p class="muted small">${escapeHtml(t('blocks.empty'))}</p>`}<div class="lib-actions">${action('command:saveBlock', 'plus', t('blocks.save'), t('blocks.empty'))}</div>
    ${blocks.length ? `<div class="block-list">${blocks.map((b) => `<div class="block-row"><button class="block-add" data-block="${escapeHtml(b.id)}" title="${escapeHtml(t('blocks.add', { name: b.name }))}">${icon('saveBlock')}<span>${escapeHtml(b.name)}</span><small>${escapeHtml(t('blocks.facts', { count: b.clips.length, seconds: b.duration.toFixed(1) }))}</small></button><button class="icon-button" data-block-remove="${escapeHtml(b.id)}" title="${escapeHtml(t('blocks.remove'))}" aria-label="${escapeHtml(t('blocks.remove'))}">${icon('trash')}</button></div>`).join('')}</div>` : ''}`, blocks.length ? `<span class="lib-count">${blocks.length}</span>` : '');
  const L = app.language();
  const group = BLOCK_GROUPS.find((g) => g.id === app.state.presetCategory?.block) ?? BLOCK_GROUPS[0];
  const inGroup = (id) => READY_BLOCKS.filter((b) => b.group === id);
  const ready = section('readyBlocks', t('blocks.ready'), `<div class="row"><select data-preset-category="block" data-icon="${group.icon}" aria-label="${escapeHtml(t('textCat.choose'))}">${BLOCK_GROUPS.map((g) => `<option value="${g.id}" ${g === group ? 'selected' : ''}>${escapeHtml(nameOf(g, L))} (${inGroup(g.id).length})</option>`).join('')}</select></div>
    <div class="block-list">${inGroup(group.id).map((b) => `<button class="block-add" data-ready-block="${b.id}" title="${escapeHtml(t('blocks.readyTip', { name: nameOf(b, L) }))}">${icon(group.icon)}<span>${escapeHtml(nameOf(b, L))}</span></button>`).join('')}</div>`, `<span class="lib-count">${READY_BLOCKS.length}</span>`);
  return `${ready}${mine}<p class="muted small">${escapeHtml(t('templates.blurb'))}</p><div class="lib-grid template-grid">${TEMPLATES.map(([id, glyph, aspect]) => `<div class="lib-tile template" title="${escapeHtml(t(`template.${id}.desc`))}">
    <button class="lib-pic" data-lib-template="${id}" aria-label="${escapeHtml(t(`template.${id}`))}"><span class="template-frame" style="aspect-ratio:${ASPECTS[aspect].width} / ${ASPECTS[aspect].height}">${icon(glyph)}</span></button>
    <span class="lib-name">${escapeHtml(t(`template.${id}`))}</span><small class="lib-sub">${escapeHtml(aspect)}</small></div>`).join('')}</div>`;
}

// ───────────────────────── text

function textBody(app) {
  const L = app.language();
  const t = app.t;
  const current = TEXT_CATEGORY_IDS.includes(app.state.textCategory) ? app.state.textCategory : 'all';
  const options = [['all', `${t('textCat.all')} (${TEXT_STYLES.length})`], ...TEXT_CATEGORIES.map((c) => [c.id, `${nameOf(c, L)} (${TEXT_STYLES.filter((s) => s.cat === c.id).length})`])];
  const grid = (styles) => `<div class="lib-grid text-grid">${styles.map((s) => tile({ kind: 'text', id: s.id }, nameOf(s, L), { preview: canvasPreview('text', s.id, 96, 54, true), cls: 'wide' })).join('')}</div>`;
  const shown = TEXT_CATEGORIES.filter((c) => current === 'all' || c.id === current);
  return `<div class="lib-actions">${action('add-text', 'textTitle', t('action.addText'))}${action('ai-title', 'aiTitle', t('ai.titleAction'), t('ai.titleTip'))}</div>
    <div class="lib-filter text-filter"><select data-text-category data-icon="filter" aria-label="${escapeHtml(t('textCat.choose'))}" title="${escapeHtml(t('textCat.choose'))}">${options.map(([id, label]) => `<option value="${id}" ${id === current ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></div>
    ${shown.map((c) => {
      const styles = TEXT_STYLES.filter((s) => s.cat === c.id);
      return section(c.icon, nameOf(c, L), grid(styles), `<span class="lib-count">${styles.length}</span>`);
    }).join('')}`;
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
      ${action('command:searchSubtitles', 'subtitleSearch', t('subs.menu'))}
      ${action('caption-export', 'captionExport', t('captions.export'), '', cues.length ? '' : 'disabled')}
    </div>
    ${section('sparkles', t('ai.section'), `<div class="lib-actions wrap">
      ${action('ai-captions', 'aiCaptions', t('ai.captionsAction'), t('ai.captionsTip'))}
      ${action('ai-translate', 'aiTranslate', t('ai.translateAction'), t('ai.translateTip'), cues.length ? '' : 'disabled')}
      ${action('ai-script', 'aiScript', t('ai.scriptAction'), t('ai.scriptTip'))}
    </div>`)}
    ${section('captions', t('captions.list', { count: cues.length }), cues.length ? `<div class="cue-list">${rows}</div>` : `<div class="lib-empty">${icon('info')}<span>${escapeHtml(t('captions.empty'))}</span></div>`)}`;
}

// ───────────────────────── graphics

// Over a thousand items in categories of whole rows: small picture-only buttons, six to a row (the name
// is in the tooltip), painted when they scroll into view. A closed category writes no buttons; the
// filter box narrows every category at once. Which categories are open lasts while the app runs.
const gfxOpen = new Set(['shape:basic', 'shape:polygons', 'shape:arrows', 'shape:callouts', 'shape:frames', 'shape:symbols', 'sticker:smileys', 'sticker:nature', 'sticker:food', 'sticker:travel', 'sticker:objects', 'sticker:signs', 'sticker:animated']);
let gfxQuery = '';
let gfxApp = null;
const GFX_KINDS = { shape: graphicGroups(SHAPES, SHAPE_CATEGORIES), sticker: graphicGroups(STICKERS, STICKER_CATEGORIES) };

function gfxTile(kind, item, L) {
  const name = nameOf(item, L);
  const payload = json({ kind, id: item.id });
  return `<div class="lib-tile gfx-tile" draggable="true" data-drag="${payload}" title="${escapeHtml(name)}"><button class="lib-pic" data-lib-add="${payload}" aria-label="${escapeHtml(name)}">${canvasPreview(kind, item.id, 40, 40, true)}</button></div>`;
}

function gfxGroup(app, kind, cat, items = null) {
  const t = app.t;
  const L = app.language();
  const key = `${kind}:${cat.id}`;
  const open = Boolean(items) || gfxOpen.has(key);
  const list = items ?? cat.items;
  return `<div class="gfx-group" data-gfx-group="${key}">
      <button class="lib-row gfx-head" ${items ? 'disabled' : `data-gfx-toggle="${key}"`} aria-expanded="${open}" title="${escapeHtml(t('library.gfxToggle'))}">${icon(cat.icon)}<span><b>${escapeHtml(nameOf(cat, L))}</b><small>${escapeHtml(t('library.gfxCount', { count: list.length }))}</small></span>${icon(open ? 'chevronDown' : 'chevronRight')}</button>
      ${open ? `<div class="lib-grid colour-grid gfx-grid" style="--rows:${Math.ceil(list.length / 6)}">${list.map((item) => gfxTile(kind, item, L)).join('')}</div>` : ''}
    </div>`;
}

function gfxResults(app) {
  const t = app.t;
  const query = gfxQuery.trim().toLowerCase();
  const hit = (x) => x.ko.toLowerCase().includes(query) || x.en.toLowerCase().includes(query);
  const groups = (kind) => GFX_KINDS[kind].map((cat) => {
    if (!query) return gfxGroup(app, kind, cat);
    const items = hit(cat) ? cat.items : cat.items.filter(hit);
    return items.length ? gfxGroup(app, kind, cat, items) : '';
  }).join('');
  const shapes = groups('shape');
  const stickers = groups('sticker');
  if (!shapes && !stickers) return `<div class="lib-empty">${icon('search')}<span>${escapeHtml(t('library.gfxNoMatch', { query: gfxQuery.trim() }))}</span></div>`;
  return (shapes ? section('shapes', t('library.shapes'), shapes) : '') + (stickers ? section('stickers', t('library.stickers'), stickers) : '');
}

function graphicsBody(app) {
  gfxApp = app;
  const t = app.t;
  const areas = section('regionSelect', t('submenu.areas'), `<div class="lib-actions four">${['blur', 'pixelate', 'spotlight', 'magnify'].map((id) => action(`command:area:${id}`, { blur: 'fxBlur', pixelate: 'conceal', spotlight: 'highlightArea', magnify: 'magnifyArea' }[id], t(`area.${id}Short`), t(`area.${id}`))).join('')}</div>`);
  return `${areas}<label class="audio-filter gfx-filter">${icon('search')}<input type="search" data-gfx-filter value="${escapeHtml(gfxQuery)}" placeholder="${escapeHtml(t('library.gfxFilter'))}" aria-label="${escapeHtml(t('library.gfxFilter'))}" /></label>
    <div class="gfx-results">${gfxResults(app)}</div>`;
}

/** Opens or closes a graphics category in place (no redraw of the whole panel). */
function toggleGfxGroup(host, key) {
  if (gfxOpen.has(key)) gfxOpen.delete(key); else gfxOpen.add(key);
  const [kind, id] = key.split(':');
  const cat = GFX_KINDS[kind]?.find((c) => c.id === id);
  const group = host.querySelector(`[data-gfx-group="${key}"]`);
  if (!cat || !group || !gfxApp) return;
  group.outerHTML = gfxGroup(gfxApp, kind, cat);
  paintPreviews(host, { language: gfxApp.language() });
  host.querySelector(`[data-gfx-toggle="${key}"]`)?.focus();
}

function backgroundsBody(app) {
  const L = app.language();
  const t = app.t;
  const lazy = true;
  const swatch = (b) => tile({ kind: 'background', id: b.id }, nameOf(b, L), { preview: canvasPreview('background', b.id, 32, 32, lazy), cls: 'small swatch', tip: `${nameOf(b, L)} ${(b.generator?.colors ?? []).join(' → ')}` });
  const picture = (b, kind) => tile({ kind, id: b.id }, nameOf(b, L), { preview: canvasPreview(kind, b.id, 96, 54, lazy) });
  // The user's own backgrounds first: a picture (its generator rides along, it is not in the presets), its name, edit and +.
  const custom = normalizeCustomBackgrounds(app.settings().customBackgrounds);
  const customTile = (b) => {
    const label = b.name || t('bgCustom.untitled');
    const payload = json({ kind: 'background', id: b.id });
    return `<div class="lib-tile custom-bg" draggable="true" data-drag="${payload}" title="${escapeHtml(label)}">
      <button class="lib-pic" data-lib-add="${payload}" aria-label="${escapeHtml(label)}"><canvas class="lib-canvas" width="192" height="108" data-preview="background:${b.id}" data-gen="${json(b.generator)}"></canvas></button>
      <span class="lib-name">${escapeHtml(label)}</span>
      <button class="lib-edit" data-lib-action="bg-custom-edit:${b.id}" title="${escapeHtml(t('bgCustom.edit'))}" aria-label="${escapeHtml(t('bgCustom.edit'))}">${icon('edit')}</button>
      <button class="lib-plus" data-lib-add="${payload}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon('plus')}</button>
    </div>`;
  };
  // The user's own backgrounds, then a "new" tile; empty slots fill the last row of three.
  const newTile = `<div class="lib-tile custom-new"><button class="lib-pic" data-lib-action="bg-custom-new" title="${escapeHtml(t('bgCustom.newTip'))}" aria-label="${escapeHtml(t('bgCustom.new'))}">${icon('plus')}</button><span class="lib-name">${escapeHtml(t('bgCustom.new'))}</span></div>`;
  const slots = (3 - ((custom.length + 1) % 3)) % 3;
  const mine = section('bgCustom', t('library.bg.custom'), `${custom.length ? '' : `<p class="muted small">${escapeHtml(t('bgCustom.empty'))}</p>`}
    <div class="lib-grid">${custom.map(customTile).join('')}${newTile}${'<div class="lib-tile lib-slot" aria-hidden="true"><span class="lib-pic"></span></div>'.repeat(slots)}</div>`);
  return mine + groupBackgrounds(BACKGROUNDS, OVERLAYS).map((g) => section(g.glyph, t(`library.bg.${g.id}`),
    g.id === 'solid' ? `<div class="lib-grid colour-grid">${g.items.map(swatch).join('')}</div>`
      : `<div class="lib-grid">${g.items.map((b) => picture(b, g.id === 'overlay' ? 'overlay' : 'background')).join('')}</div>`)).join('');
}

// ───────────────────────── music and sound effects

// Hundreds of items in categories: a category's cards are written only while it is open, and the
// filter box narrows every category at once. Which categories are open lasts while the app runs.
const audioOpen = new Set(['music:pop', 'sound:transitions']);
let audioQuery = '';
let audioApp = null;
const AUDIO_KINDS = { music: MUSIC_CATEGORIES, sound: SOUND_CATEGORIES };

function audioCard(app, kind, item) {
  const L = app.language();
  const t = app.t;
  const key = `${kind}:${item.id}`;
  const on = app.state.listening === key;
  const sub = kind === 'music' ? `${item.bpm} BPM · ${timecode(item.seconds, { short: true })}` : `${item.seconds.toFixed(1)} s`;
  return `<div class="lib-row audio-row" draggable="true" data-drag="${json({ kind, id: item.id })}" title="${escapeHtml(nameOf(item, L))}">
      <button class="icon-button" data-lib-listen="${key}" title="${escapeHtml(t(on ? 'library.stopListen' : 'library.listen'))}" aria-label="${escapeHtml(t('library.listen'))}">${icon(on ? 'stop' : 'play')}</button>
      <span><b>${escapeHtml(nameOf(item, L))}</b><small>${escapeHtml(sub)}</small></span>
      <button class="icon-button" data-lib-add="${json({ kind, id: item.id })}" title="${escapeHtml(t('library.addAudio'))}" aria-label="${escapeHtml(t('library.addAudio'))}">${icon('plus')}</button>
    </div>`;
}

function audioGroup(app, kind, cat, items = null) {
  const t = app.t;
  const key = `${kind}:${cat.id}`;
  const open = Boolean(items) || audioOpen.has(key);
  const list = items ?? cat.items;
  const count = t(kind === 'music' ? 'library.musicCount' : 'library.soundCount', { count: list.length });
  return `<div class="audio-group" data-audio-group="${key}">
      <button class="lib-row audio-head" ${items ? 'disabled' : `data-audio-toggle="${key}"`} aria-expanded="${open}" title="${escapeHtml(t('library.audioToggle'))}">${icon(cat.icon)}<span><b>${escapeHtml(nameOf(cat, app.language()))}</b><small>${escapeHtml(count)}</small></span>${icon(open ? 'chevronDown' : 'chevronRight')}</button>
      ${open ? `<div class="lib-list">${list.map((item) => audioCard(app, kind, item)).join('')}</div>` : ''}
    </div>`;
}

function audioResults(app) {
  const t = app.t;
  const query = audioQuery.trim().toLowerCase();
  const groups = (kind) => AUDIO_KINDS[kind].map((cat) => {
    if (!query) return audioGroup(app, kind, cat);
    const hit = (text) => text.toLowerCase().includes(query);
    const items = hit(cat.ko) || hit(cat.en) ? cat.items : cat.items.filter((item) => hit(item.ko) || hit(item.en));
    return items.length ? audioGroup(app, kind, cat, items) : '';
  }).join('');
  const music = groups('music');
  const sounds = groups('sound');
  if (!music && !sounds) return `<div class="lib-empty">${icon('search')}<span>${escapeHtml(t('library.audioNoMatch', { query: audioQuery.trim() }))}</span></div>`;
  return (music ? section('music', t('library.music'), music) : '') + (sounds ? section('volume', t('library.sounds'), sounds) : '');
}

function audioBody(app) {
  audioApp = app;
  const t = app.t;
  return `<div class="lib-actions">${action('import-audio', 'importMedia', t('library.importAudio'))}</div>
    <label class="audio-filter">${icon('search')}<input type="search" data-audio-filter value="${escapeHtml(audioQuery)}" placeholder="${escapeHtml(t('library.audioFilter'))}" aria-label="${escapeHtml(t('library.audioFilter'))}" /></label>
    <div class="audio-results">${audioResults(app)}</div>`;
}

/** Opens or closes an audio category in place (no redraw of the whole panel). */
function toggleAudioGroup(host, key) {
  if (audioOpen.has(key)) audioOpen.delete(key); else audioOpen.add(key);
  const [kind, id] = key.split(':');
  const cat = AUDIO_KINDS[kind]?.find((c) => c.id === id);
  const group = host.querySelector(`[data-audio-group="${key}"]`);
  if (!cat || !group || !audioApp) return;
  group.outerHTML = audioGroup(audioApp, kind, cat);
  host.querySelector(`[data-audio-toggle="${key}"]`)?.focus();
}

// ───────────────────────── transitions

function transitionsBody(app) {
  const L = app.language();
  const t = app.t;
  const chosen = app.state.presetCategory?.library;
  const current = TRANSITION_CATEGORIES.some((c) => c.id === chosen) ? chosen : 'all';
  const of = (id) => TRANSITIONS.filter((tr) => tr.cat === id);
  const options = [['all', `${t('textCat.all')} (${TRANSITIONS.length})`], ...TRANSITION_CATEGORIES.map((c) => [c.id, `${nameOf(c, L)} (${of(c.id).length})`])];
  return `<p class="muted small">${escapeHtml(t('library.transitionsBlurb'))}</p>
    <div class="lib-filter text-filter"><select data-preset-category="library" data-icon="filter" aria-label="${escapeHtml(t('textCat.choose'))}" title="${escapeHtml(t('textCat.choose'))}">${options.map(([id, label]) => `<option value="${id}" ${id === current ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></div>
    ${TRANSITION_CATEGORIES.filter((c) => current === 'all' || c.id === current).map((c) => section(c.icon, nameOf(c, L), `<div class="lib-grid small-grid">${of(c.id).map((tr) => tile({ kind: 'transition', id: tr.id }, nameOf(tr, L), { glyph: tr.icon, cls: 'small', tip: `${nameOf(tr, L)} — ${t('library.transitionTip')}` })).join('')}</div>`, `<span class="lib-count">${of(c.id).length}</span>`)).join('')}`;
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
    + section('textStyle', t('brand.font'), `<select data-brand-font data-icon="font" aria-label="${escapeHtml(t('brand.font'))}">${app.fontOptions().map(([value, label]) => `<option value="${escapeHtml(value)}" ${fontOptionAttrs(value)} ${brand.font === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`);
}

// ───────────────────────── previews

const PREVIEW_PROJECT = { width: 1920, height: 1080 };

let lazyObserver = null;
const waiting = new Set();

/** Paints a `data-lazy` preview when it comes into view; false when it cannot wait (no observer). */
function paintLater(canvas, language) {
  if (typeof IntersectionObserver !== 'function') return false;
  lazyObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting && entry.target.isConnected) continue;
      lazyObserver.unobserve(entry.target);
      waiting.delete(entry.target);
      if (entry.target.isConnected) paintPreviews(null, { language: entry.target.dataset.lang, only: [entry.target] });
    }
  }, { rootMargin: '240px 0px' });
  canvas.dataset.lang = language;
  waiting.add(canvas);
  lazyObserver.observe(canvas);
  return true;
}

/** Painters of previews that other panels bring: kind → (ctx, w, h, id, language). */
export const PAINTERS = new Map();

/** Paints every preview canvas in `host` (text styles, shapes, stickers, backgrounds); `data-lazy` ones when they scroll into view. */
export function paintPreviews(host, { language = 'ko', only = null } = {}) {
  // Pictures of a panel drawn again never come into view: let them go.
  if (!only) for (const old of waiting) if (!old.isConnected) { lazyObserver?.unobserve(old); waiting.delete(old); }
  for (const canvas of only ?? host.querySelectorAll('canvas[data-preview]')) {
    if (canvas.dataset.painted || (canvas.dataset.waiting && !only)) continue;
    if (!only && 'lazy' in canvas.dataset && paintLater(canvas, language)) { canvas.dataset.waiting = '1'; continue; }
    delete canvas.dataset.waiting;
    canvas.dataset.painted = '1';
    const [kind, id] = canvas.dataset.preview.split(':');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    try {
      if (kind === 'background' || kind === 'overlay') {
        // A custom background carries its generator (data-gen); the others are presets.
        const gen = canvas.dataset.gen ? JSON.parse(canvas.dataset.gen) : backgroundById(id)?.generator;
        if (kind === 'overlay') { ctx.fillStyle = '#3b4252'; ctx.fillRect(0, 0, w, h); }
        drawGenerator(ctx, gen, w, h, 1.2);
      } else if (PAINTERS.has(kind)) {
        PAINTERS.get(kind)(ctx, w, h, id, language);
      } else if (kind === 'shape') {
        // Shapes and stickers draw in a box from (0, 0): put that box in the middle of the picture,
        // in the shape's own proportions (a wide banner stays wide).
        const size = graphicSize({ type: 'shape', shape: { kind: id } }, PREVIEW_PROJECT);
        const k = Math.min((w * 0.76) / size.w, (h * 0.76) / size.h);
        ctx.translate((w - size.w * k) / 2, (h - size.h * k) / 2);
        drawShape(ctx, { kind: id, fill: '#3b82f6', stroke: '', strokeWidth: 0 }, size.w * k, size.h * k);
      } else if (kind === 'sticker') {
        ctx.translate(w * 0.1, h * 0.1);
        drawSticker(ctx, { kind: id }, w * 0.8, h * 0.8, 1.2, 3);
      } else if (kind === 'text') {
        const style = TEXT_STYLES.find((s) => s.id === id);
        ctx.fillStyle = '#4b5563';
        ctx.fillRect(0, 0, w, h);
        // The look's name without its colour (the picture shows the colour).
        const text = { ...style.text, content: style.text.content ?? (language === 'en' ? style.en : style.ko).split(' · ')[0], width: 0.95 };
        // On one line, scaled down until it fits the picture both ways (never past its edges).
        const wide = { ...PREVIEW_PROJECT, width: 100000 };
        const size = measureText(ctx, { ...text, width: 1 }, wide);
        const edge = ((text.strokeWidth ?? 0) + (text.stroke2Width ?? 0) * 2) * (text.size / 40) + (text.depth ?? 0) * text.size;
        const k = Math.min(1, (w * 0.86) / Math.max(1, size.w + edge * 2), (h * 0.6) / Math.max(1, size.h + edge * 2));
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
  // Music and sound effects: open / close a category, and the filter box.
  host.addEventListener('click', (event) => {
    const toggle = event.target.closest?.('[data-audio-toggle]');
    if (toggle) toggleAudioGroup(host, toggle.dataset.audioToggle);
  });
  host.addEventListener('input', (event) => {
    if (!event.target.matches?.('[data-audio-filter]') || !audioApp) return;
    audioQuery = event.target.value;
    const results = host.querySelector('.audio-results');
    if (results) results.innerHTML = audioResults(audioApp);
  });
  // Shapes and stickers: the same, for their categories and filter box.
  host.addEventListener('click', (event) => {
    const toggle = event.target.closest?.('[data-gfx-toggle]');
    if (toggle) toggleGfxGroup(host, toggle.dataset.gfxToggle);
  });
  host.addEventListener('input', (event) => {
    if (!event.target.matches?.('[data-gfx-filter]') || !gfxApp) return;
    gfxQuery = event.target.value;
    const results = host.querySelector('.gfx-results');
    if (!results) return;
    results.innerHTML = gfxResults(gfxApp);
    paintPreviews(results, { language: gfxApp.language() });
  });
}

export { mediaOf };
