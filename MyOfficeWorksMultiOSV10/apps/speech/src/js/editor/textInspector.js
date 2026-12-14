// Format panel sections of the text package: Shape Styles (42), Shape Effects (shadow, glow,
// soft edges, reflection, bevel, 3-D format, 3-D rotation), Art Text Styles (20) and Text
// Effects (fill, outline, shadow, glow, reflection, bevel, 3-D rotation, Transform), more text
// options (character spacing, change case, line spacing, direction, columns, dialogs) and
// shape tools (Merge Shapes, Edit Points, Convert to Freeform, Break Apart).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { resolveColor } from '../core/model.js';
import { commonRunProp } from '../render/text.js';
import { SHAPE_STYLES, applyShapeStyle, ART_TEXT_STYLES, artTextRunProps, SHADOW_PRESETS, GLOW_SIZES, GLOW_COLORS, REFLECTION_PRESETS, SOFT_EDGE_SIZES,
  BEVELS, MATERIALS, LIGHTINGS, ROT3D_PRESETS, WARPS, warpPreviewSvg, rot3dCss, runFxCss } from '../render/textfx.js';
import { h, section, row, numField, select, ibtn, stepper, colorButton } from './controls.js';
import { icon } from './uiIcons.js';
import * as ops from './ops.js';
import { run } from './commands.js';
import { canvas } from './canvas.js';
import { applyRunProps, CASES, changeCase, SPACING_PRESETS, setCharSpacing, lineSpacingOf, lineSpacingProps, TEXT_DIRS, currentPara } from './textDialogs.js';
import { paraFormat } from './commands.js';

const upd = (label, fn, key) => ops.updateSel(label, fn, key);
const openDetails = new Set(['effects-shadow']);
function details(id, title, ic, ...content) {
  const d = h('details', { class: 'tx-details' }, h('summary', { html: `<span class="h-ico">${icon(ic)}</span>${escapeHtml(title)}` }), ...content);
  d.dataset.id = id;
  if (openDetails.has(id)) d.open = true;
  d.addEventListener('toggle', () => { if (d.open) openDetails.add(id); else openDetails.delete(id); });
  return d;
}
function gallery(items, { cols = 6, cell, onPick, isOn, title }) {
  const g = h('div', { class: 'fx-gallery', style: `grid-template-columns:repeat(${cols}, 1fr)` });
  for (const it of items) {
    const c = h('button', { type: 'button', class: `fx-cell${isOn?.(it) ? ' on' : ''}`, title: title ? title(it) : '', html: cell(it) });
    c.addEventListener('mousedown', (e) => e.preventDefault());
    c.addEventListener('click', () => onPick(it));
    g.appendChild(c);
  }
  return g;
}
const NONE_CELL = () => `<span class="fx-none">${icon('close')}</span>`;
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ── Shape Styles ──
export function shapeStylesSection(e) {
  const theme = store.doc.theme;
  const cell = (s) => {
    const x = { fill: { type: 'none' }, line: { width: 0 }, text: null };
    applyShapeStyle(x, s, theme);
    const fill = x.fill.type === 'gradient' ? `linear-gradient(180deg, ${x.fill.stops.map((st) => resolveColor(st.color, theme)).join(',')})` : x.fill.type === 'solid' ? resolveColor(x.fill.color, theme) : 'transparent';
    const border = x.line?.width ? `${Math.min(3, x.line.width)}px solid ${resolveColor(x.line.color, theme)}` : '1px solid transparent';
    const sh = x.shadow ? 'box-shadow:0 2px 4px rgba(0,0,0,.4);' : '';
    return `<span class="ss-sw" style="background:${fill};border:${border};${sh}color:${resolveColor(s.text, theme)}">Aa</span>`;
  };
  return section(t('tx.shapeStyles'), 'shapeStyles', gallery(SHAPE_STYLES, { cols: 7, cell, title: (s) => `${t(`tx.ss_${s.kind}`)} · ${s.color.slice(6)}`, onPick: (s) => upd(t('tx.shapeStyles'), (x) => { if (x.fill !== undefined || x.line !== undefined) applyShapeStyle(x, s, store.doc.theme); }) }));
}

