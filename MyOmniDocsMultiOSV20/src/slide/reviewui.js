// Checking a presentation with others: comments with answers, the accessibility list, the file's properties,
// what is hidden in it, and taking slides over from another version.
import { slideHtml, plainText } from './render.js';
import { PROPS, accessIssues, contrast, hiddenThings, inkOf, isHex, slideChanges, solidOf } from './reviewcheck.js';
import { partChanges, takeParts } from './mergeparts.js';
import { newId, walk } from './slideeditor.js';
import { section, actions, empty } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt, SLIDE_EXT } from '../office/common.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => JSON.parse(JSON.stringify(v));
const KINDS = ['', 'number', 'date', 'yes'];
const LEVELS = { error: 'warning', warning: 'info', tip: 'bulb' };
const FIXES = ['noAlt', 'noHeader', 'noTitle', 'order', 'contrast'];
const shortDate = (d) => String(d ?? '').replace('T', ' ').slice(0, 16);

export function reviewPart(app, { ed, has, C, panelState }) {
  const author = () => (typeof app.author === 'function' ? app.author() : app.author) || t('slide.comment.author');
  const initials = (name) => name.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();
  const here = () => ed()?.slide?.comments ?? [];
  /** The comment the buttons mean: the one clicked last, else the slide's first. */
  const at = () => Math.max(0, Math.min(panelState.commentAt ?? 0, here().length - 1));
  const any = () => has() && !ed().masterMode && here().length > 0;
  const show = () => { panelState.right = 'comments'; app.showPanel('right'); app.renderPanels('right'); };
  const ask = async (title, glyph, value = '') => (await formDialog({ title: t(title), icon: glyph, fields: [{ id: 'text', label: t('slide.commentText'), icon: 'slComment', type: 'textarea', value, autofocus: true }] }))?.text;

  async function reply(arg) {
    const k = at(); const text = given(arg)?.text ?? await ask('slide.replyComment', 'slCommentReply');
    if (!text?.trim()) return;
    const name = author();
    ed().change('comment', () => { const c = here()[k]; c.replies = [...(c.replies ?? []), { id: newId('c'), author: name, initials: initials(name), text, date: new Date().toISOString().slice(0, 19), x: c.x, y: c.y }]; });
    show();
  }
  async function edit(arg) {
    const k = at(); const text = given(arg)?.text ?? await ask('slide.editComment', 'slCommentEdit', here()[k].text);
    if (!text?.trim()) return;
    ed().change('comment', () => { here()[k].text = text; });
    show();
  }
  function resolve(k = at()) { ed().change('comment', () => { const c = here()[k]; c.resolved = !c.resolved || undefined; }); app.renderPanels('right'); }
  /** The next or previous comment of the presentation. */
  function go(dir) {
    const e = ed();
    const all = e.pres.slides.flatMap((s, i) => (s.comments ?? []).map((_, k) => [i, k]));
    if (!all.length) { app.notify('info', t('slide.noCommentsAll')); return; }
    const now = here().length ? at() : -1;
    const next = dir > 0 ? all.find(([i, k]) => i > e.index || (i === e.index && k > now)) ?? all[0] : all.findLast(([i, k]) => i < e.index || (i === e.index && k < now)) ?? all.at(-1);
    if (next[0] !== e.index) e.go(next[0]);
    [, panelState.commentAt] = next;
    show();
  }

  const button = (act, glyph, label, on = false) => `<button type="button" class="icon-button${on ? ' active' : ''}" data-act="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
  const head = (c, number, tools) => `<div class="comment-head">${number}<b>${escapeHtml(c.author ?? '')}</b><span class="comment-date">${escapeHtml(shortDate(c.date))}</span>${tools}</div><div class="comment-text">${escapeHtml(c.text ?? '')}</div>`;
  /** The comments tab. */
  function tab() {
    const list = here(); const k = at();
    const item = (c, i) => `<div class="comment-item${i === k ? ' active' : ''}${c.resolved ? ' resolved' : ''}" data-comment-item="${i}" data-act="commentPick:${i}">${head(c, `<span class="comment-badge">${i + 1}</span>`, button(`commentDone:${i}`, 'slCommentResolve', t(c.resolved ? 'slide.reopenComment' : 'slide.resolveComment'), c.resolved) + button(`commentDel:${i}`, 'trash', t('action.delete')))}${(c.replies ?? []).map((r, j) => `<div class="comment-reply">${head(r, '', button(`replyDel:${i}:${j}`, 'trash', t('action.delete')))}</div>`).join('')}</div>`;
    return section('slComment', t('slide.panel.comments'), list.length ? `<div class="comment-list">${list.map(item).join('')}</div>` : empty('slComment', t('slide.noComments')))
      + `<div class="insp-section">${actions([['sl.comment', 'slComment', t('slide.comment')], ...(list.length ? [['sl.replyComment', 'slCommentReply', t('slide.replyComment')], ['sl.editComment', 'slCommentEdit', t('slide.editComment')]] : []), ['sl.prevComment', 'slCommentPrev', t('slide.prevComment')], ['sl.nextComment', 'slCommentNext', t('slide.nextComment')], ['sl.deleteComments', 'slCommentDelete', t('slide.deleteComments')]])}</div>`;
  }

  // ───────────────────────── accessibility

  function access() {
    panelState.access = accessIssues(ed().pres);
    panelState.bottom = 'access';
    app.showPanel('bottom');
    app.renderPanels('bottom');
  }
  const bottomTab = () => ['access', 'slAccess', t('slide.access'), (panelState.access ?? []).length];
  function bottom() {
    const start = `<button type="button" class="dialog-button" data-act="sl.accessibility">${icon('slAccess')}<span>${escapeHtml(t('slide.accessibility').replace(/…$/, ''))}</span></button>`;
    if (!panelState.access) return `<div class="panel-empty bottom-empty">${icon('slAccess')}<span>${escapeHtml(t('slide.accessRun'))}</span>${start}</div>`;
    // Looked at again as it is drawn: what was repaired is gone.
    panelState.access = accessIssues(ed().pres);
    const list = panelState.access;
    if (!list.length) return `<div class="panel-empty bottom-empty">${icon('check')}<span>${escapeHtml(t('slide.accessGood'))}</span></div>`;
    const row = (f, i) => `<li class="access-row ${f.level}"><button type="button" class="bottom-item" data-act="accessGo:${i}">${icon(LEVELS[f.level])}<span class="bottom-num">${f.slide + 1}</span><span>${escapeHtml(t(`slide.acc.${f.kind}`))}${f.text ? ` — ${escapeHtml(f.text)}` : ''}</span></button>${FIXES.includes(f.kind) ? `<button type="button" class="access-fix" data-act="accessFix:${i}">${icon('check')}<span>${escapeHtml(t(`slide.accFix.${f.kind}`))}</span></button>` : ''}</li>`;
    return `<ol class="bottom-list">${list.map(row).join('')}</ol>`;
  }
  async function fix(f) {
    const e = ed();
    e.go(f.slide);
    const el = f.id ? e.find(f.id) : null;
    if (el) e.select(el.id);
    if (f.kind === 'noAlt') await app.run('sl.altText');
    else if (f.kind === 'noHeader') e.updateSelected('table', (x) => { x.table.firstRow = true; });
    else if (f.kind === 'order') e.change('arrange', () => { const list = e.slide.elements; const i = list.findIndex((x) => x.id === f.id); list.unshift(...list.splice(i, 1)); });
    else if (f.kind === 'contrast') {
      const back = solidOf(el.fill) ?? solidOf(e.slide.background ?? e.pres.theme?.background) ?? '#ffffff';
      const ink = contrast('#000000', back) > contrast('#ffffff', back) ? '#000000' : '#ffffff';
      const base = inkOf(e.pres);
      e.updateSelected('textColor', (x) => { for (const p of x.text?.paragraphs ?? []) for (const r of p.runs ?? []) if (contrast(isHex(r.color) ? r.color : base, back) < 4.5) { r.color = ink; delete r.colorScheme; } });
    } else if (f.kind === 'noTitle') {
      const v = await formDialog({ title: t('slide.accFix.noTitle'), icon: 'textTool', fields: [{ id: 'text', label: t('doc.title'), icon: 'textTool', value: '', autofocus: true }] });
      if (!v?.text?.trim()) return;
      const box = e.slide.elements.find((x) => x.placeholder === 'title');
      e.change('title', () => {
        if (box) { const p = box.text.paragraphs[0] ?? {}; box.text.paragraphs = [{ ...p, runs: [{ ...(p.runs?.[0] ?? {}), text: v.text }] }]; } else e.slide.elements.unshift({ id: newId(), type: 'text', placeholder: 'title', x: e.pres.width * 0.06, y: e.pres.height * 0.05, w: e.pres.width * 0.88, h: e.pres.height * 0.14, text: { vAlign: 'middle', wrap: true, paragraphs: [{ runs: [{ text: v.text, size: 32 }] }] } });
      });
    }
    app.renderPanels();
  }

  // ───────────────────────── properties, hidden things, merging

  async function properties(arg) {
    const e = ed(); const m = e.pres.meta ?? {};
    let words = 0;
    for (const s of e.pres.slides) walk(s.elements, (x) => { words += (plainText(x.text).match(/\S+/g) ?? []).length; });
    const facts = [['slides', e.pres.slides.length], ['hidden', e.pres.slides.filter((s) => s.hidden).length], ['words', words], ['notes', e.pres.slides.filter((s) => s.notes?.trim()).length], ['created', shortDate(m.created) || '—'], ['modified', shortDate(m.modified) || '—']];
    const input = (key, value) => `<input type="text" data-own="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(t(`slide.prop.${key}`))}" aria-label="${escapeHtml(t(`slide.prop.${key}`))}"/>`;
    const own = (p = {}) => `<div class="prop-own">${input('name', p.name)}<select data-own="kind" aria-label="${escapeHtml(t('slide.prop.kind'))}">${KINDS.map((k) => opt(k, t(`slide.prop.kind.${k || 'text'}`), p.kind ?? '')).join('')}</select>${input('value', p.value)}<button type="button" class="icon-button" data-own-drop title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`;
    const field = (k) => formRow('docProps', t(`sheet.misc.prop.${k === 'comments' ? 'description' : k}`), k === 'comments' ? `<textarea data-p="${k}" rows="2">${escapeHtml(m[k] ?? '')}</textarea>` : `<input type="text" data-p="${k}" value="${escapeHtml(m[k] ?? '')}"/>`);
    const v = given(arg) ?? await bodyDialog({
      title: t('slide.properties'), glyph: 'slProps', width: 620,
      body: `${formRows(PROPS.map(field))}<div class="prop-facts">${facts.map(([k, x]) => `<span><b>${escapeHtml(t(`slide.prop.${k}`))}</b><i>${escapeHtml(String(x))}</i></span>`).join('')}</div><h4 class="prop-head">${escapeHtml(t('slide.prop.own'))}</h4><div data-owns>${(m.custom ?? []).map(own).join('')}</div><button type="button" class="insp-button" data-own-add>${icon('plus')}<span>${escapeHtml(t('slide.prop.add'))}</span></button>`,
      onMount: (box) => box.addEventListener('click', (event) => {
        if (event.target.closest('[data-own-add]')) box.querySelector('[data-owns]').insertAdjacentHTML('beforeend', own());
        event.target.closest('[data-own-drop]')?.closest('.prop-own').remove();
      }),
      read: (box) => ({ ...Object.fromEntries(PROPS.map((k) => [k, box.querySelector(`[data-p="${k}"]`).value.trim()])), custom: [...box.querySelectorAll('.prop-own')].map((r) => Object.fromEntries(['name', 'kind', 'value'].map((k) => [k, r.querySelector(`[data-own="${k}"]`).value.trim()]))).filter((p) => p.name) }),
    });
    if (!v) return;
    e.change('properties', () => { e.pres.meta = { ...m, ...v }; });
    app.renderPanels('right');
  }

  async function inspect(arg) {
    const e = ed(); const things = hiddenThings(e.pres);
    const v = given(arg)?.remove ?? await bodyDialog({
      title: t('slide.inspect'), glyph: 'slInspect', width: 520,
      body: `<p class="dialog-note">${escapeHtml(t('sheet.misc.in.hint'))}</p><div class="misc-inspect">${things.map((s) => `<div class="misc-inspect-row ${s.count ? 'found' : ''}"><label><input type="checkbox" data-rm="${s.id}" ${s.count ? '' : 'disabled'}/><b>${escapeHtml(t(`slide.in.${s.id}`))}</b></label><span class="misc-inspect-count">${escapeHtml(s.count ? t('sheet.misc.in.found', { n: s.count }) : t('sheet.misc.in.none'))}</span></div>`).join('')}</div>`,
      ok: t('sheet.misc.in.remove'),
      read: (box) => [...box.querySelectorAll('[data-rm]:checked')].map((x) => x.dataset.rm),
    });
    if (!v?.length) return;
    const next = clone(e.pres);
    for (const s of things) if (v.includes(s.id)) s.remove(next);
    if (next.slides.length !== e.pres.slides.length) next.sections = [];
    e.replace('inspect', next);
    app.refresh();
    app.notify('success', t('sheet.misc.in.removed', { n: v.length }));
  }

  async function merge(arg) {
    const e = ed();
    const file = given(arg)?.file ?? await app.chooseFile(SLIDE_EXT);
    if (!file?.data) return;
    const other = await app.core('slide.import', { name: file.name, data: file.data });
    // Both written and read the same way: only what differs in them shows, not how a file says it.
    const plain = async (pres) => app.core('slide.import', { name: 'a.pptx', data: await app.core('slide.export', { pres, format: 'pptx' }) });
    if (e.editing) e.finishEditing();
    const [own, their] = [await plain(e.pres), await plain(other)];
    const list = slideChanges(own, their);
    // Object by object, where writing and reading left the objects as they were in both versions.
    for (const c of list) {
      const whole = c.kind === 'changed' && own.slides[c.mine].elements.length === e.pres.slides[c.mine].elements.length && their.slides[c.theirs].elements.length === other.slides[c.theirs].elements.length;
      c.parts = whole ? partChanges(own.slides[c.mine], their.slides[c.theirs]) : [];
    }
    const label = (x) => (x ? x.name || plainText(x.text).trim().slice(0, 24) || t(`slide.type.${x.type}`, null, x.type) : t('slide.merge.slide'));
    const partsHtml = (c, i) => (c.parts.length ? `<div class="merge-parts">${[...new Set(c.parts.map((p) => p.key.split(':')[0]))].map((of) => { const its = c.parts.filter((p) => p.key.split(':')[0] === of); return `<b title="${escapeHtml(label(its[0].el))}">${escapeHtml(label(its[0].el))}</b><span>${its.map((p) => `<label><input type="checkbox" data-part="${i}|${escapeHtml(p.key)}" checked/>${escapeHtml(t(`slide.merge.part.${p.part}`))}</label>`).join('')}</span>`; }).join('')}</div>` : '');
    if (!list.length) { app.notify('info', t('slide.mergeSame')); return; }
    const pic = (pres, i) => (i === null ? '<span class="merge-none">—</span>' : `<span class="reuse-box">${slideHtml(pres, pres.slides[i], 200, { number: i + 1 })}</span>`);
    const v = given(arg)?.take ?? await bodyDialog({
      title: t('slide.merge'), glyph: 'slMerge', width: 660,
      body: `<p class="dialog-note">${escapeHtml(t('slide.mergeHelp', { name: file.name }))}</p><div class="merge-list"><b>${escapeHtml(t('slide.merge.what'))}</b><b>${escapeHtml(t('slide.merge.mine'))}</b><b>${escapeHtml(t('slide.merge.theirs'))}</b>${list.map((c, i) => `<label class="merge-take"><input type="checkbox" data-take="${i}" ${c.kind === 'removed' ? '' : 'checked'}/><span>${escapeHtml(t('slide.ex.slideN', { n: (c.mine ?? c.theirs) + 1 }))}<br/>${escapeHtml(t(`slide.merge.${c.kind}`))}</span></label>${pic(e.pres, c.mine)}${pic(other, c.theirs)}${partsHtml(c, i)}`).join('')}</div>`,
      ok: t('slide.merge.take'),
      // A slide's own box ticks all its parts; with some of them only those are taken.
      onMount: (box) => box.addEventListener('change', (event) => {
        const { take, part } = event.target.dataset ?? {};
        if (take !== undefined) box.querySelectorAll(`[data-part^="${take}|"]`).forEach((x) => { x.checked = event.target.checked; });
        if (part) { const i = part.split('|')[0]; const all = [...box.querySelectorAll(`[data-part^="${i}|"]`)]; const on = all.filter((x) => x.checked).length; const head = box.querySelector(`[data-take="${i}"]`); head.checked = on === all.length; head.indeterminate = on > 0 && on < all.length; }
      }),
      read: (box) => [...box.querySelectorAll('[data-take]')].flatMap((x) => (x.checked ? [Number(x.dataset.take)] : [...box.querySelectorAll(`[data-part^="${x.dataset.take}|"]:checked`)].map((p) => p.dataset.part))),
    });
    if (!v?.length) return;
    const next = clone(e.pres); const gone = new Set(); const extra = [];
    const bring = (i, id) => { const s = clone(other.slides[i]); s.id = id ?? newId('s'); return s; };
    const some = new Map();
    for (const k of v) if (typeof k === 'string') { const [i, key] = k.split('|'); const c = list[i]; some.set(c, [...(some.get(c) ?? []), ...c.parts.filter((p) => p.key === key)]); }
    for (const [c, parts] of some) takeParts(next.slides[c.mine], other.slides[c.theirs], parts);
    for (const k of v) {
      if (typeof k === 'string') continue;
      const c = list[k];
      if (c.kind === 'changed') next.slides[c.mine] = bring(c.theirs, next.slides[c.mine].id);
      else if (c.kind === 'removed') gone.add(c.mine); else extra.push(c.theirs);
    }
    next.slides = next.slides.filter((_, i) => !gone.has(i));
    for (const j of extra) next.slides.splice(Math.min(j, next.slides.length), 0, bring(j));
    if (!next.slides.length) return;
    if (gone.size || extra.length) next.sections = [];
    e.replace('merge', next);
    app.refresh();
    app.notify('success', t('slide.merged', { n: v.length }));
  }

  const notMaster = () => has() && !ed().masterMode;
  const commands = {
    'sl.replyComment': C('slide.replyComment', 'slCommentReply', (arg) => reply(arg), { enabled: any }),
    'sl.editComment': C('slide.editComment', 'slCommentEdit', (arg) => edit(arg), { enabled: any }),
    'sl.resolveComment': C('slide.resolveComment', 'slCommentResolve', () => resolve(), { enabled: any, checked: () => any() && Boolean(here()[at()]?.resolved) }),
    'sl.prevComment': C('slide.prevComment', 'slCommentPrev', () => go(-1), { enabled: notMaster }),
    'sl.nextComment': C('slide.nextComment', 'slCommentNext', () => go(1), { enabled: notMaster }),
    'sl.showComments': C('slide.showComments', 'slCommentShow', () => { const e = ed(); e.hideComments = !e.hideComments; e.render(); app.refresh(); }, { checked: () => has() && !ed().hideComments }),
    'sl.accessibility': C('slide.accessibility', 'slAccess', () => access()),
    'sl.properties': C('slide.properties', 'slProps', (arg) => properties(arg)),
    'sl.inspect': C('slide.inspect', 'slInspect', (arg) => inspect(arg)),
    'sl.merge': C('slide.merge', 'slMerge', (arg) => merge(arg)),
  };
  function onAct(kind, arg) {
    const e = ed(); const n = Number(arg);
    if (kind === 'commentPick') { panelState.commentAt = n; app.renderPanels('right'); return true; }
    if (kind === 'commentDone') { panelState.commentAt = n; resolve(n); return true; }
    if (kind === 'commentDel') { e.change('comment', () => { e.slide.comments.splice(n, 1); }); panelState.commentAt = Math.max(0, n - 1); app.renderPanels('right'); return true; }
    if (kind === 'replyDel') { const [i, j] = arg.split(':').map(Number); e.change('comment', () => { e.slide.comments[i].replies.splice(j, 1); }); app.renderPanels('right'); return true; }
    if (kind === 'accessGo') { const f = panelState.access?.[n]; if (f) { e.go(f.slide); if (f.id) e.select(f.id); } return true; }
    if (kind === 'accessFix') { const f = panelState.access?.[n]; if (f) fix(f); return true; }
    return false;
  }
  return { commands, tab, bottom, bottomTab, onAct };
}
