// The Markdown editor: the text over its coloured mirror on the left, how it will look on the right, both
// scrolling as one, with the interface the app expects of every office editor. Pictures have short names in
// the text and their bytes beside it (pictures.js); tables are found and changed in the text (table.js).
// Every change the program makes, and every run of typing, is one undo step.
import * as table from './table.js';
import * as pics from './pictures.js';
import { paint } from './paint.js';
import * as native from '../platform/native.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const SETTINGS_KEY = 'myhanguldocs.markdown';
const DEFAULTS = { mode: 'both', share: 50, sync: true, pictures: 'link' };
export const MODES = ['edit', 'both', 'show'];
export const SIDES = ['', 'left', 'center', 'right'];
export const SIDE_ICONS = { '': 'imageInline', left: 'mdFloatLeft', center: 'objectAlignCenter', right: 'mdFloatRight' };

let settings = null;
/** How the window is divided and how pictures are saved: kept for the next time, shared by every open text. */
export function markdownSettings() {
  if (!settings) { try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }; } catch { settings = { ...DEFAULTS }; } }
  return settings;
}
export function setMarkdownSetting(key, value) {
  markdownSettings()[key] = value;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const strip = (html) => html.replace(/ data-(?:at|task|row)="[^"]*"/g, '');
const parse = (html) => { const box = document.createElement('template'); box.innerHTML = html; return box.content; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const HIGHLIGHTS = globalThis.CSS?.highlights;

export class MarkdownEditor {
  /** `data`: { text, path, sample } — the text as it is in the file, where the file is, whether it is an example. */
  constructor(host, ctx, data = {}) {
    this.type = 'markdown';
    this.ctx = ctx;
    this.path = data.path ?? null;
    this.sample = Boolean(data.sample);
    this.pictures = new pics.Pictures();
    const text = data.text ?? '';
    this.bom = text.startsWith('\ufeff');
    this.crlf = /\r\n/.test(text);
    const got = this.pictures.take(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'));
    /** How the pictures are saved: 'link' (files beside the text) or 'text' (Base64 within it). */
    // A file that names pictures beside it goes on doing so.
    const linked = Boolean(data.path) && /!\[[^\]]*\]\(\s*<?(?!https?:|data:)[^)]|<img\s(?![^>]*src\s*=\s*["']?(?:https?:|data:))/i.test(got.text) && !got.count;
    this.put = got.count ? 'text' : got.named || linked ? 'link' : markdownSettings().pictures;
    /** Whether the user was asked where the pictures go (a file that was opened has its way already). */
    this.asked = Boolean(got.count || got.named || linked);
    this.zoom = 1;
    this.heads = []; this.count = null; this.states = []; this.nexts = []; this.lines = [];
    this.steps = []; this.at = 0;
    this.found = []; this.foundIndex = -1;
    this.picked = null;
    this.changedByHand = false;
    this.el = document.createElement('div');
    this.el.className = 'office-editor md-editor';
    this.el.innerHTML = `<div class="md-edit"><div class="md-sheet"><div class="md-back" aria-hidden="true"></div><textarea spellcheck="false" autocomplete="off" autocapitalize="off"></textarea></div></div><div class="md-split" role="separator" aria-orientation="vertical" tabindex="0"></div><div class="md-show" tabindex="-1"><article class="md"></article></div>`;
    host.append(this.el);
    const $ = (s) => this.el.querySelector(s);
    Object.assign(this, { box: $('textarea'), back: $('.md-back'), edit: $('.md-edit'), sheet: $('.md-sheet'), split: $('.md-split'), show: $('.md-show'), page: $('.md') });
    this.box.value = got.text;
    this.last = got.text;
    this.saved = got.text;
    this.box.setSelectionRange(0, 0);
    this.relabel();
    this.wire();
    this.mode();
    this.colour();
    this.ready = this.preview();
  }

  // ───────────────────────── what the app asks of an editor

  get text() { return this.box.value; }
  get dirty() { return this.changedByHand || this.box.value !== this.saved; }
  set dirty(value) { this.changedByHand = Boolean(value); if (!value) this.saved = this.box.value; }
  /** Saved: the pictures of the text are beside this file from now on. */
  savedAt(path) { this.path = path; this.sample = false; }
  setZoom(zoom) { const n = Number(zoom); this.zoom = clamp(n > 0 ? n : 1, 0.5, 3); this.mode(); if (this.picked) this.frame(); }
  layout() { if (this.el.hidden || !this.el.clientWidth) return; if (this.top) { [this.edit.scrollTop, this.show.scrollTop] = this.top; } if (this.picked) this.frame(); }
  focus() { if (this.el.hidden) return; (markdownSettings().mode === 'show' || this.picked ? this.show : this.box).focus({ preventScroll: true }); }
  destroy() { clearTimeout(this.late); this.watch.disconnect(); this.mark([]); this.pictures.close(); this.el.remove(); }
  selectAll() { if (markdownSettings().mode === 'show') getSelection().selectAllChildren(this.page); else { this.free(); this.box.focus({ preventScroll: true }); this.box.select(); } this.caret(); }
  bytes(format) { return this.ctx.writeFormat(this, format); }

  /** The words of the window in the language of the moment. */
  relabel() {
    this.box.setAttribute('aria-label', t('markdown.text'));
    this.split.setAttribute('aria-label', t('markdown.split'));
    this.page.setAttribute('aria-label', t('markdown.preview'));
    this.page.dataset.hint = t('markdown.empty');
    this.language = lang();
  }
  /** How the window is divided, and how large the letters are. */
  mode() {
    const s = markdownSettings();
    this.el.dataset.mode = s.mode;
    this.el.style.setProperty('--share', `${s.share}%`);
    this.el.style.setProperty('--size', this.zoom);
  }
  setMode(mode) {
    this.free();
    setMarkdownSetting('mode', mode);
    this.mode();
    this.focus();
    this.ctx.refresh(this, 'view');
  }

  // ───────────────────────── undo and redo

  canUndo() { return this.at > 0; }
  canRedo() { return this.at < this.steps.length; }
  undo() { if (!this.canUndo()) return; const s = this.steps[this.at -= 1]; this.turn(s.at, s.now, s.was, s.sel); }
  redo() { if (!this.canRedo()) return; const s = this.steps[this.at]; this.at += 1; this.turn(s.at, s.was, s.now, [s.at + s.now.length, s.at + s.now.length]); }
  turn(at, old, words, sel) {
    this.box.setRangeText(words, at, at + old.length);
    this.box.setSelectionRange(...sel);
    this.last = this.box.value;
    this.free();
    this.written();
    this.reveal(sel[0]);
    return this.preview();
  }
  /** Keeps one step: at `at`, `was` became `now`. Typing goes on in the step before it for a while. */
  keep(at, was, now, sel, typed = false) {
    const time = Date.now();
    const p = this.steps[this.at - 1];
    if (typed && p?.typed && this.at === this.steps.length && time - p.time < 1200 && !/\n/.test(now + was)) {
      if (!was && at === p.at + p.now.length && !/\s\S*$/.test(p.now.slice(1) + (/^\s/.test(now) ? '' : 'x')) ) { p.now += now; p.time = time; return; }
      if (!now && !p.now && at + was.length === p.at) { p.was = was + p.was; p.at = at; p.time = time; return; }
      if (!now && p.now.endsWith(was) && at === p.at + p.now.length - was.length) { p.now = p.now.slice(0, -was.length); p.time = time; return; }
      if (this.composing && at >= p.at && at + was.length <= p.at + p.now.length) { p.now = p.now.slice(0, at - p.at) + now + p.now.slice(at - p.at + was.length); p.time = time; return; }
    }
    this.steps.length = this.at;
    this.steps.push({ at, was, now, sel, typed, time });
    if (this.steps.length > 2000) this.steps.shift();
    this.at = this.steps.length;
  }

  // ───────────────────────── changing the text

  /** Where two texts differ: [from, end in the first, end in the second]. */
  static differ(had, want) {
    let a = 0;
    const least = Math.min(had.length, want.length);
    while (a < least && had[a] === want[a]) a += 1;
    if (/[\ud800-\udbff]/.test(had[a - 1] ?? '')) a -= 1;
    let z = 0;
    while (z < least - a && had[had.length - 1 - z] === want[want.length - 1 - z]) z += 1;
    if (z && /[\udc00-\udfff]/.test(had[had.length - z] ?? '')) z -= 1;
    return [a, had.length - z, want.length - z];
  }
  /** Puts a text in place of a part, as one step; `a`…`b` is selected then. */
  put_(from, to, words, a = from + words.length, b = a) {
    const { box } = this;
    const was = box.value.slice(from, to);
    if (was !== words) {
      const sel = [box.selectionStart, box.selectionEnd];
      box.setRangeText(words, from, to);
      this.last = box.value;
      this.keep(from, was, words, sel);
      this.written();
    }
    box.setSelectionRange(a, b);
    if (markdownSettings().mode !== 'show' && !this.picked) box.focus({ preventScroll: true });
    this.reveal(a);
    this.caret();
  }
  /** The whole text as it shall be: only what differs is replaced. */
  swap(want, sel = null) {
    const [a, z, y] = MarkdownEditor.differ(this.box.value, want);
    const [s, e] = sel ?? [y, y];
    this.put_(a, z, want.slice(a, y), s, e);
  }
  /** Another version of the text in its place, as one step. */
  restore(text) { this.free(); this.swap(this.pictures.take(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')).text); return this.preview(); }
  get sel() { return [this.box.selectionStart, this.box.selectionEnd]; }
  get selected() { return this.box.value.slice(...this.sel); }
  /** Words in place of the selection (dictation, the assistant, characters). */
  say(words) { this.put_(...this.sel, words); }

  /** Signs around what is selected; the same signs again take them away. */
  around(sign, end = sign, blank = t('markdown.blank')) {
    const text = this.box.value; let [a, b] = this.sel;
    while (b > a && /\s/.test(text[b - 1])) b -= 1;
    while (a < b && /\s/.test(text[a])) a += 1;
    const [n, m] = [sign.length, end.length];
    // (One star is a sign of its own only where there is not another one beside it, or there are three.)
    const solid = (x, y) => text.slice(x - n, x) === sign && text.slice(y, y + m) === end && (sign !== '*' || text[x - 2] !== '*' || text[x - 3] === '*');
    if (solid(a, b)) { this.put_(a - n, b + m, text.slice(a, b), a - n, b - n); return; }
    if (b - a >= n + m && text.slice(a, a + n) === sign && text.slice(b - m, b) === end && (sign !== '*' || text[a + 1] !== '*')) { this.put_(a, b, text.slice(a + n, b - m), a, b - n - m); return; }
    const words = text.slice(a, b) || blank;
    this.put_(a, b, sign + words + end, a + n, a + n + words.length);
  }
  /** Whether the selection stands within such signs (for the buttons that stay lit). */
  within(sign, end = sign) {
    const text = this.box.value; const [a, b] = this.sel;
    const from = text.lastIndexOf('\n', a - 1) + 1; const stop = text.indexOf('\n', b);
    const before = text.slice(from, a); const after = text.slice(b, stop < 0 ? text.length : stop);
    if (sign === '*') { const one = (s) => s.replace(/\*\*/g, '').split('*').length - 1; return one(before) % 2 === 1 && one(after) > 0; }
    if (sign === end) return (before.split(sign).length - 1) % 2 === 1 && after.includes(end);
    return before.lastIndexOf(sign) > before.lastIndexOf(end) && after.includes(end);
  }
  /** The lines of the selection, changed as a list. */
  each(change) {
    const text = this.box.value; const [a, b] = this.sel;
    const from = text.lastIndexOf('\n', a - 1) + 1;
    const z = text.indexOf('\n', b > a && text[b - 1] === '\n' ? b - 1 : b);
    const to = z < 0 ? text.length : z;
    const out = change(text.slice(from, to).split('\n')).join('\n');
    if (a === b) this.put_(from, to, out, Math.max(from, from + out.length - (to - a))); else this.put_(from, to, out, from, from + out.length);
  }
  /** A block of its own, with empty lines around it. `sel`: what is selected within it. */
  block(words, sel = [words.length, words.length]) {
    const text = this.box.value;
    let [, b] = this.sel;
    let a = b;
    // From the middle of a line on to its end, unless that line is empty.
    if (text.slice(text.lastIndexOf('\n', a - 1) + 1, a).trim()) { const z = text.indexOf('\n', b); a = b = z < 0 ? text.length : z; }
    const [before, after] = [text.slice(0, a), text.slice(b)];
    const lead = !before.trim() ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const tail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? (after === '\n' ? '' : '\n') : '\n\n';
    const from = a + lead.length;
    this.put_(a, b, lead + words + tail, from + sel[0], from + sel[1]);
  }
  /** What kind of line the caret is in: h1…h6, ul, ol, task, quote, fence or para. */
  lineKind() {
    const text = this.box.value; const [a] = this.sel;
    if (this.fenced(a)) return 'fence';
    const line = text.slice(text.lastIndexOf('\n', a - 1) + 1).split('\n')[0];
    const h = /^ {0,3}(#{1,6})(?:\s|$)/.exec(line);
    if (h) return `h${h[1].length}`;
    if (/^\s*[-*+] \[[ xX]\] /.test(line)) return 'task';
    if (/^\s*[-*+] /.test(line)) return 'ul';
    if (/^\s*\d+[.)] /.test(line)) return 'ol';
    return /^\s*>/.test(line) ? 'quote' : 'para';
  }
  /** Makes the lines of the selection a heading, a list, a quotation …; the same again makes them plain. */
  lineAs(kind) {
    const LIST = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/;
    const list = (sign, own) => this.each((l) => { const full = l.filter((x) => x.trim()); const on = full.length && full.every((x) => own.test(x)); let n = 0; return l.map((x) => (!x.trim() && l.length > 1 ? x : on ? x.replace(LIST, '$1') : x.replace(LIST, (_, s) => s + sign(n += 1)))); });
    if (/^h[1-6]$/.test(kind)) { const n = Number(kind[1]); this.each((l) => l.map((x) => { const m = /^(#{1,6})\s+/.exec(x); const words = x.replace(/^#{1,6}\s+/, ''); return m?.[1].length === n ? words : `${'#'.repeat(n)} ${words}`; })); return; }
    if (kind === 'para') this.each((l) => l.map((x) => x.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/, '')));
    if (kind === 'ul') list(() => '- ', /^\s*[-*+] (?!\[[ xX]\] )/);
    if (kind === 'ol') list((n) => `${n}. `, /^\s*\d+[.)] /);
    if (kind === 'task') list(() => '- [ ] ', /^\s*[-*+] \[[ xX]\] /);
    if (kind === 'quote') this.each((l) => (l.every((x) => /^\s*>/.test(x)) ? l.map((x) => x.replace(/^\s*>\s?/, '')) : l.map((x) => `> ${x}`)));
    if (kind === 'indent') this.each((l) => l.map((x) => (x ? `  ${x}` : x)));
    if (kind === 'outdent') this.each((l) => l.map((x) => x.replace(/^(\t| {1,2})/, '')));
  }
  /** The selection within a listing, a box or a part that folds; without one, an example of it. */
  wrap(kind) {
    const words = this.selected; const [a, b] = this.sel;
    if (kind === 'fence') { if (words) this.put_(a, b, `\`\`\`\n${words.replace(/\n$/, '')}\n\`\`\``, a + 3); else this.block('```\n\n```', [4, 4]); }
    const box = { hint: 'NOTE', tip: 'TIP', important: 'IMPORTANT', warning: 'WARNING', caution: 'CAUTION' }[kind];
    if (box) { const w = words || t('markdown.hintWords'); const n = box.length + 8; if (words) this.put_(a, b, `> [!${box}]\n> ${w.replace(/\n/g, '\n> ')}`); else this.block(`> [!${box}]\n> ${w}`, [n, n + w.length]); }
    if (kind === 'define') { const w = words || t('markdown.defineTerm'); this.block(`${w}\n: ${t('markdown.defineWords')}`, [w.length + 3, w.length + 3 + t('markdown.defineWords').length]); }
    if (kind === 'details') { const title = t('markdown.foldTitle'); this.block(`<details>\n<summary>${title}</summary>\n\n${words || t('markdown.foldWords')}\n\n</details>`, [19, 19 + title.length]); }
    if (kind === 'comment') this.around('<!-- ', ' -->', t('markdown.commentWords'));
  }
  footnote() {
    const text = this.box.value; const [, b] = this.sel;
    let n = 1; while (text.includes(`[^${n}]`)) n += 1;
    const words = t('markdown.noteWords');
    const want = `${text.slice(0, b)}[^${n}]${text.slice(b).replace(/\s*$/, '')}${/\n\[\^[^\]]+\]:[^\n]*\s*$/.test(text) ? '\n' : '\n\n'}[^${n}]: ${words}\n`;
    this.swap(want, [want.length - words.length - 1, want.length - 1]);
  }
  /** The headings as a list of links, where the caret is. */
  async contents() {
    const { heads } = await this.ask(this.box.value);
    const list = heads.filter(([n]) => n > 1 && n < 5);
    const from = list.length ? list : heads;
    if (!from.length) return false;
    const least = Math.min(...from.map(([n]) => n));
    this.block(from.map(([n, words, id]) => `${'  '.repeat(n - least)}- [${words.replace(/([\][])/g, '\\$1')}](#${id})`).join('\n'));
    return true;
  }
  link(words, to) {
    const u = /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(to) && !/\.(md|markdown|txt|html?)$/i.test(to) ? `https://${to}` : to;
    this.say(`[${(words || to).replace(/([\][])/g, '\\$1')}](${/[\s()]/.test(u) ? `<${u}>` : u})`);
  }

  // ───────────────────────── tables

  inTable() { return table.find(this.box.value, this.box.selectionStart); }
  /** Something done to the table around the caret, or to `at` (a table found before). */
  cell(id, at = null) {
    const found = at ?? this.inTable();
    const deed = table.DEEDS[id];
    if (!found || !deed || deed.can?.(found) === false) return false;
    deed.run(found);
    this.cells(found);
    return true;
  }
  /** Writes a table back, its cell in use selected. */
  cells(found) {
    const w = table.write(found);
    const [a, b] = w.cells[found.row][found.col];
    this.swap(this.box.value.slice(0, found.from) + w.text + this.box.value.slice(found.to), [found.from + a, found.from + b]);
  }
  newTable(cols, rows) {
    const w = table.write(table.blank(cols, rows, (n) => t('markdown.head', { n })));
    this.block(w.text, w.cells[0][0]);
  }
  /** A table of these rows (the first is the head). */
  putRows(rows) {
    const cols = Math.max(0, ...rows.map((r) => r.length));
    if (!cols) return false;
    const cell = (c) => String(c ?? '').trim().replace(/\\?\|/g, '\\|').replace(/\s*\n\s*/g, '<br>');
    const all = rows.map((r) => Array.from({ length: cols }, (_, i) => cell(r[i])));
    this.block(table.write({ rows: all, sides: all[0].map((_, j) => (all.length > 1 && all.slice(1).every((r) => /^[-+]?[\d.,]*%?$/.test(r[j])) && all.slice(1).some((r) => r[j]) ? 'right' : '')) }).text);
    return true;
  }
  dropTable(at = null) {
    const found = at ?? this.inTable();
    if (!found) return;
    const text = this.box.value;
    const before = text.slice(0, found.from).replace(/\n+$/, ''); const after = text.slice(found.to).replace(/^\n+/, '');
    this.swap(`${before}${before && after ? '\n\n' : ''}${after || (before ? '\n' : '')}`, [before.length, before.length]);
  }

  // ───────────────────────── keys

  typed(event) {
    if (event.isComposing || event.keyCode === 229) return;
    const text = this.box.value; const [a, b] = this.sel;
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const g = table.find(text, a);
      if (g) {
        const wide = g.sides.length;
        const n = Math.max(0, g.row * wide + g.col + (event.shiftKey ? -1 : 1));
        if (n >= g.rows.length * wide) g.rows.push(g.sides.map(() => ''));
        [g.row, g.col] = [Math.floor(n / wide), n % wide];
        this.cells(g);
      } else if (event.shiftKey) this.lineAs('outdent');
      else if ((a !== b && text.slice(a, b).includes('\n')) || /^\s*(?:[-*+]|\d+[.)]) /.test(text.slice(text.lastIndexOf('\n', a - 1) + 1))) this.lineAs('indent');
      else this.put_(a, b, '  ');
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && a === b) {
      const from = text.lastIndexOf('\n', a - 1) + 1;
      const line = text.slice(from, a);
      const m = /^(\s*(?:>\s?)*)(?:([-*+]) (\[[ xX]\] )?|(\d+)([.)]) )?/.exec(line);
      if (!m[0].trim() || this.fenced(a)) return;
      event.preventDefault();
      // Enter on an entry without words ends the list.
      if (line === m[0] && !text.slice(a).split('\n')[0].trim()) { this.put_(from, a, ''); return; }
      this.put_(a, b, `\n${m[1]}${m[2] ? `${m[2]} ${m[3] ? '[ ] ' : ''}` : m[4] ? `${Number(m[4]) + 1}${m[5]} ` : ''}`);
    }
  }
  fenced(at) { return Boolean(this.states[this.lineAt(at)]); }
  lineAt(at) { let n = 0; for (let i = this.box.value.indexOf('\n'); i >= 0 && i < at; i = this.box.value.indexOf('\n', i + 1)) n += 1; return n; }
  startOf(line) { return line >= this.lines.length ? this.box.value.length : this.lines.slice(0, line).reduce((s, l) => s + l.length + 1, 0); }
  onKey(event) {
    const ctrl = event.ctrlKey || event.metaKey;
    const k = event.key.toLowerCase();
    if (event.target.isContentEditable) return;
    // The field's own undo knows nothing of what the program changed.
    if (ctrl && !event.altKey && (k === 'z' || k === 'y')) { event.preventDefault(); event.stopPropagation(); if (k === 'y' || event.shiftKey) this.redo(); else this.undo(); return; }
    if (event.key === 'Escape' && this.picked) { event.preventDefault(); event.stopPropagation(); this.free(); this.box.focus({ preventScroll: true }); return; }
    if (this.picked && event.target !== this.box && !ctrl) {
      const deed = { Delete: () => this.drop(), Backspace: () => this.drop(), ArrowUp: () => this.nudge(-1), ArrowDown: () => this.nudge(1) }[event.key];
      if (deed) { event.preventDefault(); event.stopPropagation(); deed(); }
      return;
    }
    if (event.target === this.box) this.typed(event);
  }

  // ───────────────────────── what is seen

  /** Colours behind the letters; only lines that changed are made anew. */
  colour() {
    const l = this.box.value.split('\n');
    const had = this.lines;
    let a = 0;
    while (a < l.length && a < had.length && l[a] === had[a]) a += 1;
    let z = 0;
    while (z < l.length - a && z < had.length - a && l[l.length - 1 - z] === had[had.length - 1 - z]) z += 1;
    const kids = this.back.children;
    for (let i = had.length - z - 1; i >= a; i -= 1) kids[i].remove();
    const stop = kids[a] ?? null;
    const states = [...this.states.slice(0, a), ...Array(l.length - a - z).fill(''), ...this.states.slice(had.length - z)];
    const nexts = [...this.nexts.slice(0, a), ...Array(l.length - a - z).fill(''), ...this.nexts.slice(had.length - z)];
    let state = a ? this.nexts[a - 1] : '';
    const one = (i) => { states[i] = state; const [html, on] = paint(l[i], state); state = nexts[i] = on; return html || '<br>'; };
    const make = document.createDocumentFragment();
    let i = a;
    for (; i < l.length - z; i += 1) { const x = document.createElement('div'); x.innerHTML = one(i); make.append(x); }
    this.back.insertBefore(make, stop);
    // A fence that opens or closes colours what follows, up to where it is as it was.
    for (; i < l.length && states[i] !== state; i += 1) kids[i].innerHTML = one(i);
    Object.assign(this, { lines: l, states, nexts });
    this.back.style.setProperty('--digits', `${Math.max(2, String(l.length).length)}ch`);
  }
  ask(text, plain = false) { return this.ctx.core('markdownView', { text, plain, lang: lang() }); }
  /** The preview of the text as it is now; blocks that look the same stay, so that nothing flickers. */
  preview() {
    clearTimeout(this.late); this.late = 0;
    // One after the other: an answer that comes late must not cover a newer one.
    this.drawing = (this.drawing ?? Promise.resolve()).then(() => this.drawPreview()).catch((error) => this.ctx.showError?.(error));
    return this.drawing;
  }
  async drawPreview() {
    const text = this.box.value;
    if (this.shown === text && this.language === lang() && this.heads.length + this.page.childElementCount) return;
    if (this.page.querySelector('[contenteditable]')) return;
    if (this.language !== lang()) { this.relabel(); for (const x of this.page.children) x.look = null; }
    const r = await this.ask(text);
    if (this.box.value !== text) return; // (the next one is on its way)
    const picked = this.picked?.n;
    this.shown = text; this.heads = r.heads; this.count = r.count; this.ctx.counted?.();
    const fresh = [...parse(r.html).children];
    const had = [...this.page.children];
    const looks = fresh.map((x) => strip(x.innerHTML));
    let a = 0;
    while (a < fresh.length && a < had.length && had[a].look === looks[a]) a += 1;
    let z = 0;
    while (z < fresh.length - a && z < had.length - a && had[had.length - 1 - z].look === looks[fresh.length - 1 - z]) z += 1;
    const same = (old, now) => {
      for (const k of ['line', 'last']) old.dataset[k] = now.dataset[k];
      for (const k of ['at', 'task', 'row']) { const [o, n] = [old, now].map((x) => x.querySelectorAll(`[data-${k}]`)); o.forEach((x, i) => { x.dataset[k] = n[i].dataset[k]; }); }
      // A box the user ticked shows what the text says.
      const [o, n] = [old, now].map((x) => x.querySelectorAll('[data-task]')); o.forEach((x, i) => { x.checked = n[i].checked; });
    };
    for (let i = 0; i < a; i += 1) same(had[i], fresh[i]);
    for (let i = 1; i <= z; i += 1) same(had[had.length - i], fresh[fresh.length - i]);
    const stop = had[had.length - z] ?? null;
    for (const x of had.slice(a, had.length - z)) x.remove();
    fresh.slice(a, fresh.length - z).forEach((x, i) => { x.look = looks[a + i]; for (const p of x.querySelectorAll('img')) this.fill(p); this.page.insertBefore(x, stop); });
    this.page.classList.toggle('blank', !fresh.length);
    if (picked !== undefined && this.picked) { const i = this.page.querySelectorAll('img')[picked]; if (i) this.hold(i); else this.free(); }
    this.ctx.refresh(this, 'preview');
  }
  /** Fetches the bytes of a picture that is only named. */
  load() {
    return async (name) => {
      if (this.sample) { const r = await fetch(name); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; }
      if (!native.desktop || !this.path) return null;
      const far = /^([\\/]|[a-z]:)/i.test(name);
      return (await native.openBytes({ path: far ? name : `${native.dirOf(this.path)}/${name}` }, "picture")).bytes;
    };
  }
  async fill(img) {
    const { src } = img.dataset;
    img.draggable = false;
    img.onload = () => { if (this.picked?.img === img) this.frame(); };
    // What the text says of it, apart from what is shown while it is not found (that is never written into the text).
    img.given ??= { alt: img.getAttribute('alt') ?? '', title: img.title };
    const lost = () => { img.classList.add('missing'); img.title = t('markdown.lost', { name: src.slice(0, 200) }); if (!img.alt) img.alt = src.slice(0, 80); };
    if (pics.onWeb(src) || pics.inText(src)) { img.onerror = lost; img.src = src; return; }
    // (It may have come from elsewhere while its file was looked for in vain.)
    const p = await this.pictures.get(pics.plain(src), this.load()) ?? this.pictures.all.get(pics.plain(src));
    if (p) { img.classList.remove('missing'); img.alt = img.given.alt; img.title = img.given.title; img.src = p.url; } else lost();
  }
  later() {
    clearTimeout(this.late);
    // A long text is shown a little later, so that typing never waits for it.
    this.late = setTimeout(() => this.preview(), this.box.value.length > 200000 ? 400 : 60);
  }
  written() {
    this.colour();
    this.later();
    if (this.found.length) this.mark([]);
    this.ctx.changed(this);
  }
  caret() {
    if (this.waiting) return;
    this.waiting = requestAnimationFrame(() => {
      this.waiting = 0;
      const g = this.inTable();
      const key = g ? `${g.row > 0}${g.row > 1}${g.row < g.rows.length - 1}${g.col > 0}${g.col < g.sides.length - 1}${g.sides[g.col]}` : '';
      const moved = key !== this.tableKey;
      this.tableKey = key;
      this.ctx.refresh(this, moved ? 'cell' : 'caret');
    });
  }

  // ───────────────────────── both sides move together

  /** Pairs of heights that belong together: in the text, in the preview. */
  pairs() {
    const out = [[0, 0]];
    for (const x of this.page.children) { const l = this.back.children[Number(x.dataset.line)]; if (l && l.offsetTop > out.at(-1)[0]) out.push([l.offsetTop, x.offsetTop - (x.offsetParent === this.page ? 0 : this.page.offsetTop)]); }
    out.push([Math.max(out.at(-1)[0] + 1, this.sheet.offsetHeight), this.page.offsetHeight]);
    return out;
  }
  along(from) {
    const s = markdownSettings();
    if (!s.sync || s.mode !== 'both' || this.lead !== from) return;
    const [a, b] = from === 'edit' ? [this.edit, this.show] : [this.show, this.edit];
    const [i, j] = from === 'edit' ? [0, 1] : [1, 0];
    if (a.scrollTop <= 0) { b.scrollTop = 0; return; }
    if (a.scrollTop >= a.scrollHeight - a.clientHeight - 1) { b.scrollTop = b.scrollHeight; return; }
    const p = this.pairs();
    const n = Math.max(1, p.findIndex((x) => x[i] > a.scrollTop));
    const [u, v] = [p[n - 1], p[n]];
    b.scrollTop = u[j] + ((a.scrollTop - u[i]) / Math.max(1, v[i] - u[i])) * (v[j] - u[j]);
  }
  /** Goes to a line of the text, on both sides. */
  toLine(n) {
    const at = this.startOf(n);
    const { mode } = markdownSettings();
    this.free();
    if (mode !== 'show') { this.box.focus({ preventScroll: true }); this.box.setSelectionRange(at, at); this.lead = 'edit'; this.edit.scrollTop = (this.back.children[n]?.offsetTop ?? 0) - 8; }
    const block = [...this.page.children].findLast((x) => Number(x.dataset.line) <= n);
    const head = this.heads.find((h) => h[3] === n);
    const el = head ? this.page.querySelector(`[id="${CSS.escape(head[2])}"]`) ?? block : block;
    if (el && mode !== 'edit') this.show.scrollTop += el.getBoundingClientRect().top - this.show.getBoundingClientRect().top - 12;
    this.caret();
  }
  /** Brings a place of the text into sight. */
  reveal(at) {
    if (markdownSettings().mode === 'show') return;
    const l = this.back.children[this.lineAt(at)];
    if (!l) return;
    const { scrollTop: top, clientHeight: h } = this.edit;
    if (l.offsetTop < top || l.offsetTop + Math.min(l.offsetHeight, h) > top + h) { this.lead = 'edit'; this.edit.scrollTop = l.offsetTop - h / 3; }
  }

  // ───────────────────────── finding

  search(query, { caseSensitive = false, wholeWord = false } = {}) {
    const list = [];
    if (query) {
      const words = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${words}(?![\\p{L}\\p{N}_])` : words, caseSensitive ? 'gu' : 'giu');
      for (const m of this.box.value.matchAll(re)) { list.push([m.index, m.index + m[0].length]); if (list.length >= 5000) break; }
    }
    this.mark(list);
    if (list.length) { const n = list.findIndex((r) => r[0] >= this.sel[0]); this.showFound(n < 0 ? 0 : n); }
    return list;
  }
  showFound(n) {
    if (!this.found.length) return;
    this.foundIndex = (n + this.found.length) % this.found.length;
    if (markdownSettings().mode === 'show') this.setMode('both');
    const r = this.found[this.foundIndex];
    this.free();
    this.box.focus({ preventScroll: true });
    this.box.setSelectionRange(...r);
    this.reveal(r[0]);
    this.mark(this.found);
    this.caret();
  }
  replaceAll(words) {
    const n = this.found.length;
    if (!n) return 0;
    const text = this.box.value;
    let out = ''; let at = 0;
    for (const [a, b] of this.found) { out += text.slice(at, a) + words; at = b; }
    this.swap(out + text.slice(at));
    return n;
  }
  mark(list) {
    this.found = list;
    if (!list.length) this.foundIndex = -1;
    if (!HIGHLIGHTS) return;
    const some = list.slice(0, 1000).map((r) => this.range(...r)).filter(Boolean);
    if (some.length) HIGHLIGHTS.set('md-found', new Highlight(...some)); else HIGHLIGHTS.delete('md-found');
    const now = list[this.foundIndex] && this.range(...list[this.foundIndex]);
    if (now) HIGHLIGHTS.set('md-now', new Highlight(now)); else HIGHLIGHTS.delete('md-now');
  }
  /** The letters behind the text from `a` to `b`. */
  range(a, b) {
    if (this.starts?.of !== this.lines) { let s = 0; this.starts = this.lines.map((l) => { const x = s; s += l.length + 1; return x; }); this.starts.of = this.lines; }
    const spot = (at) => {
      const n = this.starts.findLastIndex((x) => x <= at);
      let left = at - this.starts[n];
      const walk = document.createTreeWalker(this.back.children[n], NodeFilter.SHOW_TEXT);
      let node = null;
      while (walk.nextNode()) { node = walk.currentNode; if (left <= node.length) return [node, left]; left -= node.length; }
      return node ? [node, node.length] : [this.back.children[n], 0];
    };
    const r = new Range(); r.setStart(...spot(a)); r.setEnd(...spot(b)); return r;
  }

  // ───────────────────────── pictures

  /** The pictures the text names: [{ from, end, src }]. */
  async spots(text = this.box.value) { return [...parse((await this.ask(text)).html).querySelectorAll('img[data-at]')].map((i) => { const [from, end] = i.dataset.at.split(',').map(Number); return { from, end, src: i.dataset.src }; }); }
  /** The text with every picture that is at hand written into it; `named`: each keeps its name (for a copy kept aside). */
  async whole(named = false) {
    if (!/!\[|<img/i.test(this.box.value)) return this.box.value;
    const spots = await this.spots();
    for (const { src } of spots) if (!pics.onWeb(src) && !pics.inText(src)) await this.pictures.get(pics.plain(src), this.load());
    return pics.redirect(this.box.value, spots, (src) => { const name = pics.plain(src); const p = this.pictures.all.get(name); return p ? pics.asData(p, named ? name : '') : null; });
  }
  /** The pictures that are not of the web: name → { bytes, type }, or null when it is not there. */
  async named() {
    const out = new Map();
    for (const { src } of await this.spots()) { const n = pics.plain(src); if (!pics.onWeb(src) && !pics.inText(src) && !out.has(n)) out.set(n, await this.pictures.get(n, this.load())); }
    return out;
  }
  /** The page as HTML that stands alone (printing, web pages, the clipboard). */
  async standing(text = this.box.value) {
    const { html, heads } = await this.ask(text, true);
    const box = document.createElement('div');
    box.append(parse(html));
    for (const i of box.querySelectorAll('img')) {
      const { src } = i.dataset; delete i.dataset.src;
      if (pics.onWeb(src) || pics.inText(src)) { i.setAttribute('src', src); continue; }
      const p = await this.pictures.get(pics.plain(src), this.load());
      if (p) i.setAttribute('src', pics.asData(p)); else i.replaceWith(`[${i.alt || src}]`);
    }
    return { html: box.innerHTML, heads };
  }

  /** Puts pictures ({ name, bytes, type }) in. `where`: { at } a place in the text, { before } a line a new block goes in front of; nothing: the caret. */
  async bring(files, where = null) {
    const names = [];
    for (const f of files) {
      const file = f.name || t('markdown.picture');
      // A picture the text already names and nobody found: this is it.
      const lost = [...this.page.querySelectorAll('img.missing')].map((x) => pics.plain(x.dataset.src)).find((n) => n.split(/[\\/]/).pop() === file);
      if (lost) {
        this.pictures.keep(lost, f.bytes, f.type); this.changedByHand = true;
        for (const x of this.page.querySelectorAll('img')) if (pics.plain(x.dataset.src) === lost) this.fill(x);
        this.ctx.notify('success', t('markdown.foundAgain', { name: file }));
        this.ctx.changed(this);
        continue;
      }
      names.push([this.pictures.add(f.bytes, f.type, file, this.box.value), file.replace(/\.\w+$/, '')]);
    }
    if (!names.length) return true;
    this.free();
    // In a table a picture stands in its cell.
    const cell = where?.cell ?? (where?.before === undefined ? table.find(this.box.value, where?.at ?? this.box.selectionStart) : null);
    const words = names.map(([src, alt]) => pics.words({ src, alt: alt.replace(/\|/g, ' ') })).join(cell ? ' ' : '\n\n');
    if (cell) { const r = cell.rows[cell.row]; r[cell.col] = `${r[cell.col]} ${words}`.trim(); this.cells(cell); }
    else if (where?.before !== undefined) this.swap(this.insert(this.box.value, this.startOf(where.before), words).text);
    else {
      if (where) this.box.setSelectionRange(where.at, where.at);
      const text = this.box.value; const [a, b] = this.sel;
      const [before, after] = [text.slice(text.lastIndexOf('\n', a - 1) + 1, a), text.slice(b).split('\n')[0]];
      // Among the words of a line it is one of them; at an end of the line it comes under it.
      if (names.length === 1 && before.trim() && (after.trim() || /\s$/.test(before))) this.put_(a, b, words); else this.block(words);
    }
    await this.preview();
    const n = [...this.page.querySelectorAll('img')].findLast((i) => pics.plain(i.dataset.src) === names.at(-1)[0]);
    if (n && markdownSettings().mode !== 'edit') { this.hold(n); n.scrollIntoView({ block: 'nearest' }); }
    return true;
  }
  /** A picture as a data URL (screen captures, diagrams, the clipboard). */
  insertPicture(url, name = '') {
    if (pics.onWeb(url)) { this.say(pics.words({ src: url, alt: name })); return this.preview(); }
    const p = pics.ofData(url);
    return p ? this.bring([{ ...p, name: name || t('markdown.picture') }]) : false;
  }
  /** Files let go over the window at { x, y }: into the text or between two paragraphs of the preview. */
  bringAt(files, at) {
    const over = at && this.below(at.x, at.y);
    this.hint(null);
    const td = over && this.cellAt(over);
    if (td) { const cell = this.tableOf(td); if (cell) return this.bring(files, { cell }); }
    return this.bring(files, over && this.show.contains(over) ? { before: this.gap(at.y).line } : over && this.edit.contains(over) ? { at: this.under(at.x, at.y) } : null);
  }
  /** The cell of a table of the text (not of one written in HTML) an element of the preview lies in. */
  cellAt(el) { const td = el.closest?.('td, th'); return td && this.page.contains(td) && td.parentElement.dataset.row !== undefined ? td : null; }
  /** What lies at a place of the window; the frame of a picture and its buttons do not count. */
  below(x, y) { return document.elementsFromPoint(x, y).find((el) => !el.closest('.md-frame, .md-drop, .md-ghost')) ?? null; }
  /** Shows where something let go at this place of the window will come to lie. */
  pointing(x, y) {
    const over = this.below(x, y);
    const td = over && this.cellAt(over);
    if (td) { const r = td.getBoundingClientRect(); this.hint({ x: r.left, y: r.top, w: r.width, h: r.height }, true); return; }
    if (over && this.show.contains(over)) { const r = this.page.getBoundingClientRect(); this.hint({ x: r.left, y: this.gap(y).y, w: r.width, h: 3 }); } else if (over && this.edit.contains(over)) {
      const at = this.under(x, y);
      const r = this.range(at, at).getBoundingClientRect(); const l = this.back.children[this.lineAt(at)].getBoundingClientRect();
      this.hint({ x: r.height ? r.left : l.left, y: r.height ? r.top : l.top, w: 2, h: r.height || 20 });
    } else this.hint(null);
  }
  /** A block put in front of the line that begins at `at`. */
  insert(text, at, words) {
    const [before, after] = [text.slice(0, at).replace(/\n+$/, ''), text.slice(at).replace(/^\n+/, '')];
    const lead = before ? `${before}\n\n` : '';
    return { text: `${lead}${words}\n${after ? `\n${after}` : ''}`, at: lead.length };
  }
  /** Selects a picture of the preview. */
  hold(img) {
    const [from, end] = img.dataset.at.split(',').map(Number);
    const x = pics.extent(this.box.value, from, end);
    const side = x.side ?? (['left', 'right', 'center'].find((s) => img.classList.contains(`pic-${s}`)) ?? '');
    const p = { src: img.dataset.src, alt: img.given?.alt ?? img.getAttribute('alt') ?? '', title: img.given?.title ?? img.title, width: img.style.width.replace(/px$/, ''), side };
    this.picked = { img, from, end, x, p, n: [...this.page.querySelectorAll('img')].indexOf(img) };
    if (!this.framed) {
      this.framed = document.createElement('div');
      this.framed.className = 'md-frame';
      this.framed.innerHTML = '<i data-grip="nw"></i><i data-grip="ne"></i><i data-grip="sw"></i><i data-grip="se"></i><i data-grip="e"></i><i data-grip="w"></i><output></output><div class="md-frame-bar"></div>';
      this.framed.addEventListener('pointerdown', (event) => { const g = event.target.closest('[data-grip]'); if (g) this.stretch(event, g.dataset.grip); });
    }
    const button = (act, glyph, label, on = false, words = '') => `<button type="button" class="icon-button ${on ? 'active' : ''} ${words ? 'words' : ''}" data-md="${act}" aria-pressed="${on}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${words || icon(glyph)}</button>`;
    const line = '<i class="line" aria-hidden="true"></i>';
    const sides = this.cellAt(img) ? SIDES.filter((v) => v !== 'center') : SIDES;
    this.framed.querySelector('.md-frame-bar').innerHTML = `${sides.map((v) => button(`side:${v}`, SIDE_ICONS[v], t(`markdown.side.${v || 'inline'}`), v === side)).join('')}${line}${[25, 50, 75, 100].map((n) => button(`width:${n}%`, '', t('markdown.wide', { n }), p.width === `${n}%`, `${n}%`)).join('')}${button('whole', 'resetSize', t('markdown.cmd.picWhole'), !p.width)}${line}${button('up', 'moveUp', t('markdown.cmd.picUp'))}${button('down', 'moveDown', t('markdown.cmd.picDown'))}${button('drop', 'trash', t('markdown.cmd.picDrop'))}`;
    this.show.append(this.framed);
    // The keys mean the picture now, not the text.
    if (document.activeElement === this.box) this.show.focus({ preventScroll: true });
    this.frame();
    this.ctx.refresh(this, 'object');
  }
  free() { if (!this.picked) return; this.picked = null; this.framed.remove(); this.ctx.refresh(this, 'object'); }
  /** The frame lies on the picture. */
  frame() {
    const { img } = this.picked;
    const { show } = this;
    const [r, s] = [img.getBoundingClientRect(), show.getBoundingClientRect()];
    // (The program may be shown larger as a whole: its own pixels are counted then.)
    const k = s.width / show.offsetWidth || 1;
    const [left, top, width, height] = [(r.left - s.left) / k + show.scrollLeft, (r.top - s.top) / k + show.scrollTop, r.width / k, r.height / k];
    Object.assign(this.framed.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    const bar = this.framed.querySelector('.md-frame-bar');
    // The row of buttons stays within the preview.
    bar.style.maxWidth = `${show.clientWidth - 8}px`;
    const w = bar.offsetWidth;
    const x = left - show.scrollLeft;
    Object.assign(bar.style, { left: `${Math.max(4 - x, Math.min((width - w) / 2, show.clientWidth - 4 - w - x))}px`, bottom: 'auto', top: `${this.beside(top - show.scrollTop, height, bar.offsetHeight + 16)}px` });
  }
  /** Where the row of buttons lies: over the picture, else under it, else within it, always in sight. */
  beside(top, height, tall) {
    const high = this.show.clientHeight;
    if (top >= tall) return -tall;
    return top + height + tall <= high ? height : Math.min(Math.max(0, -top), Math.max(0, height - tall));
  }
  /** Writes the picture that is selected anew: another size, side or words. */
  dress(change) {
    const { p, x, from, end } = this.picked;
    const text = this.box.value;
    const q = { ...p, ...change };
    // (A paragraph in the middle would break the row of a table.)
    if (q.side === 'center' && this.cellAt(this.picked.img)) q.side = '';
    const words = pics.words(q);
    let want;
    if (x.alone) {
      // A mark that stands alone ends with an empty line, or what follows would belong to it.
      const rest = text.slice(x.to);
      want = text.slice(0, x.from) + words + (words[0] === '<' && /^\n[^\n]/.test(rest) ? '\n' : '') + rest;
    } else if (q.side === 'center') want = `${text.slice(0, from).replace(/[ \t]+$/, '')}\n\n${words}\n\n${text.slice(end).replace(/^[ \t]+/, '')}`.replace(/^\n+/, '');
    else want = text.slice(0, from) + words + text.slice(end);
    this.swap(want);
    return this.preview();
  }
  /** The text without the picture that is selected, in two parts at `at`, where something else shall come. */
  without(at = null) {
    const { x, from, end } = this.picked;
    const text = this.box.value;
    const [a, b] = x.alone ? [x.from, x.to] : [from, end];
    const [CUT, PUT] = ['\ue001', '\ue000'];
    const put = (i, j) => (at !== null && at >= i && at <= j ? text.slice(i, at) + PUT + text.slice(at, j) : text.slice(i, j));
    const s = at !== null && at <= a ? put(0, a) + CUT + text.slice(b) : text.slice(0, a) + CUT + put(b, text.length);
    return (x.alone ? s.replace(/^\n*\ue001\n*/, '').replace(/\n*\ue001\n*$/, '\n').replace(/\n*\ue001\n*/, '\n\n') : s.replace(/( *)\ue001( *)/, (_, p, q) => (p && q ? ' ' : q))).split(PUT);
  }
  /** Takes the picture out of its place and puts it in front of a line. */
  async move(line) {
    const { p, x } = this.picked;
    const at = this.startOf(line);
    if (x.alone && at >= x.from && at <= x.to + 1) return;
    const words = pics.words(p);
    const [front, rest] = this.without(at);
    const { text, at: here } = this.insert(front + rest, front.length, words);
    this.free();
    this.swap(text);
    await this.preview();
    const img = [...this.page.querySelectorAll('img[data-at]')].find((i) => { const s = Number(i.dataset.at.split(',')[0]); return s >= here && s <= here + words.length; });
    if (img) { this.hold(img); img.scrollIntoView({ block: 'nearest' }); }
  }
  /** Takes the picture out of its place and puts it into a cell of a table. */
  async moveInto(td) {
    if (td.contains(this.picked.img)) return;
    const { p, x, from, end } = this.picked;
    const [CUT, PUT] = ['\ue001', '\ue000'];
    const text = this.box.value;
    const [a, b] = x.alone ? [x.from, x.to] : [from, end];
    const cut = text.slice(0, a) + CUT + text.slice(b);
    // (The table is found by its line: no line comes or goes until both changes are made.)
    const line = Number(td.parentElement.dataset.row);
    const found = table.find(cut, cut.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0));
    if (!found) return;
    const row = found.rows[found.row]; const col = Math.min(row.length - 1, td.cellIndex);
    row[col] = `${row[col]} ${PUT}`.trim();
    const put = pics.words({ ...p, side: p.side === 'center' ? '' : p.side });
    const now = cut.slice(0, found.from) + table.write(found).text.replace(/\n$/, '') + cut.slice(found.to);
    const clean = (x.alone ? now.replace(/^\n*\ue001\n*/, '').replace(/\n*\ue001\n*$/, '\n').replace(/\n*\ue001\n*/, '\n\n') : now.replace(/ ?\ue001/, ''));
    const at = clean.indexOf(PUT);
    this.free();
    this.swap(clean.replace(PUT, () => put));
    await this.preview();
    const img = [...this.page.querySelectorAll('img[data-at]')].find((i) => { const s = Number(i.dataset.at.split(',')[0]); return s >= at && s <= at + put.length; });
    if (img) { this.hold(img); img.scrollIntoView({ block: 'nearest' }); }
  }
  /** Before the block above, or after the one below. */
  async nudge(by) {
    const kids = [...this.page.children];
    const i = kids.findIndex((x) => x.contains(this.picked.img));
    const to = kids[this.picked.x.alone ? i + by : i];
    if (to) await this.move(by < 0 ? Number(to.dataset.line) : Number(to.dataset.last) + 1);
  }
  drop() { const [text] = this.without(); this.free(); this.swap(text); return this.preview(); }
  /** What a button of the frame, or the command it stands for, does. */
  pictureDeed(act) {
    if (!this.picked) return undefined;
    const at = act.indexOf(':');
    const [k, v] = at < 0 ? [act, ''] : [act.slice(0, at), act.slice(at + 1)];
    if (k === 'side') return this.dress({ side: v });
    if (k === 'width') return this.dress({ width: v });
    if (k === 'whole') return this.dress({ width: '' });
    if (k === 'drop') return this.drop();
    return this.nudge(k === 'up' ? -1 : 1);
  }
  /** The bytes behind the picture that is selected: a data URL, or ''. */
  pickedUrl() {
    if (!this.picked) return '';
    const { src } = this.picked.p;
    if (pics.inText(src)) return src;
    const p = this.pictures.all.get(pics.plain(src));
    return p ? pics.asData(p) : '';
  }
  /** Another picture in place of one (`old`, `now`: data URLs). → whether it was there */
  replacePicture(old, now) {
    const made = pics.ofData(now);
    const names = [...this.pictures.all].filter(([, p]) => pics.asData(p) === old).map(([n]) => n);
    if (!made || !names.length) return false;
    for (const n of names) this.pictures.keep(n, made.bytes, made.type);
    for (const i of this.page.querySelectorAll('img')) if (names.includes(pics.plain(i.dataset.src))) this.fill(i);
    this.changedByHand = true;
    this.ctx.changed(this);
    return true;
  }
  /** A handle is drawn: the picture grows and shrinks with it. */
  stretch(event, grip) {
    event.preventDefault(); event.stopPropagation();
    const { img, p } = this.picked;
    const k = (this.show.getBoundingClientRect().width / this.show.offsetWidth) || 1;
    const start = img.getBoundingClientRect().width / k;
    const most = img.closest('.block').getBoundingClientRect().width / k;
    const percent = p.width.endsWith('%');
    const turn = (grip.includes('w') ? -1 : 1) * (p.side === 'center' ? 2 : 1); // (one in the middle grows to both sides)
    const out = this.framed.querySelector('output');
    let w = start;
    try { this.framed.setPointerCapture(event.pointerId); } catch { /* a made-up pointer */ }
    this.framed.classList.add('busy');
    const words = () => (percent ? `${Math.max(1, Math.round((w / most) * 100))}%` : String(Math.max(16, Math.round(w))));
    this.framed.onpointermove = (m) => {
      w = clamp(start + ((m.clientX - event.clientX) / k) * turn, 16, most);
      img.style.width = percent ? words() : `${w}px`;
      out.textContent = percent ? words() : `${words()} × ${Math.round(img.getBoundingClientRect().height / k)}`;
      this.frame();
    };
    this.framed.onpointerup = this.framed.onpointercancel = () => {
      this.framed.onpointermove = this.framed.onpointerup = this.framed.onpointercancel = null;
      this.framed.classList.remove('busy'); out.textContent = '';
      if (Math.abs(w - start) > 0.5) this.dress({ width: words() });
    };
  }
  /** The gap between two blocks nearest to a height of the window: { line, y }. */
  gap(y) {
    const kids = [...this.page.children];
    if (!kids.length) return { line: 0, y: this.page.getBoundingClientRect().top + 24 };
    let best = null;
    kids.forEach((x, i) => { const r = x.getBoundingClientRect(); for (const [at, line] of [[r.top - 3, Number(x.dataset.line)], ...(i === kids.length - 1 ? [[r.bottom + 3, Number(x.dataset.last) + 1]] : [])]) if (!best || Math.abs(at - y) < Math.abs(best.y - y)) best = { line, y: at }; });
    return best;
  }
  /** A line where something will come to lie; null takes it away. */
  hint(at, cell = false) {
    this.sign ??= Object.assign(document.createElement('div'), { className: 'md-drop' });
    if (!at) { this.sign.remove(); return; }
    document.body.append(this.sign);
    this.sign.classList.toggle('cell', cell);
    Object.assign(this.sign.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
  }
  /** The place of the text under the pointer. */
  under(x, y) {
    this.box.style.pointerEvents = 'none';
    let node; let off;
    try {
      if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); [node, off] = [c?.offsetNode, c?.offset]; } else { const c = document.caretRangeFromPoint(x, y); [node, off] = [c?.startContainer, c?.startOffset]; }
    } finally { this.box.style.pointerEvents = ''; }
    const line = node && (node.nodeType === 3 ? node.parentElement : node).closest?.('.md-back > div');
    if (!line) return this.box.value.length;
    let n = 0;
    if (node.nodeType === 3) { const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); while (walk.nextNode() && walk.currentNode !== node) n += walk.currentNode.length; n += off; }
    return this.startOf([...this.back.children].indexOf(line)) + n;
  }

  // ───────────────────────── a cell of the preview is written in place

  /** The table behind a cell of the preview, that cell being in use. */
  tableOf(td, text = this.box.value) {
    const row = Number(td.parentElement.dataset.row);
    if (Number.isNaN(row)) return null;
    const found = table.find(text, this.startOf(row) + (this.lines[row] ?? '').length);
    if (found) found.col = Math.min(found.sides.length - 1, td.cellIndex);
    return found;
  }
  write(td) {
    const found = this.tableOf(td);
    if (!found) return;
    this.free();
    const was = found.rows[found.row][found.col];
    td.textContent = was.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n');
    td.contentEditable = 'plaintext-only';
    if (td.contentEditable !== 'plaintext-only') td.contentEditable = 'true';
    td.focus();
    getSelection().selectAllChildren(td);
    let over = false;
    const end = async (keep, step = 0) => {
      if (over) return; over = true;
      const now = td.innerText.replace(/\n+$/, '').trim().replace(/\\?\|/g, '\\|').replace(/\n/g, '<br>');
      td.removeAttribute('contenteditable');
      const { page } = this;
      const place = [...page.querySelectorAll('table')].indexOf(td.closest('table'));
      const n = found.row * found.sides.length + found.col + step;
      this.shown = null;
      for (const x of page.children) if (x.contains(td)) x.look = null;
      if (keep && now !== was) { found.rows[found.row][found.col] = now; this.cells(found); }
      await this.preview();
      const next = step && page.querySelectorAll('table')[place]?.querySelectorAll('th, td')[n];
      if (next) this.write(next);
    };
    td.onblur = () => end(true);
    td.onkeydown = (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      const step = { Escape: 0, Enter: event.shiftKey ? null : found.sides.length, Tab: event.shiftKey ? -1 : 1 }[event.key];
      if (step === undefined || step === null) return;
      event.preventDefault();
      end(event.key !== 'Escape', step);
    };
  }

  // ───────────────────────── the clipboard, shared with every other editor

  /** Copies what is selected: its text, and how it looks for the other editors. */
  async copy(cut = false) {
    if (this.picked) { const url = this.pickedUrl(); if (url) await this.ctx.writePicture(url, this.picked.p); if (cut) await this.drop(); return; }
    const shown = getSelection();
    if (!shown.isCollapsed && this.page.contains(shown.anchorNode)) { const box = document.createElement('div'); box.append(shown.getRangeAt(0).cloneContents()); this.ctx.writeText(String(shown), box.innerHTML); return; }
    const words = this.selected;
    if (!words) return;
    if (cut) this.say('');
    this.ctx.writeText(words, (await this.standing(words)).html);
  }
  /** Pastes what any editor or program copied; `plain`: only its letters. */
  async paste({ html = '', text = '', image = '' } = {}, plain = false) {
    if (/data:image\/[\w.+-]+;base64,/.test(text)) { this.say(this.pictures.take(text.replace(/\r\n?/g, '\n')).text); return this.preview(); }
    const inCode = this.fenced(this.sel[0]);
    if (!plain && !inCode) {
      if (image && !text.trim()) return this.insertPicture(image);
      const cells = table.fromTabs(text);
      if (cells) { this.block(table.write(cells).text); return true; }
      // Only what has a shape: a word copied from a page with its colours stays the word.
      if (/<(table|h[1-6]|ul|ol|strong|b|em|i|a|img|blockquote|pre|math)[\s>]/i.test(html) && !/^\s*(#{1,6} |[-*+] |\d+\. |>|\||```)/m.test(text)) {
        const made = await this.ctx.fromHtml(html);
        if (made.trim()) { const words = this.pictures.take(made.trim()).text; if (/\n/.test(words)) this.block(words); else this.say(words); return this.preview(); }
      }
    }
    if (text) this.say(text.replace(/\r\n?/g, '\n'));
    return true;
  }

  // ───────────────────────── input

  wire() {
    const { box, show, edit, page, split } = this;
    this.el.addEventListener('keydown', (event) => this.onKey(event));
    box.addEventListener('compositionstart', () => { this.composing = true; });
    box.addEventListener('compositionend', () => { this.composing = false; });
    box.addEventListener('beforeinput', (event) => {
      if (event.inputType === 'historyUndo') { event.preventDefault(); this.undo(); } else if (event.inputType === 'historyRedo') { event.preventDefault(); this.redo(); } else this.before = this.sel;
    });
    box.addEventListener('input', () => {
      const now = box.value;
      if (now === this.last) return;
      const [a, z, y] = MarkdownEditor.differ(this.last, now);
      this.keep(a, this.last.slice(a, z), now.slice(a, y), this.before ?? [a, a], true);
      this.last = now;
      this.written();
    });
    box.addEventListener('focus', () => this.free());
    for (const k of ['keyup', 'click', 'select']) box.addEventListener(k, () => this.caret());
    this.el.addEventListener('copy', (event) => { if (event.target.isContentEditable) return; event.preventDefault(); this.copy(false); });
    this.el.addEventListener('cut', (event) => { if (event.target.isContentEditable) return; event.preventDefault(); this.copy(true); });
    this.el.addEventListener('paste', (event) => {
      if (event.target.isContentEditable) return;
      event.preventDefault(); event.stopPropagation();
      const data = event.clipboardData;
      const clip = { html: data?.getData('text/html') ?? '', text: data?.getData('text/plain') ?? '' };
      const files = [...(data?.files ?? [])].filter(pics.isPicture);
      if (files.length && !clip.text) this.takeFiles(files); else this.paste(clip).catch((error) => this.ctx.showError(error));
    });
    for (const [el, name] of [[edit, 'edit'], [show, 'show']]) {
      for (const k of ['pointerenter', 'wheel', 'pointerdown', 'focusin', 'keydown']) el.addEventListener(k, () => { this.lead = name; }, { passive: true });
      el.addEventListener('scroll', () => { if (this.el.hidden) return; this.top = [edit.scrollTop, show.scrollTop]; this.along(name); if (this.picked && name === 'show') this.frame(); }, { passive: true });
    }
    this.watch = new ResizeObserver(() => { if (this.picked) this.frame(); });
    this.watch.observe(page);
    // Files held over the window: a line shows where they will come to lie.
    this.el.addEventListener('dragover', (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      this.pointing(event.clientX, event.clientY);
    });
    for (const k of ['dragleave', 'drop']) this.el.addEventListener(k, () => this.hint(null));
    page.addEventListener('change', (event) => {
      const at = event.target.dataset.task;
      if (at === undefined) return;
      const n = Number(at); const mark = box.value.slice(n, n + 3);
      if (/^\[[ xX]\]$/.test(mark)) this.put_(n + 1, n + 2, mark[1] === ' ' ? 'x' : ' ');
      this.preview();
    });
    show.addEventListener('click', (event) => {
      const deed = event.target.closest('[data-md]');
      if (deed) { this.pictureDeed(deed.dataset.md); return; }
      const a = event.target.closest('a[href]');
      if (!a) return;
      event.preventDefault();
      const to = a.getAttribute('href');
      if (!to.startsWith('#')) { this.ctx.follow(this, to); return; }
      const el = page.querySelector(`[id="${CSS.escape(pics.plain(to.slice(1)))}"]`);
      if (el) show.scrollTop += el.getBoundingClientRect().top - show.getBoundingClientRect().top - 12;
    });
    show.addEventListener('dblclick', (event) => { const td = event.target.closest('th, td'); if (td && !event.target.closest('img, a, [contenteditable]')) this.write(td); });
    show.addEventListener('pointerdown', async (event) => {
      if (event.button || event.target.closest('[contenteditable]')) return;
      if (event.target.closest('.md-frame')) { if (!event.target.closest('[data-grip], .md-frame-bar') && this.picked) { event.preventDefault(); this.lift(event); } return; }
      const img = event.target.closest('img[data-at]');
      if (!img) { this.free(); return; }
      event.preventDefault();
      if (this.shown !== box.value) await this.preview();
      if (!img.isConnected) return;
      show.focus({ preventScroll: true });
      this.hold(img);
      this.lift(event);
    });
    this.el.addEventListener('contextmenu', (event) => { if (!event.target.isContentEditable) this.ctx.menuAt(this, event); });
    const share = (v) => { setMarkdownSetting('share', clamp(Math.round(v * 10) / 10, 20, 80)); this.mode(); if (this.picked) this.frame(); };
    split.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      event.preventDefault();
      try { split.setPointerCapture(event.pointerId); } catch { /* a made-up pointer */ }
      const r = this.el.getBoundingClientRect();
      split.onpointermove = (m) => share(((m.clientX - r.left) / r.width) * 100);
      split.onpointerup = split.onpointercancel = () => { split.onpointermove = split.onpointerup = split.onpointercancel = null; };
    });
    split.addEventListener('dblclick', () => share(50));
    split.addEventListener('keydown', (event) => { const n = { ArrowLeft: -2, ArrowRight: 2 }[event.key]; if (n) { event.preventDefault(); share(markdownSettings().share + n); } });
  }
  async takeFiles(files, where = null) {
    const list = [];
    for (const f of files) list.push({ name: f.name, type: f.type || pics.TYPES[native.extOf(f.name)], bytes: new Uint8Array(await f.arrayBuffer()) });
    return this.bring(list, where);
  }
  /** The picture is taken by the mouse: it goes where it is let go. */
  lift(event) {
    const { show, page } = this;
    let to = null; let ghost = null;
    const move = (m) => {
      if (!ghost && Math.hypot(m.clientX - event.clientX, m.clientY - event.clientY) < 6) return;
      if (!ghost) { ghost = this.picked.img.cloneNode(); ghost.className = 'md-ghost'; ghost.removeAttribute('style'); document.body.append(ghost); }
      ghost.style.left = `${m.clientX + 10}px`; ghost.style.top = `${m.clientY + 10}px`;
      const r = show.getBoundingClientRect();
      if (m.clientY < r.top + 30) show.scrollTop -= 14; else if (m.clientY > r.bottom - 30) show.scrollTop += 14;
      const inside = m.clientX > r.left && m.clientX < r.right && m.clientY > r.top - 20 && m.clientY < r.bottom + 20;
      const over = inside && this.below(m.clientX, m.clientY);
      const td = over && this.cellAt(over);
      if (td && !td.contains(this.picked?.img ?? null)) { to = { td }; const c = td.getBoundingClientRect(); this.hint({ x: c.left, y: c.top, w: c.width, h: c.height }, true); return; }
      to = inside && !td ? this.gap(m.clientY) : null;
      const p = page.getBoundingClientRect();
      this.hint(to && { x: p.left, y: clamp(to.y, r.top, r.bottom - 3), w: p.width, h: 3 });
    };
    const end = (m) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      ghost?.remove(); this.hint(null);
      if (ghost && to && m.type === 'pointerup' && this.picked) (to.td ? this.moveInto(to.td) : this.move(to.line))?.catch?.((error) => this.ctx.showError(error));
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
}
