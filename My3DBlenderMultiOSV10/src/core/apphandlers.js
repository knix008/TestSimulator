// bpy.app.handlers and bpy.app.timers: functions of scripts that are called when something happens, or after a while. They belong to
// the program, not to one script's interpreter, as in Blender: a handler a script appended stays until the next file is opened,
// unless it is marked @persistent. python.js says how a function of either Python is called (setHandlerCaller).

export const HANDLER_KINDS = [
  'frame_change_pre', 'frame_change_post', 'depsgraph_update_pre', 'depsgraph_update_post', 'load_pre', 'load_post', 'load_factory_startup_post',
  'save_pre', 'save_post', 'render_init', 'render_pre', 'render_post', 'render_stats', 'render_write', 'render_complete', 'render_cancel',
  'undo_pre', 'undo_post', 'redo_pre', 'redo_post', 'version_update', 'annotation_pre', 'annotation_post', 'composite_pre', 'composite_post', 'composite_cancel',
];
/** { kind: [function] }: the lists scripts append to. */
export const handlers = Object.fromEntries(HANDLER_KINDS.map((k) => [k, []]));
export const PERSISTENT = Symbol('persistent');

let caller = null;
/** `fn(handler, ctx, args)` calls one function of a script; it throws what the function raised, in words. */
export function setHandlerCaller(fn) { caller = fn; }

let firing = 0;
/** Calls the handlers of `kind`. One that fails is reported and the rest still run; handlers that change things fire no more of their own. */
export function fireHandlers(kind, ctx, ...args) {
  const list = handlers[kind];
  if (!list?.length || !caller || firing > 0) return;
  firing++;
  try {
    for (const fn of [...list]) {
      try { caller(fn, ctx, args); } catch (error) { ctx.report?.('ERROR', `${kind}: ${error.message ?? error}`, `${kind}: ${error.message ?? error}`); }
    }
  } finally { firing--; }
}

/** Opening a file drops the handlers that are not marked persistent, as Blender does. */
export function dropForNewFile() {
  for (const list of Object.values(handlers)) for (let i = list.length - 1; i >= 0; i--) if (!list[i]?.[PERSISTENT]) list.splice(i, 1);
  for (const t of [...timers]) if (!t.persistent) unregisterTimer(t.fn);
}

// ─────────────── timers: `fn()` after `first` seconds, again after what it returns, until it returns None

const timers = [];
let clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) };
/** Tests run the timers by hand. */
export function useTimerClock(next) { clock = next; }

export function registerTimer(fn, ctx, { first = 0, persistent = false } = {}) {
  unregisterTimer(fn);
  const t = { fn, ctx, persistent, id: null };
  const later = (seconds) => {
    t.id = clock.set(() => {
      let again = null;
      try { again = caller ? caller(fn, ctx, []) : null; } catch (error) { ctx.report?.('ERROR', `timer: ${error.message ?? error}`, `타이머: ${error.message ?? error}`); }
      ctx.notify?.({ id: 'app.timer' });
      const wait = typeof again === 'number' ? again : again?.v;
      if (typeof wait === 'number' && Number.isFinite(wait) && timers.includes(t)) later(Math.max(0, wait));
      else unregisterTimer(fn);
    }, seconds * 1000);
  };
  timers.push(t);
  later(Math.max(0, first));
}
export function unregisterTimer(fn) {
  const i = timers.findIndex((t) => t.fn === fn);
  if (i < 0) return false;
  clock.clear(timers[i].id);
  timers.splice(i, 1);
  return true;
}
export const timerRegistered = (fn) => timers.some((t) => t.fn === fn);
