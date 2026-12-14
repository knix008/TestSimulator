// Thesaurus (Shift+F7) and Smart Lookup / Define panes. Both use the AI provider of
// Settings › AI; without one they say so clearly (no offline thesaurus is bundled).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { h } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import { toast } from '../editor/dialogs.js';
import { plainText } from '../core/model.js';
import { pbtn, btnGrid, note, busy } from './proofUi.js';
import { thesaurus, lookup, aiErrorText } from './proofAi.js';
import { tokenize } from './spellEngine.js';
import { loadThesaurus } from './thesaurus.js';

const state = { thes: { word: '', result: null, error: null, busy: false }, look: { term: '', text: '', error: null, busy: false, kind: 'define' } };
let target = null;   // { range } while editing, or { elId, word } — where a chosen synonym goes
let ctl = null;

/** The word the user means: the editor selection, else the word at the caret, else the selected object's first word. */
export function currentWord() {
  const ed = canvas.editing;
  if (ed) {
    const doc = ed.el.ownerDocument;
    const s = doc.getSelection();
    if (s.rangeCount && ed.el.contains(s.anchorNode)) {
      const r = s.getRangeAt(0);
      if (!r.collapsed && r.toString().trim()) return { word: r.toString().trim(), range: r.cloneRange(), context: ed.el.innerText, elId: ed.id };
      const n = s.anchorNode;
      if (n?.nodeType === 3) {
        const toks = tokenize(n.nodeValue);
        const tok = toks.find((x) => s.anchorOffset >= x.start && s.anchorOffset <= x.end);
        if (tok) { const rr = doc.createRange(); rr.setStart(n, tok.start); rr.setEnd(n, tok.end); return { word: tok.word, range: rr, context: ed.el.innerText, elId: ed.id }; }
      }
    }
  }
  const e = store.selected().find((x) => x.text);
  if (e) { const txt = plainText(e.text); const tok = tokenize(txt).find((x) => x.script !== 'number'); if (tok) return { word: tok.word, elId: e.id, context: txt }; }
  return { word: '' };
}

/** A range over the first `word` in the text box being edited (the saved range can go stale
    when the editor redraws, e.g. after spelling marks or a refit). */
function findInEditor(word) {
  const ed = canvas.editing;
  if (!ed || !word) return null;
  const doc = ed.el.ownerDocument;
  const walker = doc.createTreeWalker(ed.el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.nodeValue.indexOf(word);
    if (i >= 0) { const r = doc.createRange(); r.setStart(n, i); r.setEnd(n, i + word.length); return r; }
  }
  return null;
}
function replaceWith(text) {
  const tg = target;
  // still editing the same box but its DOM was redrawn: find the word again
  if (tg && canvas.editing && (!tg.range || !canvas.editing.el.contains(tg.range.startContainer)) && (!tg.elId || tg.elId === canvas.editing.id)) {
    const again = findInEditor(tg.word);
    if (again) tg.range = again;
  }
  if (tg?.range && canvas.editing && canvas.editing.el.contains(tg.range.startContainer)) {
    const doc = canvas.editing.el.ownerDocument;
    canvas.editing.el.focus();
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(tg.range);
    doc.execCommand('insertText', false, text);
    canvas.commitEdit(false);
    toast(t('proof.replaced', { w: text }), { kind: 'ok' });
    return;
  }
  if (tg?.elId && tg.word) {
    // a text box still open in the editor would write its old text back over the change
    if (canvas.editing && canvas.editing.id === tg.elId) canvas.endEdit();
    let done = false;
    import('./proofCore.js').then(({ slideTextBodies, paraText, replaceInParagraph }) => {
      store.change(t('proof.change'), () => {
        for (const { el, tb } of slideTextBodies(store.slide)) {
          if (el.id !== tg.elId || done) continue;
          for (const p of tb.paragraphs) { const i = paraText(p).indexOf(tg.word); if (i >= 0) { replaceInParagraph(p, i, i + tg.word.length, text); done = true; break; } }
        }
      });
      toast(done ? t('proof.replaced', { w: text }) : t('msg.copied'), { kind: done ? 'ok' : 'info' });
      if (!done) navigator.clipboard?.writeText(text);
    });
    return;
  }
  navigator.clipboard?.writeText(text);
  toast(t('msg.copied'));
}

function wordInput(value, onGo) {
  const inp = h('input', { type: 'text', value, class: 'proof-input' });
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') onGo(inp.value.trim()); });
  return inp;
}

