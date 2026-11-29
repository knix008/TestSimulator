// JavaScript (browser): Fetch, jQuery, XHR — and NodeJs: Axios, Native, Request, Unirest.
import { jsStr, baseName, BOUNDARY, commonOptions, urlencodedString, guessMime } from './util.js';

const I = (o) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 2)));
const ES6 = { id: 'ES6_enabled', label: 'Enable ES6 features', type: 'boolean', default: false };

export const fetchOptions = commonOptions(2);
export const jqueryOptions = commonOptions(2);
export const xhrOptions = commonOptions(2, [], { redirect: false });
export const axiosOptions = commonOptions(2, [ES6]);
export const nodeNativeOptions = commonOptions(2, [ES6]);
export const requestOptions = commonOptions(2, [ES6]);
export const unirestOptions = commonOptions(2, [ES6]);

function objLiteral(pairs, ind, level = 1) {
  if (!pairs.length) return '{}';
  const pad = ind.repeat(level);
  return '{\n' + pairs.map(([k, v]) => `${pad}${jsStr(k)}: ${v}`).join(',\n') + '\n' + ind.repeat(level - 1) + '}';
}

// ---------- Fetch ----------
export function fetchGen(r, o) {
  const ind = I(o);
  const out = [];
  if (r.headers.length) {
    out.push('const myHeaders = new Headers();');
    for (const h of r.headers) out.push(`myHeaders.append(${jsStr(h.key)}, ${jsStr(h.value)});`);
    out.push('');
  }
  const b = r.body;
  let bodyVar = null;
  if (b?.mode === 'raw') { out.push(`const raw = ${jsStr(b.raw)};`, ''); bodyVar = 'raw'; }
  else if (b?.mode === 'urlencoded') {
    out.push('const urlencoded = new URLSearchParams();');
    for (const p of b.urlencoded) out.push(`urlencoded.append(${jsStr(p.key)}, ${jsStr(p.value)});`);
    out.push(''); bodyVar = 'urlencoded';
  } else if (b?.mode === 'formdata') {
    out.push('const formdata = new FormData();');
    for (const p of b.formdata) {
      if (p.type === 'file') out.push(`formdata.append(${jsStr(p.key)}, fileInput.files[0], ${jsStr(p.src)});`);
      else if (p.contentType) out.push(`formdata.append(${jsStr(p.key)}, new Blob([${jsStr(p.value)}], { type: ${jsStr(p.contentType)} }));`);
      else out.push(`formdata.append(${jsStr(p.key)}, ${jsStr(p.value)});`);
    }
    out.push(''); bodyVar = 'formdata';
  } else if (b?.mode === 'file') { out.push(`const file = ${jsStr('<file contents here>')}; // ${b.file.src}`, ''); bodyVar = 'file'; }
  const opts = [[ 'method', jsStr(r.method) ]];
  if (r.headers.length) opts.push(['headers', 'myHeaders']);
  if (bodyVar) opts.push(['body', bodyVar]);
  opts.push(['redirect', jsStr(r.followRedirect ? 'follow' : 'manual')]);
  if (r.timeout) opts.push(['signal', `AbortSignal.timeout(${r.timeout})`]);
  out.push('const requestOptions = {');
  out.push(opts.map(([k, v]) => `${ind}${k}: ${v}`).join(',\n'));
  out.push('};', '');
  out.push(`fetch(${jsStr(r.url)}, requestOptions)`);
  out.push(`${ind}.then((response) => response.text())`);
  out.push(`${ind}.then((result) => console.log(result))`);
  out.push(`${ind}.catch((error) => console.error(error));`);
  return out.join('\n');
}

// ---------- jQuery ----------
export function jquery(r, o) {
  const ind = I(o);
  const b = r.body;
  const out = [];
  let pre = '';
  const settings = [['url', jsStr(r.url)], ['method', jsStr(r.method)], ['timeout', String(r.timeout || 0)]];
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) settings.push(['headers', objLiteral(hdrs.map((h) => [h.key, jsStr(h.value)]), ind, 2)]);
  if (b?.mode === 'raw') settings.push(['data', jsStr(b.raw)]);
  else if (b?.mode === 'urlencoded') settings.push(['data', objLiteral(b.urlencoded.map((p) => [p.key, jsStr(p.value)]), ind, 2)]);
  else if (b?.mode === 'formdata') {
    pre = 'const form = new FormData();\n' + b.formdata.map((p) => p.type === 'file'
      ? `form.append(${jsStr(p.key)}, fileInput.files[0], ${jsStr(p.src)});` : `form.append(${jsStr(p.key)}, ${jsStr(p.value)});`).join('\n') + '\n\n';
    settings.push(['processData', 'false'], ['mimeType', jsStr('multipart/form-data')], ['contentType', 'false'], ['data', 'form']);
  } else if (b?.mode === 'file') settings.push(['data', jsStr('<file contents here>')], ['processData', 'false']);
  out.push(pre + 'const settings = {');
  out.push(settings.map(([k, v]) => `${ind}${jsStr(k)}: ${v}`).join(',\n'));
  out.push('};', '');
  out.push('$.ajax(settings).done(function (response) {');
  out.push(`${ind}console.log(response);`);
  out.push('});');
  return out.join('\n');
}

