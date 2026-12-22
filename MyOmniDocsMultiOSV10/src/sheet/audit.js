// Formula auditing: trace precedents and dependents (arrows on the sheet), show formulas, evaluate a formula
// step by step, error checking (green marks in the cells' corners, ignoring a mark), the watch window and
// Go To Special. The core (crates/sheetcore/src/audit.rs) finds the references, the steps and the problems;
// this file draws and asks.

import { SheetEditor } from './sheeteditor.js';
import { cellName, rangeName } from './refs.js';
import { bodyDialog } from '../office/common.js';
import { formDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const ARROW = '#2563eb';
const ARROW_ERROR = '#dc2626';
const MARK = '#16a34a';
export const ERROR_KINDS = ['error', 'inconsistent', 'omitsAdjacent', 'numberText', 'unlockedFormula'];
export const SPECIAL_KINDS = ['blanks', 'constants', 'formulas', 'errors', 'notes', 'currentRegion', 'lastCell', 'visible', 'conditional', 'validation', 'precedents', 'dependents'];

/** Error marks (background error checking) are on unless turned off. */
const prefs = { marks: true };

// ───────────────────────── painting (registered with the editor)

/** The cells' green corner marks of the error rules. */
function paintMarks(e, ctx, first, last, at) {
  if (!prefs.marks || !e.audit?.errors?.size || e.audit.errorsSheet !== e.sheetIndex) return;
  const g = e.geo;
  ctx.fillStyle = MARK;
  for (const [key] of e.audit.errors) {
    const [r, c] = key.split(',').map(Number);
    if (r < first.r || r > last.r || c < first.c || c > last.c || !g.h(r) || !g.w(c)) continue;
    const p = at(g.x(c), g.y(r));
    ctx.beginPath(); ctx.moveTo(p.x + 1, p.y + 1); ctx.lineTo(p.x + 7, p.y + 1); ctx.lineTo(p.x + 1, p.y + 7); ctx.fill();
  }
}

function centre(e, r, c) {
  const b = e.cellRect(r, c);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

function arrowHead(ctx, from, to) {
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - 9 * Math.cos(ang - 0.4), to.y - 9 * Math.sin(ang - 0.4));
  ctx.lineTo(to.x - 9 * Math.cos(ang + 0.4), to.y - 9 * Math.sin(ang + 0.4));
  ctx.closePath();
  ctx.fill();
}

/** The trace arrows; references on other sheets end at a small sheet icon. */
function paintArrows(e, ctx) {
  const arrows = e.audit?.arrows ?? [];
  e.audit && (e.audit.icons = []);
  if (!arrows.length) return;
  const si = e.sheetIndex;
  ctx.save();
  ctx.beginPath();
  ctx.rect(e.hw, e.hh, e.viewW - e.hw, e.viewH - e.hh);
  ctx.clip();
  for (const a of arrows) {
    const color = a.error ? ARROW_ERROR : ARROW;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([]);
    const fromHere = a.from.sheet === si; const toHere = a.to.sheet === si;
    if (!fromHere && !toHere) continue;
    const toP = toHere ? centre(e, a.to.r, a.to.c) : null;
    let fromP = null;
    if (fromHere) {
      const g = e.geo;
      const p = e.toView(g.x(a.from.c1), g.y(a.from.r1), a.from.r1, a.from.c1);
      const q = e.toView(g.x(a.from.c2 + 1), g.y(a.from.r2 + 1), a.from.r2, a.from.c2);
      if (a.from.r1 !== a.from.r2 || a.from.c1 !== a.from.c2) { ctx.strokeRect(p.x + 0.5, p.y + 0.5, q.x - p.x - 1, q.y - p.y - 1); }
      fromP = centre(e, a.from.r1, a.from.c1);
      ctx.beginPath(); ctx.arc(fromP.x, fromP.y, 3, 0, Math.PI * 2); ctx.fill();
    }
    if (fromP && toP) {
      ctx.beginPath(); ctx.moveTo(fromP.x, fromP.y); ctx.lineTo(toP.x, toP.y); ctx.stroke();
      arrowHead(ctx, fromP, toP);
      continue;
    }
    // One end on another sheet: a dashed arrow from (or to) a sheet icon up-left of the cell here.
    const here = toP ?? fromP;
    const iconAt = { x: here.x - 46, y: here.y - 30 };
    ctx.strokeStyle = '#111'; ctx.fillStyle = '#111'; ctx.setLineDash([4, 3]);
    ctx.beginPath();
    if (toP) { ctx.moveTo(iconAt.x + 16, iconAt.y + 12); ctx.lineTo(toP.x, toP.y); } else { ctx.moveTo(fromP.x, fromP.y); ctx.lineTo(iconAt.x + 16, iconAt.y + 12); }
    ctx.stroke();
    ctx.setLineDash([]);
    if (toP) arrowHead(ctx, { x: iconAt.x + 16, y: iconAt.y + 12 }, toP); else arrowHead(ctx, fromP, { x: iconAt.x + 16, y: iconAt.y + 12 });
    // The icon: a small grid.
    ctx.fillStyle = '#fff'; ctx.fillRect(iconAt.x, iconAt.y, 16, 12);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1; ctx.strokeRect(iconAt.x + 0.5, iconAt.y + 0.5, 15, 11);
    ctx.beginPath(); ctx.moveTo(iconAt.x, iconAt.y + 4.5); ctx.lineTo(iconAt.x + 16, iconAt.y + 4.5); ctx.moveTo(iconAt.x + 5.5, iconAt.y); ctx.lineTo(iconAt.x + 5.5, iconAt.y + 12); ctx.stroke();
    e.audit.icons.push({ x: iconAt.x, y: iconAt.y, w: 16, h: 12, arrow: a });
  }
  ctx.restore();
}

/** After each change: the arrows go (their cells may have moved), the marks are found again, the watch window is updated. */
function afterPaint(e, ctx) {
  const a = (e.audit ??= { arrows: [], icons: [], errors: new Map(), watches: [] });
  if (a.version !== e.version) {
    const first = a.version === undefined;
    a.version = e.version;
    if (!first && a.arrows.length && !a.keepArrows) a.arrows = [];
    a.keepArrows = false;
    a.errorsSheet = -1;
  }
  paintArrows(e, ctx);
  if (prefs.marks && a.errorsSheet !== e.sheetIndex && !a.loading) {
    a.loading = true;
    const si = e.sheetIndex;
    e.ctx.core('sheet.errorCheck', { id: e.id, sheet: si }).then((list) => {
      a.errors = new Map((list ?? []).map((x) => [`${x.r},${x.c}`, x.kind]));
      a.errorsSheet = si;
    }).catch(() => { a.errorsSheet = si; }).finally(() => { a.loading = false; e.draw(); });
  }
  renderWatch(e);
}

/** A click on an off-sheet icon: the references there, to go to. */
function onDown(e, event, p) {
  const hitIcon = (e.audit?.icons ?? []).find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  if (!hitIcon) return false;
  const a = hitIcon.arrow;
  const target = a.from.sheet === e.sheetIndex ? { sheet: a.to.sheet, r1: a.to.r, c1: a.to.c, r2: a.to.r, c2: a.to.c } : a.from;
  const name = e.book.sheets[target.sheet]?.name ?? '';
  const rect = e.body.getBoundingClientRect();
  showMenu([{ label: `${name}!${rangeName(target)}`, icon: 'goTo', run: () => { e.showSheet(target.sheet); e.select(target.r1, target.c1); e.scrollIntoView(target.r1, target.c1); e.draw(); } }], { left: rect.left + e.fromLeft(p.x), top: rect.top + p.y });
  return true;
}

SheetEditor.hooks.cells.push(paintMarks);
SheetEditor.hooks.over.push(afterPaint);
SheetEditor.hooks.down.push(onDown);

// ───────────────────────── watch window

function renderWatch(e) {
  const a = e.audit;
  let box = e.body.querySelector('.sheet-watch');
  if (!a?.watchOpen) { box?.remove(); return; }
  const rows = a.watches.map((w) => {
    const cell = e.cell(w.r, w.c, w.sheet);
    const sheet = e.book.sheets[w.sheet];
    const ref = `${sheet ? e.quotedSheet(sheet.name) : ''}!${cellName(w.r, w.c)}`;
    const name = (e.book.names ?? []).find((n) => String(n.ref ?? '').replace(/\$/g, '') === ref)?.name ?? '';
    return { ...w, sheetName: sheet?.name ?? '', name, cell: cellName(w.r, w.c), value: cell?.d ?? '', formula: typeof cell?.i === 'string' && cell.i.startsWith('=') ? cell.i : '' };
  });
  const sig = JSON.stringify([rows, a.watchSel]);
  if (box && box.dataset.sig === sig) return;
  if (!box) {
    box = document.createElement('div');
    box.className = 'sheet-watch';
    box.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    box.addEventListener('click', (ev) => {
      const act = ev.target.closest('[data-watch]');
      if (act) {
        const kind = act.dataset.watch;
        if (kind === 'add') addWatch(e);
        else if (kind === 'delete') { a.watches = a.watches.filter((_, i) => i !== a.watchSel); a.watchSel = -1; renderWatch(e); }
        else if (kind === 'close') { a.watchOpen = false; renderWatch(e); e.ctx.refresh(e, 'watch'); }
        return;
      }
      const row = ev.target.closest('[data-watch-row]');
      if (row) { a.watchSel = Number(row.dataset.watchRow); renderWatch(e); }
    });
    box.addEventListener('dblclick', (ev) => {
      const row = ev.target.closest('[data-watch-row]');
      if (!row) return;
      const w = a.watches[Number(row.dataset.watchRow)];
      if (w) { e.showSheet(w.sheet); e.select(w.r, w.c); e.scrollIntoView(w.r, w.c); e.draw(); }
    });
    e.body.append(box);
  }
  box.dataset.sig = sig;
  const btn = (kind, glyph, key) => `<button type="button" class="tool-button" data-watch="${kind}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  box.innerHTML = `<div class="sheet-watch-head">${icon('shAudWatch')}<b>${escapeHtml(t('sheet.aud.watchWindow'))}</b><span class="sheet-watch-tools">${btn('add', 'shAudAddWatch', 'sheet.aud.addWatch')}${btn('delete', 'trash', 'sheet.aud.deleteWatch')}${btn('close', 'close', 'action.close')}</span></div>
    <div class="sheet-watch-body"><table><thead><tr><th>${escapeHtml(t('sheet.aud.wSheet'))}</th><th>${escapeHtml(t('sheet.aud.wName'))}</th><th>${escapeHtml(t('sheet.aud.wCell'))}</th><th>${escapeHtml(t('sheet.aud.wValue'))}</th><th>${escapeHtml(t('sheet.aud.wFormula'))}</th></tr></thead>
    <tbody>${rows.length ? rows.map((w, i) => `<tr data-watch-row="${i}" class="${i === a.watchSel ? 'selected' : ''}"><td>${escapeHtml(w.sheetName)}</td><td>${escapeHtml(w.name)}</td><td>${escapeHtml(w.cell)}</td><td class="num">${escapeHtml(w.value)}</td><td>${escapeHtml(w.formula)}</td></tr>`).join('') : `<tr><td colspan="5" class="empty">${escapeHtml(t('sheet.aud.watchEmpty'))}</td></tr>`}</tbody></table></div>`;
}

function addWatch(e) {
  const a = e.audit ?? (e.audit = { arrows: [], icons: [], errors: new Map(), watches: [] });
  for (const range of e.sel.ranges) {
    for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 49); r += 1) {
      for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 49); c += 1) {
        if (a.watches.length >= 100) break;
        if (!a.watches.some((w) => w.sheet === e.sheetIndex && w.r === r && w.c === c)) a.watches.push({ sheet: e.sheetIndex, r, c });
      }
    }
  }
  a.watchOpen = true;
  renderWatch(e);
}

// ───────────────────────── commands

export function auditPart(ctx) {
  const { app, ed, S, has, C } = ctx;
  const A = () => { const e = ed(); return e.audit ?? (e.audit = { arrows: [], icons: [], errors: new Map(), watches: [] }); };
  const isFormula = (e, r, c, sheet = e.sheetIndex) => { const i = e.cell(r, c, sheet)?.i; return typeof i === 'string' && i.startsWith('='); };

  /** One more level of arrows: from the active cell first, then from the cells the last level reached. */
  async function trace(dir) {
    const e = ed();
    const a = A();
    const key = dir === 'precedents' ? 'up' : 'down';
    a.front ??= {};
    let cells = a.front[key];
    if (!cells?.length || a.frontFrom !== `${e.sheetIndex}:${e.sel.active.r}:${e.sel.active.c}`) {
      cells = [{ sheet: e.sheetIndex, r: e.sel.active.r, c: e.sel.active.c }];
      a.front = {};
      a.frontFrom = `${e.sheetIndex}:${e.sel.active.r}:${e.sel.active.c}`;
      if (a.arrows.length && !a.arrows.some((x) => (x.to.sheet === e.sheetIndex && x.to.r === cells[0].r && x.to.c === cells[0].c) || (x.from.sheet === e.sheetIndex && x.from.r1 === cells[0].r && x.from.c1 === cells[0].c))) a.arrows = [];
    }
    const bySheet = new Map();
    for (const x of cells) { if (!bySheet.has(x.sheet)) bySheet.set(x.sheet, []); bySheet.get(x.sheet).push({ r: x.r, c: x.c }); }
    const found = [];
    for (const [sheet, list] of bySheet) found.push(...(await app.core('sheet.trace', { id: e.id, sheet, cells: list.slice(0, 500), dir }) ?? []));
    const sig = (x) => JSON.stringify([x.from, x.to]);
    const have = new Set(a.arrows.map(sig));
    const fresh = found.filter((x) => !have.has(sig(x)));
    if (!fresh.length) { app.notify('info', t(dir === 'precedents' ? 'sheet.aud.noMorePrecedents' : 'sheet.aud.noMoreDependents')); return; }
    a.arrows.push(...fresh);
    a.keepArrows = true;
    // The next level starts at the formula cells just reached.
    const next = [];
    for (const x of fresh) {
      if (dir === 'precedents') {
        for (let r = x.from.r1; r <= Math.min(x.from.r2, x.from.r1 + 200); r += 1) for (let c = x.from.c1; c <= Math.min(x.from.c2, x.from.c1 + 50); c += 1) if (isFormula(e, r, c, x.from.sheet)) next.push({ sheet: x.from.sheet, r, c });
      } else next.push({ sheet: x.to.sheet, r: x.to.r, c: x.to.c });
    }
    a.front[key] = next;
    e.draw();
  }

  const ERROR_TEXT = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!|GETTING_DATA)/;
  const isError = (e, r, c, sheet = e.sheetIndex) => ERROR_TEXT.test(String(e.cell(r, c, sheet)?.d ?? ''));
  /** Formulas → Trace error: red arrows from the active cell's error back through the cells with errors to where it began. */
  async function traceError() {
    const e = ed();
    const a = A();
    const { r, c } = e.sel.active;
    if (!isError(e, r, c)) { app.notify('info', t('sheet.aud.notError')); return []; }
    const seen = new Set([`${e.sheetIndex}:${r}:${c}`]);
    let front = [{ sheet: e.sheetIndex, r, c }];
    const out = [];
    for (let level = 0; level < 40 && front.length; level += 1) {
      const next = [];
      for (const cell of front) {
        const found = (await app.core('sheet.trace', { id: e.id, sheet: cell.sheet, cells: [{ r: cell.r, c: cell.c }], dir: 'precedents' })) ?? [];
        for (const x of found) {
          const bad = [];
          for (let rr = x.from.r1; rr <= Math.min(x.from.r2, x.from.r1 + 200); rr += 1) for (let cc = x.from.c1; cc <= Math.min(x.from.c2, x.from.c1 + 50); cc += 1) if (isError(e, rr, cc, x.from.sheet)) bad.push({ sheet: x.from.sheet, r: rr, c: cc });
          if (!bad.length) continue;
          out.push({ ...x, error: true });
          for (const b of bad) { const k = `${b.sheet}:${b.r}:${b.c}`; if (!seen.has(k)) { seen.add(k); if (isFormula(e, b.r, b.c, b.sheet)) next.push(b); } }
        }
      }
      front = next;
    }
    if (!out.length) { app.notify('info', t('sheet.aud.errorHere')); return []; }
    const sig = (x) => JSON.stringify([x.from, x.to]);
    const have = new Set(a.arrows.map(sig));
    a.arrows.push(...out.filter((x) => !have.has(sig(x))));
    a.keepArrows = true;
    e.draw();
    return out;
  }

  async function evaluateDialog() {
    const e = ed();
    const { r, c } = e.sel.active;
    if (!isFormula(e, r, c)) { app.notify('info', t('sheet.aud.noFormula')); return; }
    // A stack of evaluations: stepping in pushes the referenced cell's own formula.
    const stack = [];
    const load = async (sheet, rr, cc) => ({ sheet, r: rr, c: cc, at: 0, data: await app.core('sheet.evalSteps', { id: e.id, sheet, r: rr, c: cc }) });
    stack.push(await load(e.sheetIndex, r, c));
    const view = (box) => {
      const top = stack[stack.length - 1];
      const steps = top.data.steps ?? [];
      const done = top.at >= steps.length;
      const cur = done ? null : steps[top.at];
      const text = cur ? cur.text : top.data.result;
      const shown = cur ? `${escapeHtml(text.slice(0, cur.start))}<u class="aud-next">${escapeHtml(text.slice(cur.start, cur.end))}</u>${escapeHtml(text.slice(cur.end))}` : `<b>${escapeHtml(text)}</b>`;
      const levels = stack.map((s, i) => `<div class="aud-level ${i === stack.length - 1 ? 'current' : ''}"><span class="aud-ref">${escapeHtml(e.book.sheets[s.sheet]?.name ?? '')}!${cellName(s.r, s.c)}</span><code>=${i === stack.length - 1 ? shown : escapeHtml((s.data.steps?.[s.at]?.text) ?? s.data.result)}</code></div>`).join('');
      box.querySelector('.aud-levels').innerHTML = levels;
      box.querySelector('.aud-value').textContent = cur ? t('sheet.aud.nextValue', { value: cur.value }) : t('sheet.aud.result', { value: top.data.result });
      box.querySelector('[data-aud="eval"]').textContent = done ? t('sheet.aud.restart') : t('sheet.aud.evaluate');
      box.querySelector('[data-aud="in"]').disabled = !cur?.ref;
      box.querySelector('[data-aud="out"]').disabled = stack.length < 2;
    };
    await bodyDialog({
      title: t('sheet.aud.evaluateFormula'), glyph: 'shAudEvaluate', width: 620, ok: t('action.close'),
      body: `<div class="aud-eval"><div class="aud-levels"></div><div class="aud-value"></div>
        <div class="aud-buttons"><button type="button" class="button" data-aud="eval">${escapeHtml(t('sheet.aud.evaluate'))}</button><button type="button" class="button" data-aud="in">${icon('shAudStepIn')}${escapeHtml(t('sheet.aud.stepIn'))}</button><button type="button" class="button" data-aud="out">${icon('shAudStepOut')}${escapeHtml(t('sheet.aud.stepOut'))}</button></div></div>`,
      onMount: (box) => {
        view(box);
        box.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-aud]');
          if (!b || b.disabled) return;
          const top = stack[stack.length - 1];
          const steps = top.data.steps ?? [];
          if (b.dataset.aud === 'eval') top.at = top.at >= steps.length ? 0 : top.at + 1;
          else if (b.dataset.aud === 'in') { const ref = steps[top.at]?.ref; if (ref) stack.push(await load(ref.sheet, ref.r, ref.c)); }
          else if (b.dataset.aud === 'out' && stack.length > 1) { stack.pop(); const up = stack[stack.length - 1]; up.at = Math.min(up.at + 1, (up.data.steps ?? []).length); }
          view(box);
        });
      },
      read: () => true,
    });
  }

  async function errorChecking() {
    const e = ed();
    const list = await app.core('sheet.errorCheck', { id: e.id, sheet: S() }) ?? [];
    if (!list.length) { app.notify('success', t('sheet.aud.noProblems')); return; }
    let i = Math.max(0, list.findIndex((x) => x.r > e.sel.active.r || (x.r === e.sel.active.r && x.c >= e.sel.active.c)));
    const ignored = new Set();
    const show = (box) => {
      const x = list[i];
      const cell = e.cell(x.r, x.c);
      e.select(x.r, x.c); e.scrollIntoView(x.r, x.c); e.draw();
      box.querySelector('.aud-err-cell').textContent = `${e.sheet.name}!${cellName(x.r, x.c)}  ${cell?.i ?? ''}`;
      box.querySelector('.aud-err-kind').textContent = t(`sheet.aud.kind.${x.kind}`);
      box.querySelector('.aud-err-help').textContent = t(`sheet.aud.help.${x.kind}`);
      box.querySelector('.aud-err-count').textContent = `${i + 1} / ${list.length}`;
      box.querySelector('[data-aud="ignore"]').disabled = ignored.has(i);
    };
    await bodyDialog({
      title: t('sheet.aud.errorChecking'), glyph: 'shAudErrorCheck', width: 560, ok: t('action.close'),
      body: `<div class="aud-err"><div class="aud-err-cell"></div><div class="aud-err-kind"></div><div class="aud-err-help"></div>
        <div class="aud-buttons"><button type="button" class="button" data-aud="prev">${icon('pagePrev')}${escapeHtml(t('sheet.aud.previous'))}</button><span class="aud-err-count"></span><button type="button" class="button" data-aud="next">${escapeHtml(t('sheet.aud.next'))}${icon('pageNext')}</button>
        <button type="button" class="button" data-aud="ignore">${icon('shAudIgnore')}${escapeHtml(t('sheet.aud.ignoreError'))}</button><button type="button" class="button" data-aud="edit">${icon('edit')}${escapeHtml(t('sheet.aud.editInBar'))}</button></div></div>`,
      onMount: (box) => {
        show(box);
        box.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-aud]');
          if (!b || b.disabled) return;
          if (b.dataset.aud === 'next') i = (i + 1) % list.length;
          else if (b.dataset.aud === 'prev') i = (i - 1 + list.length) % list.length;
          else if (b.dataset.aud === 'ignore') { const x = list[i]; await e.apply('ignoreError', [{ op: 'ignoreError', sheet: S(), r: x.r, c: x.c, kind: x.kind }]); ignored.add(i); }
          else if (b.dataset.aud === 'edit') { box.closest('.popup')?.querySelector('[data-dialog-button="ok"]')?.click(); e.bar.focus(); return; }
          show(box);
        });
      },
      read: () => true,
    });
  }

  async function goToSpecial() {
    const e = ed();
    const kinds = SPECIAL_KINDS.map((k) => [k, t(`sheet.aud.sp.${k}`)]);
    const v = await formDialog({
      title: t('sheet.aud.goToSpecial'), icon: 'shAudGoToSpecial',
      fields: [
        { id: 'kind', label: t('sheet.aud.spWhat'), icon: 'shAudGoToSpecial', type: 'select', value: 'constants', options: kinds },
        { id: 'numbers', label: t('sheet.aud.spNumbers'), icon: 'shNumber', type: 'checkbox', value: true },
        { id: 'text', label: t('sheet.aud.spText'), icon: 'font', type: 'checkbox', value: true },
        { id: 'logicals', label: t('sheet.aud.spLogicals'), icon: 'check', type: 'checkbox', value: true },
        { id: 'errors', label: t('sheet.aud.spErrors'), icon: 'error', type: 'checkbox', value: true },
        { id: 'all', label: t('sheet.aud.spAllLevels'), icon: 'shAudPrecedents', type: 'checkbox', value: false },
      ],
    });
    if (!v) return;
    const types = ['numbers', 'text', 'logicals', 'errors'].filter((k) => v[k] !== false);
    const range = e.sel.ranges.length === 1 ? e.sel.ranges[0] : null;
    const rects = await app.core('sheet.goToSpecial', { id: e.id, sheet: S(), kind: v.kind, types: types.length === 4 ? [] : types, within: range && (range.r2 > range.r1 || range.c2 > range.c1) ? range : null, r: e.sel.active.r, c: e.sel.active.c, all: Boolean(v.all) }) ?? [];
    if (!rects.length) { app.notify('info', t('sheet.aud.noCells')); return; }
    e.sel.ranges = rects.slice(0, 2000);
    e.sel.active = { r: rects[0].r1, c: rects[0].c1 };
    e.sel.anchor = { ...e.sel.active };
    e.scrollIntoView(rects[0].r1, rects[0].c1);
    e.syncBar();
    e.draw();
    app.refresh?.(e, 'selection');
  }

  const errorsAt = () => { const e = ed(); const k = e.audit?.errors?.get(`${e.sel.active.r},${e.sel.active.c}`); return e.audit?.errorsSheet === e.sheetIndex ? k : undefined; };

  const commands = {
    'sh.tracePrecedents': C('sheet.aud.tracePrecedents', 'shAudPrecedents', () => trace('precedents')),
    'sh.traceDependents': C('sheet.aud.traceDependents', 'shAudDependents', () => trace('dependents')),
    'sh.traceError': C('sheet.aud.traceError', 'shAudTraceError', () => traceError()),
    'sh.removeArrows': C('sheet.aud.removeArrows', 'shAudRemoveArrows', () => { const a = A(); a.arrows = []; a.front = {}; ed().draw(); }, { enabled: () => has() && Boolean(ed().audit?.arrows?.length) }),
    'sh.showFormulas': C('sheet.aud.showFormulas', 'shAudShowFormulas', () => ed().apply('showFormulas', [{ op: 'showFormulas', sheet: S(), on: !ed().sheet.showFormulas }]), { key: 'Ctrl+`', checked: () => has() && Boolean(ed().sheet.showFormulas) }),
    'sh.evaluateFormula': C('sheet.aud.evaluateFormula', 'shAudEvaluate', () => evaluateDialog()),
    'sh.errorChecking': C('sheet.aud.errorChecking', 'shAudErrorCheck', () => errorChecking()),
    'sh.errorMarks': C('sheet.aud.errorMarks', 'shAudErrorMarks', () => { prefs.marks = !prefs.marks; const e = ed(); if (e.audit) e.audit.errorsSheet = -1; e.draw(); app.refresh?.(e, 'marks'); }, { checked: () => prefs.marks }),
    'sh.ignoreError': C('sheet.aud.ignoreError', 'shAudIgnore', () => { const e = ed(); const k = errorsAt(); if (k) e.apply('ignoreError', [{ op: 'ignoreError', sheet: S(), r: e.sel.active.r, c: e.sel.active.c, kind: k }]); }, { enabled: () => has() && Boolean(errorsAt()) }),
    'sh.watchWindow': C('sheet.aud.watchWindow', 'shAudWatch', () => { const a = A(); a.watchOpen = !a.watchOpen; renderWatch(ed()); }, { checked: () => has() && Boolean(ed().audit?.watchOpen) }),
    'sh.addWatch': C('sheet.aud.addWatch', 'shAudAddWatch', () => addWatch(ed())),
    'sh.goToSpecial': C('sheet.aud.goToSpecial', 'shAudGoToSpecial', () => goToSpecial()),
  };

  /** The Formulas menu's auditing submenu. */
  const formulasMenu = (menuItems) => [{ label: t('sheet.aud.menu'), icon: 'shAudPrecedents', items: menuItems(['sh.tracePrecedents', 'sh.traceDependents', 'sh.traceError', 'sh.removeArrows', 'sep', 'sh.showFormulas', 'sh.evaluateFormula', 'sep', 'sh.errorChecking', 'sh.errorMarks', 'sh.ignoreError', 'sep', 'sh.watchWindow', 'sh.addWatch']) }];
  /** Right click on a cell with an error mark. */
  const cellMenuItems = () => (has() && errorsAt() ? app.menuItems(['sep', 'sh.traceError', 'sh.ignoreError', 'sh.errorChecking']) : []);
  return { commands, formulasMenu, cellMenuItems };
}
