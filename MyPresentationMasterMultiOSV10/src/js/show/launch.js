// Starting a slide show from the main window.
// Desktop: the audience window (show.html, full screen on the chosen display) and, if wanted,
// the presenter view (presenter.html) are opened by Rust (show_open); they ask for the deck
// with 'show-hello' and get it as 'show-load'. Web: the show runs over the page (full screen),
// the presenter view in a pop-up window over a BroadcastChannel.
// Reading View and "Browsed by an individual (window)" run inside the main window with a
// navigation bar. Set Up Show (doc.settings) decides the type, slides / custom show, looping,
// narration, animation and timings. showBus re-emits every show's state for Present Online.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { bytesToBase64, Emitter } from '../core/util.js';
import { usedMedia } from '../io/document.js';
import * as P from '../io/platform.js';
import { ShowEngine } from './engine.js';
import { dfShowOptions } from '../designfile/showExtras.js';   // package designfile
import { showOrder } from './customShows.js';
import { showStrokesToInk } from '../draw/inkGeom.js';
import { inkPrefs } from './inkTools.js';   // package draw: kept show ink becomes ink objects
import { makeElement } from '../core/model.js';
import { showMenuItems } from './showMenu.js';
import { confirmBox, toast } from '../editor/dialogs.js';
import { attachNarration, ttsShowLabels } from '../tts/narration.js';   // package tts: show narration
import { attachShowRemote, runRemoteAction } from './remote.js';   // package remote: presenter remotes (USB pointers)

let active = null;     // { kind: 'desktop'|'inline', engine?, opts }
let wired = false;
/** 'state' / 'ink' / 'start' / 'end' of whichever show runs (inline or audience window). */
export const showBus = new Emitter();

/** Every label the show windows need (they have no string table of their own). */
export function showLabels() {
  const keys = {};
  for (const k of ['next', 'prev', 'goto', 'firstLast', 'navigator', 'zoom', 'black', 'white', 'pen', 'highlighter', 'eraser', 'laser', 'arrow', 'eraseAll', 'inkVisible', 'hidden', 'subtitles', 'help', 'end']) keys[k] = t(`showkey.${k}`);
  return {
    end: t('show.end'), next: t('show.next'), prev: t('show.prev'), exit: t('show.exit'), lastViewed: t('show.lastViewed'), goto: t('show.goto'),
    customShows: t('show.customShows'), navigator: t('show.navigator'), zoomIn: t('show.zoomIn'), zoomOut: t('show.zoomOut'), pointer: t('show.pointer'),
    laser: t('show.laser'), pen: t('show.pen'), highlighter: t('show.highlighter'), eraser: t('show.eraser'), arrow: t('show.arrow'), inkColor: t('show.inkColor'),
    highlighterColor: t('show.highlighterColor'), clearInk: t('show.clearInk'), showInk: t('show.showInk'), screen: t('show.screen'), black: t('show.black'), white: t('show.white'),
    subtitles: t('show.subtitles'), help: t('show.help'), close: t('btn.close'), slide: t('show.slide'), hiddenMark: t('show.hiddenMark'), keys,
    subsUnavailable: t('show.subsUnavailable'), subsDenied: t('show.subsDenied'),
    more: t('show.more'), customColor: t('show.customColor'), arrowOptions: t('show.arrowOptions'), pointerShape: t('show.pointerShape'),
    ...ttsShowLabels(t),   // package tts
    ptr_auto: t('show.ptr.auto'), ptr_visible: t('show.ptr.visible'), ptr_hidden: t('show.ptr.hidden'), shape_arrow: t('show.shape.arrow'), shape_dot: t('show.shape.dot'), shape_crosshair: t('show.shape.crosshair'), shape_hand: t('show.shape.hand'),
  };
}

