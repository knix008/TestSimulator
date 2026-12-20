// The AIs the program can work with, and how each is spoken to. Pure: an adapter only shapes requests and reads answers; the
// sending is handed in, so all of it is tested with a made-up server.
//
//   send({ provider, method, url, headers, body, stream }, { onLine, signal }) → { status, body }
//
// A header value `{{key}}` stands for the provider's API key, which this module never sees: the sender puts it in.

export const KEY = '{{key}}';

/**
 * kind 'server': HTTP, in one of four styles. kind 'program': a command line assistant (desktop only).
 * key: 'required', 'optional' or false. `get`: where to get a key or the program.
 */
export const PROVIDERS = [
  { id: 'ollama', name: 'Ollama', kind: 'server', style: 'ollama', url: 'http://127.0.0.1:11434', key: false, local: true, get: 'https://ollama.com/download', en: 'Models on this computer', ko: '이 컴퓨터의 모델' },
  { id: 'claude', name: 'Claude', kind: 'server', style: 'messages', url: 'https://api.anthropic.com', key: 'required', get: 'https://platform.claude.com/settings/keys', prefer: ['claude-opus-5-5'], en: 'API key', ko: 'API 키' },
  { id: 'claude-code', name: 'Claude Code', kind: 'program', models: ['', 'opus', 'sonnet', 'haiku'], get: 'https://code.claude.com/docs/en/setup', en: 'Claude account, through its program', ko: 'Claude 계정 (설치된 프로그램 사용)' },
  { id: 'cursor', name: 'Cursor', kind: 'program', models: ['auto'], get: 'https://cursor.com/cli', en: 'Cursor account, through its program', ko: 'Cursor 계정 (설치된 프로그램 사용)' },
  { id: 'openai', name: 'OpenAI', kind: 'server', style: 'compatible', url: 'https://api.openai.com/v1', key: 'required', get: 'https://platform.openai.com/api-keys', en: 'API key', ko: 'API 키' },
  { id: 'gemini', name: 'Gemini', kind: 'server', style: 'generate', url: 'https://generativelanguage.googleapis.com', key: 'required', get: 'https://aistudio.google.com/apikey', en: 'API key', ko: 'API 키' },
  { id: 'custom', name: 'Custom', kind: 'server', style: 'compatible', url: 'http://127.0.0.1:1234/v1', key: 'optional', editUrl: true, en: 'Any server with the common /v1 chat API', ko: '/v1 채팅 API를 쓰는 서버' },
];
export const providerById = (id) => PROVIDERS.find((p) => p.id === id) ?? null;

