// The word processor's windows for letters, paragraphs, numbering, styles, sections, pages, notes and
// the document's information: the commands, the menus' command ids and what app.js asks of them.
// What the text has is read and changed by editor/formatx.js; the pages' looks are in the model
// (PageSetup.x, Look.x: the core's pagex.rs). Every function that asks takes the answers instead (`values`).
import { formDialog, openDialog } from './ui/dialog.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { t } from './i18n.js';
import * as native from './platform/native.js';
import * as fmt from './editor/format.js';
import { lettersOf, setLetters, paragraphOf, setParagraph, listAt, listFormat, setListFormat, renumberAt, similarText } from './editor/formatx.js';
import { bulletPicture, FORMATS, listParts, numberText } from './editor/numbers.js';
import { bookletOf, pagePictures } from './editor/booklet.js';
import { markParts } from './editor/pagelook.js';
import { setSpec, specFromBlock, styleList, ownStyleId } from './editor/styles.js';

const LINES = ['solid', 'dashed', 'dotted', 'double'];
const SIDES = ['top', 'right', 'bottom', 'left'];
/** The sides of a paragraph's border in its window (left and right are its indents there). */
const edge = (side) => `${side}Edge`;
const LANGS = ['ko-KR', 'en-US', 'en-GB', 'ja-JP', 'zh-CN', 'zh-TW', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'ru-RU', 'vi-VN'];
const HIDE = ['header', 'footer', 'page', 'border', 'master', 'background', 'watermark'];
/** How many columns can each have a width of their own in the window. */
const COLUMNS = 4;
const LEVELS = [0, 1, 2, 3, 4, 5];

/** What heading numbers can look like, level by level: [format, text] each. */
export const OUTLINES = {
  decimal: [['decimal', '%1.'], ['decimal', '%1.%2'], ['decimal', '%1.%2.%3'], ['decimal', '%1.%2.%3.%4'], ['decimal', '%1.%2.%3.%4.%5'], ['decimal', '%1.%2.%3.%4.%5.%6']],
  chapter: [['decimal', '제%1장'], ['decimal', '제%2절'], ['decimal', '%3.'], ['hangul', '%4.'], ['decimal', '%5)'], ['hangul', '%6)']],
  public: [['decimal', '%1.'], ['hangul', '%2.'], ['decimal', '%3)'], ['hangul', '%4)'], ['decimal', '(%5)'], ['hangul', '(%6)']],
  roman: [['upper-roman', '%1.'], ['upper-alpha', '%2.'], ['decimal', '%3.'], ['lower-alpha', '%4.'], ['decimal', '(%5)'], ['lower-alpha', '(%6)']],
};

/** Only what the answers changed. */
const changed = (before, values) => Object.fromEntries(Object.entries(values).filter(([k, v]) => String(v ?? '') !== String(before[k] ?? '')));
/** Without what says nothing (the model leaves it out too). */
const tidy = (x) => Object.fromEntries(Object.entries(x).filter(([, v]) => !(v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && !v.length))));

/** A style on the selection: letters take a letters' style, paragraphs the others. */
export function applyStyleTo(root, id, model) {
  const spec = (model?.styles ?? []).find((s) => s.id === id);
  return spec?.kind === 'char' ? setLetters(root, { style: id }, { style: id }) : fmt.applyBlockStyle(root, id);
}

function langName(tag) {
  try { return new Intl.DisplayNames([document.documentElement.lang || 'ko'], { type: 'language' }).of(tag); } catch { return tag; }
}

