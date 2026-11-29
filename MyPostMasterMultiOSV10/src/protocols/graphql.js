// GraphQL helpers for the request editor: introspection, schema building, explorer tree, query builder,
// validation and cursor completions (a small hand-written context resolver; the query may be incomplete).
import {
  GraphQLError, buildClientSchema, buildSchema, getIntrospectionQuery, getNamedType, getNullableType, isAbstractType,
  isEnumType, isInputObjectType, isInterfaceType, isLeafType, isListType, isNonNullType, isObjectType, isScalarType,
  isUnionType, parse, validate,
} from 'graphql';
import { fromUtf8 } from './bytes.js';

/** The introspection query text (descriptions, deprecated input values off by default for old servers). */
export function introspectionQuery(options = {}) {
  return getIntrospectionQuery({ descriptions: true, specifiedByUrl: false, directiveIsRepeatable: false, schemaDescription: false, inputValueDeprecation: false, ...options });
}
export const INTROSPECTION_QUERY = introspectionQuery();

/** @param {object|string} json `{ data: { __schema } }`, `{ __schema }` or that as text → GraphQLSchema */
export function schemaFromIntrospection(json) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  const data = obj?.data ?? obj;
  if (!data?.__schema) {
    const msg = obj?.errors?.[0]?.message;
    throw new Error(msg ? `introspection failed: ${msg}` : 'not an introspection result (no __schema)');
  }
  return buildClientSchema(data);
}

/** @param {string} text SDL → GraphQLSchema (throws GraphQLError with locations) */
export function schemaFromSdl(text) { return buildSchema(String(text)); }

/**
 * POST the introspection query and build the schema.
 * @param {import('./transports.js').HttpTransport} http
 * @param {{ url: string, headers?: any, options?: object }} req
 */
export async function introspect(http, { url, headers = [], options } = {}) {
  const res = await http.request({ method: 'POST', url, headers: [['Content-Type', 'application/json'], ['Accept', 'application/json'], ...(Array.isArray(headers) ? headers : Object.entries(headers))], body: JSON.stringify({ query: INTROSPECTION_QUERY, operationName: 'IntrospectionQuery' }), options });
  const text = fromUtf8(res.body);
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`introspection: HTTP ${res.status}, not JSON`); }
  return { schema: schemaFromIntrospection(json), json };
}

const typeString = (t) => String(t);

/**
 * Explorer tree.
 * @returns {{ query: string|null, mutation: string|null, subscription: string|null, types: object[], directives: object[] }}
 *   types: { name, kind, description, fields?: Field[], inputFields?: Arg[], enumValues?, interfaces?, possibleTypes?, builtin }
 *   Field = { name, type, namedType, description, args: Arg[], deprecated, deprecationReason, isLeaf }
 *   Arg = { name, type, defaultValue, description, deprecated, deprecationReason, required }
 */
export function typeTree(schema) {
  const arg = (a) => ({ name: a.name, type: typeString(a.type), namedType: getNamedType(a.type).name, defaultValue: a.defaultValue === undefined ? undefined : JSON.stringify(a.defaultValue), description: a.description ?? '', deprecated: a.deprecationReason != null, deprecationReason: a.deprecationReason ?? null, required: isNonNullType(a.type) && a.defaultValue === undefined });
  const field = (f) => ({ name: f.name, type: typeString(f.type), namedType: getNamedType(f.type).name, description: f.description ?? '', args: (f.args ?? []).map(arg), deprecated: f.deprecationReason != null, deprecationReason: f.deprecationReason ?? null, isLeaf: isLeafType(getNamedType(f.type)) });
  const builtinScalars = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);
  const types = Object.values(schema.getTypeMap()).filter((t) => !t.name.startsWith('__')).map((t) => {
    const out = { name: t.name, kind: isObjectType(t) ? 'OBJECT' : isInterfaceType(t) ? 'INTERFACE' : isUnionType(t) ? 'UNION' : isEnumType(t) ? 'ENUM' : isInputObjectType(t) ? 'INPUT_OBJECT' : 'SCALAR', description: t.description ?? '', builtin: builtinScalars.has(t.name) };
    if (isObjectType(t) || isInterfaceType(t)) { out.fields = Object.values(t.getFields()).map(field); out.interfaces = t.getInterfaces().map((i) => i.name); }
    if (isAbstractType(t)) out.possibleTypes = schema.getPossibleTypes(t).map((p) => p.name);
    if (isInputObjectType(t)) out.inputFields = Object.values(t.getFields()).map(arg);
    if (isEnumType(t)) out.enumValues = t.getValues().map((v) => ({ name: v.name, description: v.description ?? '', deprecated: v.deprecationReason != null, deprecationReason: v.deprecationReason ?? null }));
    return out;
  }).sort((a, b) => a.name.localeCompare(b.name));
  return {
    query: schema.getQueryType()?.name ?? null, mutation: schema.getMutationType()?.name ?? null, subscription: schema.getSubscriptionType()?.name ?? null,
    types, directives: schema.getDirectives().map((d) => ({ name: d.name, description: d.description ?? '', locations: d.locations, args: d.args.map(arg) })),
  };
}

