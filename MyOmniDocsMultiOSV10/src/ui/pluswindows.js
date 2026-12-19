// Dialogs of the writing tools (wordplus.js): Hanja conversion, the thesaurus, the gallery of quick parts
// and cover pages, and enclosed letters. In the browser a dialog in the page, on the desktop a window of
// its own (dialogwindow.js); each gives its answer back as plain data.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { loadHanja, segments, lookup, addUserWord, removeUserWord, FORMS, formText, hasHan } from '../domain/hanja.js';
import { lookUp, languageOf } from '../domain/thesaurus.js';
import { quickParts, removePart, savePart } from '../domain/quickparts.js';

const e = escapeHtml;
const attr = (title) => `title="${e(title)}" aria-label="${e(title)}"`;
const small = (data, glyph, label, more = '') => `<button type="button" class="small-button" ${data} title="${e(label)}" ${more}>${icon(glyph)}<span>${e(label)}</span></button>`;
const ask = async (kind, render, params, size) => {
  const result = useWindows() ? await runInWindow(kind, params, size) : await render(params);
  return result && typeof result === 'object' ? result : null;
};

// ───────────────────────── Hanja

const HANJA_SIZE = { width: 640, height: 560 };
/** { text, ruby: may the form with the reading above be chosen } → { parts: [{ text, han }], form } or null. */
export const openHanja = (params) => ask('hanja', renderHanja, params, { title: t('hanja.title'), ...HANJA_SIZE, fixed: true });

