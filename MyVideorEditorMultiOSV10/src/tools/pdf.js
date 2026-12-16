// The PDF tool: opens, joins and makes PDF files, changes their texts and pictures, marks, signs and
// fills them in, and saves them smaller or with a password. What is kept is a list of pages with what
// lies on them (pdf/compose.js puts the file together); the files that were opened are never changed.
import { compose, inkPath, parseRange, roundRect, seenSize } from '../pdf/compose.js';
import { blobOfCanvas, drawPage, paragraphsToPdf, pdfToDocx, pdfToText, pictureBytes, pictureOf, picturesToPdf, readDocx, squeeze } from '../pdf/convert.js';
import { fontBytes, fontkit, FONTS, isLocked, lock, mend, openForReading, reader, showFonts, unlock, writer } from '../pdf/lib.js';
import { pictureBox, readPage, textLines } from '../pdf/runs.js';
import { INPUTS } from '../convert/formats.js';
import { zipStore } from '../domain/zip.js';
import * as native from '../platform/native.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { pointerDrag } from '../ui/dom.js';
import { blobOf, btn, e, emptyState, loadImage, number, pickSources, row, saveResult, section, seg, select, stem, Tool } from './kit.js';
import { MODES, sideHtml, stampColour } from './pdf-side.js';
import { apply, back, boxOf, clamp, itemBox, itemSvg, layStamp, layText, marksSvg, measure, moved, resized, round, seenMatrix, turnedIn, upright } from './pdf-view.js';

const OFFICE = ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'csv', 'pptx', 'ppt', 'odp', 'html', 'htm'];
const READS = ['pdf', ...INPUTS.image, 'txt', 'md', ...OFFICE];
const DRAWN = new Set(['shape', 'mark', 'link', 'redact', 'crop']);
const DEFAULTS = { size: 14, font: 'sans', color: '#1f2937', align: 'left', shape: 'rect', line: 2, fill: false, fillColor: '#fde68a', shapeColor: '#dc2626', inkColor: '#1d4ed8', inkLine: 2, markStyle: 'highlight', markColor: '#ffe45c', noteColor: '#ffcc33', stamp: 'approved', stampText: '', stampColor: '', blocks: false, dpi: 150, imageFormat: 'jpg', squeeze: 'none', paper: 'a4', signs: [] };
const GAP = 14;
let next = 1;
const uid = (letter) => `${letter}${(next += 1)}`;
const rawOf = async (source) => new Uint8Array(await (await blobOf(source)).arrayBuffer());

