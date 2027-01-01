// A LaTeX document as the program sees an editor: the text, and the preview beside it. What it can do is the desk's
// (desk.js); this puts it into the words every editor of the program has.
import { TexEditor } from './texeditor.js';
import * as native from './native.js';
import { T } from './i18n.js';
import { uiZoom } from '../uizoom.js';
import { clamp } from '../ui/dom.js';

let count = 0;

export class LatexEditor {
  /** model: { project, path, text, time, crlf } (desk.js) */
  constructor(host, ctx, model, desk) {
    Object.assign(this, { type: 'latex', ctx, desk, forced: false, foundIndex: -1 });
    this.el = Object.assign(document.createElement('div'), { className: 'office-editor tex-editor' });
    this.el.innerHTML = '<div class="tex-text doc-tex"></div><div class="tex-split" role="separator" aria-orientation="vertical" tabindex="-1"></div><div class="tex-pane"></div>';
    host.append(this.el); const [text, split, pane] = this.el.children;
    const absolute = native.desktop && !model.project.draft ? `${model.project.root.replace(/\\/g, '/').replace(/\/$/, '')}/${model.path}` : null;
    count += 1;
    this.doc = { kind: 'tex', id: `t${count}`, project: model.project, path: model.path, name: native.baseName(model.path), format: native.extOf(model.path), file: absolute, time: model.time, crlf: model.crlf, outside: null, moving: null, marked: '', box: this.el, pane };
    this.view = new TexEditor(text, { text: model.text, path: model.path }, {
      ...desk.textHooks(() => this.doc), keydown: (event) => desk.office.key(event),
      changed: (what) => { if (!this.view) return; desk.changed(this.doc, what); if (what === 'edit') ctx.changed(this); else if (what === 'caret') ctx.refresh(this, 'caret'); },
    });
    this.doc.view = this.view;
    text.addEventListener('paste', (event) => { const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/')); if (!files.length || event.clipboardData.getData('text/plain')) return; event.preventDefault(); event.stopPropagation(); this.pictures(files); }, true);
    split.title = T('끌어서 미리보기의 너비를 바꿉니다 (두 번 누르면 처음 너비로)', 'Drag to change the width of the preview (double-click: as it was at first)');
    split.addEventListener('pointerdown', (event) => {
      event.preventDefault(); split.setPointerCapture(event.pointerId); const box = this.el.getBoundingClientRect(); let share = desk.settings.previewShare;
      const move = (e) => { share = clamp(Math.round((box.right - e.clientX) / box.width * 1000) / 10, 20, 80); this.el.style.setProperty('--preview-share', `${share}%`); desk.preview.arrange(); };
      split.addEventListener('pointermove', move); split.addEventListener('pointerup', () => { split.removeEventListener('pointermove', move); desk.set({ previewShare: share }); }, { once: true });
    });
    split.addEventListener('dblclick', () => desk.set({ previewShare: 48 }));
    this.watch = new ResizeObserver(() => { if (!pane.offsetWidth) desk.preview.leave(pane); if (!this.el.hidden) desk.preview.arrange(); }); this.watch.observe(pane);
  }
  /** Where the file is, for what looks beside it. */
  get path() { return this.doc.file; }
  get text() { return this.view.text(); }
  get dirty() { return this.forced || this.view.changedSince(); }
  set dirty(on) { this.forced = Boolean(on); if (!on) this.view.markSaved(); }
  savedAt(path) { this.desk.saved(this.doc, path); }
  layout() { if (!this.el.hidden) this.desk.shown(this.doc); }
  focus() { if (!this.el.hidden && !this.desk.preview.active) this.view.focus(); }
  destroy() { const p = this.doc.project; this.watch.disconnect(); this.desk.preview.leave(this.doc.pane); clearTimeout(this.doc.late); if (this.desk.preview.host.parentElement === this.doc.pane) this.desk.preview.host.remove(); this.view.destroy(); this.el.remove(); setTimeout(() => this.desk.leave(p)); }

  // The size of the letters is the zoom of the text; in the preview it is that of the pages.
  get pager() { return this.desk.doc === this.doc ? this.desk.pager : null; }
  zoomPercent() { return this.pager ? this.pager.zoom * 100 : this.desk.settings.editorSize / 14 * 100; }
  get zoom() { return this.zoomPercent() / 100 / uiZoom(); }
  setZoom(z) { const v = this.pager; if (v) v.setZoom(typeof z === 'number' ? z * uiZoom() : z); else if (typeof z === 'number') this.desk.set({ editorSize: clamp(Math.round(z * uiZoom() * 14), 9, 32) }); }
  /** The width or the whole of a page ('width' or 'page') in the preview. */
  fit(how) { const v = this.pager ?? this.desk.preview.view; if (v) v.setZoom(how); }

  bytes(format) { return this.desk.formatBytes(this.doc, format).then((b) => native.toBase64(b)); }
  canUndo() { return this.view.can(-1); }
  canRedo() { return this.view.can(1); }
  undo() { this.view.undo(-1); }
  redo() { this.view.undo(1); }
  selectAll() { if (this.pager) this.pager.selectAll(); else this.view.selectAll(); }
  /** Where the selection begins and ends. */
  get sel() { const s = this.view.cm.state.selection.main; return [s.from, s.to]; }
  /** Puts words in place of a part of the text; the caret stands behind them. */
  putAt(from, to, words) { const most = this.text.length; const a = Math.min(from, most); const b = Math.min(to, most); this.view.change(a, b, words, [a + words.length]); }
  get selected() { return this.view.selection(); }
  async copy(cut = false) {
    if (!cut && this.pager?.hasSelection()) { await this.pager.clipboard('copy'); return; }
    const text = this.view.selection(); if (!text) return; await this.ctx.writeText(text); if (cut) this.view.insert('');
  }
  async paste({ text = '', image = null } = {}) {
    if (text) { this.view.insert(text.replace(/\r\n?/g, '\n')); return; }
    if (image) { const file = image instanceof Blob ? image : await (await fetch(image)).blob(); await this.pictures([file]); }
  }
  /** Pictures of the clipboard become files of the document. */
  async pictures(files) {
    const list = files.map((f) => ({ file: new File([f], f.name && f.name !== 'image.png' ? f.name : `picture-${Date.now().toString(36)}.${(f.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`, { type: f.type }) }));
    try { this.desk.putPictures(await this.desk.takePictures(list, this.doc.project)); } catch (error) { this.desk.failed(error); }
  }
  insertPicture(url, name = '') { return fetch(url).then((r) => r.blob()).then((b) => this.pictures([new File([b], name || 'image.png', { type: b.type })])); }
  /** Puts another text in its place; undo brings the one before back. */
  restore(text) { this.view.replace(text.replace(/\r\n?/g, '\n')); this.desk.learn(this.doc); }
  showFound(n) { this.desk.panels.findStep(n > this.foundIndex ? 1 : -1); }
}
