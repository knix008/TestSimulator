// A Markdown document in the window: the shared editor (markdown/mdeditor.js) with what the program asks
// of every view, its tools for the bars, the left panel and the menus.
import { MarkdownEditor, MODES, SIDES, SIDE_ICONS, markdownSettings, setMarkdownSetting } from './markdown/mdeditor.js';
import { DEEDS } from './markdown/table.js';
import * as pics from './markdown/pictures.js';
import { call, bytesOf } from './engine.js';
import { T, t, getLanguage } from './i18n.js';
import { readClipboard } from './editor/clipboard.js';
import * as native from './platform/native.js';

const enc = new TextEncoder();
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const LINES = ['para', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'task', 'quote'];

/** The tools by group: [group, [[id, name, icon]…]]. */
export const mdTools = () => [
  ['letters', T('글자', 'Letters'), 'bold', [['bold', T('굵게', 'Bold'), 'bold'], ['italic', T('기울임', 'Italic'), 'italic'], ['strike', T('취소선', 'Strikethrough'), 'strike'], ['code', T('코드', 'Code'), 'mdCode'], ['sup', T('위 첨자', 'Superscript'), 'superscript'], ['sub', T('아래 첨자', 'Subscript'), 'subscript']]],
  ['lines', T('문단', 'Paragraph'), 'mdH1', [['h1', T('제목 1', 'Heading 1'), 'mdH1'], ['h2', T('제목 2', 'Heading 2'), 'mdH2'], ['h3', T('제목 3', 'Heading 3'), 'mdH3'], ['para', T('본문', 'Plain'), 'paragraphMark'], ['ul', T('글머리표', 'Bullets'), 'listBullet'], ['ol', T('번호', 'Numbers'), 'listNumber'], ['task', T('할 일', 'Tasks'), 'listCheck'], ['quote', T('인용', 'Quotation'), 'mdQuote'], ['fence', T('코드 블록', 'Code block'), 'mdFence'], ['hint', T('알림 상자', 'Note box'), 'mdHint'], ['outdent', T('내어쓰기', 'Outdent'), 'indentLess'], ['indent', T('들여쓰기', 'Indent'), 'indentMore']]],
  ['insert', T('넣기', 'Insert'), 'iconInsert', [['picture', T('그림', 'Picture'), 'picture'], ['link', T('링크', 'Link'), 'link'], ['table', T('표', 'Table'), 'table'], ['equation', T('수식', 'Equation'), 'equation'], ['footnote', T('각주', 'Footnote'), 'footnote'], ['contents', T('차례', 'Contents'), 'toc'], ['rule', T('가로선', 'Line'), 'hrule'], ['date', T('날짜', 'Date'), 'calendar'], ['comment', T('주석', 'Remark'), 'comment'], ['details', T('접는 단락', 'Folding part'), 'mdFold']]],
  ['table', T('표 다루기', 'Tables'), 'table', Object.keys(DEEDS).map((id) => [`cell:${id}`, t(`markdown.cmd.${id}`), DEEDS[id].icon])],
];
export const mdViews = () => MODES.map((m) => [`mode:${m}`, { edit: T('글만', 'Text only'), both: T('글과 미리보기', 'Text and preview'), show: T('미리보기만', 'Preview only') }[m], { edit: 'mdWrite', both: 'mdBoth', show: 'mdShow' }[m]]);
export const pictureTools = () => [...SIDES.map((v) => [`pic:side:${v}`, t(`markdown.side.${v || 'inline'}`), SIDE_ICONS[v]]), ['pic:whole', T('원래 크기', 'Real size'), 'resetSize'], ['pic:up', T('위로', 'Up'), 'moveUp'], ['pic:down', T('아래로', 'Down'), 'moveDown'], ['pic:drop', T('그림 지우기', 'Delete the picture'), 'trash']];

