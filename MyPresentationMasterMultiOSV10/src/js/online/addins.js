// Package online — the built-in add-ins (PowerPoint's Office Add-ins / Store equivalents) and their
// manager: Online Pictures (Openverse / Commons), Live Polls, QR Code, Timer / Countdown, Progress
// Bar, Agenda (table of contents) and Lorem Ipsum. Each can be switched off in Insert › Add-ins ›
// Manage Add-ins (setting `addins`), which hides its menu rows and disables its commands.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { makeElement, titleElement, plainText, paragraph, textBody } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, section, row, check, select, ibtn, numField, colorButton } from '../editor/controls.js';
import { icon, flag } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import { canvas } from '../editor/canvas.js';
import { ADDINS, addinsEnabled, normalizeAddin, formatClock, parseClock, loremText, TIMER_STYLES, TIMER_ENDS, PROGRESS_STYLES, QR_STYLES } from './onlineModel.js';

const stop = (e) => e.stopPropagation();
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));

export const isEnabled = (id) => addinsEnabled(settings.get('addins'))[id] !== false;
export function setEnabled(id, on) { settings.set('addins', { ...(settings.get('addins') || {}), [id]: !!on }); }

// ── Add-ins manager ──
export function addinsDialog() {
  const list = h('div', { class: 'onl-addins', 'data-testid': 'addins-list', style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px' });
  const render = () => {
    list.replaceChildren(...ADDINS.map((a) => {
      const on = isEnabled(a.id);
      const box = check(t('onl.addin.enabled'), on, (v) => { setEnabled(a.id, v); render(); });
      box.dataset.testid = `addin-on-${a.id}`;
      const open = ibtn(a.icon, t('onl.addin.open'), () => { ctx.close(null); import('../editor/commands.js').then((m) => m.run(a.cmd)); });
      open.disabled = !on || !store.doc;
      return h('div', { class: 'onl-addin', 'data-addin': a.id, style: `display:grid;grid-template-columns:40px minmax(0,1fr);gap:4px 10px;padding:10px;border:1px solid var(--border,#cbd5e1);border-radius:8px;${on ? '' : 'opacity:.6'}` },
        h('span', { html: icon(a.icon), style: 'width:36px;height:36px;display:inline-flex;grid-row:span 3' }),
        h('b', { text: t(`onl.addin.${a.id}`) }),
        h('span', { class: 'dlg-hint', text: t(`onl.addin.${a.id}.desc`), style: 'line-height:1.35' }),
        h('div', { style: 'display:flex;gap:8px;align-items:center;justify-content:space-between' }, box, open));
    }));
  };
  render();
  const body = h('div', { class: 'dlg-form' }, h('div', { class: 'dlg-hint', text: t('onl.addin.intro'), style: 'margin-bottom:8px' }), list);
  const ctx = openDialog({ id: 'addins', title: t('cmd.addinsManager'), icon: 'onlAddins', size: 'l', body, buttons: [{ label: t('btn.close'), value: null, icon: 'close' }] });
  return ctx.result;
}

/** Insert › Add-ins submenu (enabled add-ins, then the manager). */
export function addinMenuItems(item) {
  const rows = [];
  for (const a of ADDINS) if (isEnabled(a.id)) { rows.push(item(a.cmd)); if (a.id === 'agenda') rows.push(item('updateAgenda')); }
  if (isEnabled('polls')) rows.push({ separator: true }, item('pollExportCsv'));
  return [...rows, { separator: true }, item('addinsManager')];
}
/** Object context menu rows of an add-in element. */
export function addinContextItems(el, item) {
  if (el?.type !== 'addin') return [];
  if (el.addin === 'poll') return [item('pollCollect'), item('pollReveal'), item('pollExportCsv'), item('pollReset'), { separator: true }];
  return [];
}

// ── QR code ──
function centerBox(w, hh) { const S = store.doc.size; return { x: Math.round((S.w - w) / 2), y: Math.round((S.h - hh) / 2) }; }
export function insertQr(qr = {}) {
  const sz = Math.round(Math.min(store.doc.size.w, store.doc.size.h) * 0.34);
  const hh = qr.caption ? Math.round(sz * 1.14) : sz;
  const el = normalizeAddin(makeElement('addin', { addin: 'qrcode', name: t('onl.qr.name'), ...centerBox(sz, hh), w: sz, h: hh, qr }));
  ops.insertElement(el, { label: t('cmd.insertQr') });
  return el;
}
export function qrDialog() {
  const st = { text: 'https://', caption: '', ecl: 'M', style: 'square' };
  const inp = h('input', { type: 'text', 'data-testid': 'qr-text', value: st.text, onkeydown: stop, oninput: (e) => { st.text = e.target.value; prev(); } });
  const cap = h('input', { type: 'text', 'data-testid': 'qr-caption', placeholder: t('onl.qr.captionPh'), onkeydown: stop, oninput: (e) => { st.caption = e.target.value; } });
  const pv = h('div', { 'data-testid': 'qr-preview', style: 'width:140px;height:140px;border:1px solid var(--border,#cbd5e1);border-radius:6px;overflow:hidden;background:#fff' });
  const prev = async () => { const { qrMarkup } = await import('./addinRender.js'); pv.innerHTML = `<svg viewBox="0 0 140 140" width="140" height="140">${qrMarkup(st.text || ' ', 0, 0, 140, { ecl: st.ecl, style: st.style })}</svg>`; };
  prev();
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.qr.text'), inp), frow(t('onl.qr.caption'), cap),
    frow(t('onl.qr.ecl'), select(['L', 'M', 'Q', 'H'].map((v) => ({ value: v, label: t(`onl.qr.ecl.${v}`) })), st.ecl, (v) => { st.ecl = v; prev(); })),
    frow(t('onl.qr.style'), select(QR_STYLES.map((v) => ({ value: v, label: t(`onl.qr.style.${v}`) })), st.style, (v) => { st.style = v; prev(); })),
    frow('', pv));
  const ctx = openDialog({ id: 'qrinsert', title: t('cmd.insertQr'), icon: 'onlQr', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlQr', id: 'qr-insert', action: () => { if (!st.text.trim()) { toast(t('onl.qr.empty'), { kind: 'warn' }); return false; } return insertQr({ text: st.text.trim(), caption: st.caption.trim(), ecl: st.ecl, style: st.style }); } },
  ] });
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return ctx.result;
}

