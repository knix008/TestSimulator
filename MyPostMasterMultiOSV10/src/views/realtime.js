// The tab of a WebSocket, Socket.IO, Server-Sent Events, MQTT or gRPC request: the address and Connect / Invoke on
// top, the protocol's settings (message composer, saved messages, headers, events, topics, schema and methods, …) on
// the left, and the message log on the right (both directions, time, size, expand, filter, clear). Desktop uses the
// Rust engine (custom headers, TLS options, raw TCP for MQTT, HTTP/2 for gRPC); the browser uses WebSocket and fetch
// (gRPC-Web, MQTT over WebSocket).
import { icon } from '../icons.js';
import { t, formatBytes } from '../i18n.js';
import { createCode, prettyJson } from '../editor/code.js';
import { mountKv } from '../ui/kvtable.js';
import { uid } from '../domain/ids.js';
import { cleanRows } from '../workspace/model.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const hex = (bytes) => [...bytes].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const fromHex = (text) => Uint8Array.from(String(text).replace(/[^0-9a-f]/gi, '').match(/.{1,2}/g) ?? [], (x) => parseInt(x, 16));
const PARTS = {
  websocket: ['message', 'saved', 'headers', 'settings'],
  socketio: ['message', 'events', 'saved', 'headers', 'settings'],
  sse: ['headers', 'settings'],
  mqtt: ['publish', 'topics', 'connection', 'will'],
  grpc: ['message', 'schema', 'metadata', 'settings'],
};

let transportsPromise = null;
async function transports(desktop) {
  transportsPromise ??= import('../protocols/transports.js').then((m) => (desktop ? m.desktopTransports() : m.webTransports()));
  return transportsPromise;
}

