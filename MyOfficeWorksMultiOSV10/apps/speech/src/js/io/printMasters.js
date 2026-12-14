// Notes master and handout master on printed pages (package master): the notes page's slide picture
// and notes text boxes come from doc.notesMaster; both masters add their shapes, background and the
// header / date / footer / page number placeholders (texts from doc.headerFooter.notes).
import { renderSlide } from '../render/render.js';
import { resolveColor, resolveFont } from '../core/model.js';
import { fieldText, NOTES_PAGE } from '../core/masters.js';
import { PX_PER_MM as P } from './printSetup.js';

/** The master page mapped onto the printable box (mm): its proportions follow the paper (a portrait
 *  notes page on landscape paper keeps "slide on top, notes below"); text sizes use the smaller scale. */
function mapper(pm, box) {
  const size = pm?.size || NOTES_PAGE;
  const kx = box.w / size.w, ky = box.h / size.h;
  const k = Math.min(kx, ky);
  return { k, kx, ky, ox: box.x, oy: box.y, size, rect: (e) => ({ x: box.x + e.x * kx, y: box.y + e.y * ky, w: e.w * kx, h: e.h * ky }) };
}

/** Where the slide picture and the notes text go on a notes page (mm), and the notes text style. */
export function notesLayout(d, box, notesFont = 12) {
  const pm = d.notesMaster;
  const fallback = { slide: { x: box.x, y: box.y, w: box.w, h: box.h * 0.46 }, body: { x: box.x, y: box.y + box.h * 0.46 + 6, w: box.w, h: box.h * 0.54 - 6 }, font: null };
  if (!pm?.elements) return fallback;
  const m = mapper(pm, box);
  const img = pm.elements.find((e) => e.phType === 'sldImg');
  const body = pm.elements.find((e) => e.phType === 'body');
  const ts = pm.textStyle || {};
  return {
    slide: img ? m.rect(img) : null,
    body: body ? m.rect(body) : null,
    font: { family: resolveFont(ts.font || 'theme:body', d.theme) || 'sans-serif', size: (ts.size || 12) * (notesFont / 12), color: resolveColor(ts.color || '#000000', d.theme) },
  };
}

/** Background, shapes and header / footer texts of the notes or handout master on a page. */
export function drawMasterPage(doc, d, kind, page, box, { number = 1, now = new Date(), lang = 'en', mediaUrl = () => '' } = {}) {
  const pm = kind === 'notes' ? d.notesMaster : d.handoutMaster;
  if (!pm?.elements) return;
  const m = mapper(pm, box);
  const decor = pm.elements.filter((e) => !e.placeholder);
  if (decor.length || pm.background) {
    const host = doc.createElement('div');
    host.className = 'pp-master';
    host.style.cssText = `position:absolute;left:${m.ox * P}px;top:${m.oy * P}px;width:${m.size.w * m.kx * P}px;height:${m.size.h * m.ky * P}px;overflow:hidden;pointer-events:none`;
    const el = renderSlide({ id: `__${kind}master`, isMaster: true, isLayout: false, masterId: null, elements: decor, background: pm.background || { type: 'none' }, animations: [], comments: [] }, { ...d, size: m.size }, { mode: 'print', mediaUrl });
    el.style.transformOrigin = '0 0';
    el.style.transform = `scale(${m.kx * P},${m.ky * P})`;
    host.appendChild(el);
    page.insertBefore(host, page.firstChild);
  }
  const hf = d.headerFooter?.notes || {};
  for (const e of pm.elements) {
    const k = { hdr: 'header', dt: 'date', ftr: 'footer', sldNum: 'number' }[e.phType];
    if (!k) continue;
    const text = fieldText(k, hf, { number, now, lang });
    if (!text) continue;
    const r = m.rect(e);
    const p0 = e.text?.paragraphs?.[0] || {};
    const r0 = p0.runs?.[0] || {};
    const box2 = doc.createElement('div');
    box2.className = `pp-pm pp-pm-${k}`;
    const va = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[e.text?.vAlign || 'top'];
    box2.style.cssText = `position:absolute;left:${r.x * P}px;top:${r.y * P}px;width:${r.w * P}px;height:${r.h * P}px;display:flex;flex-direction:column;justify-content:${va};padding:2px 6px;box-sizing:border-box;`
      + `font-family:${resolveFont(r0.font || null, d.theme) || 'sans-serif'};font-size:${((r0.size || 12) * m.k * P).toFixed(2)}pt;color:${resolveColor(r0.color || '#000000', d.theme)};text-align:${p0.align || 'left'};white-space:nowrap;overflow:hidden`;
    box2.textContent = text;
    page.appendChild(box2);
  }
}
