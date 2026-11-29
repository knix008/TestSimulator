// Format detection for the importer.
import YAML from 'yaml';
import { isObj } from './util.js';
import { postmanVersion } from './postman.js';
import { isCurl } from './curl.js';
import { isWsdl } from './wsdl.js';
import { isGraphqlSdl } from './graphql.js';
import { parseRamlText } from './raml.js';

export function parseStructured(text) {
  const t = String(text ?? '').replace(/^﻿/, '');
  const s = t.trim();
  if (s.startsWith('{') || s.startsWith('[')) {
    try { return { kind: 'json', value: JSON.parse(s) }; } catch { /* maybe YAML flow */ }
  }
  if (/^#%RAML/.test(s)) {
    try { return { kind: 'raml', value: parseRamlText(s) }; } catch { return { kind: 'raml', value: null }; }
  }
  if (s.startsWith('<')) return { kind: 'xml', value: null };
  if (/^[\w"'$-]+\s*:/m.test(s) && /\n/.test(s)) {
    try { const v = YAML.parse(s, { logLevel: 'error' }); if (isObj(v)) return { kind: 'yaml', value: v }; } catch { /* not yaml */ }
  }
  return { kind: 'text', value: null };
}

/** Classifies a parsed object. */
export function classifyObject(o) {
  if (!isObj(o)) return null;
  if (typeof o.openapi === 'string' && /^3\./.test(o.openapi)) return { format: 'openapi', version: o.openapi, confidence: 1 };
  if (o.swagger === '2.0' || o.swagger === 2) return { format: 'swagger', version: '2.0', confidence: 1 };
  if (o._type === 'export' && o.__export_format) return { format: 'insomnia', version: String(o.__export_format), confidence: o.__export_format === 4 ? 1 : 0.7 };
  if (Array.isArray(o.resources) && o.resources.some((r) => r && r._type === 'workspace')) return { format: 'insomnia', version: '4', confidence: 0.8 };
  if (isObj(o.log) && Array.isArray(o.log.entries)) return { format: 'har', version: o.log.version || '1.2', confidence: 1 };
  if (o.__schema || (isObj(o.data) && o.data.__schema)) return { format: 'graphql', version: 'introspection', confidence: 1 };
  if (o.version === 1 && (Array.isArray(o.collections) || Array.isArray(o.environments))) return { format: 'postman-dump', version: '1', confidence: 1 };
  if (o._postman_variable_scope === 'globals') return { format: 'postman-globals', confidence: 1 };
  if (o._postman_variable_scope === 'environment') return { format: 'postman-environment', confidence: 1 };
  const pv = postmanVersion(o);
  if (pv) return { format: 'postman-collection', version: pv, confidence: o.info?.schema ? 1 : 0.8 };
  if (Array.isArray(o.values) && typeof o.name === 'string') return { format: o.name === 'Globals' ? 'postman-globals' : 'postman-environment', confidence: 0.7 };
  return null;
}

export function detectFormat(text, fileName = '') {
  if (isObj(text)) return classifyObject(text) || { format: 'unknown', confidence: 0 };
  const s = String(text ?? '').replace(/^﻿/, '').trim();
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (!s) return { format: 'unknown', confidence: 0 };
  if (/^#%RAML\s*1\.0/.test(s)) return { format: 'raml', version: '1.0', confidence: 1 };
  if (/^#%RAML/.test(s)) return { format: 'raml', version: s.slice(6, 9).trim(), confidence: 0.6 };
  if (s.startsWith('<')) {
    if (isWsdl(s)) return { format: 'wsdl', version: '1.1', confidence: 1 };
    return { format: 'unknown', confidence: 0 };
  }
  if (isCurl(s)) return { format: 'curl', confidence: 1 };
  const parsed = parseStructured(s);
  if (parsed.value) {
    const c = classifyObject(parsed.value);
    if (c) return c;
  }
  if (ext === 'graphql' || ext === 'gql' || ext === 'graphqls' || isGraphqlSdl(s)) {
    if (isGraphqlSdl(s)) return { format: 'graphql', version: 'sdl', confidence: 1 };
  }
  if (/^(https?:\/\/|\{\{[^{}]+\}\}|www\.)\S+$/i.test(s) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(s)) return { format: 'url', confidence: s.includes('://') ? 1 : 0.6 };
  if (ext === 'wsdl') return { format: 'wsdl', version: '1.1', confidence: 0.3 };
  return { format: 'unknown', confidence: 0 };
}
