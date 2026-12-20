// Icons of drawings: their brushes, erasers, shape tools, guides and layer commands, and the colours they are drawn in.
const L = (d, more = '') => `<path d="${d}"${more}/>`;
const C = (x, y, r, more = '') => `<circle cx="${x}" cy="${y}" r="${r}"${more}/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const HALF = ' fill="currentColor" fill-opacity=".35"';
const THICK = ' stroke-width="2.2"';
const DASH = ' stroke-dasharray="1.8 1.6"';

export const GPENCIL_ICONS = {
  eraser: L('M6 13L2.500 9.500l6-6.500L13 7.500 8 13z') + L('M5 6.800l4 4.300L8 13H6L2.500 9.500z', HALF) + L('M6 13.500h8'),
  fill: L('M7 2.500l5.500 5.500L7.500 13 2 7.500z', HALF) + L('M5 1.500l3 3') + L('M13.500 10c1 1.500 1 3 0 3s-1-1.500 0-3z', HALF),
  opacity: C(8, 8, 5.5) + L('M8 2.500a5.500 5.500 0 0 0 0 11z', HALF) + L('M8 5h4.500M8 8h5.500M8 11h4.500', DASH),
  bake: L('M3 8.500h10v5H3z', HALF) + L('M8 1.500v5M5.500 4.500L8 7l2.500-2.500'),
  outline: L('M2.500 12c2-9 9-9 11-6', THICK) + L('M1.500 14C3 3 11 2 15 5.500M5 14c1-6 5-7 8-4.500', DASH),
  gradient: L('M2 4h12v8H2z') + L('M2 4h4v8H2z', ' fill="currentColor"') + L('M6 4h4v8H6z', HALF),
  clean: L('M12.500 2L8.500 7.500') + L('M6 7l4.500 3-2 4L2.500 10.500z', HALF) + L('M12 11v3M10.500 12.500h3'),
  caps: L('M5 4.500h9v7H5a3.500 3.500 0 0 1 0-7z', HALF) + L('M5 8h9', DASH) + F(5, 8, 1.1),
  layers: L('M8 2l6 3-6 3-6-3z', HALF) + L('M2 8l6 3 6-3M2 11l6 3 6-3'),
  'gp-line': L('M3.500 12.500l9-9') + F(3, 13, 1.6) + F(13, 3, 1.6),
  'gp-polyline': L('M2.500 12l4-7 3.500 5 3.500-6.500') + F(2.5, 12, 1.4) + F(6.5, 5, 1.4) + F(10, 10, 1.4) + F(13.5, 3.5, 1.4),
  'gp-arc': L('M3 13C3 7 7 3 13 3') + F(3, 13, 1.6) + F(13, 3, 1.6),
  'gp-curve': L('M2.500 12c4 0 2-8 5.500-8s1.500 8 5.500 8') + F(2.5, 12, 1.4) + F(13.5, 12, 1.4) + L('M4.500 4h7', DASH),
  'gp-box': L('M3 4h10v8H3z') + F(3, 12, 1.5) + F(13, 4, 1.5),
  'gp-circle': C(8, 8, 5) + F(8, 8, 1.2) + F(11.5, 4.5, 1.5),
  'gp-pencil': L('M10.500 2.500l3 3L6 13H3v-3z', HALF) + L('M9 4l3 3M8.500 13.500c2-1.500 3 1 5.500-.5'),
  'gp-tint': L('M8 2c3 3.500 4.500 5.500 4.500 7.500a4.500 4.500 0 0 1-9 0C3.500 7.500 5 5.500 8 2z', HALF) + L('M6 10a2 2 0 0 0 2 2'),
  'gp-trim': L('M2 4c4 0 8 8 12 8') + L('M2 12c3 0 4-2 6-4', '') + L('M8 8c2-2 3-4 6-4', DASH) + F(8, 8, 1.4),
  'gp-guide': L('M2 13L13 2', DASH) + L('M4 4l8 8') + C(8, 8, 1.8, HALF),
  'gp-smooth': L('M1.500 6c2-5 3 4 5 0s3 4 5 0 2 1 3 0') + L('M1.500 12c4-2 9-2 13 0', THICK),
  'gp-thick': L('M2 4h12', '') + L('M2 8h12', THICK) + L('M2 12.500h12', ' stroke-width="3.600"'),
  'gp-strength': L('M2 8h4', THICK) + L('M7 8h3', ' stroke-width="2.200" opacity=".6"') + L('M11 8h3', ' stroke-width="2.200" opacity=".3"') + L('M2 12h12M2 4h12', DASH),
  'gp-random': L('M2 8l2-4 2 8 2-9 2 10 2-7 2 3'),
  'gp-grab': L('M1.500 12c4 0 4-7 6.500-7s2.500 7 6.500 7') + L('M8 9V1.500M6 3.500l2-2 2 2'),
  'gp-push': L('M2 12c3 0 3-6 6-6s3 6 6 6') + L('M6 3h7M11 1l2 2-2 2'),
  'gp-twist': L('M13 8a5 5 0 1 1-1.500-3.500M11.500 2v3h-3') + F(8, 8, 1.3),
  'gp-pinch': L('M1.500 8H6M4 6l2 2-2 2M14.500 8H10M12 6l-2 2 2 2'),
  'gp-annotate': L('M2 3h12v8H7l-3 3v-3H2z') + L('M4.500 7c1.500-2 2.500 2 4 0s2 1 3 0'),
  'gp-ghosts': L('M2 11c1-6 4-7 6-7', DASH) + L('M5 12c1-6 4-7 6-7', ' opacity=".6"') + L('M8 13c1-6 4-7 6-7', THICK),
  'gp-trace': L('M2 3h8v7H2z', HALF) + L('M6 13.500c0-5 3-6 8-7.500v7.500z'),
};

export const GPENCIL_TONES = [
  ['#ec4899', ['fill', 'gradient', 'gp-pencil', 'gp-tint']],
  ['#ef4444', ['eraser', 'clean', 'gp-trim']],
  ['#f97316', ['gp-line', 'gp-polyline', 'gp-arc', 'gp-curve', 'gp-box', 'gp-circle']],
  ['#3b82f6', ['gp-smooth', 'gp-thick', 'gp-strength', 'gp-random', 'outline', 'caps']],
  ['#eab308', ['gp-grab', 'gp-push', 'gp-twist', 'gp-pinch', 'bake']],
  ['#14b8a6', ['layers', 'opacity', 'gp-guide', 'gp-annotate', 'gp-trace', 'gp-ghosts']],
];
