// Ruby Net::HTTP, PowerShell Invoke-RestMethod, raw HTTP message, R (httr, RCurl), OCaml Cohttp, Dart (http, dio).
import { rbStr, psStr, psSingle, rStr, ocamlStr, dartStr, baseName, BOUNDARY, commonOptions, urlencodedString, guessMime, STANDARD_METHODS } from './util.js';

const I = (o, d = 2) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? d)));
export const rubyOptions = commonOptions(2, [], { redirect: false });
export const powershellOptions = commonOptions(2);
export const httpOptions = [{ id: 'trimRequestBody', label: 'Trim request body fields', type: 'boolean', default: false }];
export const httrOptions = commonOptions(2, [], { redirect: true });
export const rcurlOptions = commonOptions(2);
export const ocamlOptions = commonOptions(2, [], { timeout: false, redirect: false });
export const dartHttpOptions = commonOptions(2, [], { redirect: false });
export const dioOptions = commonOptions(2);

// ---------- Ruby Net::HTTP ----------
const RB_CLASSES = { GET: 'Get', POST: 'Post', PUT: 'Put', PATCH: 'Patch', DELETE: 'Delete', HEAD: 'Head', OPTIONS: 'Options', TRACE: 'Trace', COPY: 'Copy', LOCK: 'Lock', UNLOCK: 'Unlock', MKCOL: 'Mkcol', MOVE: 'Move', PROPFIND: 'Propfind', PROPPATCH: 'Proppatch' };

export function ruby(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['require "uri"'];
  if (b?.mode === 'raw' && /json/.test(r.contentType || '')) L.push('require "json"');
  L.push('require "net/http"', '', `url = URI(${rbStr(r.url)})`, '');
  L.push('http = Net::HTTP.new(url.host, url.port);');
  if (r.u.scheme === 'https') L.push('http.use_ssl = true');
  if (r.timeout) L.push(`http.read_timeout = ${r.timeout / 1000}`, `http.open_timeout = ${r.timeout / 1000}`);
  const cls = RB_CLASSES[r.method];
  if (cls) L.push(`request = Net::HTTP::${cls}.new(url)`);
  else L.push(`request = Net::HTTPGenericRequest.new(${rbStr(r.method)}, ${b ? 'true' : 'false'}, true, url)`);
  for (const h of r.headers) {
    if (b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type') continue;
    L.push(`request[${rbStr(h.key)}] = ${rbStr(h.value)}`);
  }
  if (b?.mode === 'raw') L.push(`request.body = ${rbStr(b.raw)}`);
  else if (b?.mode === 'urlencoded') L.push(`request.body = ${rbStr(urlencodedString(b.urlencoded))}`);
  else if (b?.mode === 'file') L.push(`request.body = File.binread(${rbStr(b.file.src)})`);
  else if (b?.mode === 'formdata') {
    const items = b.formdata.map((p) => (p.type === 'file' ? `[${rbStr(p.key)}, File.open(${rbStr(p.src)})${p.contentType ? `, { content_type: ${rbStr(p.contentType)} }` : ''}]` : `[${rbStr(p.key)}, ${rbStr(p.value)}]`));
    L.push(`form_data = [${items.join(',')}]`, "request.set_form form_data, 'multipart/form-data'");
  }
  L.push('', 'response = http.request(request)', 'puts response.read_body');
  return L.join('\n');
}

// ---------- PowerShell ----------
export function powershell(r, o) {
  const b = r.body;
  const L = [];
  const isStd = STANDARD_METHODS.includes(r.method);
  let ctype = null;
  const hdrs = [];
  for (const h of r.headers) {
    if (h.key.toLowerCase() === 'content-type') { ctype = h.value; continue; }
    hdrs.push(h);
  }
  if (hdrs.length) {
    L.push('$headers = New-Object "System.Collections.Generic.Dictionary[[String],[String]]"');
    for (const h of hdrs) L.push(`$headers.Add(${psStr(h.key)}, ${psStr(h.value)})`);
    L.push('');
  }
  let bodyArg = '';
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    L.push(`$body = ${psStr(text)}`, '');
    // Bytes, so non-ASCII text is sent as UTF-8 in Windows PowerShell 5.1 as well as PowerShell 7.
    bodyArg = ' -Body ([System.Text.Encoding]::UTF8.GetBytes($body))';
  } else if (b?.mode === 'file') bodyArg = ` -InFile ${psStr(b.file.src)}`;
  else if (b?.mode === 'formdata') {
    // Multipart bodies need PowerShell 6+ (-Body accepts HttpContent there).
    L.push('Add-Type -AssemblyName System.Net.Http', '$multipartContent = [System.Net.Http.MultipartFormDataContent]::new()');
    for (const p of b.formdata) {
      if (p.type === 'file') {
        L.push(`$multipartFile = ${psStr(p.src)}`, '$FileStream = [System.IO.FileStream]::new($multipartFile, [System.IO.FileMode]::Open)',
          '$fileHeader = [System.Net.Http.Headers.ContentDispositionHeaderValue]::new("form-data")', `$fileHeader.Name = ${psStr(p.key)}`,
          `$fileHeader.FileName = ${psStr(baseName(p.src))}`, '$fileContent = [System.Net.Http.StreamContent]::new($FileStream)',
          '$fileContent.Headers.ContentDisposition = $fileHeader', `$fileContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse(${psStr(p.contentType || guessMime(p.src))})`,
          '$multipartContent.Add($fileContent)', '');
      } else {
        L.push('$stringHeader = [System.Net.Http.Headers.ContentDispositionHeaderValue]::new("form-data")', `$stringHeader.Name = ${psStr(p.key)}`,
          `$stringContent = [System.Net.Http.StringContent]::new(${psStr(p.value)})`, '$stringContent.Headers.ContentDisposition = $stringHeader');
        if (p.contentType) L.push(`$stringContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse(${psStr(p.contentType)})`);
        L.push('$multipartContent.Add($stringContent)', '');
      }
    }
    L.push('$body = $multipartContent', '');
    bodyArg = ' -Body $body';
    ctype = null;
  }
  let cmd = `$response = Invoke-RestMethod ${psStr(r.url)} ${isStd ? `-Method ${psSingle(r.method)}` : `-CustomMethod ${psSingle(r.method)}`}`;
  if (!isStd) L.unshift('# Custom methods need PowerShell 6+ (-CustomMethod).');
  if (hdrs.length) cmd += ' -Headers $headers';
  if (ctype !== null) cmd += ` -ContentType ${psStr(ctype)}`;
  cmd += bodyArg;
  if (r.timeout) cmd += ` -TimeoutSec ${Math.max(1, Math.ceil(r.timeout / 1000))}`;
  if (!r.followRedirect) cmd += ' -MaximumRedirection 0';
  L.push(cmd, '$response | ConvertTo-Json');
  return L.join('\n');
}

