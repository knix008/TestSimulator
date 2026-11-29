// Import / export (src/domain/convert) and URL helpers (src/domain/url.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import YAML from 'yaml';
import { buildSchema, introspectionFromSchema, parse as gqlParse } from 'graphql';
import {
  detectFormat, importAny, parseCurl, exportCollection, exportEnvironment, exportGlobals, exportDump, exportOpenApi, exportHar,
} from '../../src/domain/convert/index.js';
import { parseUrl, buildRaw, queryFromRaw, setQuery, syncQuery, pathVariables, encodeUrl } from '../../src/domain/url.js';

const FIX = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'convert');
const fx = (name) => readFileSync(join(FIX, name), 'utf8');

const ID_KEYS = new Set(['id', '_postman_id']);
function stripIds(v) {
  if (Array.isArray(v)) return v.map(stripIds);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!ID_KEYS.has(k)) o[k] = stripIds(x);
    return o;
  }
  return v;
}
function allRequests(items, out = [], path = []) {
  for (const it of items || []) {
    if (it.item) allRequests(it.item, out, [...path, it.name]);
    else out.push({ ...it, folderPath: path });
  }
  return out;
}
const byName = (col, name) => allRequests(col.item).find((r) => r.name === name);
const hdr = (req, k) => req.header.find((h) => h.key.toLowerCase() === k.toLowerCase())?.value;
const ID_RE = /^[0-9a-z]{20}$/;

// ------------------------------------------------------------------ url.js
describe('url.js', () => {
  test('parseUrl splits a URL into Postman parts and keeps {{vars}} intact', () => {
    const u = parseUrl('https://{{host}}.example.com:8443/api/v1/users/:id/files/{{file.name}}?a=1&b=&c&d={{x&y}}#top');
    assert.equal(u.protocol, 'https');
    assert.deepEqual(u.host, ['{{host}}', 'example', 'com']);
    assert.equal(u.port, '8443');
    assert.deepEqual(u.path, ['api', 'v1', 'users', ':id', 'files', '{{file.name}}']);
    assert.deepEqual(u.query, [{ key: 'a', value: '1' }, { key: 'b', value: '' }, { key: 'c', value: null }, { key: 'd', value: '{{x&y}}' }]);
    assert.equal(u.hash, 'top');
    assert.deepEqual(u.variable, [{ key: 'id', value: '' }]);
    assert.equal(buildRaw(u), u.raw);
  });
  test('parseUrl with a variable host, port variable, no path', () => {
    const u = parseUrl('{{baseUrl}}/pets');
    assert.deepEqual(u.host, ['{{baseUrl}}']);
    assert.deepEqual(u.path, ['pets']);
    assert.equal(u.protocol, undefined);
    const v = parseUrl('http://localhost:{{port}}');
    assert.equal(v.port, '{{port}}');
    assert.equal(v.path, undefined);
    assert.equal(buildRaw(v), 'http://localhost:{{port}}');
    assert.equal(parseUrl('http://[::1]:8080/x').port, '8080');
  });
  test('queryFromRaw / setQuery / syncQuery', () => {
    assert.deepEqual(queryFromRaw('http://x/?q={{term}}&n=1#h'), [{ key: 'q', value: '{{term}}' }, { key: 'n', value: '1' }]);
    const kvs = [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }, { key: 'c', value: '{{v}}' }];
    assert.equal(setQuery('{{base}}/x?old=1#frag', kvs), '{{base}}/x?a=1&c={{v}}#frag');
    assert.equal(setQuery('http://x/y?z=1', []), 'http://x/y');
    const u = syncQuery(parseUrl('http://x/:id?z=1'), kvs);
    assert.equal(u.raw, 'http://x/:id?a=1&c={{v}}');
    assert.equal(u.query.length, 3);
    assert.equal(u.query[1].disabled, true);
  });
  test('pathVariables', () => {
    assert.deepEqual(pathVariables('https://h:80/a/:id/b/:sub?x=:no'), ['id', 'sub']);
    assert.deepEqual(pathVariables('{{u}}/plain'), []);
  });
  test('encodeUrl encodes only what must be encoded', () => {
    assert.equal(encodeUrl('https://h/a b/ü?q=x y&e=caf\u00e9&p=50%25&bad=%zz#f g'), 'https://h/a%20b/%C3%BC?q=x%20y&e=caf%C3%A9&p=50%25&bad=%25zz#f%20g');
    assert.equal(encodeUrl('https://h/p?a="1"&b=\'2\'&c=<3>'), 'https://h/p?a=%221%22&b=%272%27&c=%3C3%3E');
    assert.equal(encodeUrl('https://h/already%20done?x=%2F'), 'https://h/already%20done?x=%2F');
    assert.equal(encodeUrl('https://h/😀'), 'https://h/%F0%9F%98%80');
  });
});