/** Engine options from Set Up Show + the app settings + this start's options. */
export function showOptions(doc, opts = {}) {
  const s = doc.settings || {};
  const type = opts.reading ? 'window' : (s.showType || (s.kiosk ? 'kiosk' : 'speaker'));
  const order = opts.single ? null : showOrder(doc, { customShow: opts.customShow, range: opts.customShow ? null : s.range });
  const labels = showLabels();
  const sub = settings.get('subtitles') || {};
  const ink = inkPrefs(settings);   // Settings › Slide Show: pointer & ink tools
  const df = dfShowOptions(doc);
  return {
    laserColor: s.laserColor || ink.laserColor, penColor: s.penColor || ink.penColor, highlighterColor: s.highlighterColor || ink.hlColor,
    penWidth: ink.penWidth, hlWidth: ink.hlWidth, hlOpacity: ink.hlOpacity, laserSize: ink.laserSize, laserTrail: ink.laserTrail, pointerShape: ink.pointerShape, defaultTool: ink.defaultTool,
    endBlack: settings.get('endBlack'), kiosk: type === 'kiosk', loop: !!s.loop || type === 'kiosk', windowed: type === 'window',
    noNarration: !!s.noNarration, noAnimation: !!s.noAnimation, useTimings: s.useTimings !== false, kioskIdle: s.kioskIdle || 300,
    order, labels,
    subtitles: { spoken: sub.spoken || (document.documentElement.lang === 'en' ? 'en-US' : 'ko-KR'), target: sub.target || 'same', position: sub.position || 'bottom', size: sub.size || 30, engine: sub.engine || 'auto', endpoint: sub.endpointUrl ? { url: sub.endpointUrl, key: sub.endpointKey || '', model: sub.endpointModel || '' } : null, labels: { unavailable: labels.subsUnavailable, denied: labels.subsDenied } },
    autoSubtitles: !!sub.always,
    remote: settings.get('remote') || null,   // package remote: Settings › Presenter Remote
    ...df,   // package designfile: pointer, Links Only, exit password, labels
    pointer: df.pointer && df.pointer !== 'auto' ? df.pointer : ink.pointer,   // the deck's Arrow Options win over the app default
  };
}

function payload(opts) {
  const doc = store.doc;
  const media = [];
  for (const id of usedMedia(doc)) {
    const m = store.media.get(id);
    if (m) media.push({ id, mime: m.mime, b64: bytesToBase64(m.data) });
  }
  const o = showOptions(doc, opts);
  let from = opts.from || 0;
  if (o.order && !o.order.includes(from)) from = o.order[0];
  return {
    doc, media, from, rehearse: !!opts.rehearse, single: !!opts.single,
    opts: { ...o, autoplay: !!opts.single, playFrom: opts.playFrom || 0, previewTransition: !!opts.previewTransition }, labels: o.labels, lang: document.documentElement.lang,
    theme: (settings.get('uiTheme') === 'system' ? document.documentElement.getAttribute('data-theme') : settings.get('uiTheme')),   // 'system' resolved to the theme shown
  };
}

export async function startShow(opts = {}) {
  if (!store.doc) return;
  const { canvas } = await import('../editor/canvas.js');
  if (canvas.editing) canvas.endEdit();
  const type = opts.reading ? 'window' : (store.doc.settings.showType || 'speaker');
  const presenter = type === 'speaker' && (opts.presenter ?? (store.doc.settings.usePresenter !== false && settings.get('presenter') && (await P.listMonitors()).length > 1));
  if (P.isDesktop && !opts.single && type !== 'window') {
    await wire();
    active = { kind: 'desktop', opts: { ...opts, presenter } };
    try {
      await P.invoke('show_open', { monitor: settings.get('showMonitor'), presenter: !!presenter, presenterMonitor: settings.get('presenterMonitor') });
      showBus.emit('start', { kind: 'desktop' });
    } catch (e) { active = null; toast(String(e.message || e), { kind: 'error' }); }
    return;
  }
  inlineShow({ ...opts, presenter, windowed: type === 'window' });
}

async function wire() {
  if (wired) return;
  wired = true;
  await P.listenEvent('show-hello', () => { if (active?.kind === 'desktop') P.emitEvent('show-load', payload(active.opts)); });
  await P.listenEvent('show-end', (p) => finish(p));
  await P.listenEvent('show-ended', () => finish(null));
  await P.listenEvent('show-link', (l) => openLink(l));
  await P.listenEvent('show-state', (s) => { if (active?.kind === 'desktop') showBus.emit('state', s); });
  await P.listenEvent('show-ink', (i) => { if (active?.kind === 'desktop') showBus.emit('ink', i); });
}

function openLink(l) {
  if (!l) return;
  if (l.kind === 'macro') { import('../macros/macroHost.js').then((m) => m.runFromShow(l.macro)).catch((e) => toast(String(e?.message || e), { kind: 'error' })); return; }   // package macros
  if (l.kind === 'file' && /\.(spch|myspeech|pptx|ppsx|potx|odp|ppt)$/i.test(l.path || '')) {   // package extras: a linked presentation opens in a new tab
    import('../extras/links.js').then((m) => m.openLinkedPresentation(l.path)).catch((e) => toast(String(e?.message || e), { kind: 'error' }));
    return;
  }
  if (l.kind === 'file' || l.kind === 'program') {
    if (!P.isDesktop) { toast(t('msg.desktopOnlyRun'), { kind: 'warn' }); return; }
    P.invoke('show_open_path', { path: l.path }).catch((e) => toast(String(e?.message || e), { kind: 'error' }));
    return;
  }
  if (l.url) P.openExternal(l.url);
}

