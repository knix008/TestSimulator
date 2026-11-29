// Import / export for MyPostMaster. Everything is normalised to the DATA-MODEL (Postman Collection v2.1) with fresh ids.
//   detectFormat(text, fileName?) → { format, version?, confidence }
//   importAny(text, fileName?, options?) → { collections, environments, globals, warnings }
//   parseCurl(command) → RequestItem
//   exportCollection / exportEnvironment / exportGlobals / exportDump / exportOpenApi / exportHar
import { detectFormat, parseStructured } from './detect.js';
import { importPostmanCollection, importEnvironment, importGlobals, importDump, exportCollection, exportEnvironment, exportGlobals, exportDump } from './postman.js';
import { importOpenApi, exportOpenApi, swagger2ToOas3 } from './openapi.js';
import { parseCurl, parseCurlCommands } from './curl.js';
import { importHar, exportHar } from './har.js';
import { importInsomnia } from './insomnia.js';
import { importRaml } from './raml.js';
import { importWsdl } from './wsdl.js';
import { importGraphql } from './graphql.js';
import { newCollection, newRequestItem, isObj } from './util.js';
import { parseUrl } from '../url.js';

export const FORMATS = ['postman-collection', 'postman-environment', 'postman-globals', 'postman-dump', 'openapi', 'swagger', 'curl', 'har', 'insomnia', 'raml', 'wsdl', 'graphql', 'url'];

function structured(text) {
  if (isObj(text)) return text;
  const p = parseStructured(text);
  if (!p.value) throw new Error('Could not parse the file as JSON or YAML');
  return p.value;
}

function baseName(fileName) {
  return String(fileName || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
}

/**
 * Imports any supported format.
 * options: { folderStrategy: 'tags'|'paths' (OpenAPI), graphqlUrl (GraphQL endpoint), format (force a format) }
 */
export function importAny(text, fileName = '', options = {}) {
  const warnings = [];
  const result = { collections: [], environments: [], globals: null, warnings };
  const det = options.format ? { format: options.format } : detectFormat(text, fileName);
  switch (det.format) {
    case 'postman-collection': result.collections.push(importPostmanCollection(structured(text))); break;
    case 'postman-environment': result.environments.push(importEnvironment(structured(text))); break;
    case 'postman-globals': result.globals = importGlobals(structured(text)); break;
    case 'postman-dump': Object.assign(result, importDump(structured(text), warnings), { warnings }); break;
    case 'openapi': case 'swagger': result.collections.push(importOpenApi(structured(text), options, warnings)); break;
    case 'har': result.collections.push(importHar(structured(text), warnings)); break;
    case 'insomnia': { const r = importInsomnia(structured(text), warnings); result.collections.push(...r.collections); result.environments.push(...r.environments); break; }
    case 'raml': result.collections.push(importRaml(String(text), warnings)); break;
    case 'wsdl': result.collections.push(importWsdl(String(text), warnings)); break;
    case 'graphql': result.collections.push(importGraphql(isObj(text) ? text : String(text), { name: baseName(fileName) || 'GraphQL API', url: options.graphqlUrl || 'http://localhost:4000/graphql' })); break;
    case 'curl': {
      const items = parseCurlCommands(String(text), warnings);
      if (!items.length) throw new Error(warnings[0] || 'No cURL command found');
      const col = newCollection(baseName(fileName) || 'Imported from cURL');
      col.item = items;
      result.collections.push(col);
      break;
    }
    case 'url': {
      let raw = String(text).trim();
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !raw.startsWith('{{')) raw = `https://${raw}`;
      const col = newCollection(baseName(fileName) || 'Imported URL');
      col.item = [newRequestItem({ name: raw, method: 'GET', url: parseUrl(raw), header: [] })];
      result.collections.push(col);
      break;
    }
    default: throw new Error(`Unsupported or unrecognised format${fileName ? ` (${fileName})` : ''}`);
  }
  return result;
}

export {
  detectFormat, parseCurl, parseCurlCommands, exportCollection, exportEnvironment, exportGlobals, exportDump, exportOpenApi, exportHar,
  importPostmanCollection, importEnvironment, importGlobals, importOpenApi, importHar, importInsomnia, importRaml, importWsdl, importGraphql, swagger2ToOas3,
};
