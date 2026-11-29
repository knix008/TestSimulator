// The tool windows (each an OS window of its own, `popup-<kind>`; a frame on the web), opened from the toolbar:
// import, export, code snippet, environments, cookies, vault, certificates, proxy, OAuth 2.0 tokens, workspaces,
// capture, and the utilities (JWT decoder, encoder / decoder, hashes and HMAC, timestamps, JSONPath tester, text
// compare, dynamic variables), plus `form` — the general dialog the main window fills with fields.
//
// A tool that needs the workspace asks the main window (`call(op, args)` → action "tool" → src/tools/host.js →
// reply "tool-reply"); the utilities compute here.
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const TOOL_SIZES = {
  form: { width: 560, height: 300 },
  import: { width: 820, height: 620 },
  export: { width: 700, height: 560 },
  code: { width: 980, height: 700 },
  environments: { width: 860, height: 600 },
  cookies: { width: 1000, height: 660 },
  vault: { width: 860, height: 600 },
  certificates: { width: 900, height: 620 },
  proxy: { width: 700, height: 560 },
  tokens: { width: 960, height: 620 },
  workspaces: { width: 820, height: 560 },
  capture: { width: 760, height: 560 },
  jwt: { width: 980, height: 700 },
  encoder: { width: 900, height: 640 },
  hash: { width: 860, height: 600 },
  timestamp: { width: 720, height: 560 },
  jsonpath: { width: 1000, height: 700 },
  compare: { width: 1100, height: 720 },
  dynamic: { width: 900, height: 660 },
};
export const TOOL_KINDS = Object.keys(TOOL_SIZES);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let ctx = null;
const st = {};
let seq = 0;
const waiting = new Map();
let bound = false;

function call(op, args = {}) {
  seq += 1;
  const id = seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    ctx.action('tool', { tool: ctx.kind, op, args, seq: id });
    setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); reject(new Error(t('tool.timeout'))); } }, 600_000);
  });
}

export function toolHostMessage(message) {
  if (message?.type === 'tool-reply') {
    const w = waiting.get(message.seq);
    if (!w) return true;
    waiting.delete(message.seq);
    if (message.error) w.reject(new Error(message.error)); else w.resolve(message.result);
    return true;
  }
  if (message?.type === 'tool-refresh') { for (const k of Object.keys(S())) if (k.startsWith('data')) delete S()[k]; S().loaded = false; draw(); return true; }
  return false;
}

const S = () => (st[ctx.kind] ??= {});
async function guarded(work) {
  S().error = '';
  ctx.root.querySelector('.popup')?.classList.add('busy');
  try { return await work(); } catch (error) { S().error = String(error?.message ?? error); draw(); return null; } finally { ctx.root.querySelector('.popup')?.classList.remove('busy'); }
}

