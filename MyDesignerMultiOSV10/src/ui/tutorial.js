// The tutorial: short lessons that point at the real controls one step at a time. A step shows a
// bubble next to what to use (the rest of the window is dimmed but stays usable) and moves on by
// itself when the user has done it (each step checks the app's state). "Show me" does a step for
// the user; Back, Next and Close are always there. Lessons done are remembered in the settings.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/** Lessons and their steps. target: a CSS selector (the first visible match is pointed at). */
export const LESSONS = [
  {
    id: 'basics', icon: 'textTool',
    steps: [
      { id: 'welcome', target: null },
      { id: 'design', target: '.design-view .page-wrap.active .page-box', ensure: 'design', check: (a) => Boolean(a.design()) },
      { id: 'textTab', target: '[data-left-tab="text"]', check: (a) => a.settings().leftTab === 'text' && a.settings().leftOpen, show: (a) => a.updateSettings({ leftTab: 'text', leftOpen: true }, { quiet: true }) },
      { id: 'addText', target: '#left-panel .text-preset.preset-heading', check: (a, s) => a.count('text') > s.texts, show: (a) => a.addItem({ kind: 'text', preset: 'heading' }) },
      { id: 'typeText', target: '.design-view .sel-box, .design-view .text-editor', check: (a, s) => a.texts().some((x) => x && !s.textValues.includes(x)), show: (a) => a.setTextOfSelection(t('tut.sampleText')) },
      { id: 'moveText', target: '.design-view .sel-box', check: (a, s) => a.selectedMoved(s), show: (a) => a.nudgeSelection(40, 40) },
      { id: 'colorText', target: '#right-panel [data-color-prop="color"]', check: (a, s) => a.selectedColor() && a.selectedColor() !== s.color, show: (a) => a.setProp('color', '#e11d48') },
      { id: 'undo', target: '#toolbar [data-command="undo"]', check: (a, s) => a.historyAt() < s.historyAt, show: (a) => a.run('undo') },
      { id: 'done', target: null },
    ],
  },
  {
    id: 'elements', icon: 'shapes',
    steps: [
      { id: 'elementsTab', target: '[data-left-tab="elements"]', ensure: 'design', check: (a) => a.settings().leftTab === 'elements' && a.settings().leftOpen, show: (a) => a.updateSettings({ leftTab: 'elements', leftOpen: true }, { quiet: true }) },
      { id: 'addShape', target: '#left-panel .shape-tile', check: (a, s) => a.count('shape') > s.shapes, show: (a) => a.addItem({ kind: 'shape', shape: 'star' }) },
      { id: 'resize', target: '.design-view .sel-handle.h-se', check: (a, s) => a.selectedResized(s), show: (a) => a.scaleSelection(1.3) },
      { id: 'rotate', target: '.design-view .sel-rotate', check: (a) => (a.selected()[0]?.rot ?? 0) !== 0, show: (a) => a.setProp('rot', 15) },
      { id: 'fill', target: '#right-panel [data-color-prop="fill"]', check: (a, s) => a.selectedFill() !== s.fill, show: (a) => a.setProp('fill', '#f59e0b') },
      { id: 'graphic', target: '#left-panel .icon-tile', check: (a, s) => a.count('icon') > s.icons || a.count('emoji') > s.emojis, show: (a) => a.addItem({ kind: 'icon', icon: 'heart' }) },
      { id: 'selectTwo', target: '.design-view .page-wrap.active .page-box', check: (a) => a.selected().length > 1, show: (a) => a.selectAll() },
      { id: 'group', target: '#right-panel [data-action="group"]', check: (a) => a.selected().length === 1 && a.selected()[0].type === 'group', show: (a) => a.run('group') },
      { id: 'done', target: null },
    ],
  },
  {
    id: 'pictures', icon: 'picture',
    steps: [
      { id: 'uploadsTab', target: '[data-left-tab="uploads"]', ensure: 'design', check: (a) => a.settings().leftTab === 'uploads' && a.settings().leftOpen, show: (a) => a.updateSettings({ leftTab: 'uploads', leftOpen: true }, { quiet: true }) },
      { id: 'addPicture', target: '#left-panel .upload-actions', check: (a, s) => a.count('image') > s.images || a.count('frame', true) > s.filledFrames, show: (a) => a.addSamplePicture() },
      { id: 'filter', target: '#right-panel .filter-grid', check: (a) => ['image', 'frame'].includes(a.selected()[0]?.type) && (a.selected()[0].filter ?? 'none') !== 'none', show: (a) => a.setProp('filter', 'vivid') },
      { id: 'crop', target: '#right-panel [data-action="crop"]', check: (a) => a.cropping() || a.cropped(), show: (a) => a.run('crop') },
      { id: 'frame', target: '[data-left-tab="elements"]', check: (a, s) => a.count('frame') > s.frames, show: (a) => a.addItem({ kind: 'frame', shape: 'ellipse' }) },
      { id: 'done', target: null },
    ],
  },
  {
    id: 'pages', icon: 'presentation',
    steps: [
      { id: 'background', target: '[data-left-tab="background"]', ensure: 'design', check: (a, s) => JSON.stringify(a.page()?.background) !== s.background, show: (a) => a.setBackground({ color: '#fef3c7', gradient: null, pattern: null }) },
      { id: 'addPage', target: '#page-strip [data-strip-add]', check: (a, s) => a.design().pages.length > s.pages, show: (a) => a.pageCommand('add', a.pageIndex()) },
      { id: 'animate', target: '[data-right-tab="animate"]', check: (a) => a.design().pages.some((p) => p.elements.some((e) => e.anim?.kind && e.anim.kind !== 'none')), show: (a) => a.animateSomething() },
      { id: 'transition', target: '#right-panel .anim-grid', check: (a) => a.design().pages.some((p) => p.transition && p.transition !== 'none'), show: (a) => a.setPageProp('transition', 'fade') },
      { id: 'present', target: '#toolbar [data-command="present"]', check: (a) => a.presenting(), show: (a) => a.run('present') },
      { id: 'done', target: null },
    ],
  },
  {
    id: 'share', icon: 'exportFile',
    steps: [
      { id: 'draw', target: '[data-left-tab="draw"]', ensure: 'design', check: (a) => a.tool() === 'draw', show: (a) => a.setTool('draw') },
      { id: 'drawSomething', target: '.design-view .page-wrap.active .page-box', check: (a, s) => a.count('draw') > s.draws, show: (a) => a.drawSample() },
      { id: 'select', target: '#left-panel .tool-dock [data-command="toolSelect"], #left-panel [data-left-tab="tools"]', check: (a) => a.tool() === 'select', show: (a) => a.setTool('select') },
      { id: 'save', target: '#toolbar [data-command="save"]', check: (a) => a.saved(), show: (a) => a.run('save') },
      { id: 'export', target: '#toolbar [data-command="export"]', check: (a) => a.state.exported > 0, show: (a) => a.run('export') },
      { id: 'done', target: null },
    ],
  },
];

