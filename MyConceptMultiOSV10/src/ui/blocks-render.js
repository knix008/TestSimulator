// HTML of blocks for the page editor. Each block is
//   <div class="block blk-<type>" data-id data-type> <div class="block-row"> handle · body </div> <div class="block-children">…</div> </div>
// Interaction hooks are data attributes (data-act, data-field, data-cell …) that src/ui/editor.js handles.
import { BLOCK_TYPES, CODE_LANGUAGES, headings, isToggleType, listNumber } from '../domain/blocks.js';
import { formatDate, isoDate } from '../domain/dates.js';
import { detectLanguage, highlightCode } from '../domain/codehl.js';
import { texToMathml } from '../domain/math.js';
import { escapeHtml, isEmptyRich } from '../domain/richtext.js';
import { coverCss } from '../domain/markdown.js';
import { icon } from '../icons.js';

const esc = escapeHtml;

/** Rich text as shown in the editor: mentions with the current page title and icon, equations drawn. */
export function renderRich(html, ctx) {
  return String(html ?? '')
    .replace(/<span class="mention" data-page="([^"]*)"[^>]*>[\s\S]*?<\/span>(?:<\/span>)*/g, (m, id) => mentionPage(id, ctx))
    .replace(/<span class="mention" data-date="([^"]*)"([^>]*)>[\s\S]*?<\/span>/g, (m, date, attrs) => mentionDate(date, attrs, ctx))
    .replace(/<span class="mention" data-user="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, id) => `<span class="mention mention-user" data-user="${esc(id)}" contenteditable="false">@${esc(ctx.ws.memberName(id) || '?')}</span>`)
    .replace(/<span class="eq" data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, tex) => `<span class="eq" data-tex="${tex}" contenteditable="false">${texToMathml(decode(tex), false) || '<span class="eq-empty">√x</span>'}</span>`);
}

/** A date mention; "today" and "now" always show the current date (and time); a reminder shows a bell. */
function mentionDate(date, attrs, ctx) {
  const remind = /data-remind="([^"]+)"/.exec(attrs ?? '')?.[1] ?? null;
  const live = date === 'today' || date === 'now';
  const value = date === 'today' ? isoDate(new Date()) : date === 'now' ? Date.now() : date;
  const text = formatDate(value, { language: ctx.lang, style: ctx.settings?.dateStyle === 'relative' && !live ? 'relative' : 'full', time: date !== 'today' });
  const title = remind ? ctx.t('editor.remindTip', { when: ctx.t(`remind.${remind}`, null, remind) }) : live ? ctx.t('editor.liveDateTip') : '';
  return `<span class="mention mention-date${remind ? ' has-remind' : ''}${live ? ' live' : ''}" data-date="${esc(date)}"${remind ? ` data-remind="${esc(remind)}"` : ''} contenteditable="false"${title ? ` title="${esc(title)}"` : ''}>${remind ? icon('alarm') : ''}@${esc(text)}</span>`;
}

const decode = (text) => String(text).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function mentionPage(id, ctx) {
  const page = ctx.ws.page(id);
  const gone = !page || ctx.ws.isDeleted(id);
  const title = page ? ctx.ws.title(id, ctx.t('common.untitled')) : ctx.t('editor.deletedPage');
  return `<span class="mention mention-page ${gone ? 'gone' : ''}" data-page="${esc(id)}" contenteditable="false">${pageIconHtml(page, ctx, 'mention-icon')}<span class="mention-title">${esc(title)}</span></span>`;
}

/** A page's icon (emoji, uploaded picture) or the default page glyph. */
export function pageIconHtml(page, ctx, className = 'page-icon-inline') {
  const value = page?.icon;
  if (!value) return `<span class="${className} default">${icon(page?.database ? 'dbTable' : page?.blocks?.length ? 'pageText' : 'pageEmpty')}</span>`;
  if (/^(file:|https?:|data:)/.test(value)) return `<span class="${className} pic"><img src="${esc(ctx.ws.fileUrl(value))}" alt="" draggable="false"></span>`;
  return `<span class="${className} emoji">${esc(value)}</span>`;
}

const colorClass = (props) => {
  const color = props?.color;
  if (!color || color === 'default') return '';
  return color.endsWith('_bg') ? ` bg-${color.slice(0, -3)}` : ` color-${color}`;
};

