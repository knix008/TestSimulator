// Package textmore — Insert › Date & Time (formats, language, Update automatically = a field,
// else fixed text), Slide Number / Slide Count fields in any text box, the Header & Footer date
// format picker.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { makeElement, textBody, paragraph } from '../core/model.js';
import { openDialog } from '../editor/dialogs.js';
import { h, check, select } from '../editor/controls.js';
import { langFlag } from '../proof/languages.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import { DATE_FORMATS, FIELD_LANGS, formatDate, fieldText, fieldLangFor } from './fields.js';
import { atomRunHtml } from './atoms.js';
import { insertHtmlAtCaret, commitKeepingCaret } from './caret.js';

const LANG_NAMES = { 'ko-KR': ['한국어', 'Korean'], 'en-US': ['영어(미국)', 'English (United States)'], 'en-GB': ['영어(영국)', 'English (United Kingdom)'], 'ja-JP': ['일본어', 'Japanese'], 'zh-CN': ['중국어(간체)', 'Chinese (Simplified)'], 'de-DE': ['독일어', 'German'], 'fr-FR': ['프랑스어', 'French'], 'es-ES': ['스페인어', 'Spanish'] };
export const langName = (code) => (LANG_NAMES[code] || [code, code])[getLang() === 'ko' ? 0 : 1];
const safeFlag = (code) => { try { return langFlag(code) || ''; } catch { return ''; } };

/** Put a field (or fixed text) where the user is: at the caret, into the selected text box, or in a new box. */
export function insertField(field, { fixedText = null } = {}) {
  const d = store.doc;
  const ctx = { slideNo: store.slideIndex + 1, slideCount: d.slides.length, lang: getLang() };
  const text = fixedText ?? fieldText(field, ctx);
  if (canvas.editing) {
    const ed = canvas.editing;
    ed.el.focus();
    if (fixedText != null || !field) { ed.el.ownerDocument.execCommand('insertText', false, text); commitKeepingCaret(canvas); return; }
    const run = { text, field };
    const html = atomRunHtml(run, '', escapeHtml(JSON.stringify({ field })), null);
    insertHtmlAtCaret(ed.el, html);
    commitKeepingCaret(canvas);
    return;
  }
  const sel = store.selected().find((e) => e.text);
  if (sel) {
    ops.updateEl(sel.id, t('dt.title'), (x) => {
      const p = x.text.paragraphs.at(-1);
      const base = { ...(p.runs.at(-1) || {}) };
      delete base.text; delete base.field; delete base.math;
      const r = fixedText != null || !field ? { ...base, text } : { ...base, text, field };
      if (!p.runs.some((y) => y.text)) p.runs = [r]; else p.runs.push(field && fixedText == null ? r : { ...r, text: ` ${text}` });
    });
    return;
  }
  const el = makeElement('text', { x: d.size.w / 2 - 160, y: d.size.h / 2 - 30, w: 320, h: 60, name: t(field?.kind === 'datetime' || fixedText != null ? 'dt.title' : 'dt.slideNumber'), text: textBody([paragraph('', { align: 'center' }, {})], { autofit: 'resize' }) });
  el.text.paragraphs[0].runs = [fixedText != null || !field ? { text } : { text, field }];
  ops.insertElement(el, { label: t('dt.title') });
}

/** The Date & Time dialog. */
export function dateTimeDialog() {
  const st = { format: 'datetime1', lang: fieldLangFor(getLang()), auto: true };
  const list = h('div', { class: 'tm-dt-list', role: 'listbox', 'data-testid': 'dt-list' });
  const now = new Date();
  const draw = () => {
    list.innerHTML = '';
    for (const f of DATE_FORMATS) {
      const b = h('button', { type: 'button', class: `tm-dt-opt${st.format === f ? ' on' : ''}`, 'data-format': f, text: formatDate(f, now, st.lang) });
      b.addEventListener('click', () => { st.format = f; draw(); });
      b.addEventListener('dblclick', () => ctx.q('.dialog-footer button.primary')?.click());
      list.appendChild(b);
    }
  };
  draw();
  const langSel = h('div', { class: 'tm-dt-langs' });
  const drawLangs = () => {
    langSel.innerHTML = '';
    for (const code of FIELD_LANGS) {
      const b = h('button', { type: 'button', class: `tm-dt-lang${st.lang === code ? ' on' : ''}`, 'data-lang': code, title: langName(code), html: `<span class="tm-flag">${safeFlag(code)}</span><span>${escapeHtml(langName(code))}</span>` });
      b.addEventListener('click', () => { st.lang = code; drawLangs(); draw(); });
      langSel.appendChild(b);
    }
  };
  drawLangs();
  const auto = check(t('dt.auto'), st.auto, (v) => { st.auto = v; });
  auto.querySelector('input').setAttribute('data-testid', 'dt-auto');
  const body = h('div', { class: 'tm-dt' },
    h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('dt.formats') }), h('div', { class: 'dlg-ctl' }, list)),
    h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('dt.language') }), h('div', { class: 'dlg-ctl' }, langSel)),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: '' }), h('div', { class: 'dlg-ctl' }, auto)));
  const ctx = openDialog({ id: 'datetime', title: t('dt.title'), icon: 'date', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'date', action: () => {
      const field = { kind: 'datetime', format: st.format, lang: st.lang };
      if (st.auto) insertField(field); else insertField(null, { fixedText: formatDate(st.format, new Date(), st.lang) });
      return true;
    } },
  ] });
  return ctx;
}

export function insertSlideNumberField() { insertField({ kind: 'slidenum' }); }
export function insertSlideCountField() { insertField({ kind: 'slidecount' }); }

/** Header & Footer: the date format and language of the automatic date. */
export function dateFormatPicker(o) {
  o.dateFormat ||= 'datetime1';
  o.dateLang ||= fieldLangFor(getLang());
  const now = new Date();
  const fmt = select(DATE_FORMATS.map((f) => ({ value: f, label: formatDate(f, now, o.dateLang) })), o.dateFormat, (v) => { o.dateFormat = v; });
  const lang = select(FIELD_LANGS.map((c) => ({ value: c, label: langName(c) })), o.dateLang, (v) => { o.dateLang = v; fmt.innerHTML = DATE_FORMATS.map((f) => `<option value="${f}">${escapeHtml(formatDate(f, now, v))}</option>`).join(''); fmt.value = o.dateFormat; });
  fmt.dataset.testid = 'hf-date-format';
  return h('div', { class: 'tm-hf-date' }, fmt, lang);
}

/** The selected field run while editing (for the context menu: Update Field). */
export function fieldAtCaret() {
  const ed = canvas.editing;
  if (!ed) return null;
  const s = ed.el.ownerDocument.getSelection();
  const n = s.anchorNode;
  const el = n && (n.nodeType === 1 ? n : n.parentElement);
  return el?.closest?.('.tp-field') || null;
}
