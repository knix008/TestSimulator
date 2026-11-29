// The right panel (Postman's right sidebar): Documentation of the open request / folder / collection (Markdown,
// edit and preview), Code snippet (every language of domain/codegen, variables resolved or kept), Info (ids, where
// it is saved, sizes) and Variables (every variable in scope with its value and scope, current values editable).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode } from '../editor/code.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const RIGHT_ICONS = { docs: 'docs', code: 'codeSnippet', info: 'info', variables: 'variable' };

export function createRight(app) {
  let codeEditor = null;
  let docsEditing = false;
  let varFilter = '';
  let gen = null;
  let lastCode = '';
  const codegen = async () => (gen ??= await import('../domain/codegen/index.js'));

  const destroy = () => { codeEditor?.destroy(); codeEditor = null; };

  async function markdown(text) {
    const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
    return DOMPurify.sanitize(marked.parse(String(text ?? ''), { gfm: true }));
  }

  function docsHtml(tab) {
    const node = app.docNode(tab);
    if (!node) return `<div class="empty-hint">${icon('docs')}<span>${esc(t('right.docsNone'))}</span></div>`;
    const text = node.description ?? '';
    return `<div class="docs-pane"><div class="docs-head"><b>${esc(node.title)}</b><span class="grow"></span>
      <button class="small-button ${docsEditing ? 'active' : ''}" data-docs-edit>${icon(docsEditing ? 'eye' : 'edit')}<span>${esc(t(docsEditing ? 'right.preview' : 'right.edit'))}</span></button></div>
      ${docsEditing ? `<textarea class="docs-text" data-docs-text spellcheck="true" placeholder="${esc(t('right.docsPlaceholder'))}">${esc(text)}</textarea><p class="muted small">${esc(t('right.markdownHint'))}</p>` : `<div class="markdown" data-docs-view>${text ? '' : `<p class="muted">${esc(t('right.docsEmpty'))}</p>`}</div>`}</div>`;
  }

  function infoHtml(tab) {
    const rows = app.infoRows(tab);
    return `<table class="kv-table ro info-table">${rows.map(([k, v, copy]) => `<tr><td>${esc(k)}</td><td class="mono">${esc(v)}</td><td class="kv-act">${copy ? `<button class="icon-button" data-copy-value="${esc(v)}" title="${esc(t('action.copy'))}">${icon('copy')}</button>` : ''}</td></tr>`).join('')}</table>`;
  }

  function variablesHtml(tab) {
    const all = app.variablesInScope(tab);
    const list = all.filter((v) => !varFilter || v.key.toLowerCase().includes(varFilter.toLowerCase()) || String(v.value).toLowerCase().includes(varFilter.toLowerCase()));
    const env = app.workspace.activeEnvironment();
    return `<div class="vars-pane"><div class="side-head"><input type="search" data-var-filter value="${esc(varFilter)}" placeholder="${esc(t('right.varFilter'))}" spellcheck="false" /></div>
      <p class="muted small">${icon('environment')}<span>${esc(env ? t('right.activeEnv', { name: env.name }) : t('right.noEnv'))}</span></p>
      <table class="kv-table vars-table"><thead><tr><th>${esc(t('kv.key'))}</th><th>${esc(t('kv.current'))}</th><th>${esc(t('vars.scope'))}</th></tr></thead><tbody>
      ${list.map((v) => `<tr class="${v.shadowed ? 'off' : ''}" title="${esc(v.shadowed ? t('vars.shadowed') : v.initial != null && v.initial !== v.value ? `${t('kv.initial')}: ${v.initial}` : '')}"><td class="kv-key mono">${esc(v.key)}</td><td class="kv-value">${v.editable ? `<input data-var-edit="${esc(v.scopeId)}" data-key="${esc(v.key)}" type="${v.type === 'secret' ? 'password' : 'text'}" value="${esc(v.value)}" spellcheck="false" />` : `<span class="mono">${esc(v.type === 'secret' ? '••••••' : v.value)}</span>`}</td><td><span class="scope-chip scope-${esc(v.scope)}">${esc(t(`scope.${v.scope}`))}</span></td></tr>`).join('') || `<tr><td colspan="3" class="muted">${esc(t('right.noVars'))}</td></tr>`}
      </tbody></table></div>`;
  }

  async function codeHtml(host, tab) {
    const lib = await codegen();
    const s = app.settings();
    const lang = lib.LANGUAGES.find((l) => l.id === s.codeLanguage) ?? lib.LANGUAGES.find((l) => l.id === 'curl') ?? lib.LANGUAGES[0];
    const variant = lang.variants.find((v) => v.id === s.codeVariant) ?? lang.variants[0];
    const resolved = await app.codeRequest(tab, { resolve: s.codeResolveVars !== false });
    if (!resolved) { host.innerHTML = `<div class="empty-hint">${icon('codeSnippet')}<span>${esc(t('right.codeNone'))}</span></div>`; return; }
    const opts = { ...Object.fromEntries((lang.options ?? []).map((o) => [o.id, o.default])), indentType: s.indentType === 'tab' ? 'Tab' : 'Space', indentCount: s.indentSize ?? 2, ...(s.codeOptions?.[lang.id] ?? {}) };
    let code = '';
    try { code = lib.generate(resolved, lang.id, variant.id, opts); } catch (error) { code = `// ${t('right.codeError')}: ${error.message}`; }
    host.innerHTML = `<div class="code-pane"><div class="code-head">
        <select data-code-lang aria-label="${esc(t('right.codeLanguage'))}" data-icon="codeSnippet">${lib.LANGUAGES.flatMap((l) => l.variants.map((v) => `<option value="${esc(`${l.id}|${v.id}`)}" ${l.id === lang.id && v.id === variant.id ? 'selected' : ''}>${esc(l.variants.length > 1 ? `${l.label} - ${v.label}` : l.label)}</option>`)).join('')}</select>
        <button class="icon-button" data-code-options title="${esc(t('right.codeOptions'))}">${icon('gear')}</button>
        <button class="icon-button" data-code-copy title="${esc(t('action.copy'))}">${icon('copy')}</button>
        <button class="icon-button" data-code-window title="${esc(t('right.codeWindow'))}">${icon('popout')}</button></div>
        <label class="tw-check small"><input type="checkbox" data-code-resolve ${s.codeResolveVars !== false ? 'checked' : ''} /><span>${esc(t('right.codeResolve'))}</span></label>
        <div class="code-host" data-code-view></div></div>`;
    codeEditor = createCode(host.querySelector('[data-code-view]'), { value: code, language: lang.syntax === 'javascript' || lang.syntax === 'json' ? lang.syntax : lang.syntax === 'http' ? 'text' : 'javascript', readOnly: true, wrap: true, lint: false });
    lastCode = code;
    void opts;
  }

  return {
    destroy,
    async render(host, tabId, tab) {
      destroy();
      if (tabId === 'docs') {
        host.innerHTML = docsHtml(tab);
        const view = host.querySelector('[data-docs-view]');
        const node = app.docNode(tab);
        if (view && node?.description) view.innerHTML = await markdown(node.description);
      } else if (tabId === 'info') host.innerHTML = tab ? infoHtml(tab) : `<div class="empty-hint">${icon('info')}<span>${esc(t('right.infoNone'))}</span></div>`;
      else if (tabId === 'variables') host.innerHTML = variablesHtml(tab);
      else if (tabId === 'code') await codeHtml(host, tab);
    },
    async click(target, tab) {
      if (target.closest('[data-docs-edit]')) { docsEditing = !docsEditing; app.renderRight(); return true; }
      if (target.closest('[data-code-copy]')) { app.copyText(lastCode || codeEditor?.text || ''); return true; }
      if (target.closest('[data-code-window]')) { app.run('codeWindow'); return true; }
      if (target.closest('[data-code-options]')) { await app.codeOptions(); return true; }
      const copy = target.closest('[data-copy-value]');
      if (copy) { app.copyText(copy.dataset.copyValue); return true; }
      void tab;
      return false;
    },
    change(target) {
      if (target.matches('[data-code-lang]')) { const [l, v] = target.value.split('|'); app.updateSettings({ codeLanguage: l, codeVariant: v }); return true; }
      if (target.matches('[data-code-resolve]')) { app.updateSettings({ codeResolveVars: target.checked }); return true; }
      if (target.matches('[data-var-edit]')) { app.workspace.setCurrentValue(target.dataset.varEdit, target.dataset.key, target.value); app.variablesChanged(); return true; }
      return false;
    },
    input(target, tab) {
      if (target.matches('[data-docs-text]')) { app.setDocText(tab, target.value); return true; }
      if (target.matches('[data-var-filter]')) { varFilter = target.value; clearTimeout(this.timer); this.timer = setTimeout(() => app.renderRight({ keepFocus: true }), 200); return true; }
      return false;
    },
  };
}
