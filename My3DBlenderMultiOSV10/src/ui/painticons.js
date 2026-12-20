// Icons of sculpting and painting, one for each kind of brush and tool, and the colours they are drawn in.
const L = (d, more = '') => `<path d="${d}"${more}/>`;
const C = (x, y, r, more = '') => `<circle cx="${x}" cy="${y}" r="${r}"${more}/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const HALF = ' fill="currentColor" fill-opacity=".35"';
const THICK = ' stroke-width="2.2"';
const DASH = ' stroke-dasharray="1.8 1.6"';
const GROUND = L('M1.500 13.500h13');

export const PAINT_ICONS = {
  // Kinds of sculpting brush: what each does to a line of ground
  'sb-DRAW': L('M1.500 12c4 0 3.500-7 6.500-7s2.500 7 6.500 7z', HALF), 'sb-DRAW_SHARP': L('M1.500 12c5 0 5.500-3 6.500-9 1 6 1.500 9 6.500 9z', HALF), 'sb-CLAY': L('M1.500 12c2.500 0 2-5 4-5h5c2 0 1.500 5 4 5z', HALF),
  'sb-CLAY_STRIPS': L('M2 12V9h4V6h4v3h4v3z', HALF) + L('M6 9v3M10 9v3'), 'sb-CLAY_THUMB': L('M2 12c0-3 3-4 5-5l5-4c1.500 1 1 3-.5 4.500C10 9 12 12 14 12z', HALF), 'sb-LAYER': L('M1.500 12h3V7h7v5h3', '') + L('M4.500 7h7v5h-7z', HALF),
  'sb-INFLATE': C(8, 8, 3.2, HALF) + L('M8 3V1.500M8 14.500V13M3 8H1.500M14.500 8H13M4.500 4.500l-1-1M12.500 12.500l-1-1M11.500 4.500l1-1M3.500 12.500l1-1'), 'sb-BLOB': L('M1.500 12.500h3.200a4.300 4.300 0 1 1 6.600 0h3.200', HALF),
  'sb-CREASE': L('M1.500 5c4 0 5.500 1.500 6.500 7 1-5.500 2.500-7 6.500-7') + L('M8 12v2'), 'sb-SMOOTH': L('M1.500 5c2 0 2 3 4 3s2-1.500 4-1.500 2.500 1 5 1') + L('M1.500 11.500h13', THICK), 'sb-PLANE': L('M2 12c1.500-6 10.500-6 12 0', DASH) + L('M1.500 8.500h13', THICK) + L('M1.500 13h13'),
  'sb-MULTIPLANE_SCRAPE': L('M2 12.500L8 4l6 8.500z', HALF) + L('M8 4V1.500'), 'sb-PINCH': L('M1.500 8h4.500M4 6l2 2-2 2M14.500 8H10M12 6l-2 2 2 2M8 2.500v11'), 'sb-GRAB': L('M1.500 13c4 0 3-6 7-6') + L('M6 13.500c2-1 3-6.500 7-9M10 3.500l3.500.5-1 3.500'),
  'sb-ELASTIC_DEFORM': L('M2 14c0-5 9-3 9-9M6 14c0-3 7.500-3 7.500-9') + L('M9 4.500l3.200-2.500L14.500 5'), 'sb-SNAKE_HOOK': L('M1.500 13.500c5 0 4-3 4-6 0-6 8-6 8-1.500 0 2.500-4 2.500-4 .5', ''), 'sb-THUMB': L('M5 14V8.500L9 2.500c1.800.5 1.500 2.500 1 4.500h3.500c1 2.500.5 5.500-1 7z', HALF),
  'sb-POSE': C(8, 3, 1.5) + L('M8 4.500v5M8 6L4 4.500M8 6l3.500 2.500M8 9.500L5.500 14M8 9.500l3 4.500'), 'sb-NUDGE': L('M2 13c0-4 3-4 4-7') + L('M7 8h7M11.500 5.500L14 8l-2.500 2.500') + GROUND, 'sb-ROTATE': L('M12.500 10.500a5 5 0 1 1 .5-3.500M13.500 3.500L13 7l-3.500-.5') + F(8, 8, 1.3),
  'sb-TOPOLOGY': L('M2 3h12M2 8c4 0 4 2 6 2s2-2 6-2M2 13h12M5 3v10M11 3v10'), 'sb-BOUNDARY': L('M2 13V8h12v5', '') + L('M2 8c1-4 4-5.500 7-5.500M7 1l2.500 1.500L7.500 5', ''), 'sb-CLOTH': L('M2 3h12c-1 3 1 4 0 7-2 3-3-1-5 1.500S4 12 2 13c1-4-1-6 0-10z', HALF),
  'sb-SIMPLIFY': L('M2 2.500h12v11H2zM2 13.500l12-11M2 2.500l6 5.500M8 8l6 5.500') , 'sb-MASK': C(8, 8, 5.5) + L('M8 2.500a5.500 5.500 0 0 1 0 11z', ' fill="currentColor"'), 'sb-DRAW_FACE_SETS': L('M2 3h6v5H2z', HALF) + L('M8 3h6v10H2V8M8 8v5'),
  'sb-DISPLACEMENT_ERASER': L('M6 13L2.500 9.500l6-6.500L13 7.500 8 13zM5 7l4 4.500') + L('M8 13h6'), 'sb-DISPLACEMENT_SMEAR': L('M2 5c2-2 3 2 5 0s3 2 5 0M2 9c2-2 3 2 5 0s3 2 5 0') + L('M6 13h8M12 11l2 2-2 2'), 'sb-PAINT': L('M9 9l5-7-7 5z') + L('M7 7c-3 0-2 3-5 4 2 2 7 2 7-2z', HALF),
  'sb-SMEAR': L('M2 4h4c5 0 2 4 8 4M2 8h4c4 0 2 4 8 4') + F(3, 12, 1.3),
  // Painting colours, weights and pictures
  'pb-DRAW': L('M9 9l5-7-7 5z') + L('M7 7c-3 0-2 3-5 4 2 2 7 2 7-2z', HALF), 'pb-BLUR': C(8, 8, 2, HALF) + C(8, 8, 4, DASH) + C(8, 8, 6.3, DASH), 'pb-SOFTEN': C(8, 8, 2, HALF) + C(8, 8, 4, DASH) + C(8, 8, 6.3, DASH), 'pb-AVERAGE': L('M2 5h12M2 11h12') + L('M2 8h12', THICK),
  'pb-SMEAR': L('M2 4h4c5 0 2 4 8 4M2 8h4c4 0 2 4 8 4') + F(3, 12, 1.3), 'pb-CLONE': L('M8 2a2 2 0 0 1 1.200 3.600L9.500 9H13v3H3V9h3.500l.3-3.400A2 2 0 0 1 8 2z', HALF) + L('M3 14.500h10'), 'pb-FILL': L('M7.500 2.500l5 5-5.500 5.500-5-5z', HALF) + L('M6 1.500l2 2') + L('M13.500 10c1 1.600 1 3-.2 3s-1.200-1.400.2-3z'), 'pb-MASK': L('M2 3h12v10H2z') + C(8, 8, 3, HALF),
  // Tools
  clone: L('M8 2a2 2 0 0 1 1.200 3.600L9.500 9H13v3H3V9h3.500l.3-3.400A2 2 0 0 1 8 2z', HALF) + L('M3 14.500h10'), 'face-sets': L('M2 3h6v5H2z', HALF) + L('M8 3h6v10H2V8M8 8v5'), edit: L('M10.500 2.500l3 3L6 13H3v-3zM9 4l3 3'),
  'uv-grab': L('M2 14V5h9M2 9.500h6M6.500 5v9') + L('M8 13l6-6M10.500 6.500H14V10'), 'uv-relax': L('M2 3c3 1 2 4 0 5M2 13h12M2 3h12M14 3c-3 1-2 4 0 5M2 8v5M14 8v5M8 3v10'), 'uv-pinch': L('M2 2l4.500 4.500M14 2L9.500 6.500M2 14l4.500-4.500M14 14L9.500 9.500M6.500 4v2.500H4M9.500 4v2.500H12M6.500 12V9.500H4M9.500 12V9.500H12'),
  'mask-box': L('M2.500 2.500h11v11h-11z', DASH) + C(8, 8, 3, HALF), 'hide-box': L('M2.500 2.500h11v11h-11z', DASH) + L('M4.500 8c1.800-2.500 5.200-2.500 7 0-1.800 2.500-5.200 2.500-7 0z') + F(8, 8, 1), 'sets-box': L('M2.500 2.500h11v11h-11z', DASH) + L('M5 5h3v3H5z', HALF) + L('M8 5h3v6H5V8'),
  'trim-box': L('M2 13L8 4l6 9z', DASH) + L('M2 9.500h12', THICK), 'project-line': L('M2 12c3 0 3-5 6-5s3 3 6 3', DASH) + L('M1.500 13L14.500 3', THICK), expand: C(8, 8, 1.5, HALF) + C(8, 8, 3.8) + C(8, 8, 6.3, DASH),
  'filter-mesh': L('M2 3h12l-4.500 5.500V13l-3 1V8.500z', HALF), 'filter-cloth': L('M2 3h12l-4.500 5.500V13l-3 1V8.500z') + L('M4 5c2-1.500 2 1.500 4 0s2 1.500 4 0'), 'filter-color': L('M2 3h12l-4.500 5.500V13l-3 1V8.500z') + F(6, 5, 1) + F(10, 5, 1),
  'color-pick-mask': L('M2.500 13.500l.8-2.800 5-5 2 2-5 5z') + L('M9 4l3 3M10 5l1.500-1.500a1.400 1.400 0 0 1 2 2L12 7') + C(4, 4, 2.5, HALF), 'gradient-weight': L('M2 13L13 2') + F(2.500, 12.500, 1.800) + C(12.500, 3.500, 1.800) + L('M2 8V2h6', DASH), falloff: L('M2 3c6 0 5 10 12 10') + L('M2 2v12h12', DASH),
  stencil: L('M2 3h12v10H2z') + L('M5 10V6h3M11 6v4H8', THICK), pen: L('M10.500 2.500l3 3L6 13l-3.800.800L3 10z') + L('M9 14.500h5'),
};

export const PAINT_TONES = [
  ['#3b82f6', ['sb-DRAW', 'sb-DRAW_SHARP', 'sb-CLAY', 'sb-CLAY_STRIPS', 'sb-CLAY_THUMB', 'sb-LAYER', 'sb-INFLATE', 'sb-BLOB', 'sb-CREASE', 'filter-mesh', 'expand']],
  ['#ef4444', ['sb-SMOOTH', 'sb-PLANE', 'sb-MULTIPLANE_SCRAPE', 'sb-PINCH', 'sb-SIMPLIFY', 'trim-box', 'project-line', 'sb-DISPLACEMENT_ERASER', 'sb-DISPLACEMENT_SMEAR']],
  ['#eab308', ['sb-GRAB', 'sb-ELASTIC_DEFORM', 'sb-SNAKE_HOOK', 'sb-THUMB', 'sb-POSE', 'sb-NUDGE', 'sb-ROTATE', 'sb-TOPOLOGY', 'sb-BOUNDARY', 'uv-grab', 'uv-relax', 'uv-pinch']],
  ['#14b8a6', ['sb-CLOTH', 'filter-cloth', 'hide-box', 'stencil', 'falloff', 'pen']],
  ['#64748b', ['sb-MASK', 'mask-box', 'color-pick-mask', 'edit', 'pb-MASK']],
  ['#a855f7', ['sb-DRAW_FACE_SETS', 'face-sets', 'sets-box', 'gradient-weight']],
  ['#ec4899', ['sb-PAINT', 'sb-SMEAR', 'pb-DRAW', 'pb-BLUR', 'pb-SOFTEN', 'pb-AVERAGE', 'pb-SMEAR', 'pb-CLONE', 'pb-FILL', 'clone', 'filter-color']],
];
