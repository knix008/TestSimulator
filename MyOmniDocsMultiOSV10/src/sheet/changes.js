// Recorded changes (crates/sheetcore/src/changes.rs): marks in the cells, what the pointer says about them, and
// the list where each is accepted or rejected.
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { bodyDialog } from '../office/common.js';
import { cellName } from './refs.js';

const MARK = '#0f766e';
const all = (e) => e?.book?.sheets?.[0]?.bookMisc?.changes ?? null;
export const recording = (e) => Boolean(all(e)?.on);
const open = (e) => (all(e)?.list ?? []).filter((x) => !x.state);

const when = (ms) => {
  if (!ms) return '';
  const d = new Date(ms); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** The cells and lines of the sheet on show that have an open change, once for each version of the book. */
function marksOf(e) {
  const list = all(e)?.list;
  if (!list?.length) return null;
  if (e.changeMarks?.list === list && e.changeMarks.sheet === e.sheet.name) return e.changeMarks;
  const cells = new Map(); const rows = []; const cols = [];
  for (const x of list) {
    if (x.state || x.gone || x.sheet !== e.sheet.name) continue;
    if (x.kind === 'cell') cells.set(`${x.r},${x.c}`, x);
    else if (x.kind.endsWith('Rows')) rows.push(x);
    else if (x.kind.endsWith('Cols')) cols.push(x);
  }
  e.changeMarks = { list, sheet: e.sheet.name, cells, rows, cols };
  return e.changeMarks;
}

/** A frame and a corner on every changed cell; a line where rows or columns came or went. */
export function paintChanges(e, ctx, first, last, at) {
  const marks = marksOf(e);
  if (!marks) return;
  const g = e.geo;
  ctx.save();
  ctx.strokeStyle = MARK; ctx.fillStyle = MARK; ctx.lineWidth = 1;
  for (const x of marks.cells.values()) {
    if (x.r < first.r || x.r > last.r || x.c < first.c || x.c > last.c) continue;
    const w = g.w(x.c); const h = g.h(x.r);
    if (!w || !h) continue;
    const p = at(g.x(x.c), g.y(x.r));
    ctx.strokeRect(p.x + 0.5, p.y + 0.5, w - 1, h - 1);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 6, p.y); ctx.lineTo(p.x, p.y + 6); ctx.closePath(); ctx.fill();
  }
  ctx.lineWidth = 2;
  const from = at(g.x(first.c), g.y(first.r)); const to = at(g.x(last.c) + g.w(last.c), g.y(last.r) + g.h(last.r));
  const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  for (const x of marks.rows) if (x.r >= first.r && x.r <= last.r) { const { y } = at(0, g.y(x.r)); ctx.setLineDash(x.kind === 'deleteRows' ? [4, 3] : []); line(from.x, y, to.x, y); }
  for (const x of marks.cols) if (x.c >= first.c && x.c <= last.c) { const { x: px } = at(g.x(x.c), 0); ctx.setLineDash(x.kind === 'deleteCols' ? [4, 3] : []); line(px, from.y, px, to.y); }
  ctx.restore();
}

const shown = (text) => (text === '' ? t('sheet.tc.blank') : text);

/** What the pointer says about the change of a cell (HTML) or ''. */
export function changeTip(e, r, c) {
  const x = marksOf(e)?.cells.get(`${r},${c}`);
  return x ? `<div class="misc-tip"><b>${escapeHtml(x.author || t('sheet.misc.th.anonymous'))}</b> <i>${escapeHtml(when(x.time))}</i><span>${escapeHtml(shown(x.old))} → ${escapeHtml(shown(x.new))}</span></div>` : '';
}

/** Macros and notes stay as they are; a sheet too large to be remembered and a look no one kept do not come back. */
const final = (x) => x.kind === 'macro' || x.kind === 'note' || (x.kind === 'deleteSheet' && !x.kept) || (x.kind === 'format' && !x.looks?.length);

