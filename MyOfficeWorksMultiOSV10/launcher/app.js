// MyOfficeWorks start screen — laid out as MyUMLMaker V20's start page: a moving background behind
// a board of translucent cards (the program card fixed on top; programs, quick actions, recent files,
// the examples (samples/, 20 per program) and the moving background on the board, moved and resized by their handles), a footer and a status
// bar. Choosing a program opens its editor with a new file in this window's place.
// The colour theme and the language are shared with every program (shared/suite.js).
import { THEMES, LIGHT_THEMES, DARK_THEMES, SYSTEM, resolveTheme, themeName, applyTheme } from './themes.js';
import { flagOf, switchFlag } from './flags.js';
import { applyFrame, ready, inSuite, suiteInfo, takeAction, suiteTransitionRunning, welcomeOn, saveWelcome, programGlyph, leaveTo, savePrefs, showAbout as suiteAbout, suiteTransition, saveTransition, previewTransition, TRANSITION_KINDS, TRANSITION_EASES, TRANSITION_DEPTHS } from './suite.js';
import { translate } from './i18n.js';
import { icon, animationIcon, transitionIcon } from './start/icons.js';
import { AnimatedBackground, ANIMATION_KINDS } from './start/background.js';
import { startBoard } from './start/startboard.js';

const tauri = () => globalThis.__TAURI_INTERNALS__;
const invoke = (command, args) => (tauri() ? tauri().invoke(command, args) : Promise.reject(new Error('not in the program')));

const PROGRAMS = ['docs', 'speech', 'chart', 'diagram'];
const NAMES = { docs: 'Documents', speech: 'Presentations', chart: 'Charts', diagram: 'Diagrams' };
const EXTENSION = { docs: 'mdoc', speech: 'spch', chart: 'mychart', diagram: 'mdg' };
const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
const MOTION = { min: 0, max: 100, def: 33, full: 3 };
const CARD_OPACITY_DEFAULT = 80;
const motionFactor = (percent) => (Math.min(MOTION.max, Math.max(MOTION.min, Number(percent) || 0)) / 100) * MOTION.full;
const STORE_KEY = 'myofficeworks.start';
const start = globalThis.__OFFICEWORKS_START__ ?? {};
const darkQuery = globalThis.matchMedia?.('(prefers-color-scheme: dark)');

// ───────────────────────── state

/** The start screen's own choices (the board, the moving background), kept in this page's storage. */
function loadLook() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') ?? {}; } catch { raw = {}; }
  const animation = ANIMATION_KINDS.includes(raw.animation) ? raw.animation : 'flowchart';
  return {
    layout: raw.layout ?? null,
    animation: raw.animationRandom ? ANIMATION_KINDS[Math.floor(Math.random() * ANIMATION_KINDS.length)] : animation,
    motionSpeed: Number.isFinite(raw.motionSpeed) ? Math.min(MOTION.max, Math.max(MOTION.min, raw.motionSpeed)) : MOTION.def,
    cardOpacity: Number.isFinite(raw.cardOpacity) ? Math.min(100, Math.max(20, raw.cardOpacity)) : CARD_OPACITY_DEFAULT,
    animationRandom: Boolean(raw.animationRandom),
    animationInterval: ANIMATION_INTERVALS.includes(raw.animationInterval) ? raw.animationInterval : 0,
  };
}

const state = {
  language: start.language === 'en' || start.language === 'ko' ? start.language : (navigator.language?.startsWith('ko') ? 'ko' : 'en'),
  theme: THEMES.some((theme) => theme.id === start.theme) || start.theme === SYSTEM ? start.theme : SYSTEM,
  look: loadLook(),
  recent: [],
  examples: null,
  busy: null,
  maximized: false,
  notice: '',
};
const saveLook = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(state.look)); } catch { /* full or blocked */ } };

const $ = (selector, root = document) => root.querySelector(selector);
const t = (key, values) => translate(state.language, key, values);
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const modules = () => suiteInfo()?.modules ?? PROGRAMS.map((id) => ({ id, name: NAMES[id], extension: EXTENSION[id], extensions: [EXTENSION[id]] }));
const moduleOf = (id) => modules().find((m) => m.id === id);
const nameOf = (id) => t(`program.${id}.name`);
const glyph = (id, size) => programGlyph(id).replace('width="22" height="22"', `width="${size}" height="${size}" class="program-glyph"`);
const version = () => suiteInfo()?.version ?? '';

// ───────────────────────── theme and language

const currentTheme = () => resolveTheme(state.theme, darkQuery?.matches ?? false);
function applyLook() {
  const theme = currentTheme();
  applyTheme(theme);
  document.documentElement.lang = state.language;
  invoke('plugin:window|set_theme', { label: 'main', value: theme.dark ? 'dark' : 'light' }).catch(() => {});
}
darkQuery?.addEventListener?.('change', () => { if (state.theme === SYSTEM) { applyLook(); background?.draw(); } });

function setTheme(id) {
  state.theme = id;
  applyLook();
  savePrefs({ theme: id });
  render();
}

function setLanguage(language) {
  state.language = language;
  savePrefs({ language });
  applyLook();
  render();
}

// ───────────────────────── moving background

let background = null;
let backgroundChangedAt = Date.now();
const backgroundColors = () => {
  const theme = currentTheme();
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
};
function startBackground() {
  background?.destroy?.();
  const canvas = $('.start-bg');
  background = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.look.motionSpeed), kind: state.look.animation, vivid: true });
  background.start();
}
function setAnimation(kind) {
  state.look.animation = kind;
  backgroundChangedAt = Date.now();
  saveLook();
  background?.setKind(kind);
  for (const chip of document.querySelectorAll('[data-start="animation"]')) {
    const on = chip.dataset.value === kind;
    chip.classList.toggle('active', on);
    chip.classList.toggle('on', on);
    chip.setAttribute('aria-checked', String(on));
  }
}
setInterval(() => {
  const seconds = state.look.animationInterval;
  if (!seconds || document.hidden || !background) return;
  if (Date.now() - backgroundChangedAt >= seconds * 1000) setAnimation(background.shuffle());
}, 1000);

