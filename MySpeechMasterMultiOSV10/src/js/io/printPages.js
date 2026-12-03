// The printed sheets as DOM (package print): the print window's preview, the print view that
// the Windows webview / the browser prints, and the web PDF all draw from these. Pages are laid out in mm
// (printSetup.js) and drawn in CSS px at 96 dpi; everything is inline-styled so a sheet can also
// be serialised into an SVG picture (web PDF).
import { notesHtml, splitRichNotes, notesRich, notesBodyOf } from '../textmore/notesRender.js';   // package textmore: rich notes pages
import { plainText, titleElement } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import {
  PX_PER_MM as P, HF_BAND, paperMm, marginsMm, contentBox, placeSlide, nUpLayout, handoutGrid, gridCells,
  formatDate, fillFields, hfApplies, colorFilter, splitToFit,
} from './printSetup.js';
import { notesLayout, drawMasterPage } from './printMasters.js';   // package master: notes / handout masters

const FONT = "'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif";
const DRAFT_CSS = '.pp-draft .slide *{filter:none!important;box-shadow:none!important;text-shadow:none!important;backdrop-filter:none!important}';

/**
 * opt: { document, mediaUrl(id), lang, title, now: Date, labels: { comments, slide, notes } }
 * → { sheets: [element], pages: number of logical pages, sheet: { w, h } mm, page: { w, h } mm }
 */
export function buildSheets(d, setup, slides, opt = {}) {
  const doc = opt.document || document;
  const sheet = paperMm(setup, d.size);
  const { page, cells } = nUpLayout(setup.nup, sheet, setup.nupOrder);
  const pages = buildPages(d, setup, slides, page, { ...opt, document: doc });
  return { sheets: composeSheets(doc, setup, pages, sheet, cells), pages: pages.length, sheet, page };
}

/** Logical pages → sheets: n per sheet in their cells, colour mode, reverse order. */
export function composeSheets(doc, setup, pages, sheet, cells = nUpLayout(setup.nup, sheet, setup.nupOrder).cells) {
  const sheets = [];
  const filter = colorFilter(setup.color);
  if (setup.nup === 1) {
    for (const p of pages) { p.classList.add('pp-page'); sheets.push(p); }
  } else {
    for (let i = 0; i < pages.length; i += setup.nup) {
      const s = mkBox(doc, sheet);
      s.className = 'pp-page pp-nup';
      pages.slice(i, i + setup.nup).forEach((p, j) => {
        const c = cells[j];
        p.style.position = 'absolute';
        p.style.left = `${c.px * P}px`; p.style.top = `${c.py * P}px`;
        p.style.transformOrigin = '0 0'; p.style.transform = `scale(${c.k})`;
        p.style.outline = `${1 / c.k}px solid #c8c8c8`;
        s.appendChild(p);
      });
      sheets.push(s);
    }
  }
  sheets.forEach((s, i) => {
    s.dataset.sheet = String(i + 1);
    if (filter) s.style.filter = filter;
  });
  if (setup.reverse) sheets.reverse();
  return sheets;
}

export function mkBox(doc, mm) {
  const el = doc.createElement('div');
  el.style.cssText = `width:${mm.w * P}px;height:${mm.h * P}px;position:relative;overflow:hidden;background:#fff;color:#111;font-family:${FONT};box-sizing:border-box`;
  return el;
}

/** One slide drawn into rect (mm) of page p, with the job's ink / background / comment options. */
function drawSlide(doc, d, setup, p, s, r, opt, frame = setup.frame) {
  const src = setup.ink ? s : { ...s, elements: s.elements.filter((e) => !e.ink) };
  const el = renderSlide(src, d, { mode: 'print', mediaUrl: opt.mediaUrl || (() => ''), colorMode: setup.color !== 'color' ? setup.color : null });   // colorMode: package designfile — per-object grayscale settings
  if (!setup.background) {
    el.style.background = '#fff';
    el.querySelector('.slide-master')?.remove();
  }
  if (setup.comments) {
    (s.comments || []).forEach((c, i) => {
      let x = c.x ?? 0, y = c.y ?? 0;
      if (c.target) { const t = s.elements.find((e) => e.id === c.target); if (t) { x = t.x + t.w; y = t.y; } }
      const m = doc.createElement('div');
      m.className = 'pp-comment-mark';
      m.style.cssText = `position:absolute;left:${x}px;top:${y}px;min-width:26px;height:22px;padding:0 4px;box-sizing:border-box;background:#f59e0b;color:#111;font:700 13px/22px ${FONT};text-align:center;border-radius:4px 4px 4px 0;z-index:9`;
      m.textContent = String(i + 1);
      el.appendChild(m);
    });
  }
  const k = (r.w * P) / d.size.w;
  const box = doc.createElement('div');
  box.className = 'pp-slide';
  box.style.cssText = `position:absolute;left:${r.x * P}px;top:${r.y * P}px;width:${r.w * P}px;height:${r.h * P}px;overflow:hidden;${frame ? 'outline:1px solid #777;' : ''}`;
  el.style.transformOrigin = '0 0';
  el.style.transform = `scale(${k})`;
  box.appendChild(el);
  p.appendChild(box);
  return r;
}

