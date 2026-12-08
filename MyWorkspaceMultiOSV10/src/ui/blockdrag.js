// Moving blocks in the page editor: a grip shows to the left of the block under the pointer (a paragraph,
// heading, list, table, toggle, columns…); dragging it shows a line where the block will go, and dropping
// moves the block there. The editor then hears an "input", so the page draft and unsaved mark follow.

import { getLanguage } from '../i18n.js';

const L = (ko, en) => (getLanguage() === 'en' ? en : ko);
const TYPE = 'application/x-page-block';

/** The editor's own child holding a node (the block that moves), or null. */
export function topBlock(editor, node) {
  let item = node?.nodeType === 3 ? node.parentNode : node;
  while (item && item.parentNode !== editor) item = item.parentNode;
  return item && item.nodeType === 1 ? item : null;
}

/**
 * Where a dragged block goes among the editor's blocks for a pointer height: { before } the block it goes
 * before (null = the end). Blocks' tops and bottoms come from rects(block) so it is testable without layout.
 */
export function dropPlace(blocks, y, rects) {
  for (const block of blocks) {
    const box = rects(block);
    if (y < box.top + box.height / 2) return { before: block };
  }
  return { before: null };
}

export function bindBlockDrag() {
  let grip = null;
  let line = null;
  let current = null; // the block the grip belongs to
  let dragged = null;

  const editor = () => document.querySelector('#page-doc[contenteditable="true"]');
  const hide = () => { if (grip) grip.hidden = true; current = null; };
  const blocks = (doc) => [...doc.children];

  const ensure = () => {
    if (grip) return;
    grip = document.createElement('div');
    grip.className = 'block-grip';
    grip.draggable = true;
    grip.hidden = true;
    grip.title = L('끌어서 블록 옮기기', 'Drag to move the block');
    grip.innerHTML = '<svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="2.5" cy="3" r="1.5"/><circle cx="7.5" cy="3" r="1.5"/><circle cx="2.5" cy="8" r="1.5"/><circle cx="7.5" cy="8" r="1.5"/><circle cx="2.5" cy="13" r="1.5"/><circle cx="7.5" cy="13" r="1.5"/></g></svg>';
    grip.addEventListener('mousedown', (event) => event.stopPropagation());
    grip.addEventListener('dragstart', (event) => {
      if (!current) { event.preventDefault(); return; }
      dragged = current;
      dragged.classList.add('block-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(TYPE, '1');
      event.dataTransfer.setData('text/plain', '');
      try { event.dataTransfer.setDragImage(dragged, 0, 0); } catch { /* some engines refuse a live node */ }
    });
    grip.addEventListener('dragend', () => finish());
    line = document.createElement('div');
    line.className = 'block-drop-line';
    line.hidden = true;
    document.body.append(grip, line);
  };

  const finish = () => {
    dragged?.classList.remove('block-dragging');
    dragged = null;
    if (line) line.hidden = true;
    hide();
  };

  const place = (doc, y) => dropPlace(blocks(doc), y, (block) => block.getBoundingClientRect());

  document.addEventListener('mousemove', (event) => {
    if (dragged) return;
    const doc = editor();
    if (!doc) { hide(); return; }
    if (grip && (event.target === grip || grip.contains(event.target))) return;
    const area = doc.getBoundingClientRect();
    // The grip stays while the pointer is in the editor or its left margin, where the grip sits.
    if (event.clientY < area.top || event.clientY > area.bottom || event.clientX < area.left - 40 || event.clientX > area.right) { hide(); return; }
    const block = blocks(doc).find((item) => { const box = item.getBoundingClientRect(); return event.clientY >= box.top - 2 && event.clientY <= box.bottom + 2; });
    if (!block) { hide(); return; }
    ensure();
    current = block;
    const box = block.getBoundingClientRect();
    const lineHeight = Math.min(box.height, 24);
    grip.style.left = `${Math.max(2, area.left - 26)}px`;
    grip.style.top = `${box.top + Math.max(0, (lineHeight - 22) / 2)}px`;
    grip.hidden = false;
  });

  document.addEventListener('dragover', (event) => {
    if (!dragged) return;
    const doc = editor();
    if (!doc) return;
    const area = doc.getBoundingClientRect();
    if (event.clientY < area.top - 20 || event.clientY > area.bottom + 20) { line.hidden = true; return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { before } = place(doc, event.clientY);
    const last = doc.lastElementChild;
    const y = before ? before.getBoundingClientRect().top - 2 : (last ? last.getBoundingClientRect().bottom + 1 : area.top);
    line.style.left = `${area.left}px`;
    line.style.width = `${area.width}px`;
    line.style.top = `${y}px`;
    line.hidden = false;
  }, true);

  document.addEventListener('drop', (event) => {
    if (!dragged) return;
    const doc = editor();
    event.preventDefault();
    event.stopPropagation();
    if (doc && doc.contains(dragged)) {
      const { before } = place(doc, event.clientY);
      if (before !== dragged && before !== dragged.nextElementSibling) {
        doc.insertBefore(dragged, before);
        doc.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    finish();
  }, true);

  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', () => { if (!dragged) hide(); }, true);
}