// ───────────────────────── recent files

async function loadRecent() {
  state.recent = inSuite() ? ((await invoke('plugin:officeworks|recent_list').catch(() => [])) ?? []) : [];
  const body = $('.start-card-recent .card-body');
  if (body) body.innerHTML = recentBody();
}

function recentBody() {
  const rows = state.recent.length ? state.recent.map((entry) => `<div class="start-row${entry.exists ? '' : ' missing'}" title="${esc(entry.exists ? `${entry.path}\n${t('recent.openTip', { program: nameOf(entry.module) })}` : `${entry.path}\n${t('recent.missing')}`)}">
      <button class="start-link" data-start="open-recent" data-value="${esc(entry.path)}" ${entry.exists ? '' : 'aria-disabled="true"'}>${glyph(entry.module, 18)}<span class="name">${esc(entry.name)}</span><span class="path">${esc(entry.folder)}</span></button>
      <button class="icon-button" data-start="remove-recent" data-value="${esc(entry.path)}" title="${esc(t('recent.remove'))}" aria-label="${esc(t('recent.remove'))}">${icon('close')}</button>
    </div>`).join('') : `<div class="start-empty">${icon('info')}<span>${esc(t('recent.empty'))}</span></div>`;
  return `<h3 class="start-sub">${icon('recent')}<span>${esc(t('start.recent'))}</span><span class="grow"></span>${state.recent.length ? `<button class="small-button danger" data-start="clear-recent" title="${esc(t('recent.clear'))}">${icon('clearHistory')}<span>${esc(t('recent.clear'))}</span></button>` : ''}</h3><div class="start-list">${rows}</div>`;
}

async function removeRecent(path) {
  await invoke('plugin:officeworks|recent_remove', { path }).catch(() => {});
  await loadRecent();
}

async function clearRecent() {
  if (!(await ask(t('recent.clearAsk'), t('button.clear')))) return;
  await invoke('plugin:officeworks|recent_clear').catch(() => {});
  await loadRecent();
}

// ───────────────────────── examples (samples/)

async function loadExamples() {
  if (!inSuite()) return;
  state.examples = await invoke('examples').catch((error) => ({ error: String(error) }));
  const card = $('.start-card-examples');
  if (card) {
    $('.card-body', card).innerHTML = examplesBody();
    const note = $('.start-card-note', card);
    if (note) note.textContent = String(exampleCount());
  }
}

const exampleCount = () => Object.values(state.examples?.index?.programs ?? {}).reduce((sum, list) => sum + (list.items?.length ?? 0), 0);

