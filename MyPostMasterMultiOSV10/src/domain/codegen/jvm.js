// Java (OkHttp, Unirest), Kotlin (OkHttp), C# (HttpClient, RestSharp).
import { javaStr, ktStr, csStr, baseName, commonOptions, urlencodedString, guessMime } from './util.js';

const I = (o, d = 2) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? d)));
const BOILER = { id: 'includeBoilerplate', label: 'Include class boilerplate', type: 'boolean', default: false };
export const okhttpOptions = commonOptions(2, [BOILER]);
export const unirestJavaOptions = commonOptions(2, [BOILER]);
export const kotlinOptions = commonOptions(2, [BOILER]);
export const httpClientCsOptions = commonOptions(2, [BOILER]);
export const restsharpOptions = commonOptions(2, [BOILER]);

const NO_BODY = new Set(['GET', 'HEAD']);

// ---------- Java OkHttp ----------
export function okhttp(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  const cb = ['OkHttpClient client = new OkHttpClient().newBuilder()'];
  if (r.timeout) cb.push(`${t}.callTimeout(${r.timeout}, java.util.concurrent.TimeUnit.MILLISECONDS)`);
  if (!r.followRedirect) cb.push(`${t}.followRedirects(false)`, `${t}.followSslRedirects(false)`);
  cb.push(`${t}.build();`);
  L.push(...cb);
  const ct = r.contentType;
  let bodyExpr = NO_BODY.has(r.method) ? 'null' : 'RequestBody.create(new byte[0], null)';
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    L.push(`MediaType mediaType = MediaType.parse(${javaStr(ct || 'text/plain')});`);
    L.push(`RequestBody body = RequestBody.create(${javaStr(text)}.getBytes(java.nio.charset.StandardCharsets.UTF_8), mediaType);`);
    bodyExpr = 'body';
  } else if (b?.mode === 'file') {
    L.push(`MediaType mediaType = MediaType.parse(${javaStr(ct || 'application/octet-stream')});`);
    L.push(`RequestBody body = RequestBody.create(new File(${javaStr(b.file.src)}), mediaType);`);
    bodyExpr = 'body';
  } else if (b?.mode === 'formdata') {
    L.push('RequestBody body = new MultipartBody.Builder().setType(MultipartBody.FORM)');
    for (const p of b.formdata) {
      if (p.type === 'file') L.push(`${t}.addFormDataPart(${javaStr(p.key)}, ${javaStr(baseName(p.src))},`, `${t}${t}RequestBody.create(new File(${javaStr(p.src)}), MediaType.parse(${javaStr(p.contentType || guessMime(p.src))})))`);
      else L.push(`${t}.addFormDataPart(${javaStr(p.key)}, ${javaStr(p.value)})`);
    }
    L.push(`${t}.build();`);
    bodyExpr = 'body';
  }
  L.push('Request request = new Request.Builder()', `${t}.url(${javaStr(r.url)})`, `${t}.method(${javaStr(r.method)}, ${bodyExpr})`);
  for (const h of r.headers) L.push(`${t}.addHeader(${javaStr(h.key)}, ${javaStr(h.value)})`);
  L.push(`${t}.build();`, 'Response response = client.newCall(request).execute();', 'System.out.println(response.body().string());');
  if (!o.includeBoilerplate) return L.join('\n');
  return ['import java.io.*;', 'import okhttp3.*;', '', 'public class Main {', `${t}public static void main(String[] args) throws IOException {`, L.map((l) => t + t + l).join('\n'), `${t}}`, '}'].join('\n');
}

