// Tutorial: a guided tour that runs the real app, chapter by chapter — the start page, a request (URL bar, send,
// params, headers, body, authorization, scripts), the response, the sidebar (collections, environments, history),
// the environment picker, the right panel's code snippet, the console, the Collection Runner, the tools on the
// toolbar and the settings. The tour works in a request tab of its own (closed at the end; the tabs the user had are
// kept) and never sends anything: the response it shows is an example, so it works offline. While it runs, popups
// open inside the main window (so a screen recording shows them). A card at the bottom right shows the step with
// previous / next, auto play, a chapter list and exit; the part of the window the step is about is outlined.
// The step texts are in tutorial-texts.js (tutorial.<id>.title / .text, tutorial.chapter.<chapter>).
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import './tutorial-texts.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = (selector) => document.querySelector(selector);
async function until(test, timeout = 6000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    try { if (await test()) return true; } catch { /* not yet */ }
    await sleep(60);
  }
  return false;
}
const ko = () => getLanguage() !== 'en';

export const CHAPTERS = ['start', 'request', 'response', 'organize', 'tools', 'finish'];

/** The tour's own request: POST to Postman Echo with a query, a header, a JSON body and a test. */
const TOUR_URL = 'https://postman-echo.com/post?hello=world';
const TOUR_TEST = [
  'pm.test("Status code is 200", function () {',
  '    pm.response.to.have.status(200);',
  '});',
  'pm.test("Echoes the name", function () {',
  '    pm.expect(pm.response.json().json.name).to.eql("MyPostMaster");',
  '});',
];

/** The tour's request tab (made once, reused by every step), active and mounted; the part shown when asked. */
async function tourRequest(a, part = null) {
  const app = a.app;
  let tab = app.state.tabs.find((x) => x.tourTab);
  if (!tab) {
    tab = app.newRequestTab('http', { url: TOUR_URL, method: 'POST', name: t('tutorial.requestName') });
    tab.tourTab = true;
    const req = tab.draft.request;
    req.header = [{ key: 'X-Tutorial', value: 'MyPostMaster' }];
    req.body = { mode: 'raw', raw: '{\n  "name": "MyPostMaster",\n  "id": "{{$randomInt}}"\n}', options: { raw: { language: 'json' } } };
    tab.draft.event = [{ listen: 'test', script: { type: 'text/javascript', exec: TOUR_TEST } }];
    app.remountTab(tab);
  } else if (app.state.activeId !== tab.id) app.activateTab(tab.id);
  if (app.state.showStart) app.showStartPage(false);
  await until(() => tab.pane?.querySelector('.rq-parts [data-rq-part]'));
  if (part && tab.part !== part) { tab.pane.querySelector(`[data-rq-part="${part}"]`)?.click(); await sleep(120); }
  return tab;
}

/** An example response for the tour's request (the tour sends nothing: it works offline and changes no history). */
function exampleResult(tab) {
  const body = JSON.stringify({ args: { hello: 'world' }, data: { name: 'MyPostMaster', id: 407 }, headers: { host: 'postman-echo.com', 'content-type': 'application/json', 'x-tutorial': 'MyPostMaster' }, json: { name: 'MyPostMaster', id: 407 }, url: TOUR_URL }, null, 2);
  const bytes = new TextEncoder().encode(body);
  const headers = [['Date', new Date().toUTCString()], ['Content-Type', 'application/json; charset=utf-8'], ['Content-Length', String(bytes.length)], ['Connection', 'keep-alive'], ['ETag', 'W/"1b4-tutorial"']];
  const timings = { dns: 4, tcp: 18, tls: 31, request: 1, firstByte: 142, download: 3, total: 199 };
  return {
    response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers, text: body, bytes, size: { headers: 186, body: bytes.length }, time: 199, timings, setCookies: [], url: TOUR_URL, redirects: [],
      request: { method: 'POST', url: TOUR_URL, headers: [['X-Tutorial', 'MyPostMaster'], ['Content-Type', 'application/json'], ['User-Agent', 'MyPostMaster/1.0']], httpVersion: 'HTTP/1.1', bodyText: tab.draft.request.body.raw } },
    tests: [{ name: 'Status code is 200', passed: true, skipped: false, error: null }, { name: 'Echoes the name', passed: true, skipped: false, error: null }],
    error: null, example: true,
  };
}

