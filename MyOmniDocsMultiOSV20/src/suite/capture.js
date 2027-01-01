// Pictures from outside: a part of the screen, the camera, a scanner. They go into the document that
// is open (or become a PDF when none is): nothing is kept or sent anywhere else.
import { H, desktop, invoke, typeOf, core } from '../extras/host.js';
import { openDialog, alertDialog } from '../ui/dialog.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { insertPicture } from '../sheet/sheetui.js';

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/** A picture (data: URL) put into the open document at the caret, the cell or the slide; without one, or in a PDF, it becomes a PDF. */
export async function place(url, name) {
  const blob = await (await fetch(url)).blob();
  const file = new File([blob], `${name}.${blob.type === 'image/jpeg' ? 'jpg' : 'png'}`, { type: blob.type });
  const type = H.state.showStart ? null : typeOf(H.activeDoc());
  if (type === 'word') return H.insertPictureFile({ file, path: file.name });
  if (type === 'slide') return H.activeEditorOf('slide').insertImage(url);
  if (type === 'markdown') return H.activeEditorOf('markdown').insertPicture(url, name);
  if (type === 'latex') return H.activeEditorOf('latex').insertPicture(url, file.name);
  if (type === 'diagram') return H.activeEditorOf('diagram').insertPicture(url);
  if (type === 'sheet') return insertPicture(H.activeEditorOf('sheet'), file);
  const { imagePage } = await import('../pdf/pdfui.js');
  const doc = await H.openOfficeBytes(`${name}.pdf`, await core('pdf.fromImages', { pages: [await imagePage(file)] }));
  if (doc?.editor) doc.editor.dirty = true;
  return doc;
}

async function frameOf(stream) {
  const video = document.createElement('video');
  video.srcObject = stream;
  video.muted = true;
  await video.play();
  // The first frame can still show the choosing window.
  await new Promise((resolve) => setTimeout(resolve, 350));
  return draw(video, video.videoWidth, video.videoHeight);
}
function draw(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(source, 0, 0, width, height);
  return canvas;
}
const stop = (stream) => { for (const track of stream?.getTracks?.() ?? []) track.stop(); };

