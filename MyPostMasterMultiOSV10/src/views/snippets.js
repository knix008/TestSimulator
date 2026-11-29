// Postman's script snippets (the list beside the script editors). `for`: which editors offer it.
const P = ['prerequest'];
const T = ['test'];
const B = ['prerequest', 'test'];

export const SCRIPT_SNIPPETS = [
  { label: 'snip.getEnv', for: B, code: 'pm.environment.get("variable_key");' },
  { label: 'snip.getGlobal', for: B, code: 'pm.globals.get("variable_key");' },
  { label: 'snip.getVar', for: B, code: 'pm.variables.get("variable_key");' },
  { label: 'snip.getColVar', for: B, code: 'pm.collectionVariables.get("variable_key");' },
  { label: 'snip.setEnv', for: B, code: 'pm.environment.set("variable_key", "variable_value");' },
  { label: 'snip.setGlobal', for: B, code: 'pm.globals.set("variable_key", "variable_value");' },
  { label: 'snip.setColVar', for: B, code: 'pm.collectionVariables.set("variable_key", "variable_value");' },
  { label: 'snip.clearEnv', for: B, code: 'pm.environment.unset("variable_key");' },
  { label: 'snip.clearGlobal', for: B, code: 'pm.globals.unset("variable_key");' },
  { label: 'snip.sendRequest', for: B, code: 'pm.sendRequest("https://postman-echo.com/get", function (err, response) {\n    console.log(response.json());\n});' },
  { label: 'snip.sendRequestAwait', for: B, code: 'const response = await pm.sendRequest({\n    url: "https://postman-echo.com/post",\n    method: "POST",\n    header: { "Content-Type": "application/json" },\n    body: { mode: "raw", raw: JSON.stringify({ hello: "world" }) }\n});\nconsole.log(response.code, response.json());' },
  { label: 'snip.timestamp', for: P, code: 'pm.variables.set("timestamp", Date.now());' },
  { label: 'snip.addHeader', for: P, code: 'pm.request.headers.add({ key: "X-Request-Id", value: pm.variables.replaceIn("{{$guid}}") });' },
  { label: 'snip.hmac', for: P, code: 'const signature = CryptoJS.HmacSHA256(pm.request.body ? pm.request.body.toString() : "", pm.environment.get("secret")).toString(CryptoJS.enc.Hex);\npm.request.headers.upsert({ key: "X-Signature", value: signature });' },
  { label: 'snip.status200', for: T, code: 'pm.test("Status code is 200", function () {\n    pm.response.to.have.status(200);\n});' },
  { label: 'snip.bodyContains', for: T, code: 'pm.test("Body matches string", function () {\n    pm.expect(pm.response.text()).to.include("string_you_want_to_search");\n});' },
  { label: 'snip.jsonValue', for: T, code: 'pm.test("Your test name", function () {\n    var jsonData = pm.response.json();\n    pm.expect(jsonData.value).to.eql(100);\n});' },
  { label: 'snip.bodyEqual', for: T, code: 'pm.test("Body is correct", function () {\n    pm.response.to.have.body("response_body_string");\n});' },
  { label: 'snip.contentType', for: T, code: 'pm.test("Content-Type is present", function () {\n    pm.response.to.have.header("Content-Type");\n});' },
  { label: 'snip.responseTime', for: T, code: 'pm.test("Response time is less than 200ms", function () {\n    pm.expect(pm.response.responseTime).to.be.below(200);\n});' },
  { label: 'snip.statusOneOf', for: T, code: 'pm.test("Successful POST request", function () {\n    pm.expect(pm.response.code).to.be.oneOf([201, 202]);\n});' },
  { label: 'snip.statusName', for: T, code: 'pm.test("Status code name has string", function () {\n    pm.response.to.have.status("Created");\n});' },
  { label: 'snip.xmlToJson', for: T, code: 'var jsonObject = xml2Json(responseBody);' },
  { label: 'snip.schema', for: T, code: 'const schema = {\n    "type": "object",\n    "properties": {\n        "id": { "type": "number" }\n    },\n    "required": ["id"]\n};\n\npm.test("Schema is valid", function () {\n    pm.response.to.have.jsonSchema(schema);\n});' },
  { label: 'snip.saveToken', for: T, code: 'const json = pm.response.json();\npm.environment.set("token", json.access_token || json.token);' },
  { label: 'snip.nextRequest', for: B, code: 'pm.execution.setNextRequest("request_name");' },
  { label: 'snip.skip', for: P, code: 'if (!pm.environment.get("enabled")) {\n    pm.execution.skipRequest();\n}' },
  { label: 'snip.visualize', for: T, code: 'const template = `<table>\n  <tr><th>Key</th><th>Value</th></tr>\n  {{#each rows}}<tr><td>{{key}}</td><td>{{value}}</td></tr>{{/each}}\n</table>`;\nconst json = pm.response.json();\npm.visualizer.set(template, { rows: Object.entries(json).map(([key, value]) => ({ key, value: JSON.stringify(value) })) });' },
  { label: 'snip.log', for: B, code: 'console.log(pm.info.requestName, pm.info.iteration);' },
];