// ── markup helpers
const sel = (key, options, current, label = '') => `<select data-tw="${key}" title="${esc(label)}" aria-label="${esc(label)}">${options.map(([v, l, g]) => `<option value="${esc(v)}" ${g ? `data-icon="${g}"` : ''} ${String(v) === String(current) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const check = (key, label, on) => `<label class="tw-check" title="${esc(label)}"><input type="checkbox" data-tw="${key}" ${on ? 'checked' : ''} /><span>${esc(label)}</span></label>`;
const input = (key, value, placeholder = '', extra = '') => `<input type="text" data-tw="${key}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" spellcheck="false" ${extra} />`;
const area = (key, value, placeholder = '', rows = 8, extra = '') => `<textarea data-tw="${key}" rows="${rows}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" spellcheck="false" ${extra}>${esc(value ?? '')}</textarea>`;
const btn = (action, label, glyph, cls = '', extra = '') => `<button class="button ${cls}" data-tw-act="${action}" title="${esc(label)}" ${extra}>${icon(glyph)}<span>${esc(label)}</span></button>`;
const ibtn = (action, label, glyph, extra = '') => `<button class="icon-button" data-tw-act="${action}" title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon(glyph)}</button>`;
const seg = (key, options, current) => `<span class="segmented">${options.map(([v, l]) => `<button class="segment ${String(v) === String(current) ? 'active' : ''}" data-tw-set="${key}" data-value="${esc(v)}" title="${esc(l)}">${esc(l)}</button>`).join('')}</span>`;
const row = (glyph, label, control) => `<div class="row" title="${esc(label)}"><span class="row-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="row-control">${control}</span></div>`;
const errorLine = () => (S().error ? `<div class="tw-error">${icon('error')}<span>${esc(S().error)}</span></div>` : '');
const status = () => (S().status ? `<div class="tw-status">${icon('check')}<span>${esc(S().status)}</span></div>` : '');
const out = (text, cls = '') => `<pre class="raw tw-out ${cls}" data-keep-scroll="out">${esc(text ?? '')}</pre>`;
const copyBtn = (text) => `<button class="icon-button" data-tw-copy="${esc(text)}" title="${esc(t('action.copy'))}">${icon('copy')}</button>`;

/** Loads data from the host once per opening. */
function load(op, args = {}) {
  const s = S();
  if (s.loaded || s.loading) return s.data;
  s.loading = true;
  call(op, args).then((data) => { s.data = data; s.loaded = true; s.loading = false; draw(); }).catch((error) => { s.error = error.message; s.loading = false; s.loaded = true; draw(); });
  return null;
}
const reload = () => { S().loaded = false; S().data = null; draw(); };
const loading = () => `<div class="empty-hint">${icon('hourglass')}<span>${esc(t('tool.loading'))}</span></div>`;

// ── form (general dialog)
function formBody() {
  const p = ctx.params;
  const s = S();
  s.values ??= Object.fromEntries((p.fields ?? []).filter((f) => f.key).map((f) => [f.key, f.value ?? (f.type === 'check' ? false : '')]));
  const v = s.values;
  const fieldHtml = (f) => {
    if (f.when && !Object.entries(f.when).every(([k, want]) => (Array.isArray(want) ? want.includes(v[k]) : v[k] === want))) return '';
    const label = `<span class="row-label">${icon(f.icon ?? 'edit')}<span>${esc(f.label)}</span></span>`;
    if (f.type === 'check') return `<label class="tw-check" title="${esc(f.label)}"><input type="checkbox" data-tw-field="${f.key}" ${v[f.key] ? 'checked' : ''} /><span>${esc(f.label)}</span></label>`;
    let control;
    if (f.type === 'select') control = `<select data-tw-field="${f.key}" ${f.icon ? `data-icon="${f.icon}"` : ''} aria-label="${esc(f.label)}">${f.options.map(([val, l, g]) => `<option value="${esc(val)}" ${g ? `data-icon="${g}"` : ''} ${String(val) === String(v[f.key]) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (f.type === 'segmented') control = `<span class="segmented">${f.options.map(([val, l]) => `<button class="segment ${String(val) === String(v[f.key]) ? 'active' : ''}" data-tw-seg="${f.key}" data-value="${esc(val)}" title="${esc(l)}">${esc(l)}</button>`).join('')}</span>`;
    else if (f.type === 'password') control = `<input type="password" data-tw-field="${f.key}" value="${esc(v[f.key])}" autocomplete="off" aria-label="${esc(f.label)}" data-autofocus />`;
    else if (f.type === 'textarea') control = `<textarea data-tw-field="${f.key}" rows="${f.rows ?? 4}" spellcheck="false">${esc(v[f.key])}</textarea>`;
    else control = `<input type="text" data-tw-field="${f.key}" value="${esc(v[f.key])}" placeholder="${esc(f.placeholder ?? '')}" spellcheck="false" aria-label="${esc(f.label)}" data-autofocus />`;
    return `<div class="row" title="${esc(f.hint ?? f.label)}">${label}<span class="row-control">${control}</span></div>`;
  };
  const html = `${p.message ? `<p class="tw-message">${esc(p.message)}</p>` : ''}<div class="tw-rows">${(p.fields ?? []).map(fieldHtml).join('')}</div>${errorLine()}`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.cancel'), 'close')}${btn('form-ok', p.okLabel ?? t('common.ok'), p.okIcon ?? 'check', 'primary')}`;
  return { icon: p.icon ?? 'edit', title: p.title ?? '', html, foot };
}

// ── import
function importBody() {
  const s = S();
  s.mode ??= 'file';
  s.text ??= '';
  s.strategy ??= 'tags';
  const det = s.detected;
  const html = `<div class="tw-import">${seg('mode', [['file', t('import.file')], ['folder', t('import.folder')], ['link', t('import.link')], ['raw', t('import.raw')]], s.mode)}
    ${s.mode === 'file' ? `<div class="drop-zone" data-tw-act="imp-pick">${icon('importFile')}<b>${esc(t('import.pick'))}</b><span class="muted">${esc(t('import.formats'))}</span></div>` : ''}
    ${s.mode === 'folder' ? `<div class="drop-zone" data-tw-act="imp-folder">${icon('folderOpen')}<b>${esc(t('import.pickFolder'))}</b><span class="muted">${esc(t('import.folderHint'))}</span></div>` : ''}
    ${s.mode === 'link' ? `<div class="tw-line">${input('url', s.url ?? '', 'https://…/openapi.json')}${btn('imp-fetch', t('import.fetch'), 'download')}</div>` : ''}
    ${s.mode === 'raw' ? `${area('text', s.text, t('import.rawHint'), 12)}${btn('imp-detect', t('import.detect'), 'search')}` : ''}
    ${s.files?.length ? `<div class="tw-files">${s.files.map((f) => `<div class="list-row">${icon('file')}<span class="tree-name">${esc(f.name)}</span><small class="muted">${esc(f.format ?? '')}</small></div>`).join('')}</div>` : ''}
    ${det ? `<p class="${det.format === 'unknown' ? 'bad' : 'ok'}">${icon(det.format === 'unknown' ? 'warning' : 'check')}<span>${esc(t('import.detected', { format: t(`fmt.${det.format}`, null, det.format), version: det.version ?? '' }))}</span></p>` : ''}
    ${row('folder', t('import.strategy'), sel('strategy', [['tags', t('import.byTags')], ['paths', t('import.byPaths')]], s.strategy))}
    <p class="muted small">${icon('info')}<span>${esc(t('import.supported'))}</span></p>${errorLine()}${status()}</div>`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('imp-run', t('action.import'), 'importFile', 'primary', s.text || s.files?.length ? '' : 'disabled')}`;
  return { icon: 'importFile', title: t('action.import'), html, foot };
}

// ── export
function exportBody() {
  const data = load('exportTargets');
  const s = S();
  if (!data) return { icon: 'exportFile', title: t('action.export'), html: loading() };
  s.what ??= ctx.params.collectionId ? `col:${ctx.params.collectionId}` : ctx.params.environmentId ? `env:${ctx.params.environmentId}` : data.collections[0] ? `col:${data.collections[0].id}` : 'dump';
  s.format ??= 'v2.1';
  const isCol = s.what.startsWith('col:');
  const html = `<div class="tw-rows">${row('exportFile', t('export.what'), sel('what', [...data.collections.map((c) => [`col:${c.id}`, `${t('tabkind.collection')}: ${c.name}`, 'collection']), ['env:globals', t('env.globals'), 'globals'], ...data.environments.map((e) => [`env:${e.id}`, `${t('tabkind.environment')}: ${e.name}`, 'environment']), ['dump', t('export.dump'), 'database']], s.what))}
    ${isCol ? row('code', t('export.format'), sel('format', [['v2.1', 'Postman Collection v2.1'], ['v2.0', 'Postman Collection v2.0'], ['openapi3', 'OpenAPI 3.0 (YAML)'], ['openapi3json', 'OpenAPI 3.0 (JSON)'], ['openapi31', 'OpenAPI 3.1 (YAML)'], ['curl', t('export.curlScript')], ['har', 'HAR 1.2']], s.format)) : ''}
    ${!isCol ? `<p class="muted small">${esc(t(s.what === 'dump' ? 'export.dumpHint' : 'export.envHint'))}</p>` : ''}
    ${s.what.startsWith('env:') || s.what === 'dump' ? check('withCurrent', t('export.withCurrent'), s.withCurrent) : ''}</div>${errorLine()}${status()}`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('exp-copy', t('export.copy'), 'copy')}${btn('exp-run', t('export.save'), 'save', 'primary')}`;
  return { icon: 'exportFile', title: t('action.export'), html, foot };
}

// ── code snippet
function codeBody() {
  const s = S();
  if (!s.loaded && !s.loading) { s.loading = true; call('code', { lang: s.lang, variant: s.variant }).then((r) => { s.data = r; s.lang = r.lang; s.variant = r.variant; s.loaded = true; s.loading = false; draw(); }).catch((e) => { s.error = e.message; s.loaded = true; s.loading = false; draw(); }); }
  const d = s.data;
  if (!d) return { icon: 'codeSnippet', title: t('tool.code'), html: s.error ? errorLine() : loading() };
  const html = `<div class="tw-code"><aside class="code-langs">${d.languages.map((l) => `<div class="lang-group"><b>${esc(l.label)}</b>${l.variants.map((v) => `<button class="list-row ${l.id === s.lang && v.id === s.variant ? 'active' : ''}" data-tw-act="code-pick:${esc(`${l.id}|${v.id}`)}">${esc(v.label)}</button>`).join('')}</div>`).join('')}</aside>
    <section><div class="tw-line"><b>${esc(d.title)}</b><span class="grow"></span>${check('resolve', t('right.codeResolve'), d.resolve)}${btn('code-options', t('right.codeOptions'), 'gear')}${btn('code-copy', t('action.copy'), 'copy', 'primary')}</div>${out(d.code, 'code-out')}</section></div>${errorLine()}`;
  return { icon: 'codeSnippet', title: t('tool.code'), html };
}

// ── environments manager
function environmentsBody() {
  const d = load('envList');
  if (!d) return { icon: 'environment', title: t('tool.environments'), html: loading() };
  const html = `<div class="tw-list"><div class="tw-line">${btn('env-new', t('env.new'), 'environmentNew', 'primary')}${btn('env-import', t('action.import'), 'importFile')}<span class="grow"></span><span class="muted">${esc(t('env.count', { n: d.list.length }))}</span></div>
    <div class="list-row ${!d.active ? 'active' : ''}"><button class="icon-button" data-tw-act="env-use:">${icon(!d.active ? 'checkCircle' : 'circle')}</button><span class="tree-name">${esc(t('env.noEnvironment'))}</span></div>
    ${d.list.map((e) => `<div class="list-row ${d.active === e.id ? 'active' : ''}"><button class="icon-button" data-tw-act="env-use:${esc(e.id)}" title="${esc(t('env.activate'))}">${icon(d.active === e.id ? 'checkCircle' : 'circle')}</button>${e.color ? `<span class="env-color" style="background:${esc(e.color)}"></span>` : ''}<span class="tree-name">${esc(e.name)}</span><small class="muted">${esc(t('env.vars', { n: e.count }))}</small>
      ${ibtn(`env-open:${e.id}`, t('common.open'), 'edit')}${ibtn(`env-dup:${e.id}`, t('action.duplicate'), 'duplicate')}${ibtn(`env-export:${e.id}`, t('action.export'), 'exportFile')}${ibtn(`env-del:${e.id}`, t('common.delete'), 'trash')}</div>`).join('')}
    <div class="list-row">${icon('globals')}<span class="tree-name">${esc(t('env.globals'))}</span><small class="muted">${esc(t('env.vars', { n: d.globals }))}</small>${ibtn('env-open:globals', t('common.open'), 'edit')}</div></div>${errorLine()}`;
  return { icon: 'environment', title: t('tool.environments'), html };
}

// ── cookies
function cookiesBody() {
  const d = load('cookiesList');
  const s = S();
  if (!d) return { icon: 'cookie', title: t('tool.cookies'), html: loading() };
  const domains = [...new Set(d.cookies.map((c) => c.domain))].sort();
  s.domain ??= domains[0] ?? '';
  const list = d.cookies.filter((c) => c.domain === s.domain);
  const ed = s.edit;
  const html = `<div class="tw-cookies"><aside><div class="tw-line">${input('newDomain', s.newDomain ?? '', t('cookie.addDomain'))}${ibtn('ck-add-domain', t('cookie.addDomain'), 'plus')}</div>
      ${domains.map((dm) => `<button class="list-row ${dm === s.domain ? 'active' : ''}" data-tw-act="ck-domain:${esc(dm)}">${icon('globe')}<span class="tree-name">${esc(dm)}</span><small>${d.cookies.filter((c) => c.domain === dm).length}</small></button>`).join('') || `<p class="muted">${esc(t('cookie.none'))}</p>`}
      <div class="tw-line">${btn('ck-clear', t('cookie.clearAll'), 'clear', 'danger', d.cookies.length ? '' : 'disabled')}</div>
      <h4>${icon('shield')}<span>${esc(t('cookie.allowlist'))}</span></h4><p class="muted small">${esc(t('cookie.allowlistHint'))}</p>${area('allow', s.allow ?? d.allowlist.join('\n'), 'example.com', 4)}${btn('ck-allow', t('action.save'), 'save')}</aside>
    <section>${s.domain ? `<div class="tw-line"><b>${esc(s.domain)}</b><span class="grow"></span>${btn('ck-new', t('cookie.new'), 'plus', 'primary')}${btn('ck-del-domain', t('cookie.deleteDomain'), 'trash')}</div>
      <table class="kv-table ro"><thead><tr><th>${esc(t('cookie.name'))}</th><th>${esc(t('cookie.value'))}</th><th>${esc(t('cookie.path'))}</th><th>${esc(t('cookie.expires'))}</th><th>HttpOnly</th><th>Secure</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr><td class="mono">${esc(c.name)}</td><td class="mono">${esc(String(c.value).slice(0, 60))}</td><td>${esc(c.path)}</td><td>${esc(c.expires ? new Date(c.expires).toLocaleString() : t('cookie.session'))}</td><td>${c.httpOnly ? icon('check') : ''}</td><td>${c.secure ? icon('check') : ''}</td><td>${ibtn(`ck-edit:${c.name}|${c.path}`, t('right.edit'), 'edit')}${ibtn(`ck-del:${c.name}|${c.path}`, t('common.delete'), 'trash')}</td></tr>`).join('')}</tbody></table>` : ''}
      ${ed ? `<div class="tw-rows cookie-edit"><h4>${icon('cookie')}<span>${esc(t('cookie.edit'))}</span></h4>${area('raw', ed.raw, 'name=value; Path=/; Expires=…; HttpOnly; Secure', 3)}<div class="tw-line"><span class="grow"></span>${btn('ck-cancel', t('common.cancel'), 'close')}${btn('ck-save', t('action.save'), 'save', 'primary')}</div></div>` : ''}</section></div>${errorLine()}${status()}`;
  return { icon: 'cookie', title: t('tool.cookies'), html };
}

// ── vault
function vaultBody() {
  const d = load('vaultState');
  const s = S();
  if (!d) return { icon: 'vault', title: t('vault.title'), html: loading() };
  let html;
  if (!d.open) {
    html = `<div class="tw-rows vault-lock">${icon('vault')}<p>${esc(t(d.set ? 'vault.lockedHint' : 'vault.newHint'))}</p>
      ${row('key', t('vault.password'), `<input type="password" data-tw="password" value="${esc(s.password ?? '')}" data-autofocus autocomplete="off" />`)}
      ${!d.set ? row('key', t('crypt.again'), `<input type="password" data-tw="password2" value="${esc(s.password2 ?? '')}" autocomplete="off" />`) : ''}
      <div class="tw-line"><span class="grow"></span>${d.set ? btn('vault-reset', t('vault.reset'), 'trash', 'danger') : ''}${btn('vault-unlock', t(d.set ? 'vault.unlock' : 'vault.create'), 'unlock', 'primary')}</div></div>`;
  } else {
    s.secrets ??= structuredClone(d.secrets);
    html = `<div class="tw-vault"><p class="muted small">${icon('info')}<span>${esc(t('vault.hint'))}</span></p>
      <table class="kv-table"><thead><tr><th></th><th>${esc(t('kv.key'))}</th><th>${esc(t('kv.value'))}</th><th>${esc(t('vault.domains'))}</th><th></th></tr></thead><tbody>
      ${s.secrets.map((x, i) => `<tr><td><input type="checkbox" data-vs="${i}" data-k="enabled" ${x.enabled !== false ? 'checked' : ''} /></td><td><input data-vs="${i}" data-k="key" value="${esc(x.key)}" spellcheck="false" /></td><td><input type="password" data-vs="${i}" data-k="value" value="${esc(x.value)}" autocomplete="off" /></td><td><input data-vs="${i}" data-k="domains" value="${esc((x.allowedDomains ?? []).join(', '))}" placeholder="*" spellcheck="false" /></td><td>${ibtn(`vs-del:${i}`, t('common.delete'), 'trash')}${copyBtn(`{{vault:${x.key}}}`)}</td></tr>`).join('')}</tbody></table>
      <div class="tw-line">${btn('vs-add', t('vault.add'), 'plus')}<span class="grow"></span>${btn('vault-lock', t('vault.lock'), 'lock')}${btn('vault-save', t('action.save'), 'save', 'primary')}</div></div>`;
  }
  return { icon: 'vault', title: t('vault.title'), html: html + errorLine() + status() };
}

// ── certificates
function certificatesBody() {
  const d = load('certsGet');
  const s = S();
  if (!d) return { icon: 'certificate', title: t('tool.certificates'), html: loading() };
  s.certs ??= structuredClone(d);
  const c = s.certs;
  const html = `<div class="tw-certs">${!ctx.desktop ? `<p class="warn">${icon('warning')}<span>${esc(t('certs.desktopOnly'))}</span></p>` : ''}
    <h4>${icon('shield')}<span>${esc(t('certs.ca'))}</span></h4>${check('caOn', t('certs.caOn'), c.ca?.enabled)}
    <div class="tw-files">${(c.ca?.paths ?? []).map((p, i) => `<div class="list-row">${icon('certificate')}<span class="tree-name mono">${esc(p)}</span>${ibtn(`ca-del:${i}`, t('common.delete'), 'trash')}</div>`).join('')}</div>${btn('ca-add', t('certs.addCa'), 'plus')}
    <h4>${icon('certificate')}<span>${esc(t('certs.client'))}</span></h4><p class="muted small">${esc(t('certs.clientHint'))}</p>
    <table class="kv-table"><thead><tr><th></th><th>${esc(t('certs.host'))}</th><th>${esc(t('certs.port'))}</th><th>CRT</th><th>KEY</th><th>PFX</th><th>${esc(t('certs.passphrase'))}</th><th></th></tr></thead><tbody>
    ${(c.client ?? []).map((x, i) => `<tr><td><input type="checkbox" data-cc="${i}" data-k="enabled" ${x.enabled !== false ? 'checked' : ''} /></td><td><input data-cc="${i}" data-k="host" value="${esc(x.host)}" placeholder="api.example.com" spellcheck="false" /></td><td><input class="num" data-cc="${i}" data-k="port" value="${esc(x.port ?? '')}" placeholder="443" /></td>
      ${['certPath', 'keyPath', 'pfxPath'].map((k) => `<td><button class="small-button" data-tw-act="cc-pick:${i}|${k}" title="${esc(x[k] ?? '')}">${icon('folderOpen')}<span>${esc(x[k] ? x[k].split(/[\\/]/).pop() : t('certs.choose'))}</span></button></td>`).join('')}
      <td><input type="password" data-cc="${i}" data-k="passphrase" value="${esc(x.passphrase ?? '')}" autocomplete="off" /></td><td>${ibtn(`cc-del:${i}`, t('common.delete'), 'trash')}</td></tr>`).join('')}</tbody></table>
    <div class="tw-line">${btn('cc-add', t('certs.addClient'), 'plus')}<span class="grow"></span>${btn('certs-save', t('action.save'), 'save', 'primary')}</div></div>${errorLine()}${status()}`;
  return { icon: 'certificate', title: t('tool.certificates'), html };
}

// ── proxy
function proxyBody() {
  const d = load('proxyGet');
  const s = S();
  if (!d) return { icon: 'proxy', title: t('tool.proxy'), html: loading() };
  s.p ??= { ...d.settings };
  const p = s.p;
  const html = `<div class="tw-rows">${!ctx.desktop ? `<p class="warn">${icon('warning')}<span>${esc(t('proxy.webHint'))}</span></p>` : ''}
    ${row('proxy', t('proxy.mode'), sel('mode', [['none', t('proxy.mode.none')], ['system', t('proxy.mode.system')], ['custom', t('proxy.mode.custom')]], p.mode))}
    ${p.mode === 'system' ? `<p class="muted small mono">${esc(d.system ? `HTTP: ${d.system.http ?? '—'} · HTTPS: ${d.system.https ?? '—'} · ${t('proxy.bypass')}: ${(d.system.noProxy ?? []).join(', ') || '—'} (${d.system.source})` : t('proxy.systemUnknown'))}</p>` : ''}
    ${p.mode === 'custom' ? `${row('network', t('proxy.url'), input('url', p.url, 'http://127.0.0.1:8888 · socks5://…'))}${check('auth', t('proxy.auth'), p.auth)}${p.auth ? `${row('user', t('proxy.user'), input('user', p.user))}${row('key', t('proxy.password'), `<input type="password" data-tw="password" value="${esc(p.password ?? '')}" autocomplete="off" />`)}` : ''}${row('filter', t('proxy.bypass'), input('bypass', p.bypass, 'localhost, 127.0.0.1, *.local'))}` : ''}
    <p class="muted small">${esc(t('proxy.hint'))}</p></div>${errorLine()}${status()}`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${btn('proxy-save', t('action.save'), 'save', 'primary')}`;
  return { icon: 'proxy', title: t('tool.proxy'), html, foot };
}

