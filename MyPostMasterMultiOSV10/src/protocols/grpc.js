// gRPC for the request editor: schemas from .proto text or server reflection, JSON ⇄ protobuf, calls of all four
// kinds over a GrpcTransport (transports.js), status names, and gRPC-Web (application/grpc-web+proto over fetch).
//
// JSON mapping used in the editor: field names as written in the .proto (lowerCamelCase input is accepted too),
// 64-bit integers as strings, enums as names, bytes as base64, google.protobuf.Timestamp as RFC 3339 text and
// google.protobuf.Duration as "1.5s" (both also accepted as { seconds, nanos }), defaults shown when decoding.
import protobuf from 'protobufjs';
import descriptorNs from 'protobufjs/ext/descriptor.js';
import { concat, fromBase64, fromUtf8, toBase64, toBytes, utf8 } from './bytes.js';

export const STATUS_NAMES = ['OK', 'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ALREADY_EXISTS',
  'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION', 'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL',
  'UNAVAILABLE', 'DATA_LOSS', 'UNAUTHENTICATED'];
/** @param {number} code @returns {string} e.g. 'NOT_FOUND' */
export const statusName = (code) => STATUS_NAMES[Number(code)] ?? `UNKNOWN_STATUS_${code}`;

const TS = '.google.protobuf.Timestamp';
const DUR = '.google.protobuf.Duration';
const KEEP_CASE = { keepCase: true, alternateCommentMode: true };

// ───────────────────────── schema loading

function addCommon(root, name, loaded) {
  if (loaded.has(name)) return true;
  if (name === 'google/protobuf/descriptor.proto') {
    loaded.add(name);
    if (!root.lookup('google.protobuf.FileDescriptorProto')) root.addJSON({ google: { nested: { protobuf: descriptorNs.toJSON() } } });
    return true;
  }
  const json = protobuf.common.get(name);
  if (!json) return false;
  loaded.add(name);
  addNestedSafe(root, json.nested);
  return true;
}
/** addJSON that skips names already present (several common files share the google.protobuf namespace). */
function addNestedSafe(ns, nested) {
  for (const [name, def] of Object.entries(nested ?? {})) {
    const existing = ns.get(name);
    if (existing && def.nested && !def.fields && !def.values && !def.methods) addNestedSafe(existing, def.nested);
    else if (!existing) ns.addJSON({ [name]: def });
  }
}

/**
 * Parse .proto sources (imports resolved between the given files and the well-known google/protobuf types).
 * @param {string | { name: string, text: string }[] | Record<string, string>} files
 * @returns {GrpcSchema}
 */
export function loadProtoFiles(files) {
  const list = typeof files === 'string' ? [{ name: 'main.proto', text: files }]
    : Array.isArray(files) ? files.map((f, i) => (typeof f === 'string' ? { name: `file${i}.proto`, text: f } : f))
      : Object.entries(files ?? {}).map(([name, text]) => ({ name, text }));
  const byName = new Map(list.map((f) => [f.name.replace(/\\/g, '/'), f]));
  const findImport = (imp) => {
    const n = imp.replace(/\\/g, '/');
    if (byName.has(n)) return byName.get(n);
    for (const [name, f] of byName) if (name.endsWith(`/${n}`) || n.endsWith(`/${name}`)) return f;
    const base = n.split('/').pop();
    for (const [name, f] of byName) if (name.split('/').pop() === base) return f;
    return null;
  };
  const root = new protobuf.Root();
  const loadedCommon = new Set();
  const parsed = new Set();
  const missing = [];
  const parseOne = (f) => {
    if (parsed.has(f)) return;
    parsed.add(f);
    let res;
    try { res = protobuf.parse(f.text, root, KEEP_CASE); } catch (err) { throw new Error(`${f.name}: ${err.message}`); }
    root.files.push(f.name);
    for (const imp of [...(res.imports ?? []), ...(res.weakImports ?? [])]) {
      const dep = findImport(imp);
      if (dep) parseOne(dep);
      else if (!addCommon(root, imp, loadedCommon)) missing.push(`${f.name}: import "${imp}" not found`);
    }
  };
  for (const f of list) parseOne(f);
  try { root.resolveAll(); } catch (err) { throw new Error(missing.length ? `${err.message} (${missing.join('; ')})` : err.message); }
  return new GrpcSchema(root, { source: 'file', files: list.map((f) => f.name), warnings: missing });
}

