// Package textmore — Outline View (left panel › Outline): a real outline editor. Every slide title
// and every paragraph of the slide's text placeholders is one rich-text row (the runs keep their
// formatting), with the usual outline keys: Enter (new paragraph / new slide), Ctrl+Enter, Tab / Shift+Tab
// (demote / promote; a title becomes a bullet and the slides merge, a top bullet becomes a slide),
// Alt+Shift+↑/↓ (move), Alt+Shift+1 / Alt+Shift+A (titles only / all), Alt+Shift+− / + (collapse /
// expand the slide), Backspace at the start of a row (join), Ctrl+B/I/U; collapse per slide and all,
// Show Formatting, drag a slide icon or a bullet to move it, paste of outlines (indented lines).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml, debounce } from '../core/util.js';
import { textHtml, parseTextDom, markers } from '../render/text.js';
import { icon } from '../editor/uiIcons.js';
import * as M from './outlineModel.js';

const $ = (id) => document.getElementById(id);
export const ol = { collapsed: new Set(), showFormatting: true, current: null, dirty: new Set() };

const rowText = (row) => row?.querySelector(':scope > .olx-text');
const rowOf = (el) => el?.closest?.('.olx-row');
const keyOf = (el) => rowOf(el)?.dataset.key || null;

function paraHtml(runs, para) {
  const p = { ...(para || { align: 'left', level: 0, bullet: null }), runs: runs && runs.length ? runs : [{ text: '' }] };
  const html = textHtml({ paragraphs: [p] }, store.doc.theme, { fields: null });
  return html || '<div class="tp"><br></div>';
}

/** Re-render the outline (skipped while a row has the caret unless forced). */
export function renderOutlineView({ force = false, focus = null } = {}) {
  const box = $('outline-view');
  if (!box || !store.doc || box.hidden) return;
  if (!force && box.contains(document.activeElement) && document.activeElement.isContentEditable) return;
  const scroll = box.querySelector('.olx-list')?.scrollTop || 0;
  box.innerHTML = '';
  box.classList.add('olx');
  box.appendChild(toolbar());
  const list = document.createElement('div');
  list.className = `olx-list${ol.showFormatting ? '' : ' olx-plain'}`;
  list.setAttribute('role', 'tree');
  const rows = M.outlineRows(store.doc);
  const bySlide = new Map();
  for (const r of rows) { if (!bySlide.has(r.slideId)) bySlide.set(r.slideId, []); bySlide.get(r.slideId).push(r); }
  store.doc.slides.forEach((s, i) => {
    const wrap = document.createElement('div');
    wrap.className = `olx-slide ol-slide${s.id === store.slideId ? ' current' : ''}${ol.collapsed.has(s.id) ? ' collapsed' : ''}${s.hidden ? ' hidden-slide' : ''}`;
    wrap.dataset.sid = s.id;
    const srows = bySlide.get(s.id) || [];
    const hasBody = srows.some((r) => r.kind === 'body');
    for (const r of srows) {
      if (r.kind === 'body' && ol.collapsed.has(s.id)) continue;
      const row = document.createElement('div');
      row.className = `olx-row olx-${r.kind}`;
      row.dataset.key = r.key;
      row.dataset.sid = s.id;
      if (r.kind === 'title') {
        row.innerHTML = `<span class="olx-num">${i + 1}</span><button type="button" class="olx-chev${hasBody ? '' : ' empty'}" tabindex="-1" title="${escapeHtml(t(ol.collapsed.has(s.id) ? 'olx.expand' : 'olx.collapse'))}">${icon(ol.collapsed.has(s.id) ? 'olxExpand' : 'olxCollapse')}</button><span class="olx-ico" title="${escapeHtml(t('olx.dragSlide'))}">${icon('slide')}</span><div class="olx-text" contenteditable="true" spellcheck="false"></div>`;
        rowText(row).innerHTML = paraHtml(M.titleRuns(s), null);
        if (ol.collapsed.has(s.id) && hasBody) row.classList.add('has-hidden');
      } else {
        const marks = markers([r.para]);
        const all = s.elements.find((e) => e.id === r.elId)?.text.paragraphs || [];
        const mk = markers(all)[r.pi] || marks[0];
        row.style.setProperty('--lv', String(r.level));
        row.innerHTML = `<span class="olx-bul" title="${escapeHtml(t('olx.dragPara'))}">${escapeHtml(mk || (r.para.bullet ? '•' : '·'))}</span><div class="olx-text" contenteditable="true" spellcheck="false"></div>`;
        rowText(row).innerHTML = paraHtml(r.para.runs, r.para);
      }
      wrap.appendChild(row);
    }
    list.appendChild(wrap);
  });
  box.appendChild(list);
  list.scrollTop = scroll;
  if (focus) focusRow(focus.key, focus.caret);
}

