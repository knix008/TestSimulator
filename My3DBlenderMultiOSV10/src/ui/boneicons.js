// Icons of Armature Edit Mode, Pose Mode and the ways bones are drawn, and the colours they are drawn in.
const L = (d) => `<path d="${d}"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const DASH = (d) => `<path d="${d}" stroke-dasharray="1.8 1.600"/>`;

export const BONE_ICONS = {
  'bone-octahedral': L('M3 13l1-5.500L13 3 8.500 12zM4 7.500l4.500 4.500'), 'bone-stick': '<path d="M3.500 12.500l9-9" stroke-width="2.400"/>' + F(3.500, 12.500, 2) + F(12.500, 3.500, 2),
  'bone-bbone': L('M2.500 13.500C2.500 8 6 5 12 2.500M6.500 13.500C6.500 10 9 7.500 13.500 6M2.500 13.500h4M12 2.500L13.500 6M3 9.500l4.500 1M6 5.500l3 3'), 'bone-envelope': C(5, 11, 3.500) + C(11.500, 4.500, 2.200) + L('M2.800 8.200l7-5M8 12.800l5.300-6.800'),
  'bone-wire': L('M3.500 12.500l9-9') + C(3.500, 12.500, 1.300) + C(12.500, 3.500, 1.300), 'bone-shape': C(8, 8, 5.500) + L('M5 11l6-6'), 'bone-solo': L('M8 2l1.800 3.900 4.200.500-3.100 2.900.8 4.200L8 11.400l-3.700 2.100.8-4.200L2 6.400l4.200-.5z'),
  'pose-push': L('M6.500 8H2M4 6L2 8l2 2M9.500 8H14M12 6l2 2-2 2M8 3v10'), 'pose-relax': L('M1.500 8H6M4 6l2 2-2 2M14.500 8H10M12 6l-2 2 2 2M8 3v10'), 'pose-blend': C(5.800, 8, 3.800) + C(10.200, 8, 3.800), 'pose-breakdown': L('M2 13C4 3 12 3 14 13') + F(8, 5.500, 1.800),
  'pose-library': C(8, 3.500, 1.600) + L('M8 5v4.500M8 6.500L4 5M8 6.500L12 8M8 9.500L5.500 14M8 9.500l2.500 4.500'), 'bone-roll': L('M4 13l8-10') + DASH('M3 5.500c1.500-3 5-3.500 7-2') + L('M10.500 1.500V4H8'), 'selection-set': DASH('M2 2h12v12H2z') + F(5.500, 8, 1.500) + F(10.500, 8, 1.500),
};
const [BLUE, TEAL, GREEN, AMBER, ORANGE, PURPLE, PINK] = ['#3b82f6', '#14b8a6', '#22c55e', '#f59e0b', '#f97316', '#a855f7', '#ec4899'];
export const BONE_TONES = [
  [ORANGE, ['bone-octahedral']], [AMBER, ['bone-stick']], [TEAL, ['bone-bbone']], [GREEN, ['bone-envelope']], [BLUE, ['bone-wire']], [PURPLE, ['bone-shape']], [AMBER, ['bone-solo']],
  [ORANGE, ['pose-push']], [TEAL, ['pose-relax']], [PURPLE, ['pose-blend']], [BLUE, ['pose-breakdown']], [PINK, ['pose-library']], [BLUE, ['bone-roll']], [GREEN, ['selection-set']],
];