let active = null;

export const tutorialRunning = () => Boolean(active);

/** The lesson picker (Help → Tutorial, the start page). */
export function lessonListHtml(app) {
  const done = new Set(app.settings().tutorialDone);
  return `<div class="lesson-list">${LESSONS.map((l, i) => `<button type="button" class="lesson-tile ${done.has(l.id) ? 'done' : ''}" data-lesson="${l.id}">${icon(l.icon)}<b>${i + 1}. ${escapeHtml(t(`tut.${l.id}.title`))}</b><small>${escapeHtml(t(`tut.${l.id}.about`))}</small>${done.has(l.id) ? `<span class="lesson-done">${icon('check')}</span>` : ''}</button>`).join('')}</div>`;
}

export async function startLesson(app, id) {
  stopTutorial();
  const lesson = LESSONS.find((l) => l.id === id) ?? LESSONS[0];
  active = { app, lesson, index: 0, snap: null, timer: 0 };
  const layer = document.createElement('div');
  layer.className = 'tutorial-layer';
  layer.innerHTML = '<div class="tut-spot"></div><div class="tut-bubble" role="dialog" aria-live="polite"></div>';
  document.body.append(layer);
  active.layer = layer;
  layer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tut]');
    if (!b) return;
    const act = b.dataset.tut;
    if (act === 'next') go(1);
    if (act === 'back') go(-1);
    if (act === 'close') stopTutorial();
    if (act === 'show') { const step = current(); Promise.resolve(step?.show?.(active.app)).then(() => setTimeout(poll, 150)); }
    if (act === 'nextLesson') { const i = LESSONS.indexOf(active.lesson); startLesson(app, LESSONS[(i + 1) % LESSONS.length].id); }
  });
  active.onKey = (e) => { if (e.key === 'Escape' && active && !document.querySelector('.dialog-overlay')) stopTutorial(); };
  addEventListener('keydown', active.onKey);
  active.onResize = () => place();
  addEventListener('resize', active.onResize);
  await enter();
  active.timer = setInterval(poll, 400);
}

const current = () => active?.lesson.steps[active.index];

/** A step begins: what it needs is made ready, the state it compares with is noted. */
async function enter() {
  const step = current();
  const { app } = active;
  if (step.ensure === 'design' && !app.design()) await app.ensureDesign();
  active.snap = app.tutorialSnapshot();
  draw();
}

function go(dir) {
  if (!active) return;
  const next = active.index + dir;
  if (next < 0) return;
  if (next >= active.lesson.steps.length) { finish(); return; }
  active.index = next;
  enter();
}

