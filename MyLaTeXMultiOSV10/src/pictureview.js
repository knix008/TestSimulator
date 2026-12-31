// A picture of the project, shown as large as wanted.
import { ZOOMS } from './pages.js';
import { uiZoom } from './uizoom.js';
import { T } from './i18n.js';

export class PictureView {
  constructor(host, bytes, mime, hooks) {
    this.hooks = hooks; this.zoom = 1; this.mode = 'page'; this.current = 0; this.sizes = [[1, 1]]; this.across = 1;
    this.el = document.createElement('div'); this.el.className = 'picture-view'; this.el.tabIndex = 0; this.img = new Image(); this.img.draggable = false; this.el.append(this.img); host.append(this.el);
    this.url = URL.createObjectURL(new Blob([bytes], { type: mime })); this.img.src = this.url; this.ready = this.img.decode().then(() => this.arrange()).catch(() => {});
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); hooks.menu(e); }); this.el.addEventListener('keydown', (e) => { if (hooks.keydown(e)) e.preventDefault(); });
    this.el.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.setZoom(this.zoom * Math.exp(-e.deltaY / 500)); } }, { passive: false });
    this.watch = new ResizeObserver(() => this.arrange()); this.watch.observe(this.el);
  }
  destroy() { this.watch.disconnect(); URL.revokeObjectURL(this.url); this.el.remove(); }
  focus() { this.el.focus({ preventScroll: true }); }
  about() { return `${this.img.naturalWidth || '…'} × ${this.img.naturalHeight || '…'} ${T('픽셀', 'pixels')}`; }
  arrange() {
    const w = this.img.naturalWidth || 300; const h = this.img.naturalHeight || 150; if (!this.el.clientWidth) return;
    if (this.mode) this.zoom = Math.min(5, Math.max(0.05, this.mode === 'width' ? (this.el.clientWidth - 48) / w : Math.min(1, (this.el.clientWidth - 48) / w, (this.el.clientHeight - 48) / h))) * uiZoom();
    this.img.style.width = `${w * this.zoom / uiZoom()}px`; this.hooks.zoom();
  }
  setZoom(v) { this.mode = typeof v === 'string' ? v : null; if (!this.mode) this.zoom = Math.min(8, Math.max(0.05, v)); this.arrange(); }
  stepZoom(dir) { this.setZoom(dir > 0 ? ZOOMS.find((z) => z > this.zoom + 0.005) ?? 5 : ZOOMS.findLast((z) => z < this.zoom - 0.005) ?? 0.1); }
  hasSelection() { return true; }
  async copy() { const c = Object.assign(document.createElement('canvas'), { width: this.img.naturalWidth, height: this.img.naturalHeight }); c.getContext('2d').drawImage(this.img, 0, 0); const native = await import('./platform/native.js'); if (native.desktop) await native.clipboardWriteImage(c.width, c.height, native.toBase64(new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer))); else await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise((done) => { c.toBlob(done, 'image/png'); }) })]); }
  clipboard(kind) { return kind === 'copy' ? this.copy() : undefined; }
}