/** Margins, header / footer bands and the printable box of a page (mm) for a kind of page. */
export function pageFrame(setup, pageMm, what, { now = new Date(), lang = 'en' } = {}) {
  const margins = marginsMm(setup, pageMm);
  const hf = hfApplies(setup, what);
  const top = setup.pageNum && setup.pageNumPos.startsWith('t');
  const dateText = setup.hfDate ? (setup.dateMode === 'fixed' ? setup.dateFixed : formatDate(now, setup.dateFormat, lang)) : '';
  const headerBand = hf && (setup.header || dateText || top) ? HF_BAND : 0;
  const footerBand = hf && (setup.footer || (setup.pageNum && !top)) ? HF_BAND : 0;
  return { margins, hf, dateText, box: contentBox(pageMm, margins, { headerBand, footerBand }) };
}

/** An empty logical page. */
export function newPageEl(doc, pageMm, setup) {
  const p = mkBox(doc, pageMm);
  p.classList.add('pp-logical');
  if (!setup.highQuality) {
    p.classList.add('pp-draft');
    const st = doc.createElement('style'); st.textContent = DRAFT_CSS; p.appendChild(st);
  }
  return p;
}

/** Measures how much plain text fits: a hidden box of the given width (px) and CSS in doc. */
function textFitter(doc, widthPx, css) {
  const m = doc.createElement('div');
  m.style.cssText = `position:fixed;left:-30000px;top:0;visibility:hidden;width:${widthPx}px;${css}`;
  (doc.body || doc.documentElement).appendChild(m);
  return { fits: (text, h) => { m.textContent = text; return m.scrollHeight <= h + 0.5; }, done: () => m.remove() };
}