function rootTypeOf(schema, rootType) {
  const r = String(rootType ?? 'query');
  const lower = r.toLowerCase();
  if (lower === 'query') return [schema.getQueryType(), 'query'];
  if (lower === 'mutation') return [schema.getMutationType(), 'mutation'];
  if (lower === 'subscription') return [schema.getSubscriptionType(), 'subscription'];
  const t = schema.getType(r);
  const op = t === schema.getMutationType() ? 'mutation' : t === schema.getSubscriptionType() ? 'subscription' : 'query';
  return [t, op];
}

/** Example JSON value for an input type (variables template). */
export function exampleInputValue(type, depth = 0) {
  const t = getNullableType(type);
  if (isListType(t)) return [exampleInputValue(t.ofType, depth + 1)];
  if (isEnumType(t)) return t.getValues()[0]?.name ?? '';
  if (isInputObjectType(t)) {
    if (depth > 4) return {};
    return Object.fromEntries(Object.values(t.getFields()).map((f) => [f.name, exampleInputValue(f.type, depth + 1)]));
  }
  switch (t.name) { case 'Int': case 'Float': return 0; case 'Boolean': return false; default: return ''; }
}

/**
 * Build an operation that selects `fieldName` of the root type with every argument as a variable.
 * @param {import('graphql').GraphQLSchema} schema
 * @param {'query'|'mutation'|'subscription'|string} rootType
 * @param {string} fieldName
 * @param {number} [depth=2] levels of object fields to expand
 * @returns {{ query: string, variables: object, operationName: string }}
 */
export function buildQueryForField(schema, rootType, fieldName, depth = 2) {
  const [root, op] = rootTypeOf(schema, rootType);
  if (!root) throw new Error(`schema has no ${rootType} type`);
  const field = root.getFields()[fieldName];
  if (!field) throw new Error(`${root.name} has no field ${fieldName}`);
  const variables = {};
  const defs = [];
  const used = new Set();
  const argList = field.args.map((a) => {
    let name = a.name; let i = 2;
    while (used.has(name)) name = `${a.name}${i++}`;
    used.add(name);
    defs.push(`$${name}: ${typeString(a.type)}`);
    variables[name] = exampleInputValue(a.type);
    return `${a.name}: $${name}`;
  });
  const opName = fieldName.charAt(0).toUpperCase() + fieldName.slice(1);
  const sel = selection(schema, getNamedType(field.type), depth, '    ');
  const query = `${op} ${opName}${defs.length ? `(${defs.join(', ')})` : ''} {\n  ${fieldName}${argList.length ? `(${argList.join(', ')})` : ''}${sel ? ` ${sel}` : ''}\n}\n`;
  return { query, variables, operationName: opName };
}

function selection(schema, type, depth, indent, seen = new Set()) {
  if (isLeafType(type)) return '';
  const close = indent.slice(2);
  if (isUnionType(type)) {
    const parts = ['__typename'];
    for (const p of schema.getPossibleTypes(type)) {
      const inner = selection(schema, p, Math.max(1, depth - 1), `${indent}  `, seen);
      if (inner) parts.push(`... on ${p.name} ${inner}`);
    }
    return `{\n${parts.map((p) => indent + p).join('\n')}\n${close}}`;
  }
  const lines = [];
  for (const f of Object.values(type.getFields())) {
    if (f.args.some((a) => isNonNullType(a.type) && a.defaultValue === undefined)) continue;
    const named = getNamedType(f.type);
    if (isLeafType(named)) { lines.push(f.name); continue; }
    if (depth > 1 && !seen.has(named.name)) {
      const inner = selection(schema, named, depth - 1, `${indent}  `, new Set([...seen, type.name]));
      if (inner) lines.push(`${f.name} ${inner}`);
    }
  }
  if (isInterfaceType(type)) lines.unshift('__typename');
  if (!lines.length) lines.push('__typename');
  return `{\n${lines.map((l) => indent + l).join('\n')}\n${close}}`;
}

