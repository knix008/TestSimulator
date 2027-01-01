// Macros that start by themselves while their document is open: at a time (Application.OnTime), with a
// key (Application.OnKey) and again and again (the stand-in of SetTimer). They end with the document;
// Stop in a running macro ends the timers of its document too.

const all = new Map(); // doc → { times: [{ at, macro, handle }], timers: Map(id → { handle, macro, busy }), keys: Map(key → macro) }
const of = (doc) => { if (!all.has(doc)) all.set(doc, { times: [], timers: new Map(), keys: new Map() }); return all.get(doc); };

let start = () => Promise.resolve({ ok: false }); // (doc, macro, args) → the run's result
/** vba.js tells how a macro starts (it waits for one that runs). */
export const serve = (f) => { start = f; };

const days = () => { const d = new Date(); return (d.getTime() - d.getTimezoneOffset() * 60000) / 86400000 + 25569; };

/** Application.OnTime: `schedule` false takes one back. */
export function onTime(doc, { at, macro, schedule }) {
  const o = of(doc);
  if (!schedule) {
    const i = o.times.findIndex((x) => x.macro.toLowerCase() === macro.toLowerCase() && Math.abs(x.at - at) < 1 / 86400);
    if (i >= 0) clearTimeout(o.times.splice(i, 1)[0].handle);
    return;
  }
  const item = { at, macro, handle: 0 };
  const wait = () => {
    const ms = (at - days()) * 86400000;
    // (A timer holds 24 days at most.)
    item.handle = setTimeout(() => {
      if (ms > 2e9) { wait(); return; }
      o.times = o.times.filter((x) => x !== item);
      start(doc, macro);
    }, Math.min(2e9, Math.max(0, ms)));
  };
  o.times.push(item);
  wait();
}

/** SetTimer's stand-in; without `macro` the timer ends. `args`: what the procedure is given. */
export function timer(doc, { id, ms, macro }, args = []) {
  const o = of(doc);
  clearInterval(o.timers.get(id)?.handle);
  o.timers.delete(id);
  if (!macro) return;
  const item = { macro, busy: false };
  item.handle = setInterval(async () => {
    if (item.busy) return; // the last one still runs
    item.busy = true;
    const r = await start(doc, macro, args.length ? [0, 275, id, Math.round(performance.now())] : []);
    item.busy = false;
    if (!r?.ok) timer(doc, { id });
  }, ms);
  o.timers.set(id, item);
}

const NAMES = { BACKSPACE: 'Backspace', BS: 'Backspace', BREAK: 'Pause', CAPSLOCK: 'CapsLock', CLEAR: 'Clear', DELETE: 'Delete', DEL: 'Delete', DOWN: 'ArrowDown', END: 'End', ENTER: 'Enter', '~': 'Enter', RETURN: 'Enter', ESCAPE: 'Escape', ESC: 'Escape', HELP: 'Help', HOME: 'Home', INSERT: 'Insert', INS: 'Insert', LEFT: 'ArrowLeft', NUMLOCK: 'NumLock', PGDN: 'PageDown', PGUP: 'PageUp', RIGHT: 'ArrowRight', SCROLLLOCK: 'ScrollLock', TAB: 'Tab', UP: 'ArrowUp' };
/** "^+{F1}" → "Ctrl+Shift+F1" (how the app names keys). */
export function keyName(text) {
  const mods = new Set();
  let s = String(text ?? '');
  while (s.length > 1 && '^+%'.includes(s[0])) { mods.add(s[0]); s = s.slice(1); }
  const inner = /^\{(.+)\}$/.exec(s)?.[1] ?? s;
  const key = NAMES[inner.toUpperCase()] ?? (/^f\d{1,2}$/i.test(inner) ? inner.toUpperCase() : inner === ' ' ? 'Space' : inner.length === 1 ? inner.toUpperCase() : inner);
  return [...(mods.has('^') ? ['Ctrl'] : []), ...(mods.has('+') ? ['Shift'] : []), ...(mods.has('%') ? ['Alt'] : []), key].join('+');
}

/** Application.OnKey: a macro for a key, '' for a key that does nothing, null for the app's own meaning again. */
export function onKey(doc, { key, macro }) {
  const { keys } = of(doc);
  if (macro === null || macro === undefined) keys.delete(keyName(key)); else keys.set(keyName(key), macro);
}

/** A key was pressed in the document: true when a macro took it. */
export function pressed(doc, key) {
  const macro = all.get(doc)?.keys.get(key);
  if (macro === undefined) return false;
  if (macro) start(doc, macro);
  return true;
}

/** What waits for a document (the macro list and the tests show it). */
export const waiting = (doc) => { const o = all.get(doc); return { times: o?.times.map(({ at, macro }) => ({ at, macro })) ?? [], timers: [...(o?.timers.keys() ?? [])], keys: [...(o?.keys.keys() ?? [])] }; };

/** Everything (the document is closed), or the timers only (the user stopped a macro). */
export function forget(doc, { keys = true } = {}) {
  const o = all.get(doc);
  if (!o) return;
  o.times.forEach((x) => clearTimeout(x.handle));
  o.timers.forEach((x) => clearInterval(x.handle));
  o.times = [];
  o.timers.clear();
  if (keys) all.delete(doc);
}

/** A short sound (Beep). */
export function beep() {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0.05;
    tone.frequency.value = 800;
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.15);
    tone.onended = () => audio.close();
  } catch { /* no sound here */ }
}

