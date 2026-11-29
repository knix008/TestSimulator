// pm.visualizer rendering: a Handlebars template + data -> an HTML document for a sandboxed iframe.
// The page can call pm.getData((err, data) => ...) like in Postman.
import * as HandlebarsModule from 'handlebars';

// the CommonJS build arrives as a namespace in the browser (Vite) and as a default export in Node
const Handlebars = HandlebarsModule.default ?? HandlebarsModule;

const BACKSLASH = String.fromCharCode(92);
const UNSAFE = new RegExp(`[<${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
// JSON that is safe inside <script>: <, U+2028 and U+2029 become \uXXXX escapes.
const safeJson = (v) => JSON.stringify(v ?? null).replace(UNSAFE, (c) => `${BACKSLASH}u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Renders `template` with `data` (Handlebars). Throws on template syntax errors. options.compile: Handlebars compile options. */
export function renderVisualizer(template, data, options) {
  // pm.visualizer.set(template, data) without options arrives with options: null
  const compiled = Handlebars.compile(String(template ?? ''), { ...(options?.compile || {}) });
  const body = compiled(data ?? {});
  const boot = `<script>window.pm={getData:function(cb){try{cb(null,${safeJson(data)})}catch(e){console.error(e)}}};</script>`;
  if (/<head[^>]*>/i.test(body)) return body.replace(/<head[^>]*>/i, (m) => `${m}${boot}`);
  if (/<html[^>]*>/i.test(body)) return body.replace(/<html[^>]*>/i, (m) => `${m}<head>${boot}</head>`);
  return `<!doctype html><html><head><meta charset="utf-8">${boot}</head><body>${body}</body></html>`;
}