// ---------- HTTP raw message ----------
function utf8Length(s) { return new TextEncoder().encode(s).length; }

export function http(r) {
  const u = r.u;
  const b = r.body;
  const L = [`${r.method} ${u.path} HTTP/1.1`, `Host: ${u.host}`];
  let body = '';
  const headers = r.headers.filter((h) => h.key.toLowerCase() !== 'host' && !(b && h.key.toLowerCase() === 'content-length'));
  if (b?.mode === 'raw') body = b.raw;
  else if (b?.mode === 'urlencoded') body = urlencodedString(b.urlencoded);
  else if (b?.mode === 'file') body = `<file contents here: ${b.file.src}>`;
  else if (b?.mode === 'formdata') {
    headers.push({ key: 'Content-Type', value: `multipart/form-data; boundary=${BOUNDARY}` });
    for (const p of b.formdata) {
      body += `--${BOUNDARY}\r\n`;
      if (p.type === 'file') body += `Content-Disposition: form-data; name="${p.key}"; filename="${baseName(p.src)}"\r\nContent-Type: ${p.contentType || guessMime(p.src)}\r\n\r\n(data)\r\n`;
      else body += `Content-Disposition: form-data; name="${p.key}"\r\n${p.contentType ? `Content-Type: ${p.contentType}\r\n` : ''}\r\n${p.value}\r\n`;
    }
    body += `--${BOUNDARY}--\r\n`;
  }
  for (const h of headers) L.push(`${h.key}: ${h.value}`);
  if (b) L.push(`Content-Length: ${utf8Length(body)}`);
  return L.join('\n') + '\n\n' + body;
}

// ---------- R httr ----------
export function httr(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['library(httr)', ''];
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) L.push(`headers = c(\n${hdrs.map((h) => `${t}${rStr(h.key)} = ${rStr(h.value)}`).join(',\n')}\n)`, '');
  const args = [rStr(r.method), rStr(r.url)];
  if (b?.mode === 'raw') { L.push(`body = ${rStr(b.raw)};`, ''); args.push('body = body'); }
  else if (b?.mode === 'urlencoded') { L.push(`body = list(\n${b.urlencoded.map((p) => `${t}${rStr(p.key)} = ${rStr(p.value)}`).join(',\n')}\n)`, ''); args.push('body = body', "encode = 'form'"); }
  else if (b?.mode === 'formdata') {
    L.push(`body = list(\n${b.formdata.map((p) => `${t}${rStr(p.key)} = ${p.type === 'file' ? `upload_file(${rStr(p.src)})` : rStr(p.value)}`).join(',\n')}\n)`, '');
    args.push('body = body', "encode = 'multipart'");
  } else if (b?.mode === 'file') args.push(`body = upload_file(${rStr(b.file.src)})`);
  if (hdrs.length) args.push('add_headers(headers)');
  if (r.timeout) args.push(`timeout(${r.timeout / 1000})`);
  if (!r.followRedirect) args.push('config(followlocation = 0L)');
  L.push(`res <- VERB(${args.join(', ')})`, '', "cat(content(res, 'text'))");
  return L.join('\n');
}