export function wordFormat(ctx) {
  const { C, onDoc, edit, notify } = ctx;
  const enabled = { enabled: onDoc };
  const doc = () => ctx.activeDoc();
  const rootEl = () => { const r = ctx.lastRange(); return (r && fmt.editableRoot(r.startContainer)) ?? ctx.view()?.body; };

  /** A form, with the text's selection as it was when it closes. */
  async function ask(params) {
    ctx.rememberRange();
    const range = ctx.lastRange()?.cloneRange() ?? null;
    const values = await formDialog({ ...(params.columns ? {} : { maxHeight: 560 }), ...params });
    if (range?.startContainer.isConnected) {
      fmt.editableRoot(range.startContainer)?.focus({ preventScroll: true });
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      ctx.rememberRange();
    }
    return values;
  }
  const STYLE_SOURCES = ['odocx', 'docx', 'dotx', 'docm', 'dotm', 'doc', 'dot', 'odt', 'ott', 'fodt', 'rtf', 'hwp', 'hwt', 'hwpx', 'hml'];
  const field = (type, id, label, icon, value, more = {}) => ({ id, label: t(label), icon, type, value, ...more });
  const head = (key, icon) => field('head', `head-${key}`, `fx.${key}`, icon);
  const select = (id, label, icon, value, options) => field('select', id, label, icon, value, { options });
  const number = (id, label, icon, value, unit = '', more = {}) => field('number', id, label, icon, value, { unit, ...more });
  const check = (id, label, icon, value) => field('checkbox', id, label, icon, Boolean(value));
  const color = (id, label, icon, value, usual) => field('color', id, label, icon, value, { usual });
  const text = (id, label, icon, value, placeholder = '') => field('text', id, label, icon, value ?? '', { placeholder });
  const named = (prefix, list) => list.map((k) => [k, t(`${prefix}.${k}`)]);
  const none = () => ['', t('fx.line.none')];
  const usual = () => ['', t('fx.usual')];
  const lines = () => [none(), ...named('fx.line', LINES)];
  const formats = () => FORMATS.map((f) => [f, f === 'none' ? t('fx.line.none') : `${numberText(f, 1)}, ${numberText(f, 2)}, ${numberText(f, 3)}`]);
  const fontOptions = (first) => [['', first], ...ctx.fonts().filter((f) => f !== t('font.default')).map((f) => [f, f])];
  const onOff = () => [usual(), ['on', t('styleEdit.on')], ['off', t('styleEdit.off')]];

  const model = (label, fn) => { ctx.changeModel(label, fn); ctx.renderRightPanel(); return true; };
  const page = () => ctx.sectionPage() ?? {};
  const setX = (m, change) => { m.page.x = tidy({ ...(m.page.x ?? {}), ...change }); };
  /** For documents of several sections: whether a window's settings are for this one or for all of them. */
  const whole = () => (ctx.view().sectionSetups().length > 1 ? [select('where', 'fx.where', 'sectionSettings', '', [['', t('fx.where.section')], ['all', t('fx.where.all')]])] : []);
  const setXAt = (m, change, where) => {
    setX(m, change);
    if (where !== 'all') return;
    const to = (setup) => { setup.x = tidy({ ...(setup.x ?? {}), ...change }); return setup; };
    const v = ctx.view();
    for (const hr of v.body.querySelectorAll(':scope > hr.section-break[data-section]')) if (!hr.hasAttribute('data-sub')) hr.dataset.section = JSON.stringify(to(JSON.parse(hr.dataset.section || '{}')));
    to(doc().model.page);
  };
  const setLook = (m, change) => { m.look = { ...(m.look ?? {}), x: tidy({ ...(m.look?.x ?? {}), ...change }) }; };

  // ───────────────────────── letters

  /** The pieces "text with the same look" found: the next change of letters goes to all of them. */
  let similar = [];
  function forgetSimilar() { similar = []; globalThis.CSS?.highlights?.delete('similar-text'); }
  function selectSimilar() {
    if (similar.length) { forgetSimilar(); return true; }
    const found = similarText(rootEl());
    if (!found.length) return false;
    similar = found.map(({ startNode, endNode }) => { const r = document.createRange(); r.setStart(startNode, 0); r.setEnd(endNode, endNode.length); return r; });
    if (globalThis.Highlight) CSS.highlights.set('similar-text', new Highlight(...similar));
    notify('info', t('fx.similarFound', { n: similar.length }));
    return true;
  }
  function changeLetters(change, full) {
    const all = similar.filter((r) => r.startContainer.isConnected && r.endContainer.isConnected && !r.collapsed);
    const done = edit('font', (r) => {
      if (!all.length) return setLetters(r, change, full);
      for (const range of all) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); setLetters(r, change, full); }
      return true;
    });
    forgetSimilar();
    if (!done) notify('info', t('plus.chooseWord'));
    return done;
  }

  /** Format → Letter shape…: everything letters can have, in one window; only what is changed is set. */
  async function letterShape(values = null) {
    const now = lettersOf();
    const before = { ...now, frameStyle: now.frame.style, frameWidth: now.frame.width, frameColor: now.frame.style ? now.frame.color : '' };
    values ??= await ask({
      title: t('cmd.letterShape'), icon: 'letterShape', width: 1160, labelWidth: 150, columns: 3, note: t('fx.letterNote'),
      fields: [
        head('letters', 'font'),
        select('font', 'fx.latinFont', 'font', now.font, fontOptions(t('fx.styleFont'))),
        select('asianFont', 'fx.asianFont', 'hanja', now.asianFont, fontOptions(t('fx.sameFont'))),
        number('size', 'insp.fontSize', 'fontUp', now.size, 'pt', { min: 1, max: 1000 }),
        number('scale', 'fx.scale', 'lettersWider', now.scale, '%', { min: 10, max: 600 }),
        number('spacing', 'fx.spacing', 'letterSpacing', now.spacing, 'pt', { min: -50, max: 200 }),
        number('rise', 'fx.rise', 'superscript', now.rise, 'pt', { min: -200, max: 200 }),
        check('bold', 'cmd.bold', 'bold', now.bold),
        check('italic', 'cmd.italic', 'italic', now.italic),
        select('position', 'fx.position', 'superscript', now.position, [usual(), ['sup', t('cmd.superscript')], ['sub', t('cmd.subscript')]]),
        select('caps', 'fx.caps', 'caseChange', now.caps, [usual(), ['small', t('cmd.smallCaps')], ['all', t('cmd.allCaps')]]),
        color('color', 'insp.color', 'textColor', now.color),
        color('highlight', 'cmd.highlight', 'highlight', now.highlight, '#fff59d'),
        head('linesMarks', 'underline'),
        select('underline', 'cmd.underline', 'underline', now.underline, [none(), ...named('fx.underline', ['single', 'double', 'dotted', 'dashed', 'wavy'])]),
        color('lineColor', 'fx.underlineColor', 'underline', now.lineColor, '#c00000'),
        select('strike', 'cmd.strike', 'strike', now.strike, [none(), ...named('fx.underline', ['single', 'double'])]),
        check('overline', 'fx.overline', 'underline', now.overline),
        select('emphasis', 'fx.emphasis', 'letterShape', now.emphasis, [none(), ...named('fx.emphasis', ['dot', 'circle', 'sesame', 'open-dot', 'open-circle', 'under-dot'])]),
        select('frameStyle', 'fx.frame', 'pageBorders', before.frameStyle, lines()),
        number('frameWidth', 'fx.frameWidth', 'pageBorders', before.frameWidth, 'pt', { min: 0.25, max: 12 }),
        color('frameColor', 'fx.frameColor', 'pageBorders', before.frameColor),
        check('hidden', 'fx.hidden', 'hiddenText', now.hidden),
        select('relief', 'fx.relief', 'letterShape', now.relief, [none(), ['emboss', t('fx.relief.emboss')], ['engrave', t('fx.relief.engrave')]]),
        head('typography', 'symbol'),
        select('lang', 'fx.lang', 'globe', now.lang, [['', t('fx.docLang')], ['zxx', t('fx.noProof')], ...LANGS.map((l) => [l, langName(l)])]),
        select('numForm', 'fx.numForm', 'listNumber', now.numForm, [usual(), ['onum', t('fx.numForm.old')], ['lnum', t('fx.numForm.lining')]]),
        select('numSpacing', 'fx.numSpacing', 'listNumber', now.numSpacing, [usual(), ['pnum', t('fx.numSpacing.prop')], ['tnum', t('fx.numSpacing.tab')]]),
        select('liga', 'fx.liga', 'letterShape', now.liga, onOff()),
        select('dlig', 'fx.dlig', 'letterShape', now.dlig, onOff()),
        select('set', 'fx.set', 'styles', now.set, [usual(), ['ss01', '1'], ['ss02', '2']]),
      ],
    });
    if (!values) return false;
    const change = changed(before, values);
    if (['frameStyle', 'frameWidth', 'frameColor'].some((k) => k in change)) change.frame = { style: values.frameStyle ?? before.frameStyle, width: Number(values.frameWidth ?? before.frameWidth) || 0.5, color: values.frameColor || '#000000' };
    if (!Object.keys(change).length) return false;
    return changeLetters(change, { ...now, ...values, ...change });
  }
  const scaleBy = (by) => { const now = lettersOf(); const scale = Math.min(600, Math.max(10, now.scale + by)); return changeLetters({ scale }, { ...now, scale }); };
  const toggleHidden = () => { const now = lettersOf(); return changeLetters({ hidden: 1 }, { ...now, hidden: !now.hidden }); };

  // ───────────────────────── paragraphs

  /** Format → Paragraph shape…: everything a paragraph can have, in one window. */
  async function paraShape(values = null) {
    const now = paragraphOf(rootEl());
    if (!now) return false;
    const before = { ...now, outline: String(now.outline), ...Object.fromEntries(SIDES.map((s, i) => [edge(s), now.sides[i]])), borderColor: now.borderStyle ? now.borderColor : '' };
    values ??= await ask({
      title: t('cmd.paraShape'), icon: 'paraShape', width: 1160, labelWidth: 150, columns: 3, note: t('fx.paraNote'),
      fields: [
        head('places', 'indentMore'),
        select('align', 'insp.align', 'textAlignLeft', now.align, named('fx.align', ['left', 'center', 'right', 'justify', 'distribute', 'divide'])),
        now.heading ? field('info', 'level', 'fx.outline', 'outlineView', t('fx.headingLevel', { n: now.outline })) : select('outline', 'fx.outline', 'outlineView', before.outline, [['0', t('fx.bodyText')], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [String(n), t('fx.level', { n })])]),
        number('left', 'insp.indentLeft', 'indentMore', now.left, 'pt', { min: -500, max: 1500 }),
        number('right', 'insp.indentRight', 'indentLess', now.right, 'pt', { min: -500, max: 1500 }),
        select('firstKind', 'fx.firstLine', 'paragraphMark', now.firstKind, [none(), ['first', t('fx.first')], ['hanging', t('fx.hanging')]]),
        number('firstBy', 'fx.firstBy', 'paragraphMark', now.firstBy, 'pt', { min: 0, max: 500 }),
        head('spaces', 'paraSpacing'),
        number('before', 'insp.spaceBefore', 'paraSpacing', now.before, 'pt', { min: 0, max: 500 }),
        number('after', 'insp.spaceAfter', 'paraSpacing', now.after, 'pt', { min: 0, max: 500 }),
        select('rule', 'insp.lineSpacing', 'lineSpacing', now.rule, ['', 'em', 'gap', 'emLeast', 'exact', 'atLeast'].map((r) => [r, t(`fx.rule.${r || 'multiple'}`)])),
        number('line', 'fx.lineValue', 'lineSpacing', now.line, '', { min: 0, max: 500 }),
        check('contextual', 'fx.contextual', 'styles', now.contextual),
        select('valign', 'fx.lineAlign', 'lineSpacing', now.valign, [['', t('fx.baseline')], ['top', t('fx.top')], ['center', t('fx.middle')], ['bottom', t('fx.bottom')]]),
        head('breaks', 'pageBreak'),
        check('widows', 'fx.widows', 'keepNext', now.widows),
        check('keepNext', 'cmd.keepNext', 'keepNext', now.keepNext),
        check('keepLines', 'insp.keepLines', 'keepNext', now.keepLines),
        check('pageBreakBefore', 'insp.breakBefore', 'pageBreak', now.pageBreakBefore),
        check('noLines', 'fx.noLines', 'lineNumbering', now.noLines),
        check('noHyphens', 'fx.noHyphens', 'paragraphMark', now.noHyphens),
        select('breaks', 'fx.korBreaks', 'paragraphMark', now.breaks, [usual(), ['word', t('fx.breaks.word')], ['letter', t('fx.breaks.letter')]]),
        number('tight', 'fx.tight', 'lettersNarrower', now.tight, '%', { min: 0, max: 75 }),
        check('oneLine', 'fx.oneLine', 'lettersNarrower', now.oneLine),
        check('rtl', 'insp.rtl', 'indentLess', now.rtl),
        head('borders', 'pageBorders'),
        ...SIDES.map((s) => check(edge(s), `fx.side.${s}`, 'pageBorders', before[edge(s)])),
        select('borderStyle', 'fx.lineKind', 'pageBorders', now.borderStyle, lines()),
        number('borderWidth', 'fx.lineWidth', 'pageBorders', now.borderWidth, 'pt', { min: 0.25, max: 12 }),
        color('borderColor', 'fx.lineColor', 'pageBorders', before.borderColor),
        number('padding', 'fx.padding', 'margins', now.padding, 'pt', { min: 0, max: 31 }),
        color('shading', 'insp.shading', 'highlight', now.shading, '#eef3fb'),
      ],
    });
    if (!values) return false;
    const change = changed(before, values);
    const full = { ...now, ...values, outline: Number(values.outline ?? now.outline) || 0 };
    full.sides = SIDES.map((s, i) => values[edge(s)] ?? now.sides[i]);
    full.borderColor = values.borderColor || now.borderColor || '#000000';
    if (SIDES.some((s) => edge(s) in change)) change.sides = full.sides;
    // A line without a side goes all round; sides without a line get a plain one.
    if (change.borderStyle && !full.sides.some(Boolean)) full.sides = [true, true, true, true];
    if (change.sides && full.sides.some(Boolean) && !full.borderStyle) full.borderStyle = 'solid';
    // (Another kind of line spacing with the old number in it: a usual one.)
    if ('rule' in change && !('line' in change)) full.line = full.rule ? Math.round((now.rule ? now.line : now.line * 13)) : 1.15;
    if (!Object.keys(change).length) return false;
    return edit('paragraph', (r) => setParagraph(r, change, full));
  }

  // ───────────────────────── numbers

  /** Format → Lists → Number or bullet shape…: the number format, the text round it and the first number. */
  async function listShape(values = null) {
    const at = listAt(rootEl());
    const ordered = at ? at.list.tagName === 'OL' : true;
    const [base, around] = listParts(at ? listFormat(at.list) : 'decimal');
    values ??= await ask({
      title: t('cmd.listShape'), icon: 'listShape', width: 560, labelWidth: 170, note: t('fx.listNote'),
      fields: [
        select('kind', 'fx.listKind', 'listBullet', ordered ? 'number' : 'bullet', [['number', t('cmd.numbering')], ['bullet', t('cmd.bullets')]]),
        select('format', 'fx.numberFormat', 'listNumber', ordered && FORMATS.includes(base) ? base : 'decimal', formats()),
        text('text', 'fx.numberText', 'edit', ordered && around ? around : '%1.', '(%1)'),
        number('start', 'fx.startAt', 'listRestart', at?.list.start || 1, '', { min: 0, max: 9999, step: 1 }),
        text('bullet', 'fx.bulletSign', 'symbol', base === 'bullet' && !bulletPicture(`bullet:${around}`) ? around : '•', '★'),
      ],
    });
    if (!values) return false;
    return edit('list', (r) => {
      const number1 = values.kind === 'number';
      const here = listAt(r);
      if (!here || (here.list.tagName === 'OL') !== number1) fmt.setList(r, values.kind);
      const found = [...new Set(fmt.selectedBlocks(r).map((b) => b.closest('ul, ol')).filter(Boolean))];
      if (!found.length) return false;
      for (const list of found) {
        if (!number1) { setListFormat(list, `bullet:${(values.bullet || '•').trim().slice(0, 4)}`); continue; }
        const round = (values.text ?? '%1.').trim();
        setListFormat(list, round === '%1.' || !round ? values.format || 'decimal' : `${values.format || 'decimal'}:${round}`);
      }
      if (number1 && values.start !== undefined) { const n = Math.round(Number(values.start)); if (n === 1) found[0].removeAttribute('start'); else found[0].setAttribute('start', String(n)); }
      return true;
    });
  }
  /** Format → Lists → Picture bullet…: a picture of one's own before each item. values { src }. */
  async function pictureBullet(values = null) {
    ctx.rememberRange();
    const range = ctx.lastRange()?.cloneRange() ?? null;
    let src = values?.src;
    if (!src) { const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }], { multiple: false }); if (!file) return false; src = await native.readPictureUrl(file); }
    // (A bullet is as small as a letter: a large picture is kept small.)
    const img = new Image();
    img.src = src;
    try { await img.decode(); } catch { notify('warning', t('fx.badPicture')); return false; }
    const k = Math.min(1, 96 / Math.max(img.naturalWidth, img.naturalHeight, 1));
    if (k < 1 || !/^data:image\/(png|jpeg)/.test(src)) {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [Math.max(1, Math.round((img.naturalWidth || 96) * k)), Math.max(1, Math.round((img.naturalHeight || 96) * k))];
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      src = canvas.toDataURL('image/png');
    }
    if (range) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
    return edit('list', (r) => {
      const here = listAt(r);
      if (!here || here.list.tagName === 'OL') fmt.setList(r, 'bullet');
      const found = [...new Set(fmt.selectedBlocks(r).map((b) => b.closest('ul')).filter(Boolean))];
      for (const list of found) setListFormat(list, `bullet:${src}`);
      return found.length > 0;
    });
  }
  const renumber = (how) => edit('list', (r) => { const ok = renumberAt(r, how); if (!ok) notify('info', t('fx.noList')); return ok; });

  /** Format → Lists → Heading numbers…: a number before every heading, level by level. */
  async function headingNumbers(values = null) {
    const now = doc()?.model.look?.x?.outline ?? [];
    const same = Object.keys(OUTLINES).find((k) => now.length && OUTLINES[k].every(([f, x], i) => (now[i]?.format || 'decimal') === f && (now[i]?.text ?? '') === x));
    const fill = (set) => Object.fromEntries(LEVELS.flatMap((i) => [[`f${i}`, set?.[i][0] ?? 'decimal'], [`t${i}`, set?.[i][1] ?? ''], [`s${i}`, 1]]));
    values ??= await ask({
      title: t('cmd.headingNumbers'), icon: 'headingNumbers', width: 960, labelWidth: 110, columns: 3, note: t('fx.outlineNote'),
      presets: { preset: { none: fill(null), ...Object.fromEntries(Object.entries(OUTLINES).map(([k, set]) => [k, fill(set)])) } },
      fields: [
        select('preset', 'fx.preset', 'headingNumbers', !now.length ? 'none' : same ?? 'own', [['none', t('fx.line.none')], ...named('fx.preset', [...Object.keys(OUTLINES), 'own'])]),
        ...LEVELS.flatMap((i) => [
          { id: `head-${i}`, type: 'head', icon: 'heading', label: t('fx.headingLevel', { n: i + 1 }) },
          select(`f${i}`, 'fx.numberFormat', 'listNumber', now[i]?.format || 'decimal', formats()),
          text(`t${i}`, 'fx.numberText', 'edit', now[i]?.text ?? '', `%${i + 1}.`),
          number(`s${i}`, 'fx.startAt', 'listRestart', now[i]?.start || 1, '', { min: 1, max: 999, step: 1 }),
        ]),
      ],
    });
    if (!values) return false;
    const asked = { ...(values.t0 === undefined ? fill(OUTLINES[values.preset]) : {}), ...values };
    const outline = LEVELS.map((i) => ({ format: asked[`f${i}`] || 'decimal', text: asked[`t${i}`] ?? '', ...(asked[`s${i}`] > 1 ? { start: Math.round(asked[`s${i}`]) } : {}) }));
    return model('headingNumbers', (m) => setLook(m, { outline: outline.every((l) => !l.text) ? [] : outline }));
  }

  // ───────────────────────── styles of the user's own

  /** Format → Styles → New style…: from the look of the selection, changed as wished. */
  async function newStyle(values = null) {
    const d = doc();
    const block = fmt.selectedBlocks(rootEl())[0];
    if (!d || !block) return false;
    const look = specFromBlock(block, 'new');
    const para = paragraphOf(rootEl());
    const styles = styleList(d.model, false).map(([id, name]) => [id, name]);
    const first = para.firstKind === 'hanging' ? -para.firstBy : para.firstBy;
    const asked = values ?? await ask({
      title: t('cmd.newStyle'), icon: 'newStyle', width: 860, labelWidth: 160, columns: 2, note: t('fx.styleNote'),
      fields: [
        text('name', 'fx.styleName', 'ownStyle', t('fx.styleNew', { n: (d.model.styles ?? []).filter((s) => fmt.isOwnStyle(s.id)).length + 1 })),
        select('kind', 'fx.styleKind', 'styles', 'para', named('fx.kind', ['para', 'char'])),
        select('base', 'fx.styleBase', 'styles', fmt.isOwnStyle(fmt.blockStyle(block)) ? fmt.blockStyle(block) : 'p', styles),
        select('next', 'fx.styleNext', 'styles', '', [['', t('fx.sameStyle')], ...styles]),
        select('font', 'insp.font', 'font', look.font, fontOptions(t('fx.styleFont'))),
        number('size', 'insp.fontSize', 'fontUp', look.size, 'pt', { min: 1, max: 400 }),
        color('color', 'insp.color', 'textColor', look.color),
        color('shading', 'insp.shading', 'highlight', para.shading, '#eef3fb'),
        check('bold', 'cmd.bold', 'bold', look.bold),
        check('italic', 'cmd.italic', 'italic', look.italic),
        check('underline', 'cmd.underline', 'underline', look.underline),
        select('align', 'insp.align', 'textAlignLeft', look.align, named('fx.align', ['left', 'center', 'right', 'justify'])),
        number('spaceBefore', 'insp.spaceBefore', 'paraSpacing', look.spaceBefore, 'pt', { min: 0, max: 500 }),
        number('spaceAfter', 'insp.spaceAfter', 'paraSpacing', look.spaceAfter, 'pt', { min: 0, max: 500 }),
        number('lineHeight', 'insp.lineSpacing', 'lineSpacing', look.lineHeight, '', { min: 0.5, max: 5 }),
        select('lineRule', 'fx.lineRule', 'lineSpacing', look.lineRule, ['', 'em'].map((r) => [r, t(`fx.rule.${r || 'multiple'}`)])),
        number('indentLeft', 'insp.indentLeft', 'indentMore', para.left, 'pt', { min: 0, max: 500 }),
        number('indentFirst', 'insp.indentFirst', 'paragraphMark', first, 'pt', { min: -500, max: 500 }),
        select('borderStyle', 'fx.lineKind', 'pageBorders', '', lines()),
        number('borderWidth', 'fx.lineWidth', 'pageBorders', 0.5, 'pt', { min: 0.25, max: 12 }),
        color('borderColor', 'fx.lineColor', 'pageBorders', ''),
      ],
    });
    if (!asked) return false;
    const v = { ...look, kind: 'para', base: 'p', next: '', shading: para.shading, indentLeft: para.left, indentFirst: first, borderStyle: '', ...asked };
    const name = String(v.name ?? '').trim();
    if (!name) { notify('warning', t('fx.needName')); return false; }
    const id = ownStyleId(name);
    if ((d.model.styles ?? []).some((s) => s.id === id)) { notify('warning', t('fx.styleExists', { name })); return false; }
    const char = v.kind === 'char';
    const spec = {
      id, name, kind: v.kind, base: char ? '' : v.base, next: char ? '' : v.next, font: v.font, size: Number(v.size) || 0, color: v.color, bold: v.bold || null, italic: v.italic || null, underline: v.underline || null, shading: v.shading,
      border: v.borderStyle ? `${v.borderWidth || 0.5}pt ${v.borderStyle} ${v.borderColor || '#000000'}` : '',
      ...(char ? { align: '', spaceBefore: null, spaceAfter: null, lineHeight: null } : { align: v.align, spaceBefore: v.spaceBefore, spaceAfter: v.spaceAfter, lineHeight: Number(v.lineHeight) || null, lineRule: v.lineRule === 'em' ? 'em' : '', indentLeft: v.indentLeft || null, indentFirst: v.indentFirst || null }),
    };
    edit('style', (r) => {
      setSpec(d.model, id, spec);
      ctx.view().applyLook();
      // The paragraph is in the style now: its own formatting, which the style has, goes.
      if (!char) for (const b of fmt.selectedBlocks(r)) b.removeAttribute('style');
      return applyStyleTo(r, id, d.model);
    });
    return id;
  }
  /** Format → Styles → Import styles…: the styles of another document or template, those ticked copied in (one of the same name is replaced). */
  async function importStyles(values = null) {
    const d = doc();
    if (!d) return false;
    let model = values?.model;
    if (!model) {
      const [file] = await native.chooseFiles([{ name: t('fx.styleFiles'), extensions: STYLE_SOURCES }], { multiple: false });
      if (!file) return false;
      try {
        model = await native.core('import', { name: native.baseName(file.path ?? file.name ?? 'a.docx'), data: await native.readBase64(file) });
      } catch { notify('error', t('fx.styleFileBad')); return false; }
    }
    const theirs = (model.styles ?? []).filter((s) => s.id && (fmt.isOwnStyle(s.id) ? s.name : true));
    if (!theirs.length) { notify('info', t('fx.noStylesThere')); return 0; }
    const label = (s) => (fmt.isOwnStyle(s.id) ? s.name : t(`style.${s.id}`, null, s.name || s.id));
    let ids = values?.ids;
    if (!ids) {
      const answer = await ask({ title: t('cmd.importStyles'), icon: 'importStyles', width: 520, labelWidth: 300, maxHeight: 460, ok: t('fx.copyStyles'), note: t('fx.importNote'),
        fields: theirs.slice(0, 60).map((s, i) => ({ id: `s${i}`, label: `${label(s)}${(d.model.styles ?? []).some((o) => o.id === s.id) ? ` · ${t('fx.replaces')}` : ''}`, icon: s.kind === 'char' ? 'letterStyle' : 'styles', type: 'checkbox', value: true })) });
      if (!answer) return false;
      ids = theirs.slice(0, 60).filter((_, i) => answer[`s${i}`]).map((s) => s.id);
    }
    const chosen = theirs.filter((s) => ids.includes(s.id));
    if (!chosen.length) return 0;
    const done = edit('style', () => {
      for (const s of chosen) setSpec(d.model, s.id, s);
      ctx.view().applyLook();
      notify('success', t('fx.stylesCopied', { n: chosen.length }));
      return true;
    });
    return done ? chosen.length : false;
  }
  /** Format → Styles → Delete style…: its text goes back to the normal style. */
  async function deleteStyle(values = null) {
    const d = doc();
    const own = (d?.model.styles ?? []).filter((s) => fmt.isOwnStyle(s.id));
    if (!own.length) { notify('info', t('fx.noOwnStyles')); return false; }
    const here = fmt.blockStyle(fmt.selectedBlocks(rootEl())[0]);
    values ??= await ask({ title: t('cmd.deleteStyle'), icon: 'deleteStyle', note: t('fx.deleteNote'), fields: [select('id', 'fx.styleName', 'ownStyle', own.find((s) => s.id === here)?.id ?? own[0].id, own.map((s) => [s.id, s.name]))] });
    if (!values) return false;
    return edit('style', () => {
      const { id } = values;
      d.model.styles = d.model.styles.filter((s) => s.id !== id).map((s) => ({ ...s, ...(s.base === id ? { base: 'p' } : {}), ...(s.next === id ? { next: '' } : {}) }));
      const all = ctx.view().el;
      for (const el of all.querySelectorAll(`.${CSS.escape(id)}`)) { el.classList.remove(id); if (!el.className) el.removeAttribute('class'); }
      for (const el of all.querySelectorAll('[data-cs]')) if (el.dataset.cs === id) { delete el.dataset.cs; if (!el.attributes.length) el.replaceWith(...el.childNodes); }
      ctx.view().applyLook();
      return true;
    });
  }

  // ───────────────────────── sections and pages

  /** Format → Page → Section settings…: margins, binding, where it starts, its page numbers. */
  async function sectionSettings(values = null) {
    const p = page();
    const x = p.x ?? {};
    const v = ctx.view();
    const later = v.caretSection() > 0;
    const margins = { marginTop: 25.4, marginBottom: 25.4, marginLeft: 25.4, marginRight: 25.4, headerDistance: 12.7, footerDistance: 12.7 };
    values ??= await ask({
      title: t('cmd.sectionSettings'), icon: 'sectionSettings', width: 820, labelWidth: 170, columns: 2, note: t('fx.sectionNote', { n: v.caretSection() + 1, all: v.sectionSetups().length }),
      fields: [
        head('margins', 'margins'),
        ...Object.keys(margins).map((k) => number(k, `fx.${k}`, 'margins', p[k] ?? margins[k], 'mm', { min: 0, max: 500 })),
        number('gutter', 'fx.gutter', 'margins', x.gutter ?? 0, 'mm', { min: 0, max: 200 }),
        select('gutterAt', 'fx.gutterAt', 'margins', x.facing ? 'facing' : x.gutterTop ? 'top' : '', [['', t('fx.gutter.left')], ['facing', t('fx.gutter.facing')], ['top', t('fx.gutter.top')]]),
        head('starting', 'sectionBreak'),
        ...(later ? [select('starts', 'fx.starts', 'sectionBreak', p.continuous ? 'continuous' : x.startsOn || '', [['', t('fx.starts.page')], ['continuous', t('fx.starts.continuous')], ['even', t('fx.starts.even')], ['odd', t('fx.starts.odd')]])] : []),
        select('valign', 'fx.valign', 'pageSetup', x.valign ?? '', [['', t('fx.top')], ['center', t('fx.middle')], ['bottom', t('fx.bottom')]]),
        head('numbers', 'pageNumber'),
        select('numberFormat', 'fx.numberFormat', 'pageNumber', x.numberFormat || 'decimal', formats()),
        ...(later ? [check('restart', 'fx.restart', 'listRestart', x.restart)] : []),
        number('startNumber', 'fx.startAt', 'pageNumber', p.startNumber || 1, '', { min: 1, max: 99999, step: 1 }),
      ],
    });
    if (!values) return false;
    const facing = values.gutterAt === 'facing';
    return model('page', (m) => {
      for (const k of Object.keys(margins)) if (k in values) m.page[k] = Math.max(0, Number(values[k]) || 0);
      if ('startNumber' in values) m.page.startNumber = Math.max(1, Math.round(values.startNumber) || 1);
      if ('starts' in values) m.page.continuous = values.starts === 'continuous';
      setX(m, {
        ...('gutter' in values ? { gutter: Number(values.gutter) || 0 } : {}),
        ...('gutterAt' in values ? { facing, gutterTop: values.gutterAt === 'top' } : {}),
        ...('starts' in values ? { startsOn: ['even', 'odd'].includes(values.starts) ? values.starts : '' } : {}),
        ...('valign' in values ? { valign: values.valign } : {}),
        ...('numberFormat' in values ? { numberFormat: values.numberFormat === 'decimal' ? '' : values.numberFormat } : {}),
        ...('restart' in values ? { restart: Boolean(values.restart) } : {}),
      });
      if (!('gutterAt' in values) || facing === Boolean(x.facing)) return;
      // Facing pages are the whole document's.
      for (const hr of v.body.querySelectorAll(':scope > hr.section-break')) {
        try { const s = JSON.parse(hr.dataset.section); s.x = tidy({ ...(s.x ?? {}), facing }); hr.dataset.section = JSON.stringify(s); } catch { /* left as it was */ }
      }
      const last = doc().model.page;
      last.x = tidy({ ...(last.x ?? {}), facing });
    });
  }

  /** Format → Page → Columns…: how many, alike or each with its own width, the gap, a line between. */
  async function columnSettings(values = null) {
    const p = page();
    const own = p.x?.columns ?? [];
    const room = Math.max(20, (p.width || 210) - (p.marginLeft ?? 25.4) - (p.marginRight ?? 25.4) - (p.x?.gutterTop ? 0 : p.x?.gutter || 0));
    const count = own.length || p.columns || 1;
    const gap = p.columnGap || 8;
    const even = Math.round(((room - gap * (count - 1)) / count) * 10) / 10;
    values ??= await ask({
      title: t('cmd.columnSettings'), icon: 'columnSettings', width: 780, labelWidth: 170, columns: 2, note: t('fx.columnNote', { mm: Math.round(room * 10) / 10 }),
      fields: [
        number('count', 'insp.columns', 'columnSettings', count, '', { min: 1, max: 10, step: 1 }),
        number('gap', 'insp.columnGap', 'columnSettings', gap, 'mm', { min: 0, max: 100 }),
        select('kind', 'wo.column.kind', 'columnSettings', p.x?.columnKind ?? '', [['', t('wo.column.kind.newspaper')], ['balanced', t('wo.column.kind.balanced')], ['parallel', t('wo.column.kind.parallel')]]),
        check('line', 'insp.columnLine', 'columnSettings', p.columnLine),
        select('ruleStyle', 'wo.column.ruleStyle', 'pageBorders', p.x?.columnRuleStyle ?? '', [['', t('fx.line.solid')], ...['dotted', 'dashed', 'dash-dot', 'long-dash', 'double'].map((k) => [k, t(`wo.column.rule.${k}`)])]),
        number('ruleWidth', 'wo.column.ruleWidth', 'pageBorders', p.x?.columnRuleWidth || 0.5, 'pt', { min: 0.25, max: 6, step: 0.25 }),
        color('ruleColor', 'wo.column.ruleColor', 'pageBorders', p.x?.columnRuleColor ?? '', '#000000'),
        check('alike', 'fx.alike', 'columnSettings', !own.length),
        ...Array.from({ length: COLUMNS }, (_, i) => [
          { ...number(`w${i}`, 'fx.columnWidth', 'columnSettings', own[i]?.[0] ?? (i < count ? even : 0), 'mm', { min: 0, max: 500 }), label: t('fx.columnWidth', { n: i + 1 }) },
          { ...number(`g${i}`, 'fx.columnGap', 'margins', own[i]?.[1] ?? (i < count - 1 ? gap : 0), 'mm', { min: 0, max: 100 }), label: t('fx.columnGap', { n: i + 1 }) },
        ]).flat(),
      ],
    });
    if (!values) return false;
    const n = Math.min(10, Math.max(1, Math.round(values.count) || 1));
    return model('columns', (m) => {
      m.page.columns = n;
      if ('gap' in values) m.page.columnGap = Math.max(0, Number(values.gap) || 0);
      if ('line' in values) m.page.columnLine = Boolean(values.line);
      if ('kind' in values) setX(m, { columnKind: ['balanced', 'parallel'].includes(values.kind) ? values.kind : '' });
      if ('ruleStyle' in values) setX(m, { columnRuleStyle: ['dotted', 'dashed', 'dash-dot', 'long-dash', 'double'].includes(values.ruleStyle) ? values.ruleStyle : '' });
      if ('ruleWidth' in values) { const w = Math.round((Number(values.ruleWidth) || 0) * 100) / 100; setX(m, { columnRuleWidth: w > 0 && w !== 0.5 ? Math.min(6, w) : 0 }); }
      if ('ruleColor' in values) setX(m, { columnRuleColor: /^#[0-9a-f]{6}$/i.test(values.ruleColor ?? '') && values.ruleColor.toLowerCase() !== '#000000' ? values.ruleColor.toLowerCase() : '' });
      const widths = (values.alike ?? true) || n < 2 || n > COLUMNS ? [] : Array.from({ length: n }, (_, i) => [Math.max(5, Number(values[`w${i}`]) || even), i < n - 1 ? Math.max(0, Number(values[`g${i}`] ?? gap) || 0) : 0]);
      // Together as wide as the text.
      const sum = widths.reduce((s, [w]) => s + w, 0);
      const gaps = widths.reduce((s, [, g]) => s + g, 0);
      setX(m, { columns: widths.map(([w, g]) => [Math.round(((w * (room - gaps)) / sum) * 100) / 100, g]) });
    });
  }

  const LINE = /([\d.]+)pt (\w+) (#[0-9a-f]{6})/i;
  /** Format → Page → Page borders…: each side, its line, how far from the paper or the text, on which pages. */
  async function pageBorders(values = null) {
    const x = page().x ?? {};
    const all = doc().model.look?.pageBorder ?? '';
    const borders = x.borders?.length ? x.borders : [all, all, all, all];
    const line = LINE.exec(borders.find(Boolean) ?? '') ?? ['', '1', '', '#000000'];
    values ??= await ask({
      title: t('cmd.pageBorders'), icon: 'pageBorders', width: 780, labelWidth: 160, columns: 2, note: t('fx.borderNote'),
      fields: [
        ...SIDES.map((s, i) => check(s, `fx.side.${s}`, 'pageBorders', borders[i])),
        select('style', 'fx.lineKind', 'pageBorders', line[2], lines()),
        number('width', 'fx.lineWidth', 'pageBorders', Number(line[1]), 'pt', { min: 0.25, max: 12 }),
        color('color', 'fx.lineColor', 'pageBorders', line[2] ? line[3] : ''),
        number('space', 'fx.borderSpace', 'margins', x.borderSpace || 24, 'pt', { min: 0, max: 200 }),
        select('from', 'fx.borderFrom', 'pageSetup', x.borderText ? 'text' : '', [['', t('fx.from.paper')], ['text', t('fx.from.text')]]),
        select('pages', 'fx.borderPages', 'pagesPanel', x.borderPages ?? '', [['', t('fx.pages.all')], ['first', t('fx.pages.first')], ['notFirst', t('fx.pages.notFirst')]]),
        ...whole(),
      ],
    });
    if (!values) return false;
    const v = { style: line[2], width: Number(line[1]), color: line[3], space: x.borderSpace || 24, from: x.borderText ? 'text' : '', pages: x.borderPages ?? '', ...Object.fromEntries(SIDES.map((s, i) => [s, Boolean(borders[i])])), ...values };
    const chosen = SIDES.map((s) => Boolean(v[s]));
    const sides = v.style && !chosen.some(Boolean) ? (line[2] ? chosen : [true, true, true, true]) : chosen;
    // (No kind of line: none at all, unless sides were chosen just now.)
    const on = sides.some(Boolean) && Boolean(v.style || !line[2]);
    const css = `${v.width || 1}pt ${v.style || 'solid'} ${v.color || '#000000'}`;
    return model('look', (m) => {
      if (m.look?.pageBorder) m.look = { ...m.look, pageBorder: '' };
      setXAt(m, { borders: on ? sides.map((s) => (s ? css : '')) : [], borderSpace: on && Number(v.space) !== 24 ? Number(v.space) : 0, borderText: on && v.from === 'text', borderPages: on ? v.pages : '' }, v.where);
    });
  }

  /** Format → Page → Page background…: one colour or two, and how the background picture lies. */
  async function pageBackground(values = null) {
    const look = doc().model.look ?? {};
    const x = look.x ?? {};
    values ??= await ask({
      title: t('cmd.pageBackground'), icon: 'pageBackground', width: 520, labelWidth: 180, note: t('fx.backgroundNote'),
      fields: [
        color('color', 'fx.pageColor', 'pageBackground', look.pageColor, '#fff8e7'),
        color('color2', 'fx.color2', 'pageBackground', x.pageColor2, '#dbe9ff'),
        select('fit', 'fx.pictureFit', 'picture', x.pictureFit ?? '', [['', t('fx.fit.stretch')], ...named('fx.fit', ['fill', 'fit', 'center', 'tile'])]),
        number('strength', 'fx.pictureStrength', 'picture', x.pictureStrength || 100, '%', { min: 1, max: 100, step: 1 }),
        select('pages', 'fx.backgroundPages', 'pagesPanel', x.backgroundPages ?? '', [['', t('fx.pages.all')], ['first', t('fx.pages.first')]]),
        ...(x.picture ? [check('remove', 'fx.pictureRemove', 'trash', false)] : []),
      ],
    });
    if (!values) return false;
    return model('look', (m) => {
      const change = {};
      if ('color2' in values) change.pageColor2 = values.color2;
      if ('fit' in values) change.pictureFit = values.fit;
      if ('strength' in values) change.pictureStrength = values.strength >= 100 ? 0 : Math.max(1, Math.round(values.strength) || 100);
      if ('pages' in values) change.backgroundPages = values.pages;
      if (values.remove) change.picture = '';
      if ('color' in values) m.look = { ...(m.look ?? {}), pageColor: values.color === '#ffffff' && !values.color2 ? '' : values.color };
      setLook(m, change);
    });
  }
  /** Format → Page → Background picture…: behind the text of every page. values { url } */
  async function pagePicture(values = null) {
    if (!values) {
      const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }], { multiple: false });
      if (!file) return false;
      values = { url: await native.readPictureUrl(file) };
    }
    const img = new Image();
    img.src = values.url;
    try { await img.decode(); } catch { notify('error', t('notice.badPicture')); return false; }
    return model('look', (m) => setLook(m, { picture: values.url, pictureFit: m.look?.x?.pictureFit || 'fill' }));
  }
  /** Format → Page → Watermark…: its text and its look. */
  async function watermarkShape(values = null) {
    const look = doc().model.look ?? {};
    const w = { color: '#808080', size: 0, angle: -40, strength: 30, ...(look.x?.watermark ?? {}) };
    values ??= await ask({
      title: t('cmd.watermarkShape'), icon: 'watermarkShape', width: 520, labelWidth: 180, note: t('fx.watermarkNote'),
      fields: [
        text('text', 'insp.watermark', 'watermarkShape', look.watermark),
        color('color', 'insp.color', 'textColor', w.color, '#808080'),
        number('size', 'insp.fontSize', 'fontUp', w.size, 'pt', { min: 0, max: 400 }),
        number('angle', 'fx.angle', 'rotateRight', w.angle, '°', { min: -180, max: 180 }),
        number('strength', 'fx.strength', 'highlight', w.strength, '%', { min: 1, max: 100, step: 1 }),
      ],
    });
    if (!values) return false;
    const next = { ...w, ...Object.fromEntries(Object.keys(w).filter((k) => k in values).map((k) => [k, values[k]])) };
    next.color ||= '#808080';
    next.strength = Math.round(next.strength) || 30;
    const plain = next.color === '#808080' && !next.size && next.angle === -40 && next.strength === 30;
    return model('look', (m) => { if ('text' in values) m.look = { ...(m.look ?? {}), watermark: values.text }; setLook(m, { watermark: plain ? null : next }); });
  }

  /** Format → Page → Line numbers…: beside every line, or every so many. */
  async function lineNumbering(values = null) {
    const l = page().x?.lines ?? null;
    values ??= await ask({
      title: t('cmd.lineNumbering'), icon: 'lineNumbering', width: 520, labelWidth: 200, note: t('fx.lineNote'),
      fields: [
        check('on', 'fx.lineNumbersOn', 'lineNumbering', Boolean(l) || doc().model.look?.lineNumbers),
        number('step', 'fx.step', 'lineNumbering', l?.step || 1, '', { min: 1, max: 100, step: 1 }),
        number('start', 'fx.startAt', 'listRestart', l?.start || 1, '', { min: 1, max: 32767, step: 1 }),
        select('restart', 'fx.countAgain', 'listRestart', l ? l.restart : 'page', [['page', t('fx.again.page')], ['section', t('fx.again.section')], ['', t('fx.again.never')]]),
        number('distance', 'fx.distance', 'margins', l?.distance || 0, 'pt', { min: 0, max: 200 }),
        ...whole(),
      ],
    });
    if (!values) return false;
    const v = { on: true, step: 1, start: 1, restart: 'page', distance: 0, ...values };
    return model('look', (m) => {
      if (m.look?.lineNumbers) m.look = { ...m.look, lineNumbers: false };
      setXAt(m, { lines: v.on ? { step: Math.max(1, Math.round(v.step) || 1), start: Math.max(1, Math.round(v.start) || 1), restart: v.restart, distance: Number(v.distance) || 0 } : null }, v.where);
    });
  }

  // ───────────────────────── this page only

  /** The mark of `kind` ("hide:", "newnum:page:") on the page with the caret. */
  function markHere(kind) {
    const v = ctx.view();
    const top = v.stack.getBoundingClientRect().top;
    const pageOf = (f) => { const box = f.getClientRects().length ? f : f.closest('p, h1, h2, h3, h4, h5, h6, li, td') ?? f; return v.pageAtY((box.getBoundingClientRect().top - top) / v.zoom + 1); };
    const at = v.currentPage();
    return [...v.body.querySelectorAll(`.field[data-field^="${kind}"]`)].find((f) => pageOf(f) === at) ?? null;
  }
  /** Puts in, changes or (no `value`) takes away the mark `here`. */
  function mark(label, here, value, shown) {
    return edit(label, (r) => {
      if (here) { if (value) { here.dataset.field = value; here.textContent = shown; } else here.remove(); return true; }
      if (!value) return false;
      if (r !== ctx.view().body) { notify('info', t('fx.inBody')); return false; }
      const range = fmt.selectionRange();
      if (!range) return false;
      range.collapse(true);
      const span = document.createElement('span');
      span.className = 'field';
      span.dataset.field = value;
      span.contentEditable = 'false';
      span.textContent = shown;
      return fmt.insertNode(span);
    });
  }
  /** Insert → Hide on this page…: its header, footer, page number, border … */
  async function hideOnPage(values = null) {
    const here = markHere('hide:');
    const now = new Set((here?.dataset.field.slice(5) ?? '').split(',').filter(Boolean));
    values ??= await ask({ title: t('cmd.hideOnPage'), icon: 'hideOnPage', width: 460, labelWidth: 240, note: t('fx.hideNote'), fields: HIDE.map((k) => check(k, `fx.hide.${k}`, 'hideOnPage', now.has(k))) });
    if (!values) return false;
    const list = HIDE.filter((k) => values[k]).join(',');
    return mark('hideOnPage', here, list && `hide:${list}`, t('fx.hideMark'));
  }
  /** Insert → New page number from here…. values { number, remove } */
  async function newPageNumber(values = null) {
    const v = ctx.view();
    const here = markHere('newnum:page:');
    values ??= await ask({
      title: t('cmd.newPageNumber'), icon: 'newPageNumber', width: 460, labelWidth: 200, note: t('fx.newNumberNote'),
      fields: [number('number', 'fx.startAt', 'newPageNumber', here ? Number(here.dataset.field.split(':')[2]) : v.pageNumber(v.currentPage()), '', { min: 1, max: 99999, step: 1 }), ...(here ? [check('remove', 'fx.markRemove', 'trash', false)] : [])],
    });
    if (!values) return false;
    const n = Math.max(1, Math.round(Number(values.number)) || 1);
    return mark('pageNumber', here, values.remove ? '' : `newnum:page:${n}`, t('fx.newNumberMark', { n }));
  }

  /** Insert → New header or footer from here…: on the pages from this paragraph's on. values { kind, pages, remove } */
  async function headerFromHere(values = null) {
    const v = ctx.view();
    v.finishPartEdit();
    const here = markHere('part:');
    const now = markParts(here);
    values ??= await ask({
      title: t('cmd.headerFromHere'), icon: 'headerFromHere', width: 460, labelWidth: 170, note: t('fx.fromHereNote'),
      fields: [
        select('kind', 'fx.fromHereKind', 'header', now?.kind ?? 'header', ['header', 'footer'].map((k) => [k, t(`fx.hide.${k}`)])),
        select('pages', 'fx.fromHerePages', 'masterOdd', now?.pages ?? 'both', ['both', 'odd', 'even'].map((k) => [k, t(`fx.fromHere.${k}`)])),
        ...(here ? [check('remove', 'fx.markRemove', 'trash', false)] : []),
      ],
    });
    if (!values) return false;
    const { kind = 'header', pages = 'both' } = values;
    // Another kind than the one that begins here: one more mark.
    const same = now?.kind === kind ? here : null;
    const page = v.currentPage();
    const owner = v.sheets.querySelector(`.sheet[data-page="${page}"] .sheet-${kind}`)?.dataset.owner ?? '0';
    const html = same ? now.html : v.partHtml(v.partFor(page, kind), /^\d+$/.test(owner) ? Number(owner) : owner);
    const done = await mark('header', values.remove ? here : same, values.remove ? '' : `part:${kind}:${pages}:${html}`, t(`fx.hide.${kind}`));
    if (!done) return done;
    v.layout();
    v.drawSheets();
    if (!values.remove) { const at = v.currentPage(); v.editPart(at, v.partFor(at, kind)); }
    return true;
  }

  // ───────────────────────── headers, footers and master pages

  /** Edits the master page of every, the odd or the even pages (again: done). */
  function editMaster(which) {
    const v = ctx.view();
    const open = v.editingPart?.part === `master:${which}`;
    v.finishPartEdit();
    if (open) return true;
    const from = v.currentPage();
    const pages = Array.from({ length: v.pages }, (_, n) => (from + n) % v.pages);
    const at = pages.find((i) => !v.info?.[i]?.blank && (which === 'all' || (which === 'last' ? v.info?.[i]?.last : (v.pageNumber(i) % 2 === 1) === (which === 'odd'))));
    if (at === undefined) { notify('info', t('fx.noSuchPage')); return false; }
    v.masterEdit = { which, sheet: at };
    v.drawSheets();
    v.editPart(at, `master:${which}`);
    v.masterEdit = null;
    if (at !== from) v.scrollToPage(at);
    return true;
  }
  /** The headers and footers of this section as in the section before it, or of its own (a copy to change). */
  function headerLink() {
    const v = ctx.view();
    const s = v.editingPart ? v.info?.[v.editingPart.sheet]?.section ?? 0 : v.caretSection();
    if (!s) { notify('info', t('fx.firstSection')); return false; }
    v.finishPartEdit();
    const own = Object.keys(v.ownParts(s));
    const names = ['header', 'footer', ...(doc().model.differentOddEven ? ['evenHeader', 'evenFooter'] : []), ...(v.sectionSetups()[s]?.x?.titlePage ? ['firstHeader', 'firstFooter'] : [])];
    if (own.length) for (const name of own) v.keepPart(name, s, undefined);
    else for (const name of names) v.keepPart(name, s, v.partHtml(name, s));
    v.layout();
    v.drawSheets();
    ctx.commit('header');
    ctx.renderRightPanel();
    notify('info', t(own.length ? 'fx.linkedHeaders' : 'fx.ownHeaders', { n: s + 1 }));
    return true;
  }
  /** The first page of this section has a header and a footer of its own. */
  const headerFirst = () => model('header', (m) => { if (ctx.view().caretSection() > 0) setX(m, { titlePage: !m.page.x?.titlePage }); else m.differentFirst = !m.differentFirst; });
  const firstIsOwn = () => onDoc() && Boolean(ctx.view().caretSection() ? page().x?.titlePage : doc().model.differentFirst);

  /** Insert → Note shape…: how footnotes and endnotes are numbered, and the line above them. */
  async function noteShape(values = null) {
    const n = { footFormat: '', endFormat: '', footText: '', endText: '', footStart: 0, endStart: 0, footRestart: '', footPlace: '', ruleLength: 0, rule: '', above: 0, below: 0, between: 0, ...(doc().model.look?.x?.notes ?? {}) };
    const line = LINE.exec(n.rule) ?? ['', '0.75', n.rule === 'none' ? '' : 'solid', ''];
    values ??= await ask({
      title: t('cmd.noteShape'), icon: 'noteShape', width: 780, labelWidth: 170, columns: 2,
      fields: [
        head('footnotes', 'footnote'),
        select('footFormat', 'fx.numberFormat', 'footnote', n.footFormat || 'decimal', formats()),
        text('footText', 'fx.noteText', 'footnote', n.footText, '%1)'),
        number('footStart', 'fx.startAt', 'listRestart', n.footStart || 1, '', { min: 1, max: 9999, step: 1 }),
        select('footRestart', 'fx.countAgain', 'listRestart', n.footRestart, [['', t('fx.again.never')], ['page', t('fx.again.page')], ['section', t('fx.again.section')]]),
        select('footPlace', 'fx.footPlace', 'footnote', n.footPlace, [['', t('fx.footPlace.page')], ['end', t('fx.footPlace.end')]]),
        head('endnotes', 'endnote'),
        select('endFormat', 'fx.numberFormat', 'endnote', n.endFormat || 'lower-roman', formats()),
        text('endText', 'fx.noteText', 'endnote', n.endText, '%1)'),
        number('endStart', 'fx.startAt', 'listRestart', n.endStart || 1, '', { min: 1, max: 9999, step: 1 }),
        head('noteLine', 'hrule'),
        select('line', 'fx.lineKind', 'hrule', line[2], lines()),
        number('width', 'fx.lineWidth', 'hrule', Number(line[1]), 'pt', { min: 0.25, max: 12 }),
        color('color', 'fx.lineColor', 'hrule', line[3], '#8c8c8c'),
        number('length', 'fx.ruleLength', 'ruler', n.ruleLength || 33, '%', { min: 1, max: 100, step: 1 }),
        number('above', 'fx.noteAbove', 'paraSpacing', n.above || 6, 'pt', { min: 0.5, max: 200 }),
        number('below', 'fx.noteBelow', 'paraSpacing', n.below || 4.5, 'pt', { min: 0.5, max: 200 }),
        number('between', 'fx.noteBetween', 'paraSpacing', n.between || 3, 'pt', { min: 0.5, max: 200 }),
      ],
    });
    if (!values) return false;
    const v = { footText: n.footText, endText: n.endText, footFormat: n.footFormat, footStart: n.footStart, footRestart: n.footRestart, footPlace: n.footPlace, endFormat: n.endFormat, endStart: n.endStart, line: line[2], width: Number(line[1]), color: line[3], length: n.ruleLength || 33, above: n.above || 6, below: n.below || 4.5, between: n.between || 3, ...values };
    const gap = (value, usual) => (Math.abs(value - usual) < 0.01 ? 0 : Math.max(0.5, Number(value) || 0));
    const plain = v.line === 'solid' && Number(v.width) === 0.75 && !v.color;
    // (Without the number's place in it the text says nothing.)
    const around = (s) => { const v = String(s ?? '').trim(); return v === '%1' || !v.includes('%1') ? '' : v; };
    const notes = {
      footText: around(v.footText), endText: around(v.endText),
      footFormat: v.footFormat === 'decimal' ? '' : v.footFormat, endFormat: v.endFormat === 'lower-roman' ? '' : v.endFormat, footStart: v.footStart > 1 ? Math.round(v.footStart) : 0, endStart: v.endStart > 1 ? Math.round(v.endStart) : 0,
      footRestart: v.footRestart, footPlace: v.footPlace, ruleLength: Math.round(v.length) === 33 ? 0 : Number(v.length) || 0, above: gap(v.above, 6), below: gap(v.below, 4.5), between: gap(v.between, 3),
      rule: !v.line ? 'none' : plain ? '' : `${v.width || 0.75}pt ${v.line} ${v.color || '#8c8c8c'}`,
    };
    return model('noteShape', (m) => { setLook(m, { notes: Object.values(notes).some(Boolean) ? notes : null }); ctx.view().renumberNotes(); });
  }

  // ───────────────────────── the pages on paper and as pictures

  /** File → Print as a booklet…: two pages on each side of a sheet, to be folded in the middle. */
  async function printBooklet(values = null) {
    const content = bookletOf(await ctx.printContent(doc()));
    if (values?.keep) return content;
    await ctx.openPrint({ ...content, title: doc().name });
    return true;
  }
  /** File → Pages as pictures…: every page as a PNG, together in a ZIP. */
  async function pagesAsPictures(values = null) {
    const v = values ?? await ask({ title: t('cmd.pagePictures'), icon: 'pagePictures', width: 420, labelWidth: 150, fields: [select('dpi', 'fx.dpi', 'zoomIn', '150', [['96', t('fx.dpi.screen')], ['150', t('fx.dpi.usual')], ['300', t('fx.dpi.print')]])] });
    if (!v) return false;
    const stem = doc().name.replace(/\.[^.]+$/, '');
    const files = (await pagePictures(await ctx.printContent(doc()), Number(v.dpi) || 150)).map((data, i, all) => ({ name: `${stem}-${String(i + 1).padStart(String(all.length).length, '0')}.png`, data }));
    if (v.keep) return files;
    await ctx.saveBytesAs(`${stem}-pages.zip`, await native.core('slide.pack', { files }), [{ name: 'ZIP', extensions: ['zip'] }]);
    return true;
  }

  /** File → Export → XPS: every page as it prints, each a fixed page of its own size (the size from the picture). */
  async function exportXps(values = null) {
    const d = doc();
    if (!d) return false;
    const dpi = 150;
    const size = (data) => {
      const head = atob(data.slice(0, 32));
      const at = (i) => ((head.charCodeAt(i) << 24) | (head.charCodeAt(i + 1) << 16) | (head.charCodeAt(i + 2) << 8) | head.charCodeAt(i + 3)) >>> 0;
      return { width: (at(16) * 72) / dpi, height: (at(20) * 72) / dpi };
    };
    const pages = (await pagePictures(await ctx.printContent(d), dpi)).map((data) => ({ data, ...size(data) }));
    const stem = d.name.replace(/\.[^.]+$/, '');
    const data = await native.core('xps', { pages, title: d.meta?.title || stem });
    if (values?.keep) return { pages: pages.length, data };
    await ctx.saveBytesAs(`${stem}.xps`, data, [{ name: t('format.xps'), extensions: ['xps'] }]);
    return true;
  }

  /** View → Many pages: all of them side by side in one window; the one clicked is gone to. */
  async function manyPages() {
    const d = doc();
    const v = ctx.view();
    if (!d || !v) return false;
    const now = v.currentPage();
    let open = true;
    const sizes = [['small', 110], ['usual', 170], ['large', 260]];
    const cells = Array.from({ length: v.pages }, (_, i) => { const p = v.pageSize(i); const label = escapeHtml(v.pageLabel(i)); return `<button type="button" class="mp-page ${i === now ? 'current' : ''}" data-mp-page="${i}" title="${label}"><span class="mp-paper" style="aspect-ratio:${(p.width / p.height).toFixed(4)}"></span><span class="mp-number">${label}</span></button>`; }).join('');
    const body = `<div class="mp-bar" role="group">${sizes.map(([id, px], i) => `<button type="button" class="small-button ${i === 1 ? 'active' : ''}" data-mp-size="${px}" title="${escapeHtml(t(`fx.pages.${id}`))}">${icon(['zoomOut', 'pagesPanel', 'zoomIn'][i])}<span>${escapeHtml(t(`fx.pages.${id}`))}</span></button>`).join('')}</div><div class="mp-pages">${cells}</div>`;
    const done = openDialog({
      id: 'many-pages', title: t('cmd.manyPages'), icon: 'manyPages', width: 1100, height: 760, body,
      onMount: (box, close) => {
        box.querySelector('.mp-page.current')?.scrollIntoView({ block: 'center' });
        box.addEventListener('click', (event) => {
          const size = event.target.closest('[data-mp-size]');
          if (size) {
            box.querySelector('.mp-pages').style.setProperty('--mp', `${size.dataset.mpSize}px`);
            for (const b of box.querySelectorAll('[data-mp-size]')) b.classList.toggle('active', b === size);
          }
          const page = event.target.closest('[data-mp-page]');
          if (page) { const at = Number(page.dataset.mpPage); close('page'); v.caretToPage(at); v.scrollToPage(at); }
        });
        const papers = box.querySelectorAll('.mp-paper');
        ctx.printContent(d).then((content) => pagePictures(content, 96, (data, i) => {
          if (!open) return false;
          if (papers[i]) papers[i].style.backgroundImage = `url(data:image/png;base64,${data})`;
          return true;
        })).catch(() => {}).finally(() => { box.dataset.ready = '1'; });
      },
    });
    done.then(() => { open = false; });
    return done;
  }

  // ───────────────────────── the document

  /** File → Document information…: what the file says about itself. */
  async function docInfo(values = null) {
    const m = doc()?.model;
    if (!m) return false;
    const meta = m.meta ?? {};
    const keys = { title: ['meta.title', 'docInfo'], subject: ['meta.subject', 'textFile'], author: ['meta.author', 'author'], manager: ['fx.manager', 'author'], company: ['fx.company', 'home'], category: ['fx.category', 'folderOpen'], keywords: ['meta.keywords', 'find'], description: ['meta.description', 'comment'], language: ['meta.language', 'globe'] };
    values ??= await ask({
      title: t('cmd.docInfo'), icon: 'docInfo', width: 640, labelWidth: 160, note: t('fx.customNote'),
      fields: [...Object.entries(keys).map(([k, [label, glyph]]) => text(k, label, glyph, meta[k])), field('textarea', 'custom', 'fx.custom', 'edit', (meta.custom ?? []).map(([k, v]) => `${k} = ${v}`).join('\n'), { rows: 4 })],
    });
    if (!values) return false;
    return model('meta', () => {
      m.meta = { ...meta };
      for (const key of Object.keys(keys)) if (key in values) m.meta[key] = String(values[key] ?? '').trim();
      if ('custom' in values) m.meta.custom = String(values.custom).split('\n').map((l) => [l.slice(0, Math.max(0, l.indexOf('='))).trim(), l.slice(l.indexOf('=') + 1).trim()]).filter(([name]) => name);
    });
  }

  /** A command that opens a window (or takes its answers as the second argument). */
  const win = (id, fn, more = {}) => C(`cmd.${id}`, id, (anchor, given) => fn(given), { ...enabled, ...more });
  const plain = (id, fn, more = {}) => C(`cmd.${id}`, id, () => fn(), { ...enabled, ...more });
  const editing = (which) => ({ checked: () => ctx.view()?.editingPart?.part === `master:${which}` });
  const commands = {
    letterShape: win('letterShape', letterShape, { key: 'Ctrl+D' }),
    lettersWider: plain('lettersWider', () => scaleBy(5), { key: 'Alt+Shift+K' }),
    lettersNarrower: plain('lettersNarrower', () => scaleBy(-5), { key: 'Alt+Shift+J' }),
    hiddenText: plain('hiddenText', toggleHidden),
    selectSimilar: plain('selectSimilar', selectSimilar, { checked: () => similar.length > 0 }),
    paraShape: win('paraShape', paraShape, { key: 'Ctrl+Alt+P' }),
    alignDistribute: plain('alignDistribute', () => edit('align', (r) => setParagraph(r, { align: 1 }, { align: 'distribute' })), { checked: () => onDoc() && fmt.selectedBlocks(rootEl())[0]?.style.textAlignLast === 'justify' && fmt.selectedBlocks(rootEl())[0].style.textJustify !== 'inter-word' }),
    listShape: win('listShape', listShape),
    pictureBullet: win('pictureBullet', pictureBullet),
    listRestart: plain('listRestart', () => renumber('restart')),
    listContinue: plain('listContinue', () => renumber('continue')),
    headingNumbers: win('headingNumbers', headingNumbers),
    newStyle: win('newStyle', newStyle),
    deleteStyle: win('deleteStyle', deleteStyle),
    importStyles: win('importStyles', importStyles),
    sectionBreakEven: plain('sectionBreakEven', () => ctx.insertSectionBreak(false, 'even')),
    sectionBreakOdd: plain('sectionBreakOdd', () => ctx.insertSectionBreak(false, 'odd')),
    sectionSettings: win('sectionSettings', sectionSettings),
    columnSettings: win('columnSettings', columnSettings),
    pageBorders: win('pageBorders', pageBorders),
    pageBackground: win('pageBackground', pageBackground),
    pagePicture: win('pagePicture', pagePicture),
    watermarkShape: win('watermarkShape', watermarkShape),
    lineNumbering: win('lineNumbering', lineNumbering),
    hideOnPage: win('hideOnPage', hideOnPage),
    newPageNumber: win('newPageNumber', newPageNumber),
    headerFromHere: win('headerFromHere', headerFromHere),
    masterAll: plain('masterAll', () => editMaster('all'), editing('all')),
    masterOdd: plain('masterOdd', () => editMaster('odd'), editing('odd')),
    masterEven: plain('masterEven', () => editMaster('even'), editing('even')),
    masterLast: plain('masterLast', () => editMaster('last'), editing('last')),
    headerLink: plain('headerLink', headerLink, { checked: () => onDoc() && ctx.view().caretSection() > 0 && !Object.keys(ctx.view().ownParts(ctx.view().caretSection())).length }),
    headerFirst: plain('headerFirst', headerFirst, { checked: firstIsOwn }),
    noteShape: win('noteShape', noteShape),
    docInfo: win('docInfo', docInfo),
    printBooklet: win('printBooklet', printBooklet),
    pagePictures: win('pagePictures', pagesAsPictures),
    exportXps: win('exportXps', exportXps),
    manyPages: plain('manyPages', manyPages),
    pageGrid: plain('pageGrid', () => ctx.updateSettings({ pageGrid: !ctx.settings().pageGrid }, { quiet: true }), { checked: () => ctx.settings().pageGrid }),
  };
  const menus = {
    font: ['letterShape', 'lettersWider', 'lettersNarrower', 'hiddenText'],
    paragraph: ['paraShape', 'alignDistribute'],
    lists: ['listShape', 'pictureBullet', 'listRestart', 'listContinue', 'sep', 'headingNumbers'],
    styles: ['newStyle', 'deleteStyle', 'importStyles'],
    breaks: ['sectionBreakEven', 'sectionBreakOdd'],
    page: ['sectionSettings', 'columnSettings', 'pageBorders', 'pageBackground', 'pagePicture', 'watermarkShape', 'lineNumbering'],
    file: ['printBooklet', 'pagePictures'],
    thisPage: ['hideOnPage', 'newPageNumber', 'headerFromHere'],
    header: ['headerLink', 'headerFirst', 'sep', 'masterAll', 'masterOdd', 'masterEven', 'masterLast'],
  };
  return { commands, menus };
}
