// The kinds of design (the groups of the preset sizes) and the toolbar's tools for each: what is put
// on a page of it (the first row; the same number for every kind, so the toolbar keeps its width) and
// what its pages need (the second row, when nothing is selected).

export const KIND_ICONS = { social: 'heartIcon', presentation: 'presentation', print: 'print', video: 'play', other: 'shapes', naver: 'globe', daum: 'globe' };
export const KIND_IDS = ['social', 'presentation', 'print', 'video', 'other'];
/** Groups of sizes made with another kind's tools: the portals' blogs and cafes. */
const SAME_KIND = { naver: 'social', daum: 'social' };

/** Command ids ('animate' opens the Animate tab). */
export const KIND_TOOLS = {
  social: {
    insert: ['addHeading', 'addText', 'picture', 'photoGrid', 'video', 'table', 'sticky', 'qr'],
    page: ['resize', 'styles', 'aiWrite', 'bulkCreate', 'exportPng'],
  },
  presentation: {
    insert: ['addHeading', 'addText', 'picture', 'photoGrid', 'video', 'table', 'chart', 'qr'],
    page: ['duplicatePage', 'animate', 'presentNotes', 'backgroundAudio', 'presentHere', 'exportPptx'],
  },
  print: {
    insert: ['addHeading', 'addText', 'picture', 'pictureUrl', 'photoGrid', 'table', 'chart', 'qr'],
    page: ['showMargins', 'showBleed', 'clearGuides', 'bulkCreate', 'exportPdf', 'print'],
  },
  video: {
    insert: ['addHeading', 'addText', 'video', 'picture', 'photoGrid', 'table', 'sticky', 'qr'],
    page: ['animate', 'backgroundAudio', 'presentLoop', 'presentHere', 'export'],
  },
  other: {
    insert: ['addText', 'picture', 'camera', 'photoGrid', 'table', 'chart', 'sticky', 'qr'],
    page: ['resize', 'snap', 'styles', 'exportPng', 'export'],
  },
};

/**
 * The kind of a design: the one chosen for it, its preset's, that of a preset of its size (either way
 * up); else paper units are print, screen proportions a presentation, and anything else 'other'.
 */
export function designKind(design, presets = []) {
  if (!design) return 'other';
  if (KIND_TOOLS[design.kind]) return design.kind;
  const near = (a, b) => Math.abs(a - b) < 1;
  const preset = presets.find((p) => p.id === design.preset)
    ?? presets.find((p) => (near(p.width, design.width) && near(p.height, design.height)) || (near(p.width, design.height) && near(p.height, design.width)));
  const group = SAME_KIND[preset?.group] ?? preset?.group;
  if (KIND_TOOLS[group]) return group;
  if (design.unit && design.unit !== 'px') return 'print';
  const ratio = design.width / design.height;
  return Math.abs(ratio - 16 / 9) < 0.02 || Math.abs(ratio - 4 / 3) < 0.02 ? 'presentation' : 'other';
}
