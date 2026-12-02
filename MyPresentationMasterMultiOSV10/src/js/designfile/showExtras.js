// package designfile — slide show extras: Arrow Options (pointer automatic / visible / hidden) and the
// laser colour, Keynote "Links Only" presentations, Keynote "Require password to exit show", the
// ready-to-advance state for the presenter display, Keynote image galleries in the show, the Reading
// View bar (menu, view buttons, full screen), and Swap Displays.
import { t } from '../core/i18n.js';

const LASER_COLORS = ['#ff2a2a', '#22c55e', '#2563eb', '#f59e0b', '#a855f7', '#ffffff'];

/** sha-256 (hex) of salt + password. */
export async function hashPassword(pw, salt) {
  const data = new TextEncoder().encode(`${salt}:${pw}`);
  const d = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function makeExitPassword(pw) {
  if (!pw) return null;
  const salt = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { salt, hash: await hashPassword(pw, salt) };
}

/** Engine options from doc.settings (called by show/launch.js showOptions in the main window). */
export function dfShowOptions(doc) {
  const s = doc?.settings || {};
  return {
    pointer: ['auto', 'visible', 'hidden'].includes(s.pointer) ? s.pointer : 'auto',
    linksOnly: !!s.linksOnly,
    exitPassword: s.exitPassword && s.exitPassword.hash ? { salt: s.exitPassword.salt, hash: s.exitPassword.hash } : null,
    dfLabels: {
      arrowOptions: t('df.arrowOptions'), auto: t('df.ptrAuto'), visible: t('df.ptrVisible'), hidden: t('df.ptrHidden'), laserColor: t('set.laserColor'),
      password: t('df.exitPw'), passwordAsk: t('df.exitPwAsk'), wrong: t('df.exitPwWrong'), ok: t('btn.ok'), cancel: t('btn.cancel'),
      menu: t('df.rvMenu'), normal: t('cmd.viewNormal'), sorter: t('cmd.viewSorter'), slideShow: t('cmd.playCurrent'), fullScreen: t('df.rvFull'), copy: t('cmd.copy'), print: t('cmd.print'), edit: t('df.rvEdit'),
      galleryPrev: t('df.galPrev'), galleryNext: t('df.galNext'),
    },
  };
}
const DL = (engine) => engine.opts.dfLabels || {};

/** Right-click › Pointer Options rows added by this package. */
export function dfPointerItems(engine) {
  const L = DL(engine);
  const svg = (c) => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="${c}" stroke="#0006"/></svg>`;
  const arrow = '<svg viewBox="0 0 24 24"><path d="M5 3l13 7-6 1.5L9 18z" fill="#64748b"/></svg>';
  return [
    { separator: true },
    { label: L.arrowOptions || 'Arrow Options', icon: arrow, submenu: ['auto', 'visible', 'hidden'].map((m) => ({ label: L[m] || m, icon: arrow, checked: (engine.opts.pointer || 'auto') === m, action: () => setPointerMode(engine, m) })) },
    { label: L.laserColor || 'Laser Pointer Color', icon: svg(engine.opts.laserColor || '#ff2a2a'), submenu: LASER_COLORS.map((c) => ({ label: c, icon: svg(c), checked: engine.opts.laserColor === c, action: () => setLaserColor(engine, c) })) },
  ];
}
export function setPointerMode(engine, m) {
  // one implementation with the show toolbar's More › Arrow Options (show package): the engine stores the option
  // (and remembers it as a preference) and draws the cursor for the current pointer shape
  if (typeof engine.setInkOption === 'function') engine.setInkOption('pointer', m); else engine.opts.pointer = m;
  if (typeof engine.applyPointer === 'function') engine.applyPointer();
  else if (!engine.tool) engine.host.style.cursor = m === 'hidden' ? 'none' : '';
}
export function setLaserColor(engine, c) {
  engine.opts.laserColor = c;
  if (engine.laser) { engine.laser.style.background = c; engine.laser.style.boxShadow = `0 0 14px 6px ${c}aa`; }
}

/** Password box over the show; resolves true when the right password was typed. */
function askPassword(engine) {
  const L = DL(engine);
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'show-overlay df-exitpw';
    box.style.cssText = 'position:absolute;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;background:#0008';
    box.innerHTML = `<div style="background:#1f2329;color:#eee;border:1px solid #444;border-radius:10px;padding:18px 20px;min-width:320px;font:14px Segoe UI,Malgun Gothic,sans-serif;display:grid;gap:10px">
      <div style="font-weight:700">${L.password || 'Password'}</div><div>${L.passwordAsk || 'Type the password to end the slide show.'}</div>
      <input type="password" class="df-exitpw-in" style="height:28px;border-radius:6px;border:1px solid #555;background:#111;color:#fff;padding:0 8px">
      <div class="df-exitpw-msg" style="color:#f87171;min-height:16px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="df-exitpw-cancel" style="height:28px;border-radius:6px;border:1px solid #555;background:#2b3036;color:#fff;padding:0 12px">${L.cancel || 'Cancel'}</button><button type="button" class="df-exitpw-ok" style="height:28px;border-radius:6px;border:0;background:#2563eb;color:#fff;padding:0 14px">${L.ok || 'OK'}</button></div></div>`;
    const inp = box.querySelector('input');
    const done = (v) => { box.remove(); resolve(v); };
    const ok = async () => {
      const p = engine.opts.exitPassword;
      if (p && (await hashPassword(inp.value, p.salt)) === p.hash) done(true);
      else { box.querySelector('.df-exitpw-msg').textContent = L.wrong || 'Wrong password.'; inp.select(); }
    };
    for (const ev of ['pointerdown', 'click', 'wheel', 'contextmenu']) box.addEventListener(ev, (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(false); });
    box.querySelector('.df-exitpw-ok').addEventListener('click', ok);
    box.querySelector('.df-exitpw-cancel').addEventListener('click', () => done(false));
    engine.host.appendChild(box);
    setTimeout(() => inp.focus(), 30);
  });
}

