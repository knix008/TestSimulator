// The AI connection. Any number of models can be set up; the toolbar chooses the one in use. A model
// fills in a form (crates/geocore/src/ai.rs), which the engine checks before anything is built.
import { ask } from './engine.js';
import { L, lang } from './i18n.js';
import { http as send } from './desktop.js';

/** id, name, address, whether it wants a key, a model to begin with. `talk`: how it speaks, where that
 *  differs from the id. */
export const SERVICES = [
  { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: false, model: '' },
  { id: 'anthropic', name: 'Anthropic', url: 'https://api.anthropic.com', key: true, model: 'claude-opus-5-6' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', key: true, model: '' },
  { id: 'gemini', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', key: true, model: '' },
  { id: 'xai', name: 'xAI', url: 'https://api.x.ai/v1', key: true, model: '' },
  { id: 'mistral', name: 'Mistral AI', url: 'https://api.mistral.ai/v1', key: true, model: '' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com/v1', key: true, model: '' },
  { id: 'openrouter', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', key: true, model: '' },
  { id: 'compatible', name: '', url: 'http://127.0.0.1:1234/v1', key: false, model: '' },
];
export const service = (id) => SERVICES.find((s) => s.id === id) ?? SERVICES[0];
export const serviceName = (s) => s.name || L('OpenAI 호환 서버', 'OpenAI-compatible server');
/** A model that can be asked. */
export const ready = (m) => Boolean(m?.model && m.url && (!service(m.kind).key || m.key));

const headers = (m) => ({
  'content-type': 'application/json',
  ...(m.kind === 'anthropic' ? { 'x-api-key': m.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }
    : m.kind === 'gemini' ? { 'x-goog-api-key': m.key }
      : m.key ? { authorization: `Bearer ${m.key}` } : {}),
});

async function http(m, path, body, { signal, extra } = {}) {
  let r; let text;
  try {
    r = await send(m.url.trim().replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', headers: { ...headers(m), ...extra }, body: body ? JSON.stringify(body) : undefined, signal });
    text = await r.text();
  } catch (e) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') throw e;
    throw new Error(L('AI 서버에 연결할 수 없습니다. 주소와 서버 실행 여부를 확인하세요.', 'The AI server cannot be reached. Check the address and that it is running.'));
  }
  let data = {};
  try { data = JSON.parse(text); } catch { /* the message below shows the text */ }
  if (!r.ok) {
    if (r.status === 401 || r.status === 403) throw new Error(L('AI 키가 맞지 않거나 권한이 없습니다.', 'The AI key is wrong or has no permission.'));
    if (r.status === 429) throw new Error(L('AI 서비스가 바쁘거나 사용 한도를 넘었습니다. 잠시 뒤 다시 해 보세요.', 'The AI service is busy or its limit is used up. Try again in a while.'));
    if (r.status === 404) throw Object.assign(new Error(L('그 모델이나 주소가 없습니다. 설정에서 연결을 확인하고 모델을 다시 고르세요.', 'There is no such model or address. Test the connection in the settings and choose a model again.')), { status: 404 });
    const why = data.error?.message ?? data.error ?? data.message ?? text.slice(0, 200);
    throw Object.assign(new Error(`${r.status}: ${(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 300)}`), { status: r.status });
  }
  return data;
}

/** The models the service offers. */
export async function models(m, signal) {
  if (m.kind === 'ollama') return ((await http(m, '/api/tags', null, { signal })).models ?? []).map((x) => x.name).filter((x) => !/embed|bge-/.test(x));
  if (m.kind === 'anthropic') return ((await http(m, '/v1/models?limit=100', null, { signal })).data ?? []).map((x) => x.id);
  if (m.kind === 'gemini') return ((await http(m, '/models?pageSize=200', null, { signal })).models ?? []).filter((x) => x.supportedGenerationMethods?.includes('generateContent')).map((x) => x.name.replace(/^models\//, ''));
  return ((await http(m, '/models', null, { signal })).data ?? []).map((x) => x.id);
}

const cut = () => new Error(L('답이 중간에 끊겼습니다. 더 짧게 요청해 보세요.', 'The answer was cut off. Try a shorter wish.'));
const none = () => new Error(L('모델이 이 요청에 답하지 않았습니다. 문장을 바꾸거나 다른 모델을 골라 보세요.', 'The model did not answer this wish. Rephrase it or choose another model.'));

/** The text a model answers with. */
async function text(m, system, user, schema, signal) {
  if (m.kind === 'ollama') {
    // A small model may list buildings without end; this server can hold it to a number.
    const form = structuredClone(schema);
    for (const [k, most] of [['relief', 12], ['buildings', 60], ['marks', 8]]) form.properties[k].maxItems = most;
    // The usual room of a local model is too small for the form and its answer.
    const r = await http(m, '/api/chat', { model: m.model, stream: false, think: false, format: form, options: { temperature: 0.3, num_ctx: 16384, num_predict: 9000 }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, { signal })
      .catch((e) => { if (e.status !== 400 || !/think/i.test(e.message)) throw e; return http(m, '/api/chat', { model: m.model, stream: false, format: form, options: { temperature: 0.3, num_ctx: 16384, num_predict: 9000 }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, { signal }); });
    if (r.done_reason === 'length') throw cut();
    return r.message?.content;
  }
  if (m.kind === 'anthropic') {
    // If one of these declines, the service itself tries another model; older and small ones do not know that.
    const other = /^claude-(fable|mythos|opus)-5|^claude-sonnet-5-[5-9]/.test(m.model);
    const effort = !/-(4-5|4-1|4-0|3-\d|3)(-|$)/.test(m.model);
    const body = { model: m.model, max_tokens: 32000, system, messages: [{ role: 'user', content: user }], output_config: { ...(effort ? { effort: 'medium' } : {}), format: { type: 'json_schema', schema } }, ...(other ? { fallbacks: 'default' } : {}) };
    const go = () => http(m, '/v1/messages', body, { signal, extra: other ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {} });
    let r = await go();
    // An answer that broke the form is thrown away; asking again can succeed.
    if (r.stop_reason === 'schema_enforcement_failed') r = await go();
    if (r.stop_reason === 'max_tokens') throw cut();
    if (r.stop_reason !== 'end_turn') throw none();
    return r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (m.kind === 'gemini') {
    const r = await http(m, `/models/${encodeURIComponent(m.model)}:generateContent`, { systemInstruction: { parts: [{ text: `${system}\nThe form as JSON Schema: ${JSON.stringify(schema)}` }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json' } }, { signal });
    if (r.candidates?.[0]?.finishReason === 'MAX_TOKENS') throw cut();
    return r.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  }
  // Servers that speak like OpenAI differ in what they know of forms: the strictest first.
  const strict = { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema } };
  const ways = m.kind === 'openai' ? [strict] : [strict, { type: 'json_object' }, undefined];
  for (const [i, format] of ways.entries()) {
    try {
      const told = i ? `${system}\nThe form as JSON Schema: ${JSON.stringify(schema)}` : system;
      const r = await http(m, '/chat/completions', { model: m.model, messages: [{ role: 'system', content: told }, { role: 'user', content: user }], response_format: format }, { signal });
      if (r.choices?.[0]?.finish_reason === 'length') throw cut();
      return r.choices?.[0]?.message?.content;
    } catch (e) { if (![400, 422, 501].includes(e.status) || i === ways.length - 1) throw e; }
  }
  return null;
}

/** A wish → a checked plan. `now`: the present map, if it is to be changed. Without a model the engine
 *  reads the wish by its words. */
export async function plan(model, wish, now, signal) {
  if (!model) return ask('ai-offline', { wish, now });
  const q = ask('ai-question', { language: lang(), now });
  const user = now ? `The present map, in the form:\n${JSON.stringify(q.now)}\n\nChange it as follows and answer with the whole form, keeping what the wish does not touch:\n${wish}` : wish;
  const answer = await text(model, q.system, user, q.schema, signal);
  if (!answer) throw none();
  const p = ask('ai-read', { answer, now });
  // What the rules take for the place, in case a small model garbles its name.
  try { p.heard = ask('ai-offline', { wish, now }).place; } catch { /* the wish names none */ }
  return p;
}
