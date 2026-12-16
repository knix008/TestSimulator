// Where the texts and pictures of a page are, told from the drawing orders PDF.js reads: for the editor
// to pick them up, and for content.js to take them out by their number. Pure.

const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
const spread = (args) => (args.length === 1 && args[0]?.length === 6 ? [...args[0]] : [...args]);

/**
 * The texts and pictures of the page's own stream, in its order, and those inside forms (number −1).
 * Answers { runs: [{ n, str, m, width, size, advance, color, font }], pictures: [{ n, m, id }], shows, drawn } in PDF coordinates.
 */
export function readPage({ fnArray, argsArray }, OPS, fontOf) {
  const runs = [];
  const pictures = [];
  let g = { ctm: [1, 0, 0, 1, 0, 0], tc: 0, tw: 0, th: 1, tl: 0, rise: 0, size: 0, font: null, color: '#000000' };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let line = [0, 0];
  let x = 0;
  let y = 0;
  let depth = 0;
  let marks = 0;
  let shows = 0;
  let drawn = 0;
  const nextLine = () => { line = [line[0], line[1] - g.tl]; [x, y] = line; };
  const picture = (id, m) => { const own = depth === 0 && !marks; pictures.push({ n: own ? drawn : -1, m, id }); if (own) drawn += 1; };
  for (let i = 0; i < fnArray.length; i += 1) {
    const a = argsArray[i] ?? [];
    switch (fnArray[i]) {
      case OPS.save: stack.push(g); g = { ...g }; break;
      case OPS.restore: if (stack.length) g = stack.pop(); break;
      case OPS.transform: g.ctm = times(g.ctm, spread(a)); break;
      case OPS.paintFormXObjectBegin: stack.push(g); g = { ...g }; if (a[0]) g.ctm = times(g.ctm, [...a[0]]); depth += 1; break;
      case OPS.paintFormXObjectEnd: if (stack.length) g = stack.pop(); depth -= 1; break;
      case OPS.beginAnnotation: marks += 1; stack.push(g); g = { ...g }; break;
      case OPS.endAnnotation: marks -= 1; if (stack.length) g = stack.pop(); break;
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; line = [0, 0]; x = 0; y = 0; break;
      case OPS.setCharSpacing: g.tc = a[0]; break;
      case OPS.setWordSpacing: g.tw = a[0]; break;
      case OPS.setHScale: g.th = a[0] / 100; break;
      case OPS.setLeading: g.tl = a[0]; break;
      case OPS.setTextRise: g.rise = a[0]; break;
      case OPS.setFont: g.font = a[0]; g.size = a[1]; break;
      case OPS.setTextMatrix: tm = spread(a); line = [0, 0]; x = 0; y = 0; break;
      case OPS.moveText: line = [line[0] + a[0], line[1] + a[1]]; [x, y] = line; break;
      case OPS.setLeadingMoveText: g.tl = -a[1]; line = [line[0] + a[0], line[1] + a[1]]; [x, y] = line; break;
      case OPS.nextLine: nextLine(); break;
      case OPS.setFillRGBColor: g.color = typeof a[0] === 'string' ? a[0] : `#${[a[0], a[1], a[2]].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`; break;
      case OPS.setFillColorN: case OPS.setFillTransparent: g.color = '#000000'; break;
      case OPS.showText: {
        const font = fontOf(g.font);
        const own = depth === 0 && !marks;
        const scale = font?.fontMatrix?.[0] ?? 0.001;
        let move = 0;
        let str = '';
        const gap = (n) => { move -= (n * g.size) / 1000; if (-n > 200 && str && !str.endsWith(' ')) str += ' '; };
        for (const glyph of a[0] ?? []) {
          if (typeof glyph === 'number') { gap(glyph); continue; }
          if (!glyph) continue;
          move += glyph.width * g.size * scale + g.tc + (glyph.isSpace ? g.tw : 0);
          str += glyph.unicode ?? '';
        }
        const m = times(times(g.ctm, tm), [1, 0, 0, 1, x, y + g.rise]);
        // `advance` in thousandths of the text size, as TJ counts.
        runs.push({ n: own ? shows : -1, str, m, width: move * g.th, size: g.size, advance: g.size ? (move * 1000) / g.size : 0, color: g.color, font: g.font, upright: !font?.vertical });
        x += move * g.th;
        if (own) shows += 1;
        break;
      }
      case OPS.paintImageXObject: case OPS.paintImageMaskXObject: picture(a[0]?.data ?? a[0], g.ctm); break;
      case OPS.paintInlineImageXObject: picture(null, g.ctm); break;
      case OPS.paintImageXObjectRepeat: for (let k = 0; k < a[3].length; k += 2) picture(a[0], times(g.ctm, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]])); break;
      case OPS.paintImageMaskXObjectRepeat: for (let k = 0; k < a[5].length; k += 2) picture(null, times(g.ctm, [a[1], a[2], a[3], a[4], a[5][k], a[5][k + 1]])); break;
      case OPS.paintInlineImageXObjectGroup: case OPS.paintImageMaskXObjectGroup: for (const one of fnArray[i] === OPS.paintInlineImageXObjectGroup ? a[1] : a[0]) picture(null, one.transform ? times(g.ctm, one.transform) : g.ctm); break;
      default:
    }
  }
  return { runs, pictures, shows, drawn };
}