// ── tokens
function tokensBody() {
  const d = load('tokensList');
  const s = S();
  if (!d) return { icon: 'tokens', title: t('tool.tokens'), html: loading() };
  const tk = d.find((x) => x.id === s.chosen) ?? d[0];
  const html = d.length ? `<div class="tw-split"><aside>${d.map((x) => `<button class="list-row ${tk?.id === x.id ? 'active' : ''}" data-tw-act="tk-pick:${esc(x.id)}">${icon('token')}<span class="tree-name">${esc(x.name)}</span><small class="${x.expiresAt && x.expiresAt < Date.now() ? 'bad' : 'muted'}">${esc(x.expiresAt ? (x.expiresAt < Date.now() ? t('tokens.expired') : new Date(x.expiresAt).toLocaleTimeString()) : '')}</small></button>`).join('')}
      <div class="tw-line">${btn('tk-clear', t('tokens.clear'), 'clear', 'danger')}</div></aside>
      <section>${tk ? `<table class="kv-table ro">${[['tokens.name', tk.name], ['tokens.type', tk.tokenType], ['tokens.grant', tk.grant ?? ''], ['tokens.scope', tk.scope ?? ''], ['tokens.created', new Date(tk.at).toLocaleString()], ['tokens.expires', tk.expiresAt ? new Date(tk.expiresAt).toLocaleString() : t('auth.oauth2.noExpiry')]].map(([k, v]) => `<tr><td>${esc(t(k))}</td><td>${esc(v)}</td></tr>`).join('')}</table>
        <h4>${esc(t('tokens.access'))} ${copyBtn(tk.accessToken)}${btn(`tk-jwt:${tk.id}`, t('tool.jwt'), 'jwt', 'small')}</h4>${out(tk.accessToken)}
        ${tk.refreshToken ? `<h4>${esc(t('tokens.refresh'))} ${copyBtn(tk.refreshToken)}</h4>${out(tk.refreshToken)}` : ''}${tk.idToken ? `<h4>ID token ${copyBtn(tk.idToken)}</h4>${out(tk.idToken)}` : ''}
        <div class="tw-line"><span class="grow"></span>${btn(`tk-del:${tk.id}`, t('common.delete'), 'trash', 'danger')}</div>` : ''}</section></div>` : `<div class="empty-hint">${icon('tokens')}<span>${esc(t('tokens.none'))}</span></div>`;
  return { icon: 'tokens', title: t('tool.tokens'), html: html + errorLine() };
}

