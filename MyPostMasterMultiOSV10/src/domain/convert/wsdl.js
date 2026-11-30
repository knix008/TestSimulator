// WSDL 1.1 → collection: one folder per service and SOAP version (1.1 and 1.2), one request per operation with a
// sample envelope built from the XML Schema of the input message.
import { XMLParser } from 'fast-xml-parser';
import { newCollection, newFolder, newRequestItem, rawBody } from './util.js';

const NS = {
  wsdl: 'http://schemas.xmlsoap.org/wsdl/',
  soap11: 'http://schemas.xmlsoap.org/wsdl/soap/',
  soap12: 'http://schemas.xmlsoap.org/wsdl/soap12/',
  xsd: 'http://www.w3.org/2001/XMLSchema',
};
const ENV = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' };

const local = (k) => (k.includes(':') ? k.slice(k.indexOf(':') + 1) : k);
const prefixOf = (k) => (k.includes(':') ? k.slice(0, k.indexOf(':')) : '');
const arr = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function children(node, name) {
  if (!node || typeof node !== 'object') return [];
  const out = [];
  for (const [k, v] of Object.entries(node)) if (!k.startsWith('@_') && local(k) === name) out.push(...arr(v));
  return out;
}
function child(node, name) { return children(node, name)[0]; }
function childEntry(node, name) {
  for (const [k, v] of Object.entries(node || {})) if (!k.startsWith('@_') && local(k) === name) return [k, arr(v)[0]];
  return [undefined, undefined];
}

function collectNs(node, map) {
  for (const [k, v] of Object.entries(node || {})) if (k.startsWith('@_xmlns:')) map[k.slice(8)] = v; else if (k === '@_xmlns') map[''] = v;
  return map;
}

const XSD_SAMPLE = { string: '?', int: '0', integer: '0', long: '0', short: '0', decimal: '0', double: '0', float: '0', boolean: 'false', dateTime: '2024-01-01T00:00:00Z', date: '2024-01-01', base64Binary: '', anyURI: 'http://example.com' };

function xmlEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

