// Icons of the object tools: selection, parents, linking, shape keys, views and speakers; and the colours they are drawn in.
const L = (d) => `<path d="${d}"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

export const OBJECT_ICONS = {
  select: `<path d="M2.500 2.500h11v11h-11z" stroke-dasharray="2 1.700"/>${L('M6 5.500l5 3-2.200.6-.9 2.100z')}`,
  align: L('M2.500 2v12M5 4h8v3H5zM5 9h5v3H5z'),
  random: L('M3 5.500L8 3l5 2.500v5L8 13l-5-2.500zM3 5.500L8 8l5-2.500M8 8v5') + F(5.5, 9, 0.8) + F(10.5, 9, 0.8) + F(8, 5.4, 0.8),
  parent: C(8, 3.8, 2) + C(4, 12, 1.8) + C(12, 12, 1.8) + L('M8 5.800v2.400M4 10.200V8.200h8v2'),
  'parent-off': C(8, 3.8, 2) + C(4, 12, 1.8) + L('M8 5.800v2.400M4 10.200V8.200h4M10.500 10.500l3 3M13.500 10.500l-3 3'),
  unlink: L('M7 5l1.500-1.500a2.500 2.500 0 0 1 4 4L11 9M9 11l-1.500 1.500a2.500 2.500 0 0 1-4-4L5 7M2.500 2.500l2 2M13.500 13.500l-2-2'),
  file: L('M4 2h5.500L12.500 5v9H4zM9.500 2v3h3M6 8.500h4.500M6 11h4.500'),
  'shape-key': L('M3 13.500C3 8 6 10.500 6 6.500a2.500 2.500 0 0 1 5 0c0 4 2.500 1.500 2.500 7zM1.500 13.500h13') + F(8.5, 6.5, 0.9),
  distance: L('M2 4v8M14 4v8M3.500 8h9M5.500 6l-2 2 2 2M10.500 6l2 2-2 2'),
  drivers: L('M2 12c3.500 0 3-7.500 6-7.500S10.500 12 14 12M2 14.500h12M2 2v12.500') + F(8, 4.5, 1.3),
  speaker: L('M2.500 6h2.800L9 3v10L5.300 10H2.500zM11 6a3 3 0 0 1 0 4M12.500 4a5.500 5.500 0 0 1 0 8'),
  stereo: C(5, 8, 3) + C(11, 8, 3) + F(5, 8, 1) + F(11, 8, 1),
  holdout: L('M2.500 2.500h11v11h-11z') + F(8, 8, 3.2),
  indirect: L('M2 13.500h12M3 3l5 10.500L13 5M13 5l-2.800.8M13 5l.6 2.800'),
  exclude: L('M2.500 4h4l1.200 1.500h5.800V13h-11zM6 7.500l4 4M10 7.500l-4 4'),
  track: C(11.5, 4.5, 2.2) + L('M2.500 13.500l6-6M8.500 7.500l-2.700.2M8.500 7.500l-.2 2.700'),
  delta: L('M8 3l5.500 10h-11z'),
  monitor: L('M2 3h12v8H2zM6 13.500h4M8 11v2.500'),
  'box-on': L('M2.500 2.500h11v11h-11zM5 8l2.200 2.500L11 5.500'),
  'box-off': L('M2.500 2.500h11v11h-11z'),
  shield: L('M8 1.800l5 1.800v4c0 3.200-2 5.500-5 6.800-3-1.300-5-3.600-5-6.800v-4z'),
  filter: L('M2 3h12l-4.600 5.500V13l-2.800-1.500v-3z'),
  effects: L('M8 1.800l1.300 3.900 3.900 1.300-3.900 1.300L8 12.200 6.700 8.300 2.800 7l3.900-1.300zM12.500 10.500v3M11 12h3M3 11.500v2M2 12.500h2'),
  'fx-blur': C(8, 8, 2) + `<circle cx="8" cy="8" r="4" stroke-dasharray="2 1.500"/><circle cx="8" cy="8" r="6" stroke-dasharray="1 2.200"/>`,
  'fx-colorize': L('M8 2c2.500 3.500 4.200 5.500 4.200 7.800a4.200 4.200 0 0 1-8.400 0C3.800 7.500 5.500 5.500 8 2zM8 2v12'),
  'fx-flip': L('M8 1.500v13M6 4v8H1.500zM10 4v8h4.500z'),
  'fx-glow': C(8, 8, 2.500) + L('M8 1.500v2M8 12.500v2M1.500 8h2M12.500 8h2M3.400 3.400l1.400 1.400M11.200 11.200l1.400 1.400M3.400 12.600l1.400-1.400M11.200 4.800l1.400-1.400'),
  'fx-pixel': L('M2.500 2.500h11v11h-11zM2.500 6.200h11M2.500 9.800h11M6.200 2.500v11M9.800 2.500v11'),
  'fx-rim': C(8, 8, 5.500) + L('M8 4.500a3.500 3.500 0 0 1 3.500 3.500'),
  'fx-shadow': L('M2 2h8v8H2zM5 12.500v1.500h9V5h-1.500'),
  'fx-swirl': L('M8 8c0-1.500 2.200-1.500 2.200.3 0 2.400-4.700 2.700-4.700-.5C5.500 3.800 13 3.500 13 8.300c0 5.500-10.500 6.200-10.500-.6'),
  'fx-wave': L('M1.500 6c2-3 4.300-3 6.500 0s4.500 3 6.500 0M1.500 11c2-3 4.300-3 6.500 0s4.500 3 6.500 0'),
  'light-link': C(5.5, 5.5, 2.5) + L('M5.500 1v1M1 5.500h1M2.300 2.300l.7.700M8.700 2.300L8 3M2.300 8.700L3 8M8 8l2 2M9 11h5v3.500H9z'),
};

export const OBJECT_TONES = [
  ['#3b82f6', ['select']], ['#14b8a6', ['align', 'distance']], ['#eab308', ['random', 'indirect', 'light-link']], ['#f97316', ['parent', 'delta']], ['#ef4444', ['parent-off', 'unlink', 'exclude']],
  ['#f59e0b', ['file']], ['#22c55e', ['shape-key', 'speaker']], ['#a855f7', ['drivers']], ['#ec4899', ['stereo']], ['#64748b', ['holdout']], ['#8b5cf6', ['track']],
  ['#a855f7', ['effects', 'fx-swirl']], ['#38bdf8', ['fx-blur', 'fx-wave']], ['#f472b6', ['fx-colorize']], ['#f97316', ['fx-flip', 'fx-rim']], ['#facc15', ['fx-glow']], ['#34d399', ['fx-pixel']], ['#94a3b8', ['fx-shadow']],
  ['#06b6d4', ['monitor', 'filter']], ['#22c55e', ['box-on', 'shield']], ['#94a3b8', ['box-off']],
];