// ---------- Java Unirest ----------
export function unirestJava(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  if (r.timeout) L.push(`Unirest.config().socketTimeout(${r.timeout}).connectTimeout(${r.timeout});`);
  if (!r.followRedirect) L.push('Unirest.config().followRedirects(false);');
  const m = r.method.toLowerCase();
  const std = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
  L.push(`HttpResponse<String> response = ${std.includes(m) ? `Unirest.${m}(${javaStr(r.url)})` : `Unirest.request(${javaStr(r.method)}, ${javaStr(r.url)})`}`);
  for (const h of r.headers) {
    if (b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type') continue;
    L.push(`${t}.header(${javaStr(h.key)}, ${javaStr(h.value)})`);
  }
  if (b?.mode === 'raw') L.push(`${t}.body(${javaStr(b.raw)})`);
  else if (b?.mode === 'urlencoded') for (const p of b.urlencoded) L.push(`${t}.field(${javaStr(p.key)}, ${javaStr(p.value)})`);
  else if (b?.mode === 'formdata') {
    L.push(`${t}.multiPartContent()`);
    for (const p of b.formdata) L.push(p.type === 'file' ? `${t}.field(${javaStr(p.key)}, new File(${javaStr(p.src)}))` : `${t}.field(${javaStr(p.key)}, ${javaStr(p.value)})`);
  } else if (b?.mode === 'file') L.push(`${t}.body(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(${javaStr(b.file.src)})))`);
  L.push(`${t}.asString();`, 'System.out.println(response.getBody());');
  if (!o.includeBoilerplate) return L.join('\n');
  return ['import java.io.*;', 'import kong.unirest.*;', '', 'public class Main {', `${t}public static void main(String[] args) throws Exception {`, L.map((l) => t + t + l).join('\n'), `${t}}`, '}'].join('\n');
}

// ---------- Kotlin OkHttp ----------
export function kotlin(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  const cb = ['val client = OkHttpClient.Builder()'];
  if (r.timeout) cb.push(`${t}.callTimeout(${r.timeout}, java.util.concurrent.TimeUnit.MILLISECONDS)`);
  if (!r.followRedirect) cb.push(`${t}.followRedirects(false)`, `${t}.followSslRedirects(false)`);
  cb.push(`${t}.build()`);
  L.push(...cb);
  const ct = r.contentType;
  let bodyExpr = NO_BODY.has(r.method) ? 'null' : 'ByteArray(0).toRequestBody(null)';
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    L.push(`val mediaType = ${ktStr(ct || 'text/plain')}.toMediaType()`, `val body = ${ktStr(text)}.toRequestBody(mediaType)`);
    bodyExpr = 'body';
  } else if (b?.mode === 'file') {
    L.push(`val mediaType = ${ktStr(ct || 'application/octet-stream')}.toMediaType()`, `val body = File(${ktStr(b.file.src)}).asRequestBody(mediaType)`);
    bodyExpr = 'body';
  } else if (b?.mode === 'formdata') {
    L.push('val body = MultipartBody.Builder().setType(MultipartBody.FORM)');
    for (const p of b.formdata) {
      if (p.type === 'file') L.push(`${t}.addFormDataPart(${ktStr(p.key)}, ${ktStr(baseName(p.src))},`, `${t}${t}File(${ktStr(p.src)}).asRequestBody(${ktStr(p.contentType || guessMime(p.src))}.toMediaType()))`);
      else L.push(`${t}.addFormDataPart(${ktStr(p.key)}, ${ktStr(p.value)})`);
    }
    L.push(`${t}.build()`);
    bodyExpr = 'body';
  }
  L.push('val request = Request.Builder()', `${t}.url(${ktStr(r.url)})`, `${t}.method(${ktStr(r.method)}, ${bodyExpr})`);
  for (const h of r.headers) L.push(`${t}.addHeader(${ktStr(h.key)}, ${ktStr(h.value)})`);
  L.push(`${t}.build()`, 'val response = client.newCall(request).execute()', 'println(response.body!!.string())');
  if (!o.includeBoilerplate) return L.join('\n');
  return ['import java.io.File', 'import okhttp3.*', 'import okhttp3.MediaType.Companion.toMediaType', 'import okhttp3.RequestBody.Companion.toRequestBody',
    'import okhttp3.RequestBody.Companion.asRequestBody', '', 'fun main() {', L.map((l) => t + l).join('\n'), '}'].join('\n');
}

// ---------- C# HttpClient ----------
const CONTENT_HEADERS = new Set(['content-type', 'content-length', 'content-language', 'content-encoding', 'content-location', 'content-md5', 'content-range', 'content-disposition', 'expires', 'last-modified', 'allow']);

