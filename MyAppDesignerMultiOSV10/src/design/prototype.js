// Prototyping: interactions on layers (trigger → actions with a transition), flows (starting points)
// and the player's state machine (screens, history, overlays, variables, changed variants, scroll).
// The player UI draws the state; this module only decides what happens.
import { childrenOf, findNode, FRAME_LIKE, locate, newId, pageById, variantProps, walk } from './model.js';
import { evaluateCondition, resolveVariable, variableById } from './variables.js';
import { findParentSet } from './resolve.js';

export const TRIGGERS = ['click', 'doubleClick', 'drag', 'hover', 'press', 'mouseEnter', 'mouseLeave', 'mouseDown', 'mouseUp', 'keyDown', 'afterDelay', 'swipeLeft', 'swipeRight', 'swipeUp', 'swipeDown', 'change'];
export const ACTIONS = ['navigate', 'changeTo', 'back', 'scrollTo', 'openOverlay', 'swapOverlay', 'closeOverlay', 'openUrl', 'setVariable', 'conditional'];
export const TRANSITIONS = ['instant', 'dissolve', 'smartAnimate', 'moveIn', 'moveOut', 'push', 'slideIn', 'slideOut'];
export const DIRECTIONS = ['left', 'right', 'top', 'bottom'];
export const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeInBack', 'easeOutBack', 'easeInOutBack', 'gentle', 'quick', 'bouncy', 'slow'];
export const OVERLAY_POSITIONS = ['center', 'topLeft', 'topCenter', 'topRight', 'bottomLeft', 'bottomCenter', 'bottomRight', 'manual'];

export const DEVICES = {
  none: null,
  iphone15: { name: 'iPhone 15', width: 393, height: 852, radius: 55 },
  iphoneSE: { name: 'iPhone SE', width: 375, height: 667, radius: 0 },
  pixel8: { name: 'Android Large', width: 412, height: 915, radius: 36 },
  ipad: { name: 'iPad Pro 11"', width: 834, height: 1194, radius: 18 },
  desktop: { name: 'Desktop', width: 1440, height: 1024, radius: 0 },
  macbook: { name: 'Laptop', width: 1280, height: 832, radius: 10 },
  watch: { name: 'Watch 45mm', width: 198, height: 242, radius: 40 },
};

/** Frame presets for the Frame tool (also the device list of the player). */
export const FRAME_PRESETS = [
  { group: 'Phone', items: [['iPhone 16 Pro Max', 440, 956], ['iPhone 16 Pro', 402, 874], ['iPhone 16', 393, 852], ['iPhone 15 Pro Max', 430, 932], ['iPhone SE', 320, 568], ['Android Compact', 412, 917], ['Android Medium', 700, 840], ['Android Small', 360, 800], ['Foldable', 673, 841]] },
  { group: 'Tablet', items: [['iPad mini 8.3', 744, 1133], ['iPad Pro 11"', 834, 1194], ['iPad Pro 12.9"', 1024, 1366], ['Surface Pro 8', 1440, 960], ['Android Expanded', 1280, 800], ['Android Tablet', 800, 1280]] },
  { group: 'Desktop', items: [['MacBook Air', 1280, 832], ['MacBook Pro 14"', 1512, 982], ['Desktop', 1440, 1024], ['Wireframe', 1440, 1024], ['TV', 1280, 720], ['Laptop', 1366, 768], ['Ultrawide', 2560, 1080]] },
  { group: 'Presentation', items: [['Slide 16:9', 1920, 1080], ['Slide 4:3', 1024, 768], ['Slide 16:10', 1920, 1200]] },
  { group: 'Watch', items: [['Apple Watch 45mm', 198, 242], ['Apple Watch 41mm', 176, 215], ['Round watch', 227, 227]] },
  { group: 'Paper', items: [['A4', 595, 842], ['A5', 420, 595], ['A6', 297, 420], ['Letter', 612, 792], ['Tabloid', 792, 1224]] },
  { group: 'Social media', items: [['Instagram post', 1080, 1350], ['Instagram story', 1080, 1920], ['Facebook post', 1200, 630], ['Facebook cover', 820, 312], ['LinkedIn post', 1200, 1200], ['X post', 1200, 675], ['YouTube thumbnail', 1280, 720]] },
];

