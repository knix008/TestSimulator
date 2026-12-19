// Text commands beyond the tool bar: the letter and paragraph dialogs, lists with their own signs, upper and
// lower case, clearing and painting a format, replacing fonts, columns and the inner margins of a shape.
import { walk } from './slideeditor.js';
import { restyleLevel } from './deck.js';
import { openSymbols } from '../ui/symbolwindow.js';
import { section, row, num, select, actions, toggle } from '../office/panel.js';
import { fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const UNDER = ['none', 'single', 'double', 'heavy', 'dotted', 'dash', 'dotDash', 'wavy', 'words'];
const SCHEMES = [['arabicPeriod', '1. 2. 3.'], ['arabicParenR', '1) 2) 3)'], ['arabicParenBoth', '(1) (2) (3)'], ['alphaLcPeriod', 'a. b. c.'], ['alphaLcParenR', 'a) b) c)'], ['alphaUcPeriod', 'A. B. C.'], ['romanLcPeriod', 'i. ii. iii.'], ['romanUcPeriod', 'I. II. III.']];
const SIGNS = ['•', '◦', '▪', '■', '□', '◆', '❖', '➢', '➔', '✓', '★', '–', '※', '○', '▶'];
const LOOK = ['fill', 'line', 'shadow', 'opacity'];
const RUN = ['bold', 'italic', 'underline', 'underlineKind', 'underlineColor', 'strike', 'doubleStrike', 'baseline', 'color', 'colorScheme', 'highlight', 'size', 'font', 'spacing', 'caps', 'smallCaps', 'effect'];
const PARA = ['align', 'lineSpacing', 'lineExact', 'spaceBefore', 'spaceAfter', 'marginLeft', 'indent', 'bullet', 'tabs'];

/** Upper, lower, title and sentence case; the text keeps its length (letters that would grow stay). */
export function changeCase(text, how) {
  const one = (c, up) => { const x = up ? c.toUpperCase() : c.toLowerCase(); return x.length === c.length ? x : c; };
  if (how === 'upper' || how === 'lower') return [...text].map((c) => one(c, how === 'upper')).join('');
  if (how === 'toggle') return [...text].map((c) => one(c, c === c.toLowerCase())).join('');
  if (how === 'title') return text.replace(/\p{L}[\p{L}\p{M}'’]*/gu, (w) => one(w[0], true) + changeCase(w.slice(1), 'lower'));
  let start = true;
  return [...text].map((c) => { const out = one(c, start); if (/\p{L}/u.test(c)) start = false; else if (/[.!?。\n]/.test(c)) start = true; return /\p{L}/u.test(c) ? out : c; }).join('');
}

export function textPart(app, { ed, has, hasSel, C, panelState, dataUrl }) {
  const firstOf = (e) => {
    const el = e.editing ? e.find(e.editing.id) : e.selected.find((x) => x.text || x.table) ?? e.selected[0];
    const body = e.editing?.cell ? el?.table?.rows[e.editing.cell[0]]?.[e.editing.cell[1]]?.text : el?.text ?? el?.table?.rows?.[0]?.[0]?.text;
    const at = e.editing ? e.textSpan() : null;
    const p = body?.paragraphs?.[at?.from?.[0] ?? 0] ?? body?.paragraphs?.[0] ?? {};
    let r = (p.runs ?? []).find((x) => x.text) ?? p.runs?.[0] ?? {};
    if (at) { let n = 0; for (const x of p.runs ?? []) { n += (x.text ?? '').length; if (n > at.from[1]) { r = x; break; } } }
    return { el, body, p, r };
  };

  // ───────────────────────── letters

  async function letterDialog(arg) {
    const e = ed(); const { r, el } = firstOf(e);
    const themeFont = el?.placeholder === 'title' ? e.theme?.fonts?.major : e.theme?.fonts?.minor;
    const font = r.font ?? themeFont ?? 'Malgun Gothic';
    const v = given(arg) ?? await formDialog({ title: t('slide.letter'), icon: 'letterStyle', width: 720, columns: 2, labelWidth: 130, fields: [
      { id: 'font', label: t('sheet.fmt.fontName'), icon: 'font', type: 'select', value: font, options: [...new Set([font, ...fontNames(app)])].map((f) => [f, f]) },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: r.size ?? 18, min: 1, max: 4000, step: 0.5, unit: 'pt' },
      { id: 'bold', label: t('cmd.bold'), icon: 'bold', type: 'checkbox', value: Boolean(r.bold) },
      { id: 'italic', label: t('cmd.italic'), icon: 'italic', type: 'checkbox', value: Boolean(r.italic) },
      { id: 'under', label: t('cmd.underline'), icon: 'underline', type: 'select', value: r.underline ? r.underlineKind || 'single' : 'none', options: UNDER.map((u) => [u, t(`slide.under.${u}`)]) },
      { id: 'underColor', label: t('slide.underColor'), icon: 'lineColor', type: 'color', value: r.underlineColor ?? '', usual: '#c00000' },
      { id: 'strike', label: t('cmd.strike'), icon: 'strike', type: 'select', value: r.strike ? (r.doubleStrike ? 'double' : 'single') : 'none', options: ['none', 'single', 'double'].map((u) => [u, t(`slide.under.${u}`)]) },
      { id: 'baseline', label: t('slide.baseline'), icon: 'superscript', type: 'number', value: r.baseline ?? 0, min: -100, max: 100, step: 5, unit: '%' },
      { id: 'case', label: t('slide.capitals'), icon: 'caseChange', type: 'select', value: r.caps ? 'caps' : r.smallCaps ? 'small' : 'none', options: ['none', 'caps', 'small'].map((u) => [u, t(`slide.capitals.${u}`)]) },
      { id: 'spacing', label: t('slide.letterSpacing'), icon: 'letterSpacing', type: 'number', value: r.spacing ?? 0, min: -50, max: 200, step: 0.1, unit: 'pt' },
      { id: 'color', label: t('slide.textColor'), icon: 'textColor', type: 'color', value: r.color ?? '', usual: '#000000' },
      { id: 'highlight', label: t('cmd.highlight'), icon: 'highlight', type: 'color', value: r.highlight ?? '', usual: '#ffff00' },
    ] });
    if (!v) return;
    const set = (x, k, value) => { if (value === '' || value === undefined || value === null || value === false || value === 0) delete x[k]; else x[k] = value; };
    e.formatRuns('letter', (x) => {
      if (v.font !== undefined && (v.font !== themeFont || x.font)) x.font = v.font;
      if (Number(v.size) > 0) x.size = Number(v.size);
      if ('bold' in v) set(x, 'bold', Boolean(v.bold));
      if ('italic' in v) set(x, 'italic', Boolean(v.italic));
      if ('under' in v) { set(x, 'underline', v.under !== 'none'); set(x, 'underlineKind', ['none', 'single'].includes(v.under) ? '' : v.under); set(x, 'underlineColor', v.under === 'none' ? '' : v.underColor); }
      if ('strike' in v) { set(x, 'strike', v.strike !== 'none'); set(x, 'doubleStrike', v.strike === 'double'); }
      if ('baseline' in v) set(x, 'baseline', Number(v.baseline) || 0);
      if ('case' in v) { set(x, 'caps', v.case === 'caps'); set(x, 'smallCaps', v.case === 'small'); }
      if ('spacing' in v) set(x, 'spacing', Number(v.spacing) || 0);
      if ('color' in v) { if (v.color !== (x.color ?? '')) delete x.colorScheme; set(x, 'color', v.color); }
      if ('highlight' in v) set(x, 'highlight', v.highlight);
    });
  }

  // ───────────────────────── paragraphs

  const tabsText = (tabs) => (tabs ?? []).map((s) => `${Math.round(s.pos * 100) / 100}${{ left: '', center: 'c', right: 'r', decimal: 'd' }[s.align ?? 'left'] ?? ''}`).join('; ');
  const readTabs = (value) => String(value ?? '').split(/[;,]/).map((s) => /^\s*([\d.]+)\s*(pt)?\s*([crd])?/i.exec(s)).filter(Boolean).map((m) => ({ pos: Number(m[1]), align: { c: 'center', r: 'right', d: 'decimal' }[(m[3] ?? '').toLowerCase()] ?? 'left' }));
  async function paragraphDialog(arg) {
    const e = ed(); const { p } = firstOf(e);
    const indent = p.indent ?? 0;
    const v = given(arg) ?? await formDialog({ title: t('slide.paragraph'), icon: 'paraShape', width: 720, columns: 2, labelWidth: 130, note: t('slide.tabsHelp'), fields: [
      { id: 'align', label: t('sheet.fmt.hAlign'), icon: 'alignLeft', type: 'select', value: p.align ?? 'left', options: ['left', 'center', 'right', 'justify', 'distributed'].map((a) => [a, a === 'distributed' ? t('slide.distributeText') : t(`cmd.align${a[0].toUpperCase()}${a.slice(1)}`)]) },
      { id: 'level', label: t('slide.level'), icon: 'indentMore', type: 'number', value: (p.level ?? 0) + 1, min: 1, max: 9, step: 1 },
      { id: 'marginLeft', label: t('slide.beforeText'), icon: 'indentMore', type: 'number', value: p.marginLeft ?? 0, min: 0, max: 2000, step: 1, unit: 'pt' },
      { id: 'special', label: t('slide.firstLine'), icon: 'paragraphMark', type: 'select', value: indent < 0 ? 'hanging' : indent > 0 ? 'first' : 'none', options: ['none', 'first', 'hanging'].map((k) => [k, t(`slide.firstLine.${k}`)]) },
      { id: 'by', label: t('slide.firstLineBy'), icon: 'resetSize', type: 'number', value: Math.abs(indent), min: 0, max: 2000, step: 1, unit: 'pt' },
      { id: 'before', label: t('slide.spaceBefore'), icon: 'paraSpacing', type: 'number', value: p.spaceBefore ?? 0, min: 0, max: 1000, step: 1, unit: 'pt' },
      { id: 'after', label: t('slide.spaceAfter'), icon: 'paraSpacing', type: 'number', value: p.spaceAfter ?? 0, min: 0, max: 1000, step: 1, unit: 'pt' },
      { id: 'lineKind', label: t('cmd.lineSpacing'), icon: 'lineSpacing', type: 'select', value: p.lineExact ? 'exact' : 'multiple', options: [['multiple', t('slide.line.multiple')], ['exact', t('slide.line.exact')]] },
      { id: 'line', label: t('slide.line.value'), icon: 'lineSpacing', type: 'number', value: p.lineExact || p.lineSpacing || 1, min: 0.1, max: 1000, step: 0.05 },
      { id: 'tabs', label: t('slide.tabStops'), icon: 'tabStops', value: tabsText(p.tabs), placeholder: '72; 200c; 300r' },
    ] });
    if (!v) return;
    e.formatParagraph((x) => {
      if (v.align) x.align = v.align;
      if (v.level !== undefined) x.level = Math.max(0, Math.min(8, Number(v.level) - 1)) || undefined;
      if (v.marginLeft !== undefined) { const n = Number(v.marginLeft) || 0; if (n || x.marginLeft !== undefined) x.marginLeft = n; }
      if (v.special !== undefined) { const n = Number(v.by) || 0; const value = v.special === 'hanging' ? -n : v.special === 'first' ? n : 0; if (value) { x.indent = value; if (value < 0 && (x.marginLeft ?? 0) < n) x.marginLeft = n; } else delete x.indent; }
      if (v.before !== undefined) x.spaceBefore = Number(v.before) || undefined;
      if (v.after !== undefined) x.spaceAfter = Number(v.after) || undefined;
      if (v.line !== undefined) { const n = Number(v.line); if (n > 0) { if (v.lineKind === 'exact') { x.lineExact = n; delete x.lineSpacing; } else { x.lineSpacing = n; delete x.lineExact; } } }
      if (v.tabs !== undefined) { const list = Array.isArray(v.tabs) ? v.tabs : readTabs(v.tabs); if (list.length) x.tabs = list; else delete x.tabs; }
    });
  }

  async function listDialog(arg) {
    const e = ed(); const { p, r } = firstOf(e); const b = p.bullet ?? { type: 'none' };
    let src = b.src;
    const v = given(arg) ?? await formDialog({ title: t('slide.listOptions'), icon: 'listShape', width: 520, note: t('slide.listNote'), fields: [
      { id: 'type', label: t('slide.listKind'), icon: 'listBullet', type: 'select', value: b.type ?? 'none', options: ['none', 'char', 'number', 'picture'].map((k) => [k, t(`slide.list.${k}`)]) },
      { id: 'char', label: t('slide.listSign'), icon: 'symbol', type: 'select', value: b.char ?? '•', options: [...new Set([b.char ?? '•', ...SIGNS]), '…'].map((c) => [c, c === '…' ? t('draw.moreSymbols') : c]) },
      { id: 'scheme', label: t('cmd.numbering'), icon: 'listNumber', type: 'select', value: b.scheme ?? 'arabicPeriod', options: SCHEMES },
      { id: 'startAt', label: t('slide.startAt'), icon: 'listRestart', type: 'number', value: b.startAt ?? 1, min: 1, max: 32767, step: 1 },
      { id: 'size', label: t('slide.signSize'), icon: 'resetSize', type: 'number', value: Math.round((b.size ?? 1) * 100), min: 25, max: 400, step: 5, unit: '%' },
      { id: 'color', label: t('slide.signColor'), icon: 'fillColor', type: 'color', value: b.color ?? '', usual: r.color ?? '#2f6fd6' },
    ] });
    if (!v) return;
    let sign = v.char ?? '•';
    if (sign === '…') { const picked = await openSymbols(); if (!picked) return; sign = [...picked][0]; }
    if (v.type === 'picture' && !given(arg)) { const file = await app.choosePicture(); if (file) src = await dataUrl(file); if (!src) return; }
    if (v.src) src = v.src;
    e.formatParagraph((x) => {
      if (v.type === 'none') { x.bullet = { type: 'none' }; return; }
      const next = v.type === 'number' ? { type: 'number', scheme: v.scheme ?? 'arabicPeriod' } : v.type === 'picture' ? { type: 'picture', src } : { type: 'char', char: sign };
      if (v.type === 'number' && Number(v.startAt) > 1) next.startAt = Math.round(Number(v.startAt));
      if (Number(v.size) > 0 && Number(v.size) !== 100) next.size = Number(v.size) / 100;
      if (v.color) next.color = v.color;
      if (x.bullet?.font && next.type === 'char' && next.char === x.bullet.char) next.font = x.bullet.font;
      x.bullet = next;
    });
  }

  // ───────────────────────── case, clearing, painting, fonts

  const recase = (how) => ed().formatRuns('case', (r, text) => { r.text = changeCase(text, how); }, { whole: true });
  function clearFormat() {
    const e = ed(); const { el } = firstOf(e);
    e.formatRuns('clearFormat', (r) => {
      const keep = { text: r.text, ...(r.link ? { link: r.link } : {}), ...(r.field ? { field: r.field, ...(r.format ? { format: r.format } : {}) } : {}) };
      for (const k of Object.keys(r)) delete r[k];
      Object.assign(r, keep, { size: e.plainSize?.(el) ?? 18 });
    });
    // A placeholder's text goes back to its layout's style.
    if (el?.placeholder) e.change('clearFormat', () => { for (const p of el.text?.paragraphs ?? []) e.restyle?.(el, p); });
  }
  function startPainter(keep = false) {
    const e = ed();
    if (e.painter) { e.setPainter(null); return; }
    const { el, p, r } = firstOf(e);
    const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, clone(o[k])]));
    e.setPainter({ run: pick(r, RUN), para: pick(p, PARA), look: e.editing || !['shape', 'text', 'image', 'line'].includes(el?.type) ? null : pick(el, LOOK), keep });
  }
  /** Put on what was clicked, or on the text selected while typing. */
  function paint(e, el) {
    const f = e.painter;
    if (!f) return;
    const put = (o, from, keys) => { for (const k of keys) { if (from[k] === undefined) delete o[k]; else o[k] = clone(from[k]); } };
    if (e.editing) { e.formatRuns('paintFormat', (r) => put(r, f.run, RUN)); e.formatParagraph((p) => put(p, f.para, PARA)); } else if (el) {
      e.change('paintFormat', () => {
        if (f.look) { for (const k of LOOK) if (f.look[k] === undefined) { if (k !== 'line' && k !== 'fill') delete el[k]; } else el[k] = clone(f.look[k]); }
        walk([el], (x) => { for (const body of [x.text, ...(x.table?.rows ?? []).flat().map((c) => c.text)]) for (const p of body?.paragraphs ?? []) { put(p, f.para, PARA); for (const r of p.runs ?? []) put(r, f.run, RUN); } });
      });
    }
    if (!f.keep) e.setPainter(null);
  }
  const usedFonts = (pres) => {
    const out = new Set();
    for (const s of pres.slides) walk(s.elements, (el) => { for (const body of [el.text, ...(el.table?.rows ?? []).flat().map((c) => c.text)]) for (const p of body?.paragraphs ?? []) for (const r of p.runs ?? []) if (r.font) out.add(r.font); });
    const f = pres.theme?.fonts ?? {};
    for (const x of [f.major, f.minor, f.majorLatin, f.minorLatin]) if (x) out.add(x);
    return [...out].sort((a, b) => a.localeCompare(b));
  };
  async function replaceFonts(arg) {
    const e = ed(); const used = usedFonts(e.pres);
    const v = given(arg) ?? await formDialog({ title: t('slide.replaceFonts'), icon: 'slFontSwap', fields: [
      { id: 'from', label: t('slide.fontFrom'), icon: 'font', type: 'select', value: used[0] ?? '', options: used.map((f) => [f, f]) },
      { id: 'to', label: t('slide.fontTo'), icon: 'font', type: 'select', value: 'Malgun Gothic', options: [...new Set(['Malgun Gothic', ...fontNames(app)])].map((f) => [f, f]) },
    ] });
    if (!v?.from || !v.to || v.from === v.to) return;
    let n = 0;
    e.change('replaceFonts', () => {
      const visit = (list) => walk(list, (el) => { for (const body of [el.text, ...(el.table?.rows ?? []).flat().map((c) => c.text)]) for (const p of body?.paragraphs ?? []) { if (p.bullet?.font === v.from) p.bullet.font = v.to; for (const r of p.runs ?? []) if (r.font === v.from) { r.font = v.to; n += 1; } } });
      for (const s of e.pres.slides) visit(s.elements);
      visit(e.pres.master?.elements); for (const m of e.pres.masters ?? []) visit(m.elements); for (const l of e.pres.layouts ?? []) visit(l.elements);
      for (const theme of [e.pres.theme, ...(e.pres.masters ?? []).map((m) => m.theme)]) for (const k of Object.keys(theme?.fonts ?? {})) if (theme.fonts[k] === v.from) { theme.fonts[k] = v.to; n += 1; }
    });
    app.notify('info', t('slide.fontsReplaced', { n }));
    app.refresh();
  }

  /** The text box's own settings in the format tab: inner margins, columns' gap, turned text, wrapping. */
  function boxSection(el) {
    if (!el.text) return '';
    const ins = el.text.insets ?? [7.2, 3.6, 7.2, 3.6];
    return section('textBox', t('slide.textBoxOptions'), [
      row('textDirection', t('slide.turnText'), select('textTurn', el.text.turn || (el.text.vertical ? 'vertical' : ''), [['', t('slide.turn.none')], ['vertical', t('slide.turn.vertical')], ['90', t('slide.turn.90')], ['270', t('slide.turn.270')], ['stacked', t('slide.turn.stacked')]])),
      row('noWrap', t('slide.wrapText'), toggle('textWrap', el.text.wrap !== false)),
      (el.text.columns ?? 1) > 1 ? row('columns', t('slide.columnGap'), num('columnGap', el.text.columnGap ?? 0, 0, 500, 1, 'pt')) : '',
      ...[['insetL', 0, 'left'], ['insetT', 1, 'top'], ['insetR', 2, 'right'], ['insetB', 3, 'bottom']].map(([k, i, side]) => row('margins', t(`slide.inset.${side}`), num(k, ins[i], 0, 500, 1, 'pt'))),
      actions([['sl.letter', 'letterStyle', t('slide.letter')], ['sl.paragraph', 'paraShape', t('slide.paragraph')], ['sl.listOptions', 'listShape', t('slide.listOptions')], ['sl.clearFormat', 'clearFormat', t('cmd.clearFormat')]]),
    ].join(''));
  }
  function onField(key, value, input, e) {
    const n = Number(value);
    if (key === 'textTurn') { e.updateSelected('vertical', (x) => { if (!x.text) return; delete x.text.vertical; delete x.text.turn; if (value === 'vertical') x.text.vertical = true; else if (value) x.text.turn = value; }); return true; }
    if (key === 'textWrap') { e.updateSelected('wrap', (x) => { if (x.text) x.text.wrap = Boolean(input?.checked); }); return true; }
    if (key === 'columnGap') { e.updateSelected('columns', (x) => { if (x.text) x.text.columnGap = Math.max(0, n || 0); }, { merge: true }); return true; }
    const side = { insetL: 0, insetT: 1, insetR: 2, insetB: 3 }[key];
    if (side !== undefined) { e.updateSelected('insets', (x) => { if (x.text) { x.text.insets = [...(x.text.insets ?? [7.2, 3.6, 7.2, 3.6])]; x.text.insets[side] = Math.max(0, n || 0); } }, { merge: true }); return true; }
    return false;
  }

  void restyleLevel; void panelState;
  const commands = {
    'sl.letter': C('slide.letter', 'letterStyle', letterDialog, { enabled: hasSel }),
    'sl.paragraph': C('slide.paragraph', 'paraShape', paragraphDialog, { enabled: hasSel }),
    'sl.listOptions': C('slide.listOptions', 'listShape', listDialog, { enabled: hasSel }),
    'sl.alignDistribute': C('slide.distributeText', 'alignDistribute', () => ed().formatParagraph((p) => { p.align = 'distributed'; }), { enabled: hasSel }),
    'sl.changeCase': C('slide.changeCase', 'caseChange', (arg) => (given(arg) ? recase(given(arg).how) : showMenu(['sentence', 'lower', 'upper', 'title', 'toggle'].map((k) => ({ label: t(`case.${k}`), icon: 'caseChange', run: () => recase(k) })), app.anchor('sl.changeCase'))), { enabled: hasSel }),
    'sl.clearFormat': C('cmd.clearFormat', 'clearFormat', () => clearFormat(), { enabled: hasSel }),
    'sl.formatPainter': C('cmd.formatPainter', 'formatPainter', (arg) => startPainter(Boolean(given(arg)?.keep)), { enabled: () => hasSel() || Boolean(has() && ed().painter), checked: () => has() && Boolean(ed().painter) }),
    'sl.replaceFonts': C('slide.replaceFonts', 'slFontSwap', replaceFonts),
  };
  return { commands, boxSection, onField, hooks: { paintFormat: paint } };
}