// ── effect editors shared by shapes and text ──
function shadowCell(p) {
  if (!p) return NONE_CELL();
  if (p.kind === 'inner') return `<span class="fx-box" style="box-shadow:inset ${p.dx}px ${p.dy}px ${p.blur / 2}px rgba(0,0,0,.6)"></span>`;
  if (p.kind === 'perspective') return `<span class="fx-box persp"><i style="transform-origin:50% 100%;transform:skewX(${-(p.skew || 0)}deg) scaleY(${p.scale < 0 ? -Math.abs(p.scale) : Math.abs(p.scale)})"></i></span>`;
  return `<span class="fx-box" style="box-shadow:${p.dx}px ${p.dy}px ${p.blur / 2}px rgba(0,0,0,.55)"></span>`;
}
const SHADOW_LIST = [null, ...SHADOW_PRESETS.outer, ...SHADOW_PRESETS.inner, ...SHADOW_PRESETS.perspective];
function shadowEditor(cur, set, label) {
  const strip = (p) => (p ? { kind: p.kind, color: p.color, blur: p.blur, dx: p.dx, dy: p.dy, ...(p.kind === 'perspective' ? { skew: p.skew, scale: p.scale } : {}) } : null);
  const out = [gallery(SHADOW_LIST, { cols: 7, cell: shadowCell, title: (p) => (p ? t(`tx.sh_${p.kind}`) : t('i.none')), isOn: (p) => (p ? cur && cur.kind === p.kind && cur.dx === p.dx && cur.dy === p.dy && (cur.skew ?? 0) === (p.skew ?? 0) : !cur), onPick: (p) => set(strip(p)) })];
  if (cur && typeof cur === 'object') {
    out.push(
      row(t('i.color'), colorButton(cur.color, (v) => set({ ...cur, color: v || '#00000066' }), { allowNone: false })),
      row(t('i.blur'), numField(cur.blur ?? 6, { min: 0, max: 100, unit: 'px', onChange: (v) => set({ ...cur, blur: v }, 'sh-blur') })),
      row(t('tx.distance'), numField(Math.round(Math.hypot(cur.dx || 0, cur.dy || 0)), { min: 0, max: 200, unit: 'px', onChange: (v) => { const a = Math.atan2(cur.dy || 1, cur.dx || 0); set({ ...cur, dx: Math.round(Math.cos(a) * v * 10) / 10, dy: Math.round(Math.sin(a) * v * 10) / 10 }, 'sh-dist'); } })),
      row(t('i.angle'), numField(Math.round((Math.atan2(cur.dy || 0, cur.dx || 0) * 180) / Math.PI + 360) % 360, { min: 0, max: 359, step: 15, unit: '°', onChange: (v) => { const d = Math.hypot(cur.dx || 0, cur.dy || 0) || 4; set({ ...cur, dx: Math.round(Math.cos((v * Math.PI) / 180) * d * 10) / 10, dy: Math.round(Math.sin((v * Math.PI) / 180) * d * 10) / 10 }, 'sh-ang'); } })),
    );
  }
  void label;
  return out;
}
function glowEditor(cur, set) {
  const items = [null];
  for (const s of GLOW_SIZES) for (const c of GLOW_COLORS) items.push({ color: c, size: s });
  const theme = store.doc.theme;
  const out = [gallery(items, { cols: 6, cell: (g) => (g ? `<span class="fx-box" style="box-shadow:0 0 ${g.size / 2}px ${g.size / 3}px ${resolveColor(g.color, theme)}aa"></span>` : NONE_CELL()), title: (g) => (g ? `${t('tx.glow')} ${Math.round(g.size / (96 / 72))} pt` : t('i.none')), isOn: (g) => sameJson(g, cur), onPick: (g) => set(g ? { ...g } : null) })];
  if (cur) out.push(row(t('i.color'), colorButton(cur.color, (v) => set({ ...cur, color: v || 'theme:accent1' }), { allowNone: false })), row(t('i.size'), numField(cur.size, { min: 1, max: 150, unit: 'px', onChange: (v) => set({ ...cur, size: v }, 'glow-size') })));
  return out;
}
function reflectionEditor(cur, set) {
  const out = [gallery([null, ...REFLECTION_PRESETS], { cols: 5, cell: (r) => (r ? `<span class="fx-refl"><i></i><i style="opacity:${r.opacity * 0.8};height:${Math.round(r.size / 100 * 12)}px;margin-top:${Math.round(r.gap / 3)}px"></i></span>` : NONE_CELL()), title: (r) => (r ? t(`tx.rf_${r.id}`) : t('i.none')), isOn: (r) => (r ? cur && cur.size === r.size && cur.gap === r.gap : !cur), onPick: (r) => set(r ? { opacity: r.opacity, gap: r.gap, size: r.size } : null) })];
  if (cur) out.push(
    row(t('i.opacity'), stepper(Math.round((cur.opacity ?? 0.5) * 100), { min: 0, max: 100, unit: '%', onChange: (v) => set({ ...cur, opacity: v / 100 }, 'rf-op') })),
    row(t('i.size'), stepper(cur.size ?? 50, { min: 5, max: 100, onChange: (v) => set({ ...cur, size: v }, 'rf-size') })),
    row(t('tx.distance'), numField(cur.gap ?? 0, { min: 0, max: 100, unit: 'px', onChange: (v) => set({ ...cur, gap: v }, 'rf-gap') })),
  );
  return out;
}
function format3dEditor(cur, set) {
  const f = cur || {};
  const bevelCell = (k) => (k ? `<span class="fx-box bevel" style="background:radial-gradient(circle at 30% 30%, #dbeafe, #3b82f6 ${k === 'angle' || k === 'hardEdge' ? 45 : 70}%, #1e3a8a)"></span>` : NONE_CELL());
  const out = [
    h('div', { class: 'eq-label', text: t('tx.bevel') }),
    gallery([null, ...Object.keys(BEVELS)], { cols: 7, cell: bevelCell, title: (k) => (k ? t(`tx.bv_${k}`) : t('i.none')), isOn: (k) => (k ? f.bevel?.kind === k : !f.bevel), onPick: (k) => set(k ? { material: 'plastic', lighting: 'threePt', ...f, bevel: { kind: k, w: f.bevel?.w ?? 8, h: f.bevel?.h ?? 8 } } : clean3d({ ...f, bevel: null })) }),
  ];
  if (f.bevel) out.push(h('div', { class: 'insp-grid2' }, numField(f.bevel.w, { label: t('dlg.width'), min: 0, max: 100, unit: 'px', onChange: (v) => set({ ...f, bevel: { ...f.bevel, w: v } }, 'bv-w') }), numField(f.bevel.h, { label: t('dlg.height'), min: 0, max: 100, unit: 'px', onChange: (v) => set({ ...f, bevel: { ...f.bevel, h: v } }, 'bv-h') })));
  out.push(
    row(t('tx.depth'), numField(f.depth?.size || 0, { min: 0, max: 300, unit: 'px', width: 100, onChange: (v) => set(clean3d({ ...f, depth: v ? { size: v, color: f.depth?.color || '#7f7f7f' } : null }), 'f3-depth') }), colorButton(f.depth?.color || '#7f7f7f', (v) => set({ ...f, depth: { size: f.depth?.size || 6, color: v || '#7f7f7f' } }), { allowNone: false })),
    row(t('tx.contour'), numField(f.contour?.size || 0, { min: 0, max: 50, unit: 'px', width: 100, onChange: (v) => set(clean3d({ ...f, contour: v ? { size: v, color: f.contour?.color || '#000000' } : null }), 'f3-ct') }), colorButton(f.contour?.color || '#000000', (v) => set({ ...f, contour: { size: f.contour?.size || 1, color: v || '#000000' } }), { allowNone: false })),
    row(t('tx.material'), select(Object.keys(MATERIALS).map((m) => ({ value: m, label: t(`tx.mat_${m}`) })), f.material || 'plastic', (v) => set({ ...f, material: v }))),
    row(t('tx.lighting'), select(Object.keys(LIGHTINGS).map((m) => ({ value: m, label: t(`tx.li_${m}`) })), f.lighting || 'threePt', (v) => set({ ...f, lighting: v }))),
    row(t('i.angle'), numField(f.lightAngle || 0, { min: 0, max: 359, step: 15, unit: '°', onChange: (v) => set({ ...f, lightAngle: v }, 'f3-ang') })),
    h('div', { class: 'ibtn-row' }, ibtn('refresh', t('tx.reset3d'), () => set(null))),
  );
  return out;
}
function clean3d(f) { return f && (f.bevel || f.depth || f.contour || f.bevelB) ? f : null; }
function rot3dEditor(cur, set, w = 120, hgt = 90) {
  const r = cur || null;
  const cell = (p) => {
    if (!p) return NONE_CELL();
    const css = rot3dCss({ preset: p.id, x: p.x, y: p.y, z: p.z, persp: p.persp }, 40, 30);
    return `<span class="fx-3d"><i style="${css.replace(/;transform-origin[^;]*/, '')}"></i></span>`;
  };
  const out = [gallery([null, ...ROT3D_PRESETS], { cols: 6, cell, title: (p) => (p ? t(`tx.r3_${p.cat}`) + ' · ' + p.id : t('i.none')), isOn: (p) => (p ? r?.preset === p.id : !r), onPick: (p) => set(p ? { preset: p.id, x: p.x, y: p.y, z: p.z, persp: p.persp } : null) })];
  const v = r || { x: 0, y: 0, z: 0, persp: 0 };
  out.push(
    h('div', { class: 'insp-grid2' },
      numField(v.x, { label: 'X', min: 0, max: 359.9, step: 10, decimals: 1, unit: '°', onChange: (x) => set({ ...v, preset: null, x }, 'r3-x') }),
      numField(v.y, { label: 'Y', min: 0, max: 359.9, step: 10, decimals: 1, unit: '°', onChange: (y) => set({ ...v, preset: null, y }, 'r3-y') }),
      numField(v.z, { label: 'Z', min: 0, max: 359.9, step: 10, decimals: 1, unit: '°', onChange: (z) => set({ ...v, preset: null, z }, 'r3-z') }),
      numField(v.persp, { label: t('tx.persp'), min: 0, max: 120, step: 5, unit: '°', onChange: (p) => set({ ...v, persp: p }, 'r3-p') })),
  );
  void w; void hgt;
  return out;
}

