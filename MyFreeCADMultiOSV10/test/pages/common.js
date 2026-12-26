// Shared by every file in test/pages (xtask test). The checks work with real pointer and key events.
const app = window.__app;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s, root = document) => root.querySelector(s);
const all = (s, root = document) => [...root.querySelectorAll(s)];
const must = (ok, text) => { if (!ok) throw new Error(text); };
const press = (s) => { const b = q(s); must(b, `no ${s}`); must(!b.disabled, `${s} is off`); b.click(); };
const { ask, bytes, text } = await import('/src/engine.js');
const view = app.view2d;
const at = (p) => { const r = view.canvas.getBoundingClientRect(); const [a, b] = view.toScreen(p); return { clientX: r.left + a, clientY: r.top + b }; };
const send = (type, p, more = {}) => view.canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...p, ...more }));
view.canvas.setPointerCapture = () => {};
/** A click at a place of the drawing. */
const click = (p, more = {}) => { send('pointermove', at(p), { buttons: 0, ...more }); send('pointerdown', at(p), more); send('pointerup', at(p), more); };
const drag = (a, b, more = {}) => { send('pointermove', at(a), { buttons: 0, ...more }); send('pointerdown', at(a), more); for (const t of [0.2, 0.6, 1]) send('pointermove', at([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), more); send('pointerup', at(b), more); };
const hover = (p) => send('pointermove', at(p), { buttons: 0 });
const key = (k, more = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
const until = async (f, words, ms = 15000) => { const from = performance.now(); while (!(await f())) { must(performance.now() - from < ms, words); await wait(40); } };
/** Types into the command line and presses Enter. */
const enter = (...lines) => { for (const l of lines) { const c = q('#command'); c.focus(); c.value = l; c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); } };
const type = (el, v) => { const e = typeof el === 'string' ? q(el) : el; must(e, `no ${el}`); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
const ok = async (id, b = 'ok') => { press(`[data-dialog=${id}] [data-b=${b}]`); await wait(40); };
const shapes = () => JSON.parse(text('save')).entities;
const count = (kind) => shapes().filter((e) => e.shape.kind === kind).length;
const close = (a, b, by = 1e-6) => Math.abs(a - b) <= by;
/** Forgets every drawing without asking, then an empty one. */
const blank = async () => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const t of ask('state').tabs) ask('close', { id: t.id }); app.paths.clear(); ask('new', {}); app.opened(); await until(() => view.w && view.scene, 'the drawing has no size'); view.go({ x: 50, y: 30, k: 5 }, false); await wait(20); };
const sample = async (id) => { await blank(); app.home(); press(`[data-sample="${id}"]`); await until(() => app.view !== 'start', `${id} does not open`); await wait(60); };
const near = (a, b) => Math.abs(a - b) < 1.01;
/** Buttons of a row share their height and top. */
const straight = (where, row) => { const b = all(row).filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect()); for (const r of b) must(b.every((o) => Math.abs(o.top - r.top) > r.height / 2 || (near(o.top, r.top) && near(o.height, r.height))), `${where}: a button stands out of its row`); };
/** Nothing runs out of the window, no button text is cut off. */
const tidy = (where) => {
  must(document.documentElement.scrollWidth <= innerWidth, `${where}: the page is wider than the window`);
  for (const b of all('.btn, .tabs > button')) {
    const r = b.getBoundingClientRect();
    if (!r.width || b.closest('.scroll, #start, .doc-tabs')) continue;
    must(r.right <= innerWidth + 1 && r.left >= -1, `${where}: ${b.title || b.textContent} is outside`);
    must(b.scrollWidth <= b.clientWidth + 1 || b.matches('.pick, .tool'), `${where}: ${b.textContent} is cut off`);
  }
};
