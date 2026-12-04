// Text dialogs (Font, Paragraph, Tabs, Bullets and Numbering, Format Shape › Text
// Box, Replace Fonts) plus Change Case, Character Spacing, Size and Position and Alt Text.
// Every change is one undoable step; while text is being edited the change applies to the
// selected text / paragraphs, otherwise to whole selected objects.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { clamp } from '../core/util.js';
import { walkElements, resolveFont } from '../core/model.js';
import { commonRunProp, paraIndents, numberLabel } from '../render/text.js';
import { changeCaseText } from '../render/textfx.js';
export { changeCaseText };
import { openDialog, toast } from './dialogs.js';
import { h, numField, select, seg, check, ibtn, colorButton, fontSelect } from './controls.js';
import { icon } from './uiIcons.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import { paraFormat } from './commands.js';
import * as P from '../io/platform.js';
import { mimeOfName } from '../core/util.js';
import { masterElementLists } from '../core/masters.js';   // package master

const PX = 96 / 72;
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const group = (title, ...rows) => h('fieldset', { class: 'tx-group' }, h('legend', { text: title }), ...rows);

// ── reading the current formatting ──
/** Run properties at the caret / of the selected objects (common values). */
export function currentRun() {
  const ed = canvas.editing;
  if (ed) {
    const s = ed.el.ownerDocument.getSelection();
    let n = s?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const span = n?.closest?.('[data-r]');
    if (span && ed.el.contains(span)) { try { return JSON.parse(span.dataset.r); } catch { /* */ } }
  }
  const e = store.selected().find((x) => x.text);
  if (!e) return {};
  const out = {};
  for (const k of ['b', 'i', 'u', 's', 'font', 'size', 'color', 'highlight', 'baseline', 'spacing', 'caps', 'smallCaps', 'uColor', 'baselineOffset', 'shadow', 'outline', 'glow', 'fill']) {
    const v = commonRunProp(e.text, k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/** Paragraph at the caret / first paragraph of the first selected object. */
export function currentPara() {
  const ed = canvas.editing;
  if (ed) {
    const s = ed.el.ownerDocument.getSelection();
    let n = s?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const tp = n?.closest?.('.tp');
    if (tp && ed.el.contains(tp)) {
      const idx = [...ed.el.children].indexOf(tp);
      const f = store.selected()[0];
      const tb = ed.cell ? f?.rows?.[ed.cell.r]?.cells[ed.cell.c]?.text : f?.text;
      let props = {};
      try { props = JSON.parse(tp.dataset.p || '{}'); } catch { /* */ }
      return { ...(tb?.paragraphs?.[idx] || {}), ...props, runs: tb?.paragraphs?.[idx]?.runs || [{}] };
    }
  }
  const e = store.selected().find((x) => x.text);
  return e?.text?.paragraphs?.[0] || { runs: [{}] };
}
export const currentBody = () => store.selected().flatMap((x) => ops.leavesOf(x)).find((x) => x.text)?.text || null;

/** Apply run properties (null removes one) to the selected text or the selected objects. */
export function applyRunProps(props, label = t('i.text')) {
  const ed = canvas.editing;
  if (ed) {
    const doc = ed.el.ownerDocument;
    const s = doc.getSelection();
    const saved = s.rangeCount && ed.el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0).cloneRange() : null;
    ed.el.focus();
    if (saved) { s.removeAllRanges(); s.addRange(saved); }
    if (!s.rangeCount || s.getRangeAt(0).collapsed) {
      const p = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest('.tp');
      const r = doc.createRange();
      r.selectNodeContents(p && ed.el.contains(p) ? p : ed.el);
      s.removeAllRanges(); s.addRange(r);
    }
    canvas.patchSelection(props);
    canvas.commitEdit(false);
    return;
  }
  ops.formatText(props, label);
}

// ── Font dialog ──
const UNDERLINES = [['', 'tx.uNone'], ['true', 'tx.uSingle'], ['dbl', 'tx.uDouble'], ['heavy', 'tx.uHeavy'], ['dotted', 'tx.uDotted'], ['dash', 'tx.uDash'], ['wavy', 'tx.uWavy']];
export async function fontDialog() {
  const fonts = await P.listFonts();
  const r = currentRun();
  const st = { font: r.font || '', style: `${r.b ? 'b' : ''}${r.i ? 'i' : ''}` || 'r', size: r.size || 18, color: r.color || 'theme:text', u: r.u === true ? 'true' : r.u || '', uColor: r.uColor || null,
    s: r.s === true ? 'single' : r.s === 'dbl' ? 'dbl' : '', baseline: r.baseline || '', offset: r.baselineOffset || 0, smallCaps: !!r.smallCaps, caps: !!r.caps, spacing: r.spacing || 0 };
  const tabs = h('div', { class: 'dlg-tabs', role: 'tablist' });
  const pages = h('div', { class: 'tx-pages' });
  const sample = h('div', { class: 'tx-sample' });
  const drawSample = () => {
    const theme = store.doc.theme;
    const col = st.color.startsWith('theme:') ? theme.colors[st.color.slice(6)] : st.color;
    sample.style.cssText = `font-family:${(resolveFont(st.font || null, theme) || 'sans-serif').replace(/"/g, "'")};font-size:${Math.min(40, st.size)}pt;color:${col};font-weight:${st.style.includes('b') ? 700 : 400};font-style:${st.style.includes('i') ? 'italic' : 'normal'};text-decoration-line:${[st.u && 'underline', st.s && 'line-through'].filter(Boolean).join(' ') || 'none'};text-decoration-style:${st.u === 'dbl' || st.s === 'dbl' ? 'double' : st.u === 'wavy' ? 'wavy' : st.u === 'dotted' ? 'dotted' : st.u === 'dash' ? 'dashed' : 'solid'};font-variant:${st.smallCaps ? 'small-caps' : 'normal'};text-transform:${st.caps ? 'uppercase' : 'none'};letter-spacing:${st.spacing}px`;
    sample.textContent = st.font ? `${st.font} — AaBbCc 가나다 123` : 'AaBbCc 가나다 123';
  };
  const page1 = form(
    frow(t('i.font'), fontSelect(st.font, fonts, (v) => { st.font = v || ''; drawSample(); })),
    frow(t('tx.fontStyle'), select([{ value: 'r', label: t('tx.regular') }, { value: 'b', label: t('cmd.bold') }, { value: 'i', label: t('cmd.italic') }, { value: 'bi', label: t('tx.boldItalic') }], st.style, (v) => { st.style = v; drawSample(); })),
    frow(t('i.size'), numField(st.size, { min: 1, max: 4000, step: 1, unit: 'pt', onChange: (v) => { st.size = v; drawSample(); } })),
    frow(t('cmd.textColor'), colorButton(st.color, (v) => { st.color = v || 'theme:text'; drawSample(); }, { allowNone: false })),
    frow(t('tx.underline'), select(UNDERLINES.map(([v, k]) => ({ value: v, label: t(k) })), st.u, (v) => { st.u = v; drawSample(); }), colorButton(st.uColor, (v) => { st.uColor = v; }, { allowNone: true })),
    group(t('tx.effects'),
      h('div', { class: 'tx-checks' },
        check(t('cmd.strike'), st.s === 'single', (v) => { st.s = v ? 'single' : ''; drawSample(); refresh(); }),
        check(t('tx.dblStrike'), st.s === 'dbl', (v) => { st.s = v ? 'dbl' : ''; drawSample(); refresh(); }),
        check(t('cmd.sup'), st.baseline === 'super', (v) => { st.baseline = v ? 'super' : ''; refresh(); }),
        check(t('cmd.sub'), st.baseline === 'sub', (v) => { st.baseline = v ? 'sub' : ''; refresh(); }),
        check(t('tx.smallCaps'), st.smallCaps, (v) => { st.smallCaps = v; if (v) st.caps = false; drawSample(); refresh(); }),
        check(t('tx.allCaps'), st.caps, (v) => { st.caps = v; if (v) st.smallCaps = false; drawSample(); refresh(); })),
      frow(t('tx.offset'), numField(st.offset, { min: -100, max: 100, unit: '%', onChange: (v) => { st.offset = v; } }))),
  );
  const page2 = form(
    frow(t('tx.spacing'), select([{ value: 'normal', label: t('tx.spNormal') }, { value: 'exp', label: t('tx.spExpanded') }, { value: 'cond', label: t('tx.spCondensed') }], st.spacing > 0 ? 'exp' : st.spacing < 0 ? 'cond' : 'normal', (v) => { if (v === 'normal') st.spacing = 0; else st.spacing = (v === 'exp' ? 1 : -1) * Math.abs(st.spacing || 1.33); spF.input.value = Math.round(Math.abs(st.spacing) / PX * 10) / 10; drawSample(); })),
  );
  const spF = numField(Math.round(Math.abs(st.spacing) / PX * 10) / 10, { min: 0, max: 200, step: 0.1, decimals: 1, unit: 'pt', onChange: (v) => { st.spacing = (st.spacing < 0 ? -1 : 1) * v * PX; drawSample(); } });
  page2.append(frow(t('tx.by'), spF));
  const pageList = [['font', 'fontDlg', 'tx.tabFont', page1], ['spacing', 'charSpacing', 'tx.tabSpacing', page2]];
  const refresh = () => { /* checkboxes are exclusive pairs: redraw them */ for (const c of page1.querySelectorAll('.tx-checks input')) c.checked = [st.s === 'single', st.s === 'dbl', st.baseline === 'super', st.baseline === 'sub', st.smallCaps, st.caps][[...page1.querySelectorAll('.tx-checks input')].indexOf(c)]; };
  for (const [id, ic, label, page] of pageList) {
    const b = h('button', { type: 'button', class: 'dlg-tab', role: 'tab', html: `${icon(ic)}<span>${t(label)}</span>` });
    b.addEventListener('click', () => { tabs.querySelectorAll('.dlg-tab').forEach((x) => x.classList.toggle('active', x === b)); pages.replaceChildren(page); });
    if (id === 'font') b.classList.add('active');
    tabs.appendChild(b);
  }
  pages.appendChild(page1);
  drawSample();
  openDialog({ id: 'fontdlg', title: t('tx.fontTitle'), icon: 'fontDlg', size: 'm', body: h('div', {}, tabs, pages, h('div', { class: 'eq-label', text: t('eq.preview') }), sample), buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      applyRunProps({ font: st.font || null, b: st.style.includes('b') || null, i: st.style.includes('i') || null, size: st.size, color: st.color,
        u: st.u === 'true' ? true : st.u || null, uColor: st.u ? st.uColor : null, s: st.s === 'single' ? true : st.s === 'dbl' ? 'dbl' : null,
        baseline: st.baseline || null, baselineOffset: st.baseline && st.offset ? st.offset : null, smallCaps: st.smallCaps || null, caps: st.caps || null, spacing: Math.round(st.spacing * 100) / 100 || null }, t('tx.fontTitle'));
    } },
  ] });
}

