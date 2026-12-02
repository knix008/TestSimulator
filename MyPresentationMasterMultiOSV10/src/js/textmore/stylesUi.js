// Package textmore — Keynote's paragraph, character and list styles: a Task Pane (Format › Styles)
// with the document's named styles drawn in their own look; click applies, and each style can be
// updated from the selection (Redefine from Selection), renamed or deleted; New … from Selection.
// The model lives in doc.namedStyles (tmModel.js); paragraphs carry pStyle / lStyle, runs cStyle.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { findElement, resolveColor, resolveFont } from '../core/model.js';
import { h, section, ibtn } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { promptBox, confirmBox, toast } from '../editor/dialogs.js';
import { canvas } from '../editor/canvas.js';
import * as S from './tmModel.js';

const KIND_ICON = { paragraph: 'stylePara', character: 'styleChar', list: 'styleList' };

/** Where styles go: { id, cell, paras: [indexes] | null (all), editing } for each target element. */
function targets() {
  if (canvas.editing) {
    const ed = canvas.editing;
    const s = ed.el.ownerDocument.getSelection();
    const paras = [...ed.el.children].map((p, i) => (s.rangeCount && s.containsNode(p, true) ? i : -1)).filter((i) => i >= 0);
    return [{ id: ed.id, cell: ed.cell, paras: paras.length ? paras : null, editing: true }];
  }
  return store.selected().filter((e) => e.text).map((e) => ({ id: e.id, cell: null, paras: null, editing: false }));
}
const bodyOf = (el, cell) => (cell ? el.rows[cell.r].cells[cell.c].text : el.text);

export function applyStyle(kind, id) {
  const st = S.findStyle(store.doc, kind, id);
  const tg = targets();
  if (!st || !tg.length) { toast(t('sty.selectText'), { kind: 'warn' }); return false; }
  if (kind === 'character' && tg[0].editing) {
    // the selected characters only
    canvas.patchSelection({ ...st.run, cStyle: st.id });
    canvas.commitEdit(false);
    return true;
  }
  if (canvas.editing) canvas.endEdit();
  store.change(t('sty.apply'), () => {
    for (const x of tg) {
      const f = findElement(store.slide, x.id);
      if (!f) continue;
      const tb = bodyOf(f.el, x.cell);
      tb.paragraphs.forEach((p, i) => {
        if (x.paras && !x.paras.includes(i)) return;
        if (kind === 'paragraph') S.applyParagraphStyle(p, st);
        else if (kind === 'list') S.applyListStyle(p, st);
        else for (const r of p.runs) S.applyCharacterStyle(r, st);
      });
    }
  });
  return true;
}
function sourcePara() {
  const tg = targets()[0];
  if (!tg) return null;
  const f = findElement(store.slide, tg.id);
  if (!f) return null;
  const tb = bodyOf(f.el, tg.cell);
  const paras = tg.paras ? tg.paras.map((i) => tb.paragraphs[i]).filter(Boolean) : tb.paragraphs;
  return { p: paras[0], paras };
}
export async function newStyle(kind) {
  const src = sourcePara();
  if (!src?.p) { toast(t('sty.selectText'), { kind: 'warn' }); return null; }
  if (canvas.editing) canvas.commitEdit(false);
  const name = await promptBox(t('sty.name'), t(`sty.new.${kind}`), { title: t(`sty.create.${kind}`), icon: KIND_ICON[kind] });
  if (!name) return null;
  const st = kind === 'paragraph' ? S.styleFromParagraph(src.p, name) : kind === 'character' ? S.styleFromRun(src.p.runs[0] || {}, name) : S.listStyleFromParagraphs(src.paras, name);
  store.change(t(`sty.create.${kind}`), (d) => { d.namedStyles[kind].push(st); });
  applyStyle(kind, st.id);
  refresh();
  return st;
}
/** Update (redefine) a style from the selection; every use follows. */
export function updateStyle(kind, id) {
  const src = sourcePara();
  if (!src?.p) { toast(t('sty.selectText'), { kind: 'warn' }); return 0; }
  if (canvas.editing) canvas.endEdit();
  let n = 0;
  store.change(t('sty.update'), (d) => {
    const st = S.findStyle(d, kind, id);
    if (!st) return;
    const fresh = kind === 'paragraph' ? S.styleFromParagraph(src.p, st.name) : kind === 'character' ? S.styleFromRun(src.p.runs.find((r) => r.cStyle === id) || src.p.runs[0] || {}, st.name) : S.listStyleFromParagraphs(src.paras, st.name);
    Object.assign(st, { ...fresh, id: st.id, name: st.name });
    n = S.reapplyStyle(d, kind, st);
  });
  toast(t('sty.updated', { n }));
  refresh();
  return n;
}
export async function renameStyle(kind, id) {
  const st = S.findStyle(store.doc, kind, id);
  if (!st) return;
  const name = await promptBox(t('sty.name'), S.styleName(st, getLang()), { title: t('sty.rename'), icon: 'pen' });
  if (!name) return;
  store.change(t('sty.rename'), (d) => { S.findStyle(d, kind, id).name = name; });
  refresh();
}
export async function deleteStyle(kind, id, { ask = true } = {}) {
  const st = S.findStyle(store.doc, kind, id);
  if (!st) return;
  if (ask && !(await confirmBox(t('sty.deleteAsk', { name: S.styleName(st, getLang()) }), { title: t('sty.delete') }))) return;
  store.change(t('sty.delete'), (d) => S.deleteStyle(d, kind, id));
  refresh();
}

