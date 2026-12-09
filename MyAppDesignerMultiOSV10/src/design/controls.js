// Working controls for the prototype player: a layer can be a text field, a toggle (checkbox,
// switch, radio), a slider, a tab bar or a drop-down. The designer picks the kind in the
// Prototype tab; the player keeps each control's value and redraws the layer to match. Values
// can be bound to a variable, so text that shows the variable and conditions that test it follow
// the control. Everything here is pure (state in, state out); the player does the pointer work.
//
// Parts of a control are found by layer name (English or Korean):
//   knob / thumb / handle      the part that slides (switch, slider)
//   fill / progress / active   the part that grows (slider)
//   on / check / checkmark/dot shown only when on (checkbox, radio, tab); "off" only when off
//   box / track                takes the on or off colour (a checkbox's box, a switch's track)
//   indicator / underline      moves under the selected tab
//   value                      text that shows a slider's value
// Instances whose component set has an on/off (or selected) variant switch variants instead.
import { childrenOf, findNode, variantProps } from './model.js';
import { findParentSet } from './resolve.js';
import { resolveVariable, variableById } from './variables.js';

export const CONTROL_KINDS = ['none', 'input', 'toggle', 'slider', 'tabs', 'dropdown'];

const KNOB = /^(knob|thumb|handle|노브|손잡이)/i;
const FILL = /^(fill|progress|active|채움|진행)/i;
const ON = /^(on|check|checked|checkmark|dot|켜짐|체크)$/i;
const OFF = /^(off|꺼짐)$/i;
const INDICATOR = /^(indicator|underline|표시|밑줄)/i;
const VALUE = /^(value|값)$/i;
const BOX = /^(box|track|상자|트랙)/i;
const ON_WORDS = /^(on|true|yes|checked|selected|active|켜짐|선택|선택됨)$/i;
const OFF_WORDS = /^(off|false|no|unchecked|default|inactive|normal|꺼짐|기본)$/i;

/** The control of a layer, or null when it is not one. */
export const controlOf = (node) => (node?.control?.kind && node.control.kind !== 'none' ? node.control : null);

