// Design with AI, against services that are made up here: the settings, the toolbar, drawings and
// models from a wish, answers that are wrong at first, taking back, stopping.
const { solid } = app;
const D = await import('/src/ai/design.js');
const { SERVICES, chat, models } = await import('/src/ai/services.js');
const { STARTS } = await import('/src/solid/starts.js');
const F = '```';
const real = window.fetch;
const asked = [];
let answers = [];
let slow = 1;
/** Every service speaks its own way; what it says comes from `answers`, in small pieces. */
const PIECE = {
  ollama: (t) => `${JSON.stringify({ message: { content: t }, done: false })}\n`,
  anthropic: (t) => `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } })}\n\n`,
  gemini: (t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: t }] } }] })}\n\n`,
  openai: (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`,
};
const END = {
  ollama: (e) => `${JSON.stringify({ message: { content: '' }, done: true, done_reason: e })}\n`,
  anthropic: (e) => `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: e } })}\n\n`,
  gemini: (e) => `data: ${JSON.stringify({ candidates: [{ finishReason: e }] })}\n\n`,
  openai: (e) => `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: e }] })}\n\ndata: [DONE]\n\n`,
};
const kindOf = (u) => (u.includes('11434') ? 'ollama' : u.includes('anthropic') ? 'anthropic' : u.includes('googleapis') ? 'gemini' : /openai|:1234/.test(u) ? 'openai' : null);
window.fetch = async (u, o = {}) => {
  const url = String(u);
  const kind = kindOf(url);
  if (!kind) return real(u, o);
  asked.push({ url, headers: Object.fromEntries(o.headers ?? []), body: o.body ? JSON.parse(o.body) : null });
  if (!o.body) return new Response(JSON.stringify(kind === 'ollama' ? { models: [{ name: 'made-up:7b' }, { name: 'nomic-embed:1' }, { name: 'other:3b' }] } : kind === 'gemini' ? { models: [{ name: 'models/made-up', supportedGenerationMethods: ['generateContent'] }, { name: 'models/no', supportedGenerationMethods: [] }] } : { data: [{ id: 'made-up' }] }));
  const t = answers.shift();
  if (t === undefined) return new Response('{"error":{"message":"nothing prepared"}}', { status: 500 });
  if (t.status) return new Response(JSON.stringify({ error: { message: t.why } }), { status: t.status });
  const e = new TextEncoder();
  return new Response(new ReadableStream({ async start(c) {
    try { for (const p of t.text.match(/[\s\S]{1,90}/g) ?? []) { c.enqueue(e.encode(PIECE[kind](p))); await wait(slow); if (o.signal?.aborted) { c.error(o.signal.reason); return; } } c.enqueue(e.encode(END[kind](t.end ?? 'stop'))); c.close(); } catch { /* nobody listens any more */ }
  } }));
};
const says = (...l) => { asked.length = 0; answers = l.map((x) => (typeof x === 'string' ? { text: x } : x)); };
const designs = (lines, words = 'Here it is.') => `${words}\n${F}design\n${[].concat(lines).join('\n')}\n${F}`;
const SET = [{ id: 'ma', kind: 'ollama', name: 'Home', url: 'http://127.0.0.1:11434', key: '', model: 'made-up:7b' }, { id: 'mb', kind: 'anthropic', name: 'Online', url: 'https://api.anthropic.com', key: 'secret', model: 'claude-opus-5-6' }];
const set = () => app.keep({ models: structuredClone(SET), model: 'ma' });
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
const wish = async (words, ms = 20000) => { const i = q('#wish'); type(i, words); i.focus(); key('Enter'); await until(() => q('#talk .turn:last-child .now'), 'nothing begins'); await until(() => !q('#talk .now'), 'it does not end', ms); await wait(60); };
const last = () => q('#talk .turn:last-child');
const steps = (id) => STARTS.find((s) => s.id === id).steps().map(([c, p]) => `${c} ${JSON.stringify(p)}`);
const empty3 = async () => { for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run('new3'); await made(); await wait(200); };

