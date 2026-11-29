// Generated documentation of a collection (Postman's "View documentation"): the overview, every folder and request
// with its description, URL, parameters, headers, auth, body and saved examples, and a cURL snippet each — shown in
// the tab, exported as one HTML file, printed through the print window.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { isFolder } from '../workspace/model.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-|-$/g, '');
const md = (text) => esc(text).replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>');
const curlOf = (r) => {
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const parts = [`curl -X ${r.method} ${q(r.url?.raw ?? '')}`];
  for (const hh of (r.header ?? []).filter((x) => !x.disabled)) parts.push(`-H ${q(`${hh.key}: ${hh.value}`)}`);
  if (r.body?.mode === 'raw' && r.body.raw) parts.push(`--data-raw ${q(r.body.raw)}`);
  if (r.body?.mode === 'urlencoded') for (const x of (r.body.urlencoded ?? []).filter((y) => !y.disabled)) parts.push(`--data-urlencode ${q(`${x.key}=${x.value}`)}`);
  if (r.body?.mode === 'formdata') for (const x of (r.body.formdata ?? []).filter((y) => !y.disabled)) parts.push(`-F ${q(`${x.key}=${x.type === 'file' ? `@${[].concat(x.src)[0] ?? ''}` : x.value}`)}`);
  return parts.join(' \\\n  ');
};

