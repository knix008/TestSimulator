// The prototype player: shows a page's frames as screens inside a device frame and runs their
// interactions (prototype.js decides what happens, this module draws it). Navigation, back,
// overlays, scrolling frames with fixed layers, variables, changed variants, smart animate and
// the other transitions, hotspot hints, flows, restart and Esc to close. Layers made into controls
// (controls.js) really work: type in fields, flip toggles, drag sliders, pick tabs and drop-down
// items. Dragging scrolls a scrolling frame like a finger; quick drags are swipes.
import {
  createPlayer, DEVICES, ease, interactionsFor, matchLayers, overlayPosition, runActions, topFrames, tweenLayer,
} from '../design/prototype.js';
import { applyControls, controlInChain, controlOf, controlOptions, controlValue, firstText, setControlValue, sliderValueAt, tabItems, typedColor } from '../design/controls.js';
import { findNode, pageById } from '../design/model.js';
import { resolveSubtree } from '../design/resolve.js';
import { createContext, esc, renderNode } from '../design/render.js';
import { estimateMeasure } from '../design/text.js';
import { icon } from '../icons.js';

/** The channel between the main window and the player window (src/playerwin.js). */
export const PLAYER_CHANNEL = 'myappdesigner-player';

/**
 * Opens the player over `host` (an element). Options: doc, pageId, startId, t (translator),
 * measure, onClose, openUrl(href), windowed (in a window of its own: a resize grip in the status bar),
 * onGrip(event) (a press on that grip), onNeed(width) (the narrowest the bar can be: every item, icons only).
 * Returns { close, state(), setDoc(doc), relabel() … }.
 */
/** A new page's prototype background (design/model.js). */
const DEFAULT_STAGE = '#1E1E1E';

