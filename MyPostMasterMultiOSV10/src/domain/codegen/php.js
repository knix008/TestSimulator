// PHP: cURL, Guzzle, HTTP_Request2, pecl_http.
import { phpStr, baseName, commonOptions, urlencodedString, guessMime } from './util.js';

const I = (o) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 2)));
export const phpCurlOptions = commonOptions(2);
export const guzzleOptions = commonOptions(2, [
  { id: 'asyncType', label: 'Set Asynchronous method', type: 'enum', values: ['async', 'sync'], default: 'async' },
  { id: 'includeBoilerplate', label: 'Include boilerplate', type: 'boolean', default: false },
]);
export const httpRequest2Options = commonOptions(2);
export const peclHttpOptions = commonOptions(2, [], { redirect: false });

function arr(pairs, ind, level = 1) {
  if (!pairs.length) return 'array()';
  return 'array(\n' + pairs.map(([k, v]) => `${ind.repeat(level)}${k === null ? '' : phpStr(k) + ' => '}${v}`).join(',\n') + '\n' + ind.repeat(level - 1) + ')';
}

export function phpCurl(r, o) {
  const t = I(o);
  const b = r.body;
  const opts = [['CURLOPT_URL', phpStr(r.url)], ['CURLOPT_RETURNTRANSFER', 'true'], ['CURLOPT_ENCODING', "''"], ['CURLOPT_MAXREDIRS', '10'],
    ['CURLOPT_TIMEOUT_MS', String(r.timeout || 0)], ['CURLOPT_FOLLOWLOCATION', r.followRedirect ? 'true' : 'false'], ['CURLOPT_HTTP_VERSION', 'CURL_HTTP_VERSION_1_1'],
    ['CURLOPT_CUSTOMREQUEST', phpStr(r.method)]];
  if (r.method === 'HEAD') opts.push(['CURLOPT_NOBODY', 'true']);
  if (b?.mode === 'raw') opts.push(['CURLOPT_POSTFIELDS', phpStr(b.raw)]);
  else if (b?.mode === 'urlencoded') opts.push(['CURLOPT_POSTFIELDS', phpStr(urlencodedString(b.urlencoded))]);
  else if (b?.mode === 'file') opts.push(['CURLOPT_POSTFIELDS', `file_get_contents(${phpStr(b.file.src)})`]);
  else if (b?.mode === 'formdata') opts.push(['CURLOPT_POSTFIELDS', arr(b.formdata.map((p) => [p.key, p.type === 'file'
    ? `new CURLFILE(${phpStr(p.src)}${p.contentType ? ', ' + phpStr(p.contentType) : ''})` : phpStr(p.value)]), t, 2)]);
  if (r.headers.length) opts.push(['CURLOPT_HTTPHEADER', arr(r.headers.map((h) => [null, phpStr(`${h.key}: ${h.value}`)]), t, 2)]);
  return ['<?php', '', '$curl = curl_init();', '', 'curl_setopt_array($curl, array(', opts.map(([k, v]) => `${t}${k} => ${v}`).join(',\n'), '));', '',
    '$response = curl_exec($curl);', '', 'curl_close($curl);', 'echo $response;'].join('\n');
}

export function guzzle(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['<?php'];
  if (o.includeBoilerplate) L.push("require_once 'vendor/autoload.php';", '', 'use GuzzleHttp\\Client;', 'use GuzzleHttp\\Psr7\\Request;', '');
  L.push('$client = new Client();');
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  L.push(`$headers = ${arr(hdrs.map((h) => [h.key, phpStr(h.value)]), t)};`);
  const reqOpts = [];
  if (r.timeout) reqOpts.push(['timeout', String(r.timeout / 1000)]);
  if (!r.followRedirect) reqOpts.push(['allow_redirects', 'false']);
  let bodyArg = '';
  if (b?.mode === 'raw') { L.push(`$body = ${phpStr(b.raw)};`); bodyArg = ', $body'; }
  else if (b?.mode === 'urlencoded') reqOpts.unshift(['form_params', arr(b.urlencoded.map((p) => [p.key, phpStr(p.value)]), t, 2)]);
  else if (b?.mode === 'file') { L.push(`$body = file_get_contents(${phpStr(b.file.src)});`); bodyArg = ', $body'; }
  else if (b?.mode === 'formdata') reqOpts.unshift(['multipart', arr(b.formdata.map((p) => [null, arr(p.type === 'file'
    ? [['name', phpStr(p.key)], ['contents', `GuzzleHttp\\Psr7\\Utils::tryFopen(${phpStr(p.src)}, 'r')`], ['filename', phpStr(baseName(p.src))], ['headers', arr([['Content-Type', phpStr(p.contentType || guessMime(p.src))]], t, 4)]]
    : [['name', phpStr(p.key)], ['contents', phpStr(p.value)]], t, 3)]), t, 2)]);
  L.push(`$request = new Request(${phpStr(r.method)}, ${phpStr(r.url)}, $headers${bodyArg});`);
  const optStr = reqOpts.length ? ', ' + arr(reqOpts, t) : '';
  if (o.asyncType === 'sync') L.push(`$res = $client->send($request${optStr});`, 'echo $res->getBody();');
  else L.push(`$res = $client->sendAsync($request${optStr})->wait();`, 'echo $res->getBody();');
  return L.join('\n');
}

