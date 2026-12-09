// The user's own colour palettes (settings.customPalettes): a name and up to MAX_COLORS colours each.
// They show in the insert library's "My palettes" group (inserted like the built-in palettes) and in
// the colour picker. Pure functions; the settings hold the list.

export const MAX_PALETTES = 40;
export const MAX_COLORS = 12;
export const PALETTE_PREFIX = 'mypalette:';

const HEX = /^#[0-9A-F]{6}$/;

/** A colour as #RRGGBB (from #RGB, #RRGGBB or #RRGGBBAA, with or without '#'), or null. */
export function paletteColor(value) {
  let s = String(value ?? '').trim().toUpperCase();
  if (!s.startsWith('#')) s = `#${s}`;
  if (/^#[0-9A-F]{3}$/.test(s)) s = `#${[...s.slice(1)].map((c) => c + c).join('')}`;
  if (/^#[0-9A-F]{8}$/.test(s)) s = s.slice(0, 7);
  return HEX.test(s) ? s : null;
}

/** One palette cleaned: { id, name, colors }, or null when it has no id or no colour. */
export function cleanPalette(p) {
  if (!p || typeof p !== 'object') return null;
  const id = typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : null;
  const colors = (Array.isArray(p.colors) ? p.colors : []).map(paletteColor).filter(Boolean).slice(0, MAX_COLORS);
  if (!id || !colors.length) return null;
  const name = String(p.name ?? '').trim().slice(0, 40);
  return { id, name, colors };
}

/** The stored list cleaned: valid palettes only, ids unique, at most MAX_PALETTES. */
export function cleanPalettes(list) {
  const seen = new Set();
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const c = cleanPalette(p);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
    if (out.length >= MAX_PALETTES) break;
  }
  return out;
}

/** An id not used in the list. */
export function newPaletteId(list, now = Date.now()) {
  const ids = new Set((list ?? []).map((p) => p.id));
  let n = now;
  while (ids.has(`p${n.toString(36)}`)) n += 1;
  return `p${n.toString(36)}`;
}

/** The list with this palette added (no id or an unknown id: appended) or replaced (same id, same place). */
export function savePalette(list, palette) {
  const all = cleanPalettes(list);
  const id = palette?.id && all.some((p) => p.id === palette.id) ? palette.id : newPaletteId(all);
  const p = cleanPalette({ ...palette, id });
  if (!p) return all;
  const at = all.findIndex((x) => x.id === id);
  if (at >= 0) all[at] = p; else if (all.length < MAX_PALETTES) all.push(p);
  return all;
}

export const removePalette = (list, id) => cleanPalettes(list).filter((p) => p.id !== id);

/** The solid colours of some layers and their children, most used first, at most `limit`. */
export function layerColors(nodes, limit = MAX_COLORS) {
  const counts = new Map();
  const add = (c) => { const hex = paletteColor(c); if (hex) counts.set(hex, (counts.get(hex) ?? 0) + 1); };
  const visit = (n) => {
    for (const p of [...(n?.fills ?? []), ...(n?.strokes ?? [])]) {
      if (p?.visible === false) continue;
      if (p.type === 'solid') add(p.color); else for (const s of p.stops ?? []) add(s.color);
    }
    for (const c of n?.children ?? []) visit(c);
  };
  for (const n of nodes ?? []) visit(n);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => c);
}