export async function renderHanja({ text = '', ruby = false, form: startForm = '' } = {}) {
  await loadHanja();
  let form = FORMS.includes(startForm) && (ruby || startForm !== 'ruby') ? startForm : 'han';
  const parts = segments(text).map((s) => ({ ...s, pick: s.words.length ? 0 : -1 }));
  if (!parts.some((p) => p.words.length)) {
    // Nothing known: the whole word can still be given its Hanja by hand.
    parts.splice(0, parts.length, { text: text.trim(), words: [], pick: -1 });
  }
  let at = Math.max(0, parts.findIndex((p) => p.words.length));
  const shown = (p) => (p.pick >= 0 ? formText(p.text, p.words[p.pick].han, form === 'ruby' ? 'hanHangul' : form) : p.text);
  const words = () => parts.map((p, i) => (p.words.length || parts.length === 1 ? `<button type="button" class="hanja-part ${i === at ? 'on' : ''}" data-part="${i}" ${attr(p.text)}><b>${e(p.text)}</b><small>${e(p.pick >= 0 ? p.words[p.pick].han : '–')}</small></button>` : `<span class="hanja-plain">${e(p.text)}</span>`)).join('');
  const list = () => {
    const p = parts[at];
    const item = (i, main, gloss, own) => `<button type="button" class="hanja-word ${p.pick === i ? 'on' : ''}" data-pick="${i}" aria-pressed="${p.pick === i}" title="${e(`${main} ${gloss}`)}"><span class="hanja-han">${e(main)}</span><span class="hanja-gloss">${e(gloss)}</span>${own ? `<span class="hanja-own">${icon('user')}</span>` : ''}</button>`;
    return `${p.words.map((w, i) => item(i, w.han, w.gloss, w.own)).join('')}${item(-1, p.text, t('hanja.keep'), false)}`;
  };
  const result = await openDialog({
    id: 'hanja', title: t('hanja.title'), icon: 'hanja', width: HANJA_SIZE.width, height: HANJA_SIZE.height, className: 'plus-dialog',
    body: `<div class="hanja-layout">
        <div class="hanja-parts" role="listbox" aria-label="${e(t('hanja.words'))}">${words()}</div>
        <div class="hanja-list" role="listbox" aria-label="${e(t('hanja.candidates'))}">${list()}</div>
        <div class="form-rows" style="--label-col: 150px">
          <div class="row"><span class="row-label">${icon('textStyle')}<span>${e(t('hanja.form'))}</span></span><span class="row-control"><select data-hanja-form aria-label="${e(t('hanja.form'))}">${FORMS.filter((f) => ruby || f !== 'ruby').map((f) => `<option value="${f}" ${f === form ? 'selected' : ''}>${e(t(`hanja.form.${f}`))}</option>`).join('')}</select></span></div>
          <div class="row"><span class="row-label">${icon('user')}<span>${e(t('hanja.own'))}</span></span><span class="row-control hanja-own-row"><input type="text" data-own="han" placeholder="${e(t('hanja.ownHan'))}" aria-label="${e(t('hanja.ownHan'))}"/><input type="text" data-own="gloss" placeholder="${e(t('hanja.ownGloss'))}" aria-label="${e(t('hanja.ownGloss'))}"/>${small('data-own-add', 'add', t('hanja.add'))}${small('data-own-remove', 'trash', t('hanja.remove'))}</span></div>
          <div class="row"><span class="row-label">${icon('eye')}<span>${e(t('hanja.result'))}</span></span><span class="row-control"><output class="hanja-result"></output></span></div>
        </div></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('hanja.convert'), icon: 'check', primary: true }],
    onMount: (box) => {
      const draw = () => {
        box.querySelector('.hanja-parts').innerHTML = words();
        box.querySelector('.hanja-list').innerHTML = list();
        box.querySelector('.hanja-list .on')?.scrollIntoView({ block: 'nearest' });
        box.querySelector('.hanja-result').textContent = parts.map(shown).join('');
        const p = parts[at];
        box.querySelector('[data-own-remove]').disabled = !p.words[p.pick]?.own;
      };
      draw();
      box.addEventListener('click', (event) => {
        const part = event.target.closest('[data-part]');
        if (part) { at = Number(part.dataset.part); draw(); return; }
        const pick = event.target.closest('[data-pick]');
        if (pick) {
          parts[at].pick = Number(pick.dataset.pick);
          draw();
          return;
        }
        const p = parts[at];
        if (event.target.closest('[data-own-add]')) {
          const [han, gloss] = ['han', 'gloss'].map((k) => box.querySelector(`[data-own="${k}"]`));
          if (!addUserWord(p.text, han.value, gloss.value)) { han.focus(); return; }
          p.words = lookup(p.text);
          p.pick = Math.max(0, p.words.findIndex((w) => w.han === han.value.trim()));
          han.value = '';
          gloss.value = '';
          draw();
        }
        if (event.target.closest('[data-own-remove]') && p.words[p.pick]?.own) { removeUserWord(p.text, p.words[p.pick].han); p.words = lookup(p.text); p.pick = p.words.length ? 0 : -1; draw(); }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-pick]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      box.addEventListener('change', (event) => { if (event.target.matches('[data-hanja-form]')) { form = event.target.value; draw(); } });
      box.addEventListener('keydown', (event) => {
        if (event.target.matches('input, select') || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const p = parts[at];
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const n = p.words.length + 1;
          const i = ((p.pick < 0 ? n - 1 : p.pick) + (event.key === 'ArrowDown' ? 1 : n - 1)) % n;
          p.pick = i === n - 1 ? -1 : i;
        } else {
          const step = event.key === 'ArrowRight' ? 1 : -1;
          for (let i = at + step; i >= 0 && i < parts.length; i += step) if (parts[i].words.length) { at = i; break; }
        }
        draw();
        box.querySelector('.hanja-list .on')?.focus({ preventScroll: true });
      });
      requestAnimationFrame(() => box.querySelector('.hanja-list .on')?.focus());
    },
  });
  return result === 'ok' ? { form, parts: parts.map((p) => ({ text: p.text, han: p.pick >= 0 ? p.words[p.pick].han : null })) } : null;
}

// ───────────────────────── the thesaurus

const THESAURUS_SIZE = { width: 600, height: 560 };
/** { word } → { action: 'replace' | 'insert', word } or null. */
export const openThesaurus = (params) => ask('thesaurus', renderThesaurus, params, { title: t('thesaurus.title'), ...THESAURUS_SIZE, fixed: true });

export async function renderThesaurus({ word = '' } = {}) {
  let picked = '';
  let found = null;
  const trail = [];
  const result = await openDialog({
    id: 'thesaurus', title: t('thesaurus.title'), icon: 'thesaurus', width: THESAURUS_SIZE.width, height: THESAURUS_SIZE.height, className: 'plus-dialog',
    body: `<div class="thes-layout">
        <div class="thes-head"><input type="text" data-thes-word value="${e(word)}" aria-label="${e(t('thesaurus.word'))}" placeholder="${e(t('thesaurus.word'))}" autofocus/>${small('data-thes-find', 'search', t('thesaurus.find'))}${small('data-thes-back', 'undo', t('thesaurus.back'), 'disabled')}</div>
        <div class="thes-list"></div>
        <p class="muted form-note">${e(t('thesaurus.hint'))}</p></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'insert', label: t('thesaurus.insert'), icon: 'add' }, { id: 'replace', label: t('thesaurus.replace'), icon: 'check', primary: true }],
    onMount: (box) => {
      const field = box.querySelector('[data-thes-word]');
      const host = box.querySelector('.thes-list');
      const buttons = () => { for (const id of ['insert', 'replace']) box.querySelector(`[data-dialog-button="${id}"]`).disabled = !picked; };
      const chip = (w) => `<button type="button" class="thes-word ${w === picked ? 'on' : ''}" data-word="${e(w)}" title="${e(w)}">${e(w)}</button>`;
      const draw = () => {
        if (!found) host.innerHTML = '';
        else if (!found.groups.length && !found.opposites.length) host.innerHTML = `<div class="panel-empty">${icon('info')}<span>${e(t('thesaurus.none', { word: found.word }))}</span></div>`;
        else host.innerHTML = `${found.groups.map((g) => `<section><h4><em>${e(t(`thesaurus.kind.${g.kind}`))}</em><span>${e(g.meaning || found.word)}</span></h4><div class="thes-words">${g.words.map(chip).join('')}</div></section>`).join('')}${found.opposites.length ? `<section><h4><em>${e(t('thesaurus.opposites'))}</em><span>${e(found.word)}</span></h4><div class="thes-words">${found.opposites.map(chip).join('')}</div></section>` : ''}`;
        box.querySelector('[data-thes-back]').disabled = trail.length < 2;
        buttons();
      };
      const find = async (w, back = false) => {
        const asked = w.trim();
        if (!asked) return;
        field.value = asked;
        picked = '';
        host.innerHTML = `<div class="panel-empty">${icon('search')}<span>…</span></div>`;
        try { found = await lookUp(asked, languageOf(asked)); } catch (error) { found = null; host.innerHTML = `<div class="panel-empty">${icon('error')}<span>${e(String(error?.message ?? error))}</span></div>`; return; }
        if (!back) trail.push(asked);
        draw();
      };
      buttons();
      if (word) find(word);
      field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); find(field.value); } });
      box.addEventListener('click', (event) => {
        const w = event.target.closest('[data-word]');
        if (w) { picked = w.dataset.word; for (const b of box.querySelectorAll('[data-word]')) b.classList.toggle('on', b === w); buttons(); }
        if (event.target.closest('[data-thes-find]')) find(field.value);
        if (event.target.closest('[data-thes-back]') && trail.length > 1) { trail.pop(); find(trail[trail.length - 1], true); }
      });
      // A double click goes on to the synonyms of that word.
      box.addEventListener('dblclick', (event) => { const w = event.target.closest('[data-word]'); if (w) find(w.dataset.word); });
    },
    onButton: (id) => id === 'cancel' || Boolean(picked),
  });
  return picked && ['insert', 'replace'].includes(result) ? { action: result, word: picked } : null;
}