// ── workspaces
function workspacesBody() {
  const d = load('wsList');
  const s = S();
  if (!d) return { icon: 'workspace', title: t('tool.workspaces'), html: loading() };
  const html = `<div class="tw-list"><div class="tw-line">${input('name', s.name ?? '', t('ws.name'))}${btn('ws-create', t('ws.new'), 'workspaceNew', 'primary')}</div>
    ${d.list.map((w) => `<div class="list-row ${w.id === d.current ? 'active' : ''}">${icon('workspace')}<span class="tree-name">${esc(w.name)}</span><small class="muted">${esc(w.description ?? '')}</small>${w.id === d.current ? `<span class="chip ok">${esc(t('ws.current'))}</span>` : btn(`ws-open:${w.id}`, t('ws.open'), 'folderOpen', 'small')}${ibtn(`ws-rename:${w.id}`, t('action.rename'), 'rename')}${ibtn(`ws-del:${w.id}`, t('common.delete'), 'trash', d.list.length < 2 || w.id === d.current ? 'disabled' : '')}</div>`).join('')}
    <p class="muted small">${icon('info')}<span>${esc(t('ws.hint'))}</span></p></div>${errorLine()}${status()}`;
  return { icon: 'workspace', title: t('tool.workspaces'), html };
}

// ── capture (proxy)
function captureBody() {
  const d = load('captureState');
  const s = S();
  if (!d) return { icon: 'capture', title: t('tool.capture'), html: loading() };
  s.port ??= d.port ?? 5555;
  const html = `<div class="tw-rows">${!ctx.desktop ? `<p class="warn">${icon('warning')}<span>${esc(t('capture.desktopOnly'))}</span></p>` : ''}
    <p class="muted">${esc(t('capture.intro'))}</p>
    ${row('network', t('capture.port'), input('port', s.port, '5555'))}${row('filter', t('capture.urlFilter'), input('filter', s.filter ?? '', 'api.example.com'))}${row('edit', t('capture.sessionName'), input('session', s.session ?? '', t('capture.session')))}
    ${d.running ? `<p class="ok">${icon('record')}<span>${esc(t('capture.liveOn', { port: d.running.port }))}</span></p>` : ''}
    <p class="muted small">${esc(t('capture.howTo', { port: s.port }))}</p></div>${errorLine()}${status()}`;
  const foot = `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}${d.running ? btn('cap-stop', t('capture.stop'), 'stop', 'danger') : btn('cap-start', t('capture.start'), 'record', 'primary', ctx.desktop ? '' : 'disabled')}`;
  return { icon: 'capture', title: t('tool.capture'), html, foot };
}

