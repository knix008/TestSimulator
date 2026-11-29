// Helpers installed in the app page (window.__t) for the E2E suites: waiting, popups as frames, request tabs, and
// putting the app back into a known state. Shared by the web and desktop suites.
export const PAGE_HELPERS = String.raw`(() => {
  const A = () => window.__mypm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = (n = 2) => new Promise((resolve) => { let i = 0; const step = () => { if (++i >= n) resolve(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
  async function until(test, timeout = 10000, label = 'condition') {
    const end = performance.now() + timeout;
    let last;
    while (performance.now() < end) { try { last = await test(); if (last) return last; } catch (e) { last = e.message; } await sleep(50); }
    throw new Error('timed out: ' + label + ' (last: ' + JSON.stringify(last) + ')');
  }
  const frameOf = (kind) => document.querySelector('.web-popup-' + kind + ' iframe');
  const popupDoc = (kind) => frameOf(kind)?.contentDocument ?? null;
  async function popupReady(kind, timeout = 15000) {
    return until(() => { const f = frameOf(kind); const d = f?.contentDocument; return Boolean(f?.contentWindow?.__mypmPopup && d?.querySelector('.popup, .popup-menu, [role="dialog"]') && getComputedStyle(f.parentElement).visibility !== 'hidden'); }, timeout, 'popup ' + kind);
  }
  /** Closes popups and every tab (unsaved changes dropped) and shows the start page (or nothing with start: false). */
  async function reset({ start = true } = {}) {
    const a = A();
    if (a.tutorial()?.state().active) await a.tutorial().stop();
    for (const el of document.querySelectorAll('.suggest-layer')) el.remove();
    await a.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup, .web-popup-shield')) el.remove();
    a.popups.frames.clear();
    for (const tab of [...a.state.tabs]) await a.app.closeTab(tab, { force: true });
    if (start) a.app.showStartPage(true); else if (a.state.showStart) a.app.showStartPage(false);
    await frames(2);
  }
  /** Fills a tool window's field and fires its input / change event. */
  function fill(kind, selector, value) {
    const d = popupDoc(kind);
    const el = d.querySelector(selector);
    if (!el) throw new Error('no ' + selector + ' in ' + kind);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el;
  }
  const click = (kind, selector) => { const el = popupDoc(kind).querySelector(selector); if (!el) throw new Error('no ' + selector + ' in ' + kind); el.click(); return el; };
  /** Fills an input/select/textarea of the main page and fires its events. */
  function set(selector, value, root = document) {
    const el = typeof selector === 'string' ? root.querySelector(selector) : selector;
    if (!el) throw new Error('no ' + selector);
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = Boolean(value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el;
  }
  const press = (selector, root = document) => { const el = typeof selector === 'string' ? root.querySelector(selector) : selector; if (!el) throw new Error('no ' + selector); el.click(); return el; };
  const tab = () => A().app.activeTab();
  const pane = () => document.querySelector('.tab-pane:not([hidden])');
  const q = (selector) => pane()?.querySelector(selector);
  const qa = (selector) => [...(pane()?.querySelectorAll(selector) ?? [])];
  /** The CodeMirror view of an element inside the active tab. */
  /** The code editor (editor/code.js) whose host matches selector inside the active tab. */
  const code = (selector) => { const el = q(selector); return el?.__code ?? el?.querySelector('.code-host, [data-rq-url]')?.__code ?? null; };
  function setCode(selector, text) { const ed = code(selector); if (!ed) throw new Error('no editor at ' + selector); ed.setText(text); return ed; }
  /** A new HTTP request tab with this URL (method optional). */
  async function newRequest(url, method = 'GET') {
    const t = A().app.newRequestTab('http');
    await until(() => q('[data-rq-url] .cm-content'), 5000, 'URL editor');
    setCode('[data-rq-url]', url);
    if (method !== 'GET') set(q('[data-rq-method]'), method);
    await frames(2);
    return t;
  }
  /** Sends the active request and waits for its result. */
  async function send(timeout = 20000) {
    const t = tab();
    t.result = null;
    await A().run('send');
    await until(() => t.result && !t.sending, timeout, 'response');
    await frames(2);
    return t.result;
  }
  const status = () => document.querySelector('#statusbar').textContent;
  /** Visible text keys that were not translated (e.g. "rq.send") in the main page and the given root. */
  function rawKeys(root = document.body) {
    const text = root.innerText ?? '';
    return [...new Set((text.match(/\b[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)?\b/g) ?? []).filter((w) => !/^(e\.g|i\.e|www\.|api\.|pm\.|console\.|postman\.|socket\.io|grpc\.|test\.|mock\.|localhost|schema\.|jsonplaceholder|postman-echo|countries\.|stream\.|ws\.|oauth\.|jwt\.|example\.|http\.client|urllib\.|net\.http)/i.test(w) && !/\.(com|org|io|net|local|json|js|proto|yaml|yml|csv|html|xml|har|md|png|exe|txt|sh)$/i.test(w)))];
  }
  window.__t = { sleep, frames, until, frameOf, popupDoc, popupReady, reset, fill, click, set, press, tab, pane, q, qa, code, setCode, newRequest, send, status, rawKeys };
})(); 1`;