// ---------- XHR ----------
export function xhr(r, o) {
  const ind = I(o);
  const b = r.body;
  const out = ['// WARNING: For POST requests, body is set to null by browsers.'];
  let data = 'null';
  if (b?.mode === 'raw') { out.push(`const data = ${jsStr(b.raw)};`); data = 'data'; }
  else if (b?.mode === 'urlencoded') { out.push(`const data = ${jsStr(urlencodedString(b.urlencoded))};`); data = 'data'; }
  else if (b?.mode === 'formdata') {
    out.push('const data = new FormData();');
    for (const p of b.formdata) out.push(p.type === 'file' ? `data.append(${jsStr(p.key)}, fileInput.files[0], ${jsStr(p.src)});` : `data.append(${jsStr(p.key)}, ${jsStr(p.value)});`);
    data = 'data';
  } else if (b?.mode === 'file') { out.push(`const data = ${jsStr('<file contents here>')};`); data = 'data'; }
  out.push('', 'const xhr = new XMLHttpRequest();', 'xhr.withCredentials = true;', '');
  out.push('xhr.addEventListener("readystatechange", function () {', `${ind}if (this.readyState === 4) {`, `${ind}${ind}console.log(this.responseText);`, `${ind}}`, '});', '');
  out.push(`xhr.open(${jsStr(r.method)}, ${jsStr(r.url)});`);
  if (r.timeout) out.push(`xhr.timeout = ${r.timeout};`, 'xhr.addEventListener("ontimeout", function (e) {', `${ind}// handle request timeout`, '});');
  for (const h of r.headers) out.push(`xhr.setRequestHeader(${jsStr(h.key)}, ${jsStr(h.value)});`);
  out.push('', `xhr.send(${data});`);
  return out.join('\n');
}

// ---------- NodeJs Axios ----------
export function axios(r, o) {
  const ind = I(o);
  const es6 = !!o.ES6_enabled;
  const decl = es6 ? 'let' : 'var';
  const b = r.body;
  const out = [es6 ? "const axios = require('axios');" : "var axios = require('axios');"];
  let data = null;
  if (b?.mode === 'raw') { out.push(`${decl} data = ${jsStr(b.raw)};`); data = 'data'; }
  else if (b?.mode === 'urlencoded') {
    out.push(`${es6 ? 'const' : 'var'} qs = require('qs');`);
    out.push(`${decl} data = qs.stringify(${objLiteral(b.urlencoded.map((p) => [p.key, jsStr(p.value)]), ind)});`); data = 'data';
  } else if (b?.mode === 'formdata') {
    out.push(`${es6 ? 'const' : 'var'} FormData = require('form-data');`, `${es6 ? 'const' : 'var'} fs = require('fs');`, `${decl} data = new FormData();`);
    for (const p of b.formdata) out.push(p.type === 'file' ? `data.append(${jsStr(p.key)}, fs.createReadStream(${jsStr(p.src)}));` : `data.append(${jsStr(p.key)}, ${jsStr(p.value)});`);
    data = 'data';
  } else if (b?.mode === 'file') { out.push(`${es6 ? 'const' : 'var'} fs = require('fs');`, `${decl} data = fs.readFileSync(${jsStr(b.file.src)});`); data = 'data'; }
  out.push('');
  const cfg = [['method', jsStr(r.method.toLowerCase())], ['maxBodyLength', 'Infinity'], ['url', jsStr(r.url)]];
  if (r.timeout) cfg.push(['timeout', String(r.timeout)]);
  if (!r.followRedirect) cfg.push(['maxRedirects', '0']);
  const hdr = r.headers.map((h) => [h.key, jsStr(h.value)]);
  if (b?.mode === 'formdata') cfg.push(['headers', hdr.length ? `{ \n${hdr.map(([k, v]) => `${ind}${ind}${jsStr(k)}: ${v}`).join(',\n')},\n${ind}${ind}...data.getHeaders()\n${ind}}` : 'data.getHeaders()']);
  else if (hdr.length) cfg.push(['headers', objLiteral(hdr, ind, 2)]);
  if (data) cfg.push(['data', data]);
  out.push(`${decl} config = {`, cfg.map(([k, v]) => `${ind}${k}: ${v}`).join(',\n'), '};', '');
  if (es6) out.push('axios.request(config)', `${ind}.then((response) => {`, `${ind}${ind}console.log(JSON.stringify(response.data));`, `${ind}})`, `${ind}.catch((error) => {`, `${ind}${ind}console.log(error);`, `${ind}});`);
  else out.push('axios(config)', '.then(function (response) {', `${ind}console.log(JSON.stringify(response.data));`, '})', '.catch(function (error) {', `${ind}console.log(error);`, '});');
  return out.join('\n');
}