function toolbar() {
  const bar = document.createElement('div');
  bar.className = 'olx-bar';
  const b = (cmd, ic, label) => `<button type="button" class="olx-btn" data-cmd="${cmd}" title="${escapeHtml(t(label))}">${icon(ic)}</button>`;
  bar.innerHTML = b('olPromote', 'olxPromote', 'cmd.olPromote') + b('olDemote', 'olxDemote', 'cmd.olDemote') + b('olMoveUp', 'olxUp', 'cmd.olMoveUp') + b('olMoveDown', 'olxDown', 'cmd.olMoveDown')
    + '<span class="olx-sep"></span>' + b('olCollapseAll', 'olxCollapseAll', 'cmd.olCollapseAll') + b('olExpandAll', 'olxExpandAll', 'cmd.olExpandAll')
    + `<button type="button" class="olx-btn${ol.showFormatting ? ' on' : ''}" data-cmd="olShowFormatting" title="${escapeHtml(t('cmd.olShowFormatting'))}">${icon('olxFormat')}</button>`;
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => { const c = e.target.closest('[data-cmd]')?.dataset.cmd; if (c) import('../editor/commands.js').then((m) => m.run(c)); });
  return bar;
}

// ───────────── caret helpers ─────────────
function caretOffset(el) {
  const s = el.ownerDocument.getSelection();
  if (!s.rangeCount || !el.contains(s.anchorNode)) return 0;
  const r = s.getRangeAt(0).cloneRange();
  const pre = el.ownerDocument.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return textLen(pre.cloneContents());
}
function textLen(frag) {
  let n = 0;
  const walk = (node) => { if (node.nodeType === 3) n += node.nodeValue.length; else if (node.nodeType === 1) { if (node.dataset?.t != null && (node.classList.contains('tp-field') || node.classList.contains('tp-math'))) { n += node.dataset.t.length; return; } if (node.tagName === 'BR') { n += 1; return; } for (const c of node.childNodes) walk(c); } else if (node.nodeType === 11) for (const c of node.childNodes) walk(c); };
  walk(frag);
  return n;
}
function setCaret(el, offset) {
  const d = el.ownerDocument;
  const s = d.getSelection();
  const r = d.createRange();
  if (offset === 'end' || offset == null) { r.selectNodeContents(el); r.collapse(false); }
  else if (offset === 'start' || offset <= 0) { r.selectNodeContents(el); r.collapse(true); const tn = firstText(el); if (tn) { r.setStart(tn, 0); r.collapse(true); } }
  else {
    let left = offset, placed = false;
    const walk = (node) => {
      if (placed) return;
      if (node.nodeType === 3) { if (left <= node.nodeValue.length) { r.setStart(node, left); r.collapse(true); placed = true; return; } left -= node.nodeValue.length; return; }
      if (node.nodeType === 1 && (node.classList.contains('tp-field') || node.classList.contains('tp-math'))) { left -= (node.dataset.t || '').length; if (left <= 0) { r.setStartAfter(node); r.collapse(true); placed = true; } return; }
      for (const c of node.childNodes) walk(c);
    };
    walk(el);
    if (!placed) { r.selectNodeContents(el); r.collapse(false); }
  }
  s.removeAllRanges(); s.addRange(r);
}
function firstText(el) { const w = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT); return w.nextNode(); }
export function focusRow(key, caret = 'end') {
  const row = document.querySelector(`#outline-view .olx-row[data-key="${CSS.escape(key)}"]`);
  const el = rowText(row);
  if (!el) return false;
  el.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest' });
  setCaret(el, caret);
  ol.current = key;
  return true;
}
function atFirstLine(el) {
  const s = el.ownerDocument.getSelection();
  if (!s.rangeCount) return true;
  const rr = s.getRangeAt(0).getClientRects()[0];
  if (!rr) return caretOffset(el) === 0;
  return rr.top - el.getBoundingClientRect().top < rr.height * 0.8;
}
function atLastLine(el) {
  const s = el.ownerDocument.getSelection();
  if (!s.rangeCount) return true;
  const rects = s.getRangeAt(0).getClientRects();
  const rr = rects[rects.length - 1];
  if (!rr) return caretOffset(el) >= textLen(el);
  return el.getBoundingClientRect().bottom - rr.bottom < rr.height * 0.8;
}

