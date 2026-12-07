// Pictures in the writing areas: choose one with a click, drag a corner to resize it, drag the picture itself to
// move it to another place in the text, and set its place (left, centre, right, or floating with the text
// around it) on the little bar above it.
//
// Two kinds of area:
//  - the page editor (#page-doc, contenteditable): the change is made in the editor's HTML, then `changed()`
//    tells the program (htmlmd.js keeps the size and place in the Markdown as {width=… align=…});
//  - a document's preview (#doc-preview, drawn from Markdown): the n-th picture's size or place goes back to the
//    Markdown through `markdownChanged(index, options)`; null removes the picture. Moving in the text is the
//    page editor's: in a document the Markdown is the text, and its pictures are placed by the bar.
//    A preview picture is known by its source (attachment:<id> or its address) and which one of that source it is.

import { L } from '../i18n.js';
import { IMAGE_ALIGNS } from '../domain/markdown.js';
import { icon } from '../icons.js';

const MIN = 16;
const MOVE_AFTER = 4;

// Little pictures of the five places: a picture (filled) and lines of text around it.
const ALIGN_ICONS = {
  left: '<rect x="3" y="4" width="8" height="7" rx="1" fill="currentColor"/><path d="M3 15h18M3 19h12"/>',
  center: '<rect x="8" y="4" width="8" height="7" rx="1" fill="currentColor"/><path d="M3 15h18M6 19h12"/>',
  right: '<rect x="13" y="4" width="8" height="7" rx="1" fill="currentColor"/><path d="M3 15h18M9 19h12"/>',
  'float-left': '<rect x="3" y="4" width="8" height="8" rx="1" fill="currentColor"/><path d="M14 5h7M14 9h7M14 13h7M3 17h18M3 21h14"/>',
  'float-right': '<rect x="13" y="4" width="8" height="8" rx="1" fill="currentColor"/><path d="M3 5h7M3 9h7M3 13h7M3 17h18M3 21h14"/>',
};
const ALIGN_NAMES = {
  left: ['왼쪽', 'Left'], center: ['가운데', 'Centre'], right: ['오른쪽', 'Right'],
  'float-left': ['왼쪽에 두고 글 감싸기', 'Left, text around it'], 'float-right': ['오른쪽에 두고 글 감싸기', 'Right, text around it'],
};
const svg = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${body}</svg>`;

/** The picture's place as its data-align says ('left' when none). */
export function alignOf(img) {
  const value = img?.dataset?.align || '';
  return IMAGE_ALIGNS.includes(value) ? value : 'left';
}

/** Sets a picture's place: the data-align the Markdown keeps and the class that draws it. */
export function setAlign(img, align) {
  for (const name of IMAGE_ALIGNS) img.classList.remove(`img-${name}`);
  if (!IMAGE_ALIGNS.includes(align) || align === 'left') { delete img.dataset.align; return; }
  img.dataset.align = align;
  img.classList.add(`img-${align}`);
}

/** Sets a picture's width in pixels (0: as it came). */
export function setWidth(img, width) {
  const value = Math.round(Number(width) || 0);
  if (value > 0) { img.style.width = `${value}px`; img.dataset.width = String(value); return; }
  img.style.removeProperty('width');
  delete img.dataset.width;
  if (!img.getAttribute('style')) img.removeAttribute('style');
}

/** The caret position under a point, in any browser. */
export function rangeAtPoint(x, y) {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const position = document.caretPositionFromPoint?.(x, y);
  if (!position) return null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
}

/**
 * Starts picture editing for the whole document.
 *   pageRoot():           the page editor element, or null
 *   previewRoot():        a document preview the person may change, or null
 *   changed(root):        the page editor's HTML changed
 *   markdownChanged(which, o): the preview picture { ref, nth } gets { width, align }, or null to go
 */
export function bindImageEditing({ pageRoot, previewRoot, changed, markdownChanged }) {
  let chosen = null;
  let chosenRoot = null;
  let chosenIndex = -1;
  let frame = null;
  let bar = null;
  let loop = 0;
  let busy = false;

  const rootOf = (img) => {
    const page = pageRoot();
    if (page && !page.hidden && page.contains(img)) return page;
    const preview = previewRoot();
    if (preview && preview.contains(img)) return preview;
    return null;
  };
  const isPage = () => chosenRoot && chosenRoot === pageRoot();
  const room = () => {
    const style = getComputedStyle(chosenRoot);
    return Math.max(MIN, chosenRoot.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
  };

  function drawBar() {
    const align = alignOf(chosen);
    const aligns = IMAGE_ALIGNS.map((name) => `<button type="button" data-img-align="${name}" class="${align === name ? 'on' : ''}" title="${L(...ALIGN_NAMES[name])}" aria-label="${L(...ALIGN_NAMES[name])}" aria-pressed="${align === name}">${svg(ALIGN_ICONS[name])}</button>`).join('');
    bar.innerHTML = `${aligns}<span class="img-bar-sep"></span>
      <button type="button" data-img-size="natural" title="${L('원래 크기', 'Original size')}">1:1</button>
      <button type="button" data-img-size="half" title="${L('줄 폭의 절반', 'Half the line')}">½</button>
      <button type="button" data-img-size="full" title="${L('줄 폭에 맞춤', 'Fit the line')}">↔</button>
      <span class="img-bar-sep"></span>
      <button type="button" data-img-remove title="${L('그림 지우기 (Delete)', 'Remove the picture (Delete)')}" aria-label="${L('그림 지우기', 'Remove the picture')}">${icon('trash')}</button>`;
  }

  function choose(img) {
    if (chosen === img) return;
    clear();
    chosen = img;
    chosenRoot = rootOf(img);
    chosenIndex = [...chosenRoot.querySelectorAll('img')].indexOf(img);
    img.classList.add('img-chosen');
    frame = document.createElement('div');
    frame.className = 'img-frame';
    frame.innerHTML = `${['nw', 'ne', 'sw', 'se'].map((corner) => `<span class="img-handle" data-corner="${corner}" title="${L('끌어서 크기 바꾸기', 'Drag to resize')}"></span>`).join('')}<span class="img-size"></span>`;
    bar = document.createElement('div');
    bar.className = 'img-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', L('그림', 'Picture'));
    drawBar();
    document.body.append(frame, bar);
    place();
    const tick = () => { if (!chosen) return; follow(); loop = requestAnimationFrame(tick); };
    loop = requestAnimationFrame(tick);
  }

  function clear() {
    cancelAnimationFrame(loop);
    chosen?.classList.remove('img-chosen');
    chosen?.getAttribute('class') === '' && chosen.removeAttribute('class');
    frame?.remove();
    bar?.remove();
    chosen = null;
    chosenRoot = null;
    frame = null;
    bar = null;
  }

  // The picture was drawn again (a repaint): the same place in the new drawing, or nothing.
  function follow() {
    if (chosen && document.contains(chosen)) { place(); return; }
    const root = chosenRoot && document.contains(chosenRoot) ? chosenRoot : (pageRoot() || previewRoot());
    const again = root?.querySelectorAll('img')[chosenIndex];
    const index = chosenIndex;
    clear();
    if (again && rootOf(again)) { choose(again); chosenIndex = index; }
  }

  function place() {
    if (!chosen || !frame) return;
    const r = chosen.getBoundingClientRect();
    const box = chosenRoot.getBoundingClientRect();
    const hidden = r.bottom < box.top || r.top > box.bottom || !r.width;
    frame.hidden = hidden;
    bar.hidden = hidden;
    if (hidden) return;
    Object.assign(frame.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const at = { nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] };
    for (const handle of frame.querySelectorAll('.img-handle')) {
      const [x, y] = at[handle.dataset.corner];
      handle.style.left = `${x * r.width}px`;
      handle.style.top = `${y * r.height}px`;
    }
    frame.querySelector('.img-size').textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
    const barHeight = bar.offsetHeight || 34;
    const top = r.top - barHeight - 8 > Math.max(box.top, 0) ? r.top - barHeight - 8 : Math.min(r.bottom + 30, window.innerHeight - barHeight - 4);
    const left = Math.max(4, Math.min(window.innerWidth - (bar.offsetWidth || 300) - 4, r.left));
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
  }

  function commit() {
    if (!chosen) return;
    if (isPage()) {
      chosen.classList.remove('img-chosen');
      changed(chosenRoot);
      chosen.classList.add('img-chosen');
      place();
      return;
    }
    markdownChanged(whichOf(chosen, chosenRoot), { width: Number(chosen.dataset.width) || 0, align: alignOf(chosen) });
  }

  // A preview picture as the Markdown knows it: its source, and how many pictures of that source come before.
  function whichOf(img, root) {
    const refOf = (item) => (item.dataset.file ? `attachment:${item.dataset.file}` : item.getAttribute('src') || '');
    const ref = refOf(img);
    return { ref, nth: [...root.querySelectorAll('img')].filter((item) => refOf(item) === ref).indexOf(img) };
  }

  function remove() {
    if (!chosen) return;
    const img = chosen;
    const root = chosenRoot;
    const which = isPage() ? null : whichOf(img, root);
    const page = isPage();
    clear();
    if (page) {
      // A picture alone in its paragraph takes the empty paragraph with it.
      const parent = img.parentElement;
      img.remove();
      if (parent && parent !== root && parent.tagName === 'P' && !parent.textContent.trim() && !parent.querySelector('img')) parent.remove();
      changed(root);
    } else markdownChanged(which, null);
  }

  function resize(event, corner) {
    event.preventDefault();
    event.stopPropagation();
    busy = true;
    const img = chosen;
    const startX = event.clientX;
    const startWidth = img.getBoundingClientRect().width;
    const max = room();
    const left = corner === 'nw' || corner === 'sw';
    document.body.classList.add('img-resizing');
    const move = (e) => {
      const dx = (e.clientX - startX) * (left ? -1 : 1) * (alignOf(img) === 'center' ? 2 : 1);
      setWidth(img, Math.max(MIN, Math.min(max, startWidth + dx)));
      place();
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.body.classList.remove('img-resizing');
      busy = false;
      if (Math.round(img.getBoundingClientRect().width) !== Math.round(startWidth)) commit();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  // Dragging the picture in the page editor: a line shows where it will go; letting go puts it there.
  function drag(event) {
    const img = chosen;
    const root = chosenRoot;
    const startX = event.clientX;
    const startY = event.clientY;
    let ghost = null;
    let caret = null;
    let target = null;
    const move = (e) => {
      if (!ghost) {
        if (Math.abs(e.clientX - startX) < MOVE_AFTER && Math.abs(e.clientY - startY) < MOVE_AFTER) return;
        busy = true;
        ghost = img.cloneNode();
        ghost.removeAttribute('id');
        ghost.className = 'img-ghost';
        const r = img.getBoundingClientRect();
        const scale = Math.min(1, 160 / Math.max(r.width, 1));
        ghost.style.width = `${r.width * scale}px`;
        ghost.style.height = `${r.height * scale}px`;
        caret = document.createElement('div');
        caret.className = 'img-caret';
        document.body.append(ghost, caret);
        document.body.classList.add('img-moving');
        frame.hidden = true;
        bar.hidden = true;
      }
      e.preventDefault();
      ghost.style.left = `${e.clientX + 12}px`;
      ghost.style.top = `${e.clientY + 12}px`;
      const range = rangeAtPoint(e.clientX, e.clientY);
      target = range && root.contains(range.startContainer) && !img.contains(range.startContainer) && range.startContainer !== img ? range : null;
      caret.hidden = !target;
      if (target) {
        let rect = target.getClientRects()[0] || target.getBoundingClientRect();
        if (!rect || (!rect.height && !rect.width)) {
          const holder = target.startContainer.nodeType === 1 ? target.startContainer : target.startContainer.parentElement;
          rect = holder.getBoundingClientRect();
        }
        caret.style.left = `${rect.left - 1}px`;
        caret.style.top = `${rect.top}px`;
        caret.style.height = `${Math.max(16, Math.min(rect.height || 18, 40))}px`;
      }
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (!ghost) return;
      ghost.remove();
      caret.remove();
      document.body.classList.remove('img-moving');
      busy = false;
      if (target) {
        const parent = img.parentElement;
        target.insertNode(img);
        if (parent && parent !== root && parent.tagName === 'P' && !parent.textContent.trim() && !parent.querySelector('img')) parent.remove();
        chosenIndex = [...root.querySelectorAll('img')].indexOf(img);
        commit();
      }
      place();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const handle = event.target.closest?.('.img-frame .img-handle');
    if (handle && chosen) { resize(event, handle.dataset.corner); return; }
    if (event.target.closest?.('.img-bar')) { event.preventDefault(); return; }
    const img = event.target.closest?.('img');
    if (img && rootOf(img)) {
      choose(img);
      if (isPage()) {
        // No caret and no browser drag on the picture: the drag moves it.
        event.preventDefault();
        drag(event);
      }
      return;
    }
    if (chosen) clear();
  }, true);

  // The picture's own drag (the browser's) would copy it; this editor moves it instead.
  document.addEventListener('dragstart', (event) => {
    if (event.target?.tagName === 'IMG' && rootOf(event.target)) event.preventDefault();
  }, true);

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('.img-bar button');
    if (!button || !chosen) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.dataset.imgAlign) {
      setAlign(chosen, button.dataset.imgAlign);
      drawBar();
      commit();
      return;
    }
    if (button.dataset.imgSize) {
      const size = button.dataset.imgSize;
      const width = size === 'natural' ? Math.min(chosen.naturalWidth || 0, room()) : size === 'half' ? room() / 2 : room();
      setWidth(chosen, size === 'natural' && chosen.naturalWidth <= room() ? 0 : width);
      commit();
      return;
    }
    if (button.dataset.imgRemove != null) remove();
  }, true);

  // On the chosen picture: Delete removes it, Escape lets it go; typing anywhere else lets it go too.
  document.addEventListener('keydown', (event) => {
    if (!chosen || busy) return;
    if (event.key === 'Escape') { event.stopPropagation(); clear(); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && !event.target.closest?.('input, textarea')) {
      event.preventDefault();
      event.stopPropagation();
      remove();
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) clear();
  }, true);
  window.addEventListener('resize', () => place());

  return {
    clear,
    get chosen() { return chosen; },
  };
}

/**
 * The Markdown with one picture — the nth (from 0) ![…](ref) outside code — given a new size and place, or taken
 * out (options null).
 */
export function updateMarkdownImage(markdown, { ref, nth = 0 } = {}, options = null) {
  let count = -1;
  let inFence = false;
  const lines = String(markdown || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*```/.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence) continue;
    let found = false;
    lines[i] = lines[i].replace(/(`[^`]*`)|!\[([^\]]*)\]\(([^)\s]+)\)(?:\{[^}\n]*\})?/g, (match, code, alt, href) => {
      if (code || found || href !== ref) return match;
      count += 1;
      if (count !== nth) return match;
      found = true;
      if (!options) return '';
      const parts = [];
      if (options.width > 0) parts.push(`width=${Math.round(options.width)}`);
      if (IMAGE_ALIGNS.includes(options.align) && options.align !== 'left') parts.push(`align=${options.align}`);
      return `![${alt}](${href})${parts.length ? `{${parts.join(' ')}}` : ''}`;
    });
    if (found) {
      if (!options && !lines[i].trim()) lines.splice(i, 1);
      return lines.join('\n');
    }
  }
  return lines.join('\n');
}
