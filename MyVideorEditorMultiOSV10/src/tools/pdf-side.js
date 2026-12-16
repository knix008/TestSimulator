// The right side of the PDF tool: what the chosen thing or the chosen way of working offers, then the
// pages, the marks on every page, how the file is saved and what it can be turned into. `p` is the tool.
import { inkPath } from '../pdf/compose.js';
import { t } from '../i18n.js';
import { btn, e, number, row, section, select, slider, text, toggle } from './kit.js';

export const MODES = [['select', 'pointer'], ['edit', 'edit'], ['text', 'textBox'], ['image', 'pictureAdd'], ['shape', 'shapes'], ['ink', 'pencil'], ['mark', 'highlightText'], ['note', 'note'], ['sign', 'signature'], ['stamp', 'rubberStamp'], ['link', 'hyperlink'], ['redact', 'blackOut'], ['crop', 'cropClip']];
export const STAMPS = [['approved', '#15803d'], ['rejected', '#b91c1c'], ['confidential', '#b91c1c'], ['draft', '#6b7280'], ['final', '#1d4ed8'], ['paid', '#15803d'], ['received', '#7c3aed'], ['copy', '#0f766e']];
export const stampColour = (o) => o.stampColor || STAMPS.find(([id]) => id === o.stamp)?.[1] || '#b91c1c';
const glyphOf = (mode) => MODES.find(([id]) => id === mode)[1];

const colour = (key, value) => `<input type="color" data-opt="${key}" value="${e(value)}" aria-label="${e(t('pdf.colour'))}"/>`;
const fonts = () => [['sans', t('pdf.font.sans')], ['sansBold', t('pdf.font.sansBold')], ['serif', t('pdf.font.serif')]];
const aligns = () => ['left', 'center', 'right'].map((id) => [id, t(`pdf.align.${id}`)]);
const penRows = (prefix, it) => `${row(t('pdf.colour'), colour(`${prefix}color`, it.color))}${row(t('pdf.line'), number(`${prefix}line`, it.line, { min: 0.5, max: 60, step: 0.5 }))}`;

function itemHtml(p, it) {
  const opacity = () => row(t('pdf.opacity'), slider('item.opacity', it.opacity ?? 100, 5, 100, { unit: '%' }));
  const fill = () => row(t('pdf.fill'), `${it.fill ? colour('item.fill', it.fill) : ''}${toggle('item.filled', Boolean(it.fill), t('pdf.fill'))}`);
  const rows = {
    text: () => `${row(t('pdf.font'), select('item.font', fonts(), it.font, { glyph: 'font' }))}${row(t('pdf.size'), number('item.size', it.size, { min: 3, max: 400, step: 0.5 }))}${row(t('pdf.colour'), colour('item.color', it.color))}${row(t('pdf.align'), select('item.align', aligns(), it.align, { glyph: 'textAlignLeft' }))}${row(t('pdf.leading'), number('item.leading', it.leading ?? 1.25, { min: 0.8, max: 3, step: 0.05 }))}${row(t('pdf.back'), `${it.bg ? colour('item.bg', it.bg) : ''}${toggle('item.backed', Boolean(it.bg), t('pdf.back'))}`)}${opacity()}`,
    image: opacity,
    stamp: () => `${row(t('pdf.stampText'), text('item.text', it.text))}${row(t('pdf.colour'), colour('item.color', it.color))}${opacity()}`,
    rect: () => penRows('item.', it) + fill() + opacity(),
    ellipse: () => penRows('item.', it) + fill() + opacity(),
    line: () => penRows('item.', it) + opacity(),
    arrow: () => penRows('item.', it) + opacity(),
    ink: () => penRows('item.', it) + opacity(),
    mark: () => row(t('pdf.colour'), colour('item.color', it.color)),
    note: () => `<p class="tk-note">${e(it.text)}</p>${row(t('pdf.colour'), colour('item.color', it.color))}`,
    link: () => (it.url ? row(t('pdf.linkUrl'), text('item.url', it.url)) : row(t('pdf.linkPage'), number('item.page', it.page, { min: 1, max: p.s.pages.length }))),
    redact: () => `<p class="tk-note">${e(t('pdf.hint.redact'))}</p>`,
  }[it.type]();
  const type = ['rect', 'ellipse', 'line', 'arrow'].includes(it.type) ? 'shape' : it.type;
  return section(t(`pdf.mode.${type}`), glyphOf(type), `${rows}<div class="tk-two">${['text', 'note'].includes(it.type) ? btn('retype', 'edit', t('pdf.retype')) : btn('itemFront', 'bringFront', t('pdf.front'))}${btn('copyItem', 'duplicate', t('pdf.copyItem'))}${btn('everyPage', 'layers', t('pdf.everyPage'))}${btn('deleteItem', 'trash', t('action.delete'))}</div>`, { id: 'item' });
}

