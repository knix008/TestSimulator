// The document's pages for the printer exactly as the editor shows them: laid out once more out of
// sight, then every page cut out on its own: its paper (colour, picture, master page, border,
// watermark, headers, footers, page numbers), the lines under the text and the blocks that stand on
// it, with the style rules they use. The print window shows and prints the result (ui/printwindow.js).
import { DocView } from './docview.js';
import { FRAG } from './fragments.js';

const pictures = (el) => Promise.all([...el.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }))));
const r2 = (v) => Math.round(v * 100) / 100;

/** How far a block reaches down the page stack, with what floats out of it and its lines in other columns: [top, bottom] in px. */
function extent(el, origin) {
  let [top, bottom] = [Infinity, -Infinity];
  for (const part of [el, ...el.querySelectorAll(`img, table, .shape, .math, [data-wrap], [${FRAG}]`)]) for (const r of part.getClientRects()) if (r.width || r.height) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
  return top === Infinity ? null : [top - origin, bottom - origin];
}

/** The style rules something under `root` uses, with the values of the variables in them. */
function stylesFor(root) {
  const uses = (selector) => {
    const plain = selector.replace(/::[\w-]+(\([^)]*\))?|:(hover|active|focus(-within|-visible)?|marker|before|after|first-letter)\b/g, '');
    if (/^\s*(html|body|:root)\b/.test(plain) || /#app\b/.test(plain)) return false;
    try { return Boolean(root.querySelector(plain.split(',').map((s) => s.trim() || '*').join(','))); } catch { return false; }
  };
  const read = (rules) => [...rules].map((rule) => {
    if (rule.selectorText !== undefined) return uses(rule.selectorText) ? rule.cssText : '';
    if (rule.media) { if (!/print/.test(rule.media.mediaText) && !matchMedia(rule.media.mediaText).matches) return ''; const inner = read(rule.cssRules); return inner && `@media ${rule.media.mediaText} { ${inner} }`; }
    if (rule.cssRules && /^@(supports|layer|container)/.test(rule.cssText)) return read(rule.cssRules);
    return '';
  }).filter(Boolean).join('\n');
  const css = [...document.styleSheets].map((sheet) => { try { return read(sheet.cssRules); } catch { return ''; } }).join('\n');
  const cs = getComputedStyle(document.body);
  const names = new Set([...(css + root.innerHTML).matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const vars = [...names].map((n) => [n, cs.getPropertyValue(n).trim()]).filter(([, v]) => v).map(([n, v]) => `${n}: ${v};`).join(' ');
  return `.pd-root { ${vars} font-family: ${cs.fontFamily}; font-size: ${cs.fontSize}; line-height: ${cs.lineHeight}; color: #000; }\n${css}`;
}

const CSS = `.pd-root.pdf-pages { position: static !important; display: block !important; width: auto !important; height: auto !important; }
body { margin: 0 !important; padding: 0 !important; max-width: none !important; background: #fff; }
.pd-page { position: relative; overflow: hidden; break-after: page; break-inside: avoid; }
.pd-page:last-child { break-after: auto; }
.pd-page .doc-scroll, .pd-page .doc-zoom { display: contents; }
.pd-page .page-stack { position: absolute !important; margin: 0 !important; transform: none !important; }
.pd-page .sheet { box-shadow: none !important; outline: 0 !important; border: 0 !important; }
.pd-page .flow, .pd-page .doc-body, .pd-page .doc-notes { user-select: auto; }
.pd-page .field { background: none !important; }`;

/**
 * `model` as pages for the print window: { kind, html, title, page, pages }. `core`: the core's call;
 * `refresh(view)` brings the contents lists up to date; `mark(view)`: what is drawn over the text (comments).
 */
export async function printedPages(model, { core, settings = {}, name = '', refresh = null, css = '' }) {
  const parts = await core('toEditor', { doc: model });
  const host = document.createElement('div');
  host.className = settings.markupPrint ? 'pdf-pages with-comments' : 'pdf-pages';
  host.inert = true;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  const view = new DocView(host, { settings: () => settings, name: () => name, whole: true });
  try {
    view.load(model, parts);
    // (Laid out again only when a picture or a font came late: a long table takes many seconds.)
    const late = document.fonts?.status === 'loading' || [...view.stack.querySelectorAll('img')].some((img) => !img.complete);
    await Promise.all([pictures(view.stack), document.fonts?.ready]);
    if (late) view.layout(); else view.layoutIfNeeded();
    if (refresh?.(view)) view.layout();
    for (const el of [view.body, view.notes]) el.removeAttribute('contenteditable');
    const origin = view.stack.getBoundingClientRect();
    // (The notes one by one: each stands at the foot of its page, or after the text.)
    const noteLayers = view.notesWrap.hidden ? [] : [...view.notes.children].map((note) => [view.notes, [note]]);
    if (noteLayers.length) noteLayers.unshift([view.notesWrap, [view.notesWrap.querySelector('.notes-rule')]]);
    const layers = [[view.body, [...view.body.children]], ...noteLayers]
      .map(([root, blocks]) => ({ root, blocks, at: blocks.map((b) => extent(b, origin.top)), seen: blocks.map((b) => b.getClientRects()[0]) }));
    const under = [...view.under.children].map((el) => [el, extent(el, origin.top)]);
    const flowWas = view.flow.getBoundingClientRect();
    // All is measured: without the long text on show the browser has only one page at a time to work out.
    view.el.style.display = 'none';
    const out = [];
    const sizes = new Map();
    for (const [i, box] of view.boxes.entries()) {
      const [from, to] = [box.top, box.top + box.p.height];
      const on = (e) => e && e[0] < to - 0.5 && e[1] > from + 0.5;
      const size = `${r2(box.p.width * 25.4 / 96)}mm ${r2(box.p.height * 25.4 / 96)}mm`;
      if (!sizes.has(size)) sizes.set(size, `pd${sizes.size}`);
      const page = document.createElement('section');
      page.className = 'pd-page';
      // (A hair less than the paper, or a rounded size would start an empty page.)
      page.style.cssText = `position:relative;width:${r2(box.p.width)}px;height:${r2(box.p.height - 0.5)}px;page:${sizes.get(size)}`;
      const scroll = view.el.cloneNode(false);
      const zoom = view.zoomBox.cloneNode(false);
      const stack = view.stack.cloneNode(false);
      // (As in the print window, or the copies would be measured with the editor's own margins.)
      scroll.style.display = zoom.style.display = 'contents';
      Object.assign(stack.style, { position: 'absolute', margin: '0', transform: 'none' });
      page.append(scroll);
      scroll.append(zoom);
      zoom.append(stack);
      stack.style.left = `${r2(-(box.p.x || 0))}px`;
      stack.style.top = `${r2(-from)}px`;
      const sheets = view.sheets.cloneNode(false);
      sheets.append(...[...view.sheets.children].filter((s) => Number(s.dataset.page) === i).map((s) => s.cloneNode(true)));
      const lines = view.under.cloneNode(false);
      lines.append(...under.filter(([, e]) => on(e)).map(([el]) => el.cloneNode(true)));
      stack.append(sheets, lines);
      const fits = [];
      for (const { root, blocks, at, seen } of layers) {
        const shown = at.map((e, k) => (on(e) ? k : -1)).filter((k) => k >= 0);
        if (!shown.length) continue;
        const flow = view.flow.cloneNode(false);
        flow.style.position = 'absolute';
        const copies = blocks.slice(shown[0], shown.at(-1) + 1).map((b) => b.cloneNode(true));
        if (root === view.body) { const body = root.cloneNode(false); body.style.minHeight = '0'; body.append(...copies); flow.append(body); } else {
          const wrap = view.notesWrap.cloneNode(false);
          if (root === view.notesWrap) wrap.append(...copies); else { const list = root.cloneNode(false); list.append(...copies); wrap.append(list); }
          flow.append(wrap);
        }
        stack.append(flow);
        // The first block that can be seen there tells how far the copy has to be moved.
        const lead = shown.find((k) => seen[k]) - shown[0];
        fits.push([flow, copies[lead], seen[shown[0] + lead]]);
      }
      host.append(page);
      const place = page.getBoundingClientRect();
      for (const [flow, copy, was] of fits) {
        flow.style.left = '0px';
        flow.style.top = '0px';
        flow.style.margin = '0';
        flow.style.width = `${r2(flowWas.width)}px`;
        const now = copy.getClientRects()[0];
        flow.style.left = `${r2(was.left - origin.left - (box.p.x || 0) - (now.left - place.left))}px`;
        flow.style.top = `${r2(was.top - origin.top - from - (now.top - place.top))}px`;
      }
      page.remove();
      out.push(page);
    }
    const made = document.createElement('div');
    for (const page of out) { for (const el of page.querySelectorAll('[contenteditable], [tabindex]')) { el.removeAttribute('contenteditable'); el.removeAttribute('tabindex'); } made.append(page); }
    host.append(made);
    const rules = `${stylesFor(host)}\n${CSS}\n${css}\n${[...sizes].map(([size, id]) => `@page ${id} { size: ${size}; margin: 0; }`).join('\n')}`;
    const first = view.boxes[0].p;
    const mm = (px) => Math.round((px * 25.4) / 96 * 10) / 10;
    return {
      kind: 'document', title: name, pages: out.length, page: { width: mm(first.width), height: mm(first.height), margins: [0, 0, 0, 0] },
      html: `<!DOCTYPE html><html lang="${document.documentElement.lang || ''}"><head><meta charset="utf-8"><title>${name.replace(/[<&]/g, '')}</title><style>${rules}</style></head><body class="pd-root ${host.className}">${made.innerHTML}</body></html>`,
    };
  } finally {
    view.destroy();
    host.remove();
  }
}