// ------------------------------------------------------------------ detect
describe('detectFormat', () => {
  const cases = [
    ['postman-v21.json', 'postman-collection', 'v2.1'],
    ['postman-v20.json', 'postman-collection', 'v2.0'],
    ['postman-v1.json', 'postman-collection', 'v1'],
    ['environment.json', 'postman-environment'],
    ['globals.json', 'postman-globals'],
    ['dump.json', 'postman-dump', '1'],
    ['petstore-openapi3.yaml', 'openapi', '3.0.3'],
    ['petstore-swagger2.json', 'swagger', '2.0'],
    ['sample.har', 'har', '1.2'],
    ['insomnia-v4.json', 'insomnia', '4'],
    ['api.raml', 'raml', '1.0'],
    ['calculator.wsdl', 'wsdl', '1.1'],
    ['schema.graphql', 'graphql', 'sdl'],
    ['curl-bash.sh', 'curl'],
    ['curl-cmd.txt', 'curl'],
    ['curl-powershell.txt', 'curl'],
  ];
  for (const [file, format, version] of cases) {
    test(`${file} → ${format}${version ? ` ${version}` : ''}`, () => {
      const d = detectFormat(fx(file), file);
      assert.equal(d.format, format);
      if (version) assert.equal(d.version, version);
      assert.ok(d.confidence > 0.5);
    });
  }
  test('OpenAPI 3.1 JSON, Insomnia YAML, introspection JSON, plain URL, unknown', () => {
    assert.deepEqual(detectFormat(JSON.stringify({ openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {} })), { format: 'openapi', version: '3.1.0', confidence: 1 });
    assert.equal(detectFormat(YAML.stringify(JSON.parse(fx('insomnia-v4.json')))).format, 'insomnia');
    const intro = introspectionFromSchema(buildSchema(fx('schema.graphql')));
    assert.equal(detectFormat(JSON.stringify({ data: intro })).version, 'introspection');
    assert.equal(detectFormat(JSON.stringify(intro)).format, 'graphql');
    assert.equal(detectFormat('https://example.com/a?b=1').format, 'url');
    assert.equal(detectFormat('{{baseUrl}}/users').format, 'url');
    assert.equal(detectFormat('hello world').format, 'unknown');
    assert.equal(detectFormat('<html><body/></html>').format, 'unknown');
  });
});

