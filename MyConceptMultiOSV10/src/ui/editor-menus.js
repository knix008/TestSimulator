// The editor's in-page menus (src/ui/popover.js panels): "/" commands, "@" mentions, "[[" page links,
// ":" emoji, the selection toolbar, the block menu (⋮⋮), colours, Turn into, Move to, links, equations,
// media and URLs, code languages, simple tables, buttons, synced blocks, comments, resizing.
import { BLOCK_COLORS, BLOCK_TYPES, CODE_LANGUAGES, SLASH_GROUPS, TURN_TYPES, cloneBlocks, createBlock, findBlock, isTextType, walk } from '../domain/blocks.js';
import { formatDate, isoDate, addDays, parseLooseDate, timeAgo } from '../domain/dates.js';
import { searchEmoji } from '../domain/emoji.js';
import { texToMathml } from '../domain/math.js';
import { escapeHtml, isEmptyRich, plainText, sanitizeInline, safeHref } from '../domain/richtext.js';
import { icon } from '../icons.js';
import { pageIconHtml, renderRich } from './blocks-render.js';
import { caretRect, caretToEnd, getSelectionOffsets, lengthOf, pointAt, setCaret } from './caret.js';
import { closeAllPopovers, openPopover, topPopover } from './popover.js';
import { createFullPageDatabase, createInlineDatabase, createLinkedView } from './dbview.js';
import { REMIND_OPTIONS } from '../domain/collab.js';

const esc = escapeHtml;
const L = (editor) => editor.app.lang();
const label = (editor, type) => { const def = BLOCK_TYPES[type]; return def ? (L(editor) === 'ko' ? def.ko : def.en) : editor.t(`block.${type}`, null, type); };
const desc = (editor, type) => { const def = BLOCK_TYPES[type]; return def ? (L(editor) === 'ko' ? def.descKo : def.descEn) : ''; };

// ───────────────────────── trigger menus: / @ [[ :

/** Opens the menu for a trigger just typed in `field`. kind: slash | mention | link | emoji. */
export function openSlashMenu(editor, field, kind, triggerLength = null) {
  const length = triggerLength ?? (kind === 'link' ? 2 : 1);
  const at = getSelectionOffsets(field);
  if (!at) return;
  closeAllPopovers();
  const state = { field, kind, start: at.start - length, length, blockId: field.closest('.block')?.dataset.id, query: kind === 'emoji' ? plainTextRange(field, at.start - length + 1, at.start) : '', misses: 0 };
  editor.slash = state;
  state.pop = openPopover({
    anchor: caretRect(field),
    className: `trigger-menu trigger-${kind}`,
    html: triggerHtml(editor, state),
    navigable: true,
    width: kind === 'emoji' ? 360 : 340,
    onClick: (target) => chooseTrigger(editor, target),
    onClose: () => { if (editor.slash === state) editor.slash = null; },
  });
}

function plainTextRange(field, from, to) {
  return plainText(sanitizeInline(field.innerHTML)).slice(from, to);
}

/** Follows the typing after the trigger: filters, or closes when the trigger is gone. */
export function updateTrigger(editor, field) {
  const state = editor.slash;
  if (!state || state.field !== field) return;
  const at = getSelectionOffsets(field);
  const text = plainText(sanitizeInline(field.innerHTML));
  const trigger = state.kind === 'link' ? '[[' : state.kind === 'slash' ? '/' : state.kind === 'mention' ? '@' : ':';
  if (!at || at.start <= state.start || text.slice(state.start, state.start + trigger.length) !== trigger) { state.pop.close(); return; }
  state.query = text.slice(state.start + state.length - (state.kind === 'emoji' ? state.length - 1 : 0), at.start);
  if (state.kind === 'emoji') state.query = text.slice(state.start + 1, at.start);
  const html = triggerHtml(editor, state);
  const empty = !/class="pop-item/.test(html);
  state.misses = empty ? state.misses + 1 : 0;
  // Nothing matches for a while (or a double space): the user is just writing.
  if ((empty && state.misses > 2) || /\s{2}$/.test(state.query) || (state.kind === 'emoji' && /\s/.test(state.query))) { state.pop.close(); return; }
  state.pop.update(html);
  state.pop.reposition(caretRect(field));
}

export function triggerKey(editor, e) {
  const state = editor.slash;
  if (!state || state.pop.closed) { editor.slash = null; return false; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); state.pop.move(e.key === 'ArrowDown' ? 1 : -1); return true; }
  if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) {
    const active = state.pop.active();
    if (!active) { state.pop.close(); return false; }
    e.preventDefault();
    chooseTrigger(editor, active);
    return true;
  }
  if (e.key === 'Escape') { e.preventDefault(); state.pop.close(); return true; }
  if (state.kind === 'emoji' && e.key === ':' ) { const active = state.pop.active(); if (active) { e.preventDefault(); chooseTrigger(editor, active); return true; } }
  return false;
}

function slashItems(editor, query) {
  const q = query.trim().toLowerCase();
  const all = Object.entries(BLOCK_TYPES).filter(([type]) => type !== 'columns');
  if (!q) return all;
  return all.filter(([type, def]) => `${def.ko} ${def.en} ${def.keys} ${type}`.toLowerCase().includes(q))
    .sort(([, a], [, b]) => Number(!`${a.ko} ${a.en}`.toLowerCase().startsWith(q)) - Number(!`${b.ko} ${b.en}`.toLowerCase().startsWith(q)));
}

function triggerHtml(editor, state) {
  const t = editor.t;
  const q = state.query ?? '';
  if (state.kind === 'slash') {
    const items = slashItems(editor, q);
    if (!items.length) return `<div class="pop-empty">${esc(t('editor.slash.none'))}</div>`;
    let html = '<div class="pop-scroll">';
    for (const group of SLASH_GROUPS) {
      const rows = items.filter(([, def]) => def.group === group);
      if (!rows.length) continue;
      if (!q) html += `<div class="pop-section">${esc(t(`editor.slash.${group}`))}</div>`;
      html += rows.map(([type, def]) => `<button class="pop-item slash-item" data-type="${type}"><span class="slash-icon">${icon(def.icon)}</span><span class="slash-text"><b>${esc(label(editor, type))}</b><small>${esc(desc(editor, type))}</small></span>${def.md ? `<kbd>${esc(def.md)}</kbd>` : ''}</button>`).join('');
    }
    return `${html}</div><div class="pop-foot">${esc(t('editor.slash.hint'))}</div>`;
  }
  if (state.kind === 'emoji') {
    const list = searchEmoji(q, 48);
    if (!list.length) return `<div class="pop-empty">${esc(t('editor.emoji.none'))}</div>`;
    return `<div class="emoji-suggest">${list.map((e) => `<button class="pop-item emoji-item" data-emoji="${esc(e.char)}" title="${esc(e.words)}">${esc(e.char)}</button>`).join('')}</div>`;
  }
  // Mentions and page links.
  const pages = editor.ws.search(q, { limit: q ? 8 : 6 }).filter((r) => r.page.id !== editor.pageId || q);
  const recent = !q ? editor.ws.data.recent.map((id) => editor.ws.page(id)).filter((p) => p && !editor.ws.isDeleted(p.id)).slice(0, 6) : null;
  const pageRows = (recent ?? pages.map((r) => r.page)).map((page) => `<button class="pop-item mention-item" data-page="${page.id}">${pageIconHtml(page, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(page.id, t('common.untitled')))}</span><small class="pop-path">${esc(editor.ws.path(page.id).slice(0, -1).map((p) => editor.ws.title(p.id, t('common.untitled'))).join(' / '))}</small></button>`).join('');
  let html = `<div class="pop-scroll">${pageRows ? `<div class="pop-section">${esc(t(q ? 'editor.mention.pages' : 'editor.mention.recent'))}</div>${pageRows}` : ''}`;
  if (state.kind === 'mention') {
    const people = editor.ws.data.members.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));
    if (people.length) html += `<div class="pop-section">${esc(t('editor.mention.people'))}</div>${people.map((m) => `<button class="pop-item mention-item" data-user="${m.id}"><span class="avatar" style="background:${esc(m.color)}">${esc(m.name.slice(0, 1).toUpperCase())}</span><span class="pop-label">${esc(m.name)}</span></button>`).join('')}`;
    const dbs = editor.ws.databases().filter((db) => !editor.ws.isDeleted(db.id) && (!q || editor.ws.title(db.id, '').toLowerCase().includes(q.toLowerCase()))).slice(0, 5);
    if (dbs.length && q) html += `<div class="pop-section">${esc(t('editor.mention.databases'))}</div>${dbs.map((db) => `<button class="pop-item mention-item" data-page="${db.id}">${pageIconHtml(db, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(db.id, t('common.untitled')))}</span><small class="pop-path">${esc(t('editor.mention.database'))}</small></button>`).join('')}`;
    const dates = [['today', 0], ['tomorrow', 1], ['yesterday', -1]].filter(([key]) => !q || t(`editor.mention.${key}`).toLowerCase().includes(q.toLowerCase()) || key.includes(q.toLowerCase()));
    const live = [['liveToday', 'today'], ['liveNow', 'now']].filter(([key, value]) => !q || t(`editor.mention.${key}`).toLowerCase().includes(q.toLowerCase()) || value.includes(q.toLowerCase()));
    const remindRow = !q || /remind|알림|리마인/i.test(q) || t('editor.mention.remind').toLowerCase().includes(q.toLowerCase());
    const typed = q ? parseLooseDate(q) : null;
    if (dates.length || typed || live.length || remindRow) {
      html += `<div class="pop-section">${esc(t('editor.mention.dates'))}</div>`;
      if (typed) html += `<button class="pop-item mention-item" data-date="${typed}">${icon('mentionDate')}<span class="pop-label">${esc(formatDate(typed, { language: L(editor) }))}</span></button>`;
      html += dates.map(([key, offset]) => `<button class="pop-item mention-item" data-date="${isoDate(addDays(new Date(), offset))}">${icon('mentionDate')}<span class="pop-label">${esc(t(`editor.mention.${key}`))}</span><small class="pop-path">${esc(formatDate(isoDate(addDays(new Date(), offset)), { language: L(editor) }))}</small></button>`).join('');
      html += live.map(([key, value]) => `<button class="pop-item mention-item" data-date="${value}">${icon('clock')}<span class="pop-label">${esc(t(`editor.mention.${key}`))}</span><small class="pop-path">${esc(t('editor.mention.liveHint'))}</small></button>`).join('');
      html += `<button class="pop-item mention-item" data-date-pick="1">${icon('dbCalendar')}<span class="pop-label">${esc(t('editor.mention.pickDate'))}</span></button>`;
      if (remindRow) html += `<button class="pop-item mention-item" data-date-pick="remind">${icon('alarm')}<span class="pop-label">${esc(t('editor.mention.remind'))}</span><small class="pop-path">${esc(t('editor.mention.remindHint'))}</small></button>`;
    }
  }
  if (q) html += `<div class="pop-section">${esc(t('editor.mention.new'))}</div><button class="pop-item mention-item" data-new-page="1">${icon('newPage')}<span class="pop-label">${esc(t('editor.mention.newPage', { title: q }))}</span></button>`;
  return `${html}</div>`;
}

