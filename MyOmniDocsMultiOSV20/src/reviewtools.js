// The word processor's review tools: going from comment to comment, replies and resolving, how the marks
// are shown (all, simple, none, the original; balloons), filters by reviewer and kind, accepting or
// rejecting what is shown, locked tracking, the reviewer's name and colour, proofreading signs and the
// statistics. wordobjects.js joins them with the table and picture tools. Every function that asks takes
// the answers instead (`values`).
import { formDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import * as review from './editor/review.js';
import * as signs from './editor/proofsigns.js';
import { MODES, KINDS, reviewerColor, reviewCss, setReviewCss, drawReview, passes, kindOf } from './editor/reviewlook.js';
import { openProofSigns } from './ui/reviewwindows.js';

const WORDS = /[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu;

export function reviewTools(ctx) {
  const { C, keeping, state } = ctx;
  const view = () => ctx.view();
  const has = { enabled: () => ctx.onDoc() };
  const ask = (params) => keeping(() => formDialog({ labelWidth: 190, width: 520, ...params }));
  /** What is not shown (kept in the settings): reviewers by name, and the kinds that are shown. */
  const filter = {
    get hidden() { return state.settings.reviewFilter?.hidden ?? []; },
    get kinds() { return KINDS.filter((k) => !state.settings.reviewFilter?.without?.includes(k)); },
  };

  const allChanges = (v = view()) => [...review.changesIn(v.body), ...review.changesIn(v.notes)];
  const allComments = (v = view()) => review.commentsIn(v.body);
  const shownChanges = (v = view()) => allChanges(v).filter((c) => passes(filter, c.author, c.kind));
  const shownComments = (v = view()) => allComments(v).filter((c) => passes(filter, c.author, kindOf(c)));
  const filtering = () => filter.hidden.length > 0 || filter.kinds.length < KINDS.length;
  /** Everyone who changed or said something in a document. */
  function reviewers(v = view()) {
    const names = new Set();
    for (const c of allChanges(v)) names.add(c.author);
    for (const c of allComments(v)) { names.add(c.author); for (const r of c.replies) names.add(r.author); }
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }

  // ── how it is shown

  function look(v = view()) {
    const s = state.settings;
    return { mode: s.markupMode, byAuthor: s.markupByAuthor, colors: s.reviewerColors, authors: v ? reviewers(v) : [], filter, balloons: s.markupBalloons, signs: Object.keys(signs.SIGNS), t, icon };
  }
  /** The style sheet and what is drawn over the pages, as things stand. → whether the text flows anew. */
  function draw(v = view()) {
    if (!v?.doc) return false;
    const o = look(v);
    const active = v === view();
    const changed = active && setReviewCss(reviewCss(o));
    drawReview(v, o);
    return changed;
  }
  function refresh() {
    const v = view();
    if (!v) return;
    if (setReviewCss(reviewCss(look(v)))) v.layout(); else draw(v);
    ctx.renderRightPanel();
    ctx.renderToolbarState();
  }
  const setting = (patch) => { ctx.updateSettings(patch, { quiet: true }); refresh(); };
  const setMode = (mode) => { if (MODES.includes(mode)) setting({ markupMode: mode }); };

  // ── comments

  const needComment = () => { const c = currentComment(); if (!c) ctx.notify('info', t('comments.none')); return c; };
  /** The comment the caret is in (or the selection touches). */
  function currentComment() {
    const v = view();
    const sel = getSelection();
    const range = sel.rangeCount ? sel.getRangeAt(0) : ctx.lastRange();
    if (!v || !range || !v.body.contains(range.startContainer)) return null;
    return allComments().find((c) => c.spans.some((s) => range.intersectsNode(s) && (range.collapsed || s.contains(range.startContainer) || s.contains(range.endContainer) || range.toString().includes(s.textContent)))) ?? null;
  }
  function go(list, dir, none) {
    const v = view();
    if (!list.length) { ctx.notify('info', t(none)); return null; }
    const now = currentComment();
    let at = now ? list.findIndex((c) => c.id === now.id) : -1;
    if (at >= 0) at = (at + dir + list.length) % list.length;
    else {
      const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
      const after = range && v.body.contains(range.startContainer) ? list.findIndex((c) => range.comparePoint(c.spans[0], 0) > 0) : 0;
      at = dir > 0 ? Math.max(0, after) : ((after < 0 ? list.length : after) - 1 + list.length) % list.length;
    }
    const span = review.selectComment(v.body, list[at].id);
    ctx.rememberRange();
    v.reveal(span);
    if (!state.settings.rightOpen || state.settings.rightTab !== 'review') ctx.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
    document.querySelector(`[data-comment-card="${CSS.escape(list[at].id)}"]`)?.scrollIntoView({ block: 'nearest' });
    return list[at].id;
  }
  const gotoComment = (dir) => go(shownComments(), dir, 'review.noComments');
  async function commentReply(text = null) {
    const c = needComment();
    if (!c) return false;
    const v = text === null ? await ask({ title: t('cmd.commentReply'), icon: 'reply', note: `${c.author}: ${c.text}`, fields: [{ id: 'text', label: t('form.reply'), icon: 'reply', type: 'textarea', rows: 3, value: '', autofocus: true }] }) : { text };
    if (!v?.text?.trim()) return false;
    ctx.edit('comment', () => review.replyComment(view().body, c.id, v.text.trim(), ctx.authorName()));
    ctx.renderRightPanel();
    return true;
  }
  function commentResolve() {
    const c = needComment();
    if (!c) return false;
    ctx.edit('comment', () => review.resolveComment(view().body, c.id, !c.done));
    ctx.renderRightPanel();
    return true;
  }

  // ── changes

  function resolveShown(accept) {
    const list = shownChanges();
    if (!list.length) { ctx.notify('info', t('review.noChanges')); return 0; }
    if (!ctx.edit('review', () => { for (const c of list) review.resolveOne(c.el, accept); })) return 0;
    ctx.notify('success', t(accept ? 'review.accepted' : 'review.rejected', { n: list.length }));
    ctx.renderRightPanel();
    return list.length;
  }
  const locked = () => ctx.activeDoc()?.model?.protection?.mode === 'trackedChanges';
  /** Nobody turns tracking off or accepts changes without the password. values { password, confirm } (to lock), { password } (to unlock) */
  const lockTracking = (values = null) => (locked() ? ctx.word().stopProtection(values) : lock(values));
  async function lock(values) {
    const v = values ?? await ask({ title: t('cmd.lockTracking'), icon: 'lockTracking', note: t('lock.note'), fields: [
      { id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '' }, { id: 'confirm', label: t('encrypt.confirm'), icon: 'fileLock', type: 'password', value: '' }] });
    return v ? ctx.word().restrictEditing({ mode: 'trackedChanges', password: v.password ?? '', confirm: v.confirm ?? v.password ?? '' }) : false;
  }

  // ── who and what

  /** values { hidden: [names], kinds: [kinds] } */
  async function reviewFilter(values = null) {
    const names = reviewers();
    let v = values;
    if (!v) {
      const got = await ask({ title: t('cmd.reviewFilter'), icon: 'reviewFilter', maxHeight: 460, note: t('filter.note'), fields: [
        ...KINDS.map((k) => ({ id: `kind-${k}`, label: t(`filter.${k}`), icon: { ins: 'plus', del: 'minus', comment: 'comment', sign: 'proofSign' }[k], type: 'checkbox', value: filter.kinds.includes(k) })),
        ...names.map((n, i) => ({ id: `who-${i}`, label: n, icon: 'user', type: 'checkbox', value: !filter.hidden.includes(n) })),
      ] });
      if (!got) return false;
      v = { kinds: KINDS.filter((k) => got[`kind-${k}`]), // (The people of other documents stay as they were.)
        hidden: [...filter.hidden.filter((n) => !names.includes(n)), ...names.filter((n, i) => !got[`who-${i}`])] };
    }
    setting({ reviewFilter: { hidden: v.hidden ?? [], without: v.kinds ? KINDS.filter((k) => !v.kinds.includes(k)) : [] } });
    return true;
  }
  /** values { name, color, byAuthor } */
  async function reviewer(values = null) {
    const name = ctx.authorName();
    const v = values ?? await ask({ title: t('cmd.reviewer'), icon: 'reviewer', note: t('reviewer.note'), fields: [
      { id: 'name', label: t('reviewer.name'), icon: 'user', type: 'text', value: name },
      { id: 'color', label: t('reviewer.color'), icon: 'fillColor', type: 'color', value: reviewerColor(name, state.settings.reviewerColors) },
      { id: 'byAuthor', label: t('reviewer.byAuthor'), icon: 'reviewer', type: 'checkbox', value: true }] });
    if (!v) return false;
    const who = (v.name ?? name).trim() || name;
    setting({ author: who, reviewerColors: { ...state.settings.reviewerColors, ...(v.color ? { [who]: v.color } : {}) }, markupByAuthor: v.byAuthor !== false });
    return true;
  }
  /** Per reviewer: [{ name, ins, insChars, del, delChars, comments, replies, done, signs }], the first one everybody. */
  function reviewCounts(v = view()) {
    const blank = (name) => ({ name, ins: 0, insWords: 0, del: 0, delWords: 0, comments: 0, replies: 0, done: 0, signs: 0 });
    const by = new Map(reviewers(v).map((n) => [n, blank(n)]));
    const all = blank('');
    const add = (name, key, n = 1) => { all[key] += n; const o = by.get(name); if (o) o[key] += n; };
    for (const c of allChanges(v)) { add(c.author, c.kind); add(c.author, `${c.kind}Words`, c.text.match(WORDS)?.length ?? 0); }
    for (const c of allComments(v)) {
      add(c.author, c.sign ? 'signs' : 'comments');
      if (c.done) add(c.author, 'done');
      for (const r of c.replies) add(r.author, 'replies');
    }
    return [all, ...by.values()];
  }
  async function reviewStats() {
    const line = (o) => t('reviewStats.line', o);
    const list = reviewCounts();
    await ask({ title: t('cmd.reviewStats'), icon: 'reviewStats', width: 640, labelWidth: 150, maxHeight: 460, fields: list.map((o, i) => ({ id: `s${i}`, type: 'info', icon: i ? 'user' : 'reviewStats', label: i ? o.name : t('reviewStats.all'), value: line(o) })) });
    return list;
  }

  // ── proofreading signs

  /** values { sign, text } */
  async function proofSign(values = null) {
    const v = values ?? await keeping(() => openProofSigns({}));
    if (!v?.sign) return false;
    let id = null;
    ctx.edit('review', (r) => { id = r === view().body ? signs.addSign(r, v.sign, (v.text ?? '').trim(), ctx.authorName()) : null; return Boolean(id); });
    if (!id) { ctx.notify('info', t('sign.where')); return false; }
    if (!state.settings.markupMode || state.settings.markupMode !== 'all') setMode('all');
    ctx.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
    ctx.renderRightPanel();
    return id;
  }
  const gotoSign = (dir) => go(signs.signsIn(view().body).filter((c) => passes(filter, c.author, 'sign')), dir, 'sign.none');
  /** Changes made by a sign are tracked when changes are. */
  function tracked() {
    if (!state.settings.trackChanges) return null;
    const mark = (tag, text) => { const el = document.createElement(tag); el.dataset.author = ctx.authorName(); el.dataset.date = new Date().toISOString().slice(0, 19); if (text) el.textContent = text; return el; };
    return {
      insert: (text) => mark('ins', text),
      remove: (els) => { for (const el of els) { const del = mark('del'); el.before(del); del.append(...el.childNodes); } },
      strip: (nodes, what) => {
        for (const n of nodes) {
          const out = document.createDocumentFragment();
          let from = 0;
          for (const m of n.data.matchAll(what)) { out.append(n.data.slice(from, m.index), mark('del', m[0])); from = m.index + m[0].length; }
          if (!from) continue;
          out.append(n.data.slice(from));
          n.replaceWith(out);
        }
      },
    };
  }
  function applyOne(id) {
    let done = false;
    ctx.edit('review', () => { done = signs.applySign(view().body, id, tracked()); return done; });
    if (!done) ctx.notify('info', t('sign.cannot'));
    ctx.renderRightPanel();
    return done;
  }
  function proofApply() {
    const c = currentComment();
    if (!c?.sign) { ctx.notify('info', t('sign.put')); return false; }
    return applyOne(c.id);
  }
  function proofApplyAll() {
    let n = 0;
    // (From the end: what is carried out does not move what comes before it.)
    ctx.edit('review', () => { for (const c of signs.signsIn(view().body).reverse()) if (passes(filter, c.author, 'sign') && signs.applySign(view().body, c.id, tracked())) n += 1; return n > 0; });
    ctx.notify(n ? 'success' : 'info', n ? t('sign.applied', { n }) : t('sign.none'));
    ctx.renderRightPanel();
    return n;
  }

  // ── on paper

  /** The document as it is printed or written as a PDF: with the comments as a list at its end, when asked for. */
  function forPaper(model) {
    const s = state.settings;
    if (!s.markupPrint || !['all', 'simple'].includes(s.markupMode) || !model?.comments?.length) return model;
    const list = model.comments.filter((c) => passes(filter, c.author, kindOf(c)));
    if (!list.length) return model;
    const text = (str, marks = {}) => ({ type: 'text', text: str, ...marks });
    const p = (inlines, more = {}) => ({ type: 'paragraph', style: 'p', inlines, ...more });
    const when = (d) => (d ? ` (${d.replace('T', ' ').replace('Z', '').slice(0, 16)})` : '');
    const blocks = [{ type: 'pageBreak' }, p([text(t('insp.comments', { n: list.length }), { bold: true, size: 14 })])];
    list.forEach((c, i) => {
      blocks.push(p([text(`${i + 1}. ${c.author || t('review.defaultAuthor')}${when(c.date)}`, { bold: true }), text(`${c.sign ? ` ${signs.signMark(c.sign)} ${t(`sign.${c.sign}`)}` : ''}${c.done ? ` — ${t('review.done')}` : ''}${c.text ? `: ${c.text}` : ''}`)]));
      for (const r of c.replies ?? []) blocks.push(p([text(`↳ ${r.author}${when(r.date)}: `, { bold: true }), text(r.text)], { indentLeft: 18 }));
    });
    return { ...model, blocks: [...model.blocks, ...blocks] };
  }
  /** The rules for the printed page. */
  const paperCss = () => reviewCss(look(), { paper: true, marks: state.settings.markupPrint });

  // ── the commands

  const mode = (id, value) => C(`cmd.${id}`, id, () => setMode(value), { ...has, checked: () => state.settings.markupMode === value });
  const commands = {
    commentNext: C('cmd.commentNext', 'commentNext', () => gotoComment(1), has),
    commentPrev: C('cmd.commentPrev', 'commentPrev', () => gotoComment(-1), has),
    commentReply: C('cmd.commentReply', 'commentReply', () => commentReply(), has),
    commentResolve: C('cmd.commentResolve', 'commentResolve', () => commentResolve(), has),
    markupAll: mode('markupAll', 'all'),
    markupSimple: mode('markupSimple', 'simple'),
    markupNone: mode('markupNone', 'none'),
    markupOriginal: mode('markupOriginal', 'original'),
    markupBalloons: C('cmd.markupBalloons', 'markupBalloons', () => setting({ markupBalloons: !state.settings.markupBalloons }), { ...has, checked: () => state.settings.markupBalloons }),
    markupPrint: C('cmd.markupPrint', 'markupPrint', () => setting({ markupPrint: !state.settings.markupPrint }), { ...has, checked: () => state.settings.markupPrint }),
    reviewFilter: C('cmd.reviewFilter', 'reviewFilter', () => reviewFilter(), { ...has, checked: () => filtering() }),
    reviewer: C('cmd.reviewer', 'reviewer', () => reviewer(), has),
    acceptShown: C('cmd.acceptShown', 'acceptShown', () => resolveShown(true), has),
    rejectShown: C('cmd.rejectShown', 'rejectShown', () => resolveShown(false), has),
    lockTracking: C('cmd.lockTracking', 'lockTracking', () => lockTracking(), { ...has, checked: () => locked() }),
    reviewStats: C('cmd.reviewStats', 'reviewStats', () => reviewStats(), has),
    proofSign: C('cmd.proofSign', 'proofSign', () => proofSign(), has),
    proofNext: C('cmd.proofNext', 'proofNext', () => gotoSign(1), has),
    proofPrev: C('cmd.proofPrev', 'proofPrev', () => gotoSign(-1), has),
    proofApply: C('cmd.proofApply', 'proofApply', () => proofApply(), has),
    proofApplyAll: C('cmd.proofApplyAll', 'proofApplyAll', () => proofApplyAll(), has),
  };
  const menus = {
    markup: ['markupAll', 'markupSimple', 'markupNone', 'markupOriginal', 'sep', 'markupBalloons', 'markupPrint', 'reviewFilter'],
    changes: ['acceptShown', 'rejectShown', 'lockTracking'],
    comments: ['commentNext', 'commentPrev', 'commentReply', 'commentResolve'],
    signs: ['proofSign', 'sep', 'proofNext', 'proofPrev', 'sep', 'proofApply', 'proofApplyAll'],
    more: ['reviewer', 'reviewStats'],
  };
  const items = (ids) => ids.map((id) => ({ label: t(`cmd.${id}`), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) }));
  function contextItems(target) {
    const span = target.closest?.('.doc-body span[data-comment]');
    if (!span || !view()?.body.contains(span)) return [];
    return items([...(span.dataset.commentSign ? ['proofApply'] : []), 'commentReply', 'commentResolve']);
  }

  // ── the page

  function wireView(v) {
    const layout = v.layout.bind(v);
    v.layout = (...args) => {
      // (The look belongs to the document that is shown: it may have other reviewers.)
      if (v === view()) setReviewCss(reviewCss(look(v)));
      const out = layout(...args);
      if (v.el.isConnected) draw(v);
      return out;
    };
    v.stack.addEventListener('click', (event) => {
      const note = event.target.closest?.('[data-review-comment]');
      const change = event.target.closest?.('[data-review-index]');
      if (note) { ctx.showComment(note.dataset.reviewComment); return; }
      const c = change && shownChanges(v)[Number(change.dataset.reviewIndex)];
      if (c) { const r = document.createRange(); r.selectNode(c.el); getSelection().removeAllRanges(); getSelection().addRange(r); ctx.rememberRange(); ctx.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true }); }
    });
  }

  // ── the right panel

  const namesOf = (ids) => ids.map((id) => [id, commands[id].icon, t(`cmd.${id}`).replace('…', '')]);
  /** The rows of the Review tab: how the marks are shown, and the proofreading signs. */
  function reviewRows({ section, row, seg, buttons }) {
    const s = state.settings;
    const list = signs.signsIn(view().body).filter((c) => passes(filter, c.author, 'sign'));
    const rows = list.map((c) => `<div class="insp-sign ${c.done ? 'done' : ''}"><button type="button" class="insp-sign-go" data-comment-go="${escapeHtml(c.id)}" title="${escapeHtml(t('review.goTo'))}"><b>${escapeHtml(signs.signMark(c.sign))}</b><span><em>${escapeHtml(t(`sign.${c.sign}`))}</em>${escapeHtml(c.text ? ` ${c.text}` : '')} <q>${escapeHtml(c.quote.slice(0, 30))}</q></span></button>
      <span class="insp-change-actions">${signs.canApply(c) ? `<button type="button" class="icon-button" data-sign-apply="${escapeHtml(c.id)}" title="${escapeHtml(t('cmd.proofApply'))}" aria-label="${escapeHtml(t('cmd.proofApply'))}">${icon('proofApply')}</button>` : ''}<button type="button" class="icon-button" data-comment-delete="${escapeHtml(c.id)}" title="${escapeHtml(t('sign.remove'))}" aria-label="${escapeHtml(t('sign.remove'))}">${icon('trash')}</button></span></div>`).join('');
    return [
      section('reviewFilter', t('insp.markup'), [
        row('markupAll', t('insp.markupMode'), seg('markupMode', s.markupMode, MODES.map((m) => { const id = `markup${m[0].toUpperCase()}${m.slice(1)}`; return [m, id, t(`cmd.${id}`)]; }))),
        row('markupBalloons', t('insp.markupPlace'), seg('markupBalloons', s.markupBalloons ? '1' : '', [['', 'markupInline', t('markup.inline')], ['1', 'markupBalloons', t('cmd.markupBalloons')]])),
        buttons(namesOf(['reviewFilter', 'reviewer', 'reviewStats', 'lockTracking', 'acceptShown', 'rejectShown'])),
        filtering() ? `<p class="insp-note">${escapeHtml(t('filter.on'))}</p>` : '',
      ].join('')),
      section('proofSign', t('insp.signs', { n: list.length }), [
        buttons(namesOf(['proofSign', 'proofApplyAll'])),
        `<div class="insp-changes">${rows || `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('sign.none'))}</span></div>`}</div>`,
      ].join('')),
    ].join('');
  }
  function panelClick(key, value) {
    if (key === 'markupMode') { setMode(value); return true; }
    if (key === 'markupBalloons') { setting({ markupBalloons: value === '1' }); return true; }
    return false;
  }
  /** A press on one of this tab's own buttons. */
  function reviewClick(target) {
    const apply = target.closest('[data-sign-apply]');
    if (apply) { applyOne(apply.dataset.signApply); return true; }
    const reply = target.closest('[data-reply-delete]');
    if (reply) {
      const [id, n] = [reply.dataset.replyDelete, Number(reply.dataset.n)];
      ctx.edit('comment', () => review.deleteReply(view().body, id, n));
      ctx.renderRightPanel();
      return true;
    }
    return false;
  }

  return { commands, menus, contextItems, wireView, panelClick, reviewRows, reviewClick, api: {
    shownChanges, shownComments, reviewers, reviewCounts, gotoComment, commentReply, commentResolve, resolveShown, lockTracking, trackingLocked: locked, reviewFilter, reviewer, reviewStats, proofSign, proofApply, proofApplyAll, applySign: applyOne, forPaper, paperCss, refreshReview: refresh, signsIn: () => signs.signsIn(view().body),
    reviewerColor: (name) => (state.settings.markupByAuthor ? reviewerColor(name, state.settings.reviewerColors) : ''),
  } };
}
