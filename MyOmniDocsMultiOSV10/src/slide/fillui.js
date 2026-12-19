// Fills and effects of shapes, pictures, table cells and slide backgrounds: every kind of fill with its
// options, shadows, glow, soft edges, reflection, raised edges, the turn in space; a picture's colours, one
// colour or the background taken out of it, pictures made smaller.
import { section, row, num, select, color, actions, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt, swatchMenu } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml, pointerDrag } from '../ui/dom.js';
import { icon } from '../icons.js';
import { withoutColor } from '../editor/pictureops.js';
import { fillCssBackground, patternIds, patternUrl } from './look.js';
import { BEVEL_KINDS } from './boxfx.js';
import { TEXTURES, textureUrl } from './textures.js';
import { drawMarks, smaller, withoutBackground } from './pixels.js';
import { t } from '../i18n.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
const pct = (a) => Math.round((1 - (a ?? 1)) * 100);
const dataUrl = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
const FILL_ICONS = { none: 'clear', solid: 'fillColor', gradient: 'slGradient', pattern: 'slPattern', image: 'picture' };
const SHADOWS = { none: null, rightBottom: [3, 3], bottom: [0, 4], leftBottom: [-3, 3], right: [4, 0], center: [0, 0], left: [-4, 0], rightTop: [3, -3], top: [0, -4], leftTop: [-3, -3] };
const REFLECTIONS = { none: null, small: { alpha: 0.5, size: 0.35, gap: 0 }, half: { alpha: 0.5, size: 0.55, gap: 0 }, full: { alpha: 0.5, size: 0.9, gap: 0 }, apart: { alpha: 0.5, size: 0.55, gap: 8 } };
const TURNS = { none: null, left: { x: 0, y: 30, z: 0, perspective: 45 }, right: { x: 0, y: -30, z: 0, perspective: 45 }, up: { x: 30, y: 0, z: 0, perspective: 45 }, down: { x: -30, y: 0, z: 0, perspective: 45 }, isoLeft: { x: 35, y: 45, z: 0, perspective: 0 }, isoRight: { x: 35, y: -45, z: 0, perspective: 0 }, lie: { x: 55, y: 0, z: 0, perspective: 60 } };
const RECOLORS = { none: '', gray: 'gray', sepia: 'duo:#2e1c05:#fff2d8', washout: 'duo:#8c8c8c:#ffffff', bw25: 'bw:0.25', bw50: 'bw:0.5', bw75: 'bw:0.75' };
const drawable = (el) => ['shape', 'text', 'image'].includes(el?.type);

