// The bottom panel: the Console (every request with its request and response headers and
// bodies, the scripts' console.log, warnings and errors; filter by level, search, timestamps), Messages (what the
// app said), Test results (of the last run request or collection run) and Info.
import { icon } from '../icons.js';
import { t, formatBytes, locale } from '../i18n.js';
import { statusClass, ms } from '../views/response.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const BOTTOM_ICONS = { console: 'console', messages: 'info', tests: 'testScript', info: 'about' };
export const CONSOLE_MAX = 2000;

export function createBottom(app) {
  const s = app.state;
  s.console ??= [];
  let level = 'all';
  let query = '';
  const open = new Set();

  function consoleHtml() {
    // the error filter also lists the requests that failed to be sent
    const list = s.console.filter((e) => (level === 'all' || (level === 'network' ? e.kind === 'network' : e.level === level || (level === 'error' && e.kind === 'network' && Boolean(e.error)))) && (!query || JSON.stringify([e.text, e.url, e.method]).toLowerCase().includes(query.toLowerCase())));
    const ts = app.settings().consoleTimestamps !== false;
    const head = `<div class="console-head">
      <span class="segmented">${['all', 'network', 'log', 'info', 'warn', 'error'].map((l) => `<button class="segment ${level === l ? 'active' : ''}" data-con-level="${l}">${esc(t(`console.${l}`))}</button>`).join('')}</span>
      <input type="search" data-con-search value="${esc(query)}" placeholder="${esc(t('console.search'))}" spellcheck="false" />
      <span class="grow"></span><span class="muted">${esc(t('console.count', { n: s.console.length }))}</span>
      <label class="tw-check small"><input type="checkbox" data-con-ts ${ts ? 'checked' : ''} /><span>${esc(t('console.timestamps'))}</span></label>
      <button class="small-button" data-con-copy>${icon('copy')}<span>${esc(t('console.copy'))}</span></button>
      <button class="small-button danger" data-con-clear>${icon('clear')}<span>${esc(t('console.clear'))}</span></button></div>`;
    const rows = list.slice(-500).map((e) => {
      const time = ts ? `<span class="con-time">${esc(new Date(e.at).toLocaleTimeString(locale()))}</span>` : '';
      if (e.kind === 'network') {
        const expanded = open.has(e.id);
        const sent = e.response?.request ?? {};
        return `<div class="con-row net ${e.error ? 'error' : ''}" data-con-net="${e.id}">${time}<button class="tree-caret">${icon(expanded ? 'chevronDown' : 'chevronRight')}</button><b class="mono">${esc(e.method)}</b><span class="mono grow con-url">${esc(e.url)}</span>${e.error ? `<span class="status s5">${esc(e.error.code)}</span>` : `<span class="status ${statusClass(e.status)}">${e.status}</span><span class="muted">${esc(ms(e.time))}</span><span class="muted">${esc(formatBytes(e.size ?? 0))}</span>`}</div>
          ${expanded ? `<div class="con-detail">${e.error ? `<p class="bad mono">${esc(e.error.message)}</p>` : ''}
            <details open><summary>${esc(t('console.requestHeaders'))}</summary><pre class="raw">${esc((sent.headers ?? e.requestHeaders ?? []).map(([k, v]) => `${k}: ${v}`).join('\n'))}</pre></details>
            ${sent.bodyText ? `<details><summary>${esc(t('console.requestBody'))}</summary><pre class="raw">${esc(String(sent.bodyText).slice(0, 20000))}</pre></details>` : ''}
            ${e.response ? `<details open><summary>${esc(t('console.responseHeaders'))}</summary><pre class="raw">${esc(e.response.headers.map(([k, v]) => `${k}: ${v}`).join('\n'))}</pre></details>
            <details><summary>${esc(t('console.responseBody'))}</summary><pre class="raw">${esc(String(e.response.text ?? `<${formatBytes(e.response.bytes?.length ?? 0)} binary>`).slice(0, 50000))}</pre></details>` : ''}
            ${e.response?.remoteAddress ? `<p class="muted small">${esc(t('resp.remote', { addr: e.response.remoteAddress }))} · ${esc(e.response.httpVersion ?? '')}${e.response.tls ? ` · ${esc(e.response.tls.protocol)}` : ''}</p>` : ''}</div>` : ''}`;
      }
      return `<div class="con-row lvl-${esc(e.level)}">${time}${icon(e.level === 'error' ? 'error' : e.level === 'warn' ? 'warning' : e.level === 'info' ? 'info' : 'log')}<span class="mono con-text">${esc(e.text)}</span><span class="grow"></span><small class="muted">${esc(e.request ?? '')}${e.source ? ` · ${esc(e.source)}` : ''}</small></div>`;
    }).join('');
    return `${head}<div class="console-list" data-keep-bottom>${rows || `<div class="empty-hint">${icon('console')}<span>${esc(t('console.empty'))}</span></div>`}</div>`;
  }

  function messagesHtml() {
    if (!s.log.length) return `<div class="empty-hint">${icon('info')}<span>${esc(t('messages.empty'))}</span></div>`;
    return s.log.slice(0, 300).map((e, i) => `<div class="con-row lvl-${esc(e.kind)}" data-log="${i}" title="${esc(e.detail || e.text)}"><span class="con-time">${esc(e.at.toLocaleTimeString(locale()))}</span>${icon(e.kind === 'error' ? 'error' : e.kind === 'warning' ? 'warning' : e.kind === 'success' ? 'check' : 'info')}<span class="con-text">${esc(e.text)}</span></div>`).join('');
  }

  function testsHtml() {
    const r = app.lastResult();
    if (!r) return `<div class="empty-hint">${icon('testScript')}<span>${esc(t('tests.none'))}</span></div>`;
    const tests = r.tests ?? [];
    const failed = tests.filter((x) => !x.passed && !x.skipped).length;
    return `<div class="tests"><p><b>${esc(r.item?.name ?? '')}</b> — ${esc(t('tests.summary', { passed: tests.filter((x) => x.passed && !x.skipped).length, failed, skipped: tests.filter((x) => x.skipped).length }))}</p>
      ${tests.map((x) => `<div class="test-row ${x.skipped ? 'skip' : x.passed ? 'ok' : 'bad'}"><span class="badge-test">${x.skipped ? 'SKIPPED' : x.passed ? 'PASS' : 'FAIL'}</span><span>${esc(x.name)}</span>${x.error ? `<span class="mono muted">| ${esc(x.error.message)}</span>` : ''}</div>`).join('')}</div>`;
  }

  return {
    log(entry) {
      s.console.push({ id: `c${s.console.length}-${Date.now()}`, at: Date.now(), ...entry });
      if (s.console.length > CONSOLE_MAX) s.console.splice(0, s.console.length - CONSOLE_MAX);
    },
    html(tab) {
      if (tab === 'console') return consoleHtml();
      if (tab === 'messages') return messagesHtml();
      if (tab === 'tests') return testsHtml();
      if (tab === 'info') return `<table class="kv-table ro">${app.infoTable().map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
      return '';
    },
    click(target) {
      const lv = target.closest('[data-con-level]');
      if (lv) { level = lv.dataset.conLevel; app.renderBottom(); return true; }
      const net = target.closest('[data-con-net]');
      if (net) { const id = net.dataset.conNet; if (open.has(id)) open.delete(id); else open.add(id); app.renderBottom(); return true; }
      if (target.closest('[data-con-clear]')) { s.console = []; open.clear(); app.renderBottom(); return true; }
      if (target.closest('[data-con-copy]')) { app.copyText(s.console.map((e) => (e.kind === 'network' ? `${new Date(e.at).toISOString()} ${e.method} ${e.url} ${e.status ?? e.error?.code ?? ''}` : `${new Date(e.at).toISOString()} [${e.level}] ${e.text}`)).join('\n')); return true; }
      return false;
    },
    change(target) { if (target.matches('[data-con-ts]')) { app.updateSettings({ consoleTimestamps: target.checked }, { quiet: true }); app.renderBottom(); return true; } return false; },
    input(target) { if (target.matches('[data-con-search]')) { query = target.value; clearTimeout(this.timer); this.timer = setTimeout(() => app.renderBottom({ keepFocus: true }), 200); return true; } return false; },
  };
}
