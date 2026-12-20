// Icons of the 3D view: ways to look and to move, locks, regions, snapping, transforms; and the colours they are drawn in.
const L = (d) => `<path d="${d}"/>`;
const D = (d) => `<path d="${d}" stroke-dasharray="2 1.700"/>`;
const C = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const F = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const CUBE = 'M8 4.500l3.200 1.700v3.700L8 11.600 4.800 9.900V6.200zM4.800 6.200L8 8l3.200-1.800M8 8v3.600';
const CORNERS = 'M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3';
const CAMERA = 'M2 5.500h7.500v5.500H2zM9.500 7.500L13 5.500V11L9.500 9';
/** The 3D cursor: a dashed ring with a cross. */
const CURSOR = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" stroke-dasharray="1.600 1.200"/>${L(`M${x} ${y - r - 1.2}v2M${x} ${y + r - 0.8}v2M${x - r - 1.2} ${y}h2M${x + r - 0.8} ${y}h2`)}`;

export const VIEW_ICONS = {
  // Looking and moving
  orbit: C(8, 8, 2) + L('M13.500 7A5.800 3 0 1 0 12 10.300M12 12.500v-2.300h2.300'), roll: L('M13 8a5 5 0 1 1-1.500-3.500M12 2v2.800H9.200M5.500 8h5'), 'axis-front': L('M3 13V3M3 13h10M1.500 4.500L3 3l1.500 1.500M11.500 11.500L13 13l-1.500 1.500M6.500 5.500h4v4h-4z'),
  'frame-all': L(CORNERS) + L('M4.500 5.500h3v3h-3zM8.500 8.500h3v3h-3z'), 'frame-selected': L(CORNERS) + '<rect x="5.500" y="5.500" width="5" height="5" fill="currentColor" fill-opacity=".45"/>', 'center-cursor': L(CORNERS) + CURSOR(8, 8, 2.2), 'center-pick': L(CORNERS) + L('M6 5l5 3.500-2.300.5-1 2.200z'),
  dolly: L(`M2 13L6.500 4h3L14 13M8 12V6.500M6.300 8.200L8 6.500l1.700 1.700`), fly: L('M14 2L1.800 7l4.200 2 2 4.800zM14 2L6 9'), walk: C(8.5, 2.8, 1.4) + L('M8.500 5l-1 4 2.500 2 .5 3.500M7.500 9l-1.500 2.500-2 2.500M8.300 5.500L5.500 7v2M8.500 5.800l2 2h2'), 'zoom-region': D('M2 2h8v8H2z') + C(9.5, 9.5, 2.8) + L('M11.600 11.600L14 14'),
  // Cameras and locks
  'camera-fit': L(CORNERS) + L('M4 6.500h5v4H4zM9 8l2.800-1.500v4L9 9'), 'camera-real': L(CAMERA) + L('M4 13.500v-1.700M6 12.200h.1M6 13.500h.1M8 13.500v-1.700'), 'camera-lock': L('M2 3.500h6.500v5H2zM8.500 5.500l3-1.700v2M8.500 10h5v4h-5zM9.700 10V9a1.300 1.300 0 0 1 2.600 0v1'), 'camera-view': L(CAMERA) + L('M2 2.500h8M8.300 1L10 2.500 8.300 4'),
  'view-lock': L('M1.500 6.500C4 2.500 12 2.500 14.500 6.500C13.500 8 12 9 10.300 9.500') + C(8, 6.3, 1.6) + L('M5.500 10.500h5v4h-5zM6.700 10.500V9.700a1.300 1.300 0 0 1 2.600 0v.8'), 'view-unlock': L('M1.500 6.500C4 2.500 12 2.500 14.500 6.500C13.500 8 12 9 10.300 9.500') + C(8, 6.3, 1.6) + L('M5.500 11h5v3.500h-5zM6.700 11v-.8a1.300 1.300 0 0 1 2.400-.7'),
  // What is seen
  zoom: C(7, 7, 4.5) + L('M10.500 10.500L14 14M5 7h4M7 5v4'), move: L('M8 2v12M2 8h12M6 4l2-2 2 2M6 12l2 2 2-2M4 6L2 8l2 2M12 6l2 2-2 2'),
  'local-view': C(8, 8, 6) + L(CUBE), 'local-remove': `<circle cx="8" cy="8" r="6" stroke-dasharray="2 1.500"/>${L('M5 8h6')}`, 'clip-region': D('M3 3h10v10H3z') + L('M1.500 11.500L11.500 1.500'), 'render-region': L(CORNERS) + '<rect x="4.500" y="5.500" width="5.500" height="5" fill="currentColor" fill-opacity=".35" stroke-dasharray="2 1"/>',
  matcap: C(8, 8, 5.5) + '<path d="M4 9.500A4.500 4.500 0 0 0 12 9.500A7 7 0 0 1 4 9.500z" fill="currentColor" fill-opacity=".5"/>' + F(6, 5.7, 1.1), 'matcap-flip': `<path d="M7 3a5 5 0 0 0 0 10z" fill="currentColor" fill-opacity=".45"/>${L('M9 3a5 5 0 0 1 0 10zM8 1.500v13')}`,
  'select-menu': L('M2 2l4 2.800-1.800.5-.8 1.800zM7 6h7M7 9h7M7 12h7'), ruler: L('M2 11L11 2l3 3-9 9zM4.200 8.800l1.500 1.500M6.400 6.600l1 1M8.600 4.400l1.500 1.500'), 'draw-solid': L('M2 6.500l5-2.300 4 1.800v5L6.500 13.500 2 11.500zM2 6.500L6.500 8.300 11 6M6.500 8.300v5.200M13.500 1.500v4M11.500 3.500h4'),
  'extrude-individual': L('M2 9h4v4H2zM10 9h4v4h-4zM4 7V2.500M2.700 4L4 2.500 5.300 4M12 7V2.500M10.700 4L12 2.500 13.300 4'), 'extrude-manifold': L('M2 8h12v5.500H2zM5 8V5h6v3M8 4V1.500M6.800 2.700L8 1.500l1.200 1.200'), 'extrude-normals': L('M2 13a6.500 6.500 0 0 1 12 0M8 8.500V3M6.700 4.300L8 3l1.300 1.300M3.800 10L1.800 5.500M12.200 10l2-4.500'),
  // Snapping the cursor and the selection
  'cursor-to-center': CURSOR(8, 8, 3.2) + F(8, 8, 1), 'cursor-to-selected': CURSOR(5.5, 5.5, 2.6) + '<path d="M9.500 9.500h4.500v4.500H9.500z" fill="currentColor" fill-opacity=".4"/>', 'cursor-to-active': CURSOR(5.5, 5.5, 2.6) + F(11.8, 11.8, 2), 'cursor-to-grid': L('M9 2v12M14 9H2M14 14V2M2 14h12') + CURSOR(5.5, 5.5, 2),
  'snap-to-cursor': '<path d="M2 2h4.500v4.500H2z" fill="currentColor" fill-opacity=".4"/>' + CURSOR(10.8, 10.8, 2.4), 'snap-to-active': L('M2 2h4.500v4.500H2zM7.500 7.500l2 2') + F(11.5, 11.5, 2.2), 'snap-to-grid': L('M2 8h12M8 2v12M2 14h12M14 2v12') + '<path d="M3 3h4v4H3z" fill="currentColor" fill-opacity=".45"/>',
  // Transforms
  trackball: C(8, 8, 5.5) + L('M2.500 8c3 2.500 8 2.500 11 0M8 2.500c2.500 3 2.500 8 0 11'), shear: L('M5 3h9l-3 10H2zM2 3v3') , 'to-sphere': C(8, 8, 3) + L('M2 2l2.800 2.800M14 2l-2.800 2.800M2 14l2.800-2.800M14 14l-2.800-2.800'), 'push-pull': C(8, 8, 1.3) + L('M2 8h3M3.800 6.500L5.300 8 3.800 9.500M14 8h-3M12.200 6.500L10.700 8l1.500 1.500M8 2v2.500M8 14v-2.500'),
  bend: L('M3 14V9a5.500 5.500 0 0 1 5.500-5.500H13M6.500 14V9.500a2.300 2.300 0 0 1 2.300-2.300H13M13 3.500v3.700M3 14h3.500'), 'shrink-fatten': C(8, 8, 2.3) + `<circle cx="8" cy="8" r="5.800" stroke-dasharray="2 1.600"/>${L('M10 6l2.300-2.300M6 10l-2.300 2.300')}`, warp: L('M2 12c0-6 12-6 12 0M5 12c0-2.500 6-2.500 6 0M2 12h3M11 12h3M8 4.500V2'), 'bone-bendy': L('M3.500 14c-.5-5 1.500-9 6.500-11.500M6.500 14c0-4 1.500-7 5.500-9M3.500 14h3M10 2.500l2 2.500M4 9.500l2.800.8M6.300 5.800l2 1.800'),
  normals: L('M2 12l6 2 6-2-6-2zM8 11V2.500M6.500 4L8 2.500 9.500 4'), crease: L('M2 13L8 4l6 9') + '<path d="M8 4v9" stroke-width="2"/>', 'bevel-weight': L('M2 13h12V9L9 3H2z') + '<path d="M14 9L9 3" stroke-width="2.200"/>', 'edge-slide': L('M3 2v12M13 2v12M3 8h10') + '<path d="M8 4v8" stroke-width="2"/>' + L('M5.800 6.500L4.500 8l1.300 1.500M10.200 6.500L11.500 8l-1.300 1.500'), 'vert-slide': L('M2 13L14 3M10.500 3H14v3.500') + F(7.2, 8.7, 1.9),
  orientation: L('M7 10V2.500M5.700 3.800L7 2.500l1.300 1.300M7 10h6.500M12.200 8.700L13.500 10l-1.300 1.300M7 10l-4 3.500M3 11.700v1.800h1.900'), pivot: C(8, 8, 2.2) + F(8, 8, 0.9) + L('M8 2v2.500M8 11.500V14M2 8h2.500M11.500 8H14'),
  // Presets, pictures of the view
  preset: L('M3 3h10v10H3zM5.500 6h5M5.500 8.500h5M5.500 11H8'), 'view-render': L('M2 4h8.500v7H2zM10.500 6.500L14 4.500v6l-3.500-2') + L('M4 13.500h5'), 'view-render-anim': L('M2 3h12v10H2zM4.500 3v10M11.500 3v10M7 6l3 2-3 2z'), 'render-window': L('M2 3h12v10H2zM2 5.500h12M5 11l2-2.500 1.500 1.500L11 7.500'),
};
const TONES = {
  '#3b82f6': ['orbit', 'roll', 'dolly', 'fly', 'walk', 'trackball', 'axis-front', 'zoom', 'move', 'view-render', 'render-window', 'normals', 'orientation'],
  '#f59e0b': ['frame-all', 'frame-selected', 'zoom-region', 'local-view', 'ruler', 'extrude-individual', 'extrude-manifold', 'extrude-normals', 'draw-solid', 'bend', 'shear', 'bone-bendy'],
  '#ef4444': ['center-cursor', 'cursor-to-center', 'cursor-to-selected', 'cursor-to-active', 'cursor-to-grid', 'render-region', 'local-remove', 'clip-region', 'pivot'],
  '#14b8a6': ['camera-fit', 'camera-real', 'camera-view', 'center-pick', 'snap-to-cursor', 'snap-to-active', 'snap-to-grid', 'edge-slide', 'vert-slide', 'select-menu', 'view-render-anim'],
  '#a855f7': ['camera-lock', 'view-lock', 'view-unlock', 'matcap', 'matcap-flip', 'to-sphere', 'push-pull', 'shrink-fatten', 'warp', 'crease', 'bevel-weight', 'preset'],
};
export const VIEW_TONES = Object.entries(TONES);
