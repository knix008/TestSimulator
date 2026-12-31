// The card that says how far long work is, drawn on a canvas. As a worker it draws on a canvas handed over by
// the page and so keeps moving while the page itself is busy; without such canvases the page draws with it.
export const CARD = { width: 420, height: 132 };

/** The painter of one canvas: tell(message) with { start } | { at, note } | { stop }. */
export function painter(canvas, later = (fn) => setTimeout(fn, 33)) {
  const g = canvas.getContext('2d');
  let job = null; let shown = 0; let timer = 0;
  const { width: W, height: H } = CARD;
  const round = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  function short(text, room) { if (g.measureText(text).width <= room) return text; let n = text.length; while (n > 1 && g.measureText(`${text.slice(0, n)}…`).width > room) n -= 1; return `${text.slice(0, n)}…`; }
  function draw(now) {
    const { look: k, dpr } = job;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.save(); g.shadowColor = 'rgba(0,0,0,.32)'; g.shadowBlur = 18; g.shadowOffsetY = 5;
    round(14, 10, W - 28, H - 32, 12); g.fillStyle = k.surface; g.fill(); g.restore();
    round(14.5, 10.5, W - 29, H - 33, 12); g.strokeStyle = k.border; g.lineWidth = 1; g.stroke();
    // A turning ring: something is going on even while the number stands still.
    g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.arc(42, 39, 9, 0, Math.PI * 2); g.strokeStyle = k.track; g.stroke();
    const a = (now / 160) % (Math.PI * 2); g.beginPath(); g.arc(42, 39, 9, a, a + 1.7); g.strokeStyle = k.accent; g.stroke();
    g.textBaseline = 'middle'; g.textAlign = 'left';
    const right = W - 32 - (job.cancel ? 86 : 0);
    g.fillStyle = k.text; g.font = `600 14px ${k.font}`; g.fillText(short(job.title, right - 64), 64, 31);
    g.fillStyle = k.muted; g.font = `12px ${k.font}`; g.fillText(short(job.name, right - 64), 64, 49);
    const [x, y, w, h] = [30, 66, W - 60, 7];
    round(x, y, w, h, 3.5); g.fillStyle = k.track; g.fill();
    g.save(); round(x, y, w, h, 3.5); g.clip(); g.fillStyle = k.accent;
    if (job.at === null) { const s = ((now / 1100) % 1.35) - 0.35; round(x + s * w, y, w * 0.35, h, 3.5); g.fill(); } else {
      shown += (job.at - shown) * 0.35;
      round(x, y, Math.max(h, w * shown), h, 3.5); g.fill();
    }
    g.restore();
    g.fillStyle = k.muted; g.font = `12px ${k.font}`; g.fillText(short(job.note, w - 60), x, 89);
    if (job.at !== null) { g.textAlign = 'right'; g.fillStyle = k.text; g.font = `600 12px ${k.font}`; g.fillText(`${Math.round(shown * 100)} %`, x + w, 89); }
  }
  function turn() {
    timer = 0;
    if (!job) return;
    const now = performance.now();
    if (now >= job.from) draw(now);
    timer = later(turn);
  }
  return (m) => {
    if (m.start) {
      job = { at: null, note: '', ...m.start, from: performance.now() + m.start.wait };
      shown = 0;
      const [w, h] = [Math.round(W * job.dpr), Math.round(H * job.dpr)];
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (!timer) turn();
    } else if (m.stop) { job = null; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); } else if (job) Object.assign(job, m);
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  let tell = null;
  globalThis.onmessage = ({ data }) => { if (data.canvas) tell = painter(data.canvas); else tell?.(data); };
}
