// Web pages in a tab (the web viewer): an address bar with back, forward and reload, the page in a
// frame, and buttons to open it in the browser or save it as a note (a link with its title). Sites
// that refuse to be shown inside other programs stay empty: the hint under the bar says so.
import { escapeHtml } from '../domain/markdown.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const normalizeUrl = (text) => {
  const s = String(text ?? '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
  return `https://${s.replace(/^\/+/, '')}`;
};

export class WebView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = 'web';
    this.url = normalizeUrl(state.url) || 'about:blank';
    this.history = [this.url];
    this.at = 0;
    this.el = document.createElement('div');
    this.el.className = 'view web-view';
    const b = (act, glyph, key) => `<button type="button" class="icon-button" data-web="${act}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
    this.el.innerHTML = `<div class="web-bar">${b('back', 'navBack', 'web.back')}${b('forward', 'navForward', 'web.forward')}${b('reload', 'refresh', 'web.reload')}
      <label class="web-address">${icon('globe')}<input type="url" data-web-url spellcheck="false" aria-label="${escapeHtml(t('web.address'))}" placeholder="${escapeHtml(t('web.addressHint'))}"></label>
      ${b('note', 'noteNew', 'web.saveNote')}${b('browser', 'openExternal', 'web.openBrowser')}</div>
      <p class="web-hint muted">${icon('info')}<span>${escapeHtml(t('web.hint'))}</span></p>
      <iframe class="web-frame" title="${escapeHtml(t('web.title'))}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" referrerpolicy="no-referrer"></iframe>`;
    this.frame = this.el.querySelector('.web-frame');
    this.input = this.el.querySelector('[data-web-url]');
    this.el.addEventListener('click', (e) => { const btn = e.target.closest('[data-web]'); if (btn) this.command(btn.dataset.web); });
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.go(this.input.value); } });
  }

  title() { try { return new URL(this.url).hostname || t('web.title'); } catch { return t('web.title'); } }
  icon() { return 'globe'; }
  state() { return { type: 'web', url: this.url }; }

  async load() { this.show(); }

  show() {
    this.input.value = this.url === 'about:blank' ? '' : this.url;
    this.frame.src = this.url;
    this.el.querySelector('[data-web="back"]').disabled = this.at <= 0;
    this.el.querySelector('[data-web="forward"]').disabled = this.at >= this.history.length - 1;
    this.app.viewChanged?.(this);
    this.app.layoutChanged?.();
  }

  go(text) {
    const url = normalizeUrl(text);
    if (!url) return;
    this.history = [...this.history.slice(0, this.at + 1), url];
    this.at = this.history.length - 1;
    this.url = url;
    this.show();
  }

  async command(id) {
    if (id === 'back' && this.at > 0) { this.at--; this.url = this.history[this.at]; this.show(); }
    if (id === 'forward' && this.at < this.history.length - 1) { this.at++; this.url = this.history[this.at]; this.show(); }
    if (id === 'reload') { this.frame.src = 'about:blank'; requestAnimationFrame(() => { this.frame.src = this.url; }); }
    if (id === 'browser') this.app.openExternal(this.url);
    if (id === 'note') this.app.webToNote?.(this.url, this.title());
  }

  renamed() {}
  externalChange() {}
  vaultChanged() {}
  settingsChanged() {}
  focus() { if (!this.input.value) this.input.focus(); }
  destroy() { this.frame.src = 'about:blank'; this.el.remove(); }
}

export { normalizeUrl };
