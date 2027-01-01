// Charts, shapes and the rest over the cells where the sheet has several panes (frozen rows and columns, a
// split window): the objects live once, in the main pane; every other pane shows a copy of them at its own
// place. A press on a copy goes to the object it copies.

/** Where each object of the layer is, so a pane only copies what it can show. */
function keepVisible(copy, pane, rtl) {
  const out = (el) => {
    const s = el.style;
    const [left, y, w, h] = [s.left, s.top, s.width, s.height].map((v) => parseFloat(v) || 0);
    const x = rtl ? -left - w : left;
    const room = Math.max(w, h); // a turned shape reaches outside its box
    return x + w + room < pane.ox || y + h + room < pane.oy || x - room > pane.ox + pane.w || y - room > pane.oy + pane.h;
  };
  for (const el of copy.querySelectorAll(':scope > .sheet-object, .sheet-page > .sp-el')) if (out(el)) el.remove();
}

/** Canvases do not copy their pictures by themselves. */
function copyCanvases(from, to) {
  const a = from.querySelectorAll('canvas');
  if (!a.length) return;
  to.querySelectorAll('canvas').forEach((c, i) => { if (a[i]?.width) c.getContext('2d').drawImage(a[i], 0, 0); });
}

export class PaneCopies {
  constructor(editor) {
    this.e = editor;
    this.hosts = new Map();
    this.shift = null; // a drag that began on a copy: how far the main pane's place is from there
    this.watch = new MutationObserver(() => this.later());
    this.watch.observe(editor.objects, { subtree: true, childList: true, attributes: true, characterData: true });
  }

  later() {
    if (this.frame || !this.hosts.size) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  /** Places the main pane's layer and the copies for the panes as they are now. */
  place() {
    const e = this.e;
    const a = e.axes();
    const main = e.objects.parentElement;
    // The scroll bar is at the side the sheet ends at.
    main.style.left = `${e.rtl ? 14 : e.hw + a.fx}px`;
    main.style.right = `${e.rtl ? e.hw + a.fx : 14}px`;
    main.style.top = `${e.hh + a.fy}px`;
    e.objects.style.transform = `translate(${e.rtl ? e.viewW - 14 - e.hw - a.fx + a.mx : -a.mx}px, ${-a.my}px)`;
    const right = e.viewW - e.hw - a.fx; const below = e.viewH - e.hh - a.fy;
    const has = e.objects.children.length > 1 || e.shapes?.slide?.elements?.length;
    const want = has ? [
      ['top', { x: e.hw + a.fx, y: e.hh, w: right, h: a.fy, ox: a.mx, oy: a.ty }],
      ['left', { x: e.hw, y: e.hh + a.fy, w: a.fx, h: below, ox: a.tx, oy: a.my }],
      ['corner', { x: e.hw, y: e.hh, w: a.fx, h: a.fy, ox: a.tx, oy: a.ty }],
    ].filter(([, p]) => p.w > 0 && p.h > 0) : [];
    for (const [name, host] of this.hosts) if (!want.some(([n]) => n === name)) { host.el.remove(); this.hosts.delete(name); }
    for (const [name, pane] of want) {
      let host = this.hosts.get(name);
      if (!host) {
        const el = document.createElement('div');
        el.className = 'sheet-objects sheet-pane-copy';
        el.dataset.pane = name;
        this.wire(el, name);
        main.after(el);
        host = { el };
        this.hosts.set(name, host);
      }
      host.pane = { ...pane, dx: (e.hw + a.fx - a.mx - (pane.x - pane.ox)) * (e.rtl ? -1 : 1), dy: e.hh + a.fy - a.my - (pane.y - pane.oy) };
      Object.assign(host.el.style, { left: `${e.fromLeft(pane.x, pane.w)}px`, top: `${pane.y}px`, width: `${pane.w}px`, height: `${pane.h}px`, right: 'auto', bottom: 'auto' });
    }
    if (want.length) this.draw();
  }

  draw() {
    const from = this.e.objects;
    for (const { el, pane } of this.hosts.values()) {
      const copy = from.cloneNode(true);
      // What each piece is a copy of.
      const all = from.querySelectorAll('*');
      copy.querySelectorAll('*').forEach((c, n) => { c._of = all[n]; });
      copyCanvases(from, copy);
      keepVisible(copy, pane, this.e.rtl);
      copy.style.transform = `translate(${this.e.rtl ? pane.w + pane.ox : -pane.ox}px, ${-pane.oy}px)`;
      el.replaceChildren(copy);
    }
  }

  wire(el, name) {
    const original = (event) => event.target._of;
    const pass = (event) => {
      const to = original(event);
      if (!to?.isConnected) return;
      event.preventDefault();
      event.stopPropagation();
      const Kind = event instanceof PointerEvent ? PointerEvent : MouseEvent;
      to.dispatchEvent(new Kind(event.type, { bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY, button: event.button, buttons: event.buttons, detail: event.detail, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey, pointerId: event.pointerId, pointerType: event.pointerType }));
    };
    el.addEventListener('pointerdown', (event) => {
      const { dx, dy } = this.hosts.get(name).pane;
      this.shift = { dx, dy };
      const end = () => { removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); setTimeout(() => { this.shift = null; }); };
      addEventListener('pointerup', end, true);
      addEventListener('pointercancel', end, true);
      pass(event);
    });
    for (const type of ['click', 'dblclick', 'contextmenu']) el.addEventListener(type, pass);
    el.addEventListener('change', (event) => {
      const to = original(event);
      if (!to) return;
      to.value = event.target.value;
      to.dispatchEvent(new Event('change', { bubbles: true }));
    });
    el.addEventListener('wheel', (event) => { event.preventDefault(); this.e.objects.parentElement.dispatchEvent(new WheelEvent('wheel', event)); }, { passive: false });
  }

  destroy() { this.watch.disconnect(); cancelAnimationFrame(this.frame); }
}
