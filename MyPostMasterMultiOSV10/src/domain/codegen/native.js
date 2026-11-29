// C libcurl, Objective-C NSURLSession, Swift URLSession, Rust reqwest.
import { cStr, swiftStr, rustStr, baseName, BOUNDARY, commonOptions, urlencodedString, guessMime } from './util.js';

const I = (o, d = 2) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? d)));
export const libcurlOptions = commonOptions(2, [
  { id: 'includeBoilerplate', label: 'Include boilerplate', type: 'boolean', default: false },
  { id: 'protocol', label: 'Protocol', type: 'enum', values: ['https', 'http'], default: 'https' },
  { id: 'useMimeType', label: 'Use curl_mime', type: 'boolean', default: true },
]);
export const objcOptions = commonOptions(2, [], { redirect: false });
export const swiftOptions = commonOptions(2, [], { redirect: false });
export const rustOptions = commonOptions(4);

// ---------- C libcurl ----------
export function libcurl(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['CURL *curl;', 'CURLcode res;', 'curl = curl_easy_init();', 'if(curl) {'];
  const S = [];
  S.push(`curl_easy_setopt(curl, CURLOPT_CUSTOMREQUEST, ${cStr(r.method)});`);
  if (r.method === 'HEAD') S.push('curl_easy_setopt(curl, CURLOPT_NOBODY, 1L);');
  S.push(`curl_easy_setopt(curl, CURLOPT_URL, ${cStr(r.url)});`);
  S.push(`curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, ${r.followRedirect ? '1L' : '0L'});`);
  S.push(`curl_easy_setopt(curl, CURLOPT_DEFAULT_PROTOCOL, ${cStr(o.protocol || r.u.scheme || 'https')});`);
  if (r.timeout) S.push(`curl_easy_setopt(curl, CURLOPT_TIMEOUT_MS, ${r.timeout}L);`);
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) {
    S.push('struct curl_slist *headers = NULL;');
    for (const h of hdrs) S.push(`headers = curl_slist_append(headers, ${cStr(h.value === '' ? `${h.key};` : `${h.key}: ${h.value}`)});`);
    S.push('curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);');
  }
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    S.push(`const char *data = ${cStr(text)};`, 'curl_easy_setopt(curl, CURLOPT_POSTFIELDS, data);');
  } else if (b?.mode === 'file') {
    S.push(`FILE *fd = fopen(${cStr(b.file.src)}, "rb");`, 'fseek(fd, 0, SEEK_END);', 'long fsize = ftell(fd);', 'rewind(fd);',
      'char *data = malloc(fsize);', 'fread(data, 1, fsize, fd);', 'fclose(fd);',
      'curl_easy_setopt(curl, CURLOPT_POSTFIELDS, data);', 'curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, fsize);');
  } else if (b?.mode === 'formdata') {
    S.push('curl_mime *mime;', 'curl_mimepart *part;', 'mime = curl_mime_init(curl);');
    for (const p of b.formdata) {
      S.push('part = curl_mime_addpart(mime);', `curl_mime_name(part, ${cStr(p.key)});`);
      if (p.type === 'file') S.push(`curl_mime_filedata(part, ${cStr(p.src)});`);
      else S.push(`curl_mime_data(part, ${cStr(p.value)}, CURL_ZERO_TERMINATED);`);
      if (p.contentType) S.push(`curl_mime_type(part, ${cStr(p.contentType)});`);
    }
    S.push('curl_easy_setopt(curl, CURLOPT_MIMEPOST, mime);');
  }
  S.push('res = curl_easy_perform(curl);');
  if (b?.mode === 'formdata') S.push('curl_mime_free(mime);');
  if (b?.mode === 'file') S.push('free(data);');
  if (hdrs.length) S.push('curl_slist_free_all(headers);');
  L.push(...S.map((x) => t + x), '}', 'curl_easy_cleanup(curl);');
  if (!o.includeBoilerplate) return L.join('\n');
  return ['#include <stdio.h>', '#include <stdlib.h>', '#include <string.h>', '#include <curl/curl.h>', '', 'int main(int argc, char *argv[]){', L.map((x) => t + x).join('\n'), `${t}return (int)res;`, '}'].join('\n');
}

