// Ways of looking at a PDF: page layouts, presentation, reading mode, paper colour, a second view of
// the same file beside the first, reading aloud, back and forward, following links and button actions.
import { uiZoom } from '../uizoom.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { speak } from '../editor/readaloud.js';
import { confirmDialog } from '../ui/dialog.js';

const PT = 96 / 72;

/** A second view of the same document: its pages drawn as they come into sight, with a zoom of its own. */
class SplitPane {
  constructor(editor, { onClose }) {
    this.ed = editor;
    this.zoom = 1;
    this.drawn = new Map(); // page → zoom and edit count its picture was made at
    this.onClose = onClose;
    this.el = document.createElement('div');
    this.el.className = 'pdf-split';
    this.el.innerHTML = `<div class="pdf-split-bar"><button type="button" class="icon-button" data-split="out">${icon('zoomOut')}</button><output>100%</output><button type="button" class="icon-button" data-split="in">${icon('zoomIn')}</button><button type="button" class="icon-button" data-split="fit">${icon('pdfFitWidth')}</button><span class="pdf-split-fill"></span><button type="button" class="icon-button" data-split="close">${icon('close')}</button></div><div class="pdf-split-scroll" tabindex="0"><div class="pdf-split-pages"></div></div>`;
    const tips = { out: 'cmd.zoomOut', in: 'cmd.zoomIn', fit: 'pdf.fitWidth', close: 'pdf.splitView.close' };
    for (const b of this.el.querySelectorAll('[data-split]')) { b.title = t(tips[b.dataset.split]); b.setAttribute('aria-label', b.title); }
    editor.el.append(this.el);
    editor.el.classList.add('split');
    editor.el.dataset.paper = editor.paper;
    this.el.dataset.paper = editor.paper;
    this.scroll = this.el.querySelector('.pdf-split-scroll');
    this.pages = this.el.querySelector('.pdf-split-pages');
    this.el.querySelector('.pdf-split-bar').addEventListener('click', (event) => {
      const act = event.target.closest('[data-split]')?.dataset.split;
      if (act === 'close') this.close();
      else if (act === 'fit') this.fitWidth();
      else if (act) this.setZoom(this.zoom * (act === 'in' ? 1.25 : 0.8));
    });
    this.scroll.addEventListener('scroll', () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.draw(), 50); }, { passive: true });
    this.scroll.addEventListener('wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); this.setZoom(this.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
    this.build();
    this.fitWidth();
    this.go(editor.page);
  }

  build() {
    this.drawn.clear();
    this.pages.innerHTML = this.ed.doc.pages.map((p, i) => `<div class="pdf-split-page" data-page="${i}"><img class="pdf-img" alt="" draggable="false"/></div>`).join('');
    this.size();
  }

  size() {
    this.ed.doc.pages.forEach((p, i) => { const n = this.pages.children[i]; if (n) { n.style.width = `${p.width * PT * this.zoom}px`; n.style.height = `${p.height * PT * this.zoom}px`; } });
    this.el.querySelector('output').textContent = `${Math.round(this.zoom * uiZoom() * 100)}%`;
  }

  fitWidth() { const p = this.ed.doc.pages[this.ed.page]; if (p && this.scroll.clientWidth) this.setZoom((this.scroll.clientWidth - 32) / (p.width * PT)); }

  setZoom(zoom) {
    const keep = this.zoom ? this.scroll.scrollTop / this.zoom : 0;
    this.zoom = Math.min(6, Math.max(0.1, zoom));
    this.size();
    this.scroll.scrollTop = keep * this.zoom;
    this.draw();
  }

  go(page) { const n = this.pages.children[page]; if (n) { this.scroll.scrollTop = n.offsetTop - 8; this.draw(); } }

  async draw() {
    const top = this.scroll.scrollTop - 200; const bottom = top + this.scroll.clientHeight + 400;
    for (const n of this.pages.children) {
      const i = Number(n.dataset.page);
      const key = `${this.zoom}:${this.ed.editCount ?? 0}`;
      if (n.offsetTop > bottom || n.offsetTop + n.offsetHeight < top) { if (this.drawn.size > 30 && this.drawn.delete(i)) n.firstElementChild.removeAttribute('src'); continue; }
      if (this.drawn.get(i) === key) continue;
      this.drawn.set(i, key);
      const out = await this.ed.ctx.core('pdf.render', { id: this.ed.doc.id, page: i, scale: Math.min(4, this.zoom * PT * (window.devicePixelRatio || 1)), annots: true }).catch(() => null);
      if (out && this.drawn.get(i) === key) n.firstElementChild.src = `data:image/png;base64,${out.png}`;
    }
  }

  /** The document changed. */
  refresh() { if (this.pages.children.length !== this.ed.pageCount) this.build(); else this.size(); this.draw(); }
  layout() { this.draw(); }
  close() { clearTimeout(this.timer); this.el.remove(); this.ed.el.classList.remove('split'); this.ed.split = null; this.ed.layout(); this.onClose?.(); }
}

