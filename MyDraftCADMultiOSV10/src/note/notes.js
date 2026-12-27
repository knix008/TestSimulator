// Markdown documents: the text on the left, how it will look on the right. Every document keeps its own
// text field, so that undoing goes on where it was; everything the program changes goes through it.
import { ask } from '../engine.js';
import { L, lang } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button, showMenu, closeMenu, keepIt, form, say, base64 } from '../ui.js';
import * as desk from '../desktop.js';
import * as keepsake from '../keepsake.js';
import * as panels from '../panels.js';
import { tile, toggle } from '../toolbox.js';
import * as table from './table.js';
import * as pics from './pictures.js';
import { paint } from './paint.js';
import { SAMPLES } from './samples.js';

export const isNote = (name) => /\.(md|markdown|mdown)$/i.test(name ?? '');
export const KEYS = [
  ['Ctrl+N', '새 Markdown 문서', 'New Markdown document'], ['Ctrl+O', '열기', 'Open'], ['Ctrl+S', '저장', 'Save'], ['Ctrl+Shift+S', '다른 이름으로 저장', 'Save as'], ['Ctrl+W', '탭 닫기', 'Close the tab'], ['Ctrl+Tab', '다음 탭', 'Next tab'], ['Ctrl+P', '인쇄', 'Print'],
  ['Ctrl+Z', '실행 취소', 'Undo'], ['Ctrl+Y', '다시 실행', 'Redo'], ['Ctrl+F', '찾기', 'Find'], ['Ctrl+H', '바꾸기', 'Replace'], ['F3', '다음 찾기', 'Find the next'],
  ['Ctrl+B', '굵게', 'Bold'], ['Ctrl+I', '기울임', 'Italic'], ['Ctrl+E', '코드', 'Code'], ['Ctrl+K', '링크', 'Link'], ['Ctrl+1  2  3', '제목 1 · 2 · 3', 'Heading 1 · 2 · 3'], ['Ctrl+0', '본문', 'Plain paragraph'],
  ['Tab', '표의 다음 칸 · 들여쓰기', 'Next cell · indent'], ['Shift+Tab', '표의 앞 칸 · 내어쓰기', 'Previous cell · outdent'], ['Enter', '목록 이어 쓰기', 'Go on with the list'], ['F4', '편집 · 나란히 · 미리 보기', 'Edit · both · preview'], ['Del', '고른 그림 지우기', 'Delete the picture selected'], ['F1', '사용 설명서', 'User’s guide'],
];
/** The tools of the left panel: set, picture, words; then id, picture, words, key. */
const SETS = [
  ['mark', 'letters', '글자', 'Letters', [['bold', 'nbold', '굵게', 'Bold', 'Ctrl+B'], ['italic', 'nitalic', '기울임', 'Italic', 'Ctrl+I'], ['strike', 'nstrike', '취소선', 'Struck out'], ['code', 'ncode', '코드', 'Code', 'Ctrl+E'], ['sup', 'nsup', '위 첨자', 'Superscript'], ['sub', 'nsub', '아래 첨자', 'Subscript']]],
  ['line', 'nlist', '문단', 'Paragraphs', [['h1', 'nh1', '제목 1', 'Heading 1', 'Ctrl+1'], ['h2', 'nh2', '제목 2', 'Heading 2', 'Ctrl+2'], ['h3', 'nh3', '제목 3', 'Heading 3', 'Ctrl+3'], ['para', 'npara', '본문', 'Plain paragraph', 'Ctrl+0'], ['ul', 'nlist', '글머리 목록', 'Bullets'], ['ol', 'nnumbers', '번호 목록', 'Numbers'], ['task', 'ntask', '할 일 목록', 'Tasks'], ['quote', 'nquote', '인용', 'Quotation'], ['fence', 'nfence', '코드 블록', 'Block of code'], ['hint', 'info', '알림 상자', 'Box with a hint']]],
  ['put', 'plus', '넣기', 'Insert', [['picture', 'image', '그림 파일 열어 넣기', 'Pictures from files'], ['link', 'nlink', '링크', 'Link', 'Ctrl+K'], ['table', 'table', '표', 'Table'], ['foot', 'nfoot', '각주', 'Footnote'], ['rule', 'nrule', '가로줄', 'Line across'], ['date', 'calendar', '오늘 날짜', 'Today’s date']]],
];
const MODES = [['edit', 'nedit', '편집만', 'Text only'], ['both', 'nboth', '나란히', 'Side by side'], ['show', 'eye', '미리 보기만', 'Preview only']];
const SIDES = [['', 'ninline', '글과 함께', 'With the text'], ['left', 'nfloatleft', '왼쪽 (글이 돌아감)', 'Left, text beside it'], ['center', 'naligncenter', '가운데', 'In the middle'], ['right', 'nfloatright', '오른쪽 (글이 돌아감)', 'Right, text beside it']];
const strip = (html) => html.replace(/ data-(?:at|task|row)="[^"]*"/g, '');
const parse = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content; };

export class Notes {
  constructor(app) { this.app = app; this.docs = []; this.now = null; this.serial = 0; this.found = []; }
  get s() { return this.app.s; }

  // ───────────── the documents

