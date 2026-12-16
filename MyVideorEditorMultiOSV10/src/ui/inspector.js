// The inspector (right panel): what the selected clip looks and sounds like, in short tabs — Clip
// (place, size, fit, crop, turn), Text, Colour (filters and adjustments), Effects, Speed, Audio,
// Fade, Animation, Transition and Green screen. With nothing selected it shows the project (name,
// shape, frame rate, background). Controls carry data-clip-field="path" (live while dragged, one
// undo step on release) or data-clip-set="path=value"; the app applies them to every selected clip.
import { fontOptionAttrs } from '../domain/fonts.js';
import { presetLabel } from '../domain/cliplabel.js';
import { ASPECTS, ASPECT_IDS, clipLabel, FRAME_RATES, hasSound, isVisual, mediaOf, MAX_SPEED, MIN_SPEED, projectDuration } from '../domain/project.js';
import { ANIMATIONS, EFFECTS, FILTERS, FONTS, LAYOUTS, MOTIONS, nameOf, SWATCHES, TEXT_STYLES, TRANSITIONS } from '../domain/presets.js';
import { TEXT_CATEGORIES, TEXT_CATEGORY_IDS } from '../domain/presets-text.js';
import { EFFECT_CATEGORIES, LOOK_CATEGORIES, TRANSITION_CATEGORIES } from '../domain/presets-looks.js';
import { transitionPartner } from '../domain/timeline.js';
import { EQ_BANDS, EQ_PRESETS } from '../domain/playback.js';
import { VOICES } from '../media/soundfx.js';
import { EASES, easeAt, SPHERE_KEYFRAME_PROPS, VISUAL_KEYFRAME_PROPS, hasKeyframes, keyAt, keyframeTimes, nextKeyframeTime, previousKeyframeTime, valueAt } from '../domain/keyframes.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { timecode } from './timeline.js';

const ADJUST = [['brightness', 'adjBrightness'], ['contrast', 'adjContrast'], ['saturation', 'adjSaturation'], ['exposure', 'adjExposure'], ['temperature', 'adjTemperature'], ['tint', 'adjTint'], ['hue', 'adjHue'], ['highlights', 'adjHighlights'], ['shadows', 'adjShadows'], ['vignette', 'adjVignette'], ['grain', 'adjGrain'], ['sharpen', 'adjSharpen']];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4, 8];

/** The tabs a clip type has. */
export function tabsFor(clip) {
  if (!clip) return ['project'];
  const visual = isVisual(clip);
  const media = clip.type === 'video' || clip.type === 'image';
  const tabs = [];
  if (visual) tabs.push('clip');
  if (clip.type === 'text' || clip.type === 'caption') tabs.push('text');
  if (clip.type === 'shape') tabs.push('shape');
  if (visual) tabs.push('color', 'effects');
  if (clip.type === 'video' || clip.type === 'audio') tabs.push('speed');
  if (clip.type === 'video' || clip.type === 'audio') tabs.push('audio');
  tabs.push('fade');
  if (visual) tabs.push('animation', 'transition');
  if (media) tabs.push('chroma');
  return tabs;
}

const TAB_ICONS = { project: 'clapper', clip: 'cropClip', text: 'textStyle', shape: 'shapes', color: 'adjustSliders', effects: 'fxGlow', speed: 'speedClip', audio: 'volume', fade: 'adjFade', animation: 'animIn', transition: 'transitionAdd', chroma: 'layoutPip' };

const get = (object, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), object);

export function inspectorHtml(app) {
  const t = app.t;
  const project = app.project();
  if (!project) return '';
  const ids = [...app.selection];
  const clip = ids.length ? project.clips.find((c) => c.id === ids[0]) : null;
  const tabs = tabsFor(clip);
  const tab = tabs.includes(app.settings().rightRail) ? app.settings().rightRail : tabs[0];
  const ctx = { app, t, project, clip, count: ids.length, L: app.language() };
  const title = clip ? `${clipLabel(project, clip) || presetLabel(clip, app.language()) || t(`clip.${clip.type}`)}${ids.length > 1 ? ` (+${ids.length - 1})` : ''}` : project.name || t('project.untitled');
  const body = {
    project: projectTab, clip: clipTab, text: textTab, shape: shapeTab, color: colorTab, effects: effectsTab, speed: speedTab, audio: audioTab, fade: fadeTab, animation: animationTab, transition: transitionTab, chroma: chromaTab,
  }[tab](ctx);
  return `<div class="ins-head" title="${escapeHtml(title)}">${icon(clip ? TYPE_ICON[clip.type] : 'clapper')}<b>${escapeHtml(title)}</b>${clip ? `<span class="muted">${escapeHtml(`${timecode(clip.start)} · ${clip.duration.toFixed(2)} s`)}</span>` : ''}</div>
    <nav class="lib-rail ins-tabs" role="tablist" aria-orientation="vertical">${tabs.map((id) => `<button class="lib-rail-item ins-tab ${id === tab ? 'active' : ''}" role="tab" aria-selected="${id === tab}" data-ins-tab="${id}" title="${escapeHtml(t(`inspector.${id}Tip`))}">${icon(TAB_ICONS[id])}<span>${escapeHtml(t(`inspector.${id}`))}</span></button>`).join('')}</nav>
    <h3 class="ins-name">${icon(TAB_ICONS[tab])}<span>${escapeHtml(t(`inspector.${tab}`))}</span></h3>
    <div class="ins-body" data-ins="${tab}">${body}</div>`;
}