/** A drop-down's choices ("A, B, C" or one per line). */
export const controlOptions = (control) => String(control?.options ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

/** The nearest control in a resolved chain (root → layer), with its index in the chain. */
export function controlInChain(chain) {
  for (let i = chain.length - 1; i >= 0; i--) if (controlOf(chain[i])) return { node: chain[i], index: i };
  return null;
}

/** The first text layer of a layer (itself when it is text). */
export function firstText(node) {
  if (!node) return null;
  if (node.type === 'TEXT') return node;
  for (const c of node.children ?? []) { const found = firstText(c); if (found) return found; }
  return null;
}

/** The tab items of a tab bar: its visible children except the indicator. */
export const tabItems = (node) => (node.children ?? []).filter((c) => c.visible !== false && !INDICATOR.test(c.name ?? ''));

/** A slider's range and step. */
export function sliderRange(control) {
  const min = Number.isFinite(Number(control.min)) ? Number(control.min) : 0;
  let max = Number.isFinite(Number(control.max)) ? Number(control.max) : 100;
  if (max <= min) max = min + 1;
  const step = Number(control.step) > 0 ? Number(control.step) : 1;
  return { min, max, step };
}

/** The slider value at a fraction (0…1) of its track, snapped to the step. */
export function sliderValueAt(control, fraction) {
  const { min, max, step } = sliderRange(control);
  const raw = min + Math.max(0, Math.min(1, fraction)) * (max - min);
  const snapped = Math.round((raw - min) / step) * step + min;
  return Math.round(Math.max(min, Math.min(max, snapped)) * 1e6) / 1e6;
}

/**
 * For an instance: its on and off variants (two variants that differ in one property whose values
 * read as on/off), or null. `isOn` says which one the main component is.
 */
export function variantPair(doc, mainId) {
  const set = mainId ? findParentSet(doc, mainId) : null;
  if (!set) return null;
  const variants = childrenOf(set).filter((c) => c.type === 'COMPONENT');
  const current = variants.find((v) => v.id === mainId);
  if (!current || variants.length < 2) return null;
  const props = variantProps(current.name);
  let fallback = null;
  for (const other of variants) {
    if (other === current) continue;
    const oprops = variantProps(other.name);
    const keys = [...new Set([...Object.keys(props), ...Object.keys(oprops)])].filter((k) => props[k] !== oprops[k]);
    if (keys.length !== 1) continue;
    const a = String(props[keys[0]] ?? ''); const b = String(oprops[keys[0]] ?? '');
    if (ON_WORDS.test(a) || OFF_WORDS.test(b)) return { on: current.id, off: other.id, isOn: true };
    if (ON_WORDS.test(b) || OFF_WORDS.test(a)) return { on: other.id, off: current.id, isOn: false };
    fallback ??= { on: other.id, off: current.id, isOn: false };
  }
  if (!fallback && variants.length === 2) return { on: variants.find((v) => v !== current).id, off: current.id, isOn: false };
  return fallback;
}

/** The main component an instance shows in the player (a changed variant wins). */
const mainOf = (node, state) => state.variants?.[node._ref] ?? node.mainId ?? node._main ?? null;

/** The value a control has before anyone touches it. */
export function initialValue(doc, node, state) {
  const control = controlOf(node);
  switch (control?.kind) {
    case 'input': {
      // A field drawn with its hint as text starts empty.
      const text = firstText(node)?.characters ?? '';
      return control.value !== undefined ? String(control.value) : control.placeholder !== undefined && text === control.placeholder ? '' : text;
    }
    case 'toggle': {
      if (node.type === 'INSTANCE') { const pair = variantPair(doc, node.mainId ?? node._main); if (pair) return pair.isOn; }
      return initialDesign(node);
    }
    case 'slider': {
      const { min, max } = sliderRange(control);
      if (control.value !== undefined && control.value !== '') return Math.max(min, Math.min(max, Number(control.value) || 0));
      const knob = (node.children ?? []).find((c) => KNOB.test(c.name ?? ''));
      if (knob && node.width > knob.width) return sliderValueAt(control, knob.x / (node.width - knob.width));
      return min;
    }
    case 'tabs': {
      const items = tabItems(node);
      const selected = items.findIndex((c) => c.type === 'INSTANCE' && variantPair(doc, mainOf(c, state))?.isOn);
      if (selected >= 0) return selected;
      return designedTab(node);
    }
    case 'dropdown': return firstText(node)?.characters ?? controlOptions(control)[0] ?? '';
    default: return null;
  }
}

/** A control's current value: its bound variable, else what was set, else its initial value. */
export function controlValue(doc, node, state) {
  const control = controlOf(node);
  if (!control) return null;
  if (control.variableId && variableById(doc, control.variableId)) {
    const v = resolveVariable(doc, control.variableId, {}, state.runtime);
    if (v !== undefined && v !== null) return castFor(control.kind, v);
  }
  const stored = state.controls?.[node._ref];
  return stored !== undefined ? stored : initialValue(doc, node, state);
}

const castFor = (kind, v) => {
  if (kind === 'toggle') return v === true || v === 'true' || (typeof v === 'number' && v !== 0);
  if (kind === 'slider' || kind === 'tabs') return Number(v) || 0;
  return String(v);
};

/** A new player state with a control set to a value (the variable and variants follow). */
export function setControlValue(doc, state, node, value) {
  const control = controlOf(node);
  if (!control) return state;
  const v = castFor(control.kind, value);
  const next = { ...state, controls: { ...(state.controls ?? {}), [node._ref]: v }, runtime: { ...state.runtime }, variants: { ...state.variants } };
  const variable = control.variableId ? variableById(doc, control.variableId) : null;
  if (variable) {
    next.runtime[variable.id] = variable.type === 'number' ? Number(v) || 0
      : variable.type === 'boolean' ? Boolean(v)
        : control.kind === 'tabs' && variable.type === 'string' ? String(tabItems(node)[v]?.name ?? v)
          : String(v);
  }
  if (control.kind === 'toggle' && node.type === 'INSTANCE') {
    const pair = variantPair(doc, node.mainId ?? node._main);
    if (pair) next.variants[node._ref] = v ? pair.on : pair.off;
  }
  if (control.kind === 'tabs') {
    tabItems(node).forEach((item, i) => {
      if (item.type !== 'INSTANCE') return;
      const pair = variantPair(doc, item.mainId ?? item._main);
      if (pair) next.variants[item._ref] = i === v ? pair.on : pair.off;
    });
  }
  return next;
}

/**
 * The resolved tree drawn the way its controls' values say: field text, switch knobs, slider
 * thumbs and fills, the selected tab and its panel, the chosen drop-down item. `editing` is the
 * ref of the field being typed in (its text is hidden; the player shows a real input there).
 */
export function applyControls(doc, root, state, { editing = null } = {}) {
  const visit = (node) => {
    if (!node) return node;
    let out = node.children ? { ...node, children: node.children.map(visit) } : node;
    const control = controlOf(node);
    if (control) out = drawControl(doc, out, control, controlValue(doc, node, state), editing === node._ref);
    return out;
  };
  const drawn = visit(root);
  return showPanels(doc, drawn, state);
}

function drawControl(doc, node, control, value, editing) {
  switch (control.kind) {
    case 'input': {
      const shown = editing ? '' : value === '' ? String(control.placeholder ?? '') : control.password ? '•'.repeat(String(value).length) : String(value);
      // Typed text is darker than a hint drawn in grey.
      const typed = value !== '' && control.placeholder !== undefined && firstText(node)?.characters === control.placeholder;
      return replaceText(node, firstText(node), (t) => ({ ...t, characters: shown, spans: undefined, ...(typed ? { fills: [{ type: 'solid', color: typedColor(control), opacity: 1, visible: true }] } : {}) }));
    }
    case 'toggle': {
      const on = Boolean(value);
      if (node.type === 'INSTANCE' && variantPair(doc, node.mainId ?? node._main)) return node;
      const designedOn = initialDesign(node);
      const color = on === designedOn ? null : on ? control.onColor ?? '#0D99FF' : control.offColor ?? '#C7C7CC';
      // The box or track takes the colour: a named part, else the control itself.
      const hasBox = Boolean(findNamed(node, BOX));
      const paint = (n) => {
        let out = n;
        if (color && (BOX.test(n.name ?? '') || (!hasBox && n === node))) out = recolor(out, color, on);
        return out;
      };
      const visit = (n, parent) => {
        const name = n.name ?? '';
        let out = n === node ? n : ON.test(name) ? { ...n, visible: on } : OFF.test(name) ? { ...n, visible: !on } : n;
        if (n !== node && KNOB.test(name) && parent) {
          const inset = designedOn ? parent.width - n.x - n.width : n.x;
          out = { ...out, x: on ? parent.width - n.width - inset : inset };
        }
        out = paint(out);
        return out.children && !KNOB.test(name) ? { ...out, children: out.children.map((c) => visit(c, n)) } : out;
      };
      return visit(node, null);
    }
    case 'slider': {
      const { min, max } = sliderRange(control);
      const f = (Number(value) - min) / (max - min);
      const kids = (node.children ?? []).map((c) => {
        const name = c.name ?? '';
        if (KNOB.test(name)) return { ...c, x: f * Math.max(0, node.width - c.width) };
        if (FILL.test(name)) return { ...c, width: Math.max(0, f * (node.width - c.x)) };
        if (VALUE.test(name) && c.type === 'TEXT') return { ...c, characters: formatNumber(value), spans: undefined };
        return c;
      });
      return node.children ? { ...node, children: kids } : node;
    }
    case 'tabs': {
      const items = tabItems(node);
      const index = Number(value);
      const selected = items[index] ?? items[0];
      // The tab drawn as chosen lends its look to the chosen one, another tab its look to the rest.
      const design = designedTab(node);
      const lookOn = items[design]; const lookOff = items.find((_, i) => i !== design);
      const same = !lookOff || (lookKey(lookOn) === lookKey(lookOff) && !items.some((c) => findNamed(c, ON)));
      const indicator = (node.children ?? []).find((c) => INDICATOR.test(c.name ?? ''));
      const kids = (node.children ?? []).map((c) => {
        if (c === indicator && selected) {
          const inset = lookOn ? indicator.x - lookOn.x : 0;
          const w = lookOn && indicator.width < lookOn.width ? indicator.width : selected.width;
          return { ...c, x: selected.x + (lookOn && indicator.width < lookOn.width ? inset + (selected.width - lookOn.width) / 2 : 0), width: w };
        }
        const i = items.indexOf(c);
        if (i < 0 || (c.type === 'INSTANCE' && variantPair(doc, c.mainId ?? c._main))) return c;
        const chosen = i === index;
        if (same) return chosen ? c : { ...c, opacity: Math.min(c.opacity ?? 1, 0.5) };
        return lendLook(c, chosen ? lookOn : lookOff, chosen);
      });
      return { ...node, children: kids };
    }
    case 'dropdown': return replaceText(node, firstText(node), (t) => ({ ...t, characters: String(value ?? ''), spans: undefined }));
    default: return node;
  }
}

/** The colour of typed text in a field whose hint is drawn as its text. */
export const typedColor = (control) => control?.textColor ?? '#1E1E1E';

/** The first layer under a layer whose name matches, with its parent. */
function findNamed(node, re, parent = null) {
  for (const c of node.children ?? []) {
    if (re.test(c.name ?? '')) return { node: c, parent: node };
    const deeper = findNamed(c, re, node);
    if (deeper) return deeper;
  }
  return null;
}

/** Was the toggle drawn in its on state? (Its knob sits right, or its on part shows.) */
function initialDesign(node) {
  if (node.control?.value !== undefined) return node.control.value === true || node.control.value === 'true';
  const knob = findNamed(node, KNOB);
  if (knob) return knob.node.x + knob.node.width / 2 > knob.parent.width / 2;
  const on = findNamed(node, ON);
  return on ? on.node.visible !== false : false;
}

/** A layer filled with the on or off colour (turning on drops the outline of an empty box). */
const recolor = (node, color, on) => {
  const i = (node.fills ?? []).findIndex((p) => p.type === 'solid' && p.visible !== false);
  const fills = i < 0 ? [{ type: 'solid', color, opacity: 1, visible: true }] : node.fills.map((p, k) => (k === i ? { ...p, color } : p));
  if (on) return { ...node, fills, strokes: [] };
  // A box that turns white needs an outline to show.
  if (!node.strokes?.length && isLight(color)) return { ...node, fills, strokes: [{ type: 'solid', color: '#8E8E93', opacity: 1, visible: true }], strokeWeight: node.strokeWeight || 1.5 };
  return { ...node, fills };
};

const isLight = (hex) => {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex));
  if (!m) return false;
  const v = parseInt(m[1], 16);
  return ((v >> 16) & 255) + ((v >> 8) & 255) + (v & 255) > 690;
};