/** The file of an example in the screen's language (the catalogue's names use /). */
function exampleFile(entry) {
  const dir = state.examples.dir;
  const relative = entry.files[state.language] ?? entry.files.ko ?? Object.values(entry.files)[0];
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir}${sep}${relative.split('/').join(sep)}`;
}

function examplesBody() {
  const L = state.language;
  if (!state.examples) return `<div class="start-empty">${icon('info')}<span>…</span></div>`;
  if (state.examples.error) return `<div class="start-empty">${icon('info')}<span>${esc(state.examples.error)}</span></div>`;
  const programs = state.examples.index.programs ?? {};
  return `<div class="sample-groups">${PROGRAMS.filter((id) => programs[id]).map((id) => {
    const list = programs[id];
    const category = (cid) => list.categories.find((c) => c.id === cid)?.[L] ?? cid;
    return `<section class="sample-group" data-sample-group="${id}">
      <h3>${glyph(id, 16)}<span>${esc(nameOf(id))} · ${esc(t(`program.${id}.kind`))}</span><span class="sample-count">${list.items.length}</span></h3>
      <div class="sample-tiles">${list.items.map((entry) => `<button type="button" class="start-tile sample-tile" data-start="example" data-program-id="${id}" data-value="${esc(entry.id)}" data-category="${esc(entry.category)}" title="${esc(`${entry[L]?.name ?? entry.id} — ${entry[L]?.desc ?? ''}\n${category(entry.category)} · ${t('start.exampleTip', { name: nameOf(id) })}`)}">${glyph(id, 22)}<b>${esc(entry[L]?.name ?? entry.id)}</b><small>${esc(category(entry.category))} · ${esc(entry[L]?.desc ?? '')}</small></button>`).join('')}</div>
    </section>`;
  }).join('')}</div>`;
}

function openExample(program, id) {
  const entry = state.examples?.index?.programs?.[program]?.items.find((item) => item.id === id);
  if (!entry) return;
  startProgram(program, { action: `sample:${exampleFile(entry)}` });
}

// ───────────────────────── starting programs and opening files

function setBusy(id) {
  state.busy = id;
  document.body.classList.toggle('busy', Boolean(id));
  if (!id) setNotice('');   // nothing written while starting: the screen stays as it is until the change
}

/** Opens `id`'s editor (action "new") in this window's place, or (newWindow) beside this screen. */
async function startProgram(id, { action = 'new', files = [], newWindow = false } = {}) {
  if (state.busy) return false;
  if (!newWindow) setBusy(id);
  const ok = await leaveTo(id, { action, files, newWindow });
  if (!ok) {
    setBusy(null);
    if (inSuite()) message(t('open.failed', { error: nameOf(id) }));
  }
  return ok;
}

function fileModule(path) {
  const extension = /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase();
  return extension ? modules().find((m) => m.extensions.includes(extension))?.id ?? null : null;
}

async function openPaths(paths) {
  if (!paths?.length || state.busy) return;
  const known = paths.filter((path) => fileModule(path));
  const unknown = paths.filter((path) => !fileModule(path));
  if (unknown.length) message(t('open.unknown', { files: unknown.join('\n') }));
  if (!known.length) return;
  setBusy(fileModule(known[0]));
  try {
    await invoke('plugin:officeworks|open_files', { paths: known });
  } catch (error) {
    setBusy(null);
    message(t('open.failed', { error: String(error) }));
  }
}

/** The open dialog: every supported file, or (program) one program's files. */
async function openDialog(program = null) {
  if (!inSuite() || state.busy) return;
  const list = program ? [moduleOf(program)] : modules();
  const filters = program
    ? [{ name: `${nameOf(program)} (${t(`program.${program}.kind`)})`, extensions: moduleOf(program).extensions }]
    : [{ name: t('open.all'), extensions: list.flatMap((m) => m.extensions) }, ...list.map((m) => ({ name: `${m.name} (${t(`program.${m.id}.kind`)})`, extensions: m.extensions }))];
  const picked = await invoke('plugin:dialog|open', { options: { multiple: true, directory: false, filters } }).catch(() => null);
  const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []).map((p) => (typeof p === 'string' ? p : p?.path)).filter(Boolean);
  await openPaths(paths);
}

async function openGuide(kind) {
  try { await invoke('open_guide', { kind, language: state.language }); } catch (error) { message(t('open.noGuide', { error: String(error) })); }
}

// ───────────────────────── popups (in the page)

function modal(html, { onCancel, wide = false } = {}) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.append(back);
  const keys = (event) => { if (event.key === 'Escape') { event.preventDefault(); closeModal(); onCancel?.(); } };
  document.addEventListener('keydown', keys, true);
  back.cleanup = () => document.removeEventListener('keydown', keys, true);
  back.addEventListener('mousedown', (event) => { if (event.target === back) { closeModal(); onCancel?.(); } });
  $('button.primary', back)?.focus();
  return back;
}
function closeModal() {
  const back = $('.modal-back');
  back?.cleanup?.();
  back?.remove();
}
const popupHead = (glyphName, title) => `<div class="popup-head"><h2>${icon(glyphName)}<span>${esc(title)}</span></h2><button class="icon-button" data-action="close" data-modal-close title="${esc(t('button.close'))}" aria-label="${esc(t('button.close'))}">${icon('close')}</button></div>`;

function message(text) {
  const back = modal(`${popupHead('info', 'MyOfficeWorks')}<p class="modal-text">${esc(text).replace(/\n/g, '<br>')}</p><div class="popup-foot"><button type="button" class="button primary">${esc(t('button.close'))}</button></div>`);
  $('button.primary', back).onclick = closeModal;
}

function ask(text, yes) {
  return new Promise((resolve) => {
    const back = modal(`${popupHead('question', 'MyOfficeWorks')}<p class="modal-text">${esc(text)}</p><div class="popup-foot"><button type="button" class="button" data-no>${esc(t('button.cancel'))}</button><button type="button" class="button primary danger" data-yes>${esc(yes)}</button></div>`, { onCancel: () => resolve(false) });
    $('[data-yes]', back).onclick = () => { closeModal(); resolve(true); };
    $('[data-no]', back).onclick = () => { closeModal(); resolve(false); };
    $('[data-modal-close]', back).onclick = () => { closeModal(); resolve(false); };
  });
}

// ───────────────────────── theme menu (as MyUMLMaker's: system, dark and light in two columns, random)

function themeMenu(anchor) {
  if ($('.theme-menu')) { closeThemeMenu(); return; }
  const item = (theme) => `<button type="button" class="dd-item${theme.id === state.theme ? ' chosen' : ''}" data-theme-id="${theme.id}" role="menuitemradio" aria-checked="${theme.id === state.theme}">
    <span class="swatch" style="background:${theme.colors.bg};border-color:${theme.colors.border}"><i style="background:${theme.colors.accent}"></i><i style="background:${theme.colors.surface}"></i></span>
    <span>${esc(themeName(theme.id, state.language))}</span>${theme.id === state.theme ? icon('check', 'icon dd-check') : ''}</button>`;
  const menu = document.createElement('div');
  menu.className = 'theme-menu dd-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <button type="button" class="dd-item${state.theme === SYSTEM ? ' chosen' : ''}" data-theme-id="${SYSTEM}" role="menuitemradio" aria-checked="${state.theme === SYSTEM}">${icon('monitor')}<span>${esc(t('theme.system'))}</span>${state.theme === SYSTEM ? icon('check', 'icon dd-check') : ''}</button>
    <div class="dd-group">${esc(t('theme.dark'))}</div><div class="dd-grid">${DARK_THEMES.map(item).join('')}</div>
    <div class="dd-group">${esc(t('theme.light'))}</div><div class="dd-grid">${LIGHT_THEMES.map(item).join('')}</div>
    <div class="dd-sep"></div>
    <button type="button" class="dd-item" data-theme-random role="menuitem">${icon('dice')}<span>${esc(t('theme.random'))}</span></button>`;
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  const top = Math.min(box.bottom + 4, Math.max(4, innerHeight - menu.offsetHeight - 4));
  menu.style.top = `${top}px`;
  menu.style.maxHeight = `${innerHeight - top - 4}px`;
  menu.style.left = `${Math.max(4, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 4))}px`;
  menu.addEventListener('click', (event) => {
    const random = event.target.closest('[data-theme-random]');
    if (random) {
      const others = THEMES.filter((theme) => theme.id !== state.theme);
      closeThemeMenu();
      setTheme(others[Math.floor(Math.random() * others.length)].id);
      return;
    }
    const button = event.target.closest('[data-theme-id]');
    if (button) { closeThemeMenu(); setTheme(button.dataset.themeId); }
  });
  setTimeout(() => document.addEventListener('mousedown', outsideTheme, true));
}
function outsideTheme(event) {
  if (!event.target.closest('.theme-menu') && !event.target.closest('[data-theme-button]')) closeThemeMenu();
}
function closeThemeMenu() {
  $('.theme-menu')?.remove();
  document.removeEventListener('mousedown', outsideTheme, true);
}

