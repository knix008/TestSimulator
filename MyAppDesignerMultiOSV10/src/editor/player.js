// The prototype player: shows a page's frames as screens inside a device frame and runs their
// interactions (prototype.js decides what happens, this module draws it). Navigation, back,
// overlays, scrolling frames with fixed layers, variables, changed variants, smart animate and
// the other transitions, hotspot hints, flows, restart and Esc to close.
import {
  createPlayer, DEVICES, ease, interactionsFor, matchLayers, overlayPosition, runActions, topFrames, tweenLayer,
} from '../design/prototype.js';
import { findNode, pageById } from '../design/model.js';
import { resolveSubtree } from '../design/resolve.js';
import { createContext, esc, renderNode } from '../design/render.js';
import { estimateMeasure } from '../design/text.js';
import { icon } from '../icons.js';

/**
 * Opens the player over `host` (an element). Options: doc, pageId, startId, t (translator),
 * measure, onClose, openUrl(href). Returns { close, state() } for tests.
 */
export function openPlayer(host, options) {
  const { doc, t } = options;
  const measure = options.measure ?? estimateMeasure;
  const page = pageById(doc, options.pageId) ?? doc.pages[0];
  const proto = page.prototype ?? {};
  let device = proto.device ?? 'none';
  let fit = true;
  let state = createPlayer(doc, page.id, options.startId ?? null);
  const startId = state.screen;
  let hoverSnapshot = null;
  let pressSnapshot = null;
  let timers = [];
  let animating = null;
  let drag = null;
  let lastClick = 0;

  const el = document.createElement('div');
  el.className = 'dz-player';
  el.tabIndex = -1;
  el.innerHTML = `
    <div class="dz-player-bar">
      <span class="dz-player-title">${icon('play')}<b></b></span>
      <select class="dz-player-flow" data-icon="flowStart" title="${esc(t('player.flow'))}"></select>
      <span class="dz-player-gap"></span>
      <select class="dz-player-device" data-icon="device" title="${esc(t('player.device'))}">
        ${Object.entries(DEVICES).map(([key, d]) => `<option value="${key}">${esc(d ? d.name : t('player.noDevice'))}</option>`).join('')}
      </select>
      <button type="button" class="dz-player-btn" data-pact="back" title="${esc(t('player.back'))}">${icon('arrowLeft')}<span>${esc(t('player.back'))}</span></button>
      <button type="button" class="dz-player-btn" data-pact="restart" title="${esc(t('player.restart'))} (R)">${icon('refresh')}<span>${esc(t('player.restart'))}</span></button>
      <button type="button" class="dz-player-btn" data-pact="fit" title="${esc(t('player.fit'))}">${icon('zoomFit')}<span>${esc(t('player.fit'))}</span></button>
      <button type="button" class="dz-player-btn dz-player-close" data-pact="close" title="${esc(t('player.close'))} (Esc)">${icon('close')}<span>${esc(t('player.close'))}</span></button>
    </div>
    <div class="dz-player-stage"><div class="dz-player-device-frame"><div class="dz-player-screen"></div></div></div>
    <div class="dz-player-status"></div>`;
  host.append(el);
  const screenEl = el.querySelector('.dz-player-screen');
  const frameEl = el.querySelector('.dz-player-device-frame');
  const stage = el.querySelector('.dz-player-stage');
  const flowSel = el.querySelector('.dz-player-flow');
  const deviceSel = el.querySelector('.dz-player-device');
  const statusEl = el.querySelector('.dz-player-status');
  stage.style.background = proto.background ?? '';
  deviceSel.value = device in DEVICES ? device : 'none';
  const flows = page.flows ?? [];
  flowSel.innerHTML = flows.length
    ? flows.map((f) => `<option value="${esc(f.startId)}">${esc(f.name)}</option>`).join('')
    : topFrames(page).map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
  flowSel.value = startId ?? '';

  // ───────────── resolving and drawing a screen

  const resolveFrame = (id) => {
    const node = findNode(doc, id);
    if (!node) return null;
    const r = resolveSubtree(doc, page, node, { measure, runtime: state.runtime, variants: state.variants, modes: {} });
    // Screens are drawn at their own origin.
    return { ...r, x: 0, y: 0, rotation: 0, flipX: false, flipY: false };
  };

  /** Scroll offsets applied to scrolling frames (children move, fixed layers stay). */
  const applyScroll = (node, prefix = '') => {
    if (!node) return node;
    const key = node._ref ?? prefix;
    const off = state.scroll[key];
    let kids = node.children;
    if (kids && off && (off.x || off.y)) kids = kids.map((c) => (c.fixedOnScroll ? c : { ...c, x: (c.x ?? 0) - off.x, y: (c.y ?? 0) - off.y }));
    const scrolls = node.overflowDirection && node.overflowDirection !== 'none';
    return { ...node, clipsContent: scrolls ? true : node.clipsContent, children: kids?.map((c) => applyScroll(c)) };
  };

  const svgOf = (root) => {
    const ctx = createContext(doc, { measure, refs: true });
    const body = renderNode(ctx, root);
    const w = Math.max(1, root.width); const h = Math.max(1, root.height);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" overflow="hidden">${ctx.defs.length ? `<defs>${ctx.defs.join('')}</defs>` : ''}${body}</svg>`;
  };

  let current = null; // { root, index: Map(ref → resolved), overlays: [{ root, index, box }] }

  const indexOf = (root) => {
    const map = new Map();
    const visit = (n, parent) => { map.set(n._ref, { node: n, parent }); for (const c of n.children ?? []) visit(c, n); };
    visit(root, null);
    return map;
  };

  const screenSize = (root) => {
    const d = DEVICES[device];
    return d ? { width: d.width, height: d.height } : { width: root.width, height: root.height };
  };

  function draw() {
    const root = resolveFrame(state.screen);
    el.querySelector('.dz-player-title b').textContent = root?.name ?? t('player.noScreens');
    if (!root) { screenEl.innerHTML = `<div class="dz-player-empty">${esc(t('player.noScreens'))}</div>`; current = null; return; }
    const shown = applyScroll(root);
    const size = screenSize(root);
    const layers = [`<div class="dz-player-layer" data-layer="screen">${svgOf(shown)}</div>`];
    const overlays = [];
    for (const ov of state.overlays) {
      const o = resolveFrame(ov.frameId);
      if (!o) continue;
      const pos = overlayPosition(ov.position, size, o, { x: ov.x, y: ov.y });
      const bg = ov.background ? `background:${esc(ov.background)};` : '';
      layers.push(`<div class="dz-player-backdrop" data-overlay="${overlays.length}" style="${bg}"></div><div class="dz-player-layer dz-player-overlay" data-layer="overlay${overlays.length}" style="left:${pos.x}px;top:${pos.y}px">${svgOf(applyScroll(o))}</div>`);
      overlays.push({ root: o, index: indexOf(o), info: ov });
    }
    screenEl.innerHTML = layers.join('');
    screenEl.style.width = `${size.width}px`;
    screenEl.style.height = `${size.height}px`;
    current = { root, index: indexOf(root), overlays };
    layout();
    statusEl.textContent = `${root.name} · ${Math.round(root.width)}×${Math.round(root.height)}${state.overlays.length ? ` · ${t('player.overlays')} ${state.overlays.length}` : ''}`;
    scheduleDelays();
  }

  function layout() {
    const d = DEVICES[device];
    frameEl.classList.toggle('has-device', Boolean(d));
    frameEl.style.borderRadius = d ? `${d.radius + 12}px` : '';
    screenEl.style.borderRadius = d ? `${d.radius}px` : '';
    const sw = parseFloat(screenEl.style.width) || 1; const sh = parseFloat(screenEl.style.height) || 1;
    const pad = d ? 24 : 0;
    const avail = stage.getBoundingClientRect();
    const scale = fit ? Math.min(1, (avail.width - 48) / (sw + pad), (avail.height - 48) / (sh + pad)) : 1;
    frameEl.style.transform = `scale(${Math.max(0.05, scale)})`;
  }

  // ───────────── transitions

  function animate(prevMarkup, prevRoot, transition) {
    if (!transition || transition.type === 'instant' || !(transition.duration > 0)) return Promise.resolve();
    const duration = transition.duration;
    const easing = transition.easing;
    const newLayer = screenEl.querySelector('[data-layer="screen"]');
    if (transition.overlay) {
      const layer = transition.closing ? null : screenEl.querySelector(`[data-layer="overlay${state.overlays.length - 1}"]`);
      if (!layer) return Promise.resolve();
      return run(duration, (k) => {
        const e = ease(easing, k);
        const shift = offsetFor(transition.direction, 1 - e, layer.offsetWidth, layer.offsetHeight);
        layer.style.opacity = transition.type === 'dissolve' ? String(e) : '1';
        layer.style.translate = transition.type === 'dissolve' || transition.type === 'smartAnimate' ? '' : `${shift.x}px ${shift.y}px`;
      }, () => { layer.style.opacity = ''; layer.style.translate = ''; });
    }
    if (!prevMarkup || !newLayer) return Promise.resolve();
    const old = document.createElement('div');
    old.className = 'dz-player-layer dz-player-old';
    old.innerHTML = prevMarkup;
    const w = screenEl.offsetWidth; const h = screenEl.offsetHeight;
    const dir = transition.back ? flip(transition.direction) : transition.direction;
    if (transition.type === 'smartAnimate' && prevRoot && current) {
      const { pairs, onlyTo } = matchLayers(prevRoot, current.root);
      const fromOf = new Map(pairs.map((p) => [p.to, p.from]));
      const appear = new Set(onlyTo);
      const tween = (node, e) => {
        let out = fromOf.has(node) ? tweenLayer(fromOf.get(node), node, e) : node;
        if (appear.has(node)) out = { ...out, opacity: (out.opacity ?? 1) * e };
        return node.children ? { ...out, children: node.children.map((c) => tween(c, e)) } : out;
      };
      const target = current.root;
      old.remove();
      newLayer.innerHTML = '';
      const oldLayer = document.createElement('div');
      oldLayer.className = 'dz-player-layer dz-player-old';
      oldLayer.innerHTML = prevMarkup;
      screenEl.prepend(oldLayer);
      return run(duration, (k) => {
        const e = ease(easing, k);
        oldLayer.style.opacity = String(1 - Math.min(1, e * 2));
        newLayer.innerHTML = svgOf(applyScroll({ ...tween(target, e), x: 0, y: 0 }));
      }, () => { oldLayer.remove(); newLayer.innerHTML = svgOf(applyScroll(target)); });
    }
    screenEl.prepend(old);
    return run(duration, (k) => {
      const e = ease(easing, k);
      const inShift = offsetFor(dir, 1 - e, w, h);
      const outShift = offsetFor(flip(dir), e, w, h);
      switch (transition.type) {
        case 'dissolve': newLayer.style.opacity = String(e); break;
        case 'moveIn': newLayer.style.translate = `${inShift.x}px ${inShift.y}px`; break;
        case 'moveOut': screenEl.append(old); old.style.translate = `${outShift.x}px ${outShift.y}px`; break;
        case 'push': newLayer.style.translate = `${inShift.x}px ${inShift.y}px`; old.style.translate = `${outShift.x}px ${outShift.y}px`; break;
        case 'slideIn': newLayer.style.translate = `${inShift.x}px ${inShift.y}px`; newLayer.style.opacity = String(e); old.style.translate = `${outShift.x * 0.3}px ${outShift.y * 0.3}px`; break;
        case 'slideOut': screenEl.append(old); old.style.translate = `${outShift.x}px ${outShift.y}px`; old.style.opacity = String(1 - e); newLayer.style.translate = `${inShift.x * 0.3}px ${inShift.y * 0.3}px`; break;
        default: newLayer.style.opacity = String(e);
      }
    }, () => { old.remove(); newLayer.style.translate = ''; newLayer.style.opacity = ''; });
  }

  function run(duration, step, done) {
    return new Promise((resolve) => {
      const started = performance.now();
      const token = {};
      animating = token;
      const tick = (now) => {
        if (animating !== token) { done(); resolve(); return; }
        const k = Math.min(1, (now - started) / duration);
        step(k);
        if (k < 1) requestAnimationFrame(tick);
        else { animating = null; done(); resolve(); }
      };
      requestAnimationFrame(tick);
    });
  }

  // ───────────── running interactions

  function perform(actions, sourceRef) {
    const prevMarkup = screenEl.querySelector('[data-layer="screen"]')?.innerHTML ?? '';
    const prevRoot = current?.root ?? null;
    const before = state;
    state = runActions(doc, state, actions, sourceRef, {});
    const transition = state.transition;
    if (state.url?.href) (options.openUrl ?? ((href) => window.open(href, '_blank', 'noopener')))(state.url.href, state.url.newTab);
    if (transition?.scrollTo) { scrollToLayer(transition.scrollTo); return; }
    if (state.screen !== before.screen) for (const timer of timers.splice(0)) clearTimeout(timer);
    draw();
    if (transition?.changeVariant && transition.type === 'smartAnimate') animate(prevMarkup, prevRoot, transition);
    else if (!transition?.changeVariant) animate(prevMarkup, prevRoot, transition);
  }

  function scrollToLayer(id) {
    if (!current) return;
    const entry = [...current.index.values()].find((e) => e.node.id === id || e.node._ref === id);
    if (!entry) return;
    // The nearest scrolling ancestor scrolls so the layer's top-left shows.
    let p = entry.parent;
    while (p && !(p.overflowDirection && p.overflowDirection !== 'none')) p = current.index.get(p._ref)?.parent ?? null;
    const scroller = p ?? current.root;
    const box = entry.node._box ?? { x: entry.node.x, y: entry.node.y };
    const sb = scroller._box ?? { x: 0, y: 0 };
    state = { ...state, scroll: { ...state.scroll, [scroller._ref]: { x: scroller.overflowDirection === 'vertical' ? 0 : Math.max(0, box.x - sb.x), y: scroller.overflowDirection === 'horizontal' ? 0 : Math.max(0, box.y - sb.y) } } };
    draw();
  }

  /** The resolved chain (root → layer) under a pointer event, in the screen or an overlay. */
  function chainAt(target) {
    const hit = target.closest?.('[data-ref]');
    const layerEl = target.closest?.('.dz-player-layer');
    if (!current || !layerEl) return { chain: [], overlay: null };
    const which = layerEl.dataset.layer;
    const source = which?.startsWith('overlay') ? current.overlays[Number(which.slice(7))] : { root: current.root, index: current.index };
    if (!source) return { chain: [], overlay: null };
    const chain = [];
    let entry = hit ? source.index.get(hit.getAttribute('data-ref')) : null;
    while (entry) { chain.unshift(entry.node); entry = entry.parent ? source.index.get(entry.parent._ref) : null; }
    return { chain, overlay: which?.startsWith('overlay') ? source : null };
  }

  function trigger(target, type, key = '') {
    const { chain } = chainAt(target);
    const found = interactionsFor(chain, type, key);
    if (!found) return false;
    for (const it of found.interactions) perform(it.actions, nearestInstanceRef(chain, found.layer));
    return true;
  }

  const nearestInstanceRef = (chain, layer) => {
    const i = chain.indexOf(layer);
    for (let k = i; k >= 0; k--) if (chain[k].type === 'INSTANCE') return chain[k]._ref;
    return layer?._ref ?? null;
  };

  function scheduleDelays() {
    for (const timer of timers.splice(0)) clearTimeout(timer);
    const visit = (n, chain) => {
      for (const it of n.interactions ?? []) {
        if (it.trigger?.type !== 'afterDelay') continue;
        const screen = state.screen;
        timers.push(setTimeout(() => { if (state.screen === screen) perform(it.actions, nearestInstanceRef([...chain, n], n)); }, Math.max(0, it.trigger.delay ?? 800)));
      }
      for (const c of n.children ?? []) visit(c, [...chain, n]);
    };
    if (current) visit(current.root, []);
  }

  function flashHotspots() {
    el.classList.remove('show-hotspots');
    if (!current) return;
    for (const [ref, { node }] of current.index) {
      if (!node.interactions?.length) continue;
      const g = screenEl.querySelector(`[data-ref="${CSS.escape(ref)}"]`);
      g?.classList.add('dz-hotspot');
    }
    void el.offsetWidth;
    el.classList.add('show-hotspots');
    setTimeout(() => el.classList.remove('show-hotspots'), 700);
  }

  // ───────────── events

  screenEl.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY, target: event.target, fired: false };
    trigger(event.target, 'mouseDown');
    const { chain } = chainAt(event.target);
    const found = interactionsFor(chain, 'press');
    if (found) { pressSnapshot = state; for (const it of found.interactions) perform(it.actions, nearestInstanceRef(chain, found.layer)); }
  });
  screenEl.addEventListener('pointermove', (event) => {
    if (drag && !drag.fired && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) {
      drag.fired = trigger(drag.target, 'drag') || 'none';
    }
  });
  screenEl.addEventListener('pointerup', (event) => {
    trigger(event.target, 'mouseUp');
    if (pressSnapshot) { const snap = pressSnapshot; pressSnapshot = null; state = { ...state, variants: snap.variants, overlays: snap.overlays, screen: snap.screen, history: snap.history }; draw(); }
    const dragged = drag?.fired;
    drag = null;
    if (dragged) return;
    const now = performance.now();
    const backdrop = event.target.closest?.('.dz-player-backdrop');
    if (backdrop) {
      const top = state.overlays[state.overlays.length - 1];
      if (top?.closeOnOutside) perform([{ type: 'closeOverlay', transition: { type: 'dissolve', duration: 150 } }], null);
      return;
    }
    if (now - lastClick < 320 && trigger(event.target, 'doubleClick')) { lastClick = 0; return; }
    lastClick = now;
    if (!trigger(event.target, 'click')) flashHotspots();
  });
  let hoverRef = null;
  screenEl.addEventListener('pointerover', (event) => {
    const { chain } = chainAt(event.target);
    const ref = chain[chain.length - 1]?._ref ?? null;
    if (ref === hoverRef) return;
    hoverRef = ref;
    trigger(event.target, 'mouseEnter');
    const found = interactionsFor(chain, 'hover');
    if (found && !hoverSnapshot) { hoverSnapshot = { state, ref: found.layer._ref }; for (const it of found.interactions) perform(it.actions, nearestInstanceRef(chain, found.layer)); }
    else if (hoverSnapshot && !chain.some((n) => n._ref === hoverSnapshot.ref)) endHover();
  });
  screenEl.addEventListener('pointerout', (event) => {
    if (!screenEl.contains(event.relatedTarget)) { trigger(event.target, 'mouseLeave'); endHover(); hoverRef = null; }
    else {
      const { chain } = chainAt(event.target);
      const next = chainAt(event.relatedTarget).chain;
      for (const n of chain) if (!next.includes(n) && n.interactions?.some((it) => it.trigger?.type === 'mouseLeave')) { trigger(event.target, 'mouseLeave'); break; }
    }
  });
  function endHover() {
    if (!hoverSnapshot) return;
    const snap = hoverSnapshot.state;
    hoverSnapshot = null;
    state = { ...state, variants: snap.variants, overlays: snap.overlays };
    draw();
  }
  screenEl.addEventListener('wheel', (event) => {
    if (!current) return;
    const { chain } = chainAt(event.target);
    const all = chain.length ? chain : [current.root];
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i];
      const dir = n.overflowDirection;
      if (!dir || dir === 'none') continue;
      const content = contentSize(n);
      const maxX = Math.max(0, content.width - n.width); const maxY = Math.max(0, content.height - n.height);
      if (!maxX && !maxY) continue;
      const off = state.scroll[n._ref] ?? { x: 0, y: 0 };
      const dx = dir === 'vertical' ? 0 : (event.shiftKey ? event.deltaY : event.deltaX);
      const dy = dir === 'horizontal' ? 0 : (event.shiftKey ? 0 : event.deltaY);
      const next = { x: clamp(off.x + dx, 0, maxX), y: clamp(off.y + dy, 0, maxY) };
      if (next.x === off.x && next.y === off.y) continue;
      event.preventDefault();
      state = { ...state, scroll: { ...state.scroll, [n._ref]: next } };
      draw();
      return;
    }
  }, { passive: false });

  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.target?.tagName === 'SELECT') return;
    if (current && trigger(screenEl.querySelector('[data-layer="screen"] [data-ref]') ?? screenEl, 'keyDown', event.key)) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === 'r' || event.key === 'R') { event.preventDefault(); event.stopPropagation(); restart(); }
    else if (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowLeft')) { event.preventDefault(); event.stopPropagation(); perform([{ type: 'back' }], null); }
    else event.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);
  const onResize = () => layout();
  window.addEventListener('resize', onResize);

  el.querySelector('.dz-player-bar').addEventListener('click', (event) => {
    const act = event.target.closest('[data-pact]')?.dataset.pact;
    if (act === 'close') close();
    else if (act === 'restart') restart();
    else if (act === 'back') perform([{ type: 'back' }], null);
    else if (act === 'fit') { fit = !fit; el.querySelector('[data-pact="fit"]').classList.toggle('active', !fit); layout(); }
  });
  flowSel.addEventListener('change', () => { state = createPlayer(doc, page.id, flowSel.value); draw(); });
  deviceSel.addEventListener('change', () => { device = deviceSel.value; draw(); });

  function restart() {
    state = createPlayer(doc, page.id, flowSel.value || startId);
    draw();
  }

  function close() {
    for (const timer of timers.splice(0)) clearTimeout(timer);
    animating = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    el.remove();
    options.onClose?.();
  }

  draw();
  el.focus();
  return {
    close,
    element: el,
    state: () => state,
    click: (ref) => { const g = screenEl.querySelector(`[data-ref="${CSS.escape(ref)}"]`); return g ? trigger(g, 'click') : false; },
    restart,
  };
}

function contentSize(node) {
  let w = node.width; let h = node.height;
  for (const c of node.children ?? []) {
    if (c.visible === false) continue;
    w = Math.max(w, (c.x ?? 0) + (c.width ?? 0));
    h = Math.max(h, (c.y ?? 0) + (c.height ?? 0));
  }
  return { width: w, height: h };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const flip = (dir) => ({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' })[dir] ?? 'left';

/** How far a sliding layer is moved for progress `k` (1 = a whole screen away) in a direction. */
function offsetFor(direction, k, w, h) {
  // "left" means the new screen comes in moving to the left: it starts at the right.
  switch (direction) {
    case 'right': return { x: -w * k, y: 0 };
    case 'top': return { x: 0, y: h * k };
    case 'bottom': return { x: 0, y: -h * k };
    default: return { x: w * k, y: 0 };
  }
}
