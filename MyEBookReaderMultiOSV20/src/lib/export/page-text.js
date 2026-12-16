// A fixed page's text (PDF, DjVu) put back together as paragraphs, from where
// each run of it sits on the page. A PDF records positions, not paragraphs.

const CJK = /[぀-ヿ㐀-鿿豈-﫿]/;

const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Text runs → lines: { text, x, right, y (baseline, from the top), size }. */
export function pageLines(content, viewport) {
  const [a, b, c, d, e, f] = viewport.transform;
  const lines = [];
  let line = null;
  let broke = false;
  for (const item of content.items || []) {
    if (typeof item.str !== 'string') continue;
    const [, , tc, td, tx, ty] = item.transform;
    const x = a * tx + c * ty + e;
    const y = b * tx + d * ty + f;
    const size = item.height || Math.hypot(tc, td) || 10;
    const w = item.width || 0;
    const blank = !item.str.trim();
    const same = line && !broke && Math.abs(y - line.y) < Math.max(size, line.size) * 0.5 && x >= line.right - size * 2;
    if (!same) {
      if (blank) {
        if (item.hasEOL) broke = true;
        continue;
      }
      line = { text: '', x, right: x, y, size, weights: new Map() };
      lines.push(line);
      broke = false;
    } else if (!blank && x - line.right > size * 0.18 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) {
      line.text += ' ';
    }
    line.text += item.str;
    if (!blank) {
      line.right = Math.max(line.right, x + w);
      line.weights.set(size, (line.weights.get(size) || 0) + item.str.length);
    }
    if (item.hasEOL) broke = true;
  }
  for (const l of lines) {
    // The size most of the line is set in: a footnote mark does not count.
    l.size = [...l.weights].sort((p, q) => q[1] - p[1])[0]?.[0] || l.size;
    l.text = l.text.replace(/\s+/g, ' ').trim();
    delete l.weights;
  }
  return lines.filter((l) => l.text);
}

const HANGUL = /[\uac00-\ud7a3]/;
const bare = (word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

// Korean may be broken inside a word, and the text runs do not say whether a
// line ended with a space. `words` (those inside the page's lines) tells: two
// halves that make up a word used elsewhere on the page are one word.
function join(before, after, words) {
  if (/[A-Za-zÀ-ɏ]-$/.test(before) && /^[a-zß-ɏ]/.test(after)) return before.slice(0, -1) + after;
  if (CJK.test(before.slice(-1)) && CJK.test(after[0])) return before + after;
  if (HANGUL.test(before.slice(-1)) && HANGUL.test(after[0])
    && words.has(bare(before.split(' ').pop() + after.split(' ')[0]))) return before + after;
  return `${before} ${after}`;
}

/**
 * The page as paragraphs: [{ text, heading, top, bottom }], in the order the
 * file gives them. A bare page number at the top or bottom edge is dropped.
 */
export function pageParagraphs(content, viewport) {
  const H = viewport.height || 1;
  const lines = pageLines(content, viewport)
    .filter((l) => !(/^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l.text) && (l.y < H * 0.09 || l.y > H * 0.91)));
  if (!lines.length) return [];

  const sizes = [];
  for (const l of lines) for (let i = 0; i < l.text.length; i += 8) sizes.push(l.size);
  const body = median(sizes);
  const pitches = [];
  for (let i = 1; i < lines.length; i += 1) {
    const gap = lines[i].y - lines[i - 1].y;
    if (gap > 0 && gap < body * 3) pitches.push(gap);
  }
  const pitch = median(pitches) || body * 1.4;
  const widest = Math.max(...lines.map((l) => l.right - l.x));

  // Not a line's first and last word: those may be halves themselves.
  const words = new Set(lines.flatMap((l) => l.text.split(' ').slice(1, -1).map(bare)));
  const out = [];
  let para = null;
  let prev = null;
  for (const l of lines) {
    const heading = l.size > body * 1.22;
    let fresh = !para;
    if (prev) {
      const gap = l.y - prev.y;
      const short = prev.right - prev.x < widest * 0.72;
      if (heading !== para.heading || Math.abs(l.size - prev.size) > prev.size * 0.2) fresh = true;
      else if (gap > Math.max(pitch * 1.45, l.size * 1.2)) fresh = true;
      else if (gap <= 0) fresh = short;                                  // the next column
      else if (short && !heading) fresh = true;
      else if (!heading && l.x - prev.x > l.size * 0.8 && l.x - para.left > l.size * 0.8) fresh = true;   // first-line indent
      else if (/^[•◦▪●■\-–*]\s/.test(l.text)) fresh = true;
    }
    if (fresh) {
      para = { text: l.text, heading, left: l.x, top: l.y - l.size, bottom: l.y };
      out.push(para);
    } else {
      para.text = join(para.text, l.text, words);
      para.left = Math.min(para.left, l.x);
      para.bottom = Math.max(para.bottom, l.y);
    }
    prev = l;
  }
  return out.map(({ text, heading, top, bottom }) => ({ text, heading: heading && text.length < 160, top, bottom }));
}