/** The tab drawn as chosen: one whose on part shows, else the control's starting value. */
function designedTab(node) {
  const items = tabItems(node);
  const withOn = items.findIndex((c) => { const on = findNamed(c, ON); return on && on.node.visible !== false; });
  if (withOn >= 0) return withOn;
  return Math.max(0, Math.min(items.length - 1, Number(node.control?.value) || 0));
}

const lookKey = (n) => JSON.stringify([n?.fills, n?.strokes, n?.effects, firstText(n)?.fills, firstText(n)?.fontWeight]);

/**
 * A tab item with the look of another: fills, outlines, shadows and text weight, layer by layer
 * (the two are matched by position), and on/off parts shown for the chosen tab only.
 */
function lendLook(item, look, chosen) {
  if (!look) return item;
  const visit = (n, l, top) => {
    let out = n;
    if (l) {
      out = { ...out, fills: l.fills, strokes: l.strokes, strokeWeight: l.strokeWeight, effects: l.effects };
      if (n.type === 'TEXT' && l.type === 'TEXT') out.fontWeight = l.fontWeight;
    }
    if (!top && ON.test(n.name ?? '')) out = { ...out, visible: chosen };
    else if (!top && OFF.test(n.name ?? '')) out = { ...out, visible: !chosen };
    if (!out.children) return out;
    return { ...out, children: out.children.map((c, i) => visit(c, l?.children?.[i]?.type === c.type ? l.children[i] : null, false)) };
  };
  return visit(item, look, true);
}

