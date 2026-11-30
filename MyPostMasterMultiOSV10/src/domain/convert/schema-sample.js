// JSON Schema helpers: $ref resolution (circular safe), sample generation and schema inference from values.
import { isObj } from './util.js';

export function resolvePointer(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#')) return undefined;
  const parts = ref.slice(1).split('/').filter((p) => p !== '').map((p) => decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = root;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

/** Follows a chain of $ref's; returns the target object (or the input when not a ref / unresolvable → {}). */
export function deref(root, obj, seen = new Set()) {
  let cur = obj;
  while (isObj(cur) && typeof cur.$ref === 'string') {
    if (seen.has(cur.$ref)) return {};
    seen.add(cur.$ref);
    const t = resolvePointer(root, cur.$ref);
    if (t === undefined) return {};
    cur = t;
  }
  return cur;
}

export function refName(ref) {
  return typeof ref === 'string' ? ref.split('/').pop() : undefined;
}

const MAX_DEPTH = 12;

function stringSample(s) {
  switch (s.format) {
    case 'date-time': return '2024-01-01T00:00:00Z';
    case 'date': return '2024-01-01';
    case 'time': return '12:00:00';
    case 'email': return 'user@example.com';
    case 'uuid': return '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    case 'uri': case 'url': return 'https://example.com';
    case 'hostname': return 'example.com';
    case 'ipv4': return '192.168.0.1';
    case 'ipv6': return '::1';
    case 'byte': return 'U3dhZ2dlciByb2Nrcw==';
    case 'binary': return '';
    case 'password': return '********';
    default: return 'string';
  }
}

function firstType(t) {
  if (Array.isArray(t)) return t.find((x) => x !== 'null') ?? t[0];
  return t;
}

/** Sample value for a schema. `stack` holds the $ref chain being expanded (cycle guard). */
export function sampleFromSchema(schema, root = {}, stack = []) {
  if (!isObj(schema)) return null;
  if (stack.length > MAX_DEPTH) return null;
  if (typeof schema.$ref === 'string') {
    if (stack.includes(schema.$ref)) {
      const t = resolvePointer(root, schema.$ref);
      return firstType(t?.type) === 'array' ? [] : {};
    }
    const target = resolvePointer(root, schema.$ref);
    if (target === undefined) return {};
    return sampleFromSchema(target, root, [...stack, schema.$ref]);
  }
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (Array.isArray(schema.allOf) && schema.allOf.length) {
    let merged = {};
    let other;
    for (const s of schema.allOf) {
      const v = sampleFromSchema(s, root, stack);
      if (isObj(v)) merged = { ...merged, ...v }; else other = v;
    }
    if (schema.properties) { const own = sampleFromSchema({ ...schema, allOf: undefined }, root, stack); if (isObj(own)) merged = { ...merged, ...own }; }
    return Object.keys(merged).length || other === undefined ? merged : other;
  }
  for (const k of ['oneOf', 'anyOf']) if (Array.isArray(schema[k]) && schema[k].length) return sampleFromSchema(schema[k][0], root, stack);
  let type = firstType(schema.type);
  if (!type) type = schema.properties || schema.additionalProperties ? 'object' : schema.items ? 'array' : undefined;
  switch (type) {
    case 'object': {
      const o = {};
      for (const [k, v] of Object.entries(schema.properties || {})) {
        if (isObj(v) && v.readOnly && stack.includes('#write')) continue;
        o[k] = sampleFromSchema(v, root, stack);
      }
      if (isObj(schema.additionalProperties) && !Object.keys(o).length) o.additionalProp1 = sampleFromSchema(schema.additionalProperties, root, stack);
      return o;
    }
    case 'array': {
      const item = schema.items ? sampleFromSchema(Array.isArray(schema.items) ? schema.items[0] : schema.items, root, stack) : 'string';
      return [item];
    }
    case 'string': return stringSample(schema);
    case 'integer': return schema.minimum ?? 0;
    case 'number': return schema.minimum ?? 0;
    case 'boolean': return true;
    case 'null': return null;
    case 'file': return '';
    default: return isObj(schema.properties) ? {} : null;
  }
}

/** Schema inferred from a JSON value (used by the OpenAPI exporter). */
export function inferSchema(value) {
  if (value === null || value === undefined) return {};
  if (Array.isArray(value)) return { type: 'array', items: value.length ? inferSchema(value[0]) : {} };
  switch (typeof value) {
    case 'object': {
      const properties = {};
      for (const [k, v] of Object.entries(value)) properties[k] = inferSchema(v);
      return { type: 'object', properties };
    }
    case 'number': return { type: Number.isInteger(value) ? 'integer' : 'number', example: value };
    case 'boolean': return { type: 'boolean', example: value };
    default: return { type: 'string', example: value };
  }
}

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Very small JSON → XML serialiser for XML request/response samples. */
export function jsonToXml(name, value, indent = '') {
  if (Array.isArray(value)) return value.map((v) => jsonToXml(name, v, indent)).join('\n');
  if (isObj(value)) {
    const inner = Object.entries(value).map(([k, v]) => jsonToXml(k, v, `${indent}  `)).join('\n');
    return `${indent}<${name}>\n${inner}\n${indent}</${name}>`;
  }
  return `${indent}<${name}>${xmlEscape(value ?? '')}</${name}>`;
}
