// Design Suggestions pane: live thumbnails of the suggested variants of the current slide; a click
// applies one (one undo step). Optional AI ranking; auto-open when a picture is inserted.
import { store } from '../core/store.js';
import { t, getLang, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { plainText } from '../core/model.js';
import { h, check } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import { toast } from '../editor/dialogs.js';
import { renderScaled } from '../render/render.js';
import { designVariants, applyVariant, analyzeSlide } from './designSuggest.js';
import { pbtn, btnGrid, note, busy } from './proofUi.js';
import { proofSettings, setProof } from './proofSettings.js';

let rankOrder = null;   // { slideId, ids } from the AI
let aiState = null;

export function renderDesignSuggest(el) {
  const s = store.slide;
  if (!s || !store.doc) { el.replaceChildren(); return; }
  if (s.isMaster) { el.replaceChildren(note(t('designSuggest.master'))); return; }
  const P = analyzeSlide(s);
  let vars = designVariants(s, store.doc);
  if (rankOrder?.slideId === s.id) vars = [...vars].sort((a, b) => idx(rankOrder.ids, a.id) - idx(rankOrder.ids, b.id));
  const out = [];
  if (!P.title && !P.bodyParas.length && !P.pictures.length && !P.visuals.length) out.push(note(t('designSuggest.empty'), 'info'));
  else out.push(h('div', { class: 'dlg-hint', text: t('designSuggest.hint', { n: vars.length }) }));
  const gridEl = h('div', { class: 'suggest-grid' });
  const w = Math.max(120, Math.min(250, (el.clientWidth || 280) - 24));
  for (const v of vars) {
    const card = h('button', { type: 'button', class: `suggest-card${s.designSuggestVariant === v.id ? ' active' : ''}`, 'data-variant': v.id, title: L(v.name) });
    let thumb;
    try { thumb = renderScaled(v.slide, store.doc, w, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id), lang: getLang() }); } catch (e) { thumb = h('div', { text: String(e.message || e) }); }
    card.append(thumb, h('span', { class: 'dc-name', text: L(v.name) }));
    card.addEventListener('click', () => apply(v));
    gridEl.appendChild(card);
  }
  out.push(gridEl);
  out.push(btnGrid(2,
    pbtn('ai', t('designSuggest.rank'), () => rank(el, vars)),
    pbtn('refresh', t('proof.recheck'), () => { rankOrder = null; renderDesignSuggest(el); }),
  ));
  if (aiState?.busy) out.push(busy(t('ai.generating')));
  else if (aiState?.msg) out.push(note(aiState.msg, aiState.kind));
  out.push(check(t('designSuggest.auto'), proofSettings().designSuggestAuto, (v) => setProof({ designSuggestAuto: v })));
  el.replaceChildren(...out);
}

const idx = (list, id) => { const i = list.indexOf(id); return i < 0 ? 999 : i; };

function apply(v) {
  if (canvas.editing) canvas.endEdit();
  const id = store.slide.id;
  store.change(t('designSuggest.apply', { name: L(v.name) }), (d) => applyVariant(d, id, v));
  store.select([]);
  toast(t('designSuggest.applied', { name: L(v.name) }), { kind: 'ok' });
}

async function rank(el, vars) {
  const { chat, extractJson } = await import('../ai/ai.js');
  const { aiErrorText } = await import('./proofAi.js');
  const s = store.slide;
  const P = analyzeSlide(s);
  aiState = { busy: true };
  renderDesignSuggest(el);
  try {
    const out = await chat([{ role: 'user', content: `Rank these slide design ideas from best to worst for this slide content. JSON only: {"order": [ids]}.
Slide title: ${P.title ? plainText(P.title.text) : '(none)'}
Bullets (${P.bodyParas.length}): ${P.bodyParas.map((p) => p.runs.map((r) => r.text).join('')).join(' | ').slice(0, 600)}
Pictures: ${P.pictures.length}, charts/tables/media: ${P.visuals.length}. Deck theme: ${store.doc.theme?.name || ''}.
Ideas: ${vars.map((v) => `${v.id} (${v.name.en})`).join(', ')}` }], { json: true });
    const ids = (extractJson(out).order || []).map(String);
    rankOrder = { slideId: s.id, ids };
    aiState = { msg: t('designSuggest.ranked'), kind: 'ok' };
  } catch (e) { aiState = { msg: aiErrorText(e), kind: 'error' }; }
  renderDesignSuggest(el);
}

// ── auto suggest when a picture is inserted ──
let lastCount = null, lastSlide = null;
export function watchPictures() {
  const count = () => (store.slide ? store.slide.elements.filter((e) => e.type === 'image' && e.media).length : 0);
  store.on('slide', () => { lastSlide = store.slide?.id; lastCount = count(); });
  store.on('doc', () => { lastSlide = store.slide?.id; lastCount = count(); });
  store.on('change', (label) => {
    const n = count();
    const sameSlide = lastSlide === store.slide?.id;
    const grew = sameSlide && lastCount != null && n > lastCount && !/undo|redo|실행 취소|다시 실행/i.test(String(label || ''));
    lastSlide = store.slide?.id; lastCount = n;
    if (grew && proofSettings().designSuggestAuto && !store.slide?.isMaster) import('./reviewPane.js').then((m) => m.showReviewPane('designSuggest'));
  });
}

export { escapeHtml };