/** Removes the typed trigger ("/quer") and returns the field's caret offset where it was. */
function removeTrigger(editor, state) {
  const field = state.field;
  if (!field.isConnected) return 0;
  const at = getSelectionOffsets(field) ?? { start: lengthOf(field) };
  const a = pointAt(field, state.start);
  const b = pointAt(field, at.start);
  const range = document.createRange();
  try { range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset); range.deleteContents(); } catch { /* moved */ }
  setCaret(field, state.start);
  editor.storeField(field);
  return state.start;
}

function chooseTrigger(editor, target) {
  const state = editor.slash;
  if (!state) return;
  state.pop.close();
  editor.slash = null;
  removeTrigger(editor, state);
  const field = state.field;
  if (target.dataset.type) { applySlash(editor, state.blockId, target.dataset.type, field); return; }
  if (target.dataset.emoji) { insertInline(editor, field, esc(target.dataset.emoji), false); return; }
  if (target.dataset.page) { insertInline(editor, field, `<span class="mention" data-page="${esc(target.dataset.page)}" contenteditable="false">@</span>`); return; }
  if (target.dataset.user) { insertInline(editor, field, `<span class="mention" data-user="${esc(target.dataset.user)}" contenteditable="false">@</span>`); return; }
  if (target.dataset.date) { insertInline(editor, field, `<span class="mention" data-date="${esc(target.dataset.date)}" contenteditable="false">@</span>`); return; }
  if (target.dataset.datePick) { pickDateInline(editor, field, { remind: target.dataset.datePick === 'remind' }); return; }
  if (target.dataset.newPage) {
    const page = editor.ws.createPage({ parent: { type: 'page', id: editor.pageId }, title: state.query.trim(), afterBlockId: state.blockId });
    insertInline(editor, field, `<span class="mention" data-page="${page.id}" contenteditable="false">@</span>`);
  }
}

/** Inserts rich HTML at the caret of `field` (mentions, emoji, equations), with a space after atoms. */
export function insertInline(editor, field, html, atom = true) {
  field.focus();
  const selection = document.getSelection();
  if (!selection.rangeCount || !field.contains(selection.anchorNode)) caretToEnd(field);
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const box = document.createElement('div');
  box.innerHTML = renderRich(html, editor.ctx());
  const nodes = [...box.childNodes];
  const fragment = document.createDocumentFragment();
  for (const node of nodes) fragment.append(node);
  const last = nodes.at(-1);
  range.insertNode(fragment);
  let after = last;
  if (atom) {
    const space = document.createTextNode('\u00a0');
    last.after(space);
    after = space;
  }
  const caret = document.createRange();
  if (after.nodeType === 3) caret.setStart(after, after.data.length); else caret.setStartAfter(after);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  editor.storeField(field);
}

/** The date / time / reminder form of a date mention. */
function dateFormHtml(editor, { date, time = '', remind = 'none', removable = false }) {
  const t = editor.t;
  return `<div class="pop-pad date-form"><label class="pop-field"><span>${icon('mentionDate')}${esc(t('editor.mention.date'))}</span><input type="date" name="date" value="${esc(date)}"></label>
    <label class="pop-field"><span>${icon('clock')}${esc(t('editor.mention.time'))}</span><input type="time" name="time" value="${esc(time)}"></label>
    <label class="pop-field"><span>${icon('alarm')}${esc(t('editor.mention.remindLabel'))}</span><select name="remind">${REMIND_OPTIONS.map((o) => `<option value="${o}" ${o === remind ? 'selected' : ''}>${esc(t(`remind.${o}`))}</option>`).join('')}</select></label>
    <div class="pop-actions">${removable ? `<button class="button small" data-pop="remove">${icon('trash')}<span>${esc(t('common.remove'))}</span></button>` : ''}<span class="grow"></span><button class="button primary small" data-pop="ok">${icon('check')}<span>${esc(t('common.ok'))}</span></button></div></div>`;
}

const readDateForm = (pop) => {
  const date = pop.el.querySelector('[name="date"]').value;
  const time = pop.el.querySelector('[name="time"]').value;
  const remind = pop.el.querySelector('[name="remind"]').value;
  return { value: date ? `${date}${time ? `T${time}` : ''}` : '', remind: remind === 'none' ? null : remind };
};
const dateMentionHtml = ({ value, remind }) => `<span class="mention" data-date="${esc(value)}"${remind ? ` data-remind="${esc(remind)}"` : ''} contenteditable="false">@</span>`;

function pickDateInline(editor, field, { remind = false } = {}) {
  const anchor = caretRect(field);
  const today = isoDate(new Date());
  openPopover({
    anchor, className: 'date-pop', width: 280, focus: 'input',
    html: dateFormHtml(editor, { date: today, time: remind ? '09:00' : '', remind: remind ? '0' : 'none' }),
    onClick: (target, e, pop) => {
      if (target.dataset.pop !== 'ok') return;
      const value = readDateForm(pop);
      pop.close();
      if (value.value) insertInline(editor, field, dateMentionHtml(value));
    },
    onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="ok"]').click(); return true; } return false; },
  });
}

/** A click on a date mention: change its date, time or reminder, or remove it. */
export function openDateMention(editor, el) {
  const field = el.closest('[data-field], [data-cell]');
  if (!field) return;
  const raw = el.dataset.date;
  const fixed = raw === 'today' ? isoDate(new Date()) : raw === 'now' ? `${isoDate(new Date())}T${new Date().toTimeString().slice(0, 5)}` : raw;
  openPopover({
    anchor: el, className: 'date-pop', width: 280,
    html: dateFormHtml(editor, { date: fixed.slice(0, 10), time: fixed.length > 10 ? fixed.slice(11, 16) : '', remind: el.dataset.remind ?? 'none', removable: true }),
    onClick: (target, e, pop) => {
      const act = target.dataset.pop;
      if (act !== 'ok' && act !== 'remove') return;
      const value = readDateForm(pop);
      pop.close();
      if (act === 'remove' || !value.value) el.remove();
      else {
        const box = document.createElement('div');
        box.innerHTML = renderRich(dateMentionHtml(value), editor.ctx());
        el.replaceWith(...box.childNodes);
      }
      editor.storeField(field);
    },
    onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="ok"]').click(); return true; } return false; },
  });
}

