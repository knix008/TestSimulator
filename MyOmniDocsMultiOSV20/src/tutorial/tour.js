// The tutorial: lessons done in the real editors. The reader picks a kind of document, a practice
// document of it opens in a tab of its own, and a card leads through the steps: what to do, where
// (the place is outlined), and whether it is done (seen in the document itself). A step can also be
// done for the reader, or its menu, dialog or tool opened. Nothing but the practice document is touched.
import { t, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { COURSES } from './courses.js';

const DONE_KEY = 'myomnidocs.tour.done';
const finished = () => { try { return JSON.parse(localStorage.getItem(DONE_KEY)) ?? []; } catch { return []; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `app` is the app's API; `more` what the tour needs besides: root, activeDoc(), activate(doc),
 * newOffice(type), openBytes(name, base64), menuPath(id) ("Insert → Table…"), readGuide().
 */
export function tourPart(app, more) {
  let layer = null; // the card and the outline
  let lesson = null; // { course, index, doc, base, seen }
  let timer = 0;
  let place = null; // where the reader dragged the card
  let busy = false;

  const here = () => Boolean(lesson) && more.activeDoc() === lesson.doc;
  const step = () => lesson.course.steps[lesson.index];
  const ctx = () => ({
    app, base: lesson.base, wait,
    x: (key) => t(`tour.x.${lesson.course.id}.${key}`),
    view: () => app.view(),
    ed: () => lesson.doc.editor,
    themeOf: () => JSON.stringify(lesson.doc.editor?.pres?.theme?.colors ?? null),
    saw: (selector) => { if (document.querySelector(selector)) lesson.seen.add(selector); return lesson.seen.has(selector); },
  });
  const isDone = (s) => { try { return here() && Boolean(s.done?.(ctx())); } catch { return false; } };

  /** A step's words: **bold**, {cmd:id} the command's place in the menus, {key:id} its shortcut. */
  function rich(text) {
    return escapeHtml(text)
      .replace(/\{cmd:([\w.]+)\}/g, (m, id) => `<b class="tour-path">${escapeHtml(more.menuPath(id) ?? t(app.commands[id]?.label ?? id))}</b>`)
      .replace(/\{key:([\w.]+)\}/g, (m, id) => `<kbd>${escapeHtml(app.commands[id]?.key ?? '')}</kbd>`)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  }

  function open() {
    if (layer) return;
    layer = document.createElement('div');
    layer.id = 'tutorial-layer'; layer.className = 'active';
    layer.innerHTML = '<div class="tour-outline" hidden></div><section class="tour-card" role="dialog" aria-live="polite"></section>';
    document.body.append(layer);
    const card = layer.querySelector('.tour-card');
    // The selection and the caret stay in the document while the card's buttons are pressed.
    card.addEventListener('mousedown', (event) => { if (!event.target.closest('select')) event.preventDefault(); });
    card.addEventListener('click', (event) => { const b = event.target.closest('[data-tour]'); if (b && !b.disabled) press(b.dataset.tour, b.dataset.value); });
    card.addEventListener('change', (event) => { if (event.target.matches('[data-tour-step]')) show(Number(event.target.value)); });
    card.addEventListener('pointerdown', drag);
    addEventListener('resize', settle);
    timer = setInterval(look, 350);
  }

  function close() {
    clearInterval(timer);
    removeEventListener('resize', settle);
    layer?.remove();
    layer = null; lesson = null; place = null;
  }

  function drag(event) {
    if (!event.target.closest('.tour-head') || event.target.closest('button')) return;
    const card = layer.querySelector('.tour-card'); const r = card.getBoundingClientRect();
    const dx = event.clientX - r.left; const dy = event.clientY - r.top;
    const move = (e) => { place = [e.clientX - dx, e.clientY - dy]; settle(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }

  /** The card's place: where it was dragged; else in the middle (the list) or a corner away from the outlined place. */
  function settle() {
    if (!layer) return;
    const card = layer.querySelector('.tour-card'); const r = card.getBoundingClientRect();
    const w = innerWidth; const h = innerHeight; const gap = 18;
    let at = place;
    if (!at && !lesson) at = [(w - r.width) / 2, (h - r.height) / 2];
    if (!at) {
      const box = target()?.getBoundingClientRect();
      const corners = [[w - r.width - gap, h - r.height - 44], [gap, h - r.height - 44]];
      const covers = ([x, y]) => (box ? Math.max(0, Math.min(x + r.width, box.right) - Math.max(x, box.left)) * Math.max(0, Math.min(y + r.height, box.bottom) - Math.max(y, box.top)) : 0);
      at = covers(corners[1]) < covers(corners[0]) ? corners[1] : corners[0];
    }
    card.style.left = `${Math.max(0, Math.min(at[0], w - r.width))}px`;
    card.style.top = `${Math.max(0, Math.min(at[1], h - r.height))}px`;
  }

  const target = () => {
    if (!here()) return null;
    for (const selector of step().target ?? []) for (const el of document.querySelectorAll(selector)) { const r = el.getBoundingClientRect(); if (r.width > 1 && r.height > 1) return el; }
    return null;
  };

  /** The outline over the step's place, and the mark of a step that is done. */
  function look() {
    if (!layer || !lesson) return;
    if (!app.state.docs.includes(lesson.doc)) { chooser(); return; }
    const outline = layer.querySelector('.tour-outline'); const el = target();
    outline.hidden = !el;
    if (el) { const r = el.getBoundingClientRect(); Object.assign(outline.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` }); }
    const done = isDone(step());
    const card = layer.querySelector('.tour-card');
    if (card.dataset.here !== String(here()) || (card.dataset.done === 'true') !== done) draw();
  }

  /** The list of the lessons. */
  function chooser() {
    open(); lesson = null; place = null;
    layer.querySelector('.tour-outline').hidden = true;
    const over = finished();
    const card = layer.querySelector('.tour-card');
    card.className = 'tour-card tour-list'; card.setAttribute('aria-label', t('cmd.tutorial'));
    card.innerHTML = `<header class="tour-head">${icon('tutorial')}<strong class="grow">${escapeHtml(t('cmd.tutorial'))}</strong>${button('close', 'close', t('tour.close'), 'icon-button', true)}</header>
      <p class="tour-lead">${escapeHtml(t('tour.lead'))}</p>
      <div class="tour-courses">${COURSES.map((c) => `<button class="tour-course" data-tour="start" data-value="${c.id}"><span class="tour-course-icon">${icon(c.icon)}</span><span class="tour-course-text"><strong>${escapeHtml(t(`tour.${c.id}`))}</strong><span>${escapeHtml(t(`tour.${c.id}.about`))}</span></span><span class="tour-count">${over.includes(c.id) ? `${icon('check')}${escapeHtml(t('tour.finished'))}` : escapeHtml(t('tour.steps', { n: c.steps.length }))}</span></button>`).join('')}</div>
      <footer class="tour-foot">${button('guide', 'userGuide', t('tour.guide'))}<span class="grow"></span>${button('close', 'close', t('tour.close'))}</footer>`;
    settle();
  }

  const button = (act, glyph, label, cls = 'button', bare = false, off = false) => `<button class="${cls}" data-tour="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}${bare ? '' : `<span>${escapeHtml(label)}</span>`}</button>`;

  /** The card of the step. */
  function draw() {
    const { course, index } = lesson; const s = step(); const key = `tour.${course.id}.${s.id}`;
    const done = isDone(s); const last = index === course.steps.length - 1;
    const card = layer.querySelector('.tour-card');
    card.className = `tour-card ${done ? 'is-done' : ''}`; card.dataset.done = String(done); card.dataset.here = String(here());
    card.setAttribute('aria-label', t(`${key}.title`));
    const lines = t(`${key}.do`, null, '').split('\n').filter(Boolean);
    const tip = t(`${key}.tip`, null, '');
    const foot = here()
      ? `${s.act ? button('act', 'play', t('tour.act'), 'button', false, done || busy) : ''}${s.open ? button('open', 'pointer', t('tour.open')) : ''}`
      : button('back', 'undo', t('tour.back'));
    card.innerHTML = `<header class="tour-head">${icon(course.icon)}<strong class="grow">${escapeHtml(t(`tour.${course.id}`))}</strong><span class="tour-chapter">${index + 1} / ${course.steps.length}</span>${button('list', 'tutorial', t('tour.list'), 'icon-button', true)}${button('close', 'close', t('tour.close'), 'icon-button', true)}</header>
      <div class="tour-progress"><i style="width:${((index + 1) / course.steps.length) * 100}%"></i></div>
      <h3>${escapeHtml(t(`${key}.title`))}</h3>
      <p>${rich(t(`${key}.why`))}</p>
      ${here() ? `<ol class="tour-do">${lines.map((x) => `<li>${rich(x)}</li>`).join('')}</ol>${tip ? `<p class="tour-tip">${icon('info')}<span>${rich(tip)}</span></p>` : ''}` : `<p class="tour-tip">${icon('info')}<span>${escapeHtml(t('tour.away'))}</span></p>`}
      ${s.done && here() ? `<p class="tour-state">${icon(done ? 'check' : 'clock')}<span>${escapeHtml(t(done ? 'tour.done' : 'tour.todo'))}</span></p>` : ''}
      <footer class="tour-foot"><select data-tour-step title="${escapeHtml(t('tour.step'))}" aria-label="${escapeHtml(t('tour.step'))}">${course.steps.map((x, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${i + 1}. ${escapeHtml(t(`tour.${course.id}.${x.id}.title`))}</option>`).join('')}</select>${foot}<span class="grow"></span>
      ${button('prev', 'chevronLeft', t('tour.prev'), 'button', true, index === 0)}${last ? button('finish', 'check', t('tour.finish'), 'button primary') : button('next', 'chevronRight', t(done || !s.done ? 'tour.next' : 'tour.skip'), `button ${done || !s.done ? 'primary' : ''}`)}</footer>`;
    settle();
  }

  function show(index) { lesson.index = Math.max(0, Math.min(index, lesson.course.steps.length - 1)); draw(); look(); }

  /** Opens a new practice document and its first step. */
  async function start(id) {
    const course = COURSES.find((c) => c.id === id);
    if (!course) return;
    if (id === 'pdf') {
      const file = `practice.${getLanguage()}.pdf`;
      const response = await fetch(new URL(`../../doc/practice/${file}`, import.meta.url));
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      await more.openBytes(`${t('tour.practice')}.pdf`, new Uint8Array(await response.arrayBuffer()));
    } else await more.newOffice(id);
    open();
    const doc = more.activeDoc();
    lesson = { course, index: 0, doc, seen: new Set(), base: {} };
    lesson.base = { theme: ctx().themeOf(), pages: doc.editor?.doc?.pages?.length ?? 0 };
    place = null;
    await wait(150);
    if (lesson) show(0);
  }

  /** Does the step for the reader; what earlier steps should have left there is made first. */
  async function act() {
    const c = ctx(); const mine = lesson;
    for (const s of mine.course.steps.slice(0, mine.index + 1)) {
      if (lesson !== mine || !here()) return;
      if (!s.act || isDone(s)) continue;
      await s.act(c);
      for (let i = 0; i < 20 && lesson === mine && !isDone(s); i += 1) await wait(100);
    }
  }

  async function press(what, value) {
    if (busy) return;
    busy = true;
    try {
      if (what === 'close') close();
      else if (what === 'list') chooser();
      else if (what === 'guide') more.readGuide();
      else if (what === 'start') await start(value);
      else if (what === 'prev') show(lesson.index - 1);
      else if (what === 'next') show(lesson.index + 1);
      else if (what === 'finish') { localStorage.setItem(DONE_KEY, JSON.stringify([...new Set([...finished(), lesson.course.id])])); chooser(); }
      else if (what === 'back') await more.activate(lesson.doc);
      else if (what === 'act') await act();
      else if (what === 'open') { await step().prep?.(ctx()); app.run(step().open); }
    } catch (error) { app.notify('error', String(error?.message ?? error)); }
    busy = false;
    if (layer && lesson) { draw(); look(); }
  }

  return { chooser, start, close, press, state: () => (lesson ? { course: lesson.course.id, index: lesson.index, step: step().id, done: isDone(step()) } : null) };
}