/**
 * @param {Uint8Array | object} set FileDescriptorSet bytes, or { file: FileDescriptorProto[] } (decoded objects)
 * @returns {GrpcSchema}
 */
export function loadDescriptorSet(set) {
  const files = set instanceof Uint8Array ? descriptorNs.FileDescriptorSet.decode(set).file : set.file;
  return schemaFromFileDescriptors(files, 'descriptor');
}

function schemaFromFileDescriptors(files, source) {
  const have = new Set(files.map((f) => f.name));
  const extra = [];
  for (const f of files) for (const dep of f.dependency ?? []) {
    if (have.has(dep)) continue;
    have.add(dep);
    if (dep.startsWith('google/protobuf/')) {
      const tmp = new protobuf.Root();
      if (addCommon(tmp, dep, new Set())) extra.push(...tmp.toDescriptor('proto3').file.map((d) => ({ ...d, name: dep })));
    }
  }
  const root = protobuf.Root.fromDescriptor({ file: [...extra, ...files] }, { keepCase: true });
  return new GrpcSchema(root, { source, files: files.map((f) => f.name) });
}

/**
 * Method kind from the stream flags.
 * @returns {'unary'|'client'|'server'|'bidi'}
 */
export const methodKind = (requestStream, responseStream) => (requestStream ? (responseStream ? 'bidi' : 'client') : (responseStream ? 'server' : 'unary'));

const strip = (name) => String(name ?? '').replace(/^\./, '');

export class GrpcSchema {
  /** @param {protobuf.Root} root */
  constructor(root, meta = {}) { this.root = root; this.meta = meta; }

