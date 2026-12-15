// Fast tooltips for every window. The browser's own title tooltip waits about a second and
// cannot be told otherwise, so while the pointer is over an element its title moves to
// data-tip (the browser then shows nothing) and this box appears after a tenth of a second.
export const TOOLTIP_DELAY = 100;
const GAP = 6;
const MARGIN = 4;

/** Where the box goes: centred below the element, above it if there is no room, always inside the window. */
export function tooltipPlace(target, size, viewport) {
  const below = target.bottom + GAP;
  const above = target.top - GAP - size.height;
  const top = below + size.height <= viewport.height - MARGIN || above < MARGIN ? below : above;
  const left = target.left + target.width / 2 - size.width / 2;
  return {
    left: Math.max(MARGIN, Math.min(viewport.width - MARGIN - size.width, left)),
    top: Math.max(MARGIN, Math.min(viewport.height - MARGIN - size.height, top)),
  };
}

/** Starts the tooltips of this document. Returns a function that stops them. */
export function installTooltips(doc = document) {
  let current = null; // the element under the pointer that has a tooltip
  let box = null;
  let timer = 0;
  let pressed = false; // no tooltip again until the pointer has left the element it pressed

  const hide = () => {
    clearTimeout(timer);
    box?.remove();
    box = null;
  };
  /** The element gets its title back. */
  const release = () => {
    hide();
    if (current && current.dataset.tip !== undefined) {
      if (!current.hasAttribute('title')) current.setAttribute('title', current.dataset.tip);
      delete current.dataset.tip;
    }
    current = null;
    pressed = false;
  };
  const show = () => {
    if (!current?.isConnected || pressed) return;
    const text = current.dataset.tip;
    if (!text) return;
    box = doc.createElement('div');
    box.className = 'app-tooltip';
    box.setAttribute('role', 'tooltip');
    box.textContent = text;
    doc.body.appendChild(box);
    const view = doc.defaultView;
    const place = tooltipPlace(current.getBoundingClientRect(), box.getBoundingClientRect(), { width: view.innerWidth, height: view.innerHeight });
    box.style.left = `${Math.round(place.left)}px`;
    box.style.top = `${Math.round(place.top)}px`;
  };
  const onOver = (event) => {
    if (event.pointerType === 'touch') return;
    const element = event.target?.closest?.('[title], [data-tip]') ?? null;
    if (element === current) return;
    // The page drew the control under the pointer again (a panel redrawn while files import, a timer):
    // the same control as a new node. It keeps its state, so its tooltip does not blink on every redraw.
    if (current && !current.isConnected) {
      if (element && sameControl(element, current)) { adopt(element); return; }
      // Mid-redraw the pointer is briefly over the panel itself (no tooltip): wait for the new control.
      // If the control is gone for good, its tooltip goes too.
      if (!element) {
        const gone = current;
        setTimeout(() => { if (current === gone && !gone.isConnected) release(); }, 150);
        return;
      }
    }
    release();
    if (!element || event.buttons) return;
    const text = element.getAttribute('title');
    if (text === null && element.dataset.tip === undefined) return;
    if (text !== null) { element.dataset.tip = text; element.removeAttribute('title'); }
    current = element;
    timer = setTimeout(show, TOOLTIP_DELAY);
  };
  /** A redrawn copy of `old`: the same tooltip text (and so the same control). */
  const sameControl = (element, old) => (element.getAttribute('title') ?? element.dataset.tip) === old.dataset.tip;
  /** Takes over a redrawn control: its title moves to data-tip, an open box moves with it, a press stays a press. */
  const adopt = (element) => {
    const text = element.getAttribute('title');
    if (text !== null) { element.dataset.tip = text; element.removeAttribute('title'); }
    current = element;
    if (box) {
      const view = doc.defaultView;
      const place = tooltipPlace(element.getBoundingClientRect(), box.getBoundingClientRect(), { width: view.innerWidth, height: view.innerHeight });
      box.style.left = `${Math.round(place.left)}px`;
      box.style.top = `${Math.round(place.top)}px`;
    }
  };
  const onPress = () => { pressed = true; hide(); };
  const onLeaveWindow = (event) => { if (!event.relatedTarget) release(); };

  doc.addEventListener('pointerover', onOver, true);
  doc.addEventListener('pointerout', onLeaveWindow, true);
  for (const type of ['pointerdown', 'keydown', 'wheel']) doc.addEventListener(type, onPress, true);
  doc.addEventListener('scroll', hide, true);
  doc.defaultView?.addEventListener('blur', release);
  return () => {
    release();
    doc.removeEventListener('pointerover', onOver, true);
    doc.removeEventListener('pointerout', onLeaveWindow, true);
    for (const type of ['pointerdown', 'keydown', 'wheel']) doc.removeEventListener(type, onPress, true);
    doc.removeEventListener('scroll', hide, true);
    doc.defaultView?.removeEventListener('blur', release);
  };
}