/** The part of a picture the user frames with the pointer (or the arrow keys); the whole when nothing is framed. → canvas | null */
export async function crop(canvas, title, glyph) {
  let part = null; // in picture points
  const answer = await openDialog({
    id: 'capture', title, icon: glyph, width: 860, className: 'capture-dialog',
    body: `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('capture.cropNote'))}</span></p><div class="capture-stage" tabindex="0" aria-label="${escapeHtml(t('capture.cropNote'))}"><div class="capture-picture"><div class="capture-frame" hidden></div></div></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.insert'), icon: 'check', primary: true }],
    onMount(box) {
      const picture = box.querySelector('.capture-picture');
      const frame = box.querySelector('.capture-frame');
      picture.prepend(canvas);
      const shown = () => canvas.getBoundingClientRect();
      const paint = () => {
        const r = shown();
        const k = r.width / canvas.width;
        frame.hidden = !part;
        if (part) Object.assign(frame.style, { left: `${part.x * k}px`, top: `${part.y * k}px`, width: `${part.w * k}px`, height: `${part.h * k}px` });
      };
      picture.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        const r = shown();
        const k = canvas.width / r.width;
        const at = (e) => [Math.min(canvas.width, Math.max(0, (e.clientX - r.left) * k)), Math.min(canvas.height, Math.max(0, (e.clientY - r.top) * k))];
        const from = at(event);
        const move = (e) => { const to = at(e); part = { x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w: Math.abs(to[0] - from[0]), h: Math.abs(to[1] - from[1]) }; paint(); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (part && (part.w < 4 || part.h < 4)) { part = null; paint(); } };
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
      });
      box.querySelector('.capture-stage').addEventListener('keydown', (event) => {
        const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
        if (!step) return;
        event.preventDefault();
        part ??= { x: canvas.width / 4, y: canvas.height / 4, w: canvas.width / 2, h: canvas.height / 2 };
        if (event.shiftKey) { part.w = Math.min(canvas.width - part.x, Math.max(10, part.w + step[0])); part.h = Math.min(canvas.height - part.y, Math.max(10, part.h + step[1])); } else { part.x = Math.min(canvas.width - part.w, Math.max(0, part.x + step[0])); part.y = Math.min(canvas.height - part.h, Math.max(0, part.y + step[1])); }
        paint();
      });
    },
  });
  if (answer !== 'ok') return null;
  if (!part) return canvas;
  const out = document.createElement('canvas');
  out.width = Math.round(part.w);
  out.height = Math.round(part.h);
  out.getContext('2d').drawImage(canvas, part.x, part.y, part.w, part.h, 0, 0, out.width, out.height);
  return out;
}

const refused = (error) => ['NotAllowedError', 'AbortError'].includes(error?.name);

/** Insert → Screen picture: the system asks which screen or window; then a part of it is framed. */
export async function screenshot() {
  if (!navigator.mediaDevices?.getDisplayMedia) { await alertDialog({ title: t('cmd.app.screenshot'), message: t('capture.noScreen'), icon: 'screenshot' }); return null; }
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); } catch (error) { if (refused(error)) return null; throw error; }
  let canvas;
  try { canvas = await frameOf(stream); } finally { stop(stream); }
  const part = await crop(canvas, t('cmd.app.screenshot'), 'screenshot');
  return part ? place(part.toDataURL('image/png'), `screen-${stamp()}`) : null;
}

/** Insert → Camera: the picture the camera shows when the button is pressed. */
export async function camera() {
  if (!navigator.mediaDevices?.getUserMedia) { await alertDialog({ title: t('cmd.app.camera'), message: t('capture.noCamera'), icon: 'cameraInsert' }); return null; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, facingMode: { ideal: 'environment' } }, audio: false }); } catch (error) {
    await alertDialog({ title: t('cmd.app.camera'), message: t(refused(error) ? 'capture.cameraRefused' : 'capture.noCamera'), icon: 'cameraInsert' });
    return null;
  }
  let taken = null;
  try {
    const answer = await openDialog({
      id: 'camera', title: t('cmd.app.camera'), icon: 'cameraInsert', width: 680, className: 'capture-dialog',
      body: `<div class="capture-stage"><video autoplay playsinline muted aria-label="${escapeHtml(t('cmd.app.camera'))}"></video></div>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('capture.take'), icon: 'cameraInsert', primary: true }],
      onMount(box) { box.querySelector('video').srcObject = stream; },
      onButton(id, box) { const video = box.querySelector('video'); if (id === 'ok') { if (!video.videoWidth) return false; taken = draw(video, video.videoWidth, video.videoHeight); } return true; },
    });
    if (answer !== 'ok') return null;
  } finally { stop(stream); }
  return place(taken.toDataURL('image/jpeg', 0.92), `camera-${stamp()}`);
}

/** Insert → Scanner: the system's scanning window (Windows), the scanner program (Linux); elsewhere a scanned file. */
export async function scan(values = null) {
  let data = values?.data ?? null;
  if (!data && desktop) {
    try { data = await H.busy(t('capture.scanning'), () => invoke('scan_page')); } catch (error) {
      await alertDialog({ title: t('cmd.app.scan'), message: t('capture.noScanner'), detail: String(error?.message ?? error).slice(0, 300), icon: 'scanner' });
      return null;
    }
    if (!data) return null;
  }
  if (data) return place(`data:image/png;base64,${data}`, `scan-${stamp()}`);
  // A page in the browser cannot reach a scanner: the file the scanner's own program made.
  const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }], { multiple: false });
  if (!file) return null;
  return place(await native.readPictureUrl(file), native.baseName(file.path).replace(/\.[^.]+$/, ''));
}
