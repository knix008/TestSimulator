// A node's own code (core/nodes/nodecode.js): the default code, the engine running it in place of the
// built-in step, builtin() / port() / render(), syntax problems and saving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../../core/app.js';
import { defaultConfig, NODE_TYPES } from '../../core/nodes/defs.js';
import { codeEditable, codeOf, customCode, defaultNodeCode, codeSyntaxError, isDefaultCode } from '../../core/nodes/nodecode.js';
import { findProblems } from '../../core/validate.js';

const core = createCore({ mode: 'test', dataDir: null, mockDelay: 1, samples: false });
test.after(() => core.close());

let seq = 0;
function graph(nodes, links) {
  return {
    id: `nc${(seq += 1)}`, name: 'test',
    nodes: nodes.map(([id, type, config = {}, extra = {}]) => ({ id, type, name: extra.name ?? id, x: 0, y: 0, config: { ...defaultConfig(type), ...config }, ...extra })),
    edges: links.map(([from, to, fromPort = 'out'], i) => ({ id: `e${i}`, from, fromPort, to, toPort: 'in' })),
  };
}
const run = (agent, payload) => core.engine.runAndWait(agent, { kind: 'manual', payload });

test('every node but notes can have code; the default code parses and names the settings', () => {
  for (const def of NODE_TYPES) {
    const node = { id: 'n', type: def.type, name: 'N', config: defaultConfig(def.type) };
    assert.equal(codeEditable(node), !def.note, def.type);
    if (def.note) continue;
    for (const lang of ['ko', 'en']) {
      const code = codeOf(node, lang);
      assert.equal(codeSyntaxError(code), null, `${def.type} ${lang}`);
      if (def.type === 'logic.code') continue;
      assert.match(code, /builtin\(/, def.type);
      for (const f of def.fields ?? []) assert.ok(code.includes(`config.${f.key} =`), `${def.type} lists ${f.key}`);
      assert.ok(isDefaultCode(node, code, lang));
    }
  }
});

test('the Code node edits its own setting; other nodes keep code in node.code', () => {
  const codeNode = { id: 'c', type: 'logic.code', name: 'C', config: { code: 'return 1;' } };
  assert.equal(codeOf(codeNode), 'return 1;');
  assert.equal(customCode({ ...codeNode, code: 'return 2;' }), '', 'the Code node never runs node.code');
  const t = { id: 't', type: 'logic.template', name: 'T', config: {}, code: 'return 5;' };
  assert.equal(customCode(t), 'return 5;');
  assert.equal(customCode({ ...t, codeOn: false }), '', 'switched off');
  assert.equal(customCode({ ...t, code: '   ' }), '');
  assert.equal(codeOf({ ...t, code: '' }, 'en'), defaultNodeCode(t, 'en'));
});

test('node code runs instead of the built-in step and can call it with changed settings', async () => {
  const g = graph([['t', 'trigger.manual'], ['x', 'logic.template', { template: 'Hi {{ input.name }}' }, {
    code: 'const a = await builtin();\nconst b = await builtin({ template: "Bye {{ input.name }}" });\nconst c = await builtin({}, { name: "Lee" });\nreturn { a: a.text, b: b.text, c: c.text, upper: input.name.toUpperCase(), cfg: config.template, r: render("{{ input.name }}!") };',
  }]], [['t', 'x']]);
  const r = await run(g, { name: 'Kim' });
  assert.equal(r.status, 'succeeded', r.error?.message);
  assert.deepEqual(r.output, { a: 'Hi Kim', b: 'Bye Kim', c: 'Hi Lee', upper: 'KIM', cfg: 'Hi {{ input.name }}', r: 'Kim!' });
  assert.ok(r.steps.find((s) => s.nodeId === 'x').logs.some((l) => /own code/.test(l.text)));
});

test('switched off, the built-in step runs again', async () => {
  const g = graph([['t', 'trigger.manual'], ['x', 'logic.template', { template: 'Hi {{ input.name }}' }, { code: 'return "custom";', codeOn: false }]], [['t', 'x']]);
  assert.deepEqual((await run(g, { name: 'Kim' })).output, { text: 'Hi Kim' });
});

test('port() picks the output port; without it the built-in step\'s port is kept', async () => {
  const mk = (code) => graph([['t', 'trigger.manual'], ['if', 'logic.if', { conditions: [{ left: '{{ input.n }}', op: 'gt', right: '10' }] }, { code }], ['yes', 'logic.template', { template: 'yes' }], ['no', 'logic.template', { template: 'no' }]], [['t', 'if'], ['if', 'yes', 'true'], ['if', 'no', 'false']]);
  assert.equal((await run(mk('await builtin();\nport(input.n % 2 ? "true" : "false");\nreturn input;'), { n: 3 })).output.text, 'yes', 'odd → true');
  assert.equal((await run(mk('await builtin();\nport(input.n % 2 ? "true" : "false");\nreturn input;'), { n: 50 })).output.text, 'no', 'even → false');
  assert.equal((await run(mk('return await builtin();'), { n: 50 })).output.text, 'yes', 'built-in port');
  assert.equal((await run(mk('await builtin();'), { n: 1 })).output.text, 'no', 'no return: the built-in result');
});

test('a Loop node with code can change the item list', async () => {
  const g = graph([['t', 'trigger.manual'], ['l', 'logic.loop', { items: '{{ input.list }}' }, { code: 'const items = await builtin();\nreturn items.filter((x) => x !== "b");' }], ['x', 'logic.template', { template: '{{ item }}' }], ['o', 'out.respond', { value: '{{ input.items | pluck:"text" | join:"," }}' }]], [['t', 'l'], ['l', 'x', 'item'], ['l', 'o', 'done']]);
  const r = await run(g, { list: ['a', 'b', 'c'] });
  assert.equal(r.status, 'succeeded', r.error?.message);
  assert.equal(r.output, 'a,c');
});

test('errors in node code fail the step with the line, and On error still applies', async () => {
  const g = (onError) => graph([['t', 'trigger.manual'], ['x', 'logic.template', { onError }, { code: 'const a = 1;\nthrow new Error("bad " + a);' }], ['err', 'logic.template', { template: 'caught {{ input.error.message }}' }]], [['t', 'x'], ['x', 'err', 'error']]);
  const failed = await run(g('stop'), {});
  assert.equal(failed.status, 'failed');
  assert.match(failed.error.message, /bad 1/);
  const branched = await run(g('branch'), {});
  assert.equal(branched.output.text, 'caught Error: bad 1');
  const syntax = graph([['t', 'trigger.manual'], ['x', 'logic.template', {}, { code: 'return (' }]], [['t', 'x']]);
  assert.ok(findProblems(syntax).some((p) => p.code === 'nodeCodeSyntax' && p.nodeId === 'x'));
  assert.ok(!findProblems({ ...syntax, nodes: syntax.nodes.map((n) => ({ ...n, codeOn: false })) }).some((p) => p.code === 'nodeCodeSyntax'), 'off code is not checked');
});

test('node code survives saving; empty code is dropped', () => {
  const a = core.agents.create({ name: 'code keep', nodes: [{ id: 'a', type: 'logic.template', name: 'A', config: {}, code: 'return 1;', codeOn: false }, { id: 'b', type: 'logic.template', name: 'B', config: {}, code: '  ' }], edges: [] });
  const back = core.agents.get(a.id);
  assert.equal(back.nodes.find((n) => n.id === 'a').code, 'return 1;');
  assert.equal(back.nodes.find((n) => n.id === 'a').codeOn, false);
  assert.equal(back.nodes.find((n) => n.id === 'b').code, undefined);
  core.agents.remove(a.id);
});
