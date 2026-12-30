// The ruler over the pages in millimetres: the margins of the page (its shaded ends), the indents of the
// paragraph and its tab stops. All of them can be drawn with the mouse; a click sets a tab stop.
import { T } from './i18n.js';

const PT = 25.4 / 72;
export function makeRuler(app) {
  let host = null; let drag = null; let at = null; let known = ''; let info = null;
  function mount(el) {
    host = el;
    host.innerHTML = '<canvas class="ruler-canvas"></canvas><div class="ruler-marks"></div><div class="ruler-tip" hidden></div>';
    host.addEventListener('pointerdown', press);
    draw();
  }
  function draw() {
    if (!host || app.onStart || app.doc?.kind !== 'hwp' || !host.clientWidth) return;
    const v = app.view; const s = v.state;
    if (!s) return;
    const key = `${v.id}.${s.version}.${s.section}.${s.page}`;
    if (known !== key) { known = key; info = v.call('page_info'); }
    const r = v.ruler(info);
    if (!r) return;
    const canvas = host.firstChild; const dpr = devicePixelRatio || 1;
    const w = host.clientWidth; const h = host.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.style.width = `${w}px`; }
    if (canvas.height !== Math.round(h * dpr)) { canvas.height = Math.round(h * dpr); canvas.style.height = `${h}px`; }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const shift = v.el.getBoundingClientRect().left - host.getBoundingClientRect().left;
    const wide = r.width / r.mm; // the page in mm
    const left = info.left; const right = wide - info.right;
    // In a cell or a text box the paragraph stands elsewhere: its marks are measured from the page still.
    at = { x0: r.x + shift, mm: r.mm, left, right, wide, para: s.format.para };
    const px = (mm) => at.x0 + mm * at.mm;
    const css = getComputedStyle(host); const ink = css.color;
    c.fillStyle = css.getPropertyValue('--ruler-margin').trim() || 'rgba(0,0,0,.12)'; c.fillRect(px(0), 4, wide * at.mm, h - 8);
    c.fillStyle = css.getPropertyValue('--ruler-paper').trim() || '#fff'; c.fillRect(px(left), 4, (right - left) * at.mm, h - 8);
    c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = 1; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `9px ${css.fontFamily}`;
    let label = 10; while (label * at.mm < 28) label *= 2;
    c.beginPath();
    for (let v_ = Math.ceil(-left / 2) * 2; v_ <= wide - left; v_ += 2) {
      const x = Math.round(px(left + v_)) + 0.5;
      if (v_ && v_ % label === 0) { c.fillText(String(Math.abs(v_)), x, h / 2); continue; }
      if (2 * at.mm < 3.5 && v_ % 10) continue;
      const n = v_ % 10 === 0 ? 7 : 3; c.moveTo(x, h / 2 - n / 2); c.lineTo(x, h / 2 + n / 2);
    }
    c.stroke();
    if (drag) return;
    const p = at.para; const mark = (cls, name, mm, title, extra = '') => `<span class="${cls}" data-ruler="${name}" ${extra} style="left:${px(mm).toFixed(1)}px" title="${title}"></span>`;
    const l = left + (p.left ?? 0) * PT; const first = l + (p.indent ?? 0) * PT;
    host.children[1].innerHTML = [
      mark('ruler-margin-edge', 'marginLeft', left, T('왼쪽 여백', 'Left margin')), mark('ruler-margin-edge', 'marginRight', right, T('오른쪽 여백', 'Right margin')),
      mark('ruler-indent first', 'first', first, T('첫 줄', 'First line')), mark('ruler-indent left', 'left', l, T('왼쪽', 'Left')), mark('ruler-indent right', 'right', right - (p.right ?? 0) * PT, T('오른쪽', 'Right')),
      ...(p.tabs ?? []).map((t, i) => mark(`ruler-tab ${t.kind}`, 'tab', left + t.at * PT, T('탭 (끌어서 옮기고, 밖으로 끌면 지웁니다)', 'Tab stop (drag; off the ruler removes it)'), `data-i="${i}"`)),
    ].join('');
  }
  function press(event) {
    if (event.button || !at || !app.view) return;
    event.preventDefault();
    const handle = event.target.closest('[data-ruler]'); const { x0, mm, left, right, para } = at;
    const box = host.getBoundingClientRect();
    const place = (e) => { const v = (e.clientX - box.left - x0) / mm; return e.altKey ? v : Math.round(v * 2) / 2; };
    if (!handle) {
      const v = place(event);
      if (v > left && v < right) app.run('set_para', { tabs: [...(para.tabs ?? []), { at: +((v - left) / PT).toFixed(1), kind: 'left', leader: 'none' }].sort((a, b) => a.at - b.at) });
      return;
    }
    const name = handle.dataset.ruler; const tip = host.children[2]; let to = null; let off = false;
    const start = place(event); drag = name; handle.classList.add('dragging');
    const move = (e) => {
      to = Math.max(0, Math.min(at.wide, place(e))); off = name === 'tab' && Math.abs(e.clientY - box.top - box.height / 2) > 40;
      handle.style.left = `${x0 + to * mm}px`; handle.classList.toggle('removing', off);
      tip.hidden = false; tip.style.left = `${x0 + to * mm}px`; tip.textContent = `${(name === 'marginLeft' ? to : name === 'marginRight' ? at.wide - to : name === 'right' ? right - to : to - left).toFixed(1)} mm`;
    };
    const up = () => {
      removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true);
      drag = null; tip.hidden = true; handle.classList.remove('dragging');
      if (to === null || to === start) { draw(); return; }
      const pt = (v) => +(v / PT).toFixed(1);
      if (name === 'marginLeft') app.run('page_setup', { left: to }); else if (name === 'marginRight') app.run('page_setup', { right: +(at.wide - to).toFixed(1) });
      else if (name === 'left') app.run('set_para', { left: pt(to - left) }); else if (name === 'first') app.run('set_para', { indent: +(pt(to - left) - (para.left ?? 0)).toFixed(1) });
      else if (name === 'right') app.run('set_para', { right: pt(right - to) });
      else { const tabs = para.tabs.map((t, i) => (i === Number(handle.dataset.i) ? (off ? null : { ...t, at: pt(to - left) }) : t)).filter(Boolean); app.run('set_para', { tabs: tabs.sort((a, b) => a.at - b.at) }); }
    };
    addEventListener('pointermove', move, true); addEventListener('pointerup', up, true);
  }
  return { mount, draw };
}