export function createInteraction(trigger = 'click', action = {}) {
  return {
    id: newId('i'),
    trigger: { type: trigger, delay: trigger === 'afterDelay' ? 800 : 0, key: '' },
    actions: [{ type: 'navigate', destinationId: null, transition: defaultTransition(), resetScroll: true, ...action }],
  };
}

export const defaultTransition = () => ({ type: 'instant', direction: 'left', easing: 'easeOut', duration: 300 });

/** Screens a prototype can show: top-level frames of a page. */
export const topFrames = (page) => (page?.children ?? []).filter((n) => FRAME_LIKE.has(n.type) && n.type !== 'SECTION').concat((page?.children ?? []).filter((n) => n.type === 'SECTION').flatMap((s) => childrenOf(s).filter((c) => FRAME_LIKE.has(c.type))));

/** Adds a flow starting point. */
export function addFlow(page, frameId, name = null) {
  page.flows = page.flows ?? [];
  const flow = { id: newId('f'), name: name ?? `Flow ${page.flows.length + 1}`, startId: frameId, description: '' };
  page.flows.push(flow);
  return flow;
}

/** Every link drawn on the canvas in prototype mode: { from (layer id), to (frame id), interaction, action }. */
export function connections(page) {
  const list = [];
  walk(page, (n) => {
    for (const interaction of n.interactions ?? []) {
      const visit = (actions) => {
        for (const action of actions ?? []) {
          if (action.destinationId) list.push({ from: n.id, to: action.destinationId, interaction, action });
          if (action.type === 'back') list.push({ from: n.id, to: null, interaction, action });
          if (action.type === 'conditional') { visit(action.then); visit(action.else); }
        }
      };
      visit(interaction.actions);
    }
  });
  return list;
}

/** Removes links to a layer that no longer exists. */
export function pruneLinks(doc) {
  walk(doc, (n) => {
    for (const interaction of n.interactions ?? []) for (const action of interaction.actions ?? []) if (action.destinationId && !findNode(doc, action.destinationId)) action.destinationId = null;
  });
}

// ───────────────────────── expressions (Set variable)

/**
 * Evaluates an expression for Set variable: numbers, "strings", true/false, variables by name in
 * braces ({Count}), + − × ÷ %, comparisons, && || !, and parentheses. Unknown names are empty.
 */
export function evaluateExpression(doc, text, modes = {}, runtime = null) {
  if (typeof text !== 'string') return text;
  const tokens = tokenize(text);
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const lookup = (name) => {
    const v = Object.values(doc.variables?.vars ?? {}).find((x) => x.name === name || x.id === name || x.name.split('/').pop() === name);
    return v ? resolveVariable(doc, v.id, modes, runtime) : '';
  };
  const primary = () => {
    const t = take();
    if (!t) return '';
    if (t.kind === 'num') return t.value;
    if (t.kind === 'str') return t.value;
    if (t.kind === 'var') return lookup(t.value);
    if (t.kind === 'word') return t.value === 'true' ? true : t.value === 'false' ? false : t.value;
    if (t.value === '(') { const v = or(); if (peek()?.value === ')') take(); return v; }
    if (t.value === '!') return !truthy(primary());
    if (t.value === '-') return -Number(primary());
    return '';
  };
  const mul = () => { let v = primary(); while (['*', '/', '%', '×', '÷'].includes(peek()?.value)) { const op = take().value; const r = Number(primary()); v = op === '*' || op === '×' ? Number(v) * r : op === '%' ? Number(v) % r : r ? Number(v) / r : 0; } return v; };
  const add = () => { let v = mul(); while (['+', '-'].includes(peek()?.value)) { const op = take().value; const r = mul(); v = op === '+' ? (typeof v === 'number' && typeof r === 'number' ? v + r : `${v}${r}`) : Number(v) - Number(r); } return v; };
  const cmp = () => {
    let v = add();
    while (['==', '!=', '>', '<', '>=', '<='].includes(peek()?.value)) {
      const op = take().value; const r = add();
      const nv = Number(v); const nr = Number(r);
      v = op === '==' ? String(v) === String(r) : op === '!=' ? String(v) !== String(r) : op === '>' ? nv > nr : op === '<' ? nv < nr : op === '>=' ? nv >= nr : nv <= nr;
    }
    return v;
  };
  const and = () => { let v = cmp(); while (peek()?.value === '&&') { take(); const r = cmp(); v = truthy(v) && truthy(r); } return v; };
  const or = () => { let v = and(); while (peek()?.value === '||') { take(); const r = and(); v = truthy(v) || truthy(r); } return v; };
  const value = or();
  return typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value;
}