// ── Paragraph and Tabs ──
export function lineSpacingOf(p) {
  if (p.lineExact) return { rule: 'exact', at: p.lineExact };
  const m = (p.lineHeight || 1.15) / 1.2;
  if (Math.abs(m - 1) < 0.02) return { rule: 'single', at: 1 };
  if (Math.abs(m - 1.5) < 0.02) return { rule: 'onehalf', at: 1.5 };
  if (Math.abs(m - 2) < 0.02) return { rule: 'double', at: 2 };
  return { rule: 'multiple', at: Math.round(m * 100) / 100 };
}
export function lineSpacingProps(rule, at) {
  if (rule === 'exact') return { lineExact: at, lineHeight: 1.2 };
  const m = rule === 'single' ? 1 : rule === 'onehalf' ? 1.5 : rule === 'double' ? 2 : at;
  return { lineHeight: Math.round(m * 1.2 * 1000) / 1000, lineExact: null };
}
export function paragraphDialog() {
  const p = currentPara();
  const ind = paraIndents(p, !!p.bullet, p.runs?.[0]);
  const ls = lineSpacingOf(p);
  const st = { align: p.align || 'left', marL: Math.round(ind.marL * 10) / 10, special: ind.indent > 0 ? 'first' : ind.indent < 0 ? 'hanging' : 'none', by: Math.abs(Math.round(ind.indent * 10) / 10),
    before: p.spaceBefore || 0, after: p.spaceAfter || 0, rule: ls.rule, at: ls.at, tabs: JSON.parse(JSON.stringify(p.tabs || [])), defTab: currentBody()?.defTab || 96, dir: currentBody()?.dir || 'horz' };
  const atF = numField(st.at, { min: 0, max: 1000, step: st.rule === 'exact' ? 1 : 0.1, decimals: st.rule === 'exact' ? 0 : 2, unit: st.rule === 'exact' ? 'pt' : '×', onChange: (v) => { st.at = v; } });
  const ruleSel = select([['single', 'tx.lsSingle'], ['onehalf', 'tx.ls15'], ['double', 'tx.lsDouble'], ['exact', 'tx.lsExact'], ['multiple', 'tx.lsMultiple']].map(([v, k]) => ({ value: v, label: t(k) })), st.rule, (v) => {
    st.rule = v;
    if (v === 'exact') { st.at = Math.round((p.runs?.[0]?.size || 18) * 1.2); } else if (v === 'multiple') st.at = st.at > 5 ? 1.2 : st.at || 1.2;
    atF.input.value = st.at; atF.querySelector('.unit').textContent = v === 'exact' ? 'pt' : '×';
  });
  const body = h('div', {},
    group(t('tx.general'), frow(t('cmd.textAlign'), seg([{ value: 'left', icon: 'tAlignL' }, { value: 'center', icon: 'tAlignC' }, { value: 'right', icon: 'tAlignR' }, { value: 'justify', icon: 'tAlignJ' }], st.align, (v) => { st.align = v; }))),
    group(t('tx.indentation'),
      frow(t('tx.beforeText'), numField(st.marL, { min: 0, max: 2000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { st.marL = v; } })),
      frow(t('tx.special'), select([{ value: 'none', label: t('tx.specNone') }, { value: 'first', label: t('tx.specFirst') }, { value: 'hanging', label: t('tx.specHanging') }], st.special, (v) => { st.special = v; }),
        numField(st.by, { min: 0, max: 2000, step: 1, decimals: 1, unit: 'px', width: 120, onChange: (v) => { st.by = v; } }))),
    group(t('tx.spacingGroup'),
      frow(t('i.before'), numField(st.before, { min: 0, max: 1584, step: 1, unit: 'pt', onChange: (v) => { st.before = v; } })),
      frow(t('i.after'), numField(st.after, { min: 0, max: 1584, step: 1, unit: 'pt', onChange: (v) => { st.after = v; } })),
      frow(t('tx.lineSpacing'), ruleSel, h('span', { class: 'dlg-label', text: t('tx.at') }), atF)),
  );
  openDialog({ id: 'paradlg', title: t('tx.paraTitle'), icon: 'paraDlg', size: 'm', body, buttons: [
    { label: t('tx.tabsBtn'), icon: 'tabLeft', left: true, action: () => { tabsDialog(st); return false; } },
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      const indent = st.special === 'none' ? 0 : st.special === 'first' ? st.by : -st.by;
      const at = st.rule === 'exact' ? clamp(st.at, 1, 1000) : st.at;
      paraFormat({ align: st.align, marL: st.marL, indent, spaceBefore: st.before, spaceAfter: st.after, ...lineSpacingProps(st.rule, at), tabs: st.tabs.length ? st.tabs : null });
      ops.updateSel(t('tx.tabsTitle'), (x) => { if (x.text) x.text.defTab = st.defTab; });
    } },
  ] });
}

