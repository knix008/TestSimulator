// Pop-out windows: a tab moved to a window of its own.
//
// The window is opened with window.open("about:blank#tab-…") (desktop: lib.rs builds it in the main
// window's on_new_window; web: a browser window) and filled from here: same origin, same JavaScript, so
// the views moved into it keep working on the same vault, the same settings and the same commands.
// The page's style sheets, the theme (attributes of <html>) and the variables of #app are copied
// over and followed while the window is open.

const SYNC_HTML_ATTRS = ['style', 'data-theme', 'data-mode', 'lang'];

/**
 * Opens an empty window. Returns { window, host, close } or null when the window could not open (a
 * browser blocking pop-ups). `onKey(event)` gets the window's key presses (commands and shortcuts),
 * `onClose()` is called once when the window goes away (its close button, Alt+F4, the app closing it).
 */
export function openPopoutWindow({ title = '', left, top, width = 900, height = 700, onKey, onClose, onFocus } = {}) {
  const name = `tab-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const features = [`width=${Math.round(width)}`, `height=${Math.round(height)}`];
  if (Number.isFinite(left)) features.push(`left=${Math.round(left)}`);
  if (Number.isFinite(top)) features.push(`top=${Math.round(top)}`);
  let win = null;
  try { win = window.open(`about:blank#${name}`, name, features.join(',')); } catch { win = null; }
  if (!win) return null;
  const doc = win.document;
  doc.open();
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${escapeAttr(document.baseURI)}"><title></title></head><body class="popout-body"><div class="popout-app"><div class="ws-host popout-host"></div></div></body></html>`);
  doc.close();
  doc.title = title;
  const app = doc.querySelector('.popout-app');
  const host = doc.querySelector('.popout-host');

  // Style sheets: every <link rel=stylesheet> and <style> of the main page, again whenever they change.
  const copyStyles = () => {
    for (const old of doc.head.querySelectorAll('[data-copied]')) old.remove();
    for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
      const copy = doc.importNode(node, true);
      copy.dataset.copied = '';
      doc.head.append(copy);
    }
  };
  const copyHtml = () => {
    for (const name of SYNC_HTML_ATTRS) {
      const value = document.documentElement.getAttribute(name);
      if (value == null) doc.documentElement.removeAttribute(name); else doc.documentElement.setAttribute(name, value);
    }
    doc.documentElement.className = `${document.documentElement.className} is-popout`.replace(/\bis-popup\b/g, '').trim();
    const main = document.getElementById('app');
    app.setAttribute('style', main?.getAttribute('style') ?? '');
  };
  copyStyles();
  copyHtml();
  const styleWatch = new MutationObserver(() => copyStyles());
  styleWatch.observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true });
  const htmlWatch = new MutationObserver(() => copyHtml());
  htmlWatch.observe(document.documentElement, { attributes: true });
  const appEl = document.getElementById('app');
  if (appEl) htmlWatch.observe(appEl, { attributes: true, attributeFilter: ['style'] });

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    styleWatch.disconnect();
    htmlWatch.disconnect();
    clearInterval(poll);
    onClose?.();
  };
  win.addEventListener('keydown', (e) => onKey?.(e));
  win.addEventListener('focus', () => onFocus?.());
  win.addEventListener('pagehide', finish);
  win.addEventListener('beforeunload', finish);
  // A window closed by the system does not always fire pagehide on a document written this way.
  const poll = setInterval(() => { if (win.closed) finish(); }, 500);
  return {
    window: win,
    host,
    setTitle: (text) => { if (!closed) doc.title = text; },
    close: () => { finish(); try { win.close(); } catch { /* already gone */ } },
    get closed() { return closed || win.closed; },
  };
}

const escapeAttr = (s) => String(s ?? '').replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