// ── timer ──
export function insertTimer(timer = {}) {
  const w = timer.style === 'ring' ? 200 : 280, hh = timer.style === 'ring' ? 200 : 110;
  const S = store.doc.size;
  const el = normalizeAddin(makeElement('addin', { addin: 'timer', name: t('onl.timer.name'), x: S.w - w - 40, y: 40, w, h: hh, timer }));
  ops.insertElement(el, { label: t('cmd.insertTimer') });
  return el;
}
export function timerDialog() {
  const st = { time: '5:00', mode: 'countdown', style: 'digital', endAction: 'flash', autoStart: true };
  const inp = h('input', { type: 'text', 'data-testid': 'timer-time', value: st.time, style: 'width:110px', onkeydown: stop, oninput: (e) => { st.time = e.target.value; } });
  const presets = h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap' }, ...[1, 2, 3, 5, 10, 15].map((m) => { const b = h('button', { type: 'button', text: `${m}:00`, onclick: () => { inp.value = `${m}:00`; st.time = inp.value; } }); return b; }));
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.timer.mode'), select([{ value: 'countdown', label: t('onl.timer.countdown') }, { value: 'countup', label: t('onl.timer.countup') }], st.mode, (v) => { st.mode = v; })),
    frow(t('onl.timer.duration'), inp, presets),
    frow(t('onl.timer.style'), select(TIMER_STYLES.map((v) => ({ value: v, label: t(`onl.timer.style.${v}`) })), st.style, (v) => { st.style = v; })),
    frow(t('onl.timer.end'), select(TIMER_ENDS.map((v) => ({ value: v, label: t(`onl.timer.end.${v}`) })), st.endAction, (v) => { st.endAction = v; })),
    frow('', check(t('onl.timer.auto'), st.autoStart, (v) => { st.autoStart = v; })),
    h('div', { class: 'dlg-hint', text: t('onl.timer.hint') }));
  const ctx = openDialog({ id: 'timerinsert', title: t('cmd.insertTimer'), icon: 'onlTimer', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlTimer', id: 'timer-insert', action: () => { const s = parseClock(st.time); if (!s) { toast(t('onl.timer.bad'), { kind: 'warn' }); return false; } return insertTimer({ seconds: s, mode: st.mode, style: st.style, endAction: st.endAction, autoStart: st.autoStart }); } },
  ] });
  return ctx.result;
}