// ── Shape Effects ──
export function shapeEffectsSection(e) {
  const S = (key, label) => (v, mk) => upd(label, (x) => { if (v === null || v === undefined) delete x[key]; else x[key] = v; }, mk);
  return section(t('i.effects'), 'shadow',
    row(t('i.opacity'), stepper(Math.round((e.opacity ?? 1) * 100), { min: 0, max: 100, unit: '%', onChange: (v) => upd(t('i.opacity'), (x) => { x.opacity = v / 100; }, 'opacity') })),
    details('effects-shadow', t('i.shadow'), 'shadow', ...shadowEditor(e.shadow, S('shadow', t('i.shadow')))),
    details('effects-glow', t('tx.glow'), 'glowFx', ...glowEditor(e.glow, S('glow', t('tx.glow')))),
    details('effects-soft', t('tx.softEdges'), 'softEdge', gallery([0, ...SOFT_EDGE_SIZES], { cols: 7, cell: (s) => (s ? `<span class="fx-box" style="filter:blur(${Math.min(4, s / 6)}px)"></span>` : NONE_CELL()), title: (s) => (s ? `${Math.round(s / (96 / 72) * 10) / 10} pt` : t('i.none')), isOn: (s) => (e.softEdge || 0) === s, onPick: (s) => S('softEdge', t('tx.softEdges'))(s || null) }),
      row(t('i.size'), numField(e.softEdge || 0, { min: 0, max: 200, unit: 'px', onChange: (v) => S('softEdge', t('tx.softEdges'))(v || null, 'soft') }))),
    details('effects-reflection', t('i.reflection'), 'reflectFx', ...reflectionEditor(e.reflection, S('reflection', t('i.reflection')))),
    details('effects-3d', t('tx.format3d'), 'bevelFx', ...format3dEditor(e.format3d, S('format3d', t('tx.format3d')))),
    details('effects-rot3d', t('tx.rotation3d'), 'rot3dFx', ...rot3dEditor(e.rot3d, S('rot3d', t('tx.rotation3d')))),
  );
}