export function httpClientCs(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  if (!r.followRedirect) L.push('var handler = new HttpClientHandler { AllowAutoRedirect = false };', 'var client = new HttpClient(handler);');
  else L.push('var client = new HttpClient();');
  if (r.timeout) L.push(`client.Timeout = TimeSpan.FromMilliseconds(${r.timeout});`);
  L.push(`var request = new HttpRequestMessage(new HttpMethod(${csStr(r.method)}), ${csStr(r.url)});`);
  const contentHeaders = [];
  for (const h of r.headers) {
    if (b && CONTENT_HEADERS.has(h.key.toLowerCase())) { contentHeaders.push(h); continue; }
    L.push(`request.Headers.TryAddWithoutValidation(${csStr(h.key)}, ${csStr(h.value)});`);
  }
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    L.push(`var content = new StringContent(${csStr(text)}, System.Text.Encoding.UTF8);`);
  } else if (b?.mode === 'file') {
    L.push(`var content = new StreamContent(File.OpenRead(${csStr(b.file.src)}));`);
  } else if (b?.mode === 'formdata') {
    L.push('var content = new MultipartFormDataContent();');
    for (const p of b.formdata) {
      if (p.type === 'file') {
        L.push(`{`, `${t}var fileContent = new StreamContent(File.OpenRead(${csStr(p.src)}));`);
        L.push(`${t}fileContent.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse(${csStr(p.contentType || guessMime(p.src))});`);
        L.push(`${t}content.Add(fileContent, ${csStr(p.key)}, Path.GetFileName(${csStr(p.src)}));`, '}');
      } else if (p.contentType) {
        L.push(`{`, `${t}var part = new StringContent(${csStr(p.value)}, System.Text.Encoding.UTF8);`, `${t}part.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse(${csStr(p.contentType)});`, `${t}content.Add(part, ${csStr(p.key)});`, '}');
      } else L.push(`content.Add(new StringContent(${csStr(p.value)}), ${csStr(p.key)});`);
    }
  }
  if (b) {
    if (b.mode !== 'formdata') L.push('content.Headers.ContentType = null;');
    for (const h of contentHeaders) {
      if (h.key.toLowerCase() === 'content-type') L.push(`content.Headers.ContentType = System.Net.Http.Headers.MediaTypeHeaderValue.Parse(${csStr(h.value)});`);
      else L.push(`content.Headers.TryAddWithoutValidation(${csStr(h.key)}, ${csStr(h.value)});`);
    }
    L.push('request.Content = content;');
  }
  L.push('var response = await client.SendAsync(request);', 'response.EnsureSuccessStatusCode();', 'Console.WriteLine(await response.Content.ReadAsStringAsync());');
  const usings = ['using System;', 'using System.IO;', 'using System.Net.Http;', 'using System.Threading.Tasks;'];
  if (!o.includeBoilerplate) return usings.join('\n') + '\n\n' + L.join('\n');
  return [...usings, '', 'class Program', '{', `${t}static async Task Main(string[] args)`, `${t}{`, L.map((l) => t + t + l).join('\n'), `${t}}`, '}'].join('\n');
}

// ---------- C# RestSharp (v110+) ----------
const RS_METHODS = { GET: 'Get', POST: 'Post', PUT: 'Put', PATCH: 'Patch', DELETE: 'Delete', HEAD: 'Head', OPTIONS: 'Options', MERGE: 'Merge', COPY: 'Copy', SEARCH: 'Search' };

export function restsharp(r, o) {
  const t = I(o);
  const b = r.body;
  const L = [];
  const opts = [`${t}Timeout = ${r.timeout ? `TimeSpan.FromMilliseconds(${r.timeout})` : 'System.Threading.Timeout.InfiniteTimeSpan'},`];
  if (!r.followRedirect) opts.push(`${t}FollowRedirects = false,`);
  L.push(`var options = new RestClientOptions(${csStr(r.url)})`, '{', ...opts, '};', 'var client = new RestClient(options);');
  const m = RS_METHODS[r.method];
  if (!m) L.push(`// RestSharp has no Method.${r.method}; use HttpClient for this method (Method.Get is a placeholder).`);
  L.push(`var request = new RestRequest("", Method.${m || 'Get'});`);
  for (const h of r.headers) {
    if (b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type') continue;
    L.push(`request.AddHeader(${csStr(h.key)}, ${csStr(h.value)});`);
  }
  if (b?.mode === 'raw') {
    L.push(`var body = ${csStr(b.raw)};`, `request.AddStringBody(body, ${csStr(r.contentType || 'text/plain')});`);
  } else if (b?.mode === 'urlencoded') for (const p of b.urlencoded) L.push(`request.AddParameter(${csStr(p.key)}, ${csStr(p.value)});`);
  else if (b?.mode === 'formdata') {
    L.push('request.AlwaysMultipartFormData = true;');
    for (const p of b.formdata) L.push(p.type === 'file' ? `request.AddFile(${csStr(p.key)}, ${csStr(p.src)});` : `request.AddParameter(${csStr(p.key)}, ${csStr(p.value)});`);
  } else if (b?.mode === 'file') L.push(`request.AddParameter(${csStr(r.contentType || 'application/octet-stream')}, File.ReadAllBytes(${csStr(b.file.src)}), ParameterType.RequestBody);`);
  L.push('RestResponse response = await client.ExecuteAsync(request);', 'Console.WriteLine(response.Content);');
  const usings = ['using System;', 'using RestSharp;', 'using System.Threading;', 'using System.Threading.Tasks;'];
  if (!o.includeBoilerplate) return L.join('\n');
  return [...usings, '', 'namespace HelloWorldApplication {', `${t}class HelloWorld {`, `${t}${t}static async Task Main(string[] args) {`, L.map((l) => t + t + t + l).join('\n'), `${t}${t}}`, `${t}}`, '}'].join('\n');
}