async function finish(p) {
  const was = active;
  active = null;
  if (!was) return;
  showBus.emit('end', p);
  if (was.kind === 'desktop') { try { await P.invoke('show_close'); } catch { /* */ } }
  if (p?.index != null && store.doc?.slides[p.index]) store.goto(store.doc.slides[p.index].id);
  const ink = p?.ink ? Object.entries(p.ink).filter(([, v]) => v?.length) : [];
  const keepPref = inkPrefs(settings).keepInk;
  if (ink.length && !was.opts?.single && keepPref !== 'discard') {
    const keep = keepPref === 'keep' ? true : await confirmBox(t('show.keepInk'), { kind: 'info', buttons: [{ label: t('show.discardInk'), value: false, icon: 'trash' }, { label: t('show.keepInkBtn'), primary: true, value: true, icon: 'pen' }] });
    if (keep) store.change(t('show.keepInkBtn'), (doc) => { for (const [sid, strokes] of ink) { const s = doc.slides.find((x) => x.id === sid); if (s) s.elements.push(...showStrokesToInk(strokes).map((f) => makeElement('ink', f))); } });
  }
  if (was.opts?.rehearse && p?.timings) {
    const total = Object.values(p.timings).reduce((a, b) => a + b, 0);
    const { formatTime } = await import('../core/util.js');
    const ok = await confirmBox(t('show.rehearseDone', { time: formatTime(total) }), { kind: 'info', buttons: [{ label: t('btn.no'), value: false }, { label: t('btn.yes'), primary: true, value: true }] });
    if (ok) store.change(t('cmd.rehearse'), (doc) => { for (const s of doc.slides) if (p.timings[s.id]) s.transition.advance.after = Math.round(p.timings[s.id] * 10) / 10; });
  }
}

function inlineShow(opts) {
  // one show at a time: a show started while another runs in the page (Reading View, Play from Start with
  // Narration, a remote's start key…) ends that one first — otherwise its host, narration and remote keys
  // would stay behind with no way to close them (its stop() only acts while it is the active show)
  if (active?.kind === 'inline' && active.stop) active.stop();
  const host = document.createElement('div');
  host.id = 'inline-show';
  if (opts.windowed) host.classList.add('reading-view');
  document.body.appendChild(host);
  const p = payload(opts);
  const engine = new ShowEngine(host, store.doc, (id) => store.mediaUrl(id), { from: p.from, rehearse: p.rehearse, ...p.opts, labels: p.labels });
  if (!opts.single) attachNarration(engine);   // package tts: notes read aloud (also Reading View)
  active = { kind: 'inline', engine, opts };
  let presenterWin = null;
  // package designfile: the presenter pop-up opens before full screen — requestFullscreen uses up the click's user activation, after which the browser blocks window.open
  if (opts.presenter && !opts.single && !P.isDesktop) presenterWin = window.open('presenter.html', 'msm-presenter', 'width=1200,height=800');
  const stop = async () => {
    if (!active || active.engine !== engine) return;
    const res = { index: engine.index, timings: engine.timings, ink: Object.fromEntries(engine.ink) };
    engine.destroy();
    host.remove();
    if (!opts.windowed) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (P.isDesktop) window.__TAURI__.window.getCurrentWindow().setFullscreen(false).catch(() => {});
    }
    try { presenterWin?.close(); } catch { /* */ }
    unsub.forEach((u) => u && u());
    finish(res);
  };
  active.stop = stop;
  engine.on('exit', stop);
  if (!opts.single) attachShowRemote(engine, (c) => command(engine, c, stop));   // package remote
  engine.on('link', (l) => openLink(l));
  engine.on('menu', (e) => window.ContextMenu?.show(e.clientX, e.clientY, showMenuItems(engine, stop, p.labels)));
  if (opts.single) {
    // preview: play this slide's builds and transition once, then come back
    engine.on('state', (s) => { if (s.index === p.from && s.step + 1 >= s.steps && !engine.busy) setTimeout(() => { if (!engine.busy && engine.index === p.from && engine.step + 1 >= engine.steps.length) stop(); }, 1200); });
  }
  if (!opts.windowed) {
    if (P.isDesktop) window.__TAURI__.window.getCurrentWindow().setFullscreen(true).catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});   // package tts: the whole page, so the app menu / tooltips / dialogs stay above the show (not hidden behind a top-layer host)
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && active?.engine === engine && !P.isDesktop && document.body.contains(host)) stop(); }, { once: false });
  }
  if (p.opts.autoSubtitles) engine.toggleSubtitles(true);
  const unsub = [];
  engine.on('state', (s) => { P.emitEvent('show-state', s); showBus.emit('state', s); });
  engine.on('ink', (i) => { P.emitEvent('show-ink', i); showBus.emit('ink', i); });
  engine.on('prefs', (pr) => rememberInk(pr));
  showBus.emit('start', { kind: 'inline' });
  if (opts.presenter && !opts.single) {
    presenterWin ||= window.open('presenter.html', 'msm-presenter', 'width=1200,height=800');
    if (!presenterWin) toast(t('msg.presenterUnavailable'));
    P.listenEvent('show-hello', () => P.emitEvent('show-load', payload(opts))).then((u) => unsub.push(u));
    P.listenEvent('show-cmd', (c) => command(engine, c, stop)).then((u) => unsub.push(u));
  }
}