/** Tabs dialog: st = { tabs, defTab } (edited in place; the caller applies them). standalone: apply on OK. */
export function tabsDialog(st = null) {
  const standalone = !st;
  if (!st) { const p = currentPara(); st = { tabs: JSON.parse(JSON.stringify(p.tabs || [])), defTab: currentBody()?.defTab || 96 }; }
  const work = { pos: st.tabs[0]?.pos ?? 96, align: st.tabs[0]?.align || 'l' };
  const list = h('div', { class: 'tx-tablist' });
  const draw = () => {
    list.innerHTML = '';
    if (!st.tabs.length) list.appendChild(h('div', { class: 'dlg-hint', text: t('tx.noTabs') }));
    [...st.tabs].sort((a, b) => a.pos - b.pos).forEach((tb) => {
      const it = h('div', { class: 'tx-tabrow', html: `${icon({ l: 'tabLeft', ctr: 'tabCenter', r: 'tabRight', dec: 'tabDecimal' }[tb.align])}<span>${Math.round(tb.pos * 10) / 10} px</span><span class="dlg-hint">${t(`tx.tab_${tb.align}`)}</span>` });
      it.addEventListener('click', () => { work.pos = tb.pos; work.align = tb.align; posF.input.value = tb.pos; });
      const del = ibtn('trash', '', () => { st.tabs = st.tabs.filter((x) => x !== tb); draw(); }, { title: t('btn.delete'), cls: 'danger' });
      it.appendChild(del);
      list.appendChild(it);
    });
  };
  const posF = numField(work.pos, { min: 0, max: 5000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { work.pos = v; } });
  const body = form(
    frow(t('tx.tabPos'), posF),
    frow(t('tx.tabAlign'), seg([{ value: 'l', icon: 'tabLeft', title: t('tx.tab_l') }, { value: 'ctr', icon: 'tabCenter', title: t('tx.tab_ctr') }, { value: 'r', icon: 'tabRight', title: t('tx.tab_r') }, { value: 'dec', icon: 'tabDecimal', title: t('tx.tab_dec') }], work.align, (v) => { work.align = v; })),
    frow('', h('div', { class: 'ibtn-row' },
      ibtn('plus', t('tx.tabSet'), () => { st.tabs = st.tabs.filter((x) => Math.abs(x.pos - work.pos) > 0.5); st.tabs.push({ pos: work.pos, align: work.align }); draw(); }),
      ibtn('eraser', t('tx.tabClearAll'), () => { st.tabs = []; draw(); }))),
    list,
    frow(t('tx.defTab'), numField(st.defTab, { min: 8, max: 2000, step: 4, unit: 'px', onChange: (v) => { st.defTab = v; } })),
  );
  draw();
  openDialog({ id: 'tabsdlg', title: t('tx.tabsTitle'), icon: 'tabLeft', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      if (standalone) { paraFormat({ tabs: st.tabs.length ? st.tabs : null }); ops.updateSel(t('tx.tabsTitle'), (x) => { if (x.text) x.text.defTab = st.defTab; }); }
    } },
  ] });
}