// ───────────────────────── page

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** One card (MyUMLMaker's): its handle and title, its body and its resize corner; a fixed card has neither. */
function card(id, glyphName, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = fixed ? '' : `<button type="button" class="card-handle" data-card-handle="${id}" title="${esc(t('start.moveCard'))}" aria-label="${esc(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${classes} ${bare ? 'bare' : ''} ${fixed ? 'fixed-card' : ''}" ${fixed ? `data-fixed-card="${id}"` : `data-card="${id}"`} ${title ? `aria-label="${esc(title)}"` : ''}>
    ${bare ? '' : `<h2>${handle}${icon(glyphName)}<span class="start-card-title">${esc(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${esc(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (action, glyphHtml, label, tip, { value = '', cls = 'start-tile' } = {}) => `<button type="button" class="${cls}" data-start="${action}" ${value ? `data-value="${esc(value)}"` : ''} title="${esc(tip)}">${glyphHtml}<b>${esc(label)}</b><small>${esc(tip)}</small></button>`;

function programsBody() {
  return `<div class="program-grid">${PROGRAMS.map((id, index) => `<div class="program-slot">
      ${tile('program', glyph(id, 40), nameOf(id), t(`program.${id}.text`), { value: id, cls: 'start-tile program-tile' }).replace('<small>', `<span class="program-kind">${esc(t(`program.${id}.kind`))} · .${esc(moduleOf(id)?.extension ?? EXTENSION[id])}</span><small>`).replace(`title="${esc(t(`program.${id}.text`))}"`, `title="${esc(t('program.tip', { name: nameOf(id), kind: t(`program.${id}.kind`), n: index + 1 }))}"`)}
      <button type="button" class="icon-button program-window" data-start="program-window" data-value="${id}" title="${esc(t('program.newWindow'))}" aria-label="${esc(t('program.newWindow'))}">${icon('newWindow')}</button>
    </div>`).join('')}</div>`;
}

function actionsBody() {
  const L = state.language;
  const items = [
    tile('open', icon('folderOpen'), t('action.open'), t('start.tipOpen')),
    ...PROGRAMS.map((id) => tile('open-in', `<span class="flag-slot">${glyph(id, 22)}</span>`, t('action.openIn', { name: nameOf(id), kind: t(`program.${id}.kind`) }), t('start.tipOpenIn', { kind: t(`program.${id}.kind`), ext: (moduleOf(id)?.extensions ?? [EXTENSION[id]]).map((e) => `.${e}`).join(' ') }), { value: id })),
    tile('theme-settings', icon('palette'), t('start.themeSettings'), t('start.tipTheme')),
    tile('language', `<span class="flag-slot">${switchFlag(L)}</span>`, L === 'ko' ? 'English' : '한국어', t('start.tipLanguage')),
    tile('exit', icon('exit'), t('action.exit'), t('start.tipExit')),
  ];
  return `<div class="start-actions">${items.join('')}</div>`;
}

const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

function backgroundBody() {
  const look = state.look;
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${look.animation === kind ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${look.animation === kind}" title="${esc(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${esc(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${esc(t('action.shuffleBackground'))}">${icon('dice')}<span>${esc(t('action.shuffleBackground'))}</span></button>
      <label class="start-speed" title="${esc(t('settings.animationSpeed'))}">${icon('speed')}<span>${esc(t('settings.animationSpeed'))}</span><input type="range" min="${MOTION.min}" max="${MOTION.max}" step="1" value="${look.motionSpeed}" data-start-speed /><output>${look.motionSpeed}%</output></label>
      <label class="start-speed" title="${esc(t('start.cardOpacity'))}">${icon('opacity')}<span>${esc(t('start.cardOpacity'))}</span><input type="range" min="20" max="100" step="5" value="${look.cardOpacity}" data-start-opacity /><output>${look.cardOpacity}%</output></label>
      <label class="start-check" title="${esc(t('tip.bgRandom'))}"><input type="checkbox" data-start-random ${look.animationRandom ? 'checked' : ''} /><span>${esc(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${esc(t('tip.bgInterval'))}">${icon('clock')}<span>${esc(t('start.bgInterval'))}</span><select data-start-interval aria-label="${esc(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${look.animationInterval === n ? 'selected' : ''}>${esc(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

/** The screen change card: the effect as chips (as the background's), then preview, speed, speed curve and depth. */
function transitionBody() {
  const now = suiteTransition();
  const pick = (glyph, label, attr, list, current) => `<label class="start-pick" title="${esc(label)}">${icon(glyph)}<span>${esc(label)}</span><select ${attr} aria-label="${esc(label)}">${list.map(([value, text]) => `<option value="${esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  return `<div class="anim-chips bg-grid" role="radiogroup">${TRANSITION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${now.kind === kind ? 'active on' : ''}" data-start="transition-kind" data-value="${kind}" role="radio" aria-checked="${now.kind === kind}" title="${esc(t(`transition.${kind}`))}">${icon(transitionIcon(kind))}<span>${esc(t(`transition.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="preview-transition" title="${esc(t('settings.transitionPreview'))}">${icon('play')}<span>${esc(t('settings.transitionPreview'))}</span></button>
      <label class="start-speed" title="${esc(t('settings.transitionSpeed'))}">${icon('speed')}<span>${esc(t('settings.transitionSpeed'))}</span>${transitionSpeedRange(now.duration, t('settings.transitionSpeed'))}</label>
      <label class="start-speed" title="${esc(t('settings.transitionDepth'))}">${icon('layers')}<span>${esc(t('settings.transitionDepth'))}</span>${transitionDepthRange(now.depth, t('settings.transitionDepth'))}</label>
      ${pick('polyline', t('settings.transitionEase'), 'data-transition-ease', TRANSITION_EASES.map((id) => [id, t(`ease.${id}`)]), now.ease)}
    </div>`;
}

function titleBar() {
  const button = (id, glyphName, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" ${id === 'close' ? 'data-action="close"' : ''} title="${esc(t(key))}" aria-label="${esc(t(key))}">${icon(glyphName)}</button>`;
  return `<header id="menubar" data-drag>
    <div class="app-brand" data-drag title="MyOfficeWorks v${esc(version())}"><img class="app-brand-icon" src="img/icon.png" alt="" data-drag /><span class="app-brand-name" data-drag>MyOfficeWorks</span><span class="app-brand-version" data-drag>v${esc(version())}</span></div>
    <span class="menubar-drag" data-drag></span>
    <div class="window-controls">${button('minimize', 'winMinimize', 'title.minimize')}${button('maximize', state.maximized ? 'winRestore' : 'winMaximize', state.maximized ? 'title.restore' : 'title.maximize')}${button('close', 'winClose', 'title.close')}</div>
  </header>`;
}

// The tool bar under the title row: the four programs and Open at the left; at the right end theme (random ·
// list), language, settings and about — where every program has them (shared/suite.js keeps the frame alike).
function toolBar() {
  const other = state.language === 'ko' ? 'en' : 'ko';
  const tool = (attrs, glyphHtml, tip) => `<button class="tool-button" ${attrs} title="${esc(tip)}" aria-label="${esc(tip)}">${glyphHtml}</button>`;
  const programs = PROGRAMS.map((id) => tool(`data-start="program" data-value="${id}"`, glyph(id, 20), t('tool.new', { kind: t(`program.${id}.kind`), name: nameOf(id) }))).join('');
  return `<div id="toolbar" role="toolbar">
    <div class="toolbar-left">
      ${tool('data-start="open"', icon('folderOpen'), `${t('action.open')} (Ctrl+O)`)}
      <span class="tool-sep"></span>${programs}
      <span class="tool-sep"></span>${tool('data-start="guide"', icon('userGuide'), t('action.userGuide'))}${tool('data-start="tutorial-doc"', icon('tutorialDoc'), t('action.tutorialDoc'))}
      <span class="tool-sep"></span>${tool('data-start="arrange"', icon('launcher'), t('start.arrange'))}
    </div>
    <div class="toolbar-right">
      <span class="split-tool">${tool('data-start="random-theme"', icon('palette'), t('title.randomTheme'))}<button class="tool-button caret" data-theme-button title="${esc(t('title.themeTip'))}" aria-label="${esc(t('title.themeTip'))}">${icon('chevronDown', 'icon tiny')}</button></span>
      <button class="tool-button flag-button" data-start="language" data-value="${other}" title="${esc(t('title.language'))}" aria-label="${esc(t('title.language'))}">${switchFlag(state.language)}</button>
      ${tool('data-start="settings"', icon('gear'), t('title.settings'))}
      ${tool('data-start="about"', icon('info'), t('title.about'))}
    </div>
  </div>`;
}

// ───────────────────────── settings (theme, language, the start screen's background)

// The screen change's sliders (as the background's): speed runs from slow (left) to fast (right) over the change's
// length in ms; depth has three steps.
const TRANSITION_MS = { min: 250, max: 1800, step: 50 };
const speedOfMs = (ms) => TRANSITION_MS.min + TRANSITION_MS.max - Math.min(TRANSITION_MS.max, Math.max(TRANSITION_MS.min, ms));
const msLabel = (ms) => `${ms} ms`;
/** The two sliders, each with its value beside it. */
const transitionSpeedRange = (ms, label) => `<input type="range" min="${TRANSITION_MS.min}" max="${TRANSITION_MS.max}" step="${TRANSITION_MS.step}" value="${speedOfMs(ms)}" data-transition-speed aria-label="${esc(label)}" /><output>${esc(msLabel(ms))}</output>`;
const transitionDepthRange = (depth, label) => `<input type="range" min="0" max="${TRANSITION_DEPTHS.length - 1}" step="1" value="${Math.max(0, TRANSITION_DEPTHS.indexOf(depth))}" data-transition-depth-range aria-label="${esc(label)}" /><output>${esc(t(`depth.${depth}`))}</output>`;
const SETTINGS_TABS = [['general', 'gear'], ['start', 'home'], ['popup', 'layers']];   // the screen change is part of the start screen tab

// The settings window: laid out like the functions' own (tabs; a label at the left, its control in one
// column at the right, a line under each row; Defaults and Close at the bottom).
let settingsOpen = false;
let settingsTab = 'general';
function showSettings() {
  settingsOpen = true;
  const look = state.look;
  const now = suiteTransition();
  const row = (glyph, label, control) => `<div class="set-row"><span class="set-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="set-control">${control}</span></div>`;
  const segments = (list, attr, current) => `<span class="segmented" role="radiogroup">${list.map(([value, text, glyphHtml = '']) => `<button type="button" class="segment ${String(value) === String(current) ? 'active' : ''}" data-start="${attr}" data-value="${esc(value)}" role="radio" aria-checked="${String(value) === String(current)}">${glyphHtml}<span>${esc(text)}</span></button>`).join('')}</span>`;
  const select = (attr, list, current, label) => `<select class="set-select" ${attr} aria-label="${esc(label)}">${list.map(([value, text]) => `<option value="${esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
  const range = (attr, min, max, step, value, label) => `<span class="set-range"><input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attr} aria-label="${esc(label)}" /><output>${value}%</output></span>`;
  const pages = {
    general: [
      `<p class="set-note">${icon('info')}<span>${esc(t('settings.commonNote'))}</span></p>`,
      row('palette', t('settings.theme'), `<button type="button" class="button set-wide" data-theme-button>${icon('palette')}<span>${esc(themeName(state.theme, state.language))}</span>${icon('chevronDown', 'icon tiny')}</button><button type="button" class="button" data-start="random-theme" title="${esc(t('title.randomTheme'))}">${icon('dice')}<span>${esc(t('title.randomTheme'))}</span></button>`),
      row('globe', t('settings.language'), segments([['ko', '한국어', flagOf('ko')], ['en', 'English', flagOf('en')]], 'set-language', state.language)),
    ],
    start: [
      row('sparkles', t('settings.backgroundKind'), `${select('data-start-anim', ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]), look.animation, t('settings.backgroundKind'))}<button type="button" class="button" data-start="shuffle" title="${esc(t('action.shuffleBackground'))}">${icon('dice')}<span>${esc(t('action.shuffleBackground'))}</span></button>`),
      row('speed', t('settings.animationSpeed'), range('data-start-speed', MOTION.min, MOTION.max, 1, look.motionSpeed, t('settings.animationSpeed'))),
      row('opacity', t('start.cardOpacity'), range('data-start-opacity', 20, 100, 5, look.cardOpacity, t('start.cardOpacity'))),
      row('dice', t('start.bgRandom'), `<label class="switch"><input type="checkbox" data-start-random ${look.animationRandom ? 'checked' : ''} aria-label="${esc(t('start.bgRandom'))}" /><span></span></label>`),
      row('clock', t('start.bgInterval'), select('data-start-interval', ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]), look.animationInterval, t('start.bgInterval'))),
      row('launcher', t('settings.layout'), `<button type="button" class="button" data-start="arrange">${icon('launcher')}<span>${esc(t('start.arrange'))}</span></button>`),
      `<h3 class="set-sub">${icon('flipH')}<span>${esc(t('settings.tab.transition'))}</span></h3>`,
      `<p class="set-note">${icon('info')}<span>${esc(t('settings.transitionNote'))}</span></p>`,
      row('flipH', t('settings.transitionKind'), select('data-transition-kind', TRANSITION_KINDS.map((kind) => [kind, t(`transition.${kind}`)]), now.kind, t('settings.transitionKind'))),
      row('speed', t('settings.transitionSpeed'), `<span class="set-range">${transitionSpeedRange(now.duration, t('settings.transitionSpeed'))}</span>`),
      row('polyline', t('settings.transitionEase'), select('data-transition-ease', TRANSITION_EASES.map((id) => [id, t(`ease.${id}`)]), now.ease, t('settings.transitionEase'))),
      row('layers', t('settings.transitionDepth'), `<span class="set-range">${transitionDepthRange(now.depth, t('settings.transitionDepth'))}</span>`),
      row('play', t('settings.transitionPreview'), `<button type="button" class="button" data-start="preview-transition">${icon('play')}<span>${esc(t('settings.transitionPreview'))}</span></button>`),
    ],
    popup: [
      `<p class="set-note">${icon('info')}<span>${esc(t('settings.popupNote'))}</span></p>`,
      row('sparkles', t('settings.welcomeOnStart'), `<label class="switch"><input type="checkbox" data-start-welcome ${welcomeOn() ? 'checked' : ''} aria-label="${esc(t('settings.welcomeOnStart'))}" /><span></span></label>`),
      row('info', t('settings.welcomeOpen'), `<button type="button" class="button" data-start="welcome">${icon('info')}<span>${esc(t('settings.welcomeOpen'))}</span></button>`),
    ],
  };
  const tabs = SETTINGS_TABS.map(([id, glyph]) => `<button type="button" class="set-tab ${settingsTab === id ? 'active' : ''}" data-start="settings-tab" data-value="${id}" role="tab" aria-selected="${settingsTab === id}">${icon(glyph)}<span>${esc(t(`settings.tab.${id}`))}</span></button>`).join('');
  const back = modal(`${popupHead('gear', t('settings.title'))}
    <div class="set-tabs" role="tablist">${tabs}</div>
    <div class="set-page" role="tabpanel">${pages[settingsTab].join('')}</div>
    <div class="popup-foot"><span class="grow"></span><button type="button" class="button" data-start="settings-reset">${icon('refresh')}<span>${esc(t('settings.reset'))}</span></button><button type="button" class="button primary" data-settings-close>${icon('check')}<span>${esc(t('button.close'))}</span></button></div>`, { onCancel: () => { settingsOpen = false; } });
  back.classList.add('settings-back');
  const close = () => { settingsOpen = false; closeModal(); };
  $('[data-settings-close]', back).onclick = close;
  $('[data-modal-close]', back).onclick = close;
  $('[data-settings-close]', back).focus({ preventScroll: true });
  back.addEventListener('mousedown', (event) => { if (event.target === back) settingsOpen = false; });
}

/** Settings › Defaults: the values of the page on show. */
function resetSettingsPage() {
  if (settingsTab === 'popup') saveWelcome(true);
  else if (settingsTab === 'start') {
    saveTransition({ kind: 'flip', duration: 650, ease: 'smooth', depth: 'normal' });
    Object.assign(state.look, { motionSpeed: MOTION.def, cardOpacity: CARD_OPACITY_DEFAULT, animationRandom: false, animationInterval: 0 });
    saveLook();
    $('.start-inner')?.style.setProperty('--start-card-alpha', `${state.look.cardOpacity}%`);
  } else {
    setTheme('system');
  }
  render();
}

// ───────────────────────── welcome (when the program starts; Settings › Pop-up windows)

function showWelcome() {
  const programs = PROGRAMS.map((id) => `<button type="button" class="welcome-program" data-welcome-program="${id}" title="${esc(t('tool.new', { kind: t(`program.${id}.kind`), name: nameOf(id) }))}">${glyph(id, 28)}<span>${esc(nameOf(id))}</span></button>`).join('');
  const back = modal(`${popupHead('sparkles', t('welcome.title'))}
    <div class="welcome-body">
      <div class="welcome-hero"><img src="img/icon.png" alt="" /><div><b>MyOfficeWorks</b> <small>v${esc(version())}</small><p>${esc(t('welcome.text'))}</p></div></div>
      <div class="welcome-programs">${programs}</div>
      <div class="welcome-links">
        <button type="button" class="button" data-start="tutorial-doc">${icon('tutorialDoc')}<span>${esc(t('action.tutorialDoc'))}</span></button>
        <button type="button" class="button" data-start="guide">${icon('userGuide')}<span>${esc(t('action.userGuide'))}</span></button>
        <button type="button" class="button" data-welcome-settings>${icon('gear')}<span>${esc(t('welcome.settings'))}</span></button>
      </div>
    </div>
    <div class="popup-foot"><label class="welcome-show"><input type="checkbox" data-welcome-show ${welcomeOn() ? 'checked' : ''} /><span>${esc(t('welcome.show'))}</span></label><span class="grow"></span><button type="button" class="button primary" data-welcome-close>${icon('check')}<span>${esc(t('welcome.start'))}</span></button></div>`, { wide: true });
  back.classList.add('welcome-back');
  $('[data-welcome-close]', back).onclick = closeModal;
  $('[data-modal-close]', back).onclick = closeModal;
  $('[data-welcome-show]', back).onchange = (event) => saveWelcome(event.target.checked);
  $('[data-welcome-settings]', back).onclick = () => { closeModal(); settingsTab = 'general'; showSettings(); };
  for (const button of back.querySelectorAll('[data-welcome-program]')) button.onclick = () => { closeModal(); startProgram(button.dataset.welcomeProgram); };
  for (const button of back.querySelectorAll('[data-start]')) button.addEventListener('click', closeModal);
  $('[data-welcome-close]', back).focus({ preventScroll: true });
}

/** What the start screen does once it is up: the settings (asked for by a function), or the welcome window. */
async function firstAction() {
  const action = await takeAction();
  const entered = Boolean(suiteInfo()?.enter);
  if (action !== 'settings' && (entered || !welcomeOn())) return;
  // After the screen change (the window comes in first, then the window over it).
  const until = Date.now() + 6000;
  while ((suiteTransitionRunning() || (entered && !globalThis.__officeworksChange?.ended)) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
  if (action === 'settings') { settingsTab = 'general'; showSettings(); } else showWelcome();
}

function statusBar() {
  return `<footer id="statusbar" role="status">
    <span class="status-notice">${icon('info')}<span id="status-text">${esc(state.notice || t('status.ready'))}</span></span>
    <span class="status-item muted-hint">${icon('folderOpen')}<span>${esc(t('status.drop'))}</span></span>
    <button class="status-item" data-theme-button title="${esc(t('title.themeTip'))}">${icon('palette')}<span>${esc(themeName(state.theme, state.language))}</span></button>
    <button class="status-item" data-start="language" data-value="${state.language === 'ko' ? 'en' : 'ko'}" title="${esc(t('status.languageTip'))}">${icon('globe')}<span>${esc(t('status.language'))}</span></button>
    <span class="status-item" title="">${icon('clock')}<span id="status-clock"></span></span>
  </footer>`;
}

function setNotice(text) {
  state.notice = text;
  const node = $('#status-text');
  if (node) node.textContent = text || t('status.ready');
}

function tickClock() {
  const node = $('#status-clock');
  if (node) node.textContent = new Date().toLocaleTimeString(state.language === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' });
}
setInterval(tickClock, 15000);

let board = null;

function render() {
  const scrollTop = $('.start-scroll')?.scrollTop ?? 0;
  board?.destroy();
  closeThemeMenu();
  const hero = `
    <img src="img/icon.png" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyOfficeWorks</span> <small>v${esc(version())}</small></h1>
      <p>${esc(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group">
        <button class="button big doc-button" data-start="guide" title="${esc(t('tip.userGuide'))}">${icon('userGuide')}<span>${esc(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial-doc" title="${esc(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${esc(t('action.tutorialDoc'))}</span></button>
      </div>
      <button class="button primary big" data-start="open" title="${esc(t('start.tipOpen'))}">${icon('folderOpen')}<span>${esc(t('action.open'))}</span></button>
    </div>`;
  const cards = [
    card('programs', 'launcher', t('start.programs'), programsBody(), { extra: `<span class="start-card-note">${esc(t('start.programsNote'))}</span>` }),
    card('actions', 'sparkles', t('start.actions'), actionsBody()),
    card('recent', 'recent', t('start.recentCard'), recentBody()),
    card('examples', 'samples', t('start.examples'), examplesBody(), { extra: `<span class="start-card-note">${exampleCount() || ''}</span>` }),
    card('transition', 'flipH', t('settings.tab.transition'), transitionBody()),
    card('background', 'sparkles', t('start.background'), backgroundBody()),
  ];
  document.body.innerHTML = `
    <div id="app">
      ${titleBar()}
      ${toolBar()}
      <div id="start-page">
        <canvas class="start-bg" aria-hidden="true"></canvas>
        <div class="start-scroll">
          <div class="start-inner" style="--start-card-alpha:${state.look.cardOpacity}%">
            ${card('hero', '', '', hero, { bare: true, classes: 'start-hero', fixed: true })}
            <div class="start-board">${cards.join('')}</div>
            <footer class="start-foot">${icon('info')}<span class="grow">MyOfficeWorks v${esc(version())}</span><span class="muted">© SHKWON(knix008@naver.com)</span></footer>
          </div>
        </div>
      </div>
      ${statusBar()}
    </div>
    <div class="edges">${['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast'].map((edge) => `<div class="edge" data-edge="${edge}"></div>`).join('')}</div>
    <div class="drop-overlay"><div>${icon('folderOpen')}<span>${esc(t('status.drop'))}</span></div></div>`;
  document.title = 'MyOfficeWorks';
  board = startBoard($('.start-board'), {
    saved: state.look.layout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.look.layout = layout; saveLook(); },
  });
  $('.start-scroll').scrollTop = scrollTop;
  document.body.classList.toggle('maximized', state.maximized);
  document.body.classList.toggle('busy', Boolean(state.busy));
  startBackground();
  tickClock();
  if (settingsOpen) showSettings();
}

// ───────────────────────── events

document.addEventListener('click', (event) => {
  const target = event.target;
  if (target.closest('[data-theme-button]')) { themeMenu(target.closest('[data-theme-button]')); return; }
  const win = target.closest('[data-window]');
  if (win) {
    if (win.dataset.window === 'minimize') invoke('plugin:window|minimize', { label: 'main' }).catch(() => {});
    else if (win.dataset.window === 'maximize') invoke('plugin:window|toggle_maximize', { label: 'main' }).then(syncMaximized).catch(() => {});
    else invoke('quit_app').catch(() => window.close());
    return;
  }
  const button = target.closest('[data-start]');
  if (!button || button.closest('.start-ghost')) return;
  const value = button.dataset.value;
  switch (button.dataset.start) {
    case 'program': startProgram(value); break;
    case 'program-window': startProgram(value, { newWindow: true }); break;
    case 'example': openExample(button.dataset.programId, value); break;
    case 'open': openDialog(); break;
    case 'open-in': openDialog(value); break;
    case 'open-recent': if (button.getAttribute('aria-disabled') !== 'true') openPaths([value]); break;
    case 'remove-recent': removeRecent(value); break;
    case 'clear-recent': clearRecent(); break;
    case 'theme-settings': themeMenu(button); break;
    case 'language': setLanguage(state.language === 'ko' ? 'en' : 'ko'); break;
    case 'about': suiteAbout(); break;
    case 'settings': showSettings(); break;
    case 'welcome': settingsOpen = false; showWelcome(); break;
    case 'settings-tab': settingsTab = value; showSettings(); break;
    case 'transition-kind': saveTransition({ kind: value }); render(); break;
    case 'settings-reset': resetSettingsPage(); break;
    case 'set-transition-ease': saveTransition({ ease: value }); render(); break;
    case 'preview-transition': { const back = document.querySelector('.settings-back'); if (back) back.style.visibility = 'hidden'; previewTransition().finally(() => { if (back) back.style.visibility = ''; }); break; }
    case 'set-language': if (value !== state.language) setLanguage(value); break;
    case 'random-theme': { const others = THEMES.filter((theme) => theme.id !== state.theme); setTheme(others[Math.floor(Math.random() * others.length)].id); break; }
    case 'exit': invoke('quit_app').catch(() => window.close()); break;
    case 'guide': openGuide('guide'); break;
    case 'tutorial-doc': openGuide('tutorial'); break;
    case 'arrange': board?.arrange(); break;
    case 'animation': setAnimation(value); break;
    case 'shuffle': if (background) setAnimation(background.shuffle()); break;
    default:
  }
});

document.addEventListener('input', (event) => {
  const input = event.target;
  if (input.matches('[data-start-speed]')) {
    state.look.motionSpeed = Number(input.value);
    input.nextElementSibling.textContent = `${input.value}%`;
    saveLook();
  } else if (input.matches('[data-transition-speed]')) {
    input.nextElementSibling.textContent = msLabel(speedOfMs(Number(input.value)));
  } else if (input.matches('[data-transition-depth-range]')) {
    input.nextElementSibling.textContent = t(`depth.${TRANSITION_DEPTHS[Number(input.value)] ?? 'normal'}`);
  } else if (input.matches('[data-start-opacity]')) {
    state.look.cardOpacity = Number(input.value);
    input.nextElementSibling.textContent = `${input.value}%`;
    $('.start-inner').style.setProperty('--start-card-alpha', `${input.value}%`);
    saveLook();
  }
});
document.addEventListener('change', (event) => {
  const input = event.target;
  if (input.matches('[data-start-random]')) { state.look.animationRandom = input.checked; saveLook(); }
  else if (input.matches('[data-start-welcome]')) saveWelcome(input.checked);
  else if (input.matches('[data-start-interval]')) { state.look.animationInterval = Number(input.value); backgroundChangedAt = Date.now(); saveLook(); }
  else if (input.matches('[data-start-anim]')) setAnimation(input.value);
  else if (input.matches('[data-transition-kind]')) { saveTransition({ kind: input.value }); render(); }
  else if (input.matches('[data-transition-ease]')) { saveTransition({ ease: input.value }); render(); }
  // The sliders keep their place while dragged (input); the value is saved and both copies (card, settings) agree once let go.
  else if (input.matches('[data-transition-speed]')) { saveTransition({ duration: speedOfMs(Number(input.value)) }); render(); }
  else if (input.matches('[data-transition-depth-range]')) { saveTransition({ depth: TRANSITION_DEPTHS[Number(input.value)] ?? 'normal' }); render(); }
});

document.addEventListener('keydown', (event) => {
  if ($('.modal-back')) return;
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl && !event.shiftKey && !event.altKey && /^[1-4]$/.test(event.key)) { event.preventDefault(); startProgram(PROGRAMS[Number(event.key) - 1]); return; }
  if (ctrl && event.key.toLowerCase() === 'o') { event.preventDefault(); openDialog(); return; }
  if (event.key === 'Escape') closeThemeMenu();
});

document.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !inSuite()) return;
  const edge = event.target.closest('.edge');
  if (edge && !state.maximized) { event.preventDefault(); invoke('window_drag', { edge: edge.dataset.edge }).catch(() => {}); return; }
  if (event.target.closest('[data-drag]') && !event.target.closest('button')) {
    if (event.detail === 2) { invoke('plugin:window|toggle_maximize', { label: 'main' }).then(syncMaximized).catch(() => {}); return; }
    event.preventDefault();
    invoke('window_drag', { edge: null }).catch(() => {});
  }
});

async function syncMaximized() {
  const maximized = Boolean(await invoke('plugin:window|is_maximized', { label: 'main' }).catch(() => false));
  if (maximized === state.maximized) return;
  state.maximized = maximized;
  document.body.classList.toggle('maximized', maximized);
  const button = $('[data-window="maximize"]');
  if (button) { button.innerHTML = icon(maximized ? 'winRestore' : 'winMaximize'); button.title = t(maximized ? 'title.restore' : 'title.maximize'); }
}
addEventListener('resize', () => syncMaximized());
// Back from a program: the list may have new files.
addEventListener('focus', () => { if (!state.busy) loadRecent(); });

async function listenDrops() {
  if (!inSuite()) return;
  const on = (event, handler) => invoke('plugin:event|listen', { event, target: { kind: 'Any' }, handler: tauri().transformCallback(handler) }).catch(() => {});
  await on('tauri://drag-enter', () => document.body.classList.add('dropping'));
  await on('tauri://drag-leave', () => document.body.classList.remove('dropping'));
  await on('tauri://drag-drop', (event) => {
    document.body.classList.remove('dropping');
    openPaths(event.payload?.paths ?? []);
  });
}

// ───────────────────────── start

applyFrame();
applyLook();
render();
ready();   // the screen change back to the start screen may play now
firstAction();
loadRecent();
loadExamples();
listenDrops();
syncMaximized();
requestAnimationFrame(() => requestAnimationFrame(() => invoke('window_ready').catch(() => {})));

// For the tests (scripts/test.mjs drives the start screen through this).
globalThis.__officeworksStart = { state, render, loadRecent, setTheme, setLanguage, setAnimation, startProgram, openPaths, fileModule, openExample, exampleFile, loadExamples, background: () => background };