export class MarkdownView {
  constructor(host, data, hooks, app) {
    this.app = app; this.hooks = hooks;
    this.ed = new MarkdownEditor(host, {
      core: async (_, v) => call('md_view', v),
      changed: () => hooks.changed('edit'),
      refresh: () => { if (this.ed) hooks.changed('select'); },
      counted: () => { if (this.ed) hooks.changed('counted'); },
      follow: (_, url) => hooks.openLink(url),
      menuAt: (_, event) => { event.preventDefault(); hooks.menu(event); },
      notify: (kind, text) => app.notice(text, kind),
      showError: (error) => hooks.failed(error),
      fromHtml: async (html) => new TextDecoder().decode(bytesOf('convert', { name: 'x.html', format: 'md' }, enc.encode(html))),
      writeText: (text, html = '') => native.clipboardWrite(text, html),
      writePicture: (url) => native.clipboardWriteImage(url),
    }, data);
    this.ed.el.addEventListener('keydown', (event) => { if (!event.defaultPrevented && !event.isComposing && hooks.keydown(event)) event.preventDefault(); });
  }
  get zoom() { return this.ed.zoom; }
  zoomTo(z) { if (typeof z === 'number') this.ed.setZoom(z); }
  zoomStep(dir) { this.ed.setZoom(dir > 0 ? ZOOMS.find((z) => z > this.zoom + 0.005) ?? 3 : ZOOMS.findLast((z) => z < this.zoom - 0.005) ?? 0.5); }
  shown() { this.ed.layout(); }
  focus() { this.ed.focus(); }
  destroy() { this.ed.destroy(); }
  changedSince() { return this.ed.dirty; }
  saved() { this.ed.dirty = false; }
  /** The whole text, its pictures within it. */
  text() { return this.ed.whole(); }
  /** The file as it is written at `target`; with pictures as links they are written beside it. */
  async file(target) {
    const e = this.ed;
    const ended = (text) => enc.encode((e.bom ? '\ufeff' : '') + (e.crlf ? text.replace(/\n/g, '\r\n') : text));
    const own = await e.named();
    if (!own.size || e.put !== 'link' || !native.desktop || !target.path) return ended(await e.whole());
    const dir = native.dirOf(target.path); const moved = new Map();
    for (const [name, p] of own) {
      if (!p || /^([\\/]|[a-z]:)/i.test(name) || name.split(/[\\/]/).includes('..')) continue;
      let to = name;
      for (let i = 2; ; i += 1) {
        const there = await native.openBytes({ path: `${dir}/${to}` }, 'picture').then((r) => r.bytes, () => null);
        if (!there) { await native.writeBytes({ path: `${dir}/${to}`, name: native.baseName(to) }, p.bytes, native.extOf(to), 'picture'); break; }
        if (there.length === p.bytes.length && there.every((x, n) => x === p.bytes[n])) break;
        to = name.replace(/(\.\w+)$/, `-${i}$1`);
      }
      if (to !== name) moved.set(name, to);
    }
    if (moved.size) { const want = pics.redirect(e.text, await e.spots(), (src) => moved.get(pics.plain(src)) ?? null); for (const [a, b] of moved) e.pictures.rename(a, b); e.free(); e.swap(want); }
    e.savedAt(target.path);
    return ended(e.text);
  }
  hasSelection() { return Boolean(this.ed.selected || this.ed.picked || !getSelection().isCollapsed); }
  selected() { return this.ed.selected; }
  selectAll() { this.ed.selectAll(); }
  can(dir) { return dir < 0 ? this.ed.canUndo() : this.ed.canRedo(); }
  undo(dir) { if (dir < 0) this.ed.undo(); else this.ed.redo(); }
  async clipboard(kind) {
    if (kind === 'copy' || kind === 'cut') { await this.ed.copy(kind === 'cut'); return; }
    const c = await readClipboard();
    await this.ed.paste({ text: c.text, html: c.html, image: c.picture }, kind === 'plain');
  }
  where() { const e = this.ed; const before = e.text.slice(0, e.sel[0]); return T(`${(before.match(/\n/g)?.length ?? 0) + 1}줄 ${before.length - before.lastIndexOf('\n')}칸`, `Line ${(before.match(/\n/g)?.length ?? 0) + 1}, column ${before.length - before.lastIndexOf('\n')}`); }
  /** The bar under the tool bar. */
  tools(make) { const g = mdTools(); return make([g[0][3], g[1][3].slice(0, 9), g[1][3].slice(9), g[2][3], mdViews()]); }
  isOn(id) {
    const e = this.ed; const signs = { bold: ['**'], italic: ['*'], strike: ['~~'], code: ['`'], sup: ['<sup>', '</sup>'], sub: ['<sub>', '</sub>'] }[id];
    if (signs) return e.within(...signs);
    if (LINES.includes(id)) return e.lineKind() === id;
    if (id === 'fence') return e.lineKind() === 'fence';
    if (id.startsWith('mode:')) return markdownSettings().mode === id.slice(5);
    if (id.startsWith('cell:side')) { const g = e.inTable(); return g?.sides[g.col] === id.slice(9).toLowerCase(); }
    if (id.startsWith('pic:side:')) return e.picked?.p.side === id.slice(9);
    return false;
  }
  allowed(id) { if (id.startsWith('cell:')) { const g = this.ed.inTable(); const d = DEEDS[id.slice(5)]; return Boolean(g) && d.can?.(g) !== false; } if (id.startsWith('pic:')) return Boolean(this.ed.picked); return true; }
  barState(root) { for (const b of root.querySelectorAll('[data-md]')) { if (b.closest('.md-frame')) continue; const id = b.dataset.md; b.disabled = !this.allowed(id); const on = !b.disabled && this.isOn(id); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); } }
  setPut(put) { setMarkdownSetting('pictures', put); this.ed.put = put; this.ed.asked = true; this.ed.dirty = true; this.hooks.changed('edit'); }
  async deed(id) {
    const e = this.ed;
    const [k, rest] = id.includes(':') ? [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)] : [id, ''];
    const signs = { bold: ['**'], italic: ['*'], strike: ['~~'], code: ['`'], sup: ['<sup>', '</sup>'], sub: ['<sub>', '</sub>'] }[k];
    if (signs) e.around(...signs);
    else if (LINES.includes(k) || k === 'indent' || k === 'outdent') e.lineAs(k);
    else if (['fence', 'hint', 'details', 'comment'].includes(k)) e.wrap(k);
    else if (k === 'mode') e.setMode(rest);
    else if (k === 'cell') e.cell(rest);
    else if (k === 'pic') await e.pictureDeed(rest);
    else if (k === 'rule') e.block('---');
    else if (k === 'footnote') e.footnote();
    else if (k === 'date') e.say(new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'long' }).format(new Date()));
    else if (k === 'contents') { if (!await e.contents()) this.app.notice(T('제목이 없습니다', 'There are no headings'), 'warning'); }
    else if (k === 'picture') { const list = await native.chooseFiles([{ name: T('그림', 'Pictures'), extensions: native.PICTURE_TYPES }]); for (const f of list) await this.dropPicture(f); }
    else if (k === 'link') {
      const r = await this.app.dialogs.ask(T('링크', 'Link'), 'link', [{ id: 'words', label: T('보이는 글', 'Words'), icon: 'textTool', type: 'text', value: e.selected.replace(/\s*\n\s*/g, ' ') }, { id: 'to', label: T('주소', 'Address'), icon: 'link', type: 'text', value: '' }], { width: 440 });
      if (r?.v.to?.trim()) e.link(r.v.words, r.v.to.trim());
    } else if (k === 'table') {
      const r = await this.app.dialogs.ask(T('표 만들기', 'New table'), 'table', [{ id: 'rows', label: T('줄 수', 'Rows'), icon: 'rowBelow', type: 'number', value: 3, min: 1, max: 200 }, { id: 'cols', label: T('칸 수', 'Columns'), icon: 'colRight', type: 'number', value: 3, min: 1, max: 40 }], { width: 380 });
      if (r) e.newTable(Number(r.v.cols), Math.max(1, Number(r.v.rows) - 1));
    } else if (k === 'equation') {
      const { openWindow } = await import('./windows.js');
      const r = await openWindow('equation', { script: '', size: 12, color: '#000000' });
      if (r?.script) { const tex = call('latex', { script: r.script }); const line = e.box.value.slice(e.box.value.lastIndexOf('\n', e.sel[0] - 1) + 1).split('\n')[0].trim(); if (line) e.say(`$${tex}$`); else e.block(`$$\n${tex}\n$$`); }
    }
    if (k !== 'mode') e.focus();
    this.hooks.changed('select');
  }
  async dropPicture(f) { const { name, bytes } = await native.openBytes(f, 'picture'); await this.ed.bring([{ name, bytes, type: native.pictureMime(name) }]); }
}
