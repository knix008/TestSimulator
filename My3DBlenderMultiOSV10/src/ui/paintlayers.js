// What painting on an image needs in both places it happens (the 3D view and the Image Editor): the pixels a brush works on, and
// the controls for paint layers and the stencil.
import { LAYER_BLENDS, flattenLayers } from '../core/paint.js';
import { refreshLayers } from '../core/ops.js';
import { encodeImageData } from './render.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { button, numField, row, select } from './widgets.js';

/** The pixels to paint: the image's own, or its active layer's. `done(box)` after each dab, `store()` when the stroke ends. */
export function paintBuffer(app, id) {
  const image = app.doc.images.find((i) => i.id === id);
  const entry = app.images[id];
  const layer = image?.layers?.[image.activeLayer ?? 0];
  const held = layer && entry.layers?.[layer.id];
  if (!held) {
    return {
      width: entry.width, height: entry.height, rgba: entry.rgba,
      done() { entry.version = (entry.version ?? 0) + 1; },
      store() { if (image) { image.dataUrl = encodeImageData(entry); entry.src = image.dataUrl; } },
    };
  }
  return {
    width: entry.width, height: entry.height, rgba: held.rgba,
    done(box) { flattenLayers(image.layers.map((l) => ({ ...l, rgba: entry.layers[l.id]?.rgba })), entry, box); entry.version = (entry.version ?? 0) + 1; },
    store() {
      layer.dataUrl = encodeImageData({ width: entry.width, height: entry.height, rgba: held.rgba });
      held.src = layer.dataUrl;
      image.dataUrl = encodeImageData(entry);
      entry.src = image.dataUrl;
    },
  };
}

export function stencilControls(app, tool, refresh) {
  const out = [row(t('Stencil', '스텐실'), select({ value: tool.stencil, options: [['', t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], testid: 'stencil-image', onChange: (v) => { tool.stencil = v; refresh(); } }))];
  if (!tool.stencil) return out;
  out.push(
    row(t('Use As', '쓰임'), select({ value: tool.stencilMode, options: [['COLOR', t('Color', '색')], ['MASK', t('Mask', '마스크')]], testid: 'stencil-mode', onChange: (v) => { tool.stencilMode = v; } })),
    row(t('Stencil Size', '스텐실 크기'), numField({ value: tool.stencilSize, step: 8, min: 2, max: 8192, testid: 'stencil-size', onChange: (v) => { tool.stencilSize = v; } })),
    row(t('Stencil Angle', '스텐실 각도'), numField({ value: tool.stencilAngle, step: 5, testid: 'stencil-angle', onChange: (v) => { tool.stencilAngle = v; } })),
  );
  return out;
}

/** The list of paint layers, top one first, with what can be done to them. */
export function layerControls(app, image, refresh = () => {}) {
  const showImage = () => { for (const e of app.editorsOf('image')) e.refresh?.(); app.invalidate(); refresh(); };
  const op = (id, props = {}) => { app.op(id, { image: image.id, ...props }); showImage(); };
  const settings = (label, final = true) => { refreshLayers(app.ctx, image); app.changed(label, final); if (final) showImage(); };
  const list = image.layers ?? [];
  const active = list[image.activeLayer ?? 0];
  const tool = (name, title, on, testid, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick: (e) => { e.stopPropagation(); on(); } }, icon(name, 12));
  const out = [h('div', { className: 'note-line' }, t(`Paint Layers of ${image.name}`, `${image.name}의 페인트 레이어`))];
  if (list.length) {
    out.push(h('div', { className: 'slot-list', dataset: { testid: 'paint-layers' } }, list.map((l, i) => h('div', { className: `slot${l === active ? ' on' : ''}`, dataset: { testid: `paint-layer-${i}` }, onClick: () => { image.activeLayer = i; app.changed('Active Layer', true); showImage(); } },
      h('span', { className: 'name' }, l.name),
      tool(l.hide ? 'eye-off' : 'eye', t('Show or hide', '보이기·숨기기'), () => { l.hide = !l.hide; settings('Layer Visibility'); }, `paint-layer-hide-${i}`),
      tool('up', t('Move up', '위로'), () => op('image.layer_move', { index: i, by: 1 }), `paint-layer-up-${i}`, i === list.length - 1),
      tool('down', t('Move down', '아래로'), () => op('image.layer_move', { index: i, by: -1 }), `paint-layer-down-${i}`, i === 0),
      tool('delete', t('Remove', '제거'), () => op('image.layer_remove', { index: i }), `paint-layer-remove-${i}`, list.length < 2))).reverse()));
    if (active) {
      out.push(
        row(t('Opacity', '불투명도'), numField({ value: active.opacity ?? 1, step: 0.05, min: 0, max: 1, testid: 'paint-layer-opacity', onChange: (v, final) => { active.opacity = v; settings('Layer Opacity', final); } })),
        row(t('Blend', '혼합'), select({ value: active.blend ?? 'MIX', options: LAYER_BLENDS, testid: 'paint-layer-blend', onChange: (v) => { active.blend = v; settings('Layer Blending'); } })),
      );
    }
  }
  out.push(button(t('Add Layer', '레이어 추가'), () => op('image.layer_add'), { icon: 'add', className: 'block', testid: 'paint-layer-add' }));
  if (list.length) out.push(button(t('Flatten', '하나로 합치기'), () => op('image.layer_flatten'), { className: 'block', testid: 'paint-layer-flatten' }));
  return out;
}
