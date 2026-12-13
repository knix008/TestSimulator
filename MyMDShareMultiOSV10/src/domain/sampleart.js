// The cover picture of a sample vault: an SVG drawn from the vault's tile (its icon, title and line)
// on a colour of its own, so every sample has a picture to show, size and move in the editor.
import { iconBody } from '../icons.js';

const COLORS = [
  ['#3b82f6', '#8b5cf6'], ['#0ea5e9', '#14b8a6'], ['#f97316', '#ef4444'], ['#22c55e', '#0d9488'],
  ['#6366f1', '#0ea5e9'], ['#a855f7', '#ec4899'], ['#f59e0b', '#f97316'], ['#10b981', '#3b82f6'],
  ['#ef4444', '#a855f7'], ['#14b8a6', '#6366f1'], ['#84cc16', '#22c55e'], ['#ec4899', '#f97316'],
  ['#0891b2', '#7c3aed'], ['#eab308', '#22c55e'], ['#64748b', '#0ea5e9'], ['#d946ef', '#6366f1'],
  ['#f43f5e', '#fb923c'], ['#06b6d4', '#22c55e'], ['#8b5cf6', '#06b6d4'], ['#0f766e', '#65a30d'],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A deterministic pseudo-random sequence from a text (the same picture every time). */
function seeded(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** A font size at which text fits a width (wide letters count as one em, others as 0.56). */
function fit(text, size, width) {
  const ems = [...String(text)].reduce((n, c) => n + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(c) ? 1 : 0.56), 0);
  return Math.min(size, Math.floor(width / Math.max(1, ems)));
}

/** The cover of sample `index` with its icon, title and line: an SVG of 640 × 300. */
export function sampleCover(index, iconName, title, line) {
  const [a, b] = COLORS[index % COLORS.length];
  const rnd = seeded(`${iconName}:${title}`);
  const bubbles = Array.from({ length: 9 }, () => {
    const r = 16 + rnd() * 70;
    return `<circle cx="${(rnd() * 640).toFixed(0)}" cy="${(rnd() * 300).toFixed(0)}" r="${r.toFixed(0)}" fill="#fff" opacity="${(0.05 + rnd() * 0.1).toFixed(2)}"/>`;
  }).join('');
  const waves = `<path d="M0 ${230 + rnd() * 20} C160 ${190 + rnd() * 40} 320 ${270 + rnd() * 20} 640 ${210 + rnd() * 30} V300 H0Z" fill="#fff" opacity="0.10"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="300" viewBox="0 0 640 300">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="640" height="300" rx="22" fill="url(#bg)"/>${bubbles}${waves}
<rect x="44" y="70" width="140" height="140" rx="30" fill="#fff" opacity="0.95"/>
<g transform="translate(60 86) scale(4.5)" fill="none" stroke="${a}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" color="${a}">${iconBody(iconName)}</g>
<text x="214" y="138" font-family="system-ui, 'Segoe UI', 'Malgun Gothic', sans-serif" font-size="${fit(title, 40, 400)}" font-weight="700" fill="#fff">${esc(title)}</text>
<text x="216" y="178" font-family="system-ui, 'Segoe UI', 'Malgun Gothic', sans-serif" font-size="${fit(line, 20, 400)}" fill="#fff" opacity="0.9">${esc(line)}</text>
</svg>`;
}