/** "A1:C3", "B:B", "4:5" of the first piece whose look changed. */
function lookAt(x) {
  const [r1, c1, r2, c2] = x.looks?.[0]?.[0] ?? [x.r, x.c, x.r, x.c];
  const col = (c) => cellName(0, c).replace(/\d+$/, '');
  const at = r2 - r1 >= 1048575 ? `${col(c1)}:${col(c2)}` : c2 - c1 >= 16383 ? `${r1 + 1}:${r2 + 1}` : r1 === r2 && c1 === c2 ? cellName(r1, c1) : `${cellName(r1, c1)}:${cellName(r2, c2)}`;
  return x.looks?.length > 1 ? `${at} …` : at;
}

/** Macros of the workbook came, changed or went: [{ name, what: 'added' | 'changed' | 'removed' }]. */
export function noteMacros(e, list) {
  if (!list.length || !recording(e)) return null;
  return e.apply('changes', [{ op: 'changes', macros: list, author: e.ctx.author?.() ?? '', time: Date.now() }]);
}

/** A change in words. */
function said(x) {
  if (x.kind === 'cell') return `${shown(x.old)} → ${shown(x.new)}`;
  if (x.kind === 'renameSheet') return t('sheet.tc.renameSheet', { old: x.old, new: x.new });
  if (x.kind === 'format') return t('sheet.tc.format', { n: x.n, parts: x.new.split(',').map((k) => t(`sheet.tc.part.${k}`)).join(', ') });
  if (x.kind === 'moveCells') return t('sheet.tc.moveCells', { from: x.old, to: x.new });
  if (x.kind === 'note') return t(x.old === 'delete' ? 'sheet.tc.noteRemoved' : 'sheet.tc.noteAdded');
  if (x.kind === 'name') return t('sheet.tc.name', { name: x.name, old: shown(x.old), new: shown(x.new) });
  if (x.kind === 'macro') return t(`sheet.tc.macro.${x.old}`, { name: x.new });
  return t(`sheet.tc.${x.kind}`, { n: x.n });
}
function place(x) {
  if (x.kind === 'cell' || x.kind === 'note' || x.kind === 'moveCells') return cellName(x.r, x.c);
  if (x.kind === 'format') return x.looks?.length ? lookAt(x) : x.old || cellName(x.r, x.c);
  if (x.kind.endsWith('Rows')) return x.n > 1 ? `${x.r + 1}:${x.r + x.n}` : `${x.r + 1}`;
  if (x.kind.endsWith('Cols')) { const name = (c) => cellName(0, c).replace(/\d+$/, ''); return x.n > 1 ? `${name(x.c)}:${name(x.c + x.n - 1)}` : name(x.c); }
  return '';
}

