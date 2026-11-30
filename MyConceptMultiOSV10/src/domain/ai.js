// MyConcept AI: writing help and questions about the workspace. Settings › AI picks the connection:
// a local Ollama server (the default), an OpenAI-compatible server (LM Studio, vLLM, OpenAI …) or
// Anthropic Claude with the user's own API key. Settings stay on this computer (localStorage
// 'myconcept.ai.v1'). Responses stream; problems come back as errors with a `code` the UI turns
// into a message.
import Anthropic from '@anthropic-ai/sdk';
import { blocksText } from './blocks.js';

export const AI_KEY = 'myconcept.ai.v1';
export const AI_PROVIDERS = ['ollama', 'openai', 'anthropic'];
export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', fallbacks: true },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', fallbacks: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', fallbacks: false },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', fallbacks: false },
];
export const DEFAULT_MODEL = 'claude-opus-5-5';
export const OLLAMA_URL = 'http://localhost:11434';
export const OPENAI_URL = 'https://api.openai.com/v1';

export const AI_DEFAULTS = Object.freeze({
  v: 2,
  provider: 'ollama',
  ollamaUrl: OLLAMA_URL,
  ollamaModel: '',
  openaiUrl: OPENAI_URL,
  openaiKey: '',
  openaiModel: '',
  apiKey: '',
  model: DEFAULT_MODEL,
  temperature: 0.7,
});

const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null);
const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback);
const cleanUrl = (value, fallback) => {
  const url = str(value).replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : fallback;
};

/** Settings with every field in range (older saves held only the Anthropic key and model). */
export function normalizeAiSettings(value) {
  const raw = value && typeof value === 'object' ? value : {};
  // Before v2 there was only Anthropic: a saved key keeps it the provider; otherwise Ollama.
  const provider = AI_PROVIDERS.includes(raw.provider) && (raw.v >= 2 || str(raw.apiKey)) ? raw.provider : AI_DEFAULTS.provider;
  const temperature = Number(raw.temperature);
  return {
    v: 2,
    provider,
    ollamaUrl: cleanUrl(raw.ollamaUrl, OLLAMA_URL),
    ollamaModel: str(raw.ollamaModel),
    openaiUrl: cleanUrl(raw.openaiUrl, OPENAI_URL),
    openaiKey: str(raw.openaiKey),
    openaiModel: str(raw.openaiModel),
    apiKey: str(raw.apiKey),
    model: AI_MODELS.some((m) => m.id === raw.model) ? raw.model : DEFAULT_MODEL,
    temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : AI_DEFAULTS.temperature,
  };
}

export function loadAiSettings() {
  try { return normalizeAiSettings(JSON.parse(storage()?.getItem(AI_KEY) ?? 'null')); } catch { return normalizeAiSettings(null); }
}

export function saveAiSettings(patch) {
  const next = normalizeAiSettings({ ...loadAiSettings(), ...patch, v: 2 });
  storage()?.setItem(AI_KEY, JSON.stringify(next));
  return next;
}

/** Whether the chosen connection has what it needs to be tried (Ollama needs nothing more). */
export function aiReady(settings = loadAiSettings()) {
  if (settings.provider === 'anthropic') return Boolean(settings.apiKey);
  if (settings.provider === 'openai') return Boolean(settings.openaiUrl && settings.openaiModel);
  return Boolean(settings.ollamaUrl);
}
/** Kept for older callers: "is AI set up". */
export const hasAiKey = () => aiReady();

/** A short name of the connection for the AI panels: "Ollama · llama3.2", "Claude Opus 5.5" … */
export function aiConnectionLabel(settings = loadAiSettings()) {
  if (settings.provider === 'anthropic') return AI_MODELS.find((m) => m.id === settings.model)?.label ?? settings.model;
  if (settings.provider === 'openai') return `OpenAI · ${settings.openaiModel || '?'}`;
  return `Ollama · ${settings.ollamaModel || 'auto'}`;
}

