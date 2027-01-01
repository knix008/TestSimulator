// Cover pages: eight designs of our own. A cover is a picture as large as the paper behind the text (drawn
// here, so it follows the paper's size) and real text over it: the title, the subtitle, the author and the
// date, each a field to fill in. coverPicture draws a design; coverHtml gives the text over it.

const PT = 72 / 25.4;
const FIELDS = ['title', 'subtitle', 'author', 'date'];
export const COVER_TAG = 'cover-';

/** dark: the text is white; top: where the title begins (a part of the paper's height); align; low: how far the author is under the subtitle (parts of the height). */
const DESIGNS = [
  { id: 'band', category: 'simple', top: 0.34, align: 'left', title: '#ffffff', text: '#33415c', low: 0.3, inBand: true, draw(g, w, h) {
    fill(g, '#f5f7fb', 0, 0, w, h);
    fill(g, '#1f3f77', 0, h * 0.29, w, h * 0.24);
    fill(g, '#f2a541', 0, h * 0.53, w, h * 0.012);
  } },
  { id: 'side', category: 'simple', top: 0.2, align: 'left', title: '#17324d', text: '#44566b', low: 0.42, draw(g, w, h) {
    fill(g, '#ffffff', 0, 0, w, h);
    const s = g.createLinearGradient(0, 0, 0, h);
    s.addColorStop(0, '#0f8b8d');
    s.addColorStop(1, '#17324d');
    fill(g, s, 0, 0, w * 0.075, h);
    fill(g, '#0f8b8d', w * 0.12, h * 0.17, w * 0.16, h * 0.006);
  } },
  { id: 'frame', category: 'formal', top: 0.3, align: 'center', title: '#2b2b2b', text: '#5a5147', low: 0.3, draw(g, w, h) {
    fill(g, '#fdfbf6', 0, 0, w, h);
    g.strokeStyle = '#9a7b4f';
    for (const [m, l] of [[0.045, 0.004], [0.057, 0.0012]]) { g.lineWidth = w * l; g.strokeRect(w * m, w * m, w * (1 - 2 * m), h - w * 2 * m); }
    fill(g, '#9a7b4f', w * 0.4, h * 0.27, w * 0.2, h * 0.0016);
    fill(g, '#9a7b4f', w * 0.4, h * 0.53, w * 0.2, h * 0.0016);
  } },
  { id: 'night', category: 'bold', top: 0.36, align: 'left', title: '#ffffff', text: '#dbe4ff', low: 0.28, draw(g, w, h) {
    const s = g.createLinearGradient(0, 0, w, h);
    s.addColorStop(0, '#141a3c');
    s.addColorStop(1, '#4b2a7b');
    fill(g, s, 0, 0, w, h);
    for (let i = 0; i < 9; i += 1) { g.beginPath(); g.strokeStyle = `rgba(255,255,255,${0.05 + i * 0.02})`; g.lineWidth = w * 0.0022; g.arc(w * 0.95, h * 0.08, w * (0.14 + i * 0.085), 0, 7); g.stroke(); }
  } },
  { id: 'waves', category: 'bold', top: 0.16, align: 'center', title: '#0b3c5d', text: '#34546b', low: 0.2, draw(g, w, h) {
    fill(g, '#f4fbff', 0, 0, w, h);
    ['#bfe3f2', '#7cc3df', '#328cc1', '#0b3c5d'].forEach((c, i) => {
      const y = h * (0.62 + i * 0.085);
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(w * 0.3, y - h * (0.09 - i * 0.015), w * 0.55, y + h * 0.07, w, y - h * 0.035);
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.closePath();
      g.fill();
    });
  } },
  { id: 'blocks', category: 'bold', top: 0.42, align: 'left', title: '#222831', text: '#4a525e', low: 0.2, draw(g, w, h) {
    fill(g, '#ffffff', 0, 0, w, h);
    const s = w / 6;
    const colors = ['#e84545', '#f2b134', '#2b9eb3', '#53354a', '#e8e8e8'];
    const plan = [0, 4, 1, 2, 4, 3, 2, 3, 4, 0, 1, 4];
    plan.forEach((c, i) => {
      const x = (i % 6) * s;
      const y = Math.floor(i / 6) * s;
      fill(g, colors[c], x, y, s, s);
      if (i % 3 === 0) { g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + s, y + s); g.lineTo(x, y + s); g.closePath(); g.fill(); }
    });
    fill(g, '#222831', 0, h * 0.985, w, h * 0.015);
  } },
  { id: 'hanji', category: 'korean', top: 0.26, align: 'center', title: '#1d2b24', text: '#4d5a50', low: 0.34, draw(g, w, h) {
    fill(g, '#f6f0e1', 0, 0, w, h);
    // Fibres of the paper (the same each time).
    let seed = 7;
    const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.lineWidth = w * 0.0008;
    for (let i = 0; i < 260; i += 1) { const x = next() * w; const y = next() * h; g.strokeStyle = `rgba(140,118,80,${0.08 + next() * 0.14})`; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (next() - 0.5) * w * 0.05, y + (next() - 0.5) * w * 0.05, x + (next() - 0.5) * w * 0.07, y + (next() - 0.5) * w * 0.03); g.stroke(); }
    // Mountains in ink.
    [['rgba(47,93,80,0.22)', 0.8, 0.1], ['rgba(47,93,80,0.45)', 0.86, 0.08], ['rgba(29,58,48,0.8)', 0.93, 0.05]].forEach(([c, base, high], k) => {
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i <= 40; i += 1) g.lineTo((w * i) / 40, h * (base - high * (0.5 + 0.5 * Math.sin(i * 0.33 + k * 2.1)) * (0.7 + 0.3 * Math.sin(i * 0.9 + k))));
      g.lineTo(w, h);
      g.closePath();
      g.fill();
    });
    g.strokeStyle = '#b4453a';
    g.lineWidth = w * 0.004;
    g.strokeRect(w * 0.82, h * 0.06, w * 0.08, w * 0.08);
  } },
  { id: 'report', category: 'formal', top: 0.24, align: 'right', title: '#263238', text: '#546e7a', low: 0.4, draw(g, w, h) {
    fill(g, '#ffffff', 0, 0, w, h);
    fill(g, '#263238', 0, 0, w, h * 0.045);
    fill(g, '#ff7043', 0, h * 0.045, w * 0.35, h * 0.008);
    fill(g, '#263238', 0, h * 0.94, w, h * 0.06);
    g.fillStyle = '#eceff1';
    g.beginPath();
    g.moveTo(0, h * 0.94);
    g.lineTo(0, h * 0.62);
    g.lineTo(w * 0.55, h * 0.94);
    g.closePath();
    g.fill();
  } },
];
export const COVER_IDS = DESIGNS.map((d) => d.id);
const designOf = (id) => DESIGNS.find((d) => d.id === id) ?? DESIGNS[0];
export const coverCategory = (id) => designOf(id).category;