// ───────────── commit / structure ─────────────
function parseRow(el, key) {
  const k = M.parseKey(key);
  const s = store.doc.slides.find((x) => x.id === k.slideId);
  const prev = k.kind === 'title' ? { paragraphs: [{ runs: M.titleRuns(s || { elements: [] }) }] } : { paragraphs: [s?.elements.find((e) => e.id === k.elId)?.text.paragraphs[k.pi]].filter(Boolean) };
  const tb = parseTextDom(el, prev);
  // a row is one paragraph: extra blocks the browser made join with line breaks
  const runs = [];
  tb.paragraphs.forEach((p, i) => { if (i) runs.push({ text: '\n' }); runs.push(...p.runs); });
  return { runs: runs.filter((r, i) => r.text || i === 0), para: tb.paragraphs[0] };
}
/** Write a row's text to the slide (formatting kept). */
export function commitRow(key, { label = t('cmd.viewOutline') } = {}) {
  if (!key) return false;
  const row = document.querySelector(`#outline-view .olx-row[data-key="${CSS.escape(key)}"]`);
  const el = rowText(row);
  if (!el || !ol.dirty.has(key)) return false;
  ol.dirty.delete(key);
  const { runs } = parseRow(el, key);
  const k = M.parseKey(key);
  store.change(label, (doc) => {
    const s = doc.slides.find((x) => x.id === k.slideId);
    if (!s) return;
    if (k.kind === 'title') M.setTitleRuns(doc, s, runs);
    else {
      const e = s.elements.find((x) => x.id === k.elId);
      const p = e?.text.paragraphs[k.pi];
      if (p) p.runs = runs.length ? runs : [{ text: '' }];
    }
  }, { mergeKey: `outline-${key}` });
  return true;
}
export function commitAll() { for (const k of [...ol.dirty]) commitRow(k); }

/** Run an outline edit on the model and put the caret where it says. */
export function structural(label, fn) {
  const key = ol.current;
  commitAll();
  let res = null;
  store.change(label, (doc) => { res = fn(doc, key); });
  if (!res) { if (key) renderOutlineView({ force: true, focus: { key, caret: 'end' } }); return null; }
  const s = M.parseKey(res.key).slideId;
  if (s && store.slideId !== s) store.goto(s);
  renderOutlineView({ force: true, focus: res });
  return res;
}
function keepCaret(fn) {
  return (doc, key) => {
    const el = rowText(document.querySelector(`#outline-view .olx-row[data-key="${CSS.escape(key)}"]`));
    const off = el ? caretOffset(el) : 'end';
    const r = fn(doc, key);
    if (r && r.caret === 'keep') r.caret = off;
    return r;
  };
}
export const olOps = {
  promote: () => ol.current && structural(t('cmd.olPromote'), keepCaret((d, k) => M.promote(d, k))),
  demote: () => ol.current && structural(t('cmd.olDemote'), keepCaret((d, k) => M.demote(d, k))),
  moveUp: () => ol.current && structural(t('cmd.olMoveUp'), keepCaret((d, k) => M.moveRow(d, k, -1))),
  moveDown: () => ol.current && structural(t('cmd.olMoveDown'), keepCaret((d, k) => M.moveRow(d, k, 1))),
  collapse(sid = M.parseKey(ol.current || '').slideId || store.slideId) { commitAll(); ol.collapsed.add(sid); renderOutlineView({ force: true, focus: { key: `t:${sid}`, caret: 'end' } }); },
  expand(sid = M.parseKey(ol.current || '').slideId || store.slideId) { ol.collapsed.delete(sid); renderOutlineView({ force: true, focus: ol.current ? { key: `t:${sid}`, caret: 'end' } : null }); },
  collapseAll() { commitAll(); for (const s of store.doc.slides) ol.collapsed.add(s.id); renderOutlineView({ force: true, focus: ol.current ? { key: `t:${M.parseKey(ol.current).slideId}`, caret: 'end' } : null }); },
  expandAll() { ol.collapsed.clear(); renderOutlineView({ force: true, focus: ol.current ? { key: ol.current, caret: 'end' } : null }); },
  toggleFormatting() { commitAll(); ol.showFormatting = !ol.showFormatting; renderOutlineView({ force: true }); },
};

