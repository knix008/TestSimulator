// Shared by every file in test/pages (xtask test). The checks work with real pointer and key events,
// on a made-up land from the test server (xtask/src/serve.rs).
const app = window.__app;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const must = (ok, text) => { if (!ok) throw new Error(text); };
const close = (a, b, by, text) => must(Math.abs(a - b) <= by, `${text}: ${a} instead of ${b}`);
const press = (s) => { const b = q(s); must(b, `no ${s}`); b.click(); };
const until = async (f, text, ms = 30000) => { const from = performance.now(); while (!f()) { must(performance.now() - from < ms, text); await wait(40); } };
const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }));
const type = (el, v) => { const e = typeof el === 'string' ? q(el) : el; must(e, `no ${el}`); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
const ok = async (id, b = 'ok') => { press(`[data-dialog=${id}] [data-b=${b}]`); await wait(60); };
/** The land is there, with its picture, its houses and its shadow. */
const made = () => until(() => !app.doc.picked || !app.stale && !app.making && !app.scene.working, 'the land was not made');
/** A small area with the made-up land. */
const land = async (more = {}) => { app.saved = true; app.keep({ detail: 'fast' }); await app.opened(app.fresh({ name: 'test', region: { lon: 127.5, lat: 37.5, w: 6000, h: 5000 }, map: 'osm', date: '2026-06-21', minutes: 900, zone: 'Asia/Seoul', ...more }), { view: 'split' }); await made(); await wait(80); };
/** Where a place of the map lies in the window, and events there. */
const spotOf = ([lon, lat]) => { const c = q('#flat canvas').getBoundingClientRect(); const [x, y] = app.flat.toScreen(lon, lat); return { clientX: c.left + x, clientY: c.top + y }; };
const send = (el, kind, at, more = {}) => el.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: kind === 'pointerup' ? 0 : 1, ...at, ...more }));
const tap = async (p, el = q('#flat canvas'), more = {}) => { const at = Array.isArray(p) ? spotOf(p) : p; send(el, 'pointermove', at, { buttons: 0 }); send(el, 'pointerdown', at, more); send(el, 'pointerup', at, more); await wait(20); };
const middle = (s) => { const r = q(s).getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
/** Nothing runs out of the window, no button text is cut off. */
const tidy = (where) => {
  must(document.documentElement.scrollWidth <= innerWidth, `${where}: the page is wider than the window`);
  for (const b of document.querySelectorAll('.btn, .tabs > button')) {
    const r = b.getBoundingClientRect();
    if (!r.width || b.closest('.scroll, #start')) continue;
    must(r.right <= innerWidth + 1 && r.left >= -1, `${where}: ${b.title || b.textContent} is outside`);
    must(b.scrollWidth <= b.clientWidth + 1 || b.classList.contains('pick'), `${where}: ${b.title || b.textContent} is cut off`);
  }
};
HTMLCanvasElement.prototype.setPointerCapture = () => {};
