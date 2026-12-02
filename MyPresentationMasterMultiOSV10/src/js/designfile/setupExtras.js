// package designfile — Set Up Show additions: Arrow Options, Keynote "Links Only", "Require password to
// exit show", Swap Displays; and Swap Displays for a running show.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { toast } from '../editor/dialogs.js';
import { h, select, check, ibtn } from '../editor/controls.js';
import * as P from '../io/platform.js';
import { makeExitPassword } from './showExtras.js';

/** Fieldsets added to the Set Up Show dialog (state on `st`). */
export function setupShowExtras(st) {
  const s = store.doc.settings;
  st.df = { pointer: s.pointer || 'auto', linksOnly: !!s.linksOnly, pwOn: !!s.exitPassword, pw: '', keepPw: !!s.exitPassword };
  const pw = h('input', { type: 'password', class: 'df-ss-pw', autocomplete: 'new-password', placeholder: s.exitPassword ? '••••••' : '' });
  pw.disabled = !st.df.pwOn;
  pw.addEventListener('keydown', (e) => e.stopPropagation());
  pw.addEventListener('input', () => { st.df.pw = pw.value; st.df.keepPw = false; });
  const pwBox = check(t('df.exitPwOn'), st.df.pwOn, (v) => { st.df.pwOn = v; pw.disabled = !v; if (v) pw.focus(); });
  pwBox.classList.add('df-ss-pwon');
  const links = check(t('df.linksOnly'), st.df.linksOnly, (v) => { st.df.linksOnly = v; });
  links.classList.add('df-ss-links');
  const ptr = select([{ value: 'auto', label: t('df.ptrAuto') }, { value: 'visible', label: t('df.ptrVisible') }, { value: 'hidden', label: t('df.ptrHidden') }], st.df.pointer, (v) => { st.df.pointer = v; });
  ptr.classList.add('df-ss-pointer');
  const swap = ibtn('dfSwapDisplays', t('cmd.dfSwapDisplays'), () => {
    const a = st.mon; st.mon = st.pmon; st.pmon = a;
    const sels = swap.closest('.ss-grid')?.querySelectorAll('select') || [];
    // the two display selects of the Monitors fieldset
    const mons = [...sels].filter((x) => x.closest('fieldset')?.querySelector('legend')?.textContent === t('ss.monitors'));
    if (mons.length >= 2) { mons[0].value = st.mon; mons[1].value = st.pmon; }
    swapDisplays();
  });
  swap.classList.add('df-ss-swap');
  return [h('fieldset', { class: 'df-ss' }, h('legend', { text: t('df.showExtras') }),
    h('div', { class: 'ss-inline' }, h('span', { text: t('df.arrowOptions') }), ptr),
    links, h('div', { class: 'dlg-hint', text: t('df.linksOnlyHint') }),
    pwBox, h('div', { class: 'ss-inline' }, h('span', { text: t('df.exitPw') }), pw),
    h('div', { class: 'ibtn-row' }, swap))];
}
export async function prepareSetupExtras(st) {
  if (!st.df) return;
  st.df.hash = st.df.pwOn ? (st.df.keepPw ? store.doc.settings.exitPassword : await makeExitPassword(st.df.pw)) : null;
}
export function applySetupExtras(doc, st) {
  if (!st.df) return;
  doc.settings.pointer = st.df.pointer;
  doc.settings.linksOnly = st.df.linksOnly;
  doc.settings.exitPassword = st.df.pwOn && st.df.hash ? st.df.hash : null;
}

/** Swap Displays: the show and the presenter view change places (desktop); the saved choice too. */
export async function swapDisplays() {
  const a = settings.get('showMonitor'), b = settings.get('presenterMonitor');
  settings.set('showMonitor', b); settings.set('presenterMonitor', a);
  if (P.isDesktop) {
    try { const done = await P.invoke('df_show_swap_displays'); toast(t(done ? 'df.swapped' : 'df.swapSaved'), { kind: 'ok' }); } catch (e) { toast(String(e.message || e), { kind: 'error' }); }
    return;
  }
  // web: move the running inline show to another screen (Window Management API) when allowed
  const host = document.getElementById('inline-show');
  if (host && window.getScreenDetails) {
    try {
      const det = await window.getScreenDetails();
      const other = det.screens.find((x) => x !== det.currentScreen) || det.currentScreen;
      await document.documentElement.requestFullscreen({ screen: other });   // package tts: the page (menus stay visible)
      toast(t('df.swapped'), { kind: 'ok' });
      return;
    } catch { /* fall through */ }
  }
  toast(t('df.swapSaved'), { kind: 'info' });
}
