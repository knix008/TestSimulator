// What a tool makes its elements with: the properties the right panel shows while the tool is in use.
// They are kept in the settings ({ text: { size: 48 }, shape: { fill: … } … }, only what differs from
// the defaults), so a tool keeps them until they are changed. Lengths are for a page whose shorter
// side is 1080 px: a larger page gets larger text and lines.
import { clone } from '../design/model.js';

const LINE = { stroke: '#1f2430', strokeWidth: 6, dash: 'solid', startCap: 'none', endCap: 'none', curve: 'straight', opacity: 1, shadow: null };

export const TOOL_DEFAULTS = {
  text: { font: '', size: 40, color: '#1f2430', bold: false, italic: false, underline: false, strike: false, align: 'left', list: 'none', case: 'none', lineHeight: 1.3, letterSpacing: 0, curve: 0, effect: { kind: 'none' }, opacity: 1, shadow: null },
  shape: { fill: '#8b5cf6', stroke: '', strokeWidth: 0, dash: 'solid', radius: 0, font: '', size: 32, color: '#ffffff', bold: false, italic: false, align: 'center', valign: 'middle', opacity: 1, shadow: null },
  sticky: { fill: '#fef08a', stroke: '', strokeWidth: 0, dash: 'solid', radius: 0, font: '', size: 32, color: '#1f2937', bold: false, italic: false, align: 'center', valign: 'middle', opacity: 1, shadow: { x: 0, y: 6, blur: 18, color: 'rgba(0,0,0,0.22)' } },
  line: LINE,
  arrow: { ...LINE, endCap: 'arrow' },
  frame: { mask: 'rect', radius: 0, stroke: '', strokeWidth: 0, opacity: 1, shadow: null },
};

/** The type of element a tool's properties are for. */
const ELEMENT = { text: 'text', shape: 'shape', sticky: 'shape', line: 'line', arrow: 'line', frame: 'frame' };
const LENGTHS = ['size', 'strokeWidth', 'radius'];
const SHADOW_LENGTHS = ['x', 'y', 'blur'];
const r2 = (n) => Math.round(n * 100) / 100;

/** The set of properties a tool uses ('shape:star' → 'shape'), or null when it makes no element. */
export const toolKey = (tool) => { const key = String(tool).split(':')[0]; return Object.hasOwn(TOOL_DEFAULTS, key) ? key : null; };

function scaled(props, k) {
  const out = clone(props);
  for (const key of LENGTHS) if (typeof out[key] === 'number') out[key] = r2(out[key] * k);
  if (out.shadow) for (const key of SHADOW_LENGTHS) out.shadow[key] = r2((out.shadow[key] ?? 0) * k);
  return out;
}

/** The properties of a new element of `tool` on a page of scale `k`. */
export function toolProps(tool, saved = {}, k = 1) {
  const key = toolKey(tool);
  if (!key) return {};
  const props = scaled({ ...TOOL_DEFAULTS[key], ...(saved[key] ?? {}) }, k);
  if (tool === 'text' || key === 'sticky' || key === 'shape') props.size = Math.max(4, Math.round(props.size));
  // On a small page an untouched line still shows.
  if (ELEMENT[key] === 'line' && saved[key]?.strokeWidth === undefined) props.strokeWidth = Math.max(2, props.strokeWidth);
  if (key === 'shape') { props.shape = tool.slice(6); if (props.shape === 'roundrect' && !props.radius) props.radius = r2(24 * k); }
  if (key === 'sticky') props.shape = 'rect';
  return props;
}

/** The tool's properties as an element, for the panel that edits them. */
export const toolElement = (tool, saved, k) => { const key = toolKey(tool); return key ? { id: 'tool', type: ELEMENT[key], tool: true, text: '', src: '', ...toolProps(tool, saved, k) } : null; };

/** `saved` with one property changed ('effect.kind', 'shadow' on or off …), as the panel sets it. */
export function withToolProp(saved, tool, path, value, k = 1) {
  const key = toolKey(tool);
  const top = path.split('.')[0];
  if (!key || !Object.hasOwn(TOOL_DEFAULTS[key], top)) return saved;
  const props = toolProps(tool, saved, k);
  let set = value;
  if (path === 'opacity') set = Number(value) / 100;
  if (path === 'shadow') set = value ? { x: 0, y: 8 * k, blur: 18 * k, color: 'rgba(0,0,0,0.3)' } : null;
  const parts = path.split('.');
  let at = props;
  for (const part of parts.slice(0, -1)) { if (at[part] === null || typeof at[part] !== 'object') at[part] = {}; at = at[part]; }
  at[parts.at(-1)] = set;
  const back = scaled({ [top]: props[top] }, 1 / k)[top];
  return { ...saved, [key]: { ...(saved[key] ?? {}), [top]: back } };
}

/** What a settings file holds, with only the properties the tools have, of the right kind. */
export function normalizeToolProps(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, defaults] of Object.entries(TOOL_DEFAULTS)) {
    const kept = {};
    for (const [prop, base] of Object.entries(defaults)) {
      const value = raw[key]?.[prop];
      if (value === undefined) continue;
      const gradient = prop === 'fill' && Array.isArray(value?.stops);
      const object = value !== null && typeof value === 'object' && !Array.isArray(value);
      if (prop === 'shadow' ? value === null || object : prop === 'effect' ? object : gradient || (typeof value === typeof base && (typeof value !== 'number' || Number.isFinite(value)))) kept[prop] = clone(value);
    }
    if (Object.keys(kept).length) out[key] = kept;
  }
  return out;
}
