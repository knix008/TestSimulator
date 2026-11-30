// Sample collections (start page and first start): public test services, so they work without an account; test-script
// recipes, HTTP behaviours (httpbin), a data-driven run (CSV that comes with the collection: mypm.sampleData) and
// performance tests set up like JMeter test plans (mypm.perfPreset) — two of them against the collection's own mock
// server, so they load nobody's server.
import { SCHEMA_V21, defaultProtocol } from '../workspace/model.js';

let n = 0;
const id = (p) => `sample${p}${(n += 1).toString(36).padStart(4, '0')}`;
const ev = (listen, code) => ({ listen, script: { type: 'text/javascript', exec: code.split('\n') } });
const url = (raw) => ({ raw });
const req = (name, method, raw, extra = {}) => ({
  id: id('r'), name, request: { method, url: url(raw), header: extra.header ?? [], body: extra.body ?? { mode: 'none' }, auth: extra.auth, description: extra.description ?? '' },
  event: extra.event ?? [], response: extra.response ?? [], ...(extra.mypm ? { mypm: extra.mypm } : {}),
});
const json = (obj) => ({ mode: 'raw', raw: JSON.stringify(obj, null, 2), options: { raw: { language: 'json' } } });
const col = (name, description, item, extra = {}) => ({ info: { _postman_id: id('c'), name, description, schema: SCHEMA_V21 }, item, auth: null, event: [], variable: [], ...extra });
const folder = (name, item, extra = {}) => ({ id: id('f'), name, description: extra.description ?? '', item, event: extra.event ?? [], auth: extra.auth });

const statusTest = 'pm.test("Status code is 200", function () {\n    pm.response.to.have.status(200);\n});';