/** A run in the page's own measure (origin top left, y down): { x, y: baseline, w, size, angle }. */
export function placeRun(run, [bx, by, , bh]) {
  const [a, b, c, d, e, f] = run.m;
  const along = Math.hypot(a, b);
  return { x: e - bx, y: by + bh - f, w: run.width * along, size: Math.abs(run.size) * Math.hypot(c, d), angle: (-Math.atan2(b, a) * 180) / Math.PI };
}

/**
 * Texts on one base line become one line: [{ text, x, y, w, size, angle, color, font, cuts, box: [x, y, w, h] }];
 * `blocks`: lines right below each other with the same letters become one text of several lines.
 */
export function textLines(runs, box, { blocks = false } = {}) {
  const lines = [];
  for (const run of runs) {
    if (!run.upright) continue;
    const p = placeRun(run, box);
    if (!(p.size > 0.5)) continue;
    const cut = { n: run.n, advance: run.advance };
    const last = lines.at(-1);
    const turn = (p.angle * Math.PI) / 180;
    if (last && Math.abs(last.angle - p.angle) < 0.5) {
      // How far the new text starts from the end of the line, along it and across it.
      const [dx, dy] = [p.x - last.x, p.y - last.y];
      const along = dx * Math.cos(turn) + dy * Math.sin(turn);
      const across = Math.abs(-dx * Math.sin(turn) + dy * Math.cos(turn));
      const gap = along - last.w;
      const size = Math.max(last.size, p.size);
      if (across < size * 0.25 && gap > -size * 0.6 && gap < size * 0.75) {
        const joint = gap > size * 0.16 && !/\s$/.test(last.text) && !/^\s/.test(run.str) ? ' ' : '';
        last.text += joint + run.str;
        last.w = Math.max(last.w, along + p.w);
        last.cuts.push(cut);
        if (run.str.trim().length > last.most) Object.assign(last, { most: run.str.trim().length, size: p.size, color: run.color, font: run.font });
        continue;
      }
    }
    lines.push({ text: run.str, ...p, color: run.color, font: run.font, cuts: [cut], most: run.str.trim().length });
  }
  const good = lines.filter((l) => l.text.trim()).map(({ most, ...l }) => ({ ...l, count: 1, leading: 1.25 }));
  const out = [];
  for (const l of good) {
    const last = out.at(-1);
    if (blocks && last && !l.angle && !last.angle && last.font === l.font && last.color === l.color && Math.abs(last.size - l.size) < l.size * 0.06) {
      const down = l.y - last.bottom;
      if (down > l.size * 0.8 && down < l.size * 2 && Math.abs(l.x - last.x) < l.size * 1.5 && (last.count < 2 || Math.abs(down / l.size - last.leading) < 0.25)) {
        Object.assign(last, { text: `${last.text.trimEnd()}\n${l.text}`, w: Math.max(last.w, l.w), x: Math.min(last.x, l.x), bottom: l.y, leading: down / l.size, count: last.count + 1 });
        last.cuts.push(...l.cuts);
        continue;
      }
    }
    out.push({ ...l, bottom: l.y });
  }
  return out.map(({ bottom, ...l }) => ({ ...l, box: [l.x, l.y - l.size * 0.95, l.w, bottom - l.y + l.size * 1.25] }));
}

/** Where a picture is: the box round it, in the page's measure. */
export function pictureBox({ m: [a, b, c, d, e, f] }, [bx, by, , bh]) {
  const xs = [e, e + a, e + c, e + a + c];
  const ys = [f, f + b, f + d, f + b + d];
  const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [x1 - bx, by + bh - y2, x2 - x1, y2 - y1];
}
