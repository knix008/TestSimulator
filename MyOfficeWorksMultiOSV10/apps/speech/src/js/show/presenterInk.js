// Presenter view ink: draw with the pen / highlighter or erase straight on the current-slide
// preview (strokes go to the audience as 'stroke' / 'eraseAt' commands), the ink of the show
// drawn over the preview, and the colour / width menu of the pen and highlighter.
import { drawShowStroke, PEN_SWATCHES, HL_SWATCHES, PEN_WIDTHS, HL_WIDTHS } from './inkTools.js';

/**
 * @param host      #pv-current
 * @param getState  () → the audience state (tool, colours, widths, slideId)
 * @param getDoc    () → the document
 * @param cmd       (name, extra) → sends a show command
 */
export function presenterInk(host, getState, getDoc, cmd) {
  const ink = new Map();   // slide id → strokes
  const canvas = () => {
    let cv = host.querySelector('canvas.pv-ink');
    const sl = host.querySelector('.slide');
    if (!sl) return null;
    if (!cv) { cv = document.createElement('canvas'); cv.className = 'pv-ink'; host.appendChild(cv); }
    const r = sl.getBoundingClientRect(), hr = host.getBoundingClientRect();
    cv.style.cssText = `position:absolute;left:${r.left - hr.left}px;top:${r.top - hr.top}px;width:${r.width}px;height:${r.height}px;pointer-events:none;z-index:3`;
    const d = getDoc();
    if (cv.width !== d.size.w) { cv.width = d.size.w; cv.height = d.size.h; }
    return cv;
  };
  const paint = (extra) => {
    const cv = canvas(); if (!cv) return;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    for (const s of [...(ink.get(getState().slideId) || []), ...(extra ? [extra] : [])]) { g.globalAlpha = s.alpha ?? 1; drawShowStroke(g, s); }
    g.globalAlpha = 1;
  };
  const toSlide = (e) => {
    const sl = host.querySelector('.slide'); const r = sl.getBoundingClientRect(); const d = getDoc();
    return { x: ((e.clientX - r.left) / r.width) * d.size.w, y: ((e.clientY - r.top) / r.height) * d.size.h, p: 0.5, t: Math.round(e.timeStamp) };
  };
  host.addEventListener('pointerdown', (e) => {
    const st = getState();
    if (e.button !== 0 || !['pen', 'highlighter', 'eraser'].includes(st.tool) || !host.querySelector('.slide')) return;
    e.preventDefault();
    try { host.setPointerCapture(e.pointerId); } catch { /* */ }
    if (st.tool === 'eraser') {
      let prev = null;
      const mv = (ev) => { const p = toSlide(ev); cmd('eraseAt', { p, prev }); prev = p; };
      mv(e);
      const up = () => { host.removeEventListener('pointermove', mv); host.removeEventListener('pointerup', up); };
      host.addEventListener('pointermove', mv); host.addEventListener('pointerup', up);
      return;
    }
    const hl = st.tool === 'highlighter';
    const stroke = { kind: hl ? 'highlighter' : 'pen', color: hl ? st.highlighterColor : st.penColor, width: hl ? st.hlWidth : st.penWidth, alpha: hl ? st.hlOpacity : 1, pts: [toSlide(e)] };
    const mv = (ev) => { stroke.pts.push(toSlide(ev)); paint(stroke); };
    const up = () => { host.removeEventListener('pointermove', mv); host.removeEventListener('pointerup', up); cmd('stroke', { stroke }); };
    host.addEventListener('pointermove', mv); host.addEventListener('pointerup', up);
  });
  return {
    set(slideId, strokes) { ink.set(slideId, strokes || []); paint(); },
    paint,
    /** The colour / width menu (a pop-up under the anchor button). */
    menu(anchor) {
      document.querySelector('.pv-ink-menu')?.remove();
      const st = getState();
      const m = document.createElement('div');
      m.className = 'pv-ink-menu';
      m.style.cssText = 'position:fixed;z-index:50;background:#1f2328;border:1px solid #444;border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:8px;color:#ddd;font:12px Segoe UI,Malgun Gothic,sans-serif';
      const row = (label, kids) => { const r = document.createElement('div'); r.style.cssText = 'display:flex;gap:5px;align-items:center;flex-wrap:wrap;max-width:360px'; const s = document.createElement('span'); s.textContent = label; s.style.width = '70px'; r.append(s, ...kids); return r; };
      const sw = (c, on, fn, cls) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.dataset.color = c; b.style.cssText = `width:22px;height:22px;border-radius:50%;background:${c};border:2px solid ${on ? '#fff' : '#555'};padding:0;cursor:pointer`; b.onclick = () => { fn(c); m.remove(); }; return b; };
      const wd = (w, on, fn, cls) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = String(w); b.style.cssText = `min-width:30px;height:24px;border-radius:5px;border:1px solid ${on ? '#3b82f6' : '#555'};background:#2b2f35;color:#ddd;cursor:pointer`; b.onclick = () => { fn(w); m.remove(); }; return b; };
      const custom = (v, fn) => { const i = document.createElement('input'); i.type = 'color'; i.value = /^#[0-9a-f]{6}$/i.test(v || '') ? v : '#ff0000'; i.style.cssText = 'width:30px;height:24px;border:0;padding:0;background:none'; i.onchange = () => { fn(i.value); m.remove(); }; return i; };
      m.append(
        row('Pen', [...PEN_SWATCHES.map((c) => sw(c, st.penColor === c, (v) => cmd('penColor', { color: v }), 'pvi-pen')), custom(st.penColor, (v) => cmd('penColor', { color: v }))]),
        row('', PEN_WIDTHS.map((w) => wd(w, st.penWidth === w, (v) => cmd('inkOption', { key: 'penWidth', value: v }), 'pvi-penw'))),
        row('Highlighter', [...HL_SWATCHES.map((c) => sw(c, st.highlighterColor === c, (v) => cmd('hlColor', { color: v }), 'pvi-hl')), custom(st.highlighterColor, (v) => cmd('hlColor', { color: v }))]),
        row('', HL_WIDTHS.map((w) => wd(w, st.hlWidth === w, (v) => cmd('inkOption', { key: 'hlWidth', value: v }), 'pvi-hlw'))),
      );
      document.body.appendChild(m);
      const r = anchor.getBoundingClientRect();
      m.style.left = `${Math.max(8, r.left)}px`; m.style.top = `${Math.max(8, r.top - m.offsetHeight - 8)}px`;
      setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }), 0);
    },
  };
}
