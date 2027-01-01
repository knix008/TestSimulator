// Pasting in the word processor in every way: keeping the source's formatting, merging it with the
// paragraph pasted into (its look; bold, italics, underlines, links, lists and tables stay), the text
// only, or a picture of what was copied; Paste Special (formatted HTML, rich text, plain or Unicode text,
// a picture, or a link to where it was copied from); the button that shows up after a paste to paste it
// again another way; and which way Ctrl+V pastes (Settings). wordobjects.js joins it with the other tools.
import { t } from './i18n.js';
import * as native from './platform/native.js';
import * as fmt from './editor/format.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { showMenu } from './ui/menu.js';
import { formDialog } from './ui/dialog.js';
import { bodyDialog } from './office/common.js';
import { readClipboard } from './editor/clipboard.js';

/** How Ctrl+V pastes and the button offers: keep the source's look, merge it with the paragraph, or the text only. */
export const PASTE_MODES = ['keep', 'merge', 'text'];
/** The forms of Paste Special. */
export const SPECIAL_FORMS = ['html', 'rtf', 'text', 'unicode', 'picture', 'link'];
const MODE_ICONS = { keep: 'wpPasteKeep', merge: 'wpPasteMerge', text: 'pasteText', picture: 'wpPastePicture' };
const FORM_ICONS = { html: 'wpPasteKeep', rtf: 'wpPasteRtf', text: 'pasteText', unicode: 'wpPasteUnicode', picture: 'wpPastePicture', link: 'wpPasteLink' };

const htmlText = (html) => new DOMParser().parseFromString(html, 'text/html').body.innerText ?? '';
const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'ADDRESS', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'DT', 'DD']);
const KEEP = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', INS: 'u', S: 's', STRIKE: 's', DEL: 's', SUB: 'sub', SUP: 'sup', BR: 'br', UL: 'ul', OL: 'ol', LI: 'li', TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TR: 'tr', TD: 'td', TH: 'th' };

/**
 * Copied HTML merged with the paragraph it goes into: its own fonts, colours, sizes and paragraph looks
 * go; bold, italics, underlines, strike-through, sub- and superscripts, links, lists, tables and pictures
 * stay; each paragraph takes the look of the paragraph pasted into (`into`: { tag, attrs }).
 * One paragraph alone goes in as text of that paragraph.
 */