export function httpRequest2(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['<?php', "require_once 'HTTP/Request2.php';", '$request = new HTTP_Request2();', `$request->setUrl(${phpStr(r.url)});`];
  const std = { GET: 'METHOD_GET', POST: 'METHOD_POST', PUT: 'METHOD_PUT', DELETE: 'METHOD_DELETE', HEAD: 'METHOD_HEAD', OPTIONS: 'METHOD_OPTIONS', TRACE: 'METHOD_TRACE', CONNECT: 'METHOD_CONNECT' };
  L.push(`$request->setMethod(${std[r.method] ? 'HTTP_Request2::' + std[r.method] : phpStr(r.method)});`);
  const cfg = [['follow_redirects', r.followRedirect ? 'TRUE' : 'FALSE']];
  if (r.timeout) cfg.push(['timeout', String(Math.ceil(r.timeout / 1000))]);
  L.push(`$request->setConfig(${arr(cfg, t)});`);
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) L.push(`$request->setHeader(${arr(hdrs.map((h) => [h.key, phpStr(h.value)]), t)});`);
  if (b?.mode === 'raw') L.push(`$request->setBody(${phpStr(b.raw)});`);
  else if (b?.mode === 'urlencoded') L.push(`$request->addPostParameter(${arr(b.urlencoded.map((p) => [p.key, phpStr(p.value)]), t)});`);
  else if (b?.mode === 'file') L.push(`$request->setBody(file_get_contents(${phpStr(b.file.src)}));`);
  else if (b?.mode === 'formdata') {
    const text = b.formdata.filter((p) => p.type !== 'file');
    if (text.length) L.push(`$request->addPostParameter(${arr(text.map((p) => [p.key, phpStr(p.value)]), t)});`);
    for (const p of b.formdata.filter((x) => x.type === 'file')) L.push(`$request->addUpload(${phpStr(p.key)}, ${phpStr(p.src)}, ${phpStr(baseName(p.src))}, ${phpStr(p.contentType || '<Content-Type Header>')});`);
  }
  L.push('try {', `${t}$response = $request->send();`, `${t}if ($response->getStatus() == 200) {`, `${t}${t}echo $response->getBody();`, `${t}}`, `${t}else {`,
    `${t}${t}echo 'Unexpected HTTP status: ' . $response->getStatus() . ' ' .`, `${t}${t}$response->getReasonPhrase();`, `${t}}`, '}', 'catch(HTTP_Request2_Exception $e) {', `${t}echo 'Error: ' . $e->getMessage();`, '}');
  return L.join('\n');
}

export function peclHttp(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['<?php', '$client = new http\\Client;', '$request = new http\\Client\\Request;'];
  L.push(`$request->setRequestUrl(${phpStr(r.url)});`, `$request->setRequestMethod(${phpStr(r.method)});`);
  if (b) {
    L.push('$body = new http\\Message\\Body;');
    if (b.mode === 'raw') L.push(`$body->append(${phpStr(b.raw)});`);
    else if (b.mode === 'urlencoded') L.push(`$body->append(new http\\QueryString(${arr(b.urlencoded.map((p) => [p.key, phpStr(p.value)]), t)}));`);
    else if (b.mode === 'file') L.push(`$body->append(file_get_contents(${phpStr(b.file.src)}));`);
    else if (b.mode === 'formdata') {
      const text = b.formdata.filter((p) => p.type !== 'file');
      const files = b.formdata.filter((p) => p.type === 'file');
      L.push(`$body->addForm(${arr(text.map((p) => [p.key, phpStr(p.value)]), t)}, ${files.length ? arr(files.map((p) => [null, arr([['name', phpStr(p.key)], ['type', phpStr(p.contentType || guessMime(p.src))], ['file', phpStr(p.src)], ['data', 'null']], t, 2)]), t) : 'NULL'});`);
    }
    L.push('$request->setBody($body);');
  }
  const opts = [];
  if (r.timeout) opts.push(['timeout', String(r.timeout / 1000)]);
  if (opts.length) L.push(`$request->setOptions(${arr(opts, t)});`);
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) L.push(`$request->setHeaders(${arr(hdrs.map((h) => [h.key, phpStr(h.value)]), t)});`);
  L.push('$client->enqueue($request)->send();', '$response = $client->getResponse();', 'echo $response->getBody();');
  return L.join('\n');
}
