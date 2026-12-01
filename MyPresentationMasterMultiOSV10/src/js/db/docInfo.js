// File › Info (PowerPoint backstage "Info"): Protect Presentation, Inspect Presentation (Inspect
// Document, Check Compatibility, Check Accessibility), Version History and Properties — plus the
// full Properties dialog (summary, custom properties, statistics) and the editing-time clock.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { inspectDoc, removeCategory, compatibilityIssues, docStatistics, formatBytes, PROPERTY_FIELDS } from './inspect.js';
import * as prot from './protect.js';

const me = () => { const d = settings.get('db') || {}; return d.owner || settings.get('author') || ''; };
const when = (iso) => { try { return iso ? new Date(iso).toLocaleString(getLang()) : '—'; } catch { return '—'; } };
const fmtMinutes = (m) => { m = Math.round(Number(m) || 0); return m < 60 ? t('info.minutes', { n: m }) : t('info.hours', { h: Math.floor(m / 60), m: m % 60 }); };

function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function button(ic, label, fn, cls = '') { const b = el('button', `ibtn ${cls}`, `${icon(ic)}<span>${escapeHtml(label)}</span>`); b.type = 'button'; b.title = label; b.addEventListener('click', fn); return b; }
function input(value, onInput, { type = 'text', multiline = false } = {}) {
  const i = document.createElement(multiline ? 'textarea' : 'input');
  if (!multiline) i.type = type;
  i.value = value ?? '';
  i.addEventListener('keydown', (e) => e.stopPropagation());
  i.addEventListener('input', () => onInput(i.value));
  return i;
}
function row(label, ctl, top = false) {
  const r = el('div', `dlg-row${top ? ' top' : ''}`);
  const l = el('label', 'dlg-label'); l.textContent = label;
  const c = el('div', 'dlg-ctl'); c.append(ctl);
  r.append(l, c);
  return r;
}

