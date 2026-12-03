/* Dialogs in their own windows (desktop / Tauri).
 *
 * A page cannot draw past its window, so on the desktop every dialog (Settings, About,
 * Print, Resize, File Info, confirmations …) is lifted into a window of its own when it
 * opens, and can be moved anywhere on screen. Nothing about the dialogs changes: they
 * are still the .dialog-overlay elements of index.html, shown and hidden by app.js as
 * before. A MutationObserver sees one become visible, opens about:blank#dialog-<id>
 * (src-tauri main.rs builds an owned frameless window for it), moves the overlay's DOM
 * into that same-origin document — event listeners travel with the nodes — and asks
 * fit_dialog to size and show it. When app.js hides the dialog, the DOM comes back
 * and the window is closed.
 *
 * app.js looks dialog elements up on `document`; while a dialog is out, those lookups
 * also search the dialog windows (see _patchLookups). Esc pressed in a dialog window is
 * passed on to the main page, which owns the close logic. The main window is blocked
 * (like the in-page overlay did) while a dialog is out.
 */
(function initDialogWindows() {
  const T = window.__TAURI__;
  if (!T || !T.core || typeof T.core.invoke !== 'function') return;
  const invoke = (cmd, args) => T.core.invoke(cmd, args);

  // Kept in the page: the progress dialog is brief and sits over running work
  const IN_PAGE = new Set(['progress-overlay', 'toast-overlay']);
  // Windows of their own, not popups: the main window stays usable, they are on the
  // taskbar with minimise / maximise, and their content fills the window as it is resized
  // (same list as is_standalone_dialog in src-tauri main.rs)
  const STANDALONE = new Set(['help-overlay', 'tutorial-overlay']);   // User's Guide, Tutorial Document
  // One size for good (same list as is_fixed_dialog in src-tauri main.rs, less the print overlay,
  // which still grows to its preview): fitted once when shown, never re-fitted as content changes
  const FIXED = new Set(['settings-overlay', 'about-overlay']);
  const _anyModal = () => [...open.keys()].some((k) => !STANDALONE.has(k));
  const open = new Map();   // overlay id → { win, label, overlay, home, boxStyle, ro }
  let blocker = null;

  const isShown = (el) => el.classList.contains('visible') || el.style.display === 'flex';

  /* ── document lookups that also see the dialogs that are out ── */
  function _patchLookups() {
    const byId = document.getElementById.bind(document);
    const qs = document.querySelector.bind(document);
    const qsa = document.querySelectorAll.bind(document);
    const docs = () => [...open.values()].map((o) => { try { return o.win.document; } catch { return null; } }).filter(Boolean);
    document.getElementById = (id) => {
      const hit = byId(id);
      if (hit || !open.size) return hit;
      for (const d of docs()) { const el = d.getElementById(id); if (el) return el; }
      return null;
    };
    document.querySelector = (sel) => {
      const hit = qs(sel);
      if (hit || !open.size) return hit;
      for (const d of docs()) { const el = d.querySelector(sel); if (el) return el; }
      return null;
    };
    document.querySelectorAll = (sel) => {
      const main = qsa(sel);
      if (!open.size) return main;
      const extra = docs().flatMap((d) => [...d.querySelectorAll(sel)]);
      return extra.length ? [...main, ...extra] : main;
    };
  }

  function _block(on) {
    if (on && !blocker) {
      blocker = document.createElement('div');
      blocker.id = 'dialog-window-blocker';
      // A click on the blocked main window brings the newest dialog forward
      blocker.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const last = [...open.values()].pop();
        try { last?.win.focus(); } catch { /* closed */ }
      });
      document.body.appendChild(blocker);
    } else if (!on && blocker) {
      blocker.remove();
      blocker = null;
    }
  }

  function _docHtml() {
    const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
    // Every style sheet of the main page, in its order: a dialog that moves out keeps the look
    // the package style sheets give it (the AutoCorrect list's height lives in textmore.css, the
    // grammar rule grid in proof.css …; with only three sheets those grew past the window).
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const sheets = [...document.querySelectorAll('link[rel="stylesheet"][href]')].map((l) => l.getAttribute('href'));
    const hrefs = sheets.length ? sheets : ['styles/chrome.css', 'styles/app.css', 'styles/start.css'];
    return '<!doctype html><html class="dialog-window"><head><meta charset="utf-8">'
      + `<base href="${base}"><title>MySpeechMaster</title>`
      + hrefs.map((h) => `<link rel="stylesheet" href="${esc(h)}">`).join('')
      + '</head><body class="dialog-window-body"></body></html>';
  }

  function _syncLook(doc) {
    const from = document.documentElement, to = doc.documentElement;
    for (const a of ['data-theme', 'data-theme-kind', 'lang', 'style']) {
      const v = from.getAttribute(a);
      if (v == null) to.removeAttribute(a); else to.setAttribute(a, v);
    }
    to.classList.add('dialog-window');
  }

  function _size(entry) {
    const box = entry.box;
    // Grow only: the box was frozen at its in-page size; content that arrives later
    // (Details, print preview) may need more, but shrinking would chase vh rules.
    // Measured without the window's max-height (100vh): before fit_dialog has sized the
    // window that is the window's first, smaller height, and the box would ask for it.
    box.style.setProperty('max-height', 'none', 'important');
    const w = Math.ceil(Math.max(box.offsetWidth, box.scrollWidth));
    const h = Math.ceil(Math.max(box.offsetHeight, box.scrollHeight));
    box.style.removeProperty('max-height');
    if (w !== entry.w || h !== entry.h) {
      if (h > entry.h) box.style.height = `${h}px`;
      if (w > entry.w) box.style.width = `${w}px`;
      entry.w = w; entry.h = h;
      // The first showing is held out of sight until the page has painted (_reveal)
      return invoke('fit_dialog', { label: entry.label, width: w, height: h, place: !entry.placed, hold: !entry.placed })
        .then(() => { entry.placed = true; })
        .catch(() => {});
    }
    return Promise.resolve();
  }

  /* Shown in the dialog window only once it has drawn a frame: fit_dialog showed it out of
     sight (a new window's webview paints only after it is visible — it opened as an empty box
     for a moment); two frames later it is moved into place. */
  async function _reveal(entry) {
    const w = entry.win;
    await new Promise((res) => {
      const done = setTimeout(res, 400);   // a window that does not draw is shown anyway
      try { w.requestAnimationFrame(() => w.requestAnimationFrame(() => { clearTimeout(done); res(); })); } catch { clearTimeout(done); res(); }
    });
    return invoke('reveal_dialog', { label: entry.label }).catch(() => {});
  }

  /* A dialog that has to stay in the page (no window) is drawn there after all: while dialog
     windows are on, overlays are invisible in the main page (see init) — the main window
     otherwise dimmed and cleared again each time a dialog opened in its own window. */
  const _keepInPage = (overlay) => overlay.classList.add('dw-in-page');

  async function _detach(overlay) {
    const id = overlay.id;
    const box = overlay.querySelector('.dialog-box') || overlay.firstElementChild;
    if (!box) { _keepInPage(overlay); return; }
    // Measured at its natural height: in the page a long dialog is held to the main window's
    // height, but its own window may be as tall as the screen (fit_dialog clamps it there).
    // (the overlay is a flex box: unless told not to shrink, the box shrinks to fit it)
    // Without the opening animation either: its scale is part of getBoundingClientRect,
    // and the window came out a few percent short — the body then scrolled.
    const prevMax = box.style.maxHeight;
    const prevShrink = box.style.flexShrink;
    const prevAnim = box.style.animation;
    box.style.maxHeight = 'none';
    box.style.flexShrink = '0';
    box.style.animation = 'none';
    const r = box.getBoundingClientRect();
    box.style.maxHeight = prevMax;
    box.style.flexShrink = prevShrink;
    box.style.animation = prevAnim;
    if (!r.width || !r.height) { _keepInPage(overlay); return; }
    const label = `dialog-${id}`;
    const win = window.open(`about:blank#${label}`, label, `width=${Math.ceil(r.width)},height=${Math.ceil(r.height)}`);
    if (!win) { _keepInPage(overlay); return; }   // no dialog windows (denied): it stays in the page
    const focused = overlay.contains(document.activeElement) ? document.activeElement : null;
    const sel = focused && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : null;
    const entry = { win, label, overlay, box, home: document.createComment(`dialog:${id}`), boxStyle: box.getAttribute('style'), w: 0, h: 0, placed: false };
    open.set(id, entry);
    if (!STANDALONE.has(id)) _block(true);

    const doc = win.document;
    doc.open(); doc.write(_docHtml()); doc.close();
    _syncLook(doc);
    // Freeze the box at its in-page size (its CSS sizes ride the viewport)
    box.style.width = `${Math.ceil(r.width)}px`;
    box.style.height = `${Math.ceil(r.height)}px`;
    overlay.parentNode.insertBefore(entry.home, overlay);
    doc.body.appendChild(doc.adoptNode(overlay));
    // Wait for the stylesheet, else the first measure is of unstyled content
    await Promise.all([...doc.querySelectorAll('link[rel=stylesheet]')].map((link) => (link.sheet ? null
      : new Promise((res) => { link.onload = res; link.onerror = res; setTimeout(res, 800); }))));
    if (open.get(id) !== entry) return;   // closed meanwhile

    // Esc in the dialog: the main page owns closing (it also confirms unsaved changes)
    doc.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    });
    // The window closed some other way (Alt+F4): hide the dialog like its × would
    win.addEventListener('pagehide', () => {
      if (open.get(id) === entry && isShown(overlay)) { overlay.style.display = 'none'; overlay.classList.remove('visible'); }
    });
    // Title row moves the window (Windows: app-region in CSS; elsewhere ask the shell)
    doc.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || /Windows/i.test(navigator.userAgent)) return;
      if (!e.target.closest?.('.dialog-header') || e.target.closest('button, input, select, a, textarea')) return;
      e.preventDefault();
      invoke('dialog_start_dragging', { label }).catch(() => {});
    });

    if (STANDALONE.has(id)) {
      // Sized once, then the content follows the window (resize, maximise). Everything that
      // changes its look — the window buttons, the box filling the window — is done before it
      // is revealed: nothing moves once it is on screen.
      await _size(entry);
      box.style.width = '100vw';
      box.style.height = '100vh';
      _addWindowButtons(doc, overlay, label);
      try { doc.title = (overlay.querySelector('.dialog-title')?.textContent || '').trim() + ' — MySpeechMaster'; } catch { /* */ }
    } else if (FIXED.has(id)) {
      await _size(entry);
    } else {
      entry.ro = new win.ResizeObserver(() => _size(entry));
      entry.ro.observe(box);
      await _size(entry);
    }
    if (open.get(id) === entry) await _reveal(entry);
    if (focused && overlay.contains(focused)) {
      try { focused.focus(); if (sel) focused.setSelectionRange(sel[0], sel[1]); } catch { /* not focusable any more */ }
    }
  }

  function _attach(id) {
    const entry = open.get(id);
    if (!entry) return;
    open.delete(id);
    try { entry.ro?.disconnect(); } catch { /* window gone */ }
    const { overlay, box, home } = entry;
    if (entry.boxStyle == null) box.removeAttribute('style'); else box.setAttribute('style', entry.boxStyle);
    if (home.parentNode) home.parentNode.replaceChild(document.adoptNode(overlay), home);
    else document.body.appendChild(document.adoptNode(overlay));
    overlay.querySelectorAll('.dialog-win-btn').forEach((b) => b.remove());
    invoke('close_dialog', { label: entry.label }).catch(() => { try { entry.win.close(); } catch { /* gone */ } });
    if (!_anyModal()) _block(false);
  }

  // Minimise / maximise in a standalone window's title row, before its ×
  function _addWindowButtons(doc, overlay, label) {
    const close = overlay.querySelector('.dialog-header .dialog-close-btn');
    if (!close || overlay.querySelector('.dialog-win-btn')) return;
    const mk = (action, title, path) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'dialog-win-btn';
      b.dataset.winAction = action;
      b.title = title;
      b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">${path}</svg>`;
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        invoke('dialog_window_state', { label, action }).catch(() => {});
      });
      return b;
    };
    const ko = document.documentElement.lang === 'ko';
    close.before(
      mk('min', ko ? '최소화' : 'Minimise', '<path d="M6 12h12"/>'),
      mk('max', ko ? '최대화' : 'Maximise', '<rect x="6.5" y="6.5" width="11" height="11"/>'),
    );
    // Double-click on the title row maximises too, like any window
    overlay.querySelector('.dialog-header')?.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      invoke('dialog_window_state', { label, action: 'max' }).catch(() => {});
    });
  }

  function _watch(overlay) {
    if (IN_PAGE.has(overlay.id)) return;
    new MutationObserver(() => {
      const shown = isShown(overlay);
      if (shown && !open.has(overlay.id)) _detach(overlay).catch((err) => { _keepInPage(overlay); console.warn('dialog window:', err); });
      else if (!shown && open.has(overlay.id)) _attach(overlay.id);
    }).observe(overlay, { attributes: true, attributeFilter: ['class', 'style'] });
  }

  function init() {
    _patchLookups();
    // Dialogs open in windows of their own: in the main page an overlay is laid out (measured)
    // but never drawn, unless it stays there (the progress / toast overlays, _keepInPage)
    const css = document.createElement('style');
    css.id = 'dialog-window-css';
    css.textContent = `.dialog-overlay:not(.dw-in-page):not(${[...IN_PAGE].map((x) => `#${x}`).join('):not(')}){visibility:hidden!important;animation:none!important}`;
    document.head.appendChild(css);
    document.querySelectorAll('.dialog-overlay[id]').forEach(_watch);
    // Dialogs created later (dialogs.js builds them on demand) are watched as they arrive
    const watched = new WeakSet();
    document.querySelectorAll('.dialog-overlay[id]').forEach((o) => watched.add(o));
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        const list = n.matches?.('.dialog-overlay[id]') ? [n] : [...(n.querySelectorAll?.('.dialog-overlay[id]') || [])];
        for (const o of list) {
          if (watched.has(o)) continue;
          watched.add(o);
          _watch(o);
          if (isShown(o) && !open.has(o.id)) _detach(o).catch((err) => { _keepInPage(o); console.warn('dialog window:', err); });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
    // Theme / language changes reach the dialogs that are out
    new MutationObserver(() => {
      for (const e of open.values()) { try { _syncLook(e.win.document); } catch { /* closed */ } }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-kind', 'lang', 'style'] });
    window.DialogWindows = { isOut: (id) => open.has(id), count: () => open.size };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
