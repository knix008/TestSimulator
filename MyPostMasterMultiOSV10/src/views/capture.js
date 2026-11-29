// A capture session (Postman's proxy "Capture requests"): what the local proxy saw — method, URL, status, time, size,
// request and response with headers and bodies (HTTPS tunnels as host:port only) — filter, open one as a request,
// save the chosen ones to a collection, export as HAR.
import { icon } from '../icons.js';
import { t, formatBytes } from '../i18n.js';
import { newRequest } from '../workspace/model.js';
import { statusClass } from './response.js';

export function mountCapture(host, tab, app) {
  const h = app.h;
  const W = app.workspace;
  const session = () => W.state.captures.find((c) => c.id === tab.ref.simpleId);
  let filter = '';
  let chosen = null;
  const picked = new Set();

  const toItem = (e) => {
    const item = newRequest({ name: `${e.method} ${(() => { try { return new URL(e.url).pathname; } catch { return e.url; } })()}`, method: e.method, url: e.url });
    item.request.header = (e.requestHeaders ?? []).filter(([k]) => !/^(host|content-length|connection|proxy-connection|accept-encoding)$/i.test(k)).map(([key, value]) => ({ key, value }));
    if (e.requestBody) item.request.body = { mode: 'raw', raw: e.requestBody, options: { raw: { language: /json/i.test((e.requestHeaders ?? []).find(([k]) => /content-type/i.test(k))?.[1] ?? '') ? 'json' : 'text' } } };
    return item;
  };

  function draw() {
    const s = session();
    if (!s) { host.innerHTML = `<div class="empty-hint">${icon('warning')}<span>${h(t('open.missing'))}</span></div>`; return; }
    const live = app.services.captureInfo()?.sessionId === s.id;
    const list = s.entries.filter((e) => !filter || `${e.method} ${e.url} ${e.status}`.toLowerCase().includes(filter.toLowerCase()));
    const e = list.find((x) => x.id === chosen);
    host.innerHTML = `<div class="capture-view"><div class="view-head"><h2>${icon('capture')}<input class="rq-name" data-cap-name value="${h(s.name)}" spellcheck="false" /></h2>
      <span class="chip ${live ? 'warn' : ''}">${icon(live ? 'record' : 'pause')}${h(live ? t('capture.liveOn', { port: s.port }) : t('capture.stopped'))}</span><span class="grow"></span>
      <input type="search" data-cap-filter value="${h(filter)}" placeholder="${h(t('capture.filter'))}" spellcheck="false" />
      ${live ? `<button class="button danger" data-cap-stop>${icon('stop')}<span>${h(t('capture.stop'))}</span></button>` : ''}
      <button class="button" data-cap-save ${picked.size ? '' : 'disabled'}>${icon('save')}<span>${h(t('capture.saveTo', { n: picked.size }))}</span></button>
      <button class="icon-button" data-cap-har title="${h(t('capture.har'))}">${icon('har')}</button><button class="icon-button" data-cap-clear title="${h(t('console.clear'))}">${icon('clear')}</button></div>
      ${live ? `<p class="muted small">${icon('info')}<span>${h(t('capture.howTo', { port: s.port }))}</span></p>` : ''}
      <div class="cap-split"><div class="cap-list">${list.map((x) => `<div class="cap-row ${x.id === chosen ? 'active' : ''}" data-cap-row="${h(x.id)}"><input type="checkbox" data-cap-pick="${h(x.id)}" ${picked.has(x.id) ? 'checked' : ''} ${x.tunnel ? 'disabled' : ''} /><b class="mono">${h(x.tunnel ? 'CONNECT' : x.method)}</b><span class="mono grow">${h(x.url)}</span>${x.tunnel ? `<small class="muted">${h(`${formatBytes(x.bytesUp ?? 0)} ↑ ${formatBytes(x.bytesDown ?? 0)} ↓`)}</small>` : `<span class="status ${statusClass(x.status ?? 0)}">${h(x.status ?? '—')}</span>`}<small class="muted">${h(x.timeMs != null ? `${Math.round(x.timeMs)} ms` : '')}</small></div>`).join('') || `<div class="empty-hint">${icon('capture')}<span>${h(t('capture.empty'))}</span></div>`}</div>
      <div class="cap-detail">${e ? `<div class="tw-line"><button class="small-button" data-cap-open="${h(e.id)}" ${e.tunnel ? 'disabled' : ''}>${icon('newTab')}<span>${h(t('capture.openRequest'))}</span></button></div>
        <h4>${h(t('console.requestHeaders'))}</h4><pre class="raw">${h(`${e.method} ${e.url} ${e.httpVersion ?? ''}\n${(e.requestHeaders ?? []).map(([k, v]) => `${k}: ${v}`).join('\n')}`)}</pre>${e.requestBody ? `<h4>${h(t('console.requestBody'))}</h4><pre class="raw">${h(e.requestBody)}</pre>` : ''}
        <h4>${h(t('console.responseHeaders'))}</h4><pre class="raw">${h(`${e.status ?? ''} ${e.statusText ?? ''}\n${(e.responseHeaders ?? []).map(([k, v]) => `${k}: ${v}`).join('\n')}`)}</pre>${e.responseBody ? `<h4>${h(t('console.responseBody'))}</h4><pre class="raw">${h(e.responseBody.slice(0, 50000))}</pre>` : ''}${e.error ? `<p class="bad">${h(e.error)}</p>` : ''}` : `<div class="empty-hint">${icon('info')}<span>${h(t('capture.pick'))}</span></div>`}</div></div></div>`;
  }
  const onClick = async (ev) => {
    const el = ev.target;
    const s = session();
    if (el.closest('[data-cap-stop]')) { await app.services.stopCapture(); draw(); return; }
    if (el.closest('[data-cap-clear]')) { s.entries = []; W.changed('captures'); draw(); return; }
    if (el.matches('[data-cap-pick]')) { if (el.checked) picked.add(el.dataset.capPick); else picked.delete(el.dataset.capPick); draw(); return; }
    const open = el.closest('[data-cap-open]');
    if (open) { const e = s.entries.find((x) => x.id === open.dataset.capOpen); app.newRequestTab('http', { draft: toItem(e) }); return; }
    if (el.closest('[data-cap-save]')) {
      const values = await app.askForm({ title: t('capture.saveTitle'), icon: 'save', fields: [{ key: 'target', type: 'select', label: t('save.target'), value: W.state.collections[0]?.info._postman_id ?? 'new', options: [...W.state.collections.map((c) => [c.info._postman_id, c.info.name, 'collection']), ['new', t('save.newCollection'), 'plus']], icon: 'collection' }], okLabel: t('action.save'), okIcon: 'save' });
      if (!values) return;
      const c = values.target === 'new' ? W.addCollection(app.newCollection(s.name)) : W.collection(values.target);
      for (const id of picked) { const e = s.entries.find((x) => x.id === id); if (e) app.insertItem(c, toItem(e)); }
      W.changed('collections', c.info._postman_id);
      app.notify('success', t('capture.saved', { n: picked.size, name: c.info.name }));
      picked.clear();
      draw();
      return;
    }
    if (el.closest('[data-cap-har]')) {
      const { exportHar } = await app.services.convert();
      const har = exportHar(s.entries.filter((x) => !x.tunnel).map((x) => ({ request: { method: x.method, url: x.url, headers: (x.requestHeaders ?? []).map(([key, value]) => ({ key, value })), body: x.requestBody ? { mode: 'raw', raw: x.requestBody } : null }, response: { status: x.status, statusText: x.statusText ?? '', httpVersion: x.httpVersion ?? 'HTTP/1.1', headers: x.responseHeaders ?? [], bodyText: x.responseBody ?? '', bodySize: (x.responseBody ?? '').length, timings: { total: x.timeMs ?? 0 }, startedDateTime: new Date(x.at ?? Date.now()).toISOString() } })));
      const text = JSON.stringify(har, null, 2);
      const name = `${s.name.replace(/[\\/:*?"<>|]+/g, '_')}.har`;
      if (app.desktop) { const path = await app.native.chooseSavePath(name, ['all']); if (path) await app.native.writeTextFile(path, text, ''); } else await app.native.saveFileWeb(new Blob([text], { type: 'application/json' }), { name, saveAs: true, mime: 'application/json' });
      return;
    }
    const row = el.closest('[data-cap-row]');
    if (row) { chosen = row.dataset.capRow; draw(); }
  };
  const onInput = (ev) => {
    if (ev.target.matches('[data-cap-name]')) { session().name = ev.target.value; W.changed('captures'); app.renameTab(tab); }
    if (ev.target.matches('[data-cap-filter]')) { filter = ev.target.value; const pos = ev.target.selectionStart; draw(); const f = host.querySelector('[data-cap-filter]'); f.focus(); f.setSelectionRange(pos, pos); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  draw();
  const off = W.on((part, id) => { if (part === 'capture-entry' && (!id || id === tab.ref.simpleId) && !host.contains(document.activeElement)) draw(); });
  return { redraw: draw, destroy() { off(); host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); } };
}