// ── progress bar ──
function masterLists(doc) { return doc.masters?.length ? doc.masters.map((m) => m.elements) : [doc.master?.elements].filter(Boolean); }
export const progressOnMasters = (doc) => masterLists(doc || store.doc).some((l) => l.some((e) => e.type === 'addin' && e.addin === 'progress'));
/** Insert › Add-ins › Progress Bar: on every slide (slide masters) or this slide. */
export function insertProgress({ where = 'all', position = 'bottom', height = 8, style = 'bar', color = 'theme:accent1', showText = false, skipFirst = false } = {}) {
  const S = store.doc.size;
  const hh = style === 'text' ? Math.max(height, 24) : style === 'dots' ? Math.max(height, 14) : height;
  const props = { addin: 'progress', name: t('onl.progress.name'), x: 0, y: position === 'top' ? 0 : S.h - hh, w: S.w, h: hh, locked: where === 'all', progress: { style, color, showText, skipFirst } };
  let first = null;
  store.change(t('cmd.insertProgress'), (doc) => {
    if (where === 'all') {
      for (const list of masterLists(doc)) { for (let i = list.length - 1; i >= 0; i--) if (list[i].type === 'addin' && list[i].addin === 'progress') list.splice(i, 1); const el = normalizeAddin(makeElement('addin', JSON.parse(JSON.stringify(props)))); list.push(el); first ||= el; }
    } else { const el = normalizeAddin(makeElement('addin', props)); doc.slides.find((s) => s.id === store.slideId).elements.push(el); first = el; }
  });
  if (where !== 'all' && first) store.select([first.id]);
  return first;
}
export function removeProgress() {
  store.change(t('onl.progress.remove'), (doc) => { for (const list of masterLists(doc)) for (let i = list.length - 1; i >= 0; i--) if (list[i].type === 'addin' && list[i].addin === 'progress') list.splice(i, 1); });
}
export function progressDialog() {
  const st = { where: 'all', position: 'bottom', height: 8, style: 'bar', color: 'theme:accent1', showText: false, skipFirst: true };
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.progress.where'), select([{ value: 'all', label: t('onl.progress.all') }, { value: 'slide', label: t('onl.progress.slide') }], st.where, (v) => { st.where = v; })),
    frow(t('onl.progress.position'), select([{ value: 'bottom', label: t('onl.progress.bottom') }, { value: 'top', label: t('onl.progress.top') }], st.position, (v) => { st.position = v; })),
    frow(t('onl.progress.style'), select(PROGRESS_STYLES.map((v) => ({ value: v, label: t(`onl.progress.style.${v}`) })), st.style, (v) => { st.style = v; })),
    frow(t('onl.progress.height'), numField(st.height, { min: 2, max: 60, unit: 'px', onChange: (v) => { st.height = v; } })),
    frow(t('i.color'), colorButton(st.color, (v) => { st.color = v || 'theme:accent1'; }, { allowNone: false })),
    frow('', check(t('onl.progress.showText'), st.showText, (v) => { st.showText = v; })),
    frow('', check(t('onl.progress.skipFirst'), st.skipFirst, (v) => { st.skipFirst = v; })));
  const buttons = [{ label: t('btn.cancel'), value: null }];
  if (progressOnMasters()) buttons.unshift({ label: t('onl.progress.remove'), icon: 'trash', left: true, id: 'progress-remove', action: () => { removeProgress(); return true; } });
  buttons.push({ label: t('btn.insert'), primary: true, icon: 'onlProgress', id: 'progress-insert', action: () => insertProgress(st) });
  return openDialog({ id: 'progressinsert', title: t('cmd.insertProgress'), icon: 'onlProgress', size: 'm', body, buttons }).result;
}

