// package macros: Record Macro — every edit made while recording is compared with the document
// before it and written as object-model code (BASIC or JavaScript): slides added / deleted / moved,
// shapes added / deleted / moved / resized / renamed / recoloured / retexted, notes, transitions,
// hidden slides, backgrounds. Edits the object model cannot express are recorded as
// Application.RunCommand "<command id>" when a command made them, else as a comment.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { plainText, resolveColor } from '../core/model.js';
import { notesBodyOf } from '../textmore/notesModel.js';
import { hexToRgbLong } from './objectModel.js';

let rec = null;   // { name, lang, description, before, lines, lastCmd, off }
export const isRecording = () => !!rec;

const clone = (d) => JSON.parse(JSON.stringify(d));
const TYPE_OF = { rect: 'msoShapeRectangle', roundRect: 'msoShapeRoundedRectangle', ellipse: 'msoShapeOval', triangle: 'msoShapeIsoscelesTriangle', rtTriangle: 'msoShapeRightTriangle', diamond: 'msoShapeDiamond', pentagon: 'msoShapeRegularPentagon', hexagon: 'msoShapeHexagon', octagon: 'msoShapeOctagon', star5: 'msoShape5pointStar', star4: 'msoShape4pointStar', rightArrow: 'msoShapeRightArrow', leftArrow: 'msoShapeLeftArrow', upArrow: 'msoShapeUpArrow', downArrow: 'msoShapeDownArrow', heart: 'msoShapeHeart', chevron: 'msoShapeChevron', homePlate: 'msoShapePentagon', plus: 'msoShapeCross', can: 'msoShapeCan', cube: 'msoShapeCube', donut: 'msoShapeDonut', sun: 'msoShapeSun', moon: 'msoShapeMoon', cloud: 'msoShapeCloud', parallelogram: 'msoShapeParallelogram', trapezoid: 'msoShapeTrapezoid', flowChartProcess: 'msoShapeFlowchartProcess', flowChartDecision: 'msoShapeFlowchartDecision', flowChartTerminator: 'msoShapeFlowchartTerminator', wave: 'msoShapeWave', lightningBolt: 'msoShapeLightningBolt', smileyFace: 'msoShapeSmileyFace' };
const LAYOUT_OF = { title: 'ppLayoutTitle', 'title-content': 'ppLayoutText', 'two-content': 'ppLayoutTwoObjects', comparison: 'ppLayoutComparison', section: 'ppLayoutSectionHeader', 'title-only': 'ppLayoutTitleOnly', blank: 'ppLayoutBlank', 'picture-caption': 'ppLayoutPictureWithCaption' };
const LAYOUT_OF_TYPE = { title: 'ppLayoutTitle', obj: 'ppLayoutText', twoObj: 'ppLayoutTwoObjects', twoTxTwoObj: 'ppLayoutComparison', secHead: 'ppLayoutSectionHeader', titleOnly: 'ppLayoutTitleOnly', blank: 'ppLayoutBlank', picTx: 'ppLayoutPictureWithCaption' };
const pt = (px) => Math.round(px * 0.75 * 100) / 100;

/** Starts recording into a new macro. */
export function startRecording({ name, lang = 'basic', description = '' }) {
  if (rec) return;
  rec = { name, lang, description, before: clone(store.doc), lines: [], lastCmd: null, offs: [] };
  rec.offs.push(store.on('change', (label) => onChange(label)));
  // another document (tab switch / open): the recording ends without a macro — it belonged to the old one
  rec.offs.push(store.on('doc', () => { if (rec) cancelRecording(); }));
  import('../editor/commands.js').then((m) => { if (rec) { m.onCommandRun((id) => { if (rec) rec.lastCmd = id; }); rec.offs.push(() => m.onCommandRun(null)); } }).catch(() => {});
  store._macroRec = true;
  indicator(true);
  store.emit('macroRecording', true);
}