function buildPages(d, setup, slides, pageMm, opt) {
  const doc = opt.document;
  const L = opt.labels || {};
  const { margins, box } = pageFrame(setup, pageMm, setup.what, opt);
  const nat = { w: d.size.w / P, h: d.size.h / P };
  const pages = [];
  const newPage = () => { const p = newPageEl(doc, pageMm, setup); pages.push(p); return p; };
  const commentPages = (s, n) => {
    if (!setup.comments || !s.comments?.length) return;
    const items = [];
    s.comments.forEach((c, i) => {
      items.push({ lv: 0, head: `${i + 1}. ${c.author || ''}${c.time ? ` — ${new Date(c.time).toLocaleString(opt.lang === 'ko' ? 'ko-KR' : 'en-US')}` : ''}`, text: c.text || '' });
      for (const r of c.replies || []) items.push({ lv: 1, head: r.author || '', text: r.text || '' });
    });
    const lh = 18, avail = box.h * P - 34;
    let p = null, y = 0;
    for (const it of items) {
      const lines = 1 + String(it.text).split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / 95)), 0);
      if (!p || y + lines * lh > avail) {
        p = newPage();
        const h = doc.createElement('div');
        h.style.cssText = `position:absolute;left:${box.x * P}px;top:${box.y * P}px;right:${margins.right * P}px;font:700 15px/22px ${FONT};border-bottom:1px solid #999`;
        h.textContent = `${L.comments || 'Comments'} — ${L.slide || 'Slide'} ${n}`;
        p.appendChild(h);
        y = 0;
      }
      const e = doc.createElement('div');
      e.className = 'pp-comment';
      e.style.cssText = `position:absolute;left:${(box.x + it.lv * 8) * P}px;right:${margins.right * P}px;top:${box.y * P + 30 + y}px;font:12px/${lh}px ${FONT};white-space:pre-wrap`;
      e.innerHTML = '<b></b><div></div>';
      e.firstChild.textContent = it.head;
      e.lastChild.textContent = it.text;
      p.appendChild(e);
      y += lines * lh + 6;
    }
  };
  const numberOf = (s) => d.slides.indexOf(s) + 1;

  if (setup.what === 'slides') {
    for (const s of slides) {
      const p = newPage();
      drawSlide(doc, d, setup, p, s, placeSlide(box, nat, setup), opt);
      commentPages(s, numberOf(s));
    }
  } else if (setup.what === 'notes') {
    // long notes go on to further pages (the slide picture only on the first)
    // package master: slide picture, notes box and text style from the notes master (doc.notesMaster)
    const nl = notesLayout(d, box, setup.notesFont);
    const nb = nl.body || { x: box.x, w: box.w };
    const css = nl.font ? `font-family:${nl.font.family};font-size:${nl.font.size}pt;color:${nl.font.color};line-height:1.45;white-space:pre-wrap;word-break:break-word`
      : `font-family:${FONT};font-size:${setup.notesFont}pt;line-height:1.45;white-space:pre-wrap;word-break:break-word`;
    const fitter = textFitter(doc, nb.w * P, css);
    const fitterFull = textFitter(doc, box.w * P, css);   // package master: continuation pages use the whole width
    try {
      for (const s of slides) {
        let p = newPage();
        const top2 = nl.slide || { x: box.x, y: box.y, w: box.w, h: box.h * 0.46 };
        const r = nl.slide === null ? { x: box.x, y: box.y, w: 0, h: -6 } : drawSlide(doc, d, setup, p, s, placeSlide(top2, nat, { center: true }), opt);
        const y0 = nl.body ? nl.body.y : r.y + r.h + 6;
        const first = Math.max(0, nl.body ? nl.body.h : box.y + box.h - y0) * P, full = box.h * P;
        drawMasterPage(doc, d, 'notes', p, box, { number: numberOf(s), now: opt.now, lang: opt.lang, mediaUrl: opt.mediaUrl });
        // package textmore: formatted notes split by paragraph, plain notes as before
        const rich = notesRich(s) ? splitRichNotes(doc, notesBodyOf(s), nb.w * P, css, first, full, d.theme) : null;
        const parts = rich || splitToFit(s.notes || '', (text, i) => (i === 0 ? fitter : fitterFull).fits(text, i === 0 ? first : full));
        parts.forEach((part, i) => {
          if (i > 0) { p = newPage(); p.classList.add('pp-notes-cont'); }
          const n = doc.createElement('div');
          n.className = 'pp-notes';
          const y = i === 0 ? y0 : box.y;
          n.style.cssText = `position:absolute;left:${(i === 0 ? nb.x : box.x) * P}px;width:${(i === 0 ? nb.w : box.w) * P}px;top:${y * P}px;height:${(i === 0 ? first : full)}px;overflow:hidden;${css}`;
          if (rich) n.innerHTML = notesHtml({ paragraphs: part }, { theme: d.theme }); else n.textContent = part;
          p.appendChild(n);
        });
        commentPages(s, numberOf(s));
      }
    } finally { fitter.done(); fitterFull.done(); }
  } else if (setup.what === 'handouts') {
    const per = setup.perPage;
    const grid = handoutGrid(per, box);
    const gap = 6;
    const cells = gridCells(box, grid, setup.handoutOrder, gap);
    for (let i = 0; i < Math.max(1, slides.length); i += per) {
      const p = newPage();
      drawMasterPage(doc, d, 'handout', p, box, { number: i / per + 1, now: opt.now, lang: opt.lang, mediaUrl: opt.mediaUrl });   // package master
      slides.slice(i, i + per).forEach((s, j) => {
        const c = cells[j];
        const area = grid.lines ? { x: c.x, y: c.y, w: c.w * 0.48, h: c.h } : c;
        let r = placeSlide(area, nat, { center: true });
        if (setup.placement === 'top') r = { ...r, y: area.y };
        drawSlide(doc, d, setup, p, s, r, opt, true);
        if (grid.lines) {
          const x0 = c.x + c.w * 0.48 + 6, step = 8;
          for (let y = r.y + step; y <= r.y + Math.max(r.h, c.h * 0.9); y += step) {
            const ln = doc.createElement('div');
            ln.className = 'pp-line';
            ln.style.cssText = `position:absolute;left:${x0 * P}px;width:${(c.x + c.w - x0) * P}px;top:${y * P}px;border-bottom:1px solid #9a9a9a`;
            p.appendChild(ln);
          }
        }
      });
    }
  } else {
    const lines = [];
    slides.forEach((s) => {
      const title = titleElement(s);
      lines.push({ b: true, txt: `${numberOf(s)}. ${title ? plainText(title.text) : ''}` });
      if (setup.outlineLevel === 'titles') return;
      for (const e of s.elements) {
        if (!e.text || e === title) continue;
        for (const pp of e.text.paragraphs) { const tx = pp.runs.map((r) => r.text).join(''); if (tx.trim()) lines.push({ lv: (pp.level || 0) + 1, txt: tx }); }
      }
    });
    const lh = 22;
    const per = Math.max(1, Math.floor((box.h * P) / lh));
    for (let i = 0; i < Math.max(1, lines.length); i += per) {
      const p = newPage();
      const b = doc.createElement('div');
      b.className = 'pp-outline';
      b.style.cssText = `position:absolute;left:${box.x * P}px;top:${box.y * P}px;width:${box.w * P}px;font:14px/${lh}px ${FONT}`;
      for (const l of lines.slice(i, i + per)) {
        const r = doc.createElement('div');
        r.style.cssText = `${l.b ? 'font-weight:700' : `padding-left:${l.lv * 18}px`};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:${lh}px`;
        r.textContent = `${l.b ? '' : '• '}${l.txt}`;
        b.appendChild(r);
      }
      p.appendChild(b);
    }
  }

  decoratePages(doc, setup, pages, pageMm, setup.what, { ...opt, title: opt.title ?? d.title ?? '' });
  return pages;
}

