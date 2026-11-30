# MyPostMaster User's Guide

MyPostMaster is an API client and API platform. It sends HTTP, GraphQL, WebSocket, Socket.IO, SSE, MQTT and gRPC requests, organizes requests in collections and folders, swaps addresses and secrets through environments and variables, tests responses with pm API scripts and runs everything with the Collection Runner. Mock servers, monitors, flows, API definitions, code snippets, import and export, cookies, certificates, proxies and request capture are built in. It runs with the same window as a Windows, macOS and Linux desktop app (Tauri, with a Rust network engine) and in a web browser.

Menu, button and tab names in this guide are exactly what the program shows. If you are new, follow the [Tutorial](Tutorial.en.md) first.

## 1. At a glance

![The main window: collections, a request, the response, the code snippet and the console](images/en/guide-overview.webp)

- **Requests** — every HTTP method (GET … PROPFIND, or Custom…), query params and path variables, headers, bodies (none, form-data, x-www-form-urlencoded, raw, binary, GraphQL), per-request settings.
- **Authorization** — Inherit auth from parent, No Auth, API Key, Bearer, JWT, Basic, Digest, OAuth 1.0, OAuth 2.0, Hawk, AWS Signature, NTLM, Akamai EdgeGrid, ASAP.
- **Variables** — global, collection, environment, data and local scopes, dynamic variables (`{{$guid}}`, `{{$timestamp}}` … about 190), the vault (`{{vault:key}}`).
- **Scripts and tests** — Pre-request and Post-response (Tests) scripts at request, folder and collection level, the pm API, chai's `pm.expect`, `pm.sendRequest`, the visualizer.
- **Responses** — status, time and size; Pretty, Raw, Preview and Visualize; JSONPath and XPath filters; cookies, headers, Test Results and the Timeline (phases, redirects, the request as sent, the TLS certificate); image, PDF, audio and video previews and a hex view; gzip, deflate, brotli and zstd decoding.
- **Organizing** — collections and folders, examples, favourites, drag and drop, fork and merge, history, workspaces.
- **Running** — the Collection Runner (iterations, data files, delay, stop conditions), performance tests (virtual users, load profiles), monitors, flows.
- **API platform** — mock servers, API definitions (OpenAPI, Swagger, GraphQL, AsyncAPI, RAML, Protobuf), generated documentation, 34 code snippet targets, import and export (collections, OpenAPI, cURL, HAR, Insomnia, RAML, WSDL, GraphQL).
- **Real-time protocols** — GraphQL, WebSocket, Socket.IO (v2, v3, v4), Server-Sent Events, MQTT (3.1, 3.1.1, 5.0), gRPC (.proto or server reflection, all four streaming kinds).
- **Network** — cookie jar, CA and client certificates, system and custom proxies (HTTP, SOCKS5), the capture proxy, the console and utilities (JWT, encoder, hash, timestamp, JSONPath, response compare, dynamic variables).

## 2. Installing and running

![The start page](images/en/guide-start.webp)

### Running from the sources

You need Node 22 or later; for the desktop app also Rust (rustup), WebView2 on Windows and WebKitGTK 4.1 on Linux.

```bash
npm run setup       # installs node_modules, builds the help pages in public/doc/, checks Node and Rust
npm start           # the desktop app (Tauri, debug) — picks a free port and starts Vite with it
npm run dev         # the web build (Vite dev server) — open it in a browser
npm test            # unit · i18n · Rust · web E2E · tutorial   (--desktop: also the desktop E2E)
```

### Building installers

```bash
npm run build:win     # Windows installer (NSIS: MyPostMaster-Setup-<version>.exe)
npm run build:mac     # macOS (.dmg)
npm run build:linux   # Linux (.deb · .rpm · .AppImage)
npm run build:all     # everything this operating system can build
```

Tauri builds installers natively only (Windows installers on Windows). The results are collected in `release/` and copied to the project folder. `npm run build:web` builds the web version into `dist/`.

### The first start

The start page opens. The **Get started** card starts a new request, a GraphQL, WebSocket, gRPC or MQTT request, a new collection, a new environment or an import. The **Sample collections** card adds the sample collections HTTP echo (methods, headers, cookies, auth, tests), JSONPlaceholder (REST CRUD with chained variables), GraphQL, the real-time protocols, a test-script cookbook (checks, schema, chaining, HMAC, pm.sendRequest), httpbin (status codes, redirects, compression, caching, binary bodies), a data-driven run from a CSV file and three performance tests (a quick check of one API, a load test on a local mock, CSV logins with a spike profile). On the very first start the sample collections and a Sample environment are added on their own. Most samples use public test services and need the internet (the two performance samples on a mock server do not). The **Tools** card holds the Runner, performance tests, environments, cookies, vault, certificates, proxy, capture, mock servers, monitors, API definitions, flows, JWT, encoder, hash, JSONPath, timestamps, compare, dynamic variables, OAuth 2.0 tokens and workspaces — 21 tools that, like the 10 samples, fill every row whatever the card width. The Socket.IO request of the real-time sample expects your own server on port 3000. Cards can be dragged and resized, and the background card picks one of 24 moving backgrounds (scenes of bytes and documents, request flow, status codes), the speed (%) and the card opacity (%). File › Start page switches between this page and the tabs at any time.

With **Show the start page at start** on (Settings › Start page), the start page comes first even when open tabs are restored; they wait behind it, and **Continue** or a tab brings them back. Only files dropped on the app or opened with it go straight to their tabs. The welcome window that offers the tutorial also opens over the start page only and closes when a tab opens.