const echo = col('HTTP echo — basics', 'Requests to **httpbin.org**, a public service that echoes what it gets: every HTTP method, query and form data, headers, cookies, authorization (Basic, Digest, Bearer) and test scripts. The `{{baseUrl}}` collection variable holds the address.', [
  folder('Request methods', [
    req('GET with query', 'GET', '{{baseUrl}}/get?foo1=bar1&foo2=bar2', { event: [ev('test', `${statusTest}\npm.test("Echoes the query", function () {\n    const json = pm.response.json();\n    pm.expect(json.args.foo1).to.eql("bar1");\n});`)], response: [{ id: id('e'), name: 'OK', originalRequest: { method: 'GET', url: url('{{baseUrl}}/get?foo1=bar1&foo2=bar2'), header: [] }, status: 'OK', code: 200, _postman_previewlanguage: 'json', header: [{ key: 'Content-Type', value: 'application/json; charset=utf-8' }], body: '{\n  "args": { "foo1": "bar1", "foo2": "bar2" },\n  "url": "https://httpbin.org/get?foo1=bar1&foo2=bar2"\n}' }] }),
    req('POST raw JSON', 'POST', '{{baseUrl}}/post', { body: json({ name: 'MyPostMaster', id: '{{$randomInt}}', when: '{{$isoTimestamp}}' }), event: [ev('test', `${statusTest}\npm.test("Body echoed", function () {\n    pm.expect(pm.response.json().json.name).to.eql("MyPostMaster");\n});`)] }),
    req('POST form-urlencoded', 'POST', '{{baseUrl}}/post', { body: { mode: 'urlencoded', urlencoded: [{ key: 'strange', value: 'boom' }, { key: 'test', value: 'value' }] } }),
    req('POST form-data', 'POST', '{{baseUrl}}/post', { body: { mode: 'formdata', formdata: [{ key: 'field', value: 'value', type: 'text' }, { key: 'note', value: '한글 텍스트', type: 'text' }] } }),
    req('PUT', 'PUT', '{{baseUrl}}/put', { body: { mode: 'raw', raw: 'This is expected to be sent back as part of response body.', options: { raw: { language: 'text' } } } }),
    req('PATCH', 'PATCH', '{{baseUrl}}/patch', { body: json({ op: 'replace', path: '/name', value: 'new' }) }),
    req('DELETE', 'DELETE', '{{baseUrl}}/delete'),
  ]),
  folder('Headers and cookies', [
    req('Request headers', 'GET', '{{baseUrl}}/headers', { header: [{ key: 'my-sample-header', value: 'Lorem ipsum dolor sit amet' }, { key: 'X-Request-Id', value: '{{$guid}}' }] }),
    req('Response headers', 'GET', '{{baseUrl}}/response-headers?foo1=bar1&foo2=bar2'),
    req('Set cookies', 'GET', '{{baseUrl}}/cookies/set?foo1=bar1&foo2=bar2'),
    req('Get cookies', 'GET', '{{baseUrl}}/cookies', { event: [ev('test', 'pm.test("Cookie foo1 is set", function () {\n    pm.expect(pm.cookies.has("foo1")).to.be.true;\n});')] }),
  ]),
  folder('Authorization', [
    req('Basic Auth', 'GET', '{{baseUrl}}/basic-auth/user/passwd', { auth: { type: 'basic', basic: [{ key: 'username', value: 'user' }, { key: 'password', value: 'passwd' }] }, event: [ev('test', 'pm.test("Authenticated", function () {\n    pm.expect(pm.response.json().authenticated).to.be.true;\n});')] }),
    req('Digest Auth', 'GET', '{{baseUrl}}/digest-auth/auth/user/passwd', { auth: { type: 'digest', digest: [{ key: 'username', value: 'user' }, { key: 'password', value: 'passwd' }, { key: 'algorithm', value: 'MD5' }] } }),
    req('Bearer token', 'GET', '{{baseUrl}}/get', { auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] } }),
    req('API key in query', 'GET', '{{baseUrl}}/get', { auth: { type: 'apikey', apikey: [{ key: 'key', value: 'api_key' }, { key: 'value', value: '{{apiKey}}' }, { key: 'in', value: 'query' }] } }),
  ]),
  folder('Utilities', [
    req('Response status', 'GET', '{{baseUrl}}/status/201', { event: [ev('test', 'pm.test("Created", function () {\n    pm.response.to.have.status(201);\n});')] }),
    req('Delay 2 s', 'GET', '{{baseUrl}}/delay/2', { event: [ev('test', 'pm.test("Took longer than a second", function () {\n    pm.expect(pm.response.responseTime).to.be.above(1000);\n});')] }),
    req('GZip', 'GET', '{{baseUrl}}/gzip'),
    req('Random UUID', 'GET', '{{baseUrl}}/uuid'),
    req('Visualize the response', 'GET', '{{baseUrl}}/get?a=1&b=2&c=3', { event: [ev('test', 'const template = `<table><tr><th>Key</th><th>Value</th></tr>{{#each args}}<tr><td>{{@key}}</td><td>{{this}}</td></tr>{{/each}}</table>`;\npm.visualizer.set(template, pm.response.json());')] }),
  ]),
], { variable: [{ key: 'baseUrl', value: 'https://httpbin.org', type: 'string' }, { key: 'token', value: 'my-secret-token', type: 'string' }, { key: 'apiKey', value: 'abc123', type: 'string' }], event: [ev('prerequest', 'pm.variables.set("requestedAt", new Date().toISOString());')] });

const crud = col('JSONPlaceholder — CRUD and chaining', 'A REST API at **jsonplaceholder.typicode.com**: list, create, read, update and delete posts. "Create post" stores the new id in `postId`, the next requests use it. Run the whole collection with the Collection Runner.', [
  req('List posts', 'GET', '{{api}}/posts?_limit=5', { event: [ev('test', `${statusTest}\npm.test("Five posts", function () {\n    pm.expect(pm.response.json()).to.have.lengthOf(5);\n});\npm.test("Schema", function () {\n    pm.response.to.have.jsonSchema({ type: "array", items: { type: "object", required: ["id", "title", "body", "userId"] } });\n});`)] }),
  req('Create post', 'POST', '{{api}}/posts', { header: [{ key: 'Content-Type', value: 'application/json; charset=UTF-8' }], body: json({ title: '{{$randomLoremSentence}}', body: '{{$randomLoremParagraph}}', userId: 1 }), event: [ev('test', 'pm.test("Created", function () {\n    pm.response.to.have.status(201);\n});\npm.environment.set("postId", 1);')] }),
  req('Get post', 'GET', '{{api}}/posts/:id', { event: [ev('test', statusTest)] }),
  req('Update post', 'PUT', '{{api}}/posts/{{postId}}', { body: json({ id: '{{postId}}', title: 'updated', body: 'changed', userId: 1 }), event: [ev('test', statusTest)] }),
  req('Delete post', 'DELETE', '{{api}}/posts/{{postId}}', { event: [ev('test', statusTest)] }),
  req('Comments of a post', 'GET', '{{api}}/comments?postId={{postId}}'),
]);
crud.item[2].request.url = { raw: '{{api}}/posts/:id', variable: [{ key: 'id', value: '{{postId}}', description: 'The post' }] };

