// The AI connection. Any number of models can be set up; the toolbar chooses the one in use.
// An answer is a building scheme as JSON, which the engine checks before it builds anything.
import { ask } from './engine.js';
import { L, lang } from './i18n.js';
import { http as send } from './desktop.js';

/** kind: how the service speaks. */
export const SERVICES = [
  { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: false, model: '' },
  { id: 'anthropic', name: 'Anthropic', url: 'https://api.anthropic.com', key: true, model: 'claude-opus-5-6' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', key: true, model: '' },
  { id: 'gemini', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', key: true, model: '' },
  { id: 'compatible', name: L('OpenAI 호환 서버', 'OpenAI-compatible server'), url: 'http://127.0.0.1:1234/v1', key: false, model: '' },
];
export const service = (id) => SERVICES.find((s) => s.id === id) ?? SERVICES[0];

const headers = (m) => ({
  'content-type': 'application/json',
  ...(m.kind === 'anthropic' ? { 'x-api-key': m.key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }
    : m.kind === 'gemini' ? { 'x-goog-api-key': m.key }
      : m.key ? { authorization: `Bearer ${m.key}` } : {}),
});

async function http(m, path, body, { signal, extra } = {}) {
  let r;
  try {
    r = await send(m.url.replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', headers: { ...headers(m), ...extra }, body: body && JSON.stringify(body), signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(L('AI 서버에 연결할 수 없습니다. 주소와 서버 실행 여부를 확인하세요.', 'The AI server cannot be reached. Check the address and that it is running.'));
  }
  const text = await r.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* the message below shows the text */ }
  if (!r.ok) {
    const why = data.error?.message ?? data.error ?? text.slice(0, 200);
    if (r.status === 401 || r.status === 403) throw new Error(L('AI 키가 맞지 않거나 권한이 없습니다.', 'The AI key is wrong or has no permission.'));
    throw new Error(`${r.status}: ${typeof why === 'string' ? why : JSON.stringify(why)}`);
  }
  return data;
}

/** The models the service offers. */
export async function models(m, signal) {
  if (m.kind === 'ollama') return (await http(m, '/api/tags', null, { signal })).models?.map((x) => x.name) ?? [];
  if (m.kind === 'anthropic') return (await http(m, '/v1/models?limit=100', null, { signal })).data?.map((x) => x.id) ?? [];
  if (m.kind === 'gemini') return ((await http(m, '/models?pageSize=200', null, { signal })).models ?? []).filter((x) => x.supportedGenerationMethods?.includes('generateContent')).map((x) => x.name.replace(/^models\//, ''));
  return (await http(m, '/models', null, { signal })).data?.map((x) => x.id) ?? [];
}

const cut = () => new Error(L('답이 중간에 끊겼습니다. 더 짧게 요청해 보세요.', 'The answer was cut off. Try a shorter wish.'));
const none = () => new Error(L('모델이 이 요청에 답하지 않았습니다. 문장을 바꾸거나 다른 모델을 골라 보세요.', 'The model did not answer this wish. Rephrase it or choose another model.'));

async function text(m, system, user, schema, signal) {
  if (m.kind === 'ollama') {
    const r = await http(m, '/api/chat', { model: m.model, stream: false, format: schema ?? 'json', options: { temperature: 0.4 }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, { signal });
    if (r.done_reason === 'length') throw cut();
    return r.message?.content;
  }
  if (m.kind === 'anthropic') {
    // If the model declines, the service itself tries another one (server-side fallback).
    const r = await http(m, '/v1/messages', { model: m.model, max_tokens: 16000, system, messages: [{ role: 'user', content: user }], output_config: { effort: 'medium', ...(schema ? { format: { type: 'json_schema', schema } } : {}) }, fallbacks: 'default' }, { signal, extra: { 'anthropic-beta': 'server-side-fallback-2026-07-01' } });
    if (r.stop_reason === 'max_tokens') throw cut();
    if (r.stop_reason !== 'end_turn') throw none();
    return r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (m.kind === 'gemini') {
    const r = await http(m, `/models/${encodeURIComponent(m.model)}:generateContent`, { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json' } }, { signal });
    if (r.candidates?.[0]?.finishReason === 'MAX_TOKENS') throw cut();
    return r.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  }
  const format = m.kind === 'openai' ? !schema ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: 'scheme', strict: true, schema } } : undefined;
  const r = await http(m, '/chat/completions', { model: m.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], response_format: format }, { signal });
  if (r.choices?.[0]?.finish_reason === 'length') throw cut();
  return r.choices?.[0]?.message?.content;
}

/** A wish → a checked scheme. Without a model the engine reads the wish by its words. */
export async function design(model, wish, current, signal) {
  if (!model) return ask('aiOffline', { wish });
  const { system, schema } = ask('aiQuestion', { language: lang() });
  const user = current ? `The present scheme is ${JSON.stringify(current)}\nChange it as follows and answer with the whole scheme:\n${wish}` : wish;
  const answer = await text(model, system, user, schema, signal);
  if (!answer) throw none();
  return ask('aiRead', { answer });
}

/** A wish for the present building → the steps as text; the engine checks and runs them. */
export async function edit(model, wish, ids, level, signal) {
  const answer = await text(model, ask('aiEditQuestion', { ids, level, language: lang() }), wish, null, signal);
  if (!answer) throw none();
  return answer;
}
