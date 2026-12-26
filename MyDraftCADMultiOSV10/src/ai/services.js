// The AI services: what each is asked, and how its answer is read while it is being written.
// On the desktop the request goes through the program itself, which alone knows the keys.
import { L } from '../i18n.js';
import { desktop, invoke } from '../desktop.js';

export const SERVICES = [
  { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: false, model: '' },
  { id: 'anthropic', name: 'Anthropic', url: 'https://api.anthropic.com', key: true, model: 'claude-opus-5-6' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', key: true, model: '' },
  { id: 'gemini', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', key: true, model: '' },
  { id: 'server', name: '', url: 'http://127.0.0.1:1234/v1', key: false, model: '' },
];
export const service = (id) => SERVICES.find((s) => s.id === id) ?? SERVICES[0];
export const serviceName = (id) => service(id).name || L('OpenAI 호환 서버', 'OpenAI-compatible server');
/** A model that can be asked: it has an address, a name and, where one is needed, a key. */
export const ready = (m) => Boolean(m?.url && m.model && (!service(m.kind).key || m.key || m.kept));

const MARK = '{{key}}';
const headers = (m) => [
  ['content-type', 'application/json'],
  ...(m.kind === 'anthropic' ? [['x-api-key', MARK], ['anthropic-version', '2026-10-21'], ...(desktop ? [] : [['anthropic-dangerous-direct-browser-access', 'true']])]
    : m.kind === 'gemini' ? [['x-goog-api-key', MARK]] : m.key || m.kept ? [['authorization', `Bearer ${MARK}`]] : []),
];
const stopped = () => new DOMException('stopped', 'AbortError');

/** One request. `line` hears the answer line by line; without it the whole text is answered. */
async function send(m, path, body, { signal, more = [], line } = {}) {
  const url = m.url.replace(/\/+$/, '') + path;
  const head = [...headers(m), ...more];
  signal?.throwIfAborted();
  if (desktop) {
    const op = crypto.randomUUID();
    const lines = new window.__TAURI__.core.Channel();
    let heard = 0;
    lines.onmessage = (l) => { heard++; if (!signal?.aborted) line?.(l); };
    const call = invoke('ai_ask', { question: { model: m.id, key: m.key || null, op, url, headers: head, body: body ? JSON.stringify(body) : null, stream: Boolean(line) }, lines });
    // The program may still wait for the next word: the page does not.
    const gone = new Promise((_, no) => { signal?.addEventListener('abort', () => { invoke('ai_stop', { op }); no(signal.reason ?? stopped()); }, { once: true }); });
    const r = await Promise.race([call, gone]);
    // The last lines may arrive after the answer.
    for (let was = -1; line && was !== heard;) { was = heard; await new Promise((ok) => setTimeout(ok, 30)); }
    return r;
  }
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: head.filter(([, v]) => m.key || !v.includes(MARK)).map(([k, v]) => [k, v.replace(MARK, m.key ?? '')]), body: body && JSON.stringify(body), signal, redirect: 'error' });
  if (!line || !r.ok) return { status: r.status, text: await r.text() };
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const all = (rest + (value ?? '')).split('\n');
    rest = done ? '' : all.pop();
    for (const l of all) line(l.trimEnd());
    if (done) return { status: r.status, text: '' };
  }
}
async function http(m, path, body, how = {}) {
  let r;
  try { r = await send(m, path, body, how); } catch (e) {
    if (['AbortError', 'TimeoutError'].includes(e?.name)) throw e;
    if (String(e?.message ?? e).includes('key-needs-https')) throw new Error(L('키는 https 주소나 이 컴퓨터로만 보냅니다. 주소를 확인하세요.', 'A key is only sent to an https address or to this computer. Check the address.'));
    throw new Error(L(`${m.url} 에 연결할 수 없습니다. 주소와 서버가 켜져 있는지 확인하세요.`, `${m.url} cannot be reached. Check the address and that the server is running.`));
  }
  let data = {};
  try { data = JSON.parse(r.text); } catch { /* the text itself is shown below */ }
  if (r.status < 300) return data;
  const why = data.error?.message ?? data.error ?? data[0]?.error?.message ?? r.text.slice(0, 200);
  const words = typeof why === 'string' ? why : JSON.stringify(why);
  if (r.status === 401 || r.status === 403) throw new Error(L(`키가 맞지 않거나 권한이 없습니다. (${words})`, `The key is wrong or has no permission. (${words})`));
  if (r.status === 404) throw new Error(L(`이 주소에 그런 모델이 없습니다. (${words})`, `There is no such model at this address. (${words})`));
  if (r.status === 429) throw new Error(L(`지금은 더 요청할 수 없습니다. 사용 한도를 확인하거나 잠시 뒤에 다시 하세요. (${words})`, `No more requests for now: check the limits of your account or try again later. (${words})`));
  throw new Error(`${r.status}: ${words}`);
}