/** `code`: noKey, auth, notFound, offline, noModel, refusal, http, shape, stopped */
export class AiError extends Error {
  constructor(message, code = 'http', status = 0) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

const trim = (url) => String(url ?? '').trim().replace(/\/+$/, '');

/** An address typed by hand, put right: http:// when no scheme is given. Null when it is none. */
export function cleanUrl(text) {
  const s = trim(text);
  if (!s) return null;
  try {
    // "host:8080" has no scheme; "ftp:..." has one.
    const u = new URL(/^[a-z][a-z+.-]*:(?!\d)/i.test(s) ? s : `http://${s}`);
    return ['http:', 'https:'].includes(u.protocol) && !u.username ? trim(u.href) : null;
  } catch { return null; }
}

/** The settings of every provider, filled in: { url, model } each. */
export function normalizeAi(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const providers = {};
  for (const p of PROVIDERS) {
    const s = r.providers?.[p.id] ?? {};
    providers[p.id] = { url: p.kind === 'server' ? cleanUrl(s.url) ?? p.url : null, model: typeof s.model === 'string' ? s.model : '' };
  }
  return {
    provider: providerById(r.provider) ? r.provider : null,
    providers,
    autoRun: r.autoRun !== false,
    autoFix: r.autoFix !== false,
    sendScene: r.sendScene !== false,
    sendView: r.sendView === true,
    autoConnect: r.autoConnect !== false,
  };
}

function headers(p) {
  const h = { 'Content-Type': 'application/json' };
  if (!p.key) return h;
  if (p.style === 'compatible') h.Authorization = `Bearer ${KEY}`;
  if (p.style === 'generate') h['x-goog-api-key'] = KEY;
  if (p.style === 'messages') { h['x-api-key'] = KEY; h['anthropic-version'] = '2023-06-01'; h['anthropic-dangerous-direct-browser-access'] = 'true'; }
  return h;
}

function failure(answer) {
  let data = null;
  try { data = JSON.parse(answer.body); } catch { /* not JSON */ }
  data = Array.isArray(data) ? data[0] : data;
  const message = data?.error?.message ?? (typeof data?.error === 'string' ? data.error : null) ?? data?.message ?? String(answer.body ?? '').slice(0, 300);
  const badKey = answer.status === 401 || answer.status === 403 || /api key not valid/i.test(message);
  return new AiError(`${message || 'request failed'} (${answer.status})`, badKey ? 'auth' : answer.status === 404 ? 'notFound' : 'http', answer.status);
}

const MODEL_LISTS = {
  ollama: ['/api/tags', (d) => (d.models ?? []).map((m) => m.name ?? m.model)],
  compatible: ['/models', (d) => (d.data ?? d.models ?? []).map((m) => m.id ?? m.name)],
  messages: ['/v1/models?limit=100', (d) => (d.data ?? []).map((m) => m.id)],
  generate: ['/v1beta/models?pageSize=200', (d) => (d.models ?? []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m) => String(m.name ?? '').replace(/^models\//, ''))],
};
/** Models that cannot hold a conversation. */
const NO_CHAT = /embed|bge-|minilm|whisper|tts|dall-e|moderation|transcribe|realtime|-image|imagen|veo|audio|sora|davinci|babbage/i;

/** The models a server offers for chatting. Reaching it and being let in is what "connected" means. */
export async function listModels(p, config, send, signal) {
  const [path, read] = MODEL_LISTS[p.style];
  const { 'Content-Type': _, ...h } = headers(p);
  const answer = await send({ provider: p.id, method: 'GET', url: trim(config.url) + path, headers: h }, { signal });
  if (answer.status < 200 || answer.status >= 300) throw failure(answer);
  let data;
  try { data = JSON.parse(answer.body); } catch { throw new AiError('The server did not answer with JSON.', 'shape', answer.status); }
  const names = read(data).filter(Boolean);
  return names.filter((n) => !NO_CHAT.test(n));
}

/** The model to start with: the one used last, the preferred one, or the first that is made for writing code. */
export function pickModel(p, models, wanted) {
  if (wanted !== undefined && wanted !== '' && models.includes(wanted)) return wanted;
  return p.prefer?.find((m) => models.includes(m)) ?? models.find((m) => /cod(er|e)/i.test(m)) ?? models[0] ?? '';
}

// ── Asking
/** Refused requests go on to another model by themselves, on the models that take the parameter. */
const FALLBACK = /^claude-(opus-5|fable-5-[12]|sonnet-5-5)/;

/** messages: [{ role: 'user'|'assistant', text, image? (PNG, base64) }] */
export function chatRequest(p, config, { system, messages }) {
  const base = trim(config.url);
  const model = config.model;
  const request = (path, body, more = {}) => ({ provider: p.id, method: 'POST', url: base + path, headers: { ...headers(p), ...more }, body: JSON.stringify(body), stream: true });
  if (p.style === 'ollama') {
    // Its own default window may be too short for the scene and the instructions: the oldest lines would be dropped without a word.
    // A larger one takes memory and makes the model load again, so it grows in steps, with room for the answer.
    const need = (system.length + messages.reduce((sum, m) => sum + m.text.length, 0)) / 2.5 + 3500;
    const window = [8192, 16384, 32768].find((size) => need <= size) ?? 65536;
    return request('/api/chat', { model, stream: true, options: { num_ctx: window }, messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.text, ...(m.image ? { images: [m.image] } : {}) }))] });
  }
  if (p.style === 'compatible') {
    return request('/chat/completions', { model, stream: true, messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: m.image ? [{ type: 'text', text: m.text }, { type: 'image_url', image_url: { url: `data:image/png;base64,${m.image}` } }] : m.text }))] });
  }
  if (p.style === 'messages') {
    const fallback = FALLBACK.test(model);
    return request('/v1/messages', {
      model, max_tokens: 32000, stream: true, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], ...(fallback ? { fallbacks: 'default' } : {}),
      messages: messages.map((m) => ({ role: m.role, content: m.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: m.image } }, { type: 'text', text: m.text }] : m.text })),
    }, fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {});
  }
  return request(`/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [...(m.image ? [{ inline_data: { mime_type: 'image/png', data: m.image } }] : []), { text: m.text }] })),
  });
}

/** Reads one line of a streamed answer: { text?, error?, stop? } */
export function readLine(style, line) {
  let s = line.trim();
  if (style !== 'ollama') {
    if (!s.startsWith('data:')) return {};
    s = s.slice(5).trim();
  }
  if (!s || s === '[DONE]') return {};
  let d;
  try { d = JSON.parse(s); } catch { return {}; }
  if (d.error) return { error: d.error.message ?? String(d.error) };
  if (style === 'ollama') return { text: d.message?.content ?? '', stop: d.done_reason };
  if (style === 'compatible') return { text: d.choices?.[0]?.delta?.content ?? '', stop: d.choices?.[0]?.finish_reason ?? undefined };
  if (style === 'messages') return { text: d.type === 'content_block_delta' && d.delta?.type === 'text_delta' ? d.delta.text : '', stop: d.type === 'message_delta' ? d.delta?.stop_reason ?? undefined : undefined };
  const c = d.candidates?.[0];
  return { text: (c?.content?.parts ?? []).filter((x) => !x.thought).map((x) => x.text ?? '').join(''), stop: c?.finishReason ?? (d.promptFeedback?.blockReason ? 'SAFETY' : undefined) };
}

/** What some local models think aloud is not part of the answer. */
export const withoutThoughts = (text) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();

const REFUSED = new Set(['refusal', 'content_filter', 'SAFETY', 'PROHIBITED_CONTENT']);
const CUT = new Set(['length', 'max_tokens', 'MAX_TOKENS']);

/** Asks a server. `onText(all so far)`. Gives { text, cut }: `cut` when the answer ended for its length. */
export async function chat(p, config, request, send, { onText, signal } = {}) {
  if (!config.model) throw new AiError('Choose a model first.', 'noModel');
  let all = '';
  let stop;
  let error = null;
  const answer = await send(chatRequest(p, config, request), {
    signal,
    onLine: (line) => {
      const r = readLine(p.style, line);
      if (r.error) error = r.error;
      if (r.stop) stop = r.stop;
      if (r.text) { all += r.text; onText?.(withoutThoughts(all)); }
    },
  });
  if (answer.status < 200 || answer.status >= 300) throw failure(answer);
  if (error) throw new AiError(error);
  if (REFUSED.has(stop)) throw new AiError('The AI declined this request.', 'refusal');
  const text = withoutThoughts(all).trim();
  if (!text) throw new AiError('The answer was empty.', 'shape');
  return { text, cut: CUT.has(stop) };
}

/** A conversation as one text, for the programs that take a single prompt. */
export function flatten(messages) {
  if (messages.length === 1) return messages[0].text;
  const last = messages.at(-1);
  return `The conversation so far:\n\n${messages.slice(0, -1).map((m) => `<${m.role}>\n${m.text}\n</${m.role}>`).join('\n\n')}\n\nAnswer this now:\n\n${last.text}`;
}
