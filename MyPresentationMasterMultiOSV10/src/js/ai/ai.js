// AI providers: a local AI server (default), OpenAI-compatible servers, Claude (Anthropic
// Messages API). All stream; the desktop sends requests through Rust (ai_http, no CORS),
// the web build with fetch.
import { settings } from '../core/settings.js';
import { aiHttp } from '../io/platform.js';

const trimUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const ANTHROPIC_VERSION = '2026-10-21';

/**
 * chat(messages, { system, onText, signal, json }) → full text.
 * messages: [{ role: 'user'|'assistant', content }]
 */
export async function chat(messages, { system = '', onText, signal, json = false, maxTokens = 8000 } = {}) {
  const ai = settings.get('ai');
  let text = '';
  const push = (s) => { if (!s) return; text += s; onText?.(s, text); };
  if (ai.provider === 'claude') {
    if (!ai.claudeKey) throw new Error('Claude API key is not set (Settings › AI).');
    const body = {
      model: ai.claudeModel || 'claude-opus-5-5', max_tokens: maxTokens, stream: true,
      // a refusal on this model is re-run on a fallback model chosen by the API
      fallbacks: 'default',
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (system) body.system = system;
    let refusal = false;
    let status;
    try {
      status = await aiHttp({
        url: 'https://api.anthropic.com/v1/messages', method: 'POST', signal,
        headers: [['content-type', 'application/json'], ['x-api-key', ai.claudeKey], ['anthropic-version', ANTHROPIC_VERSION],
          ['anthropic-beta', 'server-side-fallback-2026-07-01'], ['anthropic-dangerous-direct-browser-access', 'true']],
        body: JSON.stringify(body),
        onLine: (line) => {
          if (!line.startsWith('data:')) return;
          try {
            const ev = JSON.parse(line.slice(5));
            if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') push(ev.delta.text);
            if (ev.type === 'message_delta' && ev.delta?.stop_reason === 'refusal') refusal = true;
            if (ev.type === 'error') throw new Error(ev.error?.message || 'error');
          } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
        },
      });
    } catch (e) { throw new Error(String(e.message || e)); }
    if (status >= 400) throw new Error(`HTTP ${status}`);
    if (refusal && !text) throw new Error('The model declined this request.');
    return text;
  }
  if (ai.provider === 'openai') {
    const body = { model: ai.openaiModel || 'gpt-4o-mini', stream: true, temperature: ai.temperature ?? 0.7, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages] };
    if (json) body.response_format = { type: 'json_object' };
    const status = await aiHttp({
      url: `${trimUrl(ai.openaiUrl)}/chat/completions`, method: 'POST', signal,
      headers: [['content-type', 'application/json'], ...(ai.openaiKey ? [['authorization', `Bearer ${ai.openaiKey}`]] : [])],
      body: JSON.stringify(body),
      onLine: (line) => {
        if (!line.startsWith('data:')) return;
        const d = line.slice(5).trim();
        if (d === '[DONE]') return;
        try { push(JSON.parse(d).choices?.[0]?.delta?.content || ''); } catch { /* */ }
      },
    });
    if (status >= 400) throw new Error(`HTTP ${status}`);
    return text;
  }
  // local AI server (default)
  const model = ai.localAiModel || (await localAiModels())[0];
  if (!model) throw new Error('No model is installed in the local AI server (install one such as llama3.2 there first).');
  const body = { model, stream: true, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages], options: { temperature: ai.temperature ?? 0.7 } };
  if (json) body.format = 'json';
  const status = await aiHttp({
    url: `${trimUrl(ai.localAiUrl || 'http://localhost:11434')}/api/chat`, method: 'POST', signal,
    headers: [['content-type', 'application/json']], body: JSON.stringify(body),
    onLine: (line) => { if (!line.trim()) return; try { const ev = JSON.parse(line); if (ev.error) throw new Error(ev.error); push(ev.message?.content || ''); } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; } },
  });
  if (status >= 400) throw new Error(`HTTP ${status}`);
  return text;
}

async function getJson(url, headers = []) {
  let buf = '';
  const status = await aiHttp({ url, method: 'GET', headers, onLine: (l) => { buf += `${l}\n`; } });
  if (status >= 400) throw new Error(`HTTP ${status}: ${buf.slice(0, 200)}`);
  return JSON.parse(buf);
}

export async function localAiModels(url) {
  const ai = settings.get('ai');
  const j = await getJson(`${trimUrl(url || ai.localAiUrl || 'http://localhost:11434')}/api/tags`);
  return (j.models || []).map((m) => m.name);
}

/** Models offered by the configured provider. */
export async function listModels() {
  const ai = settings.get('ai');
  if (ai.provider === 'localAi') return localAiModels();
  if (ai.provider === 'openai') {
    const j = await getJson(`${trimUrl(ai.openaiUrl)}/models`, ai.openaiKey ? [['authorization', `Bearer ${ai.openaiKey}`]] : []);
    return (j.data || []).map((m) => m.id).sort();
  }
  const j = await getJson('https://api.anthropic.com/v1/models', [['x-api-key', ai.claudeKey], ['anthropic-version', ANTHROPIC_VERSION], ['anthropic-dangerous-direct-browser-access', 'true']]);
  return (j.data || []).map((m) => m.id);
}

/** Connection test: { ok, info }. */
export async function testConnection() {
  try {
    const models = await listModels();
    return { ok: true, info: `${settings.get('ai').provider} · ${models.length} models` };
  } catch (e) { return { ok: false, info: String(e.message || e) }; }
}

/** Pull the first JSON object / array out of a model answer (tolerates ``` fences and chatter). */
export function extractJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const starts = [s.indexOf('{'), s.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) throw new Error('no JSON');
  const start = Math.min(...starts);
  const open = s[start], close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return JSON.parse(s.slice(start, i + 1));
  }
  throw new Error('incomplete JSON');
}
