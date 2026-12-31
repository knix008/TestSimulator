// The formula editor: the formula is written where it is seen. The engine (latexcore: formula.rs) turns the source into
// MathML whose parts know their letters of the source, so the caret, what is chosen and every change are places in the
// source, and the field with the source below shows the same thing. The window stays open beside the document.
import { openDialog } from '../ui/dialog.js';
import { setSelectValue } from '../ui/selects.js';
import { showMenu } from '../ui/menu.js';
import { T } from '../i18n.js';
import * as native from '../platform/native.js';
import { start, call, bytesOf } from '../engine.js';
import { tex as typeset } from '../platform/backend.js';
import { MATH, SIGNS } from '../inserts.js';
import { OFTEN, FUNCTIONS, READY } from '../formulas.js';
import { esc, icon, options, later, recall, remember } from './kit.js';

const SHAPES = MATH.slice(1);
const LINES = ['align', 'align*', 'gather', 'gather*'];
const TURNS = { '<=': '\\leq', '>=': '\\geq', '!=': '\\neq', '->': '\\to', '=>': '\\Rightarrow', '+-': '\\pm', '-+': '\\mp', '~~': '\\approx', '<<': '\\ll', '>>': '\\gg' };
/** What a word followed by a space, or a name after \, puts in. */
const NAMES = new Map();
/** How a tool looks: a drawing, or the sign itself. */
const drawn = (face) => (face?.startsWith('math:') ? icon(face) : esc(face ?? ''));
for (const f of FUNCTIONS) NAMES.set(f, { tex: `\\${f} `, name: f, face: f });
for (const g of SIGNS) for (const [c, s, pkg, words] of g[3]) if (!words) NAMES.set(c.slice(1), { tex: `${c} `, name: c.slice(1), face: s, pkg });
for (const g of SHAPES) for (const [id, ko, en, face, tex] of g[3]) { const c = /^#?\{?\w?\}?\\([A-Za-z]+)/.exec(tex)?.[1]; const x = { tex, ko, en, face, name: c && c !== 'begin' && c !== 'left' ? c : id }; for (const n of [x.name, id]) if (!NAMES.has(n) || n === id && !NAMES.get(n).ko) NAMES.set(n, x); }
for (const [n, of] of [['inf', 'infty'], ['matrix', 'pmatrix'], ['integral', 'int'], ['root', 'root'], ['ge', 'geq'], ['le', 'leq'], ['ne', 'neq'], ['grad', 'nabla'], ['R', 'bb']]) if (!NAMES.has(n) && NAMES.has(of)) NAMES.set(n, NAMES.get(of));

/** { tex, kind, given } — host.formula(answer) puts it into the document; the window may stay. */
export async function formula({ tex, kind, given, own = true }, host, { width, height }) {
  await start();
  const KINDS = [['inline', T('글 안의 수식 $…$', 'In the text $…$')], ['display', T('따로 놓기 \\[…\\]', 'On its own \\[…\\]')], ['equation', T('번호 있는 수식 (equation)', 'Numbered (equation)')], ['align', T('줄 맞춤 (align)', 'Aligned (align)')], ['align*', T('줄 맞춤, 번호 없이 (align*)', 'Aligned, no numbers (align*)')], ['gather', T('가운데 모음 (gather)', 'Centred lines (gather)')]];
  let how = kind; if (!KINDS.some((k) => k[0] === how)) KINDS.push([how, how]);
  let page = recall('formulaPage', 'shapes'); let size = recall('formulaSize', 30); let kept = recall('formulas', []); let counts = recall('formulaSigns', {});
  let src = tex; let a = src.length; let f = src.length; let bad = ''; let stops = []; const past = []; let next = []; let ask = null; let keeping = () => {};
  const TABS = [...SHAPES.map(([id, ko, en, list]) => [id, list[0][3], T(ko, en)]), ['functions', 'sign:sin', T('함수', 'Functions')], ...SIGNS.filter((g) => g[0] !== 'words').map(([id, ko, en, list]) => [`s.${id}`, `sign:${list[0][1]}`, T(ko, en)]), ['ready', 'bookmark', T('준비된 수식', 'Ready formulas')], ['kept', 'star', T('최근에 쓴 수식', 'My formulas')]];
  if (!TABS.some((t) => t[0] === page)) page = 'shapes';
  const tool = (what, glyph, label, key = '') => `<button type="button" class="tool-button" data-fe="${what}" title="${esc(label)}${key ? ` (${key})` : ''}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
  const bar = '<span class="tool-sep"></span>';
  const r = await openDialog({
    id: 'formula', title: T('수식 편집기', 'Formula editor'), icon: 'equationEdit', width, height, className: 'formula-dialog', modeless: true,
    body: `<div class="fe"><div class="fe-often" data-align-column></div><aside class="fe-side" data-align-column><nav class="fe-tabs"></nav><h3 class="fe-name"></h3><div class="fe-tools"></div></aside>
      <div class="fe-main"><div class="fe-bar">${tool('undo', 'undo', T('되돌리기', 'Undo'), 'Ctrl+Z')}${tool('redo', 'redo', T('다시 실행', 'Redo'), 'Ctrl+Y')}${bar}${tool('rowAdd', 'rowBelow', T('줄 추가', 'Add a row'), 'Enter')}${tool('colAdd', 'colRight', T('칸 추가', 'Add a column'))}${tool('rowDrop', 'rowDelete', T('줄 지우기', 'Delete the row'))}${tool('colDrop', 'colDelete', T('칸 지우기', 'Delete the column'))}${bar}${tool('copy', 'copy', T('LaTeX 복사', 'Copy the LaTeX'))}${tool('mathml', 'mdCode', T('MathML 복사 (워드 프로세서용)', 'Copy as MathML (for word processors)'))}${tool('picture', 'exportImage', T('그림으로 저장', 'Save as a picture'))}${tool('keep', 'star', T('내 수식에 담기', 'Keep among my formulas'))}${tool('clear', 'clear', T('비우기', 'Empty it'))}${bar}${tool('less', 'zoomOut', T('작게 보기', 'Smaller'))}${tool('more', 'zoomIn', T('크게 보기', 'Larger'))}<span class="grow"></span><select data-fe="kind" aria-label="${T('종류', 'Kind')}" title="${T('종류', 'Kind')}">${options(how, KINDS)}</select></div>
        <div class="fe-view" role="textbox" aria-label="${T('수식', 'Formula')}"><div class="fe-math"></div><div class="fe-chosen"></div><i class="fe-caret"></i><textarea class="fe-type" autofocus spellcheck="false" autocomplete="off" aria-label="${T('수식', 'Formula')}"></textarea><div class="fe-ask" hidden></div></div>
        <p class="fe-note"></p><div class="fe-label">${icon('mdCode')}<span>LaTeX</span></div><textarea class="fe-text" spellcheck="false" aria-label="LaTeX"></textarea></div></div>`,
    buttons: own ? [...(given ? [] : [{ id: 'again', label: T('넣고 새로 쓰기', 'Insert, write another'), icon: 'add' }]), { id: 'cancel', label: T('닫기', 'Close'), icon: 'close' }, { id: 'ok', label: given ? T('바꾸기', 'Change') : T('넣기', 'Insert'), icon: 'check', primary: true }] : [{ id: 'cancel', label: T('닫기', 'Close'), icon: 'close' }, { id: 'ok', label: T('LaTeX 복사', 'Copy the LaTeX'), icon: 'copy', primary: true }],
    onMount: (box) => {
      const $ = (q) => box.querySelector(q); const view = $('.fe-view'); const math = $('.fe-math'); const type = $('.fe-type'); const field = $('.fe-text'); const caret = $('.fe-caret'); const chosen = $('.fe-chosen');
      field.value = src;
      // ───────── drawing
      const zoomed = () => { const z = view.getBoundingClientRect().width / view.offsetWidth || 1; return z; };
      const area = (el) => { const v = view.getBoundingClientRect(); const z = zoomed(); const b = el.getBoundingClientRect(); return { x: (b.left - v.left) / z + view.scrollLeft, y: (b.top - v.top) / z + view.scrollTop, w: b.width / z, h: b.height / z }; };
      function measure() {
        stops = [];
        const put = (p, x, b, row) => { if (!stops.some((s) => s.p === p && s.row === row)) { const h = Math.max(b.h, size * 0.9); stops.push({ p, x, y: b.y + (b.h - h) / 2, h, row }); } };
        for (const row of math.querySelectorAll('.r')) {
          const from = Number(row.dataset.a); const to = Number(row.dataset.b); const b = area(row);
          if (row.classList.contains('w')) { const t = row.querySelector('mtext')?.firstChild; if (from === to || !t) { put(from, b.x + b.w / 2, b, row); continue; } for (let i = 0; i <= to - from; i += 1) { const g = document.createRange(); g.setStart(t, Math.min(i, t.length)); g.setEnd(t, Math.min(i, t.length)); const q = area(g); put(from + i, q.h ? q.x : b.x + b.w * i / (to - from), b, row); } continue; }
          if (row.classList.contains('none')) { put(from + (to - from > 1 ? 1 : 0), b.x + b.w / 2, b, row); continue; }
          const items = [...row.children]; put(Number(items[0].dataset.s), area(items[0]).x, area(items[0]), row);
          for (const i of items) { const q = area(i); if (i.dataset.m) { const base = i.firstElementChild.firstElementChild; const m = area(base); put(Number(i.dataset.m), m.x + m.w, m, row); } put(Number(i.dataset.e), q.x + q.w, q, row); }
        }
        stops.sort((x, y) => x.p - y.p);
      }
      const stopAt = (p) => { let best = stops[0]; for (const s of stops) if (Math.abs(s.p - p) < Math.abs(best.p - p)) best = s; return best; };
      function place() {
        const s = stopAt(f); caret.hidden = !s; if (!s) return; f = s.p;
        const none = s.row.classList.contains('none'); caret.style.cssText = `left:${s.x - (none ? 0 : 1)}px;top:${s.y}px;height:${s.h}px`; type.style.left = `${s.x}px`; type.style.top = `${s.y + s.h - 18}px`;
        for (const x of math.querySelectorAll('.here')) x.classList.remove('here'); s.row.classList.add('here');
        const [x, y] = span(); chosen.innerHTML = ''; if (x < y) for (const i of math.querySelectorAll('.i')) { if (Number(i.dataset.s) >= x && Number(i.dataset.e) <= y && !(i.parentElement.closest('.i') && Number(i.parentElement.closest('.i').dataset.s) >= x && Number(i.parentElement.closest('.i').dataset.e) <= y)) { const q = area(i); chosen.insertAdjacentHTML('beforeend', `<i style="left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px"></i>`); } }
        const cell = s.row.closest('mtd'); for (const k of ['rowAdd', 'colAdd', 'rowDrop', 'colDrop']) $(`[data-fe="${k}"]`).disabled = !cell || k.endsWith('Drop') && (k === 'rowDrop' ? cell.parentElement.parentElement.children.length : cell.parentElement.children.length) < 2;
        $('[data-fe="undo"]').disabled = !past.length; $('[data-fe="redo"]').disabled = !next.length;
        const v = view; if (s.x < v.scrollLeft + 10) v.scrollLeft = s.x - 30; else if (s.x > v.scrollLeft + v.clientWidth - 10) v.scrollLeft = s.x - v.clientWidth + 30; if (s.y < v.scrollTop) v.scrollTop = s.y - 10; else if (s.y + s.h > v.scrollTop + v.clientHeight) v.scrollTop = s.y + s.h - v.clientHeight + 10;
        caret.style.animation = 'none'; void caret.offsetWidth; caret.style.animation = '';
      }
      /** Shows the source; `braces`: slots without braces get them (writing in the picture). */
      function draw(braces = false) {
        math.style.fontSize = `${size}px`;
        try {
          const v = call('formula', { tex: src, block: how !== 'inline', at: [a, f], braces }); if (braces && v.tex !== src) { src = v.tex; [a, f] = v.at; }
          math.innerHTML = v.html; bad = ''; const unknown = math.querySelector('.unknown'); $('.fe-note').className = `fe-note ${unknown ? 'warn' : ''}`;
          $('.fe-note').textContent = unknown ? `${T('여기서는 그릴 수 없는 명령입니다 (조판에는 쓸 수 있습니다)', 'This command is not drawn here (typesetting may know it)')}: ${unknown.textContent}` : T('바로 쓰세요: x^2, x_1, a/b · \\ 와 이름(\\분수, \\sqrt) · alpha 다음에 빈칸 → α · Tab 다음 칸 · Enter 새 줄', 'Just write: x^2, x_1, a/b · \\ and a name (\\frac, \\sqrt) · alpha and a space → α · Tab next slot · Enter new line');
          if (document.activeElement !== field || field.value !== src) { if (field.value !== src) field.value = src; }
          measure(); place();
        } catch (e) { bad = String(e.message ?? e); $('.fe-note').className = 'fe-note wrong'; $('.fe-note').textContent = `${T('아직 완성되지 않았습니다', 'Not finished yet')}: ${bad}`; caret.hidden = true; chosen.innerHTML = ''; }
        view.classList.toggle('empty', !src.trim());
      }
      const mark = () => { past.push([src, a, f, how]); if (past.length > 300) past.shift(); next = []; };
      const back = (from, to) => { const x = from.pop(); if (!x) return; to.push([src, a, f, how]); [src, a, f, how] = x; kindIs(how); field.value = src; draw(); };
      const kindIs = (k) => { how = k; setSelectValue($('select[data-fe="kind"]'), k); };
      // ───────── changes in the source
      /** What is chosen, as whole things of one slot. */
      function span() {
        const x = Math.min(a, f); const y = Math.max(a, f); if (x === y) return [x, y];
        let best = null; for (const row of math.querySelectorAll('.r')) if (Number(row.dataset.a) <= x && Number(row.dataset.b) >= y && (!best || best.contains(row))) best = row; if (!best) return [x, y]; if (best.classList.contains('w')) return [x, y];
        const l = [...best.children].filter((i) => Number(i.dataset.s) < y && Number(i.dataset.e) > x); if (!l.length) return [x, y]; const m = l.length === 1 && l[0].dataset.m && x >= Number(l[0].dataset.m) ? Number(l[0].dataset.m) : Number(l[0].dataset.s); return [m, Number(l[l.length - 1].dataset.e)];
      }
      const words = () => stopAt(f)?.row.classList.contains('w');
      /** Puts `text` in place of [from, to]; the caret at `at` in it (its end), or a chosen part. */
      function change(from, to, text, at = null, to2 = null) {
        mark(); let t = text; const before = src.slice(0, from); const after = src.slice(to); let lead = '';
        if (!words() && /\\[A-Za-z]+$/.test(before) && /^[A-Za-z]/.test(t)) lead = ' '; if (/\\[A-Za-z]+$/.test(lead ? '' : t || before) && /^[A-Za-z]/.test(after) && (t ? /\\[A-Za-z]+$/.test(t) : true)) t += ' ';
        src = before + lead + t + after; const p = from + lead.length; a = p + (at ?? text.length); f = to2 === null ? a : p + to2; draw(true);
      }
      /** A shape or a sign, with its places to fill in; what is chosen goes into the first. */
      function insert(template, from = null, to = null) {
        const [x, y] = from === null ? span() : [from, to]; const held = from === null ? src.slice(x, y) : ''; const t = template.replace(/⏎\s*/g, ' '); let out = ''; let last = 0; let first = null; let used = false;
        for (const m of t.matchAll(/#\{((?:[^{}]|\{[^}]*\})*)\}/g)) { out += t.slice(last, m.index); let w = m[1]; if (!used && held) { w = held; used = true; } else if (!first) first = [out.length, out.length + w.length]; out += w; last = m.index + m[0].length; }
        out += t.slice(last); if (!used && held && t === template && !/#\{/.test(template)) { /* a sign in place of what was chosen */ }
        const tail = /^\\[A-Za-z]+ $/.test(out) && !/^[A-Za-z]/.test(src.slice(y)) ? out.trimEnd() : out; if (words()) { const w = stopAt(f).row; const at = Number(w.dataset.b) + 1; a = f = at; change(at, at, tail, first?.[0] ?? null, first?.[1] ?? null); return; }
        change(x, y, tail, first?.[0] ?? null, first?.[1] ?? null);
      }
      const rowOf = () => stopAt(f)?.row; const itemsOf = (row) => [...row.children].filter((x) => x.classList.contains('i'));
      const num = (el, k) => Number(el.dataset[k]);
      function erase(dir) {
        const [x, y] = span(); if (x !== y) { change(x, y, ''); return; } const s = stopAt(f); if (!s) return; const row = s.row;
        if (row.classList.contains('w') && num(row, 'a') !== num(row, 'b')) { const [p, q] = dir < 0 ? [f - 1, f] : [f, f + 1]; if (p >= num(row, 'a') && q <= num(row, 'b')) { change(p, q, ''); return; } }
        const none = row.classList.contains('none'); const l = none || row.classList.contains('w') ? [] : itemsOf(row); const it = l.find((i) => (dir < 0 ? num(i, 'e') === f : num(i, 's') === f));
        const scripted = l.find((i) => i.dataset.m && num(i, 'm') === f);
        if (it) {
          const slots = [...it.querySelectorAll('.r')].filter((q) => q.parentElement.closest('.i') === it || it.dataset.m && !it.firstElementChild.firstElementChild.contains(q)); if (!slots.length) { change(num(it, 's'), num(it, 'e'), ''); return; }
          if (slots.every((q) => q.classList.contains('none'))) { change(it.dataset.m ? num(it, 'm') : num(it, 's'), num(it, 'e'), ''); return; } const q = dir < 0 ? slots[slots.length - 1] : slots[0]; a = f = dir < 0 ? num(q, 'b') : num(q, 'a'); place(); return;
        }
        if (scripted && dir < 0) { const base = scripted.firstElementChild.firstElementChild; if (!base.dataset.s) return; if (!base.querySelector('.r')) change(num(base, 's'), num(base, 'e'), ''); else { a = f = num([...base.querySelectorAll('.r')].pop(), 'b'); place(); } return; }
        const up = row.parentElement.closest('.i'); if (!up || dir > 0) return; const from = up.dataset.m ? num(up, 'm') : num(up, 's');
        const mine = [...up.querySelectorAll('.r')].filter((q) => q.parentElement.closest('.i') === up); const all = up.querySelector('mtable') ? [...up.querySelectorAll('.r')].filter((q) => q.closest('.i') && q.parentElement.closest('.i') === up) : mine;
        if (all.every((q) => q.classList.contains('none'))) { change(from, num(up, 'e'), ''); return; } if (row.closest('mtd') && up.querySelector('mtable')?.contains(row)) { step(-1); return; }
        // The frame goes, what is in its slots stays.
        const inner = all.map((q) => src.slice(num(q, 'a'), num(q, 'b')).trim()).filter(Boolean).join(' '); change(from, num(up, 'e'), inner, 0);
      }
      function step(dir, choose = false) {
        const [x, y] = span(); if (!choose && x !== y) { a = f = dir < 0 ? x : y; place(); return; } const l = [...new Set(stops.map((s) => s.p))]; const n = l.find ? (dir < 0 ? [...l].reverse().find((p) => p < f) : l.find((p) => p > f)) : null; if (n === undefined) return; f = n; if (!choose) a = f; place();
      }
      function leap(dir, choose) { const s = stopAt(f); let best = null; let least = Infinity; for (const q of stops) { const d = dir < 0 ? s.y - (q.y + q.h / 2) : (q.y + q.h / 2) - (s.y + s.h); if (d <= 0) continue; const far = d + Math.abs(q.x - s.x) * 1.5; if (far < least) { least = far; best = q; } } if (best) { f = best.p; if (!choose) a = f; place(); } else ends(dir, choose); }
      function ends(dir, choose) { const row = rowOf(); const l = stops.filter((s) => s.row === row); const p = (dir < 0 ? l[0] : l[l.length - 1])?.p; f = p === f ? (dir < 0 ? stops[0] : stops[stops.length - 1]).p : p; if (!choose) a = f; place(); }
      /** Tab: the next slot, its contents chosen, so that writing takes their place. */
      function hop(dir) { const here = rowOf(); const l = [...math.querySelectorAll('.r')].filter((q) => q !== math.querySelector('.r') && !q.querySelector('mtable')).sort((x, y) => num(x, 'a') - num(y, 'a')); const x = Math.min(a, f); const q = dir > 0 ? l.find((r2) => r2 !== here && num(r2, 'a') > x) : [...l].reverse().find((r2) => r2 !== here && num(r2, 'b') < x); const up = here?.parentElement.closest('.i'); if (!q || dir > 0 && up && num(q, 'a') > num(up, 'e')) { if (up) { a = f = dir > 0 ? num(up, 'e') : num(up, 's'); place(); return; } if (!q) return; } const s = stops.filter((z) => z.row === q); a = s[0].p; f = s[s.length - 1].p; place(); }
      function script(sign) {
        const [x, y] = span(); if (x !== y) { change(x, y, `{${src.slice(x, y)}}${sign}{}`, y - x + 4); return; } const s = stopAt(f); const it = s.row.classList.contains('w') || s.row.classList.contains('none') ? null : itemsOf(s.row).find((i) => i.dataset.m && (num(i, 'e') === f || num(i, 'm') === f));
        if (it) { const tag = it.firstElementChild.localName; const parts = [...it.firstElementChild.children].slice(1); const has = { msub: '_', munder: '_', msup: '^', mover: '^' }[tag] ?? '_^'; if (has.includes(sign)) { const q = parts[has.length === 2 && sign === '^' ? 1 : 0]; a = f = num(q, 'b'); place(); return; } const e = num(it, 'e'); change(e, e, `${sign}{}`, 2); return; }
        change(f, f, s.row.classList.contains('none') ? `x${sign}{}` : `${sign}{}`, s.row.classList.contains('none') ? 3 : 2);
      }
      function over() {
        const [x, y] = span(); if (x !== y) { change(x, y, `\\frac{${src.slice(x, y)}}{}`, y - x + 8); return; } const row = rowOf(); const l = row.classList.contains('none') ? [] : itemsOf(row).filter((i) => num(i, 'e') <= f); let from = f; let deep = 0;
        for (let k = l.length - 1; k >= 0; k -= 1) { const t = src.slice(num(l[k], 's'), num(l[k], 'e')); if (t === ')') deep += 1; else if (t === '(') { if (!deep) break; deep -= 1; if (!deep) { from = num(l[k], 's'); if (k && /^(\\[a-z]+|[a-z])$/i.test(src.slice(num(l[k - 1], 's'), num(l[k - 1], 'e')))) continue; break; } } else if (!deep && l[k].firstElementChild?.localName === 'mo' && !/^\\(sum|prod|int)/.test(t) || !deep && /^(,|;|\\[,;:!]|\\q?quad)$/.test(t)) break; from = num(l[k], 's'); }
        if (deep) from = f; const top = src.slice(from, f).trim(); if (top) change(from, f, `\\frac{${top}}{}`, top.length + 8); else change(f, f, '\\frac{}{}', 6);
      }
      // ───────── rows and columns
      function cells(what) {
        const row = rowOf(); const cell = row?.closest('mtd'); if (!cell) { if (what !== 'rowAdd') return; if (!LINES.includes(how)) { kindIs('align*'); } const top = math.querySelector('.r'); const e = num(top, 'b'); if (f === e || top !== row) change(e, e, ' \\\\ '); else change(f, f, ' \\\\ '); return; }
        const line = cell.parentElement; const at = [...line.children].indexOf(cell); const slot = (c) => c.querySelector('.r'); const lineEnd = (l) => num(slot(l.lastElementChild), 'b'); const lines = [...line.parentElement.children];
        if (what === 'rowAdd') { const e = lineEnd(line); const n = line.children.length; const lead = ' \\\\ '; change(e, e, lead + ' & '.repeat(n - 1), lead.length); return; }
        if (what === 'rowDrop') { const n = lines.indexOf(line); const last = n === lines.length - 1; change(last ? lineEnd(lines[n - 1]) : num(slot(line.firstElementChild), 'a'), last ? lineEnd(line) : num(slot(lines[n + 1].firstElementChild), 'a'), last ? '' : ' ', 0); return; }
        mark(); let to = 0; const grid = cell.closest('mtable'); const it = grid.closest('.i'); const s0 = it ? num(it, 's') : 0;
        for (const l of lines.reverse()) { const c = l.children[at]; if (!c) continue; if (what === 'colAdd') { const e = num(slot(c), 'b'); src = `${src.slice(0, e)} & ${src.slice(e)}`; if (l === line) to = e + 3; else if (to) to += 3; } else { const [x, y] = at < l.children.length - 1 ? [num(slot(c), 'a'), num(slot(l.children[at + 1]), 'a')] : [num(slot(l.children[at - 1]), 'b'), num(slot(c), 'b')]; src = src.slice(0, x) + src.slice(y); if (l === line) to = x; else if (to) to -= y - x; } }
        const m = /^\\begin\{array\}\{([^}]*)\}/.exec(src.slice(s0)); if (m) { let n = -1; const spec = what === 'colAdd' ? m[1].replace(/[lcr]/g, (c) => { n += 1; return n === at ? `${c}c` : c; }) : m[1].replace(/[lcr]/g, (c) => { n += 1; return n === at ? '' : c; }); src = src.slice(0, s0) + m[0].replace(`{${m[1]}}`, `{${spec}}`) + src.slice(s0 + m[0].length); to += spec.length - m[1].length; }
        a = f = to; draw(true);
      }
      // ───────── what is typed
      function typed(t) {
        for (const c of t) {
          if (words()) { if (c === '\n') continue; const [x, y] = span(); change(x, y, '%#$&_{}'.includes(c) ? `\\${c}` : c); continue; }
          if (c === '^' || c === '_') script(c); else if (c === '/') over(); else if (c === '\\') { openAsk(); return; } else if (c === ' ') spaced(); else if (c === '&') { const cell = rowOf().closest('mtd'); if (cell?.nextElementSibling) { a = f = num(cell.nextElementSibling.querySelector('.r'), 'a'); place(); } else if (cell || LINES.includes(how)) { const [x, y] = span(); change(x, y, ' & '); } } else if ('%#$'.includes(c)) { const [x, y] = span(); change(x, y, `\\${c}`); } else if (c === '{' || c === '}') { const [x, y] = span(); change(x, y, `\\${c}`); } else if (c === '*') { const [x, y] = span(); change(x, y, '\\cdot'); } else if (c.charCodeAt(0) > 0x2e80 || /\p{L}/u.test(c) && c > '\u007f' && c < '\u0370') { const [x, y] = span(); change(x, y, `\\text{${c}}`, 6 + c.length); } else {
            const [x, y] = span(); change(x, y, c); const two = src.slice(f - 2, f); if (TURNS[two]) { past.pop(); change(f - 2, f, TURNS[two]); } else if (src.slice(f - 3, f) === '...') { past.pop(); change(f - 3, f, '\\dots'); }
          }
        }
      }
      function spaced() {
        const [x, y] = span(); if (x !== y) { a = f = y; place(); return; } const row = rowOf(); const from = num(row, 'a'); const w = /(\\?)([A-Za-z]+)$/.exec(src.slice(from, f));
        if (w && !w[1]) for (let n = w[2].length; n > 1; n -= 1) { const e = NAMES.get(w[2].slice(-n)); if (e) { insert(e.tex, f - n, f); return; } }
        const l = stops.filter((s) => s.row === row); const up = row.parentElement.closest('.i'); if (up && l[l.length - 1].p === f && !row.closest('mtd') && !row.classList.contains('none')) { a = f = num(up, 'e'); place(); return; } change(f, f, '\\,');
      }
      /** The little field after a \. */
      function openAsk() {
        const s = stopAt(f); ask = { text: '', at: 0 }; const el = $('.fe-ask'); el.hidden = false; el.style.left = `${Math.max(4, Math.min(s.x, view.clientWidth + view.scrollLeft - 268))}px`; el.style.top = `${s.y + s.h + 6}px`; el.innerHTML = `<div class="fe-find"><b>\\</b><input type="text" spellcheck="false" autocomplete="off" aria-label="${T('명령 이름', 'Name of a command')}"/></div><div class="fe-found" role="listbox"></div>`;
        const input = el.querySelector('input'); const list = () => { const q = input.value.trim().toLowerCase(); const seen = new Set(); return [...NAMES].map(([n, e]) => { const l = [n, e.name, e.ko ?? '', e.en ?? ''].map((z) => z.toLowerCase()); const i = l.findIndex((z) => z.startsWith(q)); return [q && l.slice(0, 2).includes(q) ? -1 : i >= 0 ? i : l.some((z) => z.includes(q)) ? 9 : 99, e, n]; }).filter((z) => z[0] < 99 && !seen.has(z[1]) && seen.add(z[1])).sort((p, q2) => p[0] - q2[0] || p[1].name.length - q2[1].name.length).slice(0, 7).map((z) => z[1]); };
        const paint = () => { ask.list = list(); ask.at = Math.min(ask.at, Math.max(0, ask.list.length - 1)); el.querySelector('.fe-found').innerHTML = ask.list.map((e, i) => `<button type="button" role="option" class="${i === ask.at ? 'on' : ''}" data-ask="${i}"><b>${drawn(e.face)}</b><span>\\${esc(e.name)}</span><small>${esc(e.ko ? T(e.ko, e.en) : '')}</small></button>`).join(''); };
        const take = (e) => { const v = input.value.trim(); shutAsk(); const x = e ?? NAMES.get(v); if (x) insert(x.tex); else if (/^[A-Za-z]+$/.test(v)) { const [p, q] = span(); change(p, q, `\\${v}`); } else if (v) insert(NAMES.get(v)?.tex ?? ''); };
        ask.take = take; paint(); input.focus(); input.addEventListener('input', () => { ask.at = 0; if (/^[,;:!]$/.test(input.value)) { const c = input.value; shutAsk(); change(f, f, `\\${c}`); return; } paint(); });
        input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Escape' || e.key === 'Backspace' && !input.value) { e.preventDefault(); shutAsk(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ask.at = (ask.at + (e.key === 'ArrowDown' ? 1 : -1) + ask.list.length) % Math.max(1, ask.list.length); paint(); } else if (e.key === 'Enter' || e.key === 'Tab' || e.key === ' ') { e.preventDefault(); const exact = NAMES.get(input.value.trim()); take(e.key === ' ' ? exact ?? (ask.list.length === 1 ? ask.list[0] : null) : ask.at ? ask.list[ask.at] : exact ?? ask.list[0]); } });
        input.addEventListener('blur', () => setTimeout(() => { if (ask && !el.contains(document.activeElement)) shutAsk(false); }, 120));
      }
      const shutAsk = (focus = true) => { ask = null; $('.fe-ask').hidden = true; if (focus) type.focus(); };
      // ───────── the tools
      const often = () => { const mine = Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([t]) => t).filter((t) => !OFTEN.flat().some((o) => o.tex === t)).slice(0, 3).map((t) => [...NAMES.values()].find((e) => e.tex === t)).filter(Boolean); const b = (e) => `<button type="button" class="fe-quick" data-put="${esc(e.tex)}" title="${esc(e.ko ? T(e.ko, e.en) : e.tex)}" aria-label="${esc(e.ko ? T(e.ko, e.en) : e.tex)}"><b>${drawn(e.face)}</b></button>`; const second = [...OFTEN[1].slice(0, OFTEN[1].length - mine.length), ...mine.map((e) => ({ ...e, ko: e.ko ?? e.tex, en: e.en ?? e.tex }))]; $('.fe-often').innerHTML = [...OFTEN[0], ...second].map(b).join(''); };
      const picture = (t, block = true) => { try { return call('math', { tex: /&|\\\\/.test(t) && !/\\begin/.test(t) ? `\\begin{aligned}${t}\\end{aligned}` : t, block }); } catch { return `<code>${esc(t)}</code>`; } };
      const tools = () => {
        $('.fe-tabs').innerHTML = TABS.map(([id, glyph, name]) => `<button type="button" class="fe-tab ${id === page ? 'on' : ''}" data-fp="${id}" role="tab" aria-selected="${id === page}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph)}</button>`).join(''); $('.fe-name').textContent = TABS.find((t) => t[0] === page)[2];
        const el = $('.fe-tools'); const list = page === 'ready' || page === 'kept'; el.className = `fe-tools ${list ? 'fe-list' : ''}`; const put = (t, face, name, wide) => `<button type="button" class="insert-tool ${wide ? 'wide' : ''}" data-put="${esc(t)}" title="${esc(name)}" aria-label="${esc(name)}">${face}</button>`;
        if (page === 'ready') el.innerHTML = READY.map(([ko, en, l]) => `<h4>${esc(T(ko, en))}</h4>${l.map(([k, e, t]) => `<button type="button" class="fe-ready" data-ready="${esc(t)}" title="${esc(T(k, e))}"><small>${esc(T(k, e))}</small>${picture(t)}</button>`).join('')}`).join('');
        else if (page === 'kept') el.innerHTML = kept.length ? kept.map((k, i) => `<div class="fe-kept"><button type="button" class="fe-ready" data-ready="${esc(k.tex)}" title="${esc(k.tex)}">${picture(k.tex)}</button><button type="button" class="icon-button ${k.star ? 'on' : ''}" data-star="${i}" title="${T('늘 위에 두기', 'Keep on top')}" aria-label="${T('늘 위에 두기', 'Keep on top')}">${icon('star')}</button><button type="button" class="icon-button" data-drop="${i}" title="${T('목록에서 빼기', 'Take off the list')}" aria-label="${T('목록에서 빼기', 'Take off the list')}">${icon('trash')}</button></div>`).join('') : `<p class="muted">${T('넣은 수식이 여기에 모입니다. ☆ 를 누르면 늘 위에 남습니다.', 'The formulas you insert gather here. ☆ keeps one on top.')}</p>`;
        else if (page === 'functions') el.innerHTML = FUNCTIONS.map((n) => put(`\\${n} `, `<b class="fn">${n}</b>`, `\\${n}`)).join('');
        else { const s = page.startsWith('s.') ? SIGNS.find((g) => `s.${g[0]}` === page) : null; el.innerHTML = s ? s[3].map(([c, g, , w]) => put(w ? `\\text{${c}}` : `${c} `, `<b>${esc(g)}</b>`, c)).join('') : (SHAPES.find((g) => g[0] === page) ?? SHAPES[0])[3].map(([, ko, en, glyph, t]) => put(t, icon(glyph), T(ko, en))).join('') + (page === 'matrices' ? `<div class="fe-size"><h4>${T('크기를 골라 행렬 넣기', 'A matrix of this size')} <output>&nbsp;</output></h4><div class="fe-sizes">${Array.from({ length: 48 }, (_, i) => `<i data-size="${(i / 8 | 0) + 1},${i % 8 + 1}"></i>`).join('')}</div><span class="segmented">${[['pmatrix', '( )'], ['bmatrix', '[ ]'], ['vmatrix', '| |'], ['matrix', T('없이', 'none')], ['cases', '{']].map(([v, n]) => `<button type="button" class="segment ${v === recall('matrixKind', 'pmatrix') ? 'active' : ''}" data-matrix="${v}">${n}</button>`).join('')}</span></div>` : ''); }
      };
      const count = (t) => { counts = { ...counts, [t]: (counts[t] ?? 0) + 1 }; remember('formulaSigns', counts); };
      box.addEventListener('mouseover', (e) => { const s = e.target.closest?.('[data-size]'); if (!s) return; const [h, w] = s.dataset.size.split(',').map(Number); for (const x of box.querySelectorAll('[data-size]')) { const [p, q] = x.dataset.size.split(',').map(Number); x.classList.toggle('on', p <= h && q <= w); } box.querySelector('.fe-size output').textContent = `${h} × ${w}`; });
      box.addEventListener('mousedown', (e) => { if (e.target.closest('.fe-often, .fe-side, .fe-bar button, .fe-found') && !e.target.closest('select')) e.preventDefault(); });
      box.addEventListener('click', async (e) => {
        const at = (q) => e.target.closest(q); let b;
        if ((b = at('[data-fp]'))) { page = b.dataset.fp; remember('formulaPage', page); tools(); return; } if ((b = at('[data-ask]'))) { ask.take(ask.list[Number(b.dataset.ask)]); return; }
        const direct = document.activeElement !== field;
        if ((b = at('[data-put], [data-ready], [data-size]'))) {
          let t = b.dataset.put ?? b.dataset.ready; if (b.dataset.size) { const [h, w] = b.dataset.size.split(',').map(Number); const k = recall('matrixKind', 'pmatrix'); t = `\\begin{${k}} ${Array.from({ length: h }, () => Array.from({ length: w }, () => '#{}').join(' & ')).join(' \\\\ ')} \\end{${k}}`; }
          if (b.dataset.put) count(t); if (!direct || bad) { [a, f] = [field.selectionStart, field.selectionEnd]; } if (b.dataset.ready && /(^|[^\\])&|\\\\/.test(t.replace(/\\begin\{(\w+)\}[\s\S]*?\\end\{\1\}/g, '')) && !LINES.includes(how)) kindIs('align*');
          if (bad) { const [x, y] = [a, f]; mark(); src = src.slice(0, x) + t.replace(/#\{([^{}]*)\}/g, '$1').replace(/⏎/g, '\n') + src.slice(y); a = f = x + t.length; field.value = src; draw(); return; } insert(t); type.focus(); return;
        }
        if ((b = at('[data-matrix]'))) { remember('matrixKind', b.dataset.matrix); tools(); return; } if ((b = at('[data-star]'))) { const k = kept[Number(b.dataset.star)]; k.star = !k.star; kept = [...kept.filter((x) => x.star), ...kept.filter((x) => !x.star)]; remember('formulas', kept); tools(); return; } if ((b = at('[data-drop]'))) { kept.splice(Number(b.dataset.drop), 1); remember('formulas', kept); tools(); return; }
        if (!(b = at('button[data-fe]'))) return; const what = b.dataset.fe;
        if (what === 'undo') back(past, next); else if (what === 'redo') back(next, past); else if (/^(row|col)/.test(what)) cells(what); else if (what === 'less' || what === 'more') { size = Math.max(16, Math.min(80, size + (what === 'more' ? 4 : -4))); remember('formulaSize', size); draw(); } else if (what === 'clear') { if (src) { mark(); src = ''; a = f = 0; draw(); } } else if (what === 'keep') { keep(true); page = 'kept'; tools(); host.notify(T('내 수식에 담았습니다', 'Kept among my formulas'), 'success'); } else if (what === 'copy') { await native.clipboardWrite(src); host.notify(T('LaTeX를 복사했습니다', 'The LaTeX was copied'), 'success'); } else if (what === 'mathml') { try { const m = call('math', { tex: LINES.includes(how) ? `\\begin{aligned}${src}\\end{aligned}` : src, block: true }).replace('<math', '<math xmlns="http://www.w3.org/1998/Math/MathML"'); await native.clipboardWrite(m); host.notify(T('MathML을 복사했습니다', 'The MathML was copied'), 'success'); } catch (error) { host.notify(String(error.message ?? error), 'error'); } } else if (what === 'picture') { const q = b.getBoundingClientRect(); showMenu([['png', 'PNG', 'exportImage'], ['pdf', 'PDF', 'pdfExport'], ['eps', 'EPS', 'areaSave']].map(([ext, label, glyph]) => ({ label, icon: glyph, run: () => save(ext, b) })), { left: q.left, top: q.bottom + 4 }); return; }
        if (direct) type.focus();
      });
      const keep = (star = false) => { const t = src.trim(); if (!t) return; const old = kept.find((k) => k.tex === t); kept = [{ tex: t, star: star || Boolean(old?.star) }, ...kept.filter((k) => k !== old)]; kept = [...kept.filter((k) => k.star), ...kept.filter((k) => !k.star)].slice(0, 40); remember('formulas', kept); }; keeping = keep;
      /** Typeset by itself, on a page as large as the formula. */
      async function save(ext, button) {
        const t = src.replace(/\\(label|tag)\{[^}]*\}/g, ''); if (!t.trim()) return; button.classList.add('working'); $('.fe-note').className = 'fe-note'; $('.fe-note').textContent = T('수식을 조판하는 중…', 'Typesetting the formula…');
        const body = `${/[\uac00-\ud7a3]/.test(t) ? '\\usepackage[hangul]{kotex}' : ''}\\usepackage{amsmath,amssymb,xcolor}\\newsavebox\\feBox\\begin{document}\\sbox\\feBox{$\\displaystyle ${LINES.includes(how) ? `\\begin{aligned}${t}\\end{aligned}` : t}$}\\pdfpagewidth=\\dimexpr\\wd\\feBox+4bp\\relax\\pdfpageheight=\\dimexpr\\ht\\feBox+\\dp\\feBox+4bp\\relax\\hoffset=-1in\\voffset=-1in\\shipout\\vbox{\\kern2bp\\hbox{\\kern2bp\\box\\feBox}}\\end{document}`;
        try { const { data } = await typeset('typeset', {}, new TextEncoder().encode(`\\documentclass[12pt]{article}${body}`)); let out = data; if (ext !== 'pdf') { const { pdf } = call('open_pdf', {}, data); try { out = ext === 'png' ? bytesOf('pdf_page', { pdf, page: 0, scale: 6 }) : bytesOf('pdf_eps', { pdf, page: 0, tight: true, name: 'formula' }); } finally { call('close_pdf', { pdf }); } } if (await native.saveBytes(out, `${T('수식', 'formula')}.${ext}`, ext.toUpperCase(), ext)) host.notify(T('수식을 그림으로 저장했습니다', 'The formula was saved as a picture'), 'success'); draw(); } catch (error) { $('.fe-note').className = 'fe-note wrong'; $('.fe-note').textContent = String(error?.message ?? error).slice(0, 200); } finally { button.classList.remove('working'); }
      }
      // ───────── the mouse
      const nearest = (e) => { const v = view.getBoundingClientRect(); const z = zoomed(); const x = (e.clientX - v.left) / z + view.scrollLeft; const y = (e.clientY - v.top) / z + view.scrollTop; let best = null; let least = Infinity; for (const s of stops) { const dy = Math.max(s.y - y, 0, y - s.y - s.h); const d = Math.abs(s.x - x) + dy * 2.5 + Math.abs(s.y + s.h / 2 - y) * 0.15; if (d < least) { least = d; best = s; } } return best; };
      view.addEventListener('pointerdown', (e) => {
        if (e.button || e.target.closest('.fe-ask')) return; e.preventDefault(); if (ask) shutAsk(false); type.focus(); if (bad) return; if (src === field.value) draw(true); const s = nearest(e); if (!s) return; f = s.p; if (!e.shiftKey) a = f; place();
        const move = (q) => { const n = nearest(q); if (n && n.p !== f) { f = n.p; place(); } }; const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up);
      });
      view.addEventListener('dblclick', () => { const row = rowOf(); if (!row) return; const it = row.classList.contains('none') ? null : itemsOf(row).find((i) => num(i, 's') <= f && num(i, 'e') >= f); if (it) { a = num(it, 's'); f = num(it, 'e'); place(); } });
      view.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); size = Math.max(16, Math.min(80, size + (e.deltaY < 0 ? 2 : -2))); remember('formulaSize', size); draw(); }, { passive: false });
      // ───────── the keyboard
      type.addEventListener('focus', () => { view.classList.add('on'); if (!bad) draw(true); }); type.addEventListener('blur', () => view.classList.remove('on'));
      const flush = () => { const t = type.value; type.value = ''; if (t && !bad) typed(t); }; type.addEventListener('input', (e) => { if (!e.isComposing) flush(); }); type.addEventListener('compositionend', () => setTimeout(flush, 0));
      const copy = (e) => { const [x, y] = span(); if (x === y) return; e.preventDefault(); e.clipboardData.setData('text/plain', src.slice(x, y)); if (e.type === 'cut') change(x, y, ''); };
      type.addEventListener('copy', copy); type.addEventListener('cut', copy); type.addEventListener('paste', (e) => { e.preventDefault(); const t = (e.clipboardData.getData('text/plain') ?? '').trim().replace(/^(\$\$?|\\\[|\\\()|(\$\$?|\\\]|\\\))$/g, '').trim(); if (!t) return; try { call('formula', { tex: t }); } catch { host.notify(T('붙여 넣은 글이 수식이 아닙니다', 'What was pasted is not a formula'), 'warning'); return; } const [x, y] = span(); change(x, y, t); });
      type.addEventListener('keydown', (e) => {
        if (e.isComposing) return; const ctrl = e.ctrlKey || e.metaKey; const go = { ArrowLeft: () => step(-1, e.shiftKey), ArrowRight: () => step(1, e.shiftKey), ArrowUp: () => leap(-1, e.shiftKey), ArrowDown: () => leap(1, e.shiftKey), Home: () => ends(-1, e.shiftKey), End: () => ends(1, e.shiftKey), Backspace: () => erase(-1), Delete: () => erase(1), Tab: () => hop(e.shiftKey ? -1 : 1) }[e.key];
        if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) back(next, past); else back(past, next); return; } if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); back(next, past); return; } if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); a = stops[0]?.p ?? 0; f = stops[stops.length - 1]?.p ?? 0; place(); return; }
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (ctrl) $('[data-dialog-button="ok"]').click(); else if (!bad) cells('rowAdd'); return; } if (go && !bad) { e.preventDefault(); go(); }
      });
      const reread = later(60, () => draw()); field.addEventListener('beforeinput', mark); field.addEventListener('input', () => { src = field.value; [a, f] = [field.selectionStart, field.selectionEnd]; reread(); }); field.addEventListener('keyup', () => { if (!bad && field.value === src) { [a, f] = [field.selectionStart, field.selectionEnd]; const keepA = a; place(); a = keepA; } }); field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-dialog-button="ok"]').click(); } if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) { e.preventDefault(); if (e.key.toLowerCase() === 'y' || e.shiftKey) back(next, past); else back(past, next); } });
      $('select[data-fe="kind"]').addEventListener('change', (e) => { how = e.target.value; draw(); type.focus(); });
      new ResizeObserver(() => { if (!bad && math.firstChild) { measure(); place(); } }).observe(view);
      often(); tools(); draw(true); globalThis.document.fonts?.ready.then(() => { if (box.isConnected && !bad) { measure(); place(); } });
      box.__formula = { get tex() { return src; }, get kind() { return how; }, keep, fresh() { mark(); src = ''; a = f = 0; draw(); type.focus(); often(); if (page === 'kept') tools(); } };
    },
    onButton: async (id, box) => {
      const e = box.__formula; const t = e.tex.trim(); if (!t) return false; e.keep();
      if (!own) { await native.clipboardWrite(t); host.notify(T('LaTeX를 복사했습니다', 'The LaTeX was copied'), 'success'); return false; }
      await host.formula({ tex: t, kind: e.kind, given }); if (id === 'again') { e.fresh(); return false; } return true;
    },
  });
  // What was written and not inserted is not lost: it is among “My formulas”.
  if (r !== 'ok' && past.length) keeping();
  return r === 'ok';
}