/** Completions of the pm API for the script editors (prefix = what is typed, e.g. "pm.response.to."). */
const API = {
  '': ['pm', 'console', 'postman', 'CryptoJS', '_', 'require', 'atob', 'btoa', 'xml2Json', 'responseBody', 'responseCode', 'responseHeaders', 'responseTime', 'tests', 'request', 'environment', 'globals', 'data', 'iteration', 'setTimeout'],
  pm: ['environment', 'globals', 'collectionVariables', 'variables', 'iterationData', 'request', 'response', 'info', 'cookies', 'test', 'expect', 'sendRequest', 'execution', 'visualizer', 'vault', 'require'],
  'pm.environment': ['get', 'set', 'unset', 'has', 'clear', 'toObject', 'replaceIn', 'name'],
  'pm.globals': ['get', 'set', 'unset', 'has', 'clear', 'toObject', 'replaceIn'],
  'pm.collectionVariables': ['get', 'set', 'unset', 'has', 'clear', 'toObject', 'replaceIn'],
  'pm.variables': ['get', 'set', 'unset', 'has', 'toObject', 'replaceIn'],
  'pm.iterationData': ['get', 'has', 'toObject', 'toJSON', 'unset'],
  'pm.request': ['url', 'headers', 'method', 'body', 'auth', 'addHeader', 'removeHeader', 'upsertHeader', 'id', 'name'],
  'pm.request.headers': ['add', 'upsert', 'remove', 'get', 'has', 'toObject', 'each', 'count'],
  'pm.request.url': ['toString', 'getHost', 'getPath', 'getQueryString', 'query', 'host', 'path', 'protocol', 'port', 'variables', 'update'],
  'pm.response': ['code', 'status', 'headers', 'responseTime', 'responseSize', 'text', 'json', 'reason', 'to', 'cookies', 'dataURI'],
  'pm.response.to': ['have', 'be', 'not'],
  'pm.response.to.have': ['status', 'header', 'body', 'jsonBody', 'jsonSchema', 'responseTime'],
  'pm.response.to.be': ['ok', 'success', 'error', 'clientError', 'serverError', 'info', 'redirection', 'accepted', 'badRequest', 'unauthorized', 'forbidden', 'notFound', 'rateLimited', 'json', 'html', 'xml', 'withBody'],
  'pm.info': ['eventName', 'iteration', 'iterationCount', 'requestName', 'requestId'],
  'pm.cookies': ['get', 'has', 'toObject', 'jar'],
  'pm.execution': ['setNextRequest', 'skipRequest', 'location'],
  'pm.visualizer': ['set'],
  'pm.test': ['skip'],
  console: ['log', 'info', 'warn', 'error', 'debug'],
  postman: ['setNextRequest', 'setEnvironmentVariable', 'getEnvironmentVariable', 'clearEnvironmentVariable', 'setGlobalVariable', 'getGlobalVariable', 'clearGlobalVariable'],
};
export function scriptCompletions(prefix) {
  const dot = prefix.lastIndexOf('.');
  const base = dot < 0 ? '' : prefix.slice(0, dot);
  const list = API[base];
  if (!list) return [];
  return list.map((label) => ({ label, type: /^[a-z]+$/.test(label) && API[base ? `${base}.${label}` : label] ? 'namespace' : 'function' }));
}