/** What a slash command does. */
export function applySlash(editor, blockId, type, field) {
  const at = editor.find(blockId);
  if (!at) return;
  const empty = isEmptyRich(at.block.text) && !at.block.children?.length && at.block.type === 'text';
  const def = BLOCK_TYPES[type];
  const insert = (block, focus = 'start') => {
    if (empty) {
      editor.edit('op.addBlock', (page) => { const here = findBlock(page.blocks, blockId); here.list.splice(here.index, 1, block); }, focus ? { blockId: block.id, field: block.type === 'code' ? 'code' : 'text', offset: 0 } : null);
    } else editor.insertAfter(blockId, block, { focus });
    return block;
  };
  if (def?.inline) {
    field.focus();
    if (type === 'mentionPage') { insertTriggerText(field, '@'); openSlashMenu(editor, field, 'link', 1); return; }
    if (type === 'mentionUser' || type === 'mentionDate') { insertTriggerText(field, '@'); openSlashMenu(editor, field, 'mention', 1); return; }
    if (type === 'emoji') { editor.app.pickEmoji(field).then((value) => { if (value && !value.startsWith('file:')) insertInline(editor, field, esc(value), false); }); return; }
    if (type === 'inlineEquation') { insertInline(editor, field, '<span class="eq" data-tex="" contenteditable="false">x</span>'); const eq = [...field.querySelectorAll('.eq')].find((el) => !el.dataset.tex); if (eq) openInlineEquation(editor, eq); return; }
  }
  if (def?.turn && empty) { editor.turnBlocks([blockId], type); return; }
  if (def?.turn) { insert(createBlock(type)); return; }
  if (def?.db) { createInlineDatabase(editor.app, editor.pageId, blockId, def.db); return; }
  if (def?.cols) { const block = createBlock(`columns${def.cols}`); insert(block, null); requestAnimationFrame(() => editor.focusBlock(block.children[0].children[0].id, 0)); return; }
  switch (type) {
    case 'page': {
      const page = editor.ws.createPage({ parent: { type: 'page', id: editor.pageId }, afterBlockId: blockId });
      editor.app.openPage(page.id, { focusTitle: true });
      return;
    }
    case 'fullDb': { const db = createFullPageDatabase(editor.app, { type: 'page', id: editor.pageId }, 'table', blockId); editor.app.openPage(db.id, { focusTitle: true }); return; }
    case 'link': openPagePicker(editor, caretRect(field), { onPick: (id) => insert(createBlock('link', '', { pageId: id }), null) }); return;
    case 'linkedDb': openPagePicker(editor, caretRect(field), { databases: true, onPick: (id) => createLinkedView(editor.app, editor.pageId, blockId, id) }); return;
    case 'code': insert(createBlock('code')); return;
    case 'table': insert(createBlock('table'), null); requestAnimationFrame(() => editor.applyFocus({ blockId: editor.find(blockId) ? findNextId(editor, blockId) : blockId, field: 'text', cell: '0,0', offset: 0 })); return;
    case 'equation': { const block = insert(createBlock('equation'), null); requestAnimationFrame(() => openEquationEditor(editor, block.id)); return; }
    case 'image': case 'video': case 'audio': case 'file': { const block = insert(createBlock(type), null); requestAnimationFrame(() => { const el = editor.host.querySelector(`.block[data-id="${block.id}"] [data-act="media-pick"]`); if (el) openMediaPicker(editor, block.id, el); }); return; }
    case 'bookmark': case 'embed': { const block = insert(createBlock(type), null); requestAnimationFrame(() => { const el = editor.host.querySelector(`.block[data-id="${block.id}"] [data-act="url-pick"]`); if (el) openUrlPicker(editor, block.id, el); }); return; }
    case 'divider': case 'toc': case 'breadcrumb': {
      const block = createBlock(type);
      const next = createBlock('text');
      editor.edit('op.addBlock', (page) => {
        const here = findBlock(page.blocks, blockId);
        if (empty) here.list.splice(here.index, 1, block, next);
        else here.list.splice(here.index + 1, 0, block, next);
      }, { blockId: next.id, field: 'text', offset: 0 });
      return;
    }
    case 'button': { const block = insert(createBlock('button'), null); requestAnimationFrame(() => { const el = editor.host.querySelector(`.block[data-id="${block.id}"] [data-act="button-edit"]`); if (el) openButtonEditor(editor, block.id, el); }); return; }
    case 'synced': { const block = createBlock('synced'); block.children = [createBlock('text')]; insert(block, null); requestAnimationFrame(() => editor.focusBlock(block.children[0].id, 0)); return; }
    case 'ai': { const block = insert(createBlock('ai'), null); requestAnimationFrame(() => { const el = editor.host.querySelector(`.block[data-id="${block.id}"] [data-act="ai-edit"]`); if (el) editor.app.ai?.editBlockPrompt(editor, block.id, el); }); return; }
    default: insert(createBlock(type));
  }
}

function findNextId(editor, blockId) {
  const at = editor.find(blockId);
  if (!at) return blockId;
  const next = at.list[at.index + 1];
  return next?.type === 'table' ? next.id : at.block.type === 'table' ? at.block.id : blockId;
}

function insertTriggerText(field, text) {
  const selection = document.getSelection();
  if (!selection.rangeCount || !field.contains(selection.anchorNode)) caretToEnd(field);
  document.execCommand('insertText', false, text);
}

/** Choose a page (or a database) from a searchable list. */
export function openPagePicker(editor, anchor, { databases = false, exclude = null, onPick, title = null }) {
  const t = editor.t;
  const render = (query) => {
    const results = editor.ws.search(query, { limit: 40, includeRows: !databases })
      .map((r) => r.page).filter((p) => (!databases || p.database) && p.id !== exclude);
    return `<div class="pop-pad"><input class="pop-search" name="q" data-focus-key="q" placeholder="${esc(title ?? t(databases ? 'editor.pickDatabase' : 'editor.pickPage'))}" value="${esc(query)}"></div>
      <div class="pop-scroll">${results.length ? results.map((p) => `<button class="pop-item" data-page="${p.id}">${pageIconHtml(p, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(p.id, t('common.untitled')))}</span><small class="pop-path">${esc(editor.ws.path(p.id).slice(0, -1).map((x) => editor.ws.title(x.id, t('common.untitled'))).join(' / '))}</small></button>`).join('') : `<div class="pop-empty">${esc(t('editor.noResults'))}</div>`}</div>`;
  };
  let query = '';
  openPopover({
    anchor, className: 'page-picker', width: 360, navigable: true, focus: '.pop-search', html: render(''),
    onInput: (target, e, pop) => { if (target.name === 'q') { query = target.value; pop.update(render(query)); } },
    onClick: (target, e, pop) => { if (target.dataset.page) { pop.close(); onPick(target.dataset.page); } },
  });
}

// ───────────────────────── selection toolbar

const TEXT_CODES = { gray: '#787774', brown: '#9f6b53', orange: '#d9730d', yellow: '#cb912f', green: '#448361', blue: '#337ea9', purple: '#9065b0', pink: '#c14c8a', red: '#d44c47', default: '#010203' };
const BG_CODES = { gray: '#f1f1ef', brown: '#f4eeee', orange: '#fbecdd', yellow: '#fbf3db', green: '#edf3ec', blue: '#e7f3f8', purple: '#f6f3f9', pink: '#faf1f5', red: '#fdebec', default: '#fefefd' };
const hexOf = (value) => {
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value ?? '');
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  return String(value ?? '').toLowerCase();
};

/** The field and range of a non-empty text selection inside one editor field, or null. */
function selectedField(editor) {
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const field = start?.closest?.('[data-field="text"], [data-field="caption"], [data-cell]');
  if (!field || !editor.host.contains(field) || !field.contains(range.endContainer) || field.closest('.db-host')) return null;
  if (!plainText(range.toString()).trim() && !range.cloneContents().querySelector?.('.mention, .eq')) return null;
  return { field, range };
}

let toolbar = null;

export function updateSelectionToolbar(editor) {
  const found = editor.editable ? selectedField(editor) : null;
  if (!found) {
    if (toolbar && !toolbar.closed && !toolbar.el.contains(document.activeElement) && toolbar.editor === editor) { toolbar.close(); toolbar = null; }
    return;
  }
  const rect = found.range.getBoundingClientRect();
  const html = toolbarHtml(editor, found.field);
  if (toolbar && !toolbar.closed && toolbar.editor === editor) { toolbar.update(html); toolbar.reposition(rect); return; }
  toolbar = openPopover({
    anchor: rect, placement: 'above', className: 'selection-toolbar', html, nested: true,
    onClick: (target) => toolbarAction(editor, target),
  });
  toolbar.editor = editor;
}

function toolbarHtml(editor, field) {
  const t = editor.t;
  const state = (cmd) => { try { return document.queryCommandState(cmd); } catch { return false; } };
  const blockEl = field.closest('.block');
  const type = blockEl?.dataset.type;
  const btn = (id, glyph, title, active = false) => `<button class="tb-btn ${active ? 'active' : ''}" data-pop="${id}" title="${esc(title)}">${icon(glyph)}</button>`;
  const inCode = Boolean(document.getSelection()?.anchorNode?.parentElement?.closest('code'));
  return `<div class="tb-row">
    ${editor.app.ai ? `<button class="tb-btn tb-ai" data-pop="ai" title="${esc(t('ai.askAi'))} (Ctrl+J)">${icon('aiSparkle')}<span>${esc(t('ai.askAiShort'))}</span></button><span class="tb-sep"></span>` : ''}
    ${field.dataset.field === 'text' ? `<button class="tb-btn tb-turn" data-pop="turn" title="${esc(t('editor.turnInto'))}">${icon(BLOCK_TYPES[type]?.icon ?? 'blkText')}<span>${esc(label(editor, type))}</span>${icon('chevronDown')}</button><span class="tb-sep"></span>` : ''}
    ${btn('link', 'link', `${t('editor.fmt.link')} (Ctrl+K)`)}
    <span class="tb-sep"></span>
    ${btn('bold', 'bold', `${t('editor.fmt.bold')} (Ctrl+B)`, state('bold'))}
    ${btn('italic', 'italic', `${t('editor.fmt.italic')} (Ctrl+I)`, state('italic'))}
    ${btn('underline', 'underline', `${t('editor.fmt.underline')} (Ctrl+U)`, state('underline'))}
    ${btn('strike', 'strike', `${t('editor.fmt.strike')} (Ctrl+Shift+S)`, state('strikeThrough'))}
    ${btn('code', 'blkCode', `${t('editor.fmt.code')} (Ctrl+E)`, inCode)}
    ${btn('equation', 'inlineEquation', t('editor.fmt.equation'))}
    <span class="tb-sep"></span>
    <button class="tb-btn tb-color" data-pop="color" title="${esc(t('editor.fmt.color'))}"><span class="tb-a">A</span>${icon('chevronDown')}</button>
    ${btn('clear', 'clearFormat', t('editor.fmt.clear'))}
    ${editor.app.settings.showComments && blockEl ? `<span class="tb-sep"></span>${btn('comment', 'commentAdd', `${t('editor.fmt.comment')} (Ctrl+Shift+M)`)}` : ''}
  </div>`;
}

