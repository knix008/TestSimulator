// cURL, HTTPie and wget.
import { shSingle, shDouble, psSingle, baseName, formEncode, BOUNDARY, commonOptions } from './util.js';

// ---------- cURL ----------

export const curlOptions = [
  { id: 'multiLine', label: 'Generate multiline snippet', type: 'boolean', default: true },
  { id: 'longFormat', label: 'Use long form options', type: 'boolean', default: true },
  { id: 'lineContinuationCharacter', label: 'Line continuation character', type: 'enum', values: ['\\', '^', '`'], default: '\\' },
  { id: 'quoteType', label: 'Quote type', type: 'enum', values: ['single', 'double'], default: 'single' },
  { id: 'requestTimeoutInSeconds', label: 'Set request timeout (in seconds)', type: 'number', default: 0 },
  { id: 'followRedirect', label: 'Follow redirects', type: 'boolean', default: true },
  { id: 'followOriginalHttpMethod', label: 'Follow original HTTP method', type: 'boolean', default: false },
  { id: 'trimRequestBody', label: 'Trim request body fields', type: 'boolean', default: false },
  { id: 'silent', label: 'Use Silent Mode', type: 'boolean', default: false },
];

const CURL_FLAGS = {
  location: ['-L', '--location'], request: ['-X', '--request'], header: ['-H', '--header'], data: ['-d', '--data'],
  'data-raw': ['--data-raw', '--data-raw'], 'data-binary': ['--data-binary', '--data-binary'], 'data-urlencode': ['--data-urlencode', '--data-urlencode'],
  form: ['-F', '--form'], silent: ['-s', '--silent'], 'max-time': ['-m', '--max-time'], globoff: ['-g', '--globoff'], head: ['-I', '--head'],
};