function signHtml(p) {
  const { o } = p;
  const drawn = Boolean(p.padStrokes?.length);
  const kept = o.signs.map((s, i) => `<button type="button" class="pdf-sign ${i === p.signAt ? 'active' : ''}" data-act="sign" data-value="${i}" title="${e(t('pdf.signPick', { n: i + 1 }))}" aria-label="${e(t('pdf.signPick', { n: i + 1 }))}">${s.strokes ? `<svg viewBox="0 0 ${s.w} ${s.h}"><path d="${inkPath(s.strokes)}" fill="none" stroke="${e(s.color)}" stroke-width="${Math.max(2, s.w / 90)}" stroke-linecap="round"/></svg>` : `<img src="data:image/png;base64,${s.png}" alt=""/>`}</button>`).join('');
  return `<div class="pdf-pad" role="img" aria-label="${e(t('pdf.pad'))}" title="${e(t('pdf.pad'))}"></div>${row(t('pdf.colour'), colour('inkColor', o.inkColor))}
    <div class="tk-two">${btn('padKeep', 'check', t('pdf.padKeep'), { disabled: !drawn })}${btn('padClear', 'clear', t('pdf.padClear'), { disabled: !drawn })}${btn('signPicture', 'fileImage', t('pdf.signPicture'))}${btn('signDelete', 'trash', t('pdf.signDelete'), { disabled: !o.signs.length })}</div>${kept ? `<div class="pdf-signs">${kept}</div>` : ''}`;
}

function modeHtml(p) {
  const { o, mode } = p;
  const body = {
    edit: () => row(t('pdf.blocks'), toggle('blocks', o.blocks, t('pdf.blocks'))),
    text: () => `${row(t('pdf.font'), select('font', fonts(), o.font, { glyph: 'font' }))}${row(t('pdf.size'), number('size', o.size, { min: 3, max: 400 }))}${row(t('pdf.colour'), colour('color', o.color))}`,
    shape: () => `${row(t('pdf.shape'), select('shape', ['rect', 'ellipse', 'line', 'arrow'].map((id) => [id, t(`pdf.shape.${id}`)]), o.shape, { glyph: 'shapes' }))}${row(t('pdf.colour'), colour('shapeColor', o.shapeColor))}${row(t('pdf.line'), number('line', o.line, { min: 0.5, max: 60, step: 0.5 }))}${row(t('pdf.fill'), `${o.fill ? colour('fillColor', o.fillColor) : ''}${toggle('fill', o.fill, t('pdf.fill'))}`)}`,
    ink: () => `${row(t('pdf.colour'), colour('inkColor', o.inkColor))}${row(t('pdf.line'), number('inkLine', o.inkLine, { min: 0.5, max: 60, step: 0.5 }))}`,
    mark: () => `${row(t('pdf.markStyle'), select('markStyle', ['highlight', 'underline', 'strike'].map((id) => [id, t(`pdf.mark.${id}`)]), o.markStyle, { glyph: 'highlightText' }))}${row(t('pdf.colour'), o.markStyle === 'highlight' ? colour('markColor', o.markColor) : colour('shapeColor', o.shapeColor))}`,
    note: () => row(t('pdf.colour'), colour('noteColor', o.noteColor)),
    stamp: () => `${row(t('pdf.stampWhich'), select('stamp', [...STAMPS.map(([id]) => id), 'date', 'own'].map((id) => [id, t(`pdf.stamp.${id}`)]), o.stamp, { glyph: 'rubberStamp' }))}${o.stamp === 'own' ? row(t('pdf.stampText'), text('stampText', o.stampText)) : ''}${row(t('pdf.colour'), colour('stampColor', stampColour(o)))}`,
    sign: () => signHtml(p),
    crop: () => `<div class="tk-two">${btn('cropAll', 'layers', t('pdf.cropAll'), { disabled: !p.page?.crop })}${btn('cropOff', 'undo', t('pdf.cropOff'), { disabled: !p.page?.crop })}</div>`,
  }[mode]?.() ?? '';
  return section(t(`pdf.mode.${mode}`), glyphOf(mode), `${body}<p class="tk-note">${e(t(`pdf.hint.${mode}`))}</p>`, { id: 'mode' });
}

function pagesHtml(p) {
  const many = p.marked.size;
  const { split } = p;
  return section(many ? t('pdf.pagesMany', { count: many }) : t('pdf.pageOne', { n: p.at + 1 }), 'pdfFile', `
    <div class="tk-two">${btn('turnLeft', 'rotateCcw', t('pdf.turnLeft'))}${btn('turnRight', 'rotateCw', t('pdf.turnRight'))}${btn('movePages', 'arrowUp', t('pdf.moveUp'), { value: -1 })}${btn('movePages', 'arrowDown', t('pdf.moveDown'), { value: 1 })}${btn('copyPages', 'pageDuplicate', t('pdf.copyPages'))}${btn('blank', 'pageBg', t('pdf.blank'))}${btn('deletePages', 'pageDelete', t('pdf.deletePages'))}${btn('extract', 'exportFile', t('pdf.extract'))}</div>
    <div class="tk-one">${btn('selectAll', 'selectAll', t(many === p.s.pages.length ? 'pdf.selectNone' : 'pdf.selectAll'))}</div>
    ${row(t('pdf.split'), select('split.how', ['each', 'every', 'ranges'].map((id) => [id, t(`pdf.split.${id}`)]), split.how, { glyph: 'split' }))}
    ${split.how === 'every' ? row(t('pdf.splitEvery'), number('split.every', split.every, { min: 1, max: 999 })) : split.how === 'ranges' ? row(t('pdf.splitRanges'), text('split.range', split.range, { placeholder: '1-3; 4-8; 9-' })) : ''}
    <div class="tk-one">${btn('split', 'split', t('pdf.splitGo'), { disabled: p.s.pages.length < 2 })}</div>`, { id: 'pages' });
}