const checks = {
  'AI models are set up in the settings': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(60); app.keep({ models: [], model: '' });
    for (const l of ['en', 'ko']) {
      app.keep({ language: l }); app.relabel(); await app.run('settings-ai'); await wait(60); const kinds = all('[data-ai-add]'); must(kinds.length === SERVICES.length, `${kinds.length} services`); let b = q('.dialog .body'); must(b.scrollHeight <= b.clientHeight + 1, `${l}: scrolls`);
      press('[data-ai-add=ollama]'); await wait(40); b = q('.dialog .body'); must(b.scrollHeight <= b.clientHeight + 1, `${l}: the form scrolls`); straight(`${l} buttons`, '.ai-pane .pair .btn'); for (const x of all('.ai-pane .set > span')) must(x.scrollWidth <= x.clientWidth + 1, `${l}: “${x.textContent}” is cut off`); for (const x of all('.ai-pane .btn')) must(x.scrollWidth <= x.clientWidth + 1, `${l}: “${x.textContent}” is cut off`);
      press('.dialog [data-x]'); await wait(40); if (q('[data-dialog=unsaved]')) await ok('unsaved', 'drop');
    }
    must(!app.s.models.length, 'kept without asking'); await app.run('settings-ai'); await wait(60); press('[data-ai-add=ollama]'); await wait(40); press('.ai-test'); await until(() => q('.result.good'), 'no connection'); const list = all('[data-ai=model] option').map((x) => x.textContent); must(list.join() === 'made-up:7b,other:3b', list.join());
    press('.ai-more'); await wait(40); press('[data-ai-add=anthropic]'); await wait(40); type('[data-ai=key]', 'secret'); press('.ai-test'); await until(() => q('.result.good'), 'no connection'); must(asked.at(-1).headers['x-api-key'] === 'secret', JSON.stringify(asked.at(-1).headers)); press('.dialog [data-b=ok]'); await until(() => !q('.dialog'), 'does not close');
    must(app.s.models.length === 2 && app.s.models[0].model === 'made-up:7b' && app.s.model === app.s.models[0].id, JSON.stringify(app.s.models));
  },
  'the AI in use is chosen in the toolbar': async () => {
    set(); await blank(); must(q('#bar [data-act=ai]') && q('#bar [data-act=aimodels]').title.includes('Home'), q('#bar [data-act=aimodels]').title); press('[data-act=aimodels]'); const l = all('.menu button'); must(l.length === 3, `${l.length} rows`); l[1].click(); await wait(40); must(app.s.model === 'mb' && q('#bar [data-act=aimodels]').title.includes('Online'), app.s.model);
    says(designs('circle; 0,0; 5')); app.run('ai'); await wish('a circle'); must(asked[0].url.startsWith('https://api.anthropic.com/v1/messages') && asked[0].body.model === 'claude-opus-5-6', JSON.stringify(asked[0]).slice(0, 200)); must(count('circle') === 1, 'no circle'); app.keep({ model: 'ma' }); app.bar();
    must(q('#talk'), 'no talk'); key('F6'); await wait(40); must(!q('#talk') && q('#command'), 'F6 does not go back to the commands'); key('F6'); await wait(40); must(q('#talk') && document.activeElement.id === 'wish', 'F6 does not open it');
  },
  'every service is asked in its own words': async () => {
    for (const s of SERVICES) {
      const m = { id: 'x', kind: s.id, url: s.url, key: s.key ? 'secret' : '', model: 'made-up' }; says('One\ntwo.'); const l = await models(m); must(l.includes(s.id === 'ollama' ? 'made-up:7b' : 'made-up') && !l.some((x) => /embed|no$/.test(x)), `${s.id}: ${l}`);
      let heard = ''; const image = { type: 'image/jpeg', data: 'AAAA' }; const t = await chat(m, 'SYSTEM', [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }, { role: 'user', text: 'c', image }], { heard: (x) => { heard = x; } }); must(t === 'One\ntwo.' && heard === t, `${s.id}: ${t}`);
      const a = asked.at(-1); const sent = JSON.stringify(a.body); must(sent.includes('SYSTEM') && sent.includes('AAAA') && !sent.includes('secret') && !a.url.includes('secret'), `${s.id}: ${sent.slice(0, 200)}`); must(JSON.stringify(a.headers).includes('secret') === s.key, `${s.id}: the key`);
      for (const [end, words] of [[s.id === 'gemini' ? 'MAX_TOKENS' : s.id === 'anthropic' ? 'max_tokens' : 'length', '길어'], [s.id === 'gemini' ? 'SAFETY' : s.id === 'anthropic' ? 'refusal' : 'content_filter', '답하지']]) { says({ text: 'x', end }); let why = ''; await chat(m, '', [{ role: 'user', text: 'a' }]).catch((e) => { why = e.message; }); must(why.includes(words), `${s.id} ${end}: ${why}`); }
      for (const [status, words] of [[401, '키'], [404, '모델'], [429, '한도'], [500, 'why']]) { says({ status, why: 'why' }); let why = ''; await chat(m, '', [{ role: 'user', text: 'a' }]).catch((e) => { why = e.message; }); must(why.includes(words), `${s.id} ${status}: ${why}`); }
    }
  },
  'a wish becomes a drawing': async () => {
    set(); app.home(); await wait(60); type('#wish0', '100 mm 플랜지'); says(designs(D.EXAMPLE, '플랜지입니다.')); press('[data-act=aistart-drawing]'); await until(() => last()?.textContent.includes('플랜지입니다.') && q('.did', last()), 'nothing is drawn'); must(asked.length === 1, `${asked.length} questions`);
    const l = shapes(); must(l.length === 14 || l.length > 10, `${l.length} shapes`); must(count('circle') === 5, `${count('circle')} circles`); must(new Set(l.map((e) => e.layer)).size >= 3, 'layers'); const ground = asked[0].body.messages; must(ground[0].role === 'system' && ground.at(-1).content.includes('100 mm 플랜지'), 'the wish'); must(app.state.count === l.length, 'not on show');
  },
  'a wrong answer changes nothing and is put right': async () => {
    await blank(); app.lowerTab('ai'); const n = shapes().length; says(designs(['circle; 0,0; 5', 'nonsense; 1,1']), designs(['circle; 0,0; 5', 'circle; 20,0; 5'])); await wish('two circles'); must(asked.length === 2, `${asked.length} questions`); must(asked[1].body.messages.at(-1).content.includes('nonsense'), asked[1].body.messages.at(-1).content.slice(0, 300)); must(shapes().length === n + 2, `${shapes().length}`);
    says(designs('no 1'), designs('no 2'), designs('no 3')); await wish('and more'); must(asked.length === 3 && q('.bad', last()) && shapes().length === n + 2, 'something was left'); must(asked[0].body.messages.some((m) => m.content.includes('two circles')), 'it forgot what was said');
    says('Which size?'); await wish('a hole'); must(last().textContent.includes('Which size?') && !q('[data-act^=aiundo]', last()) && shapes().length === n + 2, 'a question is an answer too');
  },
  'a design is one step and can be taken back': async () => {
    await blank(); app.lowerTab('ai'); says(designs(['circle; 0,0; 5', 'circle; 20,0; 5'])); await wish('two'); must(count('circle') === 2, 'nothing'); press('#talk [data-act^=ailines]'); must(q('#talk pre').textContent.includes('circle; 20,0; 5'), 'the commands are not shown'); press('#talk [data-act^=aiundo]'); await wait(60); must(!shapes().length && last().textContent.includes('되돌'), `${shapes().length} left`);
    app.run('redo'); must(count('circle') === 2, 'redo'); says(designs('circle; 40,0; 5')); await wish('one more'); app.do(() => ask('script', { text: 'circle; 0,40; 5\nk' })); press('#talk .turn:last-child [data-act^=aiundo]'); await wait(60); must(count('circle') === 4, 'it takes back what came after');
  },
  'it stops when asked and leaves nothing': async () => {
    await blank(); app.lowerTab('ai'); slow = 80; says(designs(Array.from({ length: 60 }, (_, i) => `circle; ${i * 10},0; 4`))); type('#wish', 'many'); q('#wish').focus(); key('Enter'); await until(() => q('#talk .now')?.textContent.match(/\d/), 'nothing is written'); press('[data-act=aistop]'); await until(() => !q('#talk .now'), 'goes on'); slow = 1; await wait(150); must(!shapes().length && q('.bad', last()), `${shapes().length} left`);
  },
  'every command the AI is told is one the engine knows': async () => {
    await empty3(); const wrong = []; for (const [id, p] of D.TOLD) { const c = solid.commands[id]; if (!c) { wrong.push(id); continue; } if (!D.allowed(id)) wrong.push(`${id} is not allowed`); for (const k of Object.keys(JSON.parse(p))) if (!new RegExp(`\\b${k}\\b`).test(c.about) && `${id} ${k}` !== 'solid.hole through_all') wrong.push(`${id} ${k}`); } must(!wrong.length, wrong.join(', '));
    for (const id of ['file.save', 'file.export_step', 'file.open', 'component.save_part', 'motion.export', 'edit.undo']) must(!D.allowed(id), `${id} may be used`); const n = [D.drawingPrompt().length, D.modelPrompt(solid).length]; must(Math.max(...n) < 20000, `${n} letters`);
    // What it is shown as examples has to work, too.
    must(D.EXAMPLE.every((l) => D.drawingPrompt().includes(l)), 'the example'); await blank(); ask('design', { lines: D.EXAMPLE }); app.refresh(true); must(shapes().length > 10, 'the example draws nothing');
  },
  'a wish becomes a model that moves': async () => {
    set(); await empty3(); app.lowerTab('ai'); must(all('#talk .wishes button').length === 3, 'no ideas');
    says(`${F}look\nhelp solid.sweep\nmodel.faces {"body":"Body1"}\n${F}`, designs(['solid.box {"length":10,"width":10,"height":10,"operation":"new"}', 'solid.nothing {}']), designs(['solid.box {"length":10,"width":10,"height":10,"operation":"new"}', 'solid.fillet {"edges":[[99,99,99]],"radius":1}']), designs(steps('door'), '문입니다.'));
    await wish('열리는 문', 60000); must(asked.length === 4, `${asked.length} questions, ${last().textContent}`); must(asked[1].body.messages.at(-1).content.includes('solid.sweep: '), 'no help'); must(asked[2].body.messages.at(-1).content.includes('solid.nothing'), 'the reason'); const n = solid.state.features.length; must(n > 3 && solid.state.features.every((f) => !f.error), `${n} features`); must(solid.player.study, 'it does not move');
    says(designs(['parameters.add {"name":"W","expression":"9 mm","comment":""}', 'file.export_step {"path":"C:/x.step"}']), 'I cannot do that.'); await wish('write a file'); must(asked[1].body.messages.at(-1).content.includes('not for a design'), 'it may write files'); must(solid.state.features.length === n && !(await solid.engine.ask('run', { id: 'parameters.list', params: {} })).result.user?.length, 'a value is left');
    press('#talk .turn:first-child [data-act^=aiundo]'); await until(() => !solid.state.features.length, 'not taken back', 20000); await made();
  },
  'the talk stands in line in both languages': async () => {
    set(); for (const l of ['en', 'ko']) { app.keep({ language: l }); app.relabel(); await blank(); app.lowerTab('ai'); await wait(40); const b = all('#lower header .btn, #lower header button').filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect()); must(b.every((r) => near(r.top + r.height / 2, b[0].top + b[0].height / 2)), `${l}: the row is crooked`); const box = q('#lower').getBoundingClientRect(); must(b.every((r) => r.right <= box.right + 1), `${l}: cut off`); const w = all('#talk .wishes button').map((x) => x.getBoundingClientRect()); must(w.length === 3 && w.every((r) => near(r.height, w[0].height)), `${l}: ideas`); for (const x of all('#lower header .btn')) must(x.title || x.textContent.trim(), `${l}: a button without words`); }
    app.keep({ language: 'ko', models: [], model: '' }); app.relabel(); app.lowerTab('command'); await blank();
  },
};
