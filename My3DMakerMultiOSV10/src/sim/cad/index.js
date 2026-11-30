// CAD import: STEP (.step / .stp) and IGES (.iges / .igs) files as triangle bodies (millimetres).
import { readStep } from './step.js';
import { readIges } from './iges.js';

export const CAD_EXTENSIONS = ['step', 'stp', 'iges', 'igs'];

/** 'step' | 'iges' | null by the file name. */
export function cadKind(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (ext === 'step' || ext === 'stp') return 'step';
  if (ext === 'iges' || ext === 'igs') return 'iges';
  return null;
}

/** Reads a CAD file's text: { unit, solids: [{ name, positions, faces, failed }], notes }. */
export function readCad(name, text, opts = {}) {
  const kind = cadKind(name) ?? (/^\s*ISO-10303-21/.test(text) ? 'step' : 'iges');
  return kind === 'step' ? readStep(text, opts) : readIges(text, opts);
}

/**
 * Bodies from a read file: each solid centred on its own middle (its triangles relative to it, rounded to
 * 0.1 µm) at that middle in the model, so an assembly keeps its arrangement.
 */
export function cadBodies(result, baseName) {
  const many = result.solids.length > 1;
  return result.solids.map((s, i) => {
    const p = s.positions;
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.length; k++) { const c = k % 3; if (p[k] < lo[c]) lo[c] = p[k]; if (p[k] > hi[c]) hi[c] = p[k]; }
    const centre = lo.map((v, c) => Number(((v + hi[c]) / 2).toFixed(4)));
    const stl = Array.from(p, (v, k) => Number((v - centre[k % 3]).toFixed(4)));
    const name = s.name && !/^(NONE|Open CASCADE STEP translator.*)$/i.test(s.name) ? s.name : many ? `${baseName} ${i + 1}` : baseName;
    return { name, stl, position: centre, triangles: p.length / 9, failed: s.failed };
  });
}