const fail = (code, message = code, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** The SDK client (replaceable in tests). */
let makeClient = (apiKey) => new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
export const setAiClientFactory = (factory) => { makeClient = factory; };

/** HTTP read line by line: platform/native.js aiHttpLines (Rust on the desktop, fetch on the web); replaceable in tests. */
let httpLines = async (...args) => (await import('../platform/native.js')).aiHttpLines(...args);
export const setAiHttp = (fn) => { httpLines = fn; };

/** An error from the HTTP layer as one of the AI error codes. */
function httpFail(error, signal) {
  const message = String(error?.message ?? error);
  if (signal?.aborted || message === 'aborted') return fail('aborted');
  const status = Number(/HTTP (\d{3})/.exec(message)?.[1] ?? 0);
  if (status === 401 || status === 403) return fail('auth', message, { status });
  if (status === 429) return fail('rate', message, { status });
  if (status === 404 && /model/i.test(message)) return fail('model', message, { status });
  if (status) return fail('api', message, { status });
  return fail('network', message);
}

const authHeader = (key) => (key ? { Authorization: `Bearer ${key}` } : {});

/** The models the connection offers: Ollama's installed models, an OpenAI-compatible server's list, or the Claude models. */
export async function listModels(settings = loadAiSettings(), { signal = null } = {}) {
  if (settings.provider === 'anthropic') return AI_MODELS.map((m) => m.id);
  const lines = [];
  const url = settings.provider === 'openai' ? `${settings.openaiUrl}/models` : `${settings.ollamaUrl}/api/tags`;
  try {
    await httpLines(url, { method: 'GET', headers: settings.provider === 'openai' ? authHeader(settings.openaiKey) : {}, signal }, (line) => lines.push(line));
  } catch (error) { throw httpFail(error, signal); }
  let data;
  try { data = JSON.parse(lines.join('\n')); } catch { throw fail('api', lines.join('\n').slice(0, 200) || 'empty answer'); }
  const names = settings.provider === 'openai' ? (data?.data ?? []).map((m) => m?.id) : (data?.models ?? []).map((m) => m?.name ?? m?.model);
  return names.filter((n) => typeof n === 'string' && n).sort((a, b) => a.localeCompare(b));
}

function chatMessages(system, prompt, messages) {
  return [...(system ? [{ role: 'system', content: system }] : []), ...(messages ?? [{ role: 'user', content: prompt }])];
}

async function completeOllama(prompt, { system, maxTokens, onText, signal, messages, settings }) {
  let model = settings.ollamaModel;
  if (!model) {
    const models = await listModels(settings, { signal });
    model = models.find((m) => !/embed/i.test(m)) ?? '';
    if (!model) throw fail('noModel');
  }
  let text = '';
  let serverError = null;
  const body = JSON.stringify({ model, messages: chatMessages(system, prompt, messages), stream: true, options: { num_predict: maxTokens, temperature: settings.temperature } });
  try {
    await httpLines(`${settings.ollamaUrl}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal }, (line) => {
      if (!line.trim()) return;
      let chunk;
      try { chunk = JSON.parse(line); } catch { return; }
      if (chunk.error) { serverError = chunk.error; return; }
      const delta = chunk.message?.content ?? '';
      if (delta) { text += delta; onText?.(delta, text); }
    });
  } catch (error) { throw httpFail(error, signal); }
  if (serverError) throw /not found/i.test(serverError) ? fail('model', serverError) : fail('api', serverError);
  return text;
}

async function completeOpenAi(prompt, { system, maxTokens, onText, signal, messages, settings }) {
  if (!settings.openaiModel) throw fail('noModel');
  let text = '';
  let raw = '';
  const body = JSON.stringify({ model: settings.openaiModel, messages: chatMessages(system, prompt, messages), stream: true, max_tokens: maxTokens, temperature: settings.temperature });
  try {
    await httpLines(`${settings.openaiUrl}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader(settings.openaiKey) }, body, signal }, (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!trimmed.startsWith('data:')) { raw += trimmed; return; }
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') return;
      let chunk;
      try { chunk = JSON.parse(data); } catch { return; }
      const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? '';
      if (delta) { text += delta; onText?.(delta, text); }
    });
  } catch (error) { throw httpFail(error, signal); }
  // A server that ignored "stream" answers with one JSON object.
  if (!text && raw) {
    try {
      const whole = JSON.parse(raw);
      if (whole.error) throw fail('api', whole.error.message ?? String(whole.error));
      text = whole.choices?.[0]?.message?.content ?? '';
      if (text) onText?.(text, text);
    } catch (error) { if (error.code) throw error; }
  }
  return text;
}

