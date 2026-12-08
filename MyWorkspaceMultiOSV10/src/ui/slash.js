// The "/" menu of the page editor: typing "/" at the start of a word opens a list of blocks to insert,
// narrowed by what follows the slash; arrows and Enter pick one, Esc or a space closes it. The chosen
// command is the same as the matching formatting-bar button (format) or editor action (action).

import { getLanguage } from '../i18n.js';
import { icon } from '../icons.js';

const L = (ko, en) => (getLanguage() === 'en' ? en : ko);

/** Every block the menu offers: id, the bar command it runs, its icon, its names and extra search words. */
export const SLASH_ITEMS = [
  { id: 'p', format: 'p', glyph: 'paragraph', ko: '본문', en: 'Text', words: 'text paragraph 글 문단' },
  { id: 'h1', format: 'h1', glyph: 'h1', ko: '제목 1', en: 'Heading 1', words: 'heading title h1 큰제목' },
  { id: 'h2', format: 'h2', glyph: 'h2', ko: '제목 2', en: 'Heading 2', words: 'heading h2 중제목' },
  { id: 'h3', format: 'h3', glyph: 'h3', ko: '제목 3', en: 'Heading 3', words: 'heading h3 소제목' },
  { id: 'task', format: 'task', glyph: 'check', ko: '할 일', en: 'To-do', words: 'todo task checkbox check 체크 할일' },
  { id: 'ul', format: 'ul', glyph: 'list', ko: '글머리 목록', en: 'Bulleted list', words: 'bullet list 목록' },
  { id: 'ol', format: 'ol', glyph: 'listNumber', ko: '번호 목록', en: 'Numbered list', words: 'number ordered list 번호' },
  { id: 'toggle', format: 'toggle', glyph: 'chevronRight', ko: '토글', en: 'Toggle', words: 'toggle fold collapse details 접기 펼치기' },
  { id: 'th1', format: 'toggle-h1', glyph: 'h1', ko: '토글 제목 1', en: 'Toggle heading 1', words: 'toggle heading fold h1 접는 제목' },
  { id: 'th2', format: 'toggle-h2', glyph: 'h2', ko: '토글 제목 2', en: 'Toggle heading 2', words: 'toggle heading fold h2 접는 제목' },
  { id: 'th3', format: 'toggle-h3', glyph: 'h3', ko: '토글 제목 3', en: 'Toggle heading 3', words: 'toggle heading fold h3 접는 제목' },
  { id: 'callout', format: 'panel', glyph: 'info', ko: '콜아웃 (패널)', en: 'Callout (panel)', words: 'callout panel info note warning 패널 강조 주의' },
  { id: 'quote', format: 'quote', glyph: 'quote', ko: '인용', en: 'Quote', words: 'quote blockquote 인용문' },
  { id: 'divider', format: 'hr', glyph: 'divider', ko: '구분선', en: 'Divider', words: 'divider line hr rule 선' },
  { id: 'code', format: 'pre', glyph: 'codeBlock', ko: '코드 블록', en: 'Code block', words: 'code pre snippet highlight syntax 코드 강조' },
  { id: 'math', format: 'math-block', glyph: 'sigma', ko: '수식 블록', en: 'Equation block', words: 'math equation formula tex latex block 수식 공식' },
  { id: 'imath', format: 'math-inline', glyph: 'sigma', ko: '줄 안 수식', en: 'Inline equation', words: 'math equation formula tex latex inline 수식 공식' },
  { id: 'diagram', format: 'diagram', glyph: 'diagram', ko: '다이어그램', en: 'Diagram', words: 'diagram flowchart sequence pie chart graph 흐름도 순서도 다이어그램 원그래프' },
  { id: 'bookmark', format: 'bookmark', glyph: 'bookmark', ko: '북마크 (링크 카드)', en: 'Bookmark (link card)', words: 'bookmark web link preview card url 북마크 링크 카드' },
  { id: 'button', format: 'button', glyph: 'pointer', ko: '버튼 (누르면 내용 넣기)', en: 'Button (inserts content)', words: 'button template insert repeat 버튼 템플릿 반복' },
  { id: 'columns2', format: 'columns2', glyph: 'columns', ko: '두 단', en: 'Two columns', words: 'columns layout 2 단 나누기' },
  { id: 'columns3', format: 'columns3', glyph: 'columns', ko: '세 단', en: 'Three columns', words: 'columns layout 3 단 나누기' },
  { id: 'table', format: 'table', glyph: 'table', ko: '표', en: 'Table', words: 'table grid 표' },
  { id: 'synced', format: 'synced', glyph: 'restore', ko: '동기화 블록', en: 'Synced block', words: 'synced sync shared reuse 동기화 공유' },
  { id: 'embed', format: 'embed', glyph: 'database', ko: '데이터베이스·동기화 블록 넣기', en: 'Linked database or synced block', words: 'database linked view embed synced 데이터베이스 연결' },
  { id: 'toc', format: 'toc', glyph: 'toc', ko: '목차', en: 'Table of contents', words: 'toc contents outline 목차' },
  { id: 'children', format: 'children', glyph: 'layers', ko: '하위 페이지 목록', en: 'Child pages', words: 'children subpages pages 하위' },
  { id: 'status', format: 'status', glyph: 'tag', ko: '상태 표시', en: 'Status label', words: 'status label badge lozenge 상태' },
  { id: 'link', format: 'link', glyph: 'link', ko: '링크', en: 'Link', words: 'link url 주소' },
  { id: 'issue', format: 'issue', glyph: 'issues', ko: '이슈 넣기', en: 'Issues', words: 'issue ticket query 이슈' },
  { id: 'pagelink', format: 'pagelink', glyph: 'link', ko: '페이지 링크', en: 'Link to a page', words: 'page link mention backlink 페이지 링크 연결 참조' },
  { id: 'ai', format: 'assist', glyph: 'sparkles', ko: 'AI 도우미 (초안 쓰기)', en: 'AI assistant (write a draft)', words: 'ai assistant write draft summarize translate claude 인공지능 도우미 초안 요약 번역' },
  { id: 'page', format: 'pagemacro', glyph: 'book', ko: '다른 페이지 넣기', en: 'Include a page', words: 'include page excerpt 페이지 포함' },
  { id: 'mention', action: 'insert-mention', glyph: 'user', ko: '사람 언급', en: 'Mention someone', words: 'mention person user people @ 사람' },
  { id: 'image', action: 'pick-page-file', kind: 'image', glyph: 'image', ko: '이미지', en: 'Image', words: 'image picture photo 그림 사진' },
  { id: 'file', action: 'pick-page-file', kind: 'file', glyph: 'paperclip', ko: '파일', en: 'File', words: 'file attachment upload 첨부' },
];

