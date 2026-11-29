// Flows (Postman Flows, as a list of blocks run top to bottom): Send request (any saved request; its response
// becomes `response`), Condition (an expression; false → stop or jump to a block), Set variable (environment /
// globals / collection / flow, the value may use {{vars}} and `{{response.path}}`), Delay, Log, Repeat (go back to a
// block N times), Evaluate (JavaScript with `response`, `vars`, `log`). Each run shows what every block did.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { uid } from '../domain/ids.js';
import { allRequests } from '../workspace/model.js';

export const BLOCK_TYPES = ['request', 'condition', 'setVar', 'delay', 'log', 'repeat', 'evaluate'];

function getPath(obj, path) {
  return String(path).split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

export function mountFlow(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const flow = () => W.state.flows.find((f) => f.id === tab.ref.simpleId);
  let running = false;
  let results = tab.flowResults ?? [];
  const save = () => W.changed('flows');
  const requests = () => W.state.collections.flatMap((c) => allRequests(c).map((r) => ({ c, r })));

  function blockHtml(b, i) {
    const f = flow();
    const res = results.find((x) => x.id === b.id);
    const field = (key, label, extra = '') => `<label class="fl-field"><span>${h(t(label))}</span><input data-fl="${b.id}" data-key="${key}" value="${h(b[key] ?? '')}" spellcheck="false" ${extra} /></label>`;
    let body = '';
    if (b.type === 'start') body = `<span class="muted">${h(t('flow.startHint'))}</span>`;
    else if (b.type === 'request') body = `<select data-fl="${b.id}" data-key="ref"><option value="">${h(t('flow.chooseRequest'))}</option>${requests().map(({ c, r }) => `<option value="${h(`${c.info._postman_id}|${r.id}`)}" ${b.ref === `${c.info._postman_id}|${r.id}` ? 'selected' : ''}>${h(`${c.info.name} / ${r.name}`)}</option>`).join('')}</select>`;
    else if (b.type === 'condition') body = `${field('expr', 'flow.expr', 'placeholder="response.code === 200"')}<label class="fl-field"><span>${h(t('flow.otherwise'))}</span><select data-fl="${b.id}" data-key="otherwise"><option value="stop" ${b.otherwise !== 'goto' ? 'selected' : ''}>${h(t('flow.stop'))}</option><option value="goto" ${b.otherwise === 'goto' ? 'selected' : ''}>${h(t('flow.goto'))}</option></select></label>${b.otherwise === 'goto' ? field('target', 'flow.target', 'type="number" min="1"') : ''}`;
    else if (b.type === 'setVar') body = `<label class="fl-field"><span>${h(t('vars.scope'))}</span><select data-fl="${b.id}" data-key="scope">${['environment', 'globals', 'collection', 'flow'].map((s) => `<option value="${s}" ${b.scope === s ? 'selected' : ''}>${h(t(`scope.${s}`))}</option>`).join('')}</select></label>${field('key', 'kv.key')}${field('value', 'kv.value', 'placeholder="{{response.body.token}}"')}`;
    else if (b.type === 'delay') body = field('ms', 'flow.ms', 'type="number" min="0"');
    else if (b.type === 'log') body = field('text', 'flow.text', 'placeholder="{{response.code}} {{response.body.id}}"');
    else if (b.type === 'repeat') body = `${field('times', 'flow.times', 'type="number" min="1"')}${field('target', 'flow.target', 'type="number" min="1"')}`;
    else if (b.type === 'evaluate') body = `<textarea data-fl="${b.id}" data-key="code" rows="3" spellcheck="false" placeholder="vars.count = (vars.count || 0) + 1; log(response.code);">${h(b.code ?? '')}</textarea>`;
    return `<div class="fl-block fl-${b.type} ${res ? (res.ok ? 'ok' : 'bad') : ''}" data-fl-block="${b.id}"><div class="fl-head"><span class="fl-no">${i + 1}</span>${icon(`flow-${b.type}`)}<b>${h(t(`flow.block.${b.type}`))}</b><span class="grow"></span>${res ? `<small class="${res.ok ? 'ok' : 'bad'}">${h(res.text)}</small>` : ''}
      ${b.type === 'start' ? '' : `<button class="icon-button" data-fl-up="${b.id}" ${i <= 1 ? 'disabled' : ''}>${icon('arrowUp')}</button><button class="icon-button" data-fl-down="${b.id}" ${i === f.blocks.length - 1 ? 'disabled' : ''}>${icon('arrowDown')}</button><button class="icon-button" data-fl-del="${b.id}">${icon('trash')}</button>`}</div><div class="fl-body">${body}</div></div>`;
  }

  function draw() {
    const f = flow();
    if (!f) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    host.innerHTML = `<div class="flow-view"><div class="view-head"><h2>${icon('flow')}<input class="rq-name" data-fl-name value="${h(f.name)}" spellcheck="false" /></h2><span class="grow"></span>
      <label class="row-label">${icon('environment')}</label><select data-fl-env><option value="">${h(t('env.noEnvironment'))}</option>${W.state.environments.map((e) => `<option value="${h(e.id)}" ${e.id === (f.environmentId ?? W.state.meta.activeEnvironment) ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</select>
      <button class="button primary" data-fl-run ${running ? 'disabled' : ''}>${icon(running ? 'hourglass' : 'run')}<span>${h(t(running ? 'flow.running' : 'flow.run'))}</span></button></div>
      <div class="flow-canvas">${f.blocks.map((b, i) => `${i ? '<div class="fl-arrow">↓</div>' : ''}${blockHtml(b, i)}`).join('')}
        <div class="fl-add">${BLOCK_TYPES.map((ty) => `<button class="small-button" data-fl-add="${ty}">${icon(`flow-${ty}`)}<span>${h(t(`flow.block.${ty}`))}</span></button>`).join('')}</div></div>
      ${tab.flowLog?.length ? `<div class="flow-log"><h4>${icon('console')}<span>${h(t('flow.log'))}</span></h4>${tab.flowLog.map((l) => `<div class="con-row"><span class="mono">${h(l)}</span></div>`).join('')}</div>` : ''}</div>`;
  }

  async function runFlow() {
    const f = flow();
    running = true;
    results = [];
    tab.flowLog = [];
    draw();
    const envId = f.environmentId ?? W.state.meta.activeEnvironment;
    const vars = {};
    let response = null;
    const counts = {};
    const subst = (text) => String(text ?? '').replace(/\{\{\s*response\.([^}]+)\}\}/g, (m, path) => { const v = getPath(response, path.trim()); return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); }).replace(/\{\{\s*flow\.([^}]+)\}\}/g, (m, k) => vars[k.trim()] ?? '');
    const log = (text) => { tab.flowLog.push(`${new Date().toLocaleTimeString()}  ${text}`); };
    let i = 0;
    let steps = 0;
    try {
      while (i < f.blocks.length && steps < 1000) {
        steps += 1;
        const b = f.blocks[i];
        const done = (ok, text) => { results = results.filter((x) => x.id !== b.id).concat({ id: b.id, ok, text }); draw(); };
        let next = i + 1;
        if (b.type === 'request') {
          const [cid, rid] = String(b.ref ?? '').split('|');
          const c = W.collection(cid);
          const hit = c && W.locate(rid);
          if (!hit) { done(false, t('flow.noRequest')); break; }
          const scopes = app.scopesFor(W, { collection: c, environmentId: envId, local: { ...vars } });
          const r = await app.executeRequest(hit.item, { workspace: W, collection: c, settings: app.settings(), sandbox: app.sandbox, environmentId: envId, scopes, network: app.services.networkOptions(), console: (e) => app.logConsole(e) });
          let body = r.response?.text;
          try { body = JSON.parse(body); } catch { /* text */ }
          response = r.response ? { code: r.response.status, status: r.response.statusText, headers: Object.fromEntries(r.response.headers), body, time: Math.round(r.response.time) } : { code: 0, error: r.error?.message };
          app.logConsole({ kind: 'network', method: r.resolved?.method, url: r.resolved?.url, status: r.response?.status, time: r.response?.time, size: r.response?.size?.body, response: r.response, error: r.error, request: `flow: ${hit.item.name}` });
          done(!r.error && r.tests.every((x) => x.passed || x.skipped), r.error ? r.error.message : `${response.code} · ${response.time} ms`);
        } else if (b.type === 'condition') {
          let ok = false;
          try { ok = Boolean(new Function('response', 'vars', `return (${b.expr || 'true'});`)(response, vars)); } catch (error) { done(false, error.message); break; }
          done(ok, String(ok));
          if (!ok) { if (b.otherwise === 'goto') next = Math.max(0, Number(b.target) - 1); else { log(t('flow.stopped', { n: i + 1 })); break; } }
        } else if (b.type === 'setVar') {
          const value = app.resolveText({ ref: {} }, subst(b.value));
          if (b.scope === 'flow') vars[b.key] = value;
          else { const scopeId = b.scope === 'globals' ? 'globals' : b.scope === 'collection' ? (W.state.collections[0] ? `col:${W.state.collections[0].info._postman_id}` : null) : envId; if (scopeId) W.setCurrentValue(scopeId, b.key, value); }
          done(true, `${b.key} = ${String(value).slice(0, 40)}`);
        } else if (b.type === 'delay') { await new Promise((r) => setTimeout(r, Number(b.ms) || 0)); done(true, `${Number(b.ms) || 0} ms`); }
        else if (b.type === 'log') { const text = subst(b.text); log(text); done(true, text.slice(0, 60)); }
        else if (b.type === 'repeat') {
          counts[b.id] = (counts[b.id] ?? 0) + 1;
          if (counts[b.id] < (Number(b.times) || 1)) next = Math.max(0, Number(b.target) - 1);
          done(true, `${counts[b.id]} / ${Number(b.times) || 1}`);
        } else if (b.type === 'evaluate') {
          try { new Function('response', 'vars', 'log', b.code ?? '')(response, vars, (...a) => log(a.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '))); done(true, 'ok'); } catch (error) { done(false, error.message); break; }
        } else done(true, '');
        i = next;
      }
    } finally {
      running = false;
      tab.flowResults = results;
      f.lastRun = Date.now();
      save();
      draw();
    }
  }

  const onClick = (e) => {
    const el = e.target;
    const f = flow();
    if (el.closest('[data-fl-run]')) return runFlow();
    const add = el.closest('[data-fl-add]');
    if (add) { f.blocks.push({ id: uid(), type: add.dataset.flAdd, scope: 'environment', otherwise: 'stop', times: 2, target: 2, ms: 1000 }); save(); draw(); return undefined; }
    const del = el.closest('[data-fl-del]');
    if (del) { f.blocks = f.blocks.filter((b) => b.id !== del.dataset.flDel); save(); draw(); return undefined; }
    const mv = el.closest('[data-fl-up], [data-fl-down]');
    if (mv) { const id = mv.dataset.flUp ?? mv.dataset.flDown; const i = f.blocks.findIndex((b) => b.id === id); const j = mv.dataset.flUp ? i - 1 : i + 1; [f.blocks[i], f.blocks[j]] = [f.blocks[j], f.blocks[i]]; save(); draw(); }
    return undefined;
  };
  const onInput = (e) => {
    const el = e.target;
    const f = flow();
    if (el.matches('[data-fl-name]')) { f.name = el.value; save(); app.renameTab(tab); return; }
    if (el.matches('[data-fl]')) { const b = f.blocks.find((x) => x.id === el.dataset.fl); b[el.dataset.key] = el.value; save(); if (el.tagName === 'SELECT') draw(); }
  };
  const onChange = (e) => { if (e.target.matches('[data-fl-env]')) { flow().environmentId = e.target.value || null; save(); } else if (e.target.matches('select[data-fl]')) onInput(e); };
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  host.addEventListener('change', onChange);
  draw();
  return { redraw: draw, destroy() { host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); host.removeEventListener('change', onChange); } };
}