function splitAtCaret(el) {
  const d = el.ownerDocument;
  const s = d.getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!r.collapsed) r.deleteContents();
  const tail = d.createRange();
  tail.setStart(r.startContainer, r.startOffset);
  tail.setEnd(el, el.childNodes.length);
  const frag = tail.extractContents();
  const right = d.createElement('div');
  right.appendChild(frag);
  return right;
}

function onKey(e) {
  const el = e.target.closest?.('.olx-text');
  if (!el) return;
  const key = keyOf(el);
  ol.current = key;
  const mod = e.ctrlKey || e.metaKey;
  const k = M.parseKey(key);
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const right = splitAtCaret(el);
    if (!right) return;
    const leftRuns = parseRow(el, key).runs.filter((x) => x.text);
    const rightRuns = parseTextDom(right, null).paragraphs.flatMap((p, i) => (i ? [{ text: '\n' }, ...p.runs] : p.runs)).filter((x) => x.text);
    ol.dirty.delete(key);
    structural(t('cmd.viewOutline'), (doc) => M.splitRow(doc, key, leftRuns, rightRuns, { ctrl: mod }));
    return;
  }
  if (e.key === 'Tab') { e.preventDefault(); if (e.shiftKey) olOps.promote(); else olOps.demote(); return; }
  if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); if (e.key === 'ArrowUp') olOps.moveUp(); else olOps.moveDown(); return; }
  if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); if (e.key === 'ArrowLeft') olOps.promote(); else olOps.demote(); return; }
  if (e.altKey && e.shiftKey && (e.code === 'Digit1' || e.key === '1' || e.key === '!')) { e.preventDefault(); olOps.collapseAll(); return; }
  if (e.altKey && e.shiftKey && (e.code === 'KeyA' || e.key.toLowerCase() === 'a')) { e.preventDefault(); olOps.expandAll(); return; }
  if (e.altKey && e.shiftKey && (e.code === 'Minus' || e.key === '-' || e.key === '_')) { e.preventDefault(); olOps.collapse(k.slideId); return; }
  if (e.altKey && e.shiftKey && (e.code === 'Equal' || e.key === '=' || e.key === '+')) { e.preventDefault(); olOps.expand(k.slideId); return; }
  if (e.key === 'Backspace' && !mod && caretOffset(el) === 0 && el.ownerDocument.getSelection().isCollapsed) {
    e.preventDefault();
    structural(t('cmd.viewOutline'), (doc) => M.mergeWithPrevious(doc, key));
    return;
  }
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && atFirstLine(el)) {
    const rows = [...document.querySelectorAll('#outline-view .olx-row')];
    const i = rows.indexOf(rowOf(el));
    if (i > 0) { e.preventDefault(); commitRow(key); focusRow(rows[i - 1].dataset.key, 'end'); }
    return;
  }
  if (e.key === 'ArrowDown' && !e.shiftKey && !e.altKey && atLastLine(el)) {
    const rows = [...document.querySelectorAll('#outline-view .olx-row')];
    const i = rows.indexOf(rowOf(el));
    if (i >= 0 && i < rows.length - 1) { e.preventDefault(); commitRow(key); focusRow(rows[i + 1].dataset.key, 'start'); }
    return;
  }
  if (mod && !e.altKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    el.ownerDocument.execCommand('styleWithCSS', false, false);
    el.ownerDocument.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]);
    ol.dirty.add(key); scheduleCommit();
    return;
  }
  if (mod && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
    e.preventDefault();
    commitAll();
    if (e.key.toLowerCase() === 'z' && !e.shiftKey) store.undo(); else store.redo();
    renderOutlineView({ force: true, focus: { key, caret: 'end' } });
    return;
  }
  if (e.key === 'Escape') { e.preventDefault(); commitAll(); el.blur(); }
}
const scheduleCommit = debounce(() => commitAll(), 600);