  /**
   * @returns {{ name: string, methods: GrpcMethodInfo[] }[]}
   * @typedef {{ name: string, service: string, fullName: string, path: string, kind: 'unary'|'client'|'server'|'bidi',
   *   requestType: string, responseType: string, requestStream: boolean, responseStream: boolean, comment: string|null }} GrpcMethodInfo
   */
  services() {
    const out = [];
    const walk = (ns) => {
      for (const obj of ns.nestedArray ?? []) {
        if (obj instanceof protobuf.Service) {
          const svc = strip(obj.fullName);
          out.push({
            name: svc, comment: obj.comment ?? null,
            methods: obj.methodsArray.map((m) => {
              m.resolve();
              return { name: m.name, service: svc, fullName: `${svc}.${m.name}`, path: `/${svc}/${m.name}`, kind: methodKind(Boolean(m.requestStream), Boolean(m.responseStream)), requestType: strip(m.resolvedRequestType?.fullName ?? m.requestType), responseType: strip(m.resolvedResponseType?.fullName ?? m.responseType), requestStream: Boolean(m.requestStream), responseStream: Boolean(m.responseStream), comment: m.comment ?? null };
            }),
          });
        } else if (obj instanceof protobuf.Namespace) walk(obj);
      }
    };
    walk(this.root);
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every message type full name. */
  messageTypes() {
    const out = [];
    const walk = (ns) => { for (const obj of ns.nestedArray ?? []) { if (obj instanceof protobuf.Type) out.push(strip(obj.fullName)); if (obj instanceof protobuf.Namespace) walk(obj); } };
    walk(this.root);
    return out.sort();
  }

  /** @param {string} name 'pkg.Svc/Method', '/pkg.Svc/Method', 'pkg.Svc.Method' or 'Svc/Method' @returns {GrpcMethodInfo|null} */
  method(name) {
    const n = strip(String(name).replace(/^\//, ''));
    const all = this.services().flatMap((s) => s.methods);
    return all.find((m) => m.path === `/${n}` || m.fullName === n || m.fullName === n.replace('/', '.'))
      ?? all.find((m) => m.fullName.endsWith(`.${n.replace('/', '.')}`)) ?? null;
  }

  /** @param {string} typeName @returns {protobuf.Type} */
  type(typeName) {
    const t = this.root.lookupType(strip(typeName));
    return t;
  }

  /** JSON template with every field (first member of each oneof), see the header for the mapping. */
  exampleMessage(typeName) { return exampleOf(this.type(typeName), []); }

  /** @param {string} typeName @param {object|string} json @returns {Uint8Array} */
  encode(typeName, json) {
    const type = this.type(typeName);
    const obj = typeof json === 'string' ? (json.trim() ? JSON.parse(json) : {}) : (json ?? {});
    const prepared = fromJson(type, obj, '');
    const msg = type.fromObject(prepared);
    return type.encode(msg).finish();
  }

  /** @param {string} typeName @param {Uint8Array} bytes @param {{ defaults?: boolean }} [opts] */
  decode(typeName, bytes, { defaults = true } = {}) {
    const type = this.type(typeName);
    const msg = type.decode(toBytes(bytes));
    const obj = type.toObject(msg, { longs: String, enums: String, bytes: String, defaults, arrays: defaults, objects: defaults, oneofs: false });
    return toJson(type, obj);
  }
}

function lowerCamel(name) { return name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()); }

function fieldByJsonKey(type, key) {
  return type.fields[key] ?? type.fieldsArray.find((f) => lowerCamel(f.name) === key || f.options?.json_name === key) ?? null;
}

function timestampFromJson(v, path) {
  if (v && typeof v === 'object') return v;
  if (typeof v === 'number') return { seconds: Math.floor(v / 1000), nanos: (v % 1000) * 1e6 };
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/i.exec(String(v).trim());
  if (!m) throw new Error(`${path}: expected an RFC 3339 timestamp like 2024-01-02T03:04:05Z`);
  const ms = Date.parse(`${m[1]}${m[3]}`);
  return { seconds: String(Math.floor(ms / 1000)), nanos: m[2] ? Number(m[2].slice(1).padEnd(9, '0')) : 0 };
}
function durationFromJson(v, path) {
  if (v && typeof v === 'object') return v;
  const m = /^(-)?(\d+)(\.\d{1,9})?s$/.exec(String(v).trim());
  if (!m) throw new Error(`${path}: expected a duration like "1.5s"`);
  const sign = m[1] ? -1 : 1;
  return { seconds: String(sign * Number(m[2])), nanos: sign * (m[3] ? Number(m[3].slice(1).padEnd(9, '0')) : 0) };
}
function timestampToJson(v) {
  if (!v || typeof v !== 'object') return v;
  const secs = Number(v.seconds ?? 0), nanos = Number(v.nanos ?? 0);
  const iso = new Date(secs * 1000).toISOString().replace(/\.\d{3}Z$/, '');
  let frac = '';
  if (nanos) { frac = `.${String(nanos).padStart(9, '0')}`; frac = frac.replace(/(\d{3})(000)+$/, '$1').replace(/^(\.\d{3})000$/, '$1'); while (/^\.\d*000$/.test(frac) && frac.length > 4) frac = frac.slice(0, -3); }
  return `${iso}${frac}Z`;
}
function durationToJson(v) {
  if (!v || typeof v !== 'object') return v;
  const secs = Number(v.seconds ?? 0), nanos = Number(v.nanos ?? 0);
  const neg = secs < 0 || nanos < 0;
  let frac = nanos ? `.${String(Math.abs(nanos)).padStart(9, '0')}`.replace(/0+$/, '') : '';
  if (frac === '.') frac = '';
  return `${neg ? '-' : ''}${Math.abs(secs)}${frac}s`;
}

/** Editor JSON → protobufjs fromObject input (renames camelCase keys, converts WKT text, rejects unknown fields). */
function fromJson(type, obj, path) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(`${path || type.name}: expected an object for ${type.name}`);
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (type.fullName === '.google.protobuf.Any' && key === '@type') { out[key] = value; continue; }
    const f = fieldByJsonKey(type, key);
    if (!f) throw new Error(`${path ? path + '.' : ''}${key}: no such field in ${strip(type.fullName)}`);
    f.resolve();
    const p = path ? `${path}.${f.name}` : f.name;
    if (value === null) continue;
    const conv = (v, pp) => {
      const rt = f.resolvedType;
      if (rt instanceof protobuf.Type) {
        if (rt.fullName === TS) return timestampFromJson(v, pp);
        if (rt.fullName === DUR) return durationFromJson(v, pp);
        if (rt.fullName.startsWith('.google.protobuf.') && rt.fullName.endsWith('Value') && rt.fields.value && (v === null || typeof v !== 'object')) return { value: v };
        return fromJson(rt, v, pp);
      }
      return v;
    };
    if (f.map) out[f.name] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, conv(v, `${p}[${k}]`)]));
    else if (f.repeated) { if (!Array.isArray(value)) throw new Error(`${p}: expected an array`); out[f.name] = value.map((v, i) => conv(v, `${p}[${i}]`)); }
    else out[f.name] = conv(value, p);
  }
  return out;
}

