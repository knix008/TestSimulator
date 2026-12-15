// AI servers the user connects in Settings › AI: a local server (the default, Ollama), any server with
// the common "/v1" chat API (local or cloud), and two cloud APIs. Each adapter only shapes requests and
// reads answers; the sending is injected (`send`), so this module is pure and tested with a fake.
//
//   send({ method, url, headers, body }) → Promise<{ status, body: string }>
//
// The ids name the API style, not a product: ollama, compatible (/v1/chat/completions), messages
// (/v1/messages), generate (…:generateContent).

export const PROVIDER_IDS = ['ollama', 'compatible', 'messages', 'generate'];

/** Each provider's defaults and needs. */
export const PROVIDERS = {
  ollama: { url: 'http://127.0.0.1:11434', key: false, transcribe: false },
  compatible: { url: 'http://127.0.0.1:1234/v1', key: 'optional', transcribe: true },
  messages: { url: 'https://api.anthropic.com', key: 'required', transcribe: false },
  generate: { url: 'https://generativelanguage.googleapis.com', key: 'required', transcribe: false },
};

/** Settings › AI › Connection, filled in. */
export function defaultConnection() {
  return {
    provider: 'ollama',
    providers: Object.fromEntries(PROVIDER_IDS.map((id) => [id, { url: PROVIDERS[id].url, key: '', model: '' }])),
  };
}

export function normalizeConnection(raw) {
  const base = defaultConnection();
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = { provider: PROVIDER_IDS.includes(r.provider) ? r.provider : base.provider, providers: {} };
  for (const id of PROVIDER_IDS) {
    const p = r.providers?.[id] ?? {};
    out.providers[id] = {
      url: typeof p.url === 'string' && /^https?:\/\/\S+$/i.test(p.url.trim()) ? p.url.trim() : base.providers[id].url,
      key: typeof p.key === 'string' ? p.key.trim() : '',
      model: typeof p.model === 'string' ? p.model.trim() : '',
    };
  }
  return out;
}

const trimSlash = (url) => String(url ?? '').trim().replace(/\/+$/, '');
const json = (body) => JSON.stringify(body);

export class ProviderError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.code = code;
  }
}

/** The answer's JSON, or a ProviderError with the server's own message. */
export function readAnswer(response) {
  let data = null;
  try { data = response.body ? JSON.parse(response.body) : null; } catch { data = null; }
  if (response.status >= 200 && response.status < 300) {
    if (data == null) throw new ProviderError('The server did not answer with JSON.', { status: response.status, code: 'notJson' });
    return data;
  }
  const message = data?.error?.message ?? (typeof data?.error === 'string' ? data.error : null) ?? data?.message ?? String(response.body ?? '').slice(0, 300);
  throw new ProviderError(`${response.status}: ${message || 'request failed'}`, { status: response.status, code: response.status === 401 || response.status === 403 ? 'auth' : response.status === 404 ? 'notFound' : 'http' });
}

/** The request headers of a provider. */
export function headersFor(id, config) {
  const h = { 'Content-Type': 'application/json' };
  if (id === 'compatible' && config.key) h.Authorization = `Bearer ${config.key}`;
  if (id === 'messages') {
    h['x-api-key'] = config.key;
    h['anthropic-version'] = '2023-06-01';
    // Called straight from the page (no server of ours in between).
    h['anthropic-dangerous-direct-browser-access'] = 'true';
  }
  if (id === 'generate') h['x-goog-api-key'] = config.key;
  if (id === 'ollama' && config.key) h.Authorization = `Bearer ${config.key}`;
  return h;
}

function needKey(id, config) {
  if (PROVIDERS[id].key === 'required' && !config.key) throw new ProviderError('An API key is needed.', { code: 'noKey' });
}

