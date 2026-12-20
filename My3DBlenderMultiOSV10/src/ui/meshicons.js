// Icons of the Edit Mode and UV tools, and the colours they are drawn in.
const L = (d) => `<path d="${d}"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const DASH = (d) => `<path d="${d}" stroke-dasharray="1.8 1.600"/>`;

export const MESH_ICONS = {
  'mesh-vertex': DASH('M3 13V3h10') + F(3, 3, 2.1), 'mesh-edge': DASH('M3 13h10V3') + '<path d="M3 13V3" stroke-width="2.200"/>', 'mesh-face': '<path d="M3 3h10v10H3z" fill="currentColor" fill-opacity=".4"/>',
  'mesh-split': L('M2.500 3h4v10h-4zM13.500 3h-4v10h4M8 1.500v1.500M8 5v1.500M8 8.500V10M8 12v1.500'), 'mesh-dissolve': L('M2.500 2.500h11v11h-11z') + DASH('M8 2.500v11M2.500 8h11'),
  'mesh-connect': L('M2.500 2.500h11v11h-11z') + L('M3.500 12.500L12.500 3.500') + F(3, 13, 1.6) + F(13, 3, 1.6), 'mesh-grid': L('M2.500 2.500h11v11h-11zM2.500 6.200h11M2.500 9.800h11M6.200 2.500v11M9.800 2.500v11'),
  'mesh-knife': L('M2.500 13.500L9 7l4.500-4.500L12 8 8.500 10z') + DASH('M2 5h4'), 'mesh-normal': L('M2 11l6 3 6-3-6-3zM8 11V2M6 4l2-2 2 2'), 'mesh-hole': L('M2.500 2.500h11v11h-11z') + DASH('M5.500 8L8 5.500 10.500 8 8 10.500z'),
  'mesh-ring': L('M2 4.500h12M2 11.500h12') + '<path d="M4.500 4.500v7M8 4.500v7M11.500 4.500v7" stroke-width="2"/>', 'mesh-loop': L('M2 3h12v10H2zM5.500 3v10M10.500 3v10') + '<path d="M2 8h12" stroke-width="2.200"/>',
  'mesh-path': F(3, 12.500, 1.8) + F(13, 3.500, 1.8) + L('M3 12.500h4.500V8H11V3.500h2'), merge: L('M2 3l4 4M14 3l-4 4M8 14V9.500') + F(8, 8, 1.9), sort: L('M4 3v10M2 11l2 2 2-2M8.500 4h5.500M8.500 8h4M8.500 12h2.500'),
  attribute: L('M2.500 3.500h11v9h-11zM2.500 6.500h11M6.500 6.500v6') + F(10, 9.500, 1.2), 'tool-polybuild': L('M2.500 12L6 4l5 2.500L9.500 13z') + F(13, 3, 1.500) + L('M11 6.500L13 3'), shapekey: DASH('M2.500 2.500h8v8h-8z') + L('M5.500 5.500h8v8h-8z'),
  seam: L('M2.500 2.500h11v11h-11z') + '<path d="M8 2.500c-2 2 2 3.500 0 5.500s2 3.500 0 5.500" stroke-width="2"/>', sharp: L('M2 12L8 3l6 9') + '<path d="M8 3v9" stroke-width="2"/>',
  'select-more': DASH('M2.500 2.500h11v11h-11z') + L('M8 5.500v5M5.500 8h5'), 'select-less': DASH('M2.500 2.500h11v11h-11z') + L('M5.500 8h5'), 'select-linked': DASH('M2 2h12v12H2z') + C(5.800, 8, 1.8) + C(10.200, 8, 1.8) + L('M7.600 8h.8'),
  'select-all': DASH('M2.500 2.500h11v11h-11z') + L('M5 8l2.200 2.200L11 6'), 'select-none': DASH('M2.500 2.500h11v11h-11z'), 'select-invert': DASH('M2.500 2.500h11v11h-11z') + '<path d="M2.500 13.500l11-11v11z" fill="currentColor" fill-opacity=".45" stroke="none"/>',
  'select-similar': C(5, 5, 2.500) + C(11, 11, 2.500) + DASH('M9 3h4v4M7 13H3V9'), package: L('M2 2h12v12H2zM2 8h7M9 2v12M9 6h5M5.500 8v6'),
  cursor: C(8, 8, 4.5) + L('M8 1.500v4M8 10.500v4M1.500 8h4M10.500 8h4'), rotate: L('M13 8a5 5 0 1 1-1.500-3.500M11.500 2v3h-3'), scale: L('M2.500 13.500h5v-5h-5zM7.500 8.500l6-6M10 2.500h3.500V6'),
  'mod-triangulate': L('M2.500 2.500h11v11h-11zM2.500 13.500l11-11'), 'mod-wireframe': L('M2.500 2.500h11v11h-11zM5 5h6v6H5zM2.500 2.500L5 5M13.500 2.500L11 5M2.500 13.500L5 11M13.500 13.500L11 11'),
  randomize: L('M2.500 2.500h11v11h-11z') + F(5.500, 5.500, 1.1) + F(10.500, 10.500, 1.1) + F(10.500, 5.500, 1.1) + F(5.500, 10.500, 1.1) + F(8, 8, 1.1),
  'align-line': L('M2 11h12M2 11l4-6 4 3 4-5') + C(2, 11, 1) + C(14, 11, 1), pin: L('M6 2h4l-.5 4 2.500 2.500H4L6.500 6zM8 8.500V14'), symmetry: L('M8 2v12M6 4L2 8l4 4zM10 4l4 4-4 4z'), 'uv-project': L('M2 8c3.500-4.500 8.500-4.500 12 0-3.500 4.500-8.500 4.500-12 0z') + C(8, 8, 2), 'uv-island': L('M2.500 4l5-1.500 1 5-4 2zM9.500 9l4-1 .5 5-4.500.8z'),
};

export const MESH_TONES = [
  ['#3b82f6', ['select-more', 'select-less', 'select-linked', 'select-all', 'select-none', 'select-invert', 'select-similar', 'mesh-loop', 'mesh-ring', 'mesh-path', 'cursor', 'rotate', 'scale', 'mod-wireframe', 'mod-triangulate', 'symmetry']],
  ['#f97316', ['mesh-vertex', 'mesh-edge', 'mesh-face', 'mesh-split', 'mesh-connect', 'mesh-knife', 'tool-polybuild', 'merge']],
  ['#22c55e', ['mesh-grid', 'mesh-hole', 'package', 'align-line', 'uv-island']],
  ['#ef4444', ['mesh-dissolve', 'seam', 'pin']],
  ['#14b8a6', ['mesh-normal', 'randomize', 'sharp', 'attribute', 'sort', 'uv-project']],
  ['#ec4899', ['shapekey']],
];