// ── Bullets and Numbering ──
export const BULLET_CHARS = ['•', '◦', '▪', '■', '□', '◆', '❖', '➢', '✓', '★', '→', '–', '♦', '●', '○', '►'];
export const NUM_STYLES = ['1.', '1)', '(1)', 'a.', 'a)', '(a)', 'A.', 'A)', 'i.', 'i)', 'I.', 'circled', '1.korean'];
export function bulletsDialog(startTab = 'bullet') {
  const p = currentPara();
  const b = p.bullet || null;
  const st = { kind: b?.type === 'num' ? 'num' : startTab === 'num' && !b ? 'num' : 'bullet', char: b?.type === 'char' ? b.char : '•', pic: b?.type === 'pic' ? b.media : null, style: b?.type === 'num' ? b.style : '1.', start: b?.start || 1,
    size: b?.size || 100, color: b?.color || null, none: !b, font: b?.font || null };
  const tabs = h('div', { class: 'dlg-tabs', role: 'tablist' });
  const page = h('div', { class: 'tx-pages' });
  const cell = (html, on, click, title) => { const c = h('button', { type: 'button', class: `bn-cell${on ? ' on' : ''}`, html, title }); c.addEventListener('click', () => { click(); draw(); }); return c; };
  const draw = () => {
    page.innerHTML = '';
    const grid = h('div', { class: 'bn-grid' });
    grid.appendChild(cell(`<span class="bn-none">${t('i.none')}</span>`, st.none, () => { st.none = true; }, t('i.none')));
    if (st.kind === 'bullet') {
      for (const c of BULLET_CHARS) grid.appendChild(cell(`<span class="bn-ch">${c}</span><i></i><i></i>`, !st.none && !st.pic && st.char === c, () => { st.none = false; st.pic = null; st.char = c; }, c));
      if (st.pic) grid.appendChild(cell(`<img src="${store.mediaUrl(st.pic)}" alt="" style="width:22px;height:22px;object-fit:contain"><i></i>`, !st.none, () => { st.none = false; }, t('tx.picture')));
    } else {
      for (const s of NUM_STYLES) grid.appendChild(cell(`<span class="bn-num">${[1, 2, 3].map((n) => numberLabel(s, n + st.start - 1)).join('<br>')}</span>`, !st.none && st.style === s, () => { st.none = false; st.style = s; }, s));
    }
    page.appendChild(grid);
    const custom = h('input', { type: 'text', value: st.char, maxlength: 2, style: 'width:60px;text-align:center' });
    custom.addEventListener('keydown', (e) => e.stopPropagation());
    custom.addEventListener('change', () => { if (custom.value) { st.char = [...custom.value][0]; st.none = false; st.pic = null; draw(); } });
    page.appendChild(form(
      frow(t('tx.bulletSize'), numField(st.size, { min: 25, max: 400, step: 5, unit: '%', onChange: (v) => { st.size = v; } })),
      frow(t('i.color'), colorButton(st.color, (v) => { st.color = v; }, { allowNone: true })),
      st.kind === 'num' ? frow(t('tx.startAt'), numField(st.start, { min: 1, max: 32767, onChange: (v) => { st.start = v; draw(); } })) : frow(t('tx.customize'), custom,
        ibtn('image', t('tx.picture'), async () => {
          const [f] = await P.pickFiles({ filters: P.FILTERS.image });
          if (!f) return;
          st.pic = store.addMedia(f.bytes, mimeOfName(f.name), f.name);
          st.none = false;
          draw();
        })),
    ));
  };
  for (const [id, ic, label] of [['bullet', 'bullets', 'tx.bulleted'], ['num', 'numbering', 'tx.numbered']]) {
    const tb = h('button', { type: 'button', class: `dlg-tab${st.kind === id ? ' active' : ''}`, role: 'tab', html: `${icon(ic)}<span>${t(label)}</span>` });
    tb.dataset.tab = id;
    tb.addEventListener('click', () => { st.kind = id; tabs.querySelectorAll('.dlg-tab').forEach((x) => x.classList.toggle('active', x === tb)); draw(); });
    tabs.appendChild(tb);
  }
  draw();
  openDialog({ id: 'bulletsdlg', title: t('tx.bulletsTitle'), icon: 'bulletDlg', size: 'm', body: h('div', {}, tabs, page), buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      if (st.none) { paraFormat({ bullet: null }); return; }
      const extra = { ...(st.size !== 100 ? { size: st.size } : {}), ...(st.color ? { color: st.color } : {}) };
      const bullet = st.kind === 'num' ? { type: 'num', style: st.style, start: st.start, ...extra } : st.pic ? { type: 'pic', media: st.pic, ...extra } : { type: 'char', char: st.char, ...extra };
      paraFormat({ bullet });
    } },
  ] });
}

