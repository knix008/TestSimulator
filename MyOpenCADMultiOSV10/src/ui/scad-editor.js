// The CSG script editor: a code panel at the left of the 3D view for one scad.code object. Colouring, line
// numbers, error / warning marks at their lines, auto-indent, comments (Ctrl+/), find and replace (Ctrl+F / H),
// go to line (Ctrl+G), bracket matching, F5 preview / F6 render, the animation panel ($t by FPS and steps, saving
// the frames as PNG images in a zip or as a WebM video) and the language cheat sheet. The app also gets the
// watcher of linked .scad files (read again when another program saves them) and the library-folder loader.
import * as THREE from 'three';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { icon } from '../icons.js';
import { escapeHtml, pointerDrag } from './dom.js';
import { highlightLines, matchBracket, toggleComment, newlineIndent, dedentForClose, findAll, lineOffset, lineCol, messageLines, CHEAT_SHEET } from './scad-syntax.js';
import { runObject, scadView, setScadView, showScript, setScadFileLoader, libraryPaths } from '../wb/scad.js';
import * as native from '../platform/native.js';
import '../styles-scad.css';

const WIDTH_KEY = 'myopencad.scad.editorWidth';
const ANIM_KEY = 'myopencad.scad.animation';
const UNIT = '  ';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const dataUrlBytes = (url) => { const bin = atob(url.split(',')[1] ?? ''); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const loadAnim = () => { try { const v = JSON.parse(globalThis.localStorage?.getItem(ANIM_KEY) ?? '{}'); return { fps: clamp(Number(v.fps) || 10, 1, 60), steps: clamp(Math.round(Number(v.steps) || 20), 1, 2000) }; } catch { return { fps: 10, steps: 20 }; } };

export class ScadEditor {
  /** app: the app API; host: the element round the 3D view (#view-host). */
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.name = null;
    this.doc = null;
    this.marks = [];
    this.brackets = null;
    this.hits = [];
    this.hit = -1;
    this.caseSensitive = false;
    this.anim = { ...loadAnim(), frame: 0, playing: false, busy: false };
    this.overlay = null;
    this.lang = null;
    this.paintQueued = false;
    this.el = document.createElement('div');
    this.el.className = 'scad-editor';
    this.el.hidden = true;
    this.el.dataset.scadEditor = '';
    host.append(this.el);
    this.build();
    new ResizeObserver(() => this.place()).observe(host);
  }

  tr(ko, en) { return this.app.lang() === 'ko' ? ko : en; }

  // ───────────────────────── the panel

  build() {
    this.el.innerHTML = `
      <div class="scad-head"><span class="scad-title" data-scad-title></span><span class="scad-tools" data-scad-tools></span></div>
      <div class="scad-find" data-scad-find hidden></div>
      <div class="scad-body">
        <div class="scad-gutter"><div class="scad-gutter-in" data-scad-gutter></div></div>
        <div class="scad-code">
          <pre class="scad-hl" aria-hidden="true" data-scad-hl></pre>
          <textarea class="scad-text" data-scad-text spellcheck="false" wrap="off" autocomplete="off" autocapitalize="off"></textarea>
        </div>
      </div>
      <div class="scad-anim" data-scad-anim hidden></div>
      <div class="scad-status" data-scad-status></div>
      <div class="scad-resize" data-scad-resize></div>`;
    this.text = this.el.querySelector('[data-scad-text]');
    this.hl = this.el.querySelector('[data-scad-hl]');
    this.gutter = this.el.querySelector('[data-scad-gutter]');
    this.status = this.el.querySelector('[data-scad-status]');
    this.findBar = this.el.querySelector('[data-scad-find]');
    this.animBar = this.el.querySelector('[data-scad-anim]');
    this.text.addEventListener('input', () => { this.dirty = true; this.marks = []; this.refreshHits(); this.queuePaint(); });
    this.text.addEventListener('scroll', () => this.syncScroll());
    this.text.addEventListener('keydown', (e) => this.onKey(e));
    this.text.addEventListener('blur', () => { if (!this.playingOrBusy()) this.commit(); });
    for (const ev of ['keyup', 'click', 'select']) this.text.addEventListener(ev, () => this.onCaret());
    // Ctrl+S saves the document: the code goes into it first (the app's shortcut runs on document capture).
    window.addEventListener('keydown', (e) => { if (e.target === this.text && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') this.commit(); }, true);
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-scad-act]');
      if (b && !b.disabled) this.act(b.dataset.scadAct);
    });
    this.el.querySelector('[data-scad-resize]').addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const w0 = this.width();
      pointerDrag(e, {
        cursor: 'col-resize',
        move: (dx) => this.setWidth(w0 + dx),
        end: () => globalThis.localStorage?.setItem(WIDTH_KEY, String(this.width())),
      });
    });
  }

  button(act, iconName, ko, en, extra = '') { const label = this.tr(ko, en); return `<button type="button" class="scad-btn" data-scad-act="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${extra}>${icon(iconName)}</button>`; }

  /** The labels of the bars (again when the language changes). */
  chrome() {
    this.lang = this.app.lang();
    const B = (...a) => this.button(...a);
    this.el.querySelector('[data-scad-tools]').innerHTML = [
      B('preview', 'scadPreview', '미리 보기 (F5)', 'Preview (F5)'),
      B('render', 'scadRender', '렌더 (F6)', 'Render (F6)'),
      B('animate', 'scadAnimate', '애니메이션', 'Animate'),
      '<span class="scad-sep"></span>',
      B('find', 'scadFind', '찾기·바꾸기 (Ctrl+F)', 'Find and replace (Ctrl+F)'),
      B('goto', 'scadGotoLine', '줄로 가기 (Ctrl+G)', 'Go to line (Ctrl+G)'),
      B('comment', 'scadComment', '주석 켜기/끄기 (Ctrl+/)', 'Toggle comment (Ctrl+/)'),
      B('export', 'scadExportResult', '결과 내보내기', 'Export result'),
      B('help', 'scadCheatSheet', 'SCAD 언어 요약', 'SCAD language cheat sheet'),
      B('close', 'close', '편집기 닫기', 'Close the editor'),
    ].join('');
    const L = (ko, en) => escapeHtml(this.tr(ko, en));
    this.findBar.innerHTML = `
      <input class="scad-input" data-scad-find-q placeholder="${L('찾기', 'Find')}" aria-label="${L('찾기', 'Find')}">
      <span class="scad-count" data-scad-count></span>
      ${B('findPrev', 'scadFindPrev', '이전 (Shift+Enter)', 'Previous (Shift+Enter)')}${B('findNext', 'scadFindNext', '다음 (Enter)', 'Next (Enter)')}
      ${B('matchCase', 'scadMatchCase', '대소문자 구분', 'Match case', `aria-pressed="${this.caseSensitive}"`)}
      <input class="scad-input" data-scad-replace-q placeholder="${L('바꿀 글', 'Replace with')}" aria-label="${L('바꿀 글', 'Replace with')}">
      ${B('replace', 'replace', '바꾸기', 'Replace')}${B('replaceAll', 'scadReplaceAll', '모두 바꾸기', 'Replace all')}
      ${B('findClose', 'close', '찾기 닫기 (Esc)', 'Close find (Esc)')}`;
    const q = this.findBar.querySelector('[data-scad-find-q]');
    q.addEventListener('input', () => { this.refreshHits(); this.hit = this.hits.length ? 0 : -1; this.showHit(false); });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); this.hideFind(); }
    });
    this.findBar.querySelector('[data-scad-replace-q]').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.replaceOne(); } else if (e.key === 'Escape') { e.preventDefault(); this.hideFind(); }
    });
    this.animBar.innerHTML = `
      <div class="scad-anim-row">
        <label class="scad-anim-t">$t <input type="range" data-scad-frame min="0" step="1" aria-label="$t"></label><output data-scad-time></output>
      </div>
      <div class="scad-anim-row">
        <label>${L('FPS', 'FPS')} <input class="scad-input scad-num" type="number" min="1" max="60" step="1" data-scad-fps></label>
        <label>${L('단계', 'Steps')} <input class="scad-input scad-num" type="number" min="1" max="2000" step="1" data-scad-steps></label>
        ${B('stepBack', 'stepBack', '이전 단계', 'Step back')}${B('play', 'play', '재생', 'Play', 'data-scad-play')}${B('stepForward', 'stepForward', '다음 단계', 'Step forward')}
        <span class="scad-sep"></span>
        ${B('savePng', 'scadFrames', '프레임을 PNG(zip)로 저장', 'Save the frames as PNG images (zip)')}${B('saveWebm', 'scadVideo', 'WebM 동영상으로 저장', 'Save as a WebM video')}
      </div>`;
    const frame = this.animBar.querySelector('[data-scad-frame]');
    frame.addEventListener('input', () => { this.pause(); this.gotoFrame(Number(frame.value)); });
    const num = (sel, key, lo, hi) => this.animBar.querySelector(sel).addEventListener('change', (e) => {
      this.anim[key] = clamp(Math.round(Number(e.target.value) || lo), lo, hi);
      globalThis.localStorage?.setItem(ANIM_KEY, JSON.stringify({ fps: this.anim.fps, steps: this.anim.steps }));
      if (key === 'steps') this.anim.frame = Math.min(this.anim.frame, this.anim.steps - 1);
      this.animUi();
    });
    num('[data-scad-fps]', 'fps', 1, 60);
    num('[data-scad-steps]', 'steps', 1, 2000);
    this.animUi();
  }

  width() { return clamp(Number(globalThis.localStorage?.getItem(WIDTH_KEY)) || this.widthNow || 440, 260, Math.max(300, this.host.clientWidth - 240)); }
  setWidth(w) { this.widthNow = clamp(w, 260, Math.max(300, this.host.clientWidth - 240)); globalThis.localStorage?.setItem(WIDTH_KEY, String(this.widthNow)); this.place(); }

  /** Under the view tabs, at the left; the 3D view makes room. */
  place() {
    if (this.el.hidden) { this.host.style.removeProperty('--scad-editor-w'); this.host.classList.remove('scad-editing'); return; }
    const tabs = this.host.querySelector('#view-tabs');
    const top = tabs && !tabs.hidden ? tabs.offsetTop + tabs.offsetHeight : 0;
    this.el.style.top = `${top}px`;
    this.host.classList.add('scad-editing');
    this.host.style.setProperty('--scad-editor-w', `${this.widthNow ?? this.width()}px`);
  }

  // ───────────────────────── open / close / code

  get obj() { return this.doc?.get(this.name) ?? null; }

  open(name) {
    const doc = this.app.doc();
    const obj = doc?.get(name);
    if (!obj || obj.type !== 'scad.code') return null;
    if (this.name && this.name !== name) { this.commit(); this.pause(); }
    this.doc = doc; this.name = name;
    if (this.lang !== this.app.lang()) this.chrome();
    this.text.value = String(obj.props.Code ?? '');
    this.dirty = false; this.marks = []; this.brackets = null;
    this.el.hidden = false;
    this.widthNow = this.width();
    this.place();
    this.title();
    this.paint();
    this.animUi();
    this.text.focus();
    this.text.setSelectionRange(0, 0);
    this.refreshMarks();
    this.app.viewport?.resize?.();
    return this;
  }

  title() { const o = this.obj; this.el.querySelector('[data-scad-title]').innerHTML = `${icon('scadCode')}<span>${escapeHtml(o?.label ?? '')}</span>${o?.props.SourcePath ? `<small title="${escapeHtml(o.props.SourcePath)}">${escapeHtml(String(o.props.SourcePath).split(/[\\/]/).pop())}</small>` : ''}`; }

  close() {
    if (this.el.hidden) return;
    this.commit();
    this.pause();
    this.hideFind();
    this.el.hidden = true;
    this.name = null; this.doc = null;
    this.clearOverlays();
    this.place();
    this.app.viewport?.resize?.();
  }

  get isOpen() { return !this.el.hidden && Boolean(this.obj); }

  /** The text into the object (an undo step) when it changed; a linked file is written too (desktop). */
  commit() {
    const o = this.obj;
    if (!o) return false;
    const code = this.text.value;
    if (code === o.props.Code) { this.dirty = false; return false; }
    this.doc.transact(this.tr('코드 편집', 'Edit code'), () => this.doc.setProp(this.name, 'Code', code));
    this.dirty = false;
    const path = o.props.SourcePath;
    if (path && native.isDesktop()) {
      native.writeTextFile(path, code, `op-${Date.now()}`).then(() => native.fileStamps([path])).then(([s]) => { if (s) watchStamps.set(path, s.join(':')); }).catch((error) => this.app.notify('error', `${path}: ${native.errorText(error)}`));
    }
    return true;
  }

  /** The object's code changed outside (undo, a reload): the text follows unless it has edits of its own. */
  sync() {
    if (this.el.hidden) return;
    const o = this.obj;
    if (!o || this.app.doc() !== this.doc) { this.close(); return; }
    if (this.lang !== this.app.lang()) { this.chrome(); this.title(); }
    if (!this.dirty && this.text.value !== o.props.Code && document.activeElement !== this.text) { this.text.value = String(o.props.Code ?? ''); this.paint(); }
    this.updateOverlays();
    if (!this.anim.playing && !this.anim.busy) this.refreshMarks();
  }

  replaceCode(code) {
    const pos = this.text.selectionStart;
    this.text.value = code; this.dirty = false;
    this.text.setSelectionRange(Math.min(pos, code.length), Math.min(pos, code.length));
    this.paint();
  }

  // ───────────────────────── running

  playingOrBusy() { return this.anim.playing || this.anim.busy; }

  async preview() { return this.runAs(true); }
  async render() { return this.runAs(false); }

  async runAs(preview) {
    if (!this.obj) return null;
    this.pause();
    this.commit();
    const r = await showScript(this.app, this.name, preview);
    await this.refreshMarks({ report: true });
    this.setStatus(preview ? this.tr('미리 보기', 'Preview') : this.tr('렌더', 'Render'));
    return r;
  }

  /** The run of the object as it is now (cached): its messages go to the gutter and (asked) the report. */
  async refreshMarks({ report = false } = {}) {
    const o = this.obj;
    if (!o) return;
    const name = this.name;
    let run;
    try { run = await runObject(o); } catch { return; }
    if (this.name !== name) return;
    this.marks = messageLines(run, o.props.FileName || 'model.scad');
    this.paint();
    const err = this.marks.find((m) => m.kind === 'error');
    this.setStatus(err ? `${this.tr('오류', 'Error')} (${this.tr('줄', 'line')} ${err.line}): ${err.text}` : run.warnings.length ? `${this.tr('경고', 'Warnings')}: ${run.warnings.length}` : '');
    if (!report) return;
    for (const e of run.echoes) this.app.report(e, 'log');
    for (const w of run.warnings) this.app.report(`${o.label}: ${w}`, 'warning');
    if (run.error) for (const t of run.trace ?? []) this.app.report(t, 'error');
  }

  setStatus(message = '') {
    const { line, col } = lineCol(this.text.value, this.text.selectionStart);
    this.status.innerHTML = `<span>${this.tr('줄', 'Ln')} ${line}, ${this.tr('열', 'Col')} ${col}</span><span class="scad-msg" title="${escapeHtml(message)}">${escapeHtml(message)}</span>`;
    this.statusMessage = message;
  }

  // ───────────────────────── drawing the code

  queuePaint() { if (this.paintQueued) return; this.paintQueued = true; requestAnimationFrame(() => { this.paintQueued = false; this.paint(); }); }

  paint() {
    const text = this.text.value;
    const lines = highlightLines(text, { brackets: this.brackets, hits: this.hits });
    const kinds = new Map();
    for (const m of this.marks) if (kinds.get(m.line)?.kind !== 'error') kinds.set(m.line, m);
    const extraHit = this.hit >= 0 ? this.hits[this.hit] : null;
    const currentLine = extraHit ? lineCol(text, extraHit[0]).line : 0;
    this.hl.innerHTML = lines.map((l, k) => { const m = kinds.get(k + 1); return `<div class="scad-row${m ? ` ${m.kind}` : ''}${currentLine === k + 1 ? ' current' : ''}">${l}</div>`; }).join('');
    this.gutter.innerHTML = lines.map((_, k) => {
      const m = kinds.get(k + 1);
      return m ? `<div class="ln mark ${m.kind}" data-line="${k + 1}" title="${escapeHtml(m.text)}">${k + 1}</div>` : `<div class="ln" data-line="${k + 1}">${k + 1}</div>`;
    }).join('');
    this.syncScroll();
  }

  syncScroll() {
    const x = this.text.scrollLeft; const y = this.text.scrollTop;
    this.hl.style.transform = `translate(${-x}px, ${-y}px)`;
    this.gutter.style.transform = `translateY(${-y}px)`;
  }

  onCaret() {
    const { selectionStart: a, selectionEnd: b } = this.text;
    const next = a === b ? matchBracket(this.text.value, a) : null;
    if (JSON.stringify(next) !== JSON.stringify(this.brackets)) { this.brackets = next; this.queuePaint(); }
    this.setStatus(this.statusMessage ?? '');
  }

  // ───────────────────────── typing

  /** Replaces [from, to) by text as typing does (one undo step in the text box), then selects [s, e]. */
  edit(from, to, text, s = from + text.length, e = s) {
    this.text.focus();
    this.text.setSelectionRange(from, to);
    if (!document.execCommand?.('insertText', false, text)) {
      this.text.setRangeText(text, from, to, 'end');
      this.text.dispatchEvent(new Event('input', { bubbles: true }));
    }
    this.text.setSelectionRange(s, e);
    this.onCaret();
  }

  onKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const t = this.text; const v = t.value; const a = t.selectionStart; const b = t.selectionEnd;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (key === 'F5' || key === 'F6') { stop(); (key === 'F5' ? this.preview() : this.render()); return; }
    if (mod && key === '/') { stop(); this.toggleComment(); return; }
    if (mod && key.toLowerCase() === 'f') { stop(); this.showFind(false); return; }
    if (mod && key.toLowerCase() === 'h') { stop(); this.showFind(true); return; }
    if (mod && key.toLowerCase() === 'g') { stop(); this.gotoLine(); return; }
    if (key === 'Escape' && !this.findBar.hidden) { stop(); this.hideFind(); return; }
    if (mod || e.altKey) return;
    if (key === 'Enter') { stop(); this.edit(a, b, newlineIndent(v, a, UNIT)); return; }
    if (key === '}' && a === b) {
      const indent = dedentForClose(v, a, UNIT);
      if (indent != null) { stop(); const from = v.lastIndexOf('\n', a - 1) + 1; this.edit(from, a, `${indent}}`); return; }
    }
    if (key === 'Tab') {
      stop();
      const from = v.lastIndexOf('\n', a - 1) + 1;
      if (a === b && !e.shiftKey) { this.edit(a, b, UNIT); return; }
      // Several lines (or Shift+Tab): indent / dedent the lines of the selection.
      let to = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b); if (to < 0) to = v.length;
      const lines = v.slice(from, to).split('\n');
      const out = lines.map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : l.trim() ? UNIT + l : l)).join('\n');
      const d0 = (out.split('\n')[0].length - lines[0].length);
      this.edit(from, to, out, Math.max(from, a + d0), Math.max(from, b + out.length - (to - from)));
    }
  }

  toggleComment() {
    const t = this.text; const v = t.value;
    const r = toggleComment(v, t.selectionStart, t.selectionEnd);
    // The changed span only (a smaller undo step).
    let p = 0; while (p < v.length && p < r.text.length && v[p] === r.text[p]) p++;
    let q = 0; while (q < v.length - p && q < r.text.length - p && v[v.length - 1 - q] === r.text[r.text.length - 1 - q]) q++;
    this.edit(p, v.length - q, r.text.slice(p, r.text.length - q), r.start, r.end);
    return true;
  }

  async gotoLine(n = null) {
    let line = n;
    if (line == null) {
      const { line: cur } = lineCol(this.text.value, this.text.selectionStart);
      const total = this.text.value.split('\n').length;
      const v = await this.app.prompt({ title: this.tr('줄로 가기', 'Go to line'), label: `${this.tr('줄 번호', 'Line number')} (1–${total})`, value: String(cur), icon: 'scadGotoLine' });
      if (v == null) { this.text.focus(); return null; }
      line = Math.round(Number(v));
      if (!Number.isFinite(line)) return null;
    }
    const total = this.text.value.split('\n').length;
    line = clamp(line, 1, total);
    const at = lineOffset(this.text.value, line);
    this.text.focus();
    this.text.setSelectionRange(at, at);
    this.scrollToLine(line);
    this.onCaret();
    return line;
  }

  scrollToLine(line) {
    const lh = parseFloat(getComputedStyle(this.text).lineHeight) || 18;
    const y = (line - 1) * lh;
    if (y < this.text.scrollTop || y > this.text.scrollTop + this.text.clientHeight - lh * 2) this.text.scrollTop = Math.max(0, y - this.text.clientHeight / 3);
    this.syncScroll();
  }

  // ───────────────────────── find and replace

  showFind(replace = false) {
    if (this.el.hidden) return false;
    this.findBar.hidden = false;
    const q = this.findBar.querySelector('[data-scad-find-q]');
    const sel = this.text.value.slice(this.text.selectionStart, this.text.selectionEnd);
    if (sel && !sel.includes('\n')) q.value = sel;
    (replace ? this.findBar.querySelector('[data-scad-replace-q]') : q).focus();
    q.select?.();
    this.refreshHits();
    return true;
  }

  hideFind() { if (this.findBar.hidden) return; this.findBar.hidden = true; this.hits = []; this.hit = -1; this.paint(); if (!this.el.hidden) this.text.focus(); }

  refreshHits() {
    if (this.findBar.hidden) { this.hits = []; return; }
    const q = this.findBar.querySelector('[data-scad-find-q]').value;
    this.hits = findAll(this.text.value, q, { caseSensitive: this.caseSensitive });
    if (this.hit >= this.hits.length) this.hit = this.hits.length - 1;
    const c = this.findBar.querySelector('[data-scad-count]');
    if (c) c.textContent = q ? `${this.hits.length ? this.hit + 1 : 0}/${this.hits.length}` : '';
    this.queuePaint();
  }

  step(d) {
    this.refreshHits();
    if (!this.hits.length) return;
    const at = this.text.selectionEnd;
    if (this.hit < 0) this.hit = Math.max(0, this.hits.findIndex((h) => h[0] >= at));
    else this.hit = (this.hit + d + this.hits.length) % this.hits.length;
    this.showHit(true);
  }

  showHit(select) {
    this.refreshHits();
    const h = this.hits[this.hit];
    if (!h) return;
    if (select) this.text.setSelectionRange(h[0], h[1]);
    this.scrollToLine(lineCol(this.text.value, h[0]).line);
    this.paint();
  }

  replaceOne() {
    this.refreshHits();
    if (!this.hits.length) return;
    if (this.hit < 0) this.hit = 0;
    const [a, b] = this.hits[this.hit];
    const by = this.findBar.querySelector('[data-scad-replace-q]').value;
    this.edit(a, b, by);
    this.refreshHits();
    if (this.hits.length) { this.hit = Math.min(this.hit, this.hits.length - 1); this.showHit(true); }
    this.findBar.querySelector('[data-scad-replace-q]').focus();
  }

  replaceAll() {
    this.refreshHits();
    if (!this.hits.length) return 0;
    const by = this.findBar.querySelector('[data-scad-replace-q]').value;
    const v = this.text.value; let out = ''; let k = 0;
    for (const [a, b] of this.hits) { out += v.slice(k, a) + by; k = b; }
    out += v.slice(k);
    const n = this.hits.length;
    this.edit(0, v.length, out, 0, 0);
    this.refreshHits();
    this.setStatus(this.tr(`${n}곳을 바꿨습니다`, `Replaced ${n}`));
    return n;
  }

  // ───────────────────────── buttons

  act(what) {
    switch (what) {
      case 'preview': return this.preview();
      case 'render': return this.render();
      case 'animate': return this.toggleAnimate();
      case 'find': return this.findBar.hidden ? this.showFind(false) : this.hideFind();
      case 'goto': return this.gotoLine();
      case 'comment': return this.toggleComment();
      case 'export': this.commit(); return this.app.run?.('scad.exportResult');
      case 'help': return showCheatSheet(this.app);
      case 'close': return this.close();
      case 'findPrev': return this.step(-1);
      case 'findNext': return this.step(1);
      case 'matchCase': this.caseSensitive = !this.caseSensitive; this.findBar.querySelector('[data-scad-act="matchCase"]').setAttribute('aria-pressed', String(this.caseSensitive)); return this.refreshHits();
      case 'replace': return this.replaceOne();
      case 'replaceAll': return this.replaceAll();
      case 'findClose': return this.hideFind();
      case 'play': return this.anim.playing ? this.pause() : this.play();
      case 'stepBack': this.pause(); return this.gotoFrame(this.anim.frame - 1);
      case 'stepForward': this.pause(); return this.gotoFrame(this.anim.frame + 1);
      case 'savePng': return this.saveFrames('png');
      case 'saveWebm': return this.saveFrames('webm');
      default: return null;
    }
  }

  // ───────────────────────── animation

  toggleAnimate(show = this.animBar.hidden) {
    if (this.el.hidden) return false;
    this.animBar.hidden = !show;
    if (!show) this.pause();
    this.animUi();
    return show;
  }

  animUi() {
    const f = this.animBar.querySelector('[data-scad-frame]');
    if (!f) return;
    const { steps, frame, fps, playing } = this.anim;
    f.max = String(Math.max(0, steps - 1)); f.value = String(frame);
    this.animBar.querySelector('[data-scad-time]').textContent = `${(frame / steps).toFixed(4)}  (${frame + 1}/${steps})`;
    const fpsIn = this.animBar.querySelector('[data-scad-fps]'); if (document.activeElement !== fpsIn) fpsIn.value = String(fps);
    const stIn = this.animBar.querySelector('[data-scad-steps]'); if (document.activeElement !== stIn) stIn.value = String(steps);
    const play = this.animBar.querySelector('[data-scad-play]');
    const label = playing ? this.tr('멈춤', 'Pause') : this.tr('재생', 'Play');
    play.innerHTML = icon(playing ? 'pause' : 'play'); play.title = label; play.setAttribute('aria-label', label);
    play.setAttribute('aria-pressed', String(playing));
    this.el.querySelector('[data-scad-act="animate"]')?.setAttribute('aria-pressed', String(!this.animBar.hidden));
  }

  /** One frame: $t = frame / steps, the script runs again (a mesh only while playing) and the view follows. */
  async showFrame(frame, { playing = this.anim.playing } = {}) {
    if (!this.obj) return;
    const { steps } = this.anim;
    this.anim.frame = ((Math.round(frame) % steps) + steps) % steps;
    this.animUi();
    const prev = scadView(this.name);
    setScadView(this.name, { t: this.anim.frame / steps, playing, preview: prev.preview });
    this.doc.touch(this.name);
    const result = await this.doc.recompute();
    this.app.syncScene();
    for (const e of result?.errors ?? []) if (e.name === this.name) this.setStatus(`${this.tr('오류', 'Error')}: ${e.message}`);
  }

  async gotoFrame(frame) {
    if (this.anim.busy) return;
    this.commit();
    this.anim.busy = true;
    try { await this.showFrame(frame, { playing: false }); } finally { this.anim.busy = false; }
    await this.refreshMarks();
  }

  async play() {
    if (this.anim.playing || this.anim.busy || !this.obj) return;
    this.commit();
    if (this.animBar.hidden) this.toggleAnimate(true);
    this.anim.playing = true;
    this.animUi();
    const token = (this.playToken = {});
    while (this.anim.playing && this.playToken === token && this.obj) {
      const t0 = performance.now();
      this.anim.busy = true;
      try { await this.showFrame(this.anim.frame + 1, { playing: true }); } catch (error) { this.anim.playing = false; this.animUi(); this.setStatus(`${this.tr('오류', 'Error')}: ${error?.message ?? error}`); } finally { this.anim.busy = false; }
      const wait = 1000 / this.anim.fps - (performance.now() - t0);
      await sleep(Math.max(0, wait));
    }
  }

  /** Stops playing; the frame shown becomes a full result again (solid). */
  pause() {
    if (!this.anim.playing) return;
    this.anim.playing = false; this.playToken = null;
    this.animUi();
    if (!this.obj) return;
    const name = this.name;
    (async () => {
      while (this.anim.busy) await sleep(10);
      if (this.name !== name || this.anim.playing) return;
      setScadView(name, { playing: false });
      this.doc.touch(name);
      await this.app.recompute();
      await this.refreshMarks();
    })();
  }

  /** All frames of one cycle as PNG images in a zip, or as a WebM video (the 3D view's picture). */
  async saveFrames(kind) {
    const vp = this.app.viewport;
    if (!vp || !this.obj || this.anim.busy) return null;
    this.pause();
    while (this.anim.busy) await sleep(10);
    this.commit();
    const { steps, fps } = this.anim; const start = this.anim.frame; const stem = String(this.obj.label ?? 'model').replace(/[\\/:*?"<>|]+/g, '_');
    this.anim.busy = true;
    try {
      if (kind === 'png') {
        const files = {};
        for (let i = 0; i < steps; i++) {
          this.setStatus(this.tr(`프레임 ${i + 1}/${steps}`, `Frame ${i + 1}/${steps}`));
          await this.showFrame(i, { playing: true });
          files[`${stem}-${String(i).padStart(5, '0')}.png`] = dataUrlBytes(vp.captureUrl(vp.width, vp.height, 'image/png'));
        }
        const zip = zipSync(files, { level: 0 });
        this.setStatus(this.tr(`프레임 ${steps}개`, `${steps} frames`));
        return await this.app.saveFile(`${stem}-frames.zip`, zip, 'application/zip');
      }
      const canvas = vp.canvas;
      if (!canvas?.captureStream || typeof MediaRecorder === 'undefined') { this.app.notify('error', this.tr('이 환경에서는 동영상을 만들 수 없습니다.', 'Video recording is not available here.')); return null; }
      const stream = canvas.captureStream(0);
      const track = stream.getVideoTracks()[0];
      const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      const done = new Promise((r) => { rec.onstop = r; });
      rec.start();
      for (let i = 0; i < steps; i++) {
        this.setStatus(this.tr(`프레임 ${i + 1}/${steps}`, `Frame ${i + 1}/${steps}`));
        const t0 = performance.now();
        await this.showFrame(i, { playing: true });
        vp.render();
        track.requestFrame?.();
        await sleep(Math.max(5, 1000 / fps - (performance.now() - t0)));
      }
      rec.stop();
      await done;
      track.stop();
      const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
      this.setStatus(this.tr(`프레임 ${steps}개`, `${steps} frames`));
      return await this.app.saveFile(`${stem}.webm`, bytes, 'video/webm');
    } catch (error) {
      this.app.notify('error', String(error?.message ?? error));
      return null;
    } finally {
      this.anim.busy = false;
      await this.gotoFrame(start);
    }
  }

  // ───────────────────────── preview marks in the 3D view

  clearOverlays() {
    if (!this.overlay) return;
    this.overlay.removeFromParent();
    for (const m of this.overlay.children) { m.geometry.dispose(); m.material.dispose(); }
    this.overlay = null;
    this.app.viewport?.requestRender?.();
  }

  /** # objects see-through red, % objects see-through grey (preview results only). */
  updateOverlays() {
    const vp = this.app.viewport;
    const r = this.obj ? this.doc.results.get(this.name) : null;
    const list = r?.overlays ?? [];
    if (r === this.overlayOf && this.overlay?.parent) return;
    this.clearOverlays();
    this.overlayOf = r;
    if (!vp?.scene || !list.length || this.obj?.view?.Visibility === false) return;
    const group = new THREE.Group();
    group.name = 'scad-overlays';
    for (const o of list) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(o.mesh.vertices), 3));
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(o.mesh.triangles), 1));
      g.computeVertexNormals();
      const red = o.kind === 'highlight';
      const mat = new THREE.MeshStandardMaterial({ color: red ? 0xff2a2a : 0x9aa0a8, transparent: true, opacity: red ? 0.38 : 0.22, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 });
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = 10; mesh.userData.scadMark = o.kind;
      group.add(mesh);
    }
    vp.scene.add(group);
    this.overlay = group;
    vp.requestRender();
  }
}