const TYPE_ICON = { video: 'exportVideo', image: 'exportFrame', audio: 'music', text: 'textTitle', caption: 'captions', shape: 'shapes', sticker: 'stickers', background: 'backgroundMenu' };

// ───────────────────────── controls

const row = (glyph, label, control, cls = '') => `<div class="ins-row ${cls}"><span class="ins-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="ins-control">${control}</span></div>`;

function slider(ctx, path, label, glyph, { min = 0, max = 100, step = 1, unit = '', scale = 1, kf = null, value = kf ? valueAt(ctx.clip, kf, playheadLocal(ctx)) : get(ctx.clip, path) } = {}) {
  const shown = Number((Number(value) * scale).toFixed(step < 1 ? 2 : 0));
  const control = `<input type="range" min="${min}" max="${max}" step="${step}" value="${shown}" data-clip-field="${path}" data-scale="${scale}" aria-label="${escapeHtml(label)}" />
    <input class="ins-number" type="text" inputmode="decimal" value="${shown}${unit}" data-clip-field="${path}" data-scale="${scale}" data-unit="${unit}" data-min="${min}" data-max="${max}" aria-label="${escapeHtml(label)}" />`;
  if (!kf) return row(glyph, label, control, 'slider-row');
  // A value that can change over time: the label and its keyframe buttons above, the slider below.
  return `<div class="ins-row slider-row kf-row"><span class="ins-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span>${kfTools(ctx, kf, label)}<span class="ins-control">${control}</span></div>`;
}

// ───────────────────────── keyframes (values that change over the clip's time)

/** The playhead in the clip's own time (seconds from its start). */
const playheadLocal = (ctx) => ctx.app.time() - ctx.clip.start;
const playheadInside = (ctx) => { const local = playheadLocal(ctx); return local >= -1e-6 && local <= ctx.clip.duration + 1e-6; };

/** Previous key, key at the playhead (a diamond, filled when there is one), next key. */
function kfTools(ctx, prop, label) {
  const { t, clip } = ctx;
  const local = playheadLocal(ctx);
  const on = Boolean(keyAt(clip, prop, local));
  const inside = playheadInside(ctx);
  const prev = previousKeyframeTime(clip, local, [prop]);
  const next = nextKeyframeTime(clip, local, [prop]);
  const b = (attrs, glyph, tip, enabled, cls = '') => `<button class="kf-btn ${cls}" ${attrs} title="${escapeHtml(tip)}" aria-label="${escapeHtml(`${label}: ${tip}`)}" ${enabled ? '' : 'disabled'}>${icon(glyph)}</button>`;
  return `<span class="kf-tools">${b(`data-kf-nav="prev" data-kf-prop="${prop}"`, 'keyframePrev', t('keyframe.prev'), prev !== null)}${b(`data-kf-toggle="${prop}" aria-pressed="${on}"`, on ? 'keyframeOn' : 'keyframe', on ? t('keyframe.remove') : t('keyframe.add'), inside, `kf-toggle${on ? ' on' : ''}`)}${b(`data-kf-nav="next" data-kf-prop="${prop}"`, 'keyframeNext', t('keyframe.next'), next !== null)}</span>`;
}

/** The ease of the keys at the playhead and "remove all keys", when the clip has keys of `props`. */
function kfSection(ctx, props) {
  const { t, clip } = ctx;
  if (!props.some((p) => hasKeyframes(clip, p))) return '';
  const local = playheadLocal(ctx);
  const ease = easeAt(clip, local, props);
  const glyphs = { linear: 'easeLinear', easeInOut: 'easeInOut', hold: 'easeHold' };
  const eases = EASES.map((id) => `<button class="ins-choice ${ease === id ? 'active' : ''}" role="radio" aria-checked="${ease === id}" data-kf-ease="${id}" title="${escapeHtml(t(`keyframe.ease.${id}`))}" ${ease ? '' : 'disabled'}>${icon(glyphs[id])}<span>${escapeHtml(t(`keyframe.ease.${id}`))}</span></button>`).join('');
  const count = keyframeTimes(clip, props).length;
  return `${heading('keyframe', t('keyframe.title'))}
    ${row('easeInOut', t('keyframe.ease'), `<div class="ins-choices icons-only" role="radiogroup">${eases}</div>`)}
    <p class="muted small">${escapeHtml(ease ? t('keyframe.easeNote') : t('keyframe.easeNone', { count }))}</p>
    ${buttons([['kfClearAll', 'keyframeClear', t('keyframe.clearAll')]])}`;
}

function choice(ctx, path, options, current = get(ctx.clip, path), { cls = '' } = {}) {
  return `<div class="ins-choices ${cls}" role="radiogroup">${options.map(([value, label, glyph]) => `<button class="ins-choice ${String(current) === String(value) ? 'active' : ''}" role="radio" aria-checked="${String(current) === String(value)}" data-clip-set="${path}=${escapeHtml(JSON.stringify(value))}" title="${escapeHtml(label)}">${glyph ? icon(glyph) : ''}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;
}