// ── utilities (computed in this window)
const b64url = (s) => s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
const utf8 = (bytes) => new TextDecoder().decode(bytes);
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function jwtBody() {
  const s = S();
  s.token ??= ctx.params.token ?? '';
  let header = '';
  let payload = '';
  let info = [];
  let bad = '';
  const parts = s.token.trim().split('.');
  if (s.token.trim()) {
    try {
      const hd = JSON.parse(utf8(fromB64(b64url(parts[0]))));
      const pl = JSON.parse(utf8(fromB64(b64url(parts[1] ?? ''))));
      header = JSON.stringify(hd, null, 2);
      payload = JSON.stringify(pl, null, 2);
      const when = (k) => (pl[k] ? `${new Date(pl[k] * 1000).toLocaleString()}${k === 'exp' ? (pl.exp * 1000 < Date.now() ? ` — ${t('jwt.expired')}` : ` — ${t('jwt.valid')}`) : ''}` : null);
      info = [['alg', hd.alg], ['typ', hd.typ], ['kid', hd.kid], ['iss', pl.iss], ['sub', pl.sub], ['aud', Array.isArray(pl.aud) ? pl.aud.join(', ') : pl.aud], ['iat', when('iat')], ['nbf', when('nbf')], ['exp', when('exp')]].filter(([, v]) => v != null);
    } catch (error) { bad = `${t('jwt.bad')}: ${error.message}`; }
  }
  const html = `<div class="tw-jwt"><section>${area('token', s.token, t('jwt.paste'), 14)}
      <div class="tw-line">${input('secret', s.secret ?? '', t('jwt.secret'))}${btn('jwt-verify', t('jwt.verify'), 'shield')}${s.verified != null ? `<span class="${s.verified ? 'ok' : 'bad'}">${icon(s.verified ? 'check' : 'error')}${esc(t(s.verified ? 'jwt.sigOk' : 'jwt.sigBad'))}</span>` : ''}</div>
      ${bad ? `<p class="bad">${esc(bad)}</p>` : ''}${info.length ? `<table class="kv-table ro">${info.map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}</section>
    <section><h4>${esc(t('jwt.header'))} ${copyBtn(header)}</h4>${out(header, 'jwt-h')}<h4>${esc(t('jwt.payload'))} ${copyBtn(payload)}</h4>${out(payload, 'jwt-p')}<h4>${esc(t('jwt.signature'))}</h4>${out(parts[2] ?? '')}</section></div>${errorLine()}`;
  return { icon: 'jwt', title: t('tool.jwt'), html };
}
async function jwtVerify() {
  const s = S();
  const [hd, pl, sig] = s.token.trim().split('.');
  const alg = JSON.parse(utf8(fromB64(b64url(hd)))).alg;
  const hash = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' }[alg];
  if (!hash) { s.error = t('jwt.onlyHs'); return; }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(s.secret ?? ''), { name: 'HMAC', hash }, false, ['verify']);
  s.verified = await crypto.subtle.verify('HMAC', key, fromB64(b64url(sig ?? '')), new TextEncoder().encode(`${hd}.${pl}`));
}

const ENCODERS = [['base64', 'Base64'], ['base64url', 'Base64URL'], ['url', 'URL (component)'], ['urlFull', 'URL (full)'], ['html', 'HTML entities'], ['hex', 'Hex'], ['unicode', 'Unicode \\uXXXX'], ['json', 'JSON string'], ['binary', 'Binary'], ['rot13', 'ROT13']];
function encode(kind, text, decode) {
  const bytes = () => new TextEncoder().encode(text);
  const b64 = (b) => { let x = ''; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
  switch (kind) {
    case 'base64': return decode ? utf8(fromB64(text.replace(/\s+/g, ''))) : b64(bytes());
    case 'base64url': return decode ? utf8(fromB64(b64url(text.trim()))) : b64(bytes()).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    case 'url': return decode ? decodeURIComponent(text.replace(/\+/g, ' ')) : encodeURIComponent(text);
    case 'urlFull': return decode ? decodeURI(text) : encodeURI(text);
    case 'html': return decode ? text.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))) : text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    case 'hex': return decode ? utf8(Uint8Array.from(text.replace(/[^0-9a-f]/gi, '').match(/.{2}/g) ?? [], (x) => parseInt(x, 16))) : [...bytes()].map((b) => b.toString(16).padStart(2, '0')).join('');
    case 'unicode': return decode ? text.replace(/\\u\{?([0-9a-f]{4,6})\}?/gi, (m, x) => String.fromCodePoint(parseInt(x, 16))) : [...text].map((c) => (c.codePointAt(0) > 126 ? `\\u${c.codePointAt(0).toString(16).padStart(4, '0')}` : c)).join('');
    case 'json': return decode ? JSON.parse(text.trim().startsWith('"') ? text : `"${text}"`) : JSON.stringify(text);
    case 'binary': return decode ? utf8(Uint8Array.from(text.trim().split(/\s+/).filter(Boolean), (x) => parseInt(x, 2))) : [...bytes()].map((b) => b.toString(2).padStart(8, '0')).join(' ');
    case 'rot13': return text.replace(/[a-z]/gi, (c) => String.fromCharCode(((c.charCodeAt(0) - (c <= 'Z' ? 65 : 97) + 13) % 26) + (c <= 'Z' ? 65 : 97)));
    default: return text;
  }
}
function encoderBody() {
  const s = S();
  s.kind ??= 'base64';
  s.dir ??= 'encode';
  s.text ??= '';
  let result = '';
  try { result = s.text ? encode(s.kind, s.text, s.dir === 'decode') : ''; } catch (error) { result = `⚠ ${error.message}`; }
  const html = `<div class="tw-encoder"><div class="tw-line">${sel('kind', ENCODERS, s.kind)}${seg('dir', [['encode', t('encoder.encode')], ['decode', t('encoder.decode')]], s.dir)}<span class="grow"></span>${btn('enc-swap', t('encoder.swap'), 'swap')}</div>
    ${area('text', s.text, t('encoder.input'), 10, 'data-live')}<h4>${esc(t('encoder.output'))} ${copyBtn(result)}</h4>${out(result, 'live-out')}</div>`;
  return { icon: 'encode', title: t('tool.encoder'), html };
}

let cryptoJs = null;
function hashBody() {
  const s = S();
  s.text ??= '';
  s.key ??= '';
  s.fmt ??= 'hex';
  if (!cryptoJs) { import('crypto-js').then((m) => { cryptoJs = m.default ?? m; draw(); }); return { icon: 'hash', title: t('tool.hash'), html: loading() }; }
  const C = cryptoJs;
  const f = (w) => (s.fmt === 'base64' ? w.toString(C.enc.Base64) : w.toString(C.enc.Hex));
  const rows = [['MD5', () => C.MD5(s.text)], ['SHA-1', () => C.SHA1(s.text)], ['SHA-224', () => C.SHA224(s.text)], ['SHA-256', () => C.SHA256(s.text)], ['SHA-384', () => C.SHA384(s.text)], ['SHA-512', () => C.SHA512(s.text)], ['SHA3-256', () => C.SHA3(s.text, { outputLength: 256 })], ['RIPEMD-160', () => C.RIPEMD160(s.text)],
    ...(s.key ? [['HMAC-MD5', () => C.HmacMD5(s.text, s.key)], ['HMAC-SHA1', () => C.HmacSHA1(s.text, s.key)], ['HMAC-SHA256', () => C.HmacSHA256(s.text, s.key)], ['HMAC-SHA512', () => C.HmacSHA512(s.text, s.key)]] : [])];
  const html = `<div class="tw-hash">${area('text', s.text, t('hash.input'), 6, 'data-live')}<div class="tw-line">${input('key', s.key, t('hash.key'), 'data-live')}${seg('fmt', [['hex', 'Hex'], ['base64', 'Base64']], s.fmt)}</div>
    <table class="kv-table ro">${rows.map(([name, fn]) => { const v = f(fn()); return `<tr><td>${esc(name)}</td><td class="mono">${esc(v)}</td><td>${copyBtn(v)}</td></tr>`; }).join('')}</table></div>`;
  return { icon: 'hash', title: t('tool.hash'), html };
}

function timestampBody() {
  const s = S();
  s.value ??= String(Math.floor(Date.now() / 1000));
  const v = s.value.trim();
  let date = null;
  if (/^-?\d+(\.\d+)?$/.test(v)) { const n = Number(v); date = new Date(Math.abs(n) < 1e11 ? n * 1000 : Math.abs(n) < 1e14 ? n : n / 1000); } else if (v) date = new Date(v);
  const ok = date && !Number.isNaN(date.getTime());
  const rows = ok ? [['timestamp.seconds', String(Math.floor(date.getTime() / 1000))], ['timestamp.millis', String(date.getTime())], ['timestamp.iso', date.toISOString()], ['timestamp.utc', date.toUTCString()], ['timestamp.local', date.toLocaleString()], ['timestamp.rfc2822', date.toUTCString().replace('GMT', '+0000')], ['timestamp.relative', relative(date)]] : [];
  const html = `<div class="tw-rows"><div class="tw-line">${input('value', s.value, '1700000000 · 2026-11-29T12:00:00Z', 'data-live')}${btn('ts-now', t('timestamp.now'), 'clock')}</div>
    ${ok ? `<table class="kv-table ro">${rows.map(([k, val]) => `<tr><td>${esc(t(k))}</td><td class="mono">${esc(val)}</td><td>${copyBtn(val)}</td></tr>`).join('')}</table>` : v ? `<p class="bad">${esc(t('timestamp.bad'))}</p>` : ''}</div>`;
  return { icon: 'timestamp', title: t('tool.timestamp'), html };
}
function relative(date) {
  const d = (date.getTime() - Date.now()) / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
  const [u, n] = units.find(([, sec]) => Math.abs(d) >= sec) ?? ['second', 1];
  try { return new Intl.RelativeTimeFormat(document.documentElement.lang || 'en', { numeric: 'auto' }).format(Math.round(d / n), u); } catch { return `${Math.round(d / n)} ${u}`; }
}

let jsonPathLib = null;
function jsonpathBody() {
  const s = S();
  s.json ??= ctx.params.json ?? '{\n  "store": {\n    "book": [\n      { "title": "A", "price": 8.95 },\n      { "title": "B", "price": 12.99 }\n    ]\n  }\n}';
  s.path ??= '$.store.book[?(@.price < 10)].title';
  if (!jsonPathLib) { import('jsonpath-plus').then((m) => { jsonPathLib = m; draw(); }); return { icon: 'jsonpath', title: t('tool.jsonpath'), html: loading() }; }
  let result = '';
  try { result = JSON.stringify(jsonPathLib.JSONPath({ path: s.path, json: JSON.parse(s.json), wrap: true }), null, 2); } catch (error) { result = `⚠ ${error.message}`; }
  const html = `<div class="tw-jsonpath"><div class="tw-line">${input('path', s.path, '$.items[*].id', 'data-live')}${copyBtn(result)}</div><div class="tw-two">${area('json', s.json, 'JSON', 20, 'data-live')}${out(result, 'live-out')}</div>
    <p class="muted small">${esc(t('jsonpath.hint'))}</p></div>`;
  return { icon: 'jsonpath', title: t('tool.jsonpath'), html };
}

/** Line diff (LCS) of two texts: [{ kind: '=', '+', '-', text }]. */
export function lineDiff(a, b) {
  const x = String(a).split('\n');
  const y = String(b).split('\n');
  const n = x.length;
  const m = y.length;
  if (n * m > 4e6) return [...x.map((text) => ({ kind: '-', text })), ...y.map((text) => ({ kind: '+', text }))];
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const outList = [];
  let i = 0; let j = 0;
  while (i < n && j < m) { if (x[i] === y[j]) { outList.push({ kind: '=', text: x[i] }); i += 1; j += 1; } else if (L[i + 1][j] >= L[i][j + 1]) { outList.push({ kind: '-', text: x[i] }); i += 1; } else { outList.push({ kind: '+', text: y[j] }); j += 1; } }
  while (i < n) outList.push({ kind: '-', text: x[i++] });
  while (j < m) outList.push({ kind: '+', text: y[j++] });
  return outList;
}
function compareBody() {
  const s = S();
  s.left ??= ctx.params.left ?? '';
  s.right ??= ctx.params.right ?? '';
  s.json ??= true;
  const norm = (text) => { if (!s.json) return text; try { return JSON.stringify(sortKeys(JSON.parse(text)), null, 2); } catch { return text; } };
  const d = s.ran ? lineDiff(norm(s.left), norm(s.right)) : null;
  const html = `<div class="tw-compare"><div class="tw-two">${area('left', s.left, t('compare.left'), 12)}${area('right', s.right, t('compare.right'), 12)}</div>
    <div class="tw-line">${check('json', t('compare.normalizeJson'), s.json)}${btn('cmp-run', t('compare.run'), 'compare', 'primary')}${d ? `<span class="muted">${esc(t('compare.summary', { added: d.filter((x) => x.kind === '+').length, removed: d.filter((x) => x.kind === '-').length }))}</span>` : ''}</div>
    ${d ? `<div class="diff" data-keep-scroll="diff">${d.map((x) => `<div class="diff-line d-${x.kind === '+' ? 'add' : x.kind === '-' ? 'del' : 'eq'}"><span>${x.kind === '=' ? ' ' : x.kind}</span><code>${esc(x.text)}</code></div>`).join('')}</div>` : ''}</div>`;
  return { icon: 'compare', title: t('tool.compare'), html };
}
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);

let dynamicLib = null;
function dynamicBody() {
  const s = S();
  if (!dynamicLib) { import('../runtime/dynamic.js').then((m) => { dynamicLib = m; draw(); }); return { icon: 'dice', title: t('tool.dynamic'), html: loading() }; }
  const q = (s.q ?? '').toLowerCase();
  const list = dynamicLib.DYNAMIC_VARIABLES.filter((d) => !q || d.name.toLowerCase().includes(q) || String(d.description).toLowerCase().includes(q));
  const html = `<div class="tw-dynamic"><div class="tw-line">${input('q', s.q ?? '', t('dynamic.search'), 'data-live')}${btn('dyn-refresh', t('dynamic.again'), 'dice')}<span class="muted">${list.length}</span></div>
    <table class="kv-table ro">${list.map((d) => { const name = d.name.startsWith('$') ? d.name : `$${d.name}`; let ex = ''; try { ex = String(d.example ? d.example() : dynamicLib.dynamicValue(name)); } catch { ex = ''; } return `<tr><td class="mono">{{${esc(name)}}}</td><td class="muted">${esc(d.description)}</td><td class="mono">${esc(ex.slice(0, 80))}</td><td>${copyBtn(`{{${name}}}`)}</td></tr>`; }).join('')}</table></div>`;
  return { icon: 'dice', title: t('tool.dynamic'), html };
}

const BODIES = { form: formBody, import: importBody, export: exportBody, code: codeBody, environments: environmentsBody, cookies: cookiesBody, vault: vaultBody, certificates: certificatesBody, proxy: proxyBody, tokens: tokensBody, workspaces: workspacesBody, capture: captureBody, jwt: jwtBody, encoder: encoderBody, hash: hashBody, timestamp: timestampBody, jsonpath: jsonpathBody, compare: compareBody, dynamic: dynamicBody };

function draw() {
  if (!ctx) return;
  const body = BODIES[ctx.kind]();
  const focus = document.activeElement?.dataset?.tw ?? (document.activeElement?.dataset?.vs != null ? `vs:${document.activeElement.dataset.vs}:${document.activeElement.dataset.k}` : document.activeElement?.dataset?.cc != null ? `cc:${document.activeElement.dataset.cc}:${document.activeElement.dataset.k}` : null);
  const caretPos = document.activeElement?.selectionStart;
  const scrollers = [...ctx.root.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]);
  ctx.root.innerHTML = ctx.frame({ glyph: body.icon, title: body.title, body: `<div class="tw tw-${ctx.kind}">${body.html}</div>`, foot: body.foot ?? `<span class="grow"></span>${ctx.button('close', t('common.close'), 'close')}` });
  for (const [k, top] of scrollers) { const el = ctx.root.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollTop = top; }
  if (focus) {
    const [kind, i, k] = focus.split(':');
    const el = kind === 'vs' ? ctx.root.querySelector(`[data-vs="${i}"][data-k="${k}"]`) : kind === 'cc' ? ctx.root.querySelector(`[data-cc="${i}"][data-k="${k}"]`) : ctx.root.querySelector(`[data-tw="${focus}"]`);
    if (el) { el.focus(); try { if (caretPos != null) el.setSelectionRange(caretPos, caretPos); } catch { /* not text */ } }
  }
  if (ctx.kind === 'form') ctx.fitHeight();
  ctx.ready();
}

async function readImportFile(file) { return { name: file.name, text: await file.text() }; }

async function onClick(event) {
  const target = event.target;
  const s = S();
  const copy = target.closest('[data-tw-copy]');
  if (copy) { await call('copy', { text: copy.dataset.twCopy }).catch(() => navigator.clipboard?.writeText(copy.dataset.twCopy)); s.status = t('notice.copiedText'); return draw(); }
  const set = target.closest('[data-tw-set]');
  if (set) { const raw = set.dataset.value; s[set.dataset.twSet] = raw === 'true' ? true : raw === 'false' ? false : raw; if (ctx.kind === 'import') s.detected = null; return draw(); }
  const segB = target.closest('[data-tw-seg]');
  if (segB) { s.values[segB.dataset.twSeg] = segB.dataset.value; return draw(); }
  const act = target.closest('[data-tw-act]');
  if (!act || act.disabled) return undefined;
  const [name, arg] = act.dataset.twAct.split(/:(.*)/s);
  const done = (msg) => { s.status = msg; s.error = ''; draw(); };
  switch (name) {
    case 'form-ok': readForm(); return ctx.close({ values: s.values });
    // import
    case 'imp-pick': { const r = await guarded(() => call('pickImport', { multiple: true })); if (r?.length) { s.files = r; s.text = r.length === 1 ? r[0].text : ''; s.detected = r.length === 1 ? await call('detect', { text: r[0].text, name: r[0].name }) : null; for (const f of r) f.format = (await call('detect', { text: f.text, name: f.name }))?.format; draw(); } return undefined; }
    case 'imp-folder': { const r = await guarded(() => call('pickImportFolder')); if (r?.length) { s.files = r; for (const f of r) f.format = (await call('detect', { text: f.text, name: f.name }))?.format; draw(); } return undefined; }
    case 'imp-fetch': { const r = await guarded(() => call('fetchText', { url: s.url })); if (r) { s.text = r.text; s.files = [{ name: s.url.split('/').pop() || 'import', text: r.text }]; s.detected = await call('detect', { text: r.text, name: s.files[0].name }); draw(); } return undefined; }
    case 'imp-detect': { s.detected = await guarded(() => call('detect', { text: s.text, name: '' })); return draw(); }
    case 'imp-run': { const files = s.files?.length ? s.files : [{ name: '', text: s.text }]; const r = await guarded(() => call('importFiles', { files, strategy: s.strategy })); if (r) { done(r.message); setTimeout(() => ctx.close(), 600); } return undefined; }
    // export
    case 'exp-run': case 'exp-copy': { const r = await guarded(() => call('export', { what: s.what, format: s.format, withCurrent: s.withCurrent, copy: name === 'exp-copy' })); if (r) done(r.message); return undefined; }
    // code
    case 'code-pick': { const [l, v] = arg.split('|'); s.lang = l; s.variant = v; s.loaded = false; return draw(); }
    case 'code-copy': await call('copy', { text: s.data?.code ?? '' }); return done(t('notice.copiedText'));
    case 'code-options': await call('codeOptions'); s.loaded = false; return draw();
    // environments
    case 'env-new': await guarded(() => call('envNew')); return reload();
    case 'env-import': await guarded(() => call('envImport')); return reload();
    case 'env-use': await call('envUse', { id: arg || null }); return reload();
    case 'env-open': await call('envOpen', { id: arg }); return ctx.close();
    case 'env-dup': await call('envDuplicate', { id: arg }); return reload();
    case 'env-export': await guarded(() => call('export', { what: `env:${arg}`, format: 'v2.1' })); return undefined;
    case 'env-del': { const r = await guarded(() => call('envDelete', { id: arg })); if (r) reload(); return undefined; }
    // cookies
    case 'ck-domain': s.domain = arg; s.edit = null; return draw();
    case 'ck-add-domain': if (s.newDomain) { s.domain = s.newDomain.trim(); s.edit = { raw: `name=value; Domain=${s.domain}; Path=/` }; s.newDomain = ''; } return draw();
    case 'ck-new': s.edit = { raw: `name=value; Path=/` }; return draw();
    case 'ck-edit': { const [n, p] = arg.split('|'); const c = s.data.cookies.find((x) => x.domain === s.domain && x.name === n && x.path === p); s.edit = { raw: `${c.name}=${c.value}; Path=${c.path}${c.expires ? `; Expires=${new Date(c.expires).toUTCString()}` : ''}${c.httpOnly ? '; HttpOnly' : ''}${c.secure ? '; Secure' : ''}${c.sameSite ? `; SameSite=${c.sameSite}` : ''}`, original: { name: n, path: p } }; return draw(); }
    case 'ck-cancel': s.edit = null; return draw();
    case 'ck-save': { const r = await guarded(() => call('cookieSave', { domain: s.domain, raw: s.edit.raw, original: s.edit.original })); if (r) { s.edit = null; s.data = r; draw(); } return undefined; }
    case 'ck-del': { const [n, p] = arg.split('|'); const r = await guarded(() => call('cookieDelete', { domain: s.domain, name: n, path: p })); if (r) { s.data = r; draw(); } return undefined; }
    case 'ck-del-domain': { const r = await guarded(() => call('cookieDelete', { domain: s.domain })); if (r) { s.data = r; s.domain = null; draw(); } return undefined; }
    case 'ck-clear': { const r = await guarded(() => call('cookiesClear')); if (r) { s.data = r; s.domain = null; draw(); } return undefined; }
    case 'ck-allow': { const r = await guarded(() => call('cookieAllowlist', { list: String(s.allow ?? '').split(/\s+/).filter(Boolean) })); if (r) done(t('notice.saved', { name: t('cookie.allowlist') })); return undefined; }
    // vault
    case 'vault-unlock': {
      if (!s.data.set && s.password !== s.password2) { s.error = t('crypt.mismatch'); return draw(); }
      if (!s.password) { s.error = t('crypt.empty'); return draw(); }
      const r = await guarded(() => call('vaultUnlock', { password: s.password }));
      if (r) { s.data = r; s.secrets = null; s.password = ''; s.password2 = ''; draw(); }
      return undefined;
    }
    case 'vault-lock': await call('vaultLock'); s.secrets = null; return reload();
    case 'vault-reset': { const r = await guarded(() => call('vaultReset')); if (r) { s.secrets = null; reload(); } return undefined; }
    case 'vs-add': s.secrets.push({ key: '', value: '', enabled: true, allowedDomains: [] }); return draw();
    case 'vs-del': s.secrets.splice(Number(arg), 1); return draw();
    case 'vault-save': { const r = await guarded(() => call('vaultSave', { secrets: s.secrets.filter((x) => x.key) })); if (r) done(t('notice.saved', { name: t('vault.title') })); return undefined; }
    // certificates
    case 'ca-add': { const r = await guarded(() => call('pickPath', { kind: 'cert' })); if (r) { s.certs.ca = { enabled: true, paths: [...(s.certs.ca?.paths ?? []), r] }; draw(); } return undefined; }
    case 'ca-del': s.certs.ca.paths.splice(Number(arg), 1); return draw();
    case 'cc-add': (s.certs.client ??= []).push({ host: '', port: '', enabled: true }); return draw();
    case 'cc-del': s.certs.client.splice(Number(arg), 1); return draw();
    case 'cc-pick': { const [i, k] = arg.split('|'); const r = await guarded(() => call('pickPath', { kind: k })); if (r) { s.certs.client[Number(i)][k] = r; draw(); } return undefined; }
    case 'certs-save': { const r = await guarded(() => call('certsSave', { certs: s.certs })); if (r) done(t('notice.saved', { name: t('tool.certificates') })); return undefined; }
    // proxy
    case 'proxy-save': { const r = await guarded(() => call('proxySave', { settings: s.p })); if (r) done(t('notice.saved', { name: t('tool.proxy') })); return undefined; }
    // tokens
    case 'tk-pick': s.chosen = arg; return draw();
    case 'tk-del': { const r = await guarded(() => call('tokenDelete', { id: arg })); if (r) { s.data = r; draw(); } return undefined; }
    case 'tk-clear': { const r = await guarded(() => call('tokenDelete', { id: null })); if (r) { s.data = r; draw(); } return undefined; }
    case 'tk-jwt': { const tk = s.data.find((x) => x.id === arg); await call('openTool', { kind: 'jwt', params: { token: tk.accessToken } }); return undefined; }
    // workspaces
    case 'ws-create': { if (!s.name?.trim()) { s.error = t('ws.needName'); return draw(); } const r = await guarded(() => call('wsCreate', { name: s.name.trim() })); if (r) { s.name = ''; ctx.close(); } return undefined; }
    case 'ws-open': await guarded(() => call('wsOpen', { id: arg })); return ctx.close();
    case 'ws-rename': { const r = await guarded(() => call('wsRename', { id: arg })); if (r) reload(); return undefined; }
    case 'ws-del': { const r = await guarded(() => call('wsDelete', { id: arg })); if (r) reload(); return undefined; }
    // capture
    case 'cap-start': { const r = await guarded(() => call('captureStart', { port: Number(s.port) || 5555, filter: s.filter, session: s.session })); if (r) ctx.close(); return undefined; }
    case 'cap-stop': await guarded(() => call('captureStop')); return reload();
    // utilities
    case 'jwt-verify': await guarded(jwtVerify); return draw();
    case 'enc-swap': { let r = ''; try { r = encode(s.kind, s.text, s.dir === 'decode'); } catch { r = s.text; } s.text = r; s.dir = s.dir === 'encode' ? 'decode' : 'encode'; return draw(); }
    case 'ts-now': s.value = String(Math.floor(Date.now() / 1000)); return draw();
    case 'cmp-run': s.ran = true; return draw();
    case 'dyn-refresh': return draw();
    default: return undefined;
  }
}

function readForm() { for (const el of ctx.root.querySelectorAll('[data-tw-field]')) S().values[el.dataset.twField] = el.type === 'checkbox' ? el.checked : el.value; }

function onChange(event) {
  const el = event.target;
  const s = S();
  if (el.dataset.twField) { s.values[el.dataset.twField] = el.type === 'checkbox' ? el.checked : el.value; if (el.tagName === 'SELECT' || el.type === 'checkbox') draw(); return; }
  if (el.dataset.vs != null) { const x = s.secrets[Number(el.dataset.vs)]; if (el.dataset.k === 'enabled') x.enabled = el.checked; else if (el.dataset.k === 'domains') x.allowedDomains = el.value.split(',').map((d) => d.trim()).filter(Boolean); else x[el.dataset.k] = el.value; return; }
  if (el.dataset.cc != null) { const x = s.certs.client[Number(el.dataset.cc)]; x[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; return; }
  const key = el.dataset.tw;
  if (!key) return;
  const value = el.type === 'checkbox' ? el.checked : el.value;
  if (ctx.kind === 'proxy') { s.p[key === 'password' ? 'password' : key] = value; if (key === 'mode' || key === 'auth') draw(); return; }
  if (ctx.kind === 'certificates' && key === 'caOn') { s.certs.ca = { ...(s.certs.ca ?? { paths: [] }), enabled: value }; return; }
  if (ctx.kind === 'code' && key === 'resolve') { call('setSetting', { key: 'codeResolveVars', value }).then(() => { s.loaded = false; draw(); }); return; }
  s[key] = value;
  if (ctx.kind === 'export' || el.tagName === 'SELECT' || el.type === 'checkbox') draw();
}

function onInput(event) {
  const el = event.target;
  const s = S();
  if (el.dataset.twField) { s.values[el.dataset.twField] = el.value; return; }
  if (el.dataset.vs != null || el.dataset.cc != null) { onChange(event); return; }
  const key = el.dataset.tw;
  if (!key) return;
  if (ctx.kind === 'proxy') { s.p[key] = el.value; return; }
  if (ctx.kind === 'cookies' && key === 'raw' && s.edit) { s.edit.raw = el.value; return; }
  s[key] = el.value;
  if (ctx.kind === 'jwt' && key === 'token') { s.verified = null; clearTimeout(onInput.timer); onInput.timer = setTimeout(draw, 150); }
  if (el.hasAttribute('data-live')) { clearTimeout(onInput.timer); onInput.timer = setTimeout(draw, 120); }
}

function onKey(event) {
  if (event.isComposing) return;
  if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') {
    const primary = { form: 'form-ok', proxy: 'proxy-save', workspaces: 'ws-create', vault: 'vault-unlock', import: 'imp-fetch', capture: 'cap-start' }[ctx.kind];
    if (!primary) return;
    event.preventDefault();
    if (ctx.kind === 'form') readForm();
    ctx.root.querySelector(`[data-tw-act="${primary}"]`)?.click();
  }
}

async function onDrop(event) {
  if (ctx.kind !== 'import' || !event.dataTransfer?.files?.length) return;
  event.preventDefault();
  const s = S();
  s.files = await Promise.all([...event.dataTransfer.files].map(readImportFile));
  for (const f of s.files) f.format = (await call('detect', { text: f.text, name: f.name }))?.format;
  draw();
}

export function renderTool(context) {
  ctx = context;
  if (!bound) {
    bound = true;
    ctx.root.addEventListener('click', (event) => { onClick(event).catch((error) => { S().error = String(error?.message ?? error); draw(); }); });
    ctx.root.addEventListener('change', onChange);
    ctx.root.addEventListener('input', onInput);
    ctx.root.addEventListener('keydown', onKey);
    ctx.root.addEventListener('dragover', (e) => { if (ctx.kind === 'import') e.preventDefault(); });
    ctx.root.addEventListener('drop', (e) => { onDrop(e).catch(() => {}); });
  }
  draw();
  requestAnimationFrame(() => { const el = ctx.root.querySelector('[data-autofocus]'); el?.focus(); el?.select?.(); });
}

export function resetTool() {
  for (const key of Object.keys(st)) delete st[key];
}