function replaceText(node, text, fn) {
  if (!text) return node;
  if (node === text || node._ref === text._ref) return fn(node);
  return node.children ? { ...node, children: node.children.map((c) => replaceText(c, text, fn)) } : node;
}

const formatNumber = (v) => {
  const n = Number(v);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
};

/** Tab bars with panels: only the panel of the selected tab shows. */
function showPanels(doc, root, state) {
  const panels = new Map();
  const find = (n) => {
    const control = controlOf(n);
    if (control?.kind === 'tabs' && control.panelsId) panels.set(control.panelsId, Number(controlValue(doc, n, state)) || 0);
    for (const c of n.children ?? []) find(c);
  };
  find(root);
  if (!panels.size) return root;
  const visit = (n) => {
    const key = panels.has(n._ref) ? n._ref : panels.has(n.id) ? n.id : null;
    let out = n.children ? { ...n, children: n.children.map(visit) } : n;
    if (key !== null) {
      const index = panels.get(key);
      out = { ...out, children: (out.children ?? []).map((c, i) => ({ ...c, visible: i === index })) };
    }
    return out;
  };
  return visit(root);
}

/** For the right panel: the layers under the same screen that could hold tab panels. */
export function panelCandidates(doc, screenId, selfId) {
  const screen = findNode(doc, screenId);
  const out = [];
  const visit = (n) => {
    for (const c of n.children ?? []) {
      if (c.id !== selfId && (c.children?.length ?? 0) > 1 && c.type !== 'INSTANCE') out.push({ id: c.id, name: c.name });
      if (c.type !== 'INSTANCE') visit(c);
    }
  };
  if (screen) visit(screen);
  return out;
}