/** Installs the hooks on a new ShowEngine (called from its constructor, before it builds). */
export function dfEngineHooks(engine) {
  const emit = engine.emit.bind(engine);
  engine._dfBusy = false;
  engine.emit = (ev, ...a) => {
    if (ev === 'exit' && engine.opts.exitPassword && !engine._dfExitOk) {
      if (engine._dfAsking) return;
      engine._dfAsking = true;
      askPassword(engine).then((ok) => { engine._dfAsking = false; if (ok) { engine._dfExitOk = true; emit('exit', ...a); } });
      return;
    }
    if (ev === 'state' && a[0] && typeof a[0] === 'object') a[0] = { ...a[0], ready: !engine._dfBusy && !engine.busy };
    emit(ev, ...a);
  };
  /** The context menu's End Show (and the presenter's) go through the password too. */
  engine.requestExit = (done) => {
    if (!engine.opts.exitPassword || engine._dfExitOk) { done(); return; }
    if (engine._dfAsking) return;
    engine._dfAsking = true;
    askPassword(engine).then((ok) => { engine._dfAsking = false; if (ok) { engine._dfExitOk = true; done(); } });
  };
  // ready-to-advance: busy while a transition or build runs
  for (const name of ['enter', 'runStep']) {
    const orig = engine[name];
    if (typeof orig !== 'function') continue;
    engine[name] = async function (...args) {
      engine._dfBusy = true;
      try { engine.emitState?.(); } catch { /* */ }
      try { return await orig.apply(engine, args); } finally { engine._dfBusy = false; try { engine.emitState?.(); } catch { /* */ } }
    };
  }
  // galleries: arrows, dots, swipe, click to the next picture
  const bindHover = engine.bindHover;
  engine.bindHover = function (layer) { bindHover.call(engine, layer); try { bindGalleries(engine, layer); } catch (e) { console.warn('gallery', e); } };
  // Reading View: menu, view buttons, full screen on the bar
  const buildNavBar = engine.buildNavBar;
  engine.buildNavBar = function () { buildNavBar.call(engine); try { extendNavBar(engine); } catch (e) { console.warn('reading view bar', e); } };
}