const truthy = (v) => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && v !== '' && v !== 'false');

function tokenize(text) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\{([^}]*)\}|(==|!=|>=|<=|&&|\|\||[-+*/%×÷()<>!])|([A-Za-z_][\w./ ]*\w|[A-Za-z_]))/gy;
  let m;
  while (re.lastIndex < text.length && (m = re.exec(text))) {
    if (m[1] !== undefined) out.push({ kind: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ kind: 'str', value: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'str', value: m[3] });
    else if (m[4] !== undefined) out.push({ kind: 'var', value: m[4].trim() });
    else if (m[5] !== undefined) out.push({ kind: 'op', value: m[5] });
    else if (m[6] !== undefined) out.push({ kind: 'word', value: m[6] });
    else break;
  }
  return out;
}

// ───────────────────────── the player

/** A new player state: the screen, history, overlays, variable values, changed variants, scroll. */
export function createPlayer(doc, pageId, startId = null) {
  const page = pageById(doc, pageId) ?? doc.pages[0];
  const frames = topFrames(page);
  const start = startId ?? page.flows?.[0]?.startId ?? frames[0]?.id ?? null;
  return { pageId: page.id, screen: start, history: [], overlays: [], runtime: {}, variants: {}, scroll: {}, controls: {}, hover: null, pressed: null, transition: null, url: null };
}

/**
 * Runs an interaction's actions on a state. Returns the new state; `state.transition` says how to
 * animate ({ type, direction, easing, duration, from, to, overlay }), `state.url` a link to open.
 * `sourceRef` is the resolved layer that triggered it (for Change to on instances).
 */
export function runActions(doc, state, actions, sourceRef = null, modes = {}) {
  let next = { ...state, history: [...state.history], overlays: [...state.overlays], runtime: { ...state.runtime }, variants: { ...state.variants }, scroll: { ...state.scroll }, controls: { ...(state.controls ?? {}) }, transition: null, url: null };
  for (const action of actions ?? []) next = runAction(doc, next, action, sourceRef, modes);
  return next;
}

