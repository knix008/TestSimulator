// An editor for one text: a plain <textarea> (its own undo, selection, keyboard and Korean input) with
// transparent letters over a coloured copy of the lines in view, and the line numbers with their marks.
import { languageOf, lineOf } from './highlight.js';
import { escapeHtml as e } from './dom.js';

const PAD = 8;

/**
 * marks: () → Map(line → { severity, title }): lines with something to say. onChange(): the text or the
 * place of the cursor changed. onMark(line): a mark in the margin was pressed.
 */
export function createEditor(host, { file, text, readOnly = false, label = '', marks, onChange, onMark }) {
  host.classList.add('code-editor');
  host.innerHTML = `<div class="code-gutter" aria-hidden="true"><div class="code-numbers"></div></div><div class="code-view"><div class="code-back" aria-hidden="true"><div class="code-lines"></div></div><textarea wrap="off" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${e(label)}"></textarea></div>`;
  const box = host.querySelector('textarea');
  const back = host.querySelector('.code-lines');
  const numbers = host.querySelector('.code-numbers');
  const language = languageOf(file);
  let lines = [];
  let states = ['']; // what is open at the start of each line, as far as it is known
  let place = 0; // the line pointed out, from 1
  let last = '';
  box.value = text;
  box.readOnly = readOnly;

  const height = () => parseFloat(getComputedStyle(box).lineHeight) || 20;
  const read = () => {
    const now = box.value.split('\n');
    const same = Math.min(now.length, lines.length);
    let i = 0;
    while (i < same && now[i] === lines[i]) i += 1;
    const grown = now.length - lines.length;
    // A mark goes along when lines are added or removed above it; also one whose own line moved down whole.
    const from = grown > 0 && now[i + grown] === lines[i] ? i : i + 1;
    if (lines.length && grown) moved.forEach((f) => f(from, grown));
    if (lines.length && grown && place > from) place = Math.max(from, 1, place + grown);
    states.length = Math.min(states.length, i + 1);
    lines = now;
    host.style.setProperty('--digits', String(String(lines.length).length));
  };
  const moved = [];
  function html(i) {
    while (states.length <= i) states.push(lineOf(lines[states.length - 1], language, states[states.length - 1]).state);
    const r = lineOf(lines[i], language, states[i]);
    if (states.length === i + 1) states.push(r.state);
    return r.html;
  }
  const caret = () => { const at = box.selectionDirection === 'backward' ? box.selectionStart : box.selectionEnd; const before = box.value.slice(0, at); const line = before.split('\n').length; return { line, column: at - before.lastIndexOf('\n') }; };
  function paint() {
    const h = height();
    const from = Math.max(0, Math.floor(box.scrollTop / h) - 4);
    const to = Math.min(lines.length, from + Math.ceil(box.clientHeight / h) + 10);
    const all = marks();
    const here = document.activeElement === box ? caret().line : 0;
    let code = ''; let nums = '';
    for (let i = from; i < to; i += 1) {
      const m = all.get(i + 1);
      const cls = `${i + 1 === place ? 'pointed' : ''} ${i + 1 === here ? 'here' : ''} ${m ? `marked sev-${m.severity}` : ''}`;
      const top = `top:${PAD + i * h}px`;
      code += `<div class="code-line ${cls}" style="${top}">${html(i) || ' '}</div>`;
      nums += `<div class="code-number ${cls}" style="${top}" ${m ? `data-mark="${i + 1}" title="${e(m.title)}"` : ''}>${m ? '<i></i>' : ''}${i + 1}</div>`;
    }
    const at = `${from}:${code}${nums}`;
    if (at !== last) { back.innerHTML = code; numbers.innerHTML = nums; last = at; }
    back.style.transform = `translate(${-box.scrollLeft}px, ${-box.scrollTop}px)`;
    numbers.style.transform = `translateY(${-box.scrollTop}px)`;
  }
  let waiting = 0;
  const soon = () => { waiting ||= requestAnimationFrame(() => { waiting = 0; paint(); }); };
  const changed = () => { read(); paint(); onChange?.(); };

  /** Text typed for the user: it can be undone like the user's own. */
  const type = (t) => { box.focus(); if (!document.execCommand(t ? 'insertText' : 'delete', false, t)) { box.setRangeText(t, box.selectionStart, box.selectionEnd, 'end'); changed(); } };
  const startOf = (line) => { let at = 0; for (let i = 0; i < line - 1 && i < lines.length - 1; i += 1) at += lines[i].length + 1; return at; };
  const unit = () => { const l = lines.find((x) => /^(\t| {2,})\S/.test(x)); return !l || l[0] === '\t' ? (l ? '\t' : '    ') : ' '.repeat(Math.min(...lines.filter((x) => /^ {2,}\S/.test(x)).slice(0, 200).map((x) => /^ */.exec(x)[0].length))); };
  function indent(less) {
    const [a, b] = [box.selectionStart, box.selectionEnd];
    const from = box.value.lastIndexOf('\n', a - 1) + 1;
    if (!less && !box.value.slice(a, b).includes('\n')) { type(unit()); return; }
    const end = box.value.indexOf('\n', Math.max(a, b - 1));
    const to = end < 0 ? box.value.length : end;
    const old = box.value.slice(from, to);
    const u = unit();
    const now = old.split('\n').map((l) => (less ? (l.startsWith(u) ? l.slice(u.length) : l.replace(/^[ \t]+/, (w) => w.slice(Math.min(w.length, u.length)))) : l && u + l)).join('\n');
    if (now === old) return;
    box.setSelectionRange(from, to); type(now); box.setSelectionRange(from, from + now.length);
  }
  box.addEventListener('keydown', (event) => {
    if (event.isComposing || box.readOnly || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Tab') { event.preventDefault(); indent(event.shiftKey); }
    if (event.key === 'Enter' && !event.shiftKey) {
      const before = box.value.slice(box.value.lastIndexOf('\n', box.selectionStart - 1) + 1, box.selectionStart);
      const lead = /^[ \t]*/.exec(before)[0];
      if (lead) { event.preventDefault(); type(`\n${lead}`); }
    }
  });
  box.addEventListener('input', changed);
  box.addEventListener('scroll', () => { paint(); });
  const follow = () => { if (document.activeElement === box) { soon(); onChange?.(); } };
  document.addEventListener('selectionchange', follow);
  box.addEventListener('focus', soon); box.addEventListener('blur', soon);
  numbers.addEventListener('click', (event) => { const n = Number(event.target.closest('[data-mark]')?.dataset.mark); if (n) onMark?.(n); });
  const size = new ResizeObserver(soon); size.observe(box);

  function reveal(line) {
    const h = height();
    const top = PAD + (line - 1) * h;
    if (top < box.scrollTop + h || top > box.scrollTop + box.clientHeight - 3 * h) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
  }
  read();
  paint();
  return {
    get text() { return box.value; },
    get lines() { return lines.length; },
    get place() { return place; },
    caret,
    paint: () => { last = ''; paint(); },
    focus: () => box.focus(),
    /** f(line, count): `count` lines were added (or removed) at `line`. */
    onMoved: (f) => moved.push(f),
    setReadOnly(on) { box.readOnly = on; },
    /** Another text altogether, e.g. the file as it is now. */
    replace(t) { box.value = t; lines = []; states = ['']; last = ''; read(); paint(); onChange?.(); },
    /** Points a line out, and puts the cursor at its first letter. */
    goTo(line, { mark = false } = {}) {
      const n = Math.max(1, Math.min(lines.length, line));
      if (mark) place = n;
      const at = startOf(n) + /^\s*/.exec(lines[n - 1])[0].length;
      box.focus({ preventScroll: true });
      box.setSelectionRange(at, at);
      box.scrollLeft = 0;
      reveal(n); paint(); onChange?.();
    },
    /** Selects the next place with these letters; how many there are and which one it is. */
    find(what, { back: up = false, from = null } = {}) {
      const all = box.value.toLowerCase(); const w = what.toLowerCase();
      if (!w) return { count: 0, at: 0 };
      const places = [];
      for (let i = all.indexOf(w); i >= 0 && places.length < 9999; i = all.indexOf(w, i + w.length)) places.push(i);
      if (!places.length) return { count: 0, at: 0 };
      const now = from ?? (up ? box.selectionStart : box.selectionEnd);
      let k = up ? places.findLastIndex((p) => p < now) : places.findIndex((p) => p >= now);
      if (k < 0) k = up ? places.length - 1 : 0;
      box.setSelectionRange(places[k], places[k] + w.length);
      const before = box.value.slice(0, places[k]);
      reveal(before.split('\n').length);
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = getComputedStyle(box).font;
      const x = pen.measureText(before.slice(before.lastIndexOf('\n') + 1).replaceAll('\t', '    ')).width;
      if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 80) box.scrollLeft = Math.max(0, x - box.clientWidth / 2);
      paint(); onChange?.();
      return { count: places.length, at: k + 1 };
    },
    undo() { box.focus(); document.execCommand('undo'); },
    redo() { box.focus(); document.execCommand('redo'); },
    selected: () => box.value.slice(box.selectionStart, box.selectionEnd),
    close() { size.disconnect(); document.removeEventListener('selectionchange', follow); },
  };
}