// ───────────────────────── a gallery: quick parts, cover pages

const GALLERY_SIZE = { width: 760, height: 580 };
/**
 * kind 'parts' (the saved quick parts; renamed and deleted here) or 'covers' (params.items:
 * [{ id, name, category, picture }]) → { id } or null.
 */
export const openGallery = (params) => ask('gallery', renderGallery, params, { title: t(`gallery.${params.kind}`), ...GALLERY_SIZE, fixed: true });

export async function renderGallery({ kind = 'parts', items = [] } = {}) {
  const all = () => (kind === 'parts' ? quickParts() : items);
  let category = '';
  let picked = all()[0]?.id ?? '';
  const categories = () => [...new Set(all().map((i) => i.category || t('gallery.other')))];
  const inCategory = () => all().filter((i) => !category || (i.category || t('gallery.other')) === category);
  const nav = () => [['', t('gallery.all')], ...categories().map((c) => [c, c])].map(([id, label]) => `<button type="button" class="sym-group ${category === id ? 'on' : ''}" data-category="${e(id)}" title="${e(label)}">${icon(id ? 'folder' : 'quickParts')}<span>${e(label)}</span><small>${id ? all().filter((i) => (i.category || t('gallery.other')) === id).length : all().length}</small></button>`).join('');
  const cards = () => (inCategory().length ? inCategory().map((i) => `<button type="button" class="gallery-card ${kind} ${i.id === picked ? 'on' : ''}" data-item="${e(i.id)}" title="${e(i.name)}"><span class="gallery-sheet">${i.picture ? `<img src="${i.picture}" alt="">` : `<span class="gallery-page doc-body" inert></span>`}</span><span class="gallery-name">${e(i.name)}</span></button>`).join('') : `<div class="panel-empty">${icon('info')}<span>${e(t('gallery.empty'))}</span></div>`);
  const result = await openDialog({
    id: 'gallery', title: t(`gallery.${kind}`), icon: kind === 'parts' ? 'quickParts' : 'coverPage', width: GALLERY_SIZE.width, height: GALLERY_SIZE.height, className: 'plus-dialog',
    body: `<div class="gallery-layout"><nav class="sym-nav" aria-label="${e(t('gallery.categories'))}">${nav()}</nav><section class="gallery-main"><div class="gallery-cards"></div>
      ${kind === 'parts' ? `<div class="gallery-edit"><input type="text" data-part-field="name" maxlength="60" aria-label="${e(t('gallery.name'))}" placeholder="${e(t('gallery.name'))}"/><input type="text" data-part-field="category" maxlength="40" aria-label="${e(t('gallery.category'))}" placeholder="${e(t('gallery.category'))}"/>${small('data-part-rename', 'edit', t('gallery.rename'))}${small('data-part-remove', 'trash', t('gallery.remove'))}</div>` : ''}</section></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('gallery.insert'), icon: 'check', primary: true }],
    onMount: (box) => {
      const draw = () => {
        if (!inCategory().some((i) => i.id === picked)) picked = inCategory()[0]?.id ?? '';
        box.querySelector('.sym-nav').innerHTML = nav();
        box.querySelector('.gallery-cards').innerHTML = cards();
        for (const card of box.querySelectorAll('.gallery-card')) { const page = card.querySelector('.gallery-page'); const item = all().find((i) => i.id === card.dataset.item); if (page && item) page.innerHTML = item.html; }
        const now = all().find((i) => i.id === picked);
        box.querySelector('[data-dialog-button="ok"]').disabled = !now;
        for (const f of box.querySelectorAll('[data-part-field]')) f.value = now?.[f.dataset.partField] ?? '';
        for (const b of box.querySelectorAll('[data-part-rename], [data-part-remove]')) b.disabled = !now;
      };
      draw();
      box.addEventListener('click', (event) => {
        const c = event.target.closest('[data-category]');
        if (c) { category = c.dataset.category; draw(); return; }
        const item = event.target.closest('[data-item]');
        if (item) { picked = item.dataset.item; draw(); return; }
        const now = all().find((i) => i.id === picked);
        if (event.target.closest('[data-part-remove]') && now) { removePart(now.id); draw(); }
        if (event.target.closest('[data-part-rename]') && now) {
          const [name, cat] = ['name', 'category'].map((k) => box.querySelector(`[data-part-field="${k}"]`).value);
          if (name.trim()) { savePart({ ...now, name, category: cat }); category = ''; draw(); }
        }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-item]')) box.querySelector('[data-dialog-button="ok"]').click(); });
    },
    onButton: (id) => id === 'cancel' || Boolean(picked),
  });
  return result === 'ok' && picked ? { id: picked } : null;
}

// ───────────────────────── enclosed and overlapped letters

export const ENCLOSE_SHAPES = ['circle', 'circleFill', 'square', 'squareFill', 'triangle', 'triangleFill', 'diamond', 'diamondFill'];
/** The markup of enclosed letters (the core's effects.rs `wrap` writes the same). */
export function encloseHtml(text, shape, stack) {
  const letters = [...String(text).replace(/\s+/g, '')].slice(0, 9);
  const inner = stack ? letters.map((c) => `<span class="ov">${e(c)}</span>`).join('') : e(letters.join(''));
  return `<span class="enclose" data-enclose="${e(shape)}" data-n="${stack ? 1 : Math.min(4, Math.max(1, letters.length))}"${stack ? ' data-stack="1"' : ''}><span class="ov">${inner}</span></span>`;
}
/** { text, shape, stack } → the same filled in (text '' takes it away), or null. */
export const openEnclose = (params) => ask('enclose', renderEnclose, params, { title: t('enclose.title'), width: 460, height: 360 });

export async function renderEnclose({ text = '', shape = 'circle', stack = false } = {}) {
  const now = { text, shape, stack };
  const tile = (id) => `<button type="button" class="enclose-tile ${now.shape === id ? 'on' : ''}" data-shape="${id}" aria-pressed="${now.shape === id}" ${attr(t(`enclose.${id || 'none'}`))}>${encloseHtml('가', id, false)}</button>`;
  const result = await openDialog({
    id: 'enclose', title: t('enclose.title'), icon: 'encloseChars', width: 460, className: 'plus-dialog',
    body: `<div class="enclose-preview"></div><div class="enclose-tiles">${['', ...ENCLOSE_SHAPES].map(tile).join('')}</div>
      <div class="form-rows" style="--label-col: 170px">
        <div class="row"><span class="row-label">${icon('font')}<span>${e(t('enclose.text'))}</span></span><span class="row-control"><input type="text" data-enclose-text maxlength="9" value="${e(text)}" aria-label="${e(t('enclose.text'))}" autofocus/></span></div>
        <div class="row"><span class="row-label">${icon('overlap')}<span>${e(t('enclose.stack'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-enclose-stack ${stack ? 'checked' : ''}/><span class="switch"></span></label></span></div>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const draw = () => {
        box.querySelector('.enclose-preview').innerHTML = now.text.trim() ? encloseHtml(now.text, now.shape, now.stack) : '';
        for (const b of box.querySelectorAll('[data-shape]')) { b.classList.toggle('on', b.dataset.shape === now.shape); b.setAttribute('aria-pressed', String(b.dataset.shape === now.shape)); }
      };
      draw();
      box.addEventListener('input', (event) => {
        if (event.target.matches('[data-enclose-text]')) now.text = event.target.value;
        if (event.target.matches('[data-enclose-stack]')) now.stack = event.target.checked;
        draw();
      });
      box.addEventListener('click', (event) => { const b = event.target.closest('[data-shape]'); if (b) { now.shape = b.dataset.shape; draw(); } });
    },
    // Letters with no shape round them are only of use on top of one another.
    onButton: (id) => { if (id === 'ok' && !now.shape) now.stack = true; return true; },
  });
  return result === 'ok' ? { ...now, text: now.text.trim() } : null;
}

export { hasHan };
