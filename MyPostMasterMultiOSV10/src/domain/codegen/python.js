// Python: http.client and Requests.
import { pyStr, baseName, BOUNDARY, commonOptions, urlencodedString, guessMime } from './util.js';

const I = (o) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 4)));
export const httpClientOptions = commonOptions(4, [], { redirect: false });
export const requestsOptions = commonOptions(4);

function dict(pairs, ind) {
  if (!pairs.length) return '{}';
  return '{\n' + pairs.map(([k, v]) => `${ind}${pyStr(k)}: ${v}`).join(',\n') + '\n}';
}

export function httpClient(r, o) {
  const ind = I(o);
  const u = r.u;
  const b = r.body;
  const out = [];
  out.push(u.scheme === 'https' ? 'import http.client' : 'import http.client');
  if (b?.mode === 'formdata') out.push('import mimetypes', 'from codecs import encode');
  out.push('');
  const cls = u.scheme === 'https' ? 'HTTPSConnection' : 'HTTPConnection';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const args = [pyStr(host)];
  if (u.port) args.push(u.port);
  if (r.timeout) args.push(`timeout=${r.timeout / 1000}`);
  out.push(`conn = http.client.${cls}(${args.join(', ')})`);
  let payload = "''";
  if (b?.mode === 'raw') { out.push(`payload = ${pyStr(b.raw)}.encode("utf-8")`); payload = 'payload'; }
  else if (b?.mode === 'urlencoded') { out.push(`payload = ${pyStr(urlencodedString(b.urlencoded))}`); payload = 'payload'; }
  else if (b?.mode === 'file') { out.push(`with open(${pyStr(b.file.src)}, "rb") as f:`, `${ind}payload = f.read()`); payload = 'payload'; }
  else if (b?.mode === 'formdata') {
    out.push(`boundary = ${pyStr(BOUNDARY)}`, 'dataList = []');
    for (const p of b.formdata) {
      out.push("dataList.append(encode('--' + boundary))");
      if (p.type === 'file') {
        out.push(`dataList.append(encode(${pyStr(`Content-Disposition: form-data; name="${p.key}"; filename="${baseName(p.src)}"`)}))`);
        out.push('');
        out.push(p.contentType ? `dataList.append(encode(${pyStr('Content-Type: ' + p.contentType)}))`
          : `fileType = mimetypes.guess_type(${pyStr(p.src)})[0] or 'application/octet-stream'`, ...(p.contentType ? [] : ["dataList.append(encode('Content-Type: {}'.format(fileType)))"]));
        out.push("dataList.append(encode(''))", '');
        out.push(`with open(${pyStr(p.src)}, 'rb') as f:`, `${ind}dataList.append(f.read())`);
      } else {
        out.push(`dataList.append(encode(${pyStr(`Content-Disposition: form-data; name="${p.key}";`)}))`);
        out.push('');
        out.push(`dataList.append(encode(${pyStr('Content-Type: ' + (p.contentType || 'text/plain'))}))`);
        out.push("dataList.append(encode(''))", '');
        out.push(`dataList.append(encode(${pyStr(p.value)}))`);
      }
    }
    out.push("dataList.append(encode('--'+boundary+'--'))", "dataList.append(encode(''))", "body = b'\\r\\n'.join(dataList)", 'payload = body');
    payload = 'payload';
  }
  const hdr = r.headers.map((h) => [h.key, pyStr(h.value)]);
  if (b?.mode === 'formdata') hdr.push(['Content-type', "'multipart/form-data; boundary={}'.format(boundary)"]);
  out.push(`headers = ${dict(hdr, ind)}`);
  out.push(`conn.request(${pyStr(r.method)}, ${pyStr(u.path)}, ${payload}, headers)`);
  out.push('res = conn.getresponse()', 'data = res.read()', 'print(data.decode("utf-8"))');
  return out.join('\n');
}

export function requests(r, o) {
  const ind = I(o);
  const b = r.body;
  const out = ['import requests', ''];
  out.push(`url = ${pyStr(r.url)}`, '');
  const kw = [];
  if (b?.mode === 'raw') { out.push(`payload = ${pyStr(b.raw)}.encode("utf-8")`); kw.push('data=payload'); }
  else if (b?.mode === 'urlencoded') { out.push(`payload = ${pyStr(urlencodedString(b.urlencoded))}`); kw.push('data=payload'); }
  else if (b?.mode === 'file') { out.push(`payload = open(${pyStr(b.file.src)}, "rb")`); kw.push('data=payload'); }
  else if (b?.mode === 'formdata') {
    const text = b.formdata.filter((p) => p.type !== 'file');
    const files = b.formdata.filter((p) => p.type === 'file');
    out.push(`payload = ${dict(text.map((p) => [p.key, pyStr(p.value)]), ind)}`);
    if (files.length) {
      out.push('files = [');
      out.push(files.map((p) => `${ind}(${pyStr(p.key)}, (${pyStr(baseName(p.src))}, open(${pyStr(p.src)}, 'rb'), ${pyStr(p.contentType || guessMime(p.src))}))`).join(',\n'));
      out.push(']');
    } else out.push('files = []');
    kw.push('data=payload', 'files=files');
  }
  out.push(`headers = ${dict(r.headers.map((h) => [h.key, pyStr(h.value)]), ind)}`, '');
  if (!r.followRedirect) kw.push('allow_redirects=False');
  if (r.timeout) kw.push(`timeout=${r.timeout / 1000}`);
  out.push(`response = requests.request(${pyStr(r.method)}, url, headers=headers${kw.length ? ', ' + kw.join(', ') : ''})`, '');
  out.push('print(response.text)');
  return out.join('\n');
}