// ───────────────────────── the cheat sheet

let cheat = null;
/** The SCAD language on one page (a window over the app); a click on an example puts it into the editor. */
export function showCheatSheet(app) {
  const tr = (ko, en) => (app.lang() === 'ko' ? ko : en);
  cheat?.remove();
  const el = document.createElement('div');
  el.className = 'scad-cheat-back';
  el.dataset.scadCheat = '';
  el.innerHTML = `<div class="scad-cheat" role="dialog" aria-label="${escapeHtml(tr('SCAD 언어 요약', 'SCAD language cheat sheet'))}">
    <div class="scad-cheat-head">${icon('scadCheatSheet')}<b>${escapeHtml(tr('SCAD 언어 요약', 'SCAD language cheat sheet'))}</b><small>${escapeHtml(tr('예를 누르면 편집기의 커서 자리에 넣습니다.', 'Click an example to put it at the editor\'s cursor.'))}</small>
      <button type="button" class="scad-btn scad-cheat-close" data-cheat-close title="${escapeHtml(tr('닫기', 'Close'))}" aria-label="${escapeHtml(tr('닫기', 'Close'))}">${icon('close')}</button></div>
    <div class="scad-cheat-body">${CHEAT_SHEET.map((s) => `<section><h4>${escapeHtml(tr(s.ko, s.en))}</h4>${s.items.map((i) => `<button type="button" class="scad-cheat-item" data-cheat-code="${escapeHtml(i.code)}"><code>${escapeHtml(i.code)}</code><span>${escapeHtml(tr(i.ko, i.en))}</span></button>`).join('')}</section>`).join('')}</div>
  </div>`;
  const close = () => { el.remove(); if (cheat === el) cheat = null; document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.closest('[data-cheat-close]')) { close(); return; }
    const item = e.target.closest('[data-cheat-code]');
    if (!item) return;
    const ed = app.scadEditor?.();
    if (ed) { const t = ed.text; ed.edit(t.selectionStart, t.selectionEnd, item.dataset.cheatCode); close(); } else {
      native.clipboardWrite?.(item.dataset.cheatCode).catch?.(() => {});
      app.notify('info', tr('클립보드에 복사했습니다.', 'Copied to the clipboard.'));
    }
  });
  (document.querySelector('#app') ?? document.body).append(el);
  cheat = el;
  el.querySelector('[data-cheat-close]').focus();
  return el;
}