export default class PdfTool extends Tool {
  id = 'pdf';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.pdf ?? {}) };
    Object.assign(this, { sources: new Map(), images: new Map(), holders: new Map(), lineCache: new Map(), cleanCache: new Map(), marked: new Set(), s: null, past: [], future: [], mode: 'select', at: 0, picked: null, zoom: 'width', signAt: 0, padStrokes: [], find: { text: '', hits: [], at: -1 }, split: { how: 'each', every: 2, range: '' }, keys: { user: '', owner: '', print: true, copy: true, modify: true } });
    const view = document.createElement('div');
    view.className = 'pdf-pages';
    view.tabIndex = 0;
    this.view = view;
    view.addEventListener('pointerdown', (event) => this.press(event));
    view.addEventListener('dblclick', (event) => { const it = this.itemAt(event); if (it && (it.type === 'text' || it.type === 'note')) this.retype(it); });
    view.addEventListener('scroll', () => this.scrolled(), { passive: true });
    view.addEventListener('wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); this.setZoom(this.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    view.addEventListener('change', (event) => { const el = event.target.closest('[data-field]'); if (el) { event.stopPropagation(); this.fieldChanged(el); } });
    this.watcher = new IntersectionObserver((list) => { for (const x of list) { const h = this.holders.get(x.target.dataset.page); if (h) { h.near = x.isIntersecting; if (h.near) this.draw(h); else this.empty(h); } } }, { root: view, rootMargin: '900px 0px' });
    const size = new ResizeObserver(() => { if (this.s && typeof this.zoom === 'string' && view.isConnected) this.place(); });
    size.observe(view);
    this.stops.push(() => size.disconnect(), () => this.watcher.disconnect(), () => this.thumbWatcher?.disconnect());
  }

  get busy() { return Boolean(this.working); }
  get canUndo() { return this.past.length > 0 && !this.working; }
  get canRedo() { return this.future.length > 0 && !this.working; }
  get page() { return this.s?.pages[this.at]; }
  /** The pages meant: those marked in the list, else the one shown. */
  get chosen() { const list = this.s.pages.filter((p) => this.marked.has(p.id)); return list.length ? list : [this.page]; }
  status() { if (!this.s) return []; const [w, h] = seenSize(this.page); return [['pdfFile', t('pdf.status', { n: this.at + 1, count: this.s.pages.length })], ['sameSize', `${Math.round(w * 0.3528)} × ${Math.round(h * 0.3528)} mm`]]; }
  keep() { this.app.updateSettings({ tools: { ...this.app.settings().tools, pdf: { ...this.o } } }, { quiet: true }); }

  // ───────────────────────── opening

  async open(params) { if (params.sources?.length) return this.take(params.sources, !this.s); return undefined; }
  drop(sources) { return this.take(sources, !this.s); }
  async on_open() { const list = await pickSources(this.app, [], { extensions: READS }); if (list.length && await this.mayLeave()) await this.take(list, true); }
  async on_add() { const list = await pickSources(this.app, [], { extensions: READS }); if (list.length) await this.take(list, !this.s); }
  async on_close() { if (!await this.mayLeave()) return; this.forget(); this.s = null; this.render(); }
  async mayLeave() {
    if (!this.s || !this.past.length || this.saved === this.s) return true;
    return (await this.app.ask({ icon: 'warning', title: t('pdf.leaveTitle'), message: t('pdf.leaveMessage'), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'leave', label: t('pdf.leave'), danger: true }] })) === 'leave';
  }
  forget() {
    for (const h of this.holders.values()) { this.watcher.unobserve(h.el); h.el.remove(); }
    for (const { doc } of this.sources.values()) doc.loadingTask.destroy();
    for (const { url } of this.images.values()) URL.revokeObjectURL(url);
    for (const { doc } of this.cleanCache.values()) doc.then((d) => d.loadingTask.destroy(), () => {});
    for (const map of [this.holders, this.sources, this.images, this.lineCache, this.cleanCache, this.marked]) map.clear();
    this.thumbWatcher?.disconnect();
    Object.assign(this, { past: [], future: [], at: 0, picked: null, mode: 'select', left: 'pages', thumbWatcher: null, shownThumb: -1, find: { text: '', hits: [], at: -1 }, done: null, saved: null });
  }

  /** Work that takes a moment: what is being done shows below. */
  async during(label, work) {
    if (this.working) return undefined;
    this.working = { label, part: null };
    this.render();
    try { return await work((part, said) => { this.working = { label: said ?? label, part }; this.showWork(); }); } finally { this.working = null; this.render(); }
  }
  showWork() {
    const el = this.$('.pdf-now');
    if (!el) return;
    const { label, part } = this.working;
    el.querySelector('span').textContent = label;
    const bar = el.querySelector('.tk-bar');
    bar.classList.toggle('endless', part === null);
    bar.firstElementChild.style.width = part === null ? '' : `${Math.round(part * 100)}%`;
  }

  /** Opens files: a new document, or their pages behind those there are. Pictures and documents become pages. */
  take(list, fresh) {
    return this.during(t('pdf.opening'), async (step) => {
      const made = [];
      const pictures = [];
      const flush = async () => { if (pictures.length) { const { name } = pictures[0]; made.push({ name, bytes: await picturesToPdf(pictures.splice(0).map((p) => p.data), { paper: this.o.paper }) }); } };
      for (const [i, source] of list.entries()) {
        step(i / list.length, t('pdf.openingName', { name: source.name }));
        const ext = /\.([^.]+)$/.exec(source.name)?.[1].toLowerCase() ?? '';
        try {
          if (INPUTS.image.includes(ext)) { pictures.push({ name: source.name, data: await pictureBytes(await loadImage(source), await rawOf(source)) }); continue; }
          await flush();
          const bytes = await this.bytesFrom(source, ext);
          if (bytes) made.push({ name: source.name, bytes });
        } catch (error) { if (error?.said) this.app.notify('error', error.message); else this.app.showError('error.open', error, source.name); }
      }
      await flush();
      if (!made.length) return;
      if (fresh) this.forget();
      const pages = [];
      for (const { name, bytes } of made) pages.push(...await this.addSource(name, bytes));
      if (fresh) Object.assign(this, { name: stem(made[0].name), s: { pages, forms: {}, marks: null, meta: null, flatten: false, dropNotes: false }, zoom: 'width' }); else this.commit({ pages: [...this.s.pages, ...pages] }, { draw: false });
      await this.readExtras();
      this.render();
      this.go(fresh ? 0 : this.s.pages.length - pages.length);
    });
  }

  async bytesFrom(source, ext) {
    if (ext === 'txt' || ext === 'md') return paragraphsToPdf(new TextDecoder().decode(await rawOf(source)).split(/\r?\n/).map((line) => ({ text: line })), { paper: this.o.paper === 'fit' ? 'a4' : this.o.paper });
    if (OFFICE.includes(ext)) {
      if (source.path) {
        try {
          const path = await native.invoke('office_to_pdf', { path: source.path });
          const bytes = await rawOf({ name: source.name, path });
          native.invoke('scratch_remove', { path }).catch(() => {});
          return bytes;
        } catch (error) { if (!/office\.none/.test(native.errorText(error))) throw error; }
      }
      if (ext !== 'docx') throw Object.assign(new Error(t(this.app.desktop ? 'pdf.noOffice' : 'pdf.noOfficeWeb', { name: source.name })), { said: true });
      const bytes = await paragraphsToPdf(await readDocx(await rawOf(source)));
      this.app.notify('info', t('pdf.docxSimple'));
      return bytes;
    }
    const bytes = await rawOf(source);
    if (!isLocked(bytes)) return bytes;
    for (let password = '', asked = false; ;) {
      try { const open = await unlock(bytes, password); this.app.notify('info', t('pdf.unlocked')); return open; } catch (error) { if (error.message !== 'password') throw error; }
      const answer = await this.app.popups.open('form', { title: t('pdf.passwordTitle'), icon: 'lock', ok: t('pdf.openIt'), okIcon: 'folderOpen', note: asked ? t('pdf.passwordWrong') : source.name, fields: [{ key: 'password', type: 'password', label: t('pdf.password'), icon: 'key', required: true }] });
      if (!answer) return null;
      password = answer.password;
      asked = true;
    }
  }

  async addSource(name, given) {
    let bytes = given;
    let doc;
    try { doc = await openForReading(bytes); } catch { bytes = await mend(bytes); doc = await openForReading(bytes); this.app.notify('info', t('pdf.mended', { name })); }
    const id = uid('s');
    this.sources.set(id, { name, bytes, doc });
    const pages = [];
    for (let n = 0; n < doc.numPages; n += 1) {
      const page = await doc.getPage(n + 1);
      const [x, y, x2, y2] = page.view;
      pages.push({ id: uid('p'), src: id, n, w: x2 - x, h: y2 - y, box: [x, y, x2 - x, y2 - y], turn: page.rotate, rot: 0, crop: null, items: [], cuts: [], pictureCuts: [], covers: [] });
    }
    return pages;
  }

  async readExtras() {
    const docs = [...this.sources.values()].map((x) => x.doc);
    const info = (await docs[0].getMetadata().catch(() => null))?.info;
    this.info = { title: info?.Title ?? '', author: info?.Author ?? '', subject: info?.Subject ?? '', keywords: info?.Keywords ?? '' };
    this.outline = await docs[0].getOutline().catch(() => null);
    this.hasForm = (await Promise.all(docs.map((d) => d.getFieldObjects().catch(() => null)))).some(Boolean);
  }

  // ───────────────────────── history

  commit(change, { key = null, draw = true } = {}) {
    if (!(key && key === this.lastKey)) { this.past.push(this.s); this.future = []; if (this.past.length > 300) this.past.shift(); }
    this.lastKey = key;
    this.s = { ...this.s, ...change };
    this.done = null;
    if (draw) this.refresh(Boolean(key)); else this.app.renderStatus();
  }
  step(from, to) {
    if (!from.length) return;
    this.endTyping(false);
    to.push(this.s);
    this.s = from.pop();
    Object.assign(this, { lastKey: null, picked: null, at: clamp(this.at, 0, this.s.pages.length - 1) });
    for (const id of this.marked) if (!this.s.pages.some((p) => p.id === id)) this.marked.delete(id);
    this.renderBar();
    this.refresh();
    for (const h of this.holders.values()) if (h.near) this.drawFields(h, this.s.pages.find((p) => p.id === h.id));
  }
  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }
  pageOf(id) { return this.s?.pages.find((p) => p.id === id); }
  changePage(id, change, options) { this.commit({ pages: this.s.pages.map((p) => (p.id === id ? { ...p, ...(typeof change === 'function' ? change(p) : change) } : p)) }, options); }
  changeItem(id, change, options) { const page = this.pageOfItem(id); if (page) this.changePage(page.id, (p) => ({ items: p.items.map((x) => (x.id === id ? { ...x, ...change } : x)) }), options); }
  addItem(page, item, { pick = true } = {}) { const it = { ...item, id: uid('i') }; if (pick) this.picked = it.id; this.changePage(page.id, (p) => ({ items: [...p.items, it] })); return it; }
  pageOfItem(id) { return this.s?.pages.find((p) => p.items.some((x) => x.id === id)); }
  get item() { return this.picked ? this.pageOfItem(this.picked)?.items.find((x) => x.id === this.picked) : null; }

  // ───────────────────────── the pages on the screen

  get scale() {
    if (typeof this.zoom === 'number') return this.zoom;
    const room = [this.view.clientWidth - 36, this.view.clientHeight - GAP * 2];
    if (room[0] < 50) return 1;
    const sizes = this.s.pages.map(seenSize);
    return clamp(this.zoom === 'page' ? Math.min(...sizes.map(([w, h]) => Math.min(room[0] / w, room[1] / h))) : Math.min(room[0] / Math.max(...sizes.map((x) => x[0])), 2.2), 0.1, 8);
  }
  setZoom(zoom) {
    this.endTyping();
    const anchor = this.page && this.holders.get(this.page.id)?.el;
    const part = anchor ? (this.view.scrollTop - anchor.offsetTop) / Math.max(1, anchor.offsetHeight) : 0;
    this.zoom = typeof zoom === 'number' ? clamp(zoom, 0.1, 8) : zoom;
    this.place();
    if (anchor) this.view.scrollTop = anchor.offsetTop + part * anchor.offsetHeight;
    this.renderBar();
  }

  /** Gives every page its place and size; what is near is drawn. */
  place() {
    if (!this.s) return;
    const { scale } = this;
    const wanted = new Set(this.s.pages.map((p) => p.id));
    for (const [id, h] of this.holders) if (!wanted.has(id)) { this.watcher.unobserve(h.el); h.el.remove(); this.holders.delete(id); }
    let before = null;
    for (const page of this.s.pages) {
      let h = this.holders.get(page.id);
      if (!h) {
        const el = document.createElement('div');
        el.className = 'pdf-page';
        el.dataset.page = page.id;
        el.innerHTML = '<canvas width="1" height="1"></canvas><div class="pdf-over"></div><div class="pdf-fields"></div>';
        h = { id: page.id, el, canvas: el.children[0], over: el.children[1], fields: el.children[2], near: false, key: '' };
        this.holders.set(page.id, h);
        this.watcher.observe(el);
      }
      const at = before ? before.nextSibling : this.view.firstChild;
      if (h.el !== at) this.view.insertBefore(h.el, at);
      before = h.el;
      const [w, hh] = seenSize(page);
      Object.assign(h.el.style, { width: `${w * scale}px`, height: `${hh * scale}px` });
      if (h.near) this.draw(h);
    }
  }
  /** A page far away keeps no picture. */
  empty(h) { h.canvas.width = 1; h.canvas.height = 1; Object.assign(h, { key: '', fieldKey: '' }); h.over.innerHTML = ''; h.fields.innerHTML = ''; }

  /** The old page without the texts and pictures taken out, as a document of one page; else the file itself. */
  async readPageOf(page) {
    if (!page.src) return null;
    if (!page.cuts.length && !page.pictureCuts.length) return this.sources.get(page.src).doc.getPage(page.n + 1);
    const key = `${page.src}:${page.n}:${page.cuts.map((c) => c.n)}:${page.pictureCuts}`;
    if (!this.cleanCache.has(key)) {
      if (this.cleanCache.size > 12) { const [old, { doc }] = this.cleanCache.entries().next().value; this.cleanCache.delete(old); doc.then((d) => d.loadingTask.destroy(), () => {}); }
      this.cleanCache.set(key, { doc: (async () => openForReading(await compose({ pages: [{ ...page, items: [], covers: [], crop: null, rot: 0 }], forms: {} }, this.sources, await this.kit(), { plain: true })))() });
    }
    return (await this.cleanCache.get(key).doc).getPage(1);
  }
  /** How the reader draws a page, turned and cropped, `s` dots for a point. */
  viewportOf(from, page, s) {
    const full = seenMatrix({ ...page, crop: null });
    const cut = seenMatrix(page);
    return from.getViewport({ scale: s / (from.userUnit ?? 1), rotation: (page.turn + page.rot) % 360, offsetX: (cut[4] - full[4]) * s, offsetY: (cut[5] - full[5]) * s });
  }

  async draw(h) {
    const page = this.pageOf(h.id);
    if (!page) return;
    this.drawOver(h, page);
    const [w, hh] = seenSize(page);
    const wish = this.scale * Math.min(3, window.devicePixelRatio || 1);
    const s = wish * Math.min(1, Math.sqrt(40_000_000 / (w * hh * wish * wish)));
    const key = JSON.stringify([page.n, page.src, page.rot, page.crop, page.cuts.map((c) => c.n), page.pictureCuts, round(s), this.s.dropNotes]);
    if (h.key === key) return;
    h.key = key;
    try {
      const pdfjs = await reader();
      const from = await this.readPageOf(page);
      if (h.key !== key) return;
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(hh * s)) });
      const g = canvas.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      if (from) await from.render({ canvas, canvasContext: g, viewport: this.viewportOf(from, page, s), annotationMode: this.s.dropNotes ? pdfjs.AnnotationMode.DISABLE : pdfjs.AnnotationMode.ENABLE_FORMS }).promise;
      if (h.key !== key || !h.near) return;
      h.el.replaceChild(canvas, h.canvas);
      h.canvas = canvas;
      await this.drawFields(h, page);
      if (['edit', 'mark'].includes(this.mode)) { await this.linesOf(page); const now = this.pageOf(h.id); if (now && h.near) this.drawOver(h, now); }
    } catch (error) { if (h.key === key) { h.key = ''; h.over.innerHTML = `<p class="pdf-bad">${icon('warning')}<span>${e(native.errorText(error))}</span></p>`; } }
  }

  coverSvg(page) { return page.covers.map((c) => `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="${e(c.color)}"/>`).join(''); }
  urlOfImage = (id) => this.images.get(id)?.url ?? '';

  /** What lies on the page: the new things, what can be picked up, the handles of the chosen one. */
  drawOver(h, page, extra = '') {
    const size = seenSize(page);
    const lines = this.mode === 'edit' ? this.lineCache.get(this.lineKey(page)) : null;
    const spot = (kind, i, [x, y, w, hh], tip, turn = '') => `<rect class="pdf-spot ${kind}" data-${kind}="${i}" x="${round(x - 1)}" y="${round(y - 1)}" width="${round(w + 2)}" height="${round(hh + 2)}"${turn}><title>${e(tip)}</title></rect>`;
    const spots = lines ? lines.pictures.map((p, i) => spot('picture', i, p.box, t('pdf.editPicture'))).join('') + lines.texts.map((l, i) => spot('line', i, l.box, t('pdf.editLine'), l.angle ? ` transform="rotate(${round(l.angle)} ${round(l.x)} ${round(l.y)})"` : '')).join('') : '';
    const found = this.find.hits.map((x, i) => (x.page === page.id ? `<rect class="pdf-found ${i === this.find.at ? 'now' : ''}" x="${x.rect[0]}" y="${x.rect[1]}" width="${x.rect[2]}" height="${x.rect[3]}"/>` : '')).join('');
    const items = page.items.filter((x) => x.id !== this.typing?.it.id).map((it) => itemSvg(it, this.urlOfImage)).join('');
    h.over.innerHTML = `<svg viewBox="0 0 ${round(size[0])} ${round(size[1])}" class="pdf-svg mode-${this.mode}"><g transform="matrix(${seenMatrix(page).map(round)})">${this.coverSvg(page)}${items}${found}${spots}${extra}${this.handles(page)}</g></svg>${this.s.marks ? marksSvg(this.s.marks, size, { index: this.s.pages.indexOf(page), total: this.s.pages.length, name: this.name }) : ''}`;
  }
  handles(page) {
    const it = page.items.find((x) => x.id === this.picked);
    if (!it || this.typing) return '';
    const [x, y, w, h] = itemBox(it);
    const r = 5 / this.scale;
    const corners = { nw: [x, y], ne: [x + w, y], sw: [x, y + h], se: [x + w, y + h], e: [x + w, y + h / 2], w: [x, y + h / 2] };
    const wanted = it.p ? [] : ['mark', 'note'].includes(it.type) ? [] : it.type === 'text' ? ['w', 'e', 'se'] : ['nw', 'ne', 'sw', 'se'];
    const spots = it.p ? it.p.map((p, i) => [`p${i}`, p]) : wanted.map((id) => [id, corners[id]]);
    const turn = it.angle && it.w !== undefined ? ` transform="rotate(${it.angle} ${it.x + it.w / 2} ${it.y + it.h / 2})"` : '';
    const top = it.w !== undefined && !['link', 'redact'].includes(it.type) ? `<path class="pdf-frame" d="M${x + w / 2} ${y}v${-18 / this.scale}"/><circle class="pdf-handle turn" data-handle="turn" cx="${x + w / 2}" cy="${y - 18 / this.scale}" r="${r}"/>` : '';
    return `<g${turn}><rect class="pdf-frame" x="${x}" y="${y}" width="${w}" height="${h}"/>${top}${spots.map(([id, [px, py]]) => `<rect class="pdf-handle ${id}" data-handle="${id}" x="${px - r}" y="${py - r}" width="${r * 2}" height="${r * 2}"/>`).join('')}</g>`;
  }

  /** The fields of a form, to be filled in on the page. */
  fieldKeyOf(page) { return JSON.stringify([page.rot, page.crop, round(this.scale), this.s.forms[page.src] ?? {}]); }
  async drawFields(h, page) {
    if (!page?.src) return;
    const key = this.fieldKeyOf(page);
    if (h.fieldKey === key) return;
    h.fieldKey = key;
    const from = await this.sources.get(page.src).doc.getPage(page.n + 1);
    const list = (await from.getAnnotations({ intent: 'display' })).filter((a) => a.subtype === 'Widget' && a.fieldName && !a.hidden && !a.pushButton && a.fieldType !== 'Sig');
    if (h.fieldKey !== key) return;
    const values = this.s.forms[page.src] ?? {};
    const [bx, by, , bh] = page.box;
    const s = this.scale;
    h.fields.innerHTML = list.map((a) => {
      const [x, y, w, hh] = boxOf(page, [a.rect[0] - bx, by + bh - a.rect[3], a.rect[2] - a.rect[0], a.rect[3] - a.rect[1]]);
      const said = a.alternativeText || a.fieldName;
      const name = `data-field="${e(a.fieldName)}" aria-label="${e(said)}" title="${e(said)}" ${a.readOnly ? 'disabled' : ''} style="left:${x * s}px;top:${y * s}px;width:${w * s}px;height:${hh * s}px;font-size:${clamp(a.multiLine ? 11 : hh * 0.62, 7, 14) * s}px"`;
      const now = values[a.fieldName] ?? a.fieldValue;
      if (a.checkBox) return `<input type="checkbox" ${name} ${(values[a.fieldName] ?? (a.fieldValue && a.fieldValue !== 'Off')) ? 'checked' : ''}/>`;
      if (a.radioButton) return `<input type="radio" name="${e(`${h.id}-${a.fieldName}`)}" value="${e(a.buttonValue)}" ${name} ${now === a.buttonValue ? 'checked' : ''}/>`;
      if (a.fieldType === 'Ch') return `<select ${name} data-native ${a.multiSelect ? 'multiple' : ''}><option value=""></option>${a.options.map((o) => `<option value="${e(o.exportValue)}" ${[].concat(now ?? []).includes(o.exportValue) ? 'selected' : ''}>${e(o.displayValue)}</option>`).join('')}</select>`;
      return a.multiLine ? `<textarea ${name}>${e(now ?? '')}</textarea>` : `<input type="text" ${name} value="${e(now ?? '')}" ${a.maxLen ? `maxlength="${a.maxLen}"` : ''}/>`;
    }).join('');
  }
  fieldChanged(el) {
    const page = this.pageOf(el.closest('.pdf-page').dataset.page);
    const value = el.type === 'checkbox' ? el.checked : el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value;
    this.commit({ forms: { ...this.s.forms, [page.src]: { ...this.s.forms[page.src], [el.dataset.field]: value } } }, { draw: false });
    this.holders.get(page.id).fieldKey = this.fieldKeyOf(page);
    this.renderFoot();
  }

  /** Shows the state again. `light`: a drag or a slider is on its way — the side panel stays as it is. */
  refresh(light = false) {
    this.place();
    this.renderThumbs();
    if (!light) { this.renderSide(); this.renderFoot(); this.app.renderStatus(); }
  }

  scrolled() {
    if (!this.s) return;
    const middle = this.view.scrollTop + this.view.clientHeight * 0.4;
    let at = 0;
    if (this.view.scrollTop + this.view.clientHeight >= this.view.scrollHeight - 2 && this.view.scrollTop > 0) at = this.s.pages.length - 1; else this.s.pages.forEach((p, i) => { const el = this.holders.get(p.id)?.el; if (el && el.offsetTop <= middle) at = i; });
    if (this.aimed && Date.now() < this.aimed) return;
    if (at !== this.at) { this.at = at; this.shown(); }
  }
  shown() { this.renderThumbs(); this.renderBar(); if (!this.item) this.renderSide(); this.app.renderStatus(); }
  go(index) {
    if (!this.s) return;
    this.at = clamp(index, 0, this.s.pages.length - 1);
    const el = this.holders.get(this.page.id)?.el;
    this.aimed = Date.now() + 250;
    if (el) this.view.scrollTop = el.offsetTop - GAP;
    this.shown();
  }

  // ───────────────────────── texts and pictures of the old page

  lineKey(page, blocks = this.o.blocks) { return `${page.id}:${blocks}:${page.cuts.map((c) => c.n)}:${page.pictureCuts}:${page.covers.length}`; }
  async linesOf(page, blocks = this.o.blocks) {
    const key = this.lineKey(page, blocks);
    if (!this.lineCache.has(key)) {
      if (!page.src) return { texts: [], pictures: [] };
      const pdfjs = await reader();
      const source = this.sources.get(page.src);
      const from = await source.doc.getPage(page.n + 1);
      const font = (id) => { try { return from.commonObjs.get(id); } catch { return null; } };
      const found = readPage(await from.getOperatorList(), pdfjs.OPS, font);
      (source.shows ??= {})[page.n] = found.shows;
      const gone = new Set(page.cuts.map((c) => c.n));
      const hidden = (box) => page.covers.some((c) => box[0] >= c.x - 2 && box[1] >= c.y - 2 && box[0] + box[2] <= c.x + c.w + 2 && box[1] + box[3] <= c.y + c.h + 2);
      const texts = textLines(found.runs.filter((r) => r.n < 0 || !gone.has(r.n)), page.box, { blocks }).filter((l) => !hidden(l.box));
      for (const l of texts) { const f = font(l.font); const name = f?.name ?? ''; l.face = f?.bold || f?.black || /bold|black|heavy|semib/i.test(name) ? 'sansBold' : /times|batang|myungjo|myeongjo|명조|바탕|georgia|garamond|serif/i.test(name.replace(/sans-?serif/i, '')) ? 'serif' : 'sans'; }
      const pictures = found.pictures.filter((p) => p.id && !(p.n >= 0 && page.pictureCuts.includes(p.n))).map((p) => ({ ...p, box: pictureBox(p, page.box) })).filter((p) => p.box[2] > 8 && p.box[3] > 8 && !hidden(p.box));
      this.lineCache.set(key, { texts, pictures });
    }
    return this.lineCache.get(key);
  }

  /** The colour round a place on the page: what a cover is painted with. */
  colourAt(page, [x, y, w, h]) {
    const { canvas } = this.holders.get(page.id);
    const [sx, sy, sw, sh] = boxOf(page, [x - 2, y - 2, w + 4, h + 4]);
    const k = canvas.width / seenSize(page)[0];
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const seen = new Map();
    for (const [px, py] of [[sx, sy], [sx + sw, sy], [sx, sy + sh], [sx + sw, sy + sh], [sx + sw / 2, sy], [sx + sw / 2, sy + sh]]) {
      const { data } = g.getImageData(clamp(Math.round(px * k), 0, canvas.width - 1), clamp(Math.round(py * k), 0, canvas.height - 1), 1, 1);
      const c = `#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      seen.set(c, (seen.get(c) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1])[0][0];
  }
  coverOf(page, [x, y, w, h]) { return { x: round(x - 0.5), y: round(y), w: round(w + 1), h: round(h), color: this.colourAt(page, [x, y, w, h]) }; }

  /** Can the orders of the page be counted as the reader counts them? Else the old thing is covered instead. */
  async countsFit(page) {
    const [{ contentOf }, { countShows }, L] = await Promise.all([import('../pdf/compose.js'), import('../pdf/content.js'), writer()]);
    const source = this.sources.get(page.src);
    try {
      source.lib ??= await L.PDFDocument.load(source.bytes, { updateMetadata: false, throwOnInvalidObject: false });
      return countShows(contentOf(source.lib.getPage(page.n), L)) === source.shows[page.n];
    } catch { return false; }
  }

  /** Takes an old text up for editing: it leaves the page, a new one of the same look takes its place. */
  async editLine(page, line) {
    const l = (await this.linesOf(page)).texts[line];
    if (!l) return;
    await showFonts();
    const own = l.cuts.every((c) => c.n >= 0) && await this.countsFit(page);
    const it = { id: uid('i'), type: 'text', text: l.text.replace(/[ \t]+$/gm, ''), size: round(l.size), font: l.face, color: l.color, align: 'left', leading: round(l.leading), angle: 0, opacity: 100 };
    // The letters of the new font may be wider than the old ones: the text keeps its width by its size.
    const { width } = layText(it);
    if (width > l.w * 1.02) it.size = round((it.size * l.w) / width);
    Object.assign(it, { x: round(l.x), y: round(l.y - it.size * 0.95), w: round(Math.max(l.w, 12)), h: round(layText(it).height) });
    if (l.angle) {
      const r = (l.angle * Math.PI) / 180;
      const [dx, dy] = [it.w / 2, it.h / 2 - it.size * 0.95];
      Object.assign(it, { x: round(l.x + dx * Math.cos(r) - dy * Math.sin(r) - it.w / 2), y: round(l.y + dx * Math.sin(r) + dy * Math.cos(r) - it.h / 2), angle: round(l.angle) });
    }
    const change = own ? { cuts: [...page.cuts, ...l.cuts], shows: this.sources.get(page.src).shows[page.n] } : { covers: [...page.covers, this.coverOf(page, l.box)] };
    this.picked = it.id;
    this.mode = 'select';
    this.renderBar();
    this.changePage(page.id, (p) => ({ ...change, items: [...p.items, it] }), { key: `edit:${it.id}` });
    this.retype(it);
  }
  async liftPicture(page, index) {
    const p = (await this.linesOf(page)).pictures[index];
    const canvas = await pictureOf(await this.sources.get(page.src).doc.getPage(page.n + 1), p.id);
    if (!canvas) { this.app.notify('info', t('pdf.pictureFixed')); return; }
    const own = p.n >= 0 && await this.countsFit(page);
    const [x, y, w, h] = p.box.map(round);
    const change = own ? { pictureCuts: [...page.pictureCuts, p.n], shows: this.sources.get(page.src).shows[page.n] } : { covers: [...page.covers, this.coverOf(page, p.box)] };
    const it = { id: uid('i'), type: 'image', image: this.keepImage(await pictureBytes(canvas)), x, y, w, h, angle: 0, opacity: 100 };
    this.picked = it.id;
    this.mode = 'select';
    this.renderBar();
    this.changePage(page.id, (q) => ({ ...change, items: [it, ...q.items] }));
  }
  keepImage({ bytes, png, width, height }) { const id = uid('g'); this.images.set(id, { bytes, png, width, height, url: URL.createObjectURL(new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' })) }); return id; }

  // ───────────────────────── the pointer

  setMode(mode, keepPicked = false) {
    this.endTyping();
    this.mode = mode;
    if (!keepPicked) this.picked = null;
    if (mode === 'edit' || mode === 'mark') for (const h of this.holders.values()) { const page = h.near && this.pageOf(h.id); if (page) this.linesOf(page).then(() => { if (h.near) this.drawOver(h, this.pageOf(h.id) ?? page); }, () => {}); }
    this.renderBar();
    this.refresh();
  }
  on_mode(mode) { if (mode === 'image') return this.on_pickImage(); return this.setMode(mode); }
  pointOf(event, h) { const rect = h.el.getBoundingClientRect(); return [(event.clientX - rect.left) / this.scale, (event.clientY - rect.top) / this.scale]; }
  itemAt(event) { const id = event.target.closest?.('[data-item]')?.dataset.item; return id ? this.pageOfItem(id)?.items.find((x) => x.id === id) : null; }

  press(event) {
    if (event.button || !this.s || this.working || event.target.closest('[data-field], .pdf-type')) return;
    const el = event.target.closest('.pdf-page');
    this.endTyping();
    if (!el) { if (event.target === this.view && event.offsetX < this.view.clientWidth) { this.picked = null; this.refresh(); } return; }
    const h = this.holders.get(el.dataset.page);
    const page = this.pageOf(h.id);
    const was = this.at;
    this.at = this.s.pages.indexOf(page);
    if (was !== this.at) this.shown();
    const m = seenMatrix(page);
    const at = back(m, this.pointOf(event, h)).map(round);
    const { o, mode } = this;
    this.view.focus({ preventScroll: true });
    const handle = event.target.closest('[data-handle]')?.dataset.handle;
    if (handle) { event.preventDefault(); this.stretch(event, h, page, handle); return; }
    const there = this.itemAt(event);
    if (mode === 'select' || (there && mode !== 'ink' && !DRAWN.has(mode))) {
      if (!there) { this.picked = null; this.refresh(); return; }
      event.preventDefault();
      this.mode = 'select';
      this.picked = there.id;
      this.renderBar();
      this.refresh();
      const key = `move:${there.id}:${event.timeStamp}`;
      pointerDrag(event, { cursor: 'move', move: (dx, dy, ev) => { const p = back(m, this.pointOf(ev, h)); this.changeItem(there.id, moved(there, round(p[0] - at[0]), round(p[1] - at[1])), { key }); }, end: (ev, did) => { if (did) this.refresh(); } });
      return;
    }
    event.preventDefault();
    const place = (w, hh) => ({ x: round(at[0] - w / 2), y: round(at[1] - hh / 2), w: round(w), h: round(hh), angle: upright(page), opacity: 100 });
    if (mode === 'edit') {
      const spot = event.target.closest('[data-line], [data-picture]');
      if (spot) (spot.dataset.line !== undefined ? this.editLine(page, Number(spot.dataset.line)) : this.liftPicture(page, Number(spot.dataset.picture))).catch((error) => this.app.showError('error.command', error, this.title()));
    } else if (mode === 'text') {
      this.mode = 'select';
      this.renderBar();
      this.retype({ type: 'text', text: '', size: o.size, font: o.font, color: o.color, align: 'left', w: 10, h: o.size * 1.25, x: at[0], y: round(at[1] - o.size * 0.6), angle: upright(page), opacity: 100 }, page);
    } else if (mode === 'note') this.askNote().then((said) => { if (said) this.addItem(page, { type: 'note', x: at[0], y: at[1], text: said, color: o.noteColor }); });
    else if (mode === 'stamp') {
      const said = o.stamp === 'own' ? o.stampText.trim() : o.stamp === 'date' ? new Date().toLocaleDateString() : t(`pdf.stamp.${o.stamp}`);
      if (!said) { this.app.notify('info', t('pdf.stampEmpty')); return; }
      this.addItem(page, { type: 'stamp', text: said, color: stampColour(o), ...place(measure('sansBold', 18.7)(said) + 30, 34) });
      this.setMode('select', true);
    } else if (mode === 'sign') {
      const sign = o.signs[this.signAt];
      if (sign) this.placeSign(page, sign, at); else this.app.notify('info', t('pdf.signFirst'));
    } else if (mode === 'ink') this.scribble(event, h, page, m);
    else if (DRAWN.has(mode)) this.pull(event, h, page, m, at);
  }

  /** Drawing with the pen. */
  scribble(event, h, page, m) {
    const at = (ev) => back(m, this.pointOf(ev, h)).map(round);
    const it = { type: 'ink', strokes: [[at(event)]], color: this.o.inkColor, line: this.o.inkLine, opacity: 100 };
    const show = () => this.drawOver(h, page, itemSvg({ ...it, id: 'new' }, this.urlOfImage));
    show();
    pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { it.strokes[0].push(at(ev)); show(); }, end: () => this.addItem(page, it, { pick: false }) });
  }

  /** Pulling a box or a line open. */
  pull(event, h, page, m, at) {
    const { mode, o } = this;
    const type = mode === 'shape' ? o.shape : mode;
    let to = at;
    const box = () => [Math.min(at[0], to[0]), Math.min(at[1], to[1]), Math.abs(to[0] - at[0]), Math.abs(to[1] - at[1])].map(round);
    const make = () => {
      const [x, y, w, hh] = box();
      if (type === 'line' || type === 'arrow') return { type, p: [at, to], color: o.shapeColor, line: o.line, opacity: 100 };
      if (type === 'rect' || type === 'ellipse') return { type, x, y, w, h: hh, color: o.shapeColor, line: o.line, fill: o.fill ? o.fillColor : '', opacity: 100, angle: 0 };
      if (type === 'mark') return { type, style: o.markStyle, color: o.markStyle === 'highlight' ? o.markColor : o.shapeColor, rects: this.markRects(page, at, to) };
      return { type, x, y, w, h: hh };
    };
    pointerDrag(event, {
      cursor: 'crosshair',
      move: (dx, dy, ev) => { const p = back(m, this.pointOf(ev, h)); to = [clamp(p[0], 0, page.w), clamp(p[1], 0, page.h)].map(round); this.drawOver(h, page, itemSvg({ ...make(), ...(type === 'crop' ? { type: 'link' } : {}), id: 'new', url: ' ' }, this.urlOfImage)); },
      end: (ev, did) => this.pulled(page, make(), did && Math.max(...box().slice(2)) >= 4).catch((error) => this.app.showError('error.command', error, this.title())),
    });
  }
  async pulled(page, it, good) {
    if (!good || (it.rects && !it.rects.length)) { this.refresh(); return; }
    if (it.type === 'crop') { if (it.w > 10 && it.h > 10) this.changePage(page.id, { crop: [it.x, it.y, it.w, it.h] }); this.setMode('crop'); return; }
    if (it.type === 'link') {
      const answer = await this.app.popups.open('form', { title: t('pdf.mode.link'), icon: 'hyperlink', ok: t('common.ok'), okIcon: 'check', fields: [{ key: 'to', type: 'segments', label: t('pdf.linkTo'), icon: 'hyperlink', value: 'url', options: [['url', t('pdf.linkUrl'), 'globe'], ['page', t('pdf.linkPage'), 'pdfFile']] }, { key: 'url', type: 'text', label: t('pdf.linkUrl'), icon: 'globe', value: 'https://', show: { to: 'url' } }, { key: 'page', type: 'number', label: t('pdf.linkPage'), icon: 'pageNumber', value: 1, min: 1, max: this.s.pages.length, show: { to: 'page' } }] });
      if (!answer) { this.refresh(); return; }
      if (answer.to === 'page') it.page = Number(answer.page); else if (/^(https?:\/\/\S|mailto:\S)/i.test(answer.url.trim())) it.url = answer.url.trim(); else { this.app.notify('error', t('pdf.linkBad')); this.refresh(); return; }
    }
    const stays = it.type === 'mark' || it.type === 'redact';
    this.addItem(page, it, { pick: !stays });
    if (!stays) this.setMode('select', true);
  }

  /** The lines of text between two points; on a page without text the box itself. */
  markRects(page, a, b) {
    const lines = (this.lineCache.get(this.lineKey(page))?.texts ?? []).filter((l) => !l.angle);
    const [first, last] = a[1] <= b[1] ? [a, b] : [b, a];
    const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    if (!lines.length) return [[x1, first[1], x2 - x1, Math.max(8, last[1] - first[1])].map(round)];
    const on = (l, p) => p[1] >= l.box[1] - 1 && p[1] <= l.box[1] + l.box[3] + 1;
    const hit = lines.filter((l) => (on(l, first) || on(l, last) || (l.box[1] >= first[1] && l.box[1] + l.box[3] <= last[1])) && l.box[0] < x2 && l.box[0] + l.box[2] > x1);
    const one = hit.every((l) => on(l, first) && on(l, last));
    return hit.map((l) => {
      const [x, y, w, h] = l.box;
      const from = one ? x1 : on(l, first) ? first[0] : x;
      const to = one ? x2 : on(l, last) ? last[0] : x + w;
      const left = clamp(Math.min(from, to), x, x + w);
      return [left, y, clamp(Math.max(from, to), x, x + w) - left, h].map(round);
    }).filter((r) => r[2] > 1);
  }

  stretch(event, h, page, handle) {
    const { item } = this;
    const m = seenMatrix(page);
    const start = itemBox(item);
    const [cx, cy] = [start[0] + start[2] / 2, start[1] + start[3] / 2];
    const options = { key: `size:${item.id}:${event.timeStamp}` };
    const turn = ((item.angle ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const move = (dx, dy, ev) => {
      const p = back(m, this.pointOf(ev, h));
      if (handle === 'turn') { let a = (Math.atan2(p[0] - cx, cy - p[1]) * 180) / Math.PI; const near = Math.round(a / 15) * 15; if (!ev.altKey && Math.abs(near - a) < 4) a = near; this.changeItem(item.id, { angle: round(a) }, options); return; }
      if (item.p) { this.changeItem(item.id, { p: item.p.map((q, i) => (handle === `p${i}` ? p.map(round) : q)) }, options); return; }
      // The pointer in the thing's own, unturned measure; the corner across stays where it is.
      const local = [cx + (p[0] - cx) * cos + (p[1] - cy) * sin, cy - (p[0] - cx) * sin + (p[1] - cy) * cos];
      let [x1, y1, x2, y2] = [start[0], start[1], start[0] + start[2], start[1] + start[3]];
      if (handle.includes('w')) x1 = Math.min(local[0], x2 - 6);
      if (handle.includes('e')) x2 = Math.max(local[0], x1 + 6);
      if (handle.includes('n')) y1 = Math.min(local[1], y2 - 6);
      if (handle.startsWith('s')) y2 = Math.max(local[1], y1 + 6);
      if (['image', 'stamp', 'ink'].includes(item.type) && !ev.shiftKey) { const k = Math.max((x2 - x1) / start[2], (y2 - y1) / (start[3] || 1)); const [w, hh] = [start[2] * k, start[3] * k]; if (handle.includes('w')) x1 = x2 - w; else x2 = x1 + w; if (handle.includes('n')) y1 = y2 - hh; else y2 = y1 + hh; }
      let box = [x1, y1, x2 - x1, y2 - y1];
      let made = item;
      if (item.type === 'text') {
        const k = (y2 - y1) / start[3];
        made = handle === 'se' ? { ...item, size: round(clamp(item.size * k, 3, 400)), w: item.w * k } : { ...item, w: box[2], wrap: true };
        box = [x1, y1, made.w, layText(made).height];
      }
      const [mx, my] = [box[0] + box[2] / 2 - cx, box[1] + box[3] / 2 - cy];
      box = [cx + mx * cos - my * sin - box[2] / 2, cy + mx * sin + my * cos - box[3] / 2, box[2], box[3]];
      this.changeItem(item.id, resized(made, box.map(round)), options);
    };
    pointerDrag(event, { threshold: 1, move, end: (ev, did) => { if (did) this.refresh(); } });
  }

  // ───────────────────────── typing on the page

  retype(it, page = this.pageOfItem(it.id)) {
    if (it.type === 'note') { this.askNote(it.text).then((said) => { if (said) this.changeItem(it.id, { text: said }); }); return; }
    const h = this.holders.get(page.id);
    const area = document.createElement('textarea');
    area.className = 'pdf-type';
    area.spellcheck = false;
    area.value = it.text;
    area.setAttribute('aria-label', t('pdf.mode.text'));
    this.typing = { it, page, area };
    const s = this.scale;
    const size = () => {
      const { width, height } = layText({ ...it, text: area.value || ' ' });
      const w = it.wrap ? it.w : Math.max(width, it.id ? it.w : 0);
      // Its top left corner, turned round the thing's middle.
      const r = ((it.angle ?? 0) * Math.PI) / 180;
      const [dx, dy] = it.id ? [-it.w / 2, -it.h / 2] : [0, 0];
      const c = it.id ? [it.x + it.w / 2, it.y + it.h / 2] : [it.x, it.y];
      const [x, y] = apply(seenMatrix(page), [c[0] + dx * Math.cos(r) - dy * Math.sin(r), c[1] + dx * Math.sin(r) + dy * Math.cos(r)]);
      Object.assign(area.style, { left: `${x * s}px`, top: `${y * s}px`, width: `${(w + it.size) * s}px`, height: `${(height + it.size * 0.3) * s}px`, fontSize: `${it.size * s}px`, lineHeight: String(it.leading ?? 1.25), fontFamily: `${FONTS[it.font].css}, sans-serif`, color: it.color, textAlign: it.align, whiteSpace: it.wrap ? 'pre-wrap' : 'pre', transform: `rotate(${(it.angle ?? 0) + page.turn + page.rot}deg)` });
    };
    size();
    area.addEventListener('input', size);
    area.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); this.endTyping(); } });
    h.el.append(area);
    this.drawOver(h, page);
    // The press that led here still gives its focus to the page: the text takes it afterwards.
    setTimeout(() => { if (!area.isConnected) return; area.focus({ preventScroll: true }); if (it.id) area.select(); }, 0);
  }
  endTyping(keep = true) {
    const now = this.typing;
    if (!now) return;
    this.typing = null;
    const { it, page, area } = now;
    const said = area.value.replace(/\s+$/, '');
    area.remove();
    if (!keep) return;
    const { width, height } = layText({ ...it, text: said || ' ' });
    if (!it.id) { if (said.trim()) this.addItem(page, { ...it, text: said, w: round(width), h: round(height), ...(upright(page) ? turnedIn(page, it, width, height) : { angle: 0 }) }); else this.refresh(); return; }
    if (said === it.text) { this.refresh(); return; }
    if (!said.trim()) { this.picked = null; this.changePage(page.id, (p) => ({ items: p.items.filter((x) => x.id !== it.id) }), { key: this.lastKey }); this.refresh(); return; }
    this.changeItem(it.id, { text: said, w: it.wrap ? it.w : round(it.align === 'left' ? width : Math.max(width, it.w)), h: round(height) }, { key: `edit:${it.id}` });
    this.refresh();
  }
  async askNote(value = '') { const answer = await this.app.popups.open('form', { title: t('pdf.mode.note'), icon: 'note', ok: t('common.ok'), okIcon: 'check', fields: [{ key: 'text', type: 'area', label: t('pdf.noteText'), value, rows: 5, required: true }] }); return answer?.text.trim() || null; }

  // ───────────────────────── pictures and signatures

  async on_pickImage() {
    const [source] = await pickSources(this.app, ['image'], { multiple: false });
    if (source && this.s) this.putImage(await pictureBytes(await loadImage(source), await rawOf(source)));
  }
  putImage(data) {
    const { page } = this;
    const [vw, vh] = seenSize(page);
    const k = Math.min((vw * 0.6) / data.width, (vh * 0.6) / data.height, 0.75);
    const [w, h] = [data.width * k, data.height * k];
    const [cx, cy] = back(seenMatrix(page), [vw / 2, vh / 2]);
    this.mode = 'select';
    this.renderBar();
    this.addItem(page, { type: 'image', image: this.keepImage(data), x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h), angle: upright(page), opacity: 100 });
  }
  placeSign(page, sign, at) {
    const w = 130;
    const h = (w * sign.h) / sign.w;
    const angle = upright(page);
    if (sign.strokes) {
      const r = (angle * Math.PI) / 180;
      const strokes = sign.strokes.map((s) => s.map(([x, y]) => { const [px, py] = [(x / sign.w - 0.5) * w, (y / sign.h - 0.5) * h]; return [round(at[0] + px * Math.cos(r) - py * Math.sin(r)), round(at[1] + px * Math.sin(r) + py * Math.cos(r))]; }));
      this.addItem(page, { type: 'ink', strokes, color: sign.color, line: 1.6, opacity: 100 });
    } else this.addItem(page, { type: 'image', image: this.keepImage({ bytes: Uint8Array.from(atob(sign.png), (c) => c.charCodeAt(0)), png: true, width: sign.w, height: sign.h }), x: round(at[0] - w / 2), y: round(at[1] - h / 2), w, h: round(h), angle, opacity: 100 });
    this.setMode('select', true);
  }
  /** The pad in the side panel takes strokes of the pointer. */
  signPad() {
    const pad = this.$('.pdf-pad');
    if (!pad) return;
    const strokes = this.padStrokes;
    const show = () => { pad.innerHTML = `<svg viewBox="0 0 280 110"><path d="M18 84h244" class="pdf-pad-line"/><path d="${strokes.length ? inkPath(strokes) : ''}" fill="none" stroke="${this.o.inkColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`; };
    show();
    pad.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const rect = pad.getBoundingClientRect();
      const at = (ev) => [round(((ev.clientX - rect.left) / rect.width) * 280), round(((ev.clientY - rect.top) / rect.height) * 110)];
      const stroke = [at(event)];
      strokes.push(stroke);
      show();
      pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { stroke.push(at(ev)); show(); }, end: () => this.renderSide() });
    });
  }
  on_padClear() { this.padStrokes = []; this.renderSide(); }
  on_padKeep() {
    const points = this.padStrokes.flat();
    if (!points.length) return;
    const [x, y] = [Math.min(...points.map((p) => p[0])) - 3, Math.min(...points.map((p) => p[1])) - 3];
    const [w, h] = [Math.max(...points.map((p) => p[0])) + 3 - x, Math.max(...points.map((p) => p[1])) + 3 - y].map(round);
    const strokes = this.padStrokes.map((s) => s.map((p) => [round(p[0] - x), round(p[1] - y)]));
    this.padStrokes = [];
    this.keepSign({ strokes, w, h, color: this.o.inkColor });
  }
  keepSign(sign) { this.o.signs = [sign, ...this.o.signs].slice(0, 6); this.signAt = 0; this.keep(); this.renderSide(); }
  async on_signPicture() {
    const [source] = await pickSources(this.app, ['image'], { multiple: false });
    if (!source) return;
    const image = await loadImage(source);
    const k = Math.min(1, 600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.naturalWidth * k)), height: Math.max(1, Math.round(image.naturalHeight * k)) });
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    // White paper becomes clear, so that the signature can lie over a line.
    const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = pixels;
    for (let i = 0; i < data.length; i += 4) { const light = Math.min(data[i], data[i + 1], data[i + 2]); if (light > 150) data[i + 3] = Math.round(data[i + 3] * clamp((235 - light) / 85, 0, 1)); }
    g.putImageData(pixels, 0, 0);
    this.keepSign({ png: canvas.toDataURL('image/png').split(',')[1], w: canvas.width, h: canvas.height });
  }
  on_sign(index) { this.signAt = Number(index); this.renderSide(); }
  on_signDelete() { this.o.signs = this.o.signs.filter((_, i) => i !== this.signAt); this.signAt = 0; this.keep(); this.renderSide(); }

  // ───────────────────────── the chosen thing

  on_deleteItem() { const { picked } = this; const page = this.pageOfItem(picked); if (!page) return; this.picked = null; this.changePage(page.id, (p) => ({ items: p.items.filter((x) => x.id !== picked) })); }
  on_copyItem() { const { item } = this; if (item) this.addItem(this.pageOfItem(item.id), moved(item, 12, 12)); }
  on_itemFront() { const { item } = this; if (item) this.changePage(this.pageOfItem(item.id).id, (p) => ({ items: [...p.items.filter((x) => x !== item), item] })); }
  on_retype() { if (this.item) this.retype(this.item); }
  on_everyPage() { const { item } = this; const own = this.pageOfItem(item.id); this.commit({ pages: this.s.pages.map((p) => (p === own ? p : { ...p, items: [...p.items, { ...item, id: uid('i') }] })) }); this.app.notify('success', t('pdf.onEveryPage')); }

  // ───────────────────────── the pages

  on_thumb(index, el, event) {
    const i = Number(index);
    const page = this.s.pages[i];
    if (event.shiftKey && this.markFrom !== undefined) { const [a, b] = [Math.min(i, this.markFrom), Math.max(i, this.markFrom)]; this.marked = new Set(this.s.pages.slice(a, b + 1).map((p) => p.id)); } else {
      if (event.ctrlKey || event.metaKey) { if (!this.marked.size && this.at !== i) this.marked.add(this.page.id); if (!this.marked.delete(page.id)) this.marked.add(page.id); } else this.marked.clear();
      this.markFrom = i;
    }
    this.picked = null;
    this.go(i);
  }
  on_selectAll() { this.marked = this.marked.size === this.s.pages.length ? new Set() : new Set(this.s.pages.map((p) => p.id)); this.renderThumbs(); this.renderSide(); }
  turn(by) { const list = new Set(this.chosen); this.commit({ pages: this.s.pages.map((p) => (list.has(p) ? { ...p, rot: (p.rot + by + 360) % 360 } : p)) }); }
  on_turnLeft() { this.turn(-90); }
  on_turnRight() { this.turn(90); }
  on_deletePages() {
    const list = new Set(this.chosen);
    if (list.size >= this.s.pages.length) { this.app.notify('info', t('pdf.keepOne')); return; }
    this.marked.clear();
    const pages = this.s.pages.filter((p) => !list.has(p));
    this.at = clamp(this.at, 0, pages.length - 1);
    this.picked = null;
    this.commit({ pages });
    this.renderBar();
  }
  putPages(at, pages) { this.commit({ pages: [...this.s.pages.slice(0, at), ...pages, ...this.s.pages.slice(at)] }); this.go(at); }
  on_copyPages() { const list = this.chosen; this.putPages(this.s.pages.indexOf(list.at(-1)) + 1, list.map((p) => ({ ...p, id: uid('p'), items: p.items.map((x) => ({ ...x, id: uid('i') })) }))); }
  on_blank() { const [w, h] = seenSize(this.page); this.putPages(this.at + 1, [{ id: uid('p'), src: null, n: 0, w, h, box: [0, 0, w, h], turn: 0, rot: 0, crop: null, items: [], cuts: [], pictureCuts: [], covers: [] }]); }
  on_movePages(by) {
    const step = Number(by);
    const list = new Set(this.chosen);
    const pages = [...this.s.pages];
    const now = this.page;
    const order = pages.map((_, i) => (step < 0 ? i : pages.length - 1 - i));
    for (const i of order) { const to = i + step; if (list.has(pages[i]) && pages[to] && !list.has(pages[to])) [pages[i], pages[to]] = [pages[to], pages[i]]; }
    if (pages.every((p, i) => p === this.s.pages[i])) return;
    this.commit({ pages });
    this.go(pages.indexOf(now));
  }
  /** Dragging pages in the list to another place. */
  dragThumb(event) {
    const el = event.target.closest('.pdf-thumb');
    if (!el || event.button || event.ctrlKey || event.shiftKey || this.working) return;
    const from = this.s.pages[Number(el.dataset.value)];
    const list = this.marked.has(from.id) ? this.s.pages.filter((p) => this.marked.has(p.id)) : [from];
    const box = this.$('.pdf-thumbs-list');
    let to = null;
    pointerDrag(event, { threshold: 6, cursor: 'grabbing', move: (dx, dy, ev) => {
      const all = [...box.querySelectorAll('.pdf-thumb')];
      to = all.findIndex((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (to < 0) to = all.length;
      all.forEach((x, i) => { x.classList.toggle('before', i === to); x.classList.toggle('after', to === all.length && i === all.length - 1); });
      const r = box.getBoundingClientRect();
      if (ev.clientY < r.top + 30) box.scrollTop -= 12; else if (ev.clientY > r.bottom - 30) box.scrollTop += 12;
    }, end: (ev, did) => {
      if (!did || to === null) return;
      const stop = (x) => { x.preventDefault(); x.stopPropagation(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 50);
      const set = new Set(list);
      const pages = [...this.s.pages.slice(0, to).filter((p) => !set.has(p)), ...list, ...this.s.pages.slice(to).filter((p) => !set.has(p))];
      if (pages.some((p, i) => p !== this.s.pages[i])) { this.commit({ pages }); this.go(pages.indexOf(from)); } else this.renderThumbs();
    } });
  }
  on_cropAll() { const { crop, w, h } = this.page; if (crop) this.commit({ pages: this.s.pages.map((p) => (Math.abs(p.w - w) < 1 && Math.abs(p.h - h) < 1 ? { ...p, crop } : p)) }); }
  on_cropOff() { const list = new Set(this.chosen); this.commit({ pages: this.s.pages.map((p) => (list.has(p) ? { ...p, crop: null } : p)) }); }

  // ───────────────────────── options

  option(key, value, element, live) {
    const [group, name] = key.split('.');
    if (name) { ({ item: () => this.changeSelected(name, value, live), wm: () => this.changeMarks('watermark', name, value, live), line: () => this.changeMarks('lines', name, value, live), meta: () => { this.commit({ meta: { ...this.info, ...this.s.meta, [name]: value } }, { key: `meta:${name}`, draw: false }); }, doc: () => this.commit({ [name]: value }), lock: () => { this.keys[name] = value; }, split: () => { this.split[name] = value; this.renderSide(); } })[group]?.(); return; }
    if (key === 'zoom') { this.setZoom(['width', 'page'].includes(value) ? value : Number(value)); return; }
    if (key === 'pageAt') { this.go(Number(value) - 1); return; }
    if (key === 'find') { this.search(value).catch((error) => this.app.showError('error.command', error, this.title())); return; }
    if (key === 'left') { this.left = value; this.renderThumbs(true); return; }
    this.o[key] = value;
    if (key === 'stamp') this.o.stampColor = '';
    if (live) return;
    this.keep();
    if (!this.s) return;
    if (key === 'blocks') this.setMode('edit'); else this.renderSide();
  }
  changeSelected(name, value, live) {
    const { item } = this;
    if (!item) return;
    const change = { filled: { fill: value ? this.o.fillColor : '' }, backed: { bg: value ? '#ffffff' : '' } }[name] ?? { [name]: value };
    if (item.type === 'text' && ['size', 'font', 'leading'].includes(name)) { const { width, height } = layText({ ...item, ...change }); Object.assign(change, { h: round(height), ...(item.wrap ? {} : { w: round(width) }) }); }
    const kept = { text: { size: 'size', color: 'color', font: 'font' }, ink: { color: 'inkColor', line: 'inkLine' }, mark: {}, note: { color: 'noteColor' }, stamp: {} }[item.type] ?? { color: 'shapeColor', line: 'line', fill: 'fillColor' };
    if (kept[name] && !live) { this.o[kept[name]] = value; this.keep(); }
    this.changeItem(item.id, change, { key: `item:${item.id}:${name}` });
    if (!live) this.refresh();
  }
  changeMarks(key, name, value, live) {
    const marks = { ...(this.s.marks ?? {}) };
    if (name === 'on') marks[key] = !value ? null : key === 'watermark' ? { text: t('pdf.wmDefault'), color: '#6b7280', opacity: 18, size: 80, angle: 45, tile: false } : { head: ['', '', ''], foot: ['', '{n} / {total}', ''], size: 10, margin: 28, color: '#444444', start: 1, skipFirst: false };
    else if (/^(head|foot)\d$/.test(name)) { const part = name.slice(0, 4); marks[key] = { ...marks[key], [part]: marks[key][part].map((x, i) => (i === Number(name[4]) ? value : x)) }; } else marks[key] = { ...marks[key], [name]: value };
    this.commit({ marks: marks.watermark || marks.lines ? marks : null }, { key: `marks:${key}:${name}` });
    if (!live) this.refresh();
  }

  // ───────────────────────── finding

  async search(value) {
    const said = value.trim().toLowerCase();
    const find = { text: value, hits: [], at: -1 };
    this.find = find;
    if (said) await showFonts();
    if (said) for (const page of this.s.pages) {
      const own = page.items.filter((x) => x.type === 'text').map((x) => ({ text: x.text, face: x.font, box: itemBox(x) }));
      for (const l of [...(await this.linesOf(page, false)).texts, ...own]) {
        const low = l.text.toLowerCase();
        const width = measure(l.face ?? 'sans', 1);
        const all = width(l.text) || 1;
        const [x, y, w, h] = l.box;
        for (let i = low.indexOf(said); i >= 0; i = low.indexOf(said, i + said.length)) find.hits.push({ page: page.id, rect: [x + (w * width(l.text.slice(0, i))) / all, y, (w * width(l.text.slice(i, i + said.length))) / all, h].map(round) });
      }
    }
    if (this.find !== find) return;
    if (find.hits.length) this.on_found(1); else { this.refresh(); this.renderBar(); if (said) this.app.notify('info', t('pdf.notFound')); }
  }
  on_found(by) {
    const { hits } = this.find;
    if (!hits.length) return;
    this.find.at = (this.find.at + Number(by) + hits.length) % hits.length;
    const hit = hits[this.find.at];
    const index = this.s.pages.findIndex((p) => p.id === hit.page);
    if (index < 0) return;
    this.go(index);
    this.view.scrollTop = this.holders.get(hit.page).el.offsetTop + boxOf(this.s.pages[index], hit.rect)[1] * this.scale - this.view.clientHeight / 3;
    this.refresh();
  }

  // ───────────────────────── saving

  /** What compose() needs from here. */
  async kit() {
    const [L, kit] = await Promise.all([writer(), fontkit()]);
    const rasterize = async (bytes, list) => {
      const doc = await openForReading(bytes);
      const out = [];
      for (const i of list) out.push(new Uint8Array(await (await blobOfCanvas(await drawPage(await doc.getPage(i + 1), 200), 'image/jpeg', 0.9)).arrayBuffer()));
      doc.loadingTask.destroy();
      return out;
    };
    return { L, fontkit: kit, fontBytes, image: async (id) => this.images.get(id), picture: (it) => this.textPicture(it), rasterize };
  }
  /** A text with letters the fonts lack, as a picture. */
  async textPicture(it) {
    const k = 4;
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(it.w * k), height: Math.ceil(it.h * k) });
    const g = canvas.getContext('2d');
    g.scale(k, k);
    if (it.bg) { g.fillStyle = it.bg; g.fillRect(0, 0, it.w, it.h); }
    g.fillStyle = it.color;
    if (it.type === 'stamp') {
      const { line, size } = layStamp(it);
      Object.assign(g, { strokeStyle: it.color, lineWidth: line, font: `${size}px PdfSansBold, sans-serif`, textAlign: 'center' });
      g.stroke(new Path2D(roundRect(line / 2, line / 2, it.w - line, it.h - line, it.h * 0.16)));
      g.fillText(it.text, it.w / 2, it.h / 2 + size * 0.35);
    } else {
      Object.assign(g, { font: `${it.size}px ${FONTS[it.font].css}, sans-serif`, textAlign: it.align });
      layText(it).lines.forEach((line, i) => g.fillText(line, { left: 0, center: it.w / 2, right: it.w }[it.align], it.size * 0.95 + i * it.size * (it.leading ?? 1.25)));
    }
    return new Uint8Array(await (await blobOfCanvas(canvas)).arrayBuffer());
  }
  async build({ only = null, step } = {}) {
    let bytes = await compose(this.s, this.sources, await this.kit(), { only, name: this.name });
    if (this.o.squeeze !== 'none') bytes = await squeeze(bytes, this.o.squeeze, (p) => step?.(p, t('pdf.squeezing')));
    const { user, owner, ...allow } = this.keys;
    if (user || owner || Object.values(allow).includes(false)) bytes = await lock(bytes, { user, owner, allow });
    return bytes;
  }
  store(content, name, type) { return saveResult(this.app, new Blob([].concat(content), { type }), name, 'document'); }
  async on_save() {
    this.endTyping();
    const { s } = this;
    let size = 0;
    const name = await this.during(t('pdf.saving'), async (step) => { const bytes = await this.build({ step }); size = bytes.length; return this.store(bytes, `${this.name}.pdf`, 'application/pdf'); });
    if (name) { this.saved = s; this.finish([name], size); }
  }
  finish(names, size = 0) {
    this.done = { path: this.app.desktop ? names[0] : null, text: names.length > 1 ? t('pdf.savedMany', { count: names.length }) : `${t('tools.saved', { name: names[0].split(/[\\/]/).pop() })}${size ? ` · ${formatBytes(size)}` : ''}` };
    this.app.notify('success', this.done.text);
    this.renderFoot();
  }
  on_reveal() { return native.invoke('reveal_path', { path: this.done.path }); }

  async on_extract() {
    this.endTyping();
    const list = this.chosen.map((p) => this.s.pages.indexOf(p));
    const name = await this.during(t('pdf.saving'), async (step) => this.store(await this.build({ only: list, step }), `${this.name}-${list.map((i) => i + 1).slice(0, 4).join('_')}.pdf`, 'application/pdf'));
    if (name) this.finish([name]);
  }
  async on_split() {
    this.endTyping();
    const { how, every, range } = this.split;
    const count = this.s.pages.length;
    let parts = [];
    if (how === 'ranges') {
      parts = range.split(/[;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => parseRange(x, count));
      if (!parts.length || parts.some((x) => !x?.length)) { this.app.notify('error', t('pdf.badRange')); return; }
    } else { const n = how === 'each' ? 1 : Math.max(1, Number(every) || 1); for (let i = 0; i < count; i += n) parts.push(Array.from({ length: Math.min(n, count - i) }, (_, k) => i + k)); }
    const names = await this.during(t('pdf.splitting'), async (step) => {
      const files = [];
      for (const [k, only] of parts.entries()) { step(k / parts.length); files.push({ name: `${this.name}-${String(k + 1).padStart(String(parts.length).length, '0')}.pdf`, bytes: await this.build({ only }) }); }
      return this.storeMany(files, 'application/pdf');
    });
    if (names) this.finish(names);
  }
  /** Several files: each of its own on the desktop, one ZIP in the browser. */
  async storeMany(files, type) {
    if (!this.app.desktop && files.length > 1) return [await this.store(zipStore(files), `${this.name}.zip`, 'application/zip')];
    const names = [];
    for (const f of files) names.push(await this.store(f.bytes, f.name, type));
    return names;
  }

  async on_convert(to) {
    this.endTyping();
    const names = await this.during(t('pdf.converting'), async (step) => {
      const only = this.marked.size ? this.chosen.map((p) => this.s.pages.indexOf(p)) : null;
      const bytes = await compose(this.s, this.sources, await this.kit(), { only, name: this.name });
      if (to === 'txt') return [await this.store(['﻿', await pdfToText(bytes, step)], `${this.name}.txt`, 'text/plain')];
      if (to === 'docx') return [await this.store(await pdfToDocx(bytes, step), `${this.name}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')];
      const type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[to];
      const files = await this.pictures(bytes, Number(this.o.dpi), type, step);
      return this.storeMany(files.map((b, i) => ({ name: `${this.name}${files.length > 1 ? `-${String(i + 1).padStart(String(files.length).length, '0')}` : ''}.${to}`, bytes: b })), type);
    });
    if (names) this.finish(names);
  }
  on_images() { return this.on_convert(this.o.imageFormat); }
  async pictures(bytes, dpi, type, step) {
    const doc = await openForReading(bytes);
    const out = [];
    for (let n = 1; n <= doc.numPages; n += 1) { step((n - 1) / doc.numPages); out.push(new Uint8Array(await (await blobOfCanvas(await drawPage(await doc.getPage(n), dpi), type, 0.92)).arrayBuffer())); }
    doc.loadingTask.destroy();
    return out;
  }
  async on_print() {
    this.endTyping();
    const html = await this.during(t('pdf.printing'), async (step) => {
      const list = await this.pictures(await compose(this.s, this.sources, await this.kit(), { name: this.name }), 150, 'image/jpeg', step);
      const url = (bytes) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(new Blob([bytes], { type: 'image/jpeg' })); });
      const out = [];
      for (const [i, bytes] of list.entries()) out.push(`<p><img src="${await url(bytes)}" alt="${i + 1}"></p>`);
      return `<!doctype html><html><head><title>${e(this.name)}</title><style>p{margin:0;break-after:page}img{display:block;margin:0 auto}</style></head><body><main>${out.join('')}</main></body></html>`;
    });
    if (html) await window.__myvideoeditorPrint.open({ html, title: this.name, url: document.baseURI });
  }
  async on_rename() {
    const answer = await this.app.popups.open('form', { title: t('pdf.fileName'), icon: 'edit', ok: t('common.ok'), okIcon: 'check', fields: [{ key: 'name', type: 'text', label: t('pdf.fileName'), value: this.name, required: true }] });
    if (answer?.name) { this.name = answer.name.trim().replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, ' '); this.render(); }
  }

  // ───────────────────────── keys

  key(event) {
    if (!this.s || this.working) return false;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    const { item } = this;
    const done = (act) => { act(); return true; };
    if (ctrl) return ({ f: () => done(() => this.$('[data-opt="find"]')?.focus()), p: () => done(() => this.run('print')), s: () => done(() => this.run('save')), '=': () => done(() => this.setZoom(this.scale * 1.2)), '+': () => done(() => this.setZoom(this.scale * 1.2)), '-': () => done(() => this.setZoom(this.scale / 1.2)), 0: () => done(() => this.setZoom('width')), d: () => done(() => this.on_copyItem()), Home: () => done(() => this.go(0)), End: () => done(() => this.go(this.s.pages.length - 1)) })[key]?.() ?? false;
    if (key === 'Escape') { if (this.mode !== 'select') this.setMode('select'); else if (this.picked) { this.picked = null; this.refresh(); } else return false; return true; }
    if (key === 'Delete' || key === 'Backspace') { if (item) return done(() => this.on_deleteItem()); if (key === 'Delete' && this.marked.size) return done(() => this.on_deletePages()); return false; }
    if (key === 'PageDown') return done(() => this.go(this.at + 1));
    if (key === 'PageUp') return done(() => this.go(this.at - 1));
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (arrow && item) { const k = event.shiftKey ? 10 : 1; return done(() => this.changeItem(item.id, moved(item, arrow[0] * k, arrow[1] * k), { key: `nudge:${item.id}` })); }
    return false;
  }

  // ───────────────────────── the page

  render() {
    if (!this.s) {
      const papers = [['a4', 'A4'], ['a3', 'A3'], ['a5', 'A5'], ['b5', 'B5'], ['letter', 'Letter'], ['legal', 'Legal'], ['fit', t('pdf.paperFit')]];
      this.frame({ stage: `${emptyState('toolPdf', t('pdf.emptyTitle'), t('pdf.emptyHint'), btn('open', 'folderOpen', t('pdf.open'), { primary: true, disabled: this.busy }))}${this.workHtml()}`,
        side: section(t('pdf.makePages'), 'pageSetup', `${row(t('pdf.paper'), select('paper', papers, this.o.paper, { glyph: 'pagePortrait' }))}<p class="tk-note">${e(t('pdf.paperNote'))}</p>`) });
      this.app.renderStatus();
      return;
    }
    const top = this.view.scrollTop;
    const off = { disabled: this.busy };
    this.frame({
      actions: `<button type="button" class="pdf-name" data-act="rename" title="${e(t('pdf.fileName'))}">${icon('edit')}<span>${e(this.name)}</span></button>${btn('add', 'pageAdd', t('pdf.add'), off)}${btn('open', 'folderOpen', t('pdf.openOther'), off)}${btn('print', 'print', t('pdf.print'), off)}${btn('close', 'close', t('pdf.close'), off)}`,
      stage: '<div class="pdf-bar"></div><div class="pdf-body"><aside class="pdf-left"></aside><div class="pdf-slot"></div></div>',
      side: '<div class="pdf-side"></div>',
      foot: '<div class="pdf-foot"></div>',
    });
    this.$('.pdf-slot').replaceWith(this.view);
    this.renderBar();
    this.renderThumbs(true);
    this.renderSide();
    this.renderFoot();
    this.place();
    this.view.scrollTop = top;
    showFonts().then(() => { if (this.s && !this.typing) for (const h of this.holders.values()) { const page = h.near && this.pageOf(h.id); if (page) this.drawOver(h, page); } }, () => {});
    this.app.renderStatus();
  }
  workHtml() { const { working } = this; return working ? `<div class="pdf-now"><span>${e(working.label)}</span><span class="tk-bar ${working.part === null ? 'endless' : ''}"><b style="${working.part === null ? '' : `width:${Math.round(working.part * 100)}%`}"></b></span></div>` : ''; }

  renderBar() {
    const el = this.$('.pdf-bar');
    if (!el || !this.s) return;
    const { find, zoom } = this;
    const small = { only: true, small: true };
    const steps = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].filter((z) => z !== zoom).map((z) => [z, `${z * 100}%`]);
    el.innerHTML = `<span class="pdf-modes" role="radiogroup" aria-label="${e(t('pdf.tools'))}">${MODES.map(([id, glyph]) => `<button type="button" class="pdf-mode ${this.mode === id ? 'active' : ''}" role="radio" aria-checked="${this.mode === id}" data-act="mode" data-value="${id}" title="${e(t(`pdf.hint.${id}`))}">${icon(glyph)}<span>${e(t(`pdf.mode.${id}`))}</span></button>`).join('')}</span>
      <span class="pdf-view-tools"><label class="pdf-find" title="${e(t('pdf.find'))}">${icon('search')}<input type="text" data-opt="find" value="${e(find.text)}" placeholder="${e(t('pdf.find'))}" aria-label="${e(t('pdf.find'))}" spellcheck="false"/><small>${find.text ? `${find.at + 1}/${find.hits.length}` : ''}</small></label>${btn('found', 'chevronUp', t('pdf.findBack'), { ...small, value: -1, disabled: !find.hits.length })}${btn('found', 'chevronDown', t('pdf.findNext'), { ...small, value: 1, disabled: !find.hits.length })}
      <span class="grow"></span>${btn('pageStep', 'pagePrev', t('pdf.pageBack'), { ...small, value: -1, disabled: this.at === 0 })}<span class="pdf-at">${number('pageAt', this.at + 1, { min: 1, max: this.s.pages.length, width: 52 })}<em>/ ${this.s.pages.length}</em></span>${btn('pageStep', 'pageNext', t('pdf.pageNext'), { ...small, value: 1, disabled: this.at >= this.s.pages.length - 1 })}
      ${btn('zoomStep', 'zoomOut', t('pdf.zoomOut'), { ...small, value: -1 })}${select('zoom', [['width', t('pdf.fitWidth')], ['page', t('pdf.fitPage')], ...(typeof zoom === 'number' ? [[zoom, `${Math.round(zoom * 100)}%`]] : []), ...steps], zoom, { glyph: 'zoomMenu' })}${btn('zoomStep', 'zoomIn', t('pdf.zoomIn'), { ...small, value: 1 })}</span>`;
  }
  on_pageStep(by) { this.go(this.at + Number(by)); }
  on_zoomStep(by) { this.setZoom(this.scale * (Number(by) > 0 ? 1.2 : 1 / 1.2)); }

  renderThumbs(full = false) {
    const el = this.$('.pdf-left');
    if (!el || !this.s) return;
    if (full || !el.firstChild) {
      el.innerHTML = `${this.outline?.length ? `<div class="pdf-left-tabs">${seg('left', [['pages', t('pdf.pages'), 'pdfFile'], ['outline', t('pdf.outline'), 'list']], this.left)}</div>` : ''}<div class="pdf-thumbs-list" data-scroll="thumbs"></div>`;
      el.querySelector('.pdf-thumbs-list').addEventListener('pointerdown', (event) => this.dragThumb(event));
      this.thumbWatcher?.disconnect();
      this.thumbWatcher = new IntersectionObserver((list) => { for (const x of list) { x.target.near = x.isIntersecting; if (x.isIntersecting) this.drawThumb(x.target); } }, { rootMargin: '300px 0px' });
      this.shownThumb = -1;
    }
    const list = el.querySelector('.pdf-thumbs-list');
    if (this.left === 'outline' && this.outline?.length) {
      if (list.querySelector('.pdf-outline')) return;
      this.outlineAt = [];
      const tree = (items, depth) => items.map((x) => { const n = this.outlineAt.push(x) - 1; return `<button type="button" class="pdf-outline" data-act="outline" data-value="${n}" style="padding-left:${8 + depth * 12}px" title="${e(x.title)}"><span>${e(x.title)}</span></button>${tree(x.items ?? [], depth + 1)}`; }).join('');
      list.innerHTML = tree(this.outline, 0);
      return;
    }
    const old = new Map([...list.querySelectorAll('.pdf-thumb')].map((x) => [x.dataset.page, x]));
    let before = null;
    for (const [i, page] of this.s.pages.entries()) {
      let item = old.get(page.id);
      old.delete(page.id);
      if (!item) { item = document.createElement('button'); item.type = 'button'; item.dataset.act = 'thumb'; item.dataset.page = page.id; item.innerHTML = '<span class="pdf-thumb-paper"></span><small></small>'; this.thumbWatcher.observe(item); }
      const at = before ? before.nextSibling : list.firstChild;
      if (item !== at) list.insertBefore(item, at);
      before = item;
      item.dataset.value = i;
      item.title = t('pdf.thumbTip', { n: i + 1 });
      item.setAttribute('aria-label', item.title);
      item.className = `pdf-thumb ${i === this.at ? 'now' : ''} ${this.marked.has(page.id) ? 'marked' : ''}`;
      item.lastElementChild.textContent = i + 1;
      const [w, h] = seenSize(page);
      const k = 112 / Math.max(w, h * 0.8);
      Object.assign(item.firstElementChild.style, { width: `${Math.round(w * k)}px`, height: `${Math.round(h * k)}px` });
      if (item.wanted !== page) { item.wanted = page; if (item.near) this.drawThumb(item); }
    }
    for (const item of old.values()) { this.thumbWatcher.unobserve(item); item.remove(); }
    const now = list.querySelector('.pdf-thumb.now');
    if (now && this.shownThumb !== this.at) { this.shownThumb = this.at; const [a, b] = [now.offsetTop, now.offsetTop + now.offsetHeight]; if (a < list.scrollTop) list.scrollTop = a - 8; else if (b > list.scrollTop + list.clientHeight) list.scrollTop = b - list.clientHeight + 8; }
  }
  async drawThumb(item) {
    const page = item.wanted;
    const key = JSON.stringify([page.n, page.src, page.rot, page.crop, page.cuts.map((c) => c.n), page.pictureCuts]);
    const paper = item.firstElementChild;
    const [w, h] = seenSize(page);
    try {
      if (item.drawn !== key) {
        const from = await this.readPageOf(page);
        if (item.wanted !== page) return;
        const k = (112 / Math.max(w, h * 0.8)) * Math.min(2, window.devicePixelRatio || 1);
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
        if (from) await from.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: this.viewportOf(from, page, k) }).promise;
        Object.assign(item, { drawn: key, canvas });
      }
    } catch { /* the large page says what is wrong */ }
    if (item.wanted !== page) return;
    paper.replaceChildren(...(item.canvas ? [item.canvas] : []));
    if (page.items.length || page.covers.length) paper.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${round(w)} ${round(h)}" class="pdf-svg"><g transform="matrix(${seenMatrix(page).map(round)})">${this.coverSvg(page)}${page.items.map((it) => itemSvg(it, this.urlOfImage)).join('').replace(/data-item="/g, 'data-of="')}</g></svg>`);
  }
  async on_outline(n) {
    const [first, { doc }] = [...this.sources.entries()][0];
    const { dest, url } = this.outlineAt[Number(n)];
    if (url) { native.openExternal(url); return; }
    const to = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!to?.[0]) return;
    const index = typeof to[0] === 'number' ? to[0] : await doc.getPageIndex(to[0]);
    const at = this.s.pages.findIndex((p) => p.src === first && p.n === index);
    if (at >= 0) this.go(at);
  }

  renderFoot() {
    const el = this.$('.pdf-foot');
    if (!el) return;
    const done = this.done && !this.working ? `<span class="pdf-done">${icon('check')}<span>${e(this.done.text)}</span></span>${this.done.path ? btn('reveal', 'folder', t('tools.reveal'), { small: true }) : ''}` : '';
    el.innerHTML = `${this.workHtml()}${done}<span class="grow"></span>${btn('save', 'save', t('pdf.save'), { primary: true, disabled: this.busy })}`;
  }
  renderSide() {
    const el = this.$('.pdf-side');
    if (!el || !this.s) return;
    const folds = new Map([...el.querySelectorAll('details[data-section]')].map((x) => [x.dataset.section, x.open]));
    el.innerHTML = sideHtml(this);
    for (const x of el.querySelectorAll('details[data-section]')) if (folds.has(x.dataset.section)) x.open = folds.get(x.dataset.section);
    this.signPad();
  }

  destroy() { this.endTyping(false); this.forget(); super.destroy(); }
}
