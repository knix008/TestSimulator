// Hex mode (UltraEdit Ctrl+H): the document's bytes — the text encoded in its encoding, or a binary file — as rows
// of offset · 16 hex bytes · characters. Only the visible rows are drawn. Typing hex digits overwrites nibbles (or
// inserts bytes in insert mode), typing in the character column writes characters, Delete/Backspace remove bytes,
// the mouse and Shift select, Ctrl+Z/Y undo. The owner turns the bytes back into text when hex mode ends.
const HEX = '0123456789ABCDEF';
const printable = (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : b >= 0xa0 && b <= 0xff ? String.fromCharCode(b) : '·');

/**
 * opts: { bytes: Uint8Array, readonly, onChange(bytes), onCaret({ offset, selection }), insert() → bool, contextMenu(event) }
 */
export function createHexView(host, opts) {
  let bytes = opts.bytes ?? new Uint8Array(0);
  let caret = 0;
  let anchor = 0;
  let nibble = 0; // 0: high, 1: low
  let column = 'hex'; // or 'text'
  let top = 0;
  const per = 16;
  const undo = [];
  const redo = [];
  host.innerHTML = '<div class="hx-view" tabindex="0"><div class="hx-head"></div><div class="hx-scroll"><div class="hx-sizer"></div><div class="hx-rows"></div></div></div>';
  const root = host.querySelector('.hx-view');
  const scroll = root.querySelector('.hx-scroll');
  const sizer = root.querySelector('.hx-sizer');
  const rowsEl = root.querySelector('.hx-rows');
  root.querySelector('.hx-head').innerHTML = `<span class="hx-off">Offset</span><span class="hx-hex">${Array.from({ length: per }, (_, i) => `<i>${HEX[i >> 4]}${HEX[i & 15]}</i>`).join('')}</span><span class="hx-text">Text</span>`;
  let rowHeight = 22;

  const rows = () => Math.max(1, Math.ceil((bytes.length + 1) / per));
  const selRange = () => ({ start: Math.min(caret, anchor), end: Math.max(caret, anchor) + (caret === anchor ? 0 : 1) });

  function measure() {
    const probe = rowsEl.querySelector('.hx-row');
    if (probe) rowHeight = probe.getBoundingClientRect().height || rowHeight;
    sizer.style.height = `${rows() * rowHeight}px`;
  }

  function draw() {
    const visible = Math.ceil(scroll.clientHeight / rowHeight) + 2;
    top = Math.floor(scroll.scrollTop / rowHeight);
    const { start, end } = selRange();
    const hasSel = caret !== anchor;
    let html = '';
    for (let r = top; r < Math.min(rows(), top + visible); r += 1) {
      const base = r * per;
      let hex = '';
      let text = '';
      for (let i = 0; i < per; i += 1) {
        const o = base + i;
        const inSel = hasSel && o >= start && o < end;
        const cls = `${o === caret ? `caret ${column === 'hex' ? `n${nibble}` : 'other'}` : ''} ${inSel ? 'sel' : ''}`;
        if (o < bytes.length) {
          const b = bytes[o];
          hex += `<i class="${cls}" data-o="${o}">${HEX[b >> 4]}${HEX[b & 15]}</i>`;
          text += `<i class="${o === caret ? `caret ${column === 'text' ? '' : 'other'}` : ''} ${inSel ? 'sel' : ''}" data-o="${o}" data-t="1">${printable(b).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</i>`;
        } else if (o === bytes.length) {
          hex += `<i class="${cls} end" data-o="${o}">··</i>`;
          text += `<i class="${o === caret ? 'caret' : ''} end" data-o="${o}" data-t="1"> </i>`;
        } else { hex += '<i class="pad">  </i>'; }
      }
      html += `<div class="hx-row" style="top:${r * rowHeight}px"><span class="hx-off">${base.toString(16).toUpperCase().padStart(8, '0')}</span><span class="hx-hex">${hex}</span><span class="hx-text">${text}</span></div>`;
    }
    rowsEl.innerHTML = html;
  }

  function reveal() {
    const r = Math.floor(caret / per);
    const y = r * rowHeight;
    if (y < scroll.scrollTop) scroll.scrollTop = y;
    else if (y + rowHeight > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = y + rowHeight - scroll.clientHeight;
  }

  function moveTo(o, extend = false) {
    caret = Math.max(0, Math.min(bytes.length, o));
    if (!extend) anchor = caret;
    nibble = 0;
    reveal();
    draw();
    opts.onCaret?.({ offset: caret, selection: selRange(), length: bytes.length });
  }

  function edit(next, at) {
    undo.push({ bytes, caret });
    if (undo.length > 500) undo.shift();
    redo.length = 0;
    bytes = next;
    caret = at;
    anchor = at;
    measure();
    draw();
    opts.onChange?.(bytes);
  }

  const splice = (start, remove, insert = new Uint8Array(0)) => {
    const out = new Uint8Array(bytes.length - remove + insert.length);
    out.set(bytes.subarray(0, start), 0);
    out.set(insert, start);
    out.set(bytes.subarray(start + remove), start + insert.length);
    return out;
  };

  function typeHex(digit) {
    const v = HEX.indexOf(digit.toUpperCase());
    if (v < 0 || opts.readonly) return;
    const insert = opts.insert?.() ?? false;
    if (caret >= bytes.length || (insert && nibble === 0)) {
      const next = splice(caret, 0, Uint8Array.of(v << 4));
      edit(next, caret);
      nibble = 1;
      draw();
      return;
    }
    const next = bytes.slice();
    next[caret] = nibble === 0 ? (v << 4) | (next[caret] & 15) : (next[caret] & 0xf0) | v;
    const keepNibble = nibble;
    edit(next, caret);
    if (keepNibble === 0) { nibble = 1; draw(); } else moveTo(caret + 1);
  }

  function typeChar(ch) {
    if (opts.readonly) return;
    const code = ch.charCodeAt(0);
    if (code > 0xff) return;
    const insert = opts.insert?.() ?? false;
    if (caret >= bytes.length || insert) edit(splice(caret, 0, Uint8Array.of(code)), caret + 1);
    else { const next = bytes.slice(); next[caret] = code; edit(next, caret + 1); }
    reveal();
    draw();
  }

  function remove(back) {
    if (opts.readonly) return;
    const { start, end } = selRange();
    if (end > start) { edit(splice(start, end - start), start); return; }
    if (back && caret > 0) edit(splice(caret - 1, 1), caret - 1);
    else if (!back && caret < bytes.length) edit(splice(caret, 1), caret);
  }

  root.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const rowsPage = Math.max(1, Math.floor(scroll.clientHeight / rowHeight) - 1);
    const k = e.key;
    let handled = true;
    if (mod && k.toLowerCase() === 'z') { const u = undo.pop(); if (u) { redo.push({ bytes, caret }); bytes = u.bytes; caret = anchor = u.caret; measure(); draw(); opts.onChange?.(bytes); } }
    else if (mod && k.toLowerCase() === 'y') { const r = redo.pop(); if (r) { undo.push({ bytes, caret }); bytes = r.bytes; caret = anchor = r.caret; measure(); draw(); opts.onChange?.(bytes); } }
    else if (mod && k.toLowerCase() === 'a') { anchor = 0; caret = Math.max(0, bytes.length - 1); draw(); opts.onCaret?.({ offset: caret, selection: selRange(), length: bytes.length }); }
    else if (mod) handled = false;
    else if (k === 'ArrowLeft') moveTo(caret - 1, e.shiftKey);
    else if (k === 'ArrowRight') moveTo(caret + 1, e.shiftKey);
    else if (k === 'ArrowUp') moveTo(caret - per, e.shiftKey);
    else if (k === 'ArrowDown') moveTo(caret + per, e.shiftKey);
    else if (k === 'PageUp') moveTo(caret - per * rowsPage, e.shiftKey);
    else if (k === 'PageDown') moveTo(caret + per * rowsPage, e.shiftKey);
    else if (k === 'Home') moveTo(e.ctrlKey ? 0 : caret - (caret % per), e.shiftKey);
    else if (k === 'End') moveTo(e.ctrlKey ? bytes.length : Math.min(bytes.length, caret - (caret % per) + per - 1), e.shiftKey);
    else if (k === 'Tab') { column = column === 'hex' ? 'text' : 'hex'; nibble = 0; draw(); }
    else if (k === 'Backspace') remove(true);
    else if (k === 'Delete') remove(false);
    else if (k.length === 1 && column === 'hex' && /[0-9a-f]/i.test(k)) typeHex(k);
    else if (k.length === 1 && column === 'text') typeChar(k);
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  });
  let dragging = false;
  const offsetAt = (e) => { const el = e.target.closest?.('[data-o]'); return el ? { o: Number(el.dataset.o), text: Boolean(el.dataset.t) } : null; };
  rowsEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const hit = offsetAt(e);
    if (!hit) return;
    column = hit.text ? 'text' : 'hex';
    dragging = true;
    root.focus();
    moveTo(hit.o, e.shiftKey);
  });
  rowsEl.addEventListener('pointermove', (e) => { if (!dragging) return; const hit = offsetAt(e); if (hit && hit.o !== caret) { caret = Math.min(bytes.length, hit.o); draw(); opts.onCaret?.({ offset: caret, selection: selRange(), length: bytes.length }); } });
  window.addEventListener('pointerup', () => { dragging = false; });
  root.addEventListener('contextmenu', (e) => { e.preventDefault(); opts.contextMenu?.(e); });
  scroll.addEventListener('scroll', () => draw(), { passive: true });
  const ro = new ResizeObserver(() => { measure(); draw(); });
  ro.observe(scroll);
  requestAnimationFrame(() => { draw(); measure(); draw(); });

  return {
    get bytes() { return bytes; },
    get caret() { return caret; },
    selection: selRange,
    setBytes(b) { bytes = b; caret = Math.min(caret, b.length); anchor = caret; measure(); draw(); },
    select(start, end) { anchor = start; caret = Math.max(start, end - 1); reveal(); draw(); },
    goto(o) { moveTo(o); root.focus(); },
    focus: () => root.focus(),
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    undo: () => root.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })),
    redo: () => root.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true })),
    destroy() { ro.disconnect(); host.innerHTML = ''; },
  };
}