// ───────────────────────── linked files and library folders (desktop)

const watchStamps = new Map(); // path → 'modified:length' last seen
const joinPath = (dir, rel) => (/^([a-z]:[\\/]|[\\/])/i.test(rel) || !dir ? rel : `${dir.replace(/[\\/]+$/, '')}/${rel}`);

/**
 * Desktop: include / use / import files come from the linked file's folder, then the library folders; every
 * second the linked files of open scripts are checked and read again when another program saved them.
 */
export function startScadFileSupport(app) {
  if (!native.isDesktop()) return;
  setScadFileLoader(async (path, { dir }) => {
    const rel = String(path).replace(/^<|>$/g, '');
    const candidates = [...new Set([dir && joinPath(dir, rel), /^([a-z]:[\\/]|[\\/])/i.test(rel) ? rel : null, ...libraryPaths().map((l) => joinPath(l, rel))].filter(Boolean))];
    if (!candidates.length) return null;
    const exists = await native.pathsExist(candidates).catch(() => candidates.map(() => false));
    const hit = candidates.find((_, i) => exists[i]);
    if (!hit) return null;
    return dataUrlBytes(`x,${await native.readBase64File(hit, `scad-${Date.now()}`)}`);
  });
  let checking = false;
  setInterval(async () => {
    if (checking) return;
    const doc = app.doc();
    const linked = (doc?.list() ?? []).filter((o) => o.type === 'scad.code' && o.props.SourcePath && o.props.AutoReload !== false);
    if (!linked.length) return;
    checking = true;
    try {
      const stamps = await native.fileStamps(linked.map((o) => o.props.SourcePath));
      for (const [i, o] of linked.entries()) {
        const path = o.props.SourcePath; const s = stamps[i];
        if (!s) continue;
        const key = s.join(':');
        const seen = watchStamps.get(path);
        watchStamps.set(path, key);
        if (seen === undefined || seen === key) continue;
        const code = await native.readTextFile(path, `scad-${Date.now()}`);
        if (app.doc() !== doc || !doc.get(o.name) || code === o.props.Code) continue;
        doc.transact(app.lang() === 'ko' ? '연결된 파일 다시 읽기' : 'Reload linked file', () => doc.setProp(o.name, 'Code', code));
        const ed = app.scadEditor?.();
        if (ed?.name === o.name) ed.replaceCode(code);
        app.report(app.lang() === 'ko' ? `다시 읽음: ${path}` : `Reloaded ${path}`, 'log');
        if (ed?.name === o.name) await ed.preview(); else await showScript(app, o.name, true);
      }
    } catch { /* the next check tries again */ } finally { checking = false; }
  }, 1000);
}

/** Desktop: a .scad file on disk becomes a script object linked to it (read again when it changes). */
export async function linkScadFile(app, { dir = null } = {}) {
  const tr = (ko, en) => (app.lang() === 'ko' ? ko : en);
  const paths = await native.chooseFiles(dir, [{ name: `${tr('SCAD 스크립트', 'SCAD script')} (*.scad)`, extensions: ['scad'] }], false);
  const path = Array.isArray(paths) ? paths[0] : paths;
  if (!path) return null;
  const code = await native.readTextFile(path, `scad-${Date.now()}`);
  const base = String(path).split(/[\\/]/).pop();
  const doc = app.doc();
  let name = null;
  app.transact(tr('외부 .scad 파일 열기', 'Open external .scad file'), () => {
    name = doc.addObject('scad.code', { props: { Code: code, FileName: base, SourcePath: path, AutoReload: true }, label: doc.uniqueLabel(base.replace(/\.[^.]+$/, '')) }).name;
  });
  const s = (await native.fileStamps([path]))[0];
  if (s) watchStamps.set(path, s.join(':'));
  app.select?.([name]);
  app.editScadCode?.(name);
  await showScript(app, name, true);
  return name;
}
