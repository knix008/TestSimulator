// Named settings of the drawing brush and of how a material draws, kept with the other presets (scenepresets.js).
import { SCENE_PRESETS } from './scenepresets.js';
import { GP_BRUSHES, brushOf, setBrush } from './gpencilbrush.js';
import { GP_STYLE, materialStyle, ownStyle, slotMaterial } from './gpencildata.js';
import { drawingOf } from './gpencileditops.js';

const EMPTY = Object.freeze({});
const painting = (ctx) => ctx.doc.mode === 'PAINT_GPENCIL' && Boolean(drawingOf(ctx));
const material = (ctx) => { const obj = drawingOf(ctx); return obj ? slotMaterial(ctx.doc, obj, obj.data.activeMaterial ?? 0) : null; };
const NOT_LOOK = ['hide', 'lock', 'ghost', 'pass', 'strokeImage', 'fillImage'];

SCENE_PRESETS.drawingBrush = {
  op: 'scene.gpencil_brush_preset_add', en: 'Grease Pencil Brush Preset', ko: '그리스 펜슬 브러시 프리셋',
  of: (ctx) => (painting(ctx) ? ctx.doc.drawing?.brushes?.['PAINT.DRAW'] ?? EMPTY : null), make: (ctx) => setBrush(ctx.doc, 'PAINT', 'DRAW', {}), plain: (ctx, path) => brushOf(ctx.doc, 'PAINT', 'DRAW')[path],
  keys: Object.keys(GP_BRUSHES.PAINT.DRAW.settings).filter((k) => !['color', 'colorMode', 'colorOn', 'colorFactor'].includes(k)),
  ready: {
    Pencil: ['연필', { radius: 0.006, strength: 0.6, pressureSize: true, pressureStrength: true, softness: 0.2, smooth: 0.2, randomStrength: 0.15 }],
    'Ink Pen': ['잉크 펜', { radius: 0.012, strength: 1, pressureSize: true, pressureStrength: false, softness: 0, smooth: 0.5, randomStrength: 0 }],
    'Broad Marker': ['굵은 마커', { radius: 0.05, strength: 0.7, pressureSize: false, pressureStrength: false, softness: 0, smooth: 0.35, angle: 30, angleFactor: 0.6, randomStrength: 0 }],
    Airbrush: ['에어브러시', { radius: 0.12, strength: 0.3, pressureSize: false, pressureStrength: true, softness: 1, smooth: 0.5, angleFactor: 0, randomStrength: 0 }],
  },
};
SCENE_PRESETS.drawingMaterial = {
  op: 'scene.gpencil_material_preset_add', en: 'Grease Pencil Material Preset', ko: '그리스 펜슬 재질 프리셋',
  of: (ctx) => { const m = material(ctx); return m ? m.gp ?? EMPTY : null; }, make: (ctx) => ownStyle(material(ctx)), plain: (ctx, path) => materialStyle(material(ctx))[path],
  keys: Object.keys(GP_STYLE).filter((k) => !NOT_LOOK.includes(k)),
  ready: {
    'Stroke Only': ['선만', { showStroke: true, strokeStyle: 'SOLID', showFill: false }], 'Fill Only': ['채움만', { showStroke: false, showFill: true, fillStyle: 'SOLID' }], 'Stroke and Fill': ['선과 채움', { showStroke: true, strokeStyle: 'SOLID', showFill: true, fillStyle: 'SOLID' }],
    'Fading Fill': ['번지는 채움', { showStroke: false, showFill: true, fillStyle: 'GRADIENT', gradientType: 'RADIAL' }],
  },
};