function fill(g, color, x, y, w, h) { g.fillStyle = color; g.fillRect(x, y, w, h); }

/** The design as a JPEG data URL; width, height: the paper (mm). texts: draws them too (the gallery's small pictures). */
export function coverPicture(id, width, height, { pixels = 1240, texts = null } = {}) {
  const d = designOf(id);
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = Math.round((pixels * height) / width);
  const g = canvas.getContext('2d');
  d.draw(g, canvas.width, canvas.height);
  if (texts) {
    const [w, h] = [canvas.width, canvas.height];
    g.textBaseline = 'top';
    g.textAlign = d.align;
    const x = d.align === 'left' ? w * 0.13 : d.align === 'right' ? w * 0.88 : w / 2;
    const line = (text, y, size, color, weight = 400) => { g.fillStyle = color; g.font = `${weight} ${size}px "Malgun Gothic", "Segoe UI", sans-serif`; g.fillText(text, x, y, w * 0.76); };
    line(texts.title, h * d.top, h * 0.05, d.title, 700);
    line(texts.subtitle, h * (d.top + 0.08), h * 0.026, d.inBand ? d.title : d.text);
    line(texts.author, h * (d.top + 0.12 + d.low), h * 0.024, d.text);
    line(texts.date, h * (d.top + 0.16 + d.low), h * 0.02, d.text);
  }
  return canvas.toDataURL('image/jpeg', 0.92);
}

/** The look of the cover's four lines: [{ part, before (pt above), size (pt), color, bold }], align. page: the page setup (mm). */
export function coverLines(id, page) {
  const d = designOf(id);
  const high = page.height * PT;
  const top = Math.max(0, high * d.top - page.marginTop * PT);
  const k = Math.min(1, page.width / 210);
  // Vertical writing: the lines begin under the picture's top part and follow one another from right to left.
  if (page.vertical) {
    const wide = (page.width - page.marginLeft - page.marginRight) * PT;
    const start = Math.max(0, high * (d.inBand ? 0.57 : d.top) - page.marginTop * PT);
    return {
      align: 'left',
      lines: [
        { part: 'title', before: wide * 0.14, start, size: 34 * k, color: d.inBand ? d.text : d.title, bold: true },
        { part: 'subtitle', before: 8 * k, start, size: 17 * k, color: d.text },
        { part: 'author', before: wide * 0.2, start, size: 15 * k, color: d.text },
        { part: 'date', before: 6 * k, start, size: 13 * k, color: d.text },
      ],
    };
  }
  return {
    align: d.align,
    lines: [
      { part: 'title', before: top, size: 34 * k, color: d.title, bold: true },
      { part: 'subtitle', before: 8 * k, size: 17 * k, color: d.inBand ? d.title : d.text },
      { part: 'author', before: high * d.low * 0.8, size: 15 * k, color: d.text },
      { part: 'date', before: 6 * k, size: 13 * k, color: d.text },
    ],
  };
}
export { FIELDS as COVER_FIELDS };
