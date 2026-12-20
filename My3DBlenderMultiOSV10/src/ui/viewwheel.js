// What a turn of the wheel, two fingers or a pinch on a touchpad ask for, whatever steps the device sends them in.

/** Pixels of a line and of a page, for browsers that count in those. */
const UNIT = [1, 100 / 3, 800];
const mac = () => /mac/i.test(globalThis.navigator?.platform ?? '');

/**
 * One wheel event: dx and dy in pixels, `notches` of an ordinary wheel (touchpads and fine wheels send parts of one), and whether it is a pinch:
 * those arrive as Ctrl + wheel although nobody holds Ctrl.
 */
export function readWheel(e, { ctrlHeld = null, ratio = 1 } = {}) {
  const k = UNIT[e.deltaMode ?? 0] ?? 1;
  const [dx, dy] = [(e.deltaX ?? 0) * k, (e.deltaY ?? 0) * k];
  const small = !e.deltaMode && Math.abs(dy) < 50;
  const pinch = Boolean(e.ctrlKey) && small && (ctrlHeld === false || (ctrlHeld === null && !Number.isInteger(e.deltaY)));
  // Shift turns a wheel sideways in some browsers.
  const along = dy || dx;
  return { dx, dy, along, notches: Math.max(-8, Math.min(8, (along * ratio) / 100)), pinch };
}

/** Whole steps out of parts of them: the first turn counts at once, then one for each notch. */
export function createSteps(rest = 250) {
  let [sum, last, way] = [0, -Infinity, 0];
  return (notches, time) => {
    const sign = Math.sign(notches);
    if (!sign) return 0;
    if (time - last > rest || sign !== way) { sum = 0; last = time; way = sign; const n = Math.max(1, Math.round(Math.abs(notches))); return sign * n; }
    last = time;
    sum += Math.abs(notches);
    const whole = Math.floor(sum + 1e-6);
    sum -= whole;
    return sign * whole;
  };
}

/** Reads the wheel over an element. Ctrl is followed by the keys and the pointer, which a pinch does not touch. */
export function createWheel(el) {
  const win = el.ownerDocument.defaultView ?? window;
  let held = false;
  const key = (e) => { held = e.type === 'blur' ? false : e.key === 'Control' ? e.type === 'keydown' : Boolean(e.ctrlKey); };
  for (const type of ['keydown', 'keyup', 'pointermove', 'pointerdown', 'blur']) win.addEventListener(type, key, true);
  const steps = createSteps();
  return {
    read: (e) => readWheel(e, { ctrlHeld: held, ratio: mac() ? 1 : win.devicePixelRatio || 1 }),
    steps,
    dispose() { for (const type of ['keydown', 'keyup', 'pointermove', 'pointerdown', 'blur']) win.removeEventListener(type, key, true); },
  };
}
