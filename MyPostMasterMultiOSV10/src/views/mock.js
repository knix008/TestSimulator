// A mock server tab: its address (start / stop, copy), the collection and environment it answers from, the delay,
// CORS, the examples it can answer with, a tester (send a path, see which example matches) and the call log.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { allRequests } from '../workspace/model.js';
import { methodClass } from './request.js';
import { examplePath } from '../domain/mock.js';

export function mountMock(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const mock = () => W.state.mocks.find((m) => m.id === tab.ref.simpleId);
  let probe = { method: 'GET', path: '/' };
  let probeResult = null;

  function draw() {
    const m = mock();
    if (!m) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    const col = W.collection(m.collectionId);
    const examples = col ? allRequests(col).flatMap((r) => (r.response ?? []).map((ex) => ({ r, ex }))) : [];
    host.innerHTML = `<div class="mock-view">
      <div class="view-head"><h2>${icon('mock')}<input class="rq-name" data-mock-name value="${h(m.name)}" spellcheck="false" /></h2><span class="grow"></span>
        <span class="chip ${m.running ? 'ok' : ''}">${icon(m.running ? 'plug' : 'unplug')}${h(m.running ? t('mock.runningAt', { url: m.url }) : t('mock.stopped'))}</span>
        ${m.running ? `<button class="icon-button" data-mock-copy title="${h(t('action.copy'))}">${icon('copy')}</button><button class="button danger" data-mock-stop>${icon('stop')}<span>${h(t('mock.stop'))}</span></button>` : `<button class="button primary" data-mock-start>${icon('play')}<span>${h(t('mock.start'))}</span></button>`}</div>
      ${!app.desktop ? `<p class="muted small">${icon('info')}<span>${h(t('mock.webHint'))}</span></p>` : ''}
      <div class="mock-grid"><section class="rq-settings">
        <div class="row"><span class="row-label">${icon('collection')}<span>${h(t('mock.collection'))}</span></span><span class="row-control"><select data-mock-set="collectionId">${W.state.collections.map((c) => `<option value="${h(c.info._postman_id)}" ${c.info._postman_id === m.collectionId ? 'selected' : ''}>${h(c.info.name)}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('environment')}<span>${h(t('mock.environment'))}</span></span><span class="row-control"><select data-mock-set="environmentId"><option value="">${h(t('env.noEnvironment'))}</option>${W.state.environments.map((e) => `<option value="${h(e.id)}" ${e.id === m.environmentId ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</select></span></div>
        <div class="row"><span class="row-label">${icon('network')}<span>${h(t('mock.port'))}</span></span><span class="row-control"><input type="number" class="num" data-mock-set="port" value="${h(m.port ?? 0)}" ${m.running ? 'disabled' : ''} /></span></div>
        <div class="row"><span class="row-label">${icon('clock')}<span>${h(t('mock.delay'))}</span></span><span class="row-control"><input type="number" class="num" data-mock-set="delayMs" value="${h(m.delayMs ?? 0)}" /><small class="muted">ms</small></span></div>
        <label class="tw-check"><input type="checkbox" data-mock-set="cors" ${m.cors !== false ? 'checked' : ''} /><span>${h(t('mock.cors'))}</span></label>
        <label class="tw-check"><input type="checkbox" data-mock-set="autoStart" ${m.autoStart ? 'checked' : ''} /><span>${h(t('mock.autoStart'))}</span></label>
        <label class="tw-check"><input type="checkbox" data-mock-set="saveUrl" ${m.saveUrl !== false ? 'checked' : ''} /><span>${h(t('mock.saveUrl'))}</span></label>
        <h4>${icon('search')}<span>${h(t('mock.tester'))}</span></h4>
        <div class="tw-line"><select data-mock-probe="method">${['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((x) => `<option ${probe.method === x ? 'selected' : ''}>${x}</option>`).join('')}</select><input class="mono" data-mock-probe="path" value="${h(probe.path)}" spellcheck="false" /><button class="small-button" data-mock-test>${icon('send')}<span>${h(t('mock.test'))}</span></button></div>
        ${probeResult ? `<div class="probe ${probeResult.status < 400 ? 'ok' : 'bad'}"><b>${probeResult.status}</b> ${h(probeResult.example ? t('mock.matched', { name: probeResult.example.name }) : t('mock.noMatch'))}<pre class="raw">${h(String(probeResult.body).slice(0, 2000))}</pre></div>` : ''}
        <p class="muted small">${h(t('mock.headersHint'))}</p></section>
      <section><h4>${icon('example')}<span>${h(t('mock.examples', { n: examples.length }))}</span></h4>
        <div class="mock-examples">${examples.map(({ r, ex }) => { const req = ex.originalRequest ?? r.request; return `<div class="list-row" data-mock-ex="${h(r.id)}|${h(ex.id)}"><span class="mbadge ${methodClass(req.method)}">${h(req.method)}</span><span class="mono tree-name">${h(examplePath(req.url))}</span><span class="mini-status s${String(ex.code)[0]}">${h(ex.code)}</span><small class="muted">${h(ex.name)}</small></div>`; }).join('') || `<div class="empty-hint">${icon('example')}<span>${h(t('mock.noExamples'))}</span></div>`}</div>
        <h4>${icon('history')}<span>${h(t('mock.log', { n: m.calls ?? 0 }))}</span><span class="grow"></span><button class="small-button" data-mock-clear>${icon('clear')}<span>${h(t('console.clear'))}</span></button></h4>
        <div class="mock-log">${(m.log ?? []).slice(0, 200).map((e) => `<div class="con-row"><span class="con-time">${h(new Date(e.at).toLocaleTimeString())}</span><b class="mono">${h(e.method)}</b><span class="mono grow">${h(e.url)}</span><span class="status s${String(e.status)[0]}">${e.status}</span><small class="muted">${h(e.example ?? '—')}</small></div>`).join('') || `<p class="muted">${h(t('mock.noCalls'))}</p>`}</div></section></div></div>`;
  }
  const onClick = async (e) => {
    const el = e.target;
    const m = mock();
    if (el.closest('[data-mock-start]')) { await app.services.startMock(m).catch((err) => app.showError('error.mock', err)); draw(); }
    else if (el.closest('[data-mock-stop]')) { await app.services.stopMock(m); draw(); }
    else if (el.closest('[data-mock-copy]')) app.copyText(m.url);
    else if (el.closest('[data-mock-clear]')) { m.log = []; m.calls = 0; W.changed('mocks'); draw(); }
    else if (el.closest('[data-mock-test]')) { const col = W.collection(m.collectionId); const { mockAnswer } = await import('../domain/mock.js'); probeResult = mockAnswer(m, col, { method: probe.method, url: probe.path, headers: [], body: '' }); draw(); }
    else { const ex = el.closest('[data-mock-ex]'); if (ex) { const [rid, eid] = ex.dataset.mockEx.split('|'); app.openExample(m.collectionId, rid, eid); } }
  };
  const onChange = (e) => {
    const el = e.target;
    const m = mock();
    if (el.matches('[data-mock-set]')) { const k = el.dataset.mockSet; m[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 0 : el.value || null; W.changed('mocks'); draw(); }
    if (el.matches('[data-mock-probe]')) probe[el.dataset.mockProbe] = el.value;
  };
  const onInput = (e) => { if (e.target.matches('[data-mock-name]')) { mock().name = e.target.value; W.changed('mocks'); app.renameTab(tab); } if (e.target.matches('[data-mock-probe]')) probe[e.target.dataset.mockProbe] = e.target.value; };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  draw();
  const off = W.on((part, id) => { if ((part === 'mock-log' && id === tab.ref.simpleId) || part === 'mocks') { if (!host.contains(document.activeElement) || part === 'mock-log') drawSoon(); } });
  let timer = 0;
  function drawSoon() { clearTimeout(timer); timer = setTimeout(() => { if (!host.contains(document.activeElement) || !document.activeElement.matches('input')) draw(); }, 250); }
  return { redraw: draw, destroy() { off(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); } };
}
