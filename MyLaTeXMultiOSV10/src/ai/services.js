// The AI services the assistant can use. `api` says how it is spoken to: the Messages API of Claude, or the
// chat-completions form that many services and local servers share. `key`: whether it needs one.
export const SERVICES = [
  { id: 'claude', name: 'Claude', api: 'messages', url: 'https://api.anthropic.com', key: true, models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'], page: 'https://platform.claude.com/settings/keys' },
  { id: 'openai', name: 'OpenAI', api: 'chat', url: 'https://api.openai.com/v1', key: true, models: [], page: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Gemini', api: 'chat', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: true, models: [], page: 'https://aistudio.google.com/apikey' },
  { id: 'mistral', name: 'Mistral', api: 'chat', url: 'https://api.mistral.ai/v1', key: true, models: [], page: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek', name: 'DeepSeek', api: 'chat', url: 'https://api.deepseek.com/v1', key: true, models: [], page: 'https://platform.deepseek.com/api_keys' },
  { id: 'openrouter', name: 'OpenRouter', api: 'chat', url: 'https://openrouter.ai/api/v1', key: true, models: [], page: 'https://openrouter.ai/keys' },
  { id: 'ollama', name: 'Ollama', api: 'chat', url: 'http://localhost:11434/v1', key: false, models: [], page: 'https://ollama.com/library' },
  { id: 'lmstudio', name: 'LM Studio', api: 'chat', url: 'http://localhost:1234/v1', key: false, models: [], page: '' },
  { id: 'custom', name: 'Custom', api: 'chat', url: '', key: true, models: [], page: '' },
];
export const serviceOf = (id) => SERVICES.find((s) => s.id === id) ?? SERVICES[0];
export const modelOf = (settings, id = settings.aiService) => settings.aiModels[id] || serviceOf(id).models[0] || '';
export const urlOf = (settings, id = settings.aiService) => (settings.aiUrls[id] || serviceOf(id).url).replace(/\/+$/, '');
