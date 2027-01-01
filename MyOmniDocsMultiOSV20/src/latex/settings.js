// What is chosen for the LaTeX editor alone, kept in the browser's storage: writing, typesetting, the preview.
const KEY = 'myomnidocs.latex';
export const ENGINES = ['tectonic', 'pdflatex', 'xelatex', 'lualatex'];
export const ENGINE = { tectonic: 'Tectonic', pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };

export const DEFAULTS = {
  editorFont: '', editorSize: 14, editorLine: 1.6, indentSize: 2, lineNumbers: true, activeLine: true, wrap: true, spellcheck: false, mathPreview: true, snippetsPackages: true,
  engine: 'tectonic', enginePlaces: '', buildOn: 'save', autoPackages: true, autoKorean: true, offline: false, shell: false, buildSeconds: 300, copyPdf: true,
  previewOn: true, previewPlace: 'beside', previewShare: 48, previewMode: 'width', previewZoom: 1, previewFollow: false,
};
const CHOICES = { engine: ENGINES, buildOn: ['save', 'type', 'off'], previewPlace: ['beside', 'window'], previewMode: ['', 'width', 'page'], indentSize: [2, 4, 8] };
const RANGES = { editorSize: [9, 32], editorLine: [1.1, 2.4], buildSeconds: [10, 3600], previewShare: [20, 80], previewZoom: [0.1, 5] };

/** Only what is known, each within its bounds. */
export function normalize(given = {}) {
  const out = { ...DEFAULTS };
  for (const [key, usual] of Object.entries(DEFAULTS)) {
    const v = given[key]; if (typeof v !== typeof usual) continue;
    if (CHOICES[key]) { if (CHOICES[key].includes(v)) out[key] = v; } else if (RANGES[key]) { if (Number.isFinite(v)) out[key] = Math.min(RANGES[key][1], Math.max(RANGES[key][0], v)); } else out[key] = v;
  }
  return out;
}
export function load() { try { return normalize(JSON.parse(localStorage.getItem(KEY)) ?? {}); } catch { return normalize(); } }
export function store(settings) { try { localStorage.setItem(KEY, JSON.stringify(normalize(settings))); } catch { /* full or blocked */ } }
