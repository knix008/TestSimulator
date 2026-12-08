// The page editor's richer blocks: equations (inline and as a block), diagrams, coloured code with a
// language list, bookmark cards, toggle headings and buttons. Text formats live in domain/markdown.js;
// this file inserts the blocks, keeps previews and colours up to date while writing, and gives code
// blocks a copy button while reading.

import { getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { renderDiagram } from '../domain/diagram.js';
import { bookmarkLine, renderMarkdown } from '../domain/markdown.js';
import { texToMathml } from '../domain/mathtex.js';
import { CODE_LANGUAGES, highlight } from '../domain/syntax.js';

const L = (ko, en) => (getLanguage() === 'en' ? en : ko);
const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DRAWN = new Set(['math', 'diagram']);

/** What a new equation or diagram block starts with. */
export function blockSample(kind) {
  if (kind === 'math') return 'E = mc^2';
  return L('flowchart TD\nA[시작] --> B{확인?}\nB -- 예 --> C[완료]\nB -- 아니오 --> A', 'flowchart TD\nA[Start] --> B{Ready?}\nB -- yes --> C[Done]\nB -- no --> A');
}

/** The languages the picker offers: plain text, the coloured ones, then the two that draw. */
function languageOptions() {
  return [...CODE_LANGUAGES.map(([id, name]) => [id, id ? name : L('일반 텍스트', 'Plain text')]), ['diagram', L('다이어그램', 'Diagram')], ['math', L('수식 (TeX)', 'Equation (TeX)')]];
}
function languageLabel(lang) {
  if (lang === 'math') return 'TeX';
  if (lang === 'diagram') return 'Diagram';
  return CODE_LANGUAGES.find(([id]) => id === lang)?.[1] || '';
}

/** The bars the editor shows under its toolbar for an equation and for a bookmark. */
export function richBars() {
  return `<div class="doc-math-bar" hidden>
      <input id="doc-math-tex" placeholder="${esc(L('TeX 수식 (예: \\frac{a}{b})', 'TeX equation (e.g. \\frac{a}{b})'))}" aria-label="${esc(L('수식', 'Equation'))}" spellcheck="false">
      <span class="doc-math-preview" aria-live="polite"></span>
      <button type="button" class="small-button" data-format="math-apply">${icon('check')}<span>${L('넣기', 'Insert')}</span></button>
    </div>
    <div class="doc-bookmark-bar" hidden>
      <input id="doc-bookmark-url" placeholder="https://" aria-label="${esc(L('북마크할 주소', 'Address to bookmark'))}">
      <button type="button" class="small-button" data-format="bookmark-apply">${icon('bookmark')}<span>${L('카드 만들기', 'Make a card')}</span></button>
    </div>`;
}

/** The text of a code block as written (line breaks from <br> and from lines the browser made into blocks). */
export function preText(pre) {
  let out = '';
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out += child.data;
      else if (child.nodeName === 'BR') out += '\n';
      else if (child.nodeType === 1) {
        const block = /^(DIV|P)$/.test(child.nodeName);
        if (block && out && !out.endsWith('\n')) out += '\n';
        walk(child);
      }
    }
  };
  walk(pre);
  return out.replace(/\n$/, '');
}

let deps = { toast: () => {}, preview: null, message: (error) => String(error?.message || error) };
let saved = null;
let mathTarget = null;

const editor = () => document.querySelector('#page-doc[contenteditable="true"]');

function keepRange() {
  const sel = getSelection();
  const doc = editor();
  saved = sel?.rangeCount && doc?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
}
function backToRange(doc) {
  doc.focus();
  if (saved && doc.contains(saved.startContainer)) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(saved); }
  saved = null;
}
const changed = (doc) => doc.dispatchEvent(new Event('input', { bubbles: true }));

function drawingOf(lang, code) {
  if (lang === 'math') return `<div class="math-block">${texToMathml(code, { display: true })}</div>`;
  return `<figure class="diagram">${renderDiagram(code, getLanguage() === 'en')}</figure>`;
}
function drawnBlock(lang, code) {
  return `<pre class="code-block" data-lang="${lang}" data-label="${languageLabel(lang)}"><code>${esc(code)}</code></pre><div class="code-preview" data-preview="1" contenteditable="false">${drawingOf(lang, code)}</div>`;
}

function openBar(selector, input, value) {
  document.querySelector(selector)?.removeAttribute('hidden');
  const box = document.querySelector(input);
  if (box) { box.value = value; box.focus(); box.select(); }
}

function mathPreview() {
  const box = document.querySelector('#doc-math-tex');
  const preview = document.querySelector('.doc-math-preview');
  if (box && preview) preview.innerHTML = box.value.trim() ? texToMathml(box.value) : '';
}