/** The models a service has, without those that do not write. */
export async function models(m, signal) {
  const how = { signal };
  let l;
  if (m.kind === 'ollama') l = (await http(m, '/api/tags', null, how)).models?.map((x) => x.name);
  else if (m.kind === 'anthropic') l = (await http(m, '/v1/models?limit=100', null, how)).data?.map((x) => x.id);
  else if (m.kind === 'gemini') l = (await http(m, '/models?pageSize=200', null, how)).models?.filter((x) => x.supportedGenerationMethods?.includes('generateContent')).map((x) => x.name.replace(/^models\//, ''));
  else l = (await http(m, '/models', null, how)).data?.map((x) => x.id);
  if (!l) throw new Error(L('이 주소는 모델 목록으로 답하지 않습니다.', 'This address does not answer with a list of models.'));
  return l.filter((x) => !/embed|whisper|tts|dall-e|moderation|transcribe|realtime|image|audio|rerank/i.test(x));
}

const cut = () => new Error(L('답이 너무 길어 중간에 끊겼습니다. 나누어서 요청해 보세요.', 'The answer was too long and was cut off. Ask for it in parts.'));
const declined = () => new Error(L('모델이 이 요청에 답하지 않았습니다. 문장을 바꾸거나 다른 모델을 골라 보세요.', 'The model declined to answer. Rephrase the wish or choose another model.'));

/** What each service is asked, and what one line of its answer says: { text } a piece, { end } why it ended. */
const SPEAK = {
  ollama: (m, system, talk) => {
    const messages = [{ role: 'system', content: system }, ...talk.map((t) => ({ role: t.role, content: t.text, ...(t.image ? { images: [t.image.data] } : {}) }))];
    // Room for the question and the answer: a letter of Korean may take a whole token.
    const size = messages.reduce((n, x) => n + [...x.content].reduce((k, c) => k + (c > '\u0fff' ? 1 : 0.3), 0), 0);
    const room = Math.min(131072, Math.ceil((size + 6000) / 8192) * 8192);
    return ['/api/chat', { model: m.model, stream: true, messages, options: { num_ctx: room, temperature: 0.2 } },
      (l) => { const d = JSON.parse(l); return { text: d.message?.content, end: d.done ? d.done_reason ?? 'stop' : null, error: d.error }; }];
  },
  anthropic: (m, system, talk) => {
    const messages = talk.map((t) => ({ role: t.role, content: t.image ? [{ type: 'image', source: { type: 'base64', media_type: t.image.type, data: t.image.data } }, { type: 'text', text: t.text }] : t.text }));
    // Older models know neither of these settings.
    const now = !/-(3|4-[015]|4-20\d+)(-|$)/.test(m.model);
    const falls = /opus-5|fable-5-[12]|sonnet-5-[56]/.test(m.model);
    return ['/v1/messages', { model: m.model, max_tokens: now ? 64000 : 16000, stream: true, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages, ...(now ? { thinking: { type: 'adaptive' }, output_config: { effort: 'medium' } } : {}), ...(falls ? { fallbacks: 'default' } : {}) },
      (l) => { const d = event(l); return d && { text: d.type === 'content_block_delta' && d.delta.type === 'text_delta' ? d.delta.text : '', end: d.type === 'message_delta' ? d.delta?.stop_reason : null, error: d.type === 'error' ? d.error?.message : null }; },
      falls ? [['anthropic-beta', 'server-side-fallback-2026-07-01']] : []];
  },
  gemini: (m, system, talk) => [`/models/${encodeURIComponent(m.model)}:streamGenerateContent?alt=sse`, { systemInstruction: { parts: [{ text: system }] }, contents: talk.map((t) => ({ role: t.role === 'user' ? 'user' : 'model', parts: [...(t.image ? [{ inlineData: { mimeType: t.image.type, data: t.image.data } }] : []), { text: t.text }] })) },
    (l) => { const d = event(l); const c = d?.candidates?.[0]; return d && { text: c?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join(''), end: c?.finishReason ?? (d.promptFeedback?.blockReason ? 'refusal' : null), error: d.error?.message }; }],
  openai: (m, system, talk) => ['/chat/completions', { model: m.model, stream: true, messages: [{ role: 'system', content: system }, ...talk.map((t) => ({ role: t.role, content: t.image ? [{ type: 'image_url', image_url: { url: `data:${t.image.type};base64,${t.image.data}` } }, { type: 'text', text: t.text }] : t.text }))] },
    (l) => { const d = event(l); const c = d?.choices?.[0]; return d && { text: c?.delta?.content, end: c?.finish_reason, error: d.error?.message ?? (typeof d.error === 'string' ? d.error : null) }; }],
};
SPEAK.server = SPEAK.openai;
const event = (l) => (l.startsWith('data:') && !l.includes('[DONE]') ? JSON.parse(l.slice(5)) : null);

/** Asks a model. `talk`: [{ role: 'user' | 'assistant', text, image? }]; `heard` gets the text so far. */
export async function chat(m, system, talk, { signal, heard } = {}) {
  const [path, body, read, more] = (SPEAK[m.kind] ?? SPEAK.openai)(m, system, talk);
  let text = '';
  let end = null;
  let error = null;
  await http(m, path, body, { signal, more, line: (l) => {
    if (!l) return;
    let r;
    try { r = read(l); } catch { return; }
    if (r?.error) error = r.error;
    if (r?.end) ({ end } = r);
    if (r?.text) { text += r.text; heard?.(text); }
  } });
  if (error) throw new Error(String(error));
  if (/^(max_tokens|length|model_context_window_exceeded)$/i.test(end ?? '')) throw cut();
  if (/refusal|content_filter|safety|prohibited|blocklist/i.test(end ?? '') || !text.trim()) throw declined();
  if (!end) throw new Error(L('답이 오다가 끊겼습니다. 다시 해 보세요.', 'The answer broke off. Try again.'));
  return text;
}