const gql = col('GraphQL — Countries', 'GraphQL queries against **countries.trevorblades.com**. Open the Body part and press "Fetch schema" for the explorer and completion.', [
  req('All continents', 'POST', 'https://countries.trevorblades.com/graphql', { body: { mode: 'graphql', graphql: { query: 'query {\n  continents {\n    code\n    name\n  }\n}', variables: '' } }, mypm: { protocol: 'graphql' } }),
  req('Country by code', 'POST', 'https://countries.trevorblades.com/graphql', { body: { mode: 'graphql', graphql: { query: 'query Country($code: ID!) {\n  country(code: $code) {\n    name\n    native\n    capital\n    emoji\n    currency\n    languages { code name }\n  }\n}', variables: '{\n  "code": "KR"\n}' } }, mypm: { protocol: 'graphql' }, event: [ev('test', 'pm.test("Korea", function () {\n    pm.expect(pm.response.json().data.country.capital).to.eql("Seoul");\n});')] }),
]);

const rt = (name, protocol, address, extra = {}) => ({ id: id('r'), name, request: { method: 'GET', url: url(address), header: [], body: { mode: 'none' } }, response: [], event: [], mypm: { ...defaultProtocol(protocol, address), ...extra } });
const realtime = col('Real-time protocols', 'WebSocket, Server-Sent Events, MQTT and gRPC against public test servers; the Socket.IO request expects your own server on port 3000. Press Connect (or Invoke for gRPC).', [
  rt('WebSocket echo', 'websocket', 'wss://echo.websocket.org', { messages: [{ id: id('m'), name: 'Hello', kind: 'text', data: 'Hello from MyPostMaster' }, { id: id('m'), name: 'JSON', kind: 'json', data: '{\n  "type": "ping",\n  "at": "{{$isoTimestamp}}"\n}' }] }),
  rt('Socket.IO (your server on port 3000)', 'socketio', 'http://localhost:3000', { version: 4, events: [{ name: 'message', listen: true }] }),
  rt('SSE — Wikimedia recent changes', 'sse', 'https://stream.wikimedia.org/v2/stream/recentchange'),
  rt('MQTT — test.mosquitto.org', 'mqtt', 'mqtt://test.mosquitto.org:1883', { topics: [{ topic: 'mypostmaster/demo/#', qos: 0, enabled: true }], messages: [{ topic: 'mypostmaster/demo/hello', payload: '{"hello":"world"}', qos: 0, retain: false }] }),
  rt('MQTT over WebSocket', 'mqtt', 'wss://test.mosquitto.org:8081', { topics: [{ topic: 'mypostmaster/demo/#', qos: 0, enabled: true }] }),
  rt('gRPC — grpcb.in (reflection)', 'grpc', 'grpcb.in:9000', { service: 'hello.HelloService', method: 'SayHello', message: '{\n  "greeting": "MyPostMaster"\n}' }),
]);

// ── more samples: test scripts, HTTP behaviours, data-driven runs, and performance tests (JMeter style)

const T = (code) => [ev('test', code)];
const P = (code) => ev('prerequest', code);