/** The tour's request with its example response drawn (the response part `part`). */
async function withResponse(a, part = 'body') {
  const tab = await tourRequest(a);
  if (!tab.result) tab.result = exampleResult(tab);
  tab.respView = { ...(tab.respView ?? { mode: 'pretty', format: 'auto', wrap: true, filter: '', tests: 'all' }), part };
  tab.view?.response?.draw();
  await until(() => tab.pane.querySelector('.resp-parts'));
  return tab;
}

/** The first collection of the workspace (the samples on a first start), or null. */
const firstCollection = (a) => a.app.workspace.state.collections[0] ?? null;

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in
 * the state the step shows; `dwell`: how long auto play stays (ms).
 */
const PANE = '.tab-pane:not([hidden])';
export const STEPS = [
  // ── the start page
  { id: 'welcome', chapter: 'start', target: '.start-hero', run: (a) => a.start() },
  { id: 'actions', chapter: 'start', target: '.start-card.actions', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card.samples', run: (a) => a.start() },
  { id: 'toolsCard', chapter: 'start', target: '.start-card.tools', run: (a) => a.start() },
  // ── a request
  { id: 'newRequest', chapter: 'request', target: '[data-command="newRequest"]', run: async (a) => { await a.closeMenus(); await tourRequest(a); } },
  { id: 'urlBar', chapter: 'request', target: `${PANE} .rq-bar`, dwell: 6000, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'params'); } },
  { id: 'params', chapter: 'request', target: `${PANE} .rq-config`, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'params'); } },
  { id: 'headers', chapter: 'request', target: `${PANE} .rq-config`, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'headers'); } },
  { id: 'body', chapter: 'request', target: `${PANE} .rq-config`, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'body'); } },
  { id: 'auth', chapter: 'request', target: `${PANE} .rq-config`, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'auth'); } },
  { id: 'scripts', chapter: 'request', target: `${PANE} .rq-config`, dwell: 6000, run: async (a) => { await a.closeMenus(); const tab = await tourRequest(a, 'scripts'); tab.pane.querySelector('[data-rq-script="test"]')?.click(); await sleep(120); } },
  { id: 'send', chapter: 'request', target: `${PANE} .rq-send`, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'body'); } },
  // ── the response
  { id: 'response', chapter: 'response', target: `${PANE} .rq-response`, dwell: 6000, run: async (a) => { await a.closeMenus(); await tourRequest(a, 'body'); await withResponse(a, 'body'); } },
  { id: 'testResults', chapter: 'response', target: `${PANE} .rq-response`, run: async (a) => { await a.closeMenus(); await withResponse(a, 'tests'); } },
  { id: 'timeline', chapter: 'response', target: `${PANE} .rq-response`, run: async (a) => { await a.closeMenus(); await withResponse(a, 'timeline'); } },
  // ── organizing: sidebar, environments, history
  { id: 'collections', chapter: 'organize', target: '#left-panel', dwell: 6000, run: async (a) => { await a.closeMenus(); await withResponse(a, 'body'); a.app.updateSettings({ showLeftPanel: true, sidebarSection: 'collections' }); } },
  { id: 'save', chapter: 'organize', target: `${PANE} [data-rq-save]`, run: async (a) => { await a.closeMenus(); await tourRequest(a); } },
  { id: 'environments', chapter: 'organize', target: '#left-panel', run: async (a) => { await a.closeMenus(); await tourRequest(a); a.app.updateSettings({ showLeftPanel: true, sidebarSection: 'environments' }); } },
  { id: 'envPicker', chapter: 'organize', target: '[data-env-picker]', run: async (a) => { await a.closeMenus(); await tourRequest(a); } },
  { id: 'history', chapter: 'organize', target: '#left-panel', run: async (a) => { await a.closeMenus(); await tourRequest(a); a.app.updateSettings({ showLeftPanel: true, sidebarSection: 'history' }); } },
  // ── tools
  { id: 'code', chapter: 'tools', target: '#right-panel', dwell: 6000, run: async (a) => { await a.closeMenus(); a.app.updateSettings({ sidebarSection: 'collections' }); await tourRequest(a); a.app.setRightTab('code'); await until(() => q('#right-panel .right-body *')); } },
  { id: 'console', chapter: 'tools', target: '#bottom-panel', run: async (a) => { await a.closeMenus(); await withResponse(a, 'body'); a.app.setBottomTab('console'); } },
  {
    id: 'runner', chapter: 'tools', target: '#doc-stack', dwell: 6000,
    async run(a) {
      await a.closeMenus();
      const c = firstCollection(a);
      if (c) a.app.services.openRunner({ collectionId: c.info._postman_id }); else await tourRequest(a);
      if (a.app.state.showStart) a.app.showStartPage(false);
    },
  },
  { id: 'toolbar', chapter: 'tools', target: '#toolbar .toolbar-left', run: async (a) => { await a.closeMenus(); await tourRequest(a); } },
  { id: 'envWindow', chapter: 'tools', target: '.web-popup-environments', async run(a) { await a.closeMenus(); await tourRequest(a); await a.popup(() => a.app.openTool('environments'), 'environments'); } },
  { id: 'mocks', chapter: 'tools', target: '#left-panel', run: async (a) => { await a.closeMenus(); await tourRequest(a); a.app.updateSettings({ showLeftPanel: true, sidebarSection: 'mocks' }); } },
  // ── finish
  { id: 'theme', chapter: 'finish', target: '[data-command="theme"]', run: async (a) => { await a.closeMenus(); a.app.updateSettings({ sidebarSection: 'collections' }); } },
  { id: 'language', chapter: 'finish', target: '[data-command="language"]', run: (a) => a.closeMenus() },
  { id: 'settings', chapter: 'finish', target: '.web-popup-settings', async run(a) { await a.closeMenus(); await a.popup(() => a.app.popups.open('settings', { tab: 'general' }), 'settings'); } },
  { id: 'finish', chapter: 'finish', target: '[data-command="tutorial"]', async run(a) { await a.closeMenus(); } },
];

