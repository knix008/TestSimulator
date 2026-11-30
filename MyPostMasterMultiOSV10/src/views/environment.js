// An environment (or the globals): variables with an initial value (saved, exported, shared) and a current value
// (local, what requests use; scripts change it), type default/secret, on/off; "Persist all" copies current to
// initial, "Reset all" the other way; a colour, set as active, duplicate, export.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { mountKv } from '../ui/kvtable.js';

const COLORS = ['', '#e5484d', '#f76b15', '#f5d90a', '#30a46c', '#12a594', '#0090ff', '#8e4ec6', '#d6409f'];

export function mountEnvironment(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const id = tab.ref.envId;
  const isGlobals = id === 'globals';
  const env = () => (isGlobals ? W.state.globals : W.environment(id));
  let filter = '';
  let kv = null;
  const rows = () => W.scopeRows(id).map((r) => ({ key: r.key, initial: r.initial, value: r.value, type: r.type, disabled: !r.enabled, description: r.description }));

  function save(next) {
    const e = env();
    const before = new Map(e.values.map((v) => [v.key, v]));
    e.values = next.filter((r) => r.key).map((r) => ({ key: r.key, value: r.initial ?? '', type: r.type === 'secret' ? 'secret' : 'default', enabled: !r.disabled, ...(r.description ? { description: r.description } : {}) }));
    W.state.current[id] = {};
    for (const r of next) if (r.key && r.value !== undefined && r.value !== (r.initial ?? '')) W.state.current[id][r.key] = r.value;
    void before;
    W.changed(isGlobals ? 'globals' : 'environments');
    W.changed('current');
  }

  function draw() {
    const e = env();
    if (!e) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('env.missing'))}</span></div>`; return; }
    const active = W.state.meta.activeEnvironment === id;
    host.innerHTML = `<div class="env-view">
      <div class="view-head"><h2>${icon(isGlobals ? 'globals' : 'environment')}${isGlobals ? `<span>${h(t('env.globals'))}</span>` : `<input class="rq-name" data-env-name value="${h(e.name)}" spellcheck="false" aria-label="${h(t('env.name'))}" />`}</h2>
        ${isGlobals ? '' : `<span class="env-colors">${COLORS.map((c) => `<button class="color-dot ${(e.color ?? '') === c ? 'on' : ''}" data-env-color="${c}" style="${c ? `background:${c}` : ''}" title="${h(c || t('env.noColor'))}"></button>`).join('')}</span>`}
        <span class="grow"></span>
        <input type="search" data-env-filter placeholder="${h(t('env.filter'))}" value="${h(filter)}" spellcheck="false" />
        ${isGlobals ? '' : `<button class="button ${active ? 'primary' : ''}" data-env-active>${icon(active ? 'checkCircle' : 'circle')}<span>${h(t(active ? 'env.isActive' : 'env.activate'))}</span></button>`}
        <button class="button" data-env-persist title="${h(t('env.persistTip'))}">${icon('save')}<span>${h(t('env.persist'))}</span></button>
        <button class="button" data-env-reset title="${h(t('env.resetTip'))}">${icon('undo')}<span>${h(t('env.reset'))}</span></button>
        <button class="icon-button" data-env-export title="${h(t('action.export'))}">${icon('exportFile')}</button></div>
      <p class="muted small">${icon('info')}<span>${h(t(isGlobals ? 'env.globalsHint' : 'env.hint'))}</span></p>
      <div data-env-table></div></div>`;
    const list = rows().filter((r) => !filter || r.key.toLowerCase().includes(filter.toLowerCase()));
    kv?.destroy();
    let last = list.map((r) => ({ ...r }));
    kv = mountKv(host.querySelector('[data-env-table]'), {
      rows: list, columns: ['key', 'secret', 'initial', 'current', 'description'],
      onChange: (next) => {
        // a current value that followed the initial one keeps following it
        for (const [i, r] of next.entries()) { const was = last[i]; if (was && was.value === was.initial && r.initial !== was.initial && r.value === was.value) r.value = r.initial; if (!was && r.value === undefined) r.value = r.initial; }
        last = next.map((r) => ({ ...r }));
        if (filter) { const all = rows(); for (const r of next) { const j = all.findIndex((x) => x.key === r.key); if (j >= 0) all[j] = r; else all.push(r); } save(all); } else save(next);
      },
    });
  }
  const onClick = (ev) => {
    const el = ev.target;
    if (el.closest('[data-env-active]')) { W.setActiveEnvironment(W.state.meta.activeEnvironment === id ? null : id); draw(); return; }
    if (el.closest('[data-env-persist]')) { const e = env(); for (const v of e.values) v.value = W.currentValue(id, v.key, v.value); W.resetCurrentValues(id); W.changed(isGlobals ? 'globals' : 'environments'); draw(); app.notify('success', t('env.persisted')); return; }
    if (el.closest('[data-env-reset]')) { W.resetCurrentValues(id); draw(); app.notify('success', t('env.wasReset')); return; }
    if (el.closest('[data-env-export]')) { app.openTool('export', { environmentId: id }); return; }
    const color = el.closest('[data-env-color]');
    if (color) { env().color = color.dataset.envColor || null; W.changed('environments'); draw(); }
  };
  const onInput = (ev) => {
    if (ev.target.matches('[data-env-name]')) { env().name = ev.target.value; W.changed('environments'); app.renameTab(tab); app.renderTabsBar(); }
    if (ev.target.matches('[data-env-filter]')) { filter = ev.target.value; const pos = ev.target.selectionStart; draw(); const f = host.querySelector('[data-env-filter]'); f.focus(); f.setSelectionRange(pos, pos); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  draw();
  const off = W.on((part) => { if ((part === 'current' || part === 'environments' || part === 'globals') && !host.contains(document.activeElement)) draw(); });
  return { redraw: draw, destroy() { off(); kv?.destroy(); host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); } };
}