const tests = col('Test scripts — assertions cookbook', 'Ready-made **test scripts** against httpbin.org: status, time and headers, JSON body checks, JSON schema, chained variables, a pre-request HMAC signature, `pm.sendRequest`, skipped and conditional tests. Open the **Scripts** part of each request.', [
  req('Status, time and headers', 'GET', '{{baseUrl}}/get?check=headers', { event: T(`pm.test("Status 200", () => pm.response.to.have.status(200));
pm.test("Answers within 3 s", () => pm.expect(pm.response.responseTime).to.be.below(3000));
pm.test("JSON content type", () => pm.expect(pm.response.headers.get("Content-Type")).to.include("application/json"));
pm.test("Status class is 2xx", () => pm.response.to.be.success);`) }),
  req('JSON body checks', 'POST', '{{baseUrl}}/post', { body: json({ order: 'A-100', items: [{ sku: 'pen', qty: 2 }, { sku: 'book', qty: 1 }, { sku: 'bag', qty: 1 }], paid: true }), event: T(`const body = pm.response.json().json;
pm.test("Three items", () => pm.expect(body.items).to.have.lengthOf(3));
pm.test("Order number", () => pm.expect(body.order).to.eql("A-100"));
pm.test("Paid flag", () => pm.expect(body.paid).to.be.true);
pm.test("Every item has a sku", () => body.items.forEach((it) => pm.expect(it).to.have.property("sku")));
pm.test("Quantity total", () => pm.expect(body.items.reduce((n, it) => n + it.qty, 0)).to.equal(4));`) }),
  req('JSON schema', 'GET', '{{baseUrl}}/get?id=7&name=pen', { event: T(`pm.test("Matches the schema", () => pm.response.to.have.jsonSchema({
  type: "object",
  required: ["args", "headers", "url"],
  properties: { args: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } } }
}));`) }),
  req('1. Store a value', 'GET', '{{baseUrl}}/get?token={{$guid}}', { event: T(`const token = pm.response.json().args.token;
pm.collectionVariables.set("lastToken", token);
pm.test("Token stored", () => pm.expect(pm.collectionVariables.get("lastToken")).to.have.lengthOf(36));`) }),
  req('2. Use the stored value', 'GET', '{{baseUrl}}/get?token={{lastToken}}', { event: T(`pm.test("Same token comes back", () => pm.expect(pm.response.json().args.token).to.eql(pm.collectionVariables.get("lastToken")));`) }),
  req('Pre-request: HMAC signature', 'GET', '{{baseUrl}}/headers', { header: [{ key: 'X-Timestamp', value: '{{ts}}' }, { key: 'X-Signature', value: '{{signature}}' }], event: [P(`const ts = String(Date.now());
const signature = CryptoJS.HmacSHA256("GET\\n/headers\\n" + ts, pm.collectionVariables.get("secret")).toString(CryptoJS.enc.Hex);
pm.variables.set("ts", ts);
pm.variables.set("signature", signature);`), ...T(`pm.test("Signature sent", () => {
  const headers = pm.response.json().headers;
  const name = Object.keys(headers).find((k) => k.toLowerCase() === "x-signature");
  pm.expect(headers[name]).to.have.lengthOf(64);
});`)] }),
  req('pm.sendRequest in a script', 'GET', '{{baseUrl}}/get?from=main', { event: [P(`pm.sendRequest(pm.collectionVariables.get("baseUrl") + "/get?from=script", (err, res) => {
  pm.variables.set("scriptStatus", err ? "error" : String(res.code));
});`), ...T(`pm.test("The script request answered", () => pm.expect(pm.variables.get("scriptStatus")).to.eql("200"));`)] }),
  req('Skipped and conditional tests', 'GET', '{{baseUrl}}/status/404', { event: T(`pm.test.skip("Not ready yet", () => pm.expect(1).to.eql(2));
if (pm.response.code === 404) {
  pm.test("Missing resource answers 404", () => pm.response.to.have.status(404));
} else {
  pm.test("Found", () => pm.response.to.be.ok);
}`) }),
], { variable: [{ key: 'baseUrl', value: 'https://httpbin.org', type: 'string' }, { key: 'secret', value: 'my-hmac-secret', type: 'string' }, { key: 'lastToken', value: '', type: 'string' }] });