// ── Format Shape › Text Box (text options) ──
export function textOptionsDialog() {
  const e = store.selected().find((x) => x.text);
  if (!e) { toast(t('tx.selectText')); return; }
  const tb = e.text;
  const ins = tb.inset || { l: 10, t: 6, r: 10, b: 6 };
  const st = { vAlign: tb.vAlign || 'top', dir: tb.dir || 'horz', autofit: tb.autofit || 'none', l: ins.l, r: ins.r, t: ins.t, b: ins.b, wrap: tb.wrap !== false, columns: tb.columns || 1, colGap: tb.colGap ?? 20 };
  const body = h('div', {},
    group(t('tx.textBox'),
      frow(t('i.vAlign'), seg([{ value: 'top', icon: 'vTop', title: t('tx.top') }, { value: 'middle', icon: 'vMid', title: t('tx.middle') }, { value: 'bottom', icon: 'vBot', title: t('tx.bottom') }], st.vAlign, (v) => { st.vAlign = v; })),
      frow(t('tx.textDir'), select(TEXT_DIRS.map((d) => ({ value: d, label: t(`tx.dir_${d}`) })), st.dir, (v) => { st.dir = v; })),
      frow(t('i.autofit'), select([{ value: 'none', label: t('i.autofitNone') }, { value: 'shrink', label: t('i.autofitShrink') }, { value: 'resize', label: t('i.autofitResize') }], st.autofit, (v) => { st.autofit = v; }))),
    group(t('tx.margins'),
      h('div', { class: 'insp-grid2' },
        numField(st.l, { label: t('tx.mL'), min: 0, max: 500, unit: 'px', onChange: (v) => { st.l = v; } }), numField(st.r, { label: t('tx.mR'), min: 0, max: 500, unit: 'px', onChange: (v) => { st.r = v; } }),
        numField(st.t, { label: t('tx.mT'), min: 0, max: 500, unit: 'px', onChange: (v) => { st.t = v; } }), numField(st.b, { label: t('tx.mB'), min: 0, max: 500, unit: 'px', onChange: (v) => { st.b = v; } }))),
    group(t('i.columns'),
      frow(t('tx.colCount'), numField(st.columns, { min: 1, max: 16, onChange: (v) => { st.columns = v; } })),
      frow(t('tx.colSpacing'), numField(st.colGap, { min: 0, max: 400, unit: 'px', onChange: (v) => { st.colGap = v; } }))),
    h('div', { style: 'margin-top:8px' }, check(t('tx.wrapInShape'), st.wrap, (v) => { st.wrap = v; })),
  );
  openDialog({ id: 'textopts', title: t('tx.textOptions'), icon: 'textOpts', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => ops.updateSel(t('tx.textOptions'), (x) => {
      if (!x.text) return;
      Object.assign(x.text, { vAlign: st.vAlign, dir: st.dir === 'horz' ? undefined : st.dir, autofit: st.autofit, inset: { l: st.l, r: st.r, t: st.t, b: st.b }, wrap: st.wrap, columns: st.columns, colGap: st.colGap });
      if (st.autofit !== 'shrink') delete x.text.fit;
    }) },
  ] });
}
export const TEXT_DIRS = ['horz', 'vert', 'vert270', 'wordArtVert', 'eaVert'];