/**
 * Syntax and schema validation.
 * @returns {{ message: string, line: number, column: number, endLine?: number, endColumn?: number }[]}
 */
export function validateQuery(schema, query) {
  let doc;
  try { doc = parse(String(query ?? '')); } catch (err) {
    if (err instanceof GraphQLError) return toDiagnostics(err);
    return [{ message: String(err?.message ?? err), line: 1, column: 1 }];
  }
  if (!schema) return [];
  return validate(schema, doc).flatMap(toDiagnostics);
}
function toDiagnostics(err) {
  const msg = err.message.replace(/^Syntax Error: /, 'Syntax Error: ');
  if (!err.locations?.length) return [{ message: msg, line: 1, column: 1 }];
  return [{ message: msg, line: err.locations[0].line, column: err.locations[0].column }];
}

// ───────────────────────── completions

const NAME_RE = /[_A-Za-z0-9]/;
function lex(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[\s,﻿]/.test(ch)) { i++; continue; }
    if (ch === '#') { while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    if (ch === '"') {
      const start = i;
      if (text.startsWith('"""', i)) { const end = text.indexOf('"""', i + 3); i = end < 0 ? text.length : end + 3; tokens.push({ kind: 'string', start, end: i, open: end < 0 }); continue; }
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== '\n') { if (text[i] === '\\') i++; i++; }
      const open = text[i] !== '"';
      if (!open) i++;
      tokens.push({ kind: 'string', start, end: i, open });
      continue;
    }
    if (text.startsWith('...', i)) { tokens.push({ kind: 'punct', value: '...', start: i, end: i + 3 }); i += 3; continue; }
    if (ch === '$') {
      const start = i; i++;
      while (i < text.length && NAME_RE.test(text[i])) i++;
      tokens.push({ kind: 'var', value: text.slice(start + 1, i), start, end: i });
      continue;
    }
    if (/[-0-9]/.test(ch)) { const start = i; i++; while (i < text.length && /[0-9.eE+-]/.test(text[i])) i++; tokens.push({ kind: 'number', start, end: i }); continue; }
    if (/[_A-Za-z]/.test(ch)) { const start = i; while (i < text.length && NAME_RE.test(text[i])) i++; tokens.push({ kind: 'name', value: text.slice(start, i), start, end: i }); continue; }
    tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

function fieldsOf(type) { return type && (isObjectType(type) || isInterfaceType(type) || isInputObjectType(type)) ? type.getFields() : {}; }

/**
 * Walk the (possibly incomplete) document up to the cursor and describe where the cursor is.
 * @returns {{ frame: object, prev: object|null, vars: Map<string,string>, fragments: Map<string,string> }}
 */
