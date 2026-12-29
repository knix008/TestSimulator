// The report laid out on paper pages, drawn on canvases (one per page). The print window shows these pages as
// its preview and prints exactly them; the PDF is the same pages as JPEG pictures. So what is seen is printed.
//
// Units: millimetres for the paper, pixels at `dpi` for drawing. Text wraps by words and, inside a long word
// (Korean has few spaces), by characters. Tables wrap their cells. A picture moves to the next page when it does
// not fit and is shrunk to at most the page's content area.
//
// A text is a string or a list of runs [{ s, b, i, code }] (bold, italic, code): the user's guide and the tutorial
// print with them (fromhtml.js). The blocks are laid out twice: once only to count the pages, then drawn, so each
// page is finished (footer "3 / 40") and handed over one by one — a long document never holds all its canvases.

export const PAPERS = { A4: [210, 297], A3: [297, 420], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
export const MARGINS = { narrow: 10, normal: 15, wide: 25 };

const loadImage = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src; });

/** The paper's size in mm for a setup ({ paper, orientation }). */
export function paperMm({ paper = 'A4', orientation = 'portrait' } = {}) {
  const [w, h] = PAPERS[paper] ?? PAPERS.A4;
  return orientation === 'landscape' ? [h, w] : [w, h];
}

/** A text as runs. */
const runsOf = (value) => (Array.isArray(value) ? value : [{ s: String(value ?? '') }]);
const MONO = '"Cascadia Mono", Consolas, Menlo, "D2Coding", monospace';

/**
 * The pages of a report model (content.js) or a document (fromhtml.js).
 * setup: { paper, orientation, margin ('narrow'|'normal'|'wide'), header (bool), footer (bool), grayscale (bool),
 * scale (0.6…1.6 text size) }.
 * options: `page(canvas, index)` turns a finished page into what the caller keeps (default: the canvas itself; may be
 * async), `offscreen` draws on OffscreenCanvas where there is one, `cancelled()` stops early (result null).
 * Returns { pages, widthMm, heightMm }.
 */
