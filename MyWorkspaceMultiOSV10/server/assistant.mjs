// The writing assistant's way out: the data service asks the model the administrator chose (src/domain/assist.js
// builds the request). Claude goes through the official Anthropic SDK; a local model through Ollama's chat API.
// The API key stays here: it is kept in the workspace on this server and taken out of every copy sent to a screen.

import Anthropic from '@anthropic-ai/sdk';
import { assistPrompt, cleanAnswer, DEFAULT_MODEL, DEFAULT_OLLAMA_URL } from '../src/domain/assist.js';

const OLLAMA_TIMEOUT_MS = 180000;

function settingsOf(ws) {
  const raw = ws?.assistant && typeof ws.assistant === 'object' ? ws.assistant : {};
  return {
    provider: ['claude', 'ollama'].includes(raw.provider) ? raw.provider : 'off',
    model: String(raw.model || '').trim(),
    url: String(raw.url || '').trim() || DEFAULT_OLLAMA_URL,
    apiKey: String(raw.apiKey || '').trim(),
  };
}

/** A Claude client: the key from the settings, or else the service's own credentials (environment, `ant auth login`). */
function claudeClient(apiKey, make) {
  if (make) return make(apiKey);
  return apiKey ? new Anthropic({ apiKey }) : new Anthropic();
}

async function askClaude(settings, prompt, make) {
  let client;
  try {
    client = claudeClient(settings.apiKey, make);
  } catch {
    throw new Error('assist-key');
  }
  let response;
  try {
    response = await client.beta.messages.create({
      model: settings.model || DEFAULT_MODEL.claude,
      max_tokens: prompt.maxTokens,
      system: prompt.system,
      output_config: { effort: 'medium' },
      // When the model declines, the API answers with the fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: prompt.message }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new Error('assist-key');
    if (error instanceof Anthropic.NotFoundError) throw new Error('assist-model');
    if (error instanceof Anthropic.RateLimitError) throw new Error('assist-busy');
    if (error instanceof Anthropic.APIConnectionError) throw new Error('assist-unreachable');
    if (error instanceof Anthropic.APIError) throw Object.assign(new Error('assist-failed'), { detail: error.message });
    // No credentials at all: the SDK says so before it sends anything.
    if (/api.?key|auth/i.test(String(error?.message || ''))) throw new Error('assist-key');
    throw Object.assign(new Error('assist-failed'), { detail: error?.message || '' });
  }
  if (response.stop_reason === 'refusal') throw new Error('assist-refused');
  const text = response.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
  return { text: cleanAnswer(text), model: response.model, cut: response.stop_reason === 'max_tokens' };
}

async function askOllama(settings, prompt, fetchImpl) {
  let base;
  try { base = new URL(settings.url); } catch { throw new Error('assist-unreachable'); }
  let response;
  try {
    response = await fetchImpl(new URL('/api/chat', base).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: settings.model || DEFAULT_MODEL.ollama,
        stream: false,
        messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.message }],
      }),
      signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    });
  } catch {
    throw new Error('assist-unreachable');
  }
  if (response.status === 404) throw new Error('assist-model');
  if (!response.ok) throw Object.assign(new Error('assist-failed'), { detail: await response.text().catch(() => '') });
  const body = await response.json().catch(() => ({}));
  return { text: cleanAnswer(body?.message?.content || ''), model: body?.model || settings.model, cut: body?.done_reason === 'length' };
}

/**
 * Asks the chosen model for one task. input: what the screen sends ({ task, text, question, request, pages,
 * language, target }). Returns { text, model, cut }. Errors: assist-off, assist-key, assist-model, assist-busy,
 * assist-unreachable, assist-refused, assist-failed (with detail), assist-task, assist-empty.
 */
export async function runAssistant(ws, input, { fetchImpl = fetch, makeClaude = null } = {}) {
  const settings = settingsOf(ws);
  if (settings.provider === 'off') throw new Error('assist-off');
  const prompt = assistPrompt(input);
  if (settings.provider === 'ollama') return askOllama(settings, prompt, fetchImpl);
  return askClaude(settings, prompt, makeClaude);
}
