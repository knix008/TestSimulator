// Code snippets for a Resolved request (dev/DATA-MODEL.md), covering the common languages and libraries.
//   LANGUAGES                                  → [{ id, label, variants: [{ id, label }], syntax, options }]
//   generate(resolved, languageId, variantId, options) → string
import { prepare } from './util.js';
import * as sh from './shell.js';
import * as js from './javascript.js';
import * as py from './python.js';
import * as gol from './go.js';
import * as jvm from './jvm.js';
import * as php from './php.js';
import * as misc from './misc.js';
import * as nat from './native.js';

// [languageId, label, syntax, [[variantId, label, generator, options]]]
const TABLE = [
  ['c', 'C', 'c', [['libcurl', 'libcurl', nat.libcurl, nat.libcurlOptions]]],
  ['csharp', 'C#', 'csharp', [['httpclient', 'HttpClient', jvm.httpClientCs, jvm.httpClientCsOptions], ['restsharp', 'RestSharp', jvm.restsharp, jvm.restsharpOptions]]],
  ['curl', 'cURL', 'shell', [['curl', 'cURL', sh.curl, sh.curlOptions]]],
  ['dart', 'Dart', 'dart', [['http', 'http', misc.dartHttp, misc.dartHttpOptions], ['dio', 'dio', misc.dio, misc.dioOptions]]],
  ['go', 'Go', 'go', [['native', 'Native', gol.go, gol.goOptions]]],
  ['http', 'HTTP', 'http', [['http', 'HTTP', misc.http, misc.httpOptions]]],
  ['java', 'Java', 'java', [['okhttp', 'OkHttp', jvm.okhttp, jvm.okhttpOptions], ['unirest', 'Unirest', jvm.unirestJava, jvm.unirestJavaOptions]]],
  ['javascript', 'JavaScript', 'javascript', [['fetch', 'Fetch', js.fetchGen, js.fetchOptions], ['jquery', 'jQuery', js.jquery, js.jqueryOptions], ['xhr', 'XHR', js.xhr, js.xhrOptions]]],
  ['kotlin', 'Kotlin', 'kotlin', [['okhttp', 'OkHttp', jvm.kotlin, jvm.kotlinOptions]]],
  ['nodejs', 'NodeJs', 'javascript', [['axios', 'Axios', js.axios, js.axiosOptions], ['native', 'Native', js.nodeNative, js.nodeNativeOptions],
    ['request', 'Request', js.request, js.requestOptions], ['unirest', 'Unirest', js.unirest, js.unirestOptions]]],
  ['objectivec', 'Objective-C', 'objectivec', [['nsurlsession', 'NSURLSession', nat.objc, nat.objcOptions]]],
  ['ocaml', 'OCaml', 'ocaml', [['cohttp', 'Cohttp', misc.ocaml, misc.ocamlOptions]]],
  ['php', 'PHP', 'php', [['curl', 'cURL', php.phpCurl, php.phpCurlOptions], ['guzzle', 'Guzzle', php.guzzle, php.guzzleOptions],
    ['http_request2', 'HTTP_Request2', php.httpRequest2, php.httpRequest2Options], ['pecl_http', 'pecl_http', php.peclHttp, php.peclHttpOptions]]],
  ['powershell', 'PowerShell', 'powershell', [['restmethod', 'Invoke-RestMethod', misc.powershell, misc.powershellOptions]]],
  ['python', 'Python', 'python', [['http.client', 'http.client', py.httpClient, py.httpClientOptions], ['requests', 'Requests', py.requests, py.requestsOptions]]],
  ['r', 'R', 'r', [['httr', 'httr', misc.httr, misc.httrOptions], ['rcurl', 'RCurl', misc.rcurl, misc.rcurlOptions]]],
  ['ruby', 'Ruby', 'ruby', [['net_http', 'Net::HTTP', misc.ruby, misc.rubyOptions]]],
  ['rust', 'Rust', 'rust', [['reqwest', 'reqwest', nat.rust, nat.rustOptions]]],
  ['shell', 'Shell', 'shell', [['httpie', 'Httpie', sh.httpie, sh.httpieOptions], ['wget', 'wget', sh.wget, sh.wgetOptions]]],
  ['swift', 'Swift', 'swift', [['urlsession', 'URLSession', nat.swift, nat.swiftOptions]]],
];

const GEN = new Map();
for (const [id, , , variants] of TABLE) for (const [vid, , fn, opts] of variants) GEN.set(`${id}/${vid}`, { fn, opts });

/**
 * Languages and their variants. `options` is the option list of the first variant (options are shown per
 * language); each variant's own list is also on the variant as `options`.
 */
export const LANGUAGES = TABLE.map(([id, label, syntax, variants]) => ({
  id, label, syntax,
  variants: variants.map(([vid, vlabel, , opts]) => ({ id: vid, label: vlabel, options: opts })),
  options: variants[0][3],
}));

/** Option list for a language / variant. */
export function getOptions(languageId, variantId) {
  const lang = LANGUAGES.find((l) => l.id === languageId);
  if (!lang) return [];
  return (lang.variants.find((v) => v.id === variantId) || lang.variants[0]).options;
}

/** Generate a snippet. Unknown option ids are ignored; missing ones take their defaults. */
export function generate(resolved, languageId, variantId, options = {}) {
  const lang = LANGUAGES.find((l) => l.id === languageId);
  if (!lang) throw new Error(`Unknown language: ${languageId}`);
  const vid = variantId && lang.variants.some((v) => v.id === variantId) ? variantId : lang.variants[0].id;
  const g = GEN.get(`${languageId}/${vid}`);
  const o = {};
  for (const def of g.opts) o[def.id] = def.default;
  for (const [k, v] of Object.entries(options || {})) if (v !== undefined && v !== null) o[k] = v;
  if (languageId === 'curl' && options?.requestTimeout != null && options.requestTimeoutInSeconds == null) o.requestTimeoutInSeconds = Math.ceil(Number(options.requestTimeout) / 1000) || 0;
  const r = prepare(resolved, { ...o, requestTimeout: o.requestTimeout ?? 0, followRedirect: o.followRedirect ?? resolved?.options?.followRedirects ?? true });
  return g.fn(r, o);
}

/** Convenience: cURL command for a Resolved request (used by "Copy as cURL"). */
export function toCurl(resolved, options = {}) {
  return generate(resolved, 'curl', 'curl', options);
}