function resolveContext(schema, tokens, fullText) {
  const vars = new Map();
  const fragments = new Map();
  for (const m of fullText.matchAll(/fragment\s+([_A-Za-z]\w*)\s+on\s+([_A-Za-z]\w*)/g)) fragments.set(m[1], m[2]);
  const stack = [{ kind: 'document', op: null, expect: null }];
  const top = () => stack[stack.length - 1];
  let prev = null;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const f = top();
    const v = t.value;
    if (f.kind === 'document') {
      if (t.kind === 'name') {
        if (f.expect === 'fragmentName') f.expect = 'on';
        else if (f.expect === 'on' && v === 'on') f.expect = 'fragmentType';
        else if (f.expect === 'fragmentType') { f.fragType = schema?.getType(v) ?? null; f.expect = null; }
        else if (['query', 'mutation', 'subscription'].includes(v)) { f.op = v; f.expect = 'opName'; }
        else if (v === 'fragment') { f.op = 'fragment'; f.expect = 'fragmentName'; }
        else if (f.expect === 'opName') f.expect = null;
      } else if (v === '(' && f.op && f.op !== 'fragment') stack.push({ kind: 'vardefs', afterColon: false, current: null });
      else if (v === '{') {
        const type = f.op === 'fragment' ? f.fragType : f.op === 'mutation' ? schema?.getMutationType() : f.op === 'subscription' ? schema?.getSubscriptionType() : schema?.getQueryType();
        stack.push({ kind: 'selection', type: type ?? null, lastField: null, expect: null });
        f.op = null; f.expect = null; f.fragType = null;
      } else if (v === '@') f.expect = 'directive';
    } else if (f.kind === 'vardefs') {
      if (t.kind === 'var') { f.current = v; f.afterColon = false; f.typeText = ''; vars.set(v, ''); }
      else if (v === ':') { f.afterColon = true; f.typeText = ''; }
      else if (f.afterColon && (t.kind === 'name' || v === '[' || v === ']' || v === '!')) { f.typeText += v; if (t.kind === 'name' && f.current) vars.set(f.current, f.typeText); }
      else if (v === '=') { f.afterColon = false; f.default = true; }
      else if (v === ')') stack.pop();
      if (f.afterColon && (v === ']' || v === '!') && f.current) vars.set(f.current, f.typeText);
    } else if (f.kind === 'selection') {
      if (v === '...') f.expect = 'spread';
      else if (t.kind === 'name' && f.expect === 'spread') f.expect = v === 'on' ? 'typeCondition' : null;
      else if (t.kind === 'name' && f.expect === 'typeCondition') { f.inline = schema?.getType(v) ?? null; f.expect = null; }
      else if (t.kind === 'name' && f.expect === 'directive') f.expect = null;
      else if (t.kind === 'name') { f.lastField = v; f.expect = null; f.inline = undefined; }
      else if (v === ':') f.expect = 'aliasTarget';
      else if (v === '@') f.expect = 'directive';
      else if (v === '(') {
        const prevTok = tokens[k - 1];
        const isDirective = tokens[k - 2]?.value === '@';
        const def = isDirective ? schema?.getDirective(prevTok?.value) : fieldsOf(f.type)[f.lastField];
        stack.push({ kind: 'args', args: def?.args ?? [], used: new Set(), argName: null, afterColon: false });
      } else if (v === '{') {
        let type = null;
        if (f.inline !== undefined) { type = f.inline; f.inline = undefined; }
        else if (f.lastField === '__typename') type = null;
        else { const fd = fieldsOf(f.type)[f.lastField]; type = fd ? getNamedType(fd.type) : null; }
        stack.push({ kind: 'selection', type, lastField: null, expect: null });
      } else if (v === '}') { stack.pop(); if (!stack.length) stack.push({ kind: 'document', op: null, expect: null }); }
    } else if (f.kind === 'args' || f.kind === 'object') {
      const defs = f.kind === 'args' ? f.args : Object.values(fieldsOf(f.inputType));
      if (t.kind === 'name' && !f.afterColon) { f.argName = v; f.used.add(v); }
      else if (v === ':') f.afterColon = true;
      else if (f.afterColon && (t.kind === 'name' || t.kind === 'var' || t.kind === 'number' || t.kind === 'string')) f.afterColon = false;
      else if (f.afterColon && v === '{') { const a = defs.find((d) => d.name === f.argName); stack.push({ kind: 'object', inputType: a ? getNamedType(a.type) : null, used: new Set(), argName: null, afterColon: false }); f.afterColon = false; }
      else if (f.afterColon && v === '[') { const a = defs.find((d) => d.name === f.argName); stack.push({ kind: 'list', itemType: a ? getNullableType(a.type)?.ofType ?? null : null }); f.afterColon = false; }
      else if ((v === ')' && f.kind === 'args') || (v === '}' && f.kind === 'object')) stack.pop();
    } else if (f.kind === 'list') {
      if (v === '[') stack.push({ kind: 'list', itemType: f.itemType ? getNullableType(f.itemType)?.ofType ?? null : null });
      else if (v === '{') stack.push({ kind: 'object', inputType: f.itemType ? getNamedType(f.itemType) : null, used: new Set(), argName: null, afterColon: false });
      else if (v === ']') stack.pop();
    }
    prev = t;
  }
  return { frame: top(), prev, vars, fragments };
}

function valueItems(type, vars, prefix) {
  const out = [];
  if (!type) return out;
  const named = getNamedType(type);
  if (isEnumType(named)) for (const v of named.getValues()) out.push({ label: v.name, detail: named.name, type: 'enum', deprecated: v.deprecationReason != null });
  if (named?.name === 'Boolean') out.push({ label: 'true', detail: 'Boolean', type: 'keyword' }, { label: 'false', detail: 'Boolean', type: 'keyword' });
  if (!isNonNullType(type)) out.push({ label: 'null', detail: String(type), type: 'keyword' });
  for (const [name, t] of vars) out.push({ label: `$${name}`, detail: t, type: 'variable' });
  return prefix.startsWith('$') ? out.filter((i) => i.type === 'variable') : out;
}

