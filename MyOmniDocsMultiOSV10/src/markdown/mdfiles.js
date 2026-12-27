// Markdown documents as files: opening, saving (the pictures as files beside the text, or in Base64 within it),
// the other formats, and the pages for printing.
import * as pics from './pictures.js';
import * as native from '../platform/native.js';
import { PAPERS } from '../domain/settings.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { outlineOf } from '../diagram/embed.js';
import { t, getLanguage } from '../i18n.js';

export const MARKDOWN_FORMATS = [
  { id: 'md', name: 'Markdown (.md)', key: 'format.md', extensions: ['md', 'markdown', 'mdown'] },
  ...['html', 'odocx', 'docx', 'odt', 'hwpx', 'rtf', 'epub', 'txt'].map((id) => ({ id, name: `.${id}`, key: `format.${id}`, extensions: [id] })),
];
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const text64 = (text) => native.toBase64(new TextEncoder().encode(text));
const stemOf = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');

/** A text file whatever its letters are kept as: UTF-8, UTF-16, or the older Korean code. */
export function textOf(data) {
  const bytes = native.fromBase64(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}
export const openMarkdown = (name, data, path = null) => ({ text: textOf(data), path });

/** The text as the file has it: its line ends and its first mark as they were. */
const ended = (e, text) => (e.bom ? '\ufeff' : '') + (e.crlf ? text.replace(/\n/g, '\r\n') : text);

let css = '';
const pageCss = async () => { css ||= await (await fetch(new URL('./page.css', import.meta.url))).text(); return css; };
const titleOf = (heads, e) => heads.find(([n]) => n === 1)?.[1] ?? heads[0]?.[1] ?? stemOf(e.path) ?? '';

/** The text of an editor in one of the formats, as base64. A copy kept aside remembers the names of the pictures. */
export async function writeMarkdown(e, format) {
  if (format === 'md') return text64(ended(e, await e.whole(Boolean(e.quiet) && e.put === 'link')));
  if (format === 'html') {
    const { html, heads } = await e.standing();
    return text64(`<!DOCTYPE html>\n<html lang="${lang()}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(titleOf(heads, e))}</title>\n<style>\nbody { margin: 0; font-family: "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }\n.md { max-width: 860px; margin: 0 auto; padding: 32px 24px 64px; }\n${await pageCss()}</style>\n</head>\n<body>\n<article class="md">\n${html}\n</article>\n</body>\n</html>\n`);
  }
  return native.core('export', { doc: await native.core('import', { name: 'text.md', data: text64(await e.whole()) }), format });
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Before a Markdown file is written: how its pictures are kept (asked once), and with links the pictures
 *  written beside it. → { data, zip? } instead of the editor's bytes, null for those, false when cancelled. */
export async function saving(e, target, { format, as = false, copy = false, named = false }) {
  if (format !== 'md' || copy) return null;
  const own = await e.named();
  if (own.size && !named && !e.quiet && (!e.asked || as)) {
    const v = await formDialog({
      title: t('markdown.put.title'), icon: 'mdPutFiles', width: 520, ok: t('cmd.save'), note: t('markdown.put.note'),
      fields: [{ id: 'put', label: t('markdown.put.label'), icon: 'picture', type: 'select', value: e.put, options: [['link', t('markdown.put.link')], ['text', t('markdown.put.text')]] }],
    });
    if (!v) return false;
    e.put = v.put; e.asked = true;
  }
  if (e.put !== 'link' || !own.size) return null;
  const files = [...own].filter(([name, p]) => p && !/^([\\/]|[a-z]:)/i.test(name) && !name.split(/[\\/]/).includes('..'));
  if (!native.desktop) {
    // A browser saves one file: the text and its pictures in one packet.
    const text = new TextEncoder().encode(ended(e, e.text));
    return { data: native.toBase64(pics.zip([[`${stemOf(target.name)}.md`, text], ...files.map(([name, p]) => [name.replace(/\\/g, '/'), p.bytes])])), zip: `${stemOf(target.name)}.zip` };
  }
  const dir = native.dirOf(target.path);
  const moved = new Map();
  for (const [name, p] of files) {
    let to = name;
    for (let i = 2; ; i += 1) {
      const there = await native.readBase64({ path: `${dir}/${to}` }, 'picture').catch(() => null);
      if (there === null) { await native.writeBase64({ path: `${dir}/${to}` }, native.toBase64(p.bytes), native.extOf(to), 'picture'); break; }
      if (same(native.fromBase64(there), p.bytes)) break;
      // Another picture has this name there: it stays, ours gets a number.
      to = name.replace(/(\.\w+)?$/, (end) => `-${i}${end}`).replace(/(-\d+(?:\.\w+)?)-\d+$/, '$1');
    }
    if (to !== name) moved.set(name, to);
  }
  if (moved.size) {
    const want = pics.redirect(e.text, await e.spots(), (src) => moved.get(pics.plain(src)) ?? null);
    for (const [a, b] of moved) e.pictures.rename(a, b);
    e.free();
    e.swap(want);
  }
  return { data: text64(ended(e, e.text)) };
}

/** The headings and lists as the outline a presentation is made from. */
export async function slidesOf(e, name) { return native.core('slide.fromOutline', { text: outlineOf((await e.standing()).html) || stemOf(name), lang: lang() }); }

// ───────────────────────── the pages

const isHead = (el) => /^H[1-6]$/.test(el.tagName);
/** The document divided into pages of w × h mm: headings stay with what follows, lists, tables and long
 *  listings go on over the page (a table with its head again). */
async function paginate(html, w, h) {
  const box = document.createElement('div');
  box.innerHTML = html;
  await Promise.all([...box.querySelectorAll('img')].map((i) => new Promise((done) => { if (i.complete) done(); else { i.onload = done; i.onerror = done; } })));
  const bench = document.createElement('div');
  bench.className = 'md-bench';
  document.body.append(bench);
  const pages = [];
  let page = null;
  const next = () => {
    page = document.createElement('div');
    page.className = 'md md-paper';
    page.style.cssText = `width:${w}mm;height:${h}mm`;
    pages.push(page);
    bench.replaceChildren(page);
  };
  const full = () => page.scrollHeight > page.clientHeight + 1 || page.scrollWidth > page.clientWidth + 1;
  const shrink = (block) => { for (let k = 0.94; full() && k > 0.2; k *= 0.94) block.style.zoom = k; };
  /** One paragraph, one entry of a list or one row of a table. `shell` makes the list or table around it. */
  const put = (el, shell, nth = 0) => {
    const add = () => {
      if (!shell) { page.append(el); return el; }
      if (page.lastElementChild?.of !== shell) { const s = shell.make(nth); s.of = shell; page.append(s); }
      (page.lastElementChild.tBodies?.[0] ?? page.lastElementChild).append(el);
      return page.lastElementChild;
    };
    const had = page.children.length;
    let block = add();
    if (page.scrollHeight <= page.clientHeight + 1) { if (full()) shrink(block); return; }
    if (had && ![...page.children].slice(0, had).every(isHead)) {
      el.remove();
      if (page.children.length > had) block.remove();
      const along = [];
      while (page.lastElementChild && isHead(page.lastElementChild)) { along.unshift(page.lastElementChild); page.lastElementChild.remove(); }
      next();
      page.append(...along);
      block = add();
    }
    // Alone on its page and still too much: it is made smaller.
    if (full()) shrink(block);
  };
  const divide = (el) => {
    if (/^[UO]L$/.test(el.tagName)) {
      const from = Number(el.getAttribute('start') ?? 1);
      const shell = { make: (n) => { const l = document.createElement(el.tagName); if (l.tagName === 'OL') l.start = from + n; return l; } };
      [...el.children].forEach((x, i) => put(x, shell, i));
    } else if (el.tagName === 'PRE' && el.firstElementChild && el.textContent.split('\n').length > 12) {
      const shell = { make: () => { const l = document.createElement('div'); l.className = 'listing'; return l; } };
      for (const l of el.firstElementChild.innerHTML.replace(/\n$/, '').split('\n')) { const p = document.createElement('div'); p.innerHTML = l || '&nbsp;'; put(p, shell); }
    } else if (el.tagName === 'TABLE' && el.tHead && el.tBodies[0]?.rows.length) {
      const shell = { make: () => { const x = document.createElement('table'); x.append(el.tHead.cloneNode(true), document.createElement('tbody')); return x; } };
      for (const r of [...el.tBodies[0].rows]) put(r, shell);
    } else put(el);
  };
  try { next(); [...box.children].forEach(divide); } finally { bench.remove(); }
  return pages.filter((p, i) => !i || p.children.length);
}

/** The pages for the print window: { html, width, height } in points. */
export async function printPlan(e, paper) {
  const [w, h] = PAPERS[paper] ?? PAPERS.a4;
  const [side, top] = w < 160 ? [13, 14] : [20, 18];
  const { html, heads } = await e.standing();
  const pages = await paginate(html, w - side * 2, h - top * 2);
  const pt = (mm) => (mm / 25.4) * 72;
  return {
    width: pt(w), height: pt(h), pages: pages.length,
    html: `<!DOCTYPE html><html lang="${lang()}"><head><meta charset="utf-8"><title>${escapeHtml(titleOf(heads, e))}</title><style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;padding:0;background:#fff}.sheet{position:relative;box-sizing:border-box;width:${w}mm;height:${h - 0.1}mm;padding:${top}mm ${side}mm;overflow:hidden;break-after:page;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet:last-child{break-after:auto}.sheet>small{position:absolute;left:0;right:0;bottom:${top / 2 - 2}mm;text-align:center;color:#6b7480;font:8pt "Segoe UI","Malgun Gothic",sans-serif}\n${await pageCss()}</style></head><body>${pages.map((p, i) => `<div class="sheet">${p.outerHTML}${pages.length > 1 ? `<small>${i + 1} / ${pages.length}</small>` : ''}</div>`).join('')}</body></html>`,
  };
}