export function galleryGo(engine, root, to) {
  const n = Number(root.dataset.count) || 0;
  if (n < 2) return;
  const from = Number(root.dataset.index) || 0;
  const next = ((to % n) + n) % n;
  if (next === from) return;
  const imgs = root.querySelectorAll('.gal-img');
  const a = imgs[from], b = imgs[next];
  const dir = to > from ? 1 : -1;
  b.style.visibility = '';
  const dur = 450;
  if (root.dataset.transition === 'fade') {
    b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur });
    a.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur }).finished.then(() => { a.style.visibility = 'hidden'; }).catch(() => {});
  } else {
    b.animate([{ transform: `translateX(${dir * 100}%)` }, { transform: 'translateX(0)' }], { duration: dur, easing: 'cubic-bezier(.3,.8,.3,1)' });
    a.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-dir * 100}%)` }], { duration: dur, easing: 'cubic-bezier(.3,.8,.3,1)' }).finished.then(() => { a.style.visibility = 'hidden'; }).catch(() => {});
  }
  root.dataset.index = String(next);
  root.querySelectorAll('.gal-dot').forEach((d, i) => { d.style.background = i === next ? '#fff' : '#fff6'; });
  const el = engine.findEl?.(root.closest('.el[data-id]')?.dataset.id);
  const cap = root.querySelector('.gal-caption');
  if (cap && el) cap.textContent = el.images?.[next]?.caption || '';
}
function bindGalleries(engine, layer) {
  for (const root of layer.querySelectorAll('.el-gallery')) {
    const stop = (e) => e.stopPropagation();
    root.addEventListener('pointerdown', (e) => {
      if (engine.tool) return;
      stop(e);
      const x0 = e.clientX;
      const target = e.target;
      const up = (u) => {
        root.removeEventListener('pointerup', up);
        const dx = u.clientX - x0;
        const i = Number(root.dataset.index) || 0;
        if (target.closest('.gal-prev')) galleryGo(engine, root, i - 1);
        else if (target.closest('.gal-next')) galleryGo(engine, root, i + 1);
        else if (target.closest('.gal-dot')) galleryGo(engine, root, Number(target.closest('.gal-dot').dataset.gi));
        else if (Math.abs(dx) > 30) galleryGo(engine, root, i + (dx < 0 ? 1 : -1));
        else galleryGo(engine, root, i + 1);
      };
      root.addEventListener('pointerup', up);
    });
    root.querySelector('.gal-prev')?.setAttribute('title', DL(engine).galleryPrev || 'Previous');
    root.querySelector('.gal-next')?.setAttribute('title', DL(engine).galleryNext || 'Next');
  }
}
function extendNavBar(engine) {
  const bar = engine.navBar;
  if (!bar) return;
  const L = DL(engine);
  const mk = (cls, svg, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.title = title; b.innerHTML = svg;
    b.style.cssText = 'background:#2b3036;border:1px solid #3a4048;color:#fff;border-radius:6px;height:28px;min-width:34px;cursor:pointer;display:flex;align-items:center;justify-content:center';
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(e, b); });
    return b;
  };
  const ico = (body) => `<svg viewBox="0 0 24 24" width="18" height="18">${body}</svg>`;
  // Reading View runs inside the main window: leave it, then run the command there
  const exitThen = (cmd) => {
    const idx = engine.index;
    engine.emit('exit');
    setTimeout(async () => {
      if (cmd === 'copySlide') { const ops = await import('../editor/ops.js'); const { store } = await import('../core/store.js'); const s = store.doc?.slides[idx]; if (s) { store.goto(s.id); ops.copySlides(); } return; }
      (await import('../editor/commands.js')).run(cmd);
    }, 80);
  };
  const menu = mk('nav-menu df-rv-menu', ico('<path d="M4 7h16M4 12h16M4 17h16" stroke="#e5e7eb" stroke-width="2.2" stroke-linecap="round"/>'), L.menu || 'Menu', (e, b) => {
    const r = b.getBoundingClientRect();
    window.ContextMenu?.show(r.left, r.top - 4, [
      { label: L.fullScreen || 'Full Screen', icon: ico('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="#3b82f6" stroke-width="2"/>'), action: () => toggleFull(engine) },
      { label: L.copy || 'Copy Slide', icon: ico('<rect x="7" y="7" width="13" height="13" rx="2" fill="#dbeafe" stroke="#3b82f6"/><rect x="3" y="3" width="13" height="13" rx="2" fill="#fff" stroke="#64748b"/>'), action: () => exitThen('copySlide') },
      { label: L.print || 'Print', icon: ico('<rect x="5" y="3" width="14" height="6" fill="#e2e8f0" stroke="#64748b"/><rect x="2.5" y="8.5" width="19" height="9" rx="2" fill="#64748b"/><rect x="6.5" y="14" width="11" height="7" fill="#fff" stroke="#64748b"/>'), action: () => exitThen('print') },
      { label: L.edit || 'Edit Slides', icon: ico('<path d="M15.5 3.5l5 5L9 20H4v-5z" fill="#f97316"/>'), action: () => exitThen('viewNormal') },
    ]);
  });
  const normal = mk('nav-normal', ico('<rect x="3" y="5" width="18" height="14" rx="1.5" fill="#dbeafe" stroke="#3b82f6"/><rect x="6" y="8" width="9" height="2" fill="#3b82f6"/>'), L.normal || 'Normal', () => exitThen('viewNormal'));
  const sorter = mk('nav-sorter', ico('<rect x="3" y="4" width="8" height="7" rx="1" fill="#22c55e"/><rect x="13" y="4" width="8" height="7" rx="1" fill="#3b82f6"/><rect x="3" y="13" width="8" height="7" rx="1" fill="#f59e0b"/><rect x="13" y="13" width="8" height="7" rx="1" fill="#a855f7"/>'), L.sorter || 'Slide Sorter', () => exitThen('viewSorter'));
  const show = mk('nav-show', ico('<rect x="3" y="4" width="18" height="13" rx="1.5" fill="#1f2937" stroke="#64748b"/><path d="M10 8v6l5-3z" fill="#22c55e"/><path d="M12 17v3M8 20h8" stroke="#64748b" stroke-width="1.6"/>'), L.slideShow || 'Slide Show', () => exitThen('playCurrent'));
  const full = mk('nav-full', ico('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="#60a5fa" stroke-width="2"/>'), L.fullScreen || 'Full Screen', () => toggleFull(engine));
  const exitBtn = bar.querySelector('.nav-exit');
  for (const b of [menu, normal, sorter, show, full]) bar.insertBefore(b, exitBtn || null);
}
function toggleFull(engine) {
  const el = engine.host;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else (el.ownerDocument || document).documentElement.requestFullscreen?.().catch(() => {});   // package tts: the page, so menus / dialogs stay visible
}
