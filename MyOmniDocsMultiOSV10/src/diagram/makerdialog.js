// The quick diagrams' window: the kind on the left, the outline to write in the middle, the picture as it
// will be beside it. An indented line belongs to the one above it; "A -> B: words" joins two boxes.
import { MAKERS, exampleText, makeDiagram, parseOutline } from './makers.js';
import { diagramSvg } from './picture.js';
import { bodyDialog } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const LAST = 'myomnidocs.diagramDrafts';
const drafts = () => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}'); } catch { return {}; } };

/** The title of the drawing: the first line of an outline that has one top, else the kind's name. */
const titleOf = (kind, source) => { const { nodes } = parseOutline(source); return ['org', 'mind', 'fishbone'].includes(kind) && nodes[0] ? nodes[0].text : t(`diagram.make.${kind}`); };
export const drawingOf = (kind, source) => makeDiagram(kind, source, { language: lang(), title: titleOf(kind, source) });

/** Asks for a quick diagram; answers with the drawing, or null. `source`: words to begin with. */
export async function makerDialog({ kind = 'flow', source = '' } = {}) {
  let now = kind;
  const own = {};
  if (source) own[kind] = source;
  const first = own[now] ?? exampleText(now, lang());
  const picture = (k, text) => { try { const doc = drawingOf(k, text); const { svg, width, height } = diagramSvg(doc, doc.pages[0], { transparent: false, language: lang() }); return svg.replace(` width="${width}" height="${height}"`, ' width="100%" height="100%"'); } catch { return ''; } };
  const kinds = MAKERS.map((m) => { const label = t(`diagram.make.${m.id}`); return `<button type="button" class="${m.id === now ? 'active' : ''}" data-kind="${m.id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${m.id === now}">${icon(m.icon)}<span>${escapeHtml(label)}</span></button>`; }).join('');
  const result = await bodyDialog({
    title: t('diagram.maker.title'), glyph: 'diaFromText', width: 940, ok: t('diagram.maker.ok'),
    body: `<div class="dg-maker"><div class="dg-maker-kinds" data-align-column>${kinds}</div>
      <div class="dg-maker-text"><textarea data-m="source" spellcheck="false" aria-label="${escapeHtml(t('diagram.maker.outline'))}">${escapeHtml(first)}</textarea><p class="dialog-note" data-m="help">${escapeHtml(t(`diagram.help.${now}`))}</p>
        <div class="dg-maker-buttons"><button type="button" class="button" data-m="example">${icon('refresh')}<span>${escapeHtml(t('diagram.maker.example'))}</span></button><button type="button" class="button" data-m="last">${icon('recent')}<span>${escapeHtml(t('diagram.maker.last'))}</span></button></div></div>
      <div class="dg-maker-preview" data-m="preview">${picture(now, first)}</div></div>`,
    onMount: (box) => {
      const words = box.querySelector('[data-m="source"]');
      let timer = 0;
      const redraw = () => { clearTimeout(timer); timer = setTimeout(() => { box.querySelector('[data-m="preview"]').innerHTML = picture(now, words.value); }, 120); };
      const put = (value) => { words.value = value; redraw(); words.focus(); };
      words.addEventListener('input', () => { own[now] = words.value; redraw(); });
      words.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key !== 'Tab') { if (event.key === 'Escape') words.blur(); return; }
        // Tab and Shift+Tab move the lines in and out.
        event.preventDefault();
        const from = words.value.lastIndexOf('\n', words.selectionStart - 1) + 1;
        const to = words.selectionEnd;
        const part = words.value.slice(from, to);
        const next = event.shiftKey ? part.replace(/^ {1,2}/gm, '') : part.replace(/^/gm, '  ');
        words.setRangeText(next, from, to, 'end');
        if (from !== to || !part) words.setSelectionRange(from + next.length, from + next.length);
        own[now] = words.value;
        redraw();
      });
      box.addEventListener('click', (event) => {
        const b = event.target.closest('[data-kind]');
        if (b) {
          now = b.dataset.kind;
          for (const x of box.querySelectorAll('[data-kind]')) { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', String(x === b)); }
          box.querySelector('[data-m="help"]').textContent = t(`diagram.help.${now}`);
          put(own[now] ?? (source || exampleText(now, lang())));
          return;
        }
        const what = event.target.closest('button[data-m]')?.dataset.m;
        if (what === 'example') { delete own[now]; put(exampleText(now, lang())); } else if (what === 'last') { const kept = drafts()[now]; if (kept) { own[now] = kept; put(kept); } }
      });
      box.readMaker = () => ({ kind: now, source: words.value });
      setTimeout(() => { words.focus(); words.select(); }, 30);
    },
    read: (box) => { const v = box.readMaker(); return v.source.trim() ? v : null; },
  });
  if (!result) return null;
  try { localStorage.setItem(LAST, JSON.stringify({ ...drafts(), [result.kind]: result.source })); } catch { /* no storage */ }
  return drawingOf(result.kind, result.source);
}
