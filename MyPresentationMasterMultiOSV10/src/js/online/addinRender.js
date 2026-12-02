// Package online — drawing of the add-in elements as self-contained SVG (editor, thumbnails, show,
// print, image / PDF export, and the PowerPoint picture fallback): live poll (bar / column / pie /
// doughnut results, rating, word cloud, open text, voting QR code), QR code, timer, progress bar.
// DOM-free (strings only), so the show windows and tests can use it.
import { resolveColor, resolveFont } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { encodeQr } from '../show/qr.js';
import { STRINGS } from '../core/strings.js';
import { tallyPoll, formatClock, progressInfo } from './onlineModel.js';

let voteUrl = '';
/** The audience (voting) address shown as the poll's QR code; '' = not known yet. */
export function setVoteUrl(u) { voteUrl = u || ''; }
export function getVoteUrl() {
  if (voteUrl) return { url: voteUrl, real: true };
  const loc = globalThis.location;
  if (loc && /^https?:/.test(loc.protocol) && !globalThis.__TAURI__ && !/tauri\.localhost/.test(loc.host)) return { url: new URL('vote.html?bc=1', loc.href).href, real: true };
  return { url: 'http://192.168.0.2:8730/vote', real: false };
}

const langOf = (ctx) => (ctx?.lang || globalThis.document?.documentElement?.lang || 'en') === 'ko' ? 'ko' : 'en';
const tl = (key, lang, vars) => { let s = STRINGS[key]?.[lang === 'ko' ? 0 : 1] ?? key; if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m)); return s; };
const esc = (s) => escapeHtml(String(s ?? ''));
const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Rough text width (no layout engine in the export / tests): Hangul / CJK 1 em, Latin ~0.55 em. */
export function textWidth(s, size) {
  let w = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || c >= 0x1f300) ? 1
      : ch === ' ' ? 0.3 : /[A-Z0-9%]/.test(ch) ? 0.64 : /[il.,'!|:;]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : 0.53;
  }
  return w * size;
}
/** Lines of `text` that fit `maxW` at `size`, at most `max` (the last one ends with … when cut). */
export function wrapText(text, size, maxW, max = 2) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  const push = (s) => { lines.push(s); };
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (textWidth(cand, size) <= maxW) { cur = cand; continue; }
    if (cur) push(cur);
    cur = '';
    if (textWidth(w, size) <= maxW) { cur = w; continue; }
    let part = '';
    for (const ch of w) { if (textWidth(part + ch, size) > maxW && part) { push(part); part = ''; } part += ch; }
    cur = part;
  }
  if (cur) push(cur);
  if (lines.length > max) {
    const keep = lines.slice(0, max);
    let last = keep[max - 1];
    while (last && textWidth(`${last}…`, size) > maxW) last = last.slice(0, -1);
    keep[max - 1] = `${last}…`;
    return keep;
  }
  return lines;
}
const fit1 = (text, size, maxW) => wrapText(text, size, maxW, 1)[0] || '';
const txt = (x, y, s, size, { fill, weight = 400, anchor = 'start', font, opacity } = {}) =>
  `<text x="${r1(x)}" y="${r1(y)}" font-size="${r1(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${font ? ` font-family="${esc(font)}"` : ''}${opacity != null ? ` opacity="${opacity}"` : ''} dominant-baseline="central">${esc(s)}</text>`;

function palette(theme) {
  const c = theme?.colors || {};
  return ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((k) => c[k] || '#4472c4');
}
function svgOpen(w, h, font, extra = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="addin-svg" width="${r1(w)}" height="${r1(h)}" viewBox="0 0 ${r1(w)} ${r1(h)}" style="position:absolute;left:0;top:0;overflow:visible"${font ? ` font-family="${esc(font)}"` : ''}${extra}>`;
}

/** QR modules as SVG markup in a box (x, y, size). */
export function qrMarkup(text, x, y, size, { ecl = 'M', dark = '#000000', light = '#ffffff', style = 'square', quiet = true } = {}) {
  let q;
  try { q = encodeQr(String(text || ' '), { ecl }); } catch { q = encodeQr(String(text || ' ').slice(0, 1200), { ecl: 'L' }); }
  const pad = quiet ? 4 : 0;
  const n = q.size + pad * 2;
  const k = size / n;
  let d = '';
  let dots = '';
  for (let yy = 0; yy < q.size; yy++) for (let xx = 0; xx < q.size; xx++) {
    if (!q.modules[yy][xx]) continue;
    const px = x + (xx + pad) * k, py = y + (yy + pad) * k;
    if (style === 'dots') dots += `<circle cx="${r1(px + k / 2)}" cy="${r1(py + k / 2)}" r="${r1(k * 0.44)}"/>`;
    else if (style === 'rounded') dots += `<rect x="${r1(px + k * 0.04)}" y="${r1(py + k * 0.04)}" width="${r1(k * 0.92)}" height="${r1(k * 0.92)}" rx="${r1(k * 0.32)}"/>`;
    else d += `M${r1(px)} ${r1(py)}h${r1(k + 0.02)}v${r1(k + 0.02)}h${r1(-k - 0.02)}z`;
  }
  return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(size)}" height="${r1(size)}" fill="${esc(light)}"/>`
    + (d ? `<path d="${d}" fill="${esc(dark)}" shape-rendering="crispEdges"/>` : `<g fill="${esc(dark)}">${dots}</g>`);
}