// ───────────── the pane ─────────────
let host = null;
// only while the Task Pane shows the Styles pane (the same #inspector hosts every pane)
function refresh() { if (host && document.contains(host) && host.querySelector(':scope > .insp-sec .tm-style-list')) mountStylesPane(host); }

function previewCss(st) {
  const r = st.run || {};
  const theme = store.doc.theme;
  const s = [];
  const f = resolveFont(r.font, theme);
  if (f) s.push(`font-family:${f.replace(/"/g, "'")}`);
  if (r.size) s.push(`font-size:${Math.max(11, Math.min(20, r.size * 0.55)).toFixed(1)}px`);
  if (r.b) s.push('font-weight:700');
  if (r.i) s.push('font-style:italic');
  if (r.u) s.push('text-decoration:underline');
  if (r.color) s.push(`color:${resolveColor(r.color, theme)}`);
  if (r.highlight) s.push(`background:${resolveColor(r.highlight, theme)}`);
  return s.join(';');
}
function current(kind) {
  const src = sourcePara();
  if (!src?.p) return null;
  return kind === 'paragraph' ? src.p.pStyle : kind === 'list' ? src.p.lStyle : src.p.runs.find((r) => r.cStyle)?.cStyle;
}
export function mountStylesPane(el) {
  host = el;
  el.innerHTML = '';
  const d = store.doc;
  if (!d) return;
  for (const kind of S.STYLE_KINDS) {
    const cur = current(kind);
    const list = h('div', { class: 'tm-style-list', 'data-kind': kind });
    for (const st of d.namedStyles[kind]) {
      const name = S.styleName(st, getLang());
      const mark = kind === 'list' ? `<span class="tm-style-bul">${escapeHtml(st.levels.slice(0, 3).map((b) => (b.type === 'num' ? b.style : b.char)).join(' '))}</span>` : '';
      const src = sourcePara();
      const over = kind === 'paragraph' && cur === st.id && src?.p && S.styleOverridden(src.p, st);
      const b = h('button', { type: 'button', class: `tm-style-item${cur === st.id ? ' on' : ''}`, 'data-style': st.id, title: name, html: `${mark}<span class="tm-style-name" style="${previewCss(st)}">${escapeHtml(name)}${over ? ' *' : ''}</span>` });
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => { if (applyStyle(kind, st.id)) refresh(); });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        window.ContextMenu?.show(e.clientX, e.clientY, [
          { label: t('sty.apply'), icon: icon(KIND_ICON[kind]), action: () => { applyStyle(kind, st.id); refresh(); } },
          { label: t('sty.update'), icon: icon('refresh'), action: () => updateStyle(kind, st.id) },
          { label: t('sty.rename'), icon: icon('pen'), action: () => renameStyle(kind, st.id) },
          { label: t('sty.delete'), icon: icon('trash'), action: () => deleteStyle(kind, st.id) },
        ]);
      });
      list.appendChild(b);
    }
    const bar = h('div', { class: 'ibtn-row' },
      ibtn('plus', t('sty.newBtn'), () => newStyle(kind), { title: t(`sty.create.${kind}`) }),
      ibtn('refresh', t('sty.updateBtn'), () => { const c = current(kind); if (c) updateStyle(kind, c); else toast(t('sty.noCurrent')); }, { title: t('sty.update') }),
      ibtn('pen', t('sty.renameBtn'), () => { const c = current(kind); if (c) renameStyle(kind, c); else toast(t('sty.noCurrent')); }, { title: t('sty.rename') }),
      ibtn('trash', t('sty.deleteBtn'), () => { const c = current(kind); if (c) deleteStyle(kind, c); else toast(t('sty.noCurrent')); }, { title: t('sty.delete') }));
    el.appendChild(section(t(`sty.kind.${kind}`), KIND_ICON[kind], list, bar));
    el.lastElementChild.classList.add('tm-pane');
  }
}
export function initStylesPane() {
  const re = () => refresh();
  store.on('selection', re); canvas.on('editStart', re); canvas.on('editEnd', re);
}
