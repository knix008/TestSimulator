// The custom background editor (popup kind "background", run by popup.js like popup-video.js): the
// type (solid, linear or radial gradient, pattern, moving), its colours, angle, scale and speed, and
// a name, with a live preview. Answers { action: 'save', item, add } or { action: 'delete' }; the main
// window keeps the list in the settings (domain/presets-backgrounds.js).
//
// params: { item } = the saved background being edited (none: a new one).
import {
  CUSTOM_COLOURS, CUSTOM_LIMITS, CUSTOM_NAME_MAX, CUSTOM_TYPES, customGenerator, defaultCustomBackground, MOTION_KINDS, normalizeCustomBackground, PATTERN_KINDS,
} from './domain/presets-backgrounds.js';
import { drawGenerator } from './render/graphics.js';

const TYPE_ICONS = { solid: 'backgroundMenu', linear: 'bgGradient', radial: 'trCircle', pattern: 'bgPattern', animated: 'animBokeh' };
/** Which controls each type shows. */
const USES = {
  solid: [], linear: ['angle'], radial: [], pattern: ['pattern', 'angle', 'scale', 'speed'], animated: ['motion', 'speed'],
};
const SLIDERS = { angle: { step: 1, glyph: 'rotateRight' }, scale: { step: 0.05, glyph: 'zoomIn' }, speed: { step: 0.05, glyph: 'speed' } };

const sliderText = (h, field, value) => (field === 'speed' && value === 0 ? h.t('bgCustom.still') : field === 'angle' ? `${Math.round(value)}°` : `${Number(value).toFixed(2)}×`);

function draftOf(h) {
  if (!h.state.draft) {
    const saved = normalizeCustomBackground(h.P().item);
    h.state.draft = saved ? { ...saved } : defaultCustomBackground('linear');
  }
  return h.state.draft;
}

function slider(h, field, d) {
  const [min, max] = CUSTOM_LIMITS[field];
  const { step, glyph } = SLIDERS[field];
  const label = h.t(`bgCustom.${field}`);
  return h.row(glyph, label, `<span class="bgx-slider"><input type="range" min="${min}" max="${max}" step="${step}" value="${d[field]}" data-video-field="${field}" aria-label="${h.escapeHtml(label)}" />
    <output class="bgx-value" data-bgx-value="${field}">${h.escapeHtml(sliderText(h, field, d[field]))}</output></span>`);
}

/** Draws the preview every frame while the editor is open (a moving background moves). */
function startPreview(h) {
  if (h.state.bgxLoop) return;
  const t0 = performance.now();
  const frame = () => {
    const canvas = h.root.querySelector('#bgx-preview');
    if (!canvas) { h.state.bgxLoop = null; return; }
    const d = h.state.draft;
    if (d) {
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      try { drawGenerator(ctx, customGenerator(d), canvas.width, canvas.height, (performance.now() - t0) / 1000); } catch { /* the preview is decoration */ }
    }
    h.state.bgxLoop = requestAnimationFrame(frame);
  };
  h.state.bgxLoop = requestAnimationFrame(frame);
}