function runAction(doc, state, action, sourceRef, modes) {
  const transition = { ...defaultTransition(), ...(action.transition ?? {}) };
  // Then / else steps picked in the panel are just a destination: they navigate.
  switch (action.type ?? (action.destinationId ? 'navigate' : '')) {
    case 'navigate': {
      if (!action.destinationId || !findNode(doc, action.destinationId)) return state;
      if (state.overlays.length) state.overlays = [];
      state.history.push(state.screen);
      state.transition = { ...transition, from: state.screen, to: action.destinationId };
      state.screen = action.destinationId;
      if (action.resetScroll !== false) delete state.scroll[action.destinationId];
      return state;
    }
    case 'back': {
      if (state.overlays.length) { const closed = state.overlays.pop(); state.transition = { ...transition, type: 'dissolve', overlay: closed.frameId, closing: true }; return state; }
      const prev = state.history.pop();
      if (!prev) return state;
      state.transition = { ...transition, from: state.screen, to: prev, back: true };
      state.screen = prev;
      return state;
    }
    case 'openOverlay': case 'swapOverlay': {
      if (!action.destinationId) return state;
      const overlay = { frameId: action.destinationId, position: action.overlay?.position ?? 'center', x: action.overlay?.x ?? 0, y: action.overlay?.y ?? 0, closeOnOutside: action.overlay?.closeOnOutside !== false, background: action.overlay?.background ?? null };
      if (action.type === 'swapOverlay' && state.overlays.length) state.overlays[state.overlays.length - 1] = overlay;
      else state.overlays.push(overlay);
      state.transition = { ...transition, overlay: overlay.frameId };
      return state;
    }
    case 'closeOverlay': {
      const closed = state.overlays.pop();
      if (closed) state.transition = { ...transition, overlay: closed.frameId, closing: true };
      return state;
    }
    case 'scrollTo': {
      if (action.destinationId) state.transition = { ...transition, scrollTo: action.destinationId };
      return state;
    }
    case 'openUrl': {
      state.url = { href: String(action.url ?? ''), newTab: action.newTab !== false };
      return state;
    }
    case 'setVariable': {
      const v = variableById(doc, action.variableId);
      if (!v) return state;
      let value = evaluateExpression(doc, action.value ?? '', modes, state.runtime);
      if (v.type === 'number') value = Number(value) || 0;
      else if (v.type === 'boolean') value = action.value === 'toggle' ? !resolveVariable(doc, v.id, modes, state.runtime) : truthy(value);
      else if (v.type === 'color') value = String(value);
      else value = String(value);
      state.runtime[v.id] = value;
      return state;
    }
    case 'conditional': {
      const ok = conditionHolds(doc, action.condition, modes, state.runtime);
      let s = state;
      for (const a of (ok ? action.then : action.else) ?? []) s = runAction(doc, s, a, sourceRef, modes);
      return s;
    }
    case 'changeTo': {
      // Switch the instance (the trigger or its nearest instance) to another variant.
      if (!sourceRef || !action.destinationId) return state;
      const key = action.targetRef ?? sourceRef;
      state.variants[key] = action.destinationId;
      state.transition = { ...transition, changeVariant: key };
      return state;
    }
    default: return state;
  }
}

/** A condition: either an expression string or { variableId, op, value }. */
export function conditionHolds(doc, condition, modes, runtime) {
  if (!condition) return true;
  if (typeof condition === 'string') return truthy(evaluateExpression(doc, condition, modes, runtime));
  if (condition.expression) return truthy(evaluateExpression(doc, condition.expression, modes, runtime));
  return evaluateCondition(doc, condition, modes, runtime);
}

/**
 * The interactions of a resolved layer for an event, the layer itself first then its ancestors
 * (a click on a label runs its button's interaction).
 */
export function interactionsFor(resolvedChain, triggerType, key = '') {
  for (let i = resolvedChain.length - 1; i >= 0; i--) {
    const layer = resolvedChain[i];
    const found = (layer.interactions ?? []).filter((it) => it.trigger?.type === triggerType && (triggerType !== 'keyDown' || !it.trigger.key || it.trigger.key.toLowerCase() === key.toLowerCase()));
    if (found.length) return { layer, interactions: found };
  }
  return null;
}

/** For Change to: the variants an instance can change to (siblings in its set). */
export function changeTargets(doc, mainId) {
  const set = findParentSet(doc, mainId);
  return set ? childrenOf(set).filter((c) => c.type === 'COMPONENT').map((c) => ({ id: c.id, name: c.name, props: variantProps(c.name) })) : [];
}