/** protobufjs toObject output → editor JSON (Timestamp/Duration as text). */
function toJson(type, input) {
  if (!input || typeof input !== 'object') return input;
  const obj = {};
  for (const f of type.fieldsArray) if (f.name in input) obj[f.name] = input[f.name];
  for (const k of Object.keys(input)) if (!(k in obj)) obj[k] = input[k];
  for (const f of type.fieldsArray) {
    f.resolve();
    const rt = f.resolvedType;
    if (!(rt instanceof protobuf.Type) || obj[f.name] == null) continue;
    const conv = (v) => (v == null ? v : rt.fullName === TS ? timestampToJson(v) : rt.fullName === DUR ? durationToJson(v) : toJson(rt, v));
    if (f.map) obj[f.name] = Object.fromEntries(Object.entries(obj[f.name]).map(([k, v]) => [k, conv(v)]));
    else if (f.repeated) obj[f.name] = obj[f.name].map(conv);
    else obj[f.name] = conv(obj[f.name]);
  }
  return obj;
}

function scalarExample(f) {
  switch (f.type) {
    case 'string': return '';
    case 'bool': return false;
    case 'bytes': return '';
    case 'int64': case 'uint64': case 'sint64': case 'fixed64': case 'sfixed64': return '0';
    default: return 0;
  }
}
function exampleOf(type, stack) {
  if (type.fullName === TS) return '1970-01-01T00:00:00Z';
  if (type.fullName === DUR) return '0s';
  if (stack.includes(type.fullName) || stack.length > 6) return {};
  const next = [...stack, type.fullName];
  const out = {};
  const skip = new Set();
  for (const o of type.oneofsArray) { for (const name of o.oneof.slice(1)) skip.add(name); }
  for (const f of type.fieldsArray) {
    if (skip.has(f.name)) continue;
    f.resolve();
    const rt = f.resolvedType;
    const one = rt instanceof protobuf.Type ? exampleOf(rt, next) : rt instanceof protobuf.Enum ? (Object.keys(rt.values)[0] ?? 0) : scalarExample(f);
    if (f.map) out[f.name] = { [/int|fixed/.test(f.keyType) ? '0' : f.keyType === 'bool' ? 'true' : 'key']: one };
    else if (f.repeated) out[f.name] = [one];
    else out[f.name] = one;
  }
  return out;
}

// ───────────────────────── framing (length-prefixed messages, also gRPC-Web)

/** 5-byte gRPC frame header + message. flag 0x80 = gRPC-Web trailers frame. */
export function frameMessage(bytes, flag = 0) {
  const b = toBytes(bytes);
  const out = new Uint8Array(5 + b.length);
  out[0] = flag;
  new DataView(out.buffer).setUint32(1, b.length);
  out.set(b, 5);
  return out;
}

/** Streaming deframer: push(chunk) → [{ flag, data }] */
export class Deframer {
  constructor() { this.buf = new Uint8Array(0); }
  push(chunk) {
    this.buf = this.buf.length ? concat(this.buf, chunk) : toBytes(chunk).slice();
    const out = [];
    while (this.buf.length >= 5) {
      const n = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength).getUint32(1);
      if (this.buf.length < 5 + n) break;
      out.push({ flag: this.buf[0], data: this.buf.slice(5, 5 + n) });
      this.buf = this.buf.slice(5 + n);
    }
    return out;
  }
  get pending() { return this.buf.length; }
}

// ───────────────────────── calls