/** A command from the presenter view / phone remote / Live host. */
export function command(engine, c, stop) {
  if (!c) return;
  if (c.cmd === 'next') engine.next();
  else if (c.cmd === 'prev') engine.prev();
  else if (c.cmd === 'goto') engine.goto(c.index);
  else if (c.cmd === 'black') engine.setMode(engine.mode === 'black' ? null : 'black');
  else if (c.cmd === 'white') engine.setMode(engine.mode === 'white' ? null : 'white');
  else if (c.cmd === 'pen' || c.cmd === 'laser' || c.cmd === 'eraser' || c.cmd === 'highlighter') engine.setTool(c.cmd);
  else if (c.cmd === 'penColor') engine.setPenColor(c.color);
  else if (c.cmd === 'hlColor') engine.setHighlighterColor(c.color);
  else if (c.cmd === 'inkOption') engine.setInkOption(c.key, c.value);
  else if (c.cmd === 'stroke') engine.addStroke(c.stroke);
  else if (c.cmd === 'eraseAt') engine.eraseAt(c.p, 20, c.prev || null);
  else if (c.cmd === 'arrow') { if (engine.tool) engine.setTool(engine.tool); }
  else if (c.cmd === 'clearInk') engine.clearInk();
  else if (c.cmd === 'laserAt') engine.showLaser(c.p);
  else if (c.cmd === 'ink') engine.setInk(c.slide, c.strokes);
  else if (c.cmd === 'zoomAt') engine.zoomTo(c.p);
  else if (c.cmd === 'navigator') engine.toggleNavigator(c.on);
  else if (c.cmd === 'subtitles') engine.toggleSubtitles(c.on);
  else if (c.cmd === 'lastViewed') engine.followLink({ kind: 'lastViewed' });
  else if (c.cmd === 'customShow') engine.playCustomShow(c.id, true);
  else if (/^tts/.test(c.cmd || '')) engine.narrator?.command(c);   // package tts: tts, ttsPause, ttsRecord
  else if (c.cmd === 'narration') engine.media?.setNarration(c.on ?? !engine.media.narrationOn);   // media package
  else if (c.cmd === 'remote') runRemoteAction(engine, c.action, (x) => command(engine, x, stop));   // package remote: a remote button pressed in the presenter / main window
  else if (c.cmd === 'macroDoc' && c.doc) { if (c.media?.length) engine.addMedia?.(c.media); engine.doc = c.doc; engine.enter(Math.min(engine.index, c.doc.slides.length - 1), { transition: false, built: true }); }   // package macros: a macro changed the deck during the show
  else if (c.cmd === 'end') { const go = () => (engine.requestExit ? engine.requestExit(stop) : stop()); if (engine.narrator?.recording()) engine.narrator.finishRecording().then(go); else go(); }   // package tts: a live recording is saved first   // requestExit: package designfile (exit password)
}

/** Send a command to the running show (inline engine or the audience window). */
export function sendShowCommand(c) {
  if (!active) return false;
  if (active.kind === 'inline') command(active.engine, c, active.stop);
  else P.emitEvent('show-cmd', c);
  return true;
}

/** Pointer / ink changes made during a show are remembered (Settings › Slide Show). */
export function rememberInk(pr) { if (pr) settings.set('showInk', { ...(settings.get('showInk') || {}), ...pr }); }

export const showActive = () => !!active;
export const activeEngine = () => (active?.kind === 'inline' ? active.engine : null);
