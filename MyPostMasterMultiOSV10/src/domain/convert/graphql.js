// GraphQL SDL or introspection JSON → one request per Query / Mutation field (body.mode 'graphql').
import {
  buildSchema, buildClientSchema, getNamedType, isObjectType, isInterfaceType, isUnionType, isEnumType, isInputObjectType,
  isListType, isNonNullType, isScalarType, isLeafType, parse,
} from 'graphql';
import { newCollection, newFolder, newRequestItem } from './util.js';

const MAX_DEPTH = 3;

function selection(type, depth, visited, indent) {
  const named = getNamedType(type);
  if (isLeafType(named)) return '';
  if (isUnionType(named)) {
    const parts = [`${indent}__typename`];
    for (const t of named.getTypes()) {
      if (depth >= MAX_DEPTH || visited.has(t.name)) continue;
      const inner = selection(t, depth + 1, new Set([...visited, t.name]), `${indent}  `);
      if (inner) parts.push(`${indent}... on ${t.name} {\n${inner}\n${indent}}`);
    }
    return parts.join('\n');
  }
  if (!isObjectType(named) && !isInterfaceType(named)) return '';
  const lines = [];
  for (const f of Object.values(named.getFields())) {
    if (f.args.some((a) => isNonNullType(a.type))) continue;
    const ft = getNamedType(f.type);
    if (isLeafType(ft)) { lines.push(`${indent}${f.name}`); continue; }
    if (depth >= MAX_DEPTH || visited.has(ft.name)) continue;
    const inner = selection(ft, depth + 1, new Set([...visited, ft.name]), `${indent}  `);
    if (inner) lines.push(`${indent}${f.name} {\n${inner}\n${indent}}`);
  }
  if (!lines.length) lines.push(`${indent}__typename`);
  return lines.join('\n');
}

function sampleValue(type, depth = 0, seen = new Set()) {
  if (isNonNullType(type)) return sampleValue(type.ofType, depth, seen);
  if (isListType(type)) return [sampleValue(type.ofType, depth, seen)];
  if (isEnumType(type)) return type.getValues()[0]?.value ?? null;
  if (isInputObjectType(type)) {
    if (depth > 4 || seen.has(type.name)) return {};
    const o = {};
    for (const f of Object.values(type.getFields())) o[f.name] = sampleValue(f.type, depth + 1, new Set([...seen, type.name]));
    return o;
  }
  if (isScalarType(type)) {
    switch (type.name) {
      case 'Int': return 0;
      case 'Float': return 0;
      case 'Boolean': return false;
      case 'ID': return '';
      case 'String': return '';
      default: return null;
    }
  }
  return null;
}

function operationFor(kind, field) {
  const args = field.args;
  const varDefs = args.length ? `(${args.map((a) => `$${a.name}: ${a.type.toString()}`).join(', ')})` : '';
  const callArgs = args.length ? `(${args.map((a) => `${a.name}: $${a.name}`).join(', ')})` : '';
  const sel = selection(field.type, 1, new Set([getNamedType(field.type).name]), '    ');
  const opName = field.name.charAt(0).toUpperCase() + field.name.slice(1);
  const query = `${kind} ${opName}${varDefs} {\n  ${field.name}${callArgs}${sel ? ` {\n${sel}\n  }` : ''}\n}`;
  const vars = {};
  for (const a of args) vars[a.name] = a.defaultValue !== undefined ? a.defaultValue : sampleValue(a.type);
  return { query, variables: args.length ? JSON.stringify(vars, null, 2) : '', operationName: opName };
}

export function graphqlSchemaFrom(input) {
  if (typeof input === 'string') {
    const t = input.trim();
    if (t.startsWith('{')) return graphqlSchemaFrom(JSON.parse(t));
    return buildSchema(t, { assumeValidSDL: true });
  }
  const data = input.data && input.data.__schema ? input.data : input;
  return buildClientSchema(data);
}

export function isGraphqlSdl(text) {
  const t = String(text || '');
  if (!/\b(type|schema|interface|enum|input|union|scalar|extend)\b/.test(t) || !/\{/.test(t)) return false;
  try {
    const doc = parse(t);
    return doc.definitions.length > 0 && doc.definitions.every((d) => /Definition$|Extension$/.test(d.kind) && d.kind !== 'OperationDefinition' && d.kind !== 'FragmentDefinition');
  } catch { return false; }
}

export function importGraphql(input, { name = 'GraphQL API', url = 'http://localhost:4000/graphql' } = {}) {
  const schema = graphqlSchemaFrom(input);
  const col = newCollection(name, { description: schema.description || undefined });
  col.variable = [{ key: 'baseUrl', value: url, type: 'string' }];
  for (const [kind, label, type] of [['query', 'Queries', schema.getQueryType()], ['mutation', 'Mutations', schema.getMutationType()], ['subscription', 'Subscriptions', null]]) {
    if (!type) continue;
    const folder = newFolder(label);
    for (const field of Object.values(type.getFields())) {
      const g = operationFor(kind, field);
      const item = newRequestItem({ name: field.name, method: 'POST', url: '{{baseUrl}}', header: [{ key: 'Content-Type', value: 'application/json' }], body: { mode: 'graphql', graphql: g }, description: field.description || undefined, mypm: { protocol: 'graphql' } });
      folder.item.push(item);
    }
    if (folder.item.length) col.item.push(folder);
  }
  return col;
}