/**
 * Completion items valid at `offset`.
 * @param {import('graphql').GraphQLSchema|null} schema
 * @param {string} query
 * @param {number} offset  character offset of the cursor
 * @returns {{ label: string, detail: string, type: 'field'|'argument'|'type'|'enum'|'keyword'|'variable'|'directive'|'fragment', documentation?: string, deprecated?: boolean }[]}
 *   filtered by the word being typed at the cursor (case-insensitive prefix)
 */
export function completions(schema, query, offset = String(query ?? '').length) {
  const text = String(query ?? '');
  const before = text.slice(0, offset);
  const m = /\$?[_A-Za-z][_A-Za-z0-9]*$|\$$/.exec(before);
  const prefix = m ? m[0] : '';
  const head = before.slice(0, before.length - prefix.length);
  const tokens = lex(head);
  const last = tokens[tokens.length - 1];
  if (last?.kind === 'string' && last.open) return [];
  const { frame, prev, vars, fragments } = resolveContext(schema, tokens, text);
  let items = [];
  const prevV = prev?.value;
  if (prevV === '@' || frame.expect === 'directive' && prevV === '@') {
    items = (schema?.getDirectives() ?? []).map((d) => ({ label: d.name, detail: `@${d.name}`, type: 'directive', documentation: d.description ?? '' }));
  } else if (frame.kind === 'document') {
    if (frame.expect === 'fragmentType' || frame.expect === 'on') {
      items = frame.expect === 'on' ? [{ label: 'on', detail: 'type condition', type: 'keyword' }] : compositeTypes(schema);
    } else if (!frame.op) items = ['query', 'mutation', 'subscription', 'fragment'].map((k) => ({ label: k, detail: 'keyword', type: 'keyword' }));
  } else if (frame.kind === 'vardefs') {
    if (frame.afterColon) items = Object.values(schema?.getTypeMap() ?? {}).filter((t) => !t.name.startsWith('__') && (isScalarType(t) || isEnumType(t) || isInputObjectType(t))).map((t) => ({ label: t.name, detail: t.constructor.name.replace(/^GraphQL|Type$/g, ''), type: 'type', documentation: t.description ?? '' }));
  } else if (frame.kind === 'selection') {
    if (frame.expect === 'spread') {
      items = [{ label: 'on', detail: 'inline fragment', type: 'keyword' }, ...[...fragments].filter(([, on]) => !frame.type || possibleNames(schema, frame.type).has(on) || on === frame.type.name).map(([name, on]) => ({ label: name, detail: `fragment on ${on}`, type: 'fragment' }))];
    } else if (frame.expect === 'typeCondition') {
      items = frame.type ? [...possibleNames(schema, frame.type)].map((n) => ({ label: n, detail: 'type', type: 'type' })) : compositeTypes(schema);
    } else if (frame.type && !isLeafType(frame.type)) {
      const fields = isUnionType(frame.type) ? {} : frame.type.getFields();
      items = Object.values(fields).map((f) => ({ label: f.name, detail: String(f.type), type: 'field', documentation: f.description ?? '', deprecated: f.deprecationReason != null }));
      items.push({ label: '__typename', detail: 'String!', type: 'field' });
      if (isAbstractType(frame.type)) items.push({ label: '...', detail: 'inline fragment', type: 'keyword' });
    }
  } else if (frame.kind === 'args' || frame.kind === 'object') {
    const defs = frame.kind === 'args' ? frame.args : Object.values(fieldsOf(frame.inputType));
    if (frame.afterColon) items = valueItems(defs.find((d) => d.name === frame.argName)?.type, vars, prefix);
    else items = defs.filter((d) => !frame.used.has(d.name) || d.name === prefix).map((d) => ({ label: d.name, detail: String(d.type), type: 'argument', documentation: d.description ?? '', deprecated: d.deprecationReason != null }));
  } else if (frame.kind === 'list') {
    items = valueItems(frame.itemType, vars, prefix);
  }
  const p = prefix.toLowerCase();
  return p ? items.filter((i) => i.label.toLowerCase().startsWith(p)) : items;
}

function compositeTypes(schema) {
  return Object.values(schema?.getTypeMap() ?? {}).filter((t) => !t.name.startsWith('__') && (isObjectType(t) || isInterfaceType(t) || isUnionType(t))).map((t) => ({ label: t.name, detail: 'type', type: 'type', documentation: t.description ?? '' }));
}
function possibleNames(schema, type) {
  const out = new Set([type.name]);
  if (isAbstractType(type)) for (const p of schema.getPossibleTypes(type)) out.add(p.name);
  if (isObjectType(type)) for (const i of type.getInterfaces()) out.add(i.name);
  return out;
}
