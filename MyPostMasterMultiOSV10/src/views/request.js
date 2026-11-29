// The HTTP / GraphQL request tab: a header (where it is saved, its name, Save), the request line (method, URL with
// {{variables}}, Send), the request parts (Params, Authorization, Headers, Body, Scripts, Settings) and the response
// below (or beside: settings.responseLayout). The tab edits a draft copy of the item; Save writes it back.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode, prettyJson, prettyXml } from '../editor/code.js';
import { COMMON_HEADERS, COMMON_VALUES, mountKv } from '../ui/kvtable.js';
import { METHODS, scriptOf, setScript, cleanRows } from '../workspace/model.js';
import { parseUrl, setQuery, pathVariables } from '../domain/url.js';
import { mountResponse } from './response.js';
import { authFormHtml, readAuthForm, AUTH_CHOICES } from './authform.js';
import { SCRIPT_SNIPPETS } from './snippets.js';
import { mountGraphqlBody } from './graphql.js';
import { systemHeaders } from '../net/http.js';
import { pointerDrag } from '../ui/dom.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const METHOD_COLORS = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'delete', HEAD: 'head', OPTIONS: 'options' };
export const methodClass = (m) => `m-${METHOD_COLORS[String(m).toUpperCase()] ?? 'other'}`;

const PARTS = ['params', 'auth', 'headers', 'body', 'scripts', 'settings'];
const BODY_MODES = [['none', 'body.none'], ['formdata', 'body.formdata'], ['urlencoded', 'body.urlencoded'], ['raw', 'body.raw'], ['file', 'body.binary'], ['graphql', 'body.graphql']];
const RAW_LANGS = [['text', 'Text'], ['javascript', 'JavaScript'], ['json', 'JSON'], ['html', 'HTML'], ['xml', 'XML']];

/** Per-request settings (protocolProfileBehavior) shown on the Settings part. */
export const REQUEST_SETTINGS = [
  { key: 'protocolVersion', type: 'select', options: [['auto', 'settingsR.httpAuto'], ['http1', 'HTTP/1.x'], ['http2', 'HTTP/2']], def: 'auto' },
  { key: 'strictSSL', type: 'bool', def: null, label: 'settingsR.strictSSL' },
  { key: 'followRedirects', type: 'bool', def: null },
  { key: 'followOriginalHttpMethod', type: 'bool', def: false },
  { key: 'followAuthorizationHeader', type: 'bool', def: false },
  { key: 'removeRefererHeaderOnRedirect', type: 'bool', def: false },
  { key: 'maxRedirects', type: 'number', def: 10 },
  { key: 'requestTimeout', type: 'number', def: 0 },
  { key: 'disableBodyPruning', type: 'bool', def: false },
  { key: 'disableUrlEncoding', type: 'bool', def: false },
  { key: 'disableCookies', type: 'bool', def: false },
  { key: 'tlsDisabledProtocols', type: 'text', def: '' },
  { key: 'tlsCipherSelection', type: 'text', def: '' },
];

