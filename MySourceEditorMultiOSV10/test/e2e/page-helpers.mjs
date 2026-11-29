// Helpers installed in the app page (window.__t) for the E2E suites: frames, waiting, popups as frames,
// and putting the app back into a known state. Shared by the web and desktop suites.
export const PAGE_HELPERS = String.raw`(() => {
  const A = () => window.__mysrc;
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
    return until(() => { const f = frameOf(kind); const d = f?.contentDocument; return Boolean(f?.contentWindow?.__mysrcPopup && d?.querySelector('.popup, .popup-menu, [role="dialog"]') && getComputedStyle(f.parentElement).visibility !== 'hidden'); }, timeout, 'popup ' + kind);
  }
  /** Closes popups and every tab (unsaved changes dropped); with sample: that sample open; else the start page. */
  async function reset({ sample = null } = {}) {
    const a = A();
    if (a.tutorial()?.state().active) await a.tutorial().stop();
    for (const el of document.querySelectorAll('.suggest-layer')) el.remove();
    await a.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup, .web-popup-shield')) el.remove();
    a.popups.frames.clear();
    for (const tab of [...a.docs.tabs]) await a.docs.close(tab, { force: true });
    a.app.state.columnMode = false;
    a.bottom.setResults(null);
    if (sample) { await a.app.openSample(sample); await until(() => document.querySelector('.doc-pane:not([hidden]) .cm-content .cm-line'), 8000, 'editor lines'); await until(() => (a.docs.active()?.outline ?? null) !== null, 8000, 'outline'); }
    else a.app.showStartPage(true);
    await frames(2);
  }
  /** Fills a tool window's field and fires its input / change event. */
  function fill(kind, selector, value) {
    const d = popupDoc(kind);
    const el = d.querySelector(selector);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el;
  }
  const click = (kind, selector) => { const el = popupDoc(kind).querySelector(selector); if (!el) throw new Error('no ' + selector + ' in ' + kind); el.click(); return el; };
  const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' }; };
  const ed = () => A().app.activeEditor();
  const text = () => ed().text();
  /** Puts the caret at the first match of a string (offset into it), or selects it. */
  function caretAt(needle, { select = false, offset = 0 } = {}) { const i = text().indexOf(needle); if (i < 0) throw new Error('not in the text: ' + needle); ed().select(i + offset, select ? i + needle.length : i + offset, { focus: true }); return i; }
  /** Types text as the user would (through the editor's input handling). */
  function type(s) { const v = ed().view; for (const ch of s) v.dispatch(v.state.replaceSelection(ch), { userEvent: 'input.type' }); }
  /** A key through the editor's key bindings (Enter, Backspace, Ctrl+D …). */
  function key(k, opts = {}) { const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }); ed().view.contentDOM.dispatchEvent(ev); return ev.defaultPrevented; }
  const status = () => document.querySelector('#statusbar').textContent;
  window.__t = { sleep, frames, until, frameOf, popupDoc, popupReady, reset, fill, click, rect, ed, text, caretAt, type, key, status };
})(); 1`;
