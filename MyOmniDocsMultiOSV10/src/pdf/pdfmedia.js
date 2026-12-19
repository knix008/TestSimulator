// Sounds, films and 3D models on the pages. Nothing plays by itself and nothing is fetched: a press on the
// button over the place plays what the browser can play, anything else can be saved as a file.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from './pdfdialog.js';

const GLYPHS = { sound: 'pdfMediaSound', film: 'pdfMediaPlay', model: 'pdfMediaModel' };
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n ?? 0) / 1024))} KB`);

/** What stands on the pages, read once for each state of the document. */
function listOf(e) {
  const count = e.editCount ?? 0;
  if (e.media?.count !== count) e.media = { count, list: e.ctx.core('pdf.media', { id: e.doc.id }).catch(() => []) };
  return e.media.list;
}

/** The buttons of page `i`. Called whenever the page is drawn; a player that is open stays as it is. */
export async function drawMedia(e, i) {
  const all = await listOf(e);
  const node = e.pagesEl?.children[i];
  if (!node) return;
  const here = all.filter((m) => m.page === i);
  let layer = node.querySelector('.pdf-media');
  if (!here.length) { layer?.remove(); return; }
  const key = JSON.stringify(here.map((m) => [m.annot, m.name, m.rect]));
  if (layer?.dataset.key !== key) {
    layer?.remove();
    layer = document.createElement('div');
    layer.className = 'pdf-media';
    layer.dataset.key = key;
    for (const m of here) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pdf-media-play';
      b.title = t(m.kind === 'model' ? 'pdf.media.saveModel' : 'pdf.media.play', { name: m.name });
      b.setAttribute('aria-label', b.title);
      b.innerHTML = icon(GLYPHS[m.kind]);
      b.addEventListener('click', () => playMedia(e, m, layer));
      b.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        showMenu(choices(e, m, layer), { left: event.clientX, top: event.clientY });
      });
      b.pdfMedia = m;
      layer.append(b);
    }
    layer.addEventListener('pointerdown', (event) => event.stopPropagation());
    node.append(layer);
  }
  for (const el of layer.children) {
    const [x, y, w, h] = el.pdfMedia.rect.map((v) => v * e.scale);
    const box = el.matches('.pdf-media-play') ? [x + w / 2 - 18, y + h / 2 - 18, 36, 36] : el.matches('video') ? [x, y, Math.max(w, 200), Math.max(h, 120)] : [x, y, Math.max(w, 260), 40];
    ['left', 'top', 'width', 'height'].forEach((k, n) => { el.style[k] = `${box[n]}px`; });
  }
}

function choices(e, m, layer) {
  return [
    ...(m.kind === 'model' ? [] : [{ label: t('pdf.media.play', { name: m.name }), icon: GLYPHS[m.kind], disabled: Boolean(m.outside), run: () => playMedia(e, m, layer) }]),
    { label: t('pdf.media.save', { name: m.name }), icon: 'pdfSaveMedia', disabled: Boolean(m.outside), run: () => saveMedia(e, m) },
  ];
}

async function dataOf(e, m) {
  if (m.outside) { e.ctx.hintText(t('pdf.media.outside', { name: m.name })); return null; }
  return e.ctx.core('pdf.mediaFile', { id: e.doc.id, index: m.index });
}

export async function saveMedia(e, m) {
  const f = await dataOf(e, m);
  if (!f) return;
  const ext = f.name.split('.').pop();
  await e.ctx.saveFile(f.name, f.data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
}

async function playMedia(e, m, layer) {
  const asked = (key) => confirmDialog({ title: m.name, message: t(key), detail: size(m.size), icon: GLYPHS[m.kind], yes: t('pdf.media.saveFile') });
  if (m.kind === 'model') {
    if (m.outside ? await dataOf(e, m) : await asked('pdf.media.modelAsk') === 'yes') await saveMedia(e, m);
    return;
  }
  const f = await dataOf(e, m);
  if (!f) return;
  const page = m.page;
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], { type: f.mime }));
  const el = document.createElement(m.kind === 'film' ? 'video' : 'audio');
  el.className = 'pdf-media-player';
  el.controls = true;
  el.pdfMedia = m;
  el.setAttribute('aria-label', m.name);
  const button = [...layer.children].find((b) => b.pdfMedia === m);
  const away = () => { URL.revokeObjectURL(url); el.replaceWith(button); drawMedia(e, page); };
  el.addEventListener('ended', away, { once: true });
  el.addEventListener('error', async () => {
    away();
    if (await asked('pdf.media.cannot') === 'yes') await saveMedia(e, m);
  }, { once: true });
  el.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); away(); } });
  el.src = url;
  button.replaceWith(el);
  await drawMedia(e, page);
  el.play().catch(() => { /* its own buttons start it; a wrong format comes as an error */ });
}

export function mediaPart(app, { ed, C }) {
  async function saveOne() {
    const e = ed();
    const list = await listOf(e);
    if (!list.length) { app.notify('info', t('pdf.saveMedia.none')); return; }
    showMenu(list.slice(0, 40).map((m) => ({ label: `${m.page + 1}: ${m.name}${m.outside ? ` (${t('pdf.media.notInside')})` : ` (${size(m.size)})`}`, icon: GLYPHS[m.kind], disabled: Boolean(m.outside), run: () => { e.go(m.page); return saveMedia(e, m); } })), app.anchor('pdf.saveMedia'));
  }
  return {
    commands: { 'pdf.saveMedia': C('pdf.saveMedia', 'pdfSaveMedia', saveOne) },
    hooks: { saveFile: (name, data, filters) => app.saveBytesAs(name, data, filters), hintText: (text) => app.notify('info', text) },
  };
}