// ── Art Text and Text Effects ──
export function textEffectsSection(e) {
  const tb = e.text || null;
  const theme = store.doc.theme;
  const r = (k) => (tb ? commonRunProp(tb, k) : undefined);
  const R = (k, label) => (v, mk) => { if (canvas.editing) applyRunProps({ [k]: v }, label); else ops.formatText({ [k]: v }, label); void mk; };
  const T = (k, label) => (v, mk) => upd(label, (x) => { if (!x.text) return; if (v === null || v === undefined) delete x.text[k]; else x.text[k] = v; }, mk);
  const waCell = (s) => {
    const css = runFxCss(artTextRunProps(s), {}, theme).join(';');
    const col = s.run.color ? resolveColor(s.run.color === 'transparent' ? '#ffffff00' : s.run.color, theme) : '';
    return `<span class="wa-cell" style="${col ? `color:${col};` : ''}${css}">A</span>`;
  };
  const fill = r('fill');
  const fillKind = fill?.type || 'solid';
  const out = section(t('tx.textEffects'), 'textEffects',
    h('div', { class: 'eq-label', text: t('tx.artTextStyles') }),
    gallery(ART_TEXT_STYLES, { cols: 5, cell: waCell, title: (s) => `${t('tx.artTextStyles')} ${s.id.slice(1)}`, onPick: (s) => {
      if (canvas.editing) applyRunProps(artTextRunProps(s), t('tx.artTextStyles'));
      else upd(t('tx.artTextStyles'), (x) => { if (x.text) applyArtTextTo(x.text, s); });
    } }),
    details('tx-fill', t('tx.textFill'), 'textFill',
      row(t('i.fill'), select([{ value: 'solid', label: t('i.solid') }, { value: 'gradient', label: t('i.gradient') }, { value: 'image', label: t('i.picture') }, { value: 'none', label: t('i.none') }], fill ? fillKind : 'solid', (v) => {
        if (v === 'solid') R('fill', t('tx.textFill'))(null);
        else if (v === 'none') { R('fill', t('tx.textFill'))(null); R('color', t('tx.textFill'))('#ffffff00'); }
        else if (v === 'gradient') R('fill', t('tx.textFill'))({ type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: r('color') || 'theme:accent1' }, { pos: 1, color: 'theme:accent5' }] });
        else pickTextPicture();
      })),
      ...(fill?.type === 'gradient' ? [
        row(t('i.color'), colorButton(fill.stops?.[0]?.color, (v) => R('fill', t('tx.textFill'))({ ...fill, stops: [{ ...fill.stops[0], color: v || '#000000' }, ...fill.stops.slice(1)] }), { allowNone: false })),
        row(t('i.color2'), colorButton(fill.stops?.at(-1)?.color, (v) => R('fill', t('tx.textFill'))({ ...fill, stops: [...fill.stops.slice(0, -1), { ...fill.stops.at(-1), color: v || '#000000' }] }), { allowNone: false })),
        row(t('i.angle'), numField(fill.angle ?? 180, { min: 0, max: 360, step: 15, unit: '°', onChange: (v) => R('fill', t('tx.textFill'))({ ...fill, angle: v }) }))] : []),
      ...(fill?.type === 'image' ? [row(t('i.picture'), ibtn('image', t('cmd.replaceImage'), () => pickTextPicture()))] : [])),
    details('tx-outline', t('tx.textOutline'), 'textOutline',
      row(t('i.color'), colorButton(r('outline')?.color || null, (v) => R('outline', t('tx.textOutline'))(v ? { width: r('outline')?.width || 1, color: v } : null))),
      row(t('i.width'), numField(r('outline')?.width || 0, { min: 0, max: 20, step: 0.25, decimals: 2, unit: 'px', onChange: (v) => R('outline', t('tx.textOutline'))(v ? { width: v, color: r('outline')?.color || '#000000' } : null) }))),
    details('tx-shadow', t('i.shadow'), 'shadow', ...shadowEditor(r('shadow') === true ? { kind: 'outer', color: '#00000073', blur: 4, dx: 0, dy: 2 } : r('shadow'), R('shadow', t('i.shadow')))),
    details('tx-glow', t('tx.glow'), 'glowFx', ...glowEditor(r('glow'), R('glow', t('tx.glow')))),
    ...(tb ? [
      details('tx-reflection', t('i.reflection'), 'reflectFx', ...reflectionEditor(tb.reflection, T('reflection', t('i.reflection')))),
      details('tx-3d', t('tx.bevel'), 'bevelFx', ...format3dEditor(tb.format3d, T('format3d', t('tx.format3d')))),
      details('tx-rot3d', t('tx.rotation3d'), 'rot3dFx', ...rot3dEditor(tb.rot3d, T('rot3d', t('tx.rotation3d')))),
      details('tx-warp', t('tx.transform'), 'warpFx',
        gallery(WARPS, { cols: 5, cell: (k) => (k === 'textPlain' ? NONE_CELL() : warpPreviewSvg(k, 44, 30)), title: (k) => t(`tx.w_${k}`), isOn: (k) => (tb.warp?.kind || 'textPlain') === k, onPick: (k) => T('warp', t('tx.transform'))(k === 'textPlain' ? null : { kind: k, amount: tb.warp?.amount ?? 0.5 }) }),
        ...(tb.warp ? [row(t('tx.amount'), stepper(Math.round((tb.warp.amount ?? 0.5) * 100), { min: 0, max: 100, onChange: (v, { live }) => T('warp', t('tx.transform'))({ ...tb.warp, amount: v / 100 }, live ? 'warp-amt' : 'warp-amt') }))] : [])),
    ] : []),
  );
  return out;
}
function applyArtTextTo(tb, s) {
  for (const p of tb.paragraphs) for (const r of p.runs) Object.assign(r, artTextRunProps(s));
  for (const p of tb.paragraphs) for (const r of p.runs) for (const k of Object.keys(r)) if (r[k] === null) delete r[k];
  if (s.text?.reflection) tb.reflection = { ...s.text.reflection }; else delete tb.reflection;
  if (s.text?.format3d) tb.format3d = JSON.parse(JSON.stringify(s.text.format3d)); else delete tb.format3d;
  if (s.text?.rot3d) tb.rot3d = { ...s.text.rot3d }; else delete tb.rot3d;
}
async function pickTextPicture() {
  const P = await import('../io/platform.js');
  const { mimeOfName } = await import('../core/util.js');
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return;
  const id = store.addMedia(f.bytes, mimeOfName(f.name), f.name);
  const fill = { type: 'image', media: id, mode: 'cover' };
  if (canvas.editing) applyRunProps({ fill }, t('tx.textFill')); else ops.formatText({ fill }, t('tx.textFill'));
}