function toolbarAction(editor, target) {
  const found = selectedField(editor);
  const field = found?.field;
  if (!field) return;
  const id = target.dataset.pop;
  const run = (cmd) => { document.execCommand(cmd); editor.storeField(field); updateSelectionToolbar(editor); };
  switch (id) {
    case 'ai': { const text = found.range.toString(); const range = found.range.cloneRange(); toolbar?.close(); toolbar = null; return editor.app.ai?.openForSelection(editor, field, range, text); }
    case 'bold': return run('bold');
    case 'italic': return run('italic');
    case 'underline': return run('underline');
    case 'strike': return run('strikeThrough');
    case 'clear': document.execCommand('removeFormat'); unwrapAll(field, found.range, 'code'); editor.storeField(field); return updateSelectionToolbar(editor);
    case 'code': return toggleInlineCode(editor, field);
    case 'link': return openLinkEditor(editor, field);
    case 'equation': {
      const text = found.range.toString();
      found.range.deleteContents();
      insertInline(editor, field, `<span class="eq" data-tex="${esc(text)}" contenteditable="false">x</span>`);
      return undefined;
    }
    case 'color': return openColorMenu(editor, target, (color) => applyInlineColor(editor, field, color, found.range), { nested: true });
    case 'turn': return openTurnInto(editor, [field.closest('.block').dataset.id], target, { nested: true });
    case 'comment': return openComments(editor, field.closest('.block').dataset.id, { compose: true, quote: found.range.toString() });
    default: return undefined;
  }
}

function unwrapAll(field, range, tag) {
  for (const el of [...field.querySelectorAll(tag)]) if (range.intersectsNode(el)) el.replaceWith(...el.childNodes);
}

/** Ctrl+E: the selection becomes inline code, or stops being code. */
export function toggleInlineCode(editor, field) {
  const selection = document.getSelection();
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const inside = range.startContainer.parentElement?.closest('code');
  if (inside && field.contains(inside)) { inside.replaceWith(...inside.childNodes); editor.storeField(field); return; }
  if (range.collapsed) return;
  const code = document.createElement('code');
  code.textContent = range.toString();
  range.deleteContents();
  range.insertNode(code);
  const after = document.createRange();
  after.setStartAfter(code);
  after.collapse(true);
  selection.removeAllRanges();
  selection.addRange(after);
  editor.storeField(field);
  updateSelectionToolbar(editor);
}

/** Text or background colour on the selection ('red', 'red_bg', 'default'). */
export function applyInlineColor(editor, field, color, range = null) {
  const selection = document.getSelection();
  if (range) { selection.removeAllRanges(); selection.addRange(range); }
  if (!selection.rangeCount || selection.isCollapsed) return;
  editor.lastColor = color;
  const bg = color.endsWith('_bg');
  const name = bg ? color.slice(0, -3) : color;
  document.execCommand('styleWithCSS', false, bg);
  if (bg) document.execCommand('hiliteColor', false, BG_CODES[name] ?? BG_CODES.default);
  else document.execCommand('foreColor', false, TEXT_CODES[name] ?? TEXT_CODES.default);
  document.execCommand('styleWithCSS', false, false);
  normalizeColors(field);
  editor.storeField(field);
}

/** <font color> and style colours from execCommand become data-color / data-bg names. */
function normalizeColors(field) {
  const textBy = Object.fromEntries(Object.entries(TEXT_CODES).map(([k, v]) => [v, k]));
  const bgBy = Object.fromEntries(Object.entries(BG_CODES).map(([k, v]) => [v, k]));
  for (const font of [...field.querySelectorAll('font[color]')]) {
    const name = textBy[hexOf(font.getAttribute('color'))];
    const span = document.createElement('span');
    if (name && name !== 'default') span.dataset.color = name;
    span.append(...font.childNodes);
    font.replaceWith(span);
  }
  for (const el of [...field.querySelectorAll('[style]')]) {
    const fg = textBy[hexOf(el.style.color)];
    const bg = bgBy[hexOf(el.style.backgroundColor)];
    if (fg) { if (fg === 'default') delete el.dataset.color; else el.dataset.color = fg; }
    if (bg) { if (bg === 'default') delete el.dataset.bg; else el.dataset.bg = bg; }
    el.removeAttribute('style');
  }
}

export function openColorMenu(editor, anchor, onPick, { nested = false, current = null } = {}) {
  const t = editor.t;
  const swatch = (color, bg) => `<button class="pop-item color-item" data-color="${bg ? `${color}_bg` : color}"><span class="color-swatch ${bg ? `bg-${color}` : `color-${color}`}">A</span><span class="pop-label">${esc(t(`color.${color}`))}</span>${current === (bg ? `${color}_bg` : color) ? icon('check') : ''}</button>`;
  return openPopover({
    anchor, nested, placement: nested ? 'right' : 'below', className: 'color-menu', width: 220, navigable: true,
    html: `<div class="pop-scroll"><div class="pop-section">${esc(t('editor.color.text'))}</div>${BLOCK_COLORS.map((c) => swatch(c, false)).join('')}<div class="pop-section">${esc(t('editor.color.background'))}</div>${BLOCK_COLORS.map((c) => swatch(c, true)).join('')}</div>`,
    onClick: (target, e, pop) => { if (!target.dataset.color) return; pop.close(); onPick(target.dataset.color === 'default_bg' ? 'default' : target.dataset.color); },
  });
}

export function openTurnInto(editor, ids, anchor, { nested = false } = {}) {
  const t = editor.t;
  const current = editor.find(ids[0])?.block.type;
  return openPopover({
    anchor, nested, placement: nested ? 'right' : 'below', className: 'turn-menu', width: 240, navigable: true,
    html: `<div class="pop-section">${esc(t('editor.turnInto'))}</div><div class="pop-scroll">${TURN_TYPES.map((type) => `<button class="pop-item" data-type="${type}"><span class="slash-icon small">${icon(BLOCK_TYPES[type].icon)}</span><span class="pop-label">${esc(label(editor, type))}</span>${type === current ? icon('check') : ''}</button>`).join('')}</div>`,
    onClick: (target, e, pop) => { if (!target.dataset.type) return; closeAllPopovers(); editor.turnBlocks(ids, target.dataset.type); },
  });
}

// ───────────────────────── links

export function openLinkEditor(editor, field) {
  const selection = document.getSelection();
  const range = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const existing = range?.startContainer.parentElement?.closest('a');
  const t = editor.t;
  let query = existing?.getAttribute('href') ?? '';
  const render = () => {
    const isUrl = /^(https?:|mailto:|www\.|[\w-]+\.[a-z]{2,})/i.test(query.trim());
    const pages = query.trim() && !isUrl ? editor.ws.search(query, { limit: 6 }).map((r) => r.page) : [];
    return `<div class="pop-pad"><input class="pop-search" name="url" data-focus-key="url" placeholder="${esc(t('editor.link.placeholder'))}" value="${esc(query)}"></div>
      <div class="pop-scroll">
        ${isUrl ? `<button class="pop-item" data-url="${esc(query.trim())}">${icon('link')}<span class="pop-label">${esc(query.trim())}</span><small>${esc(t('editor.link.web'))}</small></button>` : ''}
        ${pages.map((p) => `<button class="pop-item" data-page="${p.id}">${pageIconHtml(p, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(p.id, t('common.untitled')))}</span></button>`).join('')}
        ${existing ? `<button class="pop-item" data-remove="1">${icon('unlink')}<span class="pop-label">${esc(t('editor.link.remove'))}</span></button>` : ''}
      </div>`;
  };
  const apply = (href) => {
    field.focus();
    if (range) { selection.removeAllRanges(); selection.addRange(range); }
    if (existing) { if (href) existing.setAttribute('href', href); else existing.replaceWith(...existing.childNodes); }
    else if (range && !range.collapsed) document.execCommand('createLink', false, href);
    else if (href) document.execCommand('insertHTML', false, `<a href="${esc(href)}">${esc(href.startsWith('page:') ? editor.ws.title(href.slice(5), t('common.untitled')) : href)}</a>`);
    editor.storeField(field);
  };
  openPopover({
    anchor: range ? range.getBoundingClientRect() : caretRect(field), className: 'link-editor', width: 360, navigable: true, focus: '.pop-search', nested: true, html: render(),
    onInput: (target, e, pop) => { query = target.value; pop.update(render()); },
    onClick: (target, e, pop) => {
      pop.close();
      if (target.dataset.url) apply(safeHref(target.dataset.url));
      else if (target.dataset.page) apply(`page:${target.dataset.page}`);
      else if (target.dataset.remove) apply('');
    },
  });
}

/** A click on a link inside text: open it, edit it or remove it. */
export function openLinkHover(editor, link) {
  const t = editor.t;
  const href = link.getAttribute('href');
  const field = link.closest('[data-field], [data-cell]');
  openPopover({
    anchor: link, className: 'link-hover',
    html: `<div class="link-hover-row">${icon(href.startsWith('page:') ? 'blkPage' : 'link')}<span class="link-hover-url" title="${esc(href)}">${esc(href.startsWith('page:') ? editor.ws.title(href.slice(5), t('common.untitled')) : href)}</span>
      <button class="icon-button" data-pop="open" title="${esc(t('common.open'))}">${icon('openPage')}</button>
      <button class="icon-button" data-pop="copy" title="${esc(t('common.copy'))}">${icon('copy')}</button>
      <button class="icon-button" data-pop="edit" title="${esc(t('common.edit'))}">${icon('edit')}</button>
      <button class="icon-button" data-pop="remove" title="${esc(t('editor.link.remove'))}">${icon('unlink')}</button></div>`,
    onClick: (target, e, pop) => {
      pop.close();
      if (target.dataset.pop === 'open') { if (href.startsWith('page:')) editor.app.openPage(href.slice(5)); else editor.app.openExternal(href); }
      if (target.dataset.pop === 'copy') editor.app.copyText(href);
      if (target.dataset.pop === 'remove') { link.replaceWith(...link.childNodes); editor.storeField(field); }
      if (target.dataset.pop === 'edit') {
        const range = document.createRange();
        range.selectNodeContents(link);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        openLinkEditor(editor, field);
      }
    },
  });
}

// ───────────────────────── block menu (⋮⋮)