// ---------- NodeJs Native ----------
export function nodeNative(r, o) {
  const ind = I(o);
  const es6 = !!o.ES6_enabled;
  const c = es6 ? 'const' : 'var';
  const u = r.u;
  const mod = u.scheme === 'https' ? 'https' : 'http';
  const b = r.body;
  const out = [`${c} ${mod} = require('${mod}');`];
  if (b?.mode === 'formdata' || b?.mode === 'file') out.push(`${c} fs = require('fs');`);
  out.push('');
  const headers = r.headers.slice();
  if (b?.mode === 'formdata') headers.push({ key: 'Content-Type', value: `multipart/form-data; boundary=${BOUNDARY}` });
  const opts = [['method', jsStr(r.method)], ['hostname', jsStr(u.hostname.replace(/^\[|\]$/g, ''))]];
  if (u.port) opts.push(['port', u.port]);
  opts.push(['path', jsStr(u.path)]);
  opts.push(['headers', objLiteral(headers.map((h) => [h.key, jsStr(h.value)]), ind, 2)]);
  if (r.timeout) opts.push(['timeout', String(r.timeout)]);
  out.push(`${c} options = {`, opts.map(([k, v]) => `${ind}${jsStr(k)}: ${v}`).join(',\n'), '};', '');
  out.push(`${c} req = ${mod}.request(options, ${es6 ? '(res) =>' : 'function (res)'} {`);
  out.push(`${ind}${c} chunks = [];`, '');
  out.push(`${ind}res.on("data", ${es6 ? '(chunk) =>' : 'function (chunk)'} {`, `${ind}${ind}chunks.push(chunk);`, `${ind}});`, '');
  out.push(`${ind}res.on("end", ${es6 ? '(chunk) =>' : 'function (chunk)'} {`, `${ind}${ind}${c} body = Buffer.concat(chunks);`, `${ind}${ind}console.log(body.toString());`, `${ind}});`, '');
  out.push(`${ind}res.on("error", ${es6 ? '(error) =>' : 'function (error)'} {`, `${ind}${ind}console.error(error);`, `${ind}});`, '});', '');
  if (r.timeout) out.push(`req.on("timeout", ${es6 ? '() =>' : 'function ()'} { req.destroy(new Error("Request timed out")); });`, '');
  if (b?.mode === 'raw') out.push(`${c} postData = ${jsStr(b.raw)};`, '', 'req.write(postData);', '');
  else if (b?.mode === 'urlencoded') out.push(`${c} postData = ${jsStr(urlencodedString(b.urlencoded))};`, '', 'req.write(postData);', '');
  else if (b?.mode === 'file') out.push(`req.write(fs.readFileSync(${jsStr(b.file.src)}));`, '');
  else if (b?.mode === 'formdata') {
    out.push(`${c} boundary = ${jsStr(BOUNDARY)};`, `${c} parts = [];`);
    for (const p of b.formdata) {
      if (p.type === 'file') {
        out.push(`parts.push(Buffer.from("--" + boundary + "\\r\\nContent-Disposition: form-data; name=" + ${jsStr(JSON.stringify(p.key))} + "; filename=" + ${jsStr(JSON.stringify(baseName(p.src)))} + "\\r\\nContent-Type: " + ${jsStr(p.contentType || guessMime(p.src))} + "\\r\\n\\r\\n"));`);
        out.push(`parts.push(fs.readFileSync(${jsStr(p.src)}));`, 'parts.push(Buffer.from("\\r\\n"));');
      } else {
        const ct = p.contentType ? `\r\nContent-Type: ${p.contentType}` : '';
        out.push(`parts.push(Buffer.from("--" + boundary + ${jsStr(`\r\nContent-Disposition: form-data; name=${JSON.stringify(p.key)}${ct}\r\n\r\n`)} + ${jsStr(p.value)} + "\\r\\n"));`);
      }
    }
    out.push('parts.push(Buffer.from("--" + boundary + "--\\r\\n"));', '', 'req.write(Buffer.concat(parts));', '');
  }
  out.push('req.end();');
  if (r.followRedirect) out.unshift('// Redirects are not followed by the built-in http module.');
  return out.join('\n');
}

