// An API definition (Postman's API Builder): the definition text (OpenAPI 3.0 / 3.1, Swagger 2.0, GraphQL SDL,
// AsyncAPI, RAML, Protobuf) with checking, an outline of its operations, and "Generate collection" / "Update
// collection" from it; linked collections; version; export as a file.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode } from '../editor/code.js';

const LANG = { openapi3: 'yaml', openapi31: 'yaml', swagger2: 'json', graphql: 'graphql', asyncapi: 'yaml', raml: 'yaml', proto: 'text' };

async function outline(api) {
  const text = api.text ?? '';
  try {
    if (api.format === 'graphql') {
      const { schemaFromSdl, typeTree } = await import('../protocols/graphql.js');
      const tree = typeTree(schemaFromSdl(text));
      const rows = [];
      for (const root of [tree.query, tree.mutation, tree.subscription].filter(Boolean)) for (const f of tree.types.find((x) => x.name === root)?.fields ?? []) rows.push({ method: root.toUpperCase().slice(0, 5), path: f.name, summary: f.type });
      return { ok: true, rows };
    }
    if (api.format === 'proto') {
      const { loadProtoFiles } = await import('../protocols/grpc.js');
      const schema = loadProtoFiles([{ name: 'api.proto', text }]);
      return { ok: true, rows: schema.services().flatMap((s) => s.methods.map((m) => ({ method: m.kind.toUpperCase(), path: `${s.name}/${m.name}`, summary: `${m.requestType} → ${m.responseType}` }))) };
    }
    const YAML = await import('yaml');
    const doc = /^\s*[{[]/.test(text) ? JSON.parse(text) : YAML.parse(text);
    if (!doc || typeof doc !== 'object') throw new Error(t('api.notObject'));
    const rows = [];
    if (doc.paths) for (const [path, ops] of Object.entries(doc.paths)) for (const [m, op] of Object.entries(ops ?? {})) if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'].includes(m)) rows.push({ method: m.toUpperCase(), path, summary: op?.summary ?? op?.operationId ?? '' });
    if (doc.channels) for (const [ch, ops] of Object.entries(doc.channels)) for (const m of Object.keys(ops ?? {})) rows.push({ method: m.toUpperCase(), path: ch, summary: '' });
    if (api.format === 'raml') for (const k of Object.keys(doc)) if (k.startsWith('/')) rows.push({ method: 'RES', path: k, summary: '' });
    const warnings = [];
    if (api.format.startsWith('openapi') && !doc.openapi) warnings.push(t('api.missingField', { field: 'openapi' }));
    if (api.format === 'swagger2' && !doc.swagger) warnings.push(t('api.missingField', { field: 'swagger' }));
    if (!doc.info?.title && api.format !== 'raml') warnings.push(t('api.missingField', { field: 'info.title' }));
    return { ok: true, rows, warnings, title: doc.info?.title ?? doc.title, version: doc.info?.version ?? doc.version };
  } catch (error) { return { ok: false, error: error.message, rows: [] }; }
}

export function mountApi(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const api = () => W.state.apis.find((a) => a.id === tab.ref.simpleId);
  let editor = null;
  let timer = 0;

  async function drawSide() {
    const side = host.querySelector('[data-api-side]');
    if (!side) return;
    const a = api();
    const o = await outline(a);
    side.innerHTML = `${o.ok ? `<p class="ok">${icon('check')}<span>${h(t('api.valid', { n: o.rows.length }))}</span></p>` : `<p class="bad">${icon('error')}<span>${h(o.error)}</span></p>`}
      ${(o.warnings ?? []).map((w) => `<p class="warn">${icon('warning')}<span>${h(w)}</span></p>`).join('')}
      <div class="api-outline">${o.rows.map((r) => `<div class="list-row"><span class="mbadge m-${r.method.toLowerCase()}">${h(r.method)}</span><span class="mono tree-name">${h(r.path)}</span><small class="muted">${h(r.summary)}</small></div>`).join('')}</div>
      <h4>${icon('collection')}<span>${h(t('api.linked'))}</span></h4>${(a.collections ?? []).map((id) => W.collection(id)).filter(Boolean).map((c) => `<button class="list-row" data-api-open="${h(c.info._postman_id)}">${icon('collection')}<span class="tree-name">${h(c.info.name)}</span></button>`).join('') || `<p class="muted">${h(t('api.noLinked'))}</p>`}`;
  }

  function draw() {
    const a = api();
    if (!a) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    editor?.destroy();
    host.innerHTML = `<div class="api-view"><div class="view-head"><h2>${icon('api')}<input class="rq-name" data-api-name value="${h(a.name)}" spellcheck="false" /></h2>
      <select data-api-format>${Object.keys(LANG).map((f) => `<option value="${f}" ${a.format === f ? 'selected' : ''}>${h(t(`api.fmt.${f}`))}</option>`).join('')}</select>
      <label class="row-label">${h(t('api.version'))}</label><input class="num" data-api-version value="${h(a.version ?? '1.0.0')}" spellcheck="false" /><span class="grow"></span>
      <button class="button primary" data-api-gen ${['openapi3', 'openapi31', 'swagger2', 'graphql', 'raml'].includes(a.format) ? '' : 'disabled'}>${icon('collectionNew')}<span>${h(t('api.generate'))}</span></button>
      <button class="button" data-api-update ${(a.collections ?? []).length ? '' : 'disabled'}>${icon('refresh')}<span>${h(t('api.update'))}</span></button>
      <button class="icon-button" data-api-import title="${h(t('api.importFile'))}">${icon('importFile')}</button><button class="icon-button" data-api-export title="${h(t('action.export'))}">${icon('exportFile')}</button></div>
      <div class="api-split"><div class="code-host"></div><aside class="api-side" data-api-side></aside></div></div>`;
    editor = createCode(host.querySelector('.code-host'), { value: a.text ?? '', language: LANG[a.format] ?? 'text', onChange: (text) => { a.text = text; W.changed('apis'); clearTimeout(timer); timer = setTimeout(drawSide, 500); } });
    drawSide();
  }

  async function generate(update) {
    const a = api();
    const { importAny } = await app.services.convert();
    const res = importAny(a.text ?? '', `${a.name}.${LANG[a.format] === 'json' ? 'json' : LANG[a.format] === 'graphql' ? 'graphql' : 'yaml'}`);
    const c = res.collections?.[0];
    if (!c) { app.notify('warning', t('api.generateNone')); return; }
    if (update && a.collections?.[0] && W.collection(a.collections[0])) {
      const target = W.collection(a.collections[0]);
      target.item = c.item; target.variable = c.variable ?? target.variable; target.auth = c.auth ?? target.auth;
      W.changed('collections', target.info._postman_id);
      app.notify('success', t('api.updated', { name: target.info.name }));
    } else {
      c.info.name = `${a.name} ${a.version ?? ''}`.trim();
      W.addCollection(c);
      a.collections = [...(a.collections ?? []), c.info._postman_id];
      W.changed('apis');
      app.notify('success', t('api.generated', { name: c.info.name }));
    }
    draw();
  }

  const onClick = async (e) => {
    const el = e.target;
    if (el.closest('[data-api-gen]')) return generate(false);
    if (el.closest('[data-api-update]')) return generate(true);
    const o = el.closest('[data-api-open]');
    if (o) return app.openCollection(o.dataset.apiOpen);
    if (el.closest('[data-api-export]')) {
      const a = api();
      const name = `${a.name.replace(/[\\/:*?"<>|]+/g, '_')}.${LANG[a.format] === 'json' ? 'json' : LANG[a.format] === 'graphql' ? 'graphql' : a.format === 'proto' ? 'proto' : a.format === 'raml' ? 'raml' : 'yaml'}`;
      if (app.desktop) { const path = await app.native.chooseSavePath(name, ['all']); if (path) { await app.native.writeTextFile(path, a.text ?? '', ''); app.notify('success', t('notice.exported', { name })); } }
      else await app.native.saveFileWeb(new Blob([a.text ?? ''], { type: 'text/plain' }), { name, saveAs: true, mime: 'text/plain' });
    }
    if (el.closest('[data-api-import]')) {
      let text = null;
      if (app.desktop) { const [p] = await app.native.chooseAnyFiles(app.settings().lastDirectory, false); if (p) text = await app.native.readTextFile(p, ''); }
      else { const [f] = await app.native.pickWithInput('', false); if (f) text = await f.text(); }
      if (text != null) { api().text = text; W.changed('apis'); draw(); }
    }
    return undefined;
  };
  const onChange = (e) => { if (e.target.matches('[data-api-format]')) { api().format = e.target.value; W.changed('apis'); draw(); } };
  const onInput = (e) => {
    if (e.target.matches('[data-api-name]')) { api().name = e.target.value; W.changed('apis'); app.renameTab(tab); }
    if (e.target.matches('[data-api-version]')) { api().version = e.target.value; W.changed('apis'); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  draw();
  return { search: () => editor?.search(), destroy() { editor?.destroy(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); } };
}
