// Sample collections (start page and first start): public test services, so they work without an account.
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

const echo = col('Postman Echo — basics', 'Requests to **postman-echo.com**: every HTTP method, query and form data, headers, cookies, authorization (Basic, Digest, Bearer) and test scripts. The `{{baseUrl}}` collection variable holds the address.', [
  folder('Request methods', [
    req('GET with query', 'GET', '{{baseUrl}}/get?foo1=bar1&foo2=bar2', { event: [ev('test', `${statusTest}\npm.test("Echoes the query", function () {\n    const json = pm.response.json();\n    pm.expect(json.args.foo1).to.eql("bar1");\n});`)], response: [{ id: id('e'), name: 'OK', originalRequest: { method: 'GET', url: url('{{baseUrl}}/get?foo1=bar1&foo2=bar2'), header: [] }, status: 'OK', code: 200, _postman_previewlanguage: 'json', header: [{ key: 'Content-Type', value: 'application/json; charset=utf-8' }], body: '{\n  "args": { "foo1": "bar1", "foo2": "bar2" },\n  "url": "https://postman-echo.com/get?foo1=bar1&foo2=bar2"\n}' }] }),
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
    req('Basic Auth', 'GET', '{{baseUrl}}/basic-auth', { auth: { type: 'basic', basic: [{ key: 'username', value: 'postman' }, { key: 'password', value: 'password' }] }, event: [ev('test', 'pm.test("Authenticated", function () {\n    pm.expect(pm.response.json().authenticated).to.be.true;\n});')] }),
    req('Digest Auth', 'GET', '{{baseUrl}}/digest-auth', { auth: { type: 'digest', digest: [{ key: 'username', value: 'postman' }, { key: 'password', value: 'password' }, { key: 'algorithm', value: 'MD5' }] } }),
    req('Bearer token', 'GET', '{{baseUrl}}/get', { auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] } }),
    req('API key in query', 'GET', '{{baseUrl}}/get', { auth: { type: 'apikey', apikey: [{ key: 'key', value: 'api_key' }, { key: 'value', value: '{{apiKey}}' }, { key: 'in', value: 'query' }] } }),
  ]),
  folder('Utilities', [
    req('Response status', 'GET', '{{baseUrl}}/status/201', { event: [ev('test', 'pm.test("Created", function () {\n    pm.response.to.have.status(201);\n});')] }),
    req('Delay 2 s', 'GET', '{{baseUrl}}/delay/2', { event: [ev('test', 'pm.test("Took longer than a second", function () {\n    pm.expect(pm.response.responseTime).to.be.above(1000);\n});')] }),
    req('GZip', 'GET', '{{baseUrl}}/gzip'),
    req('Current time', 'GET', '{{baseUrl}}/time/now'),
    req('Visualize the response', 'GET', '{{baseUrl}}/get?a=1&b=2&c=3', { event: [ev('test', 'const template = `<table><tr><th>Key</th><th>Value</th></tr>{{#each args}}<tr><td>{{@key}}</td><td>{{this}}</td></tr>{{/each}}</table>`;\npm.visualizer.set(template, pm.response.json());')] }),
  ]),
], { variable: [{ key: 'baseUrl', value: 'https://postman-echo.com', type: 'string' }, { key: 'token', value: 'my-secret-token', type: 'string' }, { key: 'apiKey', value: 'abc123', type: 'string' }], event: [ev('prerequest', 'pm.variables.set("requestedAt", new Date().toISOString());')] });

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
const realtime = col('Real-time protocols', 'WebSocket, Socket.IO, Server-Sent Events, MQTT and gRPC against public test servers. Press Connect (or Invoke for gRPC).', [
  rt('WebSocket echo', 'websocket', 'wss://ws.postman-echo.com/raw', { messages: [{ id: id('m'), name: 'Hello', kind: 'text', data: 'Hello from MyPostMaster' }, { id: id('m'), name: 'JSON', kind: 'json', data: '{\n  "type": "ping",\n  "at": "{{$isoTimestamp}}"\n}' }] }),
  rt('Socket.IO echo', 'socketio', 'https://ws.postman-echo.com/socketio', { version: 4, events: [{ name: 'message', listen: true }] }),
  rt('SSE — Wikimedia recent changes', 'sse', 'https://stream.wikimedia.org/v2/stream/recentchange'),
  rt('MQTT — test.mosquitto.org', 'mqtt', 'mqtt://test.mosquitto.org:1883', { topics: [{ topic: 'mypostmaster/demo/#', qos: 0, enabled: true }], messages: [{ topic: 'mypostmaster/demo/hello', payload: '{"hello":"world"}', qos: 0, retain: false }] }),
  rt('MQTT over WebSocket', 'mqtt', 'wss://test.mosquitto.org:8081', { topics: [{ topic: 'mypostmaster/demo/#', qos: 0, enabled: true }] }),
  rt('gRPC — grpcb.in (reflection)', 'grpc', 'grpcb.in:9000', { service: 'hello.HelloService', method: 'SayHello', message: '{\n  "greeting": "MyPostMaster"\n}' }),
]);

export const SAMPLE_COLLECTIONS = [
  { id: 'echo', icon: 'collection', collection: echo, environment: 'Sample environment' },
  { id: 'crud', icon: 'collection', collection: crud, environment: 'Sample environment' },
  { id: 'graphql', icon: 'graphql', collection: gql },
  { id: 'realtime', icon: 'websocket', collection: realtime },
];

export const SAMPLE_ENVIRONMENTS = [
  { id: 'sampleenv000000000001', name: 'Sample environment', values: [{ key: 'api', value: 'https://jsonplaceholder.typicode.com', type: 'default', enabled: true }, { key: 'postId', value: '1', type: 'default', enabled: true }, { key: 'password', value: 's3cret', type: 'secret', enabled: true }], _postman_variable_scope: 'environment', color: '#30a46c' },
];
