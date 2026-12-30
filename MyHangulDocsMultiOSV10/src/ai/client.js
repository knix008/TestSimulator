// Talking to the AI services: which models one has, and one turn of a conversation, streamed. Two forms are
// spoken (services.js): the Messages API of Claude and the chat-completions form. On the desktop the
// question goes through the program (src-tauri/src/ai.rs), which puts the key in where it says {{key}};
// in a browser it goes from the page, and a key lives only as long as the page's session.
import * as native from '../platform/native.js';
import { tauriApi } from '../platform/tauriapi.js';
import { T } from '../i18n.js';
import { serviceOf, modelOf, urlOf } from './services.js';

const KEY = '{{key}}';
const session = globalThis.sessionStorage;

export async function keepKey(service, key) {
  if (native.desktop) return native.invokeCommand('ai_key', { model: service, key });
  if (key.trim()) session.setItem(`ai-${service}`, key.trim()); else session.removeItem(`ai-${service}`);
  return null;
}
export async function hasKey(service) {
  return native.desktop ? native.invokeCommand('ai_has_key', { model: service }) : Boolean(session.getItem(`ai-${service}`));
}

/** What went wrong, in the user's words. */
export function explained(status, text) {
  let said = '';
  try { const j = JSON.parse(text); const e = Array.isArray(j) ? j[0] : j; said = e.error?.message ?? e.message ?? (typeof e.error === 'string' ? e.error : ''); } catch { said = String(text).slice(0, 300); }
  const why = { 400: T('질문이 받아들여지지 않았습니다', 'The request was not accepted'), 401: T('API 키가 맞지 않거나 없습니다', 'The API key is missing or wrong'), 403: T('이 키로는 쓸 수 없습니다', 'This key may not do that'), 404: T('주소나 모델이 없습니다', 'There is no such address or model'), 413: T('문서가 너무 큽니다', 'The document is too large'), 429: T('지금은 사용 한도에 걸렸습니다. 잠시 뒤 다시 하세요', 'The limit is reached for now. Try again later'), 529: T('서비스가 붐빕니다. 잠시 뒤 다시 하세요', 'The service is busy. Try again later') }[status] ?? (status >= 500 ? T('서비스에 문제가 있습니다', 'The service has a problem') : T(`서비스가 ${status}로 답했습니다`, `The service answered ${status}`));
  return said ? `${why}: ${said}` : why;
}

/** One request; `line(text)` gets the lines of a streamed answer. → the text of an answer that is not streamed. */
export async function request({ service, key = null, url, headers = {}, body = null, line = null, signal = null }) {
  const op = Math.random().toString(36).slice(2);
  const stop = () => native.invokeCommand('ai_stop', { op });
  if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
  if (native.desktop) {
    const { Channel } = await tauriApi('core');
    const lines = new Channel();
    // The lines come by another way than the answer: it waits for the last of them.
    let got = 0; let wake = null;
    lines.onmessage = (l) => { got += 1; line?.(l); wake?.(); };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const r = await native.invokeCommand('ai_ask', { question: { model: service, key, op, url, headers: Object.entries(headers), body: body && JSON.stringify(body), stream: Boolean(line) }, lines });
      if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
      if (r.status >= 300) throw new Error(explained(r.status, r.text));
      while (got < (r.lines ?? 0)) await new Promise((done) => { wake = done; setTimeout(done, 200); });
      return r.text;
    } finally { signal?.removeEventListener('abort', stop); }
  }
  const kept = key || session.getItem(`ai-${service}`) || '';
  const own = Object.fromEntries(Object.entries(headers).filter(([, v]) => kept || !v.includes(KEY)).map(([k, v]) => [k, v.replace(KEY, kept)]));
  let r;
  try { r = await fetch(url, { method: body ? 'POST' : 'GET', headers: own, body: body && JSON.stringify(body), signal }); } catch (error) { if (error.name === 'AbortError') throw error; throw new Error(T(`${new URL(url).host}에 연결할 수 없습니다`, `${new URL(url).host} cannot be reached`)); }
  if (!r.ok) throw new Error(explained(r.status, await r.text()));
  if (!line) return r.text();
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parts = (rest + value).split('\n');
    rest = parts.pop();
    for (const p of parts) line(p.replace(/\r$/, ''));
  }
  if (rest) line(rest);
  return '';
}

const headersOf = (s) => (s.api === 'messages' ? { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', ...(native.desktop ? {} : { 'anthropic-dangerous-direct-browser-access': 'true' }) } : { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' });

