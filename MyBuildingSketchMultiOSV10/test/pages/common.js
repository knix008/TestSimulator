// Shared by every file in test/pages (xtask test). The checks work with real pointer and key events.
const app = window.__app;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => document.querySelector(s);
const must = (ok, text) => { if (!ok) throw new Error(text); };
const press = (s) => { const b = q(s); must(b, `no ${s}`); b.click(); };
const { ask: ask0, bytes: bytes0 } = await import("/src/engine.js");
const count = (c) => app.state.count[c] ?? 0;
const at = ([x, y]) => { const r = app.plan.canvas.getBoundingClientRect(); const [a, b] = app.plan.toScreen([x, y]); return { clientX: r.left + a, clientY: r.top + b }; };
const send = (type, p, more = {}) => app.plan.canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, ...p, ...more }));
app.plan.canvas.setPointerCapture = () => {};
const click = (p) => { send('pointermove', at(p)); send('pointerdown', at(p)); send('pointerup', at(p)); };
const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }));
/** Waits for what comes from the engine beside the page. */
const until = async (f, text, ms = 60000) => { const from = performance.now(); while (!f()) { must(performance.now() - from < ms, text); await wait(50); } };
// The drawing checks want the whole window; problems.js looks at the lower panel as it is at first.
if (!window.__below) { app.keep({ bottom: false }); }
/** Nothing runs out of the window, no button text is cut off. */
const tidy = (where) => {
  must(document.documentElement.scrollWidth <= innerWidth, `${where}: the page is wider than the window`);
  for (const b of document.querySelectorAll('.btn, .tabs > button')) {
    const r = b.getBoundingClientRect();
    if (!r.width || b.closest('.scroll, #start')) continue;
    must(r.right <= innerWidth + 1 && r.left >= -1, `${where}: ${b.title || b.textContent} is outside`);
    must(b.scrollWidth <= b.clientWidth + 1 || b.classList.contains('pick'), `${where}: ${b.textContent} is cut off`);
  }
};
/** Says yes when unsaved work is in the way. */
const answer = async () => { await wait(40); q('[data-dialog=confirm] [data-b=yes], [data-dialog=unsaved] [data-b=drop]')?.click(); await wait(40); };
const blank = async () => { app.saved = true; app.view = 'plan'; await app.run('new'); app.plan.origin = [5000, 3500]; app.plan.scale = 0.05; app.plan.draw(); };
const sample = async (id) => { app.saved = true; app.home(); press(`[data-sample="${id}"]`); for (let i = 0; i < 100 && app.view === 'start'; i++) await wait(50); await wait(150); };
const tab = (id) => { if (app.tab !== id) press(`[data-act=tools-${id}]`); };
const type = (el, v) => { const e = typeof el === 'string' ? q(el) : el; must(e, `no ${el}`); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
const ok = async (id, b = 'ok') => { press(`[data-dialog=${id}] [data-b=${b}]`); await wait(60); };
const first = (cat) => app.all(cat)[0];
const choose = (...ids) => { app.selected.clear(); for (const i of ids) app.selected.add(i); app.rightPanel(); app.status(); app.mark(); };
/** Four walls 9 × 7 m with a floor. */
const box = async () => { await blank(); tab('arch'); press('[data-act=tool-rectwall]'); click([0, 0]); click([9000, 7000]); press('[data-act=tool-floor]'); for (const p of [[0, 0], [9000, 0], [9000, 7000], [0, 7000]]) click(p); key('Enter'); key('Escape'); };
const middle = (s) => { const r = q(s).getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
