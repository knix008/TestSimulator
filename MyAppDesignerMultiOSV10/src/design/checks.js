// Design checks (bottom panel › Checks): things a designer usually wants to fix before handing a file
// over. Each finding is { level: 'error' | 'warning' | 'info', code, ref, pageId, name, detail }; the
// panel lists them and a click shows the layer. Pure: reads the stored document only.
import { FRAME_LIKE, walk } from './model.js';
import { contrastRatio } from './paint.js';
import { connections, topFrames } from './prototype.js';

const DEFAULT_NAME = /^(Frame|Rectangle|Ellipse|Group|Vector|Text|Line|Polygon|Star|Arrow|Union|Pencil) \d+$/;
const solidOf = (n) => (n?.fills ?? []).find((f) => f.visible !== false && f.type === 'solid' && (f.opacity ?? 1) > 0.5)?.color ?? null;

/** Every finding of the document, errors first. */
export function runChecks(doc) {
  const out = [];
  const add = (level, code, node, page, detail = '') => out.push({ level, code, ref: node.id, pageId: page.id, name: node.name, detail });
  for (const page of doc.pages ?? []) {
    const ids = new Set();
    walk(page, (n) => { ids.add(n.id); });
    const background = page.background ?? '#F5F5F5';
    const visit = (n, ancestors) => {
      if (n.type === 'TEXT') {
        const size = n.fontSize ?? 16;
        if (size < 11) add('warning', 'smallText', n, page, `${size}px`);
        const fg = solidOf(n);
        const bg = [...ancestors].reverse().map(solidOf).find(Boolean) ?? background;
        if (fg && bg) {
          const ratio = contrastRatio(fg, bg);
          if (ratio < 3) add('error', 'lowContrast', n, page, `${ratio.toFixed(2)} : 1`);
          else if (ratio < 4.5 && size < 18) add('warning', 'lowContrast', n, page, `${ratio.toFixed(2)} : 1`);
        }
        if (!String(n.characters ?? '').trim()) add('info', 'emptyText', n, page);
      }
      if (n.visible === false) add('info', 'hidden', n, page);
      if (DEFAULT_NAME.test(n.name ?? '')) add('info', 'defaultName', n, page);
      if (FRAME_LIKE.has(n.type) && n.type !== 'SECTION' && !(n.children ?? []).length && !(n.fills ?? []).some((f) => f.visible !== false)) add('info', 'emptyFrame', n, page);
      for (const f of n.fills ?? []) if (f.type === 'image' && f.imageId && !doc.images?.[f.imageId]) add('error', 'missingImage', n, page);
      const parent = ancestors.at(-1);
      if (parent && FRAME_LIKE.has(parent.type) && parent.type !== 'SECTION' && parent.clipsContent && parent.layoutMode !== 'horizontal' && parent.layoutMode !== 'vertical' && !n.rotation) {
        const outside = n.x >= parent.width || n.y >= parent.height || n.x + n.width <= 0 || n.y + n.height <= 0;
        if (outside) add('warning', 'outside', n, page, parent.name);
      }
      for (const c of n.children ?? []) visit(c, [...ancestors, n]);
    };
    for (const n of page.children ?? []) visit(n, []);
    // Prototype: links to layers that are gone, screens no link or flow reaches.
    const links = connections(page);
    for (const l of links) if (l.to && !ids.has(l.to)) { let from = null; walk(page, (n) => { if (n.id === l.from) from = n; }); if (from) add('error', 'brokenLink', from, page); }
    if (links.length || (page.flows ?? []).length) {
      const reached = new Set([...links.map((l) => l.to), ...(page.flows ?? []).map((f) => f.startId)]);
      for (const f of topFrames(page)) if (!reached.has(f.id)) add('info', 'unreached', f, page);
    }
  }
  const rank = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** The check codes (their labels are check.<code> in the language files). */
export const CHECK_CODES = ['smallText', 'lowContrast', 'emptyText', 'hidden', 'defaultName', 'emptyFrame', 'missingImage', 'outside', 'brokenLink', 'unreached'];