const BULLETS = ['•', '◦', '▪'];
const roman = (n) => { const map = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let out = ''; for (const [v, s] of map) while (n >= v) { out += s; n -= v; } return out; };
const numberLabel = (n, depth) => (depth % 3 === 1 ? `${String.fromCharCode(96 + ((n - 1) % 26) + 1)}.` : depth % 3 === 2 ? `${roman(n)}.` : `${n}.`);

function textField(block, ctx, placeholder, field = 'text', cls = 'block-text') {
  const empty = isEmptyRich(block.text);
  return `<div class="${cls}${empty ? ' is-empty' : ''}" data-field="${field}" contenteditable="${ctx.editable ? 'true' : 'false'}" spellcheck="${ctx.settings?.spellcheck ? 'true' : 'false'}" data-placeholder="${esc(placeholder)}">${renderRich(block.text, ctx)}</div>`;
}

const placeholderFor = (type, ctx) => ({
  h1: ctx.t('editor.ph.h1'), h2: ctx.t('editor.ph.h2'), h3: ctx.t('editor.ph.h3'), toggleH1: ctx.t('editor.ph.h1'), toggleH2: ctx.t('editor.ph.h2'), toggleH3: ctx.t('editor.ph.h3'),
  todo: ctx.t('editor.ph.todo'), bulleted: ctx.t('editor.ph.list'), numbered: ctx.t('editor.ph.list'), toggle: ctx.t('editor.ph.toggle'), quote: ctx.t('editor.ph.quote'), callout: ctx.t('editor.ph.callout'),
})[type] ?? ctx.t('editor.ph.text');

const handle = (ctx) => (ctx.editable ? `<div class="block-handle" contenteditable="false"><button class="handle-btn add" data-act="add-below" title="${esc(ctx.t('editor.tip.add'))}" tabindex="-1">${icon('plus')}</button><button class="handle-btn drag" data-act="handle" title="${esc(ctx.t('editor.tip.handle'))}" tabindex="-1">${icon('dragHandle')}</button></div>` : '');

function commentBadge(block, ctx) {
  const suggestion = (ctx.page?.suggestions ?? []).find((s) => s.blockId === block.id);
  const badge = suggestion ? suggestionBadge(suggestion, ctx) : '';
  const count = (ctx.page.comments ?? []).filter((c) => c.blockId === block.id && !c.resolved).length;
  return badge + (count ? `<button class="block-comment-badge" data-act="block-comments" contenteditable="false" title="${esc(ctx.t('editor.tip.comments'))}">${icon('comment')}<span>${count}</span></button>` : '');
}

/** A suggested change: who suggested it, and accept / reject for those who may edit. */
function suggestionBadge(s, ctx) {
  const who = ctx.ws.memberName(s.author) || '?';
  const can = ctx.canEdit ? ctx.canEdit(ctx.page.id) : true;
  return `<span class="suggest-badge ${s.kind}" contenteditable="false" title="${esc(ctx.t(`suggest.${s.kind}`, { who }))}">${icon('suggest')}<span>${esc(who)}</span>${can ? `<button data-act="suggest-accept" data-sid="${s.id}" tabindex="-1" title="${esc(ctx.t('suggest.accept'))}">${icon('accept')}</button><button data-act="suggest-reject" data-sid="${s.id}" tabindex="-1" title="${esc(ctx.t('suggest.reject'))}">${icon('reject')}</button>` : ''}</span>`;
}

/** HTML for a list of blocks at `depth`. */
export function renderBlocks(blocks, ctx, depth = 0) {
  return (blocks ?? []).map((block, index, list) => renderBlock(block, ctx, depth, list, index)).join('');
}

