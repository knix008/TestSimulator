// Drawing a part of the screen again without replacing the box being typed in.
//
// Most of the screen is drawn as HTML text and put in with innerHTML. That replaces every element, also the
// input that has the focus; while an input method is composing (Hangul, Japanese, Chinese) the half-made
// letter is lost or split into its parts. When the focus is inside the part being drawn, setHtml patches the
// old elements to look like the new ones instead (same tag and id → kept and updated, others replaced), so
// the focused box stays the same element and its composition goes on. Events are bound on the document, so a
// kept element needs nothing bound again.

/** Whether two nodes are "the same thing" drawn again (kept and updated rather than replaced). */
function sameKind(a, b) {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType !== 1) return true;
  if (a.tagName !== b.tagName || a.id !== b.id) return false;
  if (a.tagName === 'INPUT' && a.type !== b.type) return false;
  return true;
}

function patchAttributes(from, to) {
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
}

function patchNode(from, to, active) {
  if (from.nodeType !== 1) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  patchAttributes(from, to);
  // The box being typed in keeps what is in it (and its caret and composition); its contents are its own.
  if (from === active) return;
  const tag = from.tagName;
  if (tag === 'TEXTAREA') { if (from.value !== to.value) from.value = to.value; return; }
  patchChildren(from, to, active);
  if (tag === 'INPUT') {
    if (from.value !== to.value) from.value = to.value;
    if (from.checked !== to.checked) from.checked = to.checked;
  } else if (tag === 'SELECT') {
    if (from.value !== to.value) from.value = to.value;
  }
}

function patchChildren(from, to, active) {
  const olds = [...from.childNodes];
  const news = [...to.childNodes];
  news.forEach((next, index) => {
    const old = olds[index];
    if (!old) from.append(next);
    else if (sameKind(old, next)) patchNode(old, next, active);
    else from.replaceChild(next, old);
  });
  for (let index = news.length; index < olds.length; index += 1) olds[index].remove();
}

/**
 * Put HTML into an element. When the focused element is inside it, the old elements are patched so the
 * focused one stays (an input method keeps composing); otherwise it is a plain innerHTML.
 */
export function setHtml(target, html) {
  if (!target) return;
  const active = document.activeElement;
  const typing = active && active !== document.body && target.contains(active)
    && (active.matches?.('input, textarea') || active.isContentEditable);
  if (!typing) { target.innerHTML = html; return; }
  const next = target.cloneNode(false);
  next.innerHTML = html;
  patchChildren(target, next, active);
}

/**
 * Keys pressed while an input method is composing only finish the letter: Enter must not also send a form
 * or a message (it would send without the last letter, or send it twice), and Esc must not close a window.
 * Runs first (window, capture) and stops those keys reaching the program's own handlers.
 */
export function guardComposition(win = window) {
  win.addEventListener('keydown', (event) => {
    if (!(event.isComposing || event.keyCode === 229) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopImmediatePropagation();
  }, true);
}
