// The console tab of the bottom panel (UltraEdit's SSH / Telnet console): one xterm.js terminal per session, kept
// alive while the panel is drawn again; keys go to the server, output comes from `term-output` events. A session list,
// a new-session button (the accounts of the remote window) and closing.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml as h } from '../ui/dom.js';

/**
 * remote: src/remote/remote.js; app: { settings(), openTool(kind, params), rerender() }
 */
export function createConsolePanel(remote, app) {
  const terms = new Map(); // session id → { term, fit, el }
  let active = null;

  function termOf(session) {
    let t0 = terms.get(session.id);
    if (t0) return t0;
    const el = document.createElement('div');
    el.className = 'console-term';
    el.dataset.console = String(session.id);
    const css = getComputedStyle(document.documentElement);
    const term = new Terminal({
      fontFamily: css.getPropertyValue('--ed-font').trim() || 'Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      convertEol: false,
      theme: { background: css.getPropertyValue('--ed-bg').trim() || '#1e1e1e', foreground: css.getPropertyValue('--ed-text').trim() || '#ddd', cursor: css.getPropertyValue('--accent').trim() || '#2f6fd6' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    term.onData((data) => { if (session.alive) remote.send(session.id, data).catch(() => {}); });
    term.onResize(({ cols, rows }) => { if (session.alive) remote.resize(session.id, cols, rows); });
    if (session.buffer) term.write(session.buffer);
    session.buffer = '';
    session.onData = (text) => term.write(text);
    session.onExit = () => { term.write(`\r\n\x1b[2m[${t('console.closed')}]\x1b[0m\r\n`); app.rerender(); };
    t0 = { term, fit, el };
    terms.set(session.id, t0);
    return t0;
  }

  function show(session) { active = session.id; }

  function html() {
    const list = remote.consoles;
    if (!list.length) {
      return `<div class="problems-empty">${icon('console')}<span>${h(t('console.none'))}</span><button class="button small" data-console-new>${icon('consoleNew')}<span>${h(t('console.new'))}</span></button></div>`;
    }
    if (!list.some((s) => s.id === active)) active = list.at(-1).id;
    const tabs = list.map((s) => `<button class="editor-tab ${s.id === active ? 'active' : ''}" data-console-tab="${s.id}" title="${h(s.title)}">${icon(s.alive ? 'console' : 'consoleEnded')}<span>${h(s.title)}</span><span class="tab-close" data-console-close="${s.id}" title="${h(t('console.close'))}">${icon('close')}</span></button>`).join('');
    return `<div class="console-head">${tabs}<span class="grow"></span><button class="icon-button" data-console-key="ctrl-c" title="Ctrl+C">${icon('consoleBreak')}</button><button class="icon-button" data-console-clear title="${h(t('results.clear'))}">${icon('consoleClear')}</button><button class="button small" data-console-new>${icon('consoleNew')}<span>${h(t('console.new'))}</span></button></div><div class="console-host" data-console-host></div>`;
  }

  /** After the panel is drawn: the active terminal goes into its host and is fitted. */
  function mount(root) {
    const host = root.querySelector('[data-console-host]');
    if (!host) return;
    const session = remote.consoles.find((s) => s.id === active);
    if (!session) return;
    const { term, fit, el } = termOf(session);
    host.appendChild(el);
    requestAnimationFrame(() => { try { fit.fit(); } catch { /* hidden */ } term.focus(); });
  }

  async function click(target) {
    const tab = target.closest('[data-console-tab]');
    const close = target.closest('[data-console-close]');
    if (close) {
      const id = Number(close.dataset.consoleClose);
      terms.get(id)?.term.dispose();
      terms.delete(id);
      await remote.closeConsole(id);
      app.rerender();
      return true;
    }
    if (tab) { active = Number(tab.dataset.consoleTab); app.rerender(); return true; }
    if (target.closest('[data-console-new]')) { app.openTool('remote', { console: true }); return true; }
    if (target.closest('[data-console-clear]')) { terms.get(active)?.term.clear(); return true; }
    const key = target.closest('[data-console-key]');
    if (key) { remote.send(active, '\x03').catch(() => {}); terms.get(active)?.term.focus(); return true; }
    return false;
  }

  /** The text on the active terminal's screen (tests, copy). */
  function screenText(id = active) {
    const t0 = terms.get(id);
    if (!t0) return '';
    const b = t0.term.buffer.active;
    const out = [];
    for (let i = 0; i < b.length; i += 1) out.push(b.getLine(i)?.translateToString(true) ?? '');
    return out.join('\n').replace(/\n+$/, '');
  }

  return { html, mount, click, show, screenText, get active() { return active; }, refit: () => { const t0 = terms.get(active); try { t0?.fit.fit(); } catch { /* hidden */ } } };
}