export function openBlockMenu(editor, ids, anchor) {
  if (!ids.length) return;
  const t = editor.t;
  const blocks = ids.map((id) => editor.find(id)?.block).filter(Boolean);
  const first = blocks[0];
  const textual = blocks.every((b) => isTextType(b.type) || b.type === 'code');
  const items = [
    { id: 'delete', glyph: 'trash', label: t('editor.menu.delete'), key: 'Del', danger: true },
    { id: 'duplicate', glyph: 'duplicate', label: t('editor.menu.duplicate'), key: 'Ctrl+D' },
    textual ? { id: 'turn', glyph: 'turnInto', label: t('editor.turnInto'), sub: true } : null,
    textual && blocks.length === 1 ? { id: 'turnPage', glyph: 'blkPage', label: t('editor.menu.turnPage') } : null,
    { id: 'copyLink', glyph: 'copyLink', label: t('editor.menu.copyLink') },
    { id: 'copyText', glyph: 'copy', label: t('editor.menu.copyMarkdown') },
    { id: 'move', glyph: 'moveTo', label: t('editor.menu.moveTo'), sub: true },
    editor.app.settings.showComments ? { id: 'comment', glyph: 'commentAdd', label: t('editor.menu.comment'), key: 'Ctrl+Shift+M' } : null,
    { sep: true },
    first.type === 'synced' && !first.props.sourceId ? { id: 'syncedCopy', glyph: 'blkSynced', label: t('editor.syncedCopy') } : null,
    first.type === 'synced' ? { id: 'syncedPlaces', glyph: 'syncPlaces', label: t('synced.places') } : null,
    first.type === 'synced' ? { id: 'unsync', glyph: 'unsync', label: t(first.props.sourceId ? 'synced.unsync' : 'synced.unsyncAll') } : null,
    first.type === 'page' && blocks.length === 1 ? { id: 'pageToToggle', glyph: 'blkToggle', label: t('editor.menu.pageToToggle') } : null,
    first.type === 'code' ? { id: 'lineNumbers', glyph: 'lineNumbers', label: t('editor.code.lines') } : null,
    textual && editor.app.ai ? { id: 'askAi', glyph: 'aiSparkle', label: t('ai.askAi'), key: 'Ctrl+J' } : null,
    first.type === 'code' ? { id: 'caption', glyph: 'textBox', label: t('editor.menu.caption') } : null,
    first.type === 'columns' ? { id: 'unwrapColumns', glyph: 'blkColumns2', label: t('editor.menu.unwrapColumns') } : null,
    { id: 'color', glyph: 'colorText', label: t('editor.menu.color'), sub: true },
  ].filter(Boolean);
  let query = '';
  const render = () => {
    const shown = query ? items.filter((i) => !i.sep && i.label.toLowerCase().includes(query.toLowerCase())) : items;
    const at = blocks[0].props?.color;
    return `<div class="pop-pad"><input class="pop-search" name="q" data-focus-key="q" placeholder="${esc(t('editor.menu.search'))}" value="${esc(query)}"></div><div class="pop-scroll">${shown.map((i) => (i.sep ? '<div class="pop-sep"></div>' : `<button class="pop-item ${i.danger ? 'danger' : ''}" data-menu="${i.id}">${icon(i.glyph)}<span class="pop-label">${esc(i.label)}</span>${i.key ? `<kbd>${esc(i.key)}</kbd>` : ''}${i.sub ? icon('chevronRight') : ''}</button>`)).join('')}</div>
      <div class="pop-foot">${esc(t('editor.menu.edited', { when: timeAgo(editor.page.updatedAt, L(editor)), who: editor.ws.memberName(editor.page.updatedBy) || '' }))}${at ? ` · ${esc(t(`color.${at.replace('_bg', '')}`))}` : ''}</div>`;
  };
  openPopover({
    anchor, className: 'block-menu', width: 280, navigable: true, focus: '.pop-search', html: render(),
    onInput: (target, e, pop) => { query = target.value; pop.update(render()); },
    onClick: (target, e, pop) => {
      const action = target.dataset.menu;
      if (!action) return;
      switch (action) {
        case 'delete': pop.close(); editor.deleteBlocks(ids); break;
        case 'duplicate': pop.close(); editor.duplicateBlocks(ids); break;
        case 'turn': openTurnInto(editor, ids, target, { nested: true }); break;
        case 'turnPage': pop.close(); editor.turnIntoPage(ids[0]); break;
        case 'copyLink': pop.close(); editor.app.copyText(`myconcept://page/${editor.pageId}#${ids[0]}`).then(() => editor.app.notify('success', t('editor.linkCopied'))); break;
        case 'copyText': {
          pop.close();
          import('../domain/markdown.js').then(({ pageToMarkdown }) => editor.app.copyText(pageToMarkdown(editor.ws, { ...editor.page, blocks }, { language: L(editor), withTitle: false, withProps: false })).then(() => editor.app.notify('success', t('editor.copied'))));
          break;
        }
        case 'move': openPagePicker(editor, target, { exclude: editor.pageId, title: t('editor.menu.moveTo'), onPick: (pageId) => { closeAllPopovers(); editor.moveBlocksToPage(ids, pageId); } }); break;
        case 'comment': pop.close(); openComments(editor, ids[0], { compose: true }); break;
        case 'color': openColorMenu(editor, target, (color) => { closeAllPopovers(); editor.setColor(ids, color); editor.restoreSelection(ids); }, { nested: true, current: blocks[0].props?.color }); break;
        case 'syncedCopy': pop.close(); copySynced(editor, ids[0]); break;
        case 'syncedPlaces': openSyncedPlaces(editor, ids[0], target, { nested: true }); break;
        case 'unsync': pop.close(); unsyncBlock(editor, ids[0]); break;
        case 'pageToToggle': pop.close(); pageToToggle(editor, ids[0]); break;
        case 'lineNumbers': pop.close(); editor.setProps(ids[0], { lineNumbers: !blocks[0].props.lineNumbers }); break;
        case 'askAi': pop.close(); editor.app.ai?.openForBlocks(editor, ids, anchor); break;
        case 'caption': pop.close(); editor.setProps(ids[0], { caption: blocks[0].props.caption == null ? '' : undefined }); break;
        case 'unwrapColumns': pop.close(); editor.edit('op.moveBlock', (page) => { const at = findBlock(page.blocks, ids[0]); at.list.splice(at.index, 1, ...at.block.children.flatMap((c) => c.children ?? [])); }, null); break;
        default: break;
      }
    },
  });
}

// ───────────────────────── code, equations, media, URLs

export function openCodeLanguage(editor, id, anchor) {
  let query = '';
  const current = editor.find(id)?.block.props.language ?? 'plain';
  const render = () => `<div class="pop-pad"><input class="pop-search" name="q" data-focus-key="q" placeholder="${esc(editor.t('editor.code.search'))}" value="${esc(query)}"></div><div class="pop-scroll">${CODE_LANGUAGES.filter((l) => !query || `${l} ${editor.t(`code.${l}`, null, l)}`.toLowerCase().includes(query.toLowerCase())).map((l) => `<button class="pop-item" data-lang="${l}"><span class="pop-label">${esc(editor.t(`code.${l}`, null, l))}</span>${l === current ? icon('check') : ''}</button>`).join('')}</div>`;
  openPopover({
    anchor, className: 'code-lang-menu', width: 220, navigable: true, focus: '.pop-search', html: render(),
    onInput: (target, e, pop) => { query = target.value; pop.update(render()); },
    onClick: (target, e, pop) => { if (!target.dataset.lang) return; pop.close(); editor.setProps(id, { language: target.dataset.lang }); },
  });
}

export function openEquationEditor(editor, id) {
  const block = editor.find(id)?.block;
  const el = editor.host.querySelector(`.block[data-id="${CSS.escape(id)}"] .equation-box`);
  if (!block || !el) return;
  const t = editor.t;
  openPopover({
    anchor: el, className: 'equation-editor', width: 460, focus: 'textarea',
    html: `<div class="pop-pad"><textarea class="eq-input" name="tex" data-focus-key="tex" rows="3" spellcheck="false" placeholder="E = mc^2">${esc(block.props.tex ?? '')}</textarea><div class="eq-preview">${texToMathml(block.props.tex ?? '', true)}</div><div class="pop-actions"><span class="muted small">${esc(t('editor.equationHint'))}</span><span class="grow"></span><button class="button primary small" data-pop="done">${icon('check')}<span>${esc(t('common.done'))}</span></button></div></div>`,
    onInput: (target, e, pop) => { pop.el.querySelector('.eq-preview').innerHTML = texToMathml(target.value, true); },
    onKey: (e, pop) => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); pop.el.querySelector('[data-pop="done"]').click(); return true; } return false; },
    onClick: (target, e, pop) => { if (target.dataset.pop === 'done') { const tex = pop.el.querySelector('textarea').value; pop.close(); editor.setProps(id, { tex }); } },
  });
}

export function openInlineEquation(editor, eq) {
  const field = eq.closest('[data-field], [data-cell]');
  const t = editor.t;
  openPopover({
    anchor: eq, className: 'equation-editor', width: 380, focus: 'textarea',
    html: `<div class="pop-pad"><textarea class="eq-input" name="tex" rows="2" spellcheck="false" placeholder="x^2">${esc(eq.dataset.tex ?? '')}</textarea><div class="pop-actions"><button class="button small" data-pop="remove">${icon('trash')}<span>${esc(t('common.remove'))}</span></button><span class="grow"></span><button class="button primary small" data-pop="done">${icon('check')}<span>${esc(t('common.done'))}</span></button></div></div>`,
    onKey: (e, pop) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pop.el.querySelector('[data-pop="done"]').click(); return true; } return false; },
    onClick: (target, e, pop) => {
      const tex = pop.el.querySelector('textarea').value.trim();
      pop.close();
      if (target.dataset.pop === 'remove' || (target.dataset.pop === 'done' && !tex)) eq.remove();
      else if (target.dataset.pop === 'done') { eq.dataset.tex = tex; eq.innerHTML = texToMathml(tex, false); }
      editor.storeField(field);
    },
    onClose: (reason) => { if (reason !== 'close' && !eq.dataset.tex) { eq.remove(); editor.storeField(field); } },
  });
}

