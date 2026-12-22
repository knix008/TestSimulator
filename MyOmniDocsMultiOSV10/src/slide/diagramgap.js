// Diagrams made from other things and turned into other things: text to a diagram, pictures to a picture
// diagram, a diagram to plain shapes or to text, and a picture for one item of a picture diagram.
// slidemore.js adds these commands; run with `{ values }` they take them instead of asking.
import { newId } from './slideeditor.js';
import { plainText } from './render.js';
import { showMenu } from '../ui/menu.js';
import { t } from '../i18n.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const hasWords = (el) => Boolean(el && ['text', 'shape'].includes(el.type) && plainText(el.text).trim());

/** ctx: { ed, hasSel, C, dataUrl, layoutDiagram(e, el), diagramLayouts(), categories, categoryIcons, updateDiagram(label, patch, el) } */
export function diagramGap(app, ctx) {
  const { ed, hasSel, C, dataUrl, layoutDiagram, diagramLayouts, categories, categoryIcons, updateDiagram } = ctx;
  const sel = () => ed()?.selected?.[0];
  const isDiagram = () => hasSel() && sel()?.type === 'diagram';

  /** A menu of the layouts (only those of `only` categories when given); `pick(id)` gets the one chosen. */
  async function layoutMenu(anchor, pick, only = null) {
    const info = await diagramLayouts();
    const cats = categories.filter((c) => !only || only.includes(c));
    const group = (cat) => info.layouts.filter((l) => l.category === cat).map((l) => ({ label: t(`slide.dg.${l.id}`, null, l.id), icon: categoryIcons[cat], run: () => pick(l.id) }));
    showMenu(cats.length === 1 ? group(cats[0]) : cats.map((cat) => ({ label: t(`slide.dgCat.${cat}`), icon: categoryIcons[cat], items: group(cat) })), anchor);
  }

  /** Puts `made` where `old` elements were (in the place of the first of them) in one undo step. */
  function swap(e, label, old, made) {
    const ids = new Set(old.map((x) => x.id));
    e.change(label, () => {
      const list = e.slide.elements;
      const at = list.findIndex((x) => ids.has(x.id));
      e.slide.elements = list.filter((x) => !ids.has(x.id));
      e.slide.elements.splice(Math.max(0, Math.min(at, e.slide.elements.length)), 0, made);
    });
    e.select(made.id);
    app.refresh();
    return made;
  }

  /** A text box's paragraphs (with their levels) become the items of a diagram in its place. */
  async function textToDiagram(arg) {
    const e = ed();
    const el = sel();
    if (!hasWords(el)) { app.notify('info', t('slide.dgNoText')); return null; }
    const v = given(arg);
    if (!v) { layoutMenu(app.anchor('sl.textToDiagram'), (layout) => textToDiagram({ values: { layout } })); return null; }
    const nodes = (el.text?.paragraphs ?? []).map((p) => ({ text: (p.runs ?? []).map((r) => r.text ?? '').join('').replace(/\n/g, ' ').trim(), level: Math.max(0, p.level ?? 0) })).filter((n) => n.text);
    // The first item is at the top level; no item is more than one level below the one before it.
    nodes.forEach((n, i) => { n.level = i === 0 ? 0 : Math.min(n.level, nodes[i - 1].level + 1); });
    const box = { x: el.x, y: el.y, w: Math.max(el.w, 240), h: Math.max(el.h, 160) };
    const { diagram, children } = await layoutDiagram(e, { ...box, diagram: { layout: v.layout ?? 'basicBlockList', colors: 'accent1', style: 'flat', nodes } });
    return swap(e, 'textToDiagram', [el], { id: newId(), type: 'diagram', ...box, rot: 0, diagram, children, name: t(`slide.dg.${diagram.layout}`, null, diagram.layout) });
  }

  /** The diagram's shapes as an ordinary group (no longer laid out again). */
  function diagramToShapes() {
    const e = ed();
    const el = sel();
    if (el?.type !== 'diagram') return null;
    const children = clone(el.children ?? []).map((c) => ({ ...c, id: newId() }));
    return swap(e, 'diagramToShapes', [el], { id: newId(), type: 'group', x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot ?? 0, flipH: el.flipH, flipV: el.flipV, name: el.name, children });
  }

  /** The diagram's items as a bulleted text box, a level a step in. */
  function diagramToText() {
    const e = ed();
    const el = sel();
    if (el?.type !== 'diagram') return null;
    const color = e.pres.theme?.dark ? e.pres.theme.colors?.lt1 : e.pres.theme?.colors?.dk1;
    const paragraphs = (el.diagram?.nodes ?? []).map((n) => ({ level: n.level ?? 0, marginLeft: 18 + 36 * (n.level ?? 0), indent: -18, bullet: { type: 'char', char: (n.level ?? 0) ? '–' : '•' }, runs: [{ text: n.text ?? '', size: Math.max(12, 20 - 2 * (n.level ?? 0)), ...(color ? { color } : {}) }] }));
    if (!paragraphs.length) paragraphs.push({ runs: [{ text: '' }] });
    return swap(e, 'diagramToText', [el], { id: newId(), type: 'text', x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot ?? 0, shape: 'rect', text: { paragraphs, vAlign: 'top', wrap: true, autofit: 'shrink' } });
  }

  /** The pictures picked become the items of a picture diagram (their alternative text the captions). */
  async function pictureLayout(arg) {
    const e = ed();
    const pics = (e.selected ?? []).filter((x) => x.type === 'image' && x.src);
    if (!pics.length) { app.notify('info', t('slide.dgNoPictures')); return null; }
    const v = given(arg);
    if (!v) { layoutMenu(app.anchor('sl.pictureLayout'), (layout) => pictureLayout({ values: { layout } }), ['picture']); return null; }
    const x0 = Math.min(...pics.map((p) => p.x)); const y0 = Math.min(...pics.map((p) => p.y));
    const x1 = Math.max(...pics.map((p) => p.x + p.w)); const y1 = Math.max(...pics.map((p) => p.y + p.h));
    const w = Math.min(e.pres.width - 40, Math.max(360, x1 - x0)); const h = Math.min(e.pres.height - 40, Math.max(240, y1 - y0));
    const box = { x: Math.max(20, Math.min(x0, e.pres.width - 20 - w)), y: Math.max(20, Math.min(y0, e.pres.height - 20 - h)), w, h };
    const nodes = pics.map((p, i) => ({ text: p.alt || p.name || `${t('slide.picture')} ${i + 1}`, level: 0, pic: p.src }));
    const { diagram, children } = await layoutDiagram(e, { ...box, diagram: { layout: v.layout ?? 'captionedPictures', colors: 'accent1', style: 'flat', nodes } });
    return swap(e, 'pictureLayout', pics, { id: newId(), type: 'diagram', ...box, rot: 0, diagram, children, name: t(`slide.dg.${diagram.layout}`, null, diagram.layout) });
  }

  /** A picture for the item last clicked in the diagram (else the first). */
  async function diagramPicture(arg) {
    const e = ed();
    const el = sel();
    if (el?.type !== 'diagram') return;
    const nodes = clone(el.diagram?.nodes ?? []);
    const i = e.diagramNode >= 0 && e.diagramNode < nodes.length ? e.diagramNode : 0;
    let src = given(arg)?.src;
    if (!src) { const file = await app.choosePicture(); if (!file) return; src = await dataUrl(file); }
    if (!nodes[i]) return;
    nodes[i].pic = src;
    // A diagram without a place for pictures gets the nearest picture layout.
    const info = await diagramLayouts();
    const picture = info.layouts.find((l) => l.id === el.diagram?.layout)?.category === 'picture';
    await updateDiagram('diagramPicture', picture ? { nodes } : { nodes, layout: 'captionedPictures' }, el);
  }

  const commands = {
    'sl.textToDiagram': C('slide.textToDiagram', 'dgTextTo', (arg) => textToDiagram(arg), { enabled: () => hasSel() && hasWords(sel()) }),
    'sl.diagramToShapes': C('slide.diagramToShapes', 'dgToShapes', () => diagramToShapes(), { enabled: isDiagram }),
    'sl.diagramToText': C('slide.diagramToText', 'dgToText', () => diagramToText(), { enabled: isDiagram }),
    'sl.pictureLayout': C('slide.pictureLayout', 'dgPictureLayout', (arg) => pictureLayout(arg), { enabled: () => hasSel() && ed().selected.some((x) => x.type === 'image') }),
    'sl.diagramPicture': C('slide.diagramPicture', 'dgNodePicture', (arg) => diagramPicture(arg), { enabled: isDiagram }),
  };
  return { commands, menuIds: ['sl.diagramPicture', 'sep', 'sl.diagramToShapes', 'sl.diagramToText'] };
}