export function renderBlock(block, ctx, depth = 0, list = [block], index = 0) {
  const p = block.props ?? {};
  const selected = ctx.selection?.has(block.id) ? ' selected' : '';
  const suggested = (ctx.page?.suggestions ?? []).some((s) => s.blockId === block.id) ? ` suggested${p.suggestDelete ? ' suggest-delete' : ''}` : '';
  const cls = `block blk-${block.type}${colorClass(p)}${selected}${suggested}`;
  const open = (body, children = true, extra = '') => `<div class="${cls}${extra}" data-id="${block.id}" data-type="${block.type}" data-depth="${depth}">
    <div class="block-row">${handle(ctx)}<div class="block-body">${body}</div>${commentBadge(block, ctx)}</div>
    ${children && block.children?.length ? `<div class="block-children">${renderBlocks(block.children, ctx, depth + 1)}</div>` : ''}</div>`;
  switch (block.type) {
    case 'text': return open(textField(block, ctx, ctx.t('editor.ph.text')));
    case 'h1': case 'h2': case 'h3': return open(textField(block, ctx, placeholderFor(block.type, ctx)), true);
    case 'todo': return open(`<div class="todo-line"><button class="todo-box ${p.checked ? 'checked' : ''}" data-act="check" contenteditable="false" role="checkbox" aria-checked="${Boolean(p.checked)}" tabindex="-1">${p.checked ? icon('check') : ''}</button>${textField(block, ctx, placeholderFor('todo', ctx))}</div>`, true, p.checked ? ' done' : '');
    case 'bulleted': return open(`<div class="list-line"><span class="list-marker" contenteditable="false">${BULLETS[depth % 3]}</span>${textField(block, ctx, placeholderFor('bulleted', ctx))}</div>`);
    case 'numbered': return open(`<div class="list-line"><span class="list-marker number" contenteditable="false">${numberLabel(listNumber(list, index), depth)}</span>${textField(block, ctx, placeholderFor('numbered', ctx))}</div>`);
    case 'toggle': case 'toggleH1': case 'toggleH2': case 'toggleH3': {
      const isOpen = Boolean(p.open);
      const kids = isOpen ? (block.children?.length ? `<div class="block-children">${renderBlocks(block.children, ctx, depth + 1)}</div>` : `<div class="block-children"><div class="toggle-empty" data-act="toggle-fill" contenteditable="false">${esc(ctx.t('editor.toggleEmpty'))}</div></div>`) : '';
      return `<div class="${cls}${isOpen ? ' open' : ''}" data-id="${block.id}" data-type="${block.type}" data-depth="${depth}">
        <div class="block-row">${handle(ctx)}<div class="block-body"><div class="toggle-line"><button class="toggle-caret" data-act="toggle" contenteditable="false" tabindex="-1" aria-expanded="${isOpen}" title="${esc(ctx.t(isOpen ? 'editor.tip.collapse' : 'editor.tip.expand'))}">${icon('caretRight')}</button>${textField(block, ctx, placeholderFor(block.type, ctx))}</div></div>${commentBadge(block, ctx)}</div>${kids}</div>`;
    }
    case 'quote': return open(textField(block, ctx, placeholderFor('quote', ctx)));
    case 'callout': {
      const value = p.icon ?? '💡';
      const iconHtml = /^(file:|https?:|data:)/.test(value) ? `<img src="${esc(ctx.ws.fileUrl(value))}" alt="">` : esc(value);
      return `<div class="${cls}${p.color ? '' : ' bg-gray'}" data-id="${block.id}" data-type="callout" data-depth="${depth}">
        <div class="block-row">${handle(ctx)}<div class="block-body"><div class="callout-box"><button class="callout-icon" data-act="callout-icon" contenteditable="false" tabindex="-1" title="${esc(ctx.t('editor.tip.calloutIcon'))}">${iconHtml}</button><div class="callout-content">${textField(block, ctx, placeholderFor('callout', ctx))}${block.children?.length ? `<div class="block-children">${renderBlocks(block.children, ctx, depth + 1)}</div>` : ''}</div></div></div>${commentBadge(block, ctx)}</div></div>`;
    }
    case 'divider': return open('<div class="divider-line" contenteditable="false"><hr></div>', false);
    case 'code': {
      const chosen = p.language ?? 'plain';
      const language = chosen === 'auto' ? detectLanguage(block.text) : chosen;
      const langLabel = chosen === 'auto' ? `${ctx.t('code.auto')} · ${ctx.t(`code.${language}`, null, language)}` : ctx.t(`code.${language}`, null, language);
      const lines = p.lineNumbers ? `<pre class="code-lines" aria-hidden="true">${Array.from({ length: String(block.text ?? '').split('\n').length }, (_, i) => i + 1).join('\n')}</pre>` : '';
      return open(`<div class="code-box${p.wrap ? ' wrap' : ''}${p.lineNumbers ? ' numbered' : ''}" contenteditable="false">
        <div class="code-bar"><button class="code-lang" data-act="code-lang" tabindex="-1">${esc(langLabel)}${icon('chevronDown')}</button><span class="grow"></span>
          <button class="code-tool${p.lineNumbers ? ' active' : ''}" data-act="code-lines" title="${esc(ctx.t('editor.code.lines'))}" tabindex="-1">${icon('lineNumbers')}</button>
          <button class="code-tool" data-act="code-wrap" title="${esc(ctx.t('editor.code.wrap'))}" tabindex="-1">${icon('wrapText')}</button>
          <button class="code-tool" data-act="code-copy" title="${esc(ctx.t('editor.code.copy'))}" tabindex="-1">${icon('copy')}</button></div>
        <div class="code-area">${lines}<pre class="code-view" aria-hidden="true"><code>${highlightCode(block.text ?? '', language)}\n</code></pre><textarea class="code-input" data-field="code" spellcheck="false" ${ctx.editable ? '' : 'readonly'} placeholder="${esc(ctx.t('editor.ph.code'))}">${esc(block.text ?? '')}</textarea></div>
        ${p.caption != null ? `<div class="block-caption${isEmptyRich(p.caption) ? ' is-empty' : ''}" data-field="caption" contenteditable="${ctx.editable}" data-placeholder="${esc(ctx.t('editor.ph.caption'))}">${renderRich(p.caption, ctx)}</div>` : ''}</div>`, false);
    }
    case 'equation': {
      const tex = p.tex ?? '';
      return open(`<div class="equation-box${tex ? '' : ' empty'}" data-act="equation" contenteditable="false" tabindex="-1">${tex ? texToMathml(tex, true) : `${icon('blkEquation')}<span>${esc(ctx.t('editor.equationEmpty'))}</span>`}</div>`, false);
    }
    case 'image': case 'video': case 'audio': case 'file': return open(mediaHtml(block, ctx), false);
    case 'bookmark': return open(bookmarkHtml(block, ctx), false);
    case 'embed': return open(embedHtml(block, ctx), false);
    case 'page': case 'link': {
      const target = ctx.ws.page(p.pageId);
      const gone = !target || ctx.ws.isDeleted(p.pageId);
      const title = target ? ctx.ws.title(p.pageId, ctx.t('common.untitled')) : ctx.t('editor.deletedPage');
      return open(`<div class="page-link${gone ? ' gone' : ''}" data-act="open-page" data-page="${esc(p.pageId ?? '')}" contenteditable="false" tabindex="-1">${pageIconHtml(target, ctx, 'page-link-icon')}<span class="page-link-title">${esc(title)}</span>${block.type === 'link' ? `<span class="page-link-arrow">${icon('openPage')}</span>` : ''}</div>`, false);
    }
    case 'database': case 'linkedDb': return `<div class="${cls}" data-id="${block.id}" data-type="${block.type}" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="db-mount" data-block="${block.id}" contenteditable="false"></div></div>${commentBadge(block, ctx)}</div></div>`;
    case 'table': return open(tableHtml(block, ctx), false);
    case 'columns': {
      const widths = p.widths ?? [];
      const columns = block.children ?? [];
      return `<div class="${cls}" data-id="${block.id}" data-type="columns" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="columns">${columns.map((column, i) => `${i ? `<div class="column-gap" data-act="column-resize" data-index="${i}" contenteditable="false"></div>` : ''}<div class="column" data-id="${column.id}" data-type="column" style="flex:${Number(widths[i]) || 1} 1 0">${column.children?.length ? renderBlocks(column.children, ctx, 0) : `<div class="column-empty" data-act="column-fill" data-column="${column.id}" contenteditable="false"></div>`}</div>`).join('')}</div></div></div></div>`;
    }
    case 'toc': {
      const items = headings(ctx.page.blocks);
      return open(`<nav class="toc" contenteditable="false">${items.length ? items.map((h) => `<a class="toc-item level-${h.level}" data-act="toc" data-target="${h.id}" tabindex="-1">${esc(h.text || ctx.t('editor.ph.h1'))}</a>`).join('') : `<span class="toc-empty">${esc(ctx.t('editor.tocEmpty'))}</span>`}</nav>`, false);
    }
    case 'breadcrumb': {
      const path = ctx.ws.path(ctx.page.id);
      return open(`<nav class="breadcrumb-block" contenteditable="false">${path.map((item, i) => `${i ? '<span class="crumb-sep">/</span>' : ''}<a class="crumb" data-act="open-page" data-page="${item.id}" tabindex="-1">${pageIconHtml(item, ctx, 'crumb-icon')}<span>${esc(ctx.ws.title(item.id, ctx.t('common.untitled')))}</span></a>`).join('')}</nav>`, false);
    }
    case 'button': {
      const label = p.label || ctx.t('editor.buttonDefault');
      return `<div class="${cls}" data-id="${block.id}" data-type="button" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="button-block" contenteditable="false"><button class="button-run" data-act="button-run" tabindex="-1">${icon('blkButton')}<span>${esc(label)}</span></button><button class="button-edit" data-act="button-edit" title="${esc(ctx.t('editor.buttonEdit'))}" tabindex="-1">${icon('gear')}</button></div>${p.showTemplate ? `<div class="button-template"><div class="button-template-label" contenteditable="false">${esc(ctx.t('editor.buttonTemplate'))}</div><div class="block-children">${renderBlocks(block.children, ctx, depth + 1)}</div></div>` : ''}</div></div></div>`;
    }
    case 'synced': {
      const source = p.sourceId ? findSynced(ctx, p.sourceId) : null;
      if (p.sourceId) {
        const editable = Boolean(source) && ctx.editable && (ctx.canEdit ? ctx.canEdit(source.page.id) : true);
        const body = source ? `<div class="synced-body" data-synced-page="${source.page.id}">${renderBlocks(source.block.children, { ...ctx, page: source.page, editable, selection: null }, 0)}</div>` : `<div class="synced-missing">${esc(ctx.t('editor.syncedMissing'))}</div>`;
        return `<div class="${cls} synced-ref" data-id="${block.id}" data-type="synced" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="synced-box" contenteditable="false"><div class="synced-tag">${icon('blkSynced')}<span>${esc(ctx.t('editor.syncedFrom', { page: source ? ctx.ws.title(source.page.id, ctx.t('common.untitled')) : '?' }))}</span><span class="grow"></span>${source ? `<button data-act="synced-places" tabindex="-1" title="${esc(ctx.t('synced.places'))}">${icon('syncPlaces')}<span>${esc(ctx.t('synced.count', { count: syncedCount(ctx, p.sourceId) }))}</span></button><button data-act="open-page" data-page="${source.page.id}" tabindex="-1">${icon('openPage')}<span>${esc(ctx.t('editor.syncedEdit'))}</span></button>` : ''}${ctx.editable ? `<button data-act="synced-unsync" tabindex="-1" title="${esc(ctx.t('synced.unsyncTip'))}">${icon('unsync')}<span>${esc(ctx.t('synced.unsync'))}</span></button>` : ''}</div>${body}</div></div></div></div>`;
      }
      return `<div class="${cls}" data-id="${block.id}" data-type="synced" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="synced-box original"><div class="synced-tag" contenteditable="false">${icon('blkSynced')}<span>${esc(ctx.t('editor.syncedOriginal'))}</span><span class="grow"></span><button data-act="synced-places" tabindex="-1" title="${esc(ctx.t('synced.places'))}">${icon('syncPlaces')}<span>${esc(ctx.t('synced.count', { count: syncedCount(ctx, block.id) }))}</span></button><button data-act="synced-copy" tabindex="-1">${icon('copy')}<span>${esc(ctx.t('editor.syncedCopy'))}</span></button>${ctx.editable && syncedCount(ctx, block.id) > 1 ? `<button data-act="synced-unsync" tabindex="-1" title="${esc(ctx.t('synced.unsyncAllTip'))}">${icon('unsync')}<span>${esc(ctx.t('synced.unsyncAll'))}</span></button>` : ''}</div><div class="block-children">${block.children?.length ? renderBlocks(block.children, ctx, depth + 1) : ''}</div></div></div></div></div>`;
    }
    case 'ai': {
      const running = ctx.aiRunning?.has?.(block.id);
      const prompt = p.prompt || ctx.t('ai.block.empty');
      return `<div class="${cls}${running ? ' running' : ''}" data-id="${block.id}" data-type="ai" data-depth="${depth}"><div class="block-row">${handle(ctx)}<div class="block-body"><div class="ai-box"><div class="ai-head" contenteditable="false">${icon('aiSparkle')}<button class="ai-prompt" data-act="ai-edit" tabindex="-1" title="${esc(ctx.t('ai.block.editTip'))}">${esc(prompt)}</button><span class="grow"></span>${p.at ? `<small class="muted">${esc(formatDate(p.at, { language: ctx.lang }))}</small>` : ''}<button class="ai-run" data-act="ai-run" tabindex="-1" title="${esc(ctx.t(block.children?.length ? 'ai.block.regenerate' : 'ai.block.generate'))}">${icon(running ? 'stopCircle' : 'regenerate')}<span>${esc(ctx.t(running ? 'ai.stop' : block.children?.length ? 'ai.block.regenerate' : 'ai.block.generate'))}</span></button></div><div class="block-children">${block.children?.length ? renderBlocks(block.children, ctx, depth + 1) : `<div class="ai-empty" contenteditable="false">${esc(ctx.t('ai.block.hint'))}</div>`}</div></div></div>${commentBadge(block, ctx)}</div></div>`;
    }
    default: return open(textField(block, ctx, ctx.t('editor.ph.text')));
  }
}