export function mountRequest(host, tab, app) {
  const item = tab.draft;
  const req = item.request;
  req.header ??= [];
  req.body ??= { mode: 'none' };
  {
    // stored URLs may hold only raw (imported, samples) or parts that disagree with it: raw is the truth
    const old = typeof req.url === 'string' ? { raw: req.url } : (req.url ?? { raw: '' });
    const parsed = parseUrl(old.raw ?? '');
    const vars = Object.fromEntries((old.variable ?? []).map((v) => [v.key, v]));
    req.url = { ...parsed, query: [...(parsed.query ?? []), ...(old.query ?? []).filter((q) => q.disabled)], variable: pathVariables(old.raw ?? '').map((k) => vars[k] ?? { key: k, value: '' }) };
  }
  tab.part ??= app.settings().lastRequestPart ?? 'params';
  if (item.mypm?.protocol === 'graphql' && tab.part === 'params' && !tab.partChosen) tab.part = 'body';
  const disposers = [];
  const editors = {};
  let kvs = {};
  const dirty = () => app.markDirty(tab);
  const vars = () => app.variableLookup(tab);
  const names = () => app.variableNames(tab);

  host.innerHTML = `<div class="rq ${app.settings().responseLayout === 'side' ? 'side' : ''}">
    <div class="rq-head"></div>
    <div class="rq-bar">
      <select class="rq-method ${methodClass(req.method)}" data-rq-method aria-label="${esc(t('rq.method'))}" data-icon="method">${[...new Set([...METHODS, req.method])].map((m) => `<option value="${esc(m)}" ${m === req.method ? 'selected' : ''}>${esc(m)}</option>`).join('')}<option value="__custom">${esc(t('rq.customMethod'))}</option></select>
      <div class="rq-url" data-rq-url></div>
      <span class="split-button rq-send"><button class="button primary" data-rq-send title="${esc(t('rq.sendTip'))}">${icon('send')}<span>${esc(t('rq.send'))}</span></button><button class="button primary split-arrow" data-rq-send-menu title="${esc(t('rq.sendMore'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>
      <button class="button" data-rq-save title="${esc(t('rq.saveTip'))}">${icon('save')}<span>${esc(t('action.save'))}</span></button>
    </div>
    <div class="rq-split">
      <section class="rq-config">
        <div class="editor-tabs rq-parts" role="tablist"></div>
        <div class="rq-part-body"></div>
      </section>
      <div class="splitter rq-splitter" data-rq-splitter role="separator"></div>
      <section class="rq-response" data-rq-response></section>
    </div></div>`;
  const $ = (sel) => host.querySelector(sel);

  // ── header: breadcrumb, name, save state
  function drawHead() {
    const where = app.locationOf(tab);
    $('.rq-head').innerHTML = `<span class="rq-crumbs">${where.map((w, i) => `<button class="link" data-rq-crumb="${i}">${icon(i === 0 ? 'collection' : 'folder')}<span>${esc(w.name)}</span></button><span class="sep">/</span>`).join('')}</span>
      <input class="rq-name" data-rq-name value="${esc(item.name)}" aria-label="${esc(t('rq.name'))}" spellcheck="false" />
      ${tab.dirty ? `<span class="chip warn" title="${esc(t('rq.unsaved'))}">${icon('dot')}${esc(t('rq.unsavedShort'))}</span>` : ''}
      ${!tab.ref?.collectionId ? `<span class="chip" title="${esc(t('rq.notSavedTip'))}">${icon('info')}${esc(t('rq.notSaved'))}</span>` : ''}
      <span class="grow"></span>
      <button class="small-button" data-rq-examples title="${esc(t('rq.examplesTip'))}">${icon('example')}<span>${esc(t('rq.examples', { n: item.response?.length ?? 0 }))}</span></button>
      <button class="icon-button" data-rq-docs title="${esc(t('rq.docs'))}">${icon('docs')}</button>
      <button class="icon-button" data-rq-code title="${esc(t('rq.code'))}">${icon('codeSnippet')}</button>
      <button class="icon-button" data-rq-more title="${esc(t('common.more'))}" aria-haspopup="true">${icon('more')}</button>`;
  }

  // ── URL
  editors.url = createCode($('[data-rq-url]'), {
    value: req.url.raw ?? '', oneLine: true, language: 'text', placeholder: t('rq.urlPlaceholder'), label: 'URL',
    variables: vars, variableNames: names, describeVariable: app.describeVariable,
    onEnter: () => app.send(tab),
    onChange: (text) => {
      const parsed = parseUrl(text);
      const keepVars = Object.fromEntries((req.url.variable ?? []).map((v) => [v.key, v]));
      const disabledQuery = (req.url.query ?? []).filter((q) => q.disabled);
      req.url = { ...parsed, query: [...(parsed.query ?? []), ...disabledQuery], variable: pathVariables(text).map((k) => keepVars[k] ?? { key: k, value: '' }) };
      dirty();
      if (tab.part === 'params') { kvs.query?.setRows(req.url.query ?? []); kvs.path?.setRows(req.url.variable ?? []); drawPartsCount(); }
      app.requestChanged(tab);
    },
  });

  // ── parts
  function counts() {
    const q = (req.url.query ?? []).filter((x) => !x.disabled).length + (req.url.variable ?? []).length;
    const hd = (req.header ?? []).filter((x) => !x.disabled).length;
    const b = req.body?.mode && req.body.mode !== 'none';
    const s = Number(Boolean(scriptOf(item, 'prerequest').trim())) + Number(Boolean(scriptOf(item, 'test').trim()));
    return { params: q, headers: hd, body: b ? '•' : 0, scripts: s, auth: req.auth === undefined || req.auth === null ? 0 : '•' };
  }
  function drawPartsCount() {
    const c = counts();
    $('.rq-parts').innerHTML = PARTS.map((p) => `<button class="editor-tab ${tab.part === p ? 'active' : ''}" data-rq-part="${p}" role="tab">${icon(`part-${p}`)}<span>${esc(t(`rq.part.${p}`))}</span>${c[p] ? `<span class="badge ${c[p] === '•' ? 'dot' : ''}">${c[p] === '•' ? '' : c[p]}</span>` : ''}</button>`).join('');
  }

  function destroyPart() {
    for (const k of Object.keys(kvs)) kvs[k]?.destroy?.();
    kvs = {};
    for (const k of ['body', 'pre', 'test', 'gql']) { editors[k]?.destroy?.(); delete editors[k]; }
  }

  function drawPart() {
    destroyPart();
    const box = $('.rq-part-body');
    box.className = `rq-part-body part-${tab.part}`;
    if (tab.part === 'params') {
      box.innerHTML = `<div data-kv-query></div>${(req.url.variable ?? []).length ? '<div data-kv-path></div>' : ''}`;
      kvs.query = mountKv(box.querySelector('[data-kv-query]'), { title: t('rq.queryParams'), rows: req.url.query ?? [], lookup: vars, onChange: (rows) => { req.url.query = rows; const raw = setQuery(req.url.raw ?? '', rows.filter((r) => !r.disabled && (r.key || r.value))); req.url.raw = raw; editors.url.setText(raw); dirty(); drawPartsCount(); } });
      if (box.querySelector('[data-kv-path]')) kvs.path = mountKv(box.querySelector('[data-kv-path]'), { title: t('rq.pathVariables'), rows: req.url.variable ?? [], fixedKeys: true, lookup: vars, onChange: (rows) => { req.url.variable = rows; dirty(); } });
    } else if (tab.part === 'headers') {
      const sys = systemHeaders({ method: req.method, url: req.url.raw, headers: cleanRows(req.header).filter((h) => !h.disabled), body: req.body?.mode === 'raw' ? { mode: 'raw', language: req.body.options?.raw?.language ?? 'text' } : req.body?.mode && req.body.mode !== 'none' ? { mode: req.body.mode } : null }, app.settings(), {});
      const off = item.protocolProfileBehavior?.disabledSystemHeaders ?? {};
      tab.showHidden ??= false;
      box.innerHTML = `<div class="rq-hidden-bar"><button class="small-button" data-rq-hidden>${icon(tab.showHidden ? 'eyeOff' : 'eye')}<span>${esc(t(tab.showHidden ? 'rq.hideAuto' : 'rq.showAuto', { n: sys.length }))}</span></button><span class="muted">${esc(t('rq.autoHint'))}</span></div>
        ${tab.showHidden ? `<table class="kv-table auto-headers"><tbody>${sys.map((hh) => `<tr class="${off[hh.key.toLowerCase()] ? 'off' : ''}"><td class="kv-check"><input type="checkbox" data-rq-sys="${esc(hh.key.toLowerCase())}" ${off[hh.key.toLowerCase()] ? '' : 'checked'} ${hh.why === 'body' ? 'disabled' : ''} /></td><td class="kv-key">${esc(hh.key)}</td><td class="kv-value">${esc(hh.why === 'token' ? t('rq.autoToken') : hh.value)}</td><td class="muted">${esc(t(`rq.auto.${hh.why}`))}</td></tr>`).join('')}</tbody></table>` : ''}
        <div data-kv-headers></div>`;
      kvs.headers = mountKv(box.querySelector('[data-kv-headers]'), { title: t('rq.headers'), rows: req.header, lookup: vars, suggestKeys: COMMON_HEADERS, onChange: (rows) => { req.header = rows; dirty(); drawPartsCount(); } });
      void COMMON_VALUES;
    } else if (tab.part === 'auth') {
      drawAuth(box);
    } else if (tab.part === 'body') {
      drawBody(box);
    } else if (tab.part === 'scripts') {
      drawScripts(box);
    } else if (tab.part === 'settings') {
      const p = item.protocolProfileBehavior ?? {};
      const g = app.settings();
      const defaults = { strictSSL: g.sslVerification, followRedirects: g.followRedirects, maxRedirects: g.maxRedirects, requestTimeout: g.requestTimeout, protocolVersion: g.httpVersion };
      box.innerHTML = `<div class="rq-settings">${REQUEST_SETTINGS.map((s) => {
        const v = p[s.key] ?? defaults[s.key] ?? s.def;
        const label = `<span class="row-label">${icon(`set-${s.key}`)}<span>${esc(t(`settingsR.${s.key}`))}</span></span>`;
        const hint = `<small class="muted">${esc(t(`settingsR.${s.key}.hint`))}</small>`;
        let control = '';
        if (s.type === 'bool') control = `<label class="switch"><input type="checkbox" data-rq-set="${s.key}" ${v ? 'checked' : ''} /><span></span></label>`;
        else if (s.type === 'number') control = `<input type="number" min="0" data-rq-set="${s.key}" value="${esc(v ?? 0)}" class="num" />`;
        else if (s.type === 'select') control = `<select data-rq-set="${s.key}">${s.options.map(([val, l]) => `<option value="${val}" ${val === v ? 'selected' : ''}>${esc(l.includes('.') ? t(l) : l)}</option>`).join('')}</select>`;
        else control = `<input type="text" data-rq-set="${s.key}" value="${esc(Array.isArray(v) ? v.join(', ') : v ?? '')}" spellcheck="false" />`;
        return `<div class="row set-row ${s.key in p ? 'changed' : ''}"><div>${label}${hint}</div><span class="row-control">${control}${s.key in p ? `<button class="icon-button" data-rq-set-reset="${s.key}" title="${esc(t('settingsR.reset'))}">${icon('undo')}</button>` : ''}</span></div>`;
      }).join('')}</div>`;
    }
  }

  function drawAuth(box) {
    const inherited = req.auth == null;
    const parentAuth = app.inheritedAuth(tab);
    box.innerHTML = `<div class="auth-wrap">
      <aside class="auth-side">
        <label class="row-label">${icon('auth')}<span>${esc(t('auth.type'))}</span></label>
        <select data-rq-auth-type data-icon="auth">${[['inherit', t('auth.inherit')], ...AUTH_CHOICES.map((a) => [a.id, a.label])].map(([v, l]) => `<option value="${v}" ${(inherited ? 'inherit' : req.auth.type) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <p class="muted small">${esc(inherited ? t('auth.inheritHint', { from: parentAuth?.from ?? t('auth.nothing'), type: parentAuth ? AUTH_CHOICES.find((a) => a.id === parentAuth.auth.type)?.label ?? parentAuth.auth.type : t('auth.none') }) : t(`authhint.${req.auth.type}`, null, ''))}</p>
        <p class="muted small">${icon('lock')}<span>${esc(t('auth.varHint'))}</span></p>
      </aside>
      <div class="auth-form" data-auth-form>${inherited ? `<div class="empty-hint">${icon('inherit')}<span>${esc(t('auth.inheritBody'))}</span></div>` : authFormHtml(req.auth, { tokens: app.workspace.state.tokens, desktop: app.desktop })}</div></div>`;
  }

  function drawBody(box) {
    const b = req.body;
    const mode = b.mode ?? 'none';
    const lang = b.options?.raw?.language ?? 'json';
    box.innerHTML = `<div class="body-bar">${BODY_MODES.map(([m, l]) => `<label class="radio"><input type="radio" name="bm-${tab.id}" value="${m}" data-rq-body-mode ${mode === m ? 'checked' : ''} /><span>${esc(t(l))}</span></label>`).join('')}
      ${mode === 'raw' ? `<select data-rq-raw-lang class="small" aria-label="${esc(t('body.language'))}">${RAW_LANGS.map(([v, l]) => `<option value="${v}" ${v === lang ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="grow"></span><button class="small-button" data-rq-beautify title="${esc(t('body.beautify'))}">${icon('beautify')}<span>${esc(t('body.beautify'))}</span></button>` : '<span class="grow"></span>'}
      ${mode === 'graphql' ? `<button class="small-button" data-rq-gql-schema title="${esc(t('gql.fetchTip'))}">${icon('refresh')}<span>${esc(t('gql.fetch'))}</span></button>` : ''}
      </div><div class="body-main" data-body-main></div>`;
    const main = box.querySelector('[data-body-main]');
    if (mode === 'none') main.innerHTML = `<div class="empty-hint">${icon('bodyNone')}<span>${esc(t('body.noneHint'))}</span></div>`;
    else if (mode === 'raw') {
      main.innerHTML = '<div class="code-host"></div>';
      editors.body = createCode(main.firstChild, { value: b.raw ?? '', language: lang, variables: vars, variableNames: names, describeVariable: app.describeVariable, onChange: (text) => { b.raw = text; dirty(); }, onSubmit: () => app.send(tab), tabSize: app.settings().indentSize ?? 2, wrap: app.settings().editorWrap });
    } else if (mode === 'urlencoded') {
      kvs.form = mountKv(main, { rows: b.urlencoded ?? [], lookup: vars, onChange: (rows) => { b.urlencoded = rows; dirty(); } });
    } else if (mode === 'formdata') {
      kvs.form = mountKv(main, { rows: b.formdata ?? [], columns: ['key', 'type', 'value', 'contentType', 'description'], lookup: vars, chooseFile: () => app.chooseBodyFile({ multiple: true }), fileName: app.fileName, onChange: (rows) => { b.formdata = rows; dirty(); } });
    } else if (mode === 'file') {
      const src = b.file?.src;
      main.innerHTML = `<div class="binary-body"><button class="button" data-rq-binary>${icon('folderOpen')}<span>${esc(src ? app.fileName(src) : t('body.chooseFile'))}</span></button>${src ? `<span class="muted">${esc(src)}</span><button class="icon-button" data-rq-binary-clear title="${esc(t('kv.clearFiles'))}">${icon('close')}</button>` : `<span class="muted">${esc(t('body.binaryHint'))}</span>`}</div>`;
    } else if (mode === 'graphql') {
      b.graphql ??= { query: '', variables: '' };
      editors.gql = mountGraphqlBody(main, { tab, app, graphql: b.graphql, vars, names, onChange: () => dirty() });
    }
  }

  function drawScripts(box) {
    tab.scriptPart ??= 'prerequest';
    const which = tab.scriptPart;
    const code = scriptOf(item, which);
    box.innerHTML = `<div class="scripts-wrap"><nav class="scripts-nav">
        ${['prerequest', 'test'].map((w) => `<button class="side-tab ${which === w ? 'active' : ''}" data-rq-script="${w}">${icon(w === 'prerequest' ? 'preScript' : 'testScript')}<span>${esc(t(`scripts.${w}`))}</span>${scriptOf(item, w).trim() ? '<span class="badge dot"></span>' : ''}</button>`).join('')}
        <p class="muted small">${esc(t(`scripts.${which}Hint`))}</p></nav>
      <div class="code-host script-host"></div>
      <aside class="snippets"><h4>${icon('snippet')}<span>${esc(t('scripts.snippets'))}</span></h4><div class="snippet-list">${SCRIPT_SNIPPETS.filter((s) => s.for.includes(which)).map((s, i) => `<button class="snippet" data-rq-snippet="${i}" title="${esc(s.code)}">${icon('plus')}<span>${esc(t(s.label))}</span></button>`).join('')}</div></aside></div>`;
    editors[which === 'prerequest' ? 'pre' : 'test'] = createCode(box.querySelector('.script-host'), { value: code, language: 'javascript', variableNames: names, variables: vars, scriptApi: app.scriptCompletions, onChange: (text) => { setScript(item, which, text); dirty(); }, onSubmit: () => app.send(tab), tabSize: 2, wrap: app.settings().editorWrap });
  }

  // ── events
  const onClick = async (e) => {
    const el = e.target;
    const part = el.closest('[data-rq-part]');
    if (part) { tab.part = part.dataset.rqPart; tab.partChosen = true; app.updateSettings({ lastRequestPart: tab.part }, { quiet: true }); drawPartsCount(); drawPart(); return; }
    if (el.closest('[data-rq-send]')) return app.send(tab);
    if (el.closest('[data-rq-send-menu]')) return app.sendMenu(tab, el.closest('[data-rq-send-menu]'));
    if (el.closest('[data-rq-save]')) return app.saveTab(tab);
    if (el.closest('[data-rq-more]')) return app.requestMenu(tab, el.closest('[data-rq-more]'));
    if (el.closest('[data-rq-code]')) return app.showCode(tab);
    if (el.closest('[data-rq-docs]')) return app.showRightTab('docs');
    if (el.closest('[data-rq-examples]')) return app.examplesMenu(tab, el.closest('[data-rq-examples]'));
    const crumb = el.closest('[data-rq-crumb]');
    if (crumb) return app.openLocation(tab, Number(crumb.dataset.rqCrumb));
    if (el.closest('[data-rq-hidden]')) { tab.showHidden = !tab.showHidden; drawPart(); return; }
    const sc = el.closest('[data-rq-script]');
    if (sc) { tab.scriptPart = sc.dataset.rqScript; drawPart(); return; }
    const snip = el.closest('[data-rq-snippet]');
    if (snip) {
      const list = SCRIPT_SNIPPETS.filter((s) => s.for.includes(tab.scriptPart));
      const ed = editors[tab.scriptPart === 'prerequest' ? 'pre' : 'test'];
      const text = ed.text;
      ed.view.dispatch({ changes: { from: text.length, insert: `${text && !text.endsWith('\n') ? '\n' : ''}${list[Number(snip.dataset.rqSnippet)].code}\n` } });
      ed.focus();
      return;
    }
    if (el.closest('[data-rq-beautify]')) {
      const lang = req.body.options?.raw?.language ?? 'json';
      const before = editors.body.text;
      const pretty = lang === 'json' ? prettyJson(before, app.settings().indentSize ?? 2) : ['xml', 'html'].includes(lang) ? prettyXml(before, app.settings().indentSize ?? 2) : before;
      if (pretty === before) app.notify('info', t('body.beautifyNone')); else editors.body.setText(pretty);
      return;
    }
    if (el.closest('[data-rq-binary]')) { const src = await app.chooseBodyFile({ multiple: false }); if (src) { req.body.file = { src }; dirty(); drawPart(); } return; }
    if (el.closest('[data-rq-binary-clear]')) { req.body.file = {}; dirty(); drawPart(); return; }
    if (el.closest('[data-rq-gql-schema]')) return editors.gql?.fetchSchema();
    const authAct = el.closest('[data-auth-act]');
    if (authAct) return app.authAction(tab, authAct.dataset.authAct, authAct.dataset.value, { redraw: () => drawPart(), auth: req.auth });
    const reset = el.closest('[data-rq-set-reset]');
    if (reset) { delete item.protocolProfileBehavior?.[reset.dataset.rqSetReset]; dirty(); drawPart(); }
    return undefined;
  };
  const onChange = (e) => {
    const el = e.target;
    if (el.matches('[data-rq-method]')) {
      let m = el.value;
      if (m === '__custom') { app.promptText({ title: t('rq.customMethod'), value: 'PROPFIND', glyph: 'method' }).then((v) => { const custom = String(v ?? '').trim().toUpperCase(); if (custom) { req.method = custom; dirty(); redraw(); } else el.value = req.method; }); return; }
      req.method = m;
      el.className = `rq-method ${methodClass(m)}`;
      dirty();
      app.requestChanged(tab);
      return;
    }
    if (el.matches('[data-rq-body-mode]')) {
      req.body.mode = el.value;
      if (el.value === 'raw') req.body.options = { raw: { language: req.body.options?.raw?.language ?? 'json' } };
      if (el.value === 'graphql') req.body.graphql ??= { query: '', variables: '' };
      dirty(); drawPart(); drawPartsCount(); return;
    }
    if (el.matches('[data-rq-raw-lang]')) { req.body.options = { raw: { language: el.value } }; editors.body?.setLanguage(el.value); dirty(); return; }
    if (el.matches('[data-rq-auth-type]')) {
      if (el.value === 'inherit') delete req.auth; else req.auth = { type: el.value, [el.value]: [] };
      dirty(); drawPart(); drawPartsCount(); return;
    }
    if (el.closest('[data-auth-form]')) { req.auth = readAuthForm(req.auth, host.querySelector('[data-auth-form]')); dirty(); if (el.matches('select, input[type="checkbox"]')) drawPart(); return; }
    if (el.matches('[data-rq-set]')) {
      const key = el.dataset.rqSet;
      const def = REQUEST_SETTINGS.find((s) => s.key === key);
      item.protocolProfileBehavior ??= {};
      item.protocolProfileBehavior[key] = def.type === 'bool' ? el.checked : def.type === 'number' ? Number(el.value) || 0 : key.startsWith('tls') ? el.value.split(',').map((x) => x.trim()).filter(Boolean) : el.value;
      dirty(); drawPart(); return;
    }
    if (el.matches('[data-rq-sys]')) {
      item.protocolProfileBehavior ??= {};
      const d = (item.protocolProfileBehavior.disabledSystemHeaders ??= {});
      if (el.checked) delete d[el.dataset.rqSys]; else d[el.dataset.rqSys] = true;
      dirty(); drawPart();
    }
  };
  const onInput = (e) => {
    const el = e.target;
    if (el.matches('[data-rq-name]')) { item.name = el.value; dirty(); app.renameTab(tab); return; }
    if (el.closest('[data-auth-form]') && el.matches('input[type="text"], input[type="password"], textarea, input:not([type])')) { req.auth = readAuthForm(req.auth, host.querySelector('[data-auth-form]')); dirty(); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);

  // the splitter between request and response
  const splitter = $('[data-rq-splitter]');
  splitter.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const side = host.querySelector('.rq').classList.contains('side');
    const box = $('.rq-split').getBoundingClientRect();
    const start = app.settings()[side ? 'responseWidthShare' : 'responseHeightShare'] ?? 0.5;
    pointerDrag(event, {
      cursor: side ? 'col-resize' : 'row-resize',
      move: (dx, dy) => { const share = Math.max(0.15, Math.min(0.85, start - (side ? dx / box.width : dy / box.height))); host.querySelector('.rq').style.setProperty('--resp-share', String(share)); tab.share = share; },
      end: (ev, moved) => { if (moved) app.updateSettings({ [side ? 'responseWidthShare' : 'responseHeightShare']: tab.share }, { quiet: true }); },
    });
  });

  const response = mountResponse($('[data-rq-response]'), tab, app);

  function redraw() {
    const sel = host.querySelector('[data-rq-method]');
    sel.innerHTML = [...new Set([...METHODS, req.method])].map((m) => `<option value="${esc(m)}" ${m === req.method ? 'selected' : ''}>${esc(m)}</option>`).join('') + `<option value="__custom">${esc(t('rq.customMethod'))}</option>`;
    sel.className = `rq-method ${methodClass(req.method)}`;
    editors.url.setText(req.url.raw ?? '');
    drawHead(); drawPartsCount(); drawPart();
    host.querySelector('.rq').classList.toggle('side', app.settings().responseLayout === 'side');
    host.querySelector('.rq').style.setProperty('--resp-share', String(app.settings()[app.settings().responseLayout === 'side' ? 'responseWidthShare' : 'responseHeightShare'] ?? 0.5));
  }
  redraw();

  return {
    redraw,
    drawHead,
    refreshVariables() { for (const ed of Object.values(editors)) ed?.refreshVariables?.(); for (const kv of Object.values(kvs)) kv?.redraw?.(); },
    response,
    focusUrl() { editors.url.focus(); },
    destroy() { destroyPart(); editors.url.destroy(); response.destroy(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); for (const d of disposers) d(); host.innerHTML = ''; },
  };
}
