// Handwriting to text: pen strokes are read by the core (pdf.inkText) and become ordinary text.
//
//   const groups = await readInk(strokes);   strokes: as in ink.js, in any unit (points)
//   → [{ lines: [text], strokes: [the strokes read], box: [x0, y0, x1, y1], size, color }]
//
// Strokes that stand together are read together: two notes side by side are two groups. What does not
// look like writing (a drawing) is in no group, so the caller leaves it as it is.
import * as native from '../platform/native.js';

/** How sure the reading of a group has to be (0 to 1): below this it is taken for a drawing. */
const SURE = 0.45;
const FONT = 'sans-serif';

const boxOf = (points) => points.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const apart = (a, b) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3], 0);

/** The strokes in groups: those nearer to each other than about a character and a half. */
export function inkGroups(strokes) {
  const list = strokes.filter((s) => s.tool !== 'highlighter' && s.points?.length).map((s) => ({ s, box: boxOf(s.points) })).map((x) => ({ ...x, size: Math.max(x.box[2] - x.box[0], x.box[3] - x.box[1]) }));
  const sizes = list.map((x) => x.size).sort((a, b) => a - b);
  // A character is about as high as the longest strokes near it (but for a line drawn across the page).
  const most = 2 * (sizes[Math.floor(sizes.length * 0.8)] ?? 0);
  let groups = [];
  for (const one of list) {
    const near = groups.filter((g) => g.boxes.some((b) => apart(b, one.box) <= 1.5 * Math.min(most, Math.max(g.size, one.size))));
    const all = { strokes: [...near.flatMap((g) => g.strokes), one.s], boxes: [...near.flatMap((g) => g.boxes), one.box], size: Math.max(one.size, ...near.map((g) => g.size)) };
    groups = [...groups.filter((g) => !near.includes(g)), all];
  }
  return groups.map((g) => ({ strokes: g.strokes, box: g.boxes.reduce(join) })).sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/** How wide a text is at 1 unit of font size. */
function widthOf(text) {
  const g = document.createElement('canvas').getContext('2d');
  g.font = `100px ${FONT}`;
  return g.measureText(text).width / 100;
}

/** The font size that suits a group: as high as the writing and not wider than it. */
function fit(lines, boxes, box) {
  const heights = boxes.map((b) => b[3] - b[1]).sort((a, b) => a - b);
  const high = heights[Math.floor(heights.length / 2)] * 0.85;
  const wide = (box[2] - box[0]) * 1.05 / Math.max(0.1, ...lines.map(widthOf));
  return Math.round(Math.min(96, Math.max(8, Math.min(high, wide))));
}

/** Reads strokes (see the top of this file). */
export async function readInk(strokes, { lang = 'auto' } = {}) {
  const out = [];
  for (const group of inkGroups(strokes)) {
    const { lines } = await native.core('pdf.inkText', { strokes: group.strokes.map((s) => s.points.map((p) => [p.x, p.y])), lang });
    const letters = lines.reduce((n, l) => n + l.text.length, 0);
    if (!letters || lines.reduce((n, l) => n + l.sure * l.text.length, 0) / letters < SURE) continue;
    const boxes = lines.map((l) => l.strokes.map((i) => boxOf(group.strokes[i].points)).reduce(join));
    const colors = group.strokes.map((s) => s.color);
    const color = [...new Set(colors)].sort((a, b) => colors.filter((c) => c === b).length - colors.filter((c) => c === a).length)[0];
    const texts = lines.map((l) => l.text);
    out.push({ lines: texts, strokes: group.strokes, box: group.box, size: fit(texts, boxes, group.box), color });
  }
  return out;
}

/** How much room the text of a group takes: [width, height]. */
export const textRoom = (group) => [Math.max(...group.lines.map(widthOf)) * group.size, group.lines.length * group.size * 1.2];