// ---------- NodeJs Request ----------
export function request(r, o) {
  const ind = I(o);
  const es6 = !!o.ES6_enabled;
  const c = es6 ? 'const' : 'var';
  const b = r.body;
  const out = [`${c} request = require('request');`];
  if (b?.mode === 'formdata' || b?.mode === 'file') out.push(`${c} fs = require('fs');`);
  const opts = [['method', jsStr(r.method)], ['url', jsStr(r.url)]];
  opts.push(['headers', objLiteral(r.headers.map((h) => [h.key, jsStr(h.value)]), ind, 2)]);
  if (b?.mode === 'raw') opts.push(['body', jsStr(b.raw)]);
  else if (b?.mode === 'urlencoded') opts.push(['form', objLiteral(b.urlencoded.map((p) => [p.key, jsStr(p.value)]), ind, 2)]);
  else if (b?.mode === 'formdata') opts.push(['formData', objLiteral(b.formdata.map((p) => [p.key, p.type === 'file'
    ? `{\n${ind.repeat(3)}'value': fs.createReadStream(${jsStr(p.src)}),\n${ind.repeat(3)}'options': {\n${ind.repeat(4)}'filename': ${jsStr(baseName(p.src))},\n${ind.repeat(4)}'contentType': ${p.contentType ? jsStr(p.contentType) : 'null'}\n${ind.repeat(3)}}\n${ind.repeat(2)}}`
    : jsStr(p.value)]), ind, 2)]);
  else if (b?.mode === 'file') opts.push(['body', `fs.readFileSync(${jsStr(b.file.src)})`]);
  if (r.timeout) opts.push(['timeout', String(r.timeout)]);
  if (!r.followRedirect) opts.push(['followRedirect', 'false']);
  out.push(`${c} options = {`, opts.map(([k, v]) => `${ind}${jsStr(k)}: ${v}`).join(',\n'), '};');
  out.push(`request(options, ${es6 ? '(error, response) =>' : 'function (error, response)'} {`, `${ind}if (error) throw new Error(error);`, `${ind}console.log(response.body);`, '});');
  return out.join('\n');
}

// ---------- NodeJs Unirest ----------
export function unirest(r, o) {
  const ind = I(o);
  const es6 = !!o.ES6_enabled;
  const c = es6 ? 'const' : 'var';
  const b = r.body;
  const out = [`${c} unirest = require('unirest');`];
  if (b?.mode === 'file') out.push(`${c} fs = require('fs');`);
  const chain = [`${c} req = unirest(${jsStr(r.method)}, ${jsStr(r.url)})`];
  if (r.headers.length) chain.push(`.headers(${objLiteral(r.headers.map((h) => [h.key, jsStr(h.value)]), ind, 2)})`);
  if (b?.mode === 'raw') chain.push(`.send(${jsStr(b.raw)})`);
  else if (b?.mode === 'urlencoded') for (const p of b.urlencoded) chain.push(`.send(${jsStr(`${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)})`);
  else if (b?.mode === 'formdata') for (const p of b.formdata) chain.push(p.type === 'file' ? `.attach('file', ${jsStr(p.src)})`.replace("'file'", jsStr(p.key)) : `.field(${jsStr(p.key)}, ${jsStr(p.value)})`);
  else if (b?.mode === 'file') chain.push(`.send(fs.readFileSync(${jsStr(b.file.src)}))`);
  if (r.timeout) chain.push(`.timeout(${r.timeout})`);
  if (!r.followRedirect) chain.push('.followRedirect(false)');
  chain.push(`.end(${es6 ? '(res) =>' : 'function (res)'} {`);
  out.push(chain[0] + '\n' + chain.slice(1).map((x) => ind + x.replace(/\n/g, '\n' + ind)).join('\n'));
  out.push(`${ind}${ind}if (res.error) throw new Error(res.error);`, `${ind}${ind}console.log(res.raw_body);`, `${ind}});`);
  return out.join('\n');
}
