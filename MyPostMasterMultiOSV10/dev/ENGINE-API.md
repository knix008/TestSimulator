# MyPostMaster desktop network engine — commands and events

The page (JavaScript) talks to the Rust engine (`src-tauri/src/net/`) only through these Tauri commands
(`invoke(name, args)`, argument names camelCase as shown) and events (`listen(name, handler)`, emitted to all windows
with `app.emit`). All structs are serde `rename_all = "camelCase"`. Binary data is always standard base64.
The page has already resolved variables, applied auth (except NTLM) and encoded the URL: the engine sends what it is
given, byte for byte (no re-encoding of the URL, header order and case preserved, duplicate headers allowed).

Errors: every command returns `Err(String)` formatted `"CODE: human message"` with CODE one of
`EINVAL` (bad arguments / URL), `ENOTFOUND` (DNS), `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `ECERT` (TLS
certificate problem — message says which), `ETLS` (other TLS failure), `EPROXY`, `EPROTO` (protocol violation),
`ETOOLARGE`, `ECANCELLED` (cancelled by the page), `EIO` (file read for a body), `EUNKNOWN`. Messages are English
(the `tr!` macro may be used for Korean/English like the rest of the app, but keep the CODE prefix).

## Shared option objects

```ts
TlsOptions = {
  verifyTls?: boolean,              // default true. false = accept any certificate and host name
  caCertPaths?: string[],           // extra trusted CA certificates (PEM files, may hold several certs)
  clientCert?: {                    // mutual TLS
    certPath?: string, keyPath?: string,   // PEM certificate chain + PEM private key (PKCS#8, PKCS#1 RSA or SEC1 EC)
    pfxPath?: string, passphrase?: string, // or a PKCS#12 file
  } | null,
  tlsMinVersion?: '1.2' | '1.3',    // rustls supports 1.2 and 1.3 only; '1.0'/'1.1' → treat as '1.2' and note it
  tlsMaxVersion?: '1.2' | '1.3',
  serverName?: string,              // SNI override (default: URL host)
  alpn?: string[],                  // raw sockets only
}
ProxyOptions = {                    // null / absent = direct, unless useSystemProxy
  url: string,                      // 'http://host:port' (HTTP CONNECT for https targets, absolute-form for http)
                                    // or 'socks5://host:port' / 'socks5h://host:port'
  username?: string, password?: string,
  bypass?: string[],                // host patterns: 'localhost', '127.0.0.1', '*.example.com', '.example.com', 'example.com:8080'
} | null
Cookie = { name, value, domain, hostOnly: boolean, path, expires: number | null /* epoch ms */, httpOnly, secure, sameSite: 'Strict'|'Lax'|'None'|null }
```

## HTTP — `http_send`, `http_cancel`

`http_send({ req })` → `HttpResponse`

```ts
req = {
  id: string,                       // for http_cancel and for the stream events
  method: string,                   // any token (GET, POST, PROPFIND, PURGE, …)
  url: string,                      // absolute http(s) URL, already encoded
  headers: [string, string][],      // sent in this order and case. The engine adds only what is missing and required:
                                    //   Host, Content-Length / Transfer-Encoding, Cookie (from the jar, see below),
                                    //   Accept-Encoding: gzip, deflate, br (when decompress and none given), Connection
  body: null
      | { kind: 'text', text: string }
      | { kind: 'base64', data: string }
      | { kind: 'file', path: string }                      // streamed from disk
      | { kind: 'multipart', boundary?: string, parts: Part[] } // multipart/form-data; the engine writes the
                                                           // Content-Type header (with the boundary) unless given
  options: {
    timeoutMs?: number,             // whole request incl. body download; 0/absent = none
    followRedirects?: boolean,      // default true
    maxRedirects?: number,          // default 10 → error EPROTO "too many redirects"
    followOriginalMethod?: boolean, // default false: 301/302/303 → GET without body (307/308 keep method+body always)
    followAuthHeader?: boolean,     // default false: drop Authorization when the redirect goes to another host
    removeRefererOnRedirect?: boolean, // default false: else set Referer to the previous URL
    httpVersion?: 'auto' | 'http1' | 'http2',  // auto: ALPN h2 for https, http/1.1 otherwise; http2 on http:// = h2c prior knowledge
    ...TlsOptions,
    proxy?: ProxyOptions,
    useSystemProxy?: boolean,       // when proxy is null: HTTP(S)_PROXY / NO_PROXY env vars (any case) and, on
                                    // Windows, the Internet Settings registry (ProxyEnable/ProxyServer/ProxyOverride)
    decompress?: boolean,           // default true: gzip, deflate, br, zstd (if cheap) by Content-Encoding
    maxResponseBytes?: number,      // default 52428800 (50 MB); beyond: stop reading, truncated=true (not an error)
    cookieJar?: Cookie[] | null,    // null = no cookie handling. Given: for every hop add a Cookie header with the
                                    // matching cookies (RFC 6265: domain/hostOnly, path, secure, expiry), merged after
                                    // a Cookie header the page gave; store every Set-Cookie of every hop
    stream?: boolean,               // emit 'http-chunk' events while the body arrives (decoded bytes) — SSE, long downloads
    ntlm?: { username, password, domain?, workstation? } | null, // NTLMv2 handshake (Negotiate→Challenge→Authenticate)
                                    // on one kept-alive connection when the server answers 401 WWW-Authenticate: NTLM
    keepAlive?: boolean,            // default true (connection pool per scheme+host+port+proxy+tls options)
    localAddress?: string,          // optional bind address
  }
}
Part = { name: string, value?: string, file?: string /* path */, data?: string /* base64 */, filename?: string, contentType?: string }
                                    // file parts: filename defaults to the file's base name, contentType guessed from
                                    // the extension (application/octet-stream otherwise); text parts: no Content-Type
                                    // unless given