function onPaste(e) {
  const el = e.target.closest?.('.olx-text');
  if (!el) return;
  const txt = e.clipboardData?.getData('text/plain') || '';
  e.preventDefault();
  e.stopPropagation();
  if (!txt) return;
  const key = keyOf(el);
  ol.current = key;
  if (!/\n/.test(txt.replace(/\r?\n$/, ''))) {
    el.ownerDocument.execCommand('insertText', false, txt.replace(/\r?\n$/, ''));
    ol.dirty.add(key); scheduleCommit();
    return;
  }
  const items = M.parseOutlineText(txt, { titles: M.parseKey(key).kind === 'title' });
  ol.dirty.add(key);
  structural(t('cmd.paste'), (doc) => M.insertOutline(doc, key, items));
}

// ───────────── drag (real pointer) ─────────────
function onPointerDown(e) {
  const handle = e.target.closest?.('.olx-ico, .olx-bul');
  if (!handle || e.button !== 0) return;
  const row = rowOf(handle);
  const src = row.dataset.key;
  const isSlide = handle.classList.contains('olx-ico');
  const x0 = e.clientX, y0 = e.clientY;
  let active = false;
  const line = document.createElement('div');
  line.className = 'olx-drop';
  let target = null;
  const move = (ev) => {
    if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    if (!active) { active = true; commitAll(); document.querySelector('#outline-view .olx-list')?.appendChild(line); row.classList.add('dragging'); }
    const rows = [...document.querySelectorAll(isSlide ? '#outline-view .olx-row.olx-title' : '#outline-view .olx-row')];
    let best = null;
    for (const r of rows) { const b = r.getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { best = { r, after: false }; break; } }
    if (!best && rows.length) best = { r: rows.at(-1), after: true };
    target = best;
    if (best) {
      const list = document.querySelector('#outline-view .olx-list');
      const lb = list.getBoundingClientRect(), b = best.r.getBoundingClientRect();
      line.style.top = `${(best.after ? b.bottom : b.top) - lb.top + list.scrollTop - 1}px`;
    }
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    line.remove(); row.classList.remove('dragging');
    if (!active || !target) return;
    const dst = target.r.dataset.key;
    if (isSlide) {
      const sid = M.parseKey(src).slideId;
      const tsid = M.parseKey(dst).slideId;
      const idx = store.doc.slides.findIndex((s) => s.id === tsid) + (target.after ? 1 : 0);
      const before = store.doc.slides[idx]?.id || null;
      ol.current = src;
      structural(t('olx.moveSlide'), (doc) => M.moveSlideBefore(doc, sid, before === sid ? store.doc.slides[idx + 1]?.id || null : before));
    } else {
      ol.current = src;
      structural(t('olx.moveParagraph'), (doc) => M.moveParagraphTo(doc, src, dst, target.after));
    }
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  e.preventDefault();
}

export function initOutlineView() {
  const box = $('outline-view');
  if (!box || box.dataset.olx) return;
  box.dataset.olx = '1';
  box.addEventListener('keydown', onKey);
  box.addEventListener('paste', onPaste);
  box.addEventListener('pointerdown', onPointerDown);
  box.addEventListener('input', (e) => { const k = keyOf(e.target); if (k) { ol.dirty.add(k); scheduleCommit(); } });
  box.addEventListener('focusin', (e) => {
    const k = keyOf(e.target);
    if (!k) return;
    if (ol.current && ol.current !== k) commitRow(ol.current);
    ol.current = k;
    const sid = M.parseKey(k).slideId;
    if (sid && store.slideId !== sid) store.goto(sid);
    for (const w of box.querySelectorAll('.olx-slide')) w.classList.toggle('current', w.dataset.sid === sid);
  });
  box.addEventListener('focusout', (e) => { const k = keyOf(e.target); if (k) commitRow(k); });
  box.addEventListener('click', (e) => {
    const chev = e.target.closest('.olx-chev');
    if (!chev) return;
    const sid = rowOf(chev).dataset.sid;
    if (ol.collapsed.has(sid)) olOps.expand(sid); else olOps.collapse(sid);
  });
  box.addEventListener('dblclick', (e) => { const ico = e.target.closest('.olx-ico'); if (!ico) return; const sid = rowOf(ico).dataset.sid; if (ol.collapsed.has(sid)) olOps.expand(sid); else olOps.collapse(sid); });
  box.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const k = keyOf(e.target);
    if (k) ol.current = k;
    import('./tmMenus.js').then((m) => window.ContextMenu?.show(e.clientX, e.clientY, m.outlineMenu()));
  });
}