/** The whole documentation as one standalone HTML page. */
export function docsHtml(collection, { print = false } = {}) {
  const toc = [];
  const sections = [];
  const table = (rows, cols) => (rows?.length ? `<table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '');
  const visit = (node, depth) => {
    for (const it of node.item ?? []) {
      const id = `${slug(it.name)}-${it.id?.slice(-5) ?? ''}`;
      if (isFolder(it)) {
        toc.push(`<li class="d${depth}"><a href="#${id}">${esc(it.name)}</a></li>`);
        sections.push(`<section class="folder" id="${id}"><h2>📁 ${esc(it.name)}</h2>${it.description ? `<p>${md(it.description)}</p>` : ''}</section>`);
        visit(it, depth + 1);
      } else if (it.request) {
        const r = it.request;
        toc.push(`<li class="d${depth}"><a href="#${id}"><span class="m m-${esc(r.method.toLowerCase())}">${esc(r.method)}</span> ${esc(it.name)}</a></li>`);
        sections.push(`<section class="req" id="${id}"><h3><span class="m m-${esc(r.method.toLowerCase())}">${esc(r.method)}</span> ${esc(it.name)}</h3><pre class="url">${esc(r.url?.raw ?? '')}</pre>
          ${it.description || r.description ? `<p>${md(it.description || r.description)}</p>` : ''}
          ${r.auth?.type ? `<p class="meta">${esc(t('docs.auth'))}: <b>${esc(r.auth.type)}</b></p>` : ''}
          ${r.url?.query?.length ? `<h4>${esc(t('rq.queryParams'))}</h4>${table(r.url.query.filter((x) => !x.disabled).map((x) => [x.key, x.value, x.description ?? '']), [t('kv.key'), t('kv.value'), t('kv.description')])}` : ''}
          ${r.url?.variable?.length ? `<h4>${esc(t('rq.pathVariables'))}</h4>${table(r.url.variable.map((x) => [x.key, x.value, x.description ?? '']), [t('kv.key'), t('kv.value'), t('kv.description')])}` : ''}
          ${r.header?.length ? `<h4>${esc(t('rq.headers'))}</h4>${table(r.header.filter((x) => !x.disabled).map((x) => [x.key, x.value, x.description ?? '']), [t('kv.key'), t('kv.value'), t('kv.description')])}` : ''}
          ${r.body?.mode && r.body.mode !== 'none' ? `<h4>${esc(t('rq.part.body'))} (${esc(r.body.mode)})</h4>${r.body.mode === 'raw' ? `<pre>${esc(r.body.raw)}</pre>` : r.body.mode === 'graphql' ? `<pre>${esc(r.body.graphql?.query)}</pre>` : table((r.body[r.body.mode] ?? []).filter?.((x) => !x.disabled).map((x) => [x.key, x.type === 'file' ? `@${x.src ?? ''}` : x.value, x.description ?? '']) ?? [], [t('kv.key'), t('kv.value'), t('kv.description')])}` : ''}
          <h4>cURL</h4><pre>${esc(curlOf(r))}</pre>
          ${(it.response ?? []).map((ex) => `<details ${print ? 'open' : ''}><summary>${esc(t('example.title'))}: ${esc(ex.name)} — ${esc(ex.code)} ${esc(ex.status)}</summary><pre>${esc(ex.body)}</pre></details>`).join('')}</section>`);
      }
    }
  };
  visit(collection, 0);
  const vars = (collection.variable ?? []).map((v) => [v.key, v.value, v.description ?? '']);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(collection.info.name)}</title><style>
    body{font:14px/1.55 system-ui,"Segoe UI",sans-serif;margin:0;color:#1d1d1f;background:#fff}.wrap{display:flex}nav{width:280px;flex:none;position:sticky;top:0;height:100vh;overflow:auto;border-right:1px solid #e4e4e7;padding:16px;box-sizing:border-box;background:#fafafa}
    nav ul{list-style:none;margin:0;padding:0}nav li{margin:2px 0}nav li.d1{padding-left:14px}nav li.d2{padding-left:28px}nav a{color:#333;text-decoration:none}main{flex:1;padding:24px 36px;max-width:1000px}
    h1{margin-top:0}section{border-bottom:1px solid #eee;padding:12px 0}pre{background:#f4f4f5;padding:10px;border-radius:6px;overflow:auto;font:12px Consolas,monospace;white-space:pre-wrap;word-break:break-all}
    table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #e4e4e7;padding:4px 8px;text-align:left;font-size:12.5px}th{background:#fafafa}.m{display:inline-block;min-width:52px;font:700 11px Consolas,monospace;color:#fff;border-radius:4px;padding:1px 4px;text-align:center;background:#888}
    .m-get{background:#16a34a}.m-post{background:#d97706}.m-put{background:#2563eb}.m-patch{background:#7c3aed}.m-delete{background:#dc2626}.url{font-weight:600}.meta{color:#666}
    ${print ? 'nav{display:none}main{padding:0;max-width:none}section{break-inside:avoid-page}' : ''}</style></head><body><div class="wrap"><nav><b>${esc(collection.info.name)}</b><ul>${toc.join('')}</ul></nav>
    <main><h1>${esc(collection.info.name)}</h1>${collection.info.description ? `<p>${md(collection.info.description)}</p>` : ''}
    ${vars.length ? `<h3>${esc(t('col.variables'))}</h3>${table(vars, [t('kv.key'), t('kv.value'), t('kv.description')])}` : ''}${sections.join('')}
    <p class="meta">${esc(t('docs.generated', { when: new Date().toLocaleString() }))} · MyPostMaster</p></main></div></body></html>`;
}

export function mountDocs(host, tab, app) {
  const h = app.h;
  const col = () => app.workspace.collection(tab.config?.collectionId);
  function draw() {
    const c = col();
    if (!c) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    host.innerHTML = `<div class="docs-view"><div class="view-head"><h2>${icon('docs')}<span>${h(c.info.name)}</span></h2><span class="grow"></span>
      <button class="button" data-docs-refresh>${icon('refresh')}<span>${h(t('docs.refresh'))}</span></button><button class="button" data-docs-export>${icon('htmlFile')}<span>${h(t('docs.export'))}</span></button><button class="button" data-docs-print>${icon('print')}<span>${h(t('action.print'))}</span></button></div>
      <iframe class="docs-frame" sandbox="allow-same-origin" title="docs"></iframe></div>`;
    host.querySelector('iframe').srcdoc = docsHtml(c);
  }
  const onClick = async (e) => {
    if (e.target.closest('[data-docs-refresh]')) return draw();
    if (e.target.closest('[data-docs-print]')) return app.services.printTab(tab);
    if (e.target.closest('[data-docs-export]')) {
      const c = col();
      const html = docsHtml(c);
      const name = `${c.info.name.replace(/[\\/:*?"<>|]+/g, '_')}.html`;
      if (app.desktop) { const path = await app.native.chooseSavePath(name, ['html']); if (path) { await app.native.writeTextFile(path, html, ''); app.notify('success', t('notice.exported', { name })); } }
      else await app.native.saveFileWeb(new Blob([html], { type: 'text/html' }), { name, saveAs: true, mime: 'text/html' });
    }
    return undefined;
  };
  host.addEventListener('click', onClick);
  draw();
  return { redraw: draw, destroy() { host.removeEventListener('click', onClick); } };
}