// ── poll ──
function pollSvg(e, theme, lang, opts = {}) {
  const p = e.poll;
  const W = Math.max(40, e.w), H = Math.max(40, e.h);
  const pal = palette(theme);
  const text = resolveColor('theme:text', theme) || '#222222';
  const title = resolveColor('theme:title', theme) || text;
  const bg = resolveColor('theme:bg', theme) || '#ffffff';
  const font = resolveFont('theme:body', theme) || 'sans-serif';
  const pad = clamp(Math.min(W, H) * 0.045, 6, 28);
  const tally = tallyPoll(p);
  const hidden = p.resultsMode === 'reveal' && !p.revealed;
  let s = svgOpen(W, H, font, ` data-poll="${esc(e.id)}"`);
  s += `<rect x="0.5" y="0.5" width="${r1(W - 1)}" height="${r1(H - 1)}" rx="${r1(Math.min(14, H * 0.04))}" fill="${esc(bg)}" fill-opacity="0.92" stroke="${esc(pal[0])}" stroke-opacity="0.35" stroke-width="1.5"/>`;
  // QR column
  const vote = opts.voteUrl ? { url: opts.voteUrl, real: true } : getVoteUrl();
  let qrW = 0;
  if (p.showQr) {
    const capH = clamp(H * 0.16, 22, 60);
    qrW = Math.min(H - pad * 2 - capH, W * 0.3);
    if (qrW < 40) qrW = 0;
    else {
      const qx = W - pad - qrW, qy = pad;
      s += `<g class="poll-qr" data-real="${vote.real ? 1 : 0}"${vote.real ? '' : ' opacity="0.35"'}>${qrMarkup(vote.url, qx, qy, qrW, { ecl: 'M' })}</g>`;
      const fsC = clamp(capH * 0.3, 8, 18);
      s += txt(qx + qrW / 2, qy + qrW + capH * 0.25, fit1(tl('onl.poll.scan', lang), fsC, qrW + pad), fsC, { fill: text, weight: 600, anchor: 'middle' });
      const shortUrl = vote.real ? vote.url.replace(/^https?:\/\//, '') : tl('onl.poll.addrLater', lang);
      s += txt(qx + qrW / 2, qy + qrW + capH * 0.55, fit1(shortUrl, fsC * 0.78, qrW + pad), fsC * 0.78, { fill: text, anchor: 'middle', opacity: 0.75 });
      if (p.showCount) s += txt(qx + qrW / 2, qy + qrW + capH * 0.85, tl('onl.poll.votes', lang, { n: tally.voters }), fsC * 0.9, { fill: pal[0], weight: 700, anchor: 'middle' });
    }
  }
  const areaW = W - pad * 2 - (qrW ? qrW + pad : 0);
  // question
  const fsQ = clamp(H * 0.072, 11, 40);
  const qLines = wrapText(p.question || tl(`onl.poll.kind.${p.kind}`, lang), fsQ, areaW, 2);
  qLines.forEach((ln, i) => { s += txt(pad, pad + fsQ * 0.62 + i * fsQ * 1.2, ln, fsQ, { fill: title, weight: 700 }); });
  const y0 = pad + qLines.length * fsQ * 1.2 + pad * 0.6;
  const countH = p.showCount && !qrW ? clamp(H * 0.06, 12, 24) : 0;
  const area = { x: pad, y: y0, w: areaW, h: Math.max(10, H - y0 - pad - countH) };
  if (countH) s += txt(W - pad, H - pad - countH / 2, tl('onl.poll.votes', lang, { n: tally.voters }), countH * 0.8, { fill: pal[0], weight: 700, anchor: 'end' });
  if (p.kind === 'choice' || p.kind === 'quiz') s += choicesSvg(p, tally, area, { pal, text, hidden, lang });
  else if (p.kind === 'rating') s += ratingSvg(p, tally, area, { pal, text, hidden, lang });
  else if (p.kind === 'wordcloud') s += hidden ? waitSvg(area, tl('onl.poll.hiddenResults', lang), text) : cloudSvg(tally, area, { pal, text, lang });
  else s += hidden ? waitSvg(area, tl('onl.poll.hiddenResults', lang), text) : textsSvg(tally, area, { pal, text, lang, bg });
  if (!p.open) s += txt(pad, H - pad / 2 - 2, tl('onl.poll.closedMark', lang), clamp(H * 0.035, 8, 14), { fill: '#ef4444', weight: 700 });
  return `${s}</svg>`;
}
function waitSvg(a, label, color) {
  return txt(a.x + a.w / 2, a.y + a.h / 2, label, clamp(a.h * 0.12, 10, 24), { fill: color, anchor: 'middle', opacity: 0.6 });
}
const LETTERS = 'ABCDEFGHIJKL';
function choicesSvg(p, tl1, a, { pal, text, hidden, lang }) {
  const n = p.choices.length;
  const quizShow = p.kind === 'quiz' && p.revealed;
  const colorOf = (i) => (quizShow ? (p.correct.includes(i) ? '#16a34a' : '#94a3b8') : pal[i % pal.length]);
  const label = (i) => `${quizShow && p.correct.includes(i) ? '✓ ' : ''}${p.choices[i] || `${tl('onl.poll.choice', lang)} ${LETTERS[i]}`}`;
  let s = '';
  if (hidden) {
    const rh = a.h / n, fs = clamp(rh * 0.42, 8, 26);
    for (let i = 0; i < n; i++) {
      const y = a.y + i * rh;
      s += `<rect x="${r1(a.x)}" y="${r1(y + rh * 0.12)}" width="${r1(a.w)}" height="${r1(rh * 0.76)}" rx="${r1(rh * 0.2)}" fill="${pal[i % pal.length]}" fill-opacity="0.13"/>`;
      s += `<circle cx="${r1(a.x + rh * 0.45)}" cy="${r1(y + rh / 2)}" r="${r1(rh * 0.26)}" fill="${pal[i % pal.length]}"/>` + txt(a.x + rh * 0.45, y + rh / 2, LETTERS[i], fs * 0.8, { fill: '#ffffff', weight: 700, anchor: 'middle' });
      s += txt(a.x + rh * 0.9, y + rh / 2, fit1(label(i), fs, a.w - rh), fs, { fill: text });
    }
    return s + txt(a.x + a.w, a.y + a.h + 2, tl('onl.poll.hiddenResults', lang), clamp(a.h * 0.05, 8, 14), { fill: text, anchor: 'end', opacity: 0.55 });
  }
  const max = Math.max(1, ...tl1.counts);
  if (p.chart === 'pie' || p.chart === 'doughnut') {
    const R = Math.min(a.h, a.w * 0.45) / 2 - 2, cx = a.x + R + 2, cy = a.y + a.h / 2;
    const tot = tl1.counts.reduce((x, y) => x + y, 0);
    if (!tot) s += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="none" stroke="${text}" stroke-opacity="0.25" stroke-width="${r1(Math.max(1, R * (p.chart === 'doughnut' ? 0.42 : 0.04)))}"/>`;
    let ang = -Math.PI / 2;
    tl1.counts.forEach((c, i) => {
      if (!c) return;
      const sweep = (c / tot) * Math.PI * 2;
      const a2 = ang + sweep;
      if (sweep >= Math.PI * 2 - 1e-6) s += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="${colorOf(i)}" data-c="${i}"/>`;
      else s += `<path data-c="${i}" d="M${r1(cx)} ${r1(cy)}L${r1(cx + R * Math.cos(ang))} ${r1(cy + R * Math.sin(ang))}A${r1(R)} ${r1(R)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${r1(cx + R * Math.cos(a2))} ${r1(cy + R * Math.sin(a2))}Z" fill="${colorOf(i)}"/>`;
      ang = a2;
    });
    if (p.chart === 'doughnut') s += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R * 0.55)}" fill="${resolveBg()}" fill-opacity="1"/>` + txt(cx, cy, String(tl1.voters), R * 0.4, { fill: text, weight: 700, anchor: 'middle' });
    const lx = cx + R + 14, rh = Math.min(a.h / n, 40), fs = clamp(rh * 0.45, 8, 20);
    const ly0 = cy - (rh * n) / 2;
    for (let i = 0; i < n; i++) {
      const y = ly0 + i * rh + rh / 2;
      s += `<rect x="${r1(lx)}" y="${r1(y - fs * 0.4)}" width="${r1(fs * 0.8)}" height="${r1(fs * 0.8)}" rx="2" fill="${colorOf(i)}"/>`;
      s += txt(lx + fs * 1.2, y, fit1(`${label(i)} — ${tl1.counts[i]} (${tl1.percents[i]}%)`, fs, a.x + a.w - lx - fs * 1.2), fs, { fill: text });
    }
    return s;
  }
  if (p.chart === 'column') {
    const cw = a.w / n, fs = clamp(Math.min(cw * 0.16, a.h * 0.07), 8, 20), labH = fs * 2.6, valH = fs * 1.4;
    const bh = a.h - labH - valH;
    for (let i = 0; i < n; i++) {
      const x = a.x + i * cw, hh = (tl1.counts[i] / max) * bh;
      s += `<rect x="${r1(x + cw * 0.18)}" y="${r1(a.y + valH)}" width="${r1(cw * 0.64)}" height="${r1(bh)}" rx="3" fill="${text}" fill-opacity="0.07"/>`;
      s += `<rect data-c="${i}" x="${r1(x + cw * 0.18)}" y="${r1(a.y + valH + bh - hh)}" width="${r1(cw * 0.64)}" height="${r1(hh)}" rx="3" fill="${colorOf(i)}"/>`;
      s += txt(x + cw / 2, a.y + valH + bh - hh - fs * 0.7, `${tl1.counts[i]} (${tl1.percents[i]}%)`, fs, { fill: text, weight: 600, anchor: 'middle' });
      wrapText(label(i), fs, cw * 0.95, 2).forEach((ln, k) => { s += txt(x + cw / 2, a.y + valH + bh + fs * (0.8 + k * 1.15), ln, fs, { fill: text, anchor: 'middle' }); });
    }
    return s;
  }
  // horizontal bars (default)
  const rh = a.h / n, fs = clamp(rh * 0.4, 8, 26), labW = a.w * 0.36, valW = textWidth('000 (100%)', fs) + 6;
  const bw = Math.max(10, a.w - labW - valW - 8);
  for (let i = 0; i < n; i++) {
    const y = a.y + i * rh, ww = (tl1.counts[i] / max) * bw;
    s += txt(a.x, y + rh / 2, fit1(label(i), fs, labW - 6), fs, { fill: quizShow && p.correct.includes(i) ? '#16a34a' : text, weight: quizShow && p.correct.includes(i) ? 700 : 400 });
    s += `<rect x="${r1(a.x + labW)}" y="${r1(y + rh * 0.2)}" width="${r1(bw)}" height="${r1(rh * 0.6)}" rx="${r1(Math.min(6, rh * 0.15))}" fill="${text}" fill-opacity="0.07"/>`;
    if (ww > 0.5) s += `<rect data-c="${i}" x="${r1(a.x + labW)}" y="${r1(y + rh * 0.2)}" width="${r1(ww)}" height="${r1(rh * 0.6)}" rx="${r1(Math.min(6, rh * 0.15))}" fill="${colorOf(i)}"/>`;
    s += txt(a.x + labW + bw + 8, y + rh / 2, `${tl1.counts[i]} (${tl1.percents[i]}%)`, fs * 0.9, { fill: text, weight: 600 });
  }
  return s;
}
let _bg = '#ffffff';
const resolveBg = () => _bg;
function ratingSvg(p, tl1, a, { pal, text, hidden, lang }) {
  if (hidden) return waitSvg(a, tl('onl.poll.hiddenResults', lang), text);
  const n = p.scale;
  const avgW = Math.min(a.w * 0.28, a.h * 1.1);
  const cw = (a.w - avgW) / n, fs = clamp(Math.min(cw * 0.3, a.h * 0.08), 8, 20);
  const bh = a.h - fs * 3.2;
  const max = Math.max(1, ...tl1.counts);
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = a.x + i * cw, hh = (tl1.counts[i] / max) * bh;
    s += `<rect x="${r1(x + cw * 0.15)}" y="${r1(a.y + fs * 1.4)}" width="${r1(cw * 0.7)}" height="${r1(bh)}" rx="3" fill="${text}" fill-opacity="0.07"/>`;
    s += `<rect data-c="${i}" x="${r1(x + cw * 0.15)}" y="${r1(a.y + fs * 1.4 + bh - hh)}" width="${r1(cw * 0.7)}" height="${r1(hh)}" rx="3" fill="${pal[0]}" fill-opacity="${r1(0.45 + 0.55 * ((i + 1) / n))}"/>`;
    s += txt(x + cw / 2, a.y + fs * 1.4 + bh - hh - fs * 0.7, String(tl1.counts[i]), fs, { fill: text, weight: 600, anchor: 'middle' });
    s += txt(x + cw / 2, a.y + fs * 1.4 + bh + fs * 0.9, `${i + 1}★`, fs, { fill: text, anchor: 'middle' });
  }
  const cx = a.x + a.w - avgW / 2, cy = a.y + a.h / 2, big = clamp(avgW * 0.32, 12, 64);
  s += txt(cx, cy - big * 0.2, tl1.average == null ? '–' : tl1.average.toFixed(1), big, { fill: pal[0], weight: 800, anchor: 'middle' });
  s += txt(cx, cy + big * 0.7, tl('onl.poll.average', lang, { max: n }), big * 0.3, { fill: text, anchor: 'middle', opacity: 0.75 });
  return s;
}
/** Word cloud: biggest words in the middle, the rest on an Archimedean spiral without overlaps. */
export function cloudLayout(words, w, h) {
  const placed = [];
  if (!words.length) return placed;
  const maxN = words[0][1], minN = words[words.length - 1][1];
  const big = clamp(h * 0.24, 12, 90), small = clamp(h * 0.065, 8, 22);
  const hit = (b) => placed.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y);
  for (const [word, n] of words) {
    const k = maxN === minN ? 1 : (n - minN) / (maxN - minN);
    let size = small + (big - small) * Math.sqrt(k);
    let tw = textWidth(word, size);
    if (tw > w * 0.95) { size *= (w * 0.95) / tw; tw = textWidth(word, size); }
    const bh = size * 1.1;
    let ok = null;
    for (let t = 0; t < 600 && !ok; t++) {
      const ang = t * 0.35, rad = t * Math.min(w, h) * 0.0045;
      const cx = w / 2 + rad * Math.cos(ang) * (w / Math.max(h, 1)) * 0.75, cy = h / 2 + rad * Math.sin(ang);
      const b = { x: cx - tw / 2, y: cy - bh / 2, w: tw, h: bh };
      if (b.x < 0 || b.y < 0 || b.x + b.w > w || b.y + b.h > h) continue;
      if (!hit(b)) ok = b;
    }
    if (ok) placed.push({ ...ok, word, n, size });
  }
  return placed;
}
function cloudSvg(tl1, a, { pal, text, lang }) {
  if (!tl1.words.length) return waitSvg(a, tl('onl.poll.waiting', lang), text);
  return cloudLayout(tl1.words, a.w, a.h).map((b, i) => txt(a.x + b.x + b.w / 2, a.y + b.y + b.h / 2, b.word, b.size, { fill: pal[i % pal.length], weight: i < 3 ? 800 : 600, anchor: 'middle' })).join('');
}
function textsSvg(tl1, a, { pal, text, lang, bg }) {
  if (!tl1.texts.length) return waitSvg(a, tl('onl.poll.waiting', lang), text);
  const cols = a.w > 520 ? 3 : a.w > 300 ? 2 : 1;
  const cw = (a.w - (cols - 1) * 8) / cols, fs = clamp(a.h * 0.055, 8, 18), chH = fs * 3.9;
  const rows = Math.max(1, Math.floor((a.h + 8) / (chH + 8)));
  let s = '';
  tl1.texts.slice(0, rows * cols).forEach((tx, i) => {
    const x = a.x + (i % cols) * (cw + 8), y = a.y + Math.floor(i / cols) * (chH + 8);
    s += `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(cw)}" height="${r1(chH)}" rx="6" fill="${pal[i % pal.length]}" fill-opacity="0.14" stroke="${pal[i % pal.length]}" stroke-opacity="0.5"/>`;
    wrapText(tx, fs, cw - 12, 3).forEach((ln, k) => { s += txt(x + 6, y + fs * (0.85 + k * 1.15), ln, fs, { fill: text }); });
  });
  void bg;
  return s;
}

