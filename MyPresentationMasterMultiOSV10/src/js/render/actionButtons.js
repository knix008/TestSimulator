// Action Buttons (OOXML presets actionButton*): a bevelled button with a glyph. Geometry in the
// shapes.js format { d, extra: [{ d, fill: 'lighten'|'darken'|'shade' }], text }.
export const ACTION_BUTTONS = [
  { id: 'actionButtonBackPrevious', key: 'back', action: { kind: 'prev' } },
  { id: 'actionButtonForwardNext', key: 'forward', action: { kind: 'next' } },
  { id: 'actionButtonBeginning', key: 'beginning', action: { kind: 'first' } },
  { id: 'actionButtonEnd', key: 'end', action: { kind: 'last' } },
  { id: 'actionButtonHome', key: 'home', action: { kind: 'first' } },
  { id: 'actionButtonInformation', key: 'information', action: { kind: 'none' } },
  { id: 'actionButtonReturn', key: 'return', action: { kind: 'lastViewed' } },
  { id: 'actionButtonMovie', key: 'movie', action: { kind: 'none' } },
  { id: 'actionButtonDocument', key: 'document', action: { kind: 'file', path: '' } },
  { id: 'actionButtonSound', key: 'sound', action: { kind: 'none', sound: { name: 'chime' } } },
  { id: 'actionButtonHelp', key: 'help', action: { kind: 'none' } },
  { id: 'actionButtonBlank', key: 'custom', action: { kind: 'none' } },
];
const f = (v) => Math.round(v * 100) / 100;
const P = (pts) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')} Z`;