const ACCEPT = { image: 'image/*', video: 'video/*', audio: 'audio/*', file: '*' };

export function openMediaPicker(editor, id, anchor) {
  const block = editor.find(id)?.block;
  if (!block) return;
  const t = editor.t;
  const type = block.type;
  openPopover({
    anchor, className: 'media-picker', width: 420, focus: 'input',
    html: `<div class="pop-pad"><div class="pop-tabs"><span class="pop-tab active">${icon('importPage')}${esc(t('editor.media.upload'))}</span></div>
      <button class="button primary wide" data-pop="upload">${icon('importPage')}<span>${esc(t('editor.media.choose'))}</span></button>
      <div class="pop-or">${esc(t('editor.media.or'))}</div>
      <input class="pop-search" name="url" placeholder="${esc(t('editor.media.link'))}">
      <div class="pop-actions"><span class="muted small">${esc(t('editor.media.linkHint'))}</span><span class="grow"></span><button class="button small" data-pop="link">${icon('link')}<span>${esc(t('editor.media.embed'))}</span></button></div></div>`,
    onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="link"]').click(); return true; } return false; },
    onClick: async (target, e, pop) => {
      if (target.dataset.pop === 'upload') {
        pop.close();
        const files = await editor.app.chooseFiles({ accept: ACCEPT[type], multiple: false });
        if (!files?.length) return;
        const file = files[0];
        const src = editor.app.addFile(file);
        editor.setProps(id, { src, name: file.name });
      }
      if (target.dataset.pop === 'link') {
        const url = safeHref(pop.el.querySelector('input').value.trim());
        pop.close();
        if (url) editor.setProps(id, { src: url, name: decodeURIComponent(url.split('/').pop() || url) });
      }
    },
  });
}

export function openUrlPicker(editor, id, anchor) {
  const block = editor.find(id)?.block;
  if (!block) return;
  const t = editor.t;
  openPopover({
    anchor, className: 'url-picker', width: 420, focus: 'input',
    html: `<div class="pop-pad"><input class="pop-search" name="url" placeholder="${esc(t('editor.url.placeholder'))}" value="${esc(block.props.url ?? '')}"><div class="pop-actions"><span class="grow"></span><button class="button primary small" data-pop="ok">${icon(block.type === 'embed' ? 'blkEmbed' : 'blkBookmark')}<span>${esc(t(block.type === 'embed' ? 'editor.url.embed' : 'editor.url.bookmark'))}</span></button></div></div>`,
    onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="ok"]').click(); return true; } return false; },
    onClick: (target, e, pop) => {
      if (target.dataset.pop !== 'ok') return;
      const url = safeHref(pop.el.querySelector('input').value.trim());
      pop.close();
      if (!url) return;
      let title = url;
      try { const u = new URL(url); title = `${u.host}${u.pathname !== '/' ? u.pathname : ''}`; } catch { /* keep */ }
      editor.setProps(id, { url, title: block.props.title || title, description: block.props.description ?? '' });
      fetchTitle(editor, id, url);
    },
  });
}

/** A bookmark's page title, when the page can be read (desktop app or the same site). */
async function fetchTitle(editor, id, url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const html = await response.text();
    const title = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1]?.trim();
    const description = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,300})/i.exec(html)?.[1]?.trim();
    if (title) editor.setProps(id, { title: plainText(title), description: description ? plainText(description) : '' }, 'op.bookmark');
  } catch { /* offline or blocked: the URL stays the title */ }
}

export function openMediaMenu(editor, id, anchor) {
  const block = editor.find(id)?.block;
  if (!block) return;
  const t = editor.t;
  const p = block.props;
  const items = [];
  if (['image', 'video', 'audio', 'file'].includes(block.type)) items.push(['replace', 'refresh', t('editor.media.replace')]);
  if (['bookmark', 'embed'].includes(block.type)) items.push(['replace', 'link', t('editor.url.change')]);
  if (block.type === 'image') items.push(['left', 'textAlignLeft', t('editor.media.alignLeft')], ['center', 'textAlignCenter', t('editor.media.alignCenter')], ['right', 'textAlignRight', t('editor.media.alignRight')], ['full', 'fullWidth', t('editor.media.fullWidth')]);
  if (block.type === 'bookmark') items.push(['toEmbed', 'blkEmbed', t('editor.url.toEmbed')]);
  if (block.type === 'embed') items.push(['toBookmark', 'blkBookmark', t('editor.url.toBookmark')]);
  items.push(['caption', 'textBox', t(p.caption != null ? 'editor.menu.captionRemove' : 'editor.menu.caption')]);
  if (p.src || p.url) items.push(['open', 'openPage', t('editor.media.open')]);
  if (p.src && String(p.src).startsWith('file:')) items.push(['download', 'exportPage', t('editor.media.download')]);
  if (p.url || (p.src && !String(p.src).startsWith('file:'))) items.push(['copy', 'copyLink', t('editor.media.copyLink')]);
  items.push(['delete', 'trash', t('editor.menu.delete')]);
  openPopover({
    anchor, className: 'media-menu', width: 240, navigable: true,
    html: `<div class="pop-scroll">${items.map(([key, glyph, text]) => `<button class="pop-item ${key === 'delete' ? 'danger' : ''}" data-key="${key}">${icon(glyph)}<span class="pop-label">${esc(text)}</span></button>`).join('')}</div>`,
    onClick: (target, e, pop) => {
      const key = target.dataset.key;
      pop.close();
      if (key === 'replace') { if (['bookmark', 'embed'].includes(block.type)) openUrlPicker(editor, id, anchor); else openMediaPicker(editor, id, anchor); }
      else if (['left', 'center', 'right'].includes(key)) editor.setProps(id, { align: key });
      else if (key === 'full') editor.setProps(id, { width: undefined, align: 'center' });
      else if (key === 'caption') editor.setProps(id, { caption: p.caption != null ? undefined : '' });
      else if (key === 'toEmbed' || key === 'toBookmark') editor.edit('op.turnInto', (page) => { findBlock(page.blocks, id).block.type = key === 'toEmbed' ? 'embed' : 'bookmark'; }, null);
      else if (key === 'open') openFile(editor, block);
      else if (key === 'download') editor.app.saveDataUrl?.(p.name || 'file', editor.ws.fileUrl(p.src));
      else if (key === 'copy') editor.app.copyText(p.url ?? p.src);
      else if (key === 'delete') editor.deleteBlocks([id]);
    },
  });
}

export function openFile(editor, block) {
  const p = block.props ?? {};
  const src = p.src ?? p.url;
  if (!src) return;
  if (String(src).startsWith('file:')) {
    if (block.type === 'image') openImageViewer(editor, block.id);
    else editor.app.saveDataUrl?.(p.name || 'file', editor.ws.fileUrl(src));
  } else editor.app.openExternal(src);
}

export function openImageViewer(editor, id) {
  const block = editor.find(id)?.block;
  if (!block?.props.src) return;
  const layer = document.createElement('div');
  layer.className = 'image-viewer';
  layer.innerHTML = `<img src="${esc(editor.ws.fileUrl(block.props.src))}" alt=""><button class="image-viewer-close x-close" title="${esc(editor.t('common.close'))}">${icon('close')}</button>`;
  const close = () => { layer.remove(); window.removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  layer.addEventListener('click', close);
  window.addEventListener('keydown', key, true);
  document.body.append(layer);
}

/** After pasting a URL alone: keep it as a link, or make a bookmark / embed / video block. */
export function offerUrlEmbed(editor, blockId, url, field) {
  const t = editor.t;
  const video = /(youtube\.com\/watch|youtu\.be\/|vimeo\.com\/\d)/.test(url);
  const image = /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url);
  const items = [['dismiss', 'link', t('editor.url.keepLink')], ['bookmark', 'blkBookmark', t('editor.url.bookmark')], ['embed', 'blkEmbed', t('editor.url.embed')]];
  if (video) items.splice(1, 0, ['video', 'blkVideo', t('editor.url.video')]);
  if (image) items.splice(1, 0, ['image', 'blkImage', t('editor.url.image')]);
  openPopover({
    anchor: caretRect(field), className: 'url-offer', width: 240, navigable: true,
    html: `<div class="pop-scroll">${items.map(([key, glyph, text]) => `<button class="pop-item" data-key="${key}">${icon(glyph)}<span class="pop-label">${esc(text)}</span></button>`).join('')}</div>`,
    onClick: (target, e, pop) => {
      const key = target.dataset.key;
      pop.close();
      if (key === 'dismiss') return;
      // The pasted link leaves the text when the line held only it.
      const at = editor.find(blockId);
      const only = at && plainText(at.block.text).trim() === url;
      const block = key === 'image' || key === 'video' ? createBlock(key, '', { src: url, name: url.split('/').pop() }) : createBlock(key, '', { url, title: url });
      editor.edit('op.addBlock', (page) => {
        const here = findBlock(page.blocks, blockId);
        if (!here) return;
        if (only) here.list.splice(here.index, 1, block);
        else {
          here.block.text = sanitizeInline(String(here.block.text).replace(new RegExp(`<a href="${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;')}">[^<]*</a>(&nbsp;|\u00a0)?`), ''));
          here.list.splice(here.index + 1, 0, block);
        }
      }, null);
      if (key === 'bookmark') fetchTitle(editor, block.id, url);
    },
  });
}

// ───────────────────────── simple tables