function marksHtml(p) {
  const { watermark: wm, lines } = p.s.marks ?? {};
  const slots = (key) => lines[key].map((said, i) => text(`line.${key}${i}`, said, { placeholder: t(`pdf.align.${['left', 'center', 'right'][i]}`) })).join('');
  return section(t('pdf.marks'), 'pageHeader', `
    ${row(t('pdf.watermark'), toggle('wm.on', Boolean(wm), t('pdf.watermark')))}
    ${wm ? `${row(t('pdf.wmText'), text('wm.text', wm.text))}${row(t('pdf.colour'), colour('wm.color', wm.color))}${row(t('pdf.size'), slider('wm.size', wm.size, 10, 100, { unit: '%' }))}${row(t('pdf.opacity'), slider('wm.opacity', wm.opacity, 5, 100, { unit: '%' }))}${row(t('pdf.angle'), slider('wm.angle', wm.angle, -90, 90, { unit: '°' }))}${row(t('pdf.wmTile'), toggle('wm.tile', wm.tile, t('pdf.wmTile')))}` : ''}
    ${row(t('pdf.headFoot'), toggle('line.on', Boolean(lines), t('pdf.headFoot')))}
    ${lines ? `<div class="pdf-slots"><small>${e(t('pdf.head'))}</small>${slots('head')}<small>${e(t('pdf.foot'))}</small>${slots('foot')}</div><p class="tk-note">${e(t('pdf.slotNote'))}</p>${row(t('pdf.size'), number('line.size', lines.size, { min: 5, max: 40 }))}${row(t('pdf.colour'), colour('line.color', lines.color))}${row(t('pdf.numberFrom'), number('line.start', lines.start, { min: 0, max: 99999 }))}${row(t('pdf.skipFirst'), toggle('line.skipFirst', lines.skipFirst, t('pdf.skipFirst')))}` : ''}`, { id: 'marks', open: false });
}

function saveHtml(p) {
  const meta = { ...p.info, ...p.s.meta };
  const { keys, o } = p;
  return section(t('pdf.saveOptions'), 'save', `
    ${row(t('pdf.squeeze'), select('squeeze', ['none', 'low', 'medium', 'high'].map((id) => [id, t(`pdf.squeeze.${id}`)]), o.squeeze, { glyph: 'compress' }))}
    ${p.hasForm ? row(t('pdf.flatten'), toggle('doc.flatten', p.s.flatten, t('pdf.flatten'))) : ''}
    ${row(t('pdf.dropNotes'), toggle('doc.dropNotes', p.s.dropNotes, t('pdf.dropNotes')))}`, { id: 'save', open: false })
  + section(t('pdf.protect'), 'lock', `
    ${row(t('pdf.openPassword'), text('lock.user', keys.user, { type: 'password', placeholder: t('pdf.passwordNone') }))}
    ${row(t('pdf.ownerPassword'), text('lock.owner', keys.owner, { type: 'password', placeholder: t('pdf.passwordNone') }))}
    ${['print', 'copy', 'modify'].map((k) => row(t(`pdf.allow.${k}`), toggle(`lock.${k}`, keys[k], t(`pdf.allow.${k}`)))).join('')}
    <p class="tk-note">${e(t('pdf.protectNote'))}</p>`, { id: 'protect', open: false })
  + section(t('pdf.info'), 'docProps', ['title', 'author', 'subject', 'keywords'].map((k) => row(t(`pdf.info.${k}`), text(`meta.${k}`, meta[k] ?? ''))).join(''), { id: 'info', open: false })
  + section(t('pdf.convert'), 'toolConverter', `
    ${row(t('pdf.imageFormat'), select('imageFormat', [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']], o.imageFormat, { glyph: 'imageFormat' }))}
    ${row(t('pdf.dpi'), select('dpi', [72, 150, 300, 600].map((n) => [n, `${n} dpi`]), o.dpi, { glyph: 'quality' }))}
    <div class="tk-one">${btn('images', 'fileImage', t('pdf.toImages'))}</div><div class="tk-two">${btn('convert', 'reportWord', t('pdf.toWord'), { value: 'docx' })}${btn('convert', 'reportText', t('pdf.toText'), { value: 'txt' })}</div>
    <p class="tk-note">${e(t('pdf.convertNote'))}</p>`, { id: 'convert', open: false });
}

export const sideHtml = (p) => (p.item ? itemHtml(p, p.item) : modeHtml(p)) + pagesHtml(p) + marksHtml(p) + saveHtml(p);