/** Runs one of this file's editor commands; false when the format is not one of them. */
export function richFormat(format, doc) {
  const selected = () => String(getSelection() || '');
  const heading = /^toggle-h([1-3])$/.exec(format);
  if (heading) {
    const text = esc(selected()) || L('토글 제목', 'Toggle heading');
    document.execCommand('insertHTML', false, `<details class="toggle toggle-h${heading[1]}" data-toggle="1" data-heading="${heading[1]}" open><summary>${text}</summary><div class="toggle-body"><p><br></p></div></details><p><br></p>`);
    return true;
  }
  if (format === 'math-block' || format === 'diagram') {
    const lang = format === 'diagram' ? 'diagram' : 'math';
    const code = selected().trim() || blockSample(lang);
    document.execCommand('insertHTML', false, `${drawnBlock(lang, code)}<p><br></p>`);
    return true;
  }
  if (format === 'math-inline') {
    keepRange();
    mathTarget = null;
    openBar('.doc-math-bar', '#doc-math-tex', selected().trim());
    mathPreview();
    return true;
  }
  if (format === 'math-apply') {
    const tex = (document.querySelector('#doc-math-tex')?.value || '').replace(/\$/g, '').replace(/\n/g, ' ').trim();
    document.querySelector('.doc-math-bar')?.setAttribute('hidden', '');
    const target = mathTarget;
    mathTarget = null;
    if (!tex) { saved = null; return true; }
    const html = `<span class="math-inline" data-math="${esc(tex)}" contenteditable="false">${texToMathml(tex)}</span>`;
    if (target?.isConnected) {
      // Changing an equation: the old one is selected and replaced (so Undo brings it back).
      doc.focus();
      const range = document.createRange();
      range.selectNode(target);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      saved = null;
      document.execCommand('insertHTML', false, html);
      return true;
    }
    backToRange(doc);
    document.execCommand('insertHTML', false, `${html}&nbsp;`);
    return true;
  }
  if (format === 'bookmark') {
    keepRange();
    openBar('.doc-bookmark-bar', '#doc-bookmark-url', /^https?:\/\//i.test(selected().trim()) ? selected().trim() : '');
    return true;
  }
  if (format === 'bookmark-apply') {
    const url = (document.querySelector('#doc-bookmark-url')?.value || '').trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(url)) { deps.toast(deps.message(new Error('url-invalid'))); return true; }
    document.querySelector('.doc-bookmark-bar')?.setAttribute('hidden', '');
    const range = saved;
    saved = null;
    deps.toast(L('주소의 제목과 설명을 읽는 중…', 'Reading the page title and description…'));
    const read = deps.preview ? deps.preview(url).catch((error) => { deps.toast(`${deps.message(error)} ${L('주소만으로 카드를 만듭니다.', 'The card shows just the address.')}`); return {}; }) : Promise.resolve({});
    read.then((meta) => {
      const live = editor();
      if (!live) return;
      saved = range;
      backToRange(live);
      const card = renderMarkdown(bookmarkLine(meta.url || url, meta.title, meta.description, meta.image), [], { editing: true });
      document.execCommand('insertHTML', false, `${card}<p><br></p>`);
    });
    return true;
  }
  if (format === 'button') {
    const label = L('할 일 추가', 'Add a to-do');
    const body = L('{{today}} 할 일', '{{today}} to do');
    document.execCommand('insertHTML', false, `<div class="button-block" data-button-block="1"><div class="button-block-label" data-button-label="1">${label}</div><div class="button-block-body"><ul><li class="task-item" data-task="todo"><input type="checkbox" class="task-box">${body}</li></ul></div></div><p><br></p>`);
    deps.toast(L('버튼을 넣었습니다. 첫 줄은 버튼 이름, 아래는 누를 때 넣을 내용입니다 ({{today}} {{now}} {{me}} 사용 가능).', 'Button added. The first line is its name; below is what a press puts in ({{today}} {{now}} {{me}} work).'));
    return true;
  }
  return false;
}

/** Colours a code block again (when the caret has left it) and refreshes what an equation or diagram draws. */
function refresh(pre) {
  if (!pre?.isConnected) return;
  const lang = pre.dataset.lang || '';
  const code = preText(pre);
  if (DRAWN.has(lang)) {
    if (pre.querySelector('span')) pre.innerHTML = `<code>${esc(code)}</code>`;
    let preview = pre.nextElementSibling;
    if (!preview?.hasAttribute('data-preview')) {
      preview = document.createElement('div');
      preview.className = 'code-preview';
      preview.dataset.preview = '1';
      preview.contentEditable = 'false';
      pre.after(preview);
    }
    preview.innerHTML = drawingOf(lang, code);
    return;
  }
  if (pre.nextElementSibling?.hasAttribute('data-preview')) pre.nextElementSibling.remove();
  pre.innerHTML = `<code>${lang ? highlight(code, lang) : esc(code)}</code>`;
}