/** How many places show a synced block (the original and its copies). */
function syncedCount(ctx, id) {
  let n = 0;
  for (const page of Object.values(ctx.ws.pages)) {
    if (ctx.ws.isDeleted(page.id)) continue;
    const visit = (list) => { for (const b of list ?? []) { if (b.type === 'synced' && (b.id === id || b.props?.sourceId === id)) n++; visit(b.children); } };
    visit(page.blocks);
  }
  return n;
}

function findSynced(ctx, id) {
  for (const page of Object.values(ctx.ws.pages)) {
    if (ctx.ws.isDeleted(page.id)) continue;
    let found = null;
    const visit = (list) => { for (const b of list ?? []) { if (b.id === id && b.type === 'synced') { found = b; return; } visit(b.children); if (found) return; } };
    visit(page.blocks);
    if (found) return { page, block: found };
  }
  return null;
}

function mediaHtml(block, ctx) {
  const p = block.props ?? {};
  const type = block.type;
  const def = BLOCK_TYPES[type];
  const label = ctx.lang === 'ko' ? def.ko : def.en;
  if (!p.src && !p.url) {
    return `<button class="media-empty" data-act="media-pick" contenteditable="false" tabindex="-1">${icon(def.icon)}<span>${esc(ctx.t('editor.mediaAdd', { kind: label }))}</span></button>`;
  }
  const src = ctx.ws.fileUrl(p.src ?? p.url);
  const caption = p.caption != null || type === 'image' ? `<div class="block-caption${isEmptyRich(p.caption) ? ' is-empty' : ''}" data-field="caption" contenteditable="${ctx.editable}" data-placeholder="${esc(ctx.t('editor.ph.caption'))}">${renderRich(p.caption ?? '', ctx)}</div>` : '';
  const tools = `<div class="media-tools" contenteditable="false"><button data-act="media-menu" tabindex="-1" title="${esc(ctx.t('editor.tip.more'))}">${icon('menu')}</button></div>`;
  if (type === 'image') {
    const width = Number(p.width) || null;
    return `<figure class="media image align-${p.align ?? 'center'}" contenteditable="false"><div class="media-frame" style="${width ? `width:${width}px` : ''}"><img src="${esc(src)}" alt="${esc(p.alt ?? '')}" draggable="false" loading="eager"><span class="media-resize left" data-resize="left"></span><span class="media-resize right" data-resize="right"></span>${tools}</div></figure>${caption}`;
  }
  if (type === 'video') {
    const youtube = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(src ?? '');
    const vimeo = /vimeo\.com\/(\d+)/.exec(src ?? '');
    const frame = youtube ? `https://www.youtube.com/embed/${youtube[1]}` : vimeo ? `https://player.vimeo.com/video/${vimeo[1]}` : null;
    return `<figure class="media video" contenteditable="false"><div class="media-frame">${frame ? `<iframe src="${esc(frame)}" allow="fullscreen; picture-in-picture" referrerpolicy="no-referrer"></iframe>` : `<video controls preload="metadata" src="${esc(src)}"></video>`}${tools}</div></figure>${caption}`;
  }
  if (type === 'audio') return `<figure class="media audio" contenteditable="false"><div class="media-frame"><audio controls preload="metadata" src="${esc(src)}"></audio>${tools}</div></figure>${caption}`;
  const info = ctx.ws.fileInfo(p.src);
  const size = info?.size ? ` · ${(info.size / 1024 > 1024 ? `${(info.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(info.size / 1024))} KB`)}` : '';
  return `<div class="file-row" data-act="file-open" contenteditable="false" tabindex="-1">${icon('blkFile')}<span class="file-name">${esc(p.name || info?.name || src)}</span><span class="file-size">${esc(size)}</span>${tools}</div>${caption}`;
}

