// Small UI pieces of the proofing package: a language picker that shows flags (the user's
// rule), a busy line for AI calls and a grid of icon buttons.
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { h } from '../editor/controls.js';
import { popover } from '../editor/dialogs.js';
import { LANGUAGES, langFlag, langName } from './languages.js';

/**
 * Button showing the chosen language's flag and name; a click opens a searchable list with
 * flags. opts: { list: [codes] (default all), extra: [{ code, label, flagSvg }] }
 */
export function langPicker(value, onChange, { list = null, extra = [], title = '' } = {}) {
  let cur = value;
  const btn = h('button', { type: 'button', class: 'ibtn proof-lang-btn', title: title || t('proof.language') });
  const entries = () => [...extra.map((x) => ({ code: x.code, label: x.label, flag: x.flagSvg })), ...LANGUAGES.filter((l) => !list || list.includes(l.code)).map((l) => ({ code: l.code, label: langName(l.code, getLang()), flag: langFlag(l.code) }))];
  const draw = () => {
    const e = entries().find((x) => x.code === cur) || { label: cur || '—', flag: langFlag(cur) };
    btn.innerHTML = `${e.flag}<span class="pl-name">${escapeHtml(e.label)}</span><span class="pl-caret">▾</span>`;
    btn.dataset.value = cur || '';
  };
  btn.addEventListener('click', () => {
    const box = h('div', { class: 'proof-lang-pop' });
    const q = h('input', { type: 'text', placeholder: t('proof.searchLang'), class: 'pl-search' });
    const listEl = h('div', { class: 'pl-list' });
    const fill = () => {
      listEl.innerHTML = '';
      const needle = q.value.trim().toLowerCase();
      for (const e of entries()) {
        if (needle && !`${e.label} ${e.code}`.toLowerCase().includes(needle)) continue;
        const it = h('button', { type: 'button', class: `pl-item${e.code === cur ? ' active' : ''}`, 'data-code': e.code, html: `${e.flag}<span>${escapeHtml(e.label)}</span><span class="pl-code">${escapeHtml(e.code)}</span>` });
        it.addEventListener('click', () => { cur = e.code; draw(); pop.close(); onChange(cur); });
        listEl.appendChild(it);
      }
    };
    q.addEventListener('input', fill);
    q.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') listEl.querySelector('.pl-item')?.click(); });
    box.append(q, listEl);
    fill();
    const pop = popover(btn, box);
    setTimeout(() => { q.focus(); listEl.querySelector('.active')?.scrollIntoView({ block: 'center' }); }, 20);
  });
  draw();
  btn.setValue = (v) => { cur = v; draw(); };
  btn.getValue = () => cur;
  return btn;
}

/** Icon + label button. */
export function pbtn(ic, label, onClick, { primary = false, title = '', cls = '' } = {}) {
  const b = h('button', { type: 'button', class: `ibtn${primary ? ' primary' : ''} ${cls}`, title: title || label, html: `${icon(ic)}<span>${escapeHtml(label)}</span>` });
  b.addEventListener('mousedown', (e) => e.preventDefault());   // keep the text selection of the editor
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/** A grid of buttons (aligned columns, the user's rule). */
export function btnGrid(cols, ...buttons) {
  return h('div', { class: 'proof-grid', style: `grid-template-columns:repeat(${cols},minmax(0,1fr))` }, ...buttons.filter(Boolean));
}

/** Message line with an icon. kind: 'info' | 'warn' | 'error' | 'ok' */
export function note(text, kind = 'info') {
  const ic = { info: 'info', warn: 'warning', error: 'error', ok: 'check' }[kind] || 'info';
  return h('div', { class: `proof-note ${kind}`, html: `<span class="pn-ico">${icon(ic)}</span><span class="pn-text">${escapeHtml(text).replace(/\n/g, '<br>')}</span>` });
}

/** Spinner line while an AI call runs. */
export function busy(text) {
  return h('div', { class: 'proof-busy', html: `<span class="proof-spin"></span><span>${escapeHtml(text)}</span>` });
}
