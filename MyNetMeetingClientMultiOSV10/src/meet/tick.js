// A timer that keeps its pace in a hidden or minimized window. A page's own timers fall to one call a
// second there, and a picture that is drawn (the camera's background, a part of a screen) would
// stand still for the others; a worker's timers do not.

let source = null;

/** Calls `fn` every `ms` until the returned function is called. */
export function every(ms, fn) {
  if (typeof Worker === 'function' && typeof URL.createObjectURL === 'function') {
    try {
      source ??= URL.createObjectURL(new Blob(['let t=0;onmessage=(e)=>{clearInterval(t);if(e.data)t=setInterval(()=>postMessage(0),e.data)};'], { type: 'text/javascript' }));
      const worker = new Worker(source);
      let timer = 0;
      let on = true;
      const fallback = () => { if (on && !timer) timer = setInterval(fn, ms); };
      worker.onmessage = () => { if (on) fn(); };
      // A page that may not start workers: the ordinary timer.
      worker.onerror = fallback;
      worker.postMessage(ms);
      return () => { on = false; clearInterval(timer); worker.terminate(); };
    } catch { /* no workers here */ }
  }
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
}
