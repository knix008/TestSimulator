// Package remote — the presenter remote in the main window. With no show running, the remote's
// learned start keys start the show (F5 / Shift+F5 stay the commands' own shortcuts; Page Down /
// Page Up already move between slides in the editor). While a desktop show runs in its own
// windows, keys that still reach the main window (focus left behind) are forwarded to the show.
import { settings } from '../core/settings.js';
import { dialogOpen } from '../editor/dialogs.js';
import { remoteConfig, RemoteInput, matchAction, keyToken } from './remoteKeys.js';
import { showActive, activeEngine, sendShowCommand } from './launch.js';

let installed = false;

/** run(commandId) runs an editor command (commands.js run). */
export function installEditorRemote(run) {
  if (installed) return;
  installed = true;
  let cfg = remoteConfig(settings.get('remote'));
  const fwd = new RemoteInput(cfg, { run: (a) => sendShowCommand({ cmd: 'remote', action: a }) });
  settings.on('change', (k) => { if (k === 'remote' || k === '*') { cfg = remoteConfig(settings.get('remote')); fwd.cfg = cfg; fwd.reset(); } });
  const inlineShow = () => !!activeEngine() || !!document.getElementById('inline-show');
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !cfg.enabled) return;
    if (showActive()) {
      if (inlineShow()) return;   // the inline show has its own (show/remote.js)
      const r = fwd.keydown(e);
      if (r?.handled) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (dialogOpen() || e.repeat || e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const a = matchAction(cfg, e);
    if (a !== 'start' && a !== 'startCurrent') return;
    const tok = keyToken(e);
    if (tok === 'F5' || tok === 'Shift+F5') return;   // commands.js playStart / playCurrent
    e.preventDefault();
    e.stopImmediatePropagation();
    run(a === 'start' ? 'playStart' : 'playCurrent');
  }, true);
  window.addEventListener('keyup', (e) => { if (showActive() && !inlineShow() && fwd.keyup(e)) e.preventDefault(); }, true);
}
