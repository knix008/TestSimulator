// Start page: shown when the app starts (if enabled) and from the Home button. A moving background
// behind a board of translucent cards that can be moved and resized (the same board as MyUMLMaker):
// what to do (launcher tiles), recent documents, the templates (from the Rust core) and the moving
// background. The program card on top stays put. Choosing anything that opens a document turns the
// window over to the editor (ui/transition.js).
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, speedButtonsHtml } from './transition.js';
import { switchFlag } from '../flags.js';
import { baseName, extOf } from '../platform/native.js';
import { sampleThumb } from '../latex/samples.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** "Every 30 s" / "Every 2 min" / "Off" for the automatic background change. */
export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

/** The icon of a file by its extension. */
export function fileIcon(path) {
  const ext = extOf(path);
  if (ext === 'odocx' || ext === 'mdoc') return 'odocxFile';
  if (['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt', 'ott', 'odm', 'pages'].includes(ext)) return 'wordFile';
  if (['hwp', 'hwpx'].includes(ext)) return 'hwpFile';
  if (['xlsx', 'xlsm', 'xlsb', 'xltx', 'xls', 'ods', 'csv', 'tsv'].includes(ext)) return 'sheetFile';
  if (['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppt', 'pps', 'pot', 'odp', 'otp', 'fodp'].includes(ext)) return 'slideFile';
  if (ext === 'pdf') return 'pdfFile';
  if (['mdg', 'mdgt', 'vsdx', 'vstx'].includes(ext)) return 'diagramFile';
  if (['md', 'markdown', 'mdown'].includes(ext)) return 'mdFile';
  if (['tex', 'ltx', 'sty', 'cls'].includes(ext)) return 'texFile';
  if (['html', 'htm', 'xhtml'].includes(ext)) return 'htmlFile';
  if (ext === 'epub' || ext === 'bib') return 'bookFile';
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'].includes(ext)) return 'picture';
  return 'textFile';
}

