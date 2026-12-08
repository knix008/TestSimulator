// The AI assistant's connections: which model services can be used, how each one is asked, and
// the settings kept for them (settings.ai). Every service is reached either by its own API
// (Anthropic, Gemini) or by the OpenAI-compatible chat API that most others share; anything else
// that speaks that API (a company gateway, an editor's local proxy) is the "custom" entry.
//
// On the desktop the request goes through the program (native httpRequest: no CORS, local servers
// answer as they are); in the browser it is a plain fetch.

/** kind: how it is asked. key: an API key is needed. url: the default address. */
export const AI_PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic Claude', kind: 'anthropic', key: true, url: 'https://api.anthropic.com/v1', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'], keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'openai', name: 'OpenAI', kind: 'openai', key: true, url: 'https://api.openai.com/v1', models: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4o-mini'], keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Google Gemini', kind: 'gemini', key: true, url: 'https://generativelanguage.googleapis.com/v1beta', models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'], keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'mistral', name: 'Mistral AI', kind: 'openai', key: true, url: 'https://api.mistral.ai/v1', models: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest'], keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'xai', name: 'xAI Grok', kind: 'openai', key: true, url: 'https://api.x.ai/v1', models: ['grok-4', 'grok-3-mini'], keyUrl: 'https://console.x.ai' },
  { id: 'deepseek', name: 'DeepSeek', kind: 'openai', key: true, url: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'], keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'groq', name: 'Groq', kind: 'openai', key: true, url: 'https://api.groq.com/openai/v1', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'], keyUrl: 'https://console.groq.com/keys' },
  { id: 'openrouter', name: 'OpenRouter', kind: 'openai', key: true, url: 'https://openrouter.ai/api/v1', models: ['anthropic/claude-sonnet-5.5', 'openai/gpt-5', 'google/gemini-2.5-pro', 'meta-llama/llama-3.3-70b-instruct'], keyUrl: 'https://openrouter.ai/keys' },
  { id: 'ollama', name: 'Ollama', kind: 'openai', key: false, local: true, url: 'http://localhost:11434/v1', models: ['llama3.2', 'qwen2.5', 'gemma3', 'mistral'] },
  { id: 'lmstudio', name: 'LM Studio', kind: 'openai', key: false, local: true, url: 'http://localhost:1234/v1', models: [] },
  { id: 'custom', name: 'OpenAI-compatible', kind: 'openai', key: false, url: '', models: [] },
];

export const providerOf = (id) => AI_PROVIDERS.find((p) => p.id === id) ?? null;

export const AI_DEFAULTS = { provider: 'none', temperature: 0.7, maxTokens: 1024, providers: {} };

const str = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');

/** settings.ai as stored → always the same shape. */
export function normalizeAi(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const providers = {};
  for (const p of AI_PROVIDERS) {
    const c = r.providers?.[p.id];
    if (c && typeof c === 'object') providers[p.id] = { key: str(c.key, 400), url: str(c.url, 400), model: str(c.model, 200) };
  }
  const temperature = Number(r.temperature);
  const maxTokens = Number(r.maxTokens);
  return {
    provider: r.provider === 'none' || providerOf(r.provider) ? r.provider : AI_DEFAULTS.provider,
    temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : AI_DEFAULTS.temperature,
    maxTokens: Number.isFinite(maxTokens) ? Math.round(Math.min(32000, Math.max(64, maxTokens))) : AI_DEFAULTS.maxTokens,
    providers,
  };
}

/** The connection in use: provider, its address, key and model (defaults filled in), or null. */
export function activeConnection(ai) {
  const p = providerOf(ai?.provider);
  if (!p) return null;
  const c = ai.providers?.[p.id] ?? {};
  return { provider: p, url: (c.url || p.url).replace(/\/+$/, ''), key: c.key ?? '', model: c.model || p.models[0] || '' };
}

/** What is missing before the connection can be used (a message key), or '' when it is ready. */
export function connectionProblem(conn) {
  if (!conn) return 'ai.problem.none';
  if (!conn.url) return 'ai.problem.url';
  if (conn.provider.key && !conn.key) return 'ai.problem.key';
  if (!conn.model) return 'ai.problem.model';
  return '';
}

/** The HTTP request for one exchange: { url, headers, body }. */
export function buildRequest(conn, { system = '', prompt, temperature = 0.7, maxTokens = 1024 }) {
  const { provider, url, key, model } = conn;
  if (provider.kind === 'anthropic') {
    return {
      url: `${url}/messages`,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: { model, max_tokens: maxTokens, temperature: Math.min(1, temperature), ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }] },
    };
  }
  if (provider.kind === 'gemini') {
    return {
      url: `${url}/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature, maxOutputTokens: maxTokens } },
    };
  }
  return {
    url: `${url}/chat/completions`,
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: { model, temperature, max_tokens: maxTokens, messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }] },
  };
}

/** The text of a reply (each API wraps it differently); throws with the service's own message. */
export function readReply(conn, status, text) {
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (status < 200 || status >= 300) {
    const message = data?.error?.message ?? data?.error?.status ?? data?.message ?? (typeof data?.error === 'string' ? data.error : '') ?? '';
    throw new Error(`HTTP ${status}${message ? `: ${message}` : ''}`);
  }
  if (!data) throw new Error('not a JSON answer');
  const kind = conn.provider.kind;
  const out = kind === 'anthropic' ? (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('')
    : kind === 'gemini' ? (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
      : data.choices?.[0]?.message?.content ?? '';
  if (typeof out !== 'string') throw new Error('no text in the answer');
  return out.trim();
}

/**
 * Asks the model once. send(request) → { status, body } does the HTTP (the desktop's or fetch).
 * Resolves with the text.
 */
export async function askModel(ai, { system, prompt }, send) {
  const conn = activeConnection(ai);
  const problem = connectionProblem(conn);
  if (problem) { const error = new Error(problem); error.code = problem; throw error; }
  const req = buildRequest(conn, { system, prompt, temperature: ai.temperature, maxTokens: ai.maxTokens });
  const reply = await send({ method: 'POST', url: req.url, headers: req.headers, body: JSON.stringify(req.body) });
  return readReply(conn, reply.status, reply.body);
}

/** The browser's way of sending (the desktop has native.httpRequest). */
export async function fetchSend({ method, url, headers, body }) {
  const response = await fetch(url, { method, headers, body });
  return { status: response.status, body: await response.text() };
}
