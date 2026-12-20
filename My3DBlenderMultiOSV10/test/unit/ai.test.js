// The AI connection: what is sent to each kind of server, how answers are read, and how scripts of the AI run.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PROVIDERS, chat, chatRequest, cleanUrl, flatten, listModels, normalizeAi, pickModel, providerById, readLine, withoutThoughts } from '../../src/ai/providers.js';
import { createConversation, describeScene, readAnswer, runAnswer, systemPrompt } from '../../src/ai/assistant.js';
import { createDefaultScene, deserialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { allOps } from '../../src/core/ops.js';

const context = () => {
  const doc = createDefaultScene();
  const history = new History();
  history.reset(doc);
  return { doc, history, undo() { const text = this.history.undo(); if (text) this.doc = deserialize(text); return Boolean(text); } };
};
const configOf = (p, model = 'm') => ({ url: p.url, model });
const server = (lines, status = 200, body = '') => async (request, { onLine } = {}) => { server.last = request; for (const l of lines) onLine?.(l); return { status, body }; };
const talk = { system: 'SYS', messages: [{ role: 'user', text: 'one' }, { role: 'assistant', text: 'two' }, { role: 'user', text: 'three', image: 'QUJD' }] };

describe('AI: providers', () => {
  test('Ollama, Claude, Claude Code, Cursor and others can be chosen', () => {
    for (const id of ['ollama', 'claude', 'claude-code', 'cursor', 'openai', 'gemini', 'custom']) assert.ok(providerById(id), id);
    for (const p of PROVIDERS) assert.ok(p.en && p.ko && (p.kind === 'program' || cleanUrl(p.url)), p.id);
  });
  test('each style of server gets the system text, the conversation and the picture where it wants them', () => {
    const bodies = Object.fromEntries(['ollama', 'openai', 'claude', 'gemini'].map((id) => { const p = providerById(id); const r = chatRequest(p, configOf(p), talk); return [id, { ...r, body: JSON.parse(r.body) }]; }));
    assert.equal(bodies.ollama.url, 'http://127.0.0.1:11434/api/chat');
    assert.deepEqual(bodies.ollama.body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
    assert.deepEqual(bodies.ollama.body.messages[3].images, ['QUJD']);
    assert.equal(bodies.openai.body.messages[3].content[1].image_url.url, 'data:image/png;base64,QUJD');
    assert.equal(bodies.claude.body.system[0].text, 'SYS');
    assert.deepEqual(bodies.claude.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.equal(bodies.claude.body.messages[2].content[0].source.data, 'QUJD');
    assert.ok(!('temperature' in bodies.claude.body), 'current models refuse a temperature');
    assert.deepEqual(bodies.gemini.body.contents.map((c) => c.role), ['user', 'model', 'user']);
    assert.ok(bodies.gemini.url.endsWith('/models/m:streamGenerateContent?alt=sse'));
  });
  test('the key is a mark for the sender, and servers without keys get none', () => {
    for (const p of PROVIDERS.filter((x) => x.kind === 'server')) assert.equal(JSON.stringify(chatRequest(p, configOf(p), talk).headers).includes('{{key}}'), Boolean(p.key), p.id);
  });
  test('streamed answers are put together in each style', async () => {
    const styles = {
      ollama: ['{"message":{"content":"Hel"}}', '{"message":{"content":"lo"},"done_reason":"stop"}'],
      openai: ['data: {"choices":[{"delta":{"content":"Hel"}}]}', '', 'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}', 'data: [DONE]'],
      claude: ['event: content_block_delta', 'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}', 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}', 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}', 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}'],
      gemini: ['data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}', 'data: {"candidates":[{"content":{"parts":[{"text":"lo"}]},"finishReason":"STOP"}]}'],
    };
    for (const [id, lines] of Object.entries(styles)) {
      const p = providerById(id);
      const seen = [];
      assert.deepEqual(await chat(p, configOf(p), talk, server(lines), { onText: (x) => seen.push(x) }), { text: 'Hello', cut: false }, id);
      assert.deepEqual(seen, ['Hel', 'Hello'], id);
    }
  });
  test('refusals, cut answers, errors and bad keys are told apart', async () => {
    const p = providerById('claude');
    const ask = (lines, status, body) => chat(p, configOf(p), talk, server(lines, status, body));
    await assert.rejects(ask(['data: {"type":"message_delta","delta":{"stop_reason":"refusal"}}']), { code: 'refusal' });
    assert.equal((await ask(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"a"}}', 'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}'])).cut, true);
    await assert.rejects(ask([], 401, '{"error":{"message":"invalid x-api-key"}}'), { code: 'auth', message: /invalid x-api-key/ });
    await assert.rejects(ask(['data: {"type":"error","error":{"message":"Overloaded"}}']), /Overloaded/);
    await assert.rejects(ask([]), { code: 'shape' });
    await assert.rejects(chat(p, configOf(p, ''), talk, server([])), { code: 'noModel' });
  });
  test('lists of models leave out what cannot chat, and a good one is picked', async () => {
    const p = providerById('ollama');
    const models = await listModels(p, configOf(p), async () => ({ status: 200, body: '{"models":[{"name":"bge-m3:latest"},{"name":"gemma3:12b"},{"name":"qwen2.5-coder:7b"},{"name":"nomic-embed-text"}]}' }));
    assert.deepEqual(models, ['gemma3:12b', 'qwen2.5-coder:7b']);
    assert.equal(pickModel(p, models, ''), 'qwen2.5-coder:7b');
    assert.equal(pickModel(p, models, 'gemma3:12b'), 'gemma3:12b');
    assert.equal(pickModel(providerById('claude'), ['claude-x', 'claude-opus-5-5'], 'gone'), 'claude-opus-5-5');
  });
  test('addresses and settings are put right', () => {
    assert.equal(cleanUrl(' 192.168.0.5:11434/ '), 'http://192.168.0.5:11434');
    for (const bad of ['', 'ftp://x', 'http://user:pw@x', 'javascript:alert(1)']) assert.equal(cleanUrl(bad), null, bad);
    const s = normalizeAi({ provider: 'nobody', providers: { ollama: { url: 'nonsense://', model: 3 } } });
    assert.equal(s.provider, null);
    assert.equal(s.providers.ollama.url, 'http://127.0.0.1:11434');
    assert.deepEqual([s.autoRun, s.autoFix, s.sendScene, s.sendView], [true, true, true, false]);
  });
  test('thoughts some local models write are left out; a conversation becomes one prompt for programs', () => {
    assert.equal(withoutThoughts('<think>hmm\n</think>\nYes'), 'Yes');
    assert.equal(withoutThoughts('<think>still'), '');
    assert.deepEqual(readLine('ollama', 'not json'), {});
    assert.equal(flatten([{ role: 'user', text: 'only' }]), 'only');
    assert.match(flatten(talk.messages), /<user>\none\n<\/user>[\s\S]*<assistant>\ntwo[\s\S]*three$/);
  });
});

describe('AI: the assistant', () => {
  const allowed = new Set(allOps().map((op) => op.id));
  const code = (s) => `Here.\n\`\`\`python\n${s}\n\`\`\`\nDone.`;
  const conversation = (ctx, answers, options = {}) => {
    const asked = [];
    const c = createConversation({
      ask: async (request, o) => { asked.push(request); const a = answers.shift(); if (a instanceof Error) throw a; if (typeof a === 'function') return a(o); o.onText(a); return { text: a, cut: false }; },
      run: (s) => runAnswer(ctx, s, { allowed, label: 'AI Script' }), context: () => describeScene(ctx.doc), language: () => 'ko', autoRun: () => true, autoFix: () => true, ...options,
    });
    return { c, asked };
  };

  test('the script is taken out of an answer, also while it is still being written', () => {
    assert.deepEqual(readAnswer(code('import bpy')), { words: 'Here.\n\nDone.', code: 'import bpy\n' });
    assert.equal(readAnswer('A\n```python\nimport bp').code, 'import bp\n');
    assert.equal(readAnswer('Just words').code, null);
    assert.equal(readAnswer('```json\n{}\n```').code, null);
    assert.match(systemPrompt('ko'), /Korean/);
  });
  test('a script written again in the same answer stands in for the first; parts of one script are joined', () => {
    const two = 'A\n```python\nimport bpy\nbad()\n```\nBetter:\n```python\nimport bpy\ngood()\n```';
    assert.equal(readAnswer(two).code, 'import bpy\ngood()\n');
    const parts = 'A\n```python\nimport bpy\na()\n```\nthen\n```python\nb()\n```';
    assert.match(readAnswer(parts).code, /import bpy\na\(\)\n+b\(\)/);
  });
  test('the scene is described with names, places and what is selected', () => {
    const text = describeScene(createDefaultScene());
    assert.match(text, /"Cube" MESH at \(0, 0, 0\)/);
    assert.match(text, /Camera: "Camera"/);
  });
  test('a script runs as one undo step', async () => {
    const ctx = context();
    const { c, asked } = conversation(ctx, [code('import bpy\nfor i in range(3):\n    bpy.ops.mesh.primitive_cube_add(location=(i, 0, 0))')]);
    const before = ctx.doc.objects.length;
    await c.send('three cubes');
    assert.equal(ctx.doc.objects.length, before + 3);
    assert.ok(asked[0].messages[0].text.includes('"Cube" MESH') && asked[0].messages[0].text.endsWith('three cubes'));
    ctx.undo();
    assert.equal(ctx.doc.objects.length, before);
  });
  test('a failed script leaves nothing behind, and its error goes back for another try', async () => {
    const ctx = context();
    const { c, asked } = conversation(ctx, [code('import bpy\nbpy.ops.mesh.primitive_cube_add()\nbpy.context.object.nonsense = 1'), code('import bpy\nbpy.ops.mesh.primitive_cone_add()')]);
    const before = ctx.doc.objects.length;
    await c.send('a cone');
    assert.equal(asked.length, 2);
    assert.match(asked[1].messages.at(-1).text, /line 3: AttributeError.*nonsense/);
    assert.deepEqual(asked[1].messages.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.equal(ctx.doc.objects.length, before + 1);
    assert.equal(c.items.filter((m) => m.role === 'assistant').length, 2);
  });
  test('it gives up after two corrections, and not running by itself is respected', async () => {
    const bad = code('import bpy\nbpy.context.object.nonsense = 1');
    const a = conversation(context(), [bad, bad, bad, bad]);
    await a.c.send('x');
    assert.equal(a.asked.length, 3);
    const b = conversation(context(), [code('import bpy\nbpy.ops.mesh.primitive_cube_add()')], { autoRun: () => false });
    await b.c.send('x');
    assert.equal(b.c.items.at(-1).result, undefined);
    assert.equal(b.c.execute(b.c.items.at(-1)).ok, true);
  });
  test('operators that are the user\'s are refused to scripts', () => {
    const ctx = context();
    const r = runAnswer(ctx, 'import bpy\nbpy.ops.mesh.primitive_cube_add()', { allowed: new Set(), label: 'AI Script' });
    assert.equal(r.ok, false);
    assert.match(r.error, /for the user to run/);
    assert.equal(ctx.forbid, null);
  });
  test('an endless script is stopped', () => {
    const r = runAnswer(context(), 'while True:\n    pass', { allowed, label: 'AI Script' });
    assert.equal(r.ok, false);
  });
  test('stopping an answer, errors, and going on afterwards', async () => {
    const { c, asked } = conversation(context(), [({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped'))); }), new Error('offline'), 'Hello']);
    const first = c.send('one');
    c.stop();
    await first;
    assert.equal(c.items.at(-1).state, 'stopped');
    assert.equal(c.busy, false);
    await c.send('two');
    assert.equal(c.items.at(-1).state, 'failed');
    await c.send('three');
    assert.equal(c.items.at(-1).words, 'Hello');
    assert.deepEqual(asked[2].messages.map((m) => m.role), ['user'], 'questions without an answer are sent as one turn');
  });
});