### The local test server

The repository has a test server that works offline. `node test/servers/run.mjs` (= `npm run test:servers`) starts HTTP (`/get`, `/post`, `/json`, `/xml`, `/headers`, `/bearer`, `/basic-auth/:u/:p`, `/cookies`, `/redirect/:n`, `/status/:code`, `/delay/:sec`, `/gzip`, `/image/png`, `/sse` …), WebSocket (`/ws`), GraphQL, Socket.IO, MQTT (TCP and WebSocket), gRPC and gRPC-Web and an OAuth 2.0 token server on free ports and prints their addresses as one JSON line. The pictures of this guide were taken against it.

## 3. The window

![Menu bar, toolbar, sidebar, a request tab, the right and bottom panels](images/en/guide-layout.webp)

- **Menu bar** — File, Edit, View, Request, Collection, Tools, Help. On the desktop it is also the title bar, with the panel buttons and the window buttons at the right.
- **Toolbar** — every tool is a button: New request (▾ New…), Import…, Export…, Save, Save all / Send, Cancel, Run collection, Performance test, Code snippet / Manage environments, Globals, Cookies, Vault, Certificates, Proxy, OAuth 2.0 tokens / Console, Response beside the request, View documentation, Capture requests, New mock server, New monitor, New API, New flow / JWT decoder, Encoder / decoder, Hash and HMAC, Timestamp converter, JSONPath tester, Compare responses, Dynamic variables, Search the workspace / Workspaces. At the right end are Tutorial, the theme (▾ Choose theme), Switch language, Settings… and About…. In a narrow window the buttons that do not fit go into the » menu.
- **Sidebar (left panel)** — the sections Collections, Environments, History, APIs, Mock servers, Monitors, Flows and Captures. The workspace name at the top opens the Workspaces window. There is a filter box and Sort and collapse (By name, Recently changed, Collapse all).
- **Tabs** — request, collection, folder, environment, example, Runner, mock server, monitor, API, flow, capture and documentation tabs. A single click opens a preview tab (italic title) that turns into a kept tab when you edit it or double-click. Right-click the tab strip for Duplicate tab, Close other tabs, Close tabs to the right and Show in the sidebar. Unsaved tabs carry a dot; Ctrl+Tab goes to the next tab. The active environment picker sits at the right of the tab strip.
- **Right panel** — Documentation (a Markdown description), Code snippet, Info, Variables.
- **Bottom panel** — Console, Messages, Tests, Info.
- **Status bar** — the last response, the active environment, the workspace, the theme and the language.

