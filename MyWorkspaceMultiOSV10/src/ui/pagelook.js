// A page's look: an icon (an emoji) shown before its title and in the page tree, and a cover band above it
// (a colour band or one of the page's own pictures). Those who may edit the page change both from here.

import { PAGE_COVERS } from '../domain/wiki.js';
import { esc, icon, L } from './bits.js';

/** The emoji the icon picker offers (any other can be typed into its box). */
export const PAGE_ICONS = [
  '📄', '📝', '📘', '📚', '📌', '📎', '📊', '📈', '🗂️', '🗓️', '✅', '☑️',
  '💡', '🎯', '🚀', '⭐', '🔥', '⚡', '🧭', '🧩', '🛠️', '⚙️', '🔒', '🔑',
  '🏠', '🏢', '👥', '🤝', '💬', '📣', '🧪', '🐞', '🎨', '🎵', '📷', '🌱',
  '🌍', '☀️', '🌙', '❤️', '🍀', '🎉', '🏆', '💰', '🛒', '✈️', '🍽️', '☕',
];

/** The CSS background of a cover, or '' (a picture cover whose file is gone shows nothing). */
export function coverStyle(page) {
  const cover = String(page?.cover || '');
  if (PAGE_COVERS[cover]) return PAGE_COVERS[cover];
  const file = /^file:(.+)$/.exec(cover);
  const item = file && (page.attachments || []).find((entry) => entry.id === file[1]);
  return item && /^data:image\//.test(item.data || '') ? `center / cover no-repeat url("${item.data}")` : '';
}

/** The small icon before a page's name in lists and the tree ('' when it has none). */
export function pageIconMark(page) {
  return page?.icon ? `<span class="page-mark" aria-hidden="true">${esc(page.icon)}</span>` : '';
}

/** The cover, the icon and (for an editor) the buttons that add them and the picker, above the title. */
export function pageLook(ctx, page, canEdit) {
  const style = coverStyle(page);
  const picker = canEdit && ctx.ui.pageLook?.pageId === page.id ? lookPicker(ctx, page, ctx.ui.pageLook.tab) : '';
  const cover = style ? `<div class="page-cover" style="background:${esc(style)}">${canEdit ? `<div class="page-cover-tools">
      <button type="button" class="small-button" data-action="page-look" data-id="${esc(page.id)}" data-tab="cover">${icon('image')}<span>${L('커버 바꾸기', 'Change cover')}</span></button>
      <button type="button" class="small-button" data-action="page-set-cover" data-id="${esc(page.id)}" data-value="">${icon('close')}<span>${L('커버 지우기', 'Remove cover')}</span></button>
    </div>` : ''}</div>` : '';
  const mark = page.icon
    ? (canEdit
      ? `<button type="button" class="page-icon" data-action="page-look" data-id="${esc(page.id)}" data-tab="icon" title="${esc(L('아이콘 바꾸기', 'Change the icon'))}">${esc(page.icon)}</button>`
      : `<span class="page-icon">${esc(page.icon)}</span>`)
    : '';
  const adds = canEdit ? `<div class="page-look-adds">
      ${page.icon ? '' : `<button type="button" class="small-button ghost" data-action="page-look" data-id="${esc(page.id)}" data-tab="icon">${icon('spark')}<span>${L('아이콘 추가', 'Add icon')}</span></button>`}
      ${style ? '' : `<button type="button" class="small-button ghost" data-action="page-look" data-id="${esc(page.id)}" data-tab="cover">${icon('image')}<span>${L('커버 추가', 'Add cover')}</span></button>`}
    </div>` : '';
  if (!cover && !mark && !adds) return '';
  return `<div class="page-look${style ? ' has-cover' : ''}${page.icon ? ' has-icon' : ''}">${cover}${mark}${adds}${picker}</div>`;
}

function lookPicker(ctx, page, tab) {
  const id = esc(page.id);
  const tabs = `<div class="seg" role="tablist">
      <button type="button" class="small-button${tab === 'icon' ? ' primary' : ''}" data-action="page-look" data-id="${id}" data-tab="icon" role="tab" aria-selected="${tab === 'icon'}">${L('아이콘', 'Icon')}</button>
      <button type="button" class="small-button${tab === 'cover' ? ' primary' : ''}" data-action="page-look" data-id="${id}" data-tab="cover" role="tab" aria-selected="${tab === 'cover'}">${L('커버', 'Cover')}</button>
    </div>`;
  let body;
  if (tab === 'cover') {
    const pictures = (page.attachments || []).filter((item) => /^data:image\//.test(item.data || ''));
    body = `<div class="look-covers">${Object.entries(PAGE_COVERS).map(([key, value]) => `<button type="button" class="look-cover${page.cover === key ? ' active' : ''}" data-action="page-set-cover" data-id="${id}" data-value="${esc(key)}" style="background:${esc(value)}" title="${esc(key)}" aria-label="${esc(key)}"></button>`).join('')}</div>
      <p class="muted look-note">${pictures.length ? L('이 페이지의 그림:', "This page's pictures:") : L('이 페이지에 그림 파일을 올리면 커버로 쓸 수 있습니다.', 'Upload a picture to this page to use it as a cover.')}</p>
      ${pictures.length ? `<div class="look-covers">${pictures.map((item) => `<button type="button" class="look-cover${page.cover === `file:${item.id}` ? ' active' : ''}" data-action="page-set-cover" data-id="${id}" data-value="file:${esc(item.id)}" style="background:center / cover no-repeat url(&quot;${esc(item.data)}&quot;)" title="${esc(item.name)}" aria-label="${esc(item.name)}"></button>`).join('')}</div>` : ''}`;
  } else {
    body = `<div class="look-icons">${PAGE_ICONS.map((emoji) => `<button type="button" class="look-icon${page.icon === emoji ? ' active' : ''}" data-action="page-set-icon" data-id="${id}" data-value="${esc(emoji)}">${emoji}</button>`).join('')}</div>
      <div class="inline look-own"><input id="page-icon-text" maxlength="16" placeholder="${esc(L('다른 이모지나 글자', 'Another emoji or letters'))}" aria-label="${esc(L('아이콘', 'Icon'))}"><button type="button" class="small-button" data-action="page-set-icon" data-id="${id}" data-from="page-icon-text">${icon('check')}<span>${L('쓰기', 'Use')}</span></button></div>`;
  }
  const remove = tab === 'icon' && page.icon
    ? `<button type="button" class="small-button" data-action="page-set-icon" data-id="${id}" data-value="">${icon('trash')}<span>${L('아이콘 지우기', 'Remove icon')}</span></button>`
    : tab === 'cover' && page.cover ? `<button type="button" class="small-button" data-action="page-set-cover" data-id="${id}" data-value="">${icon('trash')}<span>${L('커버 지우기', 'Remove cover')}</span></button>` : '';
  return `<div class="look-picker" role="dialog" aria-label="${esc(L('페이지 꾸미기', 'Page look'))}">
    <div class="look-head">${tabs}<span class="grow"></span>${remove}<button type="button" class="icon-button" data-action="page-look" data-id="${id}" data-tab="" title="${esc(L('닫기', 'Close'))}" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></div>
    ${body}
  </div>`;
}
