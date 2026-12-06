// The start page, laid out like MyUMLMaker's: a moving 3D background behind a board of
// translucent cards that can be moved (the ✥ handle) and resized (the corner). Above the board
// the program card stays fixed; the cards are: quick actions, recent files, what MyCAD can do
// (each task with its tutorial lesson and a sample), every sample with a thumbnail, and the
// background scene. view/startboard.js places the cards; the arrangement is settings.startLayout.
import { START_SCENE_ICONS, START_SCENES } from '../domain/settings.js';
import { icon } from '../icons.js';
import { stepperHtml } from '../stepper.js';

/** Tasks on the start page: icon, tutorial lesson (1-based) and a sample. */
export const START_TASKS = [
  { id: 'draw', icon: 'line', lesson: 2, sample: '04-bracket.mcad' },
  { id: 'precise', icon: 'coordinate', lesson: 3, sample: '16-imperial-plate.mcad' },
  { id: 'modify', icon: 'move', lesson: 4, sample: '06-cover-plate.mcad' },
  { id: 'annotate', icon: 'dimension', lesson: 5, sample: '15-annotations.mcad' },
  { id: 'parts', icon: 'part', lesson: 7, sample: '08-parts-catalog.mcad' },
  { id: 'solids', icon: 'solidBox', lesson: 8, sample: '09-solids-showcase.mcad' },
  { id: 'features', icon: 'solidExtrude', lesson: 9, sample: '11-springs-pipes.mcad' },
  { id: 'booleans', icon: 'solidCut', lesson: 10, sample: '10-mounting-block.mcad' },
  { id: 'views', icon: 'solidProject', lesson: 11, sample: '13-drawing-views.mcad' },
  { id: 'files', icon: 'import', lesson: 13, sample: 'drawings/freecad-plate.igs' },
  { id: 'print', icon: 'print', lesson: 14, sample: '02-flange.mcad' },
  { id: 'arch', icon: 'home', lesson: 6, sample: '17-house-plan.mcad' },
];

/** Quick actions: the command and the line under its name. */
export const START_ACTIONS = [
  ['new', 'newDrawing', 'action.new', 'start.newText'],
  ['open', 'open', 'action.open', 'start.openText'],
  ['importDxf', 'import', 'start.import2d', 'start.import2dText'],
  ['import3d', 'solidImport', 'start.import3d', 'start.import3dText'],
  ['tutorial', 'tutorial', 'action.tutorial', 'start.tutorialText'],
  ['tutorialDoc', 'book', 'action.tutorialDoc', 'start.docText'],
  ['shortcuts', 'keyboard', 'action.shortcuts', 'start.shortcutsText'],
  ['settings', 'gear', 'action.settings', 'start.settingsText'],
  ['language', 'globe', 'action.language', 'start.languageText'],
  ['about', 'info', 'action.about', 'start.aboutText'],
  ['exit', 'exit', 'action.exit', 'start.exitText'],
];

