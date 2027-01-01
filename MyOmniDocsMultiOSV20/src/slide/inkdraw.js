// The presentation's (and the sheet's shape layer's) drawing tools beyond the pen: the lasso, the action pen,
// Ink to shape and Ink replay. slideeditor.js setInk gives inkHooks(editor) to the ink surface (ui/ink.js).
//   lasso       strokes in the loop are taken out of their ink objects into one of their own; it and the
//               objects whose middles are in the loop are picked (the drawing mode ends, so they can be moved)
//   action pen  a scratch over ink rubs those strokes out, over an object deletes it; a loop picks; a line
//               through text strikes it out
//   ink → shape a stroke read as a shape becomes a real shape (outline in the pen's colour and width, no fill)
import { newId, strokesOnPage, lineFromPoints } from './slideeditor.js';
import { inkReplay, strokeInside, boxInside, eraseStrokes, inkBox } from '../ui/ink.js';

const round = (v) => Math.round(v * 100) / 100;
/** What the tools may take: not the master's, not locked, not hidden. */
const free = (el) => !el.master && !el.locked && !el.invisible;

/** Strokes inside the loop taken out into their own ink object; it and the objects in the loop get picked. */
export function lassoSlide(editor, poly) {
  const els = (editor.slide?.elements ?? []).filter(free);
  const inks = els.filter((el) => el.type === 'ink').map((el) => { const all = strokesOnPage(el); return { el, all, inside: all.filter((s) => strokeInside(s, poly)) }; }).filter((f) => f.inside.length);
  const others = els.filter((el) => el.type !== 'ink' && boxInside(el.x, el.y, el.w, el.h, poly)).map((el) => el.id);
  const picked = [...others];
  const whole = inks.filter((f) => f.inside.length === f.all.length);
  const parts = inks.filter((f) => f.inside.length < f.all.length);
  if (parts.length || whole.length > 1) {
    const id = newId('k');
    editor.change('lasso', () => {
      for (const f of inks) {
        const rest = f.all.filter((s) => !f.inside.includes(s));
        if (rest.length) editor.setStrokes(editor.find(f.el.id), rest);
        else editor.slide.elements = editor.slide.elements.filter((x) => x.id !== f.el.id);
      }
      const made = { id, type: 'ink', rot: 0 };
      editor.setStrokes(made, inks.flatMap((f) => f.inside));
      editor.slide.elements.push(made);
    });
    picked.push(id);
  } else if (whole.length) picked.push(whole[0].el.id);
  if (!picked.length) return [];
  editor.setInk(false);
  editor.select(picked);
  return picked;
}

/** The action pen's gesture on the slide. → what it did: 'ink', 'objects', 'pick', 'strike' or ''. */
export function actionSlide(editor, kind, stroke) {
  const els = (editor.slide?.elements ?? []).filter(free);
  if (kind === 'loop') return lassoSlide(editor, stroke.points).length ? 'pick' : '';
  const box = inkBox([stroke]);
  if (!box) return '';
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const over = (el) => cx >= el.x && cx <= el.x + el.w && cy >= el.y && cy <= el.y + el.h;
  if (kind === 'scratch') {
    // Strokes the scratch runs over go; else the objects under its middle.
    const hit = els.filter((el) => el.type === 'ink').map((el) => { let left = strokesOnPage(el); for (const p of stroke.points) left = eraseStrokes(left, p, 2, 'stroke') ?? left; return { el, left, n: el.ink?.strokes?.length ?? 0 }; }).filter((f) => f.left.length < f.n);
    if (hit.length) {
      editor.change('actionPen', () => {
        for (const f of hit) {
          if (f.left.length) editor.setStrokes(editor.find(f.el.id), f.left);
          else editor.slide.elements = editor.slide.elements.filter((x) => x.id !== f.el.id);
        }
      });
      return 'ink';
    }
    const gone = new Set(els.filter((el) => el.type !== 'ink' && over(el)).map((el) => el.id));
    if (!gone.size) return '';
    editor.change('actionPen', () => { editor.slide.elements = editor.slide.elements.filter((x) => !gone.has(x.id)); });
    return 'objects';
  }
  if (kind === 'line') {
    // A line through text strikes it out (again: back).
    const target = [...els].reverse().find((el) => el.text?.paragraphs?.length && over(el));
    if (!target) return '';
    const runs = target.text.paragraphs.flatMap((p) => p.runs ?? []);
    const on = !runs.every((r) => r.strike);
    editor.change('actionPen', () => { for (const p of editor.find(target.id).text.paragraphs) for (const r of p.runs ?? []) r.strike = on; });
    return 'strike';
  }
  return '';
}

/** A shape the pen drew as a real shape on the slide (in the stroke's colour and width, not filled). → its element. */
export function shapeElement(shape, stroke) {
  const line = { color: stroke.color, width: round(Math.max(0.5, stroke.width)) };
  const [x0, y0, x1, y1] = shape.box;
  if (shape.kind === 'line' || shape.kind === 'arrow') {
    const [a, b] = shape.points;
    return { id: newId(), type: 'line', shape: 'line', rot: 0, ...lineFromPoints([[a.x, a.y], [b.x, b.y]]), line, ...(shape.kind === 'arrow' ? { arrow: { head: 'triangle', tail: 'none' } } : {}) };
  }
  const base = { id: newId(), type: 'shape', rot: 0, x: round(x0), y: round(y0), w: round(Math.max(1, x1 - x0)), h: round(Math.max(1, y1 - y0)), fill: { type: 'none' }, line };
  if (shape.kind === 'ellipse') return { ...base, shape: 'ellipse' };
  if (shape.kind === 'rect') return { ...base, shape: 'rect' };
  // Triangles and other polygons: their own outline in their box.
  const path = `${shape.points.slice(0, -1).map((p, i) => `${i ? 'L' : 'M'}${round(p.x - x0)} ${round(p.y - y0)}`).join(' ')} Z`;
  return { ...base, shape: 'rect', custom: { w: base.w, h: base.h, path }, name: shape.kind === 'triangle' ? 'Triangle' : `Polygon ${shape.sides}` };
}

/** The hooks the ink surface of `editor` gets. */
export function inkHooks(editor) {
  return {
    onLasso: (poly) => lassoSlide(editor, poly),
    onAction: (kind, stroke) => { if (editor.ink) editor.ink.id = null; actionSlide(editor, kind, stroke); },
    onShape: (shape, stroke) => {
      const el = shapeElement(shape, stroke);
      editor.change('inkShape', () => { editor.slide.elements.push(el); });
      if (editor.ink) editor.ink.id = null;
      return true;
    },
  };
}

/** Ink replay: the chosen ink objects (else all on the slide) drawn again in the order they were written. → the replay or null. */
export function replaySlideInk(editor) {
  const chosen = (editor.selected ?? []).filter((el) => el.type === 'ink');
  const list = chosen.length ? chosen : (editor.slide?.elements ?? []).filter((el) => el.type === 'ink' && !el.invisible);
  if (!list.length) return null;
  editor.inkReplaying?.close();
  const host = editor.inkHost();
  const s = editor.scale;
  const a = editor.frame.getBoundingClientRect(); const b = host.getBoundingClientRect();
  const toScreen = (p) => ({ x: a.left - b.left + p.x * s, y: a.top - b.top + p.y * s });
  const replay = inkReplay(host, list.map((el) => ({ strokes: strokesOnPage(el), toScreen, scale: s })), { barHost: editor.inkBarHost() });
  editor.inkReplaying = replay;
  replay.done.then(() => { if (editor.inkReplaying === replay) editor.inkReplaying = null; });
  return replay;
}