export function fillPart(app, { ed, has, hasSel, C, panelState, cells }) {
  const stopAt = { shape: 0, bg: 0, cell: 0 };
  const redraw = () => app.renderPanels('right');

  // ───────────────────────── fills

  const base = (kind, was) => {
    const c = was?.color ?? was?.stops?.[0]?.color ?? '#4472c4';
    if (kind === 'gradient') return { type: 'gradient', angle: 90, stops: [{ pos: 0, color: c }, { pos: 1, color: '#ffffff' }] };
    if (kind === 'pattern') return { type: 'pattern', pattern: 'ltUpDiag', color: c, back: '#ffffff' };
    if (kind === 'image') return { type: 'image', src: textureUrl('paper'), fit: 'tile' };
    return kind === 'none' ? { type: 'none' } : { type: 'solid', color: c };
  };
  const fillOf = (target, e = ed()) => (target === 'bg' ? e.slide.background ?? e.pres.theme?.background ?? { type: 'solid', color: '#ffffff' } : target === 'cell' ? cells.first(e)?.fill : e.selected.find((x) => x.type === 'shape' || x.type === 'text')?.fill) ?? { type: 'none' };
  /** Changes a target's fill: fn(fill) → the new one. */
  function put(target, fn, merge = false) {
    const e = ed();
    if (target === 'bg') e.setSlide('background', { background: fn(clone(fillOf('bg', e))) });
    else if (target === 'cell') cells.each('cellFill', (cell) => { cell.fill = fn(clone(cell.fill ?? { type: 'none' })); });
    else e.updateSelected('fill', (x) => { if (x.type === 'shape' || x.type === 'text') x.fill = fn(clone(x.fill ?? { type: 'none' })); }, { merge });
  }
  const tile = (act, css, label, on) => `<button type="button" class="fill-tile ${on ? 'active' : ''}" data-act="${escapeHtml(act)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" style="background:${escapeHtml(css)}"></button>`;

  /** The panel's rows for a fill; every field's key is "fill:<target>:<what>". */
  function rows(target, fill = fillOf(target)) {
    const k = (what) => `fill:${target}:${what}`;
    const kind = FILL_ICONS[fill?.type] ? fill.type : 'none';
    const kinds = target === 'bg' ? ['solid', 'gradient', 'pattern', 'image'] : ['none', 'solid', 'gradient', 'pattern', 'image'];
    const out = [row('fillColor', t('slide.fillType'), select(k('kind'), kind, kinds.map((x) => [x, t(`slide.fill.${x}`), FILL_ICONS[x]]), 'fillColor'))];
    if (kind === 'solid') out.push(row('palette', t('slide.color'), color(k('color'), fill.color, '#4472c4', target !== 'bg')), row('opacity', t('slide.transparency'), num(k('alpha'), pct(fill.alpha), 0, 100, 5, '%')));
    if (kind === 'gradient') {
      const at = Math.min(stopAt[target], fill.stops.length - 1); const stop = fill.stops[at] ?? {};
      const flat = fillCssBackground({ ...fill, radial: false, angle: 0 });
      out.push(`<div class="fill-bar" style="background:${escapeHtml(flat)}">${fill.stops.map((s, i) => `<button type="button" data-act="fillStop:${target}:${i}" class="${i === at ? 'active' : ''}" style="left:${Math.round((s.pos ?? 0) * 100)}%;background:${escapeHtml(s.color)}" title="${escapeHtml(t('slide.fill.stop', { n: i + 1 }))}" aria-label="${escapeHtml(t('slide.fill.stop', { n: i + 1 }))}"></button>`).join('')}</div>`,
        row('palette', t('slide.fill.stop', { n: at + 1 }), color(k('stopColor'), stop.color, '#4472c4', false)),
        row('position', t('slide.fill.position'), num(k('stopPos'), Math.round((stop.pos ?? 0) * 100), 0, 100, 1, '%')),
        row('opacity', t('slide.transparency'), num(k('stopAlpha'), pct(stop.alpha), 0, 100, 5, '%')),
        row('slGradient', t('slide.fill.way'), select(k('way'), fill.radial ? 'radial' : 'linear', [['linear', t('slide.fill.linear')], ['radial', t('slide.fill.radial')]])),
        fill.radial ? '' : row('rotateRight', t('slide.angle'), num(k('angle'), fill.angle ?? 90, 0, 359, 15, '°')),
        actions([[`fillAdd:${target}`, 'plus', t('slide.fill.addStop')], [`fillDrop:${target}`, 'trash', t('slide.fill.dropStop')], [`fillTurn:${target}`, 'refresh', t('slide.fill.reverse')]]));
    }
    if (kind === 'pattern') {
      out.push(`<div class="fill-tiles" role="listbox" aria-label="${escapeHtml(t('slide.fill.pattern'))}">${patternIds().map((id) => tile(`fillPat:${target}:${id}`, `url("${patternUrl({ ...fill, pattern: id })}") 0 0 / 8px 8px`, id, id === fill.pattern)).join('')}</div>`,
        row('palette', t('slide.fill.fore'), color(k('color'), fill.color, '#000000', false)), row('fillColor', t('slide.fill.back'), color(k('back'), fill.back, '#ffffff', false)));
    }
    if (kind === 'image') {
      out.push(`<div class="fill-tiles textures" role="listbox" aria-label="${escapeHtml(t('slide.fill.textures'))}">${TEXTURES.map((id) => tile(`fillTex:${target}:${id}`, `url("${textureUrl(id)}") 0 0 / 48px 48px`, t(`slide.tex.${id}`), textureUrl(id) === fill.src)).join('')}</div>`,
        row('slPattern', t('slide.fill.fit'), select(k('fit'), fill.fit ?? 'cover', ['cover', 'stretch', 'tile'].map((x) => [x, t(`slide.fill.fit.${x}`)]))),
        target === 'shape' ? row('opacity', t('slide.transparency'), num(k('pictureAlpha'), pct(ed()?.selected[0]?.effects?.fillAlpha), 0, 100, 5, '%')) : '',
        actions([[`fillPicture:${target}`, 'picture', t('slide.choosePicture')]]));
    }
    return out.join('');
  }
  function fillField(key, value) {
    const [, target, what] = key.split(':'); const n = Number(value); const at = stopAt[target];
    const stops = (fn) => put(target, (f) => { if (f.type === 'gradient' && f.stops[at]) fn(f.stops[at], f); return f; }, true);
    switch (what) {
      case 'kind': stopAt[target] = 0; put(target, (f) => (f.type === value ? f : base(value, f))); redraw(); break;
      case 'color': put(target, (f) => (f.type === 'pattern' ? { ...f, color: value } : { type: 'solid', color: value, ...(f.alpha !== undefined ? { alpha: f.alpha } : {}) }), true); break;
      case 'alpha': put(target, (f) => ({ ...f, alpha: clamp(1 - n / 100, 0, 1) }), true); break;
      case 'back': put(target, (f) => ({ ...f, back: value }), true); break;
      case 'stopColor': stops((s) => { s.color = value; delete s.scheme; }); redraw(); break;
      case 'stopPos': stops((s) => { s.pos = clamp(n / 100, 0, 1); }); redraw(); break;
      case 'stopAlpha': stops((s) => { s.alpha = clamp(1 - n / 100, 0, 1); }); redraw(); break;
      case 'way': put(target, (f) => { if (value === 'radial') f.radial = true; else delete f.radial; return f; }); redraw(); break;
      case 'angle': put(target, (f) => ({ ...f, angle: ((n % 360) + 360) % 360 }), true); break;
      case 'fit': put(target, (f) => ({ ...f, fit: value })); break;
      case 'pictureAlpha': setFx('fillAlpha', n > 0 ? clamp(1 - n / 100, 0.001, 1) : null); break;
      default: break;
    }
  }
  async function fillAct(kind, arg) {
    const [target, what] = arg.split(':');
    if (kind === 'fillStop') stopAt[target] = Number(what) || 0;
    if (kind === 'fillAdd') put(target, (f) => {
      const list = [...f.stops].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)); const i = Math.max(0, Math.min(stopAt[target], list.length - 2)); const a = list[i]; const b = list[i + 1] ?? a;
      const half = (p, q) => Math.round((parseInt(p, 16) + parseInt(q, 16)) / 2).toString(16).padStart(2, '0');
      list.splice(i + 1, 0, { pos: ((a.pos ?? 0) + (b.pos ?? 1)) / 2, color: `#${[1, 3, 5].map((k) => half(a.color.slice(k, k + 2), b.color.slice(k, k + 2))).join('')}` });
      stopAt[target] = i + 1;
      return { ...f, stops: list };
    });
    if (kind === 'fillDrop') put(target, (f) => { if (f.stops.length > 2) f.stops.splice(Math.min(stopAt[target], f.stops.length - 1), 1); return f; });
    if (kind === 'fillTurn') put(target, (f) => ({ ...f, stops: f.stops.map((s) => ({ ...s, pos: 1 - (s.pos ?? 0) })).reverse() }));
    if (kind === 'fillPat') put(target, (f) => ({ ...f, pattern: what }));
    if (kind === 'fillTex') put(target, (f) => ({ ...f, src: textureUrl(what), fit: 'tile' }));
    if (kind === 'fillPicture') { const file = await app.choosePicture(); if (!file) return; const src = await dataUrl(file); put(target, () => ({ type: 'image', src, fit: target === 'bg' ? 'cover' : 'stretch' })); }
    redraw();
  }

  // ───────────────────────── effects

  const first = () => ed()?.selected.find(drawable);
  function change(fn, merge = false) { ed().updateSelected('effects', (x) => { if (!drawable(x)) return; fn(x); if (x.effects && !Object.keys(x.effects).length) delete x.effects; }, { merge }); }
  function setFx(name, value, merge = false) { change((x) => { x.effects = { ...(x.effects ?? {}) }; if (value === null || value === undefined || value === 0 || value === '') delete x.effects[name]; else x.effects[name] = clone(value); }, merge); }
  const setShadow = (way, inner = false) => change((x) => {
    const at = SHADOWS[way]; const was = x.shadow ?? x.effects?.inner ?? {};
    const s = at ? { color: was.color ?? '#000000', alpha: was.alpha ?? (inner ? 0.5 : 0.4), blur: was.blur ?? 5, dx: at[0], dy: at[1] } : null;
    x.effects = { ...(x.effects ?? {}) }; delete x.effects.inner; delete x.shadow;
    if (s && inner) x.effects.inner = s; else if (s) x.shadow = s;
  });
  const shadowOf = (el) => el.shadow ?? el.effects?.inner;
  const named = (table, now) => (now ? Object.keys(table).find((k) => table[k] && Object.keys(table[k]).every((p) => table[k][p] === (now[p] ?? 0))) ?? 'own' : 'none');
  const choices = (keys, texts, now) => [...keys, ...(now === 'own' ? ['own'] : [])].map((k) => [k, t(k === 'none' || k === 'own' ? `slide.fx2.${k}` : `${texts}.${k}`)]);
  function effectRows(el) {
    const fx = el.effects ?? {}; const s = shadowOf(el); const out = [];
    const clear = (a) => row('opacity', t('slide.transparency'), a);
    out.push(row('shadow', t('slide.shadow'), select('fx:shadow', s ? (el.shadow ? 'outer' : 'inner') : 'none', choices(['none', 'outer', 'inner'], 'slide.sh'))));
    if (s) out.push(row('palette', t('slide.color'), color('fx:shColor', s.color, '#000000', false)), clear(num('fx:shAlpha', pct(s.alpha ?? 0.4), 0, 100, 5, '%')), row('slSoftEdge', t('slide.fx2.blur'), num('fx:shBlur', s.blur ?? 5, 0, 100, 1, 'pt')),
      row('sizeWidth', t('slide.fx2.distance'), num('fx:shDist', Math.hypot(s.dx ?? 0, s.dy ?? 0), 0, 200, 1, 'pt')), row('rotateRight', t('slide.angle'), num('fx:shAngle', Math.round(((Math.atan2(s.dy ?? 0, s.dx ?? 0) * 180) / Math.PI + 360) % 360), 0, 359, 15, '°')));
    out.push(row('slGlow', t('slide.fx2.glow'), num('fx:glow', fx.glow?.radius ?? 0, 0, 150, 1, 'pt')));
    if (fx.glow) out.push(row('palette', t('slide.fx2.glowColor'), color('fx:glowColor', fx.glow.color, '#ffc000', false)), clear(num('fx:glowAlpha', pct(fx.glow.alpha ?? 0.6), 0, 100, 5, '%')));
    out.push(row('slSoftEdge', t('slide.fx2.soft'), num('fx:soft', fx.soft ?? 0, 0, 100, 1, 'pt')));
    const m = fx.reflection; const mirror = named(REFLECTIONS, m);
    out.push(row('slReflection', t('slide.fx2.reflection'), select('fx:reflection', mirror, choices(Object.keys(REFLECTIONS), 'slide.mirror', mirror))));
    if (m) out.push(row('sizeHeight', t('slide.fx2.size'), num('fx:mSize', Math.round((m.size ?? 0.35) * 100), 1, 100, 5, '%')), clear(num('fx:mAlpha', pct(m.alpha ?? 0.5), 0, 100, 5, '%')), row('sizeWidth', t('slide.fx2.distance'), num('fx:mGap', m.gap ?? 0, 0, 100, 1, 'pt')), row('slSoftEdge', t('slide.fx2.blur'), num('fx:mBlur', m.blur ?? 0, 0, 50, 0.5, 'pt')));
    const b = fx.bevel;
    out.push(row('slBevel', t('slide.fx2.bevel'), select('fx:bevel', b?.kind ?? 'none', choices(['none', ...BEVEL_KINDS], 'slide.bevel'))));
    if (b) out.push(row('sizeWidth', t('insp.width'), num('fx:bevelW', b.w ?? 6, 0, 100, 1, 'pt')), row('sizeHeight', t('insp.height'), num('fx:bevelH', b.h ?? 6, 0, 100, 1, 'pt')));
    const turn = fx.turn; const turned = named(TURNS, turn);
    out.push(row('slTurn3d', t('slide.fx2.turn'), select('fx:turn', turned, choices(Object.keys(TURNS), 'slide.turn', turned))));
    if (turn) out.push(...['x', 'y', 'z'].map((a) => row('rotateRight', t('slide.fx2.axis', { a: a.toUpperCase() }), num(`fx:turn${a}`, turn[a] ?? 0, -180, 180, 5, '°'))), row('slTurn3d', t('slide.fx2.perspective'), num('fx:turnp', turn.perspective ?? 0, 0, 120, 5, '°')));
    return out.join('');
  }
  function effectField(key, value) {
    const what = key.slice(3); const n = Number(value); const fx = first()?.effects ?? {};
    const shadow = (fn) => change((x) => { const s = shadowOf(x); if (s) fn(s); }, true);
    const part = (name, more) => change((x) => { x.effects = { ...(x.effects ?? {}), [name]: { ...(x.effects?.[name] ?? {}), ...more } }; }, true);
    const polar = (d, a) => shadow((s) => { const r = ((a ?? (Math.atan2(s.dy ?? 0, s.dx ?? 0) * 180) / Math.PI) * Math.PI) / 180; const q = d ?? Math.hypot(s.dx ?? 0, s.dy ?? 0); s.dx = Math.round(q * Math.cos(r) * 100) / 100; s.dy = Math.round(q * Math.sin(r) * 100) / 100; });
    switch (what) {
      case 'shadow': setShadow(value === 'none' ? 'none' : 'rightBottom', value === 'inner'); break;
      case 'shColor': shadow((s) => { s.color = value; }); return;
      case 'shAlpha': shadow((s) => { s.alpha = clamp(1 - n / 100, 0, 1); }); return;
      case 'shBlur': shadow((s) => { s.blur = clamp(n, 0, 100); }); return;
      case 'shDist': polar(clamp(n, 0, 200)); return;
      case 'shAngle': polar(undefined, n); return;
      case 'glow': setFx('glow', n > 0 ? { color: '#ffc000', alpha: 0.6, ...(fx.glow ?? {}), radius: clamp(n, 0, 150) } : null); break;
      case 'glowColor': part('glow', { color: value }); return;
      case 'glowAlpha': part('glow', { alpha: clamp(1 - n / 100, 0, 1) }); return;
      case 'soft': setFx('soft', clamp(n, 0, 100)); return;
      case 'reflection': if (value !== 'own') setFx('reflection', REFLECTIONS[value]); break;
      case 'mSize': part('reflection', { size: clamp(n / 100, 0.01, 1) }); return;
      case 'mAlpha': part('reflection', { alpha: clamp(1 - n / 100, 0, 1) }); return;
      case 'mGap': part('reflection', { gap: clamp(n, 0, 100) }); return;
      case 'mBlur': part('reflection', { blur: clamp(n, 0, 50) }); return;
      case 'bevel': setFx('bevel', value === 'none' ? null : { w: 6, h: 6, ...(fx.bevel ?? {}), kind: value }); break;
      case 'bevelW': part('bevel', { w: clamp(n, 0, 100) }); return;
      case 'bevelH': part('bevel', { h: clamp(n, 0, 100) }); return;
      case 'turn': if (value !== 'own') setFx('turn', TURNS[value]); break;
      case 'turnx': case 'turny': case 'turnz': part('turn', { [what.slice(4)]: clamp(n, -180, 180) }); return;
      case 'turnp': part('turn', { perspective: clamp(n, 0, 120) }); return;
      case 'recolor': setRecolor(value); return;
      default: return;
    }
    redraw();
  }
  const check = (on) => (on ? true : undefined);
  function effectsMenu(anchor) {
    const el = first(); const fx = el?.effects ?? {}; const accents = Object.entries(ed().pres.theme?.colors ?? {}).filter(([k]) => /^accent\d$/.test(k)).map(([, c]) => c);
    const none = (run) => ({ label: t('slide.fx2.none'), icon: 'clear', run: () => { run(); redraw(); } });
    const shadows = (inner) => Object.keys(SHADOWS).filter((k) => k !== 'none').map((k) => ({ label: t(`slide.shAt.${k}`), icon: 'shadow', run: () => { setShadow(k, inner); redraw(); } }));
    const list = (table, name, texts, glyph) => Object.keys(table).map((k) => (k === 'none' ? none(() => setFx(name, null)) : { label: t(`${texts}.${k}`), icon: glyph, checked: check(named(table, fx[name]) === k), run: () => { setFx(name, table[k]); redraw(); } }));
    showMenu([
      { label: t('slide.shadow'), icon: 'shadow', items: [none(() => setShadow('none')), ...shadows(false)] },
      { label: t('slide.sh.inner'), icon: 'slInnerShadow', items: shadows(true) },
      { label: t('slide.fx2.reflection'), icon: 'slReflection', items: list(REFLECTIONS, 'reflection', 'slide.mirror', 'slReflection') },
      { label: t('slide.fx2.glow'), icon: 'slGlow', items: [none(() => setFx('glow', null)), ...[5, 11].flatMap((r) => (accents.length ? accents : ['#ffc000']).map((c) => ({ label: `${c} · ${r} pt`, flag: `<span class="menu-swatch" style="background:${escapeHtml(c)};box-shadow:0 0 ${r / 2}px ${escapeHtml(c)}"></span>`, run: () => { setFx('glow', { color: c, radius: r, alpha: 0.6 }); redraw(); } })))] },
      { label: t('slide.fx2.soft'), icon: 'slSoftEdge', items: [none(() => setFx('soft', null)), ...[1, 2.5, 5, 10, 25, 50].map((r) => ({ label: `${r} pt`, icon: 'slSoftEdge', checked: check(fx.soft === r), run: () => { setFx('soft', r); redraw(); } }))] },
      { label: t('slide.fx2.bevel'), icon: 'slBevel', items: [none(() => setFx('bevel', null)), ...BEVEL_KINDS.map((k) => ({ label: t(`slide.bevel.${k}`), icon: 'slBevel', checked: check(fx.bevel?.kind === k), run: () => { setFx('bevel', { kind: k, w: 6, h: 6 }); redraw(); } }))] },
      { label: t('slide.fx2.turn'), icon: 'slTurn3d', items: list(TURNS, 'turn', 'slide.turn', 'slTurn3d') },
      'sep', { label: t('slide.fx2.remove'), icon: 'trash', run: () => { change((x) => { const was = x.effects ?? {}; x.effects = {}; for (const k of ['fillAlpha', 'recolor']) if (was[k] !== undefined) x.effects[k] = was[k]; delete x.shadow; }); redraw(); } },
    ], anchor);
  }
  function applyEffects(v) {
    if (typeof v.shadow === 'string') setShadow(v.shadow, v.innerShadow);
    else if (v.shadow !== undefined) change((x) => { if (v.shadow) x.shadow = clone(v.shadow); else delete x.shadow; });
    for (const k of ['glow', 'soft', 'reflection', 'inner', 'bevel', 'turn']) if (v[k] !== undefined) setFx(k, v[k]);
    redraw();
  }

  // ───────────────────────── pictures

  const isPicture = () => hasSel() && ed().selected.some((x) => x.type === 'image');
  function setRecolor(name) { const v = RECOLORS[name] ?? name; ed().updateSelected('recolor', (x) => { if (x.type !== 'image') return; x.effects = { ...(x.effects ?? {}) }; if (v) x.effects.recolor = v; else delete x.effects.recolor; if (!Object.keys(x.effects).length) delete x.effects; }); redraw(); }
  const recolorName = (v) => Object.keys(RECOLORS).find((k) => RECOLORS[k] === (v ?? '')) ?? v;
  function recolorChoices() {
    const c = ed().pres.theme?.colors ?? {};
    return [...Object.keys(RECOLORS).map((k) => [k, t(`slide.recolor.${k}`)]), ...[1, 2, 3, 4, 5, 6].filter((n) => c[`accent${n}`]).flatMap((n) => [[`duo:#000000:${c[`accent${n}`]}`, t('slide.recolor.dark', { n })], [`duo:${c[`accent${n}`]}:#ffffff`, t('slide.recolor.light', { n })]])];
  }
  function recolorMenu(anchor) {
    const now = recolorName(first()?.effects?.recolor);
    showMenu(recolorChoices().map(([v, label]) => ({ label, flag: v.startsWith('duo:') ? `<span class="menu-swatch" style="background:linear-gradient(90deg,${v.split(':')[1]},${v.split(':')[2]})"></span>` : undefined, icon: v === 'none' ? 'clear' : 'slRecolor', checked: check(v === now), run: () => setRecolor(v) })), anchor);
  }
  /** The pictures of the selection get new pixels: fn(src, el) → a data address. */
  async function pixels(label, fn) {
    const e = ed(); const made = new Map();
    for (const el of e.selected.filter((x) => x.type === 'image' && x.src)) made.set(el.id, await fn(el.src, el));
    e.updateSelected(label, (x) => { const src = made.get(x.id); if (src) x.src = src; });
    redraw();
  }
  async function transparentColor(arg) {
    const v = given(arg);
    if (v) { await pixels('transparentColor', (src) => withoutColor(src, v.color, v.near ?? 12)); return; }
    swatchMenu(app.anchor('sl.transparentColor'), (c) => { if (c) pixels('transparentColor', (src) => withoutColor(src, c, 12)); }, { current: '#ffffff' });
  }
  async function removeBackground(arg) {
    const el = ed().selected.find((x) => x.type === 'image'); if (!el?.src) return;
    const v = given(arg) ?? await bodyDialog({
      title: t('slide.removeBackground'), glyph: 'slCutOut', width: 520,
      body: `<div class="cutout-view"><span><img alt="" draggable="false"><canvas></canvas></span></div>${formRows([
        formRow('slCutOut', t('slide.cutout.brush'), `<span class="cutout-brush">${[['keep', 'plus'], ['remove', 'minus']].map(([k, glyph]) => `<button type="button" class="button" data-brush="${k}" aria-pressed="false">${icon(glyph)}<span>${escapeHtml(t(`slide.cutout.${k}`))}</span></button>`).join('')}<button type="button" class="button" data-brush-back>${icon('undo')}<span>${escapeHtml(t('slide.cutout.back'))}</span></button></span>`),
        formRow('zoomIn', t('slide.cutout.size'), '<input type="range" data-c="size" min="1" max="12" value="4"/>'),
        formRow('slCutOut', t('slide.cutout.near'), '<input type="range" data-c="near" min="2" max="60" value="18"/>'),
        formRow('slSoftEdge', t('slide.cutout.soft'), '<input type="range" data-c="soft" min="0" max="6" step="0.5" value="1"/>'),
        formRow('fillColor', t('slide.cutout.holes'), '<label class="switch-wrap"><input type="checkbox" data-c="holes"/><span class="switch"></span></label>'),
      ])}<p class="insp-note">${escapeHtml(t('slide.cutout.note'))}</p>`,
      onMount: (box) => {
        const q = (k) => box.querySelector(`[data-c="${k}"]`); let timer = 0;
        box.cutout = () => ({ near: Number(q('near').value), soft: Number(q('soft').value), holes: q('holes').checked, marks });
        const marks = []; let brush = ''; let turn = 0;
        const img = box.querySelector('.cutout-view img'); const pad = box.querySelector('.cutout-view canvas');
        const draw = () => { pad.width = img.clientWidth || 1; pad.height = img.clientHeight || 1; drawMarks(pad.getContext('2d'), marks, pad.width, pad.height, ['rgba(34,160,80,.55)', 'rgba(210,50,50,.55)']); };
        img.addEventListener('load', draw);
        const show = () => { clearTimeout(timer); timer = setTimeout(async () => { turn += 1; const mine = turn; const src = await withoutBackground(el.src, { ...box.cutout(), core: app.core, most: 480 }); if (mine === turn) img.src = src; }, 60); };
        box.addEventListener('input', (event) => { if (event.target.dataset.c !== 'size') show(); }); show();
        box.addEventListener('click', (event) => {
          const b = event.target.closest('[data-brush]');
          if (b) { brush = brush === b.dataset.brush ? '' : b.dataset.brush; box.querySelectorAll('[data-brush]').forEach((x) => { x.classList.toggle('active', x.dataset.brush === brush); x.setAttribute('aria-pressed', String(x.dataset.brush === brush)); }); pad.classList.toggle('on', Boolean(brush)); }
          if (event.target.closest('[data-brush-back]') && marks.pop()) { draw(); show(); }
        });
        pad.addEventListener('pointerdown', (event) => {
          if (!brush) return;
          event.preventDefault(); event.stopPropagation();
          const r = pad.getBoundingClientRect(); const at = (x, y) => [(x - r.left) / r.width, (y - r.top) / r.height];
          const stroke = { keep: brush === 'keep', r: Number(q('size').value) / 200, points: [at(event.clientX, event.clientY)] }; marks.push(stroke); draw();
          pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { stroke.points.push(at(ev.clientX, ev.clientY)); draw(); }, end: () => show() });
        });
      },
      read: (box) => box.cutout(),
    });
    if (v) await pixels('removeBackground', (src) => withoutBackground(src, { ...v, core: app.core }));
  }
  async function compress(arg) {
    const e = ed(); const pics = [];
    const walk = (list) => { for (const x of list ?? []) { if (x.type === 'image' && /^data:image\/(png|jpeg|bmp|webp)/.test(x.src ?? '')) pics.push(x); walk(x.children); } };
    for (const s of e.pres.slides) walk(s.elements);
    const own = new Set(e.selected.map((x) => x.id)); const scope = isPicture() ? 'one' : 'all';
    const v = given(arg) ?? await bodyDialog({
      title: t('slide.compressPictures'), glyph: 'slCompress', width: 480,
      body: formRows([
        formRow('picture', t('compress.scope'), `<select data-c="scope">${scope === 'one' ? opt('one', t('compress.one'), scope) : ''}${opt('all', t('compress.all', { n: pics.length }), scope)}</select>`),
        formRow('zoomIn', t('compress.ppi'), `<select data-c="ppi">${[330, 220, 150, 96].map((n) => opt(n, t(`compress.${n}`), 150)).join('')}</select>`),
        formRow('drCrop', t('compress.cut'), '<label class="switch-wrap"><input type="checkbox" data-c="cut" checked/><span class="switch"></span></label>'),
      ]) + `<p class="insp-note">${escapeHtml(t('compress.note'))}</p>`,
      read: (box) => ({ scope: box.querySelector('[data-c="scope"]').value, ppi: Number(box.querySelector('[data-c="ppi"]').value), cut: box.querySelector('[data-c="cut"]').checked }),
    });
    if (!v) return 0;
    const made = new Map(); let saved = 0;
    for (const x of pics.filter((p) => v.scope !== 'one' || own.has(p.id))) { const r = await smaller(x, v); if (r) { made.set(x, r); saved += r.saved; } }
    if (made.size) { e.change('compress', () => { for (const [x, r] of made) { x.src = r.src; if (r.cut) delete x.crop; } }); redraw(); }
    app.notify?.('info', saved ? t('compress.done', { size: saved > 1e6 ? `${(saved / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(saved / 1000))} KB` }) : t('compress.none'));
    return saved;
  }

  // ───────────────────────── the panel and the commands

  function pictureSection(el) {
    if (el.type !== 'image') return '';
    const now = recolorName(el.effects?.recolor); const list = recolorChoices();
    return section('slRecolor', t('slide.pictureColor'), [
      row('slRecolor', t('slide.recolor'), select('fx:recolor', now, [...list, ...(list.some(([v]) => v === now) ? [] : [[now, t('slide.fx2.own')]])])),
      !ed().isDeck ? '' : buttons([['sl.transparentColor', 'slColorOut', t('slide.transparentColor')], ['sl.removeBackground', 'slCutOut', t('slide.removeBackground')], ['sl.compressPictures', 'slCompress', t('slide.compressPictures')]]),
    ].join(''));
  }
  const effectsSection = (el) => (drawable(el) ? section('slEffects', t('slide.shapeEffects'), effectRows(el)) : '');
  const onField = (key, value) => { if (key.startsWith('fill:')) { fillField(key, value); return true; } if (key.startsWith('fx:')) { effectField(key, value); return true; } return false; };
  const onAct = (kind, arg) => { if (!/^fill(Stop|Add|Drop|Turn|Pat|Tex|Picture)$/.test(kind)) return false; fillAct(kind, arg); return true; };
  const clear = (key) => { if (!key.startsWith('fill:')) return false; put(key.split(':')[1], () => ({ type: 'none' })); redraw(); return true; };
  const commands = {
    'sl.fillOptions': C('slide.fillOptions', 'slFillOptions', (arg) => {
      const v = given(arg);
      if (v) { put(v.target ?? 'shape', () => clone(v.fill)); redraw(); } else { panelState.right = 'format'; app.showPanel('right'); redraw(); }
    }, { enabled: () => hasSel() && ed().selected.some((x) => x.type === 'shape' || x.type === 'text') }),
    'sl.shapeEffects': C('slide.shapeEffects', 'slEffects', (arg) => (given(arg) ? applyEffects(given(arg)) : effectsMenu(app.anchor('sl.shapeEffects'))), { enabled: () => hasSel() && ed().selected.some(drawable) }),
    'sl.recolor': C('slide.recolor', 'slRecolor', (arg) => (given(arg) ? setRecolor(given(arg).to) : recolorMenu(app.anchor('sl.recolor'))), { enabled: isPicture }),
    'sl.transparentColor': C('slide.transparentColor', 'slColorOut', transparentColor, { enabled: isPicture }),
    'sl.removeBackground': C('slide.removeBackground', 'slCutOut', removeBackground, { enabled: isPicture }),
    'sl.compressPictures': C('slide.compressPictures', 'slCompress', compress, { enabled: has }),
  };
  return { commands, rows, effectsSection, pictureSection, onField, onAct, clear };
}