/** The pages full screen, one at a time (two beside each other when the view shows two). */
/** Page transitions as keyframes of the stage (the file's styles; "R" is none). */
const TRANSITIONS = {
  Fade: () => [{ opacity: 0 }, { opacity: 1 }],
  Dissolve: () => [{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0)' }],
  Glitter: () => [{ opacity: 0, filter: 'contrast(3)' }, { opacity: 1, filter: 'contrast(1)' }],
  Wipe: (h) => [{ clipPath: (h.direction ?? 0) === 180 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
  Split: (h) => [{ clipPath: h.dimension === 'V' ? 'inset(0 50% 0 50%)' : 'inset(50% 0 50% 0)' }, { clipPath: 'inset(0 0 0 0)' }],
  Blinds: (h) => [{ clipPath: h.dimension === 'V' ? 'inset(0 0 0 100%)' : 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }],
  Box: (h) => [{ clipPath: h.motion === 'O' ? 'inset(50% 50% 50% 50%)' : 'inset(0 0 0 0)', opacity: h.motion === 'O' ? 1 : 0 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }],
  Fly: () => [{ transform: 'translateX(100%) scale(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }],
  Push: () => [{ transform: 'translateX(100%)' }, { transform: 'none' }],
  Cover: () => [{ transform: 'translateY(-100%)' }, { transform: 'none' }],
  Uncover: () => [{ transform: 'scale(1.08)', opacity: 0.2 }, { transform: 'none', opacity: 1 }],
};

export function present(ed, { onClose } = {}) {
  const el = document.createElement('div');
  el.className = 'pdf-present';
  el.tabIndex = -1;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', t('pdf.present'));
  el.innerHTML = `<div class="pdf-present-stage"></div><div class="pdf-present-bar"><button type="button" class="icon-button" data-go="-1">${icon('pagePrev')}</button><output></output><button type="button" class="icon-button" data-go="1">${icon('pageNext')}</button><button type="button" class="icon-button" data-go="close">${icon('close')}</button></div>`;
  const tips = { '-1': 'pdf.prevPage', 1: 'pdf.nextPage', close: 'pdf.present.end' };
  for (const b of el.querySelectorAll('[data-go]')) { b.title = t(tips[b.dataset.go]); b.setAttribute('aria-label', b.title); }
  document.body.append(el);
  let page = ed.page;
  let closed = false;
  const stage = el.querySelector('.pdf-present-stage');
  const pictures = new Map();
  // How each page comes on the screen and how long it stays, as the file says.
  let changes = new Map();
  ed.ctx.core('pdf.transitions', { id: ed.doc.id }).then((list) => { changes = new Map(list.map((x) => [x.page, x])); }).catch(() => {});
  let advance = 0;
  const picture = (i) => {
    if (!pictures.has(i)) {
      const p = ed.doc.pages[i];
      const px = window.devicePixelRatio || 1;
      const scale = Math.min(6, Math.max(0.5, Math.min((innerWidth * px) / p.width, (innerHeight * px) / p.height)));
      pictures.set(i, ed.ctx.core('pdf.render', { id: ed.doc.id, page: i, scale, annots: true }).then((o) => `data:image/png;base64,${o.png}`));
      if (pictures.size > 12) pictures.delete(pictures.keys().next().value);
    }
    return pictures.get(i);
  };
  const show = async () => {
    const list = ed.spread(page);
    const now = page;
    el.querySelector('output').textContent = `${page + 1} / ${ed.pageCount}`;
    el.dataset.page = String(page);
    const srcs = await Promise.all(list.map(picture)).catch(() => []);
    if (closed || now !== page) return;
    stage.innerHTML = srcs.map((src) => `<img alt="" draggable="false" src="${src}"/>`).join('');
    const how = changes.get(now);
    const frames = how && TRANSITIONS[how.style];
    if (frames && how.duration > 0) stage.animate(frames(how), { duration: how.duration * 1000, easing: 'ease-out' });
    clearTimeout(advance);
    if (how?.advance > 0) advance = setTimeout(() => { if (!closed && page === now) move(1); }, how.advance * 1000 + (how.duration ?? 0) * 1000);
    const next = list[list.length - 1] + 1;
    if (next < ed.pageCount) picture(next).catch(() => {});
  };
  const move = (dir) => { const l = ed.spread(page); const to = dir > 0 ? l[l.length - 1] + 1 : l[0] - 1; if (to < 0 || to >= ed.pageCount) return; page = ed.spread(to)[0]; show(); };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(advance);
    document.removeEventListener('keydown', keys, true);
    document.removeEventListener('fullscreenchange', left);
    if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
    el.remove();
    ed.go(page);
    ed.focus();
    onClose?.();
  };
  const left = () => { if (!document.fullscreenElement) close(); };
  const keys = (event) => {
    const k = event.key;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) move(1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) move(-1);
    else if (k === 'Home') { page = 0; show(); } else if (k === 'End') { page = ed.spread(ed.pageCount - 1)[0]; show(); } else if (k === 'Escape' || k === 'F5') close();
    else return;
    event.preventDefault(); event.stopPropagation();
  };
  document.addEventListener('keydown', keys, true);
  let wheel = 0;
  el.addEventListener('wheel', (event) => { if (performance.now() - wheel < 200) return; wheel = performance.now(); move(event.deltaY > 0 ? 1 : -1); }, { passive: true });
  el.addEventListener('click', (event) => {
    const go = event.target.closest('[data-go]')?.dataset.go;
    if (go === 'close') close(); else if (go) move(Number(go)); else move(event.clientX < innerWidth / 3 ? -1 : 1);
  });
  el.addEventListener('contextmenu', (event) => { event.preventDefault(); move(-1); });
  el.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', left)).catch(() => {});
  el.focus();
  show();
  return { el, close, get page() { return page; } };
}

export function viewPart(app, { ed, has, C, docName }) {
  let show = null;
  let voice = null;
  const mode = (columns, continuous) => C(...{ 'false1': ['pdf.view.single', 'pdfOnePage'], 'true1': ['pdf.view.scroll', 'pdfScrollPages'], 'false2': ['pdf.view.two', 'pdfTwoPages'], 'true2': ['pdf.view.twoScroll', 'pdfTwoScroll'] }[`${continuous}${columns}`],
    () => { const e = ed(); e.setMode({ columns, continuous }); if (!continuous) e.setZoom('page'); else if (!e.fit || e.fit === 'page') e.setZoom('width'); app.refresh(); },
    { checked: () => has() && ed().columns === columns && ed().continuous === continuous });
  const paper = (value, id, glyph) => C(id, glyph, () => { ed().setPaper(value); app.refresh(); }, { checked: () => has() && ed().paper === value });

  /** Reading mode: the text of the pages as one flowing column, its letters as large as wished. */
  async function reading() {
    const e = ed();
    if (e.reading) { e.reading.close(); return; }
    app.notify('info', t('pdf.reading.making'));
    const html = await app.core('pdf.toHtml', { id: e.doc.id, heads: true, breaks: false });
    if (e.closed) return;
    const el = document.createElement('div');
    el.className = 'pdf-reading';
    el.innerHTML = `<div class="pdf-split-bar"><button type="button" class="icon-button" data-read="smaller">${icon('fontDown')}</button><output>100%</output><button type="button" class="icon-button" data-read="bigger">${icon('fontUp')}</button><button type="button" class="icon-button" data-read="narrow">${icon('pdfNarrow')}</button><span class="pdf-split-fill"></span><button type="button" class="icon-button" data-read="close">${icon('close')}</button></div>`;
    const tips = { smaller: 'pdf.reading.smaller', bigger: 'pdf.reading.bigger', narrow: 'pdf.reading.narrow', close: 'pdf.reading.close' };
    for (const b of el.querySelectorAll('[data-read]')) { b.title = t(tips[b.dataset.read]); b.setAttribute('aria-label', b.title); }
    // The text of an untrusted file: shown without scripts, forms or addresses to load from.
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.title = t('pdf.reading');
    let size = 1; let narrow = true;
    const look = () => {
      const d = frame.contentDocument;
      if (!d?.body) return;
      let s = d.getElementById('reading-look');
      if (!s) { s = d.createElement('style'); s.id = 'reading-look'; d.head.append(s); }
      const [bg, fg] = { dark: ['#16181c', '#d8dbe0'], sepia: ['#f4ecd8', '#43382a'] }[e.paper] ?? ['#ffffff', '#1c1c1c'];
      s.textContent = `html { background: ${bg}; } body { zoom: ${size}; max-width: ${narrow ? '42em' : 'none'} !important; margin: 0 auto !important; padding: 24px 28px 64px !important; background: ${bg} !important; color: ${fg}; box-sizing: border-box; overflow-wrap: anywhere; } img, table { max-width: 100%; } img { height: auto; } ${e.paper ? `body * { color: ${fg} !important; background-color: transparent !important; }` : ''}`;
      el.querySelector('output').textContent = `${Math.round(size * 100)}%`;
    };
    frame.addEventListener('load', look);
    frame.srcdoc = html.replace(/<head>/i, '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src data:">');
    el.append(frame);
    e.el.append(el);
    e.el.classList.add('reading');
    e.reading = { el, frame, look, close: () => { el.remove(); e.el.classList.remove('reading'); e.reading = null; e.layout(); app.refresh(); } };
    el.addEventListener('click', (event) => {
      const act = event.target.closest('[data-read]')?.dataset.read;
      if (act === 'close') e.reading.close();
      if (act === 'bigger') size = Math.min(3, size + 0.1);
      if (act === 'smaller') size = Math.max(0.5, size - 0.1);
      if (act === 'narrow') narrow = !narrow;
      if (act && act !== 'close') look();
    });
    app.refresh();
  }

  /** Reads from the selection, or from this page on to the end; the paragraph read is marked on the page. */
  async function readAloud() {
    if (voice) { voice.stop(); return; }
    const e = ed();
    if (!globalThis.speechSynthesis) { app.notify('warning', t('pdf.readAloud.none')); return; }
    const chosen = ed().selectedText().trim();
    let stopped = false;
    let part = null;
    const mark = (page, rect) => {
      e.el.querySelectorAll('.pdf-speaking').forEach((n) => n.remove());
      const svg = rect && e.pagesEl.children[page]?.querySelector('.pdf-annots');
      if (!svg) return;
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('class', 'pdf-speaking');
      ['x', 'y', 'width', 'height'].forEach((k, i) => r.setAttribute(k, rect[i]));
      svg.append(r);
    };
    const end = () => { stopped = true; voice = null; mark(0, null); app.refresh(); };
    voice = { stop: () => { stopped = true; part?.stop(); end(); } };
    app.refresh();
    if (chosen) { part = speak([{ text: chosen }], { lang: getLanguage(), onDone: end }); return; }
    let said = false;
    for (let p = e.page; p < e.pageCount && !stopped && !e.closed; p += 1) {
      const paras = await app.core('pdf.paragraphs', { id: e.doc.id, page: p }).catch(() => []);
      for (const para of paras) {
        const text = para.runs.map((r) => r.text).join('').trim();
        if (!text || stopped || e.closed) continue;
        said = true;
        if (e.page !== p) e.go(p);
        mark(p, para.rect);
        await new Promise((done) => { part = speak([{ text }], { lang: getLanguage(), onDone: done }); });
      }
    }
    if (!said && !stopped) app.notify('info', t('pdf.readAloud.nothing'));
    if (!stopped) end();
  }

  /** What a link leads to: a page of this file, or an address (asked about before it is opened). */
  async function followLink(e, a) {
    if (a.dest !== undefined && a.dest !== null && !a.uri) { e.go(a.dest); return; }
    if (!a.uri) return;
    await openAddress(a.uri);
  }
  async function openAddress(uri) {
    if (!/^(https?|mailto|tel):/i.test(uri)) { app.notify('warning', t('pdf.link.refused', { url: uri.slice(0, 120) })); return; }
    if (await confirmDialog({ title: t('pdf.link.open'), message: t('pdf.link.openAsk'), detail: uri.slice(0, 400), icon: 'pdfLink', yes: t('pdf.link.open') }) === 'yes') app.openLink(uri);
  }

  /** A push button of a form was pressed. */
  async function fieldAction(e, f) {
    const a = f.action ?? {};
    const go = { next: e.page + 1, prev: e.page - 1, first: 0, last: e.pageCount - 1, page: a.page }[a.kind];
    if (go !== undefined) { if (go !== null) e.go(Math.max(0, Math.min(e.pageCount - 1, go))); return; }
    if (a.kind === 'url') { await openAddress(a.url); return; }
    if (a.kind === 'print') { app.print(); return; }
    if (a.kind === 'reset') {
      const listed = a.fields ?? [];
      const names = !listed.length ? undefined : a.except ? e.fields.map((x) => x.name).filter((n) => !listed.includes(n)) : listed;
      await e.edit('resetForm', [{ op: 'resetFields', names }]);
      return;
    }
    if (a.kind === 'submit') {
      // Nothing is sent from here: the person gets the data as a file and the address it was meant for.
      const yes = await confirmDialog({ title: t('pdf.submit'), message: t('pdf.submit.ask'), detail: a.url || '', icon: 'pdfExportData', yes: t('pdf.submit.save') });
      if (yes === 'yes') app.run('pdf.exportData');
      return;
    }
    app.notify('info', t(a.kind === 'script' ? 'pdf.action.script' : 'pdf.action.unknown'));
  }

  const toggleSplit = () => {
    const e = ed();
    if (e.split) { e.split.close(); return; }
    e.split = new SplitPane(e, { onClose: () => app.refresh() });
    e.layout();
    app.refresh();
  };

  return {
    commands: {
      'pdf.view.single': mode(1, false), 'pdf.view.scroll': mode(1, true), 'pdf.view.two': mode(2, false), 'pdf.view.twoScroll': mode(2, true),
      'pdf.view.cover': C('pdf.view.cover', 'pdfCover', () => { const e = ed(); e.setMode({ cover: !e.cover, columns: 2 }); app.refresh(); }, { checked: () => has() && ed().cover && ed().columns === 2 }),
      'pdf.present': C('pdf.present', 'slPlay', () => { show?.close(); show = present(ed(), { onClose: () => { show = null; } }); }, { key: 'F5' }),
      'pdf.reading': C('pdf.reading', 'pdfReading', reading, { checked: () => has() && Boolean(ed().reading) }),
      'pdf.splitView': C('pdf.splitView', 'pdfSplitView', toggleSplit, { checked: () => has() && Boolean(ed().split) }),
      'pdf.readAloud': C('pdf.readAloud', 'readAloud', readAloud, { checked: () => Boolean(voice) }),
      'pdf.paper.white': paper('', 'pdf.paper.white', 'pdfPaperWhite'), 'pdf.paper.sepia': paper('sepia', 'pdf.paper.sepia', 'pdfPaperSepia'), 'pdf.paper.dark': paper('dark', 'pdf.paper.dark', 'pdfPaperDark'),
      'pdf.back': C('pdf.back', 'pdfBack', () => ed().goBack(), { key: 'Alt+ArrowLeft', enabled: () => has() && Boolean(ed().back?.length) }),
      'pdf.forth': C('pdf.forth', 'pdfForth', () => ed().goForth(), { key: 'Alt+ArrowRight', enabled: () => has() && Boolean(ed().forth?.length) }),
    },
    hooks: { followLink, fieldAction },
    closed: () => { voice?.stop(); show?.close(); },
    docName,
    escapeHtml,
  };
}

/** How the file asks to be opened (its page layout, first page and zoom), applied to a new editor. */
export function applyOpening(e) {
  const o = e.doc.opening;
  if (!o) return;
  const layout = { SinglePage: [1, false], OneColumn: [1, true], TwoColumnLeft: [2, true], TwoColumnRight: [2, true, true], TwoPageLeft: [2, false], TwoPageRight: [2, false, true] }[o.layout];
  if (layout) e.setMode({ columns: layout[0], continuous: layout[1], cover: Boolean(layout[2]) });
  if (o.zoom === 'fit') e.setZoom('page'); else if (typeof o.zoom === 'number' && o.zoom > 0) e.setZoom(o.zoom / uiZoom()); else if (layout && !layout[1]) e.setZoom('page');
  if (o.page > 0 && o.page < e.pageCount) e.scrollToPage(o.page, false);
}
