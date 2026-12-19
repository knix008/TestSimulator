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

/**
 * Where a popup window goes. `spec`: its size in logical pixels; `over`: the main window (device pixels), null
 * for the middle of the screen; `mon`: the screen { position, size, scaleFactor, workArea? } (device pixels).
 * Returns { x, y } in device pixels and { width, height } in logical ones (never larger than the work area).
 */
export function popupBox(spec, over, mon) {
  const f = mon.scaleFactor || 1;
  const area = mon.workArea || mon;
  const a = { x: area.position.x, y: area.position.y, w: area.size.width, h: area.size.height };
  const width = Math.min(spec.width, Math.floor(a.w / f)), height = Math.min(spec.height, Math.floor(a.h / f));
  const w = width * f, h = height * f;
  const o = over || { x: a.x, y: a.y, width: a.w, height: a.h };
  const x = Math.max(a.x, Math.min(a.x + a.w - w, o.x + (o.width - w) / 2));
  const y = Math.max(a.y, Math.min(a.y + a.h - h, o.y + (o.height - h) / 2));
  return { x: Math.round(x), y: Math.round(y), width, height };
}