// ── QR code ──
function qrSvgEl(e, theme) {
  const q = e.qr;
  const W = Math.max(10, e.w), H = Math.max(10, e.h);
  const font = resolveFont('theme:body', theme) || 'sans-serif';
  const capH = q.caption ? clamp(H * 0.14, 10, 40) : 0;
  const size = Math.max(8, Math.min(W, H - capH));
  const dark = resolveColor(q.dark, theme) || '#000000', light = resolveColor(q.light, theme) || '#ffffff';
  let s = svgOpen(W, H, font);
  s += qrMarkup(q.text, (W - size) / 2, 0, size, { ecl: q.ecl, dark, light, style: q.style, quiet: q.quiet });
  if (capH) s += txt(W / 2, size + capH / 2, fit1(q.caption, capH * 0.62, W), capH * 0.62, { fill: resolveColor('theme:text', theme) || '#000', anchor: 'middle' });
  return `${s}</svg>`;
}

// ── timer ──
/** state: { remaining (s), elapsed (s), ended, running } — the show passes the live state. */
export function timerSvg(e, theme, state = null) {
  const tm = e.timer;
  const W = Math.max(10, e.w), H = Math.max(10, e.h);
  const font = resolveFont('theme:body', theme) || 'sans-serif';
  const st = state || { remaining: tm.seconds, elapsed: 0, ended: false, running: false };
  const shown = tm.mode === 'countup' ? st.elapsed : st.remaining;
  const frac = tm.mode === 'countup' ? clamp(st.elapsed / tm.seconds, 0, 1) : clamp(st.remaining / tm.seconds, 0, 1);
  const warn = tm.mode === 'countdown' && tm.warnAt > 0 && st.remaining <= tm.warnAt && !st.ended;
  const col = warn || st.ended ? '#ef4444' : (resolveColor(tm.color, theme) || '#4472c4');
  const tcol = resolveColor(tm.textColor, theme) || '#222222';
  const label = st.ended && tm.endText ? tm.endText : formatClock(shown);
  let s = svgOpen(W, H, font, ` data-timer="${esc(e.id)}"`);
  if (tm.style === 'ring') {
    const R = Math.min(W, H) / 2 - Math.max(3, Math.min(W, H) * 0.06), cx = W / 2, cy = H / 2, sw = Math.max(3, Math.min(W, H) * 0.08);
    const circ = 2 * Math.PI * R;
    s += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="none" stroke="${tcol}" stroke-opacity="0.15" stroke-width="${r1(sw)}"/>`;
    s += `<circle class="timer-arc" cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="none" stroke="${col}" stroke-width="${r1(sw)}" stroke-linecap="round" stroke-dasharray="${r1(circ * frac)} ${r1(circ)}" transform="rotate(-90 ${r1(cx)} ${r1(cy)})"/>`;
    const fs = Math.min(R * 0.62, (R * 1.7) / Math.max(1, label.length * 0.6));
    s += txt(cx, cy, label, fs, { fill: tcol, weight: 700, anchor: 'middle' });
  } else if (tm.style === 'bar') {
    const bh = Math.max(4, H * 0.22), fs = Math.min(H - bh - 6, W / Math.max(1, label.length * 0.62)) * 0.9;
    s += txt(W / 2, (H - bh) / 2, label, fs, { fill: tcol, weight: 700, anchor: 'middle' });
    s += `<rect x="0" y="${r1(H - bh)}" width="${r1(W)}" height="${r1(bh)}" rx="${r1(bh / 2)}" fill="${tcol}" fill-opacity="0.15"/>`;
    s += `<rect class="timer-bar" x="0" y="${r1(H - bh)}" width="${r1(W * frac)}" height="${r1(bh)}" rx="${r1(bh / 2)}" fill="${col}"/>`;
  } else {
    s += `<rect x="1" y="1" width="${r1(W - 2)}" height="${r1(H - 2)}" rx="${r1(Math.min(W, H) * 0.18)}" fill="${col}" fill-opacity="0.12" stroke="${col}" stroke-width="2"/>`;
    const fs = Math.min(H * 0.62, (W * 0.9) / Math.max(1, label.length * 0.6));
    s += txt(W / 2, H / 2, label, fs, { fill: tcol, weight: 700, anchor: 'middle', font: 'Consolas, "Segoe UI", monospace' });
  }
  if (st.running === false && state && !st.ended) s += `<g opacity="0.55"><rect x="${r1(W - 18)}" y="4" width="4" height="12" fill="${tcol}"/><rect x="${r1(W - 11)}" y="4" width="4" height="12" fill="${tcol}"/></g>`;
  return `${s}</svg>`;
}

// ── progress bar ──
function progressSvg(e, theme, ctx) {
  const pr = e.progress;
  const W = Math.max(4, e.w), H = Math.max(2, e.h);
  const col = resolveColor(pr.color, theme) || '#4472c4', track = resolveColor(pr.track, theme) || '#80808040';
  const text = resolveColor('theme:text', theme) || '#222';
  const info = ctx.masterView || !ctx.slide || ctx.slide.isMaster ? { index: 3, count: 10, fraction: 0.4, onSlide: true } : progressInfo(ctx.doc, ctx.slide, { skipFirst: pr.skipFirst });
  let s = svgOpen(W, H, resolveFont('theme:body', theme) || 'sans-serif', ` data-progress="${info.index + 1}/${info.count}"`);
  if (!info.onSlide && pr.skipFirst) return `${s}</svg>`;
  const textW = pr.showText || pr.style === 'text' ? Math.min(W * 0.3, textWidth(`${info.count} / ${info.count}`, Math.min(H * 0.8, 28)) + 8) : 0;
  const bw = W - (pr.style === 'text' ? 0 : textW);
  if (pr.style === 'dots' || pr.style === 'segments') {
    const n = info.count, gap = pr.style === 'dots' ? 0 : Math.max(1, bw * 0.004);
    const cw = (bw - gap * (n - 1)) / n;
    for (let i = 0; i < n; i++) {
      const on = i <= info.index;
      if (pr.style === 'dots') { const r = Math.max(1, Math.min(H / 2, cw / 2) * 0.8); s += `<circle cx="${r1(i * cw + cw / 2)}" cy="${r1(H / 2)}" r="${r1(r)}" fill="${on ? col : track}"/>`; }
      else s += `<rect x="${r1(i * (cw + gap))}" y="0" width="${r1(Math.max(0.5, cw))}" height="${r1(H)}" rx="${r1(Math.min(H / 2, 3))}" fill="${on ? col : track}"/>`;
    }
  } else if (pr.style !== 'text') {
    s += `<rect x="0" y="0" width="${r1(bw)}" height="${r1(H)}" rx="${r1(Math.min(H / 2, 6))}" fill="${track}"/>`;
    s += `<rect class="progress-fill" x="0" y="0" width="${r1(bw * info.fraction)}" height="${r1(H)}" rx="${r1(Math.min(H / 2, 6))}" fill="${col}"/>`;
  }
  if (textW) s += txt(W, H / 2, `${info.index + 1} / ${info.count}`, Math.max(6, Math.min(H * 0.8, 28)), { fill: pr.style === 'text' ? col : text, weight: 600, anchor: 'end' });
  return `${s}</svg>`;
}

/** Self-contained SVG of an add-in element. opts: { lang, slide, doc, masterView, timerState, voteUrl } */
export function addinSvg(e, theme, opts = {}) {
  const lang = langOf(opts);
  _bg = resolveColor('theme:bg', theme) || '#ffffff';
  if (e.addin === 'poll' && e.poll) return pollSvg(e, theme, lang, opts);
  if (e.addin === 'qrcode' && e.qr) return qrSvgEl(e, theme);
  if (e.addin === 'timer' && e.timer) return timerSvg(e, theme, opts.timerState || null);
  if (e.addin === 'progress' && e.progress) return progressSvg(e, theme, opts);
  return svgOpen(e.w, e.h, '') + '</svg>';
}
/** render.js: the element's inner markup. */
export function addinHtml(e, ctx) {
  return `<div class="addin-host" data-addin="${esc(e.addin)}" style="position:absolute;inset:0;pointer-events:${ctx.mode === 'show' && (e.addin === 'timer' || e.addin === 'poll') ? 'auto' : 'none'}">${addinSvg(e, ctx.theme, ctx)}</div>`;
}
