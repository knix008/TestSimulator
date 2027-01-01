// Small things the windows share.
import { escapeHtml as esc } from '../../ui/dom.js';
import { icon } from '../../icons.js';

export { esc, icon };
export const small = (attr, glyph, label, more = '') => `<button type="button" class="small-button" ${attr} title="${esc(label)}" ${more}>${icon(glyph)}<span>${esc(label)}</span></button>`;
export const options = (value, list) => list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('');
export const row = (glyph, label, control, more = '') => `<div class="row ${more}"><span class="row-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="row-control">${control}</span></div>`;
/** A colour of the theme as the engine writes them. */
export function themeColor(name) {
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#000000';
  return c.fillStyle;
}
/** Puts a PNG file into an <img>, and lets the one before go. */
export function show(img, bytes) {
  const old = img.dataset.blob;
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  img.dataset.blob = url;
  img.src = url;
  if (old) URL.revokeObjectURL(old);
}
/** fn once things have been quiet for `ms`; only the last call counts. */
export function later(ms, fn) { let timer = 0; return (...a) => { clearTimeout(timer); timer = setTimeout(() => fn(...a), ms); }; }
export const remember = (key, value) => { try { localStorage.setItem(`myomnidocs.latex.${key}`, JSON.stringify(value)); } catch { /* full or blocked */ } };
export const recall = (key, usual) => { try { return JSON.parse(localStorage.getItem(`myomnidocs.latex.${key}`)) ?? usual; } catch { return usual; } };