// ------------------------------------------------------------------ Postman
describe('Postman collections', () => {
  test('v2.1 import: structure, auth, scripts, examples, variables, fresh ids', () => {
    const { collections, warnings } = importAny(fx('postman-v21.json'), 'postman-v21.json');
    assert.equal(warnings.length, 0);
    const c = collections[0];
    assert.equal(c.info.name, 'Shop API');
    assert.notEqual(c.info._postman_id, '8a1c2f3e-0000-4000-8000-000000000021');
    assert.match(c.info._postman_id, ID_RE);
    assert.equal(c.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
    assert.equal(c.auth.type, 'bearer');
    assert.equal(c.variable.find((v) => v.key === 'token').type, 'secret');
    assert.deepEqual(c.item.map((i) => i.name), ['Customers', 'Orders', 'Health']);
    assert.equal(c.item[0].auth.type, 'basic');
    const list = byName(c, 'List customers');
    assert.match(list.id, ID_RE);
    assert.equal(list.request.url.query.length, 3);
    assert.equal(list.request.url.query[2].disabled, true);
    assert.equal(list.request.url.query[1].description, 'page size');
    assert.equal(list.request.header[1].disabled, true);
    assert.equal(list.event[0].listen, 'test');
    assert.equal(list.response[0].code, 200);
    assert.equal(list.response[0].originalRequest.url.raw, '{{baseUrl}}/customers?page=1');
    const get = byName(c, 'Get customer');
    assert.deepEqual(get.request.url.variable, [{ key: 'id', value: '42', description: 'Customer id' }]);
    const up = byName(c, 'Upload avatar');
    assert.equal(up.request.url.raw, '{{baseUrl}}/customers/42/avatar');
    assert.deepEqual(up.request.body.formdata[1], { key: 'file', type: 'file', src: '/tmp/avatar.png' });
    const order = byName(c, 'Create order');
    assert.deepEqual(order.request.auth, { type: 'noauth' });
    assert.equal(order.event.length, 2);
    assert.equal(order.request.body.options.raw.language, 'json');
    const login = byName(c, 'Login form');
    assert.equal(login.request.url.port, '8443');
    assert.equal(login.request.body.urlencoded[1].disabled, true);
    assert.equal(byName(c, 'Search (GraphQL)').request.body.graphql.variables, '{"q": "pen"}');
    assert.equal(byName(c, 'Health').request.method, 'HEAD');
    assert.equal(byName(c, 'Health').request.auth, undefined, 'absent auth = inherit');
  });

  test('v2.1 round trip import → export → import is equal (ignoring ids)', () => {
    const a = importAny(fx('postman-v21.json')).collections[0];
    const exported = exportCollection(a, 'v2.1');
    assert.equal(exported.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
    const b = importAny(JSON.stringify(exported)).collections[0];
    assert.deepEqual(stripIds(b), stripIds(a));
    const twice = importAny(JSON.stringify(exportCollection(b))).collections[0];
    assert.deepEqual(stripIds(twice), stripIds(a));
  });

  test('v2.0 import converts object auth, description objects and edgegrid; v2.0 export writes objects back', () => {
    const c = importAny(fx('postman-v20.json')).collections[0];
    assert.equal(c.info.description, 'Old export');
    assert.equal(c.auth.type, 'apikey');
    assert.deepEqual(c.auth.apikey.map((p) => [p.key, p.value]), [['key', 'X-API-Key'], ['value', '{{apiKey}}'], ['in', 'header']]);
    const ping = byName(c, 'Ping');
    assert.equal(ping.request.auth.basic.find((p) => p.key === 'username').value, 'u');
    assert.equal(ping.request.url.query[0].key, 'x');
    const edge = byName(c, 'Edge');
    assert.equal(edge.request.method, 'PURGE');
    assert.equal(edge.request.auth.type, 'akamai');
    const v20 = exportCollection(c, 'v2.0');
    assert.match(v20.info.schema, /v2\.0\.0/);
    assert.deepEqual(v20.auth.apikey, { key: 'X-API-Key', value: '{{apiKey}}', in: 'header' });
    assert.deepEqual(v20.item[0].request.auth, { type: 'basic', basic: { username: 'u', password: 'p' } });
    assert.equal(v20.item[1].request.auth.type, 'edgegrid');
    const v21 = exportCollection(c, 'v2.1');
    assert.equal(v21.item[1].request.auth.type, 'edgegrid');
    assert.ok(Array.isArray(v21.item[1].request.auth.edgegrid));
    const back = importAny(JSON.stringify(v20)).collections[0];
    assert.deepEqual(stripIds(back), stripIds(c));
  });

  test('v1 import: folders (nested), headers string, helpers, data modes, scripts, responses', () => {
    const c = importAny(fx('postman-v1.json')).collections[0];
    assert.equal(c.info.name, 'Old Collection v1');
    assert.equal(c.info.description, 'From Postman 4');
    assert.deepEqual(c.item.map((i) => i.name), ['Users', 'Login']);
    const users = c.item[0];
    assert.deepEqual(users.item.map((i) => i.name), ['Admin', 'Get user', 'Create user']);
    assert.equal(users.item[0].item[0].name, 'Upload');
    const get = byName(c, 'Get user');
    assert.deepEqual(get.request.header, [{ key: 'Accept', value: 'application/json' }, { key: 'X-Old', value: '1', disabled: true }]);
    assert.equal(get.request.url.variable[0].value, '5');
    assert.equal(get.request.body, undefined);
    assert.equal(get.event[0].listen, 'test');
    assert.equal(get.response[0].body, '{"id":5}');
    assert.equal(get.response[0].code, 200);
    const create = byName(c, 'Create user');
    assert.equal(create.request.body.raw, '{"name":"Lee"}');
    assert.equal(create.request.body.options.raw.language, 'json');
    assert.equal(create.request.auth.type, 'basic');
    assert.equal(create.event[0].listen, 'prerequest');
    const login = byName(c, 'Login');
    assert.equal(login.request.body.mode, 'urlencoded');
    assert.equal(login.request.body.urlencoded[1].disabled, true);
    const upload = byName(c, 'Upload');
    assert.deepEqual(upload.request.body.formdata[0], { key: 'doc', type: 'file', src: 'C:\\docs\\a.pdf' });
  });

  test('environment, globals and dump import; exporters', () => {
    const e = importAny(fx('environment.json')).environments[0];
    assert.equal(e.name, 'Staging');
    assert.match(e.id, ID_RE);
    assert.equal(e._postman_variable_scope, 'environment');
    assert.deepEqual(e.values.map((v) => [v.key, v.type, v.enabled]), [['baseUrl', 'default', true], ['token', 'secret', true], ['old', 'default', false]]);
    const g = importAny(fx('globals.json')).globals;
    assert.equal(g.id, 'globals');
    assert.equal(g.values[1].type, 'secret');
    const d = importAny(fx('dump.json'));
    assert.deepEqual(d.collections.map((c) => c.info.name), ['Dumped v1', 'Dumped v2']);
    assert.equal(allRequests(d.collections[0].item)[0].request.url.raw, 'https://dump.example.com/ping');
    assert.deepEqual(d.environments.map((x) => x.name), ['Dev', 'Prod']);
    assert.equal(d.globals.values[0].key, 'g1');

    const ee = exportEnvironment(e);
    assert.equal(ee._postman_variable_scope, 'environment');
    assert.ok(ee._postman_exported_at);
    assert.equal(importAny(JSON.stringify(ee)).environments[0].values.length, 3);
    const eg = exportGlobals(g);
    assert.equal(eg._postman_variable_scope, 'globals');
    assert.equal(detectFormat(JSON.stringify(eg)).format, 'postman-globals');
    const dump = exportDump({ collections: d.collections, environments: d.environments, globals: d.globals });
    assert.equal(dump.version, 1);
    const again = importAny(JSON.stringify(dump));
    assert.equal(again.collections.length, 2);
    assert.deepEqual(stripIds(again.collections), stripIds(d.collections));
    assert.equal(again.environments.length, 2);
    assert.equal(again.globals.values[0].value, 'v1');
  });
});

// ------------------------------------------------------------------ OpenAPI / Swagger
describe('OpenAPI', () => {
  test('OpenAPI 3 YAML import: tags, baseUrl, params, bodies, auth, examples, $ref (nested & circular)', () => {
    const { collections } = importAny(fx('petstore-openapi3.yaml'), 'petstore.yaml');
    const c = collections[0];
    assert.equal(c.info.name, 'Swagger Petstore');
    assert.equal(c.info.version, '1.0.7');
    assert.deepEqual(c.variable, [{ key: 'baseUrl', value: 'https://api.petstore.example.com/v1', type: 'string' }]);
    assert.equal(c.auth.type, 'apikey');
    assert.deepEqual(c.auth.apikey.map((p) => p.value), ['X-API-Key', '{{apiKey}}', 'header']);
    assert.deepEqual(c.item.map((i) => i.name), ['pet', 'store', 'Health check']);
    assert.equal(c.item[0].description, 'Everything about your pets');
    const list = byName(c, 'List pets');
    assert.equal(list.request.url.raw, '{{baseUrl}}/pets?limit=25&status=available');
    assert.deepEqual(list.request.url.query.map((q) => [q.key, q.value]), [['limit', '25'], ['status', 'available']]);
    assert.equal(list.request.url.query[1].description, '(Required) Status filter');
    assert.equal(hdr(list.request, 'X-Trace-Id'), '3fa85f64-5717-4562-b3fc-2c963f66afa6');
    assert.equal(hdr(list.request, 'Accept'), 'application/json');
    assert.equal(list.request.auth, undefined);
    assert.equal(list.response.length, 2);
    const okBody = JSON.parse(list.response[0].body);
    assert.equal(okBody[0].name, 'doggie');
    assert.equal(okBody[0].id, 10);
    assert.deepEqual(okBody[0].category.parent, {}, 'circular $ref stops');
    assert.equal(okBody[0].category.name, 'Dogs');
    assert.equal(list.response[0].header.find((h) => h.key === 'x-next').value, '<string>');
    assert.equal(list.response[1].code, 500);
    const create = byName(c, 'Create a pet');
    assert.equal(create.request.method, 'POST');
    assert.equal(create.request.body.mode, 'raw');
    assert.deepEqual(Object.keys(JSON.parse(create.request.body.raw)).sort(), ['born', 'category', 'id', 'name', 'tag']);
    assert.equal(create.request.auth.type, 'oauth2');
    const oauth = Object.fromEntries(create.request.auth.oauth2.map((p) => [p.key, p.value]));
    assert.equal(oauth.grant_type, 'authorization_code');
    assert.equal(oauth.accessTokenUrl, 'https://auth.petstore.example.com/token');
    assert.equal(oauth.scope, 'write:pets read:pets');
    assert.deepEqual(create.response.map((r) => JSON.parse(r.body).name), ['Rex', 'Tom']);
    const show = byName(c, 'Info for a specific pet');
    assert.equal(show.request.url.raw, '{{baseUrl}}/pets/:petId');
    assert.deepEqual(show.request.url.variable, [{ key: 'petId', value: '10', description: '(Required) The id of the pet' }]);
    assert.equal(hdr(show.request, 'Cookie'), 'session=abc');
    assert.deepEqual(byName(c, 'Delete a pet').request.auth, { type: 'noauth' });
    const photo = byName(c, 'Upload a photo');
    assert.deepEqual(photo.request.body.formdata, [{ key: 'caption', value: 'Sunny day', type: 'text' }, { key: 'file', type: 'file', src: '' }]);
    assert.equal(photo.request.url.variable[0].value, '<integer>');
    const login = byName(c, 'Store login');
    assert.equal(login.request.body.mode, 'urlencoded');
    assert.deepEqual(login.request.body.urlencoded.map((k) => [k.key, k.value]), [['username', 'kim'], ['password', '********']]);
    assert.equal(login.request.auth.type, 'basic');
    assert.equal(login.response[0].body, 'welcome');
  });

  test('folderStrategy paths nests folders by path segment', () => {
    const c = importAny(fx('petstore-openapi3.yaml'), '', { folderStrategy: 'paths' }).collections[0];
    assert.deepEqual(c.item.map((i) => i.name), ['pets', 'store', 'health']);
    const pets = c.item[0];
    assert.deepEqual(pets.item.filter((i) => i.request).map((i) => i.name), ['List pets', 'Create a pet']);
    const petId = pets.item.find((i) => i.name === '{petId}');
    assert.ok(petId.item.some((i) => i.name === 'photo'));
  });

  test('Swagger 2.0 import: host/basePath, body, formData (urlencoded & multipart), refs, auth', () => {
    const c = importAny(fx('petstore-swagger2.json')).collections[0];
    assert.equal(c.variable[0].value, 'https://petstore.swagger.example.com/v2');
    assert.deepEqual(c.item.map((i) => i.name), ['pet', 'user']);
    const add = byName(c, 'Add a new pet');
    const body = JSON.parse(add.request.body.raw);
    assert.equal(body.name, 'doggie');
    assert.deepEqual(Object.keys(body.category), ['id', 'name']);
    assert.equal(body.status, 'available');
    assert.equal(add.request.auth.type, 'oauth2');
    const find = byName(c, 'Find pet by ID');
    assert.equal(find.request.url.raw, '{{baseUrl}}/pet/:petId');
    assert.equal(find.request.url.variable[0].description, '(Required) ID of pet');
    assert.equal(find.request.auth.type, 'apikey');
    assert.deepEqual(JSON.parse(find.response[0].body), { id: 3, name: 'Fido', status: 'sold' });
    const upd = byName(c, 'Updates a pet with form data');
    assert.equal(upd.request.body.mode, 'urlencoded');
    assert.equal(hdr(upd.request, 'content-type'), 'application/x-www-form-urlencoded');
    const img = byName(c, 'uploads an image');
    assert.equal(img.request.body.mode, 'formdata');
    assert.equal(img.request.body.formdata[1].type, 'file');
    const login = byName(c, 'Logs user into the system');
    assert.equal(login.request.url.raw, '{{baseUrl}}/user/login?username=kim');
    assert.equal(hdr(login.request, 'X-Request-Id'), '<string>');
    assert.equal(byName(c, 'Finds Pets by status').request.url.query[0].value, 'available');
  });

  test('round trip: OpenAPI import → exportOpenApi (3.0.3 JSON and 3.1.0 YAML) → import keeps paths, methods, params', () => {
    const a = importAny(fx('petstore-openapi3.yaml')).collections[0];
    const shape = (col) => allRequests(col.item).map((r) => ({
      method: r.request.method, raw: r.request.url.raw.split('?')[0],
      query: (r.request.url.query || []).map((q) => q.key), vars: (r.request.url.variable || []).map((v) => v.key),
      headers: r.request.header.map((h) => h.key).filter((k) => !/^(accept|content-type|cookie)$/i.test(k)), body: r.request.body?.mode,
    })).sort((x, y) => (x.raw + x.method).localeCompare(y.raw + y.method));
    for (const opts of [{ version: '3.0.3', format: 'json' }, { version: '3.1.0', format: 'yaml' }]) {
      const text = exportOpenApi(a, opts);
      const doc = opts.format === 'json' ? JSON.parse(text) : YAML.parse(text);
      assert.equal(doc.openapi, opts.version);
      assert.deepEqual(doc.servers, [{ url: 'https://api.petstore.example.com/v1' }]);
      assert.deepEqual(Object.keys(doc.paths).sort(), ['/health', '/pets', '/pets/{petId}', '/pets/{petId}/photo', '/store/login']);
      assert.deepEqual(Object.keys(doc.paths['/pets']).sort(), ['get', 'post']);
      const listParams = doc.paths['/pets'].get.parameters;
      assert.deepEqual(listParams.map((p) => `${p.in}:${p.name}`), ['query:limit', 'query:status', 'header:X-Trace-Id']);
      assert.equal(listParams[0].schema.type, 'integer');
      assert.equal(listParams[1].required, true);
      assert.equal(doc.paths['/pets/{petId}'].get.parameters[0].in, 'path');
      assert.ok(doc.components.securitySchemes.apiKeyAuth);
      assert.deepEqual(doc.security, [{ apiKeyAuth: [] }]);
      assert.deepEqual(doc.paths['/pets/{petId}'].delete.security, []);
      assert.ok(doc.paths['/pets'].post.requestBody.content['application/json'].schema.properties.category);
      assert.ok(doc.paths['/pets'].post.responses['201']);
      assert.equal(doc.paths['/pets/{petId}/photo'].post.requestBody.content['multipart/form-data'].schema.properties.file.format, 'binary');
      assert.deepEqual(doc.paths['/pets'].get.tags, ['pet']);
      const b = importAny(text, `api.${opts.format}`).collections[0];
      assert.deepEqual(shape(b), shape(a));
    }
  });

  test('exportOpenApi from a hand-made collection (absolute URLs, :vars, {{vars}} in path, examples)', () => {
    const col = importAny(fx('postman-v21.json')).collections[0];
    const doc = JSON.parse(exportOpenApi(col));
    assert.deepEqual(doc.servers.map((s) => s.url).sort(), ['https://auth.example.com:8443', 'https://shop.example.com/api']);
    assert.ok(doc.paths['/customers/{id}'].get.parameters.some((p) => p.name === 'id' && p.in === 'path' && p.example === 42));
    assert.ok(doc.paths['/customers'].get.responses['200'].content['application/json'].example);
    assert.equal(doc.paths['/login'].post.requestBody.content['application/x-www-form-urlencoded'].schema.properties.user.example, 'kim');
    assert.deepEqual(doc.paths['/graphql'].post.requestBody.content['application/json'].example.variables, { q: 'pen' });
    assert.equal(doc.paths['/orders'].post.security.length, 0);
    assert.deepEqual(doc.paths['/customers'].get.security, [{ basicAuth: [] }]);
    assert.ok(doc.components.securitySchemes.bearerAuth);
  });
});

// ------------------------------------------------------------------ cURL
describe('cURL', () => {
  test('bash: quotes, $\'…\', escaped quote, cookies, -k -L, --data-raw JSON with backslash and $', () => {
    const it = parseCurl(fx('curl-bash.sh'));
    const r = it.request;
    assert.equal(r.method, 'PATCH');
    assert.equal(r.url.raw, 'https://api.example.com/v1/items?sort=desc');
    assert.equal(hdr(r, 'Authorization'), 'Bearer abc.def');
    assert.equal(hdr(r, 'X-Note'), "it's \u00e9");
    assert.equal(hdr(r, 'Cookie'), 'sid=123; theme=dark');
    assert.equal(r.body.mode, 'raw');
    assert.equal(r.body.raw, '{"name":"O\'Brien","path":"C:\\\\tmp","cost":"$5"}');
    assert.deepEqual(JSON.parse(r.body.raw), { name: "O'Brien", path: 'C:\\tmp', cost: '$5' });
    assert.equal(r.body.options.raw.language, 'json');
    assert.deepEqual(it.protocolProfileBehavior, { strictSSL: false, followRedirects: true });
  });
  test('Windows cmd (Chrome "Copy as cURL (cmd)"): ^ escapes and continuations', () => {
    const r = parseCurl(fx('curl-cmd.txt')).request;
    assert.equal(r.method, 'POST');
    assert.equal(r.url.raw, 'https://api.example.com/v1/search?q=a%20b&page=2');
    assert.equal(hdr(r, 'user-agent'), 'Mozilla/5.0 (Windows NT 10.0)');
    assert.deepEqual(JSON.parse(r.body.raw), { term: 'a b & c', n: 1 });
  });
  test('Windows cmd plain double quotes with \\" escapes', () => {
    const r = parseCurl('curl -X POST "http://localhost:3000/api" -H "Content-Type: application/json" -d "{\\"a\\":\\"b c\\"}"').request;
    assert.deepEqual(JSON.parse(r.body.raw), { a: 'b c' });
    const r2 = parseCurl('curl "http://h/x" ^\r\n  -H "X-A: 1" ^\r\n  --data "a=1&b=2"').request;
    assert.equal(hdr(r2, 'X-A'), '1');
    assert.deepEqual(r2.body.urlencoded, [{ key: 'a', value: '1' }, { key: 'b', value: '2' }]);
  });
  test('PowerShell: backtick continuation, \'\' and "" escapes, -u', () => {
    const r = parseCurl(fx('curl-powershell.txt')).request;
    assert.equal(r.method, 'PUT');
    assert.equal(hdr(r, 'X-Quote'), "say 'hi'");
    assert.deepEqual(JSON.parse(r.body.raw), { qty: 3, note: '$HOME and `tick' });
    assert.deepEqual(r.auth, { type: 'basic', basic: [{ key: 'username', value: 'admin', type: 'string' }, { key: 'password', value: 'p@ss', type: 'string' }] });
  });
  test('-F multipart with files and types, --form-string', () => {
    const r = parseCurl("curl -F 'title=Hello' -F 'pic=@/home/me/a b.png;type=image/png' -F \"doc=@C:\\\\files\\\\x.pdf\" --form-string 'raw=@literal' https://up.example.com/u").request;
    assert.equal(r.method, 'POST');
    assert.deepEqual(r.body.formdata, [
      { key: 'title', type: 'text', value: 'Hello' },
      { key: 'pic', type: 'file', src: '/home/me/a b.png', contentType: 'image/png' },
      { key: 'doc', type: 'file', src: 'C:\\files\\x.pdf' },
      { key: 'raw', type: 'text', value: '@literal' },
    ]);
  });
  test('-G with --data-urlencode, --url, -I, -X attached, combined flags, digest', () => {
    const g = parseCurl("curl -G --url 'https://s.example.com/find' --data-urlencode 'q=hello world&more' -d page=2").request;
    assert.equal(g.method, 'GET');
    assert.equal(g.url.raw, 'https://s.example.com/find?q=hello+world%26more&page=2');
    assert.equal(g.body, undefined);
    assert.equal(parseCurl('curl -I https://h.example.com').request.method, 'HEAD');
    assert.equal(parseCurl('curl -XDELETE https://h.example.com/1').request.method, 'DELETE');
    const s = parseCurl('curl -sSLk -XPURGE https://h.example.com/c');
    assert.equal(s.request.method, 'PURGE');
    assert.deepEqual(s.protocolProfileBehavior, { followRedirects: true, strictSSL: false });
    assert.equal(parseCurl('curl --digest -u bob:pw http://h/x').request.auth.type, 'digest');
    assert.equal(parseCurl('curl --oauth2-bearer tok http://h/x').request.auth.bearer[0].value, 'tok');
  });
  test('urlencoded data, @file bodies, --data-urlencode, -T upload, -A -e, --json', () => {
    const u = parseCurl("curl https://f.example.com/login -d 'user=kim' -d 'pw=a%26b+c' --data-urlencode 'note=x&y z'").request;
    assert.deepEqual(u.body.urlencoded, [{ key: 'user', value: 'kim' }, { key: 'pw', value: 'a&b c' }, { key: 'note', value: 'x&y z' }]);
    assert.equal(hdr(u, 'Content-Type'), 'application/x-www-form-urlencoded');
    assert.deepEqual(parseCurl('curl --data-binary @payload.bin http://h/x').request.body, { mode: 'file', file: { src: 'payload.bin' } });
    const t = parseCurl('curl -T ./big.iso http://h/up').request;
    assert.equal(t.method, 'PUT');
    assert.deepEqual(t.body, { mode: 'file', file: { src: './big.iso' } });
    const a = parseCurl("curl -A 'Agent/1' -e https://ref.example.com http://h/").request;
    assert.equal(hdr(a, 'User-Agent'), 'Agent/1');
    assert.equal(hdr(a, 'Referer'), 'https://ref.example.com');
    const j = parseCurl("curl --json '{\"x\":1}' http://h/j").request;
    assert.equal(hdr(j, 'Content-Type'), 'application/json');
    assert.equal(j.body.options.raw.language, 'json');
    const x = parseCurl("curl -H 'Content-Type: text/xml' -d '<a>1</a>' http://h/x").request;
    assert.equal(x.body.options.raw.language, 'xml');
  });
  test('several commands in one text → one collection with several requests', () => {
    const text = "curl https://a.example.com/1\ncurl -X POST https://a.example.com/2 \\\n  -d 'x=1'\n\n$ curl https://a.example.com/3 && echo done";
    const { collections } = importAny(text, 'cmds.sh');
    assert.deepEqual(allRequests(collections[0].item).map((r) => `${r.request.method} ${r.request.url.raw}`), ['GET https://a.example.com/1', 'POST https://a.example.com/2', 'GET https://a.example.com/3']);
    assert.throws(() => parseCurl('wget http://x'));
  });
});

// ------------------------------------------------------------------ HAR
describe('HAR', () => {
  test('import: requests, cookies, bodies, responses as examples', () => {
    const c = importAny(fx('sample.har')).collections[0];
    const reqs = allRequests(c.item);
    assert.equal(reqs.length, 3);
    assert.equal(reqs[0].request.url.raw, 'https://har.example.com/api/items?q=pen&page=2');
    assert.ok(!reqs[0].request.header.some((h) => h.key.startsWith(':')));
    assert.equal(hdr(reqs[0].request, 'cookie'), 'sid=abc');
    assert.equal(reqs[0].response[0].code, 200);
    assert.equal(reqs[0].response[0].body, '[{"id":1,"name":"pen"}]');
    assert.equal(reqs[1].request.body.raw, '{"name":"cup"}');
    assert.ok(!reqs[1].request.header.some((h) => /content-length/i.test(h.key)));
    assert.deepEqual(reqs[2].request.body.urlencoded, [{ key: 'user', value: 'kim' }, { key: 'pw', value: 'a&b' }]);
  });
  test('export: entries from resolved requests and responses', () => {
    const har = exportHar([
      {
        request: { method: 'POST', url: 'https://h.example.com/a?x=1&y=2', headers: [{ key: 'Content-Type', value: 'application/json' }, { key: 'Cookie', value: 'a=1; b=2' }], body: { mode: 'raw', raw: '{"k":"ü"}', language: 'json' }, options: {} },
        response: { status: 201, statusText: 'Created', httpVersion: '1.1', headers: [['Content-Type', 'application/json'], ['Set-Cookie', 'sid=9; Path=/']], bodyText: '{"ok":true}', bodySize: 11, timings: { dns: 1, connect: 2, tls: 3, send: 1, wait: 10, download: 2, total: 19 }, startedDateTime: Date.UTC(2024, 0, 1) },
      },
      {
        request: { method: 'POST', url: 'https://h.example.com/f', headers: [], body: { mode: 'formdata', formdata: [{ key: 't', type: 'text', value: 'v' }, { key: 'f', type: 'file', src: 'C:\\x\\pic.png' }] }, options: {} },
        response: { status: 200, headers: [], bodyText: '' },
      },
      {
        request: { method: 'POST', url: 'https://h.example.com/u', headers: [], body: { mode: 'urlencoded', urlencoded: [{ key: 'a b', value: 'c&d' }] }, options: {} },
        response: { status: 204, headers: [] },
      },
    ]);
    assert.equal(har.log.version, '1.2');
    const [e1, e2, e3] = har.log.entries;
    assert.equal(e1.startedDateTime, '2024-01-01T00:00:00.000Z');
    assert.equal(e1.time, 19);
    assert.deepEqual(e1.request.queryString, [{ name: 'x', value: '1' }, { name: 'y', value: '2' }]);
    assert.deepEqual(e1.request.cookies, [{ name: 'a', value: '1' }, { name: 'b', value: '2' }]);
    assert.equal(e1.request.postData.text, '{"k":"ü"}');
    assert.equal(e1.request.bodySize, 10);
    assert.equal(e1.response.httpVersion, 'HTTP/1.1');
    assert.equal(e1.response.content.mimeType, 'application/json');
    assert.deepEqual(e1.response.cookies, [{ name: 'sid', value: '9' }]);
    assert.equal(e1.timings.ssl, 3);
    assert.equal(e2.request.postData.params[1].fileName, 'pic.png');
    assert.equal(e3.request.postData.text, 'a+b=c%26d');
    assert.equal(e3.response.statusText, 'No Content');
    const back = importAny(JSON.stringify(har)).collections[0];
    assert.equal(allRequests(back.item).length, 3);
    assert.equal(allRequests(back.item)[0].response[0].code, 201);
  });
});

// ------------------------------------------------------------------ Insomnia
describe('Insomnia v4', () => {
  for (const kind of ['json', 'yaml']) {
    test(`import (${kind}): workspace, folders, auth, bodies, environments, templates`, () => {
      const text = kind === 'json' ? fx('insomnia-v4.json') : YAML.stringify(JSON.parse(fx('insomnia-v4.json')));
      const { collections, environments } = importAny(text, `export.${kind}`);
      assert.equal(collections.length, 1);
      const c = collections[0];
      assert.equal(c.info.name, 'Insomnia Shop');
      assert.deepEqual(c.variable.map((v) => [v.key, v.value]), [['base_url', 'https://ins.example.com'], ['version', 'v2']]);
      assert.deepEqual(environments.map((e) => e.name), ['Dev']);
      assert.equal(environments[0].values.find((v) => v.key === 'token').value, 'dev-token');
      assert.equal(c.item[0].name, 'Products');
      assert.deepEqual(c.item[0].auth.bearer[0].value, '{{token}}');
      const list = byName(c, 'List products');
      assert.equal(list.request.url.raw, '{{base_url}}/{{version}}/products?limit=10');
      assert.equal(list.request.url.query[1].disabled, true);
      assert.equal(list.request.auth, undefined);
      const create = byName(c, 'Create product');
      assert.equal(create.request.body.options.raw.language, 'json');
      assert.equal(create.request.auth.basic.find((p) => p.key === 'password').value, '{{pw}}');
      const up = byName(c, 'Upload');
      assert.deepEqual(up.request.body.formdata[1], { key: 'file', type: 'file', src: '/home/me/a.txt' });
      assert.equal(up.request.auth.type, 'apikey');
      const gql = byName(c, 'GraphQL search');
      assert.equal(gql.request.body.mode, 'graphql');
      assert.equal(gql.request.body.graphql.query, 'query { products { id } }');
      assert.deepEqual(JSON.parse(gql.request.body.graphql.variables), { a: 1 });
      assert.deepEqual(byName(c, 'Login').request.body.urlencoded, [{ key: 'user', value: 'kim' }]);
    });
  }
});

// ------------------------------------------------------------------ RAML
describe('RAML 1.0', () => {
  test('resources, nested resources, params, bodies, responses, securedBy', () => {
    const c = importAny(fx('api.raml')).collections[0];
    assert.equal(c.info.name, 'Jukebox API');
    assert.equal(c.variable[0].value, 'https://jukebox.example.com/v1');
    assert.equal(c.auth.type, 'basic');
    assert.deepEqual(c.item.map((i) => i.name), ['Songs', '/artists']);
    const songs = c.item[0];
    const get = songs.item.find((i) => i.request?.method === 'GET');
    assert.equal(get.request.url.raw, '{{baseUrl}}/songs?genre=rock&limit=10');
    assert.equal(get.request.url.query[0].description, 'Filter by genre');
    assert.deepEqual(JSON.parse(get.response[0].body), [{ title: 'Yesterday', length: 125 }]);
    const post = songs.item.find((i) => i.request?.method === 'POST');
    assert.deepEqual(JSON.parse(post.request.body.raw), { title: 'Help', length: 140 });
    assert.equal(hdr(post.request, 'X-Request-Id'), 'abc-1');
    assert.equal(hdr(post.request, 'Content-Type'), 'application/json');
    const sub = songs.item.find((i) => i.name === '/{songId}');
    const getSong = sub.item.find((i) => i.name === 'Get song');
    assert.equal(getSong.request.url.raw, '{{baseUrl}}/songs/:songId');
    assert.deepEqual(getSong.request.url.variable, [{ key: 'songId', value: 's-42', description: 'Song id' }]);
    assert.deepEqual(Object.keys(JSON.parse(getSong.response[0].body)), ['title', 'length', 'artist']);
    assert.deepEqual(sub.item.find((i) => i.request.method === 'DELETE').request.auth, { type: 'noauth' });
    const artists = c.item[1].item[0];
    assert.deepEqual(artists.request.body.urlencoded, [{ key: 'name', value: 'Beatles' }, { key: 'country', value: '<string>' }]);
  });
});

// ------------------------------------------------------------------ WSDL
describe('WSDL 1.1', () => {
  test('SOAP 1.1 and 1.2 envelopes per operation', () => {
    const { collections, warnings } = importAny(fx('calculator.wsdl'), 'calculator.wsdl');
    assert.deepEqual(warnings, []);
    const c = collections[0];
    assert.deepEqual(c.variable, [{ key: 'soapUrl', value: 'http://www.dneonline.example.com/calculator.asmx', type: 'string' }]);
    assert.deepEqual(c.item.map((f) => f.name), ['Calculator SOAP 1.1', 'Calculator SOAP 1.2']);
    for (const f of c.item) assert.deepEqual(f.item.map((i) => i.name), ['Add', 'Describe']);
    const add11 = c.item[0].item[0].request;
    assert.equal(add11.method, 'POST');
    assert.equal(add11.url.raw, '{{soapUrl}}');
    assert.equal(hdr(add11, 'Content-Type'), 'text/xml; charset=utf-8');
    assert.equal(hdr(add11, 'SOAPAction'), '"http://tempuri.org/Add"');
    assert.match(add11.body.raw, /<soap:Envelope xmlns:soap="http:\/\/schemas\.xmlsoap\.org\/soap\/envelope\/">/);
    assert.match(add11.body.raw, /<Add xmlns="http:\/\/tempuri\.org\/">\s*<intA>0<\/intA>\s*<intB>0<\/intB>\s*<\/Add>/);
    assert.equal(add11.body.options.raw.language, 'xml');
    assert.equal(c.item[0].item[0].request.description, 'Adds two integers.');
    const add12 = c.item[1].item[0].request;
    assert.equal(hdr(add12, 'Content-Type'), 'application/soap+xml; charset=utf-8; action="http://tempuri.org/Add"');
    assert.equal(hdr(add12, 'SOAPAction'), undefined);
    assert.match(add12.body.raw, /http:\/\/www\.w3\.org\/2003\/05\/soap-envelope/);
    const desc = c.item[0].item[1].request.body.raw;
    assert.match(desc, /<request>\s*<label>\?<\/label>\s*<verbose>false<\/verbose>\s*<\/request>/);
  });
});

// ------------------------------------------------------------------ GraphQL
describe('GraphQL schema', () => {
  const checkCollection = (c) => {
    assert.deepEqual(c.item.map((f) => f.name), ['Queries', 'Mutations']);
    assert.deepEqual(c.item[0].item.map((i) => i.name), ['books', 'book', 'author', 'search', 'ping']);
    assert.deepEqual(c.item[1].item.map((i) => i.name), ['addBook', 'deleteBook']);
    const schema = buildSchema(fx('schema.graphql'));
    for (const it of allRequests(c.item)) {
      assert.equal(it.request.method, 'POST');
      assert.equal(it.request.body.mode, 'graphql');
      assert.deepEqual(it.mypm, { protocol: 'graphql' });
      const doc = gqlParse(it.request.body.graphql.query);
      assert.equal(doc.definitions.length, 1);
      assert.ok(schema, 'schema');
    }
    const books = byName(c, 'books').request.body.graphql;
    assert.match(books.query, /^query Books\(\$genre: Genre, \$first: Int\) \{\n {2}books\(genre: \$genre, first: \$first\) \{/);
    assert.match(books.query, /author \{/);
    assert.doesNotMatch(books.query, /reviews/, 'fields with required args are skipped');
    assert.deepEqual(JSON.parse(books.variables), { genre: 'FICTION', first: 10 });
    const add = byName(c, 'addBook').request.body.graphql;
    assert.match(add.query, /^mutation AddBook\(\$input: BookInput!\)/);
    assert.deepEqual(JSON.parse(add.variables), { input: { title: '', genre: 'FICTION', authorId: '', tags: [''] } });
    assert.match(byName(c, 'search').request.body.graphql.query, /\.\.\. on Book \{/);
    assert.equal(byName(c, 'ping').request.body.graphql.query, 'query Ping {\n  ping\n}');
    assert.equal(byName(c, 'ping').request.body.graphql.variables, '');
  };
  test('SDL → one request per field, queries validate against the schema', async () => {
    const { validate } = await import('graphql');
    const c = importAny(fx('schema.graphql'), 'schema.graphql').collections[0];
    assert.equal(c.info.name, 'schema');
    checkCollection(c);
    const schema = buildSchema(fx('schema.graphql'));
    for (const it of allRequests(c.item)) assert.deepEqual(validate(schema, gqlParse(it.request.body.graphql.query)).map((e) => e.message), [], it.name);
  });
  test('introspection JSON gives the same requests', () => {
    const intro = introspectionFromSchema(buildSchema(fx('schema.graphql')));
    const c = importAny(JSON.stringify({ data: intro }), 'intro.json', { graphqlUrl: 'http://127.0.0.1:9/gql' }).collections[0];
    assert.equal(c.variable[0].value, 'http://127.0.0.1:9/gql');
    checkCollection(c);
  });
});

// ------------------------------------------------------------------ misc
describe('importAny misc', () => {
  test('plain URL', () => {
    const { collections } = importAny('example.com/a?b=1');
    const r = allRequests(collections[0].item)[0].request;
    assert.equal(r.url.raw, 'https://example.com/a?b=1');
    assert.equal(r.method, 'GET');
  });
  test('unknown input throws', () => {
    assert.throws(() => importAny('just some words'), /Unsupported/);
  });
  test('every imported item has a fresh 20-char id', () => {
    for (const f of ['postman-v21.json', 'postman-v1.json', 'petstore-openapi3.yaml', 'sample.har', 'insomnia-v4.json', 'api.raml', 'calculator.wsdl', 'schema.graphql']) {
      const { collections } = importAny(fx(f), f);
      const walk = (items) => { for (const it of items) { assert.match(it.id, ID_RE, `${f}: ${it.name}`); if (it.item) walk(it.item); for (const ex of it.response || []) assert.match(ex.id, ID_RE); } };
      walk(collections[0].item);
      assert.match(collections[0].info._postman_id, ID_RE);
    }
  });
});