// ── Replace Fonts ──
export function fontsInUse(doc = store.doc) {
  const set = new Map();
  const add = (f, where) => { if (!f) return; set.set(f, (set.get(f) || 0) + (where || 1)); };
  add(doc.theme.fonts.heading); add(doc.theme.fonts.body);
  const visit = (els) => walkElements(els, (e) => {
    const bodies = e.text ? [e.text] : e.type === 'table' ? e.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
    for (const tb of bodies) for (const p of tb?.paragraphs || []) for (const r of p.runs) if (r.font && !r.font.startsWith('theme:')) add(r.font);
  });
  for (const s of doc.slides) visit(s.elements);
  for (const list of masterElementLists(doc)) visit(list);   // package master
  for (const m of doc.masters || []) for (const L of [m.textStyles.title, ...m.textStyles.body]) if (L.font && !L.font.startsWith('theme:')) add(L.font);
  return [...set.keys()].sort((a, b) => a.localeCompare(b));
}
/** Replace one font with another everywhere (runs, tables, master, theme). Returns the count. */
export function replaceFont(doc, from, to) {
  let n = 0;
  const fix = (els) => walkElements(els, (e) => {
    const bodies = e.text ? [e.text] : e.type === 'table' ? e.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
    for (const tb of bodies) for (const p of tb?.paragraphs || []) for (const r of p.runs) if (r.font === from) { r.font = to; n++; }
  });
  for (const s of doc.slides) fix(s.elements);
  for (const list of masterElementLists(doc)) fix(list);   // package master: masters, layouts, text styles
  for (const m of doc.masters || []) for (const L of [m.textStyles.title, ...m.textStyles.body]) if (L.font === from) { L.font = to; n++; }
  if (doc.theme.fonts.heading === from) { doc.theme.fonts.heading = to; n++; }
  if (doc.theme.fonts.body === from) { doc.theme.fonts.body = to; n++; }
  return n;
}
export async function replaceFontsDialog() {
  const fonts = await P.listFonts();
  const used = fontsInUse();
  const st = { from: used[0] || '', to: fonts[0] || 'Arial' };
  const info = h('div', { class: 'dlg-hint' });
  const body = form(
    frow(t('tx.replaceFrom'), select(used.map((f) => ({ value: f, label: f, style: `font-family:'${f}'` })), st.from, (v) => { st.from = v; })),
    frow(t('tx.replaceWith'), fontSelect(st.to, fonts, (v) => { st.to = v || 'Arial'; })),
    info,
  );
  openDialog({ id: 'replacefonts', title: t('tx.replaceFontsTitle'), icon: 'replaceFonts', size: 'm', body, buttons: [
    { label: t('btn.close'), value: null },
    { label: t('tx.replace'), primary: true, icon: 'replaceFonts', action: () => {
      if (!st.from || st.from === st.to) return false;
      let n = 0;
      store.change(t('tx.replaceFontsTitle'), (doc) => { n = replaceFont(doc, st.from, st.to); });
      store.emit('slide');
      info.textContent = t('tx.fontsReplaced', { n, from: st.from, to: st.to });
      return false;
    } },
  ] });
}

