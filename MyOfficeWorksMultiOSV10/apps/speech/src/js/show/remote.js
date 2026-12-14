// Package remote — a presenter remote ("USB pointer") drives a running show. The remote's buttons
// arrive as keys (show/remoteKeys.js maps them to actions; held buttons are debounced, the laser
// gesture is optional) and its pointer as mouse movement, clicks and wheel turns. Attached to the
// inline web show (launch.js), the desktop audience window (showPage.js) and the presenter view
// (presenter.js); the main window forwards keys to a desktop show (remoteEditor.js).
import { remoteConfig, RemoteInput } from './remoteKeys.js';

const inField = (e) => !!e.target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]');

/** Play / pause: the notes narration when it is on, else the slide's videos and sounds. */
export function pausePlayback(engine) {
  const n = engine.narrator;
  if (n?.on) { n.command({ cmd: 'ttsPause' }); return 'narration'; }
  const nodes = [...(engine.layer || engine.host)?.querySelectorAll?.('video, audio') || []];
  if (!nodes.length) return null;
  const playing = nodes.filter((v) => !v.paused);
  if (playing.length) { for (const v of playing) v.pause(); return 'paused'; }
  nodes[0].play?.()?.catch?.(() => {});
  return 'playing';
}

/**
 * Run a remote action on a show engine. send(c) is the show's command entry (launch.js command()
 * bound to the engine and its stop), so End keeps the exit password and saves a live recording.
 */
export function runRemoteAction(engine, action, send) {
  switch (action) {
    case 'next': if (engine.helpEl) engine.toggleHelp(false); send({ cmd: 'next' }); break;
    case 'prev': if (engine.helpEl) engine.toggleHelp(false); send({ cmd: 'prev' }); break;
    case 'black': send({ cmd: 'black' }); break;
    case 'white': send({ cmd: 'white' }); break;
    case 'laser': send({ cmd: 'laser' }); if (engine.tool === 'laser' && engine.lastPointer && engine.doc?.size) engine.showLaser({ x: engine.lastPointer.x / engine.doc.size.w, y: engine.lastPointer.y / engine.doc.size.h }); break;
    case 'pen': send({ cmd: 'pen' }); break;
    case 'eraseInk': send({ cmd: 'clearInk' }); break;
    case 'first': send({ cmd: 'goto', index: engine.order[0] }); break;
    case 'last': send({ cmd: 'goto', index: engine.order.at(-1) }); break;
    case 'pause': pausePlayback(engine); break;
    case 'start': case 'startCurrent': send({ cmd: 'end' }); break;   // the start / stop button ends a running show
    case 'end':
      // Esc semantics: close what is open first, then end
      if (engine.helpEl) engine.toggleHelp(false);
      else if (engine.navigatorEl) engine.toggleNavigator(false);
      else if (engine.zoomK > 1) engine.zoomBy(0);
      else if (engine.tool) engine.setTool(engine.tool);
      else send({ cmd: 'end' });
      break;
    default: break;
  }
}

/** Remote keys and wheel for a running show engine; returns detach (also run by engine.destroy). */
export function attachShowRemote(engine, send, win = window) {
  const cfg = remoteConfig(engine.opts.remote);
  if (!cfg.enabled) return () => {};
  const input = new RemoteInput(cfg, {
    run: (a) => { if (engine.host.isConnected) runRemoteAction(engine, a, send); },
    accept: (a, e) => {
      if (inField(e)) return false;
      if (engine.opts.live) return false;
      // an open menu or dialog keeps its keys (Esc closes it, not the show)
      if (win.ContextMenu?.isOpen?.() || win.document.querySelector('.dialog-overlay.visible, .show-tool-menu')) return false;
      if (engine.opts.kiosk || engine.opts.linksOnly) return a === 'end' || a === 'start' || a === 'startCurrent';
      if (engine.typed && /^(Enter|NumpadEnter|Backspace)$/.test(e.code || e.key)) return false;   // "number + Enter" goes to that slide
      return true;
    },
  });
  engine.remote = input;
  const onKey = (e) => {
    if (e.defaultPrevented) return;
    const r = input.keydown(e);
    if (!r?.handled) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (engine.opts.kiosk) engine.armIdle?.();
  };
  const onUp = (e) => { if (input.keyup(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  // a pointer's scroll wheel (air mice send bursts): one slide per repeat window
  const onWheel = (e) => {
    if (e.ctrlKey || !engine.host.contains(e.target) || engine.navigatorEl || e.target.closest?.('.show-overlay')) return;
    if (!input.wheel()) e.stopPropagation();
  };
  win.addEventListener('keydown', onKey, true);
  // a key event aimed at the window itself reaches its listeners in the order they were added:
  // the engine's own key handler goes after this one, so a remote key is handled once
  if (engine._key) { win.removeEventListener('keydown', engine._key); win.addEventListener('keydown', engine._key); }
  win.addEventListener('keyup', onUp, true);
  win.addEventListener('wheel', onWheel, { capture: true, passive: true });
  let done = false;
  const detach = () => {
    if (done) return;
    done = true;
    input.reset();
    win.removeEventListener('keydown', onKey, true);
    win.removeEventListener('keyup', onUp, true);
    win.removeEventListener('wheel', onWheel, { capture: true });
  };
  const destroy = engine.destroy.bind(engine);
  engine.destroy = () => { detach(); destroy(); };
  return detach;
}

/**
 * The presenter view: remote keys become 'remote' commands for the audience window.
 * cfg = the show's remote settings; cmd(name, extra) sends a show command; typing() = digits typed.
 */
export function attachPresenterRemote(cfg0, cmd, { typing = () => false, overlayOpen = () => false, win = window } = {}) {
  const cfg = remoteConfig(cfg0);
  if (!cfg.enabled) return () => {};
  const input = new RemoteInput(cfg, {
    run: (a) => cmd('remote', { action: a }),
    accept: (a, e) => !inField(e) && !(typing() && /^(Enter|NumpadEnter|Backspace)$/.test(e.code || e.key)) && !(a === 'end' && overlayOpen()),
  });
  // (an event aimed at the window itself would reach the view's own key map first: leave those to it)
  const onKey = (e) => { if (e.defaultPrevented || e.target === win) return; const r = input.keydown(e); if (r?.handled) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const onUp = (e) => { if (input.keyup(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  win.addEventListener('keydown', onKey, true);
  win.addEventListener('keyup', onUp, true);
  return () => { input.reset(); win.removeEventListener('keydown', onKey, true); win.removeEventListener('keyup', onUp, true); };
}