// ── agenda ──
/** Agenda entries from the sections (when there are any and source allows) or the slide titles. */
export function agendaEntries(doc, source = 'auto', skipId = null) {
  const secs = (doc.sections || []).filter((s) => doc.slides.some((x) => x.id === s.start));
  if ((source === 'sections' || source === 'auto') && secs.length) return secs.map((s) => ({ text: s.name || '', slide: s.start }));
  return doc.slides.filter((s) => !s.hidden && s.id !== skipId && !s.agenda).map((s) => ({ text: plainText(titleElement(s)?.text).replace(/\s+/g, ' ').trim(), slide: s.id })).filter((x) => x.text);
}
function fillAgenda(doc, slide) {
  const a = slide.agenda || { source: 'auto', links: true };
  const items = agendaEntries(doc, a.source, slide.id);
  const body = slide.elements.find((e) => e.placeholder === 'body' && e.text) || slide.elements.find((e) => e.text && e !== titleElement(slide));
  const base = body?.text?.paragraphs?.[0] || paragraph('', { bullet: { type: 'num', style: '1.', start: 1 } });
  const run0 = { ...(base.runs?.[0] || {}) };
  delete run0.text; delete run0.link;
  const paras = items.map((it) => ({ ...base, bullet: base.bullet || { type: 'num', style: '1.', start: 1 }, runs: [{ ...run0, text: it.text, ...(a.links ? { link: { kind: 'slide', slide: it.slide } } : {}) }] }));
  if (body) body.text = { ...body.text, paragraphs: paras.length ? paras : [paragraph('')] };
  else slide.elements.push(makeElement('text', { x: 80, y: 160, w: doc.size.w - 160, h: doc.size.h - 220, text: textBody(paras) }));
  return items.length;
}
export function insertAgenda({ source = 'auto', links = true, title = '' } = {}) {
  const id = ops.addSlide('agenda', { after: store.doc.slides[0]?.id === store.slideId ? store.slideId : store.slideId });
  let n = 0;
  store.change(t('cmd.insertAgenda'), (doc) => {
    const s = doc.slides.find((x) => x.id === id);
    s.agenda = { source, links };
    const te = titleElement(s) || s.elements.find((e) => e.placeholder === 'title');
    if (te?.text) te.text.paragraphs = [{ ...te.text.paragraphs[0], runs: [{ ...(te.text.paragraphs[0]?.runs?.[0] || {}), text: title || t('onl.agenda.title') }] }];
    n = fillAgenda(doc, s);
  }, { mergeKey: `agenda-${id}` });
  return { id, items: n };
}
/** Re-reads the section / slide titles into every agenda slide. */
export function updateAgenda() {
  const has = store.doc.slides.some((s) => s.agenda);
  if (!has) { toast(t('onl.agenda.none'), { kind: 'warn' }); return 0; }
  let n = 0;
  store.change(t('cmd.updateAgenda'), (doc) => { for (const s of doc.slides) if (s.agenda) { fillAgenda(doc, s); n++; } });
  toast(t('onl.agenda.updated', { n }), { kind: 'ok' });
  return n;
}
export function agendaDialog() {
  const st = { source: store.doc.sections?.length ? 'sections' : 'titles', links: true, title: t('onl.agenda.title') };
  const ti = h('input', { type: 'text', value: st.title, 'data-testid': 'agenda-title', onkeydown: stop, oninput: (e) => { st.title = e.target.value; } });
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.agenda.titleLabel'), ti),
    frow(t('onl.agenda.source'), select([{ value: 'sections', label: t('onl.agenda.sections') }, { value: 'titles', label: t('onl.agenda.titles') }], st.source, (v) => { st.source = v; })),
    frow('', check(t('onl.agenda.links'), st.links, (v) => { st.links = v; })),
    h('div', { class: 'dlg-hint', text: t('onl.agenda.hint') }));
  return openDialog({ id: 'agendainsert', title: t('cmd.insertAgenda'), icon: 'onlAgenda', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlAgenda', id: 'agenda-insert', action: () => insertAgenda(st) },
  ] }).result;
}