The View menu switches the panels (`Ctrl+\`, `Ctrl+Shift+2`, `Ctrl+J`) and the status bar, and its Sidebar, Right panel and Bottom panel submenus pick a section. Drag the dividers to resize. Command palette… (Ctrl+Shift+P) finds and runs every command by name; Search the workspace (Ctrl+K) finds requests, collections, environments, APIs, mock servers, monitors and flows.

## 4. Sending requests

![A request: method, URL, params and the response](images/en/guide-request.webp)

1. New request (Ctrl+T) opens a tab. The toolbar's ▾ and File › New also offer a GraphQL request, WebSocket, Socket.IO, Server-Sent Events, MQTT and gRPC.
2. Pick the method: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, WebDAV and extension methods like PROPFIND, PURGE or LINK, or any method through Custom….
3. Type the URL. Pasting a cURL command turns it into the whole request with method, headers and body (Paste cURL…).
4. Press Send (Ctrl+Enter, or Enter in the URL). While it is on its way, Cancel stops it; Send and download (Ctrl+Alt+Enter) in the Send ▾ menu saves the response body to a file.

The line above the request shows where it is saved (click a collection or folder to open it), its name (edit it in place), the Edited and Not saved marks and the Examples, Documentation, Code snippet and More buttons.

### Params

The Query params table of the **Params** part and the URL always agree: edit the table and the URL changes, edit the URL and the table changes. Segments like `:id` appear under Path variables and are replaced when sending. Every key-value table works the same: tick a row on or off, a Description column, a grip to reorder, Bulk edit (one `key:value` per line, `//` in front turns it off) and Key-value edit.

### Headers

![Headers and the auto-generated headers](images/en/guide-headers.webp)

The **Headers** part holds the headers to send; typing a key suggests common names (Accept, Authorization, Content-Type …). Show auto-generated headers lists what the app adds when sending (no cache, request id, body type, client, accept, compression, keep-alive); untick one to leave it out. The desktop engine sends headers in the order and case you wrote them.

### Per-request settings

![The Settings part of a request](images/en/guide-settingsPart.webp)

The **Settings** part changes how this request behaves: HTTP version (Auto picks HTTP/2 over HTTPS through ALPN), Enable SSL certificate verification, Automatically follow redirects, Follow original HTTP method, Follow Authorization header, Remove referer header on redirect, Maximum number of redirects, Request timeout (ms, 0 = none), Enable body for GET, Disable URL encoding, Disable cookie jar, TLS protocols disabled and Cipher suite selection. Reset to default goes back to the values of Settings › Requests.

## 5. Bodies

![A raw JSON body and its response](images/en/guide-body.webp)

Choose the body type in the **Body** part (none, form-data, x-www-form-urlencoded, raw, binary, GraphQL).

| Type | Use |
| --- | --- |
| none | no body (GET …) |
| form-data | text and file fields, a Content-Type per field; Choose files picks several files |
| x-www-form-urlencoded | key-value pairs, URL encoded |
| raw | JSON · XML · HTML · JavaScript · text, with the matching Content-Type added on its own |
| binary | a file sent byte for byte (Choose a file…) |
| GraphQL | the query and GraphQL variables (JSON), with schema helpers (chapter 22) |

Beautify lays out JSON and XML (or tells you there is nothing to beautify). `{{variables}}` work inside bodies too. In the editors, Ctrl+Space completes, Alt+Z wraps lines and Ctrl+= / Ctrl+- change the text size.

## 6. Authorization

![OAuth 2.0 authorization](images/en/guide-auth.webp)

Pick the Auth type in the **Authorization** part.

| Type | What it does |
| --- | --- |
| Inherit auth from parent | uses the authorization of the parent folder or collection |
| No Auth | sends no authorization |
| API Key | a key and value in a header or the query params |
| Bearer | `Authorization: Bearer <token>` |
| JWT | generates and signs a JWT from the algorithm (HS, RS, ES, PS), a secret or a private key (PEM) and the payload (JSON); Show the generated JWT |
| Basic | username and password, Base64 encoded |
| Digest | answers the server's 401 challenge and sends again (MD5, SHA-256, qop) |
| OAuth 1.0 | HMAC-SHA1/256/512, RSA and PLAINTEXT signatures in the header or the body / URL |
| OAuth 2.0 | see below |
| Hawk | a Hawk Authorization header |
| AWS Signature | AWS Signature Version 4 (AWS region, service name, session token, unsigned payload for S3) |
| NTLM | the NTLMv2 handshake (desktop engine) |
| Akamai EdgeGrid | an EdgeGrid signature |
| ASAP | an Atlassian ASAP JWT |

Keep secrets in variables (`{{token}}`) or the vault (`{{vault:key}}`). Collections and folders have an Authorization part too; requests set to Inherit use it.

### OAuth 2.0

The grant types are Authorization Code, Authorization Code (With PKCE), Implicit, Password Credentials and Client Credentials. Fill in the Auth URL, Access token URL, Client ID, Client secret, Scope, State, Callback URL, Client authentication (Send as Basic Auth header · Send client credentials in body), Audience, Resource and Refresh token URL, then press **Get New Access Token**.

- The desktop app signs in in an app window and catches the callback URL. With Authorize using the browser it opens the default browser and receives the callback on a local loopback address.
- The web build signs in in a new window and then asks you to paste the callback URL from the browser.
- Tokens are kept in the OAuth 2.0 tokens window (toolbar, Tools › Cookies and security), with Manage tokens, Use a saved token…, Refresh token and Auto-refresh token. A state that does not match is refused (CSRF risk).

## 7. Variables, environments, globals and the vault

![An environment: initial and current values](images/en/guide-environment.webp)

### Variable scopes

`{{name}}` resolves the nearest scope first: **local** (`pm.variables.set` in a script) → **data** (a row of the Runner's data file) → **environment** (the active one) → **collection** → **global**. Values may contain other `{{variables}}`. In editors, defined variables are green and unresolved ones red; hovering shows the value and scope, and typing `{{` lists them. A variable of the same name in a nearer scope wins.

![The Variables tab of the right panel](images/en/guide-variables.webp)

The **Variables** tab of the right panel lists every variable the current tab sees, with its scope, and lets you edit current values in place.

### Environments

An environment gives the same variables different values (dev, prod …). Create one with New environment, open it from the Environments section of the sidebar or the Manage environments window (Ctrl+Alt+E) and choose it with the Active environment picker at the right of the tab strip. The eye button is the Environment quick look.

- The **Initial value (shared)** is exported; the **Current value (local)** is used by requests on this computer only. Scripts change current values.
- Persist all copies the current values into the initial values; Reset all puts the current values back to the initial values.
- A variable of type secret is masked. Each environment can have a colour; Set active, Deactivate, Duplicate and Export are at hand.

### Globals

Tools › Globals (a toolbar button) is the outermost scope, visible in every collection and environment. Collection variables are set in the Variables part of a collection tab and are visible to that collection's requests only.

### Dynamic variables

Variables starting with `$` — `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomUUID}}`, `{{$randomEmail}}`, `{{$randomFirstName}}`, `{{$randomLoremSentence}}` … — get a new value every time they are used. The Dynamic variables window lists them all with an example; Generate again makes new ones.

### The vault

![The vault](images/en/guide-vault.webp)

The Vault keeps secrets encrypted with your password, on this computer only. The first time choose a vault password (Create vault); afterwards Unlock it. Add secret adds a key and value, used in requests as `{{vault:key}}`. With Allowed domains (comma) a secret goes only to requests for those hosts. Secrets are never exported. Lock and Reset vault are there too.

## 8. Scripts and the pm API

![The Post-response script and the snippets](images/en/guide-scripts.webp)

The **Scripts** part has **Pre-request** and **Post-response (Tests)**. Collections and folders have the same scripts; they run collection → folder → request. The Snippets list on the right (Get an environment variable, Set an environment variable, Send a request, Status code is 200, Check a JSON value, Validate a JSON schema, Store a token in the environment, Set the next request, Visualize the response as a table …) inserts code on a click. Scripts run in an isolated worker and stop after the Script timeout (Settings › Requests).

### The pm API at a glance

| API | What it does |
| --- | --- |
| `pm.variables`, `pm.environment`, `pm.collectionVariables`, `pm.globals`, `pm.iterationData` | `get`, `set`, `unset`, `has`, `toObject`, `replaceIn` |
| `pm.request` | URL, method, headers (`pm.request.headers.add(...)`), body and auth — changeable in a pre-request script |
| `pm.response` | `code`, `status`, `headers`, `responseTime`, `json()`, `text()`, `to.have.status(...)` |
| `pm.test(name, fn)`, `pm.expect(value)` | chai assertions (`to.eql`, `to.include`, `to.have.property`, `to.be.below` …), `pm.response.to.have.jsonSchema(...)` |
| `pm.sendRequest(request, callback)` | another request from a script (`await` works too) |
| `pm.cookies`, `pm.cookies.jar()` | the response cookies; read and write the jar for allowed domains |
| `pm.info` | `requestName`, `iteration`, `eventName` … |
| `pm.execution.setNextRequest(name)`, `pm.execution.skipRequest()` | choose the Runner's next request, skip this request |
| `pm.visualizer.set(template, data)` | visualize the response (Handlebars) |
| `require('lodash')` … | lodash, crypto-js, moment, uuid, chai, ajv, tv4, cheerio, jsonpath-plus, fast-xml-parser, buffer, url, querystring, util, events, xml2js, csv-parse/lib/sync |

The legacy syntax (`tests["name"] = condition`, `postman.setEnvironmentVariable`, `responseBody`, `responseCode`) works too. `console.log` goes to the console.

### Example: keep a token

```javascript
// Post-response script of the sign-in request
pm.test("Status code is 200", function () {
    pm.response.to.have.status(200);
});
const json = pm.response.json();
pm.environment.set("token", json.access_token);
```

### Example: a signature header

```javascript
// Pre-request script
const CryptoJS = require('crypto-js');
const ts = Date.now().toString();
const sig = CryptoJS.HmacSHA256(ts + pm.request.url.toString(), pm.environment.get("secret")).toString();
pm.request.headers.add({ key: "X-Timestamp", value: ts });
pm.request.headers.add({ key: "X-Signature", value: sig });
```

### Example: a request from a script

```javascript
const res = await pm.sendRequest({ url: pm.environment.get("base") + "/json", method: "GET" });
pm.variables.set("firstId", res.json().id);
```

### The visualizer

Give `pm.visualizer.set(template, data)` a Handlebars template and the Visualize mode of the response draws a table or chart.

```javascript
const template = `<table><tr><th>Key</th><th>Value</th></tr>
{{#each args}}<tr><td>{{@key}}</td><td>{{this}}</td></tr>{{/each}}</table>`;
pm.visualizer.set(template, pm.response.json());
```

## 9. Tests

![Test Results of a response](images/en/guide-tests.webp)

`pm.test` in a Post-response script is a test. The results appear in the **Test Results** part of the response (filtered by All, Passed, Failed, Skipped) and in the **Tests** tab of the bottom panel, and the status bar notice says e.g. "200 · 35 ms · 3 tests". A failing script shows where the script error is. `pm.test.skip(...)` counts as skipped. To test a whole collection use the Collection Runner (chapter 17).

```javascript
pm.test("Status code is 200", () => pm.response.to.have.status(200));
pm.test("Body is JSON", () => pm.response.to.be.json);
pm.test("Has a name", () => pm.expect(pm.response.json()).to.have.property("name"));
pm.test("Fast enough", () => pm.expect(pm.response.responseTime).to.be.below(500));
pm.test("Schema", () => pm.response.to.have.jsonSchema({ type: "object", required: ["id"] }));
```

## 10. Responses

![The response body (response beside the request)](images/en/guide-response.webp)

Above the response are the status (hover for its name, e.g. OK), the time (hover for the phases), the size (headers, body, on the wire), the HTTP version and TLS. The parts are **Body**, **Cookies**, **Headers**, **Test Results** and **Timeline**.

- **Body** — Pretty (indented and coloured JSON, XML, HTML), Raw, Preview (HTML in a sandboxed frame; images, PDF, audio and video as they are) and Visualize. The format is Auto or chosen; filter with JSONPath (e.g. `$.items[0].name`) or XPath (e.g. `//item/name`); Search the body, Wrap lines, Copy the body, Save the response to a file. Binary responses get a hex view. Bodies over 3 MB are shown as plain text, and a response beyond the Maximum response size of the settings is marked Truncated.
- **Cookies** — name, value, domain, path, expires, HttpOnly, Secure, SameSite.
- **Headers** — the response headers with copy buttons.
- **Test Results** — chapter 9.
- **Timeline** — below.

![The Timeline: phases and the request as sent](images/en/guide-timeline.webp)

The Timeline shows the DNS lookup, TCP handshake, SSL handshake, request sent, waiting (TTFB) and download times, the redirects, the request as sent (headers and body), the response headers, the remote address and the TLS details (protocol, cipher, subject, issuer, validity, SHA-256 fingerprint, subject alternative names).

The response menu (More) has Copy the headers, Copy as HAR, Compare with another response, Clear the response and Save as example. View › Response beside the request (Ctrl+Alt+V) puts the response next to the request. gzip, deflate and brotli (and zstd on the desktop) are decoded on their own.

## 11. Collections, folders and examples

![A collection's Overview](images/en/guide-collection.webp)

A collection is a group of requests, divided into folders. Create one with New collection (Ctrl+Shift+N); Save (Ctrl+S) on a request tab asks for the request name and where to save it (+ New collection works too). Save as… (Ctrl+Shift+S) makes a copy.

- Drag and drop in the sidebar to reorder and move (a folder cannot move into itself).
- Right-click: Add request, Add folder, Add another kind…, Rename (Ctrl+E / F2), Duplicate (Ctrl+D), Delete, Run collection, Sort by name, Add to favorites, Fork, Mock this collection, Monitor this collection, View documentation, Export.
- File › Restore deleted brings a deleted item back.
- Collection and folder tabs: **Overview** (a Markdown description; the counts of folders, requests, examples and variables and the time of the last change, then Add request, Add folder, mock server, monitor, performance test and fork — all cards of one size, centred), **Authorization**, **Scripts**, **Variables** (collections), **Runs**.
- **Fork** makes a copy of a collection; Merge into the parent and Pull changes from the parent bring them together again.

### Examples

![A saved example](images/en/guide-example.webp)

Save as example on a response stores it as an example of the request. Open examples from the Examples button of the request or the sidebar. An example tab edits the name, status, headers and body; Open as a request opens the example's request in a new tab. Add an empty example makes one by hand. Mock servers (chapter 18) and documentation (chapter 16) use examples.

## 12. History

![History in the sidebar](images/en/guide-history.webp)

Every sent request is kept in the History section of the sidebar by day (Today, Yesterday …). A click reopens the request with its response; Save to a collection… puts it into a collection. File › Clear history clears it. Save history and Keep response bodies in history in Settings › Data switch it.

## 13. Workspaces

![The Workspaces window](images/en/guide-workspaces.webp)

Every workspace has its own collections, environments, history, mock servers and monitors. The Workspaces window (toolbar, File › Workspaces, the workspace name above the sidebar) creates (New workspace), renames, describes, opens and deletes them.

Everything is saved on its own: on the desktop in the `store` folder of the app data folder (File › Open the data folder), on the web in the browser's IndexedDB. Open tabs come back at the next start (Restore open tabs in Settings › General).

## 14. Code snippets

![The code snippet in the right panel (Python Requests)](images/en/guide-code.webp)

The **Code** tab of the right panel (the Code snippet button of a request) and the Code snippet window (Ctrl+Alt+K) show the request in 20 languages and 34 variants.

C (libcurl) · C# (HttpClient, RestSharp) · cURL · Dart (http, dio) · Go (Native) · HTTP · Java (OkHttp, Unirest) · JavaScript (Fetch, jQuery, XHR) · Kotlin (OkHttp) · NodeJs (Axios, Native, Request, Unirest) · Objective-C (NSURLSession) · OCaml (Cohttp) · PHP (cURL, Guzzle, HTTP_Request2, pecl_http) · PowerShell (Invoke-RestMethod) · Python (http.client, Requests) · R (httr, RCurl) · Ruby (Net::HTTP) · Rust (reqwest) · Shell (Httpie, wget) · Swift (URLSession)

Resolve variables replaces `{{variables}}` with their current values. Snippet options sets the options of each language, such as indentation, timeout or following redirects. Request › Copy as cURL copies straight to the clipboard.

## 15. Import and export

![The Import window](images/en/guide-import.webp)

Import… (Ctrl+O) takes a **File**, a **Folder**, a **Link** or **Raw text**. Files can be dropped (anywhere on the desktop window) and several are imported at once; Detect format names the format.

- Collections v1, v2 and v2.1, environments, globals and data dumps
- OpenAPI 3.0 and 3.1, Swagger 2 (OpenAPI folders: By tags · By paths)
- cURL commands, HAR, Insomnia, RAML, WSDL and GraphQL schemas

Collections are always added as new ones, even with the same name.

![The Export window](images/en/guide-export.webp)

Export… chooses what to export (a collection, an environment, the globals or All data (dump)) and the format. Collections go out as collection v2.1 or v2.0, OpenAPI 3.0 or 3.1, a cURL shell script or HAR. Environments use the environment file format; Export current values puts the current values in (careful with secrets). Then Save to file or Copy to clipboard.

## 16. Documentation and printing

![Documentation generated from a collection](images/en/guide-docs.webp)

View documentation makes one page of every request of a collection with its description (Markdown), method and URL, headers, body, authorization, a cURL example and the saved examples. Refresh, Export as HTML and printing are there. Descriptions of requests, folders and collections are written in the Documentation tab of the right panel (Edit / Preview).

![The print window](images/en/guide-print.webp)

File › Print… (Ctrl+P) previews and prints requests, responses and documentation in the print window (printer, paper, margins, header and footer).

## 17. The Collection Runner and performance tests

![Collection Runner results](images/en/guide-runner.webp)

Collection › Run collection (Ctrl+R, the toolbar, right-click a collection) opens the Collection Runner tab. Configure on the left and run; the results appear by iteration.

- the **Collection** and **Folder** (All or one folder) and the **Environment**
- **Iterations** and the **Delay** between requests
- **Data file**: Choose CSV / JSON. The run repeats once per row; use the values as `{{column}}` and `pm.iterationData.get("column")`.
- Keep variable values, Persist responses for a session, Stop run if an error occurs, Stop on the first failed test, Skip scripts
- **Run order**: tick the requests to run (All · None), drag to reorder, Reset order

The results show the number of requests, passed, failed and the average response time, and one row per request and iteration (status, time, tests); a click on a row unfolds the request and response. Stop, Run again and Export results (JSON) are there, and every run is kept in the collection's Runs. `pm.execution.setNextRequest("name")` in a script changes the order; `null` stops the run.

![A performance test](images/en/guide-performance.webp)

A **Performance test** measures an API under load: virtual users (JMeter's threads) send the requests in a loop. Open it for a collection or folder with **Collection › Performance test**, or for the request you are editing with **Request › Measure this request's performance** (also in the Send ▾ menu). One request runs as it is in its tab, saved or not, with the variables, auth and scripts of the collection and folders around it.

The settings follow a JMeter test plan.

| Group | Settings | What for |
|---|---|---|
| Thread group | Virtual users, Ramp-up period, Loop count (per user, 0 = until the duration ends), Duration, Load profile (Fixed, Ramp up, Spike, Peak) | how many users load the API, for how long and in what shape |
| Timers | Think-time timer (None, Constant, Uniform random, Gaussian random) with its delay and range / deviation, Target throughput (per minute) | pauses between requests; pacing all users to a rate (Constant Throughput Timer) |
| CSV data set | Data file (CSV / JSON), Delimiter (automatic, comma, semicolon, tab, pipe), Variable names, Ignore the first line, Sharing mode (all users share one cursor / each user from the first row), At the end of the file (recycle / stop the user) | the columns become `{{variables}}` and `pm.iterationData` |
| Assertions | Expected response code (`2xx`, `200,201`), Max response time, Max response size, Apdex T / F | a sample that breaks one counts as failed |
| Pass criteria | Average, P90, P95, P99 and max response time, error rate, minimum throughput, minimum Apdex | a **Passed / Failed** verdict at the end |

Press **Start the load**; the results come as tabs, like JMeter's listeners.

- **Summary** — samples, successes and errors with their rates, timeouts, assertion failures, throughput and peak requests/s, peak users, average, min, max and standard deviation, median, P75, P90, P95, P99, latency (first byte) and connect time, Apdex, data received / sent and KB/s, average size, the pass criteria, **the comparison with the last run** of the same target, and where the time goes (DNS, TCP, TLS, request, waiting, download).
- **Summary report / Aggregate report** — the columns of JMeter's Summary Report and Aggregate Report, per request and TOTAL.
- **Graphs** — response times over time (average, P90, P95, P99), active threads, transactions per second, response codes per second, bytes received per second, the response time distribution.
- **Results tree** — every sample (all / failed); pick one for its URL, code, failure, latency, connect time, sizes and thread.
- **Codes & errors** — the count per response code and the failure messages.

Save the results as an **HTML report** (a page with the charts and tables), **CSV** (the per-request aggregate and the per-second log), **JTL** (JMeter's results file — `jmeter -g file.jtl -o dir` builds JMeter's dashboard from it) or **JSON**. Every run is kept in the collection's runs.

Three sample collections are performance tests. **Performance — one API, quick check** measures one public API under a small load. **Performance — shop API on a local mock** and **Performance — CSV logins, spike and loops** start their collection's **mock server** and load it, so they need no network and load nobody else's server. All three come with their settings (thread group, timers, data, assertions, pass criteria): open the performance test and press Start the load.

## 18. Mock servers

![A mock server and its calls](images/en/guide-mock.webp)

A mock server is a fake server answering with the examples saved on a collection's requests. In New mock server (or right-click a collection › Mock this collection) set the Name, the Collection, the Environment, the Port (0 = any), the Response delay (ms), Save the address as the collection variable `{{mockUrl}}`, Allow CORS and Start with the app, then Start.

- An incoming request picks the example whose method and path match (path variables `:id` and addresses with variables included). The headers `x-mock-response-name`, `x-mock-response-code` and `x-mock-response-id` pick a particular example. No match answers 404.
- The desktop app answers for real on `http://127.0.0.1:<port>`, so other programs can call it. The web build answers inside the app only (`mock.<id>.local` addresses).
- Try a path shows which example would answer. Calls lists the requests that came in and the answers.

## 19. Monitors

![A monitor's runs](images/en/guide-monitor.webp)

A monitor runs a collection on a schedule (Every 5 minutes, Every 15 minutes, Every 30 minutes, Every hour, Every 6 hours, Every 12 hours, Every day) and keeps the results. In New monitor (or right-click a collection › Monitor this collection) set the name, collection, environment, interval and Notify on failure. Monitors run while the app is open (Run monitors in Settings › Data); Run now runs one at once. Its runs are shown as bars and a table (passed, failed, errors, duration).

## 20. Flows

![Flow blocks and their log](images/en/guide-flow.webp)

A flow chains blocks into an automation: Start, Send request (pick a request of a collection), Condition (a JS expression; Otherwise stop or go to a block), Set variable (flow, environment or global scope), Delay, Log, Repeat and Evaluate (a script). Blocks use `{{response.code}}` and `{{flow.name}}`. Run turns the blocks green (success) or red (failure) one after another and writes the log.

## 21. API definitions

![An API definition and its outline](images/en/guide-api.webp)

New API writes an API definition. Definition formats: OpenAPI 3.0, OpenAPI 3.1, Swagger 2.0, GraphQL SDL, AsyncAPI, RAML 1.0 and Protobuf. Next to the editor are the outline of the operations (paths and methods) and the checks (Valid definition · n operations, Missing field …). Import from a file, Generate collection (requests from the definition) and Update collection (bring the linked collections in line with the definition) are there.

## 22. GraphQL

![The GraphQL schema explorer and a query](images/en/guide-graphql.webp)

A GraphQL request has the **Query** and **GraphQL variables (JSON)** editors in its body. Fetch schema reads the schema with an introspection query; then the explorer (Search types and fields, click fields to build the query, Show as SDL), completion (Ctrl+Space) and validation against the schema are on. Send posts the query.

## 23. WebSocket, Socket.IO and Server-Sent Events

![WebSocket: connection and messages](images/en/guide-websocket.webp)

**WebSocket** — type the URL (`ws://`, `wss://`) and Connect. The Message part sends text, JSON or binary; Save message keeps a message under a name for the Saved messages part. Headers and Settings (Subprotocols (comma separated), Handshake timeout, Reconnection attempts, Maximum message size (MB)) are there. Messages both ways pile up in the message list with their time; Filter messages searches them. Browser WebSockets cannot send custom headers (the desktop app can).

![Socket.IO: events and acknowledgements](images/en/guide-socketio.webp)

**Socket.IO** — set the Client version (v2, v3, v4), the Path, the namespace (the path of the URL: `/chat`) and the Auth payload (JSON). Send an event name with arguments (a JSON array is sent as several arguments); Wait for an acknowledgement receives the ack. In Events, turn on the events to listen to, or Listen to every event. Binary data works too.

![Server-Sent Events](images/en/guide-sse.webp)

**Server-Sent Events** — shows a text/event-stream response event by event (event name, id, data). Last-Event-ID and Send cookies can be set.

## 24. MQTT

![MQTT: subscribe and publish](images/en/guide-mqtt.webp)

MQTT connects to `mqtt://`, `mqtts://` (TLS), `ws://` and `wss://` addresses (the web build: WebSocket only). **Connection**: MQTT version (3.1, 3.1.1, 5.0), Client ID, Username, Password, Keep alive (s), Clean session, Session expiry (s). **Subscriptions**: Add topic with a topic and QoS; enabled topics are subscribed on connect (`+` matches one level, `#` everything below). **Publish**: topic, QoS 0–2, Retain, payload and v5 properties. **Last Will**: the message sent when the connection drops. Received messages are listed with their topic. Log every MQTT packet in Settings › Data writes every packet to the console.

## 25. gRPC

![gRPC: the service definition and a unary call](images/en/guide-grpc.webp)

For gRPC, type the address (`host:50051`, TLS in Settings) and load the services in the **Service definition** part through Server reflection or a .proto file (Open .proto, paste, several files with imports). Choose a method and the Example message fills the message. The kinds are Unary, Server streaming, Client streaming and Bidirectional streaming; for streaming send several messages, then End streaming. Set the Metadata, the Deadline (ms, 0 = none) and Use TLS. Response messages, response headers, trailers and the status are listed. The web build calls through gRPC-Web (the server must support it); reflection works in the desktop app.

## 26. Cookies, certificates and proxy

![The Cookies window](images/en/guide-cookies.webp)

**Cookies** — Set-Cookie headers go into the cookie jar and are sent with later requests and redirects to the same domain. The Cookies window has Add domain, Add cookie, Edit cookie (Set-Cookie format), Delete domain and Clear all, and the Domains allowed for scripts (`pm.cookies.jar()` may read and write them). Disable cookie jar in a request's Settings leaves cookies out for that request only.

![The Certificates window](images/en/guide-certificates.webp)

**Certificates** — CA certificates (Use custom CA certificates, Add CA file (PEM)) and client certificates (host and port, CRT + KEY (PEM) or PFX/P12, passphrase). When the host matches, the request is sent with mutual TLS. Certificates are used by the desktop app. For a self-signed certificate, turn SSL verification off or add its CA.

![The Proxy window](images/en/guide-proxy.webp)

**Proxy** — No proxy, System proxy (read from environment variables and the Windows settings) or Custom proxy with the Proxy server (HTTP(S) or `socks5://`), Proxy authentication (username, password) and Bypass for (`localhost`, `*.example.com` …). The web build uses the browser's proxy.

## 27. Capturing requests

![The Capture requests window](images/en/guide-capture.webp)

Capture requests starts a local HTTP proxy (desktop app). Set the Port, the URL filter (contains) and the Session name, press Start capture and point a browser or device's HTTP proxy at `127.0.0.1:<port>`: its requests are recorded. Plain HTTP is captured in full; HTTPS is recorded as host and size only (no decryption). The Captures section of the sidebar opens the sessions, with Open as request, Save to collection and Export as HAR.

## 28. The console

![The console with the details of a request](images/en/guide-console.webp)

The **Console** of the bottom panel (Ctrl+Alt+C) logs every request with its method, URL, status, time and size; a click unfolds the request headers, request body, response headers and response body. `console.log` / `info` / `warn` / `error` of scripts appear too. Filter by All, Network, Log, Info, Warning and Error (Error lists the requests that could not be sent too); Search the console, Timestamps, Copy and Clear are there. The **Messages** tab is the log of the app's notices.

## 29. Utilities

![The JWT decoder](images/en/guide-utilities.webp)

Tools › Utilities (toolbar buttons) holds small tool windows.

- **JWT decoder** — decodes the header, payload and signature, shows the expiry and verifies HS256/384/512 signatures with the HS secret.
- **Encoder / decoder** — Base64, Base64URL, URL, HTML entities, hex, Unicode escapes … both ways; Use the output as input.
- **Hash and HMAC** — MD5, SHA-1, SHA-224, SHA-256, SHA-384, SHA-512, with an optional HMAC key.
- **Timestamp converter** — Unix seconds and milliseconds, ISO 8601, UTC, local time, RFC 2822 and relative time.
- **JSONPath tester** — try path expressions on JSON (`$` root, `..` descendants, `[?(@.price<10)]` filter …).
- **Compare responses** — compares two texts or responses line by line; JSON can be compared with sorted keys.
- **Dynamic variables** — below.

![The list of dynamic variables](images/en/guide-dynamic.webp)

## 30. Settings

![Settings: the Requests tab](images/en/guide-settings.webp)

The tabs of Settings… (Ctrl+,):

| Tab | Contents |
| --- | --- |
| General | language, Restore open tabs, Preview tabs (single click reuses the tab), the status bar and its clock, start the tutorial |
| Requests | Request timeout (0 = none), Maximum response size, Maximum number of redirects, HTTP version, Script timeout, User-Agent, SSL certificate verification, Automatically follow redirects, Send no-cache header, Send X-Request-Token header, Cookie jar, Trim keys and values |
| Editor | Editor font, Editor text size, Line height, Syntax colours, Indent width, Indentation, Response pane (Below · Beside), Wrap lines in editors, Wrap lines, Ligatures |
| Network | the proxy (No proxy · System proxy · Custom proxy), Proxy settings…, Certificates…, Cookies…, the capture port |
| Data | Save history, Keep response bodies in history, Run monitors, Log every MQTT packet, Workspaces…, Import, Open the data folder |
| Theme | dark and light themes and your own |
| Font | the interface font and size |
| Start page | show the start page and the welcome window at start, the cards to show (recent, samples, Show the tools card, moving background), the tutorial banner |
| Background | the kind (moving background, image, none), 24 moving backgrounds and a shuffle, the speed and the background opacity (% — on one row), a random background at start, the change interval, Background image… and clear, fit |
| Shortcuts | every shortcut (chapter 31) |

Each request can override the Requests values on its own Settings part. Switch language (Ctrl+Alt+L, the flag on the toolbar) changes between English and Korean.

## 31. Keyboard shortcuts

![The list of shortcuts](images/en/guide-shortcuts.webp)

| Keys | Action | Keys | Action |
| --- | --- | --- | --- |
| Ctrl+T | New request | Ctrl+Enter | Send |
| Ctrl+Shift+N | New collection | Ctrl+Alt+Enter | Send and download |
| Ctrl+O | Import… | Ctrl+R | Run collection |
| Ctrl+S | Save | Ctrl+K | Search the workspace |
| Ctrl+Shift+S | Save as… | Ctrl+F | Find in tab |
| Ctrl+Alt+S | Save all | Ctrl+Alt+C | Console |
| Ctrl+W | Close | Ctrl+Alt+E | Manage environments |
| Ctrl+Tab | Next tab | Ctrl+Alt+K | Code snippet |
| Ctrl+E / F2 | Rename | Ctrl+Alt+V | Response beside the request |
| Ctrl+D | Duplicate | Alt+Z | Wrap lines in editors |
| Delete | Delete | Ctrl+Space | Completion (scripts, GraphQL) |
| Ctrl+= / Ctrl+- | Editor text size | `{{` | Complete a variable |
| Ctrl+0 | Actual size (100%) | Ctrl+P | Print… |
| Ctrl+Shift+P | Command palette… | Ctrl+, | Settings… |
| Ctrl+Alt+L | Switch language | Shift+F1 | Tutorial |
| F1 | About… | F11 | Full screen |
| Ctrl+Z / Ctrl+Y | Undo / redo | Ctrl+J | Bottom panel |

## 32. Desktop and web

![The Info panels: platform and network engine](images/en/guide-info.webp)

The window and the features are the same; only networking and files differ. The Info panel shows whether the Network engine is Rust (desktop) or Browser fetch (web).

| Feature | Desktop (Tauri) | Web |
| --- | --- | --- |
| HTTP | the Rust engine: exact header order and case, timings per phase, keep-alive, HTTP/2 (ALPN, h2c), zstd | browser fetch: bound by CORS, headers the browser forbids are not sent |
| Certificates, proxy | CA and client certificates, system, custom and SOCKS5 proxies | the browser's settings |
| NTLM | yes | no |
| WebSocket | custom headers | no custom headers |
| MQTT | TCP, TLS and WebSocket | WebSocket only |
| gRPC | HTTP/2, server reflection | gRPC-Web (the server must support it) |
| Mock servers | a real local port | inside the app only (`mock.<id>.local`) |
| Capture requests | yes | no |
| OAuth 2.0 | callback caught in an app window, or the system browser | paste the callback URL |
| Storage | files in the app data folder | the browser's IndexedDB |

When CORS blocks a request in the web build, the response area says "The web build is bound by CORS"; use the desktop app then.

## 33. Troubleshooting

- **Could not send the request** — the response area shows the error code (ENOTFOUND, ECONNREFUSED, ETIMEDOUT, ECERT …) with hints; Open the console for the details.
- **Certificate errors** — Retry without SSL verification, turn SSL verification off in Settings › Requests or add the CA in the Certificates window.
- **A red variable** — it is not defined; check the active environment and the scopes in the Variables tab of the right panel.
- **The mock server answers 404** — check that the request has an example and that method and path match (Try a path).
- **Tutorial video** — a video of about 5 minutes with captions (53 chapters) that shows every feature with the samples. Make it from the repository with `npm run tutorial:video` (English: `-- --lang en`); it is saved as `doc/video/MyPostMaster-Tutorial.mp4` and in the project folder.
- **Tutorial** — Help › Tutorial (Shift+F1) introduces the features by moving the real window. It sends nothing and puts your settings and tabs back at the end.