function check(ctx, path, label, glyph, value = get(ctx.clip, path)) {
  return row(glyph, label, `<label class="switch-wrap"><input type="checkbox" data-clip-field="${path}" ${value ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
}

function colour(ctx, path, label, glyph, value = get(ctx.clip, path) || '#ffffff') {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
  return row(glyph, label, `<span class="ins-colours">${[...ctx.app.settings().brand.colors, ...SWATCHES.slice(0, 8)].slice(0, 10).map((c) => `<button class="swatch ${c.toLowerCase() === hex.toLowerCase() ? 'active' : ''}" style="background:${c}" data-clip-set="${path}=${escapeHtml(JSON.stringify(c))}" title="${c}" aria-label="${c}"></button>`).join('')}<input type="color" value="${hex}" data-clip-field="${path}" aria-label="${escapeHtml(label)}" /></span>`);
}

const buttons = (list, cls = '') => `<div class="ins-actions ${cls}">${list.map(([id, glyph, label, extra = '']) => `<button class="button" data-ins-action="${id}" title="${escapeHtml(label)}" ${extra}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;
const heading = (glyph, label) => `<h3 class="ins-section">${icon(glyph)}<span>${escapeHtml(label)}</span></h3>`;

// ───────────────────────── tabs

function projectTab({ app, t, project }) {
  const aspects = ASPECT_IDS.map((id) => `<button class="ins-choice ${project.aspect === id ? 'active' : ''}" data-project-aspect="${id}" title="${escapeHtml(t(`aspect.${id}`))}">${icon(ASPECTS[id].icon)}<span>${id}</span></button>`).join('');
  return `${row('edit', t('project.name'), `<input type="text" value="${escapeHtml(project.name)}" data-project-field="name" placeholder="${escapeHtml(t('project.untitled'))}" aria-label="${escapeHtml(t('project.name'))}" />`)}
    ${heading('aspectMenu', t('project.aspect'))}<div class="ins-choices aspects">${aspects}</div>
    <p class="muted small">${escapeHtml(`${project.width} × ${project.height}`)}</p>
    ${row('speed', t('project.fps'), `<div class="ins-choices">${FRAME_RATES.map((f) => `<button class="ins-choice ${project.fps === f ? 'active' : ''}" data-project-fps="${f}">${f}</button>`).join('')}</div>`)}
    ${row('backgroundMenu', t('project.background'), `<input type="color" value="${escapeHtml(project.background)}" data-project-field="background" aria-label="${escapeHtml(t('project.background'))}" />`)}
    ${row('volume', t('project.volume'), `<input type="range" min="0" max="200" step="1" value="${Math.round((project.volume ?? 1) * 100)}" data-project-field="volume" aria-label="${escapeHtml(t('project.volume'))}" /><output>${Math.round((project.volume ?? 1) * 100)}%</output>`)}
    ${heading('info', t('project.facts'))}
    <dl class="ins-facts">
      <dt>${escapeHtml(t('project.duration'))}</dt><dd>${escapeHtml(timecode(projectDuration(project), { fps: project.fps }))}</dd>
      <dt>${escapeHtml(t('project.clips'))}</dt><dd>${project.clips.length}</dd>
      <dt>${escapeHtml(t('project.tracks'))}</dt><dd>${project.tracks.length}</dd>
      <dt>${escapeHtml(t('project.media'))}</dt><dd>${project.media.length}</dd>
      <dt>${escapeHtml(t('project.markers'))}</dt><dd>${project.markers.length}</dd>
    </dl>
    ${buttons([['export', 'exportVideo', t('action.exportVideo')], ['snapshot', 'snapshot', t('action.snapshot')]])}
    <p class="muted small">${escapeHtml(t('inspector.selectHint'))}</p>`;
}

function clipTab(ctx) {
  const { t, clip, L } = ctx;
  const media = clip.type === 'video' || clip.type === 'image';
  return `${heading('layout', t('inspector.layout'))}
    ${choice(ctx, '@layout', LAYOUTS.map((l) => [l.id, nameOf(l, L), l.icon]), '', { cls: 'icons-only' })}
    ${slider(ctx, 'transform.x', t('inspector.x'), 'arrowEnd', { min: -50, max: 150, step: 1, unit: '%', scale: 100, kf: 'x' })}
    ${slider(ctx, 'transform.y', t('inspector.y'), 'arrowDown', { min: -50, max: 150, step: 1, unit: '%', scale: 100, kf: 'y' })}
    ${slider(ctx, 'transform.scale', t('inspector.scale'), 'zoomIn', { min: 5, max: 400, step: 1, unit: '%', scale: 100, kf: 'scale' })}
    ${slider(ctx, 'transform.rotation', t('inspector.rotation'), 'rotateCw', { min: -180, max: 180, step: 1, unit: '°', kf: 'rotation' })}
    ${slider(ctx, 'transform.opacity', t('inspector.opacity'), 'eye', { min: 0, max: 100, step: 1, unit: '%', scale: 100, kf: 'opacity' })}
    ${buttons([['rotateLeft', 'rotateCcw', t('inspector.rotateLeft')], ['rotateRight', 'rotateCw', t('inspector.rotateRight')], ['flipH', 'flipH', t('inspector.flipH')], ['flipV', 'flipV', t('inspector.flipV')], ['resetTransform', 'zoomReset', t('inspector.reset')]], 'icons-only')}
    ${kfSection(ctx, VISUAL_KEYFRAME_PROPS)}
    ${media ? `${heading('fitFill', t('inspector.fit'))}${choice(ctx, 'transform.fit', [['fit', t('inspector.fitFit'), 'fitContain'], ['fill', t('inspector.fitFill'), 'fitFill'], ['stretch', t('inspector.fitStretch'), 'fitStretch']])}
      ${heading('cropClip', t('inspector.crop'))}
      ${['l', 't', 'r', 'b'].map((side) => slider(ctx, `transform.crop.${side}`, t(`inspector.crop.${side}`), 'cropClip', { min: 0, max: 45, step: 1, unit: '%', scale: 100 })).join('')}
      ${clip.type === 'video' ? `${heading('reframe', t('reframe.section'))}<p class="muted small">${escapeHtml(t('reframe.note'))}</p>${buttons([['autoReframe', 'reframe', t('reframe.title'), clip.sphere ? 'disabled' : ''], ['track:reframe', 'followFrame', t('track.reframe'), clip.sphere ? 'disabled' : '']])}` : ''}
      ${sphereSection(ctx)}` : ''}`;
}

/** The view into a 360° video or picture. */
function sphereSection(ctx) {
  const { t, clip } = ctx;
  const on = Boolean(clip.sphere);
  return `${heading('sphere360', t('sphere.title'))}
    ${check(ctx, '@sphere', t('sphere.on'), 'sphere360', on)}
    ${on ? `${choice(ctx, 'sphere.mode', [['flat', t('sphere.flat'), 'exportFrame'], ['planet', t('sphere.planet'), 'globe']])}
      ${slider(ctx, 'sphere.yaw', t('sphere.yaw'), 'flipH', { min: -180, max: 180, unit: '°', kf: 'yaw' })}
      ${clip.sphere.mode === 'flat' ? `${slider(ctx, 'sphere.pitch', t('sphere.pitch'), 'flipV', { min: -90, max: 90, unit: '°', kf: 'pitch' })}` : ''}
      ${slider(ctx, 'sphere.fov', t('sphere.fov'), 'zoomIn', { min: 30, max: 150, unit: '°', kf: 'fov' })}
      ${clip.sphere.mode === 'flat' ? slider(ctx, 'sphere.roll', t('sphere.roll'), 'rotateCw', { min: -180, max: 180, unit: '°' }) : ''}
      ${kfSection(ctx, SPHERE_KEYFRAME_PROPS)}` : ''}
    <p class="muted small">${escapeHtml(t(on ? 'sphere.drag' : 'sphere.note'))}</p>`;
}

/** The style a text has now (every field of the style matches; the fullest match wins), or null. */
function styleOf(text) {
  let best = null;
  let most = 0;
  for (const s of TEXT_STYLES) {
    const fields = Object.entries(s.text ?? {}).filter(([key]) => key !== 'content');
    if (fields.length > most && fields.every(([key, value]) => text[key] === value)) { best = s; most = fields.length; }
  }
  return best;
}

/** Text styles: a category, then that category's styles as small pictures (they scroll in their own box). */
function textStylePicker(ctx) {
  const { app, t, clip, L } = ctx;
  const match = styleOf(clip.text);
  const cat = TEXT_CATEGORY_IDS.includes(app.state.insTextCategory) ? app.state.insTextCategory : match?.cat ?? TEXT_CATEGORY_IDS[0];
  const styles = TEXT_STYLES.filter((s) => s.cat === cat);
  return `${row('filter', t('textCat.category'), `<select data-ins-text-category data-icon="${TEXT_CATEGORIES.find((c) => c.id === cat).icon}" aria-label="${escapeHtml(t('textCat.choose'))}">${TEXT_CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === cat ? 'selected' : ''}>${escapeHtml(`${nameOf(c, L)} (${TEXT_STYLES.filter((s) => s.cat === c.id).length})`)}</option>`).join('')}</select>`)}
    <div class="ins-style-grid" role="listbox" aria-label="${escapeHtml(t('inspector.textStyle'))}">${styles.map((s) => `<button class="ins-style ${s === match ? 'active' : ''}" data-text-style="${s.id}" role="option" aria-selected="${s === match}" title="${escapeHtml(nameOf(s, L))}"><canvas class="lib-canvas" width="192" height="108" data-preview="text:${s.id}" data-lazy></canvas><span>${escapeHtml(nameOf(s, L))}</span></button>`).join('')}</div>`;
}

function textTab(ctx) {
  const { app, t, clip, L } = ctx;
  const text = clip.text;
  const fonts = app.fontOptions();
  return `<textarea class="ins-text" rows="3" data-clip-field="text.content" data-focus-text aria-label="${escapeHtml(t('inspector.textContent'))}">${escapeHtml(text.content)}</textarea>
    ${heading('textStyle', t('inspector.textStyle'))}
    ${textStylePicker(ctx)}
    ${row('font', t('inspector.font'), `<select data-clip-field="text.font" data-icon="font" aria-label="${escapeHtml(t('inspector.font'))}">${fonts.map(([v, label]) => `<option value="${escapeHtml(v)}" ${fontOptionAttrs(v)} ${(text.font ?? '') === v ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`)}
    ${slider(ctx, 'text.size', t('inspector.size'), 'textTool', { min: 12, max: 400, step: 1 })}
    ${row('bold', t('inspector.weight'), `<select data-clip-field="text.weight" data-icon="bold" aria-label="${escapeHtml(t('inspector.weight'))}">${[300, 400, 500, 600, 700, 800, 900].map((w) => `<option value="${w}" ${Number(text.weight) === w ? 'selected' : ''}>${w}</option>`).join('')}</select>`)}
    ${row('textAlignCenter', t('inspector.align'), choice(ctx, 'text.align', [['left', t('inspector.alignLeft'), 'textAlignLeft'], ['center', t('inspector.alignCenter'), 'textAlignCenter'], ['right', t('inspector.alignRight'), 'textAlignRight']], text.align ?? 'center', { cls: 'icons-only' }))}
    ${check(ctx, 'text.italic', t('inspector.italic'), 'italic')}
    ${check(ctx, 'text.upper', t('inspector.upper'), 'textTool')}
    ${colour(ctx, 'text.color', t('inspector.colour'), 'textColor')}
    ${colour(ctx, 'text.stroke', t('inspector.outline'), 'lineColor', text.stroke || '#000000')}
    ${slider(ctx, 'text.strokeWidth', t('inspector.outlineWidth'), 'lineColor', { min: 0, max: 20, step: 1 })}
    ${colour(ctx, 'text.box', t('inspector.box'), 'fillColor', text.box || '#000000')}
    ${slider(ctx, 'text.boxOpacity', t('inspector.boxOpacity'), 'fillColor', { min: 0, max: 100, step: 1, unit: '%', scale: 100, value: text.box ? text.boxOpacity ?? 1 : 0 })}
    ${check(ctx, 'text.shadow', t('inspector.shadow'), 'shadow')}
    ${slider(ctx, 'text.letterSpacing', t('inspector.spacing'), 'textTool', { min: 0, max: 40, step: 1 })}
    ${slider(ctx, 'text.width', t('inspector.textWidth'), 'fitWidth', { min: 10, max: 100, step: 1, unit: '%', scale: 100 })}
    ${heading('wordHighlight', t('karaoke.title'))}
    ${choice(ctx, 'text.karaoke', [['', t('inspector.none'), 'close'], ['color', t('karaoke.color'), 'textColor'], ['fill', t('karaoke.fill'), 'captions'], ['box', t('karaoke.box'), 'wordHighlight'], ['underline', t('karaoke.underline'), 'underline']], text.karaoke ?? '')}
    ${text.karaoke ? colour(ctx, 'text.karaokeColor', t('karaoke.accent'), 'fillColor', text.karaokeColor || '#ffd60a') : ''}
    <p class="muted small">${escapeHtml(t('karaoke.note'))}</p>`;
}

function shapeTab(ctx) {
  const { t } = ctx;
  const { shape } = ctx.clip;
  return `${heading('regionSelect', t('submenu.areas'))}
    ${choice(ctx, 'shape.area', [['', t('area.plain'), 'fillColor'], ['blur', t('area.blurShort'), 'fxBlur'], ['pixelate', t('area.pixelateShort'), 'conceal'], ['spotlight', t('area.spotlightShort'), 'highlightArea'], ['magnify', t('area.magnifyShort'), 'magnifyArea']], shape.area ?? '')}
    ${shape.area ? slider(ctx, 'shape.areaAmount', t('area.amount'), 'adjustSliders', { min: 0, max: 100, unit: '%', scale: 100, value: shape.areaAmount ?? 0.5 }) : ''}
    ${shape.area ? '' : colour(ctx, 'shape.fill', t('inspector.fill'), 'fillColor')}
    ${colour(ctx, 'shape.stroke', t('inspector.outline'), 'lineColor', ctx.clip.shape.stroke || '#000000')}
    ${slider(ctx, 'shape.strokeWidth', t('inspector.outlineWidth'), 'lineColor', { min: 0, max: 40, step: 1 })}`;
}

/** The presets of one category, and the list to choose it from; it opens at the category of `current`. */
function inCategory({ app, t, L }, kind, categories, list, current) {
  const chosen = app.state.presetCategory?.[kind];
  const cat = categories.some((c) => c.id === chosen) ? chosen : list.find((x) => x.id === current)?.cat ?? categories[0].id;
  const menu = row('filter', t('textCat.category'), `<select data-preset-category="${kind}" data-icon="${categories.find((c) => c.id === cat).icon}" aria-label="${escapeHtml(t('textCat.choose'))}">${categories.map((c) => `<option value="${c.id}" ${c.id === cat ? 'selected' : ''}>${escapeHtml(`${nameOf(c, L)} (${list.filter((x) => x.cat === c.id).length})`)}</option>`).join('')}</select>`);
  return { menu, items: list.filter((x) => x.cat === cat) };
}

function colorTab(ctx) {
  const { t, clip, L } = ctx;
  const looks = inCategory(ctx, 'filter', LOOK_CATEGORIES, FILTERS, clip.filter);
  const none = FILTERS[0];
  return `${heading('filters', t('inspector.filters'))}${looks.menu}
    <div class="ins-choices filters">${(looks.items.includes(none) ? looks.items : [none, ...looks.items]).map((f) => `<button class="ins-choice filter-chip ${clip.filter === f.id ? 'active' : ''}" data-clip-set="filter=${escapeHtml(JSON.stringify(f.id))}" data-filter-preview="${f.id}" title="${escapeHtml(nameOf(f, L))}"><span>${escapeHtml(nameOf(f, L))}</span></button>`).join('')}</div>
    ${clip.filter !== 'none' ? slider(ctx, 'filterAmount', t('inspector.filterAmount'), 'filters', { min: 0, max: 100, unit: '%', scale: 100 }) : ''}
    ${heading('lutFile', t('lut.title'))}
    ${ctx.project.luts.length ? `<div class="ins-choices">${[{ id: '', name: t('inspector.none') }, ...ctx.project.luts].map((l) => `<button class="ins-choice ${clip.lut === l.id ? 'active' : ''}" data-clip-set="lut=${escapeHtml(JSON.stringify(l.id))}" title="${escapeHtml(l.name)}">${icon(l.id ? 'lutFile' : 'close')}<span>${escapeHtml(l.name)}</span></button>`).join('')}</div>` : `<p class="muted small">${escapeHtml(t('lut.note'))}</p>`}
    ${clip.lut ? slider(ctx, 'lutAmount', t('inspector.filterAmount'), 'lutFile', { min: 0, max: 100, unit: '%', scale: 100 }) : ''}
    ${buttons([['importLut', 'importMedia', t('lut.import')]])}
    ${heading('adjustSliders', t('inspector.adjust'))}
    ${['video', 'image'].includes(clip.type) ? buttons([['autoColour', 'autoColour', t('more.autoColour')]]) : ''}
    ${ADJUST.map(([key, glyph]) => slider(ctx, `adjust.${key}`, t(`adjust.${key}`), glyph, { min: ['vignette', 'grain', 'sharpen'].includes(key) ? 0 : -100, max: 100 })).join('')}
    ${buttons([['resetAdjust', 'zoomReset', t('inspector.resetAdjust')]])}`;
}

function effectsTab(ctx) {
  const { t, clip, L } = ctx;
  const on = new Map(clip.effects.map((e) => [e.id, e.amount]));
  const effects = inCategory(ctx, 'effect', EFFECT_CATEGORIES, EFFECTS, clip.effects.at(-1)?.id);
  return `<p class="muted small">${escapeHtml(t('inspector.effectsBlurb'))}</p>${effects.menu}
    <div class="ins-choices effects">${effects.items.map((e) => `<button class="ins-choice ${on.has(e.id) ? 'active' : ''}" data-effect-toggle="${e.id}" title="${escapeHtml(nameOf(e, L))}">${icon(e.icon)}<span>${escapeHtml(nameOf(e, L))}</span></button>`).join('')}</div>
    ${clip.effects.map((e, i) => slider(ctx, `effects.${i}.amount`, nameOf(EFFECTS.find((x) => x.id === e.id) ?? { ko: e.id, en: e.id }, L), EFFECTS.find((x) => x.id === e.id)?.icon ?? 'fxGlow', { min: 0, max: 100, unit: '%', scale: 100 })).join('')}
    ${clip.effects.length ? buttons([['clearEffects', 'trash', t('inspector.clearEffects')]]) : ''}
    ${['video', 'image'].includes(clip.type) ? `${heading('aiCutout', t('submenu.person'))}${buttons([['aiRemoveBg', 'aiCutout', t('ai.removeBg')], ['blurBackground', 'backBlur', t('more.backBlur')], ['changeBackground', 'backReplace', t('more.back')]])}` : ''}
    ${clip.type === 'video' ? `${heading('restorePhoto', t('submenu.repair'))}
      ${buttons([['stabilize', 'stabilize', t('repair.stabilize')], ['denoiseVideo', 'denoiseVideo', t('repair.denoiseVideo')], ['deinterlace', 'deinterlace', t('repair.deinterlace')], ['removeLogo', 'removeLogo', t('more.logo'), clip.sphere ? 'disabled' : ''], ['cutBars', 'cropBars', t('more.bars')], ['aiEnhance', 'aiEnhance', t('more.enhance')]])}
      <p class="muted small">${escapeHtml(t('repair.note'))}</p>
      ${heading('trackMotion', t('submenu.track'))}
      ${buttons([['track:blur', 'fxBlur', t('track.blur')], ['track:pixelate', 'conceal', t('track.pixelate')], ['track:spotlight', 'highlightArea', t('track.spotlight')], ['track:magnify', 'magnifyArea', t('track.magnify')], ['track:text', 'textTitle', t('track.text')], ['track:arrow', 'arrowDown', t('track.arrow')]].map((b) => [...b, clip.sphere ? 'disabled' : '']))}
      <p class="muted small">${escapeHtml(t('track.note'))}</p>` : ''}`;
}

function speedTab(ctx) {
  const { t, clip } = ctx;
  return `${heading('speedClip', t('inspector.speed'))}
    ${choice(ctx, '@speed', SPEEDS.map((s) => [s, `${s}×`]), clip.speed)}
    ${slider(ctx, '@speed', t('inspector.speedExact'), 'speed', { min: MIN_SPEED, max: MAX_SPEED, step: 0.05, unit: '×', value: clip.speed })}
    <p class="muted small">${escapeHtml(t('inspector.speedNote', { length: clip.duration.toFixed(2) }))}</p>
    ${check(ctx, 'reverse', t('inspector.reverse'), 'reverseClip')}
    ${clip.type === 'video' ? `${buttons([['smoothSlow', 'smoothSlow', t('repair.smoothSlow'), clip.speed < 1 ? '' : 'disabled']])}<p class="muted small">${escapeHtml(t('repair.slowNote'))}</p>` : ''}
    ${heading('split', t('inspector.edit'))}
    ${buttons([['split', 'split', t('action.split')], ['freeze', 'snapshot', t('inspector.freeze'), clip.type === 'video' ? '' : 'disabled'], ['detachAudio', 'trackAudio', t('inspector.detachAudio'), clip.type === 'video' && !clip.muted ? '' : 'disabled'], ['boomerang', 'boomerang', t('more.boomerang')], ['repeatClip', 'repeatClip', t('more.repeat')]])}`;
}

function audioTab(ctx) {
  const { t, project, clip } = ctx;
  const sound = hasSound(project, clip);
  return `${!sound ? `<p class="muted small">${escapeHtml(t('inspector.noSound'))}</p>` : ''}
    ${slider(ctx, 'volume', t('inspector.volume'), 'volume', { min: 0, max: 400, unit: '%', scale: 100, kf: sound ? 'volume' : null })}
    ${kfSection(ctx, ['volume'])}
    ${check(ctx, 'muted', t('inspector.mute'), 'volumeMute')}
    ${slider(ctx, 'audioFadeIn', t('inspector.audioFadeIn'), 'audioFadeIn', { min: 0, max: Math.min(10, clip.duration), step: 0.1, unit: ' s' })}
    ${slider(ctx, 'audioFadeOut', t('inspector.audioFadeOut'), 'audioFadeOut', { min: 0, max: Math.min(10, clip.duration), step: 0.1, unit: ' s' })}
    ${check(ctx, 'enhance', t('inspector.enhance'), 'speech')}
    <p class="muted small">${escapeHtml(t('inspector.enhanceNote'))}</p>
    ${clip.type === 'video' ? buttons([['detachAudio', 'trackAudio', t('inspector.detachAudio'), clip.muted ? 'disabled' : '']]) : ''}
    ${heading('denoise', t('inspector.cleanUp'))}
    ${buttons([['levelSounds', 'levelSound', t('more.level'), sound ? '' : 'disabled'], ['duckMusic', 'duckMusic', t('more.duck'), sound && clip.type === 'audio' ? '' : 'disabled'], ['removeSilence', 'removeSilence', t('action.removeSilence'), sound ? '' : 'disabled'], ['aiNoise', 'aiNoise', t('more.noise'), sound ? '' : 'disabled'], ['denoise', 'denoise', t('action.denoise'), sound ? '' : 'disabled'], ['cleanVoice', 'enhanceVoice', t('action.cleanVoice'), sound ? '' : 'disabled']])}
    <p class="muted small">${escapeHtml(t('inspector.cleanUpNote'))}</p>
    ${sound ? soundSection(ctx) : ''}`;
}

/** Sound effects: a changed voice, pitch, echo, room, bass and the equaliser. */
function soundSection(ctx) {
  const { t, clip } = ctx;
  const fx = clip.audioFx;
  const one = (key, glyph, max, min = 0, unit = '%') => slider(ctx, `audioFx.${key}`, t(`soundFx.${key}`), glyph, { min, max, unit, value: fx?.[key] ?? 0 });
  const eq = fx?.eq ?? EQ_BANDS.map(() => 0);
  const preset = Object.keys(EQ_PRESETS).find((id) => EQ_PRESETS[id].every((v, i) => v === eq[i]));
  return `${heading('soundFx', t('soundFx.title'))}
    ${choice(ctx, 'audioFx.voice', VOICES.map((id) => [id, t(`soundFx.voice.${id}`)]), fx?.voice ?? 'none')}
    ${one('pitch', 'audioFadeIn', 12, -12, '')}${one('echo', 'loopPlay', 100)}${one('reverb', 'layoutFull', 100)}${one('bass', 'volume', 12, 0, ' dB')}
    ${heading('eqSliders', t('player.eq'))}
    ${choice(ctx, '@eq', Object.keys(EQ_PRESETS).map((id) => [id, t(`player.preset.${id}`)]), preset ?? '')}
    ${EQ_BANDS.map((hz, i) => slider(ctx, `audioFx.eq.${i}`, hz < 1000 ? `${hz} Hz` : `${hz / 1000} kHz`, 'eqSliders', { min: -12, max: 12, unit: ' dB', value: eq[i] })).join('')}
    ${buttons([['soundReset', 'refresh', t('soundFx.reset'), fx ? '' : 'disabled']])}`;
}

function fadeTab(ctx) {
  const { t, clip } = ctx;
  const max = Math.min(10, clip.duration);
  const visual = isVisual(clip);
  return `${visual ? `${slider(ctx, 'fadeIn', t('inspector.fadeIn'), 'animIn', { min: 0, max, step: 0.1, unit: ' s' })}${slider(ctx, 'fadeOut', t('inspector.fadeOut'), 'animOut', { min: 0, max, step: 0.1, unit: ' s' })}` : ''}
    ${hasSound(ctx.project, clip) ? `${slider(ctx, 'audioFadeIn', t('inspector.audioFadeIn'), 'audioFadeIn', { min: 0, max, step: 0.1, unit: ' s' })}${slider(ctx, 'audioFadeOut', t('inspector.audioFadeOut'), 'audioFadeOut', { min: 0, max, step: 0.1, unit: ' s' })}` : ''}
    ${buttons([['fadeBoth', 'adjFade', t('inspector.fadeBoth')], ['fadeNone', 'close', t('inspector.fadeNone')]])}`;
}

function animationTab(ctx) {
  const { t, L } = ctx;
  const list = ANIMATIONS.map((a) => [a.id, nameOf(a, L)]);
  return `${heading('animIn', t('inspector.animIn'))}${choice(ctx, 'animIn', list)}
    ${heading('animOut', t('inspector.animOut'))}${choice(ctx, 'animOut', list)}
    ${slider(ctx, 'animDuration', t('inspector.animDuration'), 'speed', { min: 0.1, max: 3, step: 0.1, unit: ' s' })}
    ${heading('layoutFull', t('inspector.motion'))}${choice(ctx, 'motion', MOTIONS.map((m) => [m.id, nameOf(m, L)]))}`;
}

function transitionTab(ctx) {
  const { t, project, clip, L } = ctx;
  const partner = transitionPartner(project, { ...clip, transition: clip.transition ?? { kind: 'crossfade', duration: 1 } });
  const current = clip.transition?.kind ?? 'none';
  const transitions = inCategory(ctx, 'transition', TRANSITION_CATEGORIES, TRANSITIONS, current);
  return `<p class="muted small">${escapeHtml(partner ? t('inspector.transitionBlurb') : t('inspector.transitionNoPartner'))}</p>${transitions.menu}
    <div class="ins-choices transitions">
      <button class="ins-choice ${current === 'none' ? 'active' : ''}" data-transition-set="none">${icon('close')}<span>${escapeHtml(t('inspector.none'))}</span></button>
      ${transitions.items.map((tr) => `<button class="ins-choice ${current === tr.id ? 'active' : ''}" data-transition-set="${tr.id}" title="${escapeHtml(nameOf(tr, L))}">${icon(tr.icon)}<span>${escapeHtml(nameOf(tr, L))}</span></button>`).join('')}
    </div>
    ${clip.transition ? slider(ctx, 'transition.duration', t('inspector.transitionLength'), 'speed', { min: 0.1, max: 3, step: 0.1, unit: ' s' }) : ''}
    ${buttons([['transitionAll', 'transitionAdd', t('inspector.transitionAll'), clip.transition ? '' : 'disabled']])}`;
}

function chromaTab(ctx) {
  const { t, clip } = ctx;
  const on = Boolean(clip.chroma);
  return `<p class="muted small">${escapeHtml(t('inspector.chromaBlurb'))}</p>
    ${row('layoutPip', t('inspector.chromaOn'), `<label class="switch-wrap"><input type="checkbox" data-chroma-toggle ${on ? 'checked' : ''} aria-label="${escapeHtml(t('inspector.chromaOn'))}" /><span class="switch" aria-hidden="true"></span></label>`)}
    ${on ? `${colour(ctx, 'chroma.color', t('inspector.chromaColour'), 'fillColor', clip.chroma.color)}
      ${slider(ctx, 'chroma.similarity', t('inspector.chromaSimilarity'), 'filters', { min: 0, max: 100, unit: '%', scale: 100 })}
      ${slider(ctx, 'chroma.smoothness', t('inspector.chromaSmoothness'), 'adjFade', { min: 0, max: 100, unit: '%', scale: 100 })}
      ${slider(ctx, 'chroma.spill', t('inspector.chromaSpill'), 'adjTint', { min: 0, max: 100, unit: '%', scale: 100 })}` : ''}
    ${removeBgSection(ctx)}`;
}

/** Background removal (person cut-out) by the AI pack's model: on/off and how its masks stand. */
function removeBgSection({ app, t, clip }) {
  const on = Boolean(clip.removeBg);
  const status = app.ai?.maskStatus(clip) ?? { state: 'missing' };
  const text = status.state === 'working' ? t('ai.maskWorking', { done: status.done ?? 0, total: status.total ?? 0 })
    : on && status.state === 'ready' ? t('ai.maskReady') : on ? t('ai.maskMissing') : t('ai.removeBgBlurb');
  return `${heading('aiCutout', t('ai.removeBg'))}
    ${row('aiCutout', t('ai.removeBg'), `<label class="switch-wrap"><input type="checkbox" data-ai-bg-toggle ${on ? 'checked' : ''} ${status.state === 'working' ? 'disabled' : ''} aria-label="${escapeHtml(t('ai.removeBg'))}" /><span class="switch" aria-hidden="true"></span></label>`)}
    <p class="muted small" data-ai-mask-state="${status.state}">${escapeHtml(text)}</p>
    ${on ? buttons([['aiReanalyse', 'refresh', t('ai.reanalyse'), status.state === 'working' ? 'disabled' : '']]) : ''}`;
}

export { mediaOf };