// ── more text options ──
export function textMoreSection(e) {
  const p0 = currentPara();
  const ls = lineSpacingOf(p0);
  const tb = e.text;
  const sp = canvas.editing ? undefined : tb ? commonRunProp(tb, 'spacing') : undefined;
  const out = section(t('tx.moreText'), 'paraDlg',
    row(t('tx.lineSpacing'), select([['single', 'tx.lsSingle'], ['onehalf', 'tx.ls15'], ['double', 'tx.lsDouble'], ['multiple', 'tx.lsMultiple'], ['exact', 'tx.lsExact']].map(([v, k]) => ({ value: v, label: t(k) })), ls.rule, (v) => {
      if (v === 'exact' || v === 'multiple') { run('paragraphDialog'); return; }
      paraFormat(lineSpacingProps(v));
    })),
    row(t('tx.charSpacing'), select(SPACING_PRESETS.map(([k, v]) => ({ value: String(v), label: t(`tx.sp_${k}`) })), String(sp ?? 0), (v) => setCharSpacing(Number(v)))),
    row(t('tx.caseShort'), select([{ value: '', label: '—' }, ...CASES.map((c) => ({ value: c, label: t(`tx.case_${c}`) }))], '', (v) => { if (v) changeCase(v); })),
  );
  if (tb) {
    out.append(
      row(t('tx.textDir'), select(TEXT_DIRS.map((d) => ({ value: d, label: t(`tx.dir_${d}`) })), tb.dir || 'horz', (v) => upd(t('tx.textDir'), (x) => { if (x.text) { if (v === 'horz') delete x.text.dir; else x.text.dir = v; } }))),
      row(t('tx.colSpacing'), numField(tb.colGap ?? 20, { min: 0, max: 400, unit: 'px', onChange: (v) => upd(t('tx.colSpacing'), (x) => { if (x.text) x.text.colGap = v; }) })),
      h('div', { class: 'insp-grid2' },
        numField(tb.inset?.l ?? 10, { label: t('tx.mL'), min: 0, max: 500, onChange: (v) => upd(t('tx.margins'), (x) => { if (x.text) x.text.inset = { ...(x.text.inset || {}), l: v }; }) }),
        numField(tb.inset?.r ?? 10, { label: t('tx.mR'), min: 0, max: 500, onChange: (v) => upd(t('tx.margins'), (x) => { if (x.text) x.text.inset = { ...(x.text.inset || {}), r: v }; }) }),
        numField(tb.inset?.t ?? 6, { label: t('tx.mT'), min: 0, max: 500, onChange: (v) => upd(t('tx.margins'), (x) => { if (x.text) x.text.inset = { ...(x.text.inset || {}), t: v }; }) }),
        numField(tb.inset?.b ?? 6, { label: t('tx.mB'), min: 0, max: 500, onChange: (v) => upd(t('tx.margins'), (x) => { if (x.text) x.text.inset = { ...(x.text.inset || {}), b: v }; }) })),
    );
  }
  out.append(h('div', { class: 'insp-grid2', style: 'margin-top:6px' },
    ibtn('fontDlg', t('tx.fontBtn'), () => run('fontDialog')), ibtn('paraDlg', t('tx.paraBtn'), () => run('paragraphDialog')),
    ibtn('bulletDlg', t('tx.bulletsBtn'), () => run('bulletsDialog')), ibtn('tabLeft', t('tx.tabsBtn'), () => run('tabsDialog')),
    ibtn('textOpts', t('tx.textOptionsBtn'), () => run('textOptions')), ibtn('replaceFonts', t('tx.replaceFontsBtn'), () => run('replaceFonts'))));
  return out;
}

