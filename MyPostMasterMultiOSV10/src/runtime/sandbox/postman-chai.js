// Postman's chai extensions (chai-postman): assertions on pm.response / pm.request objects —
// status, header, body, jsonBody, jsonSchema, responseTime, the status classes (ok, success, clientError …) and
// content types (json, html, xml) — plus jsonSchema on any value (ajv).

const STATUS_CLASSES = {
  info: [100, 199], success: [200, 299], redirection: [300, 399], clientError: [400, 499], serverError: [500, 599],
};
const STATUS_CODES = { ok: 200, accepted: 202, withoutContent: 204, badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404, notAcceptable: 406, rateLimited: 429 };

const ajvFormats = {
  'date-time': /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:?\d{2})?$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:?\d{2})?$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  uri: /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/,
  'uri-reference': /^[^\s]*$/,
  url: /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s]+$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  ipv4: /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/,
  ipv6: /^[0-9a-f:]+(:\d+\.\d+\.\d+\.\d+)?$/i,
  hostname: /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/,
  regex: { validate: (s) => { try { new RegExp(s); return true; } catch { return false; } } },
  'json-pointer': /^(\/([^~/]|~[01])*)*$/,
  byte: /^[A-Za-z0-9+/]*={0,2}$/,
  int32: { type: 'number', validate: (n) => Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31 },
  int64: { type: 'number', validate: (n) => Number.isInteger(n) },
  float: { type: 'number', validate: () => true },
  double: { type: 'number', validate: () => true },
  password: /.*/,
  binary: /.*/,
};

/** A schema validator over ajv: validate(schema, data, options) → { valid, errors, text }. */
export function makeSchemaValidator(Ajv) {
  const cache = new Map();
  return function validate(schema, data, options = {}) {
    const key = JSON.stringify(options);
    let ajv = cache.get(key);
    if (!ajv) {
      ajv = new Ajv({ allErrors: true, strict: false, logger: false, ...options });
      for (const [name, f] of Object.entries(ajvFormats)) { try { ajv.addFormat(name, f); } catch { /* already there */ } }
      cache.set(key, ajv);
    }
    const s = schema && typeof schema === 'object' ? { ...schema } : schema;
    // draft-04 / draft-06 schemas (common in Postman collections): ajv 8 validates them well enough without the meta-schema.
    if (s && typeof s.$schema === 'string' && !/2019-09|2020-12|draft-07/.test(s.$schema)) delete s.$schema;
    if (s && s.id && !s.$id && typeof s.id === 'string') { s.$id = s.id; delete s.id; }
    let fn;
    try { fn = ajv.compile(s); } catch (e) { return { valid: false, errors: [{ message: e.message }], text: `invalid schema: ${e.message}` }; }
    const valid = fn(data);
    return { valid: Boolean(valid), errors: fn.errors || [], text: valid ? '' : ajv.errorsText(fn.errors, { separator: '\n' }) };
  };
}