// ---------- R RCurl ----------
export function rcurl(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['library(RCurl)'];
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  const opts = [];
  if (hdrs.length) L.push(`headers = c(\n${hdrs.map((h) => `${t}${rStr(h.key)} = ${rStr(h.value)}`).join(',\n')}\n)`);
  if (r.timeout) opts.push(`timeout.ms = ${r.timeout}`);
  opts.push(`followlocation = ${r.followRedirect ? 'TRUE' : 'FALSE'}`);
  const optStr = `.opts=list(${opts.join(', ')})`;
  const hdrArg = hdrs.length ? ', .opts=list(httpheader = headers, ' + opts.join(', ') + ')' : `, ${optStr}`;
  if (b?.mode === 'urlencoded' || b?.mode === 'formdata') {
    const params = b.mode === 'urlencoded' ? b.urlencoded.map((p) => `${t}${rStr(p.key)} = ${rStr(p.value)}`)
      : b.formdata.map((p) => `${t}${rStr(p.key)} = ${p.type === 'file' ? `fileUpload(${rStr(p.src)})` : rStr(p.value)}`);
    L.push(`params = c(\n${params.join(',\n')}\n)`);
    L.push(`res <- postForm(${rStr(r.url)}, .params = params${hdrArg}, style = ${b.mode === 'urlencoded' ? "'post'" : "'httppost'"}${r.method !== 'POST' ? `, customrequest = ${rStr(r.method)}` : ''})`);
  } else if (b) {
    const data = b.mode === 'raw' ? rStr(b.raw) : `readBin(${rStr(b.file.src)}, 'raw', file.info(${rStr(b.file.src)})$size)`;
    L.push(`params = ${data}`);
    L.push(`res <- httpPOST(${rStr(r.url)}, postfields = params, customrequest = ${rStr(r.method)}${hdrs.length ? ', httpheader = headers' : ''}${opts.length ? ', ' + opts.join(', ') : ''})`);
  } else if (r.method === 'GET') L.push(`res <- getURL(${rStr(r.url)}${hdrArg})`);
  else L.push(`res <- httpGET(${rStr(r.url)}, customrequest = ${rStr(r.method)}${hdrs.length ? ', httpheader = headers' : ''}${opts.length ? ', ' + opts.join(', ') : ''})`);
  L.push('cat(res)');
  return L.join('\n');
}

// ---------- OCaml Cohttp ----------
export function ocaml(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['open Lwt', 'open Cohttp', 'open Cohttp_lwt_unix', ''];
  let headers = r.headers.slice();
  let bodyStr = null;
  if (b?.mode === 'raw') bodyStr = ocamlStr(b.raw);
  else if (b?.mode === 'urlencoded') bodyStr = ocamlStr(urlencodedString(b.urlencoded));
  else if (b?.mode === 'file') bodyStr = `(In_channel.with_open_bin ${ocamlStr(b.file.src)} In_channel.input_all)`;
  else if (b?.mode === 'formdata') {
    headers = headers.concat([{ key: 'Content-Type', value: `multipart/form-data; boundary=${BOUNDARY}` }]);
    const parts = b.formdata.map((p) => (p.type === 'file'
      ? `${ocamlStr(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.key}"; filename="${baseName(p.src)}"\r\nContent-Type: ${p.contentType || guessMime(p.src)}\r\n\r\n`)} ^ (In_channel.with_open_bin ${ocamlStr(p.src)} In_channel.input_all) ^ "\\r\\n"`
      : ocamlStr(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.key}"\r\n${p.contentType ? `Content-Type: ${p.contentType}\r\n` : ''}\r\n${p.value}\r\n`)));
    parts.push(ocamlStr(`--${BOUNDARY}--\r\n`));
    bodyStr = '(' + parts.join(`\n${t}${t}^ `) + ')';
  }
  L.push(`let postData = ref ${bodyStr ?? '""'};;`, '');
  L.push('let reqBody = ');
  L.push(`${t}let uri = Uri.of_string ${ocamlStr(r.url)} in`);
  if (headers.length) {
    L.push(`${t}let headers = Header.init ()`);
    headers.forEach((h) => L.push(`${t}${t}|> fun h -> Header.add h ${ocamlStr(h.key)} ${ocamlStr(h.value)}`));
    L[L.length - 1] += ' in';
  }
  if (b) L.push(`${t}let body = Cohttp_lwt.Body.of_string !postData in`, '');
  const meth = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'PATCH', 'OPTIONS', 'TRACE', 'CONNECT'].includes(r.method) ? '`' + r.method : `(Code.method_of_string ${ocamlStr(r.method)})`;
  L.push(`${t}Client.call ${headers.length ? '~headers ' : ''}${b ? '~body ' : ''}${meth} uri >>= fun (_resp, body) ->`);
  L.push(`${t}body |> Cohttp_lwt.Body.to_string >|= fun body -> body`, '');
  L.push('let () =', `${t}let respBody = Lwt_main.run reqBody in`, `${t}print_endline (respBody)`);
  return L.join('\n');
}

