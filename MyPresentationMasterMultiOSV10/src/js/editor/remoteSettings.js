// Package remote — Settings › Presenter Remote: on/off, options (held-button repeat, media and
// volume keys, wheel, laser gesture), every action with its keys, "Learn" (press the remote's
// button to record its key), reset, and a live test box (last key received → its action).
// Stored as settings 'remote' (show/remoteKeys.js remoteConfig).
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { h, select, numField, check, ibtn } from './controls.js';
import { icon } from './uiIcons.js';
import { REMOTE_ACTIONS, GESTURES, GESTURE_ACTIONS, remoteConfig, keyToken, matchAction, tokenLabel, assignKey, removeKey } from '../show/remoteKeys.js';

const GRID = 'display:grid;grid-template-columns:minmax(240px,max-content) minmax(0,1fr) max-content max-content;gap:6px 10px;align-items:center';

/** Rows for the settings window; srow(label, hint, ...controls) is its row builder, redraw(tab) rebuilds a tab. */
export function remoteSettingsRows({ srow, redraw }) {
  let cfg = remoteConfig(settings.get('remote'));
  const save = () => settings.set('remote', { ...cfg, keys: { ...cfg.keys } });
  const set = (k) => (v) => { cfg = { ...cfg, [k]: v }; save(); };
  const tipRow = (row, tip) => { const lab = row.firstElementChild; if (lab) { lab.title = tip; lab.style.cursor = 'help'; } row.title = tip; return row; };
  const actLabel = (id) => t(`rmt.act.${id}`);

  // ── the actions and their keys ──
  let learning = null;   // action id while waiting for a button
  const list = h('div', { class: 'rmt-actions', style: `${GRID};margin:6px 0 4px` });
  const paint = () => {
    list.innerHTML = '';
    for (const a of REMOTE_ACTIONS) {
      const keys = cfg.keys[a.id] || [];
      const chips = h('div', { class: 'rmt-keys', 'data-action': a.id, style: 'display:flex;flex-wrap:wrap;gap:4px;min-width:0' });
      for (const k of keys) {
        const x = h('button', { type: 'button', class: 'rmt-key-del', title: t('rmt.removeKey'), 'aria-label': t('rmt.removeKey'), style: 'border:0;background:none;color:#ef4444;font-weight:700;padding:0 0 0 4px;cursor:pointer;line-height:1', text: '×' });
        x.addEventListener('click', () => { cfg = { ...cfg, keys: removeKey(cfg.keys, a.id, k) }; save(); paint(); });
        chips.appendChild(h('span', { class: 'rmt-key', 'data-token': k, title: k, style: 'display:inline-flex;align-items:center;white-space:nowrap;padding:1px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg2, rgba(127,127,127,.12));font:12px/18px ui-monospace,Consolas,monospace' }, tokenLabel(k), x));
      }
      if (!keys.length) chips.appendChild(h('span', { class: 'rmt-nokey', style: 'opacity:.55;font-size:12px', text: t('rmt.noKey') }));
      const on = learning === a.id;
      const learn = ibtn('remoteLearn', on ? t('rmt.listening') : t('rmt.learn'), () => { learning = learning === a.id ? null : a.id; paint(); hook(); }, { title: t('rmt.learnTip'), cls: `rmt-learn${on ? ' on' : ''}` });
      learn.dataset.action = a.id;
      learn.style.cssText += ';justify-content:flex-start;white-space:nowrap;min-width:140px';
      const clear = ibtn('trash', t('rmt.clear'), () => { cfg = { ...cfg, keys: { ...cfg.keys, [a.id]: [] } }; save(); paint(); }, { title: t('rmt.clearTip'), cls: 'rmt-clear' });
      clear.dataset.action = a.id;
      clear.style.cssText += ';justify-content:flex-start;white-space:nowrap';
      list.append(
        h('div', { class: 'rmt-action', 'data-action': a.id, style: 'display:flex;gap:8px;align-items:center;white-space:nowrap;font-weight:600', html: `${icon(a.icon).replace('<svg ', '<svg width="18" height="18" style="flex:none" ')}<span>${actLabel(a.id)}</span>` }),
        chips, learn, clear);
    }
  };
  paint();

  // ── test box: the last key received and what it does ──
  const testKey = h('b', { class: 'rmt-test-key', text: '—' });
  const testAct = h('b', { class: 'rmt-test-action', text: '—' });
  const test = h('div', { class: 'rmt-test', tabindex: '0', title: t('rmt.testTip'), style: 'display:grid;grid-template-columns:max-content minmax(0,1fr) minmax(0,1fr);gap:10px;align-items:center;padding:10px 12px;margin:8px 0;border:1px dashed var(--border);border-radius:6px;cursor:text;outline-offset:2px' },
    h('span', { style: 'display:flex;gap:8px;align-items:center;font-weight:600;white-space:nowrap', html: `${icon('remoteTest').replace('<svg ', '<svg width="18" height="18" style="flex:none" ')}<span>${t('rmt.test')}</span>` }),
    h('span', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, `${t('rmt.lastKey')}: `, testKey),
    h('span', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, `${t('rmt.action')}: `, testAct));
  test.addEventListener('pointerdown', () => { setTimeout(() => test.focus(), 0); hook(); });

  const onKey = (e) => {
    if (!list.isConnected) { unhook(); return; }
    const tok = keyToken(e);
    if (!tok) return;   // a lone Shift / Ctrl: wait for the key
    if (learning) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const act = learning;
      learning = null;
      cfg = { ...cfg, keys: assignKey(cfg.keys, act, tok) };
      save();
      paint();
      testKey.textContent = tokenLabel(tok);
      testAct.textContent = actLabel(act);
      return;
    }
    const a = matchAction({ ...cfg, enabled: true }, e);
    testKey.textContent = tokenLabel(tok);
    testAct.textContent = a ? actLabel(a) : t('rmt.noAction');
    if (test.ownerDocument.activeElement === test) { e.preventDefault(); e.stopImmediatePropagation(); }   // Esc / Enter in the test box do not close the window
  };
  const hooked = new Set();
  const unhook = () => { for (const w of hooked) w.removeEventListener('keydown', onKey, true); hooked.clear(); };
  // the window may move into a dialog window of its own (desktop): listen where the pane lives too
  function hook() { for (const w of [window, list.ownerDocument?.defaultView]) if (w && !hooked.has(w)) { w.addEventListener('keydown', onKey, true); hooked.add(w); } }
  hook();
  for (const ms of [300, 1200]) setTimeout(() => { if (list.isConnected) hook(); }, ms);

  const gestureSel = select(GESTURES.map((g) => ({ value: g, label: t(`rmt.gesture.${g}`) })), cfg.gesture, (v) => set('gesture')(v));
  const gestureKey = select(GESTURE_ACTIONS.map((a) => ({ value: a, label: actLabel(a) })), cfg.gestureAction, (v) => set('gestureAction')(v));
  const ms = (k, min, max) => numField(cfg[k], { min, max, unit: 'ms', width: 150, onChange: (v) => set(k)(v) });
  const enabled = check('', cfg.enabled, (v) => set('enabled')(v));
  enabled.classList.add('rmt-enabled');
  return [
    tipRow(srow(t('rmt.enabled'), '', enabled), t('rmt.enabledTip')),
    tipRow(srow(t('rmt.repeatMs'), '', ms('repeatMs', 0, 5000)), t('rmt.repeatMsTip')),
    tipRow(srow(t('rmt.mediaKeys'), '', check('', cfg.mediaKeys, (v) => set('mediaKeys')(v))), t('rmt.mediaKeysTip')),
    tipRow(srow(t('rmt.volumeKeys'), '', check('', cfg.volumeKeys, (v) => set('volumeKeys')(v))), t('rmt.volumeKeysTip')),
    tipRow(srow(t('rmt.wheel'), '', check('', cfg.wheel, (v) => set('wheel')(v))), t('rmt.wheelTip')),
    tipRow(srow(t('rmt.gesture'), '', gestureSel), t('rmt.gestureTip')),
    tipRow(srow(t('rmt.gestureKey'), '', gestureKey), t('rmt.gestureTip')),
    tipRow(srow(t('rmt.holdMs'), '', ms('holdMs', 200, 3000)), t('rmt.gestureTip')),
    tipRow(srow(t('rmt.doubleMs'), '', ms('doubleMs', 150, 1000)), t('rmt.gestureTip')),
    h('div', { class: 'gallery-head', text: t('rmt.buttons') }),
    test,
    list,
    h('div', { style: 'display:flex;justify-content:flex-start;padding:8px 0 12px' },
      ibtn('refresh', t('rmt.reset'), () => { learning = null; unhook(); settings.set('remote', null); redraw('remote'); }, { title: t('rmt.resetTip'), cls: 'rmt-reset' })),
  ];
}