export function mountRealtime(host, tab, app) {
  const item = tab.draft;
  const p = item.mypm;
  const proto = p.protocol;
  const h = app.h;
  tab.log ??= [];
  tab.part ??= PARTS[proto][0];
  const editors = {};
  let kv = null;
  let client = null;
  let grpcSchema = tab.grpcSchema ?? null;
  let streamCall = null;
  let filter = '';
  const dirty = () => app.markDirty(tab);
  const R = (text) => app.resolveText(tab, text);
  const net = () => app.services.networkOptions();

  function log(dir, kind, data, extra = {}) {
    const entry = { id: uid(), at: Date.now(), dir, kind, data, ...extra };
    tab.log.push(entry);
    if (tab.log.length > 5000) tab.log.splice(0, tab.log.length - 5000);
    drawLogSoon();
    return entry;
  }

  host.innerHTML = `<div class="rt rt-${proto}">
    <div class="rq-head"><span class="mbadge proto p-${proto}">${esc(t(`proto.${proto}`))}</span><input class="rq-name" data-rt-name value="${esc(item.name)}" spellcheck="false" aria-label="${esc(t('rq.name'))}" /><span class="grow"></span><span data-rt-state></span>
      <button class="button" data-rt-save>${icon('save')}<span>${esc(t('action.save'))}</span></button></div>
    <div class="rq-bar"><div class="rq-url" data-rt-url></div><span data-rt-connect></span></div>
    <div class="rt-split"><section class="rt-config"><div class="editor-tabs" data-rt-parts></div><div class="rt-part" data-rt-part></div></section>
      <div class="splitter"></div>
      <section class="rt-log"><div class="rt-log-head"><b>${icon('messages')}<span>${esc(t('rt.messages'))}</span></b><input type="search" data-rt-filter placeholder="${esc(t('rt.filter'))}" spellcheck="false" /><span class="grow"></span><span class="muted" data-rt-count></span><button class="small-button" data-rt-clear>${icon('clear')}<span>${esc(t('console.clear'))}</span></button></div><div class="rt-log-list" data-rt-log></div></section></div></div>`;
  const $ = (s) => host.querySelector(s);

  editors.url = createCode($('[data-rt-url]'), {
    value: p.url ?? '', oneLine: true, language: 'text', placeholder: t(`rt.urlPlaceholder.${proto}`), variables: () => app.variableLookup(tab), variableNames: () => app.variableNames(tab),
    onEnter: () => connect(), onChange: (text) => { p.url = text; dirty(); },
  });

  function connected() { return Boolean(tab.connected); }
  function drawState() {
    const state = tab.connecting ? 'connecting' : connected() ? 'connected' : 'idle';
    $('[data-rt-state]').innerHTML = `<span class="chip ${state === 'connected' ? 'ok' : state === 'connecting' ? 'warn' : ''}">${icon(state === 'connected' ? 'plug' : 'unplug')}${esc(t(`rt.state.${state}`))}</span>`;
    const label = proto === 'grpc' ? (streamCall ? t('rt.cancel') : t('rt.invoke')) : connected() || tab.connecting ? t('rt.disconnect') : t('rt.connect');
    $('[data-rt-connect]').innerHTML = `<button class="button ${connected() || tab.connecting || streamCall ? 'danger' : 'primary'}" data-rt-go>${icon(proto === 'grpc' ? (streamCall ? 'stop' : 'send') : connected() ? 'unplug' : 'plug')}<span>${esc(label)}</span></button>`;
    app.renderTabsBar();
  }

  function drawParts() {
    $('[data-rt-parts]').innerHTML = PARTS[proto].map((x) => `<button class="editor-tab ${tab.part === x ? 'active' : ''}" data-rt-tab="${x}">${icon(`rt-${x}`)}<span>${esc(t(`rt.part.${x}`))}</span></button>`).join('');
  }

  function destroyPart() { for (const k of ['msg', 'grpcProto', 'gmsg']) { editors[k]?.destroy(); delete editors[k]; } kv?.destroy(); kv = null; }

  function drawPart() {
    destroyPart();
    const box = $('[data-rt-part]');
    const part = tab.part;
    if (part === 'headers' || part === 'metadata') {
      const key = part === 'metadata' ? 'metadata' : 'headers';
      box.innerHTML = `<div data-rt-kv></div>${!app.desktop && part === 'headers' ? `<p class="muted small">${icon('info')}<span>${esc(t('rt.webHeaders'))}</span></p>` : ''}`;
      kv = mountKv(box.querySelector('[data-rt-kv]'), { rows: p[key] ?? [], lookup: app.variableLookup(tab), onChange: (rows) => { p[key] = rows; dirty(); } });
      return;
    }
    if (part === 'message') {
      if (proto === 'grpc') return drawGrpcMessage(box);
      tab.msgKind ??= 'text';
      box.innerHTML = `<div class="rt-compose">
        ${proto === 'socketio' ? `<div class="tw-line"><label class="row-label">${icon('event')}<span>${esc(t('rt.eventName'))}</span></label><input data-rt-event value="${esc(tab.eventName ?? 'message')}" spellcheck="false" /><label class="tw-check"><input type="checkbox" data-rt-ack ${tab.ack ? 'checked' : ''} /><span>${esc(t('rt.ack'))}</span></label></div>` : ''}
        <div class="tw-line"><span class="segmented">${['text', 'json', ...(proto === 'websocket' ? ['binary'] : [])].map((k) => `<button class="segment ${tab.msgKind === k ? 'active' : ''}" data-rt-kind="${k}">${esc(t(`rt.kind.${k}`))}</button>`).join('')}</span>
          ${tab.msgKind === 'binary' ? `<select data-rt-binfmt>${['base64', 'hex'].map((f) => `<option ${tab.binFmt === f ? 'selected' : ''}>${f}</option>`).join('')}</select>` : ''}
          ${tab.msgKind === 'json' ? `<button class="small-button" data-rt-beautify>${icon('beautify')}<span>${esc(t('body.beautify'))}</span></button>` : ''}
          <span class="grow"></span><button class="small-button" data-rt-save-msg>${icon('save')}<span>${esc(t('rt.saveMessage'))}</span></button>
          <button class="button primary" data-rt-send ${connected() ? '' : 'disabled'}>${icon('send')}<span>${esc(t('rt.send'))}</span></button></div>
        <div class="code-host rt-msg"></div>
        ${proto === 'socketio' ? `<p class="muted small">${esc(t('rt.socketArgsHint'))}</p>` : ''}</div>`;
      editors.msg = createCode(box.querySelector('.rt-msg'), { value: tab.message ?? '', language: tab.msgKind === 'json' ? 'json' : 'text', variables: () => app.variableLookup(tab), variableNames: () => app.variableNames(tab), onChange: (text) => { tab.message = text; }, onSubmit: () => sendMessage() });
      return;
    }
    if (part === 'saved') {
      const list = p.messages ?? [];
      box.innerHTML = list.length ? `<div class="saved-msgs">${list.map((m, i) => `<div class="list-row"><span class="mbadge">${esc(m.kind)}</span>${m.event ? `<b>${esc(m.event)}</b>` : ''}<span class="tree-name mono">${esc(m.name || String(m.data).slice(0, 80))}</span>
        <button class="icon-button" data-rt-load="${i}" title="${esc(t('rt.load'))}">${icon('edit')}</button><button class="icon-button" data-rt-send-saved="${i}" ${connected() ? '' : 'disabled'} title="${esc(t('rt.send'))}">${icon('send')}</button><button class="icon-button" data-rt-del-saved="${i}" title="${esc(t('common.delete'))}">${icon('trash')}</button></div>`).join('')}</div>` : `<div class="empty-hint">${icon('save')}<span>${esc(t('rt.noSaved'))}</span></div>`;
      return;
    }
    if (part === 'events') {
      p.events ??= [];
      box.innerHTML = `<p class="muted small">${esc(t('rt.eventsHint'))}</p><div class="rt-events">${p.events.map((e, i) => `<div class="list-row"><label class="tw-check"><input type="checkbox" data-rt-ev-on="${i}" ${e.listen !== false ? 'checked' : ''} /><span class="mono">${esc(e.name)}</span></label><span class="grow"></span><button class="icon-button" data-rt-ev-del="${i}">${icon('trash')}</button></div>`).join('')}
        <div class="tw-line"><input data-rt-ev-new placeholder="${esc(t('rt.eventName'))}" spellcheck="false" /><button class="small-button" data-rt-ev-add>${icon('plus')}<span>${esc(t('rt.listen'))}</span></button></div>
        <label class="tw-check"><input type="checkbox" data-rt-any ${p.listenAll !== false ? 'checked' : ''} /><span>${esc(t('rt.listenAll'))}</span></label></div>`;
      return;
    }
    if (part === 'settings') {
      const f = (key, label, type = 'text', value = p[key] ?? '') => `<div class="row"><span class="row-label">${icon(`set-${key}`)}<span>${esc(t(label))}</span></span><span class="row-control">${type === 'check' ? `<label class="switch"><input type="checkbox" data-rt-set="${key}" ${value ? 'checked' : ''} /><span></span></label>` : `<input type="${type}" data-rt-set="${key}" value="${esc(value)}" spellcheck="false" />`}</span></div>`;
      if (proto === 'websocket') box.innerHTML = `<div class="rq-settings">${f('protocols', 'rt.subprotocols')}${f('handshakeTimeout', 'rt.timeout', 'number', p.handshakeTimeout ?? 10000)}${f('reconnect', 'rt.reconnect', 'number', p.settings?.reconnect ?? 0)}${f('maxSize', 'rt.maxSize', 'number', p.settings?.maxSize ?? 64)}</div>`;
      else if (proto === 'socketio') box.innerHTML = `<div class="rq-settings"><div class="row"><span class="row-label">${icon('version')}<span>${esc(t('rt.clientVersion'))}</span></span><span class="row-control"><select data-rt-set="version">${[4, 3, 2].map((v) => `<option value="${v}" ${Number(p.version) === v ? 'selected' : ''}>v${v}</option>`).join('')}</select></span></div>${f('path', 'rt.path', 'text', p.path ?? '/socket.io')}<div class="row"><span class="row-label">${icon('auth')}<span>${esc(t('rt.auth'))}</span></span><span class="row-control"><textarea data-rt-set="auth" rows="3" spellcheck="false">${esc(p.auth ?? '')}</textarea></span></div>${f('timeoutMs', 'rt.timeout', 'number', p.timeoutMs ?? 10000)}</div>`;
      else if (proto === 'sse') box.innerHTML = `<div class="rq-settings">${f('withCredentials', 'rt.withCredentials', 'check')}${f('lastEventId', 'rt.lastEventId')}<p class="muted small">${esc(t('rt.sseHint'))}</p></div>`;
      else if (proto === 'grpc') box.innerHTML = `<div class="rq-settings">${f('tls', 'rt.tls', 'check')}${f('deadlineMs', 'rt.deadline', 'number', p.deadlineMs ?? 0)}${!app.desktop ? `<p class="muted small">${icon('info')}<span>${esc(t('rt.grpcWeb'))}</span></p>` : ''}</div>`;
      return;
    }
    if (proto === 'mqtt') return drawMqtt(box, part);
    if (part === 'schema') return drawGrpcSchema(box);
  }

  function drawMqtt(box, part) {
    const f = (key, label, type = 'text', value = p[key] ?? '', obj = p, attr = 'data-rt-set') => `<div class="row"><span class="row-label">${icon(`set-${key}`)}<span>${esc(t(label))}</span></span><span class="row-control">${type === 'check' ? `<label class="switch"><input type="checkbox" ${attr}="${key}" ${value ? 'checked' : ''} /><span></span></label>` : `<input type="${type}" ${attr}="${key}" value="${esc(value)}" spellcheck="false" />`}</span></div>`;
    if (part === 'connection') {
      box.innerHTML = `<div class="rq-settings"><div class="row"><span class="row-label">${icon('version')}<span>${esc(t('mqtt.version'))}</span></span><span class="row-control"><select data-rt-set="version">${[[3, '3.1'], [4, '3.1.1'], [5, '5.0']].map(([v, l]) => `<option value="${v}" ${Number(p.version) === v ? 'selected' : ''}>MQTT ${l}</option>`).join('')}</select></span></div>
        ${f('clientId', 'mqtt.clientId')}${f('username', 'mqtt.username')}${f('password', 'mqtt.password', 'password')}${f('keepAlive', 'mqtt.keepAlive', 'number', p.keepAlive ?? 60)}${f('clean', 'mqtt.clean', 'check', p.clean !== false)}${Number(p.version) === 5 ? f('sessionExpiry', 'mqtt.sessionExpiry', 'number', p.sessionExpiry ?? 0) : ''}</div>`;
    } else if (part === 'will') {
      const w = p.will ?? {};
      box.innerHTML = `<div class="rq-settings"><label class="tw-check"><input type="checkbox" data-rt-will-on ${p.will ? 'checked' : ''} /><span>${esc(t('mqtt.willOn'))}</span></label>
        ${p.will ? `${f('topic', 'mqtt.topic', 'text', w.topic ?? '', w, 'data-rt-will')}<div class="row"><span class="row-label">${esc(t('mqtt.payload'))}</span><span class="row-control"><textarea data-rt-will="payload" rows="3">${esc(w.payload ?? '')}</textarea></span></div>
        <div class="row"><span class="row-label">QoS</span><span class="row-control"><select data-rt-will="qos">${[0, 1, 2].map((q) => `<option ${Number(w.qos ?? 0) === q ? 'selected' : ''}>${q}</option>`).join('')}</select></span></div>${f('retain', 'mqtt.retain', 'check', w.retain, w, 'data-rt-will')}` : ''}</div>`;
    } else if (part === 'topics') {
      p.topics ??= [];
      box.innerHTML = `<div class="rt-topics">${p.topics.map((tp, i) => `<div class="list-row"><input class="mono" data-rt-topic="${i}" value="${esc(tp.topic)}" spellcheck="false" /><select data-rt-topic-qos="${i}">${[0, 1, 2].map((q) => `<option ${Number(tp.qos) === q ? 'selected' : ''}>${q}</option>`).join('')}</select>
          <button class="small-button" data-rt-sub="${i}" ${connected() ? '' : 'disabled'}>${icon(tp.subscribed ? 'unplug' : 'subscribe')}<span>${esc(t(tp.subscribed ? 'mqtt.unsubscribe' : 'mqtt.subscribe'))}</span></button><button class="icon-button" data-rt-topic-del="${i}">${icon('trash')}</button></div>`).join('')}
        <button class="small-button" data-rt-topic-add>${icon('plus')}<span>${esc(t('mqtt.addTopic'))}</span></button><p class="muted small">${esc(t('mqtt.topicsHint'))}</p></div>`;
    } else if (part === 'publish') {
      tab.pub ??= { topic: p.messages?.[0]?.topic ?? 'test', qos: 0, retain: false };
      box.innerHTML = `<div class="rt-compose"><div class="tw-line"><label class="row-label">${esc(t('mqtt.topic'))}</label><input class="mono" data-rt-pub="topic" value="${esc(tab.pub.topic)}" spellcheck="false" /><label>QoS</label><select data-rt-pub="qos">${[0, 1, 2].map((q) => `<option ${Number(tab.pub.qos) === q ? 'selected' : ''}>${q}</option>`).join('')}</select><label class="tw-check"><input type="checkbox" data-rt-pub="retain" ${tab.pub.retain ? 'checked' : ''} /><span>${esc(t('mqtt.retain'))}</span></label>
        <span class="grow"></span><button class="button primary" data-rt-send ${connected() ? '' : 'disabled'}>${icon('send')}<span>${esc(t('mqtt.publish'))}</span></button></div><div class="code-host rt-msg"></div></div>`;
      editors.msg = createCode(box.querySelector('.rt-msg'), { value: tab.message ?? p.messages?.[0]?.payload ?? '', language: 'json', variables: () => app.variableLookup(tab), variableNames: () => app.variableNames(tab), onChange: (text) => { tab.message = text; }, onSubmit: () => sendMessage() });
    }
  }

  function drawGrpcSchema(box) {
    p.proto ??= { source: 'reflection', text: '' };
    const services = grpcSchema?.services() ?? [];
    box.innerHTML = `<div class="grpc-schema"><div class="tw-line"><span class="segmented">${['reflection', 'file'].map((s) => `<button class="segment ${p.proto.source === s ? 'active' : ''}" data-rt-src="${s}">${esc(t(`grpc.src.${s}`))}</button>`).join('')}</span><span class="grow"></span>
        ${p.proto.source === 'file' ? `<button class="small-button" data-rt-proto-open>${icon('folderOpen')}<span>${esc(t('grpc.openProto'))}</span></button>` : ''}<button class="button" data-rt-load-schema>${icon('refresh')}<span>${esc(t('grpc.loadSchema'))}</span></button></div>
      ${p.proto.source === 'file' ? '<div class="code-host grpc-proto"></div>' : `<p class="muted small">${esc(t('grpc.reflectionHint'))}</p>`}
      <div class="grpc-services">${services.map((s) => `<details open><summary>${icon('grpc')}<b>${esc(s.name)}</b></summary>${s.methods.map((m) => `<button class="list-row ${p.service === s.name && p.method === m.name ? 'active' : ''}" data-rt-method="${esc(s.name)}|${esc(m.name)}"><span class="mbadge">${esc(m.kind)}</span><span class="tree-name">${esc(m.name)}</span><small class="muted">${esc(`${m.requestType} → ${m.responseType}`)}</small></button>`).join('')}</details>`).join('') || `<div class="empty-hint">${icon('grpc')}<span>${esc(t('grpc.noSchema'))}</span></div>`}</div></div>`;
    if (p.proto.source === 'file') editors.grpcProto = createCode(box.querySelector('.grpc-proto'), { value: p.proto.text ?? '', language: 'text', onChange: (text) => { p.proto.text = text; dirty(); } });
  }

  function drawGrpcMessage(box) {
    const m = grpcSchema?.method(`${p.service}/${p.method}`);
    box.innerHTML = `<div class="rt-compose"><div class="tw-line"><label class="row-label">${icon('grpc')}<span>${esc(t('grpc.method'))}</span></label>
      <select data-rt-grpc-method>${grpcSchema ? grpcSchema.services().flatMap((s) => s.methods.map((x) => `<option value="${esc(s.name)}|${esc(x.name)}" ${p.service === s.name && p.method === x.name ? 'selected' : ''}>${esc(`${s.name}/${x.name}`)} (${x.kind})</option>`)).join('') : `<option>${esc(p.service ? `${p.service}/${p.method}` : t('grpc.loadFirst'))}</option>`}</select>
      <button class="small-button" data-rt-example ${m ? '' : 'disabled'}>${icon('magic')}<span>${esc(t('grpc.example'))}</span></button>
      ${streamCall && ['client', 'bidi'].includes(streamCall.method.kind) ? `<button class="button primary" data-rt-stream-send>${icon('send')}<span>${esc(t('rt.send'))}</span></button><button class="button" data-rt-stream-end>${icon('stop')}<span>${esc(t('grpc.endStream'))}</span></button>` : ''}</div>
      <div class="code-host rt-msg"></div><p class="muted small">${esc(m ? `${m.requestType} → ${m.responseType} · ${t(`grpc.kind.${m.kind}`)}` : t('grpc.loadFirst'))}</p></div>`;
    editors.gmsg = createCode(box.querySelector('.rt-msg'), { value: p.message ?? '{}', language: 'json', variables: () => app.variableLookup(tab), variableNames: () => app.variableNames(tab), onChange: (text) => { p.message = text; dirty(); }, onSubmit: () => connect() });
  }

  // ── the log
  let logTimer = 0;
  function drawLogSoon() { clearTimeout(logTimer); logTimer = setTimeout(drawLog, 60); }
  function drawLog() {
    const list = $('[data-rt-log]');
    if (!list) return;
    const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 10;
    const rows = tab.log.filter((e) => !filter || JSON.stringify([e.data, e.event, e.topic]).toLowerCase().includes(filter.toLowerCase())).slice(-800);
    tab.openLog ??= new Set();
    list.innerHTML = rows.map((e) => {
      const text = typeof e.data === 'string' ? e.data : e.data == null ? '' : JSON.stringify(e.data);
      const open = tab.openLog.has(e.id);
      const label = e.event ? `<b class="mono">${esc(e.event)}</b> ` : e.topic ? `<b class="mono">${esc(e.topic)}</b> ` : '';
      return `<div class="rt-row dir-${e.dir} kind-${e.kind}" data-rt-row="${e.id}"><span class="rt-arrow">${icon(e.dir === 'out' ? 'arrowUp' : e.dir === 'in' ? 'arrowDown' : 'info')}</span><span class="con-time">${esc(new Date(e.at).toLocaleTimeString())}</span>
        <span class="rt-text ${open ? 'open' : ''}">${label}${open ? `<pre class="raw">${esc(tryPretty(text))}</pre>` : `<span class="mono">${esc(text.slice(0, 300))}</span>`}</span><span class="grow"></span>${e.size != null ? `<small class="muted">${esc(formatBytes(e.size))}</small>` : ''}
        <button class="icon-button" data-rt-copy="${e.id}" title="${esc(t('action.copy'))}">${icon('copy')}</button></div>`;
    }).join('') || `<div class="empty-hint">${icon('messages')}<span>${esc(t('rt.noMessages'))}</span></div>`;
    $('[data-rt-count]').textContent = t('rt.count', { n: tab.log.length });
    if (atEnd) list.scrollTop = list.scrollHeight;
  }
  const tryPretty = (text) => (/^\s*[[{]/.test(text) ? prettyJson(text, 2) : text);

  // ── connecting
  const headerPairs = (rows) => cleanRows(rows ?? []).filter((x) => !x.disabled).map((x) => [R(x.key), R(x.value)]);

  async function connect() {
    if (proto === 'grpc') return grpcInvoke();
    if (connected() || tab.connecting) return disconnect();
    const url = R(p.url ?? '').trim();
    if (!url) { app.notify('warning', t('rq.noUrl')); return undefined; }
    tab.connecting = true;
    drawState();
    log('sys', 'info', t('rt.connecting', { url }));
    try {
      const tr = await transports(app.desktop);
      const options = { ...net().tls, proxy: net().proxy, useSystemProxy: net().useSystemProxy, verifyTls: app.settings().sslVerification !== false, timeoutMs: Number(p.handshakeTimeout) || 10000, clientCert: net().pickClientCert?.(url.replace(/^ws/, 'http').replace(/^mqtt/, 'http')) };
      if (proto === 'websocket') {
        const conn = await tr.ws.connect(url, { headers: headerPairs(p.headers), protocols: String(p.protocols ?? '').split(',').map((x) => x.trim()).filter(Boolean), options });
        client = { kind: 'ws', conn };
        conn.on('text', (text) => log('in', 'text', text, { size: enc.encode(text).length }));
        conn.on('binary', (bytes) => log('in', 'binary', `[${bytes.length} B] ${hex(bytes.subarray(0, 64))}${bytes.length > 64 ? ' …' : ''}`, { size: bytes.length, b64: b64(bytes) }));
        conn.on('ping', () => log('in', 'ping', 'ping'));
        conn.on('pong', () => log('in', 'pong', 'pong'));
        conn.on('close', (e) => closed(`${t('rt.closed')} ${e?.code ?? ''} ${e?.reason ?? ''}`));
        conn.on('error', (err) => log('sys', 'error', err.message));
        const hs = conn.handshake;
        log('sys', 'info', `${t('rt.connected')}${hs?.status ? ` · ${hs.status}` : ''}${conn.protocol ? ` · ${conn.protocol}` : ''}`, { data: hs?.headers ? hs.headers.map(([k, v]) => `${k}: ${v}`).join('\n') : undefined });
      } else if (proto === 'socketio') {
        const { SocketIOClient } = await import('../protocols/socketio.js');
        const sio = new SocketIOClient({ url, path: p.path || '/socket.io', version: Number(p.version) || 4, headers: headerPairs(p.headers), auth: p.auth ? R(p.auth) : undefined, timeoutMs: Number(p.timeoutMs) || 10000, options });
        client = { kind: 'sio', sio };
        sio.onAny?.((event, args, meta) => { const listened = (p.events ?? []).some((e) => e.name === event && e.listen !== false); if (p.listenAll !== false || listened) log('in', 'event', JSON.stringify(args.length === 1 ? args[0] : args), { event, nsp: meta?.nsp }); });
        sio.on('disconnect', (reason) => log('sys', 'info', `${t('rt.closed')} ${reason ?? ''}`));
        sio.on('close', () => closed(t('rt.closed')));
        sio.on('error', (err) => log('sys', 'error', err?.message ?? String(err)));
        const r = await sio.connect(tr);
        log('sys', 'info', `${t('rt.connected')} · ${r.nsp}${r.sid ? ` · sid ${r.sid}` : ''}`);
      } else if (proto === 'sse') {
        const { SseParser } = await import('../protocols/sse.js');
        const parser = new SseParser({ onEvent: (e) => log('in', 'event', e.data, { event: e.type || 'message', size: e.data?.length }), onComment: (c) => log('in', 'comment', `: ${c}`), onRetry: (ms) => log('sys', 'info', `retry ${ms} ms`) });
        const id = `sse-${uid()}`;
        const headers = [...headerPairs(p.headers).map(([key, value]) => ({ key, value })), { key: 'Accept', value: 'text/event-stream' }, { key: 'Cache-Control', value: 'no-cache' }, ...(p.lastEventId ? [{ key: 'Last-Event-ID', value: R(p.lastEventId) }] : [])];
        client = { kind: 'sse', id };
        tab.connected = true;
        tab.connecting = false;
        drawState();
        const { send, cancel } = await import('../net/http.js');
        client.cancel = () => cancel(id);
        send({ method: 'GET', url, headers, body: null, options: { timeoutMs: 0 } }, { id, settings: { ...app.settings(), requestTimeout: 0 }, stream: true, onChunk: (bytes) => parser.push(bytes), ...net() })
          .then((r) => { parser.end(); log('sys', 'info', `${t('rt.closed')} · HTTP ${r.status}`); closed(); })
          .catch((err) => { if (err.code !== 'ECANCELLED') log('sys', 'error', `${err.code}: ${err.message}`); closed(); });
        log('sys', 'info', t('rt.connected'));
        return undefined;
      } else if (proto === 'mqtt') {
        const { MqttClient, describePacket } = await import('../protocols/mqtt.js');
        const mq = new MqttClient({
          url, version: Number(p.version) || 4, clientId: R(p.clientId || ''), clean: p.clean !== false, keepalive: Number(p.keepAlive ?? 60), username: p.username ? R(p.username) : undefined, password: p.password ? R(p.password) : undefined,
          will: p.will?.topic ? { topic: R(p.will.topic), payload: R(p.will.payload ?? ''), qos: Number(p.will.qos) || 0, retain: Boolean(p.will.retain) } : undefined,
          properties: Number(p.version) === 5 && Number(p.sessionExpiry) ? { sessionExpiryInterval: Number(p.sessionExpiry) } : undefined, headers: headerPairs(p.headers), options,
        });
        client = { kind: 'mqtt', mq };
        mq.on('message', (m) => { const text = typeof m.payload === 'string' ? m.payload : dec.decode(m.payload ?? new Uint8Array()); log('in', 'publish', text, { topic: m.topic, size: m.payload?.length, qos: m.qos }); });
        mq.on('packet', (pk) => { if (app.settings().mqttPacketLog) log(pk.dir === 'out' ? 'out' : 'in', 'packet', describePacket(pk.packet ?? pk)); });
        mq.on('close', () => closed(t('rt.closed')));
        mq.on('error', (err) => log('sys', 'error', err?.message ?? String(err)));
        const ack = await mq.connect(tr);
        log('sys', 'info', `${t('rt.connected')} · CONNACK ${ack?.reasonCode ?? ack?.returnCode ?? 0}${ack?.sessionPresent ? ' · session present' : ''}`);
        for (const tp of (p.topics ?? []).filter((x) => x.enabled !== false && x.topic)) await subscribe(tp);
      }
      tab.connected = true;
    } catch (error) {
      log('sys', 'error', `${error.code ?? ''} ${error.message}`.trim());
      client = null;
      tab.connected = false;
    } finally { tab.connecting = false; drawState(); drawPart(); }
    return undefined;
  }

  async function subscribe(tp) {
    if (!client?.mq) return;
    try {
      await client.mq.subscribe([{ topic: R(tp.topic), qos: Number(tp.qos) || 0 }]);
      tp.subscribed = true;
      log('out', 'subscribe', `SUBSCRIBE ${tp.topic} (QoS ${tp.qos ?? 0})`);
    } catch (error) { log('sys', 'error', error.message); }
  }

  function closed(text) {
    if (text) log('sys', 'info', text);
    tab.connected = false;
    client = null;
    for (const tp of p.topics ?? []) tp.subscribed = false;
    drawState();
    drawPart();
  }

  async function disconnect() {
    const c = client;
    try {
      if (c?.kind === 'ws') await c.conn.close(1000, 'bye');
      else if (c?.kind === 'sio') await c.sio.close();
      else if (c?.kind === 'sse') c.cancel?.();
      else if (c?.kind === 'mqtt') { await c.mq.disconnect().catch(() => {}); await c.mq.end(true).catch(() => {}); }
    } catch (error) { log('sys', 'error', error.message); }
    closed(t('rt.disconnected'));
  }

  async function sendMessage(saved = null) {
    if (!client) return;
    const text = R(saved ? saved.data : editors.msg?.text ?? tab.message ?? '');
    const kind = saved?.kind ?? tab.msgKind ?? 'text';
    try {
      if (client.kind === 'ws') {
        if (kind === 'binary') { const fmt = tab.binFmt ?? 'base64'; const bytes = fmt === 'hex' ? fromHex(text) : Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0)); await client.conn.send('binary', bytes); log('out', 'binary', `[${bytes.length} B] ${hex(bytes.subarray(0, 64))}`, { size: bytes.length }); }
        else { await client.conn.send('text', text); log('out', 'text', text, { size: enc.encode(text).length }); }
      } else if (client.kind === 'sio') {
        const event = R(saved?.event ?? tab.eventName ?? 'message');
        let args;
        if (kind === 'json') { const v = JSON.parse(text || 'null'); args = Array.isArray(v) && !saved ? v : [v]; } else args = [text];
        const ack = saved?.ack ?? tab.ack;
        log('out', 'event', JSON.stringify(args.length === 1 ? args[0] : args), { event });
        const r = client.sio.emitEvent(event, args, { ack });
        if (ack) Promise.resolve(r).then((res) => log('in', 'ack', JSON.stringify(res), { event: `ack:${event}` })).catch((e) => log('sys', 'error', `ack: ${e.message}`));
      } else if (client.kind === 'mqtt') {
        const pub = saved ?? tab.pub;
        await client.mq.publish(R(pub.topic), text, { qos: Number(pub.qos) || 0, retain: Boolean(pub.retain) });
        log('out', 'publish', text, { topic: pub.topic, size: enc.encode(text).length });
      }
    } catch (error) { log('sys', 'error', error.message); }
  }

  async function loadSchema() {
    const g = await import('../protocols/grpc.js');
    try {
      if (p.proto?.source === 'file') grpcSchema = g.loadProtoFiles([{ name: 'main.proto', text: p.proto.text ?? '' }, ...(p.proto.files ?? [])]);
      else {
        if (!app.desktop) throw new Error(t('grpc.reflectionDesktop'));
        const tr = await transports(true);
        grpcSchema = await g.loadFromReflection(tr.grpc, { url: R(p.url), tls: Boolean(p.tls), metadata: headerPairs(p.metadata), options: { ...net().tls, verifyTls: app.settings().sslVerification !== false } });
      }
      tab.grpcSchema = grpcSchema;
      const services = grpcSchema.services();
      if (!p.service && services[0]?.methods[0]) { p.service = services[0].name; p.method = services[0].methods[0].name; dirty(); }
      log('sys', 'info', t('grpc.loaded', { n: services.reduce((n, s) => n + s.methods.length, 0) }));
    } catch (error) { log('sys', 'error', `${t('grpc.loadFailed')}: ${error.message}`); }
    drawPart();
  }

  async function grpcInvoke() {
    if (streamCall) { await streamCall.cancel().catch(() => {}); streamCall = null; drawState(); drawPart(); return; }
    const g = await import('../protocols/grpc.js');
    if (!grpcSchema) await loadSchema();
    if (!grpcSchema) return;
    const methodName = `${p.service}/${p.method}`;
    const info = grpcSchema.method(methodName);
    if (!info) { app.notify('warning', t('grpc.chooseMethod')); return; }
    let message;
    try { message = JSON.parse(R(p.message || '{}')); } catch (error) { app.notify('error', `JSON: ${error.message}`); return; }
    const metadata = headerPairs(p.metadata);
    if (Number(p.deadlineMs)) metadata.push(['grpc-timeout', `${Number(p.deadlineMs)}m`]);
    const url = R(p.url);
    log('out', 'request', JSON.stringify(message), { event: info.path });
    tab.connecting = true;
    drawState();
    try {
      if (!app.desktop) {
        const tr = await transports(false);
        const r = await g.callWeb(tr.http, { url: /^https?:/.test(url) ? url : `${p.tls ? 'https' : 'http'}://${url}`, method: methodName, schema: grpcSchema, metadata, message });
        for (const m of r.messages) log('in', 'message', JSON.stringify(m));
        log('sys', r.ok ? 'info' : 'error', `${r.status} ${r.statusName}${r.message ? `: ${r.message}` : ''} · ${r.timeMs} ms`);
        return;
      }
      const tr = await transports(true);
      const c = await g.openCall(tr.grpc, { url, tls: Boolean(p.tls), method: methodName, schema: grpcSchema, metadata, options: { ...net().tls, verifyTls: app.settings().sslVerification !== false, timeoutMs: Number(p.deadlineMs) || 0 }, onMessage: (m) => log('in', 'message', JSON.stringify(m)), onHeaders: (hh) => log('sys', 'info', `${t('grpc.headers')}: ${hh.map(([k, v]) => `${k}: ${v}`).join(', ')}`) });
      if (['client', 'bidi'].includes(info.kind)) {
        streamCall = c;
        await c.send(message);
        tab.connected = true;
        c.done.then((r) => { finishGrpc(r); });
      } else { await c.send(message); await c.end(); finishGrpc(await c.done); }
    } catch (error) { log('sys', 'error', error.message); } finally { tab.connecting = false; drawState(); drawPart(); }
  }
  function finishGrpc(r) {
    log('sys', r.ok ? 'info' : 'error', `${r.status} ${r.statusName}${r.message ? `: ${r.message}` : ''} · ${r.timeMs} ms${r.trailers?.length ? `\n${r.trailers.map(([k, v]) => `${k}: ${v}`).join('\n')}` : ''}`);
    streamCall = null;
    tab.connected = false;
    drawState();
    drawPart();
  }

  // ── events
  const onClick = async (e) => {
    const el = e.target;
    const tb = el.closest('[data-rt-tab]');
    if (tb) { tab.part = tb.dataset.rtTab; drawParts(); drawPart(); return; }
    if (el.closest('[data-rt-go]')) return connect();
    if (el.closest('[data-rt-save]')) return app.saveTab(tab);
    if (el.closest('[data-rt-send]')) return sendMessage();
    if (el.closest('[data-rt-clear]')) { tab.log = []; drawLog(); return; }
    const kindBtn = el.closest('[data-rt-kind]');
    if (kindBtn) { tab.msgKind = kindBtn.dataset.rtKind; drawPart(); return; }
    if (el.closest('[data-rt-beautify]')) { editors.msg.setText(prettyJson(editors.msg.text)); return; }
    if (el.closest('[data-rt-save-msg]')) {
      const name = await app.promptText({ title: t('rt.saveMessage'), value: '', placeholder: t('rt.messageName'), glyph: 'save' });
      if (name == null) return;
      (p.messages ??= []).push({ id: uid(), name, kind: tab.msgKind ?? 'text', data: editors.msg?.text ?? '', event: proto === 'socketio' ? tab.eventName ?? 'message' : undefined, ack: tab.ack });
      dirty(); app.notify('success', t('rt.messageSaved')); return;
    }
    const load = el.closest('[data-rt-load]');
    if (load) { const m = p.messages[Number(load.dataset.rtLoad)]; tab.message = m.data; tab.msgKind = m.kind; if (m.event) tab.eventName = m.event; tab.part = 'message'; drawParts(); drawPart(); return; }
    const sendSaved = el.closest('[data-rt-send-saved]');
    if (sendSaved) return sendMessage(p.messages[Number(sendSaved.dataset.rtSendSaved)]);
    const delSaved = el.closest('[data-rt-del-saved]');
    if (delSaved) { p.messages.splice(Number(delSaved.dataset.rtDelSaved), 1); dirty(); drawPart(); return; }
    if (el.closest('[data-rt-ev-add]')) { const name = host.querySelector('[data-rt-ev-new]').value.trim(); if (name) { p.events.push({ name, listen: true }); dirty(); drawPart(); } return; }
    const evDel = el.closest('[data-rt-ev-del]');
    if (evDel) { p.events.splice(Number(evDel.dataset.rtEvDel), 1); dirty(); drawPart(); return; }
    if (el.closest('[data-rt-topic-add]')) { (p.topics ??= []).push({ topic: '', qos: 0, enabled: true }); dirty(); drawPart(); return; }
    const tdel = el.closest('[data-rt-topic-del]');
    if (tdel) { p.topics.splice(Number(tdel.dataset.rtTopicDel), 1); dirty(); drawPart(); return; }
    const sub = el.closest('[data-rt-sub]');
    if (sub) {
      const tp = p.topics[Number(sub.dataset.rtSub)];
      if (tp.subscribed) { await client?.mq?.unsubscribe([R(tp.topic)]).catch((err) => log('sys', 'error', err.message)); tp.subscribed = false; log('out', 'unsubscribe', `UNSUBSCRIBE ${tp.topic}`); } else await subscribe(tp);
      drawPart(); return;
    }
    const src = el.closest('[data-rt-src]');
    if (src) { p.proto.source = src.dataset.rtSrc; dirty(); drawPart(); return; }
    if (el.closest('[data-rt-load-schema]')) return loadSchema();
    if (el.closest('[data-rt-proto-open]')) {
      const f = await app.native.pickWithInput?.('.proto', true).catch(() => null);
      if (f?.length) { p.proto.text = await f[0].text(); p.proto.files = await Promise.all(f.slice(1).map(async (x) => ({ name: x.name, text: await x.text() }))); dirty(); drawPart(); }
      return;
    }
    const meth = el.closest('[data-rt-method]');
    if (meth) { [p.service, p.method] = meth.dataset.rtMethod.split('|'); dirty(); tab.part = 'message'; drawParts(); drawPart(); return; }
    if (el.closest('[data-rt-example]')) { const m = grpcSchema?.method(`${p.service}/${p.method}`); if (m) { editors.gmsg.setText(JSON.stringify(grpcSchema.exampleMessage(m.requestType), null, 2)); } return; }
    if (el.closest('[data-rt-stream-send]')) { try { const msg = JSON.parse(R(editors.gmsg.text)); await streamCall.send(msg); log('out', 'message', JSON.stringify(msg)); } catch (err) { log('sys', 'error', err.message); } return; }
    if (el.closest('[data-rt-stream-end]')) { await streamCall?.end(); log('out', 'info', t('grpc.endStream')); return; }
    const copy = el.closest('[data-rt-copy]');
    if (copy) { const entry = tab.log.find((x) => x.id === copy.dataset.rtCopy); app.copyText(typeof entry?.data === 'string' ? entry.data : JSON.stringify(entry?.data)); return; }
    const row = el.closest('[data-rt-row]');
    if (row) { const id = row.dataset.rtRow; tab.openLog ??= new Set(); if (tab.openLog.has(id)) tab.openLog.delete(id); else tab.openLog.add(id); drawLog(); }
  };
  const onChange = (e) => {
    const el = e.target;
    if (el.matches('[data-rt-set]')) {
      const k = el.dataset.rtSet;
      const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 0 : el.value;
      if (k === 'reconnect' || k === 'maxSize') p.settings = { ...(p.settings ?? {}), [k]: v }; else p[k] = k === 'version' ? Number(v) : v;
      dirty();
      if (k === 'version') drawPart();
      return;
    }
    if (el.matches('[data-rt-ack]')) { tab.ack = el.checked; return; }
    if (el.matches('[data-rt-binfmt]')) { tab.binFmt = el.value; return; }
    if (el.matches('[data-rt-ev-on]')) { p.events[Number(el.dataset.rtEvOn)].listen = el.checked; dirty(); return; }
    if (el.matches('[data-rt-any]')) { p.listenAll = el.checked; dirty(); return; }
    if (el.matches('[data-rt-topic-qos]')) { p.topics[Number(el.dataset.rtTopicQos)].qos = Number(el.value); dirty(); return; }
    if (el.matches('[data-rt-will-on]')) { p.will = el.checked ? { topic: '', payload: '', qos: 0, retain: false } : null; dirty(); drawPart(); return; }
    if (el.matches('[data-rt-will]')) { p.will[el.dataset.rtWill] = el.type === 'checkbox' ? el.checked : el.dataset.rtWill === 'qos' ? Number(el.value) : el.value; dirty(); return; }
    if (el.matches('[data-rt-pub]')) { tab.pub[el.dataset.rtPub] = el.type === 'checkbox' ? el.checked : el.value; return; }
    if (el.matches('[data-rt-grpc-method]')) { [p.service, p.method] = el.value.split('|'); dirty(); drawPart(); }
  };
  const onInput = (e) => {
    const el = e.target;
    if (el.matches('[data-rt-name]')) { item.name = el.value; dirty(); app.renameTab(tab); }
    if (el.matches('[data-rt-event]')) tab.eventName = el.value;
    if (el.matches('[data-rt-topic]')) { p.topics[Number(el.dataset.rtTopic)].topic = el.value; dirty(); }
    if (el.matches('[data-rt-pub="topic"]')) tab.pub.topic = el.value;
    if (el.matches('[data-rt-set]') && el.type !== 'checkbox') onChange(e);
    if (el.matches('[data-rt-will]')) onChange(e);
    if (el.matches('[data-rt-filter]')) { filter = el.value; drawLogSoon(); }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('input', onInput);
  drawState(); drawParts(); drawPart(); drawLog();

  return {
    connect,
    drawHead: () => drawState(),
    focusUrl: () => editors.url.focus(),
    refreshVariables() { for (const ed of Object.values(editors)) ed?.refreshVariables?.(); },
    closing() { if (client || streamCall) disconnect(); },
    destroy() { destroyPart(); editors.url.destroy(); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); },
  };
}
