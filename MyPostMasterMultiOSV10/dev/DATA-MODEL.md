# MyPostMaster data model (shared by every module)

The app keeps Postman's own formats internally, so import/export of Postman files is close to lossless and scripts
see what they expect.

## Collection — Postman Collection v2.1.0, normalised

```js
Collection = {
  info: { _postman_id: string, name: string, description?: string, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', version?: string },
  item: Item[],
  auth?: Auth | null,          // absent/null = no auth at collection level (requests may inherit "none")
  event?: Event[],             // collection pre-request / test scripts
  variable?: Variable[],       // collection variables
  protocolProfileBehavior?: object,
  mypm?: { docs?: string /* markdown overview */, updatedAt?: number, forkedFrom?: string },
}
Item = Folder | RequestItem    // a Folder has `item`, a RequestItem has `request`
Folder = { id: string, name: string, description?: string, item: Item[], auth?: Auth | null, event?: Event[], protocolProfileBehavior?: object }
RequestItem = {
  id: string, name: string, description?: string,
  request: Request,
  response?: Example[],        // saved examples (used by mock servers and docs)
  event?: Event[],
  protocolProfileBehavior?: {  // per-request settings (Postman names):
    followRedirects?: boolean, followOriginalHttpMethod?: boolean, followAuthorizationHeader?: boolean,
    maxRedirects?: number, strictSSL?: boolean, removeRefererHeaderOnRedirect?: boolean,
    disableBodyPruning?: boolean /* send body with GET */, disableUrlEncoding?: boolean, disableCookies?: boolean,
    insecureHTTPParser?: boolean, protocolVersion?: 'auto'|'http1'|'http2', tlsDisabledProtocols?: string[],
    tlsCipherSelection?: string[], requestTimeout?: number,
  },
  mypm?: Protocol,             // absent = plain HTTP; see below
}
Request = {
  method: string,              // GET POST PUT PATCH DELETE HEAD OPTIONS + any custom (PROPFIND, PURGE, LINK …)
  url: Url,
  header: KV[],                // KV = { key, value, disabled?: boolean, description?: string }
  body?: Body | null,
  auth?: Auth | null,          // ABSENT or null = inherit from parent; { type: 'noauth' } = no auth
  description?: string,
}
Url = { raw: string, protocol?: string, host?: string[], port?: string, path?: string[],
        query?: KV[] /* disabled ones too */, variable?: KV[] /* path variables :id */, hash?: string }
       // On import a string URL becomes { raw } + parsed parts. `raw` is the truth; parts are derived by
       // src/domain/url.js parseUrl(raw) and kept in sync (query KV edits rewrite raw and vice versa).
Body = {
  mode: 'none' | 'raw' | 'urlencoded' | 'formdata' | 'file' | 'graphql',
  raw?: string, options?: { raw?: { language: 'json' | 'text' | 'javascript' | 'html' | 'xml' } },
  urlencoded?: KV[],
  formdata?: ({ key, value?: string, type: 'text' | 'file', src?: string | string[] /* file path(s) */, disabled?, contentType?, description? })[],
  file?: { src?: string /* path */, content?: string },
  graphql?: { query: string, variables?: string /* JSON text */, operationName?: string },
  disabled?: boolean,
}
Auth = { type: AuthType, [type]: { key, value, type? }[] }   // Postman v2.1 layout, e.g.
       // { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] }
AuthType = 'noauth' | 'apikey' | 'basic' | 'bearer' | 'jwt' | 'digest' | 'oauth1' | 'oauth2' | 'hawk' | 'awsv4' | 'ntlm' | 'akamai' (= Postman 'edgegrid') | 'asap'
       // helper: authParams(auth) → { key: value } object; setAuthParams(type, obj) → Auth
Event = { listen: 'prerequest' | 'test', script: { id?: string, type: 'text/javascript', exec: string[] /* lines */ }, disabled?: boolean }
Variable = { key: string, value: any, type?: 'string' | 'boolean' | 'number' | 'secret' | 'any', disabled?: boolean, description?: string }
Example = { id, name, originalRequest: Request, status: string, code: number, _postman_previewlanguage?: string,
            header: KV[], cookie?: [], body: string, responseTime?: number }
```