// ── Change Case ──
export const CASES = ['sentence', 'lower', 'upper', 'capitalize', 'toggle'];
export function changeCase(mode) {
  const ed = canvas.editing;
  if (ed) {
    const doc = ed.el.ownerDocument;
    const s = doc.getSelection();
    if (!s.rangeCount) return;
    let range = s.getRangeAt(0);
    if (range.collapsed) { range = doc.createRange(); range.selectNodeContents(ed.el); }
    const walker = doc.createTreeWalker(ed.el, NodeFilter.SHOW_TEXT);
    let n, ctx = '';
    let lastPara = null;
    while ((n = walker.nextNode())) {
      if (n.parentElement?.closest('.tp-bullet')) continue;
      const para = n.parentElement?.closest('.tp');
      if (para !== lastPara) { ctx = ''; lastPara = para; }
      const v = n.nodeValue;
      if (!range.intersectsNode(n)) { ctx = (ctx + v).slice(-8); continue; }
      const a = n === range.startContainer ? range.startOffset : 0;
      const b = n === range.endContainer ? range.endOffset : v.length;
      const mapped = changeCaseText(v.slice(a, b), mode, (ctx + v.slice(0, a)).slice(-8));
      n.nodeValue = v.slice(0, a) + mapped + v.slice(b);
      ctx = (ctx + v).slice(-8);
    }
    canvas.commitEdit(false);
    return;
  }
  ops.updateSel(t(`tx.case_${mode}`), (e) => {
    const bodies = e.text ? [e.text] : e.type === 'table' ? e.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
    for (const tb of bodies) for (const p of tb.paragraphs) {
      let ctx = '';
      for (const r of p.runs) { r.text = changeCaseText(r.text, mode, ctx); ctx = (ctx + r.text).slice(-8); }
    }
  });
}

// ── Character spacing presets ──
export const SPACING_PRESETS = [['veryTight', -4], ['tight', -2], ['normal', 0], ['loose', 4], ['veryLoose', 8]];
export function setCharSpacing(px) { applyRunProps({ spacing: px || null }, t('tx.charSpacing')); }