// ---------- Dart http ----------
export function dartHttp(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) L.push(`var headers = {\n${hdrs.map((h) => `${t}${dartStr(h.key)}: ${dartStr(h.value)}`).join(',\n')}\n};`);
  const uri = `Uri.parse(${dartStr(r.url)})`;
  if (b?.mode === 'formdata') {
    L.push(`var request = http.MultipartRequest(${dartStr(r.method)}, ${uri});`);
    const text = b.formdata.filter((p) => p.type !== 'file');
    if (text.length) L.push(`request.fields.addAll({\n${text.map((p) => `${t}${dartStr(p.key)}: ${dartStr(p.value)}`).join(',\n')}\n});`);
    for (const p of b.formdata.filter((x) => x.type === 'file')) L.push(`request.files.add(await http.MultipartFile.fromPath(${dartStr(p.key)}, ${dartStr(p.src)}));`);
  } else {
    L.push(`var request = http.Request(${dartStr(r.method)}, ${uri});`);
    if (b?.mode === 'raw') L.push(`request.body = ${dartStr(b.raw)};`);
    else if (b?.mode === 'urlencoded') L.push(`request.bodyFields = {\n${b.urlencoded.map((p) => `${t}${dartStr(p.key)}: ${dartStr(p.value)}`).join(',\n')}\n};`);
    else if (b?.mode === 'file') L.push(`request.bodyBytes = await File(${dartStr(b.file.src)}).readAsBytes();`);
  }
  if (hdrs.length) L.push('request.headers.addAll(headers);');
  L.push('', `http.StreamedResponse response = await request.send()${r.timeout ? `.timeout(const Duration(milliseconds: ${r.timeout}))` : ''};`, '');
  L.push('if (response.statusCode == 200) {', `${t}print(await response.stream.bytesToString());`, '}', 'else {', `${t}print(response.reasonPhrase);`, '}');
  return L.join('\n');
}

// ---------- Dart dio ----------
export function dio(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) L.push(`var headers = {\n${hdrs.map((h) => `${t}${dartStr(h.key)}: ${dartStr(h.value)}`).join(',\n')}\n};`);
  let data = null;
  if (b?.mode === 'raw') { L.push(`var data = ${dartStr(b.raw)};`); data = 'data'; }
  else if (b?.mode === 'urlencoded') { L.push(`var data = {\n${b.urlencoded.map((p) => `${t}${dartStr(p.key)}: ${dartStr(p.value)}`).join(',\n')}\n};`); data = 'data'; }
  else if (b?.mode === 'formdata') {
    L.push(`var data = FormData.fromMap({\n${b.formdata.map((p) => `${t}${dartStr(p.key)}: ${p.type === 'file' ? `[await MultipartFile.fromFile(${dartStr(p.src)}, filename: ${dartStr(baseName(p.src))})]` : dartStr(p.value)}`).join(',\n')}\n});`);
    data = 'data';
  } else if (b?.mode === 'file') { L.push(`var data = await File(${dartStr(b.file.src)}).readAsBytes();`); data = 'data'; }
  L.push('', 'var dio = Dio();');
  const opt = [`${t}method: ${dartStr(r.method)},`];
  if (hdrs.length) opt.push(`${t}headers: headers,`);
  if (b?.mode === 'urlencoded') opt.push(`${t}contentType: Headers.formUrlEncodedContentType,`);
  if (!r.followRedirect) opt.push(`${t}followRedirects: false,`);
  if (r.timeout) opt.push(`${t}receiveTimeout: const Duration(milliseconds: ${r.timeout}),`, `${t}sendTimeout: const Duration(milliseconds: ${r.timeout}),`);
  L.push('var response = await dio.request(', `${t}${dartStr(r.url)},`, `${t}options: Options(`, opt.map((x) => t + x).join('\n'), `${t}),`);
  if (data) L.push(`${t}data: ${data},`);
  L.push(');', '', 'if (response.statusCode == 200) {', `${t}print(json.encode(response.data));`, '}', 'else {', `${t}print(response.statusMessage);`, '}');
  return L.join('\n');
}