  title(d = this.now) { return d?.name || L('이름 없는 문서', 'Untitled document'); }
  changed(d = this.now) { return Boolean(d) && (d.box.value !== d.saved || d.touched); }
  /** `text`: as it is in the file. `more`: path, sample, put (how pictures are saved). */
  make(name, text = '', more = {}) {
    const d = { id: ++this.serial, name, path: null, pictures: new pics.Pictures(), put: this.s.notePictures, sample: false, touched: false, heads: [], count: null, ...more };
    d.bom = text.startsWith('\ufeff');
    d.crlf = /\r\n/.test(text);
    const got = d.pictures.take(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'));
    if (got.count) d.put = 'text';
    const el = document.createElement('section');
    el.className = 'note-page';
    el.innerHTML = `<div class="note-edit"><div class="note-sheet"><div class="note-back" aria-hidden="true"></div><textarea spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${L('Markdown 글', 'Markdown text')}"></textarea></div></div><div class="note-split" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${L('편집과 미리 보기 사이', 'Between the text and the preview')}"></div><div class="note-show" tabindex="-1"><article class="md" aria-label="${L('미리 보기', 'Preview')}"></article></div>`;
    Object.assign(d, { el, box: $('textarea', el), back: $('.note-back', el), edit: $('.note-edit', el), sheet: $('.note-sheet', el), show: $('.note-show', el), page: $('.md', el), states: [], lines: [] });
    d.box.value = got.text;
    d.saved = d.box.value;
    this.wire(d);
    this.docs.push(d);
    return d;
  }
  fresh() { this.go(this.make('').id); this.now.box.focus(); }
  open(name, data, path = null, more = {}) {
    let text;
    const b = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { try { text = new TextDecoder('euc-kr', { fatal: true }).decode(b); } catch { this.app.fail([ '글로 된 파일이 아닙니다', 'This is not a text file' ]); return false; } }
    const d = this.make(name, text, { path, ...more });
    if (!desk.desktop && !more.sample) keepsake.remember(name, text);
    this.go(d.id);
    return true;
  }
  async sample(id) {
    const s = SAMPLES.find((x) => x.id === id);
    const t = await fetch(`./samples/notes/${id}.${lang()}.md`).then((r) => (r.ok ? r.text() : null), () => null);
    if (t === null) { say(L('예제를 읽을 수 없습니다.', 'The example cannot be read.'), true); return; }
    this.go(this.make(`${L(s.ko, s.en)}.md`, t, { sample: true }).id);
  }
  go(id) {
    const d = this.docs.find((x) => x.id === id);
    if (!d) return;
    this.free();
    this.now = d;
    this.app.show('note');
  }
  /** The place of the documents in the window. */
  mount() {
    const host = $('#notes');
    if (!this.finder) { this.finder = document.createElement('div'); this.finder.className = 'note-find'; this.finder.hidden = true; this.wireFinder(); }
    if (host.firstChild !== this.finder) host.replaceChildren(this.finder);
    for (const x of host.querySelectorAll('.note-page')) if (x !== this.now?.el) x.remove();
    if (this.now && !this.now.el.isConnected) { host.append(this.now.el); if (this.now.top) { this.now.edit.scrollTop = this.now.top[0]; this.now.show.scrollTop = this.now.top[1]; } }
    this.mode();
    if (this.now) { this.colour(this.now); this.preview(); }
  }
  mode() {
    const host = $('#notes');
    host.dataset.mode = this.s.noteMode;
    host.style.setProperty('--share', `${this.s.noteShare}%`);
    host.style.setProperty('--size', this.s.noteSize / 100);
  }
  async leave(id = null) {
    for (const d of this.docs.filter((x) => this.changed(x) && (id === null || x.id === id))) {
      const r = await keepIt(L('변경 내용을 저장할까요?', 'Save the changes?'), L(`‘${this.title(d)}’에 저장하지 않은 변경이 있습니다. 저장하지 않으면 사라집니다.`, `${this.title(d)} has changes that are not saved. They are lost if you do not save them.`));
      if (!r) return false;
      if (r === 'save') { this.go(d.id); if (!(await this.save())) return false; }
    }
    return true;
  }
  async close(id = this.now?.id, sure = false) {
    if (!sure && !(await this.leave(id))) return;
    const d = this.docs.find((x) => x.id === id);
    if (!d) return;
    this.free();
    d.el.remove(); d.pictures.close(); clearTimeout(d.late);
    this.docs = this.docs.filter((x) => x !== d);
    if (this.now === d) {
      this.now = null;
      const next = this.docs.at(-1);
      if (next) this.go(next.id); else if (this.app.solid.now) this.app.show('model'); else if (this.app.drawn()) this.app.show('draw'); else this.app.home();
    } else if (this.app.view !== 'start') this.app.docs();
    this.app.keepsake?.now();
  }
  /** Copies of what is not saved, pictures and all. */
  copies() { return this.docs.filter((d) => this.changed(d)).map((d) => ({ name: d.name, path: d.path, note: { text: this.whole(d), put: d.put } })); }
  restore(w) { const d = this.make(w.name, w.note.text, { path: w.path }); d.put = w.note.put; d.touched = true; this.go(d.id); }

  // ───────────── saving

  spots(text) { return [...parse(ask('markdown', { text }).html).querySelectorAll('img[data-at]')].map((i) => { const [from, end] = i.dataset.at.split(',').map(Number); return { from, end, src: i.dataset.src }; }); }
  /** The text with every picture that is at hand written into it. */
  whole(d) { return d.pictures.all.size ? pics.redirect(d.box.value, this.spots(d.box.value), (src) => { const p = d.pictures.all.get(pics.plain(src)); return p ? pics.asData(p) : null; }) : d.box.value; }
  load(d) {
    return async (name) => {
      if (d.sample) { const r = await fetch(`./samples/${name.split('/').pop()}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; }
      return desk.desktop && d.path ? new Uint8Array(await desk.invoke('read_beside', { text: d.path, name })) : null;
    };
  }
  /** The pictures the text names that are not of the web: name → bytes, or null when it is not there. */
  async named(d) {
    const out = new Map();
    for (const { src } of this.spots(d.box.value)) { const n = pics.plain(src); if (!pics.onWeb(src) && !pics.inText(src) && !out.has(n)) out.set(n, await d.pictures.get(n, this.load(d))); }
    return out;
  }
  async save(anew = false) {
    const d = this.now;
    if (!d) return false;
    const had = await this.named(d);
    if ((anew || !d.path && !d.asked) && [...had.values()].some(Boolean)) {
      const v = await this.asks(d);
      if (!v) return false;
      d.put = v; d.asked = true;
    }
    const missing = [...had].filter(([, p]) => !p).map(([n]) => n);
    const inside = d.put === 'text';
    const file = (t) => (d.bom ? '\ufeff' : '') + (d.crlf ? t.replace(/\n/g, '\r\n') : t);
    const text = () => file(inside ? this.whole(d) : d.box.value);
    const offered = this.app.file('md', this.title(d));
    try {
      if (desk.desktop) {
        const p = await desk.write(offered, text(), anew ? null : d.path);
        if (!p) return false;
        d.path = p; d.name = desk.base(p); d.sample = false;
        if (!inside) {
          const other = new Map();
          for (const [n, x] of had) {
            // Those that stand elsewhere stay there.
            if (!x || /^([\\/]|[a-z]:)|(^|[\\/])\.\.([\\/]|$)/i.test(n)) continue;
            const got = await desk.beside(p, n, x.bytes);
            if (got !== n) other.set(n, got);
          }
          if (other.size) {
            this.swap(pics.redirect(d.box.value, this.spots(d.box.value), (s) => other.get(pics.plain(s)) ?? null), null, d);
            for (const [a, b] of other) d.pictures.rename(a, b);
            await desk.write(offered, text(), p);
          }
        }
        desk.invoke('remember_file', { path: p, keep: true });
        say(L(`저장했습니다: ${p}`, `Saved: ${p}`));
      } else {
        const files = [...had].filter(([n, x]) => x && !/^[\\/]|\.\./.test(n));
        if (inside || !files.length) await this.app.save(offered, text(), 'text/markdown');
        else { await this.app.save(offered.replace(/md$/, 'zip'), pics.zip([[offered, new TextEncoder().encode(text())], ...files.map(([n, x]) => [n, x.bytes])]), 'application/zip'); say(L('글과 그림 폴더를 ZIP 하나로 저장했습니다. 풀어서 함께 두세요.', 'The text and its folder of pictures are in one ZIP. Unpack them side by side.')); }
        d.name = offered; d.sample = false;
        keepsake.remember(offered, this.whole(d));
      }
    } catch (e) { this.app.fail(e); return false; }
    d.saved = d.box.value; d.touched = false;
    if (missing.length) say(L(`찾을 수 없는 그림 ${missing.length}개는 이름만 남겼습니다: ${missing.slice(0, 3).join(', ')}`, `${missing.length} pictures were not found and only named: ${missing.slice(0, 3).join(', ')}`), true);
    this.paint(); this.app.keepsake.now();
    return true;
  }
  /** Asked once for a document with pictures: where they go. */
  async asks(d) {
    const v = await form({ id: 'notepictures', icon: 'image', title: L('그림 저장 방식', 'How to save the pictures'), ok: L('저장', 'Save'), width: 540, note: L('링크는 문서 옆 images 폴더에 그림 파일을 두고 이름만 적습니다. Base64는 그림을 문서 안에 넣어 파일 하나로 만들지만 크기가 약 1/3 커집니다.', 'Links keep the pictures as files in the folder images beside the document. Base64 puts them into the document: one file, about a third larger.'), fields: [{ k: 'put', label: L('그림', 'Pictures'), type: 'select', value: d.put, options: this.puts() }] });
    if (!v) return null;
    this.app.keep({ notePictures: v.put });
    return v.put;
  }
  puts() { return [['link', L('링크 (images 폴더에 파일로)', 'Links (files in the folder images)')], ['text', L('Base64 (문서 안에)', 'Base64 (within the document)')]]; }
  /** Pictures for a page that stands alone: print and HTML. */
  async standing(d) {
    const { html, heads } = ask('markdown', { text: d.box.value, plain: true });
    const box = document.createElement('div');
    box.append(parse(html));
    for (const i of box.querySelectorAll('img')) { const src = i.dataset.src; delete i.dataset.src; if (pics.onWeb(src) || pics.inText(src)) i.setAttribute('src', src); else { const p = await d.pictures.get(pics.plain(src), this.load(d)); if (p) i.setAttribute('src', pics.asData(p)); else i.replaceWith(`[${i.alt || src}]`); } }
    return { html: box.innerHTML, heads: heads.map(([n, words, id]) => [n, words, id]) };
  }
  async print() {
    const note = await this.standing(this.now);
    try { localStorage.setItem('mydraftcad.print', JSON.stringify({ title: this.title(), document: 'note', note, language: lang(), theme: this.s.theme })); } catch { say(L('그림이 너무 커서 인쇄 창에 넘기지 못했습니다. HTML로 저장해 인쇄하세요.', 'The pictures are too large for the print window. Save as HTML and print that.'), true); return; }
    this.app.window('print', `${L('인쇄', 'Print')} — ${this.title()}`, 'width=1240,height=860');
  }
  async html() {
    const { html } = await this.standing(this.now);
    const css = await fetch(new URL('./page.css', import.meta.url)).then((r) => r.text());
    await this.app.save(this.app.file('html', this.title()), `<!doctype html>\n<html lang="${lang()}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(this.title().replace(/\.\w+$/, ''))}</title>\n<style>\nbody { max-width: 860px; margin: 0 auto; padding: 32px 24px 60px; background: #fff; font-family: "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }\n${css}</style>\n</head>\n<body class="md">\n${html}</body>\n</html>\n`, 'text/html');
  }

  // ───────────── changing the text

  /** Puts a text in place of a part, as one step that can be undone. */
  put(from, to, words, a = from + words.length, b = a, d = this.now) {
    const { box } = d;
    const back = document.activeElement;
    box.focus({ preventScroll: true });
    box.setSelectionRange(from, to);
    if (words || from !== to) {
      const want = box.value.slice(0, from) + words + box.value.slice(to);
      const done = document.activeElement === box && document.execCommand(words ? 'insertText' : 'delete', false, words || undefined);
      if (!done || box.value !== want) { if (box.value !== want) box.value = want; box.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    box.setSelectionRange(a, b);
    if (this.s.noteMode === 'show' && back !== box) { box.blur(); d.show.focus({ preventScroll: true }); }
    this.caret();
  }
  /** The whole text as it shall be: only what differs is replaced. */
  swap(want, sel = null, d = this.now) {
    const had = d.box.value;
    let a = 0;
    const least = Math.min(had.length, want.length);
    while (a < least && had[a] === want[a]) a++;
    if (/[\ud800-\udbff]/.test(had[a - 1] ?? '')) a--;
    let z = 0;
    while (z < least - a && had[had.length - 1 - z] === want[want.length - 1 - z]) z++;
    if (/[\udc00-\udfff]/.test(had[had.length - z] ?? '')) z--;
    const [s, e] = sel ?? [want.length - z, want.length - z];
    this.put(a, had.length - z, want.slice(a, want.length - z), s, e, d);
  }
  get sel() { const { box } = this.now; return [box.selectionStart, box.selectionEnd]; }
  /** Signs around what is selected; the same signs again take them away. */
  around(sign, end = sign, blank = L('글', 'text')) {
    const t = this.now.box.value; let [a, b] = this.sel;
    while (b > a && /\s/.test(t[b - 1])) b--;
    while (a < b && /\s/.test(t[a])) a++;
    const [n, m] = [sign.length, end.length];
    const solid = (x, y) => t.slice(x - n, x) === sign && t.slice(y, y + m) === end && (sign !== '*' || (t[x - 2] !== '*' || t[x - 3] === '*'));
    if (solid(a, b)) { this.put(a - n, b + m, t.slice(a, b), a - n, b - n); return; }
    if (b - a >= n + m && t.slice(a, a + n) === sign && t.slice(b - m, b) === end && (sign !== '*' || t[a + 1] !== '*')) { this.put(a, b, t.slice(a + n, b - m), a, b - n - m); return; }
    const w = t.slice(a, b) || blank;
    this.put(a, b, sign + w + end, a + n, a + n + w.length);
  }
  /** The lines of the selection, changed one by one. */
  lines(f) {
    const t = this.now.box.value; const [a, b] = this.sel;
    const from = t.lastIndexOf('\n', a - 1) + 1;
    const z = t.indexOf('\n', b > a && t[b - 1] === '\n' ? b - 1 : b);
    const to = z < 0 ? t.length : z;
    const l = t.slice(from, to).split('\n');
    const out = f(l).join('\n');
    if (a === b) { const at = Math.max(from, from + out.length - (to - a)); this.put(from, to, out, at); } else this.put(from, to, out, from, from + out.length);
  }
  /** A block of its own, with empty lines around it. `sel`: what is selected within it. */
  block(words, sel = [words.length, words.length], at = null) {
    const t = this.now.box.value;
    let [a, b] = at === null ? this.sel : [at, at];
    if (at === null && a !== b) a = b;
    // From the middle of a line on to its end, unless that line is empty.
    if (t.slice(t.lastIndexOf('\n', a - 1) + 1, a).trim()) { const z = t.indexOf('\n', b); a = b = z < 0 ? t.length : z; }
    const [before, after] = [t.slice(0, a), t.slice(b)];
    const lead = !before.trim() ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const tail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? (after === '\n' ? '' : '\n') : '\n\n';
    const from = a + lead.length;
    this.put(a, b, lead + words + tail, from + sel[0], from + sel[1]);
  }
  async deed(id) {
    const t = this.now.box.value; const [a, b] = this.sel;
    const LIST = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/;
    const list = (sign, own) => this.lines((l) => { const full = l.filter((x) => x.trim()); const on = full.length && full.every((x) => own.test(x)); let n = 0; return l.map((x) => (!x.trim() && l.length > 1 ? x : on ? x.replace(LIST, '$1') : x.replace(LIST, (_, s) => s + sign(++n)))); });
    const head = (n) => this.lines((l) => l.map((x) => { const m = /^(#{1,6})\s+/.exec(x); const words = x.replace(/^#{1,6}\s+/, ''); return !n || m?.[1].length === n ? words : `${'#'.repeat(n)} ${words}`; }));
    switch (id) {
      case 'bold': this.around('**'); break;
      case 'italic': this.around('*'); break;
      case 'strike': this.around('~~'); break;
      case 'code': this.around('`', '`', L('코드', 'code')); break;
      case 'sup': this.around('<sup>', '</sup>', '2'); break;
      case 'sub': this.around('<sub>', '</sub>', '2'); break;
      case 'h1': case 'h2': case 'h3': head(Number(id[1])); break;
      case 'para': this.lines((l) => l.map((x) => x.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/, ''))); break;
      case 'ul': list(() => '- ', /^\s*[-*+] (?!\[[ xX]\] )/); break;
      case 'ol': list((n) => `${n}. `, /^\s*\d+[.)] /); break;
      case 'task': list(() => '- [ ] ', /^\s*[-*+] \[[ xX]\] /); break;
      case 'quote': this.lines((l) => (l.every((x) => /^\s*>/.test(x)) ? l.map((x) => x.replace(/^\s*>\s?/, '')) : l.map((x) => `> ${x}`))); break;
      case 'fence': { const w = t.slice(a, b); if (w) this.put(a, b, `\`\`\`\n${w.replace(/\n$/, '')}\n\`\`\``, a + 3); else this.block('```\n\n```', [4, 4]); break; }
      case 'hint': { const w = t.slice(a, b) || L('알아 둘 것을 적습니다.', 'Something worth knowing.'); if (a !== b) this.put(a, b, `> [!NOTE]\n> ${w.replace(/\n/g, '\n> ')}`); else this.block(`> [!NOTE]\n> ${w}`, [12, 12 + w.length]); break; }
      case 'rule': this.block('---'); break;
      case 'date': { const w = new Date().toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric' }); this.put(a, b, w); break; }
      case 'foot': { let n = 1; while (t.includes(`[^${n}]`)) n++; const words = L('각주 내용', 'What the note says'); const want = `${t.slice(0, b)}[^${n}]${t.slice(b).replace(/\s*$/, '')}${/\n\[\^[^\]]+\]:[^\n]*\s*$/.test(t) ? '\n' : '\n\n'}[^${n}]: ${words}\n`; this.swap(want, [want.length - words.length - 1, want.length - 1]); break; }
      case 'link': {
        const w = t.slice(a, b);
        const v = await form({ id: 'notelink', icon: 'nlink', title: L('링크 넣기', 'Insert a link'), fields: [{ k: 'words', label: L('보이는 글', 'Words'), value: /^https?:\S+$/.test(w) ? '' : w }, { k: 'to', label: L('주소', 'Address'), value: /^https?:\S+$/.test(w) ? w : '', place: 'https://' }] });
        if (!v?.to.trim()) break;
        const to = v.to.trim(); const u = /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(to) && !isNote(to) ? `https://${to}` : to;
        this.put(a, b, `[${(v.words || to).replace(/([\][])/g, '\\$1')}](${/[\s()]/.test(u) ? `<${u}>` : u})`); break;
      }
      case 'table': {
        const v = await form({ id: 'notetable', icon: 'table', title: L('표 넣기', 'Insert a table'), ok: L('넣기', 'Insert'), fields: [{ k: 'cols', label: L('열', 'Columns'), type: 'number', value: 3, min: 1, max: 20 }, { k: 'rows', label: L('행 (제목 줄 빼고)', 'Rows (without the head)'), type: 'number', value: 3, min: 1, max: 100 }] });
        if (!v) break;
        const n = (x, most) => Math.min(most, Math.max(1, Math.round(x || 1)));
        const w = table.write(table.blank(n(v.cols, 20), n(v.rows, 100), (j) => L(`제목 ${j}`, `Head ${j}`)));
        this.block(w.text, w.cells[0][0]); break;
      }
      case 'picture': this.pick(); break;
      default: console.error(`no deed: ${id}`);
    }
  }
  /** Something done to the table around the cursor. */
  cell(id) {
    const { box } = this.now;
    const t = table.find(box.value, box.selectionStart);
    const deed = table.DEEDS[id];
    if (!t || !deed || deed.can?.(t) === false) return;
    deed.run(t);
    this.cells(t);
  }
  /** Writes a table back, its cell in use selected. */
  cells(t) {
    const w = table.write(t);
    const [a, b] = w.cells[t.row][t.col];
    this.swap(this.now.box.value.slice(0, t.from) + w.text + this.now.box.value.slice(t.to), [t.from + a, t.from + b]);
  }

  // ───────────── keys

  typed(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const { box } = this.now;
    const t = box.value; const [a, b] = this.sel;
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const g = table.find(t, a);
      if (g) {
        let n = g.row * g.sides.length + g.col + (e.shiftKey ? -1 : 1);
        if (n < 0) n = 0;
        if (n >= g.rows.length * g.sides.length) g.rows.push(g.sides.map(() => ''));
        [g.row, g.col] = [Math.floor(n / g.sides.length), n % g.sides.length];
        this.cells(g);
      } else if (e.shiftKey) this.lines((l) => l.map((x) => x.replace(/^(\t| {1,2})/, '')));
      else if (a !== b && t.slice(a, b).includes('\n') || /^\s*(?:[-*+]|\d+[.)]) /.test(t.slice(t.lastIndexOf('\n', a - 1) + 1))) this.lines((l) => l.map((x) => (x ? `  ${x}` : x)));
      else this.put(a, b, '  ');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && a === b) {
      const from = t.lastIndexOf('\n', a - 1) + 1;
      const line = t.slice(from, a);
      const m = /^(\s*(?:>\s?)*)(?:([-*+]) (\[[ xX]\] )?|(\d+)([.)]) )?/.exec(line);
      if (!m[0].trim() || this.fenced(a)) return;
      e.preventDefault();
      // Enter on an entry without words ends the list.
      if (line === m[0] && !t.slice(a).split('\n')[0].trim()) { this.put(from, a, ''); return; }
      this.put(a, b, `\n${m[1]}${m[2] ? `${m[2]} ${m[3] ? '[ ] ' : ''}` : m[4] ? `${Number(m[4]) + 1}${m[5]} ` : ''}`);
    }
  }
  fenced(at) { const n = this.lineAt(at); return Boolean(this.now.states[n]); }
  lineAt(at) { let n = 0; for (let i = this.now.box.value.indexOf('\n'); i >= 0 && i < at; i = this.now.box.value.indexOf('\n', i + 1)) n++; return n; }
  key(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (act) => { e.preventDefault(); closeMenu(); this.app.run(act); };
    const typing = /INPUT|SELECT/.test(e.target.tagName) || e.target.isContentEditable;
    if (ctrl && !e.altKey) {
      const all = { n: 'newnote', o: 'open', s: e.shiftKey ? 'saveas' : 'save', p: 'print', w: 'close', tab: e.shiftKey ? 'turn-prev' : 'turn-next', f: 'nfind', h: 'nreplace' };
      const own = { b: 'nd-bold', i: 'nd-italic', e: 'nd-code', k: 'nd-link', 1: 'nd-h1', 2: 'nd-h2', 3: 'nd-h3', 0: 'nd-para', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' };
      if (all[k]) run(all[k]); else if (own[k] && !typing) run(own[k]);
      return;
    }
    if (e.key === 'F1') run('guide'); else if (e.key === 'F3') { e.preventDefault(); this.next(e.shiftKey ? -1 : 1); } else if (e.key === 'F4') run('nmode-turn');
    else if (e.key === 'Escape') { closeMenu(); if (this.picked) { e.preventDefault(); this.free(); } else if (!this.finder.hidden) this.find(false); } else if (!typing && this.picked && e.target !== this.now.box) {
      if (e.key === 'Delete' || e.key === 'Backspace') run('npic-drop'); else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') run(e.key === 'ArrowUp' ? 'npic-up' : 'npic-down');
    } else if (e.target === this.now?.box) this.typed(e);
  }

  // ───────────── what is seen

  /** Colours behind the letters; only lines that changed are made anew. */
  colour(d) {
    const l = d.box.value.split('\n');
    let a = 0;
    while (a < l.length && a < d.lines.length && l[a] === d.lines[a]) a++;
    let z = 0;
    while (z < l.length - a && z < d.lines.length - a && l[l.length - 1 - z] === d.lines[d.lines.length - 1 - z]) z++;
    const kids = d.back.children;
    for (let i = d.lines.length - z - 1; i >= a; i--) kids[i].remove();
    const stop = kids[a] ?? null;
    const states = [...d.states.slice(0, a), ...Array(l.length - a - z).fill(''), ...d.states.slice(d.lines.length - z)];
    const make = document.createDocumentFragment();
    let state = a ? d.next[a - 1] : '';
    const next = [...(d.next ?? []).slice(0, a), ...Array(l.length - a - z).fill(''), ...(d.next ?? []).slice(d.lines.length - z)];
    const one = (i) => { states[i] = state; const [html, on] = paint(l[i], state); state = next[i] = on; return html || '<br>'; };
    let i = a;
    for (; i < l.length - z; i++) { const x = document.createElement('div'); x.innerHTML = one(i); make.append(x); }
    d.back.insertBefore(make, stop);
    // A fence that opens or closes colours what follows, up to where it is as it was.
    for (; i < l.length && states[i] !== state; i++) kids[i].innerHTML = one(i);
    Object.assign(d, { lines: l, states, next });
    d.back.style.setProperty('--digits', `${Math.max(2, String(l.length).length)}ch`);
  }
  /** The preview; blocks that look the same stay as they are, so that nothing flickers. */
  preview(d = this.now) {
    clearTimeout(d.late); d.late = 0;
    const text = d.box.value;
    if (d.shown === text && d.page.firstChild) return;
    if (d.page.querySelector('[contenteditable]')) return;
    const picked = this.picked?.n;
    const r = ask('markdown', { text });
    d.shown = text; d.heads = r.heads; d.count = r.count;
    const fresh = [...parse(r.html).children];
    const had = [...d.page.children];
    const looks = fresh.map((x) => strip(x.innerHTML));
    let a = 0;
    while (a < fresh.length && a < had.length && had[a].look === looks[a]) a++;
    let z = 0;
    while (z < fresh.length - a && z < had.length - a && had[had.length - 1 - z].look === looks[fresh.length - 1 - z]) z++;
    const same = (old, now) => {
      for (const k of ['line', 'last']) old.dataset[k] = now.dataset[k];
      for (const k of ['at', 'task', 'row']) { const [o, n] = [old, now].map((x) => x.querySelectorAll(`[data-${k}]`)); o.forEach((x, i) => { x.dataset[k] = n[i].dataset[k]; }); }
    };
    for (let i = 0; i < a; i++) same(had[i], fresh[i]);
    for (let i = 1; i <= z; i++) same(had[had.length - i], fresh[fresh.length - i]);
    const stop = had[had.length - z] ?? null;
    for (const x of had.slice(a, had.length - z)) x.remove();
    fresh.slice(a, fresh.length - z).forEach((x, i) => { x.look = looks[a + i]; for (const p of x.querySelectorAll('img')) this.fill(d, p); d.page.insertBefore(x, stop); });
    if (!fresh.length) d.page.innerHTML = '';
    d.page.classList.toggle('blank', !fresh.length);
    d.page.dataset.hint = L('글을 쓰거나 그림을 끌어 놓으세요. 여기에 결과가 보입니다.', 'Write, or drop pictures here. This is how it will look.');
    if (picked !== undefined && this.picked) { const i = d.page.querySelectorAll('img')[picked]; if (i) this.hold(i); else this.free(); }
    if (d === this.now && this.app.view === 'note') { this.left(); this.right(); this.app.status(); }
  }
  async fill(d, i) {
    const { src } = i.dataset;
    i.draggable = false;
    i.onload = () => { if (this.picked?.img === i) this.frame(); };
    if (pics.onWeb(src) || pics.inText(src)) { i.src = src; i.onerror = () => i.classList.add('missing'); return; }
    const p = await d.pictures.get(pics.plain(src), this.load(d));
    if (p) { i.classList.remove('missing'); i.src = p.url; } else { i.classList.add('missing'); i.title = L(`그림을 찾을 수 없습니다: ${src}`, `The picture is not there: ${src}`); if (!i.alt) i.alt = src; }
  }
  later() {
    const d = this.now;
    clearTimeout(d.late);
    // A long text is shown a little later, so that typing never waits for it.
    d.late = setTimeout(() => this.preview(d), d.box.value.length > 200000 ? 400 : 60);
  }
  written() {
    const d = this.now;
    this.colour(d); this.later();
    const c = this.changed(d);
    if (c !== d.told) { d.told = c; this.app.docs(); this.app.named(); this.app.bar(); }
    if (!this.finder.hidden) this.mark();
  }
  paint() { const { app } = this; app.bar(); this.left(); this.right(); app.docs(); app.status(); app.named(); }
  tool(act, g, ko, en, key = '', more = {}) { return tile(act, g, L(ko, en), `${L(ko, en)}${key ? ` (${key})` : ''}`).replace('class="btn', more.off ? 'disabled class="btn' : 'class="btn'); }
  left() {
    const { app } = this;
    const box = $('#left');
    const name = L('도구', 'Tools');
    if (!app.s.left) { box.innerHTML = panels.strip(app, 'left', [['panel-left', 'pen', name]]); return; }
    const inTable = this.inTable();
    const shut = app.s.shut ?? [];
    const set = (id, g, ko, en, tools, body = null) => { const open = !shut.includes(`note-${id}`); return `<section class="toolset" data-set="note-${id}"><h3><button type="button" data-act="group-note-${id}" aria-expanded="${open}" title="${esc(`${L(ko, en)} — ${open ? L('접기', 'Fold') : L('펴기', 'Unfold')}`)}">${icon(g)}<span>${L(ko, en)}</span><small>${tools.length}</small>${icon('down')}</button></h3>${open ? body ?? `<div class="toolgrid">${tools.join('')}</div>` : ''}</section>`; };
    const heads = this.now?.heads ?? [];
    const html = `${SETS.map(([id, g, ko, en, list]) => set(id, g, ko, en, list.map(([t, i, k, e, key]) => this.tool(`nd-${t}`, i, k, e, key)))).join('')}${set('table', 'table', '표 고치기', 'Change the table', Object.entries(table.DEEDS).map(([id, t]) => this.tool(`nt-${id}`, t.icon, t.ko, t.en, '', { off: !inTable || t.can?.(inTable) === false })))}${set('heads', 'nheads', '차례', 'Contents', heads, `<div class="note-heads">${heads.map(([n, words, , line]) => `<button type="button" data-act="nline-${line}" data-depth="${n}" title="${esc(words)}">${esc(words) || '…'}</button>`).join('') || `<p class="empty">${L('제목이 없습니다.', 'No headings.')}</p>`}</div>`)}`;
    const key = JSON.stringify([html]);
    if (box.dataset.key === key && $('#tools', box)) return;
    const was = $('.scroll', box)?.scrollTop ?? 0;
    box.dataset.key = key; box.dataset.tab = 'note';
    box.innerHTML = `<header class="tabs"><b>${icon('pen')}<span>${name}</span></b><span class="grow"></span>${panels.fold(app, 'left')}</header><div id="tools"><div class="scroll"><div id="toolsets">${html}</div></div></div>`;
    $('.scroll', box).scrollTop = was;
  }
  inTable() { return this.now ? table.find(this.now.box.value, this.now.box.selectionStart) : null; }
  right() {
    const { app, now: d, picked } = this;
    const box = $('#right');
    const name = L('속성', 'Properties');
    if (!app.s.right) { box.innerHTML = panels.strip(app, 'right', [['panel-right', 'options', name]]); return; }
    if (!d || box.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName) && document.activeElement.dataset.busy) return;
    const select = (k, v, list) => `<select data-note="${k}" aria-label="${k}">${list.map(([a, t]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const num = (k, v, unit, least, most, by, words) => `<input type="number" data-note="${k}" data-unit="${unit}" min="${least}" max="${most}" step="${by}" value="${v}" aria-label="${esc(words)}">`;
    const fact = (g, words, v) => `<div class="field fact">${icon(g)}<span>${words}</span><b title="${esc(v)}">${esc(v)}</b></div>`;
    let body = '';
    if (picked) {
      const { p, img } = picked;
      const px = /%$/.test(p.width);
      body = `${panels.head('image', L('고른 그림', 'The picture selected'))}
        ${panels.field('name', L('설명', 'Words'), `<input data-note="alt" value="${esc(p.alt)}" spellcheck="false" aria-label="${L('설명', 'Words')}">`)}
        ${panels.field('width', L('너비', 'Width'), num('width', parseInt(p.width, 10) || Math.round(img.getBoundingClientRect().width / (this.s.noteSize / 100)), px ? '%' : 'px', 1, px ? 100 : 4000, px ? 5 : 10, L('너비', 'Width')))}
        ${panels.field('align', L('위치', 'Place'), select('side', p.side, SIDES.map(([v, , k, e]) => [v, L(k, e)])))}
        ${fact('size', L('원래 크기', 'Real size'), img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight}` : '-')}${fact('file', L('파일', 'File'), pics.plain(p.src).split('/').pop())}
        <div class="stack">${button('npic-whole', 'reset', L('원래 크기로', 'Its real size'))}${button('npic-drop', 'trash', L('그림 지우기', 'Delete the picture'))}</div>`;
    }
    const c = d.count ?? {};
    body += `${panels.head('file', L('문서', 'Document'))}${panels.field('image', L('그림 저장', 'Pictures'), select('put', d.put, [['link', L('링크', 'As links')], ['text', 'Base64']]))}
      ${fact('letters', L('글자 (공백 빼고)', 'Letters'), String(c.letters ?? 0))}${fact('text', L('낱말', 'Words'), String(c.words ?? 0))}${fact('nlist', L('줄', 'Lines'), String(c.lines ?? 0))}${fact('image', L('그림', 'Pictures'), String(c.pictures ?? 0))}${fact('table', L('표', 'Tables'), String(c.tables ?? 0))}${fact('nlink', L('링크', 'Links'), String(c.links ?? 0))}${fact('ntask', L('할 일', 'Tasks'), c.tasks ? `${c.done} / ${c.tasks}` : '0')}
      ${panels.head('eye', L('화면', 'View'))}${panels.field('text', L('글자 크기', 'Text size'), num('noteSize', this.s.noteSize, '%', 50, 200, 10, L('글자 크기', 'Text size')))}${panels.field('nsync', L('함께 스크롤', 'Scroll as one'), `<input type="checkbox" data-note="noteSync" ${this.s.noteSync ? 'checked' : ''} aria-label="${L('함께 스크롤', 'Scroll as one')}">`)}`;
    if (box.dataset.key === body && $('.scroll', box)) return;
    box.dataset.key = body;
    const was = $('.scroll', box)?.scrollTop ?? 0;
    box.innerHTML = `<header class="tabs"><b>${icon('options')}<span>${name}</span></b><span class="grow"></span>${panels.fold(app, 'right')}</header><div class="scroll">${body}</div>`;
    $('.scroll', box).scrollTop = was;
  }
  bar(small) {
    const line = '<i class="line"></i>';
    return `${line}<span class="group">${small('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z')}${small('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y')}</span>${line}<span class="group">${MODES.map(([id, g, ko, en]) => small(`nmode-${id}`, g, ko, en, 'F4', { on: this.s.noteMode === id })).join('')}${small('nsync', 'nsync', '함께 스크롤', 'Scroll as one', '', { on: this.s.noteSync, off: this.s.noteMode !== 'both' })}</span>${line}<span class="group">${small('nd-picture', 'image', '그림 파일 열어 넣기', 'Pictures from files')}${small('nd-table', 'table', '표 넣기', 'Insert a table')}${small('nd-link', 'nlink', '링크 넣기', 'Insert a link', 'Ctrl+K')}</span>${line}<span class="group">${small('nfind', 'search', '찾기', 'Find', 'Ctrl+F')}${small('nhtml', 'webaddress', 'HTML로 내보내기', 'Export HTML')}</span>`;
  }
  status() {
    const box = $('#status');
    const d = this.now;
    if (!d) return;
    const [a, b] = this.sel;
    const from = d.box.value.lastIndexOf('\n', a - 1) + 1;
    const c = d.count ?? {};
    box.dataset.key = '';
    box.innerHTML = `<span id="note-at">${L(`${this.lineAt(a) + 1}줄 ${a - from + 1}칸`, `Line ${this.lineAt(a) + 1}, column ${a - from + 1}`)}</span>${a !== b ? `<i class="line"></i><span>${L(`${[...d.box.value.slice(a, b)].length}자 선택`, `${[...d.box.value.slice(a, b)].length} selected`)}</span>` : ''}<span class="grow"></span><span>${L(`글자 ${c.letters ?? 0} · 낱말 ${c.words ?? 0}`, `${c.letters ?? 0} letters · ${c.words ?? 0} words`)}</span><i class="line"></i><span>${L('그림', 'Pictures')}: ${d.put === 'text' ? 'Base64' : L('링크', 'links')}</span><i class="line"></i><span>UTF-8 · ${d.crlf ? 'CRLF' : 'LF'}</span>`;
  }
  caret() {
    if (this.app.view !== 'note' || this.waiting) return;
    this.waiting = requestAnimationFrame(() => { this.waiting = 0; if (this.app.view !== 'note' || !this.now) return; this.status(); const t = this.inTable(); const k = t ? `${t.row > 0}${t.row > 1}${t.row < t.rows.length - 1}${t.col > 0}${t.col < t.sides.length - 1}` : ''; if (k !== this.tableKey) { this.tableKey = k; this.left(); } });
  }

  // ───────────── both sides move together

  /** Pairs of heights that belong together: in the text, in the preview. */
  pairs(d) {
    const out = [[0, 0]];
    const top = d.page.offsetTop;
    for (const x of d.page.children) { const l = d.back.children[Number(x.dataset.line)]; if (l && l.offsetTop > out.at(-1)[0]) out.push([l.offsetTop, x.offsetTop - (x.offsetParent === d.page ? 0 : top)]); }
    out.push([Math.max(out.at(-1)[0] + 1, d.sheet.offsetHeight), d.page.offsetHeight]);
    return out;
  }
  along(d, from) {
    if (!this.s.noteSync || this.s.noteMode !== 'both' || this.lead !== from) return;
    const [a, b] = from === 'edit' ? [d.edit, d.show] : [d.show, d.edit];
    const [i, j] = from === 'edit' ? [0, 1] : [1, 0];
    const most = a.scrollHeight - a.clientHeight;
    if (a.scrollTop <= 0) { b.scrollTop = 0; return; }
    if (a.scrollTop >= most - 1) { b.scrollTop = b.scrollHeight; return; }
    const p = this.pairs(d);
    const n = Math.max(1, p.findIndex((x) => x[i] > a.scrollTop));
    const [u, v] = [p[n - 1], p[n]];
    b.scrollTop = u[j] + ((a.scrollTop - u[i]) / Math.max(1, v[i] - u[i])) * (v[j] - u[j]);
  }
  toLine(n) {
    const d = this.now;
    const at = d.lines.slice(0, n).reduce((s, l) => s + l.length + 1, 0);
    if (this.s.noteMode !== 'show') { d.box.focus({ preventScroll: true }); d.box.setSelectionRange(at, at); this.lead = 'edit'; d.edit.scrollTop = d.back.children[n].offsetTop - 8; }
    const x = [...d.page.children].findLast((p) => Number(p.dataset.line) <= n);
    const h = d.heads.find((q) => q[3] === n);
    const el = h ? d.page.querySelector(`[id="${CSS.escape(h[2])}"]`) ?? x : x;
    if (el && this.s.noteMode !== 'edit') d.show.scrollTop += el.getBoundingClientRect().top - d.show.getBoundingClientRect().top - 12;
    this.caret();
  }
  /** Brings a place of the text into sight. */
  reveal(at) { const d = this.now; const l = d.back.children[this.lineAt(at)]; const { scrollTop: t, clientHeight: h } = d.edit; if (l.offsetTop < t || l.offsetTop + l.offsetHeight > t + h) { this.lead = 'edit'; d.edit.scrollTop = l.offsetTop - h / 3; } }

  // ───────────── finding

  wireFinder() {
    const f = this.finder;
    f.innerHTML = '';
    f.addEventListener('input', (e) => { if (e.target.dataset.seek !== undefined) { this.at = -1; this.mark(); this.next(1, false); } });
    f.addEventListener('change', (e) => { if (e.target.dataset.case !== undefined) { this.at = -1; this.mark(); } });
    f.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); if (e.target.dataset.swap !== undefined) this.replace(); else this.next(e.shiftKey ? -1 : 1); } });
  }
  find(open, swapping = false) {
    const f = this.finder;
    if (!open) { f.hidden = true; this.found = []; CSS.highlights?.delete('note-found'); CSS.highlights?.delete('note-now'); if (this.s.noteMode !== 'show') this.now?.box.focus({ preventScroll: true }); return; }
    if (this.s.noteMode === 'show') { this.app.keep({ noteMode: 'both' }); this.mode(); this.app.bar(); }
    const [a, b] = this.sel;
    const w = this.now.box.value.slice(a, b);
    const old = $('[data-seek]', f)?.value ?? '';
    const small = (act, g, words) => button(act, g, words, { text: false });
    const s = L('찾기', 'Find'); const r = L('바꿀 글', 'Replace with');
    f.innerHTML = `${icon('search')}<input type="search" data-seek value="${esc(w && !w.includes('\n') ? w : old)}" placeholder="${s}" aria-label="${s}" spellcheck="false"><output></output>${small('nfound-prev', 'up', L('앞의 것 (Shift+F3)', 'Previous (Shift+F3)'))}${small('nfound-next', 'down', L('다음 것 (F3)', 'Next (F3)'))}<label class="check"><input type="checkbox" data-case><span>${L('대소문자 구분', 'Match case')}</span></label><i class="line"></i><input data-swap placeholder="${r}" aria-label="${r}" spellcheck="false">${button('nfound-one', 'swap', L('바꾸기', 'Replace'))}${button('nfound-all', 'sync', L('모두 바꾸기', 'Replace all'))}${small('nfound-close', 'close', L('닫기 (Esc)', 'Close (Esc)'))}`;
    f.hidden = false;
    this.at = -1;
    this.mark();
    const i = $(swapping && w ? '[data-swap]' : '[data-seek]', f);
    i.focus(); i.select();
  }
  mark() {
    const w = $('[data-seek]', this.finder)?.value ?? '';
    const same = $('[data-case]', this.finder)?.checked;
    const { box } = this.now;
    this.found = [];
    if (w) { const re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), same ? 'g' : 'gi'); for (const m of box.value.matchAll(re)) { this.found.push([m.index, m.index + m[0].length]); if (this.found.length >= 5000) break; } }
    if (this.at >= this.found.length) this.at = -1;
    $('output', this.finder).textContent = !w ? '' : this.found.length ? `${this.at + 1 || '–'} / ${this.found.length}` : L('없음', 'None');
    if (!CSS.highlights) return;
    const some = this.found.slice(0, 1000).map((r) => this.range(...r)).filter(Boolean);
    CSS.highlights.set('note-found', new Highlight(...some));
    const now = this.found[this.at] && this.range(...this.found[this.at]);
    if (now) CSS.highlights.set('note-now', new Highlight(now)); else CSS.highlights.delete('note-now');
  }
  /** The letters behind the text from `a` to `b`. */
  range(a, b) {
    const d = this.now;
    const spot = (at) => { let n = 0; let s = 0; if (this.starts?.of !== d.lines) { this.starts = []; for (const l of d.lines) { this.starts.push(s); s += l.length + 1; } this.starts.of = d.lines; } n = this.starts.findLastIndex((x) => x <= at); let left = at - this.starts[n]; const w = document.createTreeWalker(d.back.children[n], NodeFilter.SHOW_TEXT); let t = null; while (w.nextNode()) { t = w.currentNode; if (left <= t.length) return [t, left]; left -= t.length; } return t ? [t, t.length] : [d.back.children[n], 0]; };
    const r = new Range(); r.setStart(...spot(a)); r.setEnd(...spot(b)); return r;
  }
  next(by, focus = true) {
    if (this.finder.hidden) { this.find(true); return; }
    if (!this.found.length) return;
    const [a, b] = this.sel;
    let n = by > 0 ? this.found.findIndex((r) => r[0] >= (this.at < 0 ? a : b)) : this.found.findLastIndex((r) => r[1] <= a);
    if (n < 0) n = by > 0 ? 0 : this.found.length - 1;
    this.at = n;
    this.now.box.setSelectionRange(...this.found[n]);
    this.reveal(this.found[n][0]);
    this.mark();
    this.caret();
    void focus;
  }
  replace() {
    const words = $('[data-swap]', this.finder).value;
    const at = document.activeElement;
    const [a, b] = this.sel;
    if (this.at < 0 || this.found[this.at]?.[0] !== a || this.found[this.at]?.[1] !== b) { this.next(1); return; }
    this.put(a, b, words);
    this.at = -1; this.mark(); this.next(1);
    at?.focus?.();
  }
  replaceAll() {
    const words = $('[data-swap]', this.finder).value;
    this.mark();
    const n = this.found.length;
    if (!n) return;
    const t = this.now.box.value;
    let out = ''; let at = 0;
    for (const [a, b] of this.found) { out += t.slice(at, a) + words; at = b; }
    this.swap(out + t.slice(at));
    this.at = -1; this.mark();
    say(L(`${n}곳을 바꿨습니다.`, `${n} replaced.`));
  }

  // ───────────── pictures

  /** Lets the user open pictures and puts them where the cursor is. */
  pick() {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = true; i.accept = Object.keys(pics.TYPES).map((k) => `.${k}`).join();
    i.onchange = () => this.bring([...i.files]);
    i.click();
  }
  /** `where`: { at } a place in the text, { before } a line that a new block goes in front of; nothing: the cursor. */
  async bring(files, where = null) {
    const d = this.now;
    const names = [];
    for (const f of files.filter(pics.isPicture)) {
      if (f.size > 100 << 20) { say(L(`‘${f.name}’은(는) 100 MB가 넘습니다.`, `${f.name} is larger than 100 MB.`), true); continue; }
      const b = new Uint8Array(await f.arrayBuffer());
      // A picture the text already names and nobody found: this is it.
      const lost = [...d.page.querySelectorAll('img.missing')].map((x) => pics.plain(x.dataset.src)).find((n) => n.split(/[\\/]/).pop() === f.name);
      const type = f.type || pics.TYPES[/\.(\w+)$/.exec(f.name)?.[1].toLowerCase()];
      if (lost) { d.pictures.keep(lost, b, type); d.touched = true; for (const x of d.page.querySelectorAll('img')) if (pics.plain(x.dataset.src) === lost) this.fill(d, x); say(L(`‘${f.name}’을(를) 찾아 넣었습니다.`, `${f.name} was found again.`)); continue; }
      names.push([d.pictures.add(b, type, f.name || L('그림', 'picture'), d.box.value), (f.name || L('그림', 'picture')).replace(/\.\w+$/, '')]);
    }
    if (!names.length || d !== this.now) { this.paint(); return; }
    const words = names.map(([src, alt]) => pics.words({ src, alt })).join('\n\n');
    if (where?.before !== undefined) { const at = this.startOf(where.before); this.swap(this.insert(d.box.value, at, words).text); } else {
      if (where) d.box.setSelectionRange(where.at, where.at);
      const t = d.box.value; const [a, b] = this.sel;
      const line = t.slice(t.lastIndexOf('\n', a - 1) + 1, a) + t.slice(b).split('\n')[0];
      if (names.length === 1 && line.trim()) this.put(a, b, words); else this.block(words);
    }
    this.preview();
    const n = [...d.page.querySelectorAll('img')].findLast((i) => pics.plain(i.dataset.src) === names.at(-1)[0]);
    if (n && this.s.noteMode !== 'edit') { this.hold(n); n.scrollIntoView({ block: 'nearest' }); }
  }
  startOf(line) { const { lines, box } = this.now; return line >= lines.length ? box.value.length : lines.slice(0, line).reduce((s, l) => s + l.length + 1, 0); }
  /** A block put in front of the line that begins at `at`. */
  insert(t, at, words) {
    const [before, after] = [t.slice(0, at).replace(/\n+$/, ''), t.slice(at).replace(/^\n+/, '')];
    const lead = before ? `${before}\n\n` : '';
    return { text: `${lead}${words}\n${after ? `\n${after}` : ''}`, at: lead.length };
  }
  /** Selects a picture of the preview. */
  hold(img) {
    const d = this.now;
    const [from, end] = img.dataset.at.split(',').map(Number);
    const x = pics.extent(d.box.value, from, end);
    const side = x.side ?? (['left', 'right', 'center'].find((s) => img.classList.contains(`pic-${s}`)) ?? '');
    const p = { src: img.dataset.src, alt: img.getAttribute('alt') ?? '', title: img.classList.contains('missing') ? '' : img.title, width: img.style.width.replace(/px$/, ''), side };
    this.picked = { img, from, end, x, p, n: [...d.page.querySelectorAll('img')].indexOf(img) };
    if (!this.box) {
      this.box = document.createElement('div');
      this.box.className = 'pic-box';
      this.box.innerHTML = '<i data-grip="nw"></i><i data-grip="ne"></i><i data-grip="sw"></i><i data-grip="se"></i><i data-grip="e"></i><i data-grip="w"></i><output></output><div class="pic-bar"></div>';
      this.box.addEventListener('pointerdown', (e) => { const g = e.target.closest('[data-grip]'); if (g) this.stretch(e, g.dataset.grip); });
    }
    const b = (act, g, ko, en, on = false) => button(act, g, L(ko, en), { text: false, on });
    $('.pic-bar', this.box).innerHTML = `${SIDES.map(([v, g, ko, en]) => b(`npic-side:${v}`, g, ko, en, v === side)).join('')}<i class="line"></i>${[25, 50, 75, 100].map((n) => `<button type="button" class="btn ${p.width === `${n}%` ? 'on' : ''}" data-act="npic-width:${n}%" title="${L(`너비 ${n}%`, `${n}% wide`)}">${n}%</button>`).join('')}${b('npic-whole', 'reset', '원래 크기', 'Its real size', !p.width)}<i class="line"></i>${b('npic-up', 'up', '위 문단 앞으로', 'Before the paragraph above')}${b('npic-down', 'down', '아래 문단 뒤로', 'After the paragraph below')}${b('npic-drop', 'trash', '그림 지우기', 'Delete the picture')}`;
    d.show.append(this.box);
    this.frame();
    this.right();
  }
  free() { if (!this.picked) return; this.picked = null; this.box.remove(); if (this.app.view === 'note') this.right(); }
  /** The frame lies on the picture. */
  frame() {
    const { img } = this.picked;
    const { show } = this.now;
    const [r, s] = [img.getBoundingClientRect(), show.getBoundingClientRect()];
    Object.assign(this.box.style, { left: `${r.left - s.left + show.scrollLeft}px`, top: `${r.top - s.top + show.scrollTop}px`, width: `${r.width}px`, height: `${r.height}px` });
    const bar = $('.pic-bar', this.box);
    // The row of buttons stays within the preview.
    const w = bar.offsetWidth;
    const x = Math.max(4 - (r.left - s.left), Math.min((r.width - w) / 2, show.clientWidth - 4 - w - (r.left - s.left)));
    Object.assign(bar.style, { left: `${x}px`, top: r.top - s.top + show.scrollTop < 48 ? '100%' : '', bottom: r.top - s.top + show.scrollTop < 48 ? 'auto' : '100%' });
  }
  /** Writes the picture that is selected anew: another size, side or words. */
  dress(change) {
    const { p, x, from, end } = this.picked;
    const t = this.now.box.value;
    const q = { ...p, ...change };
    const words = pics.words(q);
    let want;
    if (x.alone) {
      // A mark that stands alone ends with an empty line, or what follows would belong to it.
      const rest = t.slice(x.to);
      want = t.slice(0, x.from) + words + (words[0] === '<' && /^\n[^\n]/.test(rest) ? '\n' : '') + rest;
    } else if (q.side === 'center') want = `${t.slice(0, from).replace(/[ \t]+$/, '')}\n\n${words}\n\n${t.slice(end).replace(/^[ \t]+/, '')}`.replace(/^\n+/, '');
    else want = t.slice(0, from) + words + t.slice(end);
    this.swap(want);
    this.preview();
  }
  /** Takes the picture out of its place and puts it in front of a line. */
  move(line) {
    const { p, x, from, end, n } = this.picked;
    const t = this.now.box.value;
    const at = this.startOf(line);
    const [a, b] = x.alone ? [x.from, x.to] : [from, end];
    if (at >= a && at <= b + 1 && x.alone) return;
    const words = pics.words(p);
    const cut = (s, i, j) => (x.alone ? [s.slice(0, i).replace(/\n+$/, ''), s.slice(j).replace(/^\n+/, '')].filter(Boolean).join('\n\n') : s.slice(0, i).replace(/ +$/, ' ') + s.slice(j).replace(/^ +/, ''));
    let want; let here;
    if (at <= a) { const i = this.insert(t.slice(0, a), at, words); want = i.text + (x.alone ? '' : '') ; const rest = t.slice(b); want = x.alone ? `${i.text.replace(/\n+$/, '')}\n${rest.trim() ? `\n${rest.replace(/^\n+/, '')}` : ''}` : i.text.replace(/\n$/, t.slice(at, a) ? '' : '\n') + rest; here = i.at; } else { const front = x.alone ? cut(`${t.slice(0, a)}\u0000${t.slice(b, at)}`.replace('\u0000', ''), a, a) : cut(t.slice(0, at), a, b); const i = this.insert(front + (front.endsWith('\n') ? '' : '\n') + t.slice(at), front.length + (front.endsWith('\n') ? 0 : 1), words); want = i.text; here = i.at; }
    this.free();
    this.swap(want.replace(/\n{3,}/g, (m, i) => (i < here + words.length + 4 && i > here - 4 ? '\n\n' : m)));
    this.preview();
    void n;
    const img = [...this.now.page.querySelectorAll('img')].find((i) => { const s = Number(i.dataset.at.split(',')[0]); return s >= here && s <= here + words.length; });
    if (img) { this.hold(img); img.scrollIntoView({ block: 'nearest' }); }
  }
  /** Before the block above, or after the one below. */
  nudge(by) {
    const kids = [...this.now.page.children];
    const i = kids.findIndex((x) => x.contains(this.picked.img));
    if (by < 0) { const to = this.picked.x.alone ? i - 1 : i; if (to >= 0) this.move(Number(kids[to].dataset.line)); } else { const to = this.picked.x.alone ? i + 1 : i; if (kids[to]) this.move(Number(kids[to].dataset.last) + 1); }
  }
  drop() { const { x, from, end } = this.picked; const t = this.now.box.value; this.free(); const want = x.alone ? [t.slice(0, x.from).replace(/\n+$/, ''), t.slice(x.to).replace(/^\n+/, '')].filter(Boolean).join('\n\n') : t.slice(0, from) + t.slice(end); this.swap(want); this.preview(); }
  /** A handle is drawn: the picture grows and shrinks with it. */
  stretch(e, grip) {
    e.preventDefault(); e.stopPropagation();
    const { img, p } = this.picked;
    const k = this.s.noteSize / 100;
    const r = img.getBoundingClientRect();
    const most = img.closest('.block').getBoundingClientRect().width;
    const percent = p.width.endsWith('%');
    const turn = grip.includes('w') ? -1 : 1;
    // One in the middle grows to both sides.
    const twice = p.side === 'center' ? 2 : 1;
    const o = $('output', this.box);
    let w = r.width;
    try { this.box.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
    this.box.classList.add('busy');
    const write = () => (percent ? `${Math.max(1, Math.round((w / most) * 100))}%` : String(Math.max(16, Math.round(w / k))));
    this.box.onpointermove = (m) => { w = Math.min(most, Math.max(16, r.width + (m.clientX - e.clientX) * turn * twice)); img.style.width = percent ? write() : `${w / k}px`; o.textContent = percent ? write() : `${write()} × ${Math.round(img.getBoundingClientRect().height / k)}`; this.frame(); };
    this.box.onpointerup = this.box.onpointercancel = () => { this.box.onpointermove = this.box.onpointerup = this.box.onpointercancel = null; this.box.classList.remove('busy'); o.textContent = ''; if (Math.abs(w - r.width) > 0.5) this.dress({ width: write() }); };
  }
  /** The gap between two blocks nearest to a height of the window: { line, y }. */
  gap(y) {
    const { page } = this.now;
    const kids = [...page.children];
    if (!kids.length) return { line: 0, y: page.getBoundingClientRect().top + 24 };
    let best = null;
    kids.forEach((x, i) => { const r = x.getBoundingClientRect(); for (const [at, line] of [[r.top - 3, Number(x.dataset.line)], ...(i === kids.length - 1 ? [[r.bottom + 3, Number(x.dataset.last) + 1]] : [])]) if (!best || Math.abs(at - y) < Math.abs(best.y - y)) best = { line, y: at }; });
    return best;
  }
  /** A line where something will come to lie; null takes it away. */
  hint(at) {
    this.sign ??= Object.assign(document.createElement('div'), { className: 'note-drop' });
    if (!at) { this.sign.remove(); return; }
    document.body.append(this.sign);
    Object.assign(this.sign.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
  }
  /** The place of the text under the pointer. */
  under(x, y) {
    const d = this.now;
    d.box.style.pointerEvents = 'none';
    let node; let off;
    try { if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); [node, off] = [c?.offsetNode, c?.offset]; } else { const c = document.caretRangeFromPoint(x, y); [node, off] = [c?.startContainer, c?.startOffset]; } } finally { d.box.style.pointerEvents = ''; }
    const line = node && (node.nodeType === 3 ? node.parentElement : node).closest?.('.note-back > div');
    if (!line) return d.box.value.length;
    let n = 0;
    if (node.nodeType === 3) { const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); while (w.nextNode() && w.currentNode !== node) n += w.currentNode.length; n += off; }
    return this.startOf([...d.back.children].indexOf(line)) + n;
  }
  /** Files are held over the page, or let go: true when they are ours. */
  over(e) {
    if (!e.dataTransfer?.types.includes('Files') || !e.target.closest?.('#notes')) { this.hint(null); return false; }
    e.dataTransfer.dropEffect = 'copy';
    if (e.target.closest('.note-show')) { const g = this.gap(e.clientY); const r = this.now.page.getBoundingClientRect(); this.hint({ x: r.left, y: g.y, w: r.width, h: 3 }); } else if (e.target.closest('.note-edit')) { const at = this.under(e.clientX, e.clientY); const r = this.range(at, at).getBoundingClientRect(); const l = this.now.back.children[this.lineAt(at)].getBoundingClientRect(); this.hint({ x: r.height ? r.left : l.left, y: r.height ? r.top : l.top, w: 2, h: r.height || 20 }); }
    return true;
  }
  dropped(e) {
    this.hint(null);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!this.now || !files.length || !files.every(pics.isPicture)) return false;
    this.bring(files, e.target.closest?.('.note-show') ? { before: this.gap(e.clientY).line } : e.target.closest?.('.note-edit') ? { at: this.under(e.clientX, e.clientY) } : null);
    return true;
  }

  // ───────────── a cell of the preview is written in place

  /** The table behind a cell of the preview, that cell being in use. */
  tableOf(td) {
    const { box, lines } = this.now;
    const row = Number(td.parentElement.dataset.row);
    const t = table.find(box.value, this.startOf(row) + lines[row].length);
    if (!t) return null;
    t.col = Math.min(t.sides.length - 1, td.cellIndex);
    return t;
  }
  write(td) {
    const t = this.tableOf(td);
    if (!t) return;
    const was = t.rows[t.row][t.col];
    td.textContent = was.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n');
    td.contentEditable = 'plaintext-only';
    if (td.contentEditable !== 'plaintext-only') td.contentEditable = 'true';
    td.focus();
    getSelection().selectAllChildren(td);
    let over = false;
    const end = (keep, step = 0) => {
      if (over) return; over = true;
      const now = td.innerText.replace(/\n+$/, '').trim().replace(/\\?\|/g, '\\|').replace(/\n/g, '<br>');
      td.removeAttribute('contenteditable');
      const { page } = this.now;
      const [r, n] = [t.row, t.col];
      const place = [...page.querySelectorAll('table')].indexOf(td.closest('table'));
      this.now.shown = null;
      for (const x of page.children) if (x.contains(td)) x.look = null;
      if (keep && now !== was) { t.rows[t.row][t.col] = now; this.cells(t); }
      this.preview();
      if (step) { const all = [...page.querySelectorAll('table')[place].querySelectorAll('th, td')]; const next = all[r * t.sides.length + n + step]; if (next) this.write(next); }
    };
    td.onblur = () => end(true);
    td.onkeydown = (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); end(false); } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); end(true, t.sides.length); } else if (e.key === 'Tab') { e.preventDefault(); end(true, e.shiftKey ? -1 : 1); }
    };
  }

  // ───────────── input

  wire(d) {
    const { box, show, edit, page } = d;
    box.addEventListener('input', () => this.written());
    box.addEventListener('focus', () => { if (this.picked) this.free(); });
    for (const k of ['keyup', 'click', 'select']) box.addEventListener(k, () => this.caret());
    box.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(pics.isPicture);
      const t = e.clipboardData?.getData('text/plain') ?? '';
      if (files.length && !t) { e.preventDefault(); this.bring(files); return; }
      if (/data:image\/[\w.+-]+;base64,/.test(t)) { e.preventDefault(); const g = d.pictures.take(t.replace(/\r\n?/g, '\n')); this.put(...this.sel, g.text); return; }
      const g = table.fromTabs(t);
      if (g && !this.fenced(this.sel[0])) { e.preventDefault(); this.block(table.write(g).text); }
    });
    for (const [el, name] of [[edit, 'edit'], [show, 'show']]) {
      for (const k of ['pointerenter', 'wheel', 'pointerdown', 'focusin', 'keydown']) el.addEventListener(k, () => { this.lead = name; }, { passive: true });
      el.addEventListener('scroll', () => { d.top = [edit.scrollTop, show.scrollTop]; this.along(d, name); }, { passive: true });
    }
    new ResizeObserver(() => { if (this.picked && this.now === d) this.frame(); }).observe(page);
    page.addEventListener('change', (e) => { const at = e.target.dataset.task; if (at === undefined) return; const n = Number(at); const t = box.value.slice(n, n + 3); if (/^\[[ xX]\]$/.test(t)) this.put(n + 1, n + 2, t[1] === ' ' ? 'x' : ' '); this.preview(); });
    show.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      const to = a.getAttribute('href');
      if (to.startsWith('#')) { const el = page.querySelector(`[id="${CSS.escape(pics.plain(to.slice(1)))}"]`); if (el) show.scrollTop += el.getBoundingClientRect().top - show.getBoundingClientRect().top - 12; } else if (/^(https?|mailto):/i.test(to)) { if (desk.desktop) desk.invoke('open_link', { url: to }).catch((x) => this.app.fail(x)); else window.open(to, '_blank', 'noopener'); } else say(L(`이 문서 밖의 파일입니다: ${to}`, `A file outside this document: ${to}`));
    });
    show.addEventListener('dblclick', (e) => { const td = e.target.closest('th, td'); if (td && !e.target.closest('img, a, [contenteditable]')) this.write(td); });
    show.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('.pic-box')) { if (!e.target.closest('[data-grip], .pic-bar') && this.picked && !e.button) this.lift(e); return; }
      const i = e.target.closest('img[data-at]');
      if (!i) { this.free(); return; }
      e.preventDefault();
      if (d.shown !== box.value) this.preview();
      if (!i.isConnected) return;
      show.focus({ preventScroll: true });
      this.hold(i); this.lift(e);
    });
    const bar = $('.note-split', d.el);
    const set = (v) => { this.app.s.noteShare = Math.min(80, Math.max(20, Math.round(v * 10) / 10)); this.mode(); };
    bar.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); try { bar.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ } const r = d.el.getBoundingClientRect(); bar.onpointermove = (m) => set(((m.clientX - r.left) / r.width) * 100); bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; this.app.keep({}); }; });
    bar.addEventListener('dblclick', () => { set(50); this.app.keep({}); });
    bar.addEventListener('keydown', (e) => { const n = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (n) { e.preventDefault(); set(this.s.noteShare + n); this.app.keep({}); } });
  }
  /** The picture is taken by the mouse: it goes where it is let go. */
  lift(e) {
    const { show, page } = this.now;
    let to = null; let ghost = null;
    const move = (m) => {
      if (!ghost && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 6) return;
      if (!ghost) { ghost = this.picked.img.cloneNode(); ghost.className = 'note-ghost'; ghost.removeAttribute('style'); document.body.append(ghost); }
      ghost.style.left = `${m.clientX + 10}px`; ghost.style.top = `${m.clientY + 10}px`;
      const r = show.getBoundingClientRect();
      if (m.clientY < r.top + 30) show.scrollTop -= 14; else if (m.clientY > r.bottom - 30) show.scrollTop += 14;
      const inside = m.clientX > r.left && m.clientX < r.right && m.clientY > r.top - 20 && m.clientY < r.bottom + 20;
      to = inside ? this.gap(m.clientY) : null;
      const p = page.getBoundingClientRect();
      this.hint(to && { x: p.left, y: Math.min(r.bottom - 3, Math.max(r.top, to.y)), w: p.width, h: 3 });
    };
    const end = (m) => { removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); ghost?.remove(); this.hint(null); if (ghost && to && m.type === 'pointerup') this.move(to.line); };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
  /** Something was changed in the right panel. */
  input(e, done) {
    const k = e.target.dataset.note;
    if (!k || !done) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'put') { const d = this.now; if (d.put !== v) { d.put = v; d.touched = Boolean(d.count?.pictures); this.app.keep({ notePictures: v }); this.paint(); } } else if (k === 'noteSync') this.sync(v); else if (k === 'noteSize') { this.app.keep({ noteSize: Math.min(200, Math.max(50, Number(v) || 100)) }); this.mode(); if (this.picked) this.frame(); } else if (this.picked) {
      if (k === 'width') { const p = this.picked.p.width.endsWith('%'); const n = Math.round(Number(v)); if (n > 0) this.dress({ width: p ? `${Math.min(100, n)}%` : String(Math.min(4000, n)) }); } else if (k === 'side') this.dress({ side: v }); else if (k === 'alt') this.dress({ alt: v.trim() });
    }
  }
  sync(on) { this.app.keep({ noteSync: on }); this.app.bar(); this.right(); }

  // ───────────── commands

  /** Answers true when the action was one for a text. */
  async run(act) {
    const at = act.indexOf('-');
    const [a, rest] = at < 0 ? [act, ''] : [act.slice(0, at), act.slice(at + 1)];
    if (!this.now) return false;
    switch (a) {
      case 'nd': await this.deed(rest); break;
      case 'nt': this.cell(rest); break;
      case 'undo': case 'redo': { const { box } = this.now; box.focus({ preventScroll: true }); document.execCommand(a); this.free(); this.preview(); this.caret(); break; }
      case 'save': await this.save(); break;
      case 'saveas': await this.save(true); break;
      case 'close': if (rest) return false; await this.close(); break;
      case 'print': await this.print(); break;
      case 'nhtml': await this.html(); break;
      case 'nmode': { const l = MODES.map((m) => m[0]); this.free(); this.app.keep({ noteMode: rest === 'turn' ? l[(l.indexOf(this.s.noteMode) + 1) % 3] : rest }); this.mode(); this.app.bar(); if (this.s.noteMode === 'show') { this.find(false); this.now.show.focus({ preventScroll: true }); } else this.now.box.focus({ preventScroll: true }); break; }
      case 'nsync': this.sync(!this.s.noteSync); break;
      case 'nline': this.toLine(Number(rest)); break;
      case 'nfind': case 'nreplace': this.find(true, a === 'nreplace'); break;
      case 'nfound': if (rest === 'close') this.find(false); else if (rest === 'one') this.replace(); else if (rest === 'all') this.replaceAll(); else this.next(rest === 'prev' ? -1 : 1); break;
      case 'npic': {
        if (!this.picked) break;
        const [k, v] = rest.split(':');
        if (k === 'side') this.dress({ side: v }); else if (k === 'width') this.dress({ width: v }); else if (k === 'whole') this.dress({ width: '' }); else if (k === 'drop') this.drop(); else this.nudge(k === 'up' ? -1 : 1);
        break;
      }
      case 'npart': { this.now.box.focus(); if (rest === 'all') this.now.box.select(); else document.execCommand(rest); this.caret(); break; }
      case 'nshown': { const r = getSelection(); if (rest === 'all') r.selectAllChildren(this.now.page); else document.execCommand('copy'); break; }
      case 'group': toggle(this.app, rest); this.left(); break;
      default: return false;
    }
    return true;
  }
  menu(id) {
    const m = (act, g, ko, en, key = '', more = {}) => ({ icon: g, label: L(ko, en), key, run: () => this.app.run(act), ...more });
    const at = $(`[data-act="menu-${id}"]`);
    const { s } = this;
    const items = {
      file: () => [m('newnote', 'nfile', '새 Markdown 문서', 'New Markdown document', 'Ctrl+N'), m('new', 'file', '새 도면', 'New drawing'), m('new3', 'cube', '새 3D 모델', 'New 3D model'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S'), m('close', 'close', '닫기', 'Close', 'Ctrl+W'), null, m('nhtml', 'webaddress', 'HTML로 내보내기…', 'Export HTML…'), m('print', 'print', '인쇄…', 'Print…', 'Ctrl+P')],
      edit: () => [m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z'), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y'), null, m('npart-cut', 'tool:clip_cut', '잘라내기', 'Cut', 'Ctrl+X', { disabled: this.sel[0] === this.sel[1] }), m('npart-copy', 'copy', '복사', 'Copy', 'Ctrl+C', { disabled: this.sel[0] === this.sel[1] }), m('npart-all', 'select', '모두 선택', 'Select all', 'Ctrl+A'), null, m('nfind', 'search', '찾기…', 'Find…', 'Ctrl+F'), m('nreplace', 'swap', '바꾸기…', 'Replace…', 'Ctrl+H')],
      view: () => [...MODES.map(([k, g, ko, en]) => m(`nmode-${k}`, g, ko, en, 'F4', { checked: s.noteMode === k })), null, m('nsync', 'nsync', '함께 스크롤', 'Scroll as one', '', { checked: s.noteSync }), null, m('side-left', 'sideleft', '왼쪽 패널', 'Left panel', '', { checked: s.left }), m('side-right', 'sideright', '오른쪽 패널', 'Right panel', '', { checked: s.right })],
      draw: () => [...SETS.map(([, g, ko, en, list]) => ({ icon: g, label: L(ko, en), run: () => showMenu(list.map(([t, i, k, e, key]) => m(`nd-${t}`, i, k, e, key)), at) })), ...(this.inTable() ? [{ icon: 'table', label: L('표 고치기', 'Change the table'), run: () => this.tableMenu(this.inTable(), at) }] : [])],
    }[id];
    if (items) showMenu(items(), at);
    return Boolean(items);
  }
  tableMenu(t, at, td = null) {
    const list = Object.entries(table.DEEDS).filter(([, d]) => d.can?.(t) !== false);
    showMenu([...(td ? [{ icon: 'nedit', label: L('칸 고치기', 'Write in the cell'), run: () => this.write(td) }, null] : []), ...list.map(([id, d]) => ({ icon: d.icon, label: L(d.ko, d.en), checked: id.startsWith('side_') && t.sides[t.col] === id.slice(5), run: () => { if (td) { const w = this.now; const row = Number(td.parentElement.dataset.row); w.box.setSelectionRange(t.from, t.from); d.run(t); this.cells(t); void row; this.preview(); } else this.cell(id); } }))], at, 'two');
  }
  /** Right-clicks on the preview and beside it: only what makes sense there. */
  menuBeside(e) {
    const at = { x: e.clientX, y: e.clientY };
    const m = (act, g, ko, en, key = '', more = {}) => ({ icon: g, label: L(ko, en), key, run: () => this.app.run(act), ...more });
    const tab = e.target.closest('[data-note-id]')?.dataset.noteId;
    if (tab) { showMenu([m(`closenote-${tab}`, 'close', '닫기', 'Close'), m('newnote', 'nfile', '새 Markdown 문서', 'New Markdown document'), m('open', 'open', '열기…', 'Open…')], at); return true; }
    if (this.app.view !== 'note') return false;
    if (e.target.closest('.note-show')) {
      const img = e.target.closest('img[data-at]') ?? (e.target.closest('.pic-box') && this.picked?.img);
      if (img) { this.hold(img); showMenu([...SIDES.map(([v, g, ko, en]) => m(`npic-side:${v}`, g, ko, en, '', { checked: this.picked.p.side === v })), null, m('npic-whole', 'reset', '원래 크기', 'Its real size'), m('npic-up', 'up', '위 문단 앞으로', 'Before the paragraph above'), m('npic-down', 'down', '아래 문단 뒤로', 'After the paragraph below'), null, m('npic-drop', 'trash', '그림 지우기', 'Delete the picture', 'Del')], at); return true; }
      const td = e.target.closest('th, td');
      const t = td && this.tableOf(td);
      if (t) { this.tableMenu(t, at, td); return true; }
      showMenu([...(getSelection().isCollapsed ? [] : [m('nshown-copy', 'copy', '복사', 'Copy', 'Ctrl+C')]), m('nshown-all', 'select', '모두 선택', 'Select all'), null, m('nhtml', 'webaddress', 'HTML로 내보내기…', 'Export HTML…'), m('print', 'print', '인쇄…', 'Print…', 'Ctrl+P')], at);
      return true;
    }
    showMenu([m('newnote', 'nfile', '새 Markdown 문서', 'New Markdown document'), m('open', 'open', '열기…', 'Open…'), m('keys', 'shortcuts', '단축키', 'Shortcuts'), m('settings', 'gear', '설정…', 'Settings…')], at);
    return true;
  }
}
void base64;