/** The models the server offers (names, sorted). */
export async function listModels(id, config, send) {
  needKey(id, config);
  const base = trimSlash(config.url);
  const headers = headersFor(id, config);
  delete headers['Content-Type'];
  if (id === 'ollama') {
    const data = readAnswer(await send({ method: 'GET', url: `${base}/api/tags`, headers }));
    return (data.models ?? []).map((m) => m.name ?? m.model).filter(Boolean).sort();
  }
  if (id === 'compatible') {
    const data = readAnswer(await send({ method: 'GET', url: `${base}/models`, headers }));
    return (data.data ?? data.models ?? []).map((m) => m.id ?? m.name).filter(Boolean).sort();
  }
  if (id === 'messages') {
    const data = readAnswer(await send({ method: 'GET', url: `${base}/v1/models?limit=100`, headers }));
    return (data.data ?? []).map((m) => m.id).filter(Boolean).sort();
  }
  if (id === 'generate') {
    const data = readAnswer(await send({ method: 'GET', url: `${base}/v1beta/models?pageSize=200`, headers }));
    return (data.models ?? [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name ?? '').replace(/^models\//, '')).filter(Boolean).sort();
  }
  throw new ProviderError(`Unknown provider: ${id}`);
}

/** The request for one chat turn (system + user text). */
export function chatRequest(id, config, { system = '', prompt, maxTokens = 2048, temperature = 0.3 }) {
  const base = trimSlash(config.url);
  const headers = headersFor(id, config);
  const model = config.model;
  if (id === 'ollama') {
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
    return { method: 'POST', url: `${base}/api/chat`, headers, body: json({ model, messages, stream: false, options: { temperature } }) };
  }
  if (id === 'compatible') {
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
    return { method: 'POST', url: `${base}/chat/completions`, headers, body: json({ model, messages, temperature, max_tokens: maxTokens }) };
  }
  if (id === 'messages') {
    return { method: 'POST', url: `${base}/v1/messages`, headers, body: json({ model, max_tokens: maxTokens, temperature, ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }] }) };
  }
  if (id === 'generate') {
    return {
      method: 'POST', url: `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers,
      body: json({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature, maxOutputTokens: maxTokens } }),
    };
  }
  throw new ProviderError(`Unknown provider: ${id}`);
}

/** The text of a chat answer. */
export function chatText(id, data) {
  if (id === 'ollama') return data.message?.content ?? data.response ?? '';
  if (id === 'compatible') return data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
  if (id === 'messages') return (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  if (id === 'generate') return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  return '';
}

/** One chat turn: the answer's text (reasoning blocks some local models print are dropped). */
export async function chat(id, config, request, send) {
  needKey(id, config);
  if (!config.model) throw new ProviderError('Choose a model first.', { code: 'noModel' });
  const data = readAnswer(await send(chatRequest(id, config, request)));
  return chatText(id, data).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/** Checks a connection: the models, then (when one is chosen) a one-word answer. */
export async function testConnection(id, config, send) {
  const models = await listModels(id, config, send);
  let reply = '';
  if (config.model) reply = await chat(id, config, { prompt: 'Reply with the single word OK.', maxTokens: 16, temperature: 0 }, send);
  return { models, reply };
}

// ───────────────────────── speech recognition on a server (/v1/audio/transcriptions)

/** The multipart body of a transcription request: { contentType, bytes }. */
export function transcriptionBody(wav, { model = '', language = '' } = {}) {
  const boundary = `----myvideoclip${Math.random().toString(16).slice(2)}`;
  const enc = new TextEncoder();
  const field = (name, value) => enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  const parts = [
    enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
    wav instanceof Uint8Array ? wav : new Uint8Array(wav),
    enc.encode('\r\n'),
    field('model', model),
    field('response_format', 'verbose_json'),
    field('timestamp_granularities[]', 'segment'),
    ...(language ? [field('language', language)] : []),
    enc.encode(`--${boundary}--\r\n`),
  ];
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  return { contentType: `multipart/form-data; boundary=${boundary}`, bytes };
}

/** Chunks [{ text, timestamp }] from a transcription answer (segments, or one chunk of plain text). */
export function transcriptionChunks(data, duration = null) {
  if (Array.isArray(data?.segments) && data.segments.length) return data.segments.map((s) => ({ text: s.text ?? '', timestamp: [Number(s.start) || 0, Number(s.end) || null] }));
  const text = data?.text ?? '';
  return text.trim() ? [{ text, timestamp: [0, duration] }] : [];
}

export async function transcribeOnServer(config, wav, { language = '', duration = null, model = '' } = {}, send) {
  if (!model) throw new ProviderError('Choose a speech recognition model first.', { code: 'noModel' });
  const { contentType, bytes } = transcriptionBody(wav, { model, language });
  const headers = { ...headersFor('compatible', config), 'Content-Type': contentType };
  const data = readAnswer(await send({ method: 'POST', url: `${trimSlash(config.url)}/audio/transcriptions`, headers, body: bytes }));
  return transcriptionChunks(data, duration);
}

// ───────────────────────── prompts and answers of the features

export const LANGUAGES = ['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de', 'vi'];
const LANGUAGE_NAMES = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese (Simplified)', es: 'Spanish', fr: 'French', de: 'German', vi: 'Vietnamese' };
export const languageName = (code) => LANGUAGE_NAMES[code] ?? code;

/** The first JSON array in a text (models wrap it in prose or code fences); null when there is none. */
export function parseJsonArray(text) {
  const s = String(text ?? '').replace(/```(?:json)?/gi, '');
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(s.slice(start, end + 1));
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** A translation request for a batch of caption texts. */
export function translatePrompt(texts, target) {
  return {
    system: 'You translate video captions. Keep the meaning, tone and line breaks; keep each caption short. Answer with JSON only.',
    prompt: `Translate each caption into ${languageName(target)}. Answer with a JSON array of exactly ${texts.length} strings, in the same order, nothing else.\n\n${JSON.stringify(texts)}`,
    maxTokens: 4096,
  };
}

/** The translated texts of a batch; throws when the answer does not have one text per caption. */
export function readTranslation(answer, count) {
  let list = parseJsonArray(answer);
  if (!list) {
    // Some models answer with one numbered line per caption.
    const lines = String(answer ?? '').split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
    if (lines.length === count) list = lines;
  }
  if (!list || list.length !== count) throw new ProviderError(`The answer had ${list?.length ?? 0} captions instead of ${count}.`, { code: 'shape' });
  return list.map((x) => String(x ?? '').trim());
}

/** Cues translated in batches: `ask(prompt)` → answer text. `onProgress(done, total)`. */
export async function translateCues(cues, target, ask, { batch = 30, onProgress = () => {}, signal } = {}) {
  const out = [];
  for (let i = 0; i < cues.length; i += batch) {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    const part = cues.slice(i, i + batch);
    const texts = await ask(translatePrompt(part.map((c) => c.text), target)).then((answer) => readTranslation(answer, part.length));
    part.forEach((c, k) => out.push({ ...c, text: texts[k] || c.text }));
    onProgress(Math.min(cues.length, i + batch), cues.length);
  }
  return out;
}

/** A narration script about a topic. `length`: short (≈30 s), medium (≈1 min), long (≈2 min). */
export function scriptPrompt(topic, { language = 'ko', length = 'medium' } = {}) {
  const words = { short: 70, medium: 140, long: 280 }[length] ?? 140;
  return {
    system: 'You write narration scripts for short videos: plain spoken sentences, no headings, no lists, no stage directions, no emoji.',
    prompt: `Write a narration script in ${languageName(language)} of about ${words} words about this topic:\n${topic}\n\nAnswer with the script text only.`,
    maxTokens: 2048,
  };
}

/** Cleans a script answer: no markdown marks, no quotes around it. */
export function readScript(answer) {
  return String(answer ?? '')
    .replace(/```[a-z]*\n?|```/g, '')
    .replace(/^\s*#+\s.*$/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/^\s*["“]|["”]\s*$/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Title suggestions from what the video says (its captions) and its name. */
export function titlePrompt({ name = '', captions = '', topic = '' }, language = 'ko', count = 5) {
  const about = [topic && `Topic: ${topic}`, name && `Working name: ${name}`, captions && `What is said in it:\n${captions.slice(0, 3000)}`].filter(Boolean).join('\n\n');
  return {
    system: 'You suggest titles for short videos: catchy, clear, at most 8 words each. Answer with JSON only.',
    prompt: `Suggest ${count} titles in ${languageName(language)} for this video. Answer with a JSON array of ${count} strings.\n\n${about || 'A short video.'}`,
    maxTokens: 512,
  };
}

export function readTitles(answer) {
  const list = parseJsonArray(answer) ?? String(answer ?? '').split('\n').map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean);
  return [...new Set(list.map((x) => String(x ?? '').replace(/^["“'”]+|["”'“]+$/g, '').trim()).filter(Boolean))].slice(0, 8);
}
