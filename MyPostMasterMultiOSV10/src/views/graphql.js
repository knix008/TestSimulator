// The GraphQL body: query editor (completion and checking against the schema), variables (JSON), and a schema
// explorer beside them (types, fields, arguments; a check box adds a field to the query — Postman's query builder).
// The schema comes from introspection of the URL ("Fetch schema") or from an API definition.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode } from '../editor/code.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function mountGraphqlBody(host, { tab, app, graphql, vars, names, onChange }) {
  host.innerHTML = `<div class="gql">
    <div class="gql-query"><div class="gql-label">${icon('graphql')}<span>${esc(t('gql.query'))}</span><span class="grow"></span><span class="gql-diag muted" data-gql-diag></span></div><div class="code-host" data-gql-q></div></div>
    <div class="gql-vars"><div class="gql-label">${icon('variable')}<span>${esc(t('gql.variables'))}</span></div><div class="code-host" data-gql-v></div></div>
    <aside class="gql-schema" data-gql-schema></aside></div>`;
  let schema = tab.gqlSchema ?? null;
  let gql = null;
  const lib = async () => (gql ??= await import('../protocols/graphql.js'));
  let checkTimer = 0;
  const check = () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(async () => {
      const diag = host.querySelector('[data-gql-diag]');
      if (!schema || !diag) return;
      const errors = (await lib()).validateQuery(schema, graphql.query || '');
      diag.textContent = errors.length ? `${errors.length} ${t('gql.errors')}: ${errors[0].message}` : t('gql.valid');
      diag.className = `gql-diag ${errors.length ? 'bad' : 'ok'}`;
    }, 400);
  };
  const q = createCode(host.querySelector('[data-gql-q]'), {
    value: graphql.query ?? '', language: 'graphql', variables: vars, variableNames: names,
    scriptApi: null, onSubmit: () => app.send(tab),
    onChange: (text) => { graphql.query = text; onChange(); check(); },
  });
  // schema-aware completion through a keymap-free source: the editor's own completion asks scriptApi only for
  // scripts, so GraphQL completion is offered with Ctrl+Space through this listener
  q.view.dom.addEventListener('keydown', async (e) => {
    if (!(e.ctrlKey && e.code === 'Space') || !schema) return;
    e.preventDefault();
    const offset = q.view.state.selection.main.head;
    const items = (await lib()).completions(schema, q.text, offset);
    if (!items.length) return;
    const pick = await app.openSuggest({ placeholder: t('gql.complete'), icon: 'graphql', items: (s) => items.filter((i) => !s || i.label.toLowerCase().includes(s.toLowerCase())).map((i, n) => ({ id: String(n), label: i.label, detail: i.detail, icon: 'graphql' })) });
    if (pick) { const word = /\w*$/.exec(q.text.slice(0, offset))[0]; q.view.dispatch({ changes: { from: offset - word.length, to: offset, insert: items[Number(pick.id)].label } }); q.focus(); }
  });
  const v = createCode(host.querySelector('[data-gql-v]'), { value: graphql.variables ?? '', language: 'json', variables: vars, variableNames: names, onChange: (text) => { graphql.variables = text; onChange(); } });

  function drawSchema() {
    const box = host.querySelector('[data-gql-schema]');
    if (!box) return;
    if (!schema) { box.innerHTML = `<div class="empty-hint">${icon('graphql')}<span>${esc(t('gql.noSchema'))}</span><button class="small-button" data-gql-fetch>${icon('refresh')}<span>${esc(t('gql.fetch'))}</span></button></div>`; return; }
    lib().then(({ typeTree }) => {
      const tree = typeTree(schema);
      const roots = [tree.query, tree.mutation, tree.subscription].filter(Boolean);
      const filter = tab.gqlFilter ?? '';
      const types = tree.types.filter((ty) => !ty.builtin && (!filter || ty.name.toLowerCase().includes(filter.toLowerCase()) || (ty.fields ?? []).some((f) => f.name.toLowerCase().includes(filter.toLowerCase()))));
      box.innerHTML = `<div class="gql-schema-head"><input type="search" data-gql-filter value="${esc(filter)}" placeholder="${esc(t('gql.searchSchema'))}" /><button class="icon-button" data-gql-fetch title="${esc(t('gql.fetch'))}">${icon('refresh')}</button><button class="icon-button" data-gql-sdl title="${esc(t('gql.sdl'))}">${icon('docs')}</button></div>
        <div class="gql-types">${types.slice(0, 300).map((ty) => `<details ${roots.includes(ty.name) ? 'open' : ''}><summary>${icon(ty.kind === 'OBJECT' ? 'gqlType' : ty.kind === 'ENUM' ? 'gqlEnum' : ty.kind === 'INPUT_OBJECT' ? 'gqlInput' : 'gqlScalar')}<b>${esc(ty.name)}</b><small>${esc(ty.kind ?? '')}</small></summary>
          ${(ty.fields ?? []).map((f) => `<label class="gql-field" title="${esc(f.description ?? '')}">${roots.includes(ty.name) ? `<input type="checkbox" data-gql-add="${esc(ty.name)}.${esc(f.name)}" />` : '<span class="pad"></span>'}<span class="name ${f.deprecated || f.isDeprecated ? 'deprecated' : ''}">${esc(f.name)}</span>${(f.args ?? []).length ? `<small>(${esc(f.args.map((a) => `${a.name}: ${a.type}`).join(', '))})</small>` : ''}<span class="type">${esc(f.type ?? '')}</span></label>`).join('')}
          ${(ty.enumValues ?? []).concat(ty.inputFields ?? []).map((ev) => `<div class="gql-field"><span class="pad"></span><span class="name">${esc(ev.name ?? ev)}</span></div>`).join('')}</details>`).join('')}</div>`;
    });
  }

  async function fetchSchema() {
    try {
      const result = await app.introspect(tab);
      schema = result;
      tab.gqlSchema = schema;
      app.notify('success', t('gql.fetched'));
      drawSchema();
      check();
    } catch (error) { app.notify('error', `${t('gql.fetchFailed')}: ${error.message ?? error}`); }
  }

  const onClick = async (e) => {
    if (e.target.closest('[data-gql-fetch]')) return fetchSchema();
    if (e.target.closest('[data-gql-sdl]') && schema) { const { printSchema } = await import('graphql'); return app.openTextTab?.(`${tab.draft.name} schema.graphql`, printSchema(schema), 'graphql'); }
    const add = e.target.closest('[data-gql-add]');
    if (add && add.checked) {
      const [root, field] = add.dataset.gqlAdd.split('.');
      const { buildQueryForField } = await lib();
      const built = buildQueryForField(schema, root, field, 2);
      const text = typeof built === 'string' ? built : built.query;
      if (built?.variables && Object.keys(built.variables).length && !String(graphql.variables ?? '').trim()) v.setText(JSON.stringify(built.variables, null, 2));
      const current = q.text.trim();
      q.setText(current ? `${current}\n\n${text}` : text);
    }
    return undefined;
  };
  const onInput = (e) => { if (e.target.matches('[data-gql-filter]')) { tab.gqlFilter = e.target.value; clearTimeout(onInput.t); onInput.t = setTimeout(drawSchema, 200); } };
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  drawSchema();
  check();
  return {
    fetchSchema,
    refreshVariables() { q.refreshVariables(); v.refreshVariables(); },
    destroy() { q.destroy(); v.destroy(); host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); },
  };
}