/** Header, footer, page numbers and watermark on every page (numbered 1…n in this order). */
export function decoratePages(doc, setup, pages, pageMm, what, opt = {}) {
  const { margins, hf, dateText } = pageFrame(setup, pageMm, what, opt);
  const total = pages.length;
  pages.forEach((p, i) => {
    const f = { title: opt.title ?? '', page: i + 1, pages: total, date: dateText };
    if (hf) {
      const slots = { t: ['', '', ''], b: ['', '', ''] };
      const put = (band, col, text) => { if (text) slots[band][col] = slots[band][col] ? `${slots[band][col]}   ${text}` : text; };
      put('t', 0, fillFields(setup.header, f));
      put('t', 2, dateText);
      put('b', 0, fillFields(setup.footer, f));
      if (setup.pageNum) put(setup.pageNumPos[0], { l: 0, c: 1, r: 2 }[setup.pageNumPos[1]], String(i + 1));
      for (const band of ['t', 'b']) {
        if (!slots[band].some(Boolean)) continue;
        const y = band === 't' ? margins.top : pageMm.h - margins.bottom - HF_BAND;
        const row = doc.createElement('div');
        row.className = `pp-hf pp-hf-${band}`;
        row.style.cssText = `position:absolute;left:${margins.left * P}px;right:${margins.right * P}px;top:${y * P}px;height:${HF_BAND * P}px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;font:11px ${FONT};color:#555`;
        slots[band].forEach((txt, col) => {
          const c = doc.createElement('span');
          c.className = `pp-hf-${['l', 'c', 'r'][col]}`;
          c.style.cssText = `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:${['left', 'center', 'right'][col]}`;
          c.textContent = txt;
          row.appendChild(c);
        });
        p.appendChild(row);
      }
    }
    if (setup.watermark) {
      const w = doc.createElement('div');
      w.className = 'pp-watermark';
      const ang = -Math.atan2(pageMm.h, pageMm.w) * 180 / Math.PI;
      const size = Math.min(pageMm.w, pageMm.h) * P / Math.max(4, setup.watermark.length * 0.55);
      w.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(${ang}deg);font:700 ${Math.min(size, pageMm.h * P / 4)}px ${FONT};color:rgba(0,0,0,.12);white-space:nowrap;pointer-events:none;z-index:20`;
      w.textContent = setup.watermark;
      p.appendChild(w);
    }
  });
}