export function tableEdit(editor, id, op, index = null) {
  editor.edit('op.table', (page) => {
    const block = findBlock(page.blocks, id)?.block;
    if (!block) return;
    const p = block.props;
    const rows = p.rows ?? [];
    const cols = Math.max(1, ...rows.map((r) => r.length));
    switch (op) {
      case 'addRow': rows.splice(index ?? rows.length, 0, Array(cols).fill('')); break;
      case 'addCol': for (const r of rows) r.splice(index ?? cols, 0, ''); if (p.colWidths) p.colWidths.splice(index ?? cols, 0, 120); break;
      case 'deleteRow': if (rows.length > 1) rows.splice(index, 1); break;
      case 'deleteCol': if (cols > 1) { for (const r of rows) r.splice(index, 1); p.colWidths?.splice(index, 1); } break;
      case 'duplicateRow': rows.splice(index + 1, 0, [...rows[index]]); break;
      case 'duplicateCol': for (const r of rows) r.splice(index + 1, 0, r[index] ?? ''); break;
      case 'clearRow': rows[index] = rows[index].map(() => ''); break;
      case 'clearCol': for (const r of rows) r[index] = ''; break;
      case 'headerRow': p.headerRow = !p.headerRow; break;
      case 'headerCol': p.headerCol = !p.headerCol; break;
      case 'rowUp': if (index > 0) [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]]; break;
      case 'rowDown': if (index < rows.length - 1) [rows[index + 1], rows[index]] = [rows[index], rows[index + 1]]; break;
      case 'colLeft': if (index > 0) for (const r of rows) [r[index - 1], r[index]] = [r[index], r[index - 1]]; break;
      case 'colRight': if (index < cols - 1) for (const r of rows) [r[index + 1], r[index]] = [r[index], r[index + 1]]; break;
      default: break;
    }
    p.rows = rows;
  }, null);
}

export function openTableMenu(editor, id, kind, index, anchor) {
  const t = editor.t;
  const p = editor.find(id)?.block.props ?? {};
  const items = kind === 'row'
    ? [['addRowAbove', 'insertAbove'], ['addRowBelow', 'insertBelow'], ['rowUp', 'arrowUp'], ['rowDown', 'arrowDown'], ['duplicateRow', 'duplicate'], ['clearRow', 'clear'], ['headerRow', p.headerRow ? 'check' : 'table'], ['deleteRow', 'trash']]
    : [['addColLeft', 'insertLeft'], ['addColRight', 'insertRight'], ['colLeft', 'chevronLeft'], ['colRight', 'chevronRight'], ['duplicateCol', 'duplicate'], ['clearCol', 'clear'], ['headerCol', p.headerCol ? 'check' : 'table'], ['deleteCol', 'trash']];
  openPopover({
    anchor, className: 'table-menu', width: 230, navigable: true,
    html: `<div class="pop-scroll">${items.map(([key, glyph]) => `<button class="pop-item ${key.startsWith('delete') ? 'danger' : ''}" data-key="${key}">${icon(glyph)}<span class="pop-label">${esc(t(`editor.table.${key}`))}</span></button>`).join('')}</div>`,
    onClick: (target, e, pop) => {
      const key = target.dataset.key;
      pop.close();
      const map = { addRowAbove: ['addRow', index], addRowBelow: ['addRow', index + 1], addColLeft: ['addCol', index], addColRight: ['addCol', index + 1] };
      const [op, at] = map[key] ?? [key, index];
      tableEdit(editor, id, op, at);
    },
  });
}

// ───────────────────────── buttons, synced blocks

/** A button inserts a copy of its template blocks after itself. */
export function runButton(editor, id) {
  const block = editor.find(id)?.block;
  if (!block) return;
  const copies = cloneBlocks(block.children ?? []);
  if (!copies.length) { editor.app.notify('info', editor.t('editor.buttonEmpty')); return; }
  editor.edit('op.button', (page) => { const at = findBlock(page.blocks, id); at.list.splice(at.index + 1, 0, ...copies); }, isTextType(copies[0].type) ? { blockId: copies[0].id, field: 'text', offset: 'end' } : null);
}

export function openButtonEditor(editor, id, anchor) {
  const block = editor.find(id)?.block;
  if (!block) return;
  const t = editor.t;
  openPopover({
    anchor, className: 'button-editor', width: 320, focus: 'input',
    html: `<div class="pop-pad"><label class="pop-field"><span>${esc(t('editor.buttonLabel'))}</span><input name="label" value="${esc(block.props.label ?? '')}" placeholder="${esc(t('editor.buttonDefault'))}"></label>
      <label class="pop-check"><input type="checkbox" name="show" ${block.props.showTemplate ? 'checked' : ''}><span>${esc(t('editor.buttonShow'))}</span></label>
      <p class="muted small">${esc(t('editor.buttonHelp'))}</p>
      <div class="pop-actions"><span class="grow"></span><button class="button primary small" data-pop="ok">${icon('check')}<span>${esc(t('common.done'))}</span></button></div></div>`,
    onKey: (e, pop) => { if (e.key === 'Enter') { e.preventDefault(); pop.el.querySelector('[data-pop="ok"]').click(); return true; } return false; },
    onClick: (target, e, pop) => {
      if (target.dataset.pop !== 'ok') return;
      const labelValue = pop.el.querySelector('[name="label"]').value.trim();
      const show = pop.el.querySelector('[name="show"]').checked;
      pop.close();
      editor.setProps(id, { label: labelValue, showTemplate: show });
    },
  });
}

/** Every place a synced block shows: [{ page, block, original }]. */
export function syncedPlaces(ws, sourceId) {
  const out = [];
  for (const page of Object.values(ws.pages)) {
    if (ws.isDeleted(page.id)) continue;
    walk(page.blocks, (b) => { if (b.type === 'synced' && (b.id === sourceId || b.props?.sourceId === sourceId)) out.push({ page, block: b, original: b.id === sourceId }); });
  }
  return out.sort((a, b) => (a.original ? -1 : b.original ? 1 : 0));
}

/**
 * Unsync: a copy becomes ordinary blocks (a copy of the content, no longer updated); the original
 * unsyncs every copy and then becomes ordinary blocks itself.
 */
export function unsyncBlock(editor, id) {
  const ws = editor.ws;
  const block = editor.find(id)?.block ?? findBlockAnywhere(ws, id)?.block;
  if (!block || block.type !== 'synced') return;
  const sourceId = block.props.sourceId ?? block.id;
  const source = findBlockAnywhere(ws, sourceId);
  ws.change('op.unsync', () => {
    const places = block.props.sourceId ? [{ page: editor.page, block }] : syncedPlaces(ws, sourceId).filter((x) => !x.original);
    for (const place of places) {
      const page = ws.touch(place.page.id);
      const at = findBlock(page.blocks, place.block.id);
      if (at) at.list.splice(at.index, 1, ...cloneBlocks(source?.block.children ?? []));
    }
    if (!block.props.sourceId) {
      const page = ws.touch(editor.pageId);
      const at = findBlock(page.blocks, id);
      if (at) at.list.splice(at.index, 1, ...(at.block.children ?? []));
    }
  });
  editor.app.notify('success', editor.t('synced.unsynced'));
}

function findBlockAnywhere(ws, id) {
  for (const page of Object.values(ws.pages)) {
    const at = findBlock(page.blocks ?? [], id);
    if (at) return { page, ...at };
  }
  return null;
}

/** The pages that show a synced block. */
export function openSyncedPlaces(editor, id, anchor, { nested = false } = {}) {
  const block = editor.find(id)?.block;
  const sourceId = block?.props?.sourceId ?? id;
  const places = syncedPlaces(editor.ws, sourceId);
  const t = editor.t;
  openPopover({
    anchor, className: 'synced-places', width: 320, navigable: true, nested,
    html: `<div class="pop-section">${esc(t('synced.placesTitle', { count: places.length }))}</div><div class="pop-scroll">${places.map((p) => `<button class="pop-item" data-page="${p.page.id}" data-block="${p.block.id}">${pageIconHtml(p.page, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(p.page.id, t('common.untitled')))}</span><small class="pop-path">${esc(t(p.original ? 'synced.original' : 'synced.copy'))}${p.page.id === editor.hostPageId ? ` · ${esc(t('synced.here'))}` : ''}</small></button>`).join('')}</div>`,
    onClick: (target, e, pop) => { if (!target.dataset.page) return; closeAllPopovers(); editor.app.openPage(target.dataset.page, { blockId: target.dataset.block }); },
  });
}

/** Turn a sub-page block into a toggle: the page's title becomes the toggle, its content the toggle's children. */
export function pageToToggle(editor, id) {
  const at = editor.find(id);
  const pageId = at?.block.props?.pageId;
  const sub = pageId ? editor.ws.page(pageId) : null;
  if (!sub || sub.database) return;
  editor.ws.change('op.turnInto', () => {
    const host = editor.ws.touch(editor.pageId);
    const here = findBlock(host.blocks, id);
    const toggle = createBlock('toggle', esc(sub.title ?? ''));
    toggle.props.open = true;
    toggle.children = JSON.parse(JSON.stringify(sub.blocks ?? []));
    here.list.splice(here.index, 1, toggle);
    // Sub-pages of the page move under this page.
    for (const child of editor.ws.childPages(pageId)) {
      const c = editor.ws.touch(child.id);
      c.parent = { type: 'page', id: editor.pageId };
    }
    editor.ws.deletePage(pageId);
  });
}

/** "Copy and sync": the clipboard holds a synced copy that shows this block's content wherever it is pasted. */
export function copySynced(editor, id) {
  const ref = { ...createBlock('synced'), props: { sourceId: id } };
  editor.app.blockClipboard = JSON.stringify([ref]);
  editor.app.blockClipboardText = editor.t('editor.syncedClip');
  editor.app.copyText(editor.app.blockClipboardText).then(() => editor.app.notify('success', editor.t('editor.syncedCopied')));
}

// ───────────────────────── comments