export async function paginate(doc, setup = {}, { dpi = 150, font = 'system-ui, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif', page = (canvas) => canvas, offscreen = false, cancelled = () => false } = {}) {
  const [wMm, hMm] = paperMm(setup);
  const px = dpi / 25.4;
  const W = Math.round(wMm * px); const H = Math.round(hMm * px);
  const M = (MARGINS[setup.margin] ?? MARGINS.normal) * px;
  const raw = Number(setup.scale) || 1; // a factor (1 = 100 %) or a percent
  const scale = Math.max(0.6, Math.min(1.6, raw > 3 ? raw / 100 : raw));
  const pt = (size) => (size * scale * dpi) / 72;
  const headerH = setup.header === false ? 0 : pt(9) * 2.2;
  const footerH = setup.footer === false ? 0 : pt(9) * 2.2;
  const top = M + headerH; const bottom = H - M - footerH; const left = M; const right = W - M; const width = right - left;
  // The tallest a picture gets, of the page: in a help document two steps with their pictures fit on an upright page.
  const tallest = (bottom - top) * (!doc.compactPictures ? 0.92 : H > W ? 0.355 : 0.72);
  const images = new Map();
  await Promise.all([...new Set(doc.blocks.filter((b) => b.t === 'image' && b.src).map((b) => b.src))].map(async (src) => images.set(src, await loadImage(src))));
  if (cancelled()) return null;

  const makeCanvas = (w, h) => {
    if (offscreen && globalThis.OffscreenCanvas) return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  };
  const total = await flow(0);
  const pages = total ? await flow(total) : null;
  return pages && { pages, widthMm: wMm, heightMm: hMm };

  /** Lays the blocks out: with total 0 only counts the pages (everything falls outside a tiny canvas), else draws them. */
  async function flow(total) {
    const done = [];
    let count = 0; let canvas = null; let ctx; let y; let fontNow = '';
    const newPage = () => {
      if (total && canvas) finish();
      count += 1;
      if (total || !canvas) {
        canvas = total ? makeCanvas(W, H) : makeCanvas(8, 8);
        ctx = canvas.getContext('2d', { willReadFrequently: Boolean(total && setup.grayscale) });
        if (total) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); }
        ctx.textBaseline = 'alphabetic';
      }
      y = top; fontNow = '';
    };
    /** Header, footer and grayscale of the page just filled, then to the caller. */
    const finish = () => { decorate(ctx, done.length, total); done.push(Promise.resolve(page(canvas, done.length))); };
    const setFont = (size, weight = 400) => { fontNow = ''; ctx.font = `${weight} ${pt(size)}px ${font}`; };
    const runFont = (run, size, weight) => { const f = `${run.i ? 'italic ' : ''}${run.b ? Math.max(700, weight) : weight} ${pt(run.code ? size * 0.92 : size)}px ${run.code ? MONO + ', ' : ''}${font}`; if (fontNow !== f) { ctx.font = f; fontNow = f; } };
    const measure = (str, run, size, weight) => { runFont(run, size, weight); return ctx.measureText(str).width; };
    const textWidth = (value, size, weight = 400) => runsOf(value).reduce((a, r) => a + measure(r.s, r, size, weight), 0);
    /** Lines of a text that fit `max` pixels: [{ parts: [{ s, run, w }], w }]. Breaks at spaces; a longer word, by characters. */
    const wrap = (value, max, size, weight = 400) => {
      const out = []; let line = []; let w = 0;
      const put = (str, run, sw) => { const last = line[line.length - 1]; if (last?.run === run) last.s += str; else line.push({ s: str, run }); w += sw; };
      const flush = () => {
        while (line.length) { const last = line[line.length - 1]; last.s = last.s.trimEnd(); if (last.s) break; line.pop(); }
        for (const p of line) p.w = measure(p.s, p.run, size, weight);
        out.push({ parts: line, w: line.reduce((a, p) => a + p.w, 0) }); line = []; w = 0;
      };
      let word = [];
      const endWord = () => {
        if (!word.length) return;
        const ww = word.reduce((a, p) => a + p.w, 0);
        if (w + ww > max && line.length) flush();
        if (ww <= max) for (const p of word) put(p.s, p.run, p.w);
        else for (const p of word) for (const ch of p.s) { const cw = measure(ch, p.run, size, weight); if (w + cw > max && line.length) flush(); put(ch, p.run, cw); }
        word = [];
      };
      for (const run of runsOf(value)) {
        for (const tok of run.s.split(/(\n|[^\S\n]+)/)) {
          if (!tok) continue;
          if (tok === '\n') { endWord(); flush(); } else if (/^\s/.test(tok)) { endWord(); if (line.length) put(tok, run, measure(tok, run, size, weight)); } else word.push({ s: tok, run, w: measure(tok, run, size, weight) });
        }
      }
      endWord(); flush();
      return out;
    };
    const drawLine = (line, x, base, size, weight, color) => {
      for (const p of line.parts) {
        runFont(p.run, size, weight);
        if (p.run.code) { ctx.fillStyle = '#eef1f6'; ctx.fillRect(x - pt(0.8), base - pt(size) * 0.88, p.w + pt(1.6), pt(size) * 1.16); }
        ctx.fillStyle = color; ctx.fillText(p.s, x, base); x += p.w;
      }
    };
    const room = (h) => { if (y + h > bottom && y > top + 1) newPage(); };
    const text = (value, size, { weight = 400, color = '#1f2937', gap = 0.5, indent = 0, bullet = '' } = {}) => {
      const lh = pt(size) * 1.45;
      wrap(value, width - indent, size, weight).forEach((ln, i) => {
        room(lh);
        if (bullet && i === 0) { setFont(size, weight); ctx.fillStyle = color; ctx.fillText(bullet, left + indent - pt(size) * 0.4 - ctx.measureText(bullet).width, y + pt(size)); }
        drawLine(ln, left + indent, y + pt(size), size, weight, color);
        y += lh;
      });
      y += pt(size) * gap;
    };

    newPage();
    // Title block on the first page.
    text(doc.title, 20, { weight: 700, color: '#111827', gap: 0.2 });
    if (doc.subtitle) text(doc.subtitle, 9, { color: '#6b7280', gap: 0.8 });
    ctx.strokeStyle = '#2563eb'; ctx.lineWidth = pt(1.2); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); y += pt(10);

    /** Height the start of a block needs on the same page as the heading before it. */
    const startOf = (b) => {
      if (!b) return 0;
      if (b.t === 'image') { const img = images.get(b.src); if (!img?.height) return 0; const h = Math.min((img.height / img.width) * width, tallest); return h + pt(20); }
      if (b.t === 'table') return pt(8.5) * 1.4 * 3 + pt(12);
      if (b.t === 'kpis') return pt(42);
      return pt(10) * 1.45 * 2;
    };
    /**
     * What a heading needs below it on its page: the headings and the paragraph after it and then the picture, together
     * (a step of the tutorial is not torn apart) — or, when that is more than a page, only the start of what follows.
     */
    function headingRoom(at) {
      let i = at; let h = 0;
      while (/^h[123]$/.test(doc.blocks[i]?.t)) { h += pt(doc.blocks[i].t === 'h2' ? 40 : 28); i += 1; }
      const next = doc.blocks[i];
      if (next?.t === 'p' && doc.blocks[i + 1]?.t === 'image') {
        const all = h + wrap(next.text, width, 10).length * pt(10) * 1.45 + pt(6) + startOf(doc.blocks[i + 1]);
        if (all < bottom - top) return all;
      }
      return Math.min(h + startOf(next), bottom - top);
    }
    let settled = 0;
    for (const [i, b] of doc.blocks.entries()) {
      if (/^h[123]$/.test(b.t)) room(headingRoom(i));
      drawBlock(b);
      // Finished pages are handed over before many more are drawn (memory), and the window stays responsive.
      if (done.length - settled >= 3) { await Promise.all(done); settled = done.length; }
      if (cancelled()) return null;
    }
    if (!total) return count;
    finish();
    return cancelled() ? null : Promise.all(done);

    function drawBlock(b) {
      switch (b.t) {
        case 'h1': room(pt(30)); text(b.text, 16, { weight: 700, gap: 0.3 }); break;
        case 'h2': room(pt(40)); y += pt(6); text(b.text, 13.5, { weight: 700, color: '#1e3a8a', gap: 0.15 }); ctx.strokeStyle = '#dbe3f4'; ctx.lineWidth = pt(0.8); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); y += pt(6); break;
        case 'h3': room(pt(28)); y += pt(3); text(b.text, 11, { weight: 700, color: '#111827', gap: 0.2 }); break;
        case 'p': text(b.text, 10, { gap: 0.6 }); break;
        case 'note': text(b.text, 9.5, { color: '#6b7280', gap: 0.6 }); break;
        case 'bullets': for (const it of b.items) { const item = it?.text != null ? it : { text: it }; text(item.text, 9.5, { indent: pt(b.ordered ? 17 : 12) + pt(14) * (item.depth ?? 0), bullet: item.mark ?? '•', gap: 0.1 }); } y += pt(4); break;
        case 'kpis': {
          const cols = width > pt(400) ? 4 : 3; const cw = width / cols; const ch = pt(36);
          b.items.forEach(([label, value], i) => {
            if (i % cols === 0) room(ch + pt(6));
            const x = left + (i % cols) * cw;
            ctx.fillStyle = '#f1f5fb'; ctx.strokeStyle = '#d6def0'; ctx.lineWidth = pt(0.6);
            ctx.beginPath(); ctx.roundRect?.(x + pt(2), y, cw - pt(4), ch, pt(4)) ?? ctx.rect(x + pt(2), y, cw - pt(4), ch); ctx.fill(); ctx.stroke();
            setFont(8); ctx.fillStyle = '#6b7280'; ctx.fillText(fit(ctx, label, cw - pt(12)), x + pt(8), y + pt(12));
            setFont(12, 700); ctx.fillStyle = '#111827'; ctx.fillText(fit(ctx, value, cw - pt(12)), x + pt(8), y + pt(28));
            if (i % cols === cols - 1 || i === b.items.length - 1) y += ch + pt(6);
          });
          y += pt(4);
          break;
        }
        case 'table': {
          const want = b.head.map((h, c) => Math.max(textWidth(h, 8.5, 700), ...b.rows.map((r) => textWidth(r[c], 8.5))) + pt(10));
          const widths = columnWidths(want, width);
          const rowLines = (cells, weight) => cells.map((c, i) => wrap(c, widths[i] - pt(8), 8.5, weight));
          const lh = pt(8.5) * 1.4;
          const drawRow = (cells, head) => {
            const lines = rowLines(cells, head ? 700 : 400);
            const h = Math.max(...lines.map((l) => l.length)) * lh + pt(6);
            if (y + h > bottom) { newPage(); if (!head) drawRow(b.head, true); }
            let x = left;
            if (head) { ctx.fillStyle = '#e8eefb'; ctx.fillRect(left, y, width, h); }
            lines.forEach((ls, i) => {
              const end = (b.align?.[i] ?? 'l') === 'r';
              ls.forEach((ln, k) => drawLine(ln, end ? x + widths[i] - pt(4) - ln.w : x + pt(4), y + pt(3) + pt(8.5) + k * lh, 8.5, head ? 700 : 400, '#111827'));
              x += widths[i];
            });
            ctx.strokeStyle = '#d1d9e6'; ctx.lineWidth = pt(0.5); ctx.beginPath(); ctx.moveTo(left, y + h); ctx.lineTo(right, y + h); ctx.stroke();
            y += h;
          };
          room(lh * 3);
          drawRow(b.head, true);
          for (const r of b.rows) drawRow(r, false);
          y += pt(8);
          break;
        }
        case 'image': {
          const img = images.get(b.src);
          if (!img?.height) break;
          const capH = b.caption ? pt(9) * 1.8 : 0;
          let w = width; let h = (img.height / img.width) * w;
          const maxH = tallest - capH;
          if (h > maxH) { h = maxH; w = (img.width / img.height) * h; }
          room(h + capH + pt(6));
          const x = left + (width - w) / 2;
          ctx.drawImage(img, x, y, w, h);
          ctx.strokeStyle = '#d1d9e6'; ctx.lineWidth = pt(0.5); ctx.strokeRect(x, y, w, h);
          y += h + pt(3);
          if (b.caption) { setFont(8.5); ctx.fillStyle = '#6b7280'; const cw = ctx.measureText(b.caption).width; ctx.fillText(b.caption, left + (width - cw) / 2, y + pt(8.5)); y += capH; }
          y += pt(6);
          break;
        }
        default: break;
      }
    }
  }

  /** Header, footer and grayscale of page `index` of `count`. */
  function decorate(g, index, count) {
    g.font = `400 ${pt(8)}px ${font}`; g.fillStyle = '#6b7280';
    if (headerH) { g.fillText(fit(g, doc.title, width * 0.7), left, M + pt(8)); const app = 'MyProductionFlow'; g.fillText(app, right - g.measureText(app).width, M + pt(8)); g.strokeStyle = '#e5e7eb'; g.lineWidth = pt(0.5); g.beginPath(); g.moveTo(left, M + headerH - pt(4)); g.lineTo(right, M + headerH - pt(4)); g.stroke(); }
    if (footerH) { const label = `${index + 1} / ${count}`; g.fillText(label, (W - g.measureText(label).width) / 2, H - M - pt(2)); }
    if (!setup.grayscale) return;
    const data = g.getImageData(0, 0, W, H); const d = data.data;
    for (let k = 0; k < d.length; k += 4) { const v = Math.round(d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114); d[k] = v; d[k + 1] = v; d[k + 2] = v; }
    g.putImageData(data, 0, 0);
  }
}

/**
 * Column widths for the widths the columns want. With room to spare all grow alike; else every column that wants no
 * more than its fair share gets it, and the others share the rest (longer texts more, but not in proportion).
 */
export function columnWidths(want, width) {
  const n = want.length; const sum = want.reduce((a, v) => a + v, 0);
  if (sum <= width) return want.map((v) => v + (width - sum) / n);
  const out = Array(n).fill(0); let open = want.map((_, i) => i); let rest = width;
  for (;;) {
    const fair = rest / open.length;
    const small = open.filter((i) => want[i] <= fair);
    if (!small.length) break;
    for (const i of small) { out[i] = want[i]; rest -= want[i]; }
    open = open.filter((i) => !small.includes(i));
  }
  const least = (rest / open.length) * 0.6; const spare = rest - least * open.length;
  const weight = open.reduce((a, i) => a + Math.sqrt(want[i]), 0);
  for (const i of open) out[i] = least + (spare * Math.sqrt(want[i])) / weight;
  return out;
}

/** `str` shortened with … to fit `max` pixels. */
function fit(g, str, max) {
  let s = String(str ?? '');
  if (g.measureText(s).width <= max) return s;
  while (s.length > 1 && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