// ── lorem ipsum ──
export function insertLorem({ lang = getLang(), paragraphs = 3, sentences = 3 } = {}) {
  const paras = loremText(lang, paragraphs, sentences);
  const target = !canvas.editing && store.selected().find((e) => e.text && e.type !== 'table');
  if (target) {
    ops.updateEl(target.id, t('cmd.insertLorem'), (x) => {
      const base = x.text.paragraphs[0] || paragraph('');
      const r0 = { ...(base.runs?.[0] || {}) }; delete r0.text;
      x.text.paragraphs = paras.map((s) => ({ ...base, runs: [{ ...r0, text: s }] }));
    });
    return target;
  }
  const S = store.doc.size;
  const el = makeElement('text', { x: Math.round(S.w * 0.1), y: Math.round(S.h * 0.2), w: Math.round(S.w * 0.8), h: Math.round(S.h * 0.6), name: t('onl.addin.lorem'), text: textBody(paras.map((s) => paragraph(s, { spaceAfter: 6 }, { size: 20, color: 'theme:text' })), { autofit: 'shrink' }) });
  return ops.insertElement(el, { label: t('cmd.insertLorem') });
}
export function loremDialog() {
  const st = { lang: getLang(), paragraphs: 3, sentences: 3 };
  const langs = h('div', { class: 'seg', 'data-testid': 'lorem-lang', style: 'display:flex;gap:4px' });
  const renderLang = () => langs.replaceChildren(...['ko', 'en'].map((l) => { const b = h('button', { type: 'button', 'data-lang': l, class: st.lang === l ? 'on' : '', style: 'display:inline-flex;align-items:center;gap:6px;padding:0 10px;height:28px', html: `${flag(l)}<span>${t(`onl.lorem.${l}`)}</span>` }); b.addEventListener('click', () => { st.lang = l; renderLang(); }); return b; }));
  renderLang();
  const target = store.selected().find((e) => e.text && e.type !== 'table');
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.lorem.language'), langs),
    frow(t('onl.lorem.paragraphs'), numField(st.paragraphs, { min: 1, max: 20, onChange: (v) => { st.paragraphs = v; } })),
    frow(t('onl.lorem.sentences'), numField(st.sentences, { min: 1, max: 20, onChange: (v) => { st.sentences = v; } })),
    h('div', { class: 'dlg-hint', text: t(target ? 'onl.lorem.intoSel' : 'onl.lorem.newBox') }));
  return openDialog({ id: 'loreminsert', title: t('cmd.insertLorem'), icon: 'onlLorem', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlLorem', id: 'lorem-insert', action: () => insertLorem(st) },
  ] }).result;
}