/** The items matching what was typed after "/", best first: names starting with it, then names or words holding it. */
export function filterSlash(query, items = SLASH_ITEMS) {
  const text = String(query || '').trim().toLowerCase();
  if (!text) return items.slice();
  const starts = [];
  const holds = [];
  for (const item of items) {
    const names = [item.id, item.ko, item.en].map((name) => name.toLowerCase());
    if (names.some((name) => name.startsWith(text))) starts.push(item);
    else if ([...names, item.words.toLowerCase()].some((name) => name.includes(text))) holds.push(item);
  }
  return [...starts, ...holds];
}

/** The "/word" just before the caret in a text, or null: the slash must start the text or follow a space. */
export function slashQuery(before) {
  const match = /(?:^|[\s ])\/([^\s /]{0,24})$/.exec(String(before || ''));
  return match ? match[1] : null;
}

/**
 * Wires the menu to the page editor (#page-doc). run(item) carries out a chosen item once its "/word" is gone.
 * Returns a close() for the caller (the menu also closes itself when the editor goes away).
 */
export function bindSlash({ run }) {
  let menu = null;
  let state = null; // { node, start, query, items, at }

  const editor = () => document.querySelector('#page-doc[contenteditable="true"]');
  const close = () => { menu?.remove(); menu = null; state = null; };

  const paint = () => {
    if (!state || !state.items.length) { close(); return; }
    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'slash-menu';
      menu.setAttribute('role', 'listbox');
      menu.addEventListener('mousedown', (event) => {
        event.preventDefault();
        const row = event.target.closest('[data-slash]');
        if (row && state) choose(Number(row.dataset.slash));
      });
      document.body.append(menu);
    }
    const english = getLanguage() === 'en';
    menu.innerHTML = `<div class="slash-head">${L('블록 넣기', 'Insert a block')}</div>${state.items.map((item, index) => `<button type="button" role="option" class="slash-item${index === state.at ? ' active' : ''}" data-slash="${index}" aria-selected="${index === state.at}">${icon(item.glyph)}<span>${english ? item.en : item.ko}</span><small>/${item.id}</small></button>`).join('')}`;
    const range = document.createRange();
    range.setStart(state.node, Math.min(state.start, state.node.length));
    range.setEnd(state.node, Math.min(state.start + 1, state.node.length));
    const box = range.getBoundingClientRect();
    const height = Math.min(menu.scrollHeight, 320);
    const below = box.bottom + 4 + height < window.innerHeight;
    menu.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${below ? box.bottom + 4 : Math.max(4, box.top - height - 4)}px`;
    menu.querySelector('.slash-item.active')?.scrollIntoView({ block: 'nearest' });
  };

  const update = () => {
    const doc = editor();
    const sel = getSelection();
    if (!doc || !sel?.rangeCount || !sel.isCollapsed) { close(); return; }
    const node = sel.anchorNode;
    if (node?.nodeType !== 3 || !doc.contains(node)) { close(); return; }
    const before = node.data.slice(0, sel.anchorOffset);
    const query = slashQuery(before);
    if (query === null) { close(); return; }
    const items = filterSlash(query);
    const same = state && state.node === node && state.query === query;
    state = { node, start: sel.anchorOffset - query.length - 1, query, items, at: same ? Math.min(state.at, items.length - 1) : 0 };
    paint();
  };

  const choose = (index) => {
    const item = state?.items[index];
    const { node, start, query } = state || {};
    close();
    if (!item || !node?.isConnected) return;
    // The "/word" goes first, so the block lands where it was typed.
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, Math.min(start + query.length + 1, node.length));
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('delete');
    run(item);
  };

  document.addEventListener('input', (event) => { if (event.target.id === 'page-doc') update(); });
  document.addEventListener('keydown', (event) => {
    if (!state || event.target.id !== 'page-doc') return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      state.at = (state.at + step + state.items.length) % state.items.length;
      paint();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      choose(state.at);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, true);
  document.addEventListener('mousedown', (event) => { if (menu && !menu.contains(event.target)) close(); }, true);
  document.addEventListener('focusout', (event) => { if (event.target.id === 'page-doc') setTimeout(() => { if (!editor()?.contains(document.activeElement)) close(); }, 0); });
  window.addEventListener('resize', close);
  return close;
}
