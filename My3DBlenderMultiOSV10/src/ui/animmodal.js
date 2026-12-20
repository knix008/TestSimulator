// Tools of the animation editors that follow the pointer until a click: every step runs the operator on what was there at the start, so that
// what is seen while moving is what a click leaves, as one step to undo, adjustable afterwards.
import { shownTargets } from '../core/animchannels.js';
import { defaultsOf, getOp } from '../core/ops.js';
import { t } from './i18n.js';

const copy = (x) => JSON.parse(JSON.stringify(x));
/** Puts an object's fields back, keeping the object itself. */
const put = (to, from) => { for (const k of Object.keys(to)) if (!(k in from)) delete to[k]; Object.assign(to, from); };

/** Everything the tools can change, kept aside: calling the answer puts it back, in the very same lists, which actions share. */
export function keepAnimation(doc) {
  const undo = [];
  for (const { target } of shownTargets(doc)) {
    const { anim } = target;
    if (!anim) continue;
    const curves = Object.entries(anim.fcurves ?? {}).map(([path, keys]) => [path, keys, copy(keys)]);
    const { fcurves } = anim;
    const strips = (anim.nla ?? []).map((s) => [s, { ...s, ...(s.modifiers ? { modifiers: copy(s.modifiers) } : {}) }]);
    const tracks = anim.nlaTracks?.map((x) => [x, { ...x }]);
    const said = copy({ meta: anim.meta, groups: anim.groups });
    const shallow = { ...anim };
    undo.push(() => {
      put(anim, shallow);
      if (fcurves) { for (const k of Object.keys(fcurves)) delete fcurves[k]; for (const [path, keys, was] of curves) { keys.splice(0, keys.length, ...copy(was)); fcurves[path] = keys; } }
      for (const [name, was] of Object.entries(said)) if (anim[name]) put(anim[name], copy(was));
      if (anim.nla) anim.nla = strips.map(([s, was]) => { put(s, was); return s; });
      if (tracks) anim.nlaTracks = tracks.map(([x, was]) => { put(x, was); return x; });
    });
  }
  const holders = [doc, ...(doc.actions ?? []).filter((a) => a.markers)].map((h) => [h, h.markers ? h.markers.map((m) => ({ ...m })) : null]);
  const rest = { actions: doc.actions && [...doc.actions], nlaActive: doc.nlaActive, animActive: doc.animActive, graphCursor: doc.graphCursor };
  return () => {
    for (const back of undo) back();
    for (const [h, list] of holders) if (list) h.markers = list.map((m) => ({ ...m }));
    for (const [k, v] of Object.entries(rest)) if (v === undefined) delete doc[k]; else doc[k] = k === 'actions' ? [...v] : v;
  };
}

/**
 * Starts a tool. `spec`: { id, props(m), text(props), release, empty(props) }. `m` says where the pointer is: { x, y, dx, dy, shift, ctrl, axis, typed }.
 * `release` ends it when the button comes up (a drag) instead of on a click. Returns { cancel }.
 */
export function startTool(app, canvas, spec, start) {
  const { ctx } = app;
  const op = getOp(spec.id);
  const win = canvas.ownerDocument.defaultView;
  const back = keepAnimation(app.doc);
  const doc = app.doc;
  const m = { x: start.x, y: start.y, dx: 0, dy: 0, shift: false, ctrl: false, axis: null, typed: '' };
  let now = null;
  let over = false;
  let moved = false;
  const show = () => {
    if (app.doc !== doc) { finish(false); return; }
    back();
    now = spec.props({ ...m, number: m.typed === '' || m.typed === '-' ? null : Number(m.typed) });
    if (!spec.empty?.(now)) { try { op.exec(ctx, { ...defaultsOf(op), ...now }); } catch (error) { app.status(error.message, true); } }
    app.setFrame(doc.frame);
    spec.changed?.(now);
    app.status(`${t(op.en, op.ko)}: ${spec.text(now)}${m.axis ? ` · ${m.axis.toUpperCase()}` : ''}  —  ${spec.release ? t('release to finish · Esc cancels', '놓으면 끝 · Esc 취소') : t('click or Enter to finish · Esc or right click cancels · type a number', '클릭이나 Enter 로 끝 · Esc 나 오른쪽 클릭 취소 · 숫자 입력 가능')}`);
  };
  const finish = (keep) => {
    if (over) return;
    over = true;
    for (const [type, fn] of Object.entries(on)) win.removeEventListener(type, fn, true);
    app.animTool = null;
    if (app.doc === doc) { back(); app.setFrame(doc.frame); }
    app.status('');
    if (keep && now && !spec.empty?.(now)) app.op(spec.id, now);
    spec.done?.(keep && moved);
  };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const on = {
    pointermove: (e) => {
      const [x, y] = at(e);
      if (!moved && spec.release && Math.hypot(x - start.x, y - start.y) < 3) return;
      moved = true;
      const k = e.shiftKey ? 0.1 : 1;
      Object.assign(m, { dx: m.dx + (x - m.x) * k, dy: m.dy + (y - m.y) * k, x, y, shift: e.shiftKey, ctrl: e.ctrlKey });
      show();
    },
    pointerdown: (e) => { e.preventDefault(); e.stopPropagation(); if (!spec.release) finish(e.button === 0); },
    pointerup: (e) => { if (!spec.release) return; e.stopPropagation(); finish(moved); },
    contextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
    keydown: (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') finish(false);
      else if (e.key === 'Enter' || e.key === ' ') finish(true);
      else if (/^[xy]$/i.test(e.key) && spec.axes) { const a = e.key.toLowerCase(); m.axis = m.axis === a ? null : a; show(); } else if (/^[\d.]$/.test(e.key)) { m.typed += e.key; show(); } else if (e.key === '-') { m.typed = m.typed.startsWith('-') ? m.typed.slice(1) : `-${m.typed}`; show(); } else if (e.key === 'Backspace') { m.typed = m.typed.slice(0, -1); show(); }
    },
  };
  const listen = () => { if (!over) for (const [type, fn] of Object.entries(on)) win.addEventListener(type, fn, true); };
  // The click that started it must not end it; a drag is already under way, and its button may come up at once.
  if (spec.release) listen(); else setTimeout(listen);
  app.animTool = { id: spec.id, cancel: () => finish(false), accept: () => finish(true) };
  if (!spec.release) show();
  return app.animTool;
}