export class Tutorial {
  constructor(app, layer) {
    this.app = app;
    this.layer = layer;
    this.index = 0;
    this.active = false;
    this.busy = false;
    this.autoplay = false;
    this.timer = null;
    this.card = { right: 18, bottom: 34 };
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    return {
      app,
      async start() { await tutorial.closeAll(); app.showStartPage(true); await sleep(250); },
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
      ko,
    };
  }

  stopPresentation() {}

  async closeAll() {
    await this.app.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup')) el.remove();
    for (const el of document.querySelectorAll('.web-popup-shield')) el.remove();
    this.app.popups.frames.clear();
  }

  async start({ autoplay = false, index = 0 } = {}) {
    if (this.active) { this.go(index); return; }
    this.active = true;
    this.autoplay = autoplay;
    // Remember what the tour changes, to put it back at the end.
    this.saved = { ...this.app.settings() };
    this.savedDoc = this.app.takeDoc();
    this.savedStart = this.app.state.showStart;
    this.doc = null;
    this.app.popups.inline = true;
    await this.closeAll();
    this.layer.classList.add('active');
    this.go(index);
  }

  async stop() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.active = false;
    this.autoplay = false;
    await this.closeAll();
    this.app.popups.inline = false;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    this.app.closeDocFrames?.();
    this.app.setTool?.('select');
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    await this.app.putDoc(this.savedDoc ?? null);
    this.doc = null;
    if (!this.savedDoc || this.savedStart) this.app.showStartPage(true);
    this.app.notify('success', t('tutorial.ended'));
  }

  next() { if (this.index < STEPS.length - 1) this.go(this.index + 1); else this.stop(); }
  prev() { if (this.index > 0) this.go(this.index - 1); }

  async go(index) {
    clearTimeout(this.timer);
    this.index = Math.max(0, Math.min(STEPS.length - 1, index));
    const step = STEPS[this.index];
    this.busy = true;
    this.draw(step);
    try {
      await step.run(this.helpers());
    } catch (error) {
      console.error('tutorial step', step.id, error);
    }
    await sleep(350);
    if (!this.active || STEPS[this.index] !== step) return;
    this.busy = false;
    this.draw(step);
    if (this.autoplay) {
      this.timer = setTimeout(() => {
        if (!this.active || !this.autoplay) return;
        if (this.index < STEPS.length - 1) this.next();
      }, step.dwell ?? 4200);
    }
  }

  /** The card and the outline of the step's target. */
  draw(step) {
    const chapter = step.chapter;
    const chapterSteps = STEPS.filter((s) => s.chapter === chapter);
    const target = q(step.target);
    let outline = '';
    if (target) {
      // 4 px around the target, but always inside the window: a target at an edge (the workspace, a side
      // panel, the start page) would otherwise have part of the outline outside it.
      const r = target.getBoundingClientRect();
      // Every edge is clamped, so a target scrolled out of a narrow window still gets a small outline at the edge.
      const M = 4; const MIN = 12;
      const clamp = (value, max) => Math.min(Math.max(value, M), max - M);
      let left = clamp(r.left - 4, window.innerWidth); let top = clamp(r.top - 4, window.innerHeight);
      const right = clamp(r.right + 4, window.innerWidth); const bottom = clamp(r.bottom + 4, window.innerHeight);
      left = Math.min(left, right - MIN); top = Math.min(top, bottom - MIN);
      outline = `<div class="tour-outline" style="left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px"></div>`;
    }
    this.layer.innerHTML = `${outline}
      <div class="tour-card" role="dialog" aria-label="${escapeHtml(t('tutorial.title'))}" style="right:${this.card.right}px;bottom:${this.card.bottom}px">
        <div class="tour-head" data-tour-drag title="${escapeHtml(t('tutorial.drag'))}">${icon('tutorial')}<b>${escapeHtml(t('tutorial.title'))}</b>
          <span class="tour-chapter">${escapeHtml(t(`tutorial.chapter.${chapter}`))} · ${chapterSteps.indexOf(step) + 1}/${chapterSteps.length}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="stop" title="${escapeHtml(t('tutorial.stop'))}" aria-label="${escapeHtml(t('tutorial.stop'))}">${icon('close')}</button></div>
        <div class="tour-progress"><i style="width:${((this.index + 1) / STEPS.length) * 100}%"></i></div>
        <h3>${escapeHtml(t(`tutorial.${step.id}.title`))}</h3>
        <p>${escapeHtml(t(`tutorial.${step.id}.text`))}</p>
        <div class="tour-foot">
          <select data-icon="tutorial" data-tour-chapter title="${escapeHtml(t('tutorial.chapters'))}" aria-label="${escapeHtml(t('tutorial.chapters'))}">${CHAPTERS.map((id) => `<option value="${id}" ${id === chapter ? 'selected' : ''}>${escapeHtml(t(`tutorial.chapter.${id}`))}</option>`).join('')}</select>
          <span class="tour-count">${this.index + 1} / ${STEPS.length}${this.busy ? ' …' : ''}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="prev" title="${escapeHtml(t('tutorial.prev'))}" aria-label="${escapeHtml(t('tutorial.prev'))}" ${this.index === 0 ? 'disabled' : ''}>${icon('stepBack')}</button>
          <button class="icon-button ${this.autoplay ? 'active' : ''}" data-tour="play" title="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}" aria-label="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}">${icon(this.autoplay ? 'pause' : 'play')}</button>
          <button class="button primary small" data-tour="next" title="${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}">${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}${icon('stepForward')}</button>
        </div>
      </div>`;
    this.layer.onclick = (event) => {
      const button = event.target.closest('[data-tour]');
      if (!button || button.disabled) return;
      const actionName = button.dataset.tour;
      if (actionName === 'next') this.next();
      else if (actionName === 'prev') this.prev();
      else if (actionName === 'stop') this.stop();
      else if (actionName === 'play') { this.autoplay = !this.autoplay; if (this.autoplay && !this.busy) this.next(); else this.draw(STEPS[this.index]); }
    };
    this.layer.onchange = (event) => {
      if (event.target.matches('[data-tour-chapter]')) this.go(STEPS.findIndex((s) => s.chapter === event.target.value));
    };
    this.layer.onpointerdown = (event) => {
      if (!event.target.closest('[data-tour-drag]') || event.target.closest('button')) return;
      const { right, bottom } = this.card;
      const card = this.layer.querySelector('.tour-card');
      pointerDrag(event, {
        move: (dx, dy) => { this.card = { right: Math.max(0, right - dx), bottom: Math.max(0, bottom - dy) }; card.style.right = `${this.card.right}px`; card.style.bottom = `${this.card.bottom}px`; },
      });
    };
  }
}