// ── Size and Position ──
export function sizePositionDialog({ focus = null } = {}) {
  const els = store.selected();
  if (!els.length) return;
  const e = els[0];
  const st = { w: Math.round(e.w * 10) / 10, h: Math.round(e.h * 10) / 10, rot: Math.round((e.rot || 0) * 10) / 10, sw: 100, sh: 100, lock: !!e.keepRatio || e.type === 'image', rel: !!(e.natW && e.type === 'image'), x: Math.round(e.x * 10) / 10, y: Math.round(e.y * 10) / 10, from: 'tl' };
  const base = { w: e.w, h: e.h };
  const ratio = e.w / Math.max(1e-6, e.h);
  let wF, hF, swF, shF, xF, yF;
  const syncFrom = (k) => {
    if (k === 'w' && st.lock) { st.h = Math.round(st.w / ratio * 10) / 10; hF.input.value = st.h; }
    if (k === 'h' && st.lock) { st.w = Math.round(st.h * ratio * 10) / 10; wF.input.value = st.w; }
    const refW = st.rel && e.natW ? e.natW : base.w, refH = st.rel && e.natH ? e.natH : base.h;
    if (k === 'w' || k === 'h') { st.sw = Math.round((st.w / refW) * 1000) / 10; st.sh = Math.round((st.h / refH) * 1000) / 10; swF.input.value = st.sw; shF.input.value = st.sh; }
    if (k === 'sw' || k === 'sh') {
      if (st.lock) { if (k === 'sw') st.sh = st.sw; else st.sw = st.sh; swF.input.value = st.sw; shF.input.value = st.sh; }
      st.w = Math.round(refW * st.sw / 10) / 10; st.h = Math.round(refH * st.sh / 10) / 10; wF.input.value = st.w; hF.input.value = st.h;
    }
  };
  wF = numField(st.w, { min: 1, max: 20000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { st.w = v; syncFrom('w'); } });
  hF = numField(st.h, { min: 0, max: 20000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { st.h = v; syncFrom('h'); } });
  swF = numField(st.sw, { min: 1, max: 5000, step: 1, decimals: 1, unit: '%', onChange: (v) => { st.sw = v; syncFrom('sw'); } });
  shF = numField(st.sh, { min: 1, max: 5000, step: 1, decimals: 1, unit: '%', onChange: (v) => { st.sh = v; syncFrom('sh'); } });
  const rotF = numField(st.rot, { min: -3600, max: 3600, step: 15, decimals: 1, unit: '°', onChange: (v) => { st.rot = v; } });
  rotF.input.classList.add('sp-rot');
  const posVal = (axis) => (st.from === 'c' ? (axis === 'x' ? st.x + e.w / 2 : st.y + e.h / 2) : axis === 'x' ? st.x : st.y);
  xF = numField(st.x, { min: -20000, max: 20000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { st.x = st.from === 'c' ? v - st.w / 2 : v; } });
  yF = numField(st.y, { min: -20000, max: 20000, step: 1, decimals: 1, unit: 'px', onChange: (v) => { st.y = st.from === 'c' ? v - st.h / 2 : v; } });
  const body = h('div', {},
    group(t('tx.size'),
      frow(t('dlg.height'), hF), frow(t('dlg.width'), wF), frow(t('i.rotation'), rotF),
      frow(t('tx.scaleH'), shF), frow(t('tx.scaleW'), swF),
      h('div', { class: 'tx-checks' }, check(t('i.keepRatio'), st.lock, (v) => { st.lock = v; }), e.type === 'image' && e.natW ? check(t('tx.relOriginal'), st.rel, (v) => { st.rel = v; syncFrom('w'); }) : null)),
    group(t('i.position'),
      frow(t('tx.from'), select([{ value: 'tl', label: t('tx.fromTL') }, { value: 'c', label: t('tx.fromC') }], st.from, (v) => { st.from = v; xF.input.value = Math.round(posVal('x') * 10) / 10; yF.input.value = Math.round(posVal('y') * 10) / 10; })),
      frow('X', xF), frow('Y', yF)),
  );
  openDialog({ id: 'sizepos', title: t('tx.sizePosTitle'), icon: 'sizePos', size: 'm', body, focus: focus === 'rotation' ? '.sp-rot' : undefined, buttons: [
    ...(e.type === 'image' && e.natW ? [{ label: t('tx.reset'), icon: 'refresh', left: true, action: () => { st.w = e.natW; st.h = e.natH; wF.input.value = st.w; hF.input.value = st.h; syncFrom('w'); return false; } }] : []),
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      const multi = els.length > 1;
      ops.updateSel(t('tx.sizePosTitle'), (x) => {
        if (x.locked) return;
        const nw = multi ? x.w * (st.w / base.w) : st.w, nh = multi ? x.h * (st.h / base.h) : st.h;
        const sx = nw / x.w, sy = nh / Math.max(1e-6, x.h);
        if (x.type === 'group') walkElements(x.children, (c) => { c.x = x.x + (c.x - x.x) * sx; c.y = x.y + (c.y - x.y) * sy; c.w *= sx; c.h *= sy; });
        if (x.type === 'table') { x.cols = x.cols.map((c) => c * sx); x.rows.forEach((r) => { r.h *= sy; }); }
        x.w = nw; x.h = nh;
        x.rot = ((st.rot % 360) + 360) % 360;
        x.keepRatio = st.lock;
        if (!multi) { ops.moveEl(x, st.x - x.x, st.y - x.y); }
      });
    } },
  ] });
}

// ── Alt Text ──
export function altTextDialog() {
  const e = store.selected()[0];
  if (!e) return;
  const st = { text: e.alt?.text || '', decorative: !!e.alt?.decorative };
  const ta = h('textarea', { class: 'dlg-text alt-input', style: 'min-height:110px' });
  ta.value = st.text;
  ta.disabled = st.decorative;
  ta.addEventListener('keydown', (ev) => ev.stopPropagation());
  const body = h('div', { class: 'dlg-form' },
    h('div', { class: 'dlg-hint', text: t('tx.altHint') }),
    ta,
    check(t('tx.decorative'), st.decorative, (v) => { st.decorative = v; ta.disabled = v; }),
    h('div', { class: 'dlg-hint', text: t('tx.decorativeHint') }),
  );
  openDialog({ id: 'alttext', title: t('tx.altTitle'), icon: 'altText', size: 'm', body, focus: '.alt-input', buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => ops.updateEl(e.id, t('tx.altTitle'), (x) => {
      const text = ta.value.trim();
      x.alt = text || st.decorative ? { text: st.decorative ? '' : text, decorative: st.decorative } : null;
      if (!x.alt) delete x.alt;
    }) },
  ] });
}
