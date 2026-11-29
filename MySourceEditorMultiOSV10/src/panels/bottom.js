// The bottom panel: messages (the log), search results (find all, find in files, references — grouped by file,
// the match marked), Source Insight's context window (the definition of the symbol at the caret, highlighted),
// the output of the user's tools, and information. Rendering and clicks; the app supplies the data.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml as h } from '../ui/dom.js';
import { kindIcon, kindLabel } from '../codeintel.js';

export const BOTTOM_ICONS = { messages: 'messages', results: 'searchResults', context: 'contextWindow', output: 'terminal', console: 'console', info: 'infoSystem' };
const SEV_ICON = { error: 'error', warning: 'warning', info: 'info', success: 'check' };

/** A line of a match with the matched part marked (columns are UTF-16, as JavaScript strings). */
function markLine(text, col, len) {
  const s = String(text ?? '');
  const lead = s.length - s.trimStart().length;
  const a = Math.max(0, col - lead);
  const body = s.trimStart();
  if (len <= 0 || a > body.length) return h(body.slice(0, 300));
  return `${h(body.slice(Math.max(0, a - 120), a))}<mark>${h(body.slice(a, a + len))}</mark>${h(body.slice(a + len, a + len + 200))}`;
}

/**
 * app: { state, settings(), intel, openIndexed(path, at), copyText(text), rerender(), info(), killTool(op) }
 */