/** 'host:port', 'grpc://', 'grpcs://', 'http(s)://' → 'http(s)://host:port' */
export function normalizeGrpcUrl(url, tls = false) {
  let u = String(url ?? '').trim().replace(/\/+$/, '');
  if (/^grpcs:\/\//i.test(u)) return u.replace(/^grpcs/i, 'https');
  if (/^grpc:\/\//i.test(u)) return u.replace(/^grpc/i, tls ? 'https' : 'http');
  if (/^https?:\/\//i.test(u)) return u;
  return `${tls ? 'https' : 'http'}://${u}`;
}

/**
 * Open a call (any kind) for interactive streaming.
 * @param {import('./transports.js').GrpcTransport} transport
 * @param {{ url: string, tls?: boolean, method: string|object, schema?: GrpcSchema, metadata?: any, options?: object,
 *   onMessage?: (json: any, bytes: Uint8Array) => void, onHeaders?: (headers: [string,string][]) => void }} opts
 *   Without a schema, messages are Uint8Array both ways.
 * @returns {Promise<{ method, send(msg): Promise<void>, end(): Promise<void>, cancel(): Promise<void>, done: Promise<GrpcResult> }>}
 * @typedef {{ status: number, statusName: string, message: string, ok: boolean, headers: [string,string][], trailers: [string,string][],
 *   messages: any[], timeMs: number, details?: string }} GrpcResult
 */
export async function openCall(transport, { url, tls = false, method, schema, metadata, options, onMessage, onHeaders } = {}) {
  const info = typeof method === 'string' ? (schema?.method(method) ?? { path: method.startsWith('/') ? method : `/${method}`, kind: 'bidi' }) : method;
  if (!info?.path) throw new Error(`unknown method ${method}`);
  if (schema && typeof method === 'string' && !schema.method(method)) throw new Error(`method ${method} not found in the schema`);
  const started = Date.now();
  const c = await transport.open({ url: normalizeGrpcUrl(url, tls), path: info.path, metadata, options });
  const result = { status: -1, statusName: '', message: '', ok: false, headers: [], trailers: [], messages: [], timeMs: 0 };
  const done = new Promise((resolve) => {
    c.on('headers', (h) => { result.headers = h; onHeaders?.(h); });
    c.on('message', (bytes) => {
      let value = bytes;
      if (schema && info.responseType) { try { value = schema.decode(info.responseType, bytes); } catch (err) { value = { $decodeError: err.message, $base64: toBase64(bytes) }; } }
      result.messages.push(value);
      onMessage?.(value, bytes);
    });
    c.on('end', (e) => {
      Object.assign(result, { status: e.status, statusName: statusName(e.status), message: e.message ?? '', ok: e.status === 0, trailers: e.trailers ?? [], timeMs: Date.now() - started });
      const bin = (e.trailers ?? []).find(([k]) => k.toLowerCase() === 'grpc-status-details-bin');
      if (bin) result.details = bin[1];
      resolve(result);
    });
    c.on('error', (err) => { Object.assign(result, { status: 14, statusName: 'UNAVAILABLE', message: err.message, error: err, timeMs: Date.now() - started }); resolve(result); });
  });
  const encode = (msg) => (schema && info.requestType ? schema.encode(info.requestType, msg) : toBytes(msg));
  return { method: info, send: (msg) => c.send(encode(msg)), end: () => c.end(), cancel: () => c.cancel(), done };
}

/**
 * Make a whole call: send `messages` (unary / server streaming: the first one, `{}` when none), half-close, collect.
 * @param {import('./transports.js').GrpcTransport} transport
 * @param {object} opts  openCall options + messages: (object|string|Uint8Array)[] | object
 * @returns {Promise<GrpcResult>}
 */
export async function call(transport, opts = {}) {
  const call = await openCall(transport, opts);
  const kind = call.method.kind ?? 'unary';
  let messages = Array.isArray(opts.messages) ? opts.messages : opts.messages != null ? [opts.messages] : opts.message != null ? [opts.message] : [];
  if ((kind === 'unary' || kind === 'server')) messages = messages.length ? messages.slice(0, 1) : [{}];
  try {
    for (const m of messages) await call.send(m);
    await call.end();
  } catch (err) { await call.cancel().catch(() => {}); throw err; }
  return call.done;
}

// ───────────────────────── server reflection

const REFLECTION_PROTO = (pkg) => `syntax = "proto3";
package ${pkg};
service ServerReflection { rpc ServerReflectionInfo(stream ServerReflectionRequest) returns (stream ServerReflectionResponse); }
message ServerReflectionRequest { string host = 1; oneof message_request { string file_by_filename = 3; string file_containing_symbol = 4; ExtensionRequest file_containing_extension = 5; string all_extension_numbers_of_type = 6; string list_services = 7; } }
message ExtensionRequest { string containing_type = 1; int32 extension_number = 2; }
message ServerReflectionResponse { string valid_host = 1; ServerReflectionRequest original_request = 2; oneof message_response { FileDescriptorResponse file_descriptor_response = 4; ExtensionNumberResponse all_extension_numbers_response = 5; ListServiceResponse list_services_response = 6; ErrorResponse error_response = 7; } }
message FileDescriptorResponse { repeated bytes file_descriptor_proto = 1; }
message ExtensionNumberResponse { string base_type_name = 1; repeated int32 extension_number = 2; }
message ListServiceResponse { repeated ServiceResponse service = 1; }
message ServiceResponse { string name = 1; }
message ErrorResponse { int32 error_code = 1; string error_message = 2; }
`;

/**
 * Load the schema from gRPC server reflection (grpc.reflection.v1, falling back to v1alpha).
 * @param {import('./transports.js').GrpcTransport} transport
 * @param {{ url: string, tls?: boolean, metadata?: any, options?: object, timeoutMs?: number }} opts
 * @returns {Promise<GrpcSchema>} schema.meta.services = names the server listed, schema.meta.reflection = 'v1' | 'v1alpha'
 */
export async function loadFromReflection(transport, opts = {}) {
  let firstErr;
  for (const version of ['v1', 'v1alpha']) {
    try { return await reflect(transport, opts, version); } catch (err) {
      firstErr ??= err;
      if (err.grpcStatus !== 12) throw err; // only UNIMPLEMENTED falls back
    }
  }
  throw firstErr;
}

async function reflect(transport, { url, tls = false, metadata, options, timeoutMs = 15000 }, version) {
  const pkg = `grpc.reflection.${version}`;
  const schema = loadProtoFiles(REFLECTION_PROTO(pkg));
  const reqType = `${pkg}.ServerReflectionRequest`, resType = `${pkg}.ServerReflectionResponse`;
  const c = await transport.open({ url: normalizeGrpcUrl(url, tls), path: `/${pkg}.ServerReflection/ServerReflectionInfo`, metadata, options });
  const waiting = [];
  let ended = null;
  const fail = (err) => { ended = err; while (waiting.length) waiting.shift().reject(err); };
  c.on('message', (bytes) => { const w = waiting.shift(); if (w) w.resolve(schema.type(resType).toObject(schema.type(resType).decode(bytes), { bytes: Array, defaults: false, arrays: true })); });
  c.on('end', (e) => { const err = new Error(`reflection ${version}: ${statusName(e.status)} ${e.message ?? ''}`.trim()); err.grpcStatus = e.status; fail(err); });
  c.on('error', (err) => fail(err));
  const ask = (req) => new Promise((resolve, reject) => {
    if (ended) { reject(ended); return; }
    const timer = setTimeout(() => reject(new Error('ETIMEDOUT: reflection did not answer')), timeoutMs);
    waiting.push({ resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    c.send(schema.encode(reqType, { host: '', ...req })).catch(reject);
  });
  try {
    const list = await ask({ list_services: '*' });
    if (list.error_response) throw Object.assign(new Error(`reflection: ${list.error_response.error_message}`), { grpcStatus: list.error_response.error_code });
    const services = (list.list_services_response?.service ?? []).map((s) => s.name);
    const files = new Map();
    const take = (res) => {
      if (res.error_response) return false;
      for (const raw of res.file_descriptor_response?.file_descriptor_proto ?? []) {
        const fd = descriptorNs.FileDescriptorProto.decode(Uint8Array.from(raw));
        if (!files.has(fd.name)) files.set(fd.name, fd);
      }
      return true;
    };
    for (const name of services) {
      if (name.startsWith('grpc.reflection.')) continue;
      take(await ask({ file_containing_symbol: name }));
    }
    // dependencies the server did not send with the files
    for (let round = 0; round < 20; round++) {
      const missing = [...files.values()].flatMap((f) => f.dependency ?? []).filter((d) => !files.has(d));
      const want = [...new Set(missing)].filter((d) => !d.startsWith('google/protobuf/') || !protobuf.common.get(d));
      if (!want.length) break;
      let got = 0;
      for (const d of want) { if (take(await ask({ file_by_filename: d })) && files.has(d)) got++; }
      if (!got) break;
    }
    const out = schemaFromFileDescriptors([...files.values()], 'reflection');
    out.meta.services = services;
    out.meta.reflection = version;
    return out;
  } finally {
    c.end().catch(() => {});
  }
}

// ───────────────────────── gRPC-Web

/** Request body: framed messages. */
export const encodeGrpcWebRequest = (messages) => concat([].concat(messages).map((m) => frameMessage(m)));

function decodeBase64Chunks(text) {
  // grpc-web-text responses may be several base64 strings concatenated (each padded)
  const out = [];
  for (const part of String(text).replace(/\s/g, '').match(/[^=]+=*/g) ?? []) out.push(fromBase64(part));
  return concat(out);
}

/** "k: v\r\n" lines → [[k, v]] */
export function parseTrailerBlock(bytes) {
  return fromUtf8(bytes).split(/\r?\n/).filter(Boolean).map((line) => { const i = line.indexOf(':'); return [line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]; });
}

/**
 * Parse a gRPC-Web response body (binary or -text).
 * @param {Uint8Array} body
 * @param {{ contentType?: string, headers?: [string,string][] }} [opts] headers: for trailers-only responses
 * @returns {{ messages: Uint8Array[], trailers: [string,string][], status: number, message: string }}
 */
export function parseGrpcWebResponse(body, { contentType = '', headers = [] } = {}) {
  const bytes = /grpc-web-text/i.test(contentType) ? decodeBase64Chunks(fromUtf8(body)) : toBytes(body);
  const frames = new Deframer().push(bytes);
  const messages = [];
  let trailers = [];
  for (const f of frames) { if (f.flag & 0x80) trailers = trailers.concat(parseTrailerBlock(f.data)); else messages.push(f.data); }
  const get = (k) => trailers.find(([n]) => n === k)?.[1] ?? headers.find(([n]) => n.toLowerCase() === k)?.[1];
  const st = get('grpc-status');
  return { messages, trailers, status: st === undefined ? 2 : Number(st), message: decodeURIComponent(get('grpc-message') ?? (st === undefined ? 'no grpc-status in the response' : '')) };
}

/**
 * Unary or server-streaming call with gRPC-Web over an HttpTransport (fetch in the browser).
 * @param {import('./transports.js').HttpTransport} http
 * @param {{ url: string, method: string|object, schema?: GrpcSchema, metadata?: any, message?: any, text?: boolean, options?: object }} opts
 * @returns {Promise<GrpcResult>}
 */
export async function callWeb(http, { url, method, schema, metadata = [], message = {}, text = false, options } = {}) {
  const info = typeof method === 'string' ? (schema?.method(method) ?? { path: method.startsWith('/') ? method : `/${method}` }) : method;
  const started = Date.now();
  const bytes = schema && info.requestType ? schema.encode(info.requestType, message) : toBytes(message);
  const body = encodeGrpcWebRequest([bytes]);
  const ct = text ? 'application/grpc-web-text' : 'application/grpc-web+proto';
  const pairs = Array.isArray(metadata) ? metadata.map((h) => (Array.isArray(h) ? h : [h.key, h.value])) : Object.entries(metadata);
  const res = await http.request({
    method: 'POST', url: `${normalizeGrpcUrl(url).replace(/\/+$/, '')}${info.path}`, options,
    headers: [['Content-Type', ct], ['Accept', ct], ['X-Grpc-Web', '1'], ['X-User-Agent', 'grpc-web-javascript/0.1'], ...pairs],
    body: text ? utf8(toBase64(body)) : body,
  });
  const resCt = res.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  const parsed = res.status === 200 ? parseGrpcWebResponse(res.body, { contentType: resCt, headers: res.headers })
    : { messages: [], trailers: [], status: httpToGrpcStatus(res.status), message: `HTTP ${res.status} ${res.statusText ?? ''}`.trim() };
  const messages = parsed.messages.map((m) => (schema && info.responseType ? schema.decode(info.responseType, m) : m));
  return { status: parsed.status, statusName: statusName(parsed.status), message: parsed.message, ok: parsed.status === 0, headers: res.headers, trailers: parsed.trailers, messages, timeMs: Date.now() - started };
}

/** HTTP status → gRPC status (gRPC spec "HTTP to gRPC Status Code Mapping"). */
export function httpToGrpcStatus(http) {
  return { 400: 13, 401: 16, 403: 7, 404: 12, 429: 14, 502: 14, 503: 14, 504: 14 }[http] ?? 2;
}