/** Quote one shell word for the target shell of the cURL snippet. */
function curlQuoter(o) {
  const cont = o.lineContinuationCharacter ?? '\\';
  if (cont === '^') {
    // Windows cmd: only double quotes work; a quote inside is \" for curl's argv parser; % doubled is not needed interactively.
    return (s) => '"' + String(s).replace(/(\\*)"/g, (m, bs) => bs + bs + '\\"').replace(/(\\+)$/, '$1$1') + '"';
  }
  if (cont === '`') return (s) => psSingle(s); // PowerShell 7.3+ passes arguments to native programs verbatim
  return o.quoteType === 'double' ? shDouble : shSingle;
}

export function curl(r, o) {
  const long = o.longFormat !== false;
  const f = (n) => CURL_FLAGS[n][long ? 1 : 0];
  const q = curlQuoter(o);
  const cont = o.lineContinuationCharacter ?? '\\';
  const parts = [];
  const exe = cont === '`' ? 'curl.exe' : 'curl';
  let first = exe;
  if (o.silent) first += ' ' + f('silent');
  if (r.followRedirect) first += ' ' + f('location');
  if (/[[\]{}]/.test(r.url)) first += ' ' + f('globoff');
  const hasBody = !!r.body;
  if (r.method === 'HEAD') first += ' ' + f('head');
  else if (r.method !== 'GET' || r.followOriginalHttpMethod) {
    if (!(r.method === 'POST' && hasBody) || r.followOriginalHttpMethod) first += ` ${f('request')} ${r.method}`;
  }
  if (r.method === 'GET' && hasBody && !r.followOriginalHttpMethod) first += ` ${f('request')} GET`;
  first += ' ' + q(r.url);
  parts.push(first);
  const secs = Number(o.requestTimeoutInSeconds ?? 0) || (r.timeout ? Math.ceil(r.timeout / 1000) : 0);
  if (secs > 0) parts.push(`${f('max-time')} ${secs}`);
  for (const h of r.headers) parts.push(`${f('header')} ${q(`${h.key}: ${h.value}`)}`);
  const b = r.body;
  if (b?.mode === 'raw') parts.push(`${b.raw.startsWith('@') ? f('data-raw') : f('data')} ${q(b.raw)}`);
  else if (b?.mode === 'urlencoded') for (const p of b.urlencoded) parts.push(`${f('data-urlencode')} ${q(`${formEncode(p.key)}=${p.value}`)}`);
  else if (b?.mode === 'formdata') {
    for (const p of b.formdata) {
      const esc = (s) => String(s).replace(/[\\"]/g, (c) => '\\' + c);
      const type = p.contentType ? `;type=${p.contentType}` : '';
      if (p.type === 'file') parts.push(`${f('form')} ${q(`${p.key}=@"${esc(p.src)}"${type}`)}`);
      else parts.push(`${f('form')} ${q(`${p.key}="${esc(p.value)}"${type}`)}`);
    }
  } else if (b?.mode === 'file') parts.push(`${f('data-binary')} ${q('@' + b.file.src)}`);
  const multi = o.multiLine !== false;
  return multi ? parts.join(` ${cont}\n`) : parts.join(' ');
}

// ---------- HTTPie ----------

export const httpieOptions = commonOptions(2, [], {});

function httpieItemKey(k) { return String(k).replace(/[\\:=@]/g, (c) => '\\' + c); }

export function httpie(r, o) {
  const ind = (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 2)));
  const b = r.body;
  const flags = ['http', '--ignore-stdin'];
  let prefix = '';
  if (b?.mode === 'raw') { flags.splice(1, 1); prefix = `printf '%s' ${shSingle(b.raw)} | `; }
  if (b?.mode === 'file') flags.splice(1, 1);
  if (b?.mode === 'urlencoded') flags.push('--form');
  if (b?.mode === 'formdata') flags.push('--multipart');
  if (r.followRedirect) flags.push('--follow');
  flags.push(`--timeout=${r.timeout ? Math.max(1, Math.ceil(r.timeout / 1000)) : 3600}`);
  flags.push(r.method, shSingle(r.url));
  const items = [];
  for (const h of r.headers) {
    if (b?.mode === 'urlencoded' && h.key.toLowerCase() === 'content-type') continue;
    items.push(h.value === '' ? shSingle(`${httpieItemKey(h.key)};`) : shSingle(`${httpieItemKey(h.key)}:${h.value}`));
  }
  if (b?.mode === 'urlencoded') for (const p of b.urlencoded) items.push(shSingle(`${httpieItemKey(p.key)}=${p.value}`));
  if (b?.mode === 'formdata') for (const p of b.formdata) {
    if (p.type === 'file') items.push(shSingle(`${httpieItemKey(p.key)}@${p.src}${p.contentType ? ';type=' + p.contentType : ''}`));
    else items.push(shSingle(`${httpieItemKey(p.key)}=${p.value}`));
  }
  let out = prefix + flags.join(' ');
  if (items.length) out += ' \\\n' + items.map((x) => ind + x).join(' \\\n');
  if (b?.mode === 'file') out += ` < ${shSingle(b.file.src)}`;
  return out;
}

// ---------- wget ----------

export const wgetOptions = commonOptions(2, [], {});

export function wget(r, o) {
  const ind = (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 2)));
  const lines = ['wget --no-check-certificate --quiet'];
  lines.push(`--method ${r.method}`);
  lines.push(`--timeout=${r.timeout ? Math.max(1, Math.ceil(r.timeout / 1000)) : 0}`);
  if (!r.followRedirect) lines.push('--max-redirect=0');
  const b = r.body;
  const headers = r.headers.slice();
  let pre = '';
  if (b?.mode === 'formdata') {
    // wget cannot build multipart bodies: build one with printf (files are read with cat).
    headers.push({ key: 'Content-Type', value: `multipart/form-data; boundary=${BOUNDARY}` });
    const chunks = [];
    for (const p of b.formdata) {
      const ct = p.contentType ? `\r\nContent-Type: ${p.contentType}` : '';
      if (p.type === 'file') {
        chunks.push(`printf '%s' ${shSingle(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.key}"; filename="${baseName(p.src)}"${ct || '\r\nContent-Type: application/octet-stream'}\r\n\r\n`)}`);
        chunks.push(`cat ${shSingle(p.src)}`);
        chunks.push(`printf '\\r\\n'`);
      } else chunks.push(`printf '%s' ${shSingle(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.key}"${ct}\r\n\r\n${p.value}\r\n`)}`);
    }
    chunks.push(`printf '%s' ${shSingle(`--${BOUNDARY}--\r\n`)}`);
    pre = `body_file=$(mktemp)\n{ ${chunks.join('; ')}; } > "$body_file"\n`;
  }
  for (const h of headers) lines.push(`--header ${shSingle(`${h.key}: ${h.value}`)}`);
  if (b?.mode === 'raw') lines.push(`--body-data ${shSingle(b.raw)}`);
  else if (b?.mode === 'urlencoded') lines.push(`--body-data ${shSingle(b.urlencoded.map((p) => `${formEncode(p.key)}=${formEncode(p.value)}`).join('&'))}`);
  else if (b?.mode === 'file') lines.push(`--body-file=${shSingle(b.file.src)}`);
  else if (b?.mode === 'formdata') lines.push('--body-file="$body_file"');
  lines.push('--output-document', '- ' + shSingle(r.url));
  return pre + lines[0] + ' \\\n' + lines.slice(1).map((l) => ind + l).join(' \\\n');
}
