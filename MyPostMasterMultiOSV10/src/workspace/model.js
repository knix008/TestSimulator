// The collection tree (Postman Collection v2.1, dev/DATA-MODEL.md): constructors, lookups, edits. Pure functions on
// plain objects; the workspace (workspace.js) owns the objects and saves them.
import { uid } from '../domain/ids.js';

export const SCHEMA_V21 = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT', 'COPY', 'LINK', 'UNLINK', 'PURGE', 'LOCK', 'UNLOCK', 'PROPFIND', 'VIEW'];
export const PROTOCOLS = ['http', 'graphql', 'websocket', 'socketio', 'sse', 'mqtt', 'grpc'];

export const isFolder = (item) => Array.isArray(item?.item) && !item.request;
export const isRequest = (item) => Boolean(item?.request);
export const protocolOf = (item) => item?.mypm?.protocol ?? 'http';
export const scriptOf = (node, listen) => {
  const ev = (node?.event ?? []).find((e) => e.listen === listen && !e.disabled);
  const exec = ev?.script?.exec;
  return Array.isArray(exec) ? exec.join('\n') : String(exec ?? '');
};
export function setScript(node, listen, code) {
  const list = (node.event ??= []);
  const lines = String(code ?? '').split('\n');
  const existing = list.find((e) => e.listen === listen);
  if (!code?.trim()) { node.event = list.filter((e) => e.listen !== listen); return; }
  if (existing) existing.script = { ...(existing.script ?? {}), type: 'text/javascript', exec: lines };
  else list.push({ listen, script: { type: 'text/javascript', exec: lines } });
}

export function newCollection(name = 'New Collection') {
  return { info: { _postman_id: uid(), name, description: '', schema: SCHEMA_V21 }, item: [], auth: null, event: [], variable: [], mypm: { updatedAt: Date.now() } };
}

export function newFolder(name = 'New Folder') {
  return { id: uid(), name, description: '', item: [], event: [] };
}

export function newRequest({ name = 'New Request', method = 'GET', url = '', protocol = 'http' } = {}) {
  const item = { id: uid(), name, request: { method, url: { raw: url }, header: [], body: { mode: 'none' }, description: '' }, response: [], event: [] };
  if (protocol === 'graphql') {
    item.request.method = 'POST';
    item.request.body = { mode: 'graphql', graphql: { query: '', variables: '' } };
    item.mypm = { protocol: 'graphql' };
  } else if (protocol !== 'http') item.mypm = defaultProtocol(protocol, url);
  return item;
}

export function defaultProtocol(protocol, url = '') {
  switch (protocol) {
    case 'websocket': return { protocol, url: url || 'wss://', headers: [], protocols: '', messages: [], settings: { reconnect: 0, maxSize: 64 } };
    case 'socketio': return { protocol, url: url || 'http://localhost:3000', path: '/socket.io', version: 4, headers: [], auth: '', events: [{ name: 'message', listen: true }], messages: [] };
    case 'sse': return { protocol, url, headers: [] };
    case 'mqtt': return { protocol, url: url || 'mqtt://localhost:1883', version: 4, clientId: `mypm-${uid().slice(-6)}`, username: '', password: '', keepAlive: 60, clean: true, will: null, topics: [{ topic: '#', qos: 0, enabled: true }], messages: [{ topic: 'test', payload: 'hello', qos: 0, retain: false }] };
    case 'grpc': return { protocol, url: url || 'localhost:50051', tls: false, service: '', method: '', proto: { source: 'reflection', text: '', files: [] }, metadata: [], message: '{}', deadlineMs: 0 };
    default: return { protocol };
  }
}

/** Calls fn(item, parent, depth) for every item below `node` (collection or folder), depth-first. */
export function walk(node, fn, depth = 0) {
  for (const item of node?.item ?? []) {
    if (fn(item, node, depth) === false) return false;
    if (isFolder(item) && walk(item, fn, depth + 1) === false) return false;
  }
  return true;
}

