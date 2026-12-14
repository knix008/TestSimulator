// Page preview: hovering a link (with Ctrl in the editor, plainly in the reading view and the graph)
// shows the note it points to in a small card next to it. The card stays while the pointer is on
// it (links inside it preview again, one level), and closes a moment after the pointer leaves.
import { parseWikiTarget, sectionOf } from '../domain/markdown.js';
import { splitFrontmatter } from '../domain/frontmatter.js';
import { isCanvas, isImage, isNote, stem } from '../domain/paths.js';
import { hydrateMedia, renderNote } from './render.js';
import { escapeHtml } from '../domain/markdown.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const OPEN_DELAY = 300;
const CLOSE_DELAY = 350;

export class HoverPreview {
  constructor(app) {
    this.app = app;
    this.cards = [];
    this.timer = 0;
  }

  /** href: a link target ("Note#Heading", "Note.md", "image.png"); from: the note the link is in. */
  show(href, from, anchor, event, { fromGraph = false, x = 0, y = 0 } = {}) {
    const session = this.app.session;
    if (!session || this.app.settings().plugins?.pagePreview === false) return;
    clearTimeout(this.timer);
    const { path: linkPath, sub } = parseWikiTarget(decodeURIComponent(String(href ?? '')));
    const target = fromGraph ? href : session.index.resolve(linkPath, from);
    if (!target || !session.exists(target)) return;
    const level = anchor?.closest?.('.hover-preview') ? Number(anchor.closest('.hover-preview').dataset.level) + 1 : 0;
    if (level > 1) return;
    this.timer = setTimeout(() => this.open(target, sub, anchor, event, level, fromGraph ? { x, y } : null), OPEN_DELAY);
    anchor?.addEventListener?.('mouseleave', () => { clearTimeout(this.timer); this.scheduleClose(); }, { once: true });
  }

  open(path, sub, anchor, event, level, point) {
    this.closeFrom(level);
    const session = this.app.session;
    const card = document.createElement('div');
    card.className = 'hover-preview markdown-body';
    card.dataset.level = String(level);
    let body;
    if (isNote(path)) {
      const text = session.text(path) ?? '';
      const part = sub ? sectionOf(text, sub) ?? text : splitFrontmatter(text).body;
      body = renderNote(session, path, part, { depth: 1 }).html;
    } else if (isImage(path)) {
      body = `<img data-vault-src="${escapeHtml(path)}" alt="">`;
    } else if (isCanvas(path)) {
      body = `<p class="muted">${icon('canvas')} ${escapeHtml(t('hover.canvas'))}</p>`;
    } else {
      body = `<p class="muted">${icon('file')} ${escapeHtml(path)}</p>`;
    }
    card.innerHTML = `<div class="hover-head">${icon(isNote(path) ? 'note' : isCanvas(path) ? 'canvas' : 'file')}<b>${escapeHtml(stem(path))}${sub ? ` › ${escapeHtml(sub)}` : ''}</b><span class="grow"></span>
      <button class="icon-button" data-hover-open title="${escapeHtml(t('hover.open'))}" aria-label="${escapeHtml(t('hover.open'))}">${icon('openExternal')}</button></div>
      <div class="hover-body">${body}</div>`;
    // In the window the link is in (a tab moved to a window of its own has its cards there).
    const doc = anchor?.ownerDocument ?? document;
    doc.body.append(card);
    hydrateMedia(session, card);
    this.place(card, anchor, point ?? { x: event?.clientX ?? 0, y: event?.clientY ?? 0 });
    card.addEventListener('mouseenter', () => clearTimeout(this.closeTimer));
    card.addEventListener('mouseleave', () => this.scheduleClose());
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-hover-open]')) { this.closeAll(); this.app.openFile(path, { newLeaf: e.ctrlKey || e.metaKey, sub }); return; }
      const link = e.target.closest('a.internal-link, [data-href]');
      if (link) { e.preventDefault(); this.closeAll(); this.app.openLink(link.dataset.href ?? link.getAttribute('href'), path, { newLeaf: e.ctrlKey || e.metaKey }); }
    });
    card.addEventListener('mouseover', (e) => {
      const link = e.target.closest('a.internal-link, [data-href]');
      if (link && !link.dataset.hoverBound) { link.dataset.hoverBound = '1'; this.show(link.dataset.href ?? link.getAttribute('href'), path, link, e); }
    });
    this.cards.push(card);
  }

  place(card, anchor, point) {
    const rect = anchor?.getBoundingClientRect?.() ?? { left: point.x, right: point.x, top: point.y, bottom: point.y };
    const win = card.ownerDocument.defaultView ?? window;
    const w = Math.min(460, win.innerWidth - 24);
    card.style.width = `${w}px`;
    const h = Math.min(card.offsetHeight, 360);
    let left = Math.min(Math.max(12, rect.left), win.innerWidth - w - 12);
    let top = rect.bottom + 6;
    if (top + h > win.innerHeight - 12) top = Math.max(12, rect.top - h - 6);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  scheduleClose() {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      if (this.cards.some((c) => c.matches(':hover'))) return;
      this.closeAll();
    }, CLOSE_DELAY);
  }

  closeFrom(level) {
    for (const card of this.cards.splice(level)) card.remove();
  }

  closeAll() {
    clearTimeout(this.timer);
    clearTimeout(this.closeTimer);
    this.closeFrom(0);
  }
}
