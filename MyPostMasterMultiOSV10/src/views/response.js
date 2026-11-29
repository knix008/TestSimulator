// The response of a request tab (tab.result from runner/execute.js): status, time (with the timeline of phases),
// size, and the parts Body (Pretty · Raw · Preview · Visualize, JSONPath / XPath filter, search, wrap, copy, save),
// Cookies, Headers, Test Results (all / passed / skipped / failed) and Timeline (phases, redirects, the request as
// sent, TLS certificate).
import { icon } from '../icons.js';
import { t, formatBytes } from '../i18n.js';
import { createCode, languageFromContentType, prettyJson, prettyXml } from '../editor/code.js';
import { headerValue, isTextual } from '../net/http.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const statusClass = (code) => (code >= 500 ? 's5' : code >= 400 ? 's4' : code >= 300 ? 's3' : code >= 200 ? 's2' : 's1');
export const ms = (v) => (v == null ? '' : v >= 10000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const BIG = 3 * 1024 * 1024;

export function parseCookies(setCookies = []) {
  return setCookies.map((raw) => {
    const [pair, ...attrs] = String(raw).split(';');
    const i = pair.indexOf('=');
    const c = { name: pair.slice(0, i).trim(), value: pair.slice(i + 1).trim(), domain: '', path: '', expires: '', httpOnly: false, secure: false, sameSite: '' };
    for (const a of attrs) {
      const [k, ...v] = a.split('=');
      const key = k.trim().toLowerCase();
      const val = v.join('=').trim();
      if (key === 'domain') c.domain = val; else if (key === 'path') c.path = val; else if (key === 'expires') c.expires = val; else if (key === 'max-age') c.expires = `max-age=${val}`;
      else if (key === 'httponly') c.httpOnly = true; else if (key === 'secure') c.secure = true; else if (key === 'samesite') c.sameSite = val;
    }
    return c;
  });
}

export function mountResponse(host, tab, app) {
  let editor = null;
  let frameUrl = null;
  const view = () => (tab.respView ??= { part: 'body', mode: 'pretty', format: 'auto', wrap: app.settings().responseWrap ?? true, filter: '', tests: 'all' });

  function destroyBody() { editor?.destroy(); editor = null; if (frameUrl) { URL.revokeObjectURL(frameUrl); frameUrl = null; } }

  function draw() {
    destroyBody();
    const r = tab.result;
    if (tab.sending) {
      host.innerHTML = `<div class="resp-empty sending"><div class="spinner"></div><b>${esc(t('resp.sending'))}</b><button class="button" data-resp-cancel>${icon('stop')}<span>${esc(t('resp.cancel'))}</span></button></div>`;
      return;
    }
    if (!r) {
      host.innerHTML = `<div class="resp-empty">${icon('rocket')}<b>${esc(t('resp.title'))}</b><span>${esc(t('resp.hint'))}</span></div>`;
      return;
    }
    if (r.skipped) { host.innerHTML = `<div class="resp-empty">${icon('skip')}<b>${esc(t('resp.skipped'))}</b></div>`; return; }
    if (r.error && !r.response) {
      host.innerHTML = `<div class="resp-error">${icon('error')}<div><b>${esc(t('resp.couldNotSend'))}</b><p class="mono">${esc(`${r.error.code}: ${r.error.message}`)}</p>
        <ul class="muted">${(['ECERT', 'ETLS'].includes(r.error.code) ? [t('resp.hintSsl')] : r.error.code === 'ENETWORK' ? [t('resp.hintCors')] : r.error.code === 'ETIMEDOUT' ? [t('resp.hintTimeout')] : r.error.code === 'EPROXY' ? [t('resp.hintProxy')] : [t('resp.hintGeneric')]).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="tw-line"><button class="small-button" data-resp-console>${icon('console')}<span>${esc(t('resp.openConsole'))}</span></button>${['ECERT', 'ETLS'].includes(r.error.code) ? `<button class="small-button" data-resp-ssl>${icon('unlock')}<span>${esc(t('resp.disableSsl'))}</span></button>` : ''}</div></div></div>${testsHtml(r)}`;
      return;
    }
    const res = r.response;
    const v = view();
    const passed = r.tests.filter((x) => x.passed && !x.skipped).length;
    const failed = r.tests.filter((x) => !x.passed && !x.skipped).length;
    const cookies = parseCookies(res.setCookies);
    const parts = [['body', t('resp.body'), ''], ['cookies', t('resp.cookies'), cookies.length || ''], ['headers', t('resp.headers'), res.headers.length], ['tests', t('resp.tests'), r.tests.length ? `${passed}/${r.tests.length}` : ''], ['timeline', t('resp.timeline'), '']];
    const tm = res.timings ?? {};
    const timeTip = [['dns', tm.dns], ['tcp', tm.tcp], ['tls', tm.tls], ['request', tm.request], ['firstByte', tm.firstByte], ['download', tm.download]].map(([k, val]) => `${t(`timing.${k}`)}: ${ms(val ?? 0)}`).join('\n');
    host.innerHTML = `<div class="resp">
      <div class="resp-bar">
        <div class="editor-tabs resp-parts">${parts.map(([id, label, n]) => `<button class="editor-tab ${v.part === id ? 'active' : ''} ${id === 'tests' && failed ? 'bad' : ''}" data-resp-part="${id}">${icon(`resp-${id}`)}<span>${esc(label)}</span>${n !== '' ? `<span class="badge">${esc(n)}</span>` : ''}</button>`).join('')}</div>
        <span class="grow"></span>
        <span class="resp-meta">
          <span class="status ${statusClass(res.status)}" title="${esc(t(`http.${res.status}`, null, res.statusText))}">${icon('globe')}<b>${res.status}</b> ${esc(res.statusText || t(`http.${res.status}`, null, ''))}</span>
          <span class="meta" title="${esc(timeTip)}">${icon('clock')}${esc(ms(res.time))}</span>
          <span class="meta" title="${esc(`${t('resp.sizeHeaders')}: ${formatBytes(res.size?.headers ?? 0)}\n${t('resp.sizeBody')}: ${formatBytes(res.size?.body ?? 0)}${res.size?.encoded && res.size.encoded !== res.size.body ? `\n${t('resp.sizeEncoded')}: ${formatBytes(res.size.encoded)}` : ''}`)}">${icon('ruler')}${esc(formatBytes((res.size?.body ?? 0) + (res.size?.headers ?? 0)))}</span>
          ${res.tls || res.remoteAddress ? `<span class="meta" title="${esc([res.httpVersion, res.remoteAddress, res.tls ? `${res.tls.protocol} ${res.tls.cipher}` : ''].filter(Boolean).join('\n'))}">${icon(res.tls ? 'lock' : 'network')}${esc(res.httpVersion ?? '')}</span>` : ''}
          ${res.truncated ? `<span class="chip warn" title="${esc(t('resp.truncatedTip'))}">${icon('warning')}${esc(t('resp.truncated'))}</span>` : ''}
        </span>
        <button class="icon-button" data-resp-example title="${esc(t('resp.saveExample'))}">${icon('example')}</button>
        <button class="icon-button" data-resp-save title="${esc(t('resp.saveFile'))}">${icon('download')}</button>
        <button class="icon-button" data-resp-more title="${esc(t('common.more'))}">${icon('more')}</button>
      </div>
      <div class="resp-body" data-resp-body></div></div>`;
    const body = host.querySelector('[data-resp-body]');
    if (v.part === 'body') drawBody(body, r, res);
    else if (v.part === 'headers') body.innerHTML = `<table class="kv-table ro">${res.headers.map(([k, val]) => `<tr><td class="kv-key">${esc(k)}</td><td class="kv-value mono">${esc(val)}</td><td class="kv-act"><button class="icon-button" data-resp-copy="${esc(`${k}: ${val}`)}" title="${esc(t('action.copy'))}">${icon('copy')}</button></td></tr>`).join('')}</table>`;
    else if (v.part === 'cookies') body.innerHTML = cookies.length ? `<table class="kv-table ro cookies"><thead><tr>${['name', 'value', 'domain', 'path', 'expires', 'httpOnly', 'secure', 'sameSite'].map((k) => `<th>${esc(t(`cookie.${k}`))}</th>`).join('')}</tr></thead><tbody>${cookies.map((c) => `<tr><td>${esc(c.name)}</td><td class="mono">${esc(c.value)}</td><td>${esc(c.domain)}</td><td>${esc(c.path)}</td><td>${esc(c.expires)}</td><td>${c.httpOnly ? icon('check') : ''}</td><td>${c.secure ? icon('check') : ''}</td><td>${esc(c.sameSite)}</td></tr>`).join('')}</tbody></table>` : `<div class="empty-hint">${icon('cookie')}<span>${esc(t('resp.noCookies'))}</span></div>`;
    else if (v.part === 'tests') body.innerHTML = testsHtml(r, true);
    else if (v.part === 'timeline') body.innerHTML = timelineHtml(r, res);
  }

  function testsHtml(r, full = false) {
    if (!r.tests.length && !r.scriptErrors?.length) return full ? `<div class="empty-hint">${icon('testScript')}<span>${esc(t('resp.noTests'))}</span></div>` : '';
    const v = view();
    const pick = (x) => v.tests === 'all' || (v.tests === 'passed' && x.passed && !x.skipped) || (v.tests === 'failed' && !x.passed && !x.skipped) || (v.tests === 'skipped' && x.skipped);
    const n = { all: r.tests.length, passed: r.tests.filter((x) => x.passed && !x.skipped).length, skipped: r.tests.filter((x) => x.skipped).length, failed: r.tests.filter((x) => !x.passed && !x.skipped).length };
    return `<div class="tests">${full ? `<div class="segmented">${['all', 'passed', 'skipped', 'failed'].map((k) => `<button class="segment ${v.tests === k ? 'active' : ''}" data-resp-tests="${k}">${esc(t(`tests.${k}`))} <b>${n[k]}</b></button>`).join('')}</div>` : ''}
      ${(r.scriptErrors ?? []).map((e) => `<div class="test-row bad">${icon('error')}<b>${esc(t('tests.scriptError', { where: e.where, name: e.node }))}</b><span class="mono">${esc(`${e.name}: ${e.message}`)}</span></div>`).join('')}
      ${r.tests.filter(pick).map((x) => `<div class="test-row ${x.skipped ? 'skip' : x.passed ? 'ok' : 'bad'}"><span class="badge-test">${esc(x.skipped ? 'SKIPPED' : x.passed ? 'PASS' : 'FAIL')}</span><span>${esc(x.name)}</span>${x.error ? `<span class="mono muted">| ${esc(`${x.error.name}: ${x.error.message}`)}</span>` : ''}<span class="grow"></span><small class="muted">${esc(x.node ?? '')}</small></div>`).join('')}</div>`;
  }

  function timelineHtml(r, res) {
    const tm = res.timings ?? {};
    const phases = [['dns', tm.dns], ['tcp', tm.tcp], ['tls', tm.tls], ['request', tm.request], ['firstByte', tm.firstByte], ['download', tm.download]];
    const total = Math.max(1, tm.total ?? res.time ?? 1);
    let at = 0;
    const bars = phases.map(([k, val]) => { const w = Math.max(0, (val ?? 0) / total) * 100; const html = `<div class="tl-row"><span class="tl-name">${esc(t(`timing.${k}`))}</span><span class="tl-track"><span class="tl-bar tl-${k}" style="left:${at}%;width:${Math.max(w, val ? 0.6 : 0)}%"></span></span><span class="tl-ms">${esc(ms(val ?? 0))}</span></div>`; at += w; return html; }).join('');
    const sent = res.request ?? {};
    const reqLines = [`${sent.method ?? r.resolved?.method} ${sent.url ?? r.resolved?.url} ${sent.httpVersion ?? ''}`, ...(sent.headers ?? []).map(([k, val]) => `${k}: ${val}`)].join('\n');
    const respLines = [`${res.httpVersion ?? ''} ${res.status} ${res.statusText ?? ''}`, ...res.headers.map(([k, val]) => `${k}: ${val}`)].join('\n');
    const cert = res.tls?.peerCertificate;
    return `<div class="timeline">
      <h4>${icon('clock')}<span>${esc(t('resp.phases'))}</span><span class="grow"></span><b>${esc(ms(total))}</b></h4><div class="tl">${bars}</div>
      ${res.redirects?.length ? `<h4>${icon('redirect')}<span>${esc(t('resp.redirects', { n: res.redirects.length }))}</span></h4><ol class="redirects">${res.redirects.map((x) => `<li><span class="status ${statusClass(x.status)}">${x.status || '→'}</span> <span class="mono">${esc(x.method)} ${esc(x.url)}</span></li>`).join('')}</ol>` : ''}
      <h4>${icon('upload')}<span>${esc(t('resp.requestSent'))}</span><button class="icon-button" data-resp-copy="${esc(reqLines + (sent.bodyText ? `\n\n${sent.bodyText}` : ''))}" title="${esc(t('action.copy'))}">${icon('copy')}</button></h4><pre class="raw">${esc(reqLines)}${sent.bodyText ? `\n\n${esc(String(sent.bodyText).slice(0, 20000))}` : ''}</pre>
      <h4>${icon('download')}<span>${esc(t('resp.responseHeaders'))}</span></h4><pre class="raw">${esc(respLines)}</pre>
      ${res.remoteAddress ? `<p class="muted">${icon('network')}<span>${esc(t('resp.remote', { addr: res.remoteAddress }))}</span></p>` : ''}
      ${res.tls ? `<h4>${icon('lock')}<span>${esc(t('resp.tls'))}</span></h4><table class="kv-table ro"><tr><td>${esc(t('tls.protocol'))}</td><td>${esc(res.tls.protocol)}</td></tr><tr><td>${esc(t('tls.cipher'))}</td><td>${esc(res.tls.cipher)}</td></tr>${res.tls.alpn ? `<tr><td>ALPN</td><td>${esc(res.tls.alpn)}</td></tr>` : ''}<tr><td>${esc(t('tls.authorized'))}</td><td>${res.tls.authorized ? esc(t('opts.on')) : esc(res.tls.authorizationError ?? t('opts.off'))}</td></tr>
        ${cert ? ['subject', 'issuer', 'validFrom', 'validTo', 'serialNumber', 'fingerprint256'].map((k) => `<tr><td>${esc(t(`tls.${k}`))}</td><td class="mono">${esc(cert[k])}</td></tr>`).join('') + `<tr><td>${esc(t('tls.san'))}</td><td class="mono">${esc((cert.subjectAltNames ?? []).join(', '))}</td></tr>` : ''}</table>` : ''}
    </div>`;
  }

  function drawBody(box, r, res) {
    const v = view();
    const ct = headerValue(res.headers, 'content-type') ?? '';
    const textual = res.text != null && isTextual(ct, res.bytes);
    const detected = textual ? languageFromContentType(ct, res.text) : 'binary';
    const format = v.format === 'auto' ? detected : v.format;
    const modes = [['pretty', t('resp.pretty')], ['raw', t('resp.raw')], ['preview', t('resp.preview')], ...(r.visualizer ? [['visualize', t('resp.visualize')]] : [])];
    if (v.mode === 'visualize' && !r.visualizer) v.mode = 'pretty';
    box.innerHTML = `<div class="body-tools">
        <span class="segmented">${modes.map(([id, label]) => `<button class="segment ${v.mode === id ? 'active' : ''}" data-resp-mode="${id}">${esc(label)}</button>`).join('')}</span>
        ${v.mode === 'pretty' && textual ? `<select data-resp-format class="small" aria-label="${esc(t('resp.format'))}">${[['auto', `${t('resp.auto')} (${detected.toUpperCase()})`], ['json', 'JSON'], ['xml', 'XML'], ['html', 'HTML'], ['javascript', 'JavaScript'], ['text', 'Text']].map(([val, l]) => `<option value="${val}" ${v.format === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}
        ${v.mode === 'pretty' && (format === 'json' || format === 'xml' || format === 'html') && textual ? `<input type="search" class="resp-filter" data-resp-filter value="${esc(v.filter)}" placeholder="${esc(format === 'json' ? t('resp.filterJson') : t('resp.filterXml'))}" spellcheck="false" />` : ''}
        <span class="grow"></span>
        ${textual ? `<button class="icon-button ${v.wrap ? 'active' : ''}" data-resp-wrap title="${esc(t('resp.wrap'))}">${icon('wrapText')}</button><button class="icon-button" data-resp-search title="${esc(t('resp.search'))}">${icon('search')}</button><button class="icon-button" data-resp-copy-body title="${esc(t('resp.copyBody'))}">${icon('copy')}</button>` : ''}
      </div><div class="body-view" data-body-view></div>`;
    const host2 = box.querySelector('[data-body-view]');
    if (v.mode === 'visualize') {
      host2.innerHTML = '<iframe class="visualizer" sandbox="allow-scripts" title="visualizer"></iframe>';
      app.renderVisualizer(r.visualizer).then((html) => { const f = host2.querySelector('iframe'); if (f) f.srcdoc = html; });
      return;
    }
    if (v.mode === 'preview') {
      if (textual && /html|xml|svg/.test(format + ct)) { host2.innerHTML = `<iframe class="preview-frame" sandbox="" title="preview"></iframe>`; host2.firstChild.srcdoc = res.text; return; }
      if (!textual) { previewBinary(host2, res, ct); return; }
      host2.innerHTML = `<pre class="raw preview-text">${esc(res.text.slice(0, BIG))}</pre>`;
      return;
    }
    if (!textual) { if (v.mode === 'pretty') previewBinary(host2, res, ct); else host2.innerHTML = `<pre class="raw hexdump">${esc(hexdump(res.bytes))}</pre>`; return; }
    let text = res.text;
    if (v.mode === 'pretty') {
      if (format === 'json') text = prettyJson(text, app.settings().indentSize ?? 2);
      else if (format === 'xml' || format === 'html') text = prettyXml(text, app.settings().indentSize ?? 2);
      if (v.filter) text = applyFilter(text, res.text, format, v.filter);
    }
    if (text.length > BIG) { host2.innerHTML = `<div class="chip warn">${icon('warning')}${esc(t('resp.bigBody', { size: formatBytes(text.length) }))}</div><pre class="raw">${esc(text.slice(0, BIG))}</pre>`; return; }
    host2.innerHTML = '<div class="code-host"></div>';
    editor = createCode(host2.firstChild, { value: text, language: v.mode === 'raw' ? 'text' : format, readOnly: true, wrap: v.wrap, fold: v.mode === 'pretty', lint: false });
  }

  function applyFilter(pretty, raw, format, filter) {
    try {
      if (format === 'json') {
        const result = app.jsonPath(filter, JSON.parse(raw));
        return JSON.stringify(result, null, app.settings().indentSize ?? 2);
      }
      const doc = new DOMParser().parseFromString(raw, format === 'html' ? 'text/html' : 'application/xml');
      const it = doc.evaluate(filter, doc, null, XPathResult.ANY_TYPE, null);
      const out = [];
      if (it.resultType === XPathResult.UNORDERED_NODE_ITERATOR_TYPE || it.resultType === XPathResult.ORDERED_NODE_ITERATOR_TYPE) { for (let n = it.iterateNext(); n; n = it.iterateNext()) out.push(n.nodeType === 1 ? new XMLSerializer().serializeToString(n) : n.textContent); }
      else out.push(String(it.stringValue ?? it.numberValue ?? it.booleanValue));
      return prettyXml(out.join('\n'));
    } catch (error) { return `${t('resp.filterError')}: ${error.message}\n\n${pretty}`; }
  }

  function previewBinary(box, res, ct) {
    const blob = new Blob([res.bytes], { type: ct || 'application/octet-stream' });
    frameUrl = URL.createObjectURL(blob);
    if (/^image\//.test(ct)) box.innerHTML = `<div class="img-preview"><img src="${frameUrl}" alt="" /><span class="muted">${esc(ct)} · ${esc(formatBytes(res.bytes.length))}</span></div>`;
    else if (/^audio\//.test(ct)) box.innerHTML = `<audio controls src="${frameUrl}"></audio>`;
    else if (/^video\//.test(ct)) box.innerHTML = `<video controls src="${frameUrl}" class="video-preview"></video>`;
    else if (/pdf/.test(ct)) box.innerHTML = `<iframe class="preview-frame" src="${frameUrl}" title="pdf"></iframe>`;
    else box.innerHTML = `<div class="empty-hint">${icon('binary')}<span>${esc(t('resp.binary', { type: ct || 'application/octet-stream', size: formatBytes(res.bytes.length) }))}</span><button class="small-button" data-resp-save>${icon('download')}<span>${esc(t('resp.saveFile'))}</span></button></div><pre class="raw hexdump">${esc(hexdump(res.bytes.subarray(0, 4096)))}</pre>`;
  }

  const onClick = async (e) => {
    const el = e.target;
    const v = view();
    const part = el.closest('[data-resp-part]');
    if (part) { v.part = part.dataset.respPart; return draw(); }
    const mode = el.closest('[data-resp-mode]');
    if (mode) { v.mode = mode.dataset.respMode; return draw(); }
    const tf = el.closest('[data-resp-tests]');
    if (tf) { v.tests = tf.dataset.respTests; return draw(); }
    if (el.closest('[data-resp-wrap]')) { v.wrap = !v.wrap; app.updateSettings({ responseWrap: v.wrap }, { quiet: true }); return draw(); }
    if (el.closest('[data-resp-search]')) return editor?.search();
    if (el.closest('[data-resp-copy-body]')) return app.copyText(editor?.text ?? tab.result?.response?.text ?? '');
    const copy = el.closest('[data-resp-copy]');
    if (copy) return app.copyText(copy.dataset.respCopy);
    if (el.closest('[data-resp-cancel]')) return app.cancelSend(tab);
    if (el.closest('[data-resp-example]')) return app.saveExample(tab);
    if (el.closest('[data-resp-save]')) return app.saveResponse(tab);
    if (el.closest('[data-resp-more]')) return app.responseMenu(tab, el.closest('[data-resp-more]'));
    if (el.closest('[data-resp-console]')) return app.showBottomTab('console');
    if (el.closest('[data-resp-ssl]')) { tab.draft.protocolProfileBehavior = { ...(tab.draft.protocolProfileBehavior ?? {}), strictSSL: false }; app.markDirty(tab); return app.send(tab); }
    return undefined;
  };
  const onChange = (e) => { if (e.target.matches('[data-resp-format]')) { view().format = e.target.value; draw(); } };
  const onKey = (e) => { if (e.target.matches('[data-resp-filter]') && e.key === 'Enter') { view().filter = e.target.value.trim(); draw(); host.querySelector('[data-resp-filter]')?.focus(); } };
  const onSearch = (e) => { if (e.target.matches('[data-resp-filter]') && !e.target.value && view().filter) { view().filter = ''; draw(); } };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('keydown', onKey);
  host.addEventListener('search', onSearch, true);
  draw();
  return { draw, destroy() { destroyBody(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('keydown', onKey); host.innerHTML = ''; } };
}

export function hexdump(bytes, max = 65536) {
  const out = [];
  const n = Math.min(bytes.length, max);
  for (let i = 0; i < n; i += 16) {
    const row = bytes.subarray(i, Math.min(n, i + 16));
    const hex = [...row].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = [...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    out.push(`${i.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${ascii}`);
  }
  if (bytes.length > max) out.push(`… ${bytes.length - max} more bytes`);
  return out.join('\n');
}
