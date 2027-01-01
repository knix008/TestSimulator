// Aids for looking at and working on pages: the view turned (the file stays as it is), rulers, a grid and
// guides that points keep to, a magnifying glass, article threads followed box by box, page transitions;
// measurements written out as a table; pictures flipped, cut down and made lighter or of more contrast;
// films and sounds put on a page, and a spoken comment recorded.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { formDialog, openDialog } from './pdfdialog.js';

const MM = 72 / 25.4;
const STYLES = ['R', 'Split', 'Blinds', 'Box', 'Wipe', 'Dissolve', 'Glitter', 'Fly', 'Push', 'Cover', 'Uncover', 'Fade'];
const MEDIA = ['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'u3d', 'prc'];

export function aidsPart(app, { ed, C, has, docName, parsePages }) {
  const onImage = { enabled: () => has() && Boolean(ed().selectedImage) };

  // ───────────────────────── the view turned

  const turnView = (by) => { const e = ed(); e.setViewTurn((e.viewTurn || 0) + by); app.refresh(); };

  // ───────────────────────── rulers, grid and guides

  /** What a page's points keep to: guides of that page and the grid. */
  function snapTo(e) {
    return () => {
      if (!e.aids?.snap) return null;
      return { xs: e.aids.guides.filter((g) => g.dir === 'x').map((g) => g.at), ys: e.aids.guides.filter((g) => g.dir === 'y').map((g) => g.at), step: e.aids.grid ? e.aids.step : 0 };
    };
  }
  const aidsOf = (e) => {
    if (!e.aids) { e.aids = { rulers: false, grid: false, snap: false, step: 10 * MM, guides: [] }; e.snapTo = snapTo(e); }
    return e.aids;
  };

  /** Rulers along the top and left of each page, the grid and the guides over it. */
  function drawAids(e) {
    const a = e.aids;
    for (const node of e.pagesEl.querySelectorAll('.pdf-aids')) node.remove();
    if (!a || (!a.rulers && !a.grid && !a.guides.length)) return;
    const s = e.scale;
    for (const node of e.pagesEl.children) {
      const p = e.doc.pages[Number(node.dataset.page)];
      if (!p) continue;
      const w = p.width * s; const h = p.height * s;
      const layer = document.createElement('div');
      layer.className = 'pdf-aids';
      let svg = `<svg class="pdf-aids-svg" width="${w}" height="${h}">`;
      if (a.grid) {
        const step = a.step * s;
        for (let x = step; x < w; x += step) svg += `<line x1="${x}" y1="0" x2="${x}" y2="${h}"/>`;
        for (let y = step; y < h; y += step) svg += `<line x1="0" y1="${y}" x2="${w}" y2="${y}"/>`;
      }
      for (const g of a.guides) svg += g.dir === 'x' ? `<line class="guide" x1="${g.at * s}" y1="0" x2="${g.at * s}" y2="${h}"/>` : `<line class="guide" x1="0" y1="${g.at * s}" x2="${w}" y2="${g.at * s}"/>`;
      svg += '</svg>';
      let rulers = '';
      if (a.rulers) {
        const ticks = (len, horizontal) => {
          let out = '';
          for (let mm = 0; mm * MM * s <= len; mm += 1) {
            const at = mm * MM * s; const big = mm % 10 === 0; const mid = mm % 5 === 0;
            if (!big && !mid && s < 1) continue;
            const l = big ? 12 : mid ? 7 : 4;
            out += horizontal ? `<line x1="${at}" y1="${16 - l}" x2="${at}" y2="16"/>${big ? `<text x="${at + 2}" y="8">${mm / 10}</text>` : ''}` : `<line x1="${16 - l}" y1="${at}" x2="16" y2="${at}"/>${big ? `<text x="1" y="${at + 9}">${mm / 10}</text>` : ''}`;
          }
          return out;
        };
        rulers = `<svg class="pdf-ruler top" width="${w}" height="16" data-guide="y">${ticks(w, true)}</svg><svg class="pdf-ruler left" width="16" height="${h}" data-guide="x">${ticks(h, false)}</svg>`;
      }
      layer.innerHTML = svg + rulers;
      // A guide comes out of a ruler with a press (dragged to its place); a guide pressed with Alt goes.
      for (const r of layer.querySelectorAll('.pdf-ruler')) {
        r.addEventListener('pointerdown', (event) => {
          event.stopPropagation(); event.preventDefault();
          const dir = r.dataset.guide;
          const page = node.getBoundingClientRect();
          const guide = { dir, at: 0 };
          a.guides.push(guide);
          const move = (ev) => { guide.at = Math.max(0, dir === 'x' ? (ev.clientX - page.left) / s : (ev.clientY - page.top) / s); drawAids(e); };
          const up = (ev) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); move(ev); a.snap = true; app.refresh(); };
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        });
      }
      node.append(layer);
    }
  }

  const toggle = (key) => { const e = ed(); const a = aidsOf(e); a[key] = !a[key]; drawAids(e); app.refresh(); };
  async function gridSize() {
    const e = ed(); const a = aidsOf(e);
    const v = await formDialog({ title: t('pdf.grid'), icon: 'pdfGrid', fields: [{ id: 'step', label: t('pdf.grid.step'), icon: 'pdfGrid', type: 'number', value: Math.round((a.step / MM) * 10) / 10, min: 1, max: 100, unit: 'mm', autofocus: true }, { id: 'snap', label: t('pdf.snap'), icon: 'pdfSnap', type: 'checkbox', value: true }] });
    if (!v) return;
    Object.assign(a, { grid: true, step: Math.max(1, Number(v.step)) * MM, snap: v.snap });
    drawAids(e); app.refresh();
  }
  const clearGuides = () => { const e = ed(); aidsOf(e).guides = []; drawAids(e); app.refresh(); };

  // ───────────────────────── the magnifying glass

  async function loupe() {
    const e = ed();
    if (e.loupe) { e.loupe.stop(); e.loupe = null; app.refresh(); return; }
    const glass = document.createElement('canvas');
    glass.className = 'pdf-loupe';
    glass.width = 240; glass.height = 240;
    document.body.append(glass);
    const big = new Map(); // page → its picture drawn four times larger
    const K = 4;
    const move = async (event) => {
      const at = e.pageAt(event);
      if (!at) { glass.hidden = true; return; }
      glass.hidden = false;
      glass.style.left = `${event.clientX + 18}px`; glass.style.top = `${event.clientY + 18}px`;
      if (!big.has(at.page)) {
        big.set(at.page, null);
        const { png } = await app.core('pdf.render', { id: e.doc.id, page: at.page, scale: K, annots: true });
        const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode(); big.set(at.page, img);
      }
      const img = big.get(at.page);
      const g = glass.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 240, 240);
      if (img) g.drawImage(img, at.x * K - 120, at.y * K - 120, 240, 240, 0, 0, 240, 240);
    };
    e.scroll.addEventListener('pointermove', move);
    e.loupe = { stop: () => { e.scroll.removeEventListener('pointermove', move); glass.remove(); } };
    app.notify('info', t('pdf.loupe.hint'));
    app.refresh();
  }

  // ───────────────────────── article threads

  async function articles() {
    const e = ed();
    const list = await app.core('pdf.articles', { id: e.doc.id });
    if (!list.length) { app.notify('info', t('pdf.articles.none')); return; }
    let thread = 0; let bead = 0;
    const show = () => {
      const b = list[thread].beads[bead];
      e.go(b.page);
      for (const x of e.pagesEl.querySelectorAll('.pdf-bead')) x.remove();
      const node = e.pagesEl.children[b.page];
      const mark = document.createElement('div');
      mark.className = 'pdf-bead';
      Object.assign(mark.style, { left: `${b.rect[0] * e.scale}px`, top: `${b.rect[1] * e.scale}px`, width: `${b.rect[2] * e.scale}px`, height: `${b.rect[3] * e.scale}px` });
      node?.append(mark);
      mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    await openDialog({
      id: 'articles', title: t('pdf.articles'), icon: 'pdfArticles', width: 420, modeless: true,
      body: `<div class="pdf-articles">${list.map((a, i) => `<button type="button" class="nav-item ${i === 0 ? 'active' : ''}" data-thread="${i}">${icon('pdfArticles')}<span>${escapeHtml(a.title || t('pdf.articles.untitled', { n: i + 1 }))}</span><span class="nav-meta">${a.beads.length}</span></button>`).join('')}</div>
        <div class="pdf-article-nav"><button type="button" class="button" data-bead="-1">${icon('chevronUp')}<span>${escapeHtml(t('pdf.articles.prev'))}</span></button><span class="pdf-article-at"></span><button type="button" class="button" data-bead="1">${icon('chevronDown')}<span>${escapeHtml(t('pdf.articles.next'))}</span></button></div>`,
      buttons: [{ id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
      onMount: (box) => {
        const at = () => { box.querySelector('.pdf-article-at').textContent = `${bead + 1} / ${list[thread].beads.length}`; };
        box.addEventListener('click', (event) => {
          const th = event.target.closest('[data-thread]');
          if (th) { thread = Number(th.dataset.thread); bead = 0; for (const x of box.querySelectorAll('[data-thread]')) x.classList.toggle('active', x === th); }
          const step = event.target.closest('[data-bead]');
          if (step) bead = Math.max(0, Math.min(list[thread].beads.length - 1, bead + Number(step.dataset.bead)));
          if (th || step) { show(); at(); }
        });
        show(); at();
      },
    });
    for (const x of e.pagesEl.querySelectorAll('.pdf-bead')) x.remove();
  }

  /** A box drawn with the article tool: the next box of the thread being made (Enter or a new start ends it). */
  async function articleBox(e, page, rect) {
    e.article ??= [];
    e.article.push({ page, rect });
    const v = await formDialog({ title: t('pdf.tool.articleBox'), icon: 'pdfArticleBox', note: t('pdf.articleBox.note', { n: e.article.length }), ok: t('pdf.articleBox.finish'), fields: [{ id: 'title', label: t('doc.title'), icon: 'textTool', value: e.articleTitle ?? '' }, { id: 'more', label: t('pdf.articleBox.more'), icon: 'plus', type: 'checkbox', value: true }] });
    if (!v) { e.article = null; return; }
    e.articleTitle = v.title;
    if (v.more) return;
    const beads = e.article; e.article = null;
    await e.edit('addArticle', [{ op: 'addArticle', title: v.title, beads }]);
    app.notify('success', t('pdf.articleBox.done', { n: beads.length }));
  }

  // ───────────────────────── page transitions

  async function transition() {
    const e = ed();
    const now = (await app.core('pdf.transitions', { id: e.doc.id })).find((x) => x.page === e.page) ?? {};
    const v = await formDialog({ title: t('pdf.transition'), icon: 'pdfTransition', note: t('pdf.transition.note'), fields: [
      { id: 'style', label: t('pdf.transition.style'), icon: 'pdfTransition', type: 'select', value: now.style ?? 'Fade', options: [['None', t('pdf.transition.none')], ...STYLES.map((s) => [s, t(`pdf.transition.${s}`)])] },
      { id: 'duration', label: t('pdf.transition.duration'), icon: 'clock', type: 'number', value: now.duration ?? 1, min: 0, max: 10, step: 0.1, unit: t('pdf.seconds') },
      { id: 'advance', label: t('pdf.transition.advance'), icon: 'pageNext', type: 'number', value: now.advance ?? 0, min: 0, max: 600, unit: t('pdf.seconds') },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v) return;
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : undefined;
    await e.edit('setTransition', [{ op: 'setTransition', style: v.style, duration: Number(v.duration), advance: Number(v.advance), pages }]);
  }

  // ───────────────────────── measurements as a table

  async function exportMeasures() {
    const e = ed();
    await e.loadAllAnnots();
    const list = e.allAnnots().filter((a) => a.measure || /\d\s*(mm|cm|m|km|in|ft|pt)²?$/.test(a.contents ?? ''));
    if (!list.length) { app.notify('info', t('pdf.measures.none')); return; }
    const kind = (a) => (a.type === 'line' ? 'distance' : a.type === 'polygon' ? 'area' : 'perimeter');
    const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const rows = [[t('pdf.page'), t('pdf.measures.kind'), t('pdf.measures.value'), t('pdf.measures.unit'), t('doc.author'), t('pdf.comment')].map(q).join(',')];
    for (const a of list) {
      const m = /([\d.,]+)\s*(\S+)$/.exec(a.contents ?? '') ?? [];
      rows.push([a.page + 1, t(`pdf.measures.${kind(a)}`), (m[1] ?? '').replace(/,/g, ''), m[2] ?? '', a.author ?? '', a.contents ?? ''].map(q).join(','));
    }
    const csv = `\ufeff${rows.join('\r\n')}\r\n`;
    const data = btoa(String.fromCharCode(...new TextEncoder().encode(csv)));
    await app.saveBytesAs(`${docName()}-${t('pdf.measures.file')}.csv`, data, [{ name: 'CSV', extensions: ['csv'] }]);
  }

  // ───────────────────────── pictures

  async function pictureCanvas(e) {
    const im = e.selectedImage;
    const f = await app.core('pdf.picture', { id: e.doc.id, page: im.page, name: im.name });
    const img = new Image();
    img.src = `data:image/${f.kind === 'jpeg' ? 'jpeg' : f.kind};base64,${f.data}`;
    try { await img.decode(); } catch { throw new Error(t('pdf.picture.cannot')); }
    const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    return { c, img };
  }
  const pngOf = (c) => c.toDataURL('image/png').split(',')[1];
  async function putPicture(e, label, c, rect = null) {
    const im = e.selectedImage;
    const ops = [{ op: 'replaceImage', page: im.page, name: im.name, data: pngOf(c), kind: 'png' }];
    if (rect) ops.push({ op: 'moveImage', page: im.page, name: im.name, from: im.rect, rect: rect.map((v) => Math.round(v * 100) / 100) });
    if (!(await e.edit(label, ops))) return;
    // The picture stays picked, so the next picture command can follow.
    const r = rect ?? im.rect;
    const mid = [r[0] + r[2] / 2, r[1] + r[3] / 2];
    const off = (q) => Math.abs(q.rect[0] + q.rect[2] / 2 - mid[0]) + Math.abs(q.rect[1] + q.rect[3] / 2 - mid[1]);
    const now = (await e.imagesOf(im.page)).filter((q) => q.name === im.name).sort((a, b) => off(a) - off(b))[0];
    e.selectedImage = now ? { page: im.page, ...now } : null;
    e.drawAnnots(im.page);
    app.refresh();
  }
  async function flip(horizontal) {
    const e = ed();
    try {
      const { c, img } = await pictureCanvas(e);
      const g = c.getContext('2d');
      g.translate(horizontal ? c.width : 0, horizontal ? 0 : c.height); g.scale(horizontal ? -1 : 1, horizontal ? 1 : -1);
      g.drawImage(img, 0, 0);
      await putPicture(e, 'flipImage', c);
    } catch (error) { app.notify('error', String(error?.message ?? error)); }
  }
  /** A box drawn over the picked picture with the crop tool: the picture keeps only that part. */
  async function cropPicture(e, page, rect) {
    const im = e.selectedImage;
    if (!im || im.page !== page) { app.notify('info', t('pdf.cropPicture.pick')); return; }
    const [x, y, w, h] = im.rect;
    const r = [Math.max(x, rect[0]), Math.max(y, rect[1]), Math.min(x + w, rect[0] + rect[2]), Math.min(y + h, rect[1] + rect[3])];
    if (r[2] - r[0] < 2 || r[3] - r[1] < 2) { app.notify('info', t('pdf.cropPicture.outside')); return; }
    try {
      const { c, img } = await pictureCanvas(e);
      const sx = ((r[0] - x) / w) * img.naturalWidth; const sy = ((r[1] - y) / h) * img.naturalHeight;
      const sw = ((r[2] - r[0]) / w) * img.naturalWidth; const sh = ((r[3] - r[1]) / h) * img.naturalHeight;
      Object.assign(c, { width: Math.max(1, Math.round(sw)), height: Math.max(1, Math.round(sh)) });
      c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
      await putPicture(e, 'cropPicture', c, [r[0], r[1], r[2] - r[0], r[3] - r[1]]);
      app.run('pdf.tool.editImage');
    } catch (error) { app.notify('error', String(error?.message ?? error)); }
  }
  async function adjust() {
    const e = ed();
    let pic;
    try { pic = await pictureCanvas(e); } catch (error) { app.notify('error', String(error?.message ?? error)); return; }
    const { c, img } = pic;
    const look = { brightness: 100, contrast: 100, saturate: 100 };
    const paint = (target, w, h) => { const g = target.getContext('2d'); g.filter = `brightness(${look.brightness}%) contrast(${look.contrast}%) saturate(${look.saturate}%)`; g.clearRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); };
    const slider = (k, glyph) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(t(`pdf.adjust.${k}`))}</span></span><span class="row-control"><input type="range" min="0" max="200" value="100" data-adjust="${k}"/><span class="nav-meta" data-adjust-at="${k}">100%</span></span></div>`;
    const answer = await openDialog({
      id: 'adjustPicture', title: t('pdf.adjustImage'), icon: 'pdfAdjustPicture', width: 520,
      body: `<div class="pdf-adjust"><canvas></canvas></div><div class="form-rows" style="--label-col:140px">${slider('brightness', 'pdfAdjustPicture')}${slider('contrast', 'contrast')}${slider('saturate', 'palette')}</div>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
      onMount: (box) => {
        const view = box.querySelector('canvas');
        const k = Math.min(1, 440 / img.naturalWidth, 260 / img.naturalHeight);
        Object.assign(view, { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
        paint(view, view.width, view.height);
        box.addEventListener('input', (event) => {
          const el = event.target.closest('[data-adjust]');
          if (!el) return;
          look[el.dataset.adjust] = Number(el.value);
          box.querySelector(`[data-adjust-at="${el.dataset.adjust}"]`).textContent = `${el.value}%`;
          paint(view, view.width, view.height);
        });
      },
    });
    if (answer !== 'ok') return;
    paint(c, c.width, c.height);
    await putPicture(e, 'adjustImage', c);
  }

  // ───────────────────────── films, sounds, recorded comments

  async function insertMedia() {
    const file = await app.chooseFile(MEDIA);
    if (!file) return;
    const e = ed();
    e.pendingMedia = file;
    app.run('pdf.tool.mediaBox');
    app.notify('info', t('pdf.media.placeHint', { name: file.name }));
  }
  async function mediaBox(e, page, rect) {
    let file = e.pendingMedia;
    if (!file) { file = await app.chooseFile(MEDIA); if (!file) return; }
    e.pendingMedia = null;
    app.run('pdf.tool.select');
    try { await e.edit('addMedia', [{ op: 'addMedia', page, rect: rect.map((v) => Math.round(v * 100) / 100), name: file.name, data: file.data }]); } catch (error) { app.notify('error', String(error?.message ?? error)); }
  }

  /** Samples (Float32, one channel) as a 16-bit WAV file, base64. */
  function wavB64(samples, rate) {
    const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const put = (at, s) => { for (let i = 0; i < s.length; i += 1) out.setUint8(at + i, s.charCodeAt(i)); };
    put(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); put(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); put(36, 'data'); out.setUint32(40, samples.length * 2, true);
    samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
    const bytes = new Uint8Array(out.buffer);
    let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(s);
  }

  async function recordSound(e, at) {
    let stream;
    try { stream = await (app.microphone?.() ?? navigator.mediaDevices.getUserMedia({ audio: true })); } catch (error) { app.notify('error', t('pdf.sound.noMic', { error: String(error?.message ?? error) })); return; }
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    proc.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    source.connect(proc); proc.connect(ctx.destination);
    const started = Date.now();
    let timer = 0;
    const answer = await openDialog({
      id: 'recordSound', title: t('pdf.tool.sound'), icon: 'pdfSoundRecord', width: 380,
      body: `<div class="pdf-rec">${icon('pdfSoundRecord')}<span class="pdf-rec-time">0:00</span></div><p class="muted form-note">${escapeHtml(t('pdf.sound.note'))}</p>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('pdf.sound.stop'), icon: 'check', primary: true }],
      onMount: (box) => { timer = setInterval(() => { const s = Math.floor((Date.now() - started) / 1000); box.querySelector('.pdf-rec-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 250); },
    });
    clearInterval(timer);
    proc.disconnect(); source.disconnect();
    for (const tr of stream.getTracks()) tr.stop();
    const rate = ctx.sampleRate;
    await ctx.close();
    if (answer !== 'ok' || !chunks.length) return;
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let k = 0; for (const c of chunks) { all.set(c, k); k += c.length; }
    await e.edit('addSound', [{ op: 'addSound', page: at.page, rect: [at.x - 10, at.y - 10, 20, 20], data: wavB64(all, rate), contents: t('pdf.sound.comment'), color: '#1e88e5', author: app.author?.() ?? '' }]);
    e.setTool('select');
    app.refresh();
  }

  return {
    commands: {
      'pdf.turnViewRight': C('pdf.turnViewRight', 'pdfTurnViewRight', () => turnView(90), { checked: () => has() && Boolean(ed().viewTurn) }),
      'pdf.turnViewLeft': C('pdf.turnViewLeft', 'pdfTurnViewLeft', () => turnView(-90)),
      'pdf.rulers': C('pdf.rulers', 'pdfRulers', () => toggle('rulers'), { checked: () => has() && Boolean(ed().aids?.rulers) }),
      'pdf.grid': C('pdf.grid', 'pdfGrid', () => toggle('grid'), { checked: () => has() && Boolean(ed().aids?.grid) }),
      'pdf.gridSize': C('pdf.gridSize', 'pdfGridSize', gridSize),
      'pdf.snap': C('pdf.snap', 'pdfSnap', () => toggle('snap'), { checked: () => has() && Boolean(ed().aids?.snap) }),
      'pdf.clearGuides': C('pdf.clearGuides', 'pdfGuidesClear', clearGuides, { enabled: () => has() && Boolean(ed().aids?.guides.length) }),
      'pdf.loupe': C('pdf.loupe', 'pdfLoupe', loupe, { checked: () => has() && Boolean(ed().loupe) }),
      'pdf.articles': C('pdf.articles', 'pdfArticles', articles),
      'pdf.transition': C('pdf.transition', 'pdfTransition', transition),
      'pdf.exportMeasures': C('pdf.exportMeasures', 'pdfMeasureCsv', exportMeasures),
      'pdf.flipImageH': C('pdf.flipImageH', 'pdfFlipH', () => flip(true), onImage),
      'pdf.flipImageV': C('pdf.flipImageV', 'pdfFlipV', () => flip(false), onImage),
      'pdf.adjustImage': C('pdf.adjustImage', 'pdfAdjustPicture', adjust, onImage),
      'pdf.insertMedia': C('pdf.insertMedia', 'pdfInsertMedia', insertMedia),
    },
    hooks: { drawAids: (e) => drawAids(e), articleBox, cropPicture, mediaBox, recordSound },
  };
}