// ---------- Objective-C ----------
export function objc(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['#import <Foundation/Foundation.h>', '', 'dispatch_semaphore_t sema = dispatch_semaphore_create(0);', ''];
  L.push(`NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:@${cStr(r.url)}]`,
    `${t}cachePolicy:NSURLRequestUseProtocolCachePolicy`, `${t}timeoutInterval:${r.timeout ? r.timeout / 1000 : 10}.0];`);
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) {
    L.push(`NSDictionary *headers = @{\n${hdrs.map((h) => `${t}@${cStr(h.key)}: @${cStr(h.value)}`).join(',\n')}\n};`, '', '[request setAllHTTPHeaderFields:headers];');
  }
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') {
    const text = b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded);
    L.push(`NSData *postData = [[NSData alloc] initWithData:[@${cStr(text)} dataUsingEncoding:NSUTF8StringEncoding]];`, '[request setHTTPBody:postData];');
  } else if (b?.mode === 'file') {
    L.push(`NSData *postData = [NSData dataWithContentsOfFile:@${cStr(b.file.src)}];`, '[request setHTTPBody:postData];');
  } else if (b?.mode === 'formdata') {
    L.push('NSArray *parameters = @[');
    L.push(b.formdata.map((p) => (p.type === 'file'
      ? `${t}@{ @"name": @${cStr(p.key)}, @"fileName": @${cStr(p.src)}${p.contentType ? `, @"contentType": @${cStr(p.contentType)}` : ''} }`
      : `${t}@{ @"name": @${cStr(p.key)}, @"value": @${cStr(p.value)}${p.contentType ? `, @"contentType": @${cStr(p.contentType)}` : ''} }`)).join(',\n'));
    L.push('];', '', `NSString *boundary = @${cStr(BOUNDARY)};`, 'NSError *error;', 'NSMutableData *body = [NSMutableData data];', '');
    L.push('for (NSDictionary *param in parameters) {',
      `${t}[body appendData:[[NSString stringWithFormat:@"--%@\\r\\n", boundary] dataUsingEncoding:NSUTF8StringEncoding]];`,
      `${t}if (param[@"fileName"]) {`,
      `${t}${t}[body appendData:[[NSString stringWithFormat:@"Content-Disposition:form-data; name=\\"%@\\"; filename=\\"%@\\"\\r\\n", param[@"name"], [param[@"fileName"] lastPathComponent]] dataUsingEncoding:NSUTF8StringEncoding]];`,
      `${t}${t}[body appendData:[[NSString stringWithFormat:@"Content-Type: %@\\r\\n\\r\\n", param[@"contentType"] ?: @"application/octet-stream"] dataUsingEncoding:NSUTF8StringEncoding]];`,
      `${t}${t}NSData *fileData = [NSData dataWithContentsOfFile:param[@"fileName"] options:0 error:&error];`,
      `${t}${t}if (error) { NSLog(@"%@", error); }`,
      `${t}${t}[body appendData:fileData];`,
      `${t}} else {`,
      `${t}${t}[body appendData:[[NSString stringWithFormat:@"Content-Disposition:form-data; name=\\"%@\\"\\r\\n\\r\\n", param[@"name"]] dataUsingEncoding:NSUTF8StringEncoding]];`,
      `${t}${t}[body appendData:[param[@"value"] dataUsingEncoding:NSUTF8StringEncoding]];`,
      `${t}}`,
      `${t}[body appendData:[@"\\r\\n" dataUsingEncoding:NSUTF8StringEncoding]];`, '}',
      '[body appendData:[[NSString stringWithFormat:@"--%@--\\r\\n", boundary] dataUsingEncoding:NSUTF8StringEncoding]];',
      '[request setValue:[NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary] forHTTPHeaderField:@"Content-Type"];',
      '[request setHTTPBody:body];');
  }
  L.push('', `[request setHTTPMethod:@${cStr(r.method)}];`, '');
  L.push('NSURLSession *session = [NSURLSession sharedSession];',
    'NSURLSessionDataTask *dataTask = [session dataTaskWithRequest:request',
    'completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {',
    `${t}if (error) {`, `${t}${t}NSLog(@"%@", error);`, `${t}${t}dispatch_semaphore_signal(sema);`, `${t}} else {`,
    `${t}${t}NSHTTPURLResponse *httpResponse = (NSHTTPURLResponse *) response;`, `${t}${t}NSError *parseError = nil;`,
    `${t}${t}NSLog(@"%@", [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]);`, `${t}${t}(void)httpResponse; (void)parseError;`,
    `${t}${t}dispatch_semaphore_signal(sema);`, `${t}}`, '}];', '[dataTask resume];', 'dispatch_semaphore_wait(sema, DISPATCH_TIME_FOREVER);');
  return L.join('\n');
}