function bookmarkHtml(block, ctx) {
  const p = block.props ?? {};
  if (!p.url) return `<button class="media-empty" data-act="url-pick" contenteditable="false" tabindex="-1">${icon('blkBookmark')}<span>${esc(ctx.t('editor.bookmarkAdd'))}</span></button>`;
  let host = '';
  try { host = new URL(p.url).host; } catch { host = p.url; }
  return `<a class="bookmark-card" data-act="bookmark-open" contenteditable="false" tabindex="-1"><div class="bookmark-text"><div class="bookmark-title">${esc(p.title || host || p.url)}</div>${p.description ? `<div class="bookmark-desc">${esc(p.description)}</div>` : ''}<div class="bookmark-url"><img class="favicon" src="https://www.google.com/s2/favicons?domain=${esc(host)}&sz=32" alt="" onerror="this.remove()">${esc(p.url)}</div></div><div class="media-tools"><button data-act="media-menu" tabindex="-1" title="${esc(ctx.t('editor.tip.more'))}">${icon('menu')}</button></div></a>`;
}

function embedHtml(block, ctx) {
  const p = block.props ?? {};
  if (!p.url) return `<button class="media-empty" data-act="url-pick" contenteditable="false" tabindex="-1">${icon('blkEmbed')}<span>${esc(ctx.t('editor.embedAdd'))}</span></button>`;
  const height = Number(p.height) || 360;
  return `<div class="embed-frame" contenteditable="false" style="height:${height}px"><iframe src="${esc(p.url)}" sandbox="allow-scripts allow-same-origin allow-popups allow-forms" referrerpolicy="no-referrer" loading="lazy"></iframe><span class="media-resize bottom" data-resize="bottom"></span><div class="media-tools"><button data-act="media-menu" tabindex="-1" title="${esc(ctx.t('editor.tip.more'))}">${icon('menu')}</button></div></div>`;
}