Ids: `uid()` from src/domain/ids.js (time-ordered, 20 chars `[0-9a-z]`). Every folder/request/example has one.

### Other protocols (`RequestItem.mypm`)

```js
Protocol =
  | { protocol: 'graphql' }                             // HTTP POST with body.mode 'graphql' + schema helpers
  | { protocol: 'websocket', url, headers: KV[], protocols?: string, messages: SavedMessage[], settings: { reconnect?: number, maxSize?: number } }
  | { protocol: 'socketio', url, path: '/socket.io', version: 2 | 3 | 4, headers: KV[], auth?: string /* JSON */, events: { name, listen: boolean }[], messages: SavedMessage[] }
  | { protocol: 'sse', url, headers: KV[] }             // plain GET with streaming of text/event-stream
  | { protocol: 'mqtt', url /* mqtt://, mqtts://, ws://, wss:// */, version: 3 | 4 | 5 /* 3.1, 3.1.1, 5.0 */, clientId, username?, password?, keepAlive: 60, clean: true,
      will?: { topic, payload, qos, retain }, topics: { topic, qos, enabled }[], messages: { topic, payload, qos, retain, properties? }[] }
  | { protocol: 'grpc', url /* host:port or grpc(s):// */, tls: boolean, service: string, method: string, proto: { source: 'reflection' | 'file' | 'api', text?: string, files?: {name,text}[] },
      metadata: KV[], message: string /* JSON */, deadlineMs?: number }
SavedMessage = { id, name, kind: 'text' | 'json' | 'binary', data: string, event?: string /* socket.io */, ack?: boolean }
```

## Environments, globals, vault

```js
Environment = { id, name, values: { key, value, type: 'default' | 'secret', enabled: boolean, description? }[], _postman_variable_scope: 'environment', color?: string }
Globals = { id: 'globals', name: 'Globals', values: [...same], _postman_variable_scope: 'globals' }
Vault = { encrypted: base64 }   // AES-GCM; decrypted: { key, value, enabled, allowedDomains?: string[] }[]
```
Each environment value also has a **current value** that is local only (Postman's initial vs current): stored
separately as `{ [envId]: { [key]: value } }` (`currentValues` store key) and never exported unless asked.

## Variable resolution (src/runtime/variables.js)

`{{name}}` resolves, nearest scope first: **local** (pm.variables.set in a script) → **data** (runner
iteration row) → **environment** (active) → **collection** → **globals**; `{{$dynamic}}` (Postman dynamic variables:
$guid, $timestamp, $isoTimestamp, $randomInt, $randomUUID, $random* …) are generated per occurrence; `{{vault:key}}`
from the unlocked vault. Values are resolved recursively (a value may contain `{{other}}`, depth ≤ 10). Unknown
variables stay as `{{name}}` and are reported as unresolved.

## Resolved request (what the transports and code generators receive)

```js
Resolved = {
  method: string,
  url: string,                         // absolute, variables substituted, query appended, encoded (unless disableUrlEncoding)
  headers: { key: string, value: string }[],   // enabled only, after auth applied, in order
  body: null | { mode: 'raw', raw: string, language?: string }
             | { mode: 'urlencoded', urlencoded: { key, value }[] }
             | { mode: 'formdata', formdata: ({ key, type: 'text', value, contentType? } | { key, type: 'file', src: string, contentType? })[] }
             | { mode: 'file', file: { src: string } }
             | { mode: 'graphql', graphql: { query, variables: string /* JSON text */, operationName? } },
  options: { followRedirects, maxRedirects, followOriginalHttpMethod, followAuthorizationHeader, strictSSL, timeoutMs, protocolVersion, disableCookies },
  name?: string, description?: string,
}
```

## Store keys (src/domain/store.js — desktop files `<appData>/store/<key>.json`, web IndexedDB)

`workspaces` (list), and per workspace `<ws>`: `col.<ws>.<collectionId>`, `env.<ws>`, `globals.<ws>`,
`current.<ws>` (current values), `history.<ws>`, `cookies.<ws>`, `mocks.<ws>`, `monitors.<ws>`, `runs.<ws>`,
`apis.<ws>` (OpenAPI definitions), `flows.<ws>`, `vault.<ws>`, `certs` (client certificates, CA), `tokens.<ws>` (OAuth 2 tokens).
