// Icons of the node and image editors, in the manner of icons.js, with their tones.
const L = (d) => `<path d="${d}"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

export const NODE_ICONS = {
  'node-reroute': L('M1.5 12C6 12 4 6 8 6M8 6h6.5') + F(8, 6, 1.9), 'node-cut': L('M1.5 12C6 12 9 4 14.5 4M5 3l6 10'), enter: L('M9 3h4v10H9M2.5 8h7M6.5 5l3 3-3 3'),
  zone: '<rect x="1.5" y="3" width="13" height="10" rx="3" stroke-dasharray="3 1.500"/>' + F(4, 8, 1.2) + F(12, 8, 1.2), backdrop: L('M1.5 2.5h13v11h-13zM1.5 11l3.5-4 3 3 2-2 4.500 4') + L('M9 4h4v2.500H9z'),
  'flip-x': L('M8 1.500v13M6 4v8H1.500zM10 4v8h4.500z'), 'flip-y': L('M1.500 8h13M4 6h8V1.500zM4 10h8v4.500z'), 'flip-both': L('M8 2v12M2 8h12M3 3l3 3M13 13l-3-3'),
  'turn-right': L('M3 13V8.500A4.500 4.500 0 0 1 7.500 4H13M10 1l3 3-3 3'), 'turn-left': L('M13 13V8.500A4.500 4.500 0 0 0 8.500 4H3M6 1L3 4l3 3'), 'turn-half': L('M13 8a5 5 0 0 1-10 0V4M1 6.500L3 4l2 2.500'),
  resize: L('M2 2h12v12H2zM5 11l6-6M7.500 5H11v3.500M5 7.500V11h3.500'), invert: C(8, 8, 5.500) + '<path d="M8 2.500a5.500 5.500 0 0 1 0 11z" fill="currentColor" stroke="none"/>',
  pack: L('M2 5l6-3 6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6'), unpack: L('M2 8l6-2.500L14 8v4l-6 2.500L2 12zM8 6V1.500M6 3.500l2-2 2 2'), tiles: L('M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM11.500 9v5M9 11.500h5'),
  slot: L('M2 3h12v3H2zM2 8h12v5H2z') + F(4, 4.500, 0.8), 'crop-box': L('M4 1.500V12h10.500M1.500 4H12v10.500'), project: L('M1.500 2.500h5v5h-5zM8 5h3M8 11l3-6M9.500 8.500L14 10v4l-4.500-1.500z'),
  pixel: L('M2 2h12v12H2zM2 6h12M2 10h12M6 2v12M10 2v12'), levels: L('M2 14h12M3.500 14V9M6 14V4M8.500 14V6.500M11 14v-3M13 14V8'), planes: L('M1.500 11l3-4h8l-3 4zM4.500 4.500l3-3h7l-2 3'), tiling: L('M2 2h12v12H2zM8 2v12M2 8h12') + F(5, 5, 1),
};
const [SKY, TEAL, ORANGE, AMBER, PURPLE, RED, BLUE, PINK] = ['#0ea5e9', '#14b8a6', '#f97316', '#f59e0b', '#a855f7', '#ef4444', '#3b82f6', '#ec4899'];
export const NODE_TONES = [
  [TEAL, ['node-reroute', 'zone', 'slot', 'tiles']], [RED, ['node-cut']], [BLUE, ['enter', 'resize', 'turn-right', 'turn-left', 'turn-half']], [SKY, ['backdrop', 'flip-x', 'flip-y', 'flip-both', 'pixel', 'tiling']],
  [AMBER, ['pack', 'unpack', 'planes']], [PURPLE, ['invert', 'levels']], [ORANGE, ['crop-box', 'project']], [PINK, []],
];