// ── shape tools ──
export function shapeToolsSection(els) {
  const geo = els.filter((x) => ['shape', 'freeform', 'text', 'image', 'icon'].includes(x.type));
  const out = section(t('tx.shapeTools'), 'mergeShapes');
  if (geo.length >= 2) out.append(h('div', { class: 'eq-label', text: t('tx.mergeShapes') }), h('div', { class: 'ibtn-row' }, ...['Union', 'Combine', 'Fragment', 'Intersect', 'Subtract'].map((k) => ibtn(`merge${k}`, '', () => run(`merge${k}`), { title: t(`tx.merge${k}`) }))));
  const one = els.length === 1 ? els[0] : null;
  out.append(h('div', { class: 'ibtn-row', style: 'margin-top:4px' },
    one && (one.type === 'shape' || one.type === 'freeform') ? ibtn('editPoints', t('tx.editPoints'), () => run('editPoints')) : null,
    one && one.type === 'shape' ? ibtn('toFreeform', t('tx.toFreeform'), () => run('toFreeform')) : null,
    els.some((x) => x.type === 'freeform' || x.type === 'group') ? ibtn('breakApart', t('tx.breakApart'), () => run('breakApart')) : null,
    ibtn('sizePos', t('tx.sizePosBtn'), () => run('sizePosition')),
    ibtn('altText', t('tx.altBtn'), () => run('editAltText'))));
  return out;
}