export function makePostmanChai({ Ajv, get }) {
  const validate = makeSchemaValidator(Ajv);
  return function postmanChai(chai, utils) {
    const { Assertion } = chai;
    const isResponse = (o) => Boolean(o && o.__pmResponse);
    const isRequest = (o) => Boolean(o && o.__pmRequest);
    const ensure = (ctx, what = 'response') => {
      const o = ctx._obj;
      if (what === 'response' ? !isResponse(o) : !(isResponse(o) || isRequest(o))) {
        throw new chai.AssertionError(`expected ${utils.inspect(o)} to be a Postman ${what === 'response' ? 'response' : 'request or response'} object`);
      }
      return o;
    };
    const mime = (r) => String(r.headers.get('Content-Type') || '').toLowerCase();

    Assertion.addMethod('status', function status(code) {
      const r = ensure(this);
      if (typeof code === 'string') {
        this.assert(r.status === code, 'expected response to have status reason #{exp} but got #{act}', 'expected response to not have status reason #{act}', code, r.status);
      } else {
        this.assert(r.code === Number(code), 'expected response to have status code #{exp} but got #{act}', 'expected response to not have status code #{act}', Number(code), r.code);
      }
    });

    Assertion.addMethod('header', function header(key, value) {
      const r = ensure(this, 'message');
      const has = r.headers.has(key);
      if (arguments.length < 2) {
        this.assert(has, `expected response to have header with key '${key}'`, `expected response to not have header with key '${key}'`, key);
        return;
      }
      const actual = r.headers.get(key);
      const ok = has && (value instanceof RegExp ? value.test(String(actual)) : String(actual) === String(value));
      this.assert(ok, `expected '${key}' response header to be #{exp} but got #{act}`, `expected '${key}' response header to not be #{act}`, value instanceof RegExp ? value : String(value), actual);
    });

    Assertion.addMethod('body', function body(expected) {
      const r = ensure(this);
      const text = r.text();
      if (arguments.length === 0) {
        this.assert(text.length > 0, 'expected response to have content in body', 'expected response to not have content in body');
      } else if (expected instanceof RegExp) {
        this.assert(expected.test(text), 'expected response body text to match #{exp} but got #{act}', 'expected response body text #{act} to not match #{exp}', expected, text);
      } else if (typeof expected === 'string') {
        this.assert(text === expected, 'expected response body to equal #{exp} but got #{act}', 'expected response body to not equal #{exp}', expected, text);
      } else {
        let json;
        try { json = JSON.parse(text); } catch { json = undefined; }
        this.assert(utils.eql(json, expected), 'expected response body json to equal #{exp} but got #{act}', 'expected response body json to not equal #{exp}', expected, json, true);
      }
    });

    Assertion.addMethod('jsonBody', function jsonBody(path, value) {
      const r = ensure(this);
      let json;
      let parseError = null;
      try { json = JSON.parse(r.text()); } catch (e) { parseError = e; }
      if (arguments.length === 0) {
        this.assert(!parseError, `expected response body to be a valid json but got error ${parseError?.message}`, 'expected response body not to be a valid json');
        return;
      }
      if (parseError) { this.assert(false, `expected response body to be a valid json but got error ${parseError.message}`); return; }
      if (typeof path === 'object' && path !== null) {
        this.assert(utils.eql(json, path), 'expected response body json to equal #{exp} but got #{act}', 'expected response body json to not equal #{exp}', path, json, true);
        return;
      }
      const missing = Symbol('missing');
      const actual = get(json, path, missing);
      if (arguments.length === 1) {
        this.assert(actual !== missing, `expected #{act} in response to contain property '${path}'`, `expected #{act} in response to not contain property '${path}'`, undefined, json);
        return;
      }
      this.assert(actual !== missing && utils.eql(actual, value), `expected response body json at '${path}' to contain #{exp} but got #{act}`, `expected response body json at '${path}' to not contain #{exp}`, value, actual === missing ? undefined : actual, true);
    });

    Assertion.addMethod('jsonSchema', function jsonSchema(schema, options) {
      const o = this._obj;
      let data = o;
      if (isResponse(o)) { try { data = JSON.parse(o.text()); } catch (e) { this.assert(false, `expected response body to be a valid json but got error ${e.message}`); return; } }
      const res = validate(schema, data, options);
      this.assert(res.valid, `expected data to satisfy schema but found following errors: \n${res.text}`, 'expected data to not satisfy schema', schema, data);
    });

    for (const name of ['responseTime', 'responseSize']) {
      Assertion.addProperty(name, function () {
        const r = ensure(this);
        utils.flag(this, 'object', r[name]);
      });
    }

    const statusProp = (name, test, description) => {
      const fn = function () {
        const r = ensure(this);
        this.assert(test(r.code), `expected response code to be ${description} but found #{act}`, `expected response code to not be ${description} but found #{act}`, undefined, r.code);
      };
      if (name in Assertion.prototype) {
        Assertion.overwriteProperty(name, (_super) => function () { if (isResponse(this._obj)) fn.call(this); else _super.call(this); });
      } else Assertion.addProperty(name, fn);
    };
    for (const [name, [lo, hi]] of Object.entries(STATUS_CLASSES)) statusProp(name, (c) => c >= lo && c <= hi, `${lo / 100 | 0}XX`);
    statusProp('error', (c) => c >= 400 && c <= 599, '4XX or 5XX');
    for (const [name, code] of Object.entries(STATUS_CODES)) statusProp(name, (c) => c === code, String(code));

    const typeProp = (name, re, label) => {
      Assertion.addProperty(name, function () {
        const r = ensure(this);
        const ct = mime(r);
        let ok = re.test(ct);
        if (ok && name === 'json') { try { JSON.parse(r.text()); } catch { ok = false; } }
        this.assert(ok, `expected response to have ${label} body (content type #{act})`, `expected response to not have ${label} body`, undefined, ct || 'none');
      });
    };
    typeProp('json', /json/, 'a valid json');
    typeProp('html', /html/, 'an html');
    typeProp('xml', /xml/, 'an xml');
    typeProp('text', /^text\//, 'a text');
    Assertion.addProperty('withBody', function () {
      const r = ensure(this);
      this.assert(r.text().length > 0, 'expected response to have content in body', 'expected response to not have content in body');
    });
    Assertion.addProperty('response', function () { ensure(this); });
    Assertion.addProperty('request', function () { this.assert(isRequest(this._obj), 'expected #{this} to be a request object', 'expected #{this} to not be a request object'); });
  };
}