/** Ends recording without writing a macro. */
export function cancelRecording() {
  if (!rec) return;
  const r = rec;
  rec = null;
  for (const o of r.offs) { try { o(); } catch { /* */ } }
  store._macroRec = false;
  indicator(false);
  store.emit('macroRecording', false);
}

/** Stops recording and writes the macro (Developer › Stop Recording, or the status-bar button). */
export async function stopRecording() {
  if (!rec) return null;
  const r = rec;
  rec = null;
  for (const o of r.offs) { try { o(); } catch { /* */ } }
  store._macroRec = false;
  indicator(false);
  store.emit('macroRecording', false);
  const body = macroText(r);
  const { addMacro } = await import('./macroUi.js');
  const where = addMacro(r.lang, r.name, r.description, body);
  import('../editor/dialogs.js').then((m) => m.toast(t('mac.rec.saved', { name: r.name, n: r.lines.filter((l) => !/^\s*('|\/\/)/.test(l)).length }), { kind: 'ok' }));
  return { name: r.name, module: where.module, source: body, lines: r.lines.slice() };
}

function macroText(r) {
  if (r.lang === 'js') return `async function ${r.name}() {\n${r.description ? `  // ${r.description}\n` : ''}  // ${t('mac.rec.header')}\n${r.lines.map((l) => `  ${l}`).join('\n')}\n}\n`;
  return `Sub ${r.name}()\n${r.description ? `' ${r.description}\n` : ''}' ${t('mac.rec.header')}\n${r.lines.map((l) => `    ${l}`).join('\n')}\nEnd Sub\n`;
}

function indicator(on) {
  const bar = document.getElementById('status-bar');
  let el = document.getElementById('st-macro-rec');
  if (!on) { el?.remove(); document.getElementById('st-macro-rec-sep')?.remove(); return; }
  if (!bar || el) return;
  el = document.createElement('button');
  el.type = 'button';
  el.id = 'st-macro-rec';
  el.className = 'status-item status-btn mac-rec-indicator';
  el.title = t('cmd.stopRecording');
  el.innerHTML = `<span class="mac-rec-dot"></span><span>${t('mac.rec.recording')}</span>`;
  el.addEventListener('click', () => stopRecording());
  const sep = document.createElement('span');
  sep.className = 'status-sep';
  sep.id = 'st-macro-rec-sep';
  const spacer = document.getElementById('status-spacer');
  bar.insertBefore(el, spacer);
  bar.insertBefore(sep, spacer);
}

function onChange(label) {
  if (!rec || !store.doc) return;
  const now = clone(store.doc);
  const lines = diffDocs(rec.before, now, rec.lang);
  if (lines === null) {
    // not expressible in the object model: the command that made it, else a note
    if (rec.lastCmd) lines2(rec, rec.lang === 'js' ? `await Application.RunCommand(${JSON.stringify(rec.lastCmd)});` : `Application.RunCommand "${rec.lastCmd}"`);
    else lines2(rec, rec.lang === 'js' ? `// ${t('mac.rec.notRecorded', { what: label || '' })}` : `' ${t('mac.rec.notRecorded', { what: label || '' })}`);
  } else for (const l of lines) lines2(rec, l);
  rec.lastCmd = null;
  rec.before = now;
}
const lines2 = (r, l) => { r.lines.push(l); };

// ───────────── diff → code ─────────────
const vbStr = (s) => {
  const parts = String(s).split(/\r\n|\r|\n/);
  return parts.map((p) => `"${p.replace(/"/g, '""')}"`).join(' & vbCr & ');
};
const jsStr = (s) => JSON.stringify(String(s).replace(/\r\n|\n/g, '\r'));
const rgb = (c, theme) => { const n = hexToRgbLong(resolveColor(c, theme) || '#000000'); return `RGB(${n & 255}, ${(n >> 8) & 255}, ${(n >> 16) & 255})`; };

function shapeRef(slideIdx, list, el, lang) {
  const named = el.name && list.filter((e) => e.name === el.name).length === 1;
  const key = named ? (lang === 'js' ? JSON.stringify(el.name) : `"${el.name.replace(/"/g, '""')}"`) : String(list.indexOf(el) + 1);
  return `ActivePresentation.Slides(${slideIdx + 1}).Shapes(${key})`;
}

/** Statements turning `a` into `b`; null when the change is outside the object model. */
export function diffDocs(a, b, lang = 'basic') {
  const out = [];
  const js = lang === 'js';
  const S = (vb, jsLine) => out.push(js ? jsLine : vb);
  const theme = b.theme;
  const aIds = a.slides.map((s) => s.id), bIds = b.slides.map((s) => s.id);
  let handled = false;
  // deleted slides (from the end so indices stay right)
  for (let i = a.slides.length - 1; i >= 0; i--) if (!bIds.includes(aIds[i])) { S(`ActivePresentation.Slides(${i + 1}).Delete`, `ActivePresentation.Slides(${i + 1}).Delete();`); handled = true; }
  // the order after deletions
  let order = aIds.filter((id) => bIds.includes(id));
  // added slides
  for (let i = 0; i < b.slides.length; i++) {
    const s = b.slides[i];
    if (aIds.includes(s.id)) continue;
    const prev = i > 0 ? b.slides[i - 1] : null;
    const isDup = prev && aIds.includes(prev.id) && sameShape(prev, s);
    if (isDup) S(`ActivePresentation.Slides(${i}).Duplicate`, `ActivePresentation.Slides(${i}).Duplicate();`);
    else {
      const m = (b.masters || []).find((x) => x.id === s.master) || b.masters?.[0];
      const ty = m?.layouts?.find((l) => l.id === s.layout)?.type;
      const lay = LAYOUT_OF[s.layout] || LAYOUT_OF_TYPE[ty] || 'ppLayoutText';
      S(`ActivePresentation.Slides.Add ${i + 1}, ${lay}`, `ActivePresentation.Slides.Add(${i + 1}, ${lay});`);
      s.elements.forEach((e, k) => { if (e.text && plainText(e.text)) S(`ActivePresentation.Slides(${i + 1}).Shapes(${k + 1}).TextFrame.TextRange.Text = ${vbStr(plainText(e.text))}`, `ActivePresentation.Slides(${i + 1}).Shapes(${k + 1}).TextFrame.TextRange.Text = ${jsStr(plainText(e.text))};`); });
    }
    order.splice(i, 0, s.id);
    handled = true;
  }
  // moved slides
  for (let i = 0; i < bIds.length; i++) {
    if (order[i] === bIds[i]) continue;
    const from = order.indexOf(bIds[i]);
    if (from < 0) continue;
    S(`ActivePresentation.Slides(${from + 1}).MoveTo ${i + 1}`, `ActivePresentation.Slides(${from + 1}).MoveTo(${i + 1});`);
    order.splice(from, 1); order.splice(i, 0, bIds[i]);
    handled = true;
  }
  // per slide
  let unknown = false;
  b.slides.forEach((s, i) => {
    const old = a.slides.find((x) => x.id === s.id);
    if (!old) return;
    const sref = `ActivePresentation.Slides(${i + 1})`;
    if (!!old.hidden !== !!s.hidden) { S(`${sref}.SlideShowTransition.Hidden = ${s.hidden ? 'msoTrue' : 'msoFalse'}`, `${sref}.SlideShowTransition.Hidden = ${s.hidden ? 'msoTrue' : 'msoFalse'};`); handled = true; }
    if ((old.transition?.effect || 'none') !== (s.transition?.effect || 'none')) { S(`${sref}.SlideShowTransition.Effect = "${s.transition.effect}"`, `${sref}.SlideShowTransition.Effect = ${JSON.stringify(s.transition.effect)};`); handled = true; }
    if (JSON.stringify(old.transition?.advance) !== JSON.stringify(s.transition?.advance) && s.transition?.advance) {
      const adv = s.transition.advance;
      S(`${sref}.SlideShowTransition.AdvanceOnTime = ${adv.after != null ? 'msoTrue' : 'msoFalse'}`, `${sref}.SlideShowTransition.AdvanceOnTime = ${adv.after != null ? 'msoTrue' : 'msoFalse'};`);
      if (adv.after != null) S(`${sref}.SlideShowTransition.AdvanceTime = ${adv.after}`, `${sref}.SlideShowTransition.AdvanceTime = ${adv.after};`);
      handled = true;
    }
    if (JSON.stringify(old.background) !== JSON.stringify(s.background)) {
      if (!s.background) S(`${sref}.FollowMasterBackground = msoTrue`, `${sref}.FollowMasterBackground = msoTrue;`);
      else if (s.background.type === 'solid') { S(`${sref}.FollowMasterBackground = msoFalse`, `${sref}.FollowMasterBackground = msoFalse;`); S(`${sref}.Background.Fill.ForeColor.RGB = ${rgb(s.background.color, theme)}`, `${sref}.Background.Fill.ForeColor.RGB = ${rgb(s.background.color, theme)};`); }
      else unknown = true;
      handled = true;
    }
    const on = plainText(notesBodyOf(old)), nn = plainText(notesBodyOf(s));
    if (on !== nn) { S(`${sref}.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = ${vbStr(nn)}`, `${sref}.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = ${jsStr(nn)};`); handled = true; }
    // shapes
    const oIds = old.elements.map((e) => e.id);
    const nIds = s.elements.map((e) => e.id);
    for (let k = old.elements.length - 1; k >= 0; k--) {
      const e = old.elements[k];
      if (!nIds.includes(e.id)) { const ref = shapeRef(i, old.elements, e, lang); S(`${ref}.Delete`, `${ref}.Delete();`); handled = true; }
    }
    for (const e of s.elements) {
      if (oIds.includes(e.id)) continue;
      handled = true;
      const add = addCode(sref, e, theme, js);
      if (add) out.push(...add); else unknown = true;
    }
    for (const e of s.elements) {
      const o = old.elements.find((x) => x.id === e.id);
      if (!o || JSON.stringify(o) === JSON.stringify(e)) continue;
      handled = true;
      const r = changeCode(shapeRef(i, old.elements, o, lang), o, e, theme, js);   // referred to by the name it had before
      if (r === null) unknown = true; else out.push(...r);
    }
    // anything else on the slide (animations, comments …)
    const rest = (x) => { const { elements, notes, notesBody, hidden, transition, background, ...o } = x; return JSON.stringify(o); };
    if (rest(old) !== rest(s)) unknown = true;
  });
  // document-level changes other than slides
  const docRest = (x) => { const { slides, modified, macros, media, ...o } = x; return JSON.stringify(o); };
  if (docRest(a) !== docRest(b)) unknown = true;
  if (unknown && !out.length) return null;
  if (unknown) out.push(js ? `// ${t('mac.rec.partly')}` : `' ${t('mac.rec.partly')}`);
  return handled || out.length ? out : [];
}

function sameShape(a, b) {
  const strip = (s) => JSON.stringify(s.elements.map(({ id, ...e }) => e));
  return strip(a) === strip(b);
}

function addCode(sref, e, theme, js) {
  const L = pt(e.x), T = pt(e.y), W = pt(e.w), H2 = pt(e.h);
  let create;
  if (e.type === 'shape') create = `${sref}.Shapes.AddShape(${TYPE_OF[e.shape] || 'msoShapeRectangle'}, ${L}, ${T}, ${W}, ${H2})`;
  else if (e.type === 'text') create = `${sref}.Shapes.AddTextbox(msoTextOrientationHorizontal, ${L}, ${T}, ${W}, ${H2})`;
  else if (e.type === 'line') { const x1 = e.flipH ? e.x + e.w : e.x, y1 = e.flipV ? e.y + e.h : e.y, x2 = e.flipH ? e.x : e.x + e.w, y2 = e.flipV ? e.y : e.y + e.h; create = `${sref}.Shapes.AddLine(${pt(x1)}, ${pt(y1)}, ${pt(x2)}, ${pt(y2)})`; }
  else if (e.type === 'image' && e.media) create = `${sref}.Shapes.AddPicture(${js ? JSON.stringify(e.media) : `"${e.media}"`}, msoFalse, msoTrue, ${L}, ${T}, ${W}, ${H2})`;
  else if (e.type === 'table') create = `${sref}.Shapes.AddTable(${e.rows.length}, ${e.cols.length}, ${L}, ${T}, ${W}, ${H2})`;
  else return null;
  const set = [];
  if (e.name) set.push(['Name', js ? JSON.stringify(e.name) : `"${e.name.replace(/"/g, '""')}"`]);
  if (e.rot) set.push(['Rotation', e.rot]);
  if (e.type === 'shape' || e.type === 'text') {
    if (e.fill?.type === 'solid') set.push(['Fill.ForeColor.RGB', rgb(e.fill.color, theme)]);
    else if (e.fill?.type === 'none' && e.type === 'shape') set.push(['Fill.Visible', 'msoFalse']);
    const txt = plainText(e.text);
    if (txt) set.push(['TextFrame.TextRange.Text', js ? jsStr(txt) : vbStr(txt)]);
  }
  if (e.line && e.type !== 'image') {
    if (e.line.width > 0 && e.type !== 'text') { set.push(['Line.ForeColor.RGB', rgb(e.line.color, theme)]); set.push(['Line.Weight', pt(e.line.width)]); }
  }
  if (js) return [`{`, `  const shp = ${create};`, ...set.map(([k, v]) => `  shp.${k} = ${v};`), `}`];
  return [`With ${create}`, ...set.map(([k, v]) => `    .${k} = ${v}`), 'End With'];
}

function changeCode(ref, o, e, theme, js) {
  const out = [];
  const put = (k, v) => out.push(js ? `${ref}.${k} = ${v};` : `${ref}.${k} = ${v}`);
  const known = new Set(['x', 'y', 'w', 'h', 'rot', 'name', 'hidden', 'fill', 'line', 'text', 'flipH', 'flipV', 'shape', 'adj']);
  for (const k of new Set([...Object.keys(o), ...Object.keys(e)])) if (!known.has(k) && JSON.stringify(o[k]) !== JSON.stringify(e[k])) return null;
  if (o.x !== e.x) put('Left', pt(e.x));
  if (o.y !== e.y) put('Top', pt(e.y));
  if (o.w !== e.w) put('Width', pt(e.w));
  if (o.h !== e.h) put('Height', pt(e.h));
  if ((o.rot || 0) !== (e.rot || 0)) put('Rotation', e.rot || 0);
  if (!!o.hidden !== !!e.hidden) put('Visible', e.hidden ? 'msoFalse' : 'msoTrue');
  if (!!o.flipH !== !!e.flipH) out.push(js ? `${ref}.Flip(msoFlipHorizontal);` : `${ref}.Flip msoFlipHorizontal`);
  if (!!o.flipV !== !!e.flipV) out.push(js ? `${ref}.Flip(msoFlipVertical);` : `${ref}.Flip msoFlipVertical`);
  if (o.shape !== e.shape && e.type === 'shape') { if (!TYPE_OF[e.shape]) return null; put('AutoShapeType', TYPE_OF[e.shape]); }
  if (JSON.stringify(o.adj) !== JSON.stringify(e.adj) && o.shape === e.shape) return out.length ? out : null;
  if (JSON.stringify(o.fill) !== JSON.stringify(e.fill)) {
    if (e.fill?.type === 'solid') { if (/;alpha=/.test(e.fill.color)) put('Fill.Transparency', Math.round((1 - Number(/;alpha=([\d.]+)/.exec(e.fill.color)[1])) * 100) / 100); put('Fill.ForeColor.RGB', rgb(String(e.fill.color).split(';')[0], theme)); }
    else if (!e.fill || e.fill.type === 'none') put('Fill.Visible', 'msoFalse');
    else return null;
  }
  if (JSON.stringify(o.line) !== JSON.stringify(e.line)) {
    const ol = o.line || {}, nl = e.line || {};
    if ((nl.width || 0) === 0 && (ol.width || 0) > 0) put('Line.Visible', 'msoFalse');
    else {
      if (ol.color !== nl.color) put('Line.ForeColor.RGB', rgb(nl.color, theme));
      if (ol.width !== nl.width) put('Line.Weight', pt(nl.width || 0));
      if (ol.dash !== nl.dash) put('Line.DashStyle', { solid: 'msoLineSolid', dash: 'msoLineDash', dot: 'msoLineRoundDot', dashDot: 'msoLineDashDot', longDash: 'msoLineLongDash' }[nl.dash] || 'msoLineSolid');
    }
  }
  if (JSON.stringify(o.text) !== JSON.stringify(e.text)) {
    const r = textCode(`${ref}.TextFrame.TextRange`, o.text, e.text, theme, js);
    if (r === null) return null;
    out.push(...r);
  }
  // the new name last: the lines above refer to the shape by its old name
  if (o.name !== e.name) put('Name', js ? JSON.stringify(e.name || '') : `"${String(e.name || '').replace(/"/g, '""')}"`);
  return out;
}

function textCode(ref, a, b, theme, js) {
  const out = [];
  const put = (k, v) => out.push(js ? `${ref}.${k} = ${v};` : `${ref}.${k} = ${v}`);
  if (!b) return null;
  const ta = plainText(a), tb = plainText(b);
  if (ta !== tb) put('Text', js ? jsStr(tb) : vbStr(tb));
  // run formatting shared by every run
  const runs = b.paragraphs.flatMap((p) => p.runs).filter((r) => r.text);
  const oruns = (a?.paragraphs || []).flatMap((p) => p.runs).filter((r) => r.text);
  const same = (k) => runs.length && runs.every((r) => JSON.stringify(r[k]) === JSON.stringify(runs[0][k]));
  const was = (k) => oruns.length && oruns.every((r) => JSON.stringify(r[k]) === JSON.stringify(runs[0]?.[k]));
  for (const [k, prop, fmt] of [['b', 'Font.Bold', (v) => (v ? 'msoTrue' : 'msoFalse')], ['i', 'Font.Italic', (v) => (v ? 'msoTrue' : 'msoFalse')], ['u', 'Font.Underline', (v) => (v ? 'msoTrue' : 'msoFalse')], ['size', 'Font.Size', (v) => v], ['font', 'Font.Name', (v) => (js ? JSON.stringify(v) : `"${v}"`)], ['color', 'Font.Color.RGB', (v) => rgb(v, theme)]]) {
    if (same(k) && !was(k) && runs[0][k] != null && runs[0][k] !== '') put(prop, fmt(runs[0][k]));
  }
  const al = b.paragraphs.every((p) => p.align === b.paragraphs[0].align) ? b.paragraphs[0].align : null;
  const oal = (a?.paragraphs || []).every((p) => p.align === al);
  if (al && !oal) put('ParagraphFormat.Alignment', { left: 'ppAlignLeft', center: 'ppAlignCenter', right: 'ppAlignRight', justify: 'ppAlignJustify' }[al] || 'ppAlignLeft');
  if (JSON.stringify({ ...a, paragraphs: 0 }) !== JSON.stringify({ ...b, paragraphs: 0 })) {
    if (a.vAlign !== b.vAlign) out.push(js ? `${ref.replace(/\.TextRange$/, '')}.VerticalAnchor = ${{ top: 'msoAnchorTop', middle: 'msoAnchorMiddle', bottom: 'msoAnchorBottom' }[b.vAlign]};` : `${ref.replace(/\.TextRange$/, '')}.VerticalAnchor = ${{ top: 'msoAnchorTop', middle: 'msoAnchorMiddle', bottom: 'msoAnchorBottom' }[b.vAlign]}`);
  }
  if (!out.length) {
    // a change of formatting inside the text (part of a run) — set it on the whole text when possible
    return null;
  }
  return out;
}
