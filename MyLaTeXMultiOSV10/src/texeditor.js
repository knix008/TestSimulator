// The text editor of one file: colours, completion, what is wrong where, formulas seen under the pointer, and the
// changes the commands make. On the web the text is shared: changes go to the server and those of others come in.
import {
  EditorState, EditorSelection, Compartment, StateField, StateEffect, Prec, Annotation, ChangeSet, EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor, rectangularSelection, crosshairCursor, Decoration, WidgetType, hoverTooltip,
  defaultKeymap, history, historyKeymap, undo, redo, undoDepth, redoDepth, indentWithTab, indentMore, indentLess, toggleComment, moveLineUp, moveLineDown, copyLineDown, deleteLine, bracketMatching, foldGutter, foldKeymap, foldAll, unfoldAll, foldCode, unfoldCode, indentUnit,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, snippet, startCompletion, completionStatus, search, SearchQuery, setSearchQuery, selectNextOccurrence, highlightSelectionMatches, setDiagnostics, lintGutter,
  collab, receiveUpdates, sendableUpdates, getSyncedVersion,
} from '../vendor/codemirror.js';
import { language, isTex } from './texlang.js';
import { call } from './engine.js';
import { getLanguage } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { icon } from './icons.js';

const remote = Annotation.define();
const KIND = { command: 'mdCode', env: 'template', label: 'tag', source: 'bookFile', file: 'file', package: 'embedObject' };