/** One card: its handle and title (none on a bare card), its body and its resize corner. */
function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('moveLines')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''}" data-card="${id}" ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? (fixed ? '' : `<span class="card-handle-float">${handle}</span>`) : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '', cls = 'start-tile', extra = '' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : extra || icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(L, tiles = []) {
  const items = [
    ['new', 'fileNew', t('cmd.new'), t('start.tipNew')],
    ['new-sheet', 'sheetFile', t('cmd.newSheet'), t('start.tipNewSheet')],
    ['new-slide', 'slideFile', t('cmd.newSlide'), t('start.tipNewSlide')],
    ['new-pdf', 'pdfFile', t('cmd.newPdf'), t('start.tipNewPdf')],
    ['new-diagram', 'diagramFile', t('cmd.newDiagram'), t('start.tipNewDiagram')],
    ['new-markdown', 'mdFile', t('cmd.newMarkdown'), t('start.tipNewMarkdown')],
    ['new-latex', 'texFile', t('cmd.newLatex'), t('start.tipNewLatex')],
    ['diagram-gallery', 'diaExamples', t('start.diagramExamples'), t('start.tipDiagramExample')],
    ['latex-gallery', 'texExamples', t('start.latexExamples'), t('start.tipLatexExample')],
    ['open', 'folderOpen', t('cmd.open'), t('start.tipOpen')],
    ['paste-new', 'paste', t('cmd.pasteNew'), t('start.tipPasteNew')],
    ['guide', 'userGuide', t('cmd.userGuide'), t('tip.userGuide')],
    ['tutorial', 'tutorial', t('cmd.tutorial'), t('start.tipTutorial')],
    ['shortcuts', 'keyboard', t('cmd.shortcuts'), t('start.tipShortcuts')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['settings', 'gear', t('cmd.settings'), t('start.tipSettings')],
    ['start-settings', 'home', t('start.settings'), t('start.tipStartSettings')],
    ['about', 'info', t('cmd.about'), t('start.tipAbout')],
    ...tiles,
    ['exit', 'exit', t('cmd.exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

function recentBody(app, settings) {
  const recent = app.suite?.start.recentOrder(app.state.recent, settings.startRecentCount) ?? app.state.recent.slice(0, settings.startRecentCount);
  const rows = recent.length ? recent.map((item) => `<div class="start-row" title="${escapeHtml(item.path)}">
      <button class="start-link" data-start="open-recent" data-value="${escapeHtml(item.path)}">${icon(fileIcon(item.path))}<span class="name">${escapeHtml(baseName(item.path).replace(/^web:/, ''))}</span><span class="path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span></button>
      ${app.suite?.start.pinButton(item.path) ?? ''}
      <button class="icon-button" data-start="remove-recent" data-value="${escapeHtml(item.path)}" title="${escapeHtml(t('recent.remove'))}" aria-label="${escapeHtml(t('recent.remove'))}">${icon('close')}</button>
    </div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('recent.empty'))}</span></div>`;
  return `<h3 class="start-sub">${icon('recent')}<span>${escapeHtml(t('start.recent'))}</span><span class="grow"></span>${recent.length ? `<button class="small-button danger" data-start="clear-recent" title="${escapeHtml(t('recent.clear'))}">${icon('clearHistory')}<span>${escapeHtml(t('recent.clear'))}</span></button>` : ''}</h3><div class="start-list">${rows}</div>`;
}

/**
 * A template's picture: its first page as the editor lays it out (public/templates/<language>/<id>.png,
 * made by `cargo xtask thumbs`), so each tile shows what the template holds.
 */
export function templateThumb(info) {
  const language = getLanguage() === 'en' ? 'en' : 'ko';
  const [w, h] = info.landscape ? [124, 88] : [88, 124];
  return `<img class="template-thumb${info.landscape ? ' landscape' : ''}" src="templates/${language}/${encodeURIComponent(info.id)}.png" width="${w}" height="${h}" alt="" loading="lazy" decoding="async" draggable="false" />`;
}

// Twenty different documents on the start page; those much like another are in File › New from template alone.
const ALIKE = new Set(['blank-landscape', 'cover-letter', 'thank-you-letter', 'personal-letter', 'recommendation', 'resignation', 'essay', 'business-plan', 'flyer', 'thank-you-card', 'holiday-card', 'journal']);
export const startTemplates = (list) => list.filter((tpl) => !ALIKE.has(tpl.id));

/** A Markdown or LaTeX document to begin with; among the word documents its tile says which it is (`kind`). */
const kindOf = (x, kind) => (kind ? { ...x, description: `${kind} · ${x.description}` } : x);
const markdownTile = (given, kind = '') => { const x = kindOf(given, kind); return tile('markdown-example', 'mdFile', x.name, x.description, { value: x.id, cls: 'start-tile template-tile markdown-tile', extra: `<i class="md-thumb" data-markdown-thumb="${escapeHtml(x.id)}" aria-hidden="true"></i>` }); };
const latexTile = (given, kind = '') => { const x = kindOf(given, kind); return tile('latex-example', 'texFile', x.name, x.description, { value: x.id, cls: 'start-tile template-tile latex-tile', extra: `<img class="template-thumb latex-thumb${x.landscape ? ' landscape' : ''}" src="${sampleThumb(x.id)}" alt="" loading="lazy" decoding="async" draggable="false" />` }); };

/** Every tile of the New card: the word documents, then two in Markdown and two in LaTeX (24 in all, so the rows are full). */
const newTiles = (app) => [
  ...startTemplates(app.state.templates).map((tpl) => tile('template', 'template', tpl.name, tpl.description, { value: tpl.id, cls: 'start-tile template-tile', extra: templateThumb(tpl) })),
  ...(app.state.markdownTemplates ?? []).map((x) => markdownTile(x, 'Markdown')),
  ...(app.state.latexTemplates ?? []).map((x) => latexTile(x, 'LaTeX')),
];

function templatesBody(app) {
  const list = startTemplates(app.state.templates);
  if (!list.length) return `<div class="start-empty">${icon('hourglass')}<span>${escapeHtml(t('start.loadingTemplates'))}</span></div>`;
  // One list without category headings: the tiles fill every row of the card.
  return `<div class="template-grid template-all new-grid">${newTiles(app).join('')}</div>`;
}

/** The presentation templates: each tile shows the template's first slide (drawn once the page is up). */
function slideTemplatesBody(app) {
  const list = app.state.slideTemplates ?? [];
  if (!list.length) return `<div class="start-empty">${icon('hourglass')}<span>${escapeHtml(t('start.loadingTemplates'))}</span></div>`;
  return `<div class="template-grid template-all slide-template-grid">${list.map((tpl) => tile('slide-template', 'slideFile', tpl.name, tpl.description ?? tpl.categoryName ?? '', { value: tpl.id, cls: 'start-tile template-tile slide-template-tile', extra: `<span class="slide-template-thumb" data-slide-thumb="${escapeHtml(tpl.id)}"></span>` })).join('')}</div>`;
}

/** The spreadsheet templates (a picture of a sheet with the template's colour). */
function sheetTemplatesBody(app) {
  const list = app.state.sheetTemplates ?? [];
  return `<div class="template-grid template-all sheet-template-grid">${list.map((tpl) => tile('sheet-template', 'sheetFile', tpl.name, tpl.description ?? tpl.categoryName ?? '', { value: tpl.id, cls: 'start-tile template-tile sheet-template-tile', extra: `<span class="sheet-template-thumb" data-sheet-thumb="${escapeHtml(tpl.id)}">${icon('sheetFile')}</span>` })).join('')}</div>`;
}

/** The diagram examples: as many as there are workbooks and presentations; the rest are in their window. */
function diagramExamplesBody(app) {
  const list = app.state.diagramExamples ?? [];
  return `<div class="template-grid template-all diagram-example-grid">${list.map((x) => tile('diagram-example', 'diagramFile', x.name, x.description, { value: x.id, cls: 'start-tile template-tile diagram-tile', extra: `<img class="template-thumb diagram-thumb" data-diagram-thumb="${escapeHtml(x.id)}" alt="" width="132" height="74" draggable="false" hidden />` })).join('')}</div>`;
}

/** The Markdown examples: each tile shows the top of its page as it will look. */
function markdownExamplesBody(app) {
  return `<div class="template-grid template-all markdown-example-grid">${app.state.markdownExamples.map((x) => markdownTile(x)).join('')}</div>`;
}

/** The LaTeX examples: each tile shows the first page as it is typeset. */
function latexExamplesBody(app) {
  return `<div class="template-grid template-all latex-example-grid">${app.state.latexExamples.map((x) => latexTile(x)).join('')}</div>`;
}

function backgroundBody(settings) {
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="still" title="${escapeHtml(t('start.stillTip'))}">${icon(settings.backgroundKind === 'animated' ? 'pause' : 'play')}<span>${escapeHtml(t(settings.backgroundKind === 'animated' ? 'start.still' : 'start.move'))}</span></button>
      <label class="start-speed" title="${escapeHtml(t('settings.animationSpeed'))}">${icon('speed')}<span>${escapeHtml(t('settings.animationSpeed'))}</span><input type="range" min="0" max="100" step="10" value="${settings.animationSpeed}" data-start-speed aria-label="${escapeHtml(t('settings.animationSpeed'))}" /><output>${settings.animationSpeed}%</output></label>
      <label class="start-speed" title="${escapeHtml(t('start.cardOpacity'))}">${icon('opacity')}<span>${escapeHtml(t('start.cardOpacity'))}</span><input type="range" min="20" max="100" step="5" value="${settings.startCardOpacity}" data-start-opacity aria-label="${escapeHtml(t('start.cardOpacity'))}" /><output>${settings.startCardOpacity}%</output></label>
      <label class="start-check" title="${escapeHtml(t('start.bgRandomTip'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('start.bgIntervalTip'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-start-interval data-icon="clock" aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

/** The screen change card: every kind as a chip, a preview that plays the choice, its time, ease and depth. */
export function transitionBody(settings) {
  const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${settings.transition === kind ? 'active' : ''}" data-start="transition" data-value="${kind}" role="radio" aria-checked="${settings.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
  const options = (list, prefix, value) => list.map((v) => `<option value="${v}" ${v === value ? 'selected' : ''}>${escapeHtml(t(`${prefix}.${v}`))}</option>`).join('');
  return `<div class="transition-card">
      <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: t('transition.faceEditor') })}
        <button type="button" class="start-btn" data-start="transition-preview" title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div>
      <div class="transition-main"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
        <div class="transition-controls">
          <span class="speed-row" title="${escapeHtml(t('settings.transitionSpeedTip'))}">${icon('speed')}<span>${escapeHtml(t('settings.transitionSpeed'))}</span>${speedButtonsHtml(settings.transitionMs, 'data-start-transition-speed', t, escapeHtml)}</span>
          <label title="${escapeHtml(t('settings.transitionMs'))}">${icon('clock')}<span>${escapeHtml(t('settings.transitionMs'))}</span><input type="range" min="200" max="2000" step="50" value="${settings.transitionMs}" data-start-transition-ms aria-label="${escapeHtml(t('settings.transitionMs'))}" /><output>${settings.transitionMs} ms</output></label>
          <label title="${escapeHtml(t('settings.transitionEaseTip'))}">${icon('routeCurved')}<span>${escapeHtml(t('settings.transitionEase'))}</span><select data-start-ease data-icon="routeCurved" aria-label="${escapeHtml(t('settings.transitionEase'))}">${options(TRANSITION_EASES, 'ease', settings.transitionEase)}</select></label>
          <label title="${escapeHtml(t('settings.transitionDepthTip'))}">${icon('layers')}<span>${escapeHtml(t('settings.transitionDepth'))}</span><select data-start-depth data-icon="layers" aria-label="${escapeHtml(t('settings.transitionDepth'))}">${options(TRANSITION_DEPTHS, 'depth', settings.transitionDepth)}</select></label>
          <label class="start-check" title="${escapeHtml(t('settings.transitionBackTip'))}"><input type="checkbox" data-start-transition-back ${settings.transitionBack ? 'checked' : ''} /><span>${escapeHtml(t('settings.transitionBack'))}</span></label>
        </div></div>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyOmniDocs</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${escapeHtml(t('menu.help'))}">
        <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('tip.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('cmd.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="shortcuts" title="${escapeHtml(t('cmd.shortcuts'))}">${icon('keyboard')}<span>${escapeHtml(t('cmd.shortcuts'))}</span></button>
      </div>
      <button class="button big" data-start="open" title="${escapeHtml(t('start.tipOpen'))}">${icon('folderOpen')}<span>${escapeHtml(t('cmd.open'))}</span></button>
      <button class="button primary big" data-start="new" title="${escapeHtml(t('start.tipNew'))}">${icon('fileNew')}<span>${escapeHtml(t('cmd.new'))}</span></button>
    </div>`;
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(L, app.suite?.startTiles())),
    settings.startShowRecent === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    // Folders at hand and the user's own templates (suite/start.js).
    ...(app.suite?.start.cards(card) ?? []),
    card('templates', 'template', t('start.new'), templatesBody(app), { extra: `<span class="start-card-note">${newTiles(app).length}</span>` }),
    (app.state.sheetTemplates ?? []).length ? card('sheetTemplates', 'sheetFile', t('start.sheetTemplates'), sheetTemplatesBody(app), { extra: `<span class="start-card-note">${app.state.sheetTemplates.length}</span>` }) : '',
    card('slideTemplates', 'slideFile', t('start.slideTemplates'), slideTemplatesBody(app), { extra: `<span class="start-card-note">${(app.state.slideTemplates ?? []).length}</span>` }),
    (app.state.diagramExamples ?? []).length ? card('diagramExamples', 'diagramFile', t('start.diagramExamples'), diagramExamplesBody(app), { extra: `<span class="start-card-note">${app.state.diagramExamples.length}</span><button class="small-button" data-start="diagram-gallery" title="${escapeHtml(t('start.moreExamples'))}">${icon('diaGallery')}<span>${escapeHtml(t('start.moreExamples'))}</span></button>` }) : '',
    (app.state.markdownExamples ?? []).length ? card('markdownExamples', 'mdFile', t('start.markdownExamples'), markdownExamplesBody(app), { extra: `<span class="start-card-note">${app.state.markdownExamples.length}</span>` }) : '',
    (app.state.latexExamples ?? []).length ? card('latexExamples', 'texFile', t('start.latexExamples'), latexExamplesBody(app), { extra: `<span class="start-card-note">${app.state.latexExamples.length}</span><button class="small-button" data-start="latex-gallery" title="${escapeHtml(t('start.moreExamples'))}">${icon('texExamples')}<span>${escapeHtml(t('start.moreExamples'))}</span></button>` }) : '',
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
    settings.startShowTransition === false ? '' : card('transition', 'layers', t('start.transitionCard'), transitionBody(settings)),
    // Cloud drives (extras/cloud.js): the drives and the files opened from them lately.
    ...(app.extraStartCards?.(card) ?? []),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
        <div class="start-tools">
          ${app.suite?.start.searchHtml() ?? ''}
          <label class="start-btn start-startup check-row" title="${escapeHtml(t('settings.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${escapeHtml(t('settings.showStartPage'))}</span></label>
          <button class="start-btn" data-start="start-settings" title="${escapeHtml(t('start.tipStartSettings'))}">${icon('gear')}<span>${escapeHtml(t('start.settings'))}</span></button>
          <button class="start-btn" data-start="arrange" title="${escapeHtml(t('start.arrangeTip'))}">${icon('autoArrange')}<span>${escapeHtml(t('start.arrange'))}</span></button>
        </div>
        ${app.state.docs.length ? `<div class="start-banner">${icon('fileNew')}<span>${escapeHtml(t('start.openDocs', { n: app.state.docs.length }))}</span><button class="small-button" data-start="back" title="${escapeHtml(t('start.backTip'))}">${icon('edit')}<span>${escapeHtml(t('start.back'))}</span></button></div>` : ''}
        ${app.suite?.start.bannerHtml() ?? ''}
        <div class="start-hero-fixed">${card('hero', '', '', hero, { bare: true, fixed: true, classes: 'start-hero' })}</div>
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyOmniDocs v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON (knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