export function createBottom(app) {
  const st = { results: null, folded: new Set(), output: { title: '', text: '', running: null, code: null } };

  function messagesHtml() {
    return app.state.log.map((e, i) => `<div class="problem-row sev-${e.kind}" data-log="${i}" title="${h(e.detail || e.text)}">${icon(SEV_ICON[e.kind] ?? 'info')}<span class="problem-text">${h(e.text)}</span><span class="path">${h(e.at.toLocaleTimeString())}</span></div>`).join('') || `<div class="problems-empty">${icon('messages')}<span>${h(t('bottom.noMessages'))}</span></div>`;
  }

  function resultsHtml() {
    const r = st.results;
    if (!r) return `<div class="problems-empty">${icon('searchResults')}<span>${h(t('results.none'))}</span></div>`;
    const head = `<div class="results-head">${icon(r.icon ?? 'searchResults')}<b>${h(r.title)}</b><span class="muted">${h(t('results.summary', { n: (r.total ?? 0).toLocaleString(), files: r.files.length }))}</span>${r.truncated ? `<span class="badge warn">${h(t('results.truncated'))}</span>` : ''}<span class="grow"></span>
      <button class="icon-button" data-res-fold="all" title="${h(t('results.foldAll'))}">${icon('resultsFoldAll')}</button><button class="icon-button" data-res-fold="none" title="${h(t('results.unfoldAll'))}">${icon('resultsUnfoldAll')}</button>
      <button class="icon-button" data-res-copy title="${h(t('results.copy'))}">${icon('copy')}</button><button class="icon-button" data-res-clear title="${h(t('results.clear'))}">${icon('resultsClear')}</button></div>`;
    let budget = 4000;
    const body = r.files.map((f, fi) => {
      const folded = st.folded.has(f.path);
      const rows = folded ? '' : f.matches.slice(0, Math.max(0, budget)).map((m, mi) => { budget -= 1; return `<div class="res-row" data-res="${fi}:${mi}" title="${h(`${f.path}:${m.line}`)}"><span class="res-line">${m.line}</span>${m.definition ? icon('jumpDefinition', 'icon res-def') : ''}<span class="res-text code">${markLine(m.text, m.col, m.len ?? 0)}</span>${m.in ? `<span class="res-in">${h(m.in)}</span>` : ''}</div>`; }).join('');
      return `<div class="res-file ${folded ? 'folded' : ''}" data-res-file="${fi}">${icon(folded ? 'chevronRight' : 'chevronDown')}${icon('file')}<b>${h(f.path.split(/[\\/]/).pop())}</b><span class="path">${h(f.path)}</span><span class="badge">${f.count ?? f.matches.length}</span></div>${rows}`;
    }).join('');
    return `${head}<div class="results-list">${body}</div>`;
  }

  function contextHtml() {
    const c = app.intel.context;
    if (!app.settings().contextWindow) return `<div class="problems-empty">${icon('contextFollow')}<span>${h(t('context.off'))}</span><button class="button small" data-command="toggleContext">${icon('contextFollow')}<span>${h(t('context.turnOn'))}</span></button></div>`;
    if (!c) return `<div class="problems-empty">${icon('contextWindow')}<span>${h(t('context.hint'))}</span></div>`;
    const d = c.def;
    const i = c.defs.indexOf(d);
    const lines = c.html.map((line, n) => `<div class="ctx-line"><span class="ctx-no">${c.snippet.line + n}</span><span class="ctx-code">${line || ' '}</span></div>`).join('');
    return `<div class="ctx-head">${icon(kindIcon(d.kind))}<b>${h(d.parent ? `${d.parent}::${d.name}` : d.name)}</b><span class="badge">${h(kindLabel(d.kind))}</span><span class="path" title="${h(d.path)}">${h(d.path)}:${d.line}</span><span class="grow"></span>
      ${c.defs.length > 1 ? `<button class="icon-button" data-ctx-step="-1" title="${h(t('context.prev'))}">${icon('chevronLeft')}</button><span class="muted">${i + 1} / ${c.defs.length}</span><button class="icon-button" data-ctx-step="1" title="${h(t('context.next'))}">${icon('chevronRight')}</button>` : ''}
      <button class="button small" data-ctx-jump title="${h(t('nav.jumpDefinition'))}">${icon('jumpDefinition')}<span>${h(t('context.jump'))}</span></button></div>
      <div class="ctx-code-box">${lines}${c.snippet.truncated ? `<div class="ctx-line muted"><span class="ctx-no">…</span><span class="ctx-code">${h(t('context.more'))}</span></div>` : ''}</div>`;
  }

  function outputHtml() {
    const o = st.output;
    if (!o.title && !o.text) return `<div class="problems-empty">${icon('terminal')}<span>${h(t('output.none'))}</span></div>`;
    return `<div class="results-head">${icon('terminal')}<b>${h(o.title)}</b>${o.running ? `<span class="badge warn">${h(t('output.running'))}</span><button class="button small danger" data-out-stop>${icon('outputStop')}<span>${h(t('output.stop'))}</span></button>` : o.code != null ? `<span class="badge ${o.code === 0 ? 'ok' : 'danger'}">${h(t('output.exit', { code: o.code }))}</span>` : ''}<span class="grow"></span><button class="icon-button" data-out-copy title="${h(t('results.copy'))}">${icon('copy')}</button><button class="icon-button" data-out-clear title="${h(t('results.clear'))}">${icon('outputClear')}</button></div><pre class="tool-output" data-out-text>${h(o.text)}</pre>`;
  }

  function infoHtml() {
    const rows = app.info();
    return `<table class="info-table">${rows.map(([k, v]) => `<tr><th>${h(k)}</th><td>${h(String(v))}</td></tr>`).join('')}</table>`;
  }

  function html(id) {
    if (id === 'results') return resultsHtml();
    if (id === 'context') return contextHtml();
    if (id === 'output') return outputHtml();
    if (id === 'info') return infoHtml();
    if (id === 'console') return app.consoleHtml();
    return messagesHtml();
  }

  async function click(target) {
    if (await app.consoleClick?.(target)) return true;
    const row = target.closest('[data-res]');
    if (row) {
      const [fi, mi] = row.dataset.res.split(':').map(Number);
      const f = st.results.files[fi];
      const m = f?.matches[mi];
      if (m) { app.intel.pushHistory(); await app.openIndexed(f.path, { line: m.line, col: m.col + 1, len: m.len ?? 0, from: m.from }); }
      return true;
    }
    const file = target.closest('[data-res-file]');
    if (file) { const f = st.results.files[Number(file.dataset.resFile)]; if (st.folded.has(f.path)) st.folded.delete(f.path); else st.folded.add(f.path); app.rerender(); return true; }
    const fold = target.closest('[data-res-fold]');
    if (fold) { st.folded = fold.dataset.resFold === 'all' ? new Set(st.results?.files.map((f) => f.path)) : new Set(); app.rerender(); return true; }
    if (target.closest('[data-res-clear]')) { st.results = null; app.clearMarks?.(); app.rerender(); return true; }
    if (target.closest('[data-res-copy]')) { const r = st.results; if (r) app.copyText(r.files.flatMap((f) => f.matches.map((m) => `${f.path}(${m.line}): ${String(m.text).trim()}`)).join('\n')); return true; }
    const step = target.closest('[data-ctx-step]');
    if (step) {
      const c = app.intel.context;
      if (c) { const i = (c.defs.indexOf(c.def) + Number(step.dataset.ctxStep) + c.defs.length) % c.defs.length; await app.showContextDefinition(c.defs[i]); }
      return true;
    }
    if (target.closest('[data-ctx-jump]')) { const c = app.intel.context; if (c) await app.intel.openDefinition(c.def); return true; }
    if (target.closest('[data-out-stop]')) { app.killTool(st.output.running); return true; }
    if (target.closest('[data-out-clear]')) { st.output = { title: '', text: '', running: null, code: null }; app.rerender(); return true; }
    if (target.closest('[data-out-copy]')) { app.copyText(st.output.text); return true; }
    return false;
  }

  return {
    html, click,
    setResults(r) { st.results = r; st.folded = new Set(); },
    get results() { return st.results; },
    get output() { return st.output; },
    startOutput(title, op) { st.output = { title, text: '', running: op, code: null }; },
    appendOutput(text) { st.output.text += text; if (st.output.text.length > 2_000_000) st.output.text = st.output.text.slice(-1_500_000); },
    endOutput(code) { st.output.running = null; st.output.code = code; },
  };
}
