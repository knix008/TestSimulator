// The compositor's picture behind its nodes: what its Viewer shows, or the finished picture without one. It can be moved, zoomed, read and, for
// cryptomatte, picked from; while it is shown a change to the tree is worked out again from the last render.
//   state = { backdrop, backZoom, backX, backY }: shown or not, size against the picture's own, how far its middle is from the editor's (y down).
import { MATTE_KINDS as KINDS, mattePasses } from '../core/comp/imagelayers.js';
import { cryptoHash } from '../core/passes.js';
import { toDisplay } from '../core/pathtracer.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { lastViewer, recomposite } from './render.js';

const words = (text) => String(text ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const shortNumber = (x) => (Number.isFinite(x) ? Number(x.toFixed(4)).toString() : String(x));

/** The colour of a picture at a place, 0 to 1 with y going up, or null outside it. */
export function colorAt(image, [u, v]) {
  const [x, y] = [Math.floor(u * image.width), Math.floor((1 - v) * image.height)];
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
  const o = (y * image.width + x) * 4;
  return { x, y: image.height - 1 - y, value: Array.from(image.data.subarray(o, o + 4)) };
}

/** The name behind what most covers a pixel in a cryptomatte kind; its number in angle brackets when no name is known for it. */
export function matteAt(passes, kind, share) {
  const layer = passes?.light?.[`${kind}00`];
  const hit = layer && colorAt(layer, share);
  if (!hit || !hit.value[1]) return null;
  const [id] = hit.value;
  const names = Object.keys(passes.cryptoManifest?.[kind] ?? passes.light?.cryptoManifest?.[kind] ?? {});
  return names.find((name) => cryptoHash(name) === id) ?? `<${id.toPrecision(9)}>`;
}

export function createBackdrop(app, root, state, { changed, rebuild, kind }) {
  const canvas = h('canvas', { className: 'node-backdrop-picture', dataset: { testid: 'node-backdrop-picture' } });
  const border = h('div', { className: 'node-backdrop-border' });
  const read = h('div', { className: 'node-backdrop-read', dataset: { testid: 'node-backdrop-read' } });
  const el = h('div', { className: 'node-backdrop', dataset: { testid: 'node-backdrop-area' } }, canvas, border, read);
  el.style.display = 'none';
  let image = null; // what is shown, as light
  let drawn = null;
  let lastKey = null;
  let timer = 0;
  let busy = false;
  let again = false;
  let gone = false;
  let wanted = null; // the cryptomatte node things are picked for
  const on = () => Boolean(state.backdrop) && kind() === 'COMPOSITOR';
  const zoom = () => state.backZoom ?? 1;

  const source = () => lastViewer()?.image ?? app.renderResult?.linear ?? null;
  function draw() {
    image = source();
    const { exposure, gamma, viewTransform, viewCurves, whiteBalance } = app.doc.render;
    const look = `${exposure} ${gamma} ${viewTransform} ${JSON.stringify([viewCurves ?? 0, whiteBalance ?? 0])}`;
    if (image && (drawn?.image !== image || drawn.look !== look)) {
      drawn = { image, look };
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(toDisplay(image, { exposure, gamma, viewTransform, viewCurves, whiteBalance })), image.width, image.height), 0, 0);
    }
    canvas.style.display = image ? '' : 'none';
    border.style.display = image && app.doc.compositorBorder ? '' : 'none';
    if (!image) { read.textContent = t('Nothing has been rendered yet (F12)', '아직 렌더한 것이 없습니다 (F12)'); return; }
    const p = place();
    if (!p) return;
    Object.assign(canvas.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    const b = app.doc.compositorBorder;
    if (b) Object.assign(border.style, { left: `${p.x + b.x0 * p.w}px`, top: `${p.y + (1 - b.y1) * p.h}px`, width: `${(b.x1 - b.x0) * p.w}px`, height: `${(b.y1 - b.y0) * p.h}px` });
  }
  /** Where the picture lies in the editor, or null when none is shown. */
  function place() {
    if (!on() || !image || !root.clientWidth) return null;
    const [w, high] = [image.width * zoom(), image.height * zoom()];
    return { x: (root.clientWidth - w) / 2 + (state.backX ?? 0), y: (root.clientHeight - high) / 2 + (state.backY ?? 0), w, h: high };
  }
  /** A place in the editor as a share of the picture, y going up. */
  const share = (x, y) => { const p = place(); return p ? [(x - p.x) / p.w, 1 - (y - p.y) / p.h] : [0, 0]; };

  // ─────────────── following the tree
  async function work() {
    if (gone || !app.renderResult?.raw || app.isRendering?.()) return;
    if (busy) { again = true; return; }
    busy = true;
    const from = app.renderResult;
    try {
      const made = await recomposite(app.doc, from, app.images);
      if (app.renderResult === from) app.renderResult = made;
    } catch (error) { app.status(error?.message ?? String(error), true); }
    busy = false;
    if (again) { again = false; recompute(); }
    app.invalidate();
  }
  function recompute(now = false) { clearTimeout(timer); timer = setTimeout(work, now ? 0 : 160); }
  function update(space, key) {
    const show = on();
    el.style.display = show ? '' : 'none';
    root.classList.toggle('with-backdrop', show);
    if (!show) { lastKey = null; stopPicking(); return; }
    if (wanted && !space?.graph.nodes.some((n) => n.id === wanted)) stopPicking();
    const full = `${key} ${JSON.stringify(app.doc.compositorBorder ?? null)}`;
    if (lastKey !== full) { const first = lastKey === null; lastKey = full; if (!first || (!lastViewer() && app.doc.compositor?.nodes.some((n) => n.type === 'CMP_VIEWER'))) recompute(); }
    draw();
  }
  const refresh = () => { draw(); app.invalidate(); };
  const show = (want = true) => { state.backdrop = Boolean(want); if (!want) stopPicking(); el.style.display = on() ? '' : 'none'; image = source(); refresh(); };
  const look = (change) => { Object.assign(state, change); refresh(); };
  const fit = () => { image = source(); if (!image || !root.clientWidth) return false; look({ backZoom: Math.min(root.clientWidth / image.width, root.clientHeight / image.height) * 0.95, backX: 0, backY: 0 }); return true; };
  const zoomBy = (factor) => look({ backZoom: Math.max(0.01, Math.min(100, zoom() * factor)) });

  // ─────────────── reading and picking
  const local = (e) => { const r = root.getBoundingClientRect(); return share(e.clientX - r.left, e.clientY - r.top); };
  function say(at) {
    const hit = place() && colorAt(image, at);
    read.replaceChildren();
    if (!hit) return null;
    const [r, g, b, a] = hit.value;
    const shade = [r, g, b].map((x) => Math.round(Math.max(0, Math.min(1, x)) ** (1 / 2.2) * 255));
    read.append(h('i', { style: { background: `rgb(${shade.join(',')})` } }), `X:${hit.x} Y:${hit.y}   R:${shortNumber(r)} G:${shortNumber(g)} B:${shortNumber(b)} A:${shortNumber(a)}`);
    return hit.value;
  }
  function pick(e) {
    const s = app.ctx.nodeSpace?.state === state ? app.doc.compositor : null;
    const node = findNode(s, wanted);
    if (!node) return;
    const own = node.type === 'CMP_CRYPTOMATTE' ? mattePasses(node, { doc: app.doc, images: app.images, passes: app.renderResult?.raw?.passes }) : null;
    const passes = own ? own.passes : app.renderResult?.raw?.passes;
    const kinds = own ? [own.kind] : wiredKinds(s, node);
    const name = kinds.map((k) => matteAt(passes, k, local(e))).find(Boolean);
    if (!name) { app.status(passes?.light?.[`${kinds[0]}00`] ? t('Nothing is there', '그 자리에는 아무것도 없습니다') : node.values.from === 'IMAGE' ? t('The image has no cryptomatte to pick from', '이 이미지에는 고를 크립토매트가 없습니다') : t('Turn on the Cryptomatte pass of the view layer and render again', '뷰 레이어의 크립토매트 패스를 켜고 다시 렌더하세요'), true); return; }
    const have = words(node.values.matteId);
    const next = e.shiftKey || e.ctrlKey ? have.filter((x) => x !== name) : have.includes(name) ? have : [...have, name];
    if (next.length === have.length) return;
    node.values.matteId = next.join(', ');
    changed('Cryptomatte');
    rebuild();
  }
  function stopPicking() { if (!wanted) return false; wanted = null; root.classList.remove('picking'); app.status(''); rebuild(); return true; }
  function pickMatte(node) {
    if (wanted === node.id) { stopPicking(); return; }
    if (!state.backdrop) { show(true); fit(); }
    wanted = node.id;
    root.classList.add('picking');
    app.status(t('Click things in the backdrop to add them, Shift+click to take them out, Esc to end', '배경 그림에서 눌러 추가, Shift+클릭으로 빼기, Esc 로 끝내기'));
    rebuild();
  }
  /** A press the backdrop takes for itself: Alt+middle moves it, Alt+left reads it, and while picking a plain press picks. */
  function press(e) {
    if (!place()) return false;
    if (wanted && e.button === 0 && !e.altKey && !e.target.closest?.('.node, .finder')) { e.preventDefault(); pick(e); return true; }
    if (!e.altKey || e.ctrlKey || e.shiftKey || (e.button !== 0 && e.button !== 1) || e.target.closest?.('.node')) return false;
    e.preventDefault();
    drag(e, e.button === 1 ? mover(e) : (m) => say(local(m)));
    return true;
  }
  const mover = (e) => { const [x, y, bx, by] = [e.clientX, e.clientY, state.backX ?? 0, state.backY ?? 0]; return (m) => look({ backX: bx + m.clientX - x, backY: by + m.clientY - y }); };
  function drag(e, move) {
    const win = root.ownerDocument.defaultView;
    const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
    move(e);
  }
  const watch = new ResizeObserver(() => { if (on()) draw(); });
  watch.observe(root);

  return {
    el, show, update, place, share, press, pickMatte, stopPicking, recompute, refresh, fit, zoomBy, look, say, mover, at: local, picking: (node) => wanted === node.id, image: () => image,
    dispose() { gone = true; clearTimeout(timer); watch.disconnect(); },
  };
}
const findNode = (graph, id) => { for (const n of graph?.nodes ?? []) { if (n.id === id) return n; const inside = n.group?.graph && findNode(n.group.graph, id); if (inside) return inside; } return null; };
/** The cryptomatte kinds wired into a node that takes its layers from its inputs; all of them when that does not say. */
function wiredKinds(graph, node) {
  const from = (graph?.links ?? []).filter((l) => l.to === node.id && l.in.startsWith('Crypto')).map((l) => Object.values(KINDS).find((k) => l.out.startsWith(k))).filter(Boolean);
  return from.length ? [...new Set(from)] : Object.values(KINDS);
}