async function completeAnthropic(prompt, { system, maxTokens, onText, signal, messages, think, settings }) {
  const apiKey = settings.apiKey?.trim();
  if (!apiKey) throw fail('noKey');
  const model = AI_MODELS.find((m) => m.id === settings.model) ?? AI_MODELS[0];
  const client = makeClient(apiKey);
  const params = {
    model: model.id,
    max_tokens: maxTokens,
    system,
    messages: messages ?? [{ role: 'user', content: prompt }],
    ...(think ? { thinking: { type: 'adaptive' } } : {}),
    ...(model.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
  };
  let text = '';
  try {
    const stream = client.beta.messages.stream(params, signal ? { signal } : undefined);
    stream.on('text', (delta) => { text += delta; onText?.(delta, text); });
    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') throw fail('refusal', message.stop_details?.explanation ?? 'refusal', { category: message.stop_details?.category ?? null });
    const out = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return out || text;
  } catch (error) {
    if (error?.code && !(error instanceof Anthropic.APIError)) throw error;
    if (signal?.aborted || error instanceof Anthropic.APIUserAbortError || error?.name === 'AbortError') throw fail('aborted');
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw fail('auth', error.message);
    if (error instanceof Anthropic.RateLimitError) throw fail('rate', error.message);
    if (error instanceof Anthropic.APIConnectionError) throw fail('network', error.message);
    if (error instanceof Anthropic.APIError) throw fail(error.status === 529 ? 'overloaded' : 'api', error.message, { status: error.status });
    throw fail('api', String(error?.message ?? error));
  }
}

/**
 * One streamed answer from the connection in Settings › AI. `onText(delta, soFar)` sees the text as
 * it arrives. Resolves to the whole text; rejects with code 'noKey' | 'noModel' | 'model' | 'auth' |
 * 'rate' | 'overloaded' | 'refusal' | 'aborted' | 'network' | 'api'.
 */
export async function complete(prompt, { system = SYSTEM, maxTokens = 4096, onText = null, signal = null, messages = null, think = false, settings = loadAiSettings() } = {}) {
  const options = { system, maxTokens, onText, signal, messages, think, settings: normalizeAiSettings({ ...settings, v: 2 }) };
  if (options.settings.provider === 'anthropic') return completeAnthropic(prompt, options);
  if (options.settings.provider === 'openai') return completeOpenAi(prompt, options);
  return completeOllama(prompt, options);
}

export const SYSTEM = 'You are the writing assistant inside MyConcept, a note-taking and documentation app. Answer with the content only (no preamble, no closing remarks), formatted as Markdown that fits into the user\'s page: headings, lists, to-dos (- [ ]), tables, code blocks and quotes are fine. Write in the language of the user\'s text unless asked otherwise.';

/** Writing actions on a piece of text (the selection, the block, or the page). */
export const AI_ACTIONS = ['continue', 'summarize', 'translate', 'fix', 'shorter', 'longer', 'tone', 'simplify', 'explain', 'brainstorm', 'actionItems', 'outline'];
export const AI_TONES = ['professional', 'casual', 'friendly', 'confident', 'direct'];
export const AI_LANGUAGES = ['Korean', 'English', 'Japanese', 'Chinese', 'Spanish', 'French', 'German'];

/** The prompt for an action; `text` is what it works on, `context` the page around it. */
export function actionPrompt(action, { text = '', context = '', language = 'English', tone = 'professional', ask = '' } = {}) {
  const around = context && context !== text ? `\n\nThe page it comes from (for context only):\n<page>\n${context.slice(0, 12000)}\n</page>` : '';
  const body = `<text>\n${text}\n</text>`;
  switch (action) {
    case 'continue': return `Continue writing after this text. Match its style, language and format, and do not repeat it. Write one to three paragraphs (or more items, if it is a list).\n\n${body}${around}`;
    case 'summarize': return `Summarize this text in a few sentences or bullet points.\n\n${body}`;
    case 'translate': return `Translate this text into ${language}. Keep the Markdown formatting.\n\n${body}`;
    case 'fix': return `Fix the spelling and grammar of this text. Change nothing else; keep the formatting and language.\n\n${body}`;
    case 'shorter': return `Make this text shorter while keeping its meaning and language.\n\n${body}`;
    case 'longer': return `Make this text longer and more detailed, keeping its tone and language.\n\n${body}`;
    case 'tone': return `Rewrite this text in a ${tone} tone, keeping its meaning and language.\n\n${body}`;
    case 'simplify': return `Rewrite this text in simpler language that is easy to read.\n\n${body}`;
    case 'explain': return `Explain this text clearly: what it means, and any terms a reader may not know.\n\n${body}${around}`;
    case 'brainstorm': return `Brainstorm ideas about: ${ask || text}. Give a bulleted list of 8–12 varied, concrete ideas.${around}`;
    case 'actionItems': return `Find the action items in this text and list them as Markdown to-dos (- [ ] …), with the owner and due date when the text names them.\n\n${body}`;
    case 'outline': return `Write an outline (headings and bullet points) for: ${ask || text}.${around}`;
    default: return `${ask}\n\n${text ? body : ''}${around}`.trim();
  }
}

// ───────────────────────── questions about the workspace

const words = (text) => (String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);

/** The pages most likely to answer `question` (simple word overlap, title words count more). */
export function rankPages(ws, question, { limit = 8, untitled = 'Untitled' } = {}) {
  const q = new Set(words(question));
  const scored = [];
  for (const page of Object.values(ws.pages)) {
    if (ws.isDeleted(page.id) || page.isTemplate) continue;
    const title = ws.title(page.id, untitled);
    const text = blocksText(page.blocks);
    let score = 0;
    for (const w of words(title)) if (q.has(w)) score += 3;
    const counts = new Map();
    for (const w of words(text)) if (q.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    for (const n of counts.values()) score += Math.min(5, n);
    if (score > 0) scored.push({ page, title, text, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** The prompt for a workspace question; the sources are numbered so the answer can cite [1], [2]. */
export function qaPrompt(question, sources) {
  const docs = sources.map((s, i) => `<source id="${i + 1}" title="${s.title.replace(/"/g, "'")}">\n${s.text.slice(0, 6000)}\n</source>`).join('\n');
  return `Answer the question using only the workspace pages below. Cite the pages you used with their numbers in square brackets, like [1] or [2][3], right after the sentence that uses them. If the pages do not contain the answer, say so briefly.\n\n${docs || '(no matching pages)'}\n\nQuestion: ${question}`;
}

/** Citation numbers used in an answer, mapped to page ids. */
export function citations(answer, sources) {
  const used = new Set([...String(answer).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  return [...used].filter((n) => n >= 1 && n <= sources.length).sort((a, b) => a - b).map((n) => ({ n, pageId: sources[n - 1].page.id, title: sources[n - 1].title }));
}

/** Asks a question about the workspace: { answer, sources: [{ n, pageId, title }] }. */
export async function askWorkspace(ws, question, options = {}) {
  const sources = rankPages(ws, question, options);
  const answer = await complete(qaPrompt(question, sources), { ...options, think: true });
  return { answer, sources: citations(answer, sources) };
}
