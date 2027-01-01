// New PDF files from what is at hand: the clipboard (a picture, or text set in pages) and paper in
// front of the camera.
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';

const A4 = [595.28, 841.89];

/** Text broken into lines of `width` points as letters of `size` run (a little narrower, to be safe). */
export function textLines(text, width, size, measure) {
  const out = [];
  for (const para of text.replace(/\r/g, '').replace(/\t/g, '    ').split('\n')) {
    let now = '';
    for (const word of para.split(/(\s+)/)) {
      for (const bit of measure(word) > width ? [...word] : [word]) {
        if (now && measure(now + bit) > width) { out.push(now.trimEnd()); now = bit.trimStart(); } else now += bit;
      }
    }
    out.push(now);
  }
  return out;
}

/** Evens out the light of a photograph of paper: what is as bright as its surroundings becomes white. */
export function whiten(px, w, h) {
  const step = 32;
  const cols = Math.ceil(w / step); const rows = Math.ceil(h / step);
  const light = new Float32Array(cols * rows);
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const k = (y * w + x) * 4; const v = Math.max(px[k], px[k + 1], px[k + 2]);
      const i = Math.floor(y / step) * cols + Math.floor(x / step);
      if (v > light[i]) light[i] = v;
    }
  }
  const place = (v, n) => { const f = Math.min(Math.max(0, n - 1.001), Math.max(0, v / step - 0.5)); const a = Math.floor(f); return [a, Math.min(n - 1, a + 1), f - a]; };
  for (let y = 0; y < h; y += 1) {
    const [y0, y1, ty] = place(y, rows);
    for (let x = 0; x < w; x += 1) {
      const [x0, x1, tx] = place(x, cols);
      const l = (light[y0 * cols + x0] * (1 - tx) + light[y0 * cols + x1] * tx) * (1 - ty) + (light[y1 * cols + x0] * (1 - tx) + light[y1 * cols + x1] * tx) * ty;
      const k = 262 / Math.max(60, l); const i = (y * w + x) * 4;
      px[i] *= k; px[i + 1] *= k; px[i + 2] *= k;
    }
  }
}

export function newPart(app, { C, imagePage, needFont }) {
  const asFile = async (url, name) => { const blob = await (await fetch(url)).blob(); return new File([blob], name, { type: blob.type }); };

  async function fromClipboard() {
    const clip = await app.readClipboard();
    const name = `${t('pdf.fromClipboard.name')}.pdf`;
    if (clip.picture) { const page = await imagePage(await asFile(clip.picture, 'clipboard.png')); await app.openBytes(name, await app.core('pdf.fromImages', { pages: [page] })); return; }
    if (!clip.text?.trim()) { app.notify('warning', t('pdf.fromClipboard.empty')); return; }
    await needFont(null, clip.text);
    const [w, h] = A4; const margin = 56.7; const size = 11; const pitch = size * 1.45;
    const dot = document.createElement('canvas'); dot.width = 1; dot.height = 1;
    const doc = await app.core('pdf.open', { name, data: await app.core('pdf.fromImages', { pages: [{ data: dot.toDataURL('image/png').split(',')[1], kind: 'png', width: w, height: h }] }) });
    try {
      const g = document.createElement('canvas').getContext('2d');
      g.font = `${size}px sans-serif`;
      const lines = textLines(clip.text, (w - 2 * margin) * 0.95, size, (s) => g.measureText(s).width);
      const per = Math.floor((h - 2 * margin) / pitch);
      const ops = []; const sheets = [];
      for (let i = 0; i < lines.length; i += per) sheets.push(lines.slice(i, i + per));
      sheets.forEach((s, i) => {
        ops.push({ op: 'insertBlank', at: i + 1, width: w, height: h });
        if (s.some((x) => x.trim())) ops.push({ op: 'setText', page: i + 1, rect: [margin, margin, w - margin * 1.2], size, pitch, text: s.join('\n') });
      });
      await app.core('pdf.edit', { id: doc.id, ops: [...ops, { op: 'delete', pages: [0] }] });
      await app.openBytes(name, await app.core('pdf.bytes', { id: doc.id }));
    } finally { await app.core('pdf.close', { id: doc.id }).catch(() => {}); }
  }

  async function fromCamera() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 3840 }, height: { ideal: 2160 } } }); } catch { app.notify('warning', t('pdf.fromCamera.none')); return; }
    const shots = [];
    let answer;
    const shoot = (box) => {
      const v = box.querySelector('video');
      if (!v.videoWidth) return;
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0);
      if (box.querySelector('[data-camera="paper"]').checked) { const img = g.getImageData(0, 0, c.width, c.height); whiten(img.data, c.width, c.height); g.putImageData(img, 0, 0); }
      shots.push({ data: c.toDataURL('image/jpeg', 0.9).split(',')[1], w: c.width, h: c.height });
      box.querySelector('[data-camera="count"]').textContent = t('pdf.fromCamera.count', { n: shots.length });
    };
    try {
      answer = await openDialog({
        id: 'camera', title: t('pdf.fromCamera'), icon: 'pdfCamera', width: 720,
        body: `<div class="pdf-camera"><video autoplay muted playsinline></video></div><div class="pdf-sigpad-bar"><label class="pdf-camera-opt"><input type="checkbox" data-camera="paper" checked/><span>${escapeHtml(t('pdf.fromCamera.paper'))}</span></label><span data-camera="count">${escapeHtml(t('pdf.fromCamera.count', { n: 0 }))}</span></div>`,
        buttons: [{ id: 'shot', label: t('pdf.fromCamera.shot'), icon: 'pdfCamera' }, { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('pdf.fromCamera.make'), icon: 'check', primary: true }],
        onMount: (box) => { const v = box.querySelector('video'); v.srcObject = stream; v.play?.().catch(() => {}); },
        onButton: (id, box) => { if (id !== 'shot') return true; shoot(box); return false; },
      });
    } finally { stream.getTracks().forEach((x) => x.stop()); }
    if (answer !== 'ok' || !shots.length) return;
    const pages = shots.map((s) => { const k = Math.min(A4[1] / Math.max(s.w, s.h), A4[0] / Math.min(s.w, s.h)); return { data: s.data, kind: 'jpeg', width: s.w * k, height: s.h * k }; });
    await app.openBytes(`${t('pdf.fromCamera.name')}.pdf`, await app.core('pdf.fromImages', { pages }));
  }

  return {
    commands: {
      'pdf.fromClipboard': C('pdf.fromClipboard', 'pdfFromClipboard', fromClipboard, { enabled: () => true }),
      'pdf.fromCamera': C('pdf.fromCamera', 'pdfCamera', fromCamera, { enabled: () => true }),
    },
  };
}