export const TIP_COUNT = 10;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** One card: its ✥ handle and title, its body and its resize corner. A fixed card has neither. */
function card(t, id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = fixed ? '' : `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${classes} ${bare ? 'bare' : ''} ${fixed ? 'fixed-card' : ''}" ${fixed ? `data-fixed-card="${id}"` : `data-card="${id}"`} ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? '' : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

/** Scene buttons and the transparency / speed / card controls. */
function backgroundBody(ctx) {
  const { t } = ctx;
  const settings = ctx.settings ?? {};
  const current = settings.startScene ?? 'gears';
  const scenes = START_SCENES.map((id) => {
    const label = t(`settings.scene.${id}`);
    const on = current === id;
    return `<button type="button" class="start-scene bg-tile ${on ? 'active on' : ''}" role="radio" aria-checked="${on}" data-start-scene="${id}" title="${escapeHtml(label)}">${icon(START_SCENE_ICONS[id])}<span>${escapeHtml(label)}</span></button>`;
  }).join('');
  const field = (key, value, min, max, step, label) => `<label class="start-bg-row" title="${escapeHtml(label)}"><span>${escapeHtml(label)}</span>${stepperHtml({ key, value: value ?? 0, min, max, step, unit: '%', label })}</label>`;
  return `<div class="start-scene-grid bg-grid" role="radiogroup" aria-label="${escapeHtml(t('settings.startScene'))}">${scenes}</div>
    <div class="start-controls">
      ${field('startTransparency', settings.startTransparency, 0, 100, 5, t('settings.startTransparency'))}
      ${field('startMotion', settings.startMotion, 0, 100, 5, t('settings.startMotion'))}
      ${field('startCamera', settings.startCamera, 0, 300, 10, t('settings.startCamera'))}
      ${field('startObjects', settings.startObjects, 0, 300, 10, t('settings.startObjects'))}
      ${field('startCardOpacity', settings.startCardOpacity, 20, 100, 5, t('start.cardOpacity'))}
      <button type="button" class="start-btn small start-bg-reset" data-start-motion-reset title="${escapeHtml(t('settings.startReset'))}">${icon('refresh')}<span>${escapeHtml(t('settings.startReset'))}</span></button>
    </div>`;
}

/**
 * HTML of the start page. ctx: { t, language, appIcon, version, recent: [{ path, title, at }], samples: [index entries] | null, error, settings }
 */
export function startPageHtml(ctx) {
  const { t } = ctx;
  const ko = ctx.language === 'ko';
  const settings = ctx.settings ?? {};
  const tile = (command, glyph, title, text, extra = '') => `<button type="button" class="start-tile action-card" data-command="${command}" ${extra} title="${escapeHtml(`${title} — ${text}`)}">${icon(glyph)}<b>${escapeHtml(title)}</b><small>${escapeHtml(text)}</small></button>`;
  const actions = `<div class="start-actions">${START_ACTIONS.map(([command, glyph, title, text]) => tile(command, glyph, t(command === 'language' ? (ko ? 'start.toEnglish' : 'start.toKorean') : title), t(text, { version: ctx.version ?? '' }))).join('')}</div>`;
  const recentRows = ctx.recent.slice(0, 8).map((item) => {
    const name = String(item.path).split(/[\\/]/).pop();
    const date = item.at ? new Date(item.at).toLocaleDateString() : '';
    return `<li class="recent-item start-row" data-recent-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">
      ${icon('drawing')}<span class="recent-name">${escapeHtml(item.title || name)}<small>${escapeHtml(item.path)}</small></span><small class="recent-date">${escapeHtml(date)}</small>
      <button type="button" class="icon-button recent-remove" data-recent-remove="${escapeHtml(item.path)}" title="${escapeHtml(t('start.removeRecent'))}" aria-label="${escapeHtml(t('start.removeRecent'))}">${icon('close')}</button></li>`;
  }).join('');
  const recent = recentRows ? `<ul class="recent-list">${recentRows}</ul>` : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('start.noRecent'))}</span></div>`;
  const tip = Math.floor(Date.now() / 86400000) % TIP_COUNT;
  const sampleTitle = (s) => (ko ? s.titleKo || s.title : s.title || s.titleKo);
  const sampleOf = (file) => ctx.samples?.find((s) => s.file === file);
  const tasks = `<div class="task-grid">${START_TASKS.map((task) => {
    const sample = sampleOf(task.sample);
    return `<article class="task-card" data-task="${task.id}">
      <header>${icon(task.icon)}<b>${escapeHtml(t(`start.task.${task.id}`))}</b></header>
      <p>${escapeHtml(t(`start.task.${task.id}.text`))}</p>
      <footer>
        <button type="button" class="start-btn small" data-start-lesson="${task.lesson - 1}" title="${escapeHtml(t('start.lessonTip', { n: task.lesson }))}">${icon('tutorial')}<span>${escapeHtml(t('start.lesson', { n: task.lesson }))}</span></button>
        ${sample ? `<button type="button" class="start-btn small" data-sample-open="${escapeHtml(sample.file)}" title="${escapeHtml(sampleTitle(sample))}">${icon('open')}<span>${escapeHtml(t('start.openSample'))}</span></button>` : ''}
      </footer></article>`;
  }).join('')}</div>`;
  const samples = ctx.samples
    ? `<div class="sample-grid">${ctx.samples.map((s) => `<button type="button" class="sample-card" data-sample="${escapeHtml(s.file)}" title="${escapeHtml(`${sampleTitle(s)} — ${s.file}`)}">
        <canvas class="sample-thumb" width="320" height="200" data-thumb="${escapeHtml(s.file)}" aria-hidden="true"></canvas>
        <span class="sample-body"><b>${escapeHtml(sampleTitle(s))}</b><small>${escapeHtml(ko ? s.descriptionKo || s.description : s.description || s.descriptionKo)}</small>
        <span class="sample-tags">${(s.tags ?? []).slice(0, 4).map((tag) => `<i>${escapeHtml(tag)}</i>`).join('')}<i class="sample-ext">${escapeHtml(s.file.split('.').pop().toUpperCase())}</i></span></span></button>`).join('')}</div>`
    : `<div class="start-empty">${icon('info')}<span>${escapeHtml(ctx.error ? t('start.samplesError', { error: ctx.error }) : t('start.samplesLoading'))}</span></div>`;
  const hero = `
    <img class="start-logo start-icon" src="${ctx.appIcon}" alt="" />
    <div class="start-hero-text">
      <h1><span>MyCAD</span> <small>${escapeHtml(ctx.version ?? '')}</small></h1>
      <p>${escapeHtml(t('start.lead'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${escapeHtml(t('menu.help'))}">
        <button type="button" class="button big doc-button" data-command="usersGuide" title="${escapeHtml(t('std.usersGuide'))}">${icon('book')}<span>${escapeHtml(t('std.usersGuide'))}</span></button>
        <button type="button" class="button big doc-button" data-command="tutorialDoc" title="${escapeHtml(t('start.docText'))}">${icon('list')}<span>${escapeHtml(t('action.tutorialDoc'))}</span></button>
      </div>
      <button type="button" class="button primary big" data-command="tutorial" title="${escapeHtml(t('start.tutorialText'))}">${icon('tutorial')}<span>${escapeHtml(t('action.tutorial'))}</span></button>
    </div>`;
  const cards = [
    card(t, 'actions', 'launcher', t('start.begin'), actions),
    card(t, 'recent', 'recent', t('start.recent'), recent, { extra: ctx.recent.length ? `<button type="button" class="start-btn small" data-recent-clear title="${escapeHtml(t('start.clearRecent'))}">${icon('trash')}<span>${escapeHtml(t('start.clearRecent'))}</span></button>` : '' }),
    card(t, 'tasks', 'checklist', t('start.tasks'), tasks, { extra: `<span class="start-card-note">${START_TASKS.length}</span>` }),
    card(t, 'samples', 'drawing', t('start.samples'), samples, { extra: ctx.samples ? `<span class="start-card-note">${escapeHtml(t('start.sampleCount', { count: ctx.samples.length }))}</span>` : '' }),
    card(t, 'background', 'cube', t('settings.startScene'), backgroundBody(ctx)),
  ];
  return `<div class="start start-inner" style="--start-card-alpha:${Number(settings.startCardOpacity ?? 80)}%">
    <div class="start-tools">
      <label class="start-btn start-startup" title="${escapeHtml(t('settings.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage !== false ? 'checked' : ''} /><span>${escapeHtml(t('settings.showStartPage'))}</span></label>
      <button type="button" class="start-btn" data-start-settings title="${escapeHtml(t('start.settingsTip'))}">${icon('gear')}<span>${escapeHtml(t('start.settings'))}</span></button>
      <button type="button" class="start-btn" data-start-arrange title="${escapeHtml(t('start.arrangeTip'))}">${icon('launcher')}<span>${escapeHtml(t('start.arrange'))}</span></button>
    </div>
    ${card(t, 'hero', '', '', hero, { bare: true, classes: 'start-hero start-head', fixed: true })}
    <div class="start-board">${cards.join('')}</div>
    <footer class="start-foot">${icon('bulb')}<span class="grow start-tip"><b>${escapeHtml(t('start.tip'))}</b> ${escapeHtml(t(`start.tip.${tip}`))}</span><span class="muted">MyCAD ${escapeHtml(ctx.version ?? '')} · © SHKWON</span></footer>
  </div>`;
}