/** Glyph path for the button inside a square of side s centred at (cx, cy). */
function glyph(id, cx, cy, s) {
  const p = (x, y) => [cx + x * s, cy + y * s];
  switch (id) {
    case 'actionButtonBackPrevious': return P([p(0.35, -0.4), p(0.35, 0.4), p(-0.4, 0)]);
    case 'actionButtonForwardNext': return P([p(-0.35, -0.4), p(-0.35, 0.4), p(0.4, 0)]);
    case 'actionButtonBeginning': return `${P([p(0.4, -0.4), p(0.4, 0.4), p(-0.2, 0)])} ${P([p(-0.4, -0.4), p(-0.28, -0.4), p(-0.28, 0.4), p(-0.4, 0.4)])}`;
    case 'actionButtonEnd': return `${P([p(-0.4, -0.4), p(-0.4, 0.4), p(0.2, 0)])} ${P([p(0.28, -0.4), p(0.4, -0.4), p(0.4, 0.4), p(0.28, 0.4)])}`;
    case 'actionButtonHome': return P([p(0, -0.45), p(0.45, -0.02), p(0.32, -0.02), p(0.32, 0.42), p(-0.32, 0.42), p(-0.32, -0.02), p(-0.45, -0.02)]);
    case 'actionButtonInformation': {
      const r = 0.45 * s;
      return `M${f(cx - r)} ${f(cy)} A${f(r)} ${f(r)} 0 1 0 ${f(cx + r)} ${f(cy)} A${f(r)} ${f(r)} 0 1 0 ${f(cx - r)} ${f(cy)} Z M${f(cx - 0.06 * s)} ${f(cy - 0.08 * s)} L${f(cx + 0.06 * s)} ${f(cy - 0.08 * s)} L${f(cx + 0.06 * s)} ${f(cy + 0.3 * s)} L${f(cx - 0.06 * s)} ${f(cy + 0.3 * s)} Z M${f(cx - 0.07 * s)} ${f(cy - 0.25 * s)} A${f(0.07 * s)} ${f(0.07 * s)} 0 1 0 ${f(cx + 0.07 * s)} ${f(cy - 0.25 * s)} A${f(0.07 * s)} ${f(0.07 * s)} 0 1 0 ${f(cx - 0.07 * s)} ${f(cy - 0.25 * s)} Z`;
    }
    case 'actionButtonReturn': return `M${f(cx + 0.38 * s)} ${f(cy - 0.35 * s)} L${f(cx + 0.38 * s)} ${f(cy + 0.1 * s)} Q${f(cx + 0.38 * s)} ${f(cy + 0.4 * s)} ${f(cx + 0.05 * s)} ${f(cy + 0.4 * s)} L${f(cx - 0.15 * s)} ${f(cy + 0.4 * s)} L${f(cx - 0.15 * s)} ${f(cy + 0.52 * s)} L${f(cx - 0.42 * s)} ${f(cy + 0.3 * s)} L${f(cx - 0.15 * s)} ${f(cy + 0.08 * s)} L${f(cx - 0.15 * s)} ${f(cy + 0.2 * s)} L${f(cx + 0.05 * s)} ${f(cy + 0.2 * s)} Q${f(cx + 0.2 * s)} ${f(cy + 0.2 * s)} ${f(cx + 0.2 * s)} ${f(cy + 0.05 * s)} L${f(cx + 0.2 * s)} ${f(cy - 0.35 * s)} Z`;
    case 'actionButtonMovie': return `${P([p(-0.45, -0.25), p(0.15, -0.25), p(0.15, 0.25), p(-0.45, 0.25)])} ${P([p(0.15, -0.05), p(0.45, -0.25), p(0.45, 0.25), p(0.15, 0.05)])}`;
    case 'actionButtonDocument': return `${P([p(-0.32, -0.45), p(0.12, -0.45), p(0.32, -0.25), p(0.32, 0.45), p(-0.32, 0.45)])}`;
    case 'actionButtonSound': return `${P([p(-0.45, -0.15), p(-0.2, -0.15), p(0.1, -0.42), p(0.1, 0.42), p(-0.2, 0.15), p(-0.45, 0.15)])} ${P([p(0.2, -0.05), p(0.45, -0.25), p(0.45, -0.18), p(0.28, -0.02)])} ${P([p(0.2, 0.05), p(0.45, 0.25), p(0.45, 0.18), p(0.28, 0.02)])}`;
    case 'actionButtonHelp': return `M${f(cx - 0.25 * s)} ${f(cy - 0.15 * s)} Q${f(cx - 0.25 * s)} ${f(cy - 0.45 * s)} ${f(cx)} ${f(cy - 0.45 * s)} Q${f(cx + 0.28 * s)} ${f(cy - 0.45 * s)} ${f(cx + 0.28 * s)} ${f(cy - 0.2 * s)} Q${f(cx + 0.28 * s)} ${f(cy)} ${f(cx + 0.08 * s)} ${f(cy + 0.08 * s)} L${f(cx + 0.08 * s)} ${f(cy + 0.2 * s)} L${f(cx - 0.08 * s)} ${f(cy + 0.2 * s)} L${f(cx - 0.08 * s)} ${f(cy - 0.02 * s)} Q${f(cx + 0.12 * s)} ${f(cy - 0.1 * s)} ${f(cx + 0.12 * s)} ${f(cy - 0.2 * s)} Q${f(cx + 0.12 * s)} ${f(cy - 0.3 * s)} ${f(cx)} ${f(cy - 0.3 * s)} Q${f(cx - 0.1 * s)} ${f(cy - 0.3 * s)} ${f(cx - 0.1 * s)} ${f(cy - 0.15 * s)} Z ${P([p(-0.08, 0.3), p(0.08, 0.3), p(0.08, 0.45), p(-0.08, 0.45)])}`;
    default: return '';
  }
}

export function actionButtonGeometry(id, w, h) {
  const b = Math.max(2, Math.min(w, h) * 0.08);
  const d = `M0 0 L${f(w)} 0 L${f(w)} ${f(h)} L0 ${f(h)} Z`;
  const extra = [
    { d: `M0 0 L${f(w)} 0 L${f(w - b)} ${f(b)} L${f(b)} ${f(b)} Z M0 0 L${f(b)} ${f(b)} L${f(b)} ${f(h - b)} L0 ${f(h)} Z`, fill: 'lighten' },
    { d: `M0 ${f(h)} L${f(b)} ${f(h - b)} L${f(w - b)} ${f(h - b)} L${f(w)} ${f(h)} Z M${f(w)} 0 L${f(w)} ${f(h)} L${f(w - b)} ${f(h - b)} L${f(w - b)} ${f(b)} Z`, fill: 'darken' },
  ];
  const g = glyph(id, w / 2, h / 2, Math.min(w, h) - b * 4);
  if (g) extra.push({ d: g, fill: 'shade' });
  return { d, extra, text: { x: b, y: b, w: w - 2 * b, h: h - 2 * b } };
}
