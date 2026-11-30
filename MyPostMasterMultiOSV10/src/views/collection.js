// A collection or folder tab: Overview (description in Markdown, what it holds, Run / Mock / Monitor / Docs / Export,
// fork and merge), Authorization (inherited by its requests), Scripts (pre-request and test scripts that run for every
// request inside), Variables (collection variables: initial and current values), Runs (past runner runs). Edits are
// saved at once.
import { icon } from '../icons.js';
import { t, locale } from '../i18n.js';
import { createCode } from '../editor/code.js';
import { mountKv } from '../ui/kvtable.js';
import { countItems, scriptOf, setScript } from '../workspace/model.js';
import { authFormHtml, readAuthForm, AUTH_CHOICES } from './authform.js';
import { SCRIPT_SNIPPETS } from './snippets.js';

/** A date for a card: one line, the same numbers in every language (2026-11-29 21:58). */
const shortDate = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

export function mountCollection(host, tab, app, kind) {
  const h = app.h;
  const W = app.workspace;
  const col = () => W.collection(tab.ref.collectionId);
  const node = () => (kind === 'collection' ? col() : W.locate(tab.ref.itemId)?.item);
  const name = () => (kind === 'collection' ? col()?.info.name : node()?.name);
  const save = () => W.changed('collections', tab.ref.collectionId);
  tab.part ??= 'overview';
  let editor = null;
  let kv = null;
  let md = null;

  async function markdown(text) {
    const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
    return DOMPurify.sanitize(marked.parse(String(text ?? ''), { gfm: true }));
  }

  function cleanup() { editor?.destroy(); editor = null; kv?.destroy(); kv = null; }

  function draw() {
    cleanup();
    const n = node();
    if (!n) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    const parts = kind === 'collection' ? ['overview', 'auth', 'scripts', 'variables', 'runs'] : ['overview', 'auth', 'scripts'];
    const c = countItems(n);
    host.innerHTML = `<div class="col-view">
      <div class="view-head"><h2>${icon(kind === 'collection' ? 'collection' : 'folder')}<input class="rq-name" data-col-name value="${h(name())}" spellcheck="false" aria-label="${h(t('col.name'))}" /></h2><span class="grow"></span>
        <button class="button primary" data-col-act="run">${icon('run')}<span>${h(t('col.run'))}</span></button>
        ${kind === 'collection' ? `<button class="button" data-col-act="docs">${icon('docs')}<span>${h(t('docs.view'))}</span></button><button class="icon-button" data-col-act="export" title="${h(t('action.export'))}">${icon('exportFile')}</button>` : ''}
        <button class="icon-button" data-col-act="more" title="${h(t('common.more'))}">${icon('more')}</button></div>
      <div class="editor-tabs">${parts.map((p) => `<button class="editor-tab ${tab.part === p ? 'active' : ''}" data-col-part="${p}">${icon(`part-${p}`)}<span>${h(t(`colpart.${p}`))}</span></button>`).join('')}</div>
      <div class="col-body part-${tab.part}" data-col-body></div></div>`;
    const body = host.querySelector('[data-col-body]');
    if (tab.part === 'overview') {
      const fork = kind === 'collection' ? col().mypm?.forkedFrom : null;
      const parent = fork ? W.collection(fork) : null;
      body.innerHTML = `<div class="overview">
        <div class="stat-row"><span class="stat">${icon('folder')}<b>${c.folders}</b><small>${h(t('col.folders'))}</small></span><span class="stat">${icon('newRequest')}<b>${c.requests}</b><small>${h(t('col.requests'))}</small></span><span class="stat">${icon('example')}<b>${c.examples}</b><small>${h(t('col.examples'))}</small></span>
          ${kind === 'collection' ? `<span class="stat">${icon('variable')}<b>${(col().variable ?? []).length}</b><small>${h(t('col.variables'))}</small></span><span class="stat">${icon('clock')}<b>${h(col().mypm?.updatedAt ? shortDate(col().mypm.updatedAt) : '—')}</b><small>${h(t('col.updated'))}</small></span>` : ''}</div>
        ${fork ? `<div class="banner">${icon('fork')}<span>${h(t('col.forkOf', { name: parent?.info.name ?? '?' }))}</span><span class="grow"></span>${parent ? `<button class="small-button" data-col-act="merge">${icon('merge')}<span>${h(t('col.merge'))}</span></button><button class="small-button" data-col-act="pull">${icon('refresh')}<span>${h(t('col.pull'))}</span></button>` : ''}</div>` : ''}
        <div class="docs-head"><b>${h(t('col.description'))}</b><span class="grow"></span><button class="small-button" data-col-act="edit-docs">${icon(tab.editingDocs ? 'eye' : 'edit')}<span>${h(t(tab.editingDocs ? 'right.preview' : 'right.edit'))}</span></button></div>
        ${tab.editingDocs ? '<div class="code-host docs-editor"></div>' : '<div class="markdown" data-col-md></div>'}
        <div class="quick-actions">
          <button class="start-tile" data-col-act="add-request">${icon('newRequest')}<b>${h(t('col.addRequest'))}</b></button>
          <button class="start-tile" data-col-act="add-folder">${icon('folderNew')}<b>${h(t('col.addFolder'))}</b></button>
          ${kind === 'collection' ? `<button class="start-tile" data-col-act="mock">${icon('mock')}<b>${h(t('mock.newFor'))}</b></button><button class="start-tile" data-col-act="monitor">${icon('monitor')}<b>${h(t('monitor.newFor'))}</b></button><button class="start-tile" data-col-act="perf">${icon('performance')}<b>${h(t('perf.title'))}</b></button><button class="start-tile" data-col-act="fork">${icon('fork')}<b>${h(t('col.fork'))}</b></button>` : ''}
        </div></div>`;
      const desc = kind === 'collection' ? col().info.description : n.description;
      if (tab.editingDocs) editor = createCode(body.querySelector('.docs-editor'), { value: desc ?? '', language: 'markdown', wrap: true, onChange: (text) => { if (kind === 'collection') col().info.description = text; else n.description = text; save(); } });
      else markdown(desc || `*${t('right.docsEmpty')}*`).then((html) => { const el = body.querySelector('[data-col-md]'); if (el) el.innerHTML = html; });
    } else if (tab.part === 'auth') {
      const inherited = !n.auth;
      body.innerHTML = `<div class="auth-wrap"><aside class="auth-side"><label class="row-label">${icon('auth')}<span>${h(t('auth.type'))}</span></label>
        <select data-col-auth-type data-icon="auth">${[[kind === 'collection' ? 'none' : 'inherit', kind === 'collection' ? t('auth.noauth') : t('auth.inherit')], ...AUTH_CHOICES.filter((a) => a.id !== 'noauth' || kind !== 'collection').map((a) => [a.id, a.label])].map(([v, l]) => `<option value="${v}" ${(inherited ? (kind === 'collection' ? 'none' : 'inherit') : n.auth.type) === v ? 'selected' : ''}>${h(l)}</option>`).join('')}</select>
        <p class="muted small">${h(t(kind === 'collection' ? 'auth.collectionHint' : 'auth.folderHint'))}</p></aside>
        <div class="auth-form" data-auth-form>${inherited ? `<div class="empty-hint">${icon('inherit')}<span>${h(t(kind === 'collection' ? 'auth.collectionNone' : 'auth.inheritBody'))}</span></div>` : authFormHtml(n.auth, { tokens: W.state.tokens, desktop: app.desktop })}</div></div>`;
    } else if (tab.part === 'scripts') {
      tab.scriptPart ??= 'prerequest';
      const which = tab.scriptPart;
      body.innerHTML = `<div class="scripts-wrap"><nav class="scripts-nav">${['prerequest', 'test'].map((w) => `<button class="side-tab ${which === w ? 'active' : ''}" data-col-script="${w}">${icon(w === 'prerequest' ? 'preScript' : 'testScript')}<span>${h(t(`scripts.${w}`))}</span>${scriptOf(n, w).trim() ? '<span class="badge dot"></span>' : ''}</button>`).join('')}<p class="muted small">${h(t(`scripts.${kind}Hint`))}</p></nav>
        <div class="code-host script-host"></div><aside class="snippets"><h4>${icon('snippet')}<span>${h(t('scripts.snippets'))}</span></h4><div class="snippet-list">${SCRIPT_SNIPPETS.filter((s) => s.for.includes(which)).map((s, i) => `<button class="snippet" data-col-snippet="${i}">${icon('plus')}<span>${h(t(s.label))}</span></button>`).join('')}</div></aside></div>`;
      editor = createCode(body.querySelector('.script-host'), { value: scriptOf(n, which), language: 'javascript', variableNames: () => app.variableNames(tab), variables: () => app.variableLookup(tab), scriptApi: app.scriptCompletions, onChange: (text) => { setScript(n, which, text); save(); } });
    } else if (tab.part === 'variables') {
      const scopeId = `col:${tab.ref.collectionId}`;
      body.innerHTML = `<p class="muted small">${icon('info')}<span>${h(t('col.varsHint'))}</span></p><div data-col-vars></div>`;
      const rows = W.scopeRows(scopeId).map((r) => ({ key: r.key, initial: r.initial, value: r.value, type: r.type, disabled: !r.enabled, description: r.description }));
      let last = rows.map((r) => ({ ...r }));
      kv = mountKv(body.querySelector('[data-col-vars]'), {
        rows, columns: ['key', 'secret', 'initial', 'current', 'description'],
        onChange: (next) => {
          for (const [i, r] of next.entries()) { const was = last[i]; if (was && was.value === was.initial && r.initial !== was.initial && r.value === was.value) r.value = r.initial; if (!was && r.value === undefined) r.value = r.initial; }
          last = next.map((r) => ({ ...r }));
          col().variable = next.filter((r) => r.key).map((r) => ({ key: r.key, value: r.initial ?? '', type: r.type === 'secret' ? 'secret' : 'string', ...(r.disabled ? { disabled: true } : {}), ...(r.description ? { description: r.description } : {}) }));
          W.state.current[scopeId] = Object.fromEntries(next.filter((r) => r.key && r.value !== undefined && r.value !== (r.initial ?? '')).map((r) => [r.key, r.value]));
          save(); W.changed('current');
        },
      });
    } else if (tab.part === 'runs') {
      const runs = W.state.runs.filter((r) => r.collectionId === tab.ref.collectionId);
      body.innerHTML = runs.length ? `<table class="kv-table ro runs-table"><thead><tr><th>${h(t('runs.when'))}</th><th>${h(t('runs.source'))}</th><th>${h(t('runs.iterations'))}</th><th>${h(t('runs.requests'))}</th><th>${h(t('runs.passed'))}</th><th>${h(t('runs.failed'))}</th><th>${h(t('runs.duration'))}</th><th></th></tr></thead><tbody>
        ${runs.map((r) => `<tr><td>${h(new Date(r.at).toLocaleString(locale()))}</td><td>${h(t(`runs.src.${r.source ?? 'runner'}`))}</td><td>${r.iterations}</td><td>${r.stats.requests}</td><td class="ok">${r.stats.passed}</td><td class="${r.stats.failed ? 'bad' : ''}">${r.stats.failed}</td><td>${h(`${(r.duration / 1000).toFixed(1)} s`)}</td><td><button class="small-button" data-col-run-open="${r.id}">${icon('eye')}<span>${h(t('common.open'))}</span></button></td></tr>`).join('')}</tbody></table>`
        : `<div class="empty-hint">${icon('run')}<span>${h(t('runs.none'))}</span></div>`;
    }
  }

  const onClick = async (e) => {
    const el = e.target;
    const part = el.closest('[data-col-part]');
    if (part) { tab.part = part.dataset.colPart; draw(); return; }
    const sc = el.closest('[data-col-script]');
    if (sc) { tab.scriptPart = sc.dataset.colScript; draw(); return; }
    const snip = el.closest('[data-col-snippet]');
    if (snip && editor) { const list = SCRIPT_SNIPPETS.filter((s) => s.for.includes(tab.scriptPart)); const text = editor.text; editor.view.dispatch({ changes: { from: text.length, insert: `${text && !text.endsWith('\n') ? '\n' : ''}${list[Number(snip.dataset.colSnippet)].code}\n` } }); return; }
    const openRun = el.closest('[data-col-run-open]');
    if (openRun) { const r = W.state.runs.find((x) => x.id === openRun.dataset.colRunOpen); if (r) app.openTab('runner', { runResult: r.id }, { config: { collectionId: r.collectionId, result: r }, title: `${t('runner.result')} · ${r.name}`, preview: false }); return; }
    const authAct = el.closest('[data-auth-act]');
    if (authAct) { await app.authAction(tab, authAct.dataset.authAct, authAct.dataset.value, { node: node(), redraw: draw, saved: save }); return; }
    const act = el.closest('[data-col-act]')?.dataset.colAct;
    if (!act) return;
    const colId = tab.ref.collectionId;
    const folderId = kind === 'folder' ? tab.ref.itemId : null;
    if (act === 'run') app.services.openRunner({ collectionId: colId, folderId });
    else if (act === 'perf') app.services.openRunner({ collectionId: colId, performance: true });
    else if (act === 'docs') app.services.openDocs(colId);
    else if (act === 'export') app.openTool('export', { collectionId: colId });
    else if (act === 'mock') app.services.newMock(colId);
    else if (act === 'monitor') app.services.newMonitor(colId);
    else if (act === 'fork') app.services.forkCollection(colId);
    else if (act === 'add-request') app.addRequestTo(colId, folderId);
    else if (act === 'add-folder') app.addFolderTo(colId, folderId);
    else if (act === 'edit-docs') { tab.editingDocs = !tab.editingDocs; draw(); }
    else if (act === 'more') app.showMenu([{ id: 'custom:rename', label: t('action.rename'), icon: 'rename' }, { id: 'custom:dup', label: t('action.duplicate'), icon: 'duplicate' }, { id: 'custom:del', label: t('common.delete'), icon: 'trash' }], app.anchorBelow(el.closest('[data-col-act]')), 'context', { handlers: { 'custom:rename': () => app.renameNode(colId, folderId ?? colId), 'custom:dup': () => app.duplicateNode(colId, folderId ?? colId), 'custom:del': () => app.deleteNode(colId, folderId ?? colId) }, header: { icon: kind, title: name() } });
    else if (act === 'merge' || act === 'pull') {
      const fork = col();
      const parent = W.collection(fork.mypm.forkedFrom);
      if (!parent) return;
      const [from, to] = act === 'merge' ? [fork, parent] : [parent, fork];
      const choice = await app.ask({ kind: 'merge', icon: 'merge', title: t(act === 'merge' ? 'col.merge' : 'col.pull'), message: t(act === 'merge' ? 'col.mergeAsk' : 'col.pullAsk', { from: from.info.name, to: to.info.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('common.ok'), icon: 'merge', primary: true }] });
      if (choice !== 'ok') return;
      const keep = { _postman_id: to.info._postman_id, name: to.info.name };
      const copy = structuredClone(from);
      to.item = copy.item; to.auth = copy.auth; to.event = copy.event; to.variable = copy.variable; to.info = { ...copy.info, ...keep };
      W.changed('collections', to.info._postman_id);
      app.notify('success', t('col.merged', { to: to.info.name }));
      draw();
    }
  };
  const onChange = (e) => {
    const el = e.target;
    const n = node();
    if (el.matches('[data-col-auth-type]')) { if (el.value === 'inherit' || el.value === 'none') n.auth = null; else n.auth = { type: el.value, [el.value]: [] }; save(); draw(); return; }
    if (el.closest('[data-auth-form]')) { n.auth = readAuthForm(n.auth, host.querySelector('[data-auth-form]')); save(); if (el.matches('select, input[type="checkbox"]')) draw(); }
  };
  const onInput = (e) => {
    const el = e.target;
    if (el.matches('[data-col-name]')) { if (kind === 'collection') col().info.name = el.value; else node().name = el.value; save(); app.renameTab(tab); app.renderTabsBar(); return; }
    if (el.closest('[data-auth-form]') && el.matches('input:not([type="checkbox"]), textarea')) { const n = node(); n.auth = readAuthForm(n.auth, host.querySelector('[data-auth-form]')); save(); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  draw();
  const off = W.on((p) => { if (p === 'runs' && tab.part === 'runs') draw(); });
  void md;
  return { redraw: draw, refreshVariables: () => editor?.refreshVariables?.(), destroy() { off(); cleanup(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); } };
}