// ---------- Swift ----------
export function swift(r, o) {
  const t = I(o);
  const b = r.body;
  const L = ['import Foundation', '#if canImport(FoundationNetworking)', 'import FoundationNetworking', '#endif', ''];
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') L.push(`let parameters = ${swiftStr(b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded))}`, 'let postData = parameters.data(using: .utf8)', '');
  else if (b?.mode === 'file') L.push(`let postData = try! Data(contentsOf: URL(fileURLWithPath: ${swiftStr(b.file.src)}))`, '');
  else if (b?.mode === 'formdata') {
    L.push('let parameters = [');
    L.push(b.formdata.map((p) => (p.type === 'file'
      ? `${t}[\n${t}${t}"key": ${swiftStr(p.key)},\n${t}${t}"src": ${swiftStr(p.src)},\n${t}${t}"type": "file"${p.contentType ? `,\n${t}${t}"contentType": ${swiftStr(p.contentType)}` : ''}\n${t}]`
      : `${t}[\n${t}${t}"key": ${swiftStr(p.key)},\n${t}${t}"value": ${swiftStr(p.value)},\n${t}${t}"type": "text"${p.contentType ? `,\n${t}${t}"contentType": ${swiftStr(p.contentType)}` : ''}\n${t}]`)).join(',\n'));
    L.push('] as [[String: Any]]', '', `let boundary = ${swiftStr(BOUNDARY)}`, 'var body = Data()', 'for param in parameters {',
      `${t}let paramName = param["key"]!`,
      `${t}body += Data("--\\(boundary)\\r\\n".utf8)`,
      `${t}body += Data("Content-Disposition:form-data; name=\\"\\(paramName)\\"".utf8)`,
      `${t}if param["contentType"] != nil {`, `${t}${t}body += Data("\\r\\nContent-Type: \\(param["contentType"] as! String)".utf8)`, `${t}}`,
      `${t}let paramType = param["type"] as! String`,
      `${t}if paramType == "text" {`, `${t}${t}let paramValue = param["value"] as! String`, `${t}${t}body += Data("\\r\\n\\r\\n\\(paramValue)\\r\\n".utf8)`,
      `${t}} else {`, `${t}${t}let paramSrc = param["src"] as! String`,
      `${t}${t}let fileURL = URL(fileURLWithPath: paramSrc)`,
      `${t}${t}if let fileContent = try? Data(contentsOf: fileURL) {`,
      `${t}${t}${t}body += Data("; filename=\\"\\(fileURL.lastPathComponent)\\"\\r\\n".utf8)`,
      `${t}${t}${t}body += Data("Content-Type: \\"content-type header\\"\\r\\n\\r\\n".utf8)`,
      `${t}${t}${t}body += fileContent`, `${t}${t}${t}body += Data("\\r\\n".utf8)`, `${t}${t}}`, `${t}}`, '}',
      'body += Data("--\\(boundary)--\\r\\n".utf8)', 'let postData = body', '');
  }
  L.push(`var request = URLRequest(url: URL(string: ${swiftStr(r.url)})!,timeoutInterval: ${r.timeout ? r.timeout / 1000 : 'Double.infinity'})`);
  for (const h of r.headers) {
    if (b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type') continue;
    L.push(`request.addValue(${swiftStr(h.value)}, forHTTPHeaderField: ${swiftStr(h.key)})`);
  }
  if (b?.mode === 'formdata') L.push('request.addValue("multipart/form-data; boundary=\\(boundary)", forHTTPHeaderField: "Content-Type")');
  L.push('', `request.httpMethod = ${swiftStr(r.method)}`);
  if (b) L.push('request.httpBody = postData');
  L.push('', 'let task = URLSession.shared.dataTask(with: request) { data, response, error in', `${t}guard let data = data else {`, `${t}${t}print(String(describing: error))`,
    `${t}${t}return`, `${t}}`, `${t}print(String(data: data, encoding: .utf8)!)`, '}', '', 'task.resume()');
  return L.join('\n');
}

// ---------- Rust reqwest ----------
export function rust(r, o) {
  const t = I(o, 4);
  const b = r.body;
  const L = [];
  const cb = ['let client = reqwest::Client::builder()'];
  if (!r.followRedirect) cb.push(`${t}.redirect(reqwest::redirect::Policy::none())`);
  if (r.timeout) cb.push(`${t}.timeout(std::time::Duration::from_millis(${r.timeout}))`);
  cb.push(`${t}.build()?;`);
  L.push(...cb, '');
  const hdrs = r.headers.filter((h) => !(b?.mode === 'formdata' && h.key.toLowerCase() === 'content-type'));
  if (hdrs.length) {
    L.push('let mut headers = reqwest::header::HeaderMap::new();');
    for (const h of hdrs) L.push(`headers.insert(${rustStr(h.key)}, ${rustStr(h.value)}.parse()?);`);
    L.push('');
  }
  let bodyCall = '';
  if (b?.mode === 'raw' || b?.mode === 'urlencoded') { L.push(`let data = ${rustStr(b.mode === 'raw' ? b.raw : urlencodedString(b.urlencoded))};`, ''); bodyCall = '.body(data)'; }
  else if (b?.mode === 'file') { L.push(`let data = std::fs::read(${rustStr(b.file.src)})?;`, ''); bodyCall = '.body(data)'; }
  else if (b?.mode === 'formdata') {
    L.push('let form = reqwest::multipart::Form::new()');
    for (const p of b.formdata) {
      if (p.type === 'file') L.push(`${t}.part(${rustStr(p.key)}, reqwest::multipart::Part::bytes(std::fs::read(${rustStr(p.src)})?).file_name(${rustStr(baseName(p.src))})${p.contentType ? `.mime_str(${rustStr(p.contentType)})?` : ''})`);
      else if (p.contentType) L.push(`${t}.part(${rustStr(p.key)}, reqwest::multipart::Part::text(${rustStr(p.value)}).mime_str(${rustStr(p.contentType)})?)`);
      else L.push(`${t}.text(${rustStr(p.key)}, ${rustStr(p.value)})`);
    }
    L[L.length - 1] += ';';
    L.push('');
    bodyCall = '.multipart(form)';
  }
  L.push(`let request = client.request(reqwest::Method::from_bytes(${rustStr(r.method)}.as_bytes())?, ${rustStr(r.url)})`);
  if (hdrs.length) L.push(`${t}.headers(headers)`);
  if (bodyCall) L.push(`${t}${bodyCall}`);
  L[L.length - 1] += ';';
  L.push('', 'let response = request.send().await?;', 'let body = response.text().await?;', '', 'println!("{}", body);', '', 'Ok(())');
  return ['#[tokio::main]', 'async fn main() -> Result<(), Box<dyn std::error::Error>> {', L.map((x) => (x ? t + x : x)).join('\n'), '}'].join('\n');
}