function tableHtml(block, ctx) {
  const p = block.props ?? {};
  const rows = p.rows?.length ? p.rows : [['']];
  const widths = p.colWidths ?? [];
  const cols = Math.max(...rows.map((r) => r.length));
  return `<div class="simple-table-wrap" contenteditable="false"><table class="simple-table${p.headerRow ? ' header-row' : ''}${p.headerCol ? ' header-col' : ''}"><colgroup>${Array.from({ length: cols }, (_, c) => `<col style="width:${Number(widths[c]) || 120}px">`).join('')}</colgroup>
    <tbody>${rows.map((row, r) => `<tr>${Array.from({ length: cols }, (_, c) => {
      const head = (p.headerRow && r === 0) || (p.headerCol && c === 0);
      return `<td class="${head ? 'head' : ''}"><div class="cell-text" data-cell="${r},${c}" contenteditable="${ctx.editable}" spellcheck="false">${renderRich(row[c] ?? '', ctx)}</div>${r === 0 ? `<button class="table-col-handle" data-act="table-col" data-col="${c}" tabindex="-1">${icon('dragHandle')}</button><span class="table-col-resize" data-act="table-col-resize" data-col="${c}"></span>` : ''}${c === 0 ? `<button class="table-row-handle" data-act="table-row" data-row="${r}" tabindex="-1">${icon('dragHandle')}</button>` : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>
    ${ctx.editable ? `<button class="table-add col" data-act="table-add-col" title="${esc(ctx.t('editor.table.addCol'))}" tabindex="-1">${icon('plus')}</button><button class="table-add row" data-act="table-add-row" title="${esc(ctx.t('editor.table.addRow'))}" tabindex="-1">${icon('plus')}</button>` : ''}</div>`;
}

/** The cover band above a page. */
export function coverHtml(page, ctx) {
  if (!page.cover) return '';
  return `<div class="page-cover" style="${esc(coverCss(ctx.ws, page.cover))}">${ctx.editable ? `<div class="cover-tools"><button class="cover-btn" data-act="cover-change">${icon('coverAdd')}<span>${esc(ctx.t('editor.coverChange'))}</span></button>${page.cover.type === 'image' ? `<button class="cover-btn" data-act="cover-reposition">${icon('reposition')}<span>${esc(ctx.t('editor.coverReposition'))}</span></button>` : ''}</div>` : ''}</div>`;
}

export const CODE_LANGUAGE_LIST = CODE_LANGUAGES;
export const isToggle = isToggleType;