export function importWsdl(text, warnings = []) {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: false, parseAttributeValue: false, parseTagValue: false, trimValues: true });
  const xml = parser.parse(text);
  const [defKey, defs] = childEntry(xml, 'definitions');
  if (!defs) throw new Error('WSDL: <definitions> not found');
  const ns = collectNs(defs, {});
  const tns = defs['@_targetNamespace'] || '';
  const schemas = children(child(defs, 'types'), 'schema');
  const elements = new Map();
  const complexTypes = new Map();
  for (const s of schemas) {
    const sns = s['@_targetNamespace'] || tns;
    for (const e of children(s, 'element')) elements.set(e['@_name'], { node: e, ns: sns, qualified: s['@_elementFormDefault'] === 'qualified' });
    for (const c of children(s, 'complexType')) complexTypes.set(c['@_name'], { node: c, ns: sns });
  }
  const messages = new Map(children(defs, 'message').map((m) => [m['@_name'], m]));
  const portTypes = new Map(children(defs, 'portType').map((p) => [p['@_name'], p]));
  const bindings = new Map(children(defs, 'binding').map((b) => [b['@_name'], b]));

  const sampleType = (typeNode, indent, depth) => {
    if (!typeNode || depth > 8) return '';
    const parts = [];
    const seqs = [...children(typeNode, 'sequence'), ...children(typeNode, 'all'), ...children(typeNode, 'choice').slice(0, 1)];
    const cc = child(typeNode, 'complexContent');
    if (cc) { const ext = child(cc, 'extension'); if (ext) { const base = complexTypes.get(local(ext['@_base'] || '')); if (base) parts.push(sampleType(base.node, indent, depth + 1)); seqs.push(...children(ext, 'sequence')); } }
    for (const seq of seqs) for (const e of children(seq, 'element')) parts.push(sampleElement(e, indent, depth + 1, false));
    return parts.filter(Boolean).join('\n');
  };
  const sampleElement = (e, indent, depth, top, nsUri) => {
    if (e['@_ref']) { const r = elements.get(local(e['@_ref'])); return r ? sampleElement(r.node, indent, depth, top, r.ns) : ''; }
    const name = e['@_name'];
    const xmlns = top && nsUri ? ` xmlns="${nsUri}"` : '';
    const t = e['@_type'];
    if (t) {
      const ln = local(t);
      if (ns[prefixOf(t)] === NS.xsd || XSD_SAMPLE[ln] !== undefined && !complexTypes.has(ln)) return `${indent}<${name}${xmlns}>${xmlEsc(XSD_SAMPLE[ln] ?? '?')}</${name}>`;
      const ct = complexTypes.get(ln);
      if (ct) { const inner = sampleType(ct.node, `${indent}  `, depth); return inner ? `${indent}<${name}${xmlns}>\n${inner}\n${indent}</${name}>` : `${indent}<${name}${xmlns}/>`; }
      return `${indent}<${name}${xmlns}>?</${name}>`;
    }
    const inline = child(e, 'complexType');
    if (inline) { const inner = sampleType(inline, `${indent}  `, depth); return inner ? `${indent}<${name}${xmlns}>\n${inner}\n${indent}</${name}>` : `${indent}<${name}${xmlns}/>`; }
    return `${indent}<${name}${xmlns}>?</${name}>`;
  };
  const messageBody = (msgName, opName, indent, style) => {
    const msg = messages.get(local(msgName || ''));
    if (!msg) return `${indent}<${opName} xmlns="${tns}"/>`;
    const out = [];
    const parts = children(msg, 'part');
    if (style === 'rpc') {
      const inner = parts.map((p) => `${indent}  <${p['@_name']}>${p['@_type'] ? xmlEsc(XSD_SAMPLE[local(p['@_type'])] ?? '?') : '?'}</${p['@_name']}>`).join('\n');
      return inner ? `${indent}<tns:${opName} xmlns:tns="${tns}">\n${inner}\n${indent}</tns:${opName}>` : `${indent}<tns:${opName} xmlns:tns="${tns}"/>`;
    }
    for (const p of parts) {
      if (p['@_element']) { const el = elements.get(local(p['@_element'])); out.push(el ? sampleElement(el.node, indent, 0, true, el.ns) : `${indent}<${local(p['@_element'])} xmlns="${tns}"/>`); }
      else if (p['@_type']) out.push(`${indent}<${p['@_name']}>${xmlEsc(XSD_SAMPLE[local(p['@_type'])] ?? '?')}</${p['@_name']}>`);
    }
    return out.join('\n');
  };

  const col = newCollection(defs['@_name'] || children(defs, 'service')[0]?.['@_name'] || 'SOAP service', { description: child(defs, 'documentation') ? String(child(defs, 'documentation')['#text'] ?? child(defs, 'documentation')) : undefined });
  const services = children(defs, 'service');
  const ops = [];
  const addOps = (binding, location, serviceName) => {
    const pt = portTypes.get(local(binding['@_type'] || ''));
    const [bk, sb] = childEntry(binding, 'binding');
    const bns = bk ? collectNs(binding, { ...ns })[prefixOf(bk)] : undefined;
    const style = sb?.['@_style'] || 'document';
    for (const bop of children(binding, 'operation')) {
      const name = bop['@_name'];
      const [, soapOp] = childEntry(bop, 'operation');
      const action = soapOp?.['@_soapAction'] ?? '';
      const ptOp = children(pt, 'operation').find((o) => o['@_name'] === name);
      const input = ptOp ? child(ptOp, 'input')?.['@_message'] : undefined;
      const doc = ptOp ? child(ptOp, 'documentation') : undefined;
      if (!ops.some((o) => o.service === serviceName && o.name === name)) ops.push({ service: serviceName, name, action, input, location, style: soapOp?.['@_style'] || style, version: bns === NS.soap12 ? '1.2' : '1.1', doc: doc ? String(doc['#text'] ?? doc) : undefined });
    }
  };
  if (services.length) {
    for (const svc of services) {
      for (const port of children(svc, 'port')) {
        const b = bindings.get(local(port['@_binding'] || ''));
        if (!b) continue;
        const addr = child(port, 'address');
        addOps(b, addr?.['@_location'] || '', svc['@_name'] || 'Service');
      }
    }
  } else for (const b of bindings.values()) addOps(b, '', b['@_name']);
  if (!ops.length) warnings.push('WSDL: no SOAP operations found');
  const svcNames = [...new Set(ops.map((o) => o.service))];
  const locations = [...new Set(ops.map((o) => o.location).filter(Boolean))];
  if (locations.length) col.variable = [{ key: 'soapUrl', value: locations[0], type: 'string' }];
  for (const svc of svcNames) {
    for (const version of ['1.1', '1.2']) {
      const folder = newFolder(`${svc} SOAP ${version}`);
      for (const op of ops.filter((o) => o.service === svc)) {
        if (folder.item.some((i) => i.name === op.name)) continue;
        const envNs = ENV[version];
        const bodyXml = messageBody(op.input, op.name, '    ', op.style);
        const envelope = `<?xml version="1.0" encoding="utf-8"?>\n<soap:Envelope xmlns:soap="${envNs}">\n  <soap:Body>\n${bodyXml}\n  </soap:Body>\n</soap:Envelope>\n`;
        const header = version === '1.1'
          ? [{ key: 'Content-Type', value: 'text/xml; charset=utf-8' }, { key: 'SOAPAction', value: `"${op.action}"` }]
          : [{ key: 'Content-Type', value: `application/soap+xml; charset=utf-8${op.action ? `; action="${op.action}"` : ''}` }];
        const url = op.location && op.location === locations[0] ? '{{soapUrl}}' : op.location || '{{soapUrl}}';
        folder.item.push(newRequestItem({ name: op.name, method: 'POST', url, header, body: rawBody(envelope, 'xml'), description: op.doc }));
      }
      if (folder.item.length) col.item.push(folder);
    }
  }
  void defKey;
  return col;
}

export function isWsdl(text) {
  return /<([A-Za-z0-9_]+:)?definitions[\s>]/.test(text) && /schemas\.xmlsoap\.org\/wsdl\//.test(text);
}