// ── Task Pane sections of QR / timer / progress ──
const updA = (id, label, fn, key) => ops.updateEl(id, label, (x) => { fn(x); normalizeAddin(x); }, key);
export function addinSections(e) {
  if (e.addin === 'qrcode') {
    const q = e.qr;
    return [section(t('onl.qr.section'), 'onlQr',
      row(t('onl.qr.text'), h('input', { type: 'text', value: q.text, 'data-testid': 'qr-pane-text', onkeydown: stop, onchange: (ev) => updA(e.id, t('onl.qr.text'), (x) => { x.qr.text = ev.target.value; }) })),
      row(t('onl.qr.caption'), h('input', { type: 'text', value: q.caption, onkeydown: stop, onchange: (ev) => updA(e.id, t('onl.qr.caption'), (x) => { x.qr.caption = ev.target.value; }) })),
      row(t('onl.qr.ecl'), select(['L', 'M', 'Q', 'H'].map((v) => ({ value: v, label: t(`onl.qr.ecl.${v}`) })), q.ecl, (v) => updA(e.id, t('onl.qr.ecl'), (x) => { x.qr.ecl = v; }))),
      row(t('onl.qr.style'), select(QR_STYLES.map((v) => ({ value: v, label: t(`onl.qr.style.${v}`) })), q.style, (v) => updA(e.id, t('onl.qr.style'), (x) => { x.qr.style = v; }))),
      row(t('onl.qr.dark'), colorButton(q.dark, (v) => updA(e.id, t('onl.qr.dark'), (x) => { x.qr.dark = v || '#000000'; }), { allowNone: false })),
      row(t('onl.qr.light'), colorButton(q.light, (v) => updA(e.id, t('onl.qr.light'), (x) => { x.qr.light = v || '#ffffff'; }), { allowNone: false })),
      row('', check(t('onl.qr.quiet'), q.quiet, (v) => updA(e.id, t('onl.qr.quiet'), (x) => { x.qr.quiet = v; }))))];
  }
  if (e.addin === 'timer') {
    const tm = e.timer;
    return [section(t('onl.timer.section'), 'onlTimer',
      row(t('onl.timer.mode'), select([{ value: 'countdown', label: t('onl.timer.countdown') }, { value: 'countup', label: t('onl.timer.countup') }], tm.mode, (v) => updA(e.id, t('onl.timer.mode'), (x) => { x.timer.mode = v; }))),
      row(t('onl.timer.duration'), h('input', { type: 'text', value: formatClock(tm.seconds), 'data-testid': 'timer-pane-time', onkeydown: stop, onchange: (ev) => { const s = parseClock(ev.target.value); if (!s) { toast(t('onl.timer.bad'), { kind: 'warn' }); ev.target.value = formatClock(tm.seconds); return; } updA(e.id, t('onl.timer.duration'), (x) => { x.timer.seconds = s; }); } })),
      row(t('onl.timer.style'), select(TIMER_STYLES.map((v) => ({ value: v, label: t(`onl.timer.style.${v}`) })), tm.style, (v) => updA(e.id, t('onl.timer.style'), (x) => { x.timer.style = v; }))),
      row(t('onl.timer.end'), select(TIMER_ENDS.map((v) => ({ value: v, label: t(`onl.timer.end.${v}`) })), tm.endAction, (v) => updA(e.id, t('onl.timer.end'), (x) => { x.timer.endAction = v; }))),
      row(t('onl.timer.endText'), h('input', { type: 'text', value: tm.endText, onkeydown: stop, onchange: (ev) => updA(e.id, t('onl.timer.endText'), (x) => { x.timer.endText = ev.target.value; }) })),
      row(t('onl.timer.warn'), numField(tm.warnAt, { min: 0, max: 3600, unit: t('onl.timer.sec'), onChange: (v) => updA(e.id, t('onl.timer.warn'), (x) => { x.timer.warnAt = v; }) })),
      row(t('i.color'), colorButton(tm.color, (v) => updA(e.id, t('i.color'), (x) => { x.timer.color = v || 'theme:accent1'; }), { allowNone: false })),
      row(t('onl.timer.textColor'), colorButton(tm.textColor, (v) => updA(e.id, t('onl.timer.textColor'), (x) => { x.timer.textColor = v || 'theme:text'; }), { allowNone: false })),
      row('', check(t('onl.timer.auto'), tm.autoStart, (v) => updA(e.id, t('onl.timer.auto'), (x) => { x.timer.autoStart = v; }))))];
  }
  if (e.addin === 'progress') {
    const pr = e.progress;
    return [section(t('onl.progress.section'), 'onlProgress',
      row(t('onl.progress.style'), select(PROGRESS_STYLES.map((v) => ({ value: v, label: t(`onl.progress.style.${v}`) })), pr.style, (v) => updA(e.id, t('onl.progress.style'), (x) => { x.progress.style = v; }))),
      row(t('i.color'), colorButton(pr.color, (v) => updA(e.id, t('i.color'), (x) => { x.progress.color = v || 'theme:accent1'; }), { allowNone: false })),
      row(t('onl.progress.track'), colorButton(pr.track, (v) => updA(e.id, t('onl.progress.track'), (x) => { x.progress.track = v || '#80808040'; }), { allowNone: false })),
      row('', check(t('onl.progress.showText'), pr.showText, (v) => updA(e.id, t('onl.progress.showText'), (x) => { x.progress.showText = v; }))),
      row('', check(t('onl.progress.skipFirst'), pr.skipFirst, (v) => updA(e.id, t('onl.progress.skipFirst'), (x) => { x.progress.skipFirst = v; }))))];
  }
  return [];
}