const httpbin = col('httpbin — HTTP behaviours', 'How the client handles HTTP itself, against **httpbin.org**: status codes, redirects, delays, compression, caching (ETag / If-None-Match), binary bodies, streams, content types and multipart uploads.', [
  folder('Status and redirects', [
    req('418 I\'m a teapot', 'GET', '{{bin}}/status/418', { event: T('pm.test("418", () => pm.response.to.have.status(418));') }),
    req('Redirect 3 times', 'GET', '{{bin}}/redirect/3', { event: T('pm.test("Ends at /get", () => pm.expect(pm.response.json().url).to.include("/get"));') }),
    req('Absolute redirect', 'GET', '{{bin}}/absolute-redirect/2'),
    req('Delay 1 s', 'GET', '{{bin}}/delay/1', { event: T('pm.test("Took a second", () => pm.expect(pm.response.responseTime).to.be.above(900));') }),
  ]),
  folder('Encoding and caching', [
    req('gzip', 'GET', '{{bin}}/gzip', { event: T('pm.test("Decompressed", () => pm.expect(pm.response.json().gzipped).to.be.true);') }),
    req('deflate', 'GET', '{{bin}}/deflate'),
    req('brotli', 'GET', '{{bin}}/brotli'),
    req('ETag: 304 when unchanged', 'GET', '{{bin}}/etag/v1', { header: [{ key: 'If-None-Match', value: '"v1"' }], event: T('pm.test("Not modified", () => pm.response.to.have.status(304));') }),
    req('Cache-Control', 'GET', '{{bin}}/cache/60'),
  ]),
  folder('Bodies and content types', [
    req('1 KB of random bytes', 'GET', '{{bin}}/bytes/1024', { event: T('pm.test("1024 bytes", () => pm.expect(pm.response.size().body).to.eql(1024));') }),
    req('Stream 5 lines', 'GET', '{{bin}}/stream/5'),
    req('XML', 'GET', '{{bin}}/xml'),
    req('HTML', 'GET', '{{bin}}/html'),
    req('PNG image', 'GET', '{{bin}}/image/png'),
    req('UUID', 'GET', '{{bin}}/uuid'),
    req('Anything — multipart', 'POST', '{{bin}}/anything', { body: { mode: 'formdata', formdata: [{ key: 'name', value: 'MyPostMaster', type: 'text' }, { key: 'note', value: '{{$randomLoremSentence}}', type: 'text' }] } }),
  ]),
  folder('Authorization', [
    req('Basic auth', 'GET', '{{bin}}/basic-auth/user/passwd', { auth: { type: 'basic', basic: [{ key: 'username', value: 'user' }, { key: 'password', value: 'passwd' }] }, event: T('pm.test("Authenticated", () => pm.expect(pm.response.json().authenticated).to.be.true);') }),
    req('Bearer', 'GET', '{{bin}}/bearer', { auth: { type: 'bearer', bearer: [{ key: 'token', value: 'abc.def.ghi' }] } }),
    req('Hidden basic auth (404 without it)', 'GET', '{{bin}}/hidden-basic-auth/user/passwd', { auth: { type: 'basic', basic: [{ key: 'username', value: 'user' }, { key: 'password', value: 'passwd' }] } }),
  ]),
], { variable: [{ key: 'bin', value: 'https://httpbin.org', type: 'string' }] });

const POSTS_CSV = 'userId,title,expectedStatus\n1,First post from the data file,201\n2,"A title, with a comma",201\n3,Third row,201\n4,한글 제목도 됩니다,201\n';
const dataDriven = col('Data-driven run (CSV)', 'The Collection Runner with a **CSV data file**: each row is one iteration and its columns are variables (`{{userId}}`, `{{title}}`, `{{expectedStatus}}`; in scripts `pm.iterationData.get("title")`). Open the runner — "Use the sample data (posts.csv)" loads the file that comes with this collection.', [
  req('Create a post for the row', 'POST', '{{api}}/posts', { header: [{ key: 'Content-Type', value: 'application/json; charset=UTF-8' }], body: json({ userId: '{{userId}}', title: '{{title}}', body: 'Iteration {{$randomInt}}' }), event: T(`pm.test("Status from the data file", () => pm.response.to.have.status(Number(pm.iterationData.get("expectedStatus"))));
pm.test("Title echoed", () => pm.expect(pm.response.json().title).to.eql(pm.iterationData.get("title")));`) }),
  req('Read the row\'s user', 'GET', '{{api}}/users/{{userId}}', { event: T(`pm.test("User of the row", () => pm.expect(pm.response.json().id).to.eql(Number(pm.iterationData.get("userId"))));`) }),
], { mypm: { sampleData: { name: 'posts.csv', text: POSTS_CSV } } });