function finish() {
  const { app, lesson } = active;
  const done = new Set(app.settings().tutorialDone);
  done.add(lesson.id);
  app.updateSettings({ tutorialDone: [...done] }, { quiet: true });
  stopTutorial();
  app.notify('success', t('tut.lessonDone', { name: t(`tut.${lesson.id}.title`) }));
}

/** Checks whether the step is done; then moves on. */
function poll() {
  if (!active) return;
  const step = current();
  place();
  if (!step.check) return;
  let ok = false;
  try { ok = step.check(active.app, active.snap); } catch { ok = false; }
  if (ok && !active.passing) {
    active.passing = true;
    active.layer.querySelector('.tut-bubble').classList.add('passed');
    setTimeout(() => { if (active) { active.passing = false; go(1); } }, 650);
  }
}

function draw() {
  const { lesson, index } = active;
  const step = current();
  const total = lesson.steps.length;
  const last = index === total - 1;
  const key = `tut.${lesson.id}.${step.id}`;
  const bubble = active.layer.querySelector('.tut-bubble');
  bubble.classList.remove('passed');
  bubble.innerHTML = `<header>${icon(lesson.icon)}<span>${escapeHtml(t(`tut.${lesson.id}.title`))}</span><span class="grow"></span><small>${index + 1} / ${total}</small>
      <button type="button" class="icon-button" data-tut="close" title="${escapeHtml(t('tut.close'))}" aria-label="${escapeHtml(t('tut.close'))}">${icon('close')}</button></header>
    <h3>${escapeHtml(t(`${key}.title`))}</h3><p>${escapeHtml(t(`${key}.text`))}</p>
    <div class="tut-progress"><i style="width:${((index + 1) / total) * 100}%"></i></div>
    <footer>${index > 0 && !last ? `<button type="button" class="small-button" data-tut="back">${icon('chevronLeft')}<span>${escapeHtml(t('tut.back'))}</span></button>` : ''}
      <span class="grow"></span>
      ${step.show ? `<button type="button" class="small-button" data-tut="show" title="${escapeHtml(t('tut.showTip'))}">${icon('play')}<span>${escapeHtml(t('tut.show'))}</span></button>` : ''}
      ${last ? `<button type="button" class="small-button" data-tut="nextLesson">${icon('chevronRight')}<span>${escapeHtml(t('tut.nextLesson'))}</span></button><button type="button" class="small-button primary-ish" data-tut="next">${icon('check')}<span>${escapeHtml(t('tut.finish'))}</span></button>`
        : `<button type="button" class="small-button ${step.check ? '' : 'primary-ish'}" data-tut="next">${escapeHtml(t(step.check ? 'tut.skip' : 'tut.next'))}${icon('chevronRight')}</button>`}</footer>`;
  place();
}

/** The spotlight goes around the target, the bubble beside it (or in the middle without one). */
function place() {
  if (!active) return;
  const step = current();
  const spot = active.layer.querySelector('.tut-spot');
  const bubble = active.layer.querySelector('.tut-bubble');
  const target = step.target ? [...document.querySelectorAll(step.target)].find((el) => el.getClientRects().length && el.offsetParent !== null) : null;
  const bw = bubble.offsetWidth;
  const bh = bubble.offsetHeight;
  if (!target) {
    spot.style.display = 'none';
    active.layer.classList.add('centred');
    bubble.style.left = `${(innerWidth - bw) / 2}px`;
    bubble.style.top = `${Math.max(20, (innerHeight - bh) / 2)}px`;
    return;
  }
  active.layer.classList.remove('centred');
  const r = target.getBoundingClientRect();
  const pad = 6;
  const box = { left: Math.max(2, r.left - pad), top: Math.max(2, r.top - pad), width: Math.min(innerWidth - 4, r.width + pad * 2), height: Math.min(innerHeight - 4, r.height + pad * 2) };
  Object.assign(spot.style, { display: 'block', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  // Beside the target where there is room: right, left, below, above.
  const gap = 14;
  const spots = [
    [box.left + box.width + gap, box.top],
    [box.left - bw - gap, box.top],
    [box.left, box.top + box.height + gap],
    [box.left, box.top - bh - gap],
  ];
  const fits = ([x, y]) => x >= 8 && y >= 8 && x + bw <= innerWidth - 8 && y + bh <= innerHeight - 8;
  const [x, y] = spots.find(fits) ?? [Math.min(innerWidth - bw - 8, Math.max(8, box.left)), Math.min(innerHeight - bh - 8, Math.max(8, box.top + box.height + gap))];
  bubble.style.left = `${Math.max(8, Math.min(innerWidth - bw - 8, x))}px`;
  bubble.style.top = `${Math.max(8, Math.min(innerHeight - bh - 8, y))}px`;
}

export function stopTutorial() {
  if (!active) return;
  clearInterval(active.timer);
  removeEventListener('keydown', active.onKey);
  removeEventListener('resize', active.onResize);
  active.layer.remove();
  active = null;
}