export function changesPart({ app, ed, has, C }) {
  const run = (op) => ed().apply('changes', [{ op: 'changes', ...op }]);

  async function toggle() {
    const on = !recording(ed());
    if (await run({ on })) app.notify('info', t(on ? 'sheet.tc.started' : 'sheet.tc.stopped'));
  }

  const button = (id, glyph, label, off = false) => `<button type="button" class="icon-button" data-tc="${id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}</button>`;
  const GLYPHS = { cell: 'edit', insertRows: 'rowBelow', deleteRows: 'rowDelete', insertCols: 'colRight', deleteCols: 'colDelete', addSheet: 'plus', deleteSheet: 'trash', renameSheet: 'pageRename', format: 'textStyle', macro: 'macroVba', moveCells: 'spMoveOnly', note: 'noteShape', name: 'shDefineName' };

  async function list() {
    const e = ed();
    const pick = { who: '', state: 'open' };
    const draw = (box) => {
      const entries = all(e)?.list ?? [];
      const people = [...new Set(entries.map((x) => x.author))];
      const list = entries.filter((x) => (!pick.who || x.author === pick.who.slice(1)) && (pick.state === 'all' || (pick.state === 'open') === !x.state)).slice(-500).reverse();
      const left = entries.some((x) => !x.state);
      const option = (v, label, now) => `<option value="${escapeHtml(v)}" ${v === now ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      box.querySelector('.tc-body').innerHTML = `
        <div class="tc-head">
          <select data-tc-pick="state" aria-label="${escapeHtml(t('sheet.tc.state'))}">${option('open', t('sheet.tc.open'), pick.state)}${option('done', t('sheet.tc.done'), pick.state)}${option('all', t('sheet.tc.all'), pick.state)}</select>
          <select data-tc-pick="who" aria-label="${escapeHtml(t('sheet.tc.who'))}">${option('', t('sheet.tc.everyone'), pick.who)}${people.map((p) => option(`=${p}`, p || t('sheet.misc.th.anonymous'), pick.who)).join('')}</select>
          <button type="button" class="insp-button" data-tc="acceptAll" ${left ? '' : 'disabled'}>${icon('shAcceptChange')}<span>${escapeHtml(t('sheet.tc.acceptAll'))}</span></button>
          <button type="button" class="insp-button" data-tc="rejectAll" ${left ? '' : 'disabled'}>${icon('shRejectChange')}<span>${escapeHtml(t('sheet.tc.rejectAll'))}</span></button>
          <button type="button" class="insp-button" data-tc="clear" ${entries.length ? '' : 'disabled'}>${icon('trash')}<span>${escapeHtml(t('sheet.tc.clear'))}</span></button>
        </div>
        <div class="tc-list">${list.map((x) => `<div class="tc-row">${icon(GLYPHS[x.kind] ?? 'edit')}
          <span title="${escapeHtml(when(x.time))}">${escapeHtml(when(x.time))}</span><b title="${escapeHtml(x.author)}">${escapeHtml(x.author || t('sheet.misc.th.anonymous'))}</b>
          <code title="${escapeHtml(x.sheet)}">${escapeHtml([x.sheet || t(x.kind === 'name' ? 'sheet.tc.names' : 'sheet.tc.macros'), place(x)].filter(Boolean).join('!'))}</code><span class="tc-what" title="${escapeHtml(said(x))}">${escapeHtml(said(x))}</span>
          <span class="rule-acts">${x.state ? `<i class="muted">${escapeHtml(t(`sheet.tc.${x.state}`))}</i>` : `${button(`go:${x.id}`, 'goTo', t('sheet.tc.go'), !place(x) || x.gone)}${button(`accept:${x.id}`, 'shAcceptChange', t('sheet.tc.accept'))}${button(`reject:${x.id}`, 'shRejectChange', t('sheet.tc.reject'), final(x))}`}</span></div>`).join('') || `<p class="muted">${escapeHtml(t('sheet.tc.none'))}</p>`}</div>`;
    };
    await bodyDialog({
      title: t('sheet.tc.list'), glyph: 'shChangeList', width: 820, ok: t('action.close'),
      body: '<div class="tc-body"></div>',
      onMount: (box) => {
        draw(box);
        box.addEventListener('change', (event) => { const k = event.target.dataset.tcPick; if (k) { pick[k] = event.target.value; draw(box); } });
        box.addEventListener('click', async (event) => {
          const b = event.target.closest('[data-tc]');
          if (!b || b.disabled) return;
          const [what, id] = b.dataset.tc.split(':');
          if (what === 'go') {
            const x = all(e).list.find((y) => y.id === Number(id));
            const at = e.book.sheets.findIndex((s) => s.name === x?.sheet);
            if (at < 0) return;
            if (at !== e.sheetIndex) e.showSheet(at);
            e.select(x.r, x.c);
            return;
          }
          if (what === 'clear') await run({ clear: true });
          else if (what.endsWith('All')) await run({ [what.slice(0, -3)]: what === 'rejectAll' ? open(e).filter((x) => !final(x)).map((x) => x.id) : 'all' });
          else await run({ [what]: [Number(id)] });
          draw(box);
        });
      },
      read: () => true,
    });
  }

  return {
    commands: {
      'sh.trackChanges': C('sheet.tc.record', 'shTrackChanges', toggle, { checked: () => has() && recording(ed()) }),
      'sh.changeList': C('sheet.tc.list', 'shChangeList', list, { enabled: () => has() && Boolean(all(ed())?.list?.length) }),
    },
  };
}