/** Wires the editor helpers and the reading view's copy buttons. Call once. */
export function bindRichBlocks(options = {}) {
  deps = { ...deps, ...options };
  let picker = null;
  let pickerPre = null;
  let lastPre = null;
  let timer = 0;

  const placePicker = () => {
    if (!picker || !pickerPre?.isConnected) return;
    const box = pickerPre.getBoundingClientRect();
    const doc = editor()?.getBoundingClientRect();
    const visible = doc && box.top >= doc.top - 4 && box.top < (doc.bottom || innerHeight) - 20;
    picker.hidden = !visible;
    picker.style.top = `${Math.round(box.top + 4)}px`;
    picker.style.left = `${Math.round(box.right - picker.offsetWidth - 6)}px`;
  };
  const hidePicker = () => { if (picker) picker.hidden = true; pickerPre = null; };
  const showPicker = (pre) => {
    if (!picker) {
      picker = document.createElement('select');
      picker.className = 'code-lang-picker';
      picker.setAttribute('aria-label', L('코드 언어', 'Code language'));
      picker.addEventListener('change', () => {
        const pre = pickerPre;
        const doc = editor();
        if (!pre?.isConnected || !doc) return;
        const lang = picker.value;
        if (lang) { pre.dataset.lang = lang; pre.dataset.label = languageLabel(lang); } else { delete pre.dataset.lang; delete pre.dataset.label; }
        pre.classList.add('code-block');
        refresh(pre);
        changed(doc);
      });
      document.body.append(picker);
    }
    picker.innerHTML = languageOptions().map(([id, name]) => `<option value="${id}">${esc(name)}</option>`).join('');
    picker.value = pre.dataset.lang || '';
    pickerPre = pre;
    picker.hidden = false;
    placePicker();
  };

  document.addEventListener('selectionchange', () => {
    const doc = editor();
    if (!doc) { hidePicker(); lastPre = null; return; }
    if (document.activeElement === picker) return;
    const sel = getSelection();
    const node = sel?.anchorNode;
    const inside = node && doc.contains(node) ? (node.nodeType === 1 ? node : node.parentElement)?.closest('pre') : null;
    const pre = inside && doc.contains(inside) ? inside : null;
    if (lastPre && lastPre !== pre) refresh(lastPre);
    lastPre = pre;
    if (pre) showPicker(pre);
    else if (document.activeElement !== picker) hidePicker();
  });
  document.addEventListener('scroll', placePicker, true);
  window.addEventListener('resize', placePicker);

  document.addEventListener('input', (event) => {
    if (event.target.id === 'doc-math-tex') { mathPreview(); return; }
    if (event.target.id !== 'page-doc') return;
    const sel = getSelection();
    const node = sel?.anchorNode;
    const pre = node ? (node.nodeType === 1 ? node : node.parentElement)?.closest('pre') : null;
    if (!pre || !DRAWN.has(pre.dataset.lang || '')) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Only the drawing changes while writing; the source keeps its caret.
      const preview = pre.nextElementSibling;
      if (preview?.hasAttribute('data-preview')) preview.innerHTML = drawingOf(pre.dataset.lang, preText(pre));
      else refresh(pre);
    }, 250);
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.id === 'doc-math-tex' && event.key === 'Enter') { event.preventDefault(); const doc = document.querySelector('#page-doc'); if (doc) richFormat('math-apply', doc); return; }
    if (event.target.id === 'doc-bookmark-url' && event.key === 'Enter') { event.preventDefault(); const doc = document.querySelector('#page-doc'); if (doc) richFormat('bookmark-apply', doc); return; }
    if ((event.target.id === 'doc-math-tex' || event.target.id === 'doc-bookmark-url') && event.key === 'Escape') {
      event.stopPropagation();
      event.target.closest('.doc-math-bar, .doc-bookmark-bar')?.setAttribute('hidden', '');
      mathTarget = null;
      saved = null;
      return;
    }
    // Tab in a code block indents instead of leaving the editor.
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && event.target.id === 'page-doc') {
      const node = getSelection()?.anchorNode;
      const pre = node ? (node.nodeType === 1 ? node : node.parentElement)?.closest('pre') : null;
      if (pre && !event.shiftKey) { event.preventDefault(); document.execCommand('insertText', false, '  '); }
    }
  }, true);

  // An equation in the text being written opens in the equation bar when clicked.
  document.addEventListener('click', (event) => {
    const math = event.target.closest?.('#page-doc[contenteditable="true"] .math-inline');
    if (math) {
      event.preventDefault();
      mathTarget = math;
      saved = null;
      openBar('.doc-math-bar', '#doc-math-tex', math.dataset.math || '');
      mathPreview();
      return;
    }
    const copy = event.target.closest?.('.code-copy');
    if (copy) {
      const pre = copy.closest('pre');
      const text = pre ? preText(pre.querySelector('code') || pre) : '';
      navigator.clipboard?.writeText(text).then(() => deps.toast(L('코드를 복사했습니다.', 'Code copied.')), () => deps.toast(L('복사하지 못했습니다.', 'Could not copy.')));
    }
  });

  // Reading: a copy button appears on a code block the pointer is over.
  document.addEventListener('pointerover', (event) => {
    const pre = event.target.closest?.('.md pre');
    if (!pre || pre.closest('[contenteditable="true"]') || pre.querySelector(':scope > .code-copy')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.title = L('코드 복사', 'Copy the code');
    button.setAttribute('aria-label', button.title);
    button.innerHTML = icon('copy');
    pre.append(button);
  });
}
