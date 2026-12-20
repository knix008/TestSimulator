// Icons of the curve, surface, text, lattice, metaball, hair and attribute tools, and their tones. Drawn on the same 16×16 grid as icons.js.
const L = (d) => `<path d="${d}"/>`;
const D = (d) => `<path d="${d}" stroke-dasharray="1.6 1.6"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r = 1.4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const S = (d, o = 0.35) => `<path d="${d}" fill="currentColor" fill-opacity="${o}"/>`;
const WAVE = 'M2 12C5 3 11 13 14 4';
const SQUARE = 'M3 3h10v10H3z';

export const CURVE_ICONS = {
  // Choosing
  'select-all': S(SQUARE) + F(3, 3) + F(13, 3) + F(3, 13) + F(13, 13), 'select-none': D(SQUARE) + C(3, 3, 1.2) + C(13, 3, 1.2) + C(3, 13, 1.2) + C(13, 13, 1.2), 'select-invert': L(SQUARE) + S('M3 13V3l10 10z', 0.8),
  'select-more': D('M2 2h12v12H2z') + S('M5.500 5.500h5v5h-5z', 0.6) + L('M8 3.500v1M8 11.500v1M3.500 8h1M11.500 8h1'), 'select-less': D('M2 2h12v12H2z') + S('M6 6h4v4H6z', 0.6) + L('M3 3l2 2M13 3l-2 2M3 13l2-2M13 13l-2-2'),
  'select-linked': L('M3 11l3-5 4 4 3-6') + F(3, 11) + F(6, 6) + F(10, 10) + F(13, 4), 'select-row': L('M2 8h12') + F(3, 8) + F(8, 8) + F(13, 8) + D('M2 3.500h12M2 12.500h12'), 'select-nth': F(2.5, 8) + C(6.2, 8, 1.2) + F(9.8, 8) + C(13.5, 8, 1.2) + L('M2.500 4.500h7.300M2.500 3.500v2M9.800 3.500v2'),
  'select-random': F(4, 4) + C(11, 3.5, 1.2) + C(3.5, 10.5, 1.2) + F(8, 8) + F(12.5, 9) + C(9, 13, 1.2) + F(5, 13.2), 'select-similar': C(5, 8, 3) + C(11, 8, 3) + F(5, 8, 1) + F(11, 8, 1), 'select-path': F(3, 13) + F(13, 3) + L('M3 13h5V8h5V3') + D('M3 13V3h10'),
  'select-mode': F(4, 4) + L('M2 12c4-6 8 2 12-4M7.500 4H14'), 'select-paint': L('M9.500 8.500l4.500-6-6.500 4.500zM7.500 7.500C5 7.500 5.500 10 3 11c1.500 1.500 6 1.300 6-1.700') + D('M2 14h12'), 'curve-first': L(WAVE) + F(2, 12, 2), 'curve-last': L(WAVE) + F(14, 4, 2),
  hide: L('M1.500 8c3-5 10-5 13 0-3 5-10 5-13 0zM3 13L13 3'), show: L('M1.500 8c3-5 10-5 13 0-3 5-10 5-13 0z') + F(8, 8, 2),
  // Changing
  dissolve: L('M2 12C5 4 11 4 14 12') + D('M2 12L8 4l6 8') + C(8, 4, 1.6), decimate: L('M2 12L8 4l6 8') + F(2, 12) + F(8, 4) + F(14, 12) + D('M2 8h3M11 8h3'), extrude: L('M2 13h12M2 13V9M14 13V9') + L('M8 9V2M5.500 4.500L8 2l2.500 2.500') + F(2, 9, 1.1) + F(14, 9, 1.1),
  subdivide: L('M2 8h12') + F(2, 8) + F(14, 8) + C(8, 8, 1.6) + L('M5 4v2M11 4v2M5 10v2M11 10v2'), 'curve-join': L('M1.500 12C3 8 4.500 8 6 8M10 8c1.500 0 3 0 4.500-4') + D('M6 8h4') + F(6, 8) + F(10, 8), split: L('M2 5c2 0 4 1 4 3M14 11c-2 0-4-1-4-3') + F(6, 8) + F(10, 8) + D('M8 2v12'),
  separate: L('M2 2.500h6v6H2z') + S('M8 8.500h6v5H8z', 0.5) + L('M10.500 5.500L13 3M10.800 3H13v2.200'), spin: L('M8 2v12') + L('M11 4c3 1 3 3.500-3 4s-6 3-3 4') + L('M3.500 11l1.500 1-1 1.700'), cyclic: L('M8 3a5 5 0 1 0 5 5') + D('M13 8a5 5 0 0 0-5-5') + F(8, 3) + F(13, 8),
  'curve-cyclic': L('M8 3a5 5 0 1 0 5 5') + D('M13 8a5 5 0 0 0-5-5') + F(8, 3) + F(13, 8), handle: L('M3 13L13 3M3.500 7C5 5 8 5 8 8s3 3 4.500 1') + F(8, 8) + C(13, 3, 1.4) + C(3, 13, 1.4), 'curve-handles': L('M3 13L13 3M3.500 7C5 5 8 5 8 8s3 3 4.500 1') + F(8, 8) + C(13, 3, 1.4) + C(3, 13, 1.4),
  'handle-auto': L('M2 11c3-7 9-7 12 0M3 5h10') + F(8, 5.8) + C(3, 5, 1.3) + C(13, 5, 1.3), 'handle-vector': L('M2 12l6-7 6 7') + F(8, 5) + C(5, 8.5, 1.3) + C(11, 8.5, 1.3), 'handle-align': L('M2 12c2-5 4-6 6-6s5 1 6-2M3 8.500l10-5') + F(8, 6) + C(3, 8.5, 1.3) + C(13, 3.5, 1.3), 'handle-free': L('M2 12c2-5 3-6 6-6 1 2 3 5 6 4M8 6L3 4M8 6l1.500 6') + F(8, 6) + C(3, 4, 1.3) + C(9.5, 12, 1.3),
  'switch-direction': L('M2 5h11M10 2.500L13 5l-3 2.500M14 11H3M6 8.500L3 11l3 2.500'), 'recalc-normals': L('M2 12c3-3 9-3 12 0M4 10L3 5M8 9.700V4M12 10l1-5') + F(8, 3.2, 1.2) + F(3, 4.2, 1.2) + F(13, 4.2, 1.2), radius: C(8, 8, 5.5) + L('M8 8l4-4') + F(8, 8), weight: S('M5.500 6h5l2 7.500h-9z', 0.4) + C(8, 4, 2),
  tilt: L('M2 13L14 3') + L('M6 4c3-2 7 2 5 5.500M11 7.300l.2 2.500-2.400-.6'), 'tilt-clear': L('M2 8h12M5 5h6M5 11h6'), smooth: L('M2 10c2-6 4-6 6-2s4 4 6-2') + D('M2 13l3-9 3 7 3-7 3 4'), 'smooth-weight': L('M2 12c3-8 9-8 12 0') + C(8, 4.5, 1.8) + D('M8 7v6'), 'smooth-radius': L('M2 8c2-5 10-5 12 0-2 5-10 5-12 0z') + D('M8 4.200v7.600'), 'smooth-tilt': L('M2 11c4-8 8 4 12-5M5 4l1 2-2 .8M11 12l-1-2 2-.8'),
  mirror: L('M6 4L2 12h4zM10 4l4 8h-4z') + D('M8 2v12'), flip: L('M2 6h12L11 3M14 10H2l3 3'), convert: L('M2 5h9M8.500 2.500L11 5 8.500 7.500M14 11H5M7.500 8.500L5 11l2.500 2.500') + F(13.5, 5) + F(2.5, 11), clear: L('M3 13h10M5.500 10.500l-2-2 5-5.500 4 3.800-3.800 3.700z'),
  // Drawing
  'curve-draw': L('M2 13c2-5 4 1 6-4M9 9l.7-2.700L13 3l1.500 1.500-3.300 3.800z'), 'curve-pen': L('M8 2l3.500 5L8 14 4.500 7zM8 2v6') + F(8, 8.5, 1.2) + L('M2 5l2 .8M14 5l-2 .8'), 'curve-bezier': L(WAVE) + L('M2 12l3-7M14 4l-3 7') + C(5, 5, 1.2) + C(11, 11, 1.2), 'curve-circle': C(8, 8, 4.5) + F(8, 3.5) + F(8, 12.5) + F(3.5, 8) + F(12.5, 8), 'curve-path': L('M2 8h12') + F(2, 8) + F(5, 8) + F(8, 8) + F(11, 8) + F(14, 8),
  // Surfaces
  'surface-curve': L(WAVE) + L('M2 12L4 4l8 8 2-8') + F(2, 12, 1) + F(14, 4, 1), 'surface-circle': C(8, 8, 4) + D('M2.500 2.500h11v11h-11z'), 'surface-surface': S('M2 11c3-4 5-4 7-1l5-6C11 1.500 9 3 7 3.500 5 4 3 6 2 11z', 0.25) + L('M4.500 8.300c3-2 4-1 7-2.300M5.500 4.500c.5 2 1 3 2 4.300'), 'surface-cylinder': '<ellipse cx="8" cy="4" rx="4.500" ry="1.800"/>' + L('M3.500 4v8M12.500 4v8') + D('M3.500 12c1 2.500 8 2.500 9 0'), 'surface-sphere': C(8, 8, 5.5) + D('M2.500 8c2 2.500 9 2.500 11 0M8 2.500c-2.500 2-2.500 9 0 11'), 'surface-torus': '<ellipse cx="8" cy="8" rx="6" ry="4"/>' + D('M5.500 8c1-1.600 4-1.600 5 0-1 1.500-4 1.500-5 0z'),
  surface: S('M2 11c3-4 5-4 7-1l5-6C11 1.500 9 3 7 3.500 5 4 3 6 2 11z', 0.3) + L('M3 14h10'), attach: L('M2 12c4-3 8-3 12 0M8 9.500V2M5.500 7L8 9.500 10.500 7'),
  // Text
  'text-cursor': L('M8 3v10M6 2.500c1 0 2 0 2 1 0-1 1-1 2-1M6 13.500c1 0 2 0 2-1 0 1 1 1 2 1M2.500 8h2M11.500 8h2'), unicode: L('M3 4v5a2.500 2.500 0 0 0 5 0V4M11.500 5v6M8.800 8h5.400M3 13.500h10'), 'line-break': L('M13 3v5H4M6.500 5.500L4 8l2.500 2.500M3 13h10'), spacing: L('M2 3v10M14 3v10M5 11l3-7 3 7M6 9h4'), 'letter-case': L('M1.500 12L5 3.500 8.500 12M2.700 9h4.600') + C(11.5, 10, 2.2) + L('M13.700 7.500V12.500'), 'text-style': L('M4 3h5a2.500 2.500 0 0 1 0 5H4zM4 8h5.500a2.600 2.600 0 0 1 0 5H4z'),
  bold: L('M4 3h5a2.500 2.500 0 0 1 0 5H4zM4 8h5.500a2.600 2.600 0 0 1 0 5H4zM5 3v10'), italic: L('M7 3h5M4 13h5M10 3L6.500 13'), underline: L('M4.500 2.500V7a3.500 3.500 0 0 0 7 0V2.500M3.500 13.500h9'), 'small-caps': L('M1.500 12V4h5M1.500 8h4M9 12V7h4.500M9 9.500h3.500'), textbox: D('M2 3h12v10H2z') + L('M5 6h6M8 6v5'),
  // Hair
  hair: L('M4 14C3 9 5 6 3.500 2M8 14C7 9 9.500 6 8.500 2M12 14c-1-5 1.500-7 .5-11M2 14h12'), 'hair-comb': L('M2 5h12v3H2zM3.500 8v5M6 8v5M8.500 8v5M11 8v5M13 8v4'), 'hair-add': L('M4 13C3 9 5 7 4 3M8 13C7 9 9 7 8 3M2 13h8M12.500 4v5M10 6.500h5'), 'hair-cut': C(4.5, 12, 1.6) + C(11.5, 12, 1.6) + L('M5.500 10.700L11 3M10.500 10.700L5 3'), 'hair-density': L('M2 13h12M3 13V8M5 13V6M7 13V8M9 13V6M11 13V8M13 13V6M4 3.500h8M4 2.500v2M12 2.500v2'),
  'hair-grow': L('M5 14C4 10 6 8 5 5M2 14h8') + L('M12 12V3M9.800 5.200L12 3l2.200 2.200'), 'hair-hook': L('M4 14V7a3.500 3.500 0 0 1 7 0v2.500M8.800 7.500L11 10l2.200-2.500'), 'hair-smooth': L('M4 13C4 8 6 7 6 3M9 13c0-5 2-6 2-10') + D('M2 13h12'), 'hair-pinch': L('M2 13C5 9 7 9 8 3M14 13c-3-4-5-4-6-10M8 13V3'), 'hair-puff': L('M8 13C8 8 8 6 8 2M8 13C6 8 4 7 2 6M8 13c2-5 4-6 6-7M3 13h10'), 'hair-slide': L('M5 11C4 8 6 6 5 2M2 13.500h12M8 8h6M11.500 5.500L14 8l-2.500 2.500'),
  pointcloud: F(4, 4) + F(10, 3) + F(13, 8) + F(7, 8) + F(3, 11) + F(9.5, 13) + F(13, 12.5, 1), sculpt: L('M3 13c-1-3 1-5 3-5l6-6 2 2-6 6c0 2-2 4-5 3z'), attribute: L('M2 3h12v10H2zM2 6.500h12M6 3v10') + F(10, 10), 'vertex-paint': L('M8 2.500L14 13H2z') + F(8, 2.8, 1.8) + F(13.5, 12.8, 1.8) + F(2.5, 12.8, 1.8), strength: L('M2 13h12') + S('M3 13c3 0 4-9 5-9s2 9 5 9z', 0.4),
};

const [BLUE, TEAL, GREEN, LIME, AMBER, ORANGE, RED, PINK, PURPLE, VIOLET, SKY] = ['#3b82f6', '#14b8a6', '#22c55e', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#8b5cf6', '#0ea5e9'];
export const CURVE_TONES = [
  [BLUE, ['select-all', 'select-none', 'select-invert', 'select-more', 'select-less', 'select-linked', 'select-row', 'select-nth', 'select-random', 'select-similar', 'select-path', 'select-mode', 'select-paint', 'curve-first', 'curve-last', 'text-cursor']],
  [SKY, ['hide', 'show', 'mirror', 'flip', 'switch-direction']],
  [RED, ['dissolve', 'decimate', 'clear', 'hair-cut', 'tilt-clear']],
  [ORANGE, ['extrude', 'subdivide', 'curve-join', 'split', 'separate', 'spin', 'curve-draw', 'curve-pen', 'sculpt', 'hair-comb', 'hair-grow', 'hair-hook', 'hair-puff', 'hair-pinch', 'hair-slide']],
  [AMBER, ['curve-bezier', 'curve-circle', 'curve-path', 'surface-curve', 'surface-circle', 'surface-surface', 'surface-cylinder', 'surface-sphere', 'surface-torus', 'surface', 'textbox', 'hair']],
  [VIOLET, ['cyclic', 'curve-cyclic', 'handle', 'curve-handles', 'handle-auto', 'handle-vector', 'handle-align', 'handle-free', 'recalc-normals']],
  [TEAL, ['radius', 'weight', 'tilt', 'attribute', 'convert', 'attach', 'strength']],
  [LIME, ['smooth', 'smooth-weight', 'smooth-radius', 'smooth-tilt', 'hair-smooth']],
  [PURPLE, ['unicode', 'line-break', 'spacing', 'letter-case', 'text-style', 'bold', 'italic', 'underline', 'small-caps']],
  [GREEN, ['hair-add', 'hair-density', 'pointcloud']],
  [PINK, ['vertex-paint']],
];