HttpResponse = {
  status: number, statusText: string, httpVersion: 'HTTP/1.0' | 'HTTP/1.1' | 'HTTP/2',
  headers: [string, string][],      // final response, order and case as received (HTTP/2: lower case)
  body: string,                     // base64 of the (decompressed) body
  bodySize: number,                 // decoded bytes
  encodedSize: number,              // bytes on the wire for the body
  headersSize: number,              // bytes of the status line + headers (HTTP/1) or an estimate (HTTP/2)
  truncated: boolean,
  url: string,                      // final URL after redirects
  remoteAddress: string,            // 'ip:port' of the server (or proxy)
  tls: null | { protocol: string, cipher: string, alpn: string | null,
                peerCertificate: { subject, issuer, validFrom, validTo, serialNumber, fingerprint256, subjectAltNames: string[] } | null,
                authorized: boolean, authorizationError: string | null },
  timings: {                        // milliseconds, floats; 0 when the phase did not happen (reused connection)
    start: number,                  // epoch ms when the request began
    dns: number, tcp: number, tls: number,
    request: number,                // writing the request (headers + body)
    firstByte: number,              // waiting: request written → first response byte
    download: number,               // first byte → last byte
    total: number,
  },
  redirects: { url: string, method: string, status: number, headers: [string,string][], requestHeaders: [string,string][] }[],
  request: { method: string, url: string, httpVersion: string, headers: [string, string][], bodySize: number },
                                    // what was really sent on the final hop, including the headers the engine added
  cookies: Cookie[] | null,         // the updated jar (null when no jar was given); expired cookies removed
  setCookies: string[],             // raw Set-Cookie values of every hop, in order
}
```

`http_cancel({ id })` — aborts a request in flight; its `http_send` fails with `ECANCELLED`. Unknown id: no-op.

Events while `stream: true`: `http-chunk` `{ id, data /* base64, decoded */, received /* total decoded so far */ }`.
Always (any request, at most ~10/s): `http-progress` `{ id, phase: 'connect'|'send'|'wait'|'download', received, total /* Content-Length or null */ }`.

## WebSocket — `ws_connect`, `ws_send`, `ws_close`

`ws_connect({ id, url, headers, protocols, options })` → `{ status, headers, protocol: string | null, extensions: string | null }`
(the handshake response) — `url` ws:// or wss://; `headers` [[k,v]]; `protocols` string[] (Sec-WebSocket-Protocol);
`options` = TlsOptions + `{ proxy?, useSystemProxy?, timeoutMs? /* handshake */, maxMessageBytes? /* default 64 MB */, cookieJar? }`.
A failed handshake (non-101) is an error `EPROTO: unexpected status 403 Forbidden` and the error text includes the
response body (first 2 KB).

`ws_send({ id, kind: 'text' | 'binary' | 'ping' | 'pong', data })` — text as is, others base64.
`ws_close({ id, code?, reason? })` — close handshake (default 1000).

Event `ws-event`: `{ id, type, at /* epoch ms */, data?, code?, reason?, error? }` with type
`'text'` (data = text), `'binary'` (data = base64), `'ping'`, `'pong'` (data base64), `'close'` (code, reason —
always the last event of a connection, also after errors), `'error'` (error = "CODE: msg").
The engine answers pings automatically (and still reports them).

## Raw sockets (TCP, TLS) — `sock_open`, `sock_write`, `sock_close`

For MQTT over TCP/TLS (the MQTT codec is JavaScript) and the TCP tool.
`sock_open({ id, host, port, tls: boolean, options })` → `{ remoteAddress, localAddress, tls: null | {protocol, cipher, alpn, peerCertificate…} }`
— options = TlsOptions + `{ timeoutMs?, proxy? (socks5 or http CONNECT), noDelay? }`.
`sock_write({ id, data /* base64 */ })` resolves when written. `sock_close({ id })`.
Event `sock-event`: `{ id, type: 'data' | 'close' | 'error', data? /* base64 */, error? }` (`close` always last).

## gRPC transport (HTTP/2) — `grpc_open`, `grpc_send`, `grpc_end`, `grpc_cancel`

The page encodes protobuf messages (protobufjs); the engine only frames them and carries them over HTTP/2.
`grpc_open({ id, url, path, metadata, options })` → `{}` once the stream is open — `url` 'http://host:port' (h2c
prior knowledge) or 'https://host:port' (TLS + ALPN h2); `path` '/package.Service/Method'; `metadata` [[k,v]]
(sent as headers; `-bin` keys: value is base64 and sent as is); options = TlsOptions + `{ timeoutMs? (grpc-timeout
header too), maxMessageBytes? (default 64 MB), compression?: 'identity' | 'gzip', proxy? }`. The engine sends
`:method POST`, `content-type: application/grpc`, `te: trailers`, `user-agent` (unless given).
`grpc_send({ id, data })` — one message (base64 of the protobuf bytes); the engine adds the 5-byte frame (compressed
flag 0 unless compression = gzip).
`grpc_end({ id })` — half-close (end of the request stream). `grpc_cancel({ id })` — RST_STREAM CANCEL.

Event `grpc-event`: `{ id, type, at, headers?, data?, status?, message?, trailers?, error? }`:
`'headers'` (response headers [[k,v]]), `'message'` (data = base64 of one deframed, decompressed message),
`'end'` (status = grpc-status number, message = grpc-message percent-decoded, trailers [[k,v]]; also for a
"trailers-only" response; HTTP status ≠ 200 → status 2 UNKNOWN or the HTTP→gRPC mapping, message includes the HTTP
status) and `'error'` (transport failure, followed by nothing). Exactly one of `end` / `error` closes a call.

## Mock servers — `mock_start`, `mock_stop`, `mock_respond`

The engine is only the HTTP server; the page decides the answer (src/domain/mock.js).
`mock_start({ id, host /* default 127.0.0.1 */, port /* 0 = any free */ })` → `{ port, url /* 'http://127.0.0.1:port' */ }`.
`mock_stop({ id })`.
Event `mock-request`: `{ server: id, req: string /* unique */, method, url /* path + query as received */,
httpVersion, headers [[k,v]], body /* base64 */, remoteAddress, at }`.
`mock_respond({ server, req, status, headers [[k,v]], body /* base64 */, delayMs? })` — the engine waits delayMs then
answers. No answer within 30 s → `504` with a short text body. CORS preflight is answered by the page like any request.
HTTP/1.1 keep-alive, any method, bodies up to 50 MB.

## Capture proxy — `proxy_start`, `proxy_stop`

Postman's "Capture requests" proxy: the user points a browser/device at it, every request appears in the app.
`proxy_start({ id, host /* default 127.0.0.1 */, port })` → `{ port }`; `proxy_stop({ id })`.
Plain HTTP (absolute-form requests): forwarded to the origin, full request and response captured.
HTTPS (CONNECT): tunnelled without decryption; captured as an entry with `tunnel: true` (host:port, bytes up/down,
duration) when the tunnel closes.
Event `proxy-capture`: `{ id, entry: { at, method, url, httpVersion, requestHeaders, requestBody /* base64 */,
status, statusText, responseHeaders, responseBody /* base64, decompressed if gzip/deflate/br */, timeMs,
tunnel: boolean, bytesUp?, bytesDown?, error? } }`.

## OAuth 2.0 authorization in a browser window — `oauth_window`, `oauth_loopback`

`oauth_window({ url, callbackPrefix, title, width?, height? })` → `string` — opens a new app window (decorated, not a
popup kind) at `url`; when it navigates to a URL starting with `callbackPrefix` (e.g. `https://oauth.pstmn.io/v1/callback`
or any redirect URI) the navigation is cancelled, the window closes and the command returns that full URL (with
`?code=…&state=…` or `#access_token=…` — for the fragment case read it from the navigation URL). Closing the window →
`Err("ECANCELLED: …")`. Timeout 10 min. Each call uses a fresh, non-persistent browser profile/data directory when
`incognito: true` is passed (default false: share cookies so "already signed in" works).
`oauth_loopback({ url, port /* 0 = any */, path /* '/callback' */ })` → `{ redirectUri }` immediately, then event
`oauth-callback` `{ redirectUri, url /* full callback URL */ }` when the system browser (opened by the engine with
`url` — the page puts `redirect_uri` itself; to know the port first, call with `url: ''` and open later with
`open_external`) hits it; answers the browser with a small "You can close this window" page. One shot, 10 min timeout.

## Utilities

`file_info({ paths })` → `{ path, exists, isFile, size, name, mime }[]` (form-data and binary body file pickers).
`system_proxy()` → `{ http: string | null, https: string | null, noProxy: string[] , source: 'env' | 'registry' | 'none' }`.
`net_stats()` → `{ connections: number, websockets: number, sockets: number, grpcCalls: number, mocks: number, proxies: number }`.

## Rust tests (cargo test --lib, tests/*.rs)

Local servers on 127.0.0.1 only (any free port): HTTP/1.1 (chunked, Content-Length, gzip/br, redirects 301/302/303/307/308
incl. cross-host Authorization dropping, Set-Cookie across redirects, slow body for timeout/cancel, large body for
truncation), TLS with a self-signed certificate (rcgen) for verifyTls true/false, custom CA, client certificate
required, HTTP/2 (h2 and h2c), HTTP CONNECT proxy and SOCKS5, WebSocket echo (text, binary, ping, close codes), gRPC
echo over h2c (unary, server stream, bidi; trailers-only error), mock server round trip, capture proxy, NTLM message
generation against the MS-NLMP test vectors, cookie matching rules, system proxy parsing.