export function commentsListHtml(editor, blockId) {
  const t = editor.t;
  const page = editor.page;
  const threads = (page.comments ?? []).filter((c) => (blockId ? c.blockId === blockId : !c.blockId));
  const one = (c, reply = false) => {
    const author = editor.ws.member(c.author);
    return `<div class="comment ${reply ? 'reply' : ''}" data-comment="${c.id}"><span class="avatar" style="background:${esc(author?.color ?? '#999')}">${esc((author?.name ?? '?').slice(0, 1).toUpperCase())}</span>
      <div class="comment-body"><div class="comment-head"><b>${esc(author?.name ?? '?')}</b><small>${esc(timeAgo(c.at, L(editor)))}${c.editedAt ? ` · ${esc(t('editor.comment.edited'))}` : ''}</small><span class="grow"></span>
        ${reply ? '' : `<button class="icon-button tiny" data-act="comment-resolve" data-id="${c.id}" title="${esc(t(c.resolved ? 'editor.comment.reopen' : 'editor.comment.resolve'))}">${icon(c.resolved ? 'refresh' : 'commentResolve')}</button>`}
        <button class="icon-button tiny" data-act="comment-delete" data-id="${c.id}" title="${esc(t('common.delete'))}">${icon('trash')}</button></div>
      <div class="comment-text">${renderRich(c.text, editor.ctx())}</div></div></div>`;
  };
  const list = threads.map((c) => `<div class="comment-thread ${c.resolved ? 'resolved' : ''}">${c.quote ? `<blockquote class="comment-quote">${esc(c.quote)}</blockquote>` : ''}${one(c)}${(c.replies ?? []).map((r) => one(r, true)).join('')}
    ${c.resolved ? '' : `<div class="comment-compose reply"><input data-comment-input data-thread="${c.id}" placeholder="${esc(t('editor.comment.reply'))}"><button class="icon-button" data-act="comment-send" data-thread="${c.id}" title="${esc(t('editor.comment.send'))}">${icon('chevronRight')}</button></div>`}</div>`).join('');
  return `${list}<div class="comment-compose"><input data-comment-input data-block="${blockId ?? ''}" placeholder="${esc(t('editor.comment.add'))}"><button class="icon-button" data-act="comment-send" data-block="${blockId ?? ''}" title="${esc(t('editor.comment.send'))}">${icon('chevronRight')}</button></div>`;
}

let commentPop = null;

export function openComments(editor, blockId, { compose = false, anchor = null, quote = '' } = {}) {
  const el = editor.host.querySelector(`.block[data-id="${CSS.escape(blockId)}"]`);
  const render = () => `<div class="comments-pop">${commentsListHtml(editor, blockId)}</div>`;
  commentPop = openPopover({
    anchor: anchor ?? el?.querySelector('.block-row') ?? el, className: 'comment-popover', width: 380, html: render(), focus: compose ? '[data-comment-input]:last-of-type' : null, nested: true,
    onClick: (target, e, pop) => commentAction(editor, target, e, { pop, render, quote }),
    onKey: (e, pop) => {
      if (e.key === 'Enter' && e.target.matches('[data-comment-input]') && !e.isComposing) { e.preventDefault(); sendComment(editor, e.target, quote); pop.update(render()); pop.el.querySelector('[data-comment-input]:last-of-type')?.focus(); return true; }
      return false;
    },
  });
  if (compose) requestAnimationFrame(() => { const inputs = commentPop.el.querySelectorAll('[data-comment-input]'); inputs[inputs.length - 1]?.focus(); });
}

function sendComment(editor, input, quote = '') {
  const text = input.value.trim();
  if (!text) return;
  const thread = input.dataset.thread;
  const blockId = input.dataset.block || null;
  editor.ws.addComment(editor.pageId, thread ? { text: escapeHtml(text), parentId: thread } : { text: escapeHtml(text), blockId });
  if (quote && !thread) {
    const page = editor.ws.page(editor.pageId);
    const last = page.comments.at(-1);
    if (last) last.quote = quote;
  }
  input.value = '';
}

/** Buttons inside comment lists (the popover and the page comments under the title). */
export function commentAction(editor, target, e, ctx = null) {
  const act = target.dataset.act;
  if (act === 'comment-send') {
    const input = target.parentElement.querySelector('[data-comment-input]');
    if (input) sendComment(editor, input, ctx?.quote);
  } else if (act === 'comment-resolve') {
    const c = editor.page.comments.find((x) => x.id === target.dataset.id);
    editor.ws.resolveComment(editor.pageId, target.dataset.id, !c?.resolved);
  } else if (act === 'comment-delete') editor.ws.deleteComment(editor.pageId, target.dataset.id);
  else return;
  if (ctx?.pop && !ctx.pop.closed) ctx.pop.update(ctx.render());
}

/** Enter in a page-level comment box. */
export function commentKey(editor, e) {
  if (e.key !== 'Enter' || e.isComposing || !e.target.matches?.('[data-comment-input]')) return false;
  e.preventDefault();
  sendComment(editor, e.target);
  return true;
}

export function openBacklinks(editor, anchor) {
  const t = editor.t;
  const links = editor.ws.backlinks(editor.pageId);
  openPopover({
    anchor, className: 'backlinks-pop', width: 360, navigable: true,
    html: `<div class="pop-section">${esc(t('editor.backlinksTitle'))}</div><div class="pop-scroll">${links.map(({ page, text }) => `<button class="pop-item" data-page="${page.id}">${pageIconHtml(page, editor.ctx(), 'pop-page-icon')}<span class="pop-label">${esc(editor.ws.title(page.id, t('common.untitled')))}<small>${esc(text.slice(0, 80))}</small></span></button>`).join('')}</div>`,
    onClick: (target, e, pop) => { if (target.dataset.page) { pop.close(); editor.app.openPage(target.dataset.page); } },
  });
}

// ───────────────────────── resizing (images, embeds, columns, table columns, cover)

export function startResize(editor, e, handle) {
  e.preventDefault();
  const blockEl = handle.closest('.block');
  const id = blockEl.dataset.id;
  const side = handle.dataset.resize;
  const frame = handle.closest('.media-frame, .embed-frame');
  const startX = e.clientX;
  const startY = e.clientY;
  const startW = frame.getBoundingClientRect().width;
  const startH = frame.getBoundingClientRect().height;
  const max = blockEl.querySelector('.block-body').getBoundingClientRect().width;
  const center = frame.closest('.align-center');
  let value = null;
  const move = (ev) => {
    if (side === 'bottom') { value = Math.max(120, Math.round(startH + ev.clientY - startY)); frame.style.height = `${value}px`; return; }
    const dx = (ev.clientX - startX) * (side === 'left' ? -1 : 1) * (center ? 2 : 1);
    value = Math.max(80, Math.min(max, Math.round(startW + dx)));
    frame.style.width = `${value}px`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    if (value != null) editor.setProps(id, side === 'bottom' ? { height: value } : { width: value }, 'op.resize');
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
}

export function startColumnResize(editor, e, gap) {
  e.preventDefault();
  const row = gap.closest('.columns');
  const id = gap.closest('.block').dataset.id;
  const columns = [...row.querySelectorAll(':scope > .column')];
  const index = Number(gap.dataset.index);
  const left = columns[index - 1];
  const right = columns[index];
  const total = columns.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0);
  const widths = columns.map((c) => c.getBoundingClientRect().width / total);
  const startX = e.clientX;
  const pair = widths[index - 1] + widths[index];
  const move = (ev) => {
    const dx = (ev.clientX - startX) / total;
    const a = Math.max(0.08, Math.min(pair - 0.08, widths[index - 1] + dx));
    widths[index - 1] = a;
    widths[index] = pair - a;
    left.style.flex = `${a} 1 0`;
    right.style.flex = `${pair - a} 1 0`;
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    editor.setProps(id, { widths: widths.map((w) => Math.round(w * 1000) / 1000) }, 'op.resize');
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
}

export function startTableColResize(editor, e, handle) {
  e.preventDefault();
  const id = handle.closest('.block').dataset.id;
  const c = Number(handle.dataset.col);
  const col = handle.closest('table').querySelectorAll('col')[c];
  const startX = e.clientX;
  const start = col.getBoundingClientRect().width || parseFloat(col.style.width) || 120;
  let width = start;
  const move = (ev) => { width = Math.max(60, Math.round(start + ev.clientX - startX)); col.style.width = `${width}px`; };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    const block = editor.find(id)?.block;
    const cols = Math.max(...(block?.props.rows ?? [[]]).map((r) => r.length));
    const widths = Array.from({ length: cols }, (_, i) => Number(block?.props.colWidths?.[i]) || 120);
    widths[c] = width;
    editor.setProps(id, { colWidths: widths }, 'op.resize');
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
}

export function repositionCover(editor, cover) {
  if (!cover) return;
  const page = editor.page;
  let position = page.cover?.position ?? 50;
  cover.classList.add('repositioning');
  const hint = document.createElement('div');
  hint.className = 'cover-hint';
  hint.innerHTML = `<span>${esc(editor.t('editor.coverDrag'))}</span><button class="cover-btn" data-done>${icon('check')}<span>${esc(editor.t('common.done'))}</span></button>`;
  cover.append(hint);
  const down = (e) => {
    if (e.target.closest('[data-done]')) return;
    e.preventDefault();
    const startY = e.clientY;
    const start = position;
    const move = (ev) => { position = Math.max(0, Math.min(100, start - ((ev.clientY - startY) / cover.offsetHeight) * 100)); cover.style.backgroundPosition = `center ${position}%`; };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  };
  cover.addEventListener('pointerdown', down);
  hint.querySelector('[data-done]').addEventListener('click', (e) => {
    e.stopPropagation();
    cover.removeEventListener('pointerdown', down);
    editor.ws.updatePage(editor.pageId, { cover: { ...page.cover, position: Math.round(position) } }, { label: 'op.cover' });
  });
}

export { topPopover };