// performance samples: settings like a JMeter test plan (mypm.perfPreset), opened by Performance test on the collection
const perfQuick = col('Performance — one API, quick check', 'A small **performance test of one API** (httpbin.org): 3 virtual users for 15 s after a 3 s ramp-up, a constant 500 ms timer, an expected-code assertion and pass criteria (P95 under 2 s, error rate under 1 %, Apdex at least 0.5). Open **Collection › Performance test**, or open the request and use **Request › Measure this request\'s performance**. Keep the load small on public services; point `{{baseUrl}}` at your own server for heavier tests.', [
  req('GET /get', 'GET', '{{baseUrl}}/get?probe={{$randomInt}}', { event: T('pm.test("Status 200", () => pm.response.to.have.status(200));') }),
], {
  variable: [{ key: 'baseUrl', value: 'https://httpbin.org', type: 'string' }],
  mypm: { perfPreset: { users: 3, rampUpSec: 3, durationSec: 15, loops: 0, profile: 'fixed', timerMode: 'constant', timerMs: 500, timerRange: 0, assertStatus: '2xx', assertMaxMs: 5000, apdexT: 500, apdexF: 2000, skipScripts: false, thresholds: { p95Ms: 2000, errorRatePct: 1, minApdex: 0.5 } } },
});

// answers come from the collection's own mock server (made and started by the runner): no network, no load on others
const mockEx = (name, method, path, code, bodyObj, extra = {}) => {
  const r = req(name, method, `{{mockUrl}}${path}`, extra);
  r.response = [{ id: id('e'), name: `${code}`, originalRequest: structuredClone(r.request), status: code === 201 ? 'Created' : 'OK', code, _postman_previewlanguage: 'json', header: [{ key: 'Content-Type', value: 'application/json' }], cookie: [], body: JSON.stringify(bodyObj, null, 2) }];
  return r;
};
const PRODUCTS_CSV = 'productId;quantity;coupon\n101;1;\n102;2;SPRING\n103;1;\n104;5;BULK\n105;3;\n106;1;SPRING\n';
const perfShop = col('Performance — shop API on a local mock (JMeter style)', 'A **load test that needs no network**: the runner starts this collection\'s **mock server** (30 ms answer delay + up to 60 ms jitter) and runs a thread group of 20 users (5 s ramp-up, 20 s), a Gaussian random timer (200 ± 50 ms), a CSV data set (products.csv, `;`-separated, shared by all users), assertions (2xx, under 500 ms) and pass criteria (P95 < 300 ms, errors < 1 %, at least 20 requests/s). See the **Summary / Aggregate Report**, **Graphs** and **Results tree**, and export **HTML**, **CSV** or **JTL** (open the JTL in JMeter: `jmeter -g file.jtl -o report`).', [
  mockEx('Health check', 'GET', '/health', 200, { status: 'UP', time: '{{$isoTimestamp}}' }),
  mockEx('List products', 'GET', '/products', 200, [{ id: 101, name: 'Pen', price: 1.5 }, { id: 102, name: 'Notebook', price: 4 }, { id: 103, name: 'Backpack', price: 39 }]),
  mockEx('Product by id', 'GET', '/products/{{productId}}', 200, { id: '{{$randomInt}}', name: '{{$randomProductName}}', price: '{{$randomPrice}}', stock: '{{$randomInt}}' }),
  mockEx('Add to cart', 'POST', '/cart', 201, { cartId: '{{$guid}}', items: 1 }, { header: [{ key: 'Content-Type', value: 'application/json' }], body: json({ productId: '{{productId}}', quantity: '{{quantity}}', coupon: '{{coupon}}' }) }),
  mockEx('Checkout', 'POST', '/orders', 201, { orderId: '{{$guid}}', status: 'CREATED', total: '{{$randomPrice}}' }, { header: [{ key: 'Content-Type', value: 'application/json' }], body: json({ cart: 'current', payment: 'card' }) }),
], {
  variable: [{ key: 'mockUrl', value: '', type: 'string' }],
  mypm: {
    sampleData: { name: 'products.csv', text: PRODUCTS_CSV },
    perfPreset: { users: 20, rampUpSec: 5, durationSec: 20, loops: 0, profile: 'fixed', timerMode: 'gaussian', timerMs: 200, timerRange: 50, throughputPerMin: 0, dataDelimiter: 'auto', dataSharing: 'all', dataEof: 'recycle', assertStatus: '2xx', assertMaxMs: 500, assertMaxBytes: 0, apdexT: 100, apdexF: 400, skipScripts: true, useMock: true, mockDelayMs: 30, mockJitterMs: 60, thresholds: { p95Ms: 300, errorRatePct: 1, minThroughput: 20, minApdex: 0.7 } },
  },
});