/** Where an overlay frame sits on the screen (player coordinates). */
export function overlayPosition(position, screen, overlay, manual = { x: 0, y: 0 }) {
  const cx = (screen.width - overlay.width) / 2;
  const right = screen.width - overlay.width;
  const bottom = screen.height - overlay.height;
  switch (position) {
    case 'topLeft': return { x: 0, y: 0 };
    case 'topCenter': return { x: cx, y: 0 };
    case 'topRight': return { x: right, y: 0 };
    case 'bottomLeft': return { x: 0, y: bottom };
    case 'bottomCenter': return { x: cx, y: bottom };
    case 'bottomRight': return { x: right, y: bottom };
    case 'manual': return manual;
    default: return { x: cx, y: (screen.height - overlay.height) / 2 };
  }
}

// ───────────────────────── animation

/** Easing functions by name; t in 0…1. */
export const EASING_FUNCTIONS = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - (1 - t) ** 3,
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  easeInBack: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
  easeOutBack: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  easeInOutBack: (t) => { const c = 1.70158 * 1.525; return t < 0.5 ? ((2 * t) ** 2 * ((c + 1) * 2 * t - c)) / 2 : ((2 * t - 2) ** 2 * ((c + 1) * (t * 2 - 2) + c) + 2) / 2; },
  gentle: (t) => spring(t, 0.75, 6),
  quick: (t) => spring(t, 0.85, 12),
  bouncy: (t) => spring(t, 0.45, 10),
  slow: (t) => spring(t, 0.95, 4),
};

function spring(t, damping, freq) {
  if (t >= 1) return 1;
  const w = freq;
  return 1 - Math.exp(-damping * w * t) * Math.cos(w * Math.sqrt(Math.max(0.01, 1 - damping * damping)) * t * 1.5);
}

export const ease = (name, t) => (EASING_FUNCTIONS[name] ?? EASING_FUNCTIONS.easeOut)(Math.max(0, Math.min(1, t)));

/**
 * Smart animate: pairs layers of two screens by their name path (resolved trees). Returns
 * [{ from, to }] for layers on both screens, and the ones only on one side.
 */
export function matchLayers(fromRoot, toRoot) {
  const index = (root) => {
    const map = new Map();
    const visit = (n, prefix) => {
      for (const c of n.children ?? []) {
        const key = `${prefix}/${c.name}`;
        let k = key; let i = 2;
        while (map.has(k)) k = `${key}#${i++}`;
        map.set(k, c);
        visit(c, k);
      }
    };
    visit(root, '');
    return map;
  };
  const a = index(fromRoot); const b = index(toRoot);
  const pairs = []; const onlyFrom = []; const onlyTo = [];
  for (const [k, n] of a) if (b.has(k)) pairs.push({ key: k, from: n, to: b.get(k) }); else onlyFrom.push(n);
  for (const [k, n] of b) if (!a.has(k)) onlyTo.push(n);
  return { pairs, onlyFrom, onlyTo };
}

/** Interpolates the animatable fields of two layers (x, y, size, rotation, opacity, radius, colours). */
export function tweenLayer(from, to, t) {
  const lerp = (p, q) => p + (q - p) * t;
  const out = { ...to };
  for (const key of ['x', 'y', 'width', 'height', 'rotation', 'opacity', 'cornerRadius', 'strokeWeight', 'fontSize']) if (typeof from[key] === 'number' && typeof to[key] === 'number') out[key] = lerp(from[key], to[key]);
  const f0 = from.fills?.[0]; const t0 = to.fills?.[0];
  if (f0?.type === 'solid' && t0?.type === 'solid') out.fills = [{ ...t0, color: mixHex(f0.color, t0.color, t), opacity: lerp(f0.opacity ?? 1, t0.opacity ?? 1) }, ...(to.fills.slice(1))];
  return out;
}

function mixHex(a, b, t) {
  const p = (h) => { const s = String(h ?? '#000').replace('#', ''); const f = s.length === 3 ? [...s].map((c) => c + c).join('') : s; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0); };
  const x = p(a); const y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** The screen a layer belongs to (its top frame id), for links drawn from inner layers. */
export function screenOf(doc, id) {
  let at = locate(doc, id);
  while (at?.parent) at = locate(doc, at.parent.id);
  return at?.node ?? null;
}
