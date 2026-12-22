// Fonts kept in a presentation file: shown with the slides where the computer lacks them, and put into the
// file when saving (the presentation's embedFonts: '' no, 'used' the faces the slides use, 'all' every face
// of their families). The computer's font files are read the way the PDF editor reads them.
import { localFaces, toBase64, fromBase64 } from '../platform/native.js';

/** Faces given to the page already ("family|bold|italic"). */
const shown = new Set();

const clean = (name) => String(name ?? '').trim().replace(/^["']|["']$/g, '');

/** The families the slides use, each with the faces (bold, italic) used. */
export function usedFonts(pres) {
  const out = new Map();
  const add = (family, bold = false, italic = false) => {
    const f = clean(family);
    if (!f || /^\+(mj|mn)/.test(f)) return;
    if (!out.has(f)) out.set(f, new Set());
    out.get(f).add(`${bold ? 1 : 0}${italic ? 1 : 0}`);
  };
  const th = pres.theme?.fonts ?? {};
  for (const f of [th.majorLatin, th.minorLatin, th.major, th.minor]) add(f);
  const walk = (list) => {
    for (const el of list ?? []) {
      for (const p of el.text?.paragraphs ?? []) for (const r of p.runs ?? []) { add(r.font, r.bold, r.italic); add(r.fontEa, r.bold, r.italic); }
      for (const row of el.table?.rows ?? []) for (const c of row.cells ?? row ?? []) for (const p of c?.text?.paragraphs ?? []) for (const r of p.runs ?? []) add(r.font, r.bold, r.italic);
      walk(el.children);
    }
  };
  for (const s of pres.slides ?? []) walk(s.elements);
  for (const m of [pres.master, ...(pres.masters ?? []), ...(pres.layouts ?? [])]) walk(m?.elements);
  return out;
}

const heavy = (f) => /\b(bold|black|heavy)\b/i.test(`${f.style} ${f.fullName}`) && !/semi|demi/i.test(f.style);
const slanted = (f) => /italic|oblique/i.test(`${f.style} ${f.fullName}`);

/** The fonts to put into the file: the computer's files of the faces wanted, and the ones the file brought. */
export async function fontsToKeep(pres) {
  const kept = pres.fonts ?? [];
  if (!pres.embedFonts) return kept;
  const want = usedFonts(pres);
  const out = [];
  const have = new Set();
  let faces = [];
  try { faces = await localFaces(); } catch { faces = []; }
  for (const [family, styles] of want) {
    const list = faces.filter((f) => [f.family, f.fullName, ...(f.names ?? [])].some((n) => n?.toLowerCase() === family.toLowerCase()));
    for (const face of list) {
      const key = `${heavy(face) ? 1 : 0}${slanted(face) ? 1 : 0}`;
      if (pres.embedFonts !== 'all' && !styles.has(key)) continue;
      if (have.has(`${family}|${key}`)) continue;
      try {
        const bytes = new Uint8Array(await (await face.blob()).arrayBuffer());
        const tag = String.fromCharCode(...bytes.slice(0, 4));
        if (tag === 'ttcf' || tag === 'wOFF' || tag === 'wOF2') continue; // collections and web fonts do not go in as they are
        out.push({ name: family, bold: key[0] === '1', italic: key[1] === '1', data: toBase64(bytes) });
        have.add(`${family}|${key}`);
      } catch { /* not readable */ }
    }
  }
  // What the file brought and this computer has no file for.
  for (const f of kept) if (!have.has(`${f.name}|${f.bold ? 1 : 0}${f.italic ? 1 : 0}`)) out.push(f);
  return out;
}

/** Gives the page the fonts the file brought (packed ones cannot be shown). */
export function showFonts(pres) {
  if (typeof FontFace !== 'function' || !globalThis.document?.fonts) return 0;
  let n = 0;
  for (const f of pres.fonts ?? []) {
    const key = `${f.name}|${f.bold ? 1 : 0}|${f.italic ? 1 : 0}`;
    if (f.packed || !f.data || shown.has(key)) continue;
    shown.add(key);
    try {
      const face = new FontFace(f.name, fromBase64(f.data), { weight: f.bold ? '700' : '400', style: f.italic ? 'italic' : 'normal' });
      document.fonts.add(face);
      face.load().catch(() => {});
      n++;
    } catch { /* not a font the page can use */ }
  }
  return n;
}

/** Whether a face the file brought was given to the page. */
export const isShown = (name, bold = false, italic = false) => shown.has(`${name}|${bold ? 1 : 0}|${italic ? 1 : 0}`);