export function allRequests(node) {
  const out = [];
  walk(node, (item) => { if (isRequest(item)) out.push(item); });
  return out;
}

export function findItem(collection, id) {
  let found = null;
  walk(collection, (item, parent) => { if (item.id === id) { found = { item, parent }; return false; } return true; });
  return found;
}

/** The chain collection → folders → item (outermost first). */
export function chainOf(collection, id) {
  const path = [];
  const visit = (node) => {
    for (const item of node.item ?? []) {
      path.push(item);
      if (item.id === id) return true;
      if (isFolder(item) && visit(item)) return true;
      path.pop();
    }
    return false;
  };
  return visit(collection) ? [collection, ...path] : null;
}

/** "Collection / Folder / Request". */
export function pathName(collection, id) {
  const chain = chainOf(collection, id);
  return chain ? chain.map((n) => n.info?.name ?? n.name).join(' / ') : '';
}

export function removeItem(collection, id) {
  const hit = findItem(collection, id);
  if (!hit) return null;
  hit.parent.item = hit.parent.item.filter((x) => x.id !== id);
  return hit.item;
}

/** Inserts `item` into `parent` (collection or folder) at `index` (end when null). */
export function insertItem(parent, item, index = null) {
  parent.item ??= [];
  if (index == null || index < 0 || index > parent.item.length) parent.item.push(item);
  else parent.item.splice(index, 0, item);
  return item;
}

/** Is `ancestorId` the item or one of its parents' ids? (a folder cannot move into itself) */
export function contains(node, id) {
  if (node.id === id) return true;
  let hit = false;
  walk(node, (item) => { if (item.id === id) { hit = true; return false; } return true; });
  return hit;
}

/** A deep copy with fresh ids (duplicate, paste, import). */
export function cloneFresh(item) {
  const copy = structuredClone(item);
  const renew = (node) => {
    if (node.id) node.id = uid();
    for (const r of node.response ?? []) r.id = uid();
    for (const ch of node.item ?? []) renew(ch);
  };
  if (copy.info) copy.info._postman_id = uid();
  renew(copy);
  return copy;
}

export function sortItems(node, by = 'name') {
  const key = by === 'method' ? (x) => `${isFolder(x) ? 0 : 1}${x.request?.method ?? ''}${x.name}` : (x) => `${isFolder(x) ? 0 : 1}${String(x.name).toLowerCase()}`;
  node.item?.sort((a, b) => key(a).localeCompare(key(b)));
  for (const ch of node.item ?? []) if (isFolder(ch)) sortItems(ch, by);
}

export function countItems(node) {
  let folders = 0;
  let requests = 0;
  let examples = 0;
  walk(node, (item) => { if (isFolder(item)) folders += 1; else { requests += 1; examples += item.response?.length ?? 0; } });
  return { folders, requests, examples };
}

export function newEnvironment(name = 'New Environment', values = []) {
  return { id: uid(), name, values: values.map((v) => ({ key: v.key, value: v.value ?? '', type: v.type ?? 'default', enabled: v.enabled !== false })), _postman_variable_scope: 'environment', color: null };
}

/** Saved response example from a response the app received. */
export function exampleFrom(name, request, response) {
  const ct = (response.headers ?? []).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  const lang = /json/i.test(ct) ? 'json' : /html/i.test(ct) ? 'html' : /xml/i.test(ct) ? 'xml' : 'text';
  return {
    id: uid(), name, originalRequest: structuredClone(request), status: response.statusText ?? '', code: response.status,
    _postman_previewlanguage: lang, header: (response.headers ?? []).map(([key, value]) => ({ key, value })), cookie: [], body: response.text ?? '', responseTime: response.time ?? null,
  };
}

/** Key-value rows: drops the empty row the tables keep at the end. */
export const cleanRows = (rows) => (rows ?? []).filter((r) => (r.key ?? '') !== '' || (r.value ?? '') !== '' || (r.description ?? '') !== '' || r.src);