// ───────────────────────── a line that is pointed at from the PDF
const flash = StateEffect.define();
const flashed = StateField.define({ create: () => Decoration.none, update(v, tr) { for (const e of tr.effects) if (e.is(flash)) return e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-flash' }).range(tr.state.doc.lineAt(Math.min(e.value, tr.state.doc.length)).from)]); return v.map(tr.changes); }, provide: (f) => EditorView.decorations.from(f) });

// ───────────────────────── where the others are
const others = StateEffect.define();
class Caret extends WidgetType {
  constructor(who) { super(); this.who = who; }
  eq(o) { return o.who.who === this.who.who && o.who.name === this.who.name; }
  toDOM() { const e = document.createElement('span'); e.className = `cm-other cm-other-${this.who.who % 8}`; e.innerHTML = `<i>${esc(this.who.name)}</i>`; return e; }
  get estimatedHeight() { return -1; }
  ignoreEvent() { return true; }
}
const crowd = StateField.define({
  create: () => ({ list: new Map(), marks: Decoration.none }),
  update(v, tr) {
    let list = v.list; let anew = tr.docChanged;
    for (const e of tr.effects) if (e.is(others)) { list = new Map(list); if (e.value.at === undefined) list.delete(e.value.who); else list.set(e.value.who, e.value); anew = true; }
    if (!anew) return v;
    if (tr.docChanged) list = new Map([...list].map(([k, x]) => [k, { ...x, at: tr.changes.mapPos(Math.min(x.at, tr.startState.doc.length)), head: tr.changes.mapPos(Math.min(x.head, tr.startState.doc.length)) }]));
    const n = tr.state.doc.length; const out = [];
    for (const x of list.values()) { const a = Math.min(n, x.at); const h = Math.min(n, x.head); if (a !== h) out.push(Decoration.mark({ class: `cm-other-sel cm-other-${x.who % 8}` }).range(Math.min(a, h), Math.max(a, h))); out.push(Decoration.widget({ widget: new Caret(x), side: 1 }).range(h)); }
    return { list, marks: Decoration.set(out, true) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.marks),
});

/** The formula around a place: { from, to, tex, block, env } or null. */
export function mathAt(doc, pos) {
  const a = Math.max(0, pos - 4000); const text = doc.sliceString(a, Math.min(doc.length, pos + 4000)); const at = pos - a;
  const find = /\\(?:begin\{(equation|align|gather|multline|eqnarray|displaymath|math|alignat|flalign)(\*?)\}[^]*?\\end\{\1\2\}|\[[^]*?\\\]|\([^]*?\\\))|(?<!\\)\$\$[^]*?(?<!\\)\$\$|(?<![\\$])\$(?!\$)(?:[^$\\\n]|\\[^]|\n(?!\s*\n))+\$/g;
  for (const m of text.matchAll(find)) {
    if (m.index > at) break;
    if (m.index + m[0].length < at) continue;
    const s = m[0]; const env = m[1] ? `${m[1]}${m[2]}` : ''; const cut = env ? [`\\begin{${env}}`.length, `\\end{${env}}`.length] : s.startsWith('$$') || s.startsWith('\\') ? [2, 2] : [1, 1];
    return { from: a + m.index, to: a + m.index + s.length, inner: [a + m.index + cut[0], a + m.index + s.length - cut[1]], tex: s.slice(cut[0], s.length - cut[1]), block: !(s[0] === '$' && s[1] !== '$') && !s.startsWith('\\('), env };
  }
  return null;
}
/** The formula as MathML, or '' when it cannot be drawn. */
export function drawMath(m) {
  const body = m.tex.replace(/\\(label|tag)\{[^}]*\}|\\(nonumber|notag)\b/g, '').trim(); if (!body) return '';
  const env = m.env?.replace('*', ''); const inner = env && !['equation', 'displaymath', 'math'].includes(env) ? `\\begin{${env === 'gather' || env === 'multline' ? 'gathered' : 'aligned'}}${body}\\end{${env === 'gather' || env === 'multline' ? 'gathered' : 'aligned'}}` : body;
  try { return call('math', { tex: inner, block: m.block }); } catch { return ''; }
}

export class TexEditor {
  /** hooks: changed(what), keydown(event), menu(event), complete(before) → answer, notes() , hover(word, pos) → html, source(), push, cursor */
  constructor(host, { text, path, readOnly = false, shared = null }, hooks) {
    this.hooks = hooks; this.path = path; this.shared = shared; this.saved = text; this.rev = 0;
    this.lang = new Compartment(); this.look = new Compartment(); this.lock = new Compartment(); this.join = new Compartment();
    this.host = host; host.classList.add('text-doc');
    this.cm = new EditorView({ parent: host, state: this.make(text, readOnly) });
    this.cm.dom.addEventListener('contextmenu', (e) => { e.preventDefault(); const p = this.cm.posAtCoords({ x: e.clientX, y: e.clientY }); const s = this.cm.state.selection.main; if (p !== null && (p < s.from || p > s.to)) this.cm.dispatch({ selection: { anchor: p } }); hooks.menu(e); });
  }
  make(text, readOnly) {
    const { hooks } = this;
    return EditorState.create({ doc: text, extensions: [
      Prec.highest(EditorView.domEventHandlers({ keydown: (e) => { if (completionStatus(this.cm.state) === 'active' && !e.ctrlKey && !e.altKey) return false; if (hooks.keydown(e)) { e.preventDefault(); return true; } return false; } })),
      this.lang.of(language(this.path)), this.look.of(this.looks()), this.lock.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]), this.join.of(this.shared ? collab({ startVersion: this.shared.version, clientID: `${Math.random().toString(36).slice(2, 12)}` }) : []),
      highlightSpecialChars(), history(), foldGutter({ markerDOM: (open) => { const e = document.createElement('span'); e.className = `cm-fold ${open ? 'open' : ''}`; e.innerHTML = icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny'); return e; } }), drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), bracketMatching(), closeBrackets(), rectangularSelection(), crosshairCursor(), highlightSelectionMatches(), search({ literal: true }),
      autocompletion({ override: [(c) => this.complete(c)], icons: false, maxRenderedOptions: 60, addToOptions: [{ render: (o) => { const e = document.createElement('span'); e.className = 'cm-complete-icon'; e.innerHTML = icon(o.glyph); return e; }, position: 20 }, { render: (o) => { if (!o.package) return null; const e = document.createElement('span'); e.className = 'cm-complete-package'; e.textContent = o.package; return e; }, position: 90 }] }),
      hoverTooltip((view, pos) => this.hover(pos), { hoverTime: 350 }), lintGutter(), flashed, crowd,
      Prec.high(keymap.of([{ key: 'Enter', run: () => this.nextItem() }])),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, indentWithTab, ...foldKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) { this.rev += 1; if (!u.transactions.some((t) => t.annotation(remote))) this.mine = true; this.send(); hooks.changed('edit'); }
        if (u.selectionSet || u.docChanged) { hooks.changed('caret'); this.tellCaret(); }
        if (u.focusChanged) hooks.changed('focus');
      }),
    ] });
  }
  /** Extensions that follow the settings. */
  looks(s = this.hooks.settings()) {
    return [s.lineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [], s.activeLine ? highlightActiveLine() : [], s.wrap ? EditorView.lineWrapping : [], indentUnit.of(' '.repeat(s.indentSize)), EditorState.tabSize.of(s.indentSize), EditorView.contentAttributes.of({ spellcheck: String(s.spellcheck), autocapitalize: 'off', autocorrect: 'off', 'aria-label': this.path }),
      EditorView.theme({ '&': { fontSize: `${s.editorSize}px`, height: '100%' }, '.cm-scroller': { fontFamily: `${s.editorFont ? `"${s.editorFont.replace(/["\\]/g, '')}", ` : ''}"D2Coding", "Cascadia Mono", Consolas, "Nanum Gothic Coding", Menlo, "Noto Sans Mono CJK KR", monospace`, lineHeight: String(s.editorLine) } })];
  }
  restyle() { this.cm.dispatch({ effects: this.look.reconfigure(this.looks()) }); }
  rename(path) { this.path = path; this.cm.dispatch({ effects: this.lang.reconfigure(language(path)) }); }
  setReadOnly(on) { this.cm.dispatch({ effects: this.lock.reconfigure([EditorState.readOnly.of(on), EditorView.editable.of(!on)]) }); }
  get readOnly() { return this.cm.state.readOnly; }

  // ───────────────────────── what is in it
  text() { return this.cm.state.doc.toString(); }
  changedSince() { return !this.shared && this.text() !== this.saved; }
  markSaved(text = this.text()) { this.saved = text; }
  selection() { const s = this.cm.state.selection.main; return this.cm.state.sliceDoc(s.from, s.to); }
  hasSelection() { return !this.cm.state.selection.main.empty; }
  caret() { const p = this.cm.state.selection.main.head; const l = this.cm.state.doc.lineAt(p); return { pos: p, line: l.number, column: p - l.from + 1, text: l.text }; }
  focus() { this.cm.focus(); }
  destroy() { this.cm.destroy(); }
  can(dir) { return !this.readOnly && (dir < 0 ? undoDepth(this.cm.state) : redoDepth(this.cm.state)) > 0; }
  undo(dir) { (dir < 0 ? undo : redo)(this.cm); }
  selectAll() { this.cm.dispatch({ selection: { anchor: 0, head: this.cm.state.doc.length } }); }

  // ───────────────────────── changes
  /** Several changes at once, each { from, to, insert } in the text as it is; the caret goes to `at` or stays with its words. */
  edits(list, at = null) { if (this.readOnly || !list?.length && at === null) return; const l = [...(list ?? [])].sort((a, b) => a.from - b.from); this.cm.dispatch({ changes: l, ...(at === null ? {} : { selection: { anchor: Math.max(0, Math.min(at, this.cm.state.doc.length + l.reduce((s, c) => s + c.insert.length - (c.to - c.from), 0))) } }), scrollIntoView: at !== null, userEvent: 'input' }); }
  change(from, to, insert, select = null) { this.cm.dispatch({ changes: { from, to, insert }, ...(select ? { selection: { anchor: select[0], head: select[1] ?? select[0] } } : {}), scrollIntoView: true, userEvent: 'input' }); }
  /** The whole text anew, as the smallest change, so that the caret stays. */
  replace(text) {
    const old = this.text(); if (old === text) return;
    let a = 0; const most = Math.min(old.length, text.length); while (a < most && old[a] === text[a]) a += 1;
    let b = 0; while (b < most - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b += 1;
    this.cm.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) } });
  }
  /** Puts a template in place of the selection: `#{}` is a place to fill in, the first one takes what was selected. */
  put(template, { block = false, math = false } = {}) {
    if (this.readOnly) return;
    const { state } = this.cm; const s = state.selection.main; const chosen = state.sliceDoc(s.from, s.to);
    let t = template.replace(/⏎/g, '\n'); const line = state.doc.lineAt(s.from);
    if (block) { if (line.text.slice(0, s.from - line.from).trim()) t = `\n${t}`; if (state.doc.lineAt(s.to).text.slice(s.to - state.doc.lineAt(s.to).from).trim()) t = `${t}\n`; }
    t = escaped(t);
    if (chosen) t = t.replace(!math && t.includes('#{}') ? '#{}' : /#\{[^{}]*\}/, () => literal(chosen));
    snippet(t)(this.cm, null, s.from, s.to);
    this.focus();
  }
  /** `\textbf{` … `}` around every selection, or away when it stands there already. */
  wrap(before, after) {
    if (this.readOnly) return;
    const { state } = this.cm;
    this.cm.dispatch(state.changeByRange((r) => {
      const inside = state.sliceDoc(r.from, r.to); const round = state.sliceDoc(r.from - before.length, r.from) === before && state.sliceDoc(r.to, r.to + after.length) === after;
      if (round) return { changes: [{ from: r.from - before.length, to: r.from }, { from: r.to, to: r.to + after.length }], range: EditorSelection.range(r.from - before.length, r.to - before.length) };
      if (inside.startsWith(before) && inside.endsWith(after) && inside.length >= before.length + after.length) return { changes: { from: r.from, to: r.to, insert: inside.slice(before.length, inside.length - after.length) }, range: EditorSelection.range(r.from, r.to - before.length - after.length) };
      return { changes: [{ from: r.from, insert: before }, { from: r.to, insert: after }], range: EditorSelection.range(r.from + before.length, r.to + before.length) };
    }), { scrollIntoView: true, userEvent: 'input' });
    this.focus();
  }
  insert(text) { if (this.readOnly) return; const s = this.cm.state.selection.main; this.change(s.from, s.to, text, [s.from + text.length]); this.focus(); }
  /** The heading of the line, or a new one: level '' takes it away. */
  heading(name) {
    if (this.readOnly) return;
    const { state } = this.cm; const l = state.doc.lineAt(state.selection.main.head); const m = /^(\s*)\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*?)\{(.*)\}(.*)$/.exec(l.text);
    if (m) { const now = name ? `${m[1]}\\${name}${m[3]}{${m[4]}}${m[5]}` : `${m[1]}${m[4]}${m[5]}`; this.change(l.from, l.to, now, [l.from + (name ? m[1].length + name.length + m[3].length + 2 + m[4].length : now.length)]); } else if (name) { const t = l.text.trim(); const lead = /^\s*/.exec(l.text)[0]; this.change(l.from, l.to, `${lead}\\${name}{${t}}`, [l.from + lead.length + name.length + 2 + t.length]); }
    this.focus();
  }
  /** Lines of the selection as a list; a list is what stands around `\item`. */
  listed(env) {
    if (this.readOnly) return;
    const { state } = this.cm; const s = state.selection.main; const a = state.doc.lineAt(s.from); const b = state.doc.lineAt(s.to);
    const pad = ' '.repeat(this.hooks.settings().indentSize); const lines = state.sliceDoc(a.from, b.to).split('\n').filter((x) => x.trim());
    if (s.empty || !lines.length) { this.put(`\\begin{${env}}\n${pad}\\item #{}\n\\end{${env}}`, { block: true }); return; }
    const t = `\\begin{${env}}\n${lines.map((x) => `${pad}\\item ${x.trim().replace(/^([-*•]|\d+[.)])\s+/, '')}`).join('\n')}\n\\end{${env}}`; this.change(a.from, b.to, t, [a.from + t.length]); this.focus();
  }
  /** Enter in a list begins the next \item; in an empty item it ends the list. */
  nextItem() {
    const s = this.cm.state.selection.main; if (!s.empty || this.readOnly || !isTex(this.path)) return false; const { doc } = this.cm.state; const l = doc.lineAt(s.head); const at = s.head - l.from;
    // The item this line belongs to: its own \item, or that of a line above in the same list.
    let n = l.number; let m = null; for (; n > 0 && l.number - n < 40; n -= 1) { const t = doc.line(n).text; m = /^(\s*)\\item\b(\[[^\]]*\])?/.exec(t); if (m || !t.trim() || /\\(begin|end)\{/.test(t)) break; }
    if (!m || (n === l.number && at < m[0].length) || /\\\\\s*$/.test(l.text.slice(0, at))) return false;
    if (n === l.number && l.text.trim() === '\\item') { const next = l.number < doc.lines ? doc.line(l.number + 1) : null; if (next && /^\s*\\end\{/.test(next.text)) { this.cm.dispatch({ changes: { from: l.from, to: next.from }, selection: { anchor: next.to - (next.from - l.from) }, userEvent: 'input' }); return true; } }
    const put = `\n${m[1]}\\item${m[2] ? '[]' : ''} `; this.change(s.head, s.head, put, [s.head + put.length - (m[2] ? 2 : 0)]); return true;
  }
  deed(what) { const f = { more: indentMore, less: indentLess, comment: toggleComment, up: moveLineUp, down: moveLineDown, copy: copyLineDown, delete: deleteLine, fold: foldCode, unfold: unfoldCode, foldAll, unfoldAll, next: selectNextOccurrence, complete: startCompletion }[what]; f(this.cm); this.focus(); }
  async clipboard(kind) {
    const { clipboardWrite, clipboardReadAll, desktop } = await import('./platform/native.js'); const s = this.cm.state.selection.main;
    if (kind === 'copy' || kind === 'cut') { const t = s.empty ? this.cm.state.doc.lineAt(s.head).text : this.selection(); await clipboardWrite(t); if (kind === 'cut' && !this.readOnly) this.change(s.from, s.to, ''); return; }
    const t = desktop ? (await clipboardReadAll()).text : await navigator.clipboard.readText(); if (t) this.insert(t.replace(/\r\n?/g, '\n'));
  }

  // ───────────────────────── places
  /** Shows a line (from 1) or a place in the text and marks it for a moment. */
  go({ line = 0, from = null, to = null, mark = true, focus = true }) {
    const { doc } = this.cm.state; const at = Math.min(doc.length, from ?? doc.line(Math.max(1, Math.min(doc.lines, line || 1))).from);
    this.cm.dispatch({ selection: { anchor: at, head: Math.min(doc.length, to ?? at) }, effects: [EditorView.scrollIntoView(at, { y: 'center' }), ...(mark ? [flash.of(at)] : [])] });
    if (mark) { clearTimeout(this.unflash); this.unflash = setTimeout(() => { try { this.cm.dispatch({ effects: flash.of(null) }); } catch { /* closed */ } }, 1600); }
    if (focus) this.focus();
  }
  find(q) { try { this.cm.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: q.text, caseSensitive: q.case, wholeWord: q.word, regexp: q.regex, literal: !q.regex, replace: q.with ?? '' })) }); } catch { /* a wrong expression */ } }
  /** What is wrong: [{ from, to, line, level, text }] */
  notes(list) {
    const { doc } = this.cm.state;
    const out = list.map((n) => { const l = doc.line(Math.max(1, Math.min(doc.lines, n.line || 1))); const a = n.from ?? l.from + /^\s*/.exec(l.text)[0].length; return { from: Math.min(doc.length, a), to: Math.min(doc.length, Math.max(a, n.to ?? l.to)), severity: n.level === 'error' ? 'error' : n.level === 'warning' ? 'warning' : 'info', message: n.text }; }).sort((a, b) => a.from - b.from);
    this.cm.dispatch(setDiagnostics(this.cm.state, out));
  }

  // ───────────────────────── help while writing
  complete(c) {
    if (!isTex(this.path)) return null;
    const before = c.state.sliceDoc(Math.max(0, c.pos - 3000), c.pos); if (!c.explicit && !/[\\{,][^\s}]*$|\{[^}]*$/.test(before.slice(-160))) return null;
    const r = this.hooks.complete(before); if (!r?.options?.length) return null;
    if (r.kind === 'command' && r.from < 2 && !c.explicit) return null;
    const ko = getLanguage() === 'ko'; const env = r.kind === 'begin'; const pad = c.state.facet(indentUnit); const from = c.pos - r.from;
    const options = r.options.map((o) => ({
      label: o.label, detail: o.detail ?? '', glyph: KIND[o.type] ?? 'dot', package: o.package, boost: o.own ? 2 : 0, info: o.info || (ko ? o.ko : o.en) || undefined,
      apply: (view, _, a, b) => {
        const after = view.state.sliceDoc(b, b + 1); this.hooks.needs(o.package);
        if (env) { const shut = after === '}' ? 1 : 0; const has = view.state.sliceDoc(b + shut, b + shut + 200).trimStart().startsWith('\\end{'); const body = has ? '' : `\n${pad}${(o.body || '#{}').split('⏎').join(`\n${pad}`)}\n\\end{${o.label}}`; snippet(escaped(`${o.label}}${/^\[/.test(o.body ?? '') || /^\{/.test(o.body ?? '') ? body.replace(`\n${pad}`, '') : body}`))(view, null, a, b + shut); return; }
        const t = o.apply ?? o.label; if (o.type === 'command' && t.includes('#{')) { snippet(escaped(t.replace(/⏎/g, '\n')))(view, null, a, b); if (/^\\(cite|ref|eqref|autoref|cref|input|include|includegraphics|usepackage|begin)/.test(t)) setTimeout(() => startCompletion(view)); return; }
        view.dispatch({ changes: { from: a, to: b, insert: t }, selection: { anchor: a + t.length }, userEvent: 'input.complete' });
      },
    }));
    return { from, options, validFor: r.kind === 'command' ? /^\\[A-Za-z@]*\*?$/ : /^[^{},\s]*$/ };
  }
  hover(pos) {
    if (!isTex(this.path) || !this.hooks.settings().mathPreview) return null;
    const m = mathAt(this.cm.state.doc, pos); let html = ''; let from = pos; let to = pos;
    if (m) { html = drawMath(m); if (html) html = `<div class="cm-math">${html}</div>`; from = m.from; to = m.to; } else { const h = this.hooks.hover(this.cm.state.doc, pos); if (h) ({ html, from, to } = h); }
    return html ? { pos: from, end: to, above: true, create: () => { const dom = document.createElement('div'); dom.className = 'cm-hover'; dom.innerHTML = html; return { dom }; } } : null;
  }

  // ───────────────────────── writing together
  state() { return this.shared ? { epoch: this.shared.epoch, version: this.shared.fresh ? 0 : getSyncedVersion(this.cm.state) } : {}; }
  send() {
    if (!this.shared || this.sending || this.shared.fresh) return;
    const u = sendableUpdates(this.cm.state); if (!u.length) return;
    this.sending = true; this.hooks.push({ version: getSyncedVersion(this.cm.state), epoch: this.shared.epoch, updates: u.map((x) => ({ clientID: x.clientID, changes: x.changes.toJSON() })) });
    clearTimeout(this.waiting); this.waiting = setTimeout(() => { this.sending = false; }, 8000);
  }
  /** Something from the server about this text. */
  heard(m) {
    if (m.t === 'updates') {
      const at = getSyncedVersion(this.cm.state); const list = m.updates.slice(Math.max(0, at - m.from)); this.sending = false; clearTimeout(this.waiting);
      if (list.length) this.cm.dispatch(receiveUpdates(this.cm.state, list.map((u) => ({ clientID: u.clientID, changes: ChangeSet.fromJSON(u.changes) }))), { annotations: remote.of(true) });
      this.synced = this.text(); this.send();
    } else if (m.t === 'doc') {
      // The server's text is another one than this page knew. Work not sent yet is kept as a file of its own.
      const mine = this.text(); const lost = this.shared && !this.shared.fresh && sendableUpdates(this.cm.state).length > 0 && mine !== m.text; const at = this.cm.state.selection.main.head;
      this.shared = { epoch: m.epoch, version: m.version, fresh: false }; this.sending = false;
      this.cm.setState(this.make(m.text, this.readOnly)); this.cm.dispatch({ selection: { anchor: Math.min(at, m.text.length) } });
      if (lost) this.hooks.conflict(mine);
      this.hooks.changed('edit');
    } else if (m.t === 'readonly') { this.setReadOnly(true); this.hooks.changed('caret'); }
  }
  tellCaret() { if (!this.shared || this.shared.fresh) return; clearTimeout(this.caretLate); this.caretLate = setTimeout(() => { const s = this.cm.state.selection.main; this.hooks.cursor(s.anchor, s.head); }, 120); }
  other(who) { this.cm.dispatch({ effects: others.of(who) }); }
}
// In the editor's own snippets `\{` is a brace and `${` opens a place to fill in: both are kept as they are.
/** A template with `#{}` places. */
export const escaped = (t) => t.replace(/([\\$])([{}])/g, '$1\\$2');
/** Words that hold no places. */
const literal = (t) => t.replace(/([\\$#])([{}])/g, '$1\\$2');
