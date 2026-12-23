// The word processor's window for everything an object has (Object properties…): size and turning, where
// it stands and how the text goes around it, its margins and caption, line, fill, shadow, the light and
// crop of a picture, the place of the text in a box, an equation's script, a field's words, decorative
// text and the description; and typing in a shape, keeping an embedded object's file. wordobjects.js
// joins it with the table, picture and review tools. What asks takes the answers instead (`values`).
import { formDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import * as native from './platform/native.js';
import { opensHere } from './slide/insertplus.js';
import { escapeHtml } from './ui/dom.js';
import { lineParts } from './editor/tablelook.js';
import { placementOf, setPlacement, isObject, WRAPS } from './editor/placement.js';
import { objectX, setObjectX, setMore, moreOf, sizeOf, cutOf, forgetPlace } from './editor/picturelook.js';
import { setCrop, orderObjects } from './editor/pictureops.js';
import { paintShape } from './editor/shapes.js';
import { bodyOf, makeDrawn } from './editor/drawnlook.js';
import { captionOf, enterText, fitGroup, frameOf, groupHolding, isGroup, prepareDrawn, setCaption, setSize, takesText } from './editor/drawnedit.js';
import { mathml } from './ui/equationwindow.js';

const MM = 25.4 / 72;
const round = (v, by = 100) => Math.round(v * by) / by;
const mm = (pt) => round((pt || 0) * MM);
const pts = (value) => round(value / MM);
const LINE_KINDS = ['', 'dash', 'dot', 'dashDot', 'dashDotDot', 'longDash', 'circle', 'double', 'thinThick', 'thickThin', 'triple'];
const HEADS = ['', 'arrow', 'spear', 'concave', 'diamond', 'circle', 'box', '-diamond', '-circle', '-box'];
const FILLS = ['none', 'color', 'linear', 'radial', 'conical', 'square', 'pattern', 'picture'];
const PATTERNS = ['horizontal', 'vertical', 'down', 'up', 'cross', 'diagonal'];
const MODES = ['tile', 'tileTop', 'tileBottom', 'tileLeft', 'tileRight', 'fit', 'zoom', 'center', 'top', 'bottom', 'left', 'right', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight'];

/** Decorative text drawn as a picture, as the core draws it (docscore/src/import/hwp_form.rs art_picture). */
export function artPicture(art, [w0, h0], fill, line) {
  const [w, h] = [Math.max(4, w0), Math.max(4, h0)];
  const lines = String(art.text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const each = h / Math.max(1, lines.length);
  const edge = line ? ` stroke="${line.color}" stroke-width="${line.width}"` : '';
  const body = lines.map((l, i) => `<text transform="translate(0 ${round(each * (i + 0.82))}) scale(1 1)" font-size="${round(each * 0.98)}" textLength="${round(w)}" lengthAdjust="spacingAndGlyphs">${escapeHtml(l)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${round(w)}pt" height="${round(h)}pt" viewBox="0 0 ${round(w)} ${round(h)}" preserveAspectRatio="none"><g font-family="${escapeHtml(art.font ?? '')}, sans-serif" font-weight="${art.bold ? 'bold' : 'normal'}" font-style="${art.italic ? 'italic' : 'normal'}" fill="${fill || '#000000'}"${edge}>${body}</g></svg>`;
  return `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(svg)))}`;
}
const artFill = (src) => { try { return /fill="(#[0-9a-f]{6})"/i.exec(new TextDecoder().decode(Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0))))?.[1] ?? '#000000'; } catch { return '#000000'; } };

/** The words a field's shape shows (hwp_form.rs words). */
const fieldWords = (f) => (f.kind === 'check' ? `${f.on ? '☑' : '☐'} ${f.label ?? ''}` : f.kind === 'radio' ? `${f.on ? '◉' : '○'} ${f.label ?? ''}` : f.kind === 'combo' ? `${f.text ?? ''} ▾` : f.kind === 'edit' ? f.text ?? '' : f.label ?? '').trim();

/** The bytes of a data address, unpacked when it says they are packed (`;deflate;base64`). */
export async function bytesOfUrl(url) {
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  if (!/;deflate[;,]/.test(url.slice(0, 120))) return bytes;
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

export function objectTools(ctx) {
  const { C, keeping } = ctx;
  const view = () => ctx.view();
  const object = () => { const el = ctx.selectedObject(); return ctx.onDoc() && el?.isConnected && isObject(el) ? el : null; };
  const anyObject = { enabled: () => Boolean(object()) };

  function settle(label = 'object') {
    const v = view();
    fitGroup(groupHolding(v.object));
    v.layout();
    if (v.object) v.placeFrame();
    ctx.commit(label);
    ctx.renderRightPanel();
  }
  const ask = (params) => keeping(() => formDialog({ labelWidth: 190, width: 760, ...params }));

  /** What each field of the window shows for an object now. */
  function nowOf(el) {
    const x = objectX(el);
    const o = x.obj ?? {};
    const img = el.tagName === 'IMG';
    const place = placementOf(frameOf(el) ?? el);
    const px = objectX(frameOf(el) ?? el);
    const po = px.obj ?? {};
    const [w, h] = sizeOf(el);
    const d = el.dataset;
    const border = lineParts(x.border);
    const fill = o.fill ?? {};
    const cut = cutOf(x) ?? [0, 0, 0, 0];
    const cap = captionOf(el);
    const margins = po.margins?.length === 4 ? po.margins : place.wrap === 'inline' ? [0, 0, 0, 0] : [place.dist, place.dist, place.dist, place.dist];
    const pad = o.pad?.length === 4 ? o.pad : img ? [0, 0, 0, 0] : [2, 4, 2, 4];
    const colors = fill.colors ?? [];
    return {
      width: mm(w), height: mm(h), lock: img && !x.unlocked, rotate: x.rotate || 0, flipH: Boolean(x.flipH), flipV: Boolean(x.flipV), keepSize: Boolean(o.keepSize), locked: Boolean(o.locked),
      wrap: place.wrap, contour: po.contour ?? '', side: po.side ?? '', relH: px.relH ?? '', alignH: px.relH ? px.alignH ?? '' : d.align ?? '', x: mm(px.relH ? px.relX ?? 0 : place.wrap === 'behind' || place.wrap === 'front' ? place.x : po.at?.[0] ?? 0),
      relV: px.relV ?? '', alignV: px.alignV ?? '', y: mm(px.relV ? px.relY ?? 0 : place.wrap === 'behind' || place.wrap === 'front' ? place.y : po.at?.[1] ?? 0), order: '', overlap: Boolean(po.overlap), limited: !po.loose, lineSpacing: Boolean(po.lineSpacing),
      ...Object.fromEntries(['Top', 'Right', 'Bottom', 'Left'].flatMap((s, i) => [[`outer${s}`, mm(margins[i])], [`inner${s}`, mm(pad[i])], [`crop${s}`, round(cut[i] * 100)]])),
      capSide: cap ? cap.side || 'bottom' : 'none', capWidth: mm(cap?.width || 85.04), capGap: mm(cap?.gap ?? 8.5), capValign: cap?.valign ?? '',
      lineKind: img ? o.line?.kind || { dashed: 'dash', dotted: 'dot', double: 'double' }[border?.style] || '' : o.line?.kind === 'none' ? '' : o.line?.kind ?? '', lineWidth: img ? border?.width ?? 0 : o.line?.kind === 'none' ? 0 : Number(d.sw ?? 1) || 0, lineColor: (img ? border?.color : d.stroke) || '#000000', lineCap: o.line?.cap ?? '', lineAlpha: o.line?.alpha ?? 0,
      head: o.line?.head ?? '', tail: o.line?.tail ?? '', headSize: String(o.line?.headSize ?? 0), tailSize: String(o.line?.tailSize ?? 0), round: o.geo?.round ?? (d.shape === 'roundrect' ? 20 : 0), arc: o.geo?.arc ?? '',
      fillKind: fill.kind ? (FILLS.includes(fill.kind) ? fill.kind : 'color') : fill.pattern ? 'pattern' : d.fill ? 'color' : 'none', fillColor: d.fill || '#ffffff', color1: colors[0] ?? d.fill ?? '#ffffff', color2: colors[colors.length - 1] ?? '#4a90d9', angle: fill.angle ?? 0, cx: fill.cx ?? 0, cy: fill.cy ?? 0, steps: fill.steps ?? 0, middle: fill.middle ?? 50,
      pattern: fill.pattern || 'horizontal', ink: fill.ink || '#000000', mode: fill.mode || 'fit', fillNew: false, fillLight: fill.brightness ?? 0, fillContrast: fill.contrast ?? 0, fillTone: fill.tone ?? '', fillAlpha: fill.alpha ?? 0,
      shadowKind: String(o.cast?.kind ?? 0), shadowColor: (img ? x.shadow : o.cast?.color) || '#b2b2b2', shadowX: mm(o.cast?.dx), shadowY: mm(o.cast?.dy), shadowAlpha: o.cast?.alpha ?? 0, shadowDist: x.shadow ? x.shadowDist || 3 : 0,
      tone: x.tone === '' || !x.tone ? ((x.brightness ?? 0) === 70 && (x.contrast ?? 0) === -50 ? 'watermark' : '') : x.tone, brightness: x.brightness ?? 0, contrast: x.contrast ?? 0, saturation: x.saturation ?? 0, transparency: x.transparency ?? 0, soft: o.soft ?? 0, glowSize: x.glow ? x.glowSize || 6 : 0, glow: x.glow || '#4a90d9', reflection: x.reflection ?? 0, corners: x.form ?? '', radius: x.radius ?? 0,
      valign: o.valign ?? '', direction: o.direction ?? '',
      script: o.eq?.script ?? '', eqSize: o.eq?.size || 10, eqColor: o.eq?.color || '#000000', eqFont: o.eq?.font ?? '', eqBase: o.eq?.base || 85, eqLine: Boolean(o.eq?.line),
      fieldName: o.form?.name ?? '', fieldLabel: o.form?.label ?? '', fieldText: o.form?.text ?? '', fieldOn: Boolean(o.form?.on), fieldItems: (o.form?.items ?? []).join('\n'),
      artText: o.art?.text ?? '', artFont: o.art?.font ?? '', artBold: Boolean(o.art?.bold), artItalic: Boolean(o.art?.italic), artColor: o.art ? artFill(el.src) : '#000000',
      alt: img ? el.alt : '', href: o.href ?? '',
    };
  }

  /** The fields of the window for this object, tab by tab. */
  function fieldsOf(el, now) {
    const x = objectX(el);
    const o = x.obj ?? {};
    const img = el.tagName === 'IMG';
    const math = el.classList.contains('math');
    const group = isGroup(el);
    const inGroup = Boolean(groupHolding(el));
    const open = el.dataset.shape === 'line' || ['line', 'link'].includes(o.geo?.kind);
    const arrows = open || (['arc', 'poly', 'curve'].includes(o.geo?.kind) && !/Z\s*$/.test(o.geo.d ?? ''));
    const shape = !img && !math && !group && !o.form;
    const L = (id) => t(`ox.${id}`);
    const tab = (id, glyph) => ({ type: 'tab', id: `tab-${id}`, label: L(`tab.${id}`), icon: glyph });
    const head = (id, glyph) => ({ type: 'head', id: `head-${id}`, label: L(`head.${id}`), icon: glyph });
    const number = (id, glyph, min, max, step = 0.1) => ({ id, label: L(id), icon: glyph, type: 'number', value: now[id], min, max, step });
    const check = (id, glyph) => ({ id, label: L(id), icon: glyph, type: 'checkbox', value: now[id] });
    const color = (id, glyph) => ({ id, label: L(id), icon: glyph, type: 'color', value: now[id] });
    const text = (id, glyph, rows = 0) => ({ id, label: L(id), icon: glyph, value: now[id], ...(rows ? { type: 'textarea', rows } : {}) });
    const select = (id, glyph, list, name = (v) => L(`${id}.${v || 'usual'}`)) => ({ id, label: L(id), icon: glyph, type: 'select', value: now[id], options: list.map((v) => [v, name(v)]) });
    const sides = (id, glyph, min = 0) => ['Top', 'Bottom', 'Left', 'Right'].map((s) => ({ id: `${id}${s}`, label: L(`side.${s.toLowerCase()}`), icon: glyph, type: 'number', value: now[`${id}${s}`], min, max: id === 'crop' ? 95 : 200, step: 0.1 }));
    return [
      tab('size', 'objectSize'),
      ...(math ? [] : [number('width', 'sizeWidth', 0, 2000), number('height', 'sizeHeight', 0, 2000), ...(img ? [check('lock', 'sizeLock')] : []), number('rotate', 'rotateRight', -360, 360), check('flipH', 'flipAcross'), check('flipV', 'flipDown')]),
      check('keepSize', 'fileLock'), check('locked', 'restrictEdit'),
      ...(inGroup ? [number('x', 'placeAcross', -2000, 2000), number('y', 'placeDown', -2000, 2000)] : [
        tab('place', 'imageWrap'),
        select('wrap', 'imageWrap', WRAPS, (v) => t(`wrap.${v}`)), select('contour', 'picCorners', ['', 'tight', 'through']), select('side', 'alignJustify', ['', 'left', 'right', 'largest']),
        head('across', 'placeAcross'), select('relH', 'placeAcross', ['', 'margin', 'page'], (v) => t(`place.${v || 'column'}`)), select('alignH', 'objectAlignCenter', ['', 'left', 'center', 'right', 'inside', 'outside'], (v) => (v ? L(`align.${v}`) : t('place.offset'))), number('x', 'chevronRight', -2000, 2000),
        head('down', 'placeDown'), select('relV', 'placeDown', ['', 'margin', 'page'], (v) => t(`place.${v || 'paragraph'}`)), select('alignV', 'objectAlignMiddle', ['', 'top', 'middle', 'bottom'], (v) => (v ? t(`valign.${v}`) : t('place.offset'))), number('y', 'chevronDown', -2000, 2000),
        select('order', 'layers', ['', 'front', 'forward', 'backward', 'back'], (v) => (v ? t(`cmd.object${v[0].toUpperCase()}${v.slice(1)}`) : L('asIs'))), check('overlap', 'objectGroup'), check('limited', 'pageBorders'),
        tab('margins', 'margins'), head('outer', 'margins'), ...sides('outer', 'margins'),
        ...(math ? [] : [head('caption', 'caption'), { id: 'capSide', label: L('capSide'), icon: 'caption', type: 'select', value: now.capSide, options: ['none', 'bottom', 'top', 'left', 'right'].map((v) => [v, L(`capSide.${v}`)]) }, number('capGap', 'rowBelow', 0, 100), number('capWidth', 'sizeWidth', 5, 400), select('capValign', 'valignMiddle', ['', 'middle', 'bottom'], (v) => t(`valign.${v || 'top'}`))]),
      ]),
      ...(img && !o.art ? [tab('picture', 'picture'), head('light', 'picBrightness'), select('tone', 'picTone', ['', 'gray', 'black', 'watermark', 'sepia'], (v) => (v === 'watermark' ? L('watermark') : t(`tone.${v || 'none'}`))), number('brightness', 'picBrightness', -100, 100, 1), number('contrast', 'picContrast', -100, 100, 1), number('saturation', 'picSaturation', -100, 100, 1), number('transparency', 'picTransparency', 0, 100, 1), head('crop', 'pictureCrop'), ...sides('crop', 'pictureCrop'), head('inner', 'picRadius'), ...sides('inner', 'picRadius')] : []),
      ...(shape && !open ? [tab('text', 'textBox'), head('inner', 'margins'), ...sides('inner', 'margins'), select('valign', 'valignMiddle', ['', 'middle', 'bottom'], (v) => t(`valign.${v || 'top'}`)), select('direction', 'textTool', ['', 'vertical', 'down'])] : []),
      ...((img && !o.art) || shape ? [tab('line', 'lineStyle'), { ...select('lineKind', 'lineStyle', LINE_KINDS, (v) => L(`line.${v || 'solid'}`)) }, number('lineWidth', 'lineWeight', 0, 80, 0.05), color('lineColor', 'lineColor'),
        ...(img ? [select('corners', 'picCorners', ['', 'round', 'oval'], (v) => t(`corners.${v || 'square'}`)), number('radius', 'picRadius', 0, 400, 1)] : [number('lineAlpha', 'picTransparency', 0, 100, 1), select('lineCap', 'lineWeight', ['', 'flat', 'square'])]),
        ...(arrows && shape ? [head('arrows', 'chevronRight'), select('head', 'chevronLeft', HEADS, (v) => L(`tip.${v || 'none'}`)), select('headSize', 'chevronLeft', ['0', '1', '2', '3', '4', '5', '6', '7', '8'], (v) => L(`tipSize.${v}`)), select('tail', 'chevronRight', HEADS, (v) => L(`tip.${v || 'none'}`)), select('tailSize', 'chevronRight', ['0', '1', '2', '3', '4', '5', '6', '7', '8'], (v) => L(`tipSize.${v}`))] : []),
        ...(shape && (['rect', 'textbox', 'roundrect'].includes(el.dataset.shape)) ? [number('round', 'picCorners', 0, 50, 1)] : []), ...(o.geo?.kind === 'arc' || (o.geo?.kind === 'ellipse' && o.geo.d) ? [select('arc', 'picCorners', ['', 'pie', 'chord'])] : [])] : []),
      ...(shape && !open ? [tab('fill', 'fillColor'), select('fillKind', 'fillColor', FILLS), color('fillColor', 'fillColor'), number('fillAlpha', 'picTransparency', 0, 100, 1),
        head('gradient', 'docTheme'), color('color1', 'fillColor'), color('color2', 'fillColor'), number('angle', 'rotateRight', 0, 360, 1), number('cx', 'placeAcross', 0, 100, 1), number('cy', 'placeDown', 0, 100, 1), number('steps', 'listNumber', 0, 255, 1), number('middle', 'picContrast', 0, 100, 1),
        head('pattern', 'cellPattern'), select('pattern', 'cellPattern', PATTERNS), color('ink', 'lineColor'),
        head('fillPicture', 'picture'), check('fillNew', 'folderOpen'), select('mode', 'picture', MODES), number('fillLight', 'picBrightness', -100, 100, 1), number('fillContrast', 'picContrast', -100, 100, 1), select('fillTone', 'picTone', ['', 'gray', 'black'], (v) => t(`tone.${v || 'none'}`))] : []),
      ...(shape || (img && !o.art) ? [tab('effects', 'pictureStyles'), head('shadow', 'picShadow'), ...(img ? [number('shadowDist', 'picShadow', 0, 60, 0.5), color('shadowColor', 'picShadowColor'), head('other', 'picGlow'), number('glowSize', 'picGlow', 0, 60, 0.5), color('glow', 'picGlowColor'), number('soft', 'picRadius', 0, 100, 0.5), number('reflection', 'picReflection', 0, 100, 1)] : [select('shadowKind', 'picShadow', Array.from({ length: 15 }, (_, i) => String(i))), color('shadowColor', 'picShadowColor'), number('shadowX', 'placeAcross', -200, 200), number('shadowY', 'placeDown', -200, 200), number('shadowAlpha', 'picTransparency', 0, 100, 1)])] : []),
      ...(math ? [tab('equation', 'equation'), text('script', 'equation', 5), number('eqSize', 'letterShape', 1, 200, 0.5), color('eqColor', 'textColor'), text('eqFont', 'textTool'), number('eqBase', 'valignBottom', 0, 200, 1), check('eqLine', 'alignJustify')] : []),
      ...(o.form ? [tab('field', 'field'), text('fieldName', 'tag'), ...(['combo', 'edit'].includes(o.form.kind) ? [text('fieldText', 'textTool')] : [text('fieldLabel', 'textTool')]), ...(['check', 'radio'].includes(o.form.kind) ? [check('fieldOn', 'check')] : []), ...(o.form.kind === 'combo' ? [text('fieldItems', 'listBullet', 5)] : [])] : []),
      ...(o.art ? [tab('art', 'wordArt'), text('artText', 'textTool', 3), text('artFont', 'letterShape'), check('artBold', 'bold'), check('artItalic', 'italic'), color('artColor', 'textColor')] : []),
      ...(math ? [] : [tab('about', 'altText'), ...(img ? [text('alt', 'altText', 4)] : []), text('href', 'hyperlink')]),
    ];
  }

  /**
   * Object properties…: values — any of the window's fields ({ width, height (mm), rotate, wrap, relH,
   * alignH, x … lineKind, lineWidth (pt), fillKind, color1 … capSide, script, alt }); what is not given stays.
   */
  async function objectProps(values = null) {
    const el = object();
    if (!el) return false;
    const now = nowOf(el);
    const fields = fieldsOf(el, now);
    const v = values ?? await ask({ title: t('cmd.objectProps'), icon: 'objectProps', fields, width: 820, columns: 2, note: t('ox.note') });
    if (!v || !el.isConnected) return false;
    const next = { ...now, ...v };
    const changed = (...ids) => ids.some((id) => next[id] !== now[id] && !(typeof now[id] === 'number' && Math.abs(Number(next[id]) - now[id]) < 0.001));
    if (changed('script') && next.script.trim()) next.tex = await native.core('equationScript', { script: next.script }).catch(() => null);
    let paint = null;
    if (next.fillKind === 'picture' && (next.fillNew || (changed('fillKind') && !moreOf(el).fill?.src))) {
      paint = v.fillUrl ?? await pictureAsked();
      if (!paint && !moreOf(el).fill?.src) next.fillKind = now.fillKind;
    }
    ctx.flushTyping();
    apply(el, next, changed, paint);
    if (changed('script', 'eqColor', 'eqSize') && el.classList.contains('math')) el.innerHTML = await mathml(el.dataset.tex).catch(() => el.innerHTML);
    settle();
    return true;
  }
  async function pictureAsked() {
    const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: native.PICTURE_TYPES }], { multiple: false });
    return file ? native.readPicture(file) : null;
  }
  function apply(el, n, changed, paint) {
    const img = el.tagName === 'IMG';
    const math = el.classList.contains('math');
    const group = isGroup(el);
    const x = objectX(el);
    const look = {};
    const more = {};
    // ── size
    if (!math && changed('width', 'height')) {
      let [w, h] = sizeOf(el);
      const [w0, h0] = [w, h];
      if (changed('width')) w = pts(n.width);
      if (changed('height')) h = pts(n.height);
      if (n.lock && img && changed('width') !== changed('height')) { if (changed('width')) h = (h0 * w) / w0; else w = (w0 * h) / h0; }
      setSize(el, Math.max(0, w), Math.max(0, h));
      const frame = frameOf(el);
      if (frame) { const [fw, fh] = sizeOf(frame); setSize(frame, fw + w - w0, fh + h - h0); }
    }
    if (changed('lock')) look.unlocked = !n.lock;
    for (const id of ['rotate', 'flipH', 'flipV']) if (changed(id)) look[id] = n[id];
    for (const id of ['keepSize', 'locked']) if (changed(id)) more[id] = n[id];
    // ── the picture
    if (changed('tone') && n.tone === 'watermark') Object.assign(look, { tone: '', brightness: 70, contrast: -50 });
    else if (changed('tone')) Object.assign(look, { tone: n.tone }, x.brightness === 70 && x.contrast === -50 && !changed('brightness', 'contrast') ? { brightness: 0, contrast: 0 } : {});
    for (const id of ['brightness', 'contrast', 'saturation', 'transparency', 'reflection']) if (changed(id)) look[id] = n[id];
    if (img && changed('lineKind', 'lineWidth', 'lineColor')) {
      const kind = n.lineKind;
      const style = { dash: 'dashed', longDash: 'dashed', dashDot: 'dashed', dashDotDot: 'dashed', dot: 'dotted', circle: 'dotted', double: 'double', thinThick: 'double', thickThin: 'double', triple: 'double' }[kind] ?? 'solid';
      look.border = n.lineWidth > 0 ? `${round(n.lineWidth)}pt ${style} ${n.lineColor || '#000000'}` : '';
      more.line = kind ? { kind } : null;
    }
    if (changed('corners')) look.form = n.corners;
    if (changed('radius', 'corners')) look.radius = n.corners === 'round' ? n.radius : 0;
    if (img && changed('shadowDist', 'shadowColor')) Object.assign(look, { shadow: n.shadowDist > 0 ? n.shadowColor || '#b2b2b2' : '', shadowDist: n.shadowDist > 0 ? n.shadowDist : 0 });
    if (changed('glowSize', 'glow')) Object.assign(look, { glow: n.glowSize > 0 ? n.glow || '#4a90d9' : '', glowSize: n.glowSize > 0 ? n.glowSize : 0 });
    if (changed('soft')) more.soft = n.soft;
    if (changed('innerTop', 'innerRight', 'innerBottom', 'innerLeft')) more.pad = ['Top', 'Right', 'Bottom', 'Left'].map((s) => pts(n[`inner${s}`]));
    if (changed('href')) more.href = n.href.trim();
    if (changed('alt') && img) el.alt = n.alt.trim();
    // ── a shape's line, fill, shadow and text
    if (!img && !math && !group) {
      const line = {};
      if (changed('lineKind')) line.kind = n.lineKind;
      if (changed('lineWidth', 'lineColor')) { el.dataset.sw = String(round(n.lineWidth)); el.dataset.stroke = n.lineColor || '#000000'; if (moreOf(el).line?.kind === 'none' && !changed('lineKind')) line.kind = n.lineKind; }
      for (const id of ['head', 'tail']) if (changed(id)) line[id] = n[id];
      if (changed('lineCap')) line.cap = n.lineCap;
      if (changed('lineAlpha')) line.alpha = n.lineAlpha;
      for (const id of ['headSize', 'tailSize']) if (changed(id)) line[id] = Number(n[id]);
      if (Object.keys(line).length) more.line = line;
      if (changed('fillKind', 'fillColor', 'color1', 'color2', 'angle', 'cx', 'cy', 'steps', 'middle', 'pattern', 'ink', 'mode', 'fillLight', 'fillContrast', 'fillTone', 'fillAlpha') || paint) {
        const was = moreOf(el).fill ?? {};
        const gradient = ['linear', 'radial', 'conical', 'square'].includes(n.fillKind);
        el.dataset.fill = n.fillKind === 'none' ? '' : n.fillKind === 'color' || n.fillKind === 'pattern' ? n.fillColor || '#ffffff' : el.dataset.fill ?? '';
        more.fill = null;
        const keep = gradient && was.kind === n.fillKind && was.colors?.length > 2;
        const fill = gradient
          ? { kind: n.fillKind, angle: n.angle, cx: n.cx, cy: n.cy, steps: n.steps, middle: n.middle, colors: keep ? [n.color1, ...was.colors.slice(1, -1), n.color2] : [n.color1 || '#ffffff', n.color2 || '#ffffff'], stops: keep ? was.stops : [] }
          : n.fillKind === 'pattern' ? { pattern: n.pattern, ink: n.ink || '#000000' }
            : n.fillKind === 'picture' ? { kind: 'picture', src: paint?.url ?? was.src, size: paint ? [] : was.size, mode: n.mode, brightness: n.fillLight, contrast: n.fillContrast, tone: n.fillTone } : {};
        setMore(el, { fill: null });
        more.fill = { ...fill, alpha: n.fillKind === 'none' ? 0 : n.fillAlpha };
      }
      if (changed('shadowKind', 'shadowColor', 'shadowX', 'shadowY', 'shadowAlpha')) { setMore(el, { cast: null }); more.cast = Number(n.shadowKind) ? { kind: Number(n.shadowKind), color: n.shadowColor || '#b2b2b2', dx: pts(n.shadowX), dy: pts(n.shadowY), alpha: n.shadowAlpha } : null; }
      if (changed('round')) { more.geo = { ...(moreOf(el).geo ?? { kind: 'rect' }), round: n.round }; if (el.dataset.shape === 'roundrect') el.dataset.shape = 'rect'; }
      if (changed('arc')) {
        const d = String(moreOf(el).geo?.d ?? '').replace(/\s*(L [^CML]*)?Z\s*$/, '');
        const [w, h] = moreOf(el).geo?.box ?? sizeOf(el);
        const c = moreOf(el).geo?.pts?.[0] ?? [w / 2, h / 2];
        more.geo = { arc: n.arc, d: n.arc === 'pie' ? `${d} L ${c[0]} ${c[1]} Z` : n.arc === 'chord' ? `${d} Z` : d };
      }
      for (const id of ['valign', 'direction']) if (changed(id)) more[id] = n[id];
    }
    // ── an equation, a field, decorative text
    if (math && changed('script', 'eqSize', 'eqColor', 'eqFont', 'eqBase', 'eqLine')) {
      if (n.tex) el.dataset.tex = n.tex.tex ?? n.tex;
      more.eq = { script: n.script, size: n.eqSize, color: n.eqColor, font: n.eqFont, base: n.eqBase, line: n.eqLine, ...(n.tex ? { tex: el.dataset.tex, own: [] } : {}) };
      el.style.fontSize = `${n.eqSize}pt`;
      el.style.color = n.eqColor;
    }
    if (changed('fieldName', 'fieldLabel', 'fieldText', 'fieldOn', 'fieldItems')) {
      more.form = { name: n.fieldName, label: n.fieldLabel, text: n.fieldText, on: n.fieldOn, items: n.fieldItems.split('\n').map((s) => s.trim()).filter(Boolean) };
      const words = fieldWords({ ...moreOf(el).form, ...more.form });
      const p = bodyOf(el)?.querySelector('p');
      if (p) p.textContent = words; else if (!el.classList.contains('drawn')) el.textContent = words;
    }
    if (changed('artText', 'artFont', 'artBold', 'artItalic', 'artColor')) {
      more.art = { text: n.artText, font: n.artFont, bold: n.artBold, italic: n.artItalic };
      const line = moreOf(el).line && moreOf(el).line.kind !== 'none' ? { color: '#000000', width: 0.33 } : null;
      el.src = artPicture({ ...moreOf(el).art, ...more.art }, sizeOf(el), n.artColor, line);
      el.alt = n.artText;
    }
    if (Object.keys(look).length) setObjectX(el, look);
    if (Object.keys(more).length) setMore(el, more);
    if (img && changed('cropTop', 'cropRight', 'cropBottom', 'cropLeft')) setCrop(el, [n.cropTop, n.cropRight, n.cropBottom, n.cropLeft]);
    if (el.classList.contains('shape')) { if (!group && !el.classList.contains('drawn')) makeDrawn(el); prepareDrawn(el.parentElement); paintShape(el); }
    // ── its caption (it may get a frame, which takes its place)
    if (changed('capSide', 'capGap', 'capWidth', 'capValign') && !groupHolding(el)) {
      setCaption(view(), el, n.capSide === 'none' ? null : { side: n.capSide === 'bottom' ? '' : n.capSide, gap: pts(n.capGap), width: pts(n.capWidth), valign: n.capValign }, t(math ? 'caption.equation' : 'caption.figure'));
    }
    placeAs(frameOf(el) ?? el, n, changed);
  }

  /** Its place: the wrap, what it goes by, the margins, its order. */
  function placeAs(el, n, changed) {
    const inner = groupHolding(el);
    if (inner) {
      if (changed('x', 'y')) setPlacement(el, { x: pts(n.x), y: pts(n.y) });
      return;
    }
    if (changed('order') && n.order) orderObjects(view().body, [el], n.order);
    const more = {};
    if (changed('contour')) more.contour = n.contour;
    if (changed('side')) more.side = n.side;
    if (changed('overlap')) more.overlap = n.overlap;
    if (changed('limited')) more.loose = !n.limited;
    const margins = ['Top', 'Right', 'Bottom', 'Left'].map((s) => pts(n[`outer${s}`]));
    if (changed('outerTop', 'outerRight', 'outerBottom', 'outerLeft')) more.margins = margins;
    if (changed('wrap', 'relH', 'alignH', 'x', 'relV', 'alignV', 'y')) {
      const free = n.wrap === 'behind' || n.wrap === 'front';
      const flows = n.wrap === 'square' || n.wrap === 'topBottom';
      const across = n.wrap !== 'inline' && n.relH ? { relH: n.relH, alignH: n.alignH, relX: pts(n.x) } : { relH: '', alignH: '', relX: 0 };
      const down = n.wrap !== 'inline' && n.relV ? { relV: n.relV, alignV: n.alignV, relY: pts(n.y) } : { relV: '', alignV: '', relY: 0 };
      setObjectX(el, { ...across, ...down });
      const put = { wrap: n.wrap };
      if (flows && ['left', 'center', 'right'].includes(n.alignH)) put.align = n.alignH;
      if (free && !n.relH && changed('x', 'relH')) put.x = pts(n.x);
      if (free && !n.relV && changed('y', 'relV')) put.y = pts(n.y);
      const at = [flows && !n.relH ? pts(n.x) : 0, flows && !n.relV ? pts(n.y) : 0];
      more.at = at.some((v) => v) ? at : [];
      if (n.wrap === 'inline') Object.assign(more, { contour: '', side: '' });
      setPlacement(el, put);
      forgetPlace(el);
    }
    if (Object.keys(more).length) setMore(el, more);
    if (more.margins) setPlacement(el, { dist: Math.max(...margins) });
  }

  /** The caret into a shape's text. */
  function shapeText() {
    const el = object();
    if (!takesText(el)) { ctx.notify('info', t('ox.noText')); return false; }
    return enterText(el);
  }

  const hasFile = () => Boolean(object() && moreOf(object()).ole);
  /** The file embedded in an object: { name, data (base64) }, null when it holds none by itself. */
  async function embeddedFile(el) {
    const file = await native.core('embeddedFile', { image: { fx: { obj: moreOf(el) } } });
    // (A file without a name of its own goes by the object's description.)
    if (file && /^object\./.test(file.name) && el.alt) {
      const ext = file.name.slice(6);
      const called = el.alt.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60);
      if (called) file.name = called.toLowerCase().endsWith(`.${ext}`) ? called : `${called}.${ext}`;
    }
    return file;
  }
  /** Opens an embedded file in a tab of its own; a kind this program does not open is saved. */
  async function openObject() {
    const file = hasFile() ? await embeddedFile(object()) : null;
    if (!file || !opensHere(file)) return objectData();
    return ctx.openBytes(file.name, file.data);
  }

  /** An embedded object's data as the file it is. values { only } → { name, bytes } */
  async function objectData(values = null) {
    const el = object();
    const { ole, file, name } = moreOf(el);
    const url = ole || file;
    if (!url) { ctx.notify('info', t('ox.noData')); return false; }
    const own = ole ? await embeddedFile(el) : null;
    if (own) {
      const bytes = native.fromBase64(own.data);
      const ext = native.extOf(own.name) || 'bin';
      return values?.only ? { name: own.name, bytes } : native.saveBytes(bytes, own.name, ext.toUpperCase(), ext);
    }
    const bytes = await bytesOfUrl(url);
    const ext = ole ? 'ole' : (/name=[^;,]*\.([a-z0-9]{2,4})/i.exec(url.slice(0, 200)) ?? /^data:image\/(?:x-)?([a-z0-9]+)/i.exec(url))?.[1] ?? 'bin';
    const called = `${(el.alt || name || t('insp.picture')).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60) || 'object'}.${ext}`;
    if (values?.only) return { name: called, bytes };
    return native.saveBytes(bytes, called, ext.toUpperCase(), ext);
  }

  const commands = {
    objectProps: C('cmd.objectProps', 'objectProps', () => objectProps(), anyObject),
    shapeText: C('cmd.shapeText', 'shapeText', () => shapeText(), { enabled: () => takesText(object()) }),
    openObject: C('cmd.openObject', 'slObjectOpen', () => openObject(), { enabled: hasFile }),
    objectData: C('cmd.objectData', 'objectData', () => objectData(), { enabled: () => { const { ole, file } = object() ? moreOf(object()) : {}; return Boolean(ole || file); } }),
  };
  const menus = { object: ['objectProps', 'shapeText', 'openObject', 'objectData'] };
  function contextItems(target) {
    const el = object();
    if (!el || !target.closest?.('img, .shape, .math') || target.closest('[data-sub]')) return [];
    return menus.object.filter((id) => id === 'objectProps' || commands[id].enabled()).map((id) => ({ label: t(`cmd.${id}`), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) }));
  }
  /** A double click on a picture opens its properties, on an embedded file that file (one with data of its own has its own window). */
  function doubleClick(target) {
    const el = target.closest?.(':is(.doc-body, .doc-notes) img');
    if (!el || el.dataset.graphic || object() !== el) return false;
    (hasFile() ? openObject() : objectProps()).catch(ctx.showError);
    return true;
  }

  return { commands, menus, contextItems, doubleClick, api: { objectProps, shapeText, openObject, objectData, objectFields: () => { const el = object(); return el ? fieldsOf(el, nowOf(el)) : []; }, objectNow: () => { const el = object(); return el ? nowOf(el) : null; } } };
}
