// The Presenter Coach's live feedback box over the slide show. Used by the in-page show (main
// window) and by the desktop audience window (show.html), which gets it as the 'coach-hud'
// event — so it carries its own styles (show.html does not load proof.css).
// payload: { hide } | { pace: 'slow'|'good'|'fast'|null, paceText, fillersText, interim, icon }

const STYLE = 'position:absolute;right:18px;bottom:18px;z-index:60;display:flex;gap:10px;align-items:center;padding:6px 12px;border-radius:18px;background:rgba(15,23,42,.78);color:#fff;font:13px/1.3 system-ui,sans-serif;pointer-events:none;max-width:60vw';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function renderCoachHud(container, p) {
  if (!container) return;
  let el = container.querySelector(':scope > .coach-hud');
  if (!p || p.hide) { el?.remove(); return; }
  if (!el) { el = container.ownerDocument.createElement('div'); el.className = 'coach-hud'; el.style.cssText = STYLE; container.appendChild(el); }
  const paceColor = p.pace === 'good' ? '#4ade80' : p.pace ? '#fbbf24' : '#fff';
  el.innerHTML = `${p.icon ? `<span style="width:18px;height:18px;display:inline-flex">${p.icon}</span>` : ''}<span class="ch-pace ${esc(p.pace || '')}" style="color:${paceColor}">${esc(p.paceText)}</span>`
    + `${p.fillersText ? `<span class="ch-fill">${esc(p.fillersText)}</span>` : ''}${p.interim ? `<span class="ch-int" style="opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.interim)}</span>` : ''}`;
  const svg = el.querySelector('svg');
  if (svg) { svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); }
}
