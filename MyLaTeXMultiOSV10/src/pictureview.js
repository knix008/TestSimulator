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

/** A picture alone on an A4 page, on its side when the picture is wide → the bytes of a PDF, for printing. */
export async function picturePdf(img) {
  await img.decode(); const [iw, ih] = [img.naturalWidth || 800, img.naturalHeight || 600]; const small = Math.min(1, 4000 / Math.max(iw, ih));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * small)); c.height = Math.max(1, Math.round(ih * small));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const jpeg = new Uint8Array(await (await new Promise((done) => { c.toBlob(done, 'image/jpeg', 0.95); })).arrayBuffer());
  const [pw, ph] = iw > ih ? [842, 595] : [595, 842]; const k = Math.min(0.75, (pw - 56) / iw, (ph - 56) / ih); const [w, h] = [iw * k, ih * k];
  const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((pw - w) / 2).toFixed(2)} ${((ph - h) / 2).toFixed(2)} cm /I Do Q`;
  const text = new TextEncoder(); const parts = []; const at = []; let size = 0; const put = (x) => { const b = typeof x === 'string' ? text.encode(x) : x; parts.push(b); size += b.length; };
  const object = (n, x, data = null) => { at[n] = size; put(`${n} 0 obj\n${x}\n`); if (data) { put('stream\n'); put(data); put('\nendstream\n'); } put('endobj\n'); };
  put('%PDF-1.4\n'); object(1, '<< /Type /Catalog /Pages 2 0 R >>'); object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>`);
  object(4, `<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  object(5, `<< /Length ${draw.length} >>`, text.encode(draw));
  const xref = size; put(`xref\n0 6\n0000000000 65535 f \n${at.slice(1).map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