// ── Properties ──
export function propertiesDialog(startTab = 'summary') {
  const d = store.doc;
  if (!d) return;
  const draft = { title: d.title || '', author: d.author || '', ...Object.fromEntries(PROPERTY_FIELDS.map((k) => [k, d.properties?.[k] || ''])), custom: JSON.parse(JSON.stringify(d.properties?.custom || [])) };
  const body = el('div', 'props-dlg');
  const tabs = el('div', 'dlg-tabs');
  const pages = {};
  const show = (id) => { for (const [k, p] of Object.entries(pages)) p.hidden = k !== id; tabs.querySelectorAll('.dlg-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === id)); };
  for (const [id, ic, label] of [['summary', 'document', t('props.summary')], ['custom', 'plus', t('props.custom')], ['stats', 'chart', t('props.stats')]]) {
    const b = el('button', 'dlg-tab', `${icon(ic)}<span>${escapeHtml(label)}</span>`);
    b.type = 'button'; b.dataset.tab = id;
    b.addEventListener('click', () => show(id));
    tabs.appendChild(b);
  }
  // summary
  const sum = el('div', 'dlg-form props-page');
  const fields = [['title', t('i.title')], ['subject', t('props.subject')], ['author', t('i.author')], ['manager', t('props.manager')], ['company', t('props.company')], ['category', t('props.category')], ['keywords', t('props.keywords')], ['status', t('props.status')]];
  for (const [k, label] of fields) { const i = input(draft[k], (v) => { draft[k] = v; }); i.dataset.prop = k; sum.appendChild(row(label, i)); }
  const cm = input(draft.comments, (v) => { draft.comments = v; }, { multiline: true });
  cm.dataset.prop = 'comments';
  cm.className = 'dlg-text';
  sum.appendChild(row(t('props.comments'), cm, true));
  pages.summary = sum;
  // custom properties
  const cus = el('div', 'props-page');
  const table = el('div', 'props-custom');
  const drawCustom = () => {
    table.innerHTML = `<div class="pc-head"><span>${escapeHtml(t('props.name'))}</span><span>${escapeHtml(t('props.type'))}</span><span>${escapeHtml(t('props.value'))}</span><span></span></div>`;
    draft.custom.forEach((c, i) => {
      const r = el('div', 'pc-row');
      const name = input(c.name, (v) => { c.name = v; });
      const type = document.createElement('select');
      for (const ty of ['text', 'number', 'date', 'yesno']) { const o = document.createElement('option'); o.value = ty; o.textContent = t(`props.t.${ty}`); type.appendChild(o); }
      type.value = c.type || 'text';
      const valBox = el('span', 'pc-val');
      const drawVal = () => {
        valBox.innerHTML = '';
        if (c.type === 'yesno') { const s = document.createElement('select'); for (const [v, l] of [['true', t('props.yes')], ['false', t('props.no')]]) { const o = document.createElement('option'); o.value = v; o.textContent = l; s.appendChild(o); } s.value = String(c.value === true || c.value === 'true'); s.addEventListener('change', () => { c.value = s.value === 'true'; }); valBox.appendChild(s); }
        else valBox.appendChild(input(c.value ?? '', (v) => { c.value = c.type === 'number' ? Number(v) : v; }, { type: c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text' }));
      };
      type.addEventListener('change', () => { c.type = type.value; c.value = c.type === 'yesno' ? false : c.type === 'number' ? 0 : ''; drawVal(); });
      drawVal();
      const del = button('trash', t('btn.delete'), () => { draft.custom.splice(i, 1); drawCustom(); }, 'danger');
      r.append(name, type, valBox, del);
      table.appendChild(r);
    });
  };
  drawCustom();
  const addBtn = button('plus', t('props.addCustom'), () => { draft.custom.push({ name: `${t('props.name')} ${draft.custom.length + 1}`, type: 'text', value: '' }); drawCustom(); }, 'props-add');
  cus.append(table, el('div', 'ibtn-row', ''), addBtn);
  pages.custom = cus;
  // statistics
  const st = docStatistics(d, store.media);
  const stats = el('div', 'props-page props-stats');
  const items = [
    [t('props.created'), when(d.created)], [t('props.modified'), when(d.modified)], [t('props.lastBy'), d.properties?.lastModifiedBy || '—'], [t('props.editTime'), fmtMinutes(d.properties?.editMinutes)],
    [t('props.slides'), st.slides], [t('props.hiddenSlides'), st.hidden], [t('props.words'), st.words], [t('props.paragraphs'), st.paragraphs],
    [t('props.notes'), t('props.notesVal', { n: st.notesSlides, w: st.notesWords })], [t('props.commentsN'), st.comments], [t('props.objects'), st.objects], [t('props.media'), `${st.mediaCount} · ${formatBytes(st.mediaBytes)}`],
  ];
  stats.innerHTML = items.map(([k, v]) => `<div class="ps-k">${escapeHtml(k)}</div><div class="ps-v" data-stat="${escapeHtml(k)}">${escapeHtml(String(v))}</div>`).join('');
  pages.stats = stats;
  body.append(tabs, sum, cus, stats);
  show(startTab);
  openDialog({ id: 'props', title: t('dlg.propsTitle'), icon: 'document', size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      store.change(t('dlg.propsTitle'), (doc) => {
        doc.title = draft.title; doc.author = draft.author;
        for (const k of PROPERTY_FIELDS) if (k !== 'lastModifiedBy') doc.properties[k] = draft[k];
        doc.properties.custom = draft.custom.filter((c) => String(c.name || '').trim());
      });
    } },
  ] });
}

// ── Inspect Document ──
export function inspectDialog() {
  if (!store.doc) return;
  const checked = new Set(['comments', 'properties', 'notes', 'hiddenSlides', 'offSlide', 'invisible', 'customData', 'recordings']);
  const body = el('div', 'insp-dlg');
  const list = el('div', 'insp-list');
  body.append(el('div', 'dlg-hint', `${icon('info')} ${escapeHtml(t('insp2.hint'))}`), list);
  let results = null;
  const draw = () => {
    list.innerHTML = '';
    const cats = results || inspectDoc(store.doc).map((c) => ({ ...c, count: null }));
    for (const c of cats) {
      const r = el('div', `insp-row${results ? (c.count ? ' found' : ' clean') : ''}`);
      r.dataset.cat = c.id;
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = checked.has(c.id); cb.disabled = !!results;
      cb.addEventListener('change', () => { if (cb.checked) checked.add(c.id); else checked.delete(c.id); });
      const txt = el('div', 'insp-txt', `<b>${escapeHtml(t(`insp2.${c.id}`))}</b><div class="dlg-hint">${escapeHtml(results ? (c.count ? t('insp2.found', { n: c.count }) : t('insp2.none')) : t(`insp2.${c.id}Sub`))}</div>${results && c.items.length ? `<div class="insp-items">${c.items.map((x) => escapeHtml(x)).join('<br>')}</div>` : ''}`);
      r.append(cb, el('span', 'insp-ico', icon(results ? (c.count ? 'warning' : 'check') : 'find')), txt);
      if (results && c.count) {
        const rm = button('trash', t('insp2.removeAll'), () => {
          let n = 0;
          store.change(t('insp2.removeAll'), (d) => { n = removeCategory(d, c.id); });
          if (c.id === 'hiddenSlides' && !store.doc.slides.some((s) => s.id === store.slideId)) store.goto(store.doc.slides[0].id);
          store.emit('slide');
          toast(t('insp2.removed', { n }), { kind: 'ok' });
          results = inspectDoc(store.doc).filter((x) => checked.has(x.id));
          draw();
        }, 'danger insp-remove');
        r.appendChild(rm);
      }
      list.appendChild(r);
    }
  };
  draw();
  openDialog({ id: 'inspect-doc', title: t('insp2.title'), icon: 'find', size: 'l', body, buttons: [
    { label: t('insp2.reinspect'), icon: 'refresh', left: true, action: () => { results = null; draw(); return false; } },
    { label: t('insp2.inspect'), icon: 'find', id: 'insp-run', action: () => { results = inspectDoc(store.doc).filter((x) => checked.has(x.id)); draw(); return false; } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
}

// ── Check Compatibility ──
export function compatibilityDialog() {
  if (!store.doc) return;
  const issues = compatibilityIssues(store.doc);
  const body = el('div', 'compat-dlg');
  body.appendChild(el('div', 'dlg-hint', `${icon('pptx')} ${escapeHtml(t('compat.hint'))}`));
  const list = el('div', 'compat-list');
  if (!issues.length) list.appendChild(el('div', 'compat-row ok', `${icon('check')}<span>${escapeHtml(t('compat.none'))}</span>`));
  for (const it of issues) {
    const r = el('div', 'compat-row', `${icon('warning')}<div><b>${escapeHtml(t(`compat.${it.feature}`))}</b><div class="dlg-hint">${escapeHtml(t('compat.count', { n: it.count }))}${it.slides.length ? ` · ${escapeHtml(t('compat.slides', { list: it.slides.slice(0, 12).join(', ') }))}` : ''}</div></div>`);
    r.dataset.feature = it.feature;
    if (it.slides.length) r.addEventListener('click', () => { const s = store.doc.slides[it.slides[0] - 1]; if (s) store.goto(s.id); });
    list.appendChild(r);
  }
  body.appendChild(list);
  openDialog({ id: 'compat', title: t('compat.title'), icon: 'pptx', size: 'l', body, buttons: [{ label: t('btn.close'), primary: true, value: null }] });
}

// ── File › Info ──
export async function infoDialog() {
  const d = store.doc;
  if (!d) return;
  const body = el('div', 'info-dlg');
  const card = (ic, title, text, btns) => {
    const c = el('div', 'info-card', `<span class="info-ico">${icon(ic)}</span><div class="info-txt"><b>${escapeHtml(title)}</b><div class="dlg-hint">${text}</div></div>`);
    const row2 = el('div', 'info-btns');
    for (const b of btns) row2.appendChild(b);
    c.appendChild(row2);
    return c;
  };
  const p = d.protection || {};
  const protState = [prot.isEncryptedDoc() ? t('info.encrypted') : '', p.modify ? t('info.modifyPw') : '', p.final ? t('info.final') : '', p.readOnlyRecommended ? t('info.alwaysRo') : ''].filter(Boolean);
  const close = () => ctx.close();
  const run = (fn) => () => { close(); setTimeout(fn, 60); };
  const st = docStatistics(d, store.media);
  const { listVersions, openVersionHistory } = await import('./versions.js');
  let nVersions = 0;
  try { nVersions = (await listVersions()).filter((v) => v.kind !== 'error').length; } catch { /* */ }
  body.append(
    card('lock', t('info.protect'), escapeHtml(protState.length ? protState.join(' · ') : t('info.protectNone')), [
      button('lock', t('prot.encryptTitle'), run(prot.encryptDialog), 'info-encrypt'), button('lock', t('prot.modifyTitle'), run(prot.modifyPasswordDialog)),
      button('check', t('prot.final'), run(prot.toggleFinal), `info-final${p.final ? ' on' : ''}`), button('eye', t('prot.alwaysRo'), run(prot.toggleAlwaysReadOnly), p.readOnlyRecommended ? 'on' : '')]),
    card('find', t('info.inspect'), escapeHtml(t('info.inspectSub')), [
      button('find', t('insp2.title'), run(inspectDialog), 'info-inspect'), button('pptx', t('compat.title'), run(compatibilityDialog), 'info-compat'), button('check', t('cmd.checkDoc'), run(async () => (await import('../editor/ui.js')).ui.runChecker()))]),
    card('recent', t('info.versions'), escapeHtml(t('info.versionsSub', { n: nVersions })), [button('recent', t('cmd.versionHistory'), run(openVersionHistory), 'info-versions')]),
    card('document', t('dlg.propsTitle'), `${escapeHtml(t('props.slides'))}: <b>${st.slides}</b> · ${escapeHtml(t('props.words'))}: <b>${st.words}</b> · ${escapeHtml(t('props.media'))}: <b>${escapeHtml(formatBytes(st.mediaBytes))}</b><br>${escapeHtml(t('props.created'))}: ${escapeHtml(when(d.created))} · ${escapeHtml(t('props.modified'))}: ${escapeHtml(when(d.modified))} · ${escapeHtml(t('props.editTime'))}: ${escapeHtml(fmtMinutes(d.properties?.editMinutes))}`, [button('document', t('info.allProps'), run(() => propertiesDialog()), 'info-props')]),
  );
  const ctx = openDialog({ id: 'doc-info', title: t('info.title'), icon: 'info', size: 'l', body, buttons: [{ label: t('btn.close'), primary: true, value: null }] });
  return ctx;
}

// ── editing time and "last modified by" ──
let lastEdit = 0;
export function initDocInfo() {
  store.on('change', (label) => {
    const d = store.doc;
    if (!d?.properties || label === 'undo') return;
    const now = Date.now();
    if (lastEdit && now - lastEdit < 5 * 60000) d.properties.editMinutes = Math.round(((Number(d.properties.editMinutes) || 0) + (now - lastEdit) / 60000) * 100) / 100;
    lastEdit = now;
    const who = me();
    if (who && d.properties.lastModifiedBy !== who) d.properties.lastModifiedBy = who;
  });
  store.on('doc', () => { lastEdit = 0; });
}
