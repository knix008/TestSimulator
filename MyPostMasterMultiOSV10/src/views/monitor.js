// A monitor tab: a collection run on a schedule while the app is open (every 5 minutes … every day), its
// environment, on/off, "Run now", notification on failure, and the history of runs (a bar per run: time and result,
// with the requests of the chosen run).
import { icon } from '../icons.js';
import { t, locale } from '../i18n.js';

export function mountMonitor(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const mon = () => W.state.monitors.find((m) => m.id === tab.ref.simpleId);
  let chosen = null;
  function draw() {
    const m = mon();
    if (!m) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    const runs = m.runs ?? [];
    const run = runs.find((r) => r.id === chosen) ?? runs[0];
    const max = Math.max(1, ...runs.map((r) => r.duration ?? 0));
    const next = m.enabled ? (m.lastRun ?? Date.now()) + m.intervalMin * 60000 : null;
    const busy = app.services.monitorRunning(m.id);
    host.innerHTML = `<div class="monitor-view">
      <div class="view-head"><h2>${icon('monitor')}<input class="rq-name" data-mon-name value="${h(m.name)}" spellcheck="false" /></h2><span class="grow"></span>
        <label class="switch-row"><span>${h(t(m.enabled ? 'monitor.on' : 'monitor.off'))}</span><label class="switch"><input type="checkbox" data-mon-set="enabled" ${m.enabled ? 'checked' : ''} /><span></span></label></label>
        <button class="button primary" data-mon-run ${busy ? 'disabled' : ''}>${icon(busy ? 'hourglass' : 'run')}<span>${h(t(busy ? 'monitor.running' : 'monitor.runNow'))}</span></button></div>
      <div class="rq-settings mon-settings">
        <div class="row"><span class="row-label">${icon('collection')}<span>${h(t('mock.collection'))}</span></span><span class="row-control"><select data-mon-set="collectionId">${W.state.collections.map((c) => `<option value="${h(c.info._postman_id)}" ${c.info._postman_id === m.collectionId ? 'selected' : ''}>${h(c.info.name)}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('environment')}<span>${h(t('mock.environment'))}</span></span><span class="row-control"><select data-mon-set="environmentId"><option value="">${h(t('env.noEnvironment'))}</option>${W.state.environments.map((e) => `<option value="${h(e.id)}" ${e.id === m.environmentId ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('clock')}<span>${h(t('monitor.interval'))}</span></span><span class="row-control"><select data-mon-set="intervalMin">${[5, 15, 30, 60, 360, 720, 1440].map((n) => `<option value="${n}" ${m.intervalMin === n ? 'selected' : ''}>${h(n < 60 ? t('monitor.every', { n }) : n === 60 ? t('monitor.everyHour') : n < 1440 ? t('monitor.everyHours', { n: n / 60 }) : t('monitor.everyDay'))}</option>`).join('')}</select></span></div>
        <label class="tw-check"><input type="checkbox" data-mon-set="notify" ${m.notify !== false ? 'checked' : ''} /><span>${h(t('monitor.notifyFail'))}</span></label>
        <label class="tw-check"><input type="checkbox" data-mon-set="keepVariables" ${m.keepVariables ? 'checked' : ''} /><span>${h(t('runner.keepVars'))}</span></label>
        <p class="muted small">${icon('info')}<span>${h(next ? t('monitor.next', { when: new Date(next).toLocaleString(locale()) }) : t('monitor.paused'))} · ${h(t('monitor.appOpen'))}</span></p></div>
      <h4>${icon('chart')}<span>${h(t('monitor.history', { n: runs.length }))}</span></h4>
      <div class="mon-bars">${runs.slice(0, 60).reverse().map((r) => `<button class="mon-bar ${r.stats.failed || r.stats.errors ? 'bad' : 'ok'} ${run?.id === r.id ? 'on' : ''}" data-mon-pick="${h(r.id)}" style="height:${Math.max(8, (r.duration / max) * 100)}%" title="${h(`${new Date(r.at).toLocaleString(locale())} · ${r.stats.passed}/${r.stats.passed + r.stats.failed} · ${r.duration} ms`)}"></button>`).join('') || `<p class="muted">${h(t('monitor.never'))}</p>`}</div>
      ${run ? `<div class="mon-run"><p><b>${h(new Date(run.at).toLocaleString(locale()))}</b> · ${h(t('runner.done', { requests: run.stats.requests, passed: run.stats.passed, failed: run.stats.failed }))} · ${h(`${run.duration} ms`)}${run.manual ? ` · ${h(t('monitor.manual'))}` : ''}</p>
        <table class="kv-table ro"><tbody>${run.results.map((x) => `<tr class="${x.failed || x.error ? 'bad' : ''}"><td>${h(x.name)}</td><td><span class="status s${String(x.status ?? 5)[0]}">${h(x.status ?? 'ERR')}</span></td><td>${h(x.time != null ? `${x.time} ms` : '')}</td><td>${x.passed}/${x.passed + x.failed}</td><td class="mono muted">${h(x.error ?? '')}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
  }
  const onClick = async (e) => {
    if (e.target.closest('[data-mon-run]')) { const p = app.services.runMonitor(mon(), { manual: true }); draw(); await p; draw(); return; }
    const pick = e.target.closest('[data-mon-pick]');
    if (pick) { chosen = pick.dataset.monPick; draw(); }
  };
  const onChange = (e) => {
    const el = e.target;
    if (!el.matches('[data-mon-set]')) return;
    const k = el.dataset.monSet;
    mon()[k] = el.type === 'checkbox' ? el.checked : k === 'intervalMin' ? Number(el.value) : el.value || null;
    W.changed('monitors');
    draw();
  };
  const onInput = (e) => { if (e.target.matches('[data-mon-name]')) { mon().name = e.target.value; W.changed('monitors'); app.renameTab(tab); } };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  draw();
  const off = W.on((part, id) => { if ((part === 'monitor-run' && id === tab.ref.simpleId) || (part === 'monitors' && !host.contains(document.activeElement))) draw(); });
  return { redraw: draw, destroy() { off(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); } };
}