export function renderThesaurus(el, { args } = {}) {
  const S = state.thes;
  if (args?.lookup) {
    const cw = currentWord();
    target = cw;
    if (cw.word && cw.word !== S.word) { S.word = cw.word; go(el, cw.word, cw.context); return; }
  }
  const inp = wordInput(S.word, (w) => go(el, w));
  const out = [h('div', { class: 'proof-row' }, inp, pbtn('proofThesaurus', t('proof.lookUp'), () => go(el, inp.value.trim()), { primary: true })),
    btnGrid(1, pbtn('text', t('proof.useSelection'), () => { const cw = currentWord(); target = cw; if (cw.word) go(el, cw.word, cw.context); else toast(t('proof.selectText')); }))];
  if (S.busy) out.push(busy(t('ai.generating')), btnGrid(1, pbtn('stop', t('btn.stop'), () => ctl?.abort())));
  else if (S.error) out.push(note(S.error, 'error'));
  else if (S.result) {
    out.push(h('div', { class: 'dlg-hint', text: S.source === 'offline' ? t('proof.thesOffline') : t('proof.thesAi') }));
    if (S.source === 'offline') out.push(btnGrid(1, pbtn('ai', t('proof.thesMoreAi'), () => go(el, S.word, '', true))));
    if (!S.result.senses.length) out.push(note(t('proof.noSynonyms')));
    for (const sense of S.result.senses) {
      out.push(h('div', { class: 'proof-sub', text: sense.sense || S.word }));
      const list = h('div', { class: 'proof-chips' });
      for (const w of sense.synonyms) {
        const b = h('button', { type: 'button', class: 'proof-chip', text: w, title: t('proof.insertSyn') });
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => replaceWith(w));
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); go(el, w); });
        list.appendChild(b);
      }
      out.push(list);
    }
    if (S.result.antonyms.length) {
      out.push(h('div', { class: 'proof-sub', text: t('proof.antonyms') }));
      const list = h('div', { class: 'proof-chips' });
      for (const w of S.result.antonyms) { const b = h('button', { type: 'button', class: 'proof-chip anti', text: w }); b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => replaceWith(w)); list.appendChild(b); }
      out.push(list);
    }
    out.push(h('div', { class: 'dlg-hint', text: t('proof.synHint') }));
  } else out.push(note(t('proof.thesaurusHint')));
  el.replaceChildren(...out);
}

async function go(el, word, context = '', aiOnly = false) {
  const S = state.thes;
  if (!word || S.busy) return;
  S.word = word; S.busy = true; S.error = null; S.result = null;
  if (!target || target.word !== word) target = { ...currentWord(), word };
  ctl = new AbortController();
  renderThesaurus(el);
  // English: the offline thesaurus (MyThes / WordNet); other languages, or no entry: the AI
  S.source = null;
  if (!/[가-힣]/.test(word) && !aiOnly) {
    try {
      const th = await loadThesaurus();
      const r = th.lookup(word);
      if (r && r.senses.length) { S.result = r; S.source = 'offline'; }
    } catch (e) { console.warn(e); }
  }
  if (!S.result) {
    try { S.result = await thesaurus(word, context, { signal: ctl.signal }); S.source = 'ai'; } catch (e) { S.error = ctl.signal.aborted ? t('proof.aiStopped') : aiErrorText(e); }
  }
  S.busy = false; ctl = null;
  if (el.isConnected) renderThesaurus(el);
}

export function renderLookup(el, { args } = {}) {
  const S = state.look;
  if (args?.kind) {
    S.kind = args.kind;
    const cw = currentWord();
    if (cw.word) { S.term = cw.range ? cw.range.toString().trim() || cw.word : cw.word; find(el, S.term, S.kind, cw.context || ''); return; }
  }
  const inp = wordInput(S.term, (w) => find(el, w, S.kind));
  const out = [h('div', { class: 'proof-row' }, inp),
    btnGrid(2,
      pbtn('proofDefine', t('cmd.define'), () => find(el, inp.value.trim(), 'define'), { primary: S.kind === 'define' }),
      pbtn('proofLookup', t('cmd.smartLookup'), () => find(el, inp.value.trim(), 'lookup'), { primary: S.kind === 'lookup' }),
      pbtn('text', t('proof.useSelection'), () => { const cw = currentWord(); if (cw.word) find(el, cw.range ? cw.range.toString().trim() || cw.word : cw.word, S.kind, cw.context); else toast(t('proof.selectText')); }),
      pbtn('copy', t('btn.copyText'), () => { navigator.clipboard?.writeText(S.text || ''); toast(t('msg.copied')); }),
    )];
  if (S.busy) out.push(busy(t('ai.generating')), btnGrid(1, pbtn('stop', t('btn.stop'), () => ctl?.abort())));
  else if (S.error) out.push(note(S.error, 'error'));
  else if (S.text) {
    out.push(h('div', { class: 'proof-sub', text: `${S.kind === 'define' ? t('cmd.define') : t('cmd.smartLookup')}: ${S.term}` }));
    out.push(h('div', { class: 'proof-answer', html: escapeHtml(S.text).replace(/\n/g, '<br>') }));
    out.push(btnGrid(2,
      pbtn('notes', t('btn.toNotes'), () => store.change(t('bottom.notes'), () => { store.slide.notes = (store.slide.notes ? `${store.slide.notes}\n` : '') + S.text; })),
      pbtn('newSlide', t('btn.insertSlide'), () => import('../editor/ops.js').then((ops) => { const lines = S.text.split('\n').map((l) => l.replace(/^\s*[-•*\d.)]+\s*/, '').trim()).filter(Boolean); ops.insertOutlineSlides([{ title: S.term, bullets: lines.slice(0, 7) }]); })),
    ));
  } else out.push(note(t('proof.lookupHint')));
  el.replaceChildren(...out);
}

async function find(el, term, kind, context = '') {
  const S = state.look;
  if (!term || S.busy) return;
  Object.assign(S, { term, kind, busy: true, error: null, text: '' });
  ctl = new AbortController();
  renderLookup(el);
  const deck = context || store.doc?.title || '';
  try { S.text = await lookup(term, kind, deck, { signal: ctl.signal }); } catch (e) { S.error = ctl.signal.aborted ? t('proof.aiStopped') : aiErrorText(e); }
  S.busy = false; ctl = null;
  if (el.isConnected) renderLookup(el);
}
