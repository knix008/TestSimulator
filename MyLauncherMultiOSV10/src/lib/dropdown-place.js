// Where a drop-down window goes (no Tauri imports: unit-tested in test/core.test.mjs).
/** Places a w × h box under (or above) the anchor inside the work area. All values in logical pixels. */
export function placeDropdown(anchor, size, area, gap = 2, margin = 4) {
  const w = Math.min(size.width, area.right - area.left - 2 * margin);
  const h = Math.min(size.height, area.bottom - area.top - 2 * margin);
  const x = Math.max(area.left + margin, Math.min(anchor.left, area.right - margin - w));
  let y = anchor.bottom + gap;
  if (y + h > area.bottom - margin) {
    const above = anchor.top - gap - h;
    y = above >= area.top + margin ? above : Math.max(area.top + margin, area.bottom - margin - h);
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