export function mergedHtml(html, into = { tag: 'p', attrs: '' }) {
  const doc = new DOMParser().parseFromString(html.replace(/<!--[\s\S]*?-->/g, ''), 'text/html');
  const inline = (node) => {
    if (node.nodeType === 3) return escapeHtml(node.data.replace(/[\r\n]+/g, ' '));
    if (node.nodeType !== 1) return '';
    const el = node;
    const tag = el.tagName;
    if (['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'TEMPLATE'].includes(tag)) return '';
    const inner = [...el.childNodes].map(inline).join('');
    if (tag === 'A' && el.getAttribute('href')) return `<a href="${escapeHtml(el.getAttribute('href'))}">${inner}</a>`;
    if (tag === 'IMG') {
      const w = el.style.width || (el.getAttribute('width') ? `${el.getAttribute('width')}px` : '');
      const h = el.style.height || (el.getAttribute('height') ? `${el.getAttribute('height')}px` : '');
      return `<img src="${escapeHtml(el.getAttribute('src') ?? '')}" alt="${escapeHtml(el.getAttribute('alt') ?? '')}"${w || h ? ` style="${w ? `width:${w};` : ''}${h ? `height:${h};` : ''}"` : ''}>`;
    }
    if (tag === 'BR') return '<br>';
    if (['TD', 'TH'].includes(tag)) {
      const span = ['colspan', 'rowspan'].map((a) => (el.getAttribute(a) ? ` ${a}="${Number(el.getAttribute(a)) || 1}"` : '')).join('');
      return `<${KEEP[tag]}${span}>${inner}</${KEEP[tag]}>`;
    }
    if (KEEP[tag]) return `<${KEEP[tag]}>${inner}</${KEEP[tag]}>`;
    // A span's own weight, slant or line become the marks they mean.
    let out = inner;
    const s = el.style;
    if (/^(bold|[6-9]00)$/.test(s.fontWeight)) out = `<b>${out}</b>`;
    if (s.fontStyle === 'italic') out = `<i>${out}</i>`;
    if (/underline/.test(s.textDecoration || s.textDecorationLine || '')) out = `<u>${out}</u>`;
    if (/line-through/.test(s.textDecoration || s.textDecorationLine || '')) out = `<s>${out}</s>`;
    if (s.verticalAlign === 'super') out = `<sup>${out}</sup>`;
    if (s.verticalAlign === 'sub') out = `<sub>${out}</sub>`;
    return out;
  };
  // Top level: runs of inline content and blocks become paragraphs with the look pasted into.
  const paras = [];
  let run = '';
  const flush = () => { if (run.trim()) paras.push({ kind: 'p', html: run.trim() }); run = ''; };
  const walk = (node) => {
    if (node.nodeType === 1 && (BLOCKS.has(node.tagName) || node.tagName === 'BODY')) {
      if (node.tagName !== 'BODY') flush();
      const hasBlock = [...node.children].some((c) => BLOCKS.has(c.tagName) || ['UL', 'OL', 'TABLE'].includes(c.tagName));
      if (hasBlock || node.tagName === 'BODY') { for (const c of node.childNodes) walk(c); flush(); return; }
      run += [...node.childNodes].map(inline).join('');
      flush();
      return;
    }
    if (node.nodeType === 1 && ['UL', 'OL', 'TABLE'].includes(node.tagName)) { flush(); paras.push({ kind: 'raw', html: inline(node) }); return; }
    run += inline(node);
  };
  walk(doc.body);
  flush();
  if (paras.length === 1 && paras[0].kind === 'p') return paras[0].html;
  return paras.map((p) => (p.kind === 'raw' ? p.html : `<${into.tag}${into.attrs}>${p.html}</${into.tag}>`)).join('');
}

/** Text as one run: Unicode put together (NFC), control characters out, line breaks as breaks in the line. */
export function unicodeHtml(text) {
  const clean = String(text ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  return escapeHtml(clean).replace(/\n/g, '<br>');
}

export function pasteTools(ctx) {
  const { C } = ctx;
  const view = () => ctx.view();
  const settings = () => ctx.settings?.() ?? ctx.state?.settings ?? {};
  const modeNow = () => (PASTE_MODES.includes(settings().pasteMode) ? settings().pasteMode : 'keep');
  const has = { enabled: () => Boolean(ctx.onDoc()) };
  const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : null);

  // ── where text was copied from (Paste link)

  let copied = null;
  document.addEventListener('copy', () => {
    const sel = getSelection();
    const doc = ctx.activeDoc?.();
    const v = view();
    if (!sel?.rangeCount || sel.isCollapsed || !doc || !v?.body?.contains(sel.anchorNode)) return;
    copied = { doc, text: sel.toString(), range: sel.getRangeAt(0).cloneRange() };
  }, true);

  /** What the clipboard holds: { html, text, rtf, picture }, or null (told why). */
  async function clipboard(clip) {
    if (clip) return { html: '', text: '', rtf: '', picture: '', ...clip };
    try {
      return await readClipboard();
    } catch {
      ctx.notify('warning', t('notice.pasteKeys'));
      return null;
    }
  }
  const empty = (c) => !c || (!c.html?.trim() && !c.text && !c.picture && !c.rtf);

  /** The look of the paragraph at the caret: its tag and attributes, for merged paragraphs. */
  function intoLook() {
    const range = fmt.selectionRange();
    const node = range?.startContainer;
    const block = (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('p, h1, h2, h3, h4, h5, h6');
    if (!block || !view()?.el.contains(block)) return { tag: 'p', attrs: '' };
    const attrs = ['class', 'style'].map((a) => (block.getAttribute(a) ? ` ${a}="${escapeHtml(block.getAttribute(a))}"` : '')).join('');
    return { tag: block.tagName.toLowerCase(), attrs };
  }

  /** What was copied as a picture: the clipboard's own, or its HTML or text drawn as on the page. */
  async function pictureOf(c) {
    if (c.picture) return c.picture;
    const v = view();
    const cs = getComputedStyle(v.body);
    const p = v.pageSize();
    const most = Math.max(80, (p.width - p.left - p.right) / 0.75);
    const box = document.createElement('div');
    box.setAttribute('style', `position:fixed;left:-20000px;top:0;width:max-content;max-width:${most}px;padding:4px;background:#ffffff;color:#000000;font-family:${cs.fontFamily};font-size:${cs.fontSize};line-height:${cs.lineHeight}`);
    const source = c.html?.trim() ? new DOMParser().parseFromString(c.html, 'text/html').body : null;
    if (source) { source.querySelectorAll('script, style, meta, link').forEach((e) => e.remove()); box.innerHTML = source.innerHTML; } else box.innerHTML = unicodeHtml(c.text);
    document.body.append(box);
    try {
      await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
      // Every element with its own look written on it: the picture has no style sheet.
      const LOOK = ['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'background-color', 'text-decoration', 'text-align', 'line-height', 'margin', 'padding', 'border', 'vertical-align', 'width', 'height', 'display', 'list-style-type', 'border-collapse'];
      for (const el of [box, ...box.querySelectorAll('*')]) { const s = getComputedStyle(el); el.setAttribute('style', LOOK.map((k) => `${k}:${s.getPropertyValue(k)}`).join(';')); }
      Object.assign(box.style, { position: 'fixed', left: '-20000px', top: '0' });
      const [w, h] = [Math.ceil(box.offsetWidth), Math.ceil(box.offsetHeight)];
      Object.assign(box.style, { position: 'static', left: '', top: '' });
      const markup = new XMLSerializer().serializeToString(box);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${markup}</foreignObject></svg>`;
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [w * 2, h * 2];
      const g = canvas.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } finally {
      box.remove();
    }
  }

  /** Rich text from the clipboard → HTML of the document it makes. */
  async function rtfHtml(rtf) {
    const doc = await native.core('import', { name: 'clipboard.rtf', data: native.toBase64(new TextEncoder().encode(rtf)) });
    return native.core('toHtml', { doc });
  }

  /** A link to where the text was copied from: this document's place (a bookmark), another one's file, or a web address. */
  function linkHtml(c) {
    const text = (c.text || htmlText(c.html)).trim();
    if (!text) return null;
    const label = escapeHtml(text.length > 200 ? `${text.slice(0, 200)}…` : text);
    const here = ctx.activeDoc?.();
    if (copied && copied.text.trim() === text && copied.range.startContainer.isConnected) {
      const node = copied.range.startContainer;
      const block = (node.nodeType === 1 ? node : node.parentElement)?.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre');
      if (copied.doc === here && block) {
        if (!block.id) block.id = `_Link${Date.now().toString(36)}`;
        return `<a href="#${escapeHtml(block.id)}">${label}</a>`;
      }
      if (copied.doc !== here && copied.doc?.path) {
        const file = `file:///${String(copied.doc.path).replace(/\\/g, '/').replace(/^\/+/, '')}`;
        return `<a href="${escapeHtml(encodeURI(file))}${block?.id ? `#${escapeHtml(block.id)}` : ''}">${label}</a>`;
      }
    }
    if (/^(https?|ftp|mailto|file):\S+$/i.test(text)) return `<a href="${escapeHtml(text)}">${label}</a>`;
    const source = /SourceURL:(\S+)/i.exec(c.html ?? '')?.[1];
    if (source) return `<a href="${escapeHtml(source)}">${label}</a>`;
    return null;
  }

  // ── pasting

  let last = null; // { clip, mode } of the last paste, for the button
  let button = null;

  /**
   * Pastes `clip` (or what the clipboard holds) one way: keep, merge, text, picture, or a form of Paste
   * Special: html, rtf, unicode, link. → true when something went in.
   */
  async function pasteWith(mode, clip = null) {
    if (!ctx.onDoc()) return false;
    const c = await clipboard(clip);
    if (!c) return false;
    if (empty(c)) { ctx.notify('info', t('notice.clipboardEmpty')); return false; }
    hideButton();
    ctx.flushTyping();
    // (Undo comes back to the caret as it is now: the button pastes again from there.)
    ctx.commit('paste');
    let done = false;
    const text = c.text || htmlText(c.html);
    const html = c.html?.replace(/<!--[\s\S]*?-->/g, '').trim() ? c.html : '';
    switch (mode) {
      case 'keep':
      case 'html':
        if (html) { await ctx.pasteHtml(html); done = true; } else if (c.picture && !text) done = Boolean(await ctx.insertPictureUrl(c.picture)); else done = ctx.edit('paste', () => fmt.insertText(text));
        break;
      case 'merge':
        if (html) { await ctx.pasteHtml(mergedHtml(html, intoLook())); done = true; } else done = ctx.edit('paste', () => fmt.insertText(text));
        break;
      case 'text':
        done = Boolean(text) && ctx.edit('paste', () => fmt.insertText(text));
        break;
      case 'unicode':
        done = Boolean(text) && ctx.edit('paste', () => fmt.insertInlineHtml(unicodeHtml(text)));
        break;
      case 'rtf':
        if (!c.rtf) { ctx.notify('info', t('paste.noRtf')); return false; }
        await ctx.pasteHtml(await rtfHtml(c.rtf));
        done = true;
        break;
      case 'picture':
        done = Boolean(await ctx.insertPictureUrl(await pictureOf(c), text.slice(0, 120)));
        break;
      case 'link': {
        const link = linkHtml(c);
        if (!link) { ctx.notify('info', t('paste.noLink')); return false; }
        done = ctx.edit('pasteLink', () => fmt.insertHtml(link));
        break;
      }
      default:
        return false;
    }
    if (done && mode !== 'link') {
      last = { clip: c, mode };
      if (settings().pasteOptions !== false && (html || c.picture || c.rtf)) showButton();
    }
    return done;
  }

  // ── the button after a paste

  function hideButton() {
    button?.remove();
    button = null;
  }
  function showButton() {
    const v = view();
    const range = fmt.selectionRange();
    if (!v || !range) return;
    const rects = range.getClientRects();
    const r = rects[rects.length - 1] ?? range.getBoundingClientRect();
    const stack = v.stack.getBoundingClientRect();
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'paste-options';
    button.title = t('paste.options');
    button.setAttribute('aria-label', t('paste.options'));
    button.innerHTML = `${icon('wpPasteOptions')}${icon('chevronDown', 'icon tiny')}`;
    Object.assign(button.style, { left: `${(r.right - stack.left) / v.zoom + 4}px`, top: `${(r.bottom - stack.top) / v.zoom + 2}px` });
    v.stack.appendChild(button);
    const mine = button;
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('click', (event) => { event.stopPropagation(); optionsMenu(mine); });
    // Gone as soon as something else is done.
    const away = (event) => {
      if (event.type === 'keydown' && ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      if (event.target?.closest?.('.paste-options, .popup-menu')) return;
      if (button === mine) hideButton();
      removeEventListener('keydown', away, true);
      removeEventListener('pointerdown', away, true);
    };
    setTimeout(() => { addEventListener('keydown', away, true); addEventListener('pointerdown', away, true); }, 0);
  }
  /** The button's menu: paste the same again another way. */
  function optionsMenu(anchor) {
    if (!last) return;
    const ways = ['keep', 'merge', 'text', 'picture'];
    showMenu([
      ...ways.map((mode) => ({ label: t(`paste.mode.${mode}`), icon: MODE_ICONS[mode], checked: last.mode === mode ? true : undefined, run: () => again(mode) })),
      'sep',
      { label: t('cmd.pasteDefault'), icon: 'wpPasteDefault', run: () => pasteDefault() },
    ], anchor);
  }
  /** Takes the last paste back and pastes it as `mode` (one undo step each). */
  async function again(mode) {
    if (!last || last.mode === mode) return false;
    const { clip } = last;
    hideButton();
    await ctx.run('undo');
    return pasteWith(mode, clip);
  }

  // ── Paste Special and the default

  /** Paste Special: values { as } (a form of SPECIAL_FORMS). */
  async function pasteSpecial(values = null) {
    if (!ctx.onDoc()) return false;
    let as = values?.as;
    const clip = values?.clip ?? null;
    if (!as) {
      const c = await clipboard(clip);
      if (!c) return false;
      if (empty(c)) { ctx.notify('info', t('notice.clipboardEmpty')); return false; }
      const text = c.text || htmlText(c.html);
      const can = { html: Boolean(c.html?.trim()), rtf: Boolean(c.rtf), text: Boolean(text), unicode: Boolean(text), picture: true, link: Boolean(linkHtml({ ...c })) };
      let picked = SPECIAL_FORMS.find((f) => can[f]) ?? 'picture';
      const tile = (f) => `<button type="button" class="paste-form ${f === picked ? 'on' : ''}" data-paste-form="${f}" role="radio" aria-checked="${f === picked}" ${can[f] ? '' : 'disabled'}>${icon(FORM_ICONS[f])}<span><b>${escapeHtml(t(`paste.form.${f}`))}</b><small>${escapeHtml(t(`paste.form.${f}Tip`))}</small></span></button>`;
      as = await ctx.keeping(() => bodyDialog({
        title: t('cmd.pasteSpecial'), glyph: 'wpPasteSpecial', width: 520,
        body: `<p class="insp-note">${escapeHtml(t('paste.specialNote'))}</p><div class="paste-forms" role="radiogroup" aria-label="${escapeHtml(t('cmd.pasteSpecial'))}">${SPECIAL_FORMS.map(tile).join('')}</div>`,
        onMount: (box) => {
          box.addEventListener('click', (event) => {
            const b = event.target.closest('[data-paste-form]');
            if (!b || b.disabled) return;
            picked = b.dataset.pasteForm;
            for (const o of box.querySelectorAll('[data-paste-form]')) { o.classList.toggle('on', o === b); o.setAttribute('aria-checked', String(o === b)); }
          });
        },
        read: () => picked,
      }));
      if (!as) return false;
      return pasteWith(as, c);
    }
    return pasteWith(as, clip);
  }

  /** Which way Ctrl+V pastes, and whether the button shows. values { mode, button } */
  async function pasteDefault(values = null) {
    const v = values ?? await formDialog({
      title: t('cmd.pasteDefault'), icon: 'wpPasteDefault', note: t('paste.defaultNote'), fields: [
        { id: 'mode', label: t('settings.pasteMode'), icon: 'paste', type: 'select', value: modeNow(), options: PASTE_MODES.map((m) => [m, t(`paste.mode.${m}`)]) },
        { id: 'button', label: t('settings.pasteOptions'), icon: 'wpPasteOptions', type: 'checkbox', value: settings().pasteOptions !== false },
      ],
    });
    if (!v) return false;
    ctx.updateSettings({ pasteMode: PASTE_MODES.includes(v.mode) ? v.mode : modeNow(), pasteOptions: v.button !== false }, { quiet: true });
    return true;
  }

  const commands = {
    pasteKeep: C('cmd.pasteKeep', 'wpPasteKeep', (arg) => pasteWith('keep', given(arg)), has),
    pasteMerge: C('cmd.pasteMerge', 'wpPasteMerge', (arg) => pasteWith('merge', given(arg)), has),
    pastePicture: C('cmd.pastePicture', 'wpPastePicture', (arg) => pasteWith('picture', given(arg)), has),
    pasteLink: C('cmd.pasteLink', 'wpPasteLink', (arg) => pasteWith('link', given(arg)), has),
    pasteSpecial: C('cmd.pasteSpecial', 'wpPasteSpecial', (arg) => pasteSpecial(given(arg)), { ...has, key: 'Ctrl+Alt+V' }),
    pasteDefault: C('cmd.pasteDefault', 'wpPasteDefault', (arg) => pasteDefault(given(arg))),
  };
  const menus = { paste: ['pasteKeep', 'pasteMerge', 'pastePicture', 'pasteLink', 'sep', 'pasteSpecial', 'pasteDefault'] };

  return { commands, menus, api: { pasteWith, pasteMode: modeNow, pasteSpecial, pasteDefault, pasteAgain: again, mergedHtml } };
}