export function openPlayer(host, options) {
  const { t } = options;
  let { doc } = options;
  const measure = options.measure ?? estimateMeasure;
  let page = pageById(doc, options.pageId) ?? doc.pages[0];
  const proto = page.prototype ?? {};
  let device = proto.device ?? 'none';
  // Fit to the window, or the actual size with scroll bars where the screen is larger than the window (the
  // player window starts at the actual size: made smaller, it shows scroll bars instead of shrinking the screen).
  let fit = !options.windowed;
  let state = createPlayer(doc, page.id, options.startId ?? null);
  const startId = state.screen;
  let hoverSnapshot = null;
  let pressSnapshot = null;
  let timers = [];
  let animating = null;
  let drag = null;
  let lastClick = 0;
  let editor = null; // the text field being typed in: { ref, el }
  let slider = null; // the slider being dragged: { ref }
  let menu = null; // the open drop-down list element
  let viewScale = 1;
  let lastNeed = 0; // the bar's icons-only width last reported (onNeed)
  let redrawing = false; // the field is taken out and put back while the screen redraws

  const el = document.createElement('div');
  // In a window of its own the player takes the app's look (theme colours, status bar and resize grip of the
  // main window); inside the main window (the tutorial) it covers it in dark.
  el.className = `dz-player${options.windowed ? ' windowed' : ''}`;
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
    <footer class="dz-player-status" role="status">
      <span class="status-item dz-player-status-main">${icon('frameLayer')}<span></span></span>
      <span class="status-item" data-status="device">${icon('device')}<span></span></span>
      <span class="status-item" data-status="zoom" title="${esc(t('player.zoom'))}">${icon('zoomIn')}<span></span></span>
    </footer>
    ${options.windowed ? `<div class="resize-grip${options.onGrip ? '' : ' static'}" data-player-grip title="${esc(t('tip.resize'))}" aria-label="${esc(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : ''}`;
  host.append(el);
  const screenEl = el.querySelector('.dz-player-screen');
  const frameEl = el.querySelector('.dz-player-device-frame');
  const stage = el.querySelector('.dz-player-stage');
  const flowSel = el.querySelector('.dz-player-flow');
  const deviceSel = el.querySelector('.dz-player-device');
  const statusEl = el.querySelector('.dz-player-status-main > span');
  el.querySelector('[data-player-grip]')?.addEventListener('mousedown', (event) => { if (event.button === 0) { event.preventDefault(); options.onGrip?.(event); } });
  // In a window of its own the stage takes the theme's colour (styles.css), unless the prototype was given a
  // background of its own (the default dark one counts as none there); over the main window, the prototype's
  // background as set.
  const stageBackground = () => {
    const own = (page.prototype ?? {}).background;
    if (!options.windowed) return own ?? '';
    return own && own.toUpperCase() !== DEFAULT_STAGE ? own : '';
  };
  stage.style.background = stageBackground();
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
    // Screens are drawn at their own origin, their controls the way their values say.
    return applyControls(doc, { ...r, x: 0, y: 0, rotation: 0, flipX: false, flipY: false }, state, { editing: editor?.ref ?? null });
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
    redrawing = true;
    try { drawScreen(); } finally { redrawing = false; }
  }

  function drawScreen() {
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
    if (editor) { screenEl.append(editor.el); editor.el.focus({ preventScroll: true }); }
    layout();
    statusEl.textContent = `${root.name} · ${Math.round(root.width)}×${Math.round(root.height)}${state.overlays.length ? ` · ${t('player.overlays')} ${state.overlays.length}` : ''}`;
    const d = DEVICES[device];
    el.querySelector('[data-status="device"] > span').textContent = d ? `${d.name} · ${d.width}×${d.height}` : t('player.noDevice');
    scheduleDelays();
  }

  /** The width the bar needs to show all its items as they are drawn now (the stretching gap counts nothing). */
  function barNeed(bar) {
    const style = getComputedStyle(bar);
    const items = [...bar.children].filter((child) => !child.classList.contains('dz-player-gap') && getComputedStyle(child).display !== 'none');
    const widths = items.reduce((sum, child) => {
      const own = getComputedStyle(child);
      return sum + child.getBoundingClientRect().width + (parseFloat(own.marginLeft) || 0) + (parseFloat(own.marginRight) || 0);
    }, 0);
    const gap = parseFloat(style.columnGap) || 0;
    return Math.ceil(widths + gap * Math.max(0, items.length - 1) + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0));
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
    viewScale = Math.max(0.05, scale);
    frameEl.style.transform = `scale(${viewScale})`;
    stage.classList.toggle('actual', !fit);
    el.querySelector('[data-pact="fit"]')?.classList.toggle('active', fit);
    // The bar never wraps or cuts its buttons: too narrow for the labels, it shows the icons only, and the
    // icons-only width is the narrowest the window may get (onNeed: the player window sets its minimum).
    const bar = el.querySelector('.dz-player-bar');
    el.classList.remove('compact');
    const full = barNeed(bar);
    el.classList.add('compact');
    const least = barNeed(bar);
    el.classList.toggle('compact', full > bar.clientWidth + 1);
    if (least !== lastNeed) { lastNeed = least; options.onNeed?.(least); }
    el.querySelector('[data-status="zoom"] > span').textContent = `${Math.round(viewScale * 100)}%`;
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
    if (state.screen !== before.screen || state.overlays.length !== before.overlays.length) {
      // A field being typed in or an open list belongs to the screen that is going away.
      closeMenu();
      if (editor) { const field = editor.el; editor = null; field.remove(); }
    }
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
      if (!node.interactions?.length && !controlOf(node)) continue;
      const g = screenEl.querySelector(`[data-ref="${CSS.escape(ref)}"]`);
      g?.classList.add('dz-hotspot');
    }
    void el.offsetWidth;
    el.classList.add('show-hotspots');
    setTimeout(() => el.classList.remove('show-hotspots'), 700);
  }

  // ───────────── working controls

  /** A layer's box inside the screen (unscaled px), from its drawn element. */
  const boxOf = (ref) => {
    const g = screenEl.querySelector(`[data-ref="${CSS.escape(ref)}"]`);
    if (!g) return null;
    const r = g.getBoundingClientRect(); const s = screenEl.getBoundingClientRect();
    const k = s.width / (screenEl.offsetWidth || 1) || 1;
    return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, width: r.width / k, height: r.height / k, k };
  };

  function setControl(node, value) {
    state = setControlValue(doc, state, node, value);
    draw();
    const found = interactionsFor([node], 'change');
    if (found) for (const it of found.interactions) perform(it.actions, node._ref);
  }

  /** A click on a control: flips a toggle, picks a tab, opens a field or a drop-down. True when handled. */
  function clickControl(chain) {
    const hit = controlInChain(chain);
    if (!hit) return false;
    const { node, index } = hit;
    const control = controlOf(node);
    switch (control.kind) {
      case 'toggle': setControl(node, !controlValue(doc, node, state)); return true;
      case 'tabs': {
        const item = chain[index + 1];
        const i = item ? tabItems(node).findIndex((c) => c._ref === item._ref) : -1;
        if (i >= 0) setControl(node, i);
        return true;
      }
      case 'input': openEditor(node); return true;
      case 'dropdown': openMenu(node); return true;
      default: return false;
    }
  }

  function openEditor(node) {
    closeMenu();
    if (editor?.ref === node._ref) return;
    closeEditor();
    const box = boxOf(node._ref);
    const text = firstText(node);
    const tbox = text ? boxOf(text._ref) : null;
    if (!box) return;
    const input = document.createElement('input');
    input.type = node.control.password ? 'password' : 'text';
    input.className = 'dz-player-input';
    input.value = String(controlValue(doc, node, state) ?? '');
    input.placeholder = node.control.placeholder ?? '';
    const left = tbox && tbox.width ? tbox.x : box.x + 8;
    const fill = text?.fills?.find((p) => p.type === 'solid' && p.visible !== false);
    Object.assign(input.style, {
      left: `${left}px`, top: `${box.y}px`, width: `${Math.max(20, box.x + box.width - left - 4)}px`, height: `${box.height}px`,
      fontSize: `${text?.fontSize ?? 14}px`, fontFamily: text?.fontFamily ? `"${text.fontFamily}", system-ui, sans-serif` : '', fontWeight: String(text?.fontWeight ?? 400),
      color: node.control.placeholder !== undefined && (text?.characters === node.control.placeholder || input.value) ? typedColor(node.control) : fill ? fill.color : '#111111', textAlign: text?.textAlignH === 'center' ? 'center' : text?.textAlignH === 'right' ? 'right' : 'left',
    });
    const ref = node._ref;
    input.addEventListener('input', () => {
      const entry = current?.index.get(ref);
      if (!entry) return;
      const caret = [input.selectionStart, input.selectionEnd];
      state = setControlValue(doc, state, entry.node, input.value);
      draw();
      input.setSelectionRange(caret[0], caret[1]);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); closeEditor(true); }
    });
    input.addEventListener('blur', () => { if (editor?.el === input && !redrawing) closeEditor(true); });
    input.addEventListener('pointerdown', (event) => event.stopPropagation());
    input.addEventListener('pointerup', (event) => event.stopPropagation());
    editor = { ref, el: input };
    draw();
    input.select();
  }

  function closeEditor(changed = false) {
    if (!editor) return;
    const { ref, el: input } = editor;
    editor = null;
    input.remove();
    draw();
    const entry = current?.index.get(ref);
    if (changed && entry) { const found = interactionsFor([entry.node], 'change'); if (found) for (const it of found.interactions) perform(it.actions, ref); }
    el.focus({ preventScroll: true });
  }

  function openMenu(node) {
    closeMenu();
    const box = boxOf(node._ref);
    if (!box) return;
    const value = String(controlValue(doc, node, state) ?? '');
    const options = controlOptions(node.control);
    menu = document.createElement('div');
    menu.className = 'dz-player-menu';
    menu.innerHTML = (options.length ? options : [value]).map((o) => `<button type="button" class="${o === value ? 'selected' : ''}" data-option="${esc(o)}">${o === value ? icon('check', 'icon tiny') : '<span class="icon tiny"></span>'}<span>${esc(o)}</span></button>`).join('');
    const below = box.y + box.height + 4;
    Object.assign(menu.style, { left: `${box.x}px`, top: `${below}px`, minWidth: `${box.width}px` });
    const ref = node._ref;
    menu.addEventListener('pointerdown', (event) => event.stopPropagation());
    menu.addEventListener('pointerup', (event) => {
      event.stopPropagation();
      const pick = event.target.closest('[data-option]')?.dataset.option;
      if (pick === undefined) return;
      closeMenu();
      const entry = current?.index.get(ref);
      if (entry) setControl(entry.node, pick);
    });
    screenEl.append(menu);
    // Keep the list on the screen: open upward when it would fall off the bottom.
    const h = menu.offsetHeight; const sh = screenEl.offsetHeight;
    if (below + h > sh && box.y - h - 4 >= 0) menu.style.top = `${box.y - h - 4}px`;
  }

  function closeMenu() { menu?.remove(); menu = null; }

  function slideTo(ref, clientX) {
    const entry = current?.index.get(ref);
    const box = boxOf(ref);
    if (!entry || !box) return;
    const node = entry.node;
    const knob = (node.children ?? []).find((c) => /^(knob|thumb|handle|노브|손잡이)/i.test(c.name ?? ''));
    const kw = knob?.width ?? 0;
    const s = screenEl.getBoundingClientRect();
    const x = (clientX - s.left) / box.k - box.x;
    const fraction = (x - kw / 2) / Math.max(1, node.width - kw);
    const value = sliderValueAt(node.control, fraction);
    if (value !== controlValue(doc, node, state)) { state = setControlValue(doc, state, node, value); draw(); }
  }

  /** Scrolls the nearest scrolling frame in a chain by a delta; true when something moved. */
  function scrollChain(chain, dx, dy) {
    const all = chain.length ? chain : current ? [current.root] : [];
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i];
      const dir = n.overflowDirection;
      if (!dir || dir === 'none') continue;
      const content = contentSize(n);
      const maxX = Math.max(0, content.width - n.width); const maxY = Math.max(0, content.height - n.height);
      if (!maxX && !maxY) continue;
      const off = state.scroll[n._ref] ?? { x: 0, y: 0 };
      const next = { x: dir === 'vertical' ? 0 : clamp(off.x + dx, 0, maxX), y: dir === 'horizontal' ? 0 : clamp(off.y + dy, 0, maxY) };
      if (next.x === off.x && next.y === off.y) continue;
      state = { ...state, scroll: { ...state.scroll, [n._ref]: next } };
      draw();
      return true;
    }
    return false;
  }

  // ───────────── events

  screenEl.addEventListener('pointerdown', (event) => {
    if (menu && !event.target.closest?.('.dz-player-menu')) closeMenu();
    const { chain } = chainAt(event.target);
    const hit = controlInChain(chain);
    if (hit && controlOf(hit.node).kind === 'slider') {
      slider = { ref: hit.node._ref };
      screenEl.setPointerCapture?.(event.pointerId);
      slideTo(slider.ref, event.clientX);
      return;
    }
    drag = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, time: performance.now(), target: event.target, chain, fired: false, scrolled: false };
    trigger(event.target, 'mouseDown');
    const found = interactionsFor(chain, 'press');
    if (found) { pressSnapshot = state; for (const it of found.interactions) perform(it.actions, nearestInstanceRef(chain, found.layer)); }
  });
  screenEl.addEventListener('pointermove', (event) => {
    if (slider) { slideTo(slider.ref, event.clientX); return; }
    if (drag && !drag.fired && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) {
      drag.fired = trigger(drag.target, 'drag') || 'none';
    }
    // Without a drag interaction, dragging scrolls like a finger.
    if (drag?.fired === 'none') {
      const dx = (drag.lastX - event.clientX) / viewScale; const dy = (drag.lastY - event.clientY) / viewScale;
      if (scrollChain(drag.chain, dx, dy)) drag.scrolled = true;
    }
    if (drag) { drag.lastX = event.clientX; drag.lastY = event.clientY; }
  });
  screenEl.addEventListener('pointerup', (event) => {
    if (slider) {
      const entry = current?.index.get(slider.ref);
      slider = null;
      if (entry) { const found = interactionsFor([entry.node], 'change'); if (found) for (const it of found.interactions) perform(it.actions, entry.node._ref); }
      return;
    }
    trigger(event.target, 'mouseUp');
    if (pressSnapshot) { const snap = pressSnapshot; pressSnapshot = null; state = { ...state, variants: snap.variants, overlays: snap.overlays, screen: snap.screen, history: snap.history }; draw(); }
    const dragged = drag?.fired;
    const swipe = drag ? swipeOf(drag, event) : null;
    const scrolled = drag?.scrolled;
    drag = null;
    if (swipe && trigger(swipe.target, swipe.type)) return;
    if (dragged || scrolled) return;
    const now = performance.now();
    const backdrop = event.target.closest?.('.dz-player-backdrop');
    if (backdrop) {
      const top = state.overlays[state.overlays.length - 1];
      if (top?.closeOnOutside) perform([{ type: 'closeOverlay', transition: { type: 'dissolve', duration: 150 } }], null);
      return;
    }
    if (now - lastClick < 320 && trigger(event.target, 'doubleClick')) { lastClick = 0; return; }
    lastClick = now;
    const handled = clickControl(chainAt(event.target).chain);
    if (!trigger(event.target, 'click') && !handled) flashHotspots();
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
    closeMenu();
    const { chain } = chainAt(event.target);
    const dx = event.shiftKey ? event.deltaY : event.deltaX;
    const dy = event.shiftKey ? 0 : event.deltaY;
    if (scrollChain(chain, dx, dy)) event.preventDefault();
  }, { passive: false });

  /** A quick, long enough drag is a swipe (left, right, up or down). */
  function swipeOf(d, event) {
    const dx = event.clientX - d.x; const dy = event.clientY - d.y;
    if (performance.now() - d.time > 700 || Math.hypot(dx, dy) / viewScale < 40) return null;
    const type = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'swipeLeft' : 'swipeRight') : (dy < 0 ? 'swipeUp' : 'swipeDown');
    return { type, target: d.target };
  }

  const onKey = (event) => {
    if (editor && event.target === editor.el) return; // the field takes its own keys
    if (menu && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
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
    else if (act === 'fit') { fit = !fit; layout(); }
  });
  flowSel.addEventListener('change', () => { state = createPlayer(doc, page.id, flowSel.value); draw(); });
  deviceSel.addEventListener('change', () => { device = deviceSel.value; draw(); });

  function restart() {
    closeMenu();
    if (editor) { editor.el.remove(); editor = null; }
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

  /** A newer version of the design (edited in the main window): drawn at once, where the player is. */
  function setDoc(next) {
    if (!next?.pages?.length) return;
    doc = next;
    page = pageById(doc, page.id) ?? doc.pages[0];
    stage.style.background = stageBackground();
    if (!findNode(doc, state.screen)) { restart(); return; }
    state = { ...state, overlays: state.overlays.filter((ov) => findNode(doc, ov.frameId)), history: state.history.filter((id) => findNode(doc, id)) };
    draw();
  }

  /** The texts in the language now chosen (the main window's language changed): the place in the prototype stays. */
  function relabel() {
    const label = (selector, key, extra = '') => {
      const node = el.querySelector(selector);
      if (!node) return;
      node.title = `${t(key)}${extra}`;
      if (node.matches('[data-player-grip]')) node.setAttribute('aria-label', t(key));
      const text = node.matches('button') ? node.querySelector(':scope > span') : null;
      if (text) text.textContent = t(key);
    };
    label('.dz-player-flow', 'player.flow');
    label('.dz-player-device', 'player.device');
    label('[data-pact="back"]', 'player.back');
    label('[data-pact="restart"]', 'player.restart', ' (R)');
    label('[data-pact="fit"]', 'player.fit');
    label('[data-pact="close"]', 'player.close', ' (Esc)');
    label('[data-status="zoom"]', 'player.zoom');
    label('[data-player-grip]', 'tip.resize');
    const none = deviceSel.querySelector('option[value="none"]');
    if (none) none.textContent = t('player.noDevice');
    deviceSel.value = deviceSel.value; // the closed list's text follows
    lastNeed = 0; // the labels' widths changed: the minimum is measured again
    draw();
  }

  draw();
  el.focus();
  return {
    close,
    setDoc,
    relabel,
    element: el,
    state: () => state,
    click: (ref) => { const g = screenEl.querySelector(`[data-ref="${CSS.escape(ref)}"]`); return g ? clickControl(chainAt(g).chain) || trigger(g, 'click') : false; },
    /** Sets a control's value as if someone used it (for tests). */
    setControl: (ref, value) => { const entry = current?.index.get(ref); if (entry && controlOf(entry.node)) setControl(entry.node, value); },
    controlValue: (ref) => { const entry = current?.index.get(ref); return entry ? controlValue(doc, entry.node, state) : undefined; },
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
