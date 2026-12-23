// The writing area for letters, templates and signatures: a page that can be written in, with a
// toolbar. What comes in from the clipboard is cleaned before it is put in the text.
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from './dom.js';
import { iconButton } from './formkit.js';
import { showMenu } from './menu.js';
import { formDialog } from './dialog.js';
import { PALETTE } from '../format.js';
import { pickFiles, readFile } from '../platform/native.js';

export const MAIL_FONTS = ['', 'Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Batang', 'Gulim', 'Dotum', 'Apple SD Gothic Neo', 'Calibri', 'Cambria', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Segoe UI', 'Consolas'];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];
const INKS = ['#000000', '#44403c', '#78716c', '#a8a29e', ...PALETTE.slice(0, 11)];
const MARKERS = ['#fef08a', '#bbf7d0', '#bae6fd', '#fbcfe8', '#fed7aa', '#ddd6fe', '#e7e5e4'];
const EMOJI = [...'😀😃😄😁😊🙂😉😍😘😎🤔😅😂😢😭😡👍👎👏🙏💪👌✌🤝👋🎉🎁🎂🎈❤💙💚💛💜⭐✨🔥✅❌⚠❗❓💡📌📎📅📞📧🏠🚗✈☕🍀🌸☀🌧❄'];

const BLOCKED = 'script,style,link,meta,base,iframe,frame,object,embed,form,input,button,textarea,select,svg,math,template,title';
/** HTML with nothing in it that runs or loads something on its own. `keepRemote`: pictures on the web stay. */
export function cleanHtml(html, { keepRemote = true } = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(BLOCKED).forEach((el) => el.remove());
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.remove());
  for (const el of doc.body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      const value = a.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
      if (name.startsWith('on') || ['id', 'class', 'contenteditable', 'srcset', 'srcdoc', 'ping'].includes(name)) el.removeAttribute(a.name);
      else if (['href', 'src', 'background', 'action'].includes(name) && !/^(https?:|mailto:|tel:|cid:|data:image\/(png|jpe?g|gif|webp|bmp);|#)/.test(value)) el.removeAttribute(a.name);
      else if (name === 'style') {
        // Position and the word processor's own properties break the letter's layout.
        const kept = a.value.split(';').filter((x) => x.trim() && !/^\s*(position|z-index|mso-|-webkit-|float\s*:\s*none|behavior|top|left)/i.test(x) && !/expression|javascript:|@import/i.test(x) && (keepRemote || !/url\(/i.test(x))).join(';');
        if (kept) el.setAttribute('style', kept); else el.removeAttribute('style');
      }
    }
    if (/^o:/i.test(el.tagName)) el.replaceWith(...el.childNodes);
  }
  return doc.body.innerHTML;
}

/**
 * richEditor(host, { html, onChange, onFiles, small, spellcheck, font, size, extraTools }) →
 * { el, html(), text(), setHtml(html), focus(), insertHtml(html), command(name) }
 * onFiles(files): files pasted or dropped that are not pictures for the text.
 */
export function richEditor(host, { html = '', onChange = () => {}, onFiles = null, small = false, spellcheck = true, font = '', size = 11, label = L('본문', 'Text') } = {}) {
  host.classList.add('rich');
  const group = (...list) => `<span class="rich-group">${list.join('')}</span>`;
  const b = (id, glyph, name) => iconButton(id, glyph, name, { attr: 'data-rich' });
  host.innerHTML = `<div class="rich-bar" role="toolbar" aria-label="${L('서식', 'Formatting')}">
    ${group(`<button type="button" class="tool-button rich-pick" data-rich="font" title="${L('글꼴', 'Font')}">${icon('font')}<span class="rich-font">${e(font || L('기본', 'Default'))}</span>${icon('caretDown', 'icon tiny')}</button>`, `<button type="button" class="tool-button rich-pick" data-rich="size" title="${L('글자 크기', 'Font size')}"><span class="rich-size">${size}</span>${icon('caretDown', 'icon tiny')}</button>`)}
    ${group(b('bold', 'bold', `${L('굵게', 'Bold')} (Ctrl+B)`), b('italic', 'italic', `${L('기울임', 'Italic')} (Ctrl+I)`), b('underline', 'underline', `${L('밑줄', 'Underline')} (Ctrl+U)`), b('strikeThrough', 'strike', L('취소선', 'Strikethrough')), b('color', 'textColor', L('글자 색', 'Text colour')), b('mark', 'highlight', L('형광펜', 'Highlight')))}
    ${group(b('insertUnorderedList', 'listBullet', L('글머리 기호', 'Bullets')), b('insertOrderedList', 'listNumber', L('번호', 'Numbering')), b('outdent', 'indentLess', L('내어쓰기', 'Outdent')), b('indent', 'indentMore', L('들여쓰기', 'Indent')), b('align', 'alignLeft', L('맞춤', 'Alignment')), b('quote', 'quoteText', L('인용', 'Quote')))}
    ${group(b('link', 'link', `${L('링크', 'Link')} (Ctrl+K)`), b('picture', 'picture', L('그림', 'Picture')), b('table', 'table', L('표', 'Table')), b('rule', 'hrule', L('가로줄', 'Line')), b('emoji', 'emoji', L('이모지', 'Emoji')), b('removeFormat', 'clear', L('서식 지우기', 'Clear formatting')))}
  </div><div class="rich-page ${small ? 'small' : ''}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${e(label)}" spellcheck="${spellcheck}" data-own></div>`;
  const page = host.querySelector('.rich-page');
  const bar = host.querySelector('.rich-bar');
  if (font) page.style.fontFamily = `"${font}"`;
  page.style.fontSize = `${size}pt`;
  page.innerHTML = cleanHtml(html) || '<p><br></p>';
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, true); } catch { /* old engines */ }

  // The place in the text is kept while a menu or a dialog has the keyboard.
  let range = null;
  const keep = () => { const s = getSelection(); if (s.rangeCount && page.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange(); };
  const back = () => { page.focus({ preventScroll: true }); if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); } };
  const run = (command, value = null) => { back(); document.execCommand(command, false, value); keep(); changed(); };
  const insertHtml = (text) => { back(); document.execCommand('insertHTML', false, text); keep(); changed(); };
  function changed() { state(); onChange(); }
  function state() {
    for (const id of ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList']) {
      let on = false;
      try { on = document.queryCommandState(id); } catch { /* not in the page */ }
      bar.querySelector(`[data-rich="${id}"]`)?.classList.toggle('active', on && page.contains(getSelection().anchorNode));
    }
  }
  /** A size in points: execCommand only knows seven sizes, so size 7 is turned into the real one. */
  function setSize(pt) {
    back();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontSize', false, '7');
    document.execCommand('styleWithCSS', false, true);
    page.querySelectorAll('font[size="7"]').forEach((el) => { const s = document.createElement('span'); s.style.fontSize = `${pt}pt`; s.append(...el.childNodes); el.replaceWith(s); const r = document.createRange(); r.selectNodeContents(s); range = r; });
    bar.querySelector('.rich-size').textContent = pt;
    back(); changed();
  }
  const swatch = (color) => `<span class="menu-swatch" style="background:${color}"></span>`;
  async function link() {
    keep();
    const near = range?.startContainer?.parentElement?.closest('a');
    const v = await formDialog({ title: L('링크', 'Link'), icon: 'link', fields: [{ id: 'url', label: L('주소', 'Address'), icon: 'globe', value: near?.getAttribute('href') ?? 'https://', autofocus: true }, { id: 'text', label: L('보일 글', 'Text'), icon: 'font', value: near?.textContent ?? range?.toString() ?? '' }], ok: L('넣기', 'Insert') });
    if (!v?.url.trim() || v.url === 'https://') return;
    const url = /^[a-z]+:/i.test(v.url.trim()) ? v.url.trim() : v.url.includes('@') ? `mailto:${v.url.trim()}` : `https://${v.url.trim()}`;
    if (!/^(https?|mailto|tel):/i.test(url)) return;
    if (near) { near.setAttribute('href', url); near.textContent = v.text || url; changed(); return; }
    insertHtml(`<a href="${e(url)}">${e(v.text || url)}</a>`);
  }
  /** A picture for the text; a very large one is made smaller first. */
  async function picture(file) {
    const f = await readFile(file);
    const url = `data:${f.mime};base64,${f.data}`;
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {});
    let src = url;
    let width = img.naturalWidth;
    if (width > 1600 && f.mime !== 'image/gif') {
      const canvas = document.createElement('canvas');
      canvas.width = 1600; canvas.height = Math.round((img.naturalHeight * 1600) / width);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      src = canvas.toDataURL(f.mime === 'image/png' ? 'image/png' : 'image/jpeg', 0.88);
      width = 1600;
    }
    insertHtml(`<img src="${src}" alt="${e(f.name)}" width="${Math.min(width, 640)}">`);
  }
  async function table() {
    keep();
    const v = await formDialog({ title: L('표 넣기', 'Insert a table'), icon: 'table', fields: [{ id: 'rows', label: L('행', 'Rows'), icon: 'list', type: 'number', value: 3, min: 1, max: 50 }, { id: 'columns', label: L('열', 'Columns'), icon: 'table', type: 'number', value: 3, min: 1, max: 12 }], ok: L('넣기', 'Insert') });
    if (!v) return;
    const cell = '<td style="border:1px solid #a8a29e;padding:4px 8px"><br></td>'.repeat(Math.min(12, Math.max(1, v.columns)));
    insertHtml(`<table style="border-collapse:collapse;min-width:60%"><tbody>${`<tr>${cell}</tr>`.repeat(Math.min(50, Math.max(1, v.rows)))}</tbody></table><p><br></p>`);
  }
  bar.addEventListener('pointerdown', (event) => { if (event.target.closest('button')) { event.preventDefault(); keep(); } });
  bar.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-rich]');
    if (!button) return;
    const id = button.dataset.rich;
    if (id === 'font') showMenu(MAIL_FONTS.map((f) => ({ label: f || L('기본 글꼴', 'Default font'), icon: 'font', checked: bar.querySelector('.rich-font').textContent === (f || L('기본', 'Default')), run: () => { run('fontName', f || 'sans-serif'); bar.querySelector('.rich-font').textContent = f || L('기본', 'Default'); } })), button);
    else if (id === 'size') showMenu(SIZES.map((pt) => ({ label: `${pt} pt`, checked: bar.querySelector('.rich-size').textContent === String(pt), run: () => setSize(pt) })), button);
    else if (id === 'color') showMenu(INKS.map((c) => ({ label: c === '#000000' ? L('검정', 'Black') : c, flag: swatch(c), run: () => run('foreColor', c) })), button);
    else if (id === 'mark') showMenu([{ label: L('없음', 'None'), icon: 'close', run: () => run('hiliteColor', 'transparent') }, ...MARKERS.map((c) => ({ label: c, flag: swatch(c), run: () => run('hiliteColor', c) }))], button);
    else if (id === 'align') showMenu([['justifyLeft', 'alignLeft', L('왼쪽', 'Left')], ['justifyCenter', 'alignCenter', L('가운데', 'Centre')], ['justifyRight', 'alignRight', L('오른쪽', 'Right')], ['justifyFull', 'alignJustify', L('양쪽', 'Justify')]].map(([c, g, name]) => ({ label: name, icon: g, run: () => run(c) })), button);
    else if (id === 'quote') { const inside = range?.startContainer?.parentElement?.closest('blockquote'); if (inside && page.contains(inside)) run('outdent'); else { run('formatBlock', 'blockquote'); } } else if (id === 'link') link();
    else if (id === 'picture') { for (const f of await pickFiles('image/png,image/jpeg,image/gif,image/webp,image/bmp')) await picture(f); } else if (id === 'table') table();
    else if (id === 'rule') insertHtml('<hr><p><br></p>');
    else if (id === 'emoji') emojiPanel(button);
    else run(id);
  });
  function emojiPanel(anchor) {
    document.querySelector('.emoji-panel')?.remove();
    const panel = document.createElement('div');
    panel.className = 'emoji-panel popup-menu';
    panel.innerHTML = EMOJI.filter((x) => x.trim() && x !== '\ufe0f').map((x) => `<button type="button">${x}</button>`).join('');
    document.body.append(panel);
    const r = anchor.getBoundingClientRect();
    panel.style.left = `${Math.max(4, Math.min(innerWidth - panel.offsetWidth - 8, r.left))}px`;
    panel.style.top = `${Math.min(innerHeight - panel.offsetHeight - 8, r.bottom + 4)}px`;
    const away = (event) => { if (panel.contains(event.target)) return; panel.remove(); removeEventListener('pointerdown', away, true); };
    addEventListener('pointerdown', away, true);
    panel.addEventListener('pointerdown', (event) => { event.preventDefault(); const x = event.target.closest('button'); if (x) { back(); document.execCommand('insertText', false, x.textContent); keep(); changed(); } });
  }
  page.addEventListener('input', () => { keep(); changed(); });
  page.addEventListener('keyup', () => { keep(); state(); });
  page.addEventListener('mouseup', () => { keep(); state(); });
  page.addEventListener('blur', keep);
  page.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopPropagation(); link(); }
    if (ctrl && event.shiftKey && event.key.toLowerCase() === 'v') { event.stopPropagation(); }
    if (event.key === 'Tab' && !ctrl) {
      const cell = getSelection().anchorNode?.parentElement?.closest?.('td,th') ?? (getSelection().anchorNode?.closest?.('td,th'));
      event.preventDefault();
      if (cell) {
        const cells = [...cell.closest('table').querySelectorAll('td,th')];
        const next = cells[cells.indexOf(cell) + (event.shiftKey ? -1 : 1)];
        if (next) { const r = document.createRange(); r.selectNodeContents(next); r.collapse(true); range = r; back(); }
      } else run(event.shiftKey ? 'outdent' : 'indent');
    }
  });
  const take = async (files) => {
    const others = [];
    for (const f of files) if (/^image\/(png|jpeg|gif|webp|bmp)$/.test(f.type)) await picture(f); else others.push(f);
    if (others.length) onFiles?.(others);
  };
  page.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    const text = data.getData('text/html');
    if (data.files.length && !text) { event.preventDefault(); take([...data.files]); return; }
    if (text) { event.preventDefault(); insertHtml(cleanHtml(text)); return; }
    event.preventDefault();
    document.execCommand('insertText', false, data.getData('text/plain'));
  });
  page.addEventListener('drop', (event) => { if (event.dataTransfer.files.length && !onFiles) { event.preventDefault(); take([...event.dataTransfer.files]); } });
  // A picture is chosen with a click and made wider or narrower with its corner menu.
  page.addEventListener('contextmenu', (event) => {
    const img = event.target.closest('img');
    if (!img) return;
    event.preventDefault();
    showMenu([...[25, 50, 75, 100].map((p) => ({ label: `${p}%`, icon: 'picture', run: () => { img.width = Math.round((img.naturalWidth * p) / 100); img.removeAttribute('height'); img.style.width = ''; img.style.height = ''; changed(); } })), 'sep', { label: L('그림 삭제', 'Delete the picture'), icon: 'trash', danger: true, run: () => { img.remove(); changed(); } }], { left: event.clientX, top: event.clientY });
  });
  page.addEventListener('click', (event) => { if (event.target.closest('a') && (event.ctrlKey || event.metaKey)) { event.preventDefault(); import('../platform/native.js').then((n) => n.openExternal(event.target.closest('a').href)); } });

  return {
    el: page, host,
    html: () => page.innerHTML,
    text: () => page.innerText,
    setHtml(value) { page.innerHTML = cleanHtml(value) || '<p><br></p>'; range = null; },
    focus(atStart = true) { page.focus({ preventScroll: true }); if (atStart) { const r = document.createRange(); r.setStart(page.firstElementChild ?? page, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); keep(); } },
    insertHtml, pictures: take, command: run,
  };
}