const backgroundPopup = {
  render(h) {
    const t = h.t;
    const L = h.L();
    const d = draftOf(h);
    const editing = Boolean(h.P().item?.id);
    const uses = USES[d.type];
    const types = `<span class="segmented bgx-types" role="radiogroup">${CUSTOM_TYPES.map((type) => `<button class="segment ${d.type === type ? 'active' : ''}" role="radio" aria-checked="${d.type === type}" data-video="type" data-value="${type}" title="${h.escapeHtml(t(`bgCustom.type.${type}`))}">${h.icon(TYPE_ICONS[type])}<span>${h.escapeHtml(t(`bgCustom.type.${type}`))}</span></button>`).join('')}</span>`;
    const options = (list, current) => list.map((x) => `<option value="${x.id}" ${x.id === current ? 'selected' : ''}>${h.escapeHtml(L === 'en' ? x.en : x.ko)}</option>`).join('');
    const colours = Array.from({ length: CUSTOM_COLOURS[d.type] }, (_, i) => {
      const label = t('bgCustom.colour', { n: i + 1 });
      return `<label class="bgx-colour" title="${h.escapeHtml(label)}"><input type="color" value="${h.escapeHtml(d.colors[i])}" data-video-field="color" data-index="${i}" aria-label="${h.escapeHtml(label)}" /><span>${h.escapeHtml(label)}</span></label>`;
    }).join('');
    const swap = CUSTOM_COLOURS[d.type] > 1 ? `<button class="icon-button" data-video="swap" title="${h.escapeHtml(t('bgCustom.swap'))}" aria-label="${h.escapeHtml(t('bgCustom.swap'))}">${h.icon('flipH')}</button>` : '';
    const body = `<div class="editor bgx-editor">
      <div class="bgx-side">
        <canvas id="bgx-preview" class="bgx-preview" width="384" height="216" aria-label="${h.escapeHtml(t('bgCustom.preview'))}"></canvas>
        <p class="muted small bgx-note">${h.icon('info')}<span>${h.escapeHtml(t('bgCustom.note'))}</span></p>
      </div>
      <div class="bgx-controls">
        ${h.row('layers', t('bgCustom.type'), types)}
        ${uses.includes('pattern') ? h.row('bgPattern', t('bgCustom.pattern'), `<select data-video-field="pattern" data-icon="bgPattern" aria-label="${h.escapeHtml(t('bgCustom.pattern'))}">${options(PATTERN_KINDS, d.pattern)}</select>`) : ''}
        ${uses.includes('motion') ? h.row('animBokeh', t('bgCustom.motion'), `<select data-video-field="motion" data-icon="animBokeh" aria-label="${h.escapeHtml(t('bgCustom.motion'))}">${options(MOTION_KINDS, d.motion)}</select>`) : ''}
        ${h.row('palette', t('bgCustom.colours'), `<span class="bgx-colours">${colours}${swap}</span>`)}
        ${['angle', 'scale', 'speed'].filter((f) => uses.includes(f)).map((f) => slider(h, f, d)).join('')}
        ${h.row('edit', t('bgCustom.name'), `<input type="text" maxlength="${CUSTOM_NAME_MAX}" data-video-field="name" value="${h.escapeHtml(d.name)}" placeholder="${h.escapeHtml(t('bgCustom.namePlaceholder'))}" aria-label="${h.escapeHtml(t('bgCustom.name'))}" />`)}
      </div>
    </div>`;
    const foot = `${editing ? h.button('bg-delete', t('bgCustom.delete'), 'trash', 'danger', '', 'data-video="delete"') : ''}<span class="grow"></span>
      ${h.button('close', t('common.cancel'), 'close')}
      ${h.button('bg-save-add', t('bgCustom.saveAdd'), 'plus', '', '', 'data-video="save-add"')}
      ${h.button('bg-save', t('bgCustom.save'), 'save', 'primary', '', 'data-video="save"')}`;
    h.root.innerHTML = h.frame({ glyph: 'bgCustom', title: t(editing ? 'bgCustom.titleEdit' : 'bgCustom.titleNew'), body, foot });
    h.fitHeight();
    h.ready();
    startPreview(h);
  },
  click(target, event, h) {
    const d = h.state.draft;
    const what = target.dataset.video;
    if (what === 'type') {
      const type = target.dataset.value;
      if (!CUSTOM_TYPES.includes(type) || type === d.type) return undefined;
      // A pattern starts still; going to a moving type gives it some pace.
      if (type === 'pattern' && d.type !== 'pattern') d.speed = 0;
      if (type === 'animated' && !(d.speed > 0)) d.speed = 1;
      d.type = type;
      return h.render();
    }
    if (what === 'swap') { const n = CUSTOM_COLOURS[d.type]; d.colors = [...d.colors.slice(0, n).reverse(), ...d.colors.slice(n)]; return h.render(); }
    if (what === 'save' || what === 'save-add') {
      const item = normalizeCustomBackground({ ...d, id: d.id || 'custom-draft' });
      if (!item) return undefined;
      return h.close({ action: 'save', add: what === 'save-add', item: { ...item, id: d.id || '' } });
    }
    if (what === 'delete') return h.close({ action: 'delete' });
    return undefined;
  },
  input(target, event, h) {
    const d = h.state.draft;
    const field = target.dataset.videoField;
    if (field === 'color') { d.colors[Number(target.dataset.index)] = target.value; return; }
    if (field === 'name') { d.name = target.value; return; }
    if (SLIDERS[field]) {
      d[field] = Number(target.value);
      const out = h.root.querySelector(`[data-bgx-value="${field}"]`);
      if (out) out.textContent = sliderText(h, field, d[field]);
    }
  },
  change(target, event, h) {
    const d = h.state.draft;
    const field = target.dataset.videoField;
    if (field === 'pattern' || field === 'motion') { d[field] = target.value; if (field === 'pattern') d.angle = PATTERN_KINDS.find((p) => p.id === target.value)?.angle ?? d.angle; return h.render(); }
    return backgroundPopup.input(target, event, h);
  },
  primary: 'bg-save',
};

export const BACKGROUND_POPUPS = { background: backgroundPopup };
