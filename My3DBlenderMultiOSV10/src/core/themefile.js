// Colour themes as files: our own (JSON) and the XML ones of the program this one follows, of which the colours that have a counterpart here are taken.
// Both are read as data. What a file does not say stays as in the standard theme of its brightness.
import { THEMES, THEME_TOKENS } from './themes.js';

export const THEME_FORMAT = 'my3d.theme';
const KEYS = THEME_TOKENS.map((x) => x.key);
const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, k) => hex(rgb(a).map((x, i) => x + (rgb(b)[i] - x) * k));
/** How bright a colour is, 0 to 1. */
const bright = (s) => { const [r, g, b] = rgb(s).map((x) => { const c = x / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [bright(a), bright(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const nameFrom = (file) => String(file ?? '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/_/g, ' ').trim().slice(0, 60);
const standard = (mode) => THEMES.find((x) => x.mode === mode);

/** The attributes of an XML text by the path of their element: 'a/b/c' → { name: value }. Of several elements at one path the first counts. */
function attributes(text) {
  if (/<!(DOCTYPE|ENTITY)/i.test(text)) throw new Error('This theme file holds definitions, which are not read');
  const out = new Map();
  const at = [];
  for (const [, shut, name, inside, alone] of text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    if (shut) { if (at.pop() !== name) throw new Error('This theme file is broken'); continue; }
    at.push(name);
    const path = at.join('/');
    if (!out.has(path)) out.set(path, Object.fromEntries([...inside.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, k, a, b]) => [k, a ?? b])));
    if (alone) at.pop();
  }
  if (at.length) throw new Error('This theme file is broken');
  return out;
}

const UI = 'bpy/Theme/user_interface/ThemeUserInterface';
const SIDE = 'bpy/Theme/properties/ThemeProperties/space/ThemeSpaceGeneric';
const VIEW = 'bpy/Theme/view_3d/ThemeView3D';
const GRADIENT = `${VIEW}/space/ThemeSpaceGradient/gradients/ThemeGradientColors`;
/** Our colour ← where it is there, the first that is found. */
const FROM = {
  bg: [[`bpy/Theme/topbar/ThemeTopBar/space/ThemeSpaceGeneric`, 'header'], [`bpy/Theme/topbar/ThemeTopBar/space/ThemeSpaceGeneric`, 'back'], [UI, 'editor_border']],
  panel: [[SIDE, 'back']], panelAlt: [[`bpy/Theme/outliner/ThemeOutliner/space/ThemeSpaceGeneric`, 'back'], [SIDE, 'header']],
  line: [[`${UI}/wcol_tool/ThemeWidgetColors`, 'outline'], [UI, 'editor_outline']], text: [[SIDE, 'button_text'], [SIDE, 'text']],
  accent: [[`${UI}/wcol_tool/ThemeWidgetColors`, 'inner_sel']], button: [[`${UI}/wcol_tool/ThemeWidgetColors`, 'inner']], danger: [[`${UI}/wcol_state/ThemeWidgetStateColors`, 'error']],
  viewportA: [[GRADIENT, 'high_gradient']], viewportB: [[GRADIENT, 'gradient']], gridMajor: [[VIEW, 'grid']],
};

function fromXml(text, file) {
  const all = attributes(text);
  if (!all.has('bpy/Theme')) throw new Error('There is no theme in this file');
  const got = {};
  let thin = 1;
  for (const [key, places] of Object.entries(FROM)) for (const [path, name] of places) {
    const v = all.get(path)?.[name];
    if (!v || !HEX.test(v)) continue;
    // Seen through: a colour that is not there at all says nothing.
    const alpha = v.length === 9 ? parseInt(v.slice(7), 16) / 255 : 1;
    if (!alpha) continue;
    got[key] = v.slice(0, 7).toLowerCase();
    if (key === 'gridMajor') thin = alpha;
    break;
  }
  if (/^(SINGLE_COLOR)$/.test(all.get(GRADIENT)?.background_type ?? '') && got.viewportA) got.viewportB = got.viewportA;
  const mode = got.panel && bright(got.panel) > 0.3 ? 'light' : 'dark';
  const taken = Object.keys(got);
  const colors = { ...standard(mode).colors, ...got };
  if (!got.text || contrast(colors.text, colors.panel) < 3) colors.text = contrast('#ffffff', colors.panel) > contrast('#000000', colors.panel) ? '#f0f0f0' : '#101010';
  // Quiet text and the fine grid lines lie between two colours that the file has.
  if (got.panel) colors.muted = mix(colors.text, colors.panel, 0.35);
  if (got.gridMajor) { const over = got.viewportA ?? colors.viewportA; colors.gridMajor = mix(over, got.gridMajor, thin); colors.gridMinor = mix(over, got.gridMajor, thin * 0.5); }
  return { name: nameFrom(file) || 'Theme', mode, colors, taken };
}

/** Reads a theme file: { name, mode, colors, taken } — `taken`: the colours that came from the file. Throws when it is none. */
export function readTheme(text, file = '') {
  if (text.length > 4e6) throw new Error('This file is too large for a theme');
  const body = text.replace(/^\ufeff/, '').trim();
  if (body.startsWith('<')) return fromXml(body, file);
  let data;
  try { data = JSON.parse(body); } catch { throw new Error('This is not a theme file'); }
  if (data?.format !== THEME_FORMAT || typeof data.colors !== 'object' || !data.colors) throw new Error('This is not a theme file');
  const taken = KEYS.filter((k) => typeof data.colors[k] === 'string' && /^#[0-9a-f]{6}$/i.test(data.colors[k]));
  if (!taken.length) throw new Error('This theme file holds no colors');
  const mode = data.mode === 'light' ? 'light' : 'dark';
  return { name: (typeof data.name === 'string' && data.name.trim().slice(0, 60)) || nameFrom(file) || 'Theme', mode, colors: { ...standard(mode).colors, ...Object.fromEntries(taken.map((k) => [k, data.colors[k].toLowerCase()])) }, taken };
}
export const writeTheme = ({ name, mode, colors }) => JSON.stringify({ format: THEME_FORMAT, version: 1, name, mode, colors: Object.fromEntries(KEYS.map((k) => [k, colors[k]])) }, null, 1);