/** The names of the models a service has now. */
export async function listModels(settings, id = settings.aiService, key = null) {
  const s = serviceOf(id);
  const base = urlOf(settings, id);
  if (!base) throw new Error(T('주소를 먼저 넣으세요', 'Give the address first'));
  const text = await request({ service: id, key, url: s.api === 'messages' ? `${base}/v1/models?limit=100` : `${base}/models`, headers: headersOf(s) });
  const j = JSON.parse(text);
  return (j.data ?? j.models ?? []).map((m) => String(m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean);
}

/** Which Claude models take what: those before 4.6 do not think by themselves, and only the newest have a substitute after a refusal. */
const old = (model) => /claude-(3|haiku-4|sonnet-4-[0-5]|opus-4-[0-5])/.test(model);
const substituted = (model) => /claude-(fable-5-[12]|opus-5(-[56])?$|sonnet-5-[56])/.test(model);

/**
 * A conversation with tools. The messages are kept in the service's own form and only ever added to: what a
 * model thought is only good in the conversation it belongs to.
 * tools: [{ name, description, schema }]
 */
export class Conversation {
  constructor(settings, { system, tools = [] }) {
    this.service = serviceOf(settings.aiService);
    this.settings = settings;
    this.model = modelOf(settings);
    this.url = urlOf(settings);
    this.system = system;
    this.tools = tools;
    this.messages = [];
    this.usage = { input: 0, output: 0 };
  }
  get claude() { return this.service.api === 'messages'; }
  /** images: [{ type, data (base64) }] */
  say(text, images = []) {
    if (this.claude) this.messages.push({ role: 'user', content: [...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text }] });
    else this.messages.push({ role: 'user', content: images.length ? [...images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.type};base64,${i.data}` } })), { type: 'text', text }] : text });
  }
  /** What the tools gave: [{ id, text, bad, image }] — all of one turn together. */
  results(list) {
    if (this.claude) this.messages.push({ role: 'user', content: list.map((r) => ({ type: 'tool_result', tool_use_id: r.id, is_error: Boolean(r.bad), content: r.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: r.image } }, { type: 'text', text: r.text || 'picture' }] : r.text || 'done' })) });
    else {
      for (const r of list) this.messages.push({ role: 'tool', tool_call_id: r.id, content: r.text || 'done' });
      const images = list.filter((r) => r.image);
      if (images.length) this.messages.push({ role: 'user', content: [{ type: 'text', text: 'The picture that was asked for:' }, ...images.map((r) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${r.image}` } }))] });
    }
  }
  /** One turn. on: { text(part), thought(part), tool(name) } → { text, calls: [{ id, name, input, broken }], stop } */
  async turn(on = {}, signal = null) {
    if (!this.model) throw new Error(T('설정에서 AI 모델을 고르세요', 'Choose a model in the settings'));
    if (!this.url) throw new Error(T('설정에서 AI 주소를 넣으세요', 'Give the address of the service in the settings'));
    return this.claude ? this.turnClaude(on, signal) : this.turnChat(on, signal);
  }

  async turnClaude(on, signal) {
    const body = {
      model: this.model, max_tokens: old(this.model) ? 8192 : 64000, stream: true, system: this.system, messages: this.messages, cache_control: { type: 'ephemeral' },
      tools: this.tools.map((x) => ({ name: x.name, description: x.description, input_schema: x.schema, eager_input_streaming: true })),
    };
    if (!this.tools.length) delete body.tools;
    if (!old(this.model)) { body.thinking = { type: 'adaptive', display: this.settings.aiThinking ? 'summarized' : 'omitted' }; body.output_config = { effort: this.settings.aiEffort }; }
    const headers = headersOf(this.service);
    // A question the model declines goes to the one the service recommends in its place.
    if (substituted(this.model) && this.url === this.service.url) { body.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
    const content = [];
    const json = [];
    let stop = ''; let error = null; let details = null;
    await this.stream({ url: `${this.url}/v1/messages`, headers, body, signal }, (e) => {
      if (e.type === 'message_start') this.usage.input += (e.message.usage?.input_tokens ?? 0) + (e.message.usage?.cache_read_input_tokens ?? 0) + (e.message.usage?.cache_creation_input_tokens ?? 0);
      else if (e.type === 'content_block_start') { content[e.index] = e.content_block; json[e.index] = ''; if (e.content_block.type === 'tool_use') on.tool?.(e.content_block.name); } else if (e.type === 'content_block_delta') {
        const b = content[e.index]; const d = e.delta;
        if (d.type === 'text_delta') { b.text += d.text; on.text?.(d.text); } else if (d.type === 'thinking_delta') { b.thinking += d.thinking; on.thought?.(d.thinking); } else if (d.type === 'signature_delta') b.signature = (b.signature ?? '') + d.signature; else if (d.type === 'input_json_delta') json[e.index] += d.partial_json;
      } else if (e.type === 'message_delta') { stop = e.delta.stop_reason ?? stop; details = e.delta.stop_details ?? details; this.usage.output += e.usage?.output_tokens ?? 0; } else if (e.type === 'error') error = e.error;
    });
    if (error) throw new Error(explained(error.type === 'overloaded_error' ? 529 : 500, JSON.stringify({ error })));
    if (!stop) throw new Error(T('답이 중간에 끊겼습니다', 'The answer was cut off'));
    const calls = [];
    content.forEach((b, i) => {
      if (b.type !== 'tool_use') return;
      let input = {}; let broken = '';
      try { input = json[i] ? JSON.parse(json[i]) : b.input ?? {}; } catch { broken = json[i]; }
      b.input = input;
      calls.push({ id: b.id, name: b.name, input, broken });
    });
    if (stop === 'refusal' || stop === 'schema_enforcement_failed') { this.messages.pop(); return { text: '', calls: [], stop, details }; }
    const kept = content.filter(Boolean);
    // A tool whose words were cut off by the limit does not run, and the talk cannot go on from it.
    this.messages.push({ role: 'assistant', content: stop === 'tool_use' ? kept : kept.filter((b) => b.type !== 'tool_use') });
    if (!this.messages.at(-1).content.length) this.messages.at(-1).content.push({ type: 'text', text: '…' });
    return { text: kept.filter((b) => b.type === 'text').map((b) => b.text).join(''), calls: stop === 'tool_use' ? calls : [], stop };
  }

  async turnChat(on, signal) {
    const body = { model: this.model, stream: true, messages: [{ role: 'system', content: this.system }, ...this.messages], stream_options: { include_usage: true } };
    if (this.tools.length) body.tools = this.tools.map((x) => ({ type: 'function', function: { name: x.name, description: x.description, parameters: x.schema } }));
    let text = ''; let stop = ''; const calls = []; let error = null;
    await this.stream({ url: `${this.url}/chat/completions`, headers: headersOf(this.service), body, signal }, (e) => {
      if (e.error) { error = e.error; return; }
      if (e.usage) { this.usage.input += e.usage.prompt_tokens ?? 0; this.usage.output += e.usage.completion_tokens ?? 0; }
      const c = e.choices?.[0];
      if (!c) return;
      const d = c.delta ?? {};
      const thought = d.reasoning_content ?? d.reasoning;
      if (typeof thought === 'string' && thought) on.thought?.(thought);
      if (d.content) { text += d.content; on.text?.(d.content); }
      for (const t of d.tool_calls ?? []) {
        const i = t.index ?? calls.length;
        const k = calls[i] ??= { id: '', name: '', json: '', extra: null };
        if (t.id) k.id = t.id;
        if (t.extra_content) k.extra = t.extra_content;
        if (t.function?.name) { k.name += t.function.name; on.tool?.(k.name); }
        if (t.function?.arguments) k.json += t.function.arguments;
      }
      stop = c.finish_reason ?? stop;
    });
    if (error) throw new Error(explained(Number(error.code) || 500, JSON.stringify({ error })));
    if (!stop) throw new Error(T('답이 중간에 끊겼습니다', 'The answer was cut off'));
    // Some servers say "stop" with calls beside it; only a cut answer keeps them from running.
    const list = stop === 'length' ? [] : calls.filter(Boolean).map((k, i) => { const id = k.id || `call_${this.messages.length}_${i}`; let input = {}; let broken = ''; try { input = k.json ? JSON.parse(k.json) : {}; } catch { broken = k.json; } return { id, name: k.name, input, broken, json: broken ? '{}' : k.json || '{}', extra: k.extra }; });
    const m = { role: 'assistant', content: text || (list.length ? null : '…') };
    if (list.length) m.tool_calls = list.map((k) => ({ id: k.id, type: 'function', function: { name: k.name, arguments: k.json }, ...(k.extra ? { extra_content: k.extra } : {}) }));
    this.messages.push(m);
    return { text, calls: list, stop: list.length ? 'tool_use' : { length: 'max_tokens', content_filter: 'refusal' }[stop] ?? 'end_turn' };
  }

  async stream({ url, headers, body, signal }, event) {
    await request({ service: this.service.id, url, headers, body, signal, line: (l) => {
      if (!l.startsWith('data:')) return;
      const s = l.slice(5).trim();
      if (!s || s === '[DONE]') return;
      let e; try { e = JSON.parse(s); } catch { return; }
      event(e);
    } });
  }
}