const LOGINS_CSV = 'username,password,expect\nalice,wonderland,200\nbob,builder,200\ncarol,singer,200\ndave,wrong-password,401\neve,secret,200\nfrank,tank,200\n';
const perfLogin = col('Performance — CSV logins, spike and loops (JMeter style)', 'A **data-driven load test on a local mock**: each user takes the next row of logins.csv (`{{username}}`, `{{password}}`, `{{expect}}`); the data set does **not** recycle, so users stop when the rows run out — like JMeter\'s "Stop thread on EOF". 6 users, 2 loops each, a **spike** load profile and a uniform random timer (100–300 ms). One row has a wrong password: the test script expects 401 for it, the assertion counts the 401 as a failure, so the error rate shows in the **Codes & errors** listener.', [
  mockEx('Log in', 'POST', '/login', 200, { token: '{{$guid}}', expiresIn: 3600 }, { header: [{ key: 'Content-Type', value: 'application/json' }], body: json({ username: '{{username}}', password: '{{password}}' }), event: T('pm.test("Expected answer for the row", () => pm.expect([200, 401]).to.include(pm.response.code));') }),
  mockEx('My profile', 'GET', '/me', 200, { username: '{{$randomUserName}}', plan: 'pro' }),
], {
  variable: [{ key: 'mockUrl', value: '', type: 'string' }],
  mypm: {
    sampleData: { name: 'logins.csv', text: LOGINS_CSV },
    perfPreset: { users: 6, rampUpSec: 0, durationSec: 30, loops: 2, profile: 'spike', timerMode: 'uniform', timerMs: 100, timerRange: 200, dataSharing: 'all', dataEof: 'stop', assertStatus: '2xx', assertMaxMs: 1000, apdexT: 200, apdexF: 800, skipScripts: false, useMock: true, mockDelayMs: 20, mockJitterMs: 40, thresholds: { errorRatePct: 5, p95Ms: 400 } },
  },
});
// the wrong password answers 401: a second example of the login request; the pre-request script asks the mock for the
// answer the data row expects (x-mock-response-code = the row's expect column)
perfLogin.item[0].response.push({ id: id('e'), name: '401', originalRequest: structuredClone(perfLogin.item[0].request), status: 'Unauthorized', code: 401, _postman_previewlanguage: 'json', header: [{ key: 'Content-Type', value: 'application/json' }], cookie: [], body: '{ "error": "invalid credentials" }' });
perfLogin.item[0].event.unshift(ev('prerequest', 'pm.request.headers.upsert({ key: "x-mock-response-code", value: pm.iterationData.get("expect") || "200" });'));

export const SAMPLE_COLLECTIONS = [
  { id: 'echo', icon: 'collection', collection: echo, environment: 'Sample environment' },
  { id: 'crud', icon: 'collection', collection: crud, environment: 'Sample environment' },
  { id: 'graphql', icon: 'graphql', collection: gql },
  { id: 'realtime', icon: 'websocket', collection: realtime },
  { id: 'tests', icon: 'testScript', collection: tests },
  { id: 'httpbin', icon: 'network', collection: httpbin },
  { id: 'data', icon: 'csvFile', collection: dataDriven, environment: 'Sample environment' },
  { id: 'perfQuick', icon: 'performance', collection: perfQuick },
  { id: 'perfShop', icon: 'performance', collection: perfShop },
  { id: 'perfLogin', icon: 'performance', collection: perfLogin },
];

export const SAMPLE_ENVIRONMENTS = [
  { id: 'sampleenv000000000001', name: 'Sample environment', values: [{ key: 'api', value: 'https://jsonplaceholder.typicode.com', type: 'default', enabled: true }, { key: 'postId', value: '1', type: 'default', enabled: true }, { key: 'password', value: 's3cret', type: 'secret', enabled: true }], _postman_variable_scope: 'environment', color: '#30a46c' },
];
