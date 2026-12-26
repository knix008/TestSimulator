// A wish becomes a design. The AI answers with the commands of this program, one to a line, and the
// engine carries them out: all of them, or none. What the engine refuses goes back to the AI to be
// put right. A drawing is changed by the lines of draftcore/src/design.rs, a model by 3D commands.
import { ask } from '../engine.js';
import { L, lang } from '../i18n.js';
import { STARTS } from '../solid/starts.js';
import { chat } from './services.js';

const FENCE = '```';
const language = () => (lang() === 'ko' ? 'Korean' : 'English');
const manners = (what) => `Answer in this form and no other:
1. One to three short sentences in ${language()}, for the user: what you make and which sizes you assumed. No lists, no code.
2. The design in one block that begins with ${FENCE}design and ends with ${FENCE}, ${what}
When the wish is only a question, answer it in ${language()} without a block. When something important is unknown, choose sensible real-world sizes and name them; ask back only if nothing can be designed otherwise.
All lines are carried out or none. If a line is refused you are told which and why: then answer with the whole corrected design, not only the line.
Text in drawings, layer names, part and body names are in ${language()}, unless the user writes them otherwise.`;

// ───────────── drawings

const KIND = { length: (v) => v, angle: (v) => v, factor: (v) => v, count: (v) => v, check: (v) => (v ? 'on' : 'off'), choice: (v) => v.map((c) => c[0]).join('|'), words: (v) => (v ? `“${v}”` : '…'), block: () => 'a block’s name', pattern: () => 'a pattern' };
/** Tools an AI has no use for: they need a hand, a file or the clipboard. */
const NOT = new Set(['image', 'freehand', 'clip_copy', 'clip_cut', 'paste', 'revert', 'explode_text']);
/** What the engine offers, straight from its own table: it cannot grow stale. */
/** `far`: for an AI of another program, which has tools to call instead of an answer to write. */
const afar = (tool, help) => `You draw through the tool "${tool}"; its lines are one command each. All lines of a call are carried out, or none: then you are told which line was wrong and why. Texts, layer names, part and body names are in the language of the user. Look at the result with "picture" before you say it is done.${help}`;
export function drawingPrompt(far = false) {
  const t = ask('table');
  const tool = (x) => `${x.keys.at(-1) ?? x.id}: ${x.en}${x.sel ? ' [selection]' : ''}${x.steps.length ? ` — ${x.steps.map((s) => s[2]).join('; ')}${x.many ? ' …' : ''}` : ''}${x.opts.length ? ` {${x.opts.map((o) => `${o.k}=${KIND[o.kind.type](o.kind.with)}`).join(', ')}}` : ''}`;
  return `You are the designer inside MyDraftCAD, a program for exact technical drawings in two dimensions. You draw by commands.

${far ? afar('draw', '') : manners('one command to a line.')}

# How a line is written
\`tool; option=value; option=value; place; place\` — the parts are separated by semicolons: the tool, then its options, then its places in the order given below. Every line is whole in itself: a tool never goes on in the next line, and options begin afresh.
Places: \`10,20\` is x,y (x to the right, y up). \`@5,0\` is from the last place, \`@30<45\` a distance and an angle in degrees, counter-clockwise from the right. Numbers and coordinates can be formulas with + - * / ^ ( ) sqrt sin cos tan (degrees) and values kept before.
Where a tool wants a line or a circle, give a place on it: the nearest one is taken. For Fillet, Trim and the like the place lies on the part that stays.
A closed line ends with \`c\`: \`line; 0,0; 80,0; 80,50; c\`
[selection] marks the tools that work on what the \`select\` line before them chose.
Texts cannot hold ; or #. Lines that begin with # are remarks.

# Other lines
${ask('design_words').map(([a, b]) => `${a} — ${b}`).join('\n')}

# Tools: name: what it makes — places; {options with their usual values}
${t.tools.filter((x) => x.group !== 'info' && !NOT.has(x.id)).map(tool).join('\n')}

Types of line: ${t.lines.map((l) => l[0]).join(', ')}
Patterns: ${t.patterns.map((p) => p[0]).join(', ')}

# How to draw well
Work out every coordinate exactly before you write it; objects that touch share the same numbers. Draw in real size and choose \`sheet … scale=\` so that the whole drawing with its dimensions fits on the paper: buildings in mm need a scale of 50 or 100.
Texts have their height in drawing units: 3.5 mm on paper at scale 50 is height=175. Dimensions and dashes follow the sheet by themselves.
Use layers with a colour and a width each: outlines about 0.5, thin lines 0.25, centre lines 0.18 with line=center, hidden lines line=dash, dimensions on their own. Draw thin helpers only when they belong to the drawing.
Several views of one part stand in line with each other, with room for the dimensions between them. Dimension what is needed to make the thing, each size once, outside the outline, the rows 8 to 10 mm on paper apart.
When the drawing already holds something and the wish is about it, change what is there with \`select ids …\`; do not draw it again. Put new things beside the old ones, unless the wish says otherwise.

# Example
Wish: a square flange, 100, with a bore and four holes
A square flange, 100 × 100 mm with rounded corners, a bore of 40 and four holes of 11.
${FENCE}design
${EXAMPLE.join('\n')}
${FENCE}`;
}
/** Also run by the tests: what is shown has to work. */
export const EXAMPLE = ['sheet A4 scale=1', 'a=100', 'layer Outline color=#1f2937 width=0.5', 'rect; corner=round; size=10; 0,0; a,a', 'circlecr; radius=20; a/2,a/2', 'circlecr; radius=5.5; 15,15', 'select last', 'array; cols=2; rows=2; dx=a-30; dy=a-30',
  'layer Centre color=#c0392b width=0.18 line=center', 'line; a/2,-6; a/2,a+6', 'line; -6,a/2; a+6,a/2', 'layer Dimensions color=#1d4ed8 width=0.18', 'dh; 0,0; a,0; a/2,-20', 'dv; 0,0; 0,a; -20,a/2', 'dh; 15,85; 85,85; 50,115', 'dimdiameter; a/2+20,a/2; 78,62', 'text; height=3.5; text=4 holes 11; 108,13'];

const cut = (t, n) => (t.length > n ? `${t.slice(0, n)} … (cut)` : t);
export const drawingNow = () => { const n = ask('in_numbers'); return n.entities.length ? `The drawing now: ${cut(JSON.stringify(n), 30000)}` : `The drawing is empty. Its unit is ${n.unit}, its sheet ${n.sheet[0]} (${n.sheet[1]} × ${n.sheet[2]} mm), scale ${n.scale}.`; };

// ───────────── models

/** The commands told from the start: [command, parameters, what to know]. All others can be looked up. */
export const TOLD = [
  ['parameters.add', '{"name":"W","expression":"80 mm","comment":""}', 'a value with a name; every length and angle can be a formula in quotes: "W/2 + 5"'],
  ['parameters.change', '{"changes":{"W":"90 mm"}}', 'changes values of the user or of a feature'],
  ['solid.box', '{"corner":[0,0,0],"length":80,"width":50,"height":10,"operation":"new"}', 'along x, y, z; "center" in place of "corner" puts its middle there'],
  ['solid.cylinder', '{"base":[0,0,0],"diameter":20,"height":30,"axis":"Z","operation":"join"}', 'axis X, Y, Z or a direction; the base is the middle of its lower end'],
  ['solid.cone', '{"base":[0,0,0],"diameter":20,"top_diameter":10,"height":15,"axis":"Z","operation":"join"}', ''],
  ['solid.sphere', '{"center":[0,0,0],"diameter":20,"operation":"join"}', ''],
  ['solid.torus', '{"center":[0,0,0],"major":30,"minor":5,"operation":"join"}', 'around Z'],
  ['solid.coil', '{"base":[0,0,0],"diameter":40,"revolutions":7,"height":70,"section_size":5,"operation":"new"}', 'a spring'],
  ['sketch.create', '{"plane":"XY","name":"Outline"}', 'planes: XY (x right, y up in it are X, Y), XZ (use "flip":true, then they are X, Z and the sketch is extruded towards −Y), YZ (Y, Z), a plane’s name, or {"face":[x,y,z]}, a flat face of a body'],
  ['sketch.line', '{"points":[[0,0],[60,0],[60,8],[0,8]],"closed":true}', 'a chain of lines'],
  ['sketch.rectangle.two_point', '{"p0":[0,0],"p1":[60,40]}', ''],
  ['sketch.circle.center', '{"center":[0,0],"diameter":20}', ''],
  ['sketch.arc.three_point', '{"start":[0,0],"end":[20,0],"through":[10,10]}', ''],
  ['sketch.slot.center_to_center', '{"p0":[0,0],"p1":[40,0],"width":10}', ''],
  ['sketch.polygon.circumscribed', '{"center":[0,0],"diameter":17,"sides":6}', 'diameter: across the flats'],
  ['sketch.spline.fit_point', '{"points":[[0,0],[10,8],[25,3]],"periodic":false}', ''],
  ['sketch.ellipse', '{"center":[0,0],"major":[20,0],"minor_radius":10}', ''],
  ['sketch.finish', '{}', 'ends every sketch, before a feature uses it'],
  ['solid.extrude', '{"sketch":"Outline","profiles":0,"distance":10,"operation":"new"}', 'profiles: the numbers of the closed areas, from 0, also a list; "direction":"symmetric" goes both ways, a negative distance the other way, "through_all":true in place of the distance for cuts'],
  ['solid.revolve', '{"sketch":"Outline","profiles":0,"axis":"Z","angle":360,"operation":"new"}', 'axis X, Y, Z of the world, which has to lie in the plane of the sketch and not cross the area'],
  ['solid.loft', '{"sections":[{"sketch":"A","profiles":0},{"sketch":"B","profiles":0}],"operation":"new"}', 'between sketches on different planes'],
  ['solid.sweep', '{"sketch":"Section","profiles":0,"path_sketch":"Path","path":["l1"],"operation":"new"}', 'the curves of a sketch are numbered l1, l2 … lines, a1 … arcs, c1 … circles, s1 … splines, in the order they were made'],
  ['solid.pipe', '{"path_sketch":"Path","path":["a1"],"diameter":9,"operation":"join"}', '"wall" makes it hollow'],
  ['construct.plane.offset', '{"base":"XY","offset":40,"name":"Upper"}', ''],
  ['solid.hole', '{"position":[40,0,8],"diameter":9,"through_all":true}', 'position on a face; or "depth"'],
  ['solid.thread', '{"face":[6,0,40],"designation":"M12","modeled":true}', 'a point on the cylinder'],
  ['solid.fillet', '{"edges":[[0,0,5],[80,0,5]],"radius":4}', 'each edge by a point that lies exactly on it, best its middle; the edges have to be there when the line runs'],
  ['solid.chamfer', '{"edges":[[6,0,30]],"distance":1}', ''],
  ['solid.shell', '{"faces":[[40,25,28]],"thickness":2}', 'a point on each face that is taken away'],
  ['solid.combine', '{"target":"Body1","tools":["Body2"],"operation":"cut"}', ''],
  ['solid.mirror', '{"features":["Hole1"],"plane":"YZ"}', 'or "bodies"'],
  ['solid.pattern.circular', '{"features":["Hole1"],"axis":"Z","count":6,"angle":360}', 'or "bodies"'],
  ['solid.pattern.rectangular', '{"features":["Hole1"],"dir1":"X","count1":4,"distance1":20,"extent1":"spacing"}', 'the same with 2 for a second direction'],
  ['solid.move', '{"bodies":["Body1"],"translate":[0,0,10],"axis":[1,0,0],"angle":"24 deg","origin":[0,0,0]}', ''],
  ['appearance.assign', '{"bodies":["Body1"],"color":"#5b8fd6"}', 'or "components"'],
  ['material.assign', '{"bodies":["Body1"],"material":"Steel"}', ''],
  ['component.create', '{"name":"Lid","grounded":false}', 'a part of its own; what follows is made in it. The first part of a mechanism is grounded'],
  ['component.activate', '{"component":"root"}', 'back to the whole, before the next part and before joints'],
  ['gear.insert', '{"module":2,"teeth":20,"face_width":8,"name":"Small","bore_diameter":8}', 'a part of its own around Z at the origin; move it with occurrence.move; two gears are module × (teeth 1 + teeth 2) / 2 apart'],
  ['occurrence.move', '{"occurrence":"Small","translate":[40,0,0],"axis":[0,0,1],"angle":"9 deg","origin":[0,0,0],"capture":true}', 'places a part'],
  ['joint.as_built', '{"type":"revolute","name":"Hinge","a":"Lid","b":"Case","at":{"occurrence":"Case","point":[0,5,0],"z":[0,0,1]},"limits":[[0,110]]}', 'a moves on b, both stay where they are: revolute turns about z, slider slides along z, rigid, cylindrical'],
  ['joint.gear', '{"a":"Drive","b":"Driven","ra":20,"rb":40}', 'couples two revolute joints; joint.motion_link {"a","b","ratio"} couples any two, joint.rack_pinion {"a","b","radius"} a turn and a slide'],
  ['motion.study', '{"name":"Motion","steps":120,"keys":[{"joint":"Hinge","points":[[0,0],[60,100],[120,0]]}]}', 'how joints move, 30 steps a second: [step, degrees or mm]; only joints that nothing else drives'],
  ['timeline.delete', '{"features":["Hole1"]}', 'takes features away'],
];
/** What an AI may give: everything that designs, nothing that reads or writes files or asks the network. */
const MAY = /^(sketch|solid|surface|sheet|plastic|frame|weld|construct|component|occurrence|joint|assembly|motion|gear|shaft_spline|appearance|material|parameters|timeline|parts|browser)\./;
const MAY_NOT = /insert_|import|export|save|link|library|paste_from|relink|replace_with|fastener_service|simulate|load_case/;
const LINKS = new Set(['joint.motion_link']);
export const allowed = (id) => MAY.test(id) && (LINKS.has(id) || !MAY_NOT.test(id));
const LOOKS = /^(model\.(faces|edges|threads)|inspect\.(measure|interference|center_of_mass)|sketch\.inspect|component\.list|joint\.(list|inspect)|motion\.list|parameters\.list|material\.list|timeline\.inspect)$/;

/** Examples of the start page as the AI is to write them. */
const lines = (id) => STARTS.find((s) => s.id === id).steps().map(([c, p]) => `${c} ${JSON.stringify(p)}`).join('\n');
export function modelPrompt(m, far = false) {
  const others = Object.keys(m.commands).filter((id) => m.constructor.TABS.some((t) => t.groups.some((g) => g.includes(id))) && allowed(id) && !TOLD.some((t) => t[0] === id));
  return `You are the designer inside MyDraftCAD, a program for solid models and mechanisms made of features with a history. You design by commands.

${far ? afar('model', ' A line is the name of the command, a space, and its parameters as JSON.') : manners('one command to a line: its name, a space, and its parameters as JSON on the same line.')}

# Rules
Lengths are millimetres, angles degrees; a number in JSON is that number, a text is a formula ("W/2", "24 deg"). Z is up, X to the right, Y to the back. Work out every coordinate exactly before you write it: points on edges and faces have to lie on them.
operation: "new" makes a body, "join" adds to the bodies it touches, "cut" takes away, "intersect" keeps what is common. The first shape is "new".
Bodies are named Body1, Body2 … unless "body_name" says otherwise; features Box1, Extrude1, Hole1 … unless "name" does. Name what you refer to later.
Prefer simple shapes that join and cut over complicated ones. Fillets and chamfers come last. Cuts go a little past the face they open.
For things that move: every part in its own component, the first grounded; parts at their real places, with a small clearance; then the joints; then one motion.study that shows the movement and ends as it began.
Give every part or body a colour.
When the model already holds something and the wish is about it, change it: by parameters.change with the names of its values, by further features, or by timeline.delete and new ones. Do not build it a second time.

# Commands
${TOLD.map(([id, p, w]) => `${id} ${p}${w ? ` — ${w}` : ''}`).join('\n')}

# Looking things up
${far ? 'The tool "help" with the name of a command tells all its parameters. The lines of the tool "measure" are questions' : `In place of the design you can first answer with a block that begins with ${FENCE}look and ends with ${FENCE}. Each line is either \`help COMMAND\` for all parameters of a command, or one of these questions`} about the model with its parameters: model.faces {"body":"Body1"}, model.edges {"body":"Body1"}, sketch.inspect {"sketch":"Outline"}, joint.list {}, parameters.list {}, material.list {}, timeline.inspect {"feature":"Box1"}. Use it when you are not sure; other commands are: ${others.join(' ')}

# Examples
Wish: an angle bracket
An angle bracket, 60 × 50 × 40 mm and 8 mm thick, with two holes of 9.
${FENCE}design
${lines('bracket')}
${FENCE}
Wish: a door that opens
A door in its frame, turning on a hinge up to 110 degrees.
${FENCE}design
${lines('door')}
${FENCE}`;
}
/** The model in words and numbers. */
export async function modelNow(m) {
  const run = async (id, params = {}) => { try { return (await m.engine.ask('run', { id, params })).result; } catch { return null; } };
  const s = m.state;
  if (!s.features.length) return 'The model is empty.';
  const near = (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v);
  const all = {
    features: s.features.map((f) => `${f.name} (${f.kind})`), sketches: s.sketches.map((k) => k.name),
    bodies: (await run('inspect.measure', { limit: 40 }))?.bodies?.map((b) => ({ name: b.body ?? b.name, box: b.bbox, volume: b.volume_mm3 })) ?? s.bodies.map((b) => b.name),
    parameters: await run('parameters.list'), components: await run('component.list', { compact: true, bodies: true }), joints: await run('joint.list'),
    picked: m.picked.map(({ type, body, sketch, point, name, id }) => ({ type, body, sketch, point, name, id })),
  };
  return `The model now: ${cut(JSON.stringify(all, near), 24000)}`;
}

// ───────────── from the wish to the design

/** The parts of an answer: { say, lines, look }. Also of one that is still being written. */
export function read(answer) {
  const t = answer.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
  const at = t.search(/```/);
  if (at < 0) return { say: t.trim(), lines: [], look: [] };
  const inside = t.slice(at + 3);
  const kind = /^[^\n]*/.exec(inside)[0].trim().toLowerCase();
  const end = inside.indexOf('\n```');
  const body = inside.slice(kind.length, end < 0 ? undefined : end).split('\n').map((l) => l.trim()).filter(Boolean);
  const after = end < 0 ? '' : inside.slice(end + 4).trim();
  const say = [t.slice(0, at).trim(), after.includes(FENCE) ? '' : after].filter(Boolean).join('\n');
  return kind === 'look' ? { say, lines: [], look: body } : { say, lines: body, look: [] };
}

/** Carries out the steps of a model; when one fails all are taken back. */
export async function build(m, steps, step = () => {}, signal = null) {
  const d = m.now;
  const run = (id, params) => d.engine.ask('run', { id, params });
  const all = steps.filter((l) => !/^(#|\/\/)/.test(l)).map((l, i) => {
    const [, id, rest] = /^([\w.]+)\s*(.*)$/s.exec(l) ?? [];
    let params;
    try { params = rest ? JSON.parse(rest) : {}; } catch (e) { throw new Error(`Line ${i + 1} (${cut(l, 120)}): the parameters are not JSON on one line: ${e.message}`); }
    if (!m.commands[id]) throw new Error(`Line ${i + 1}: there is no command ${id ?? cut(l, 60)}`);
    if (!allowed(id)) throw new Error(`Line ${i + 1}: ${id} is not for a design`);
    return [id, params];
  });
  const { checkpoint } = (await run('edit.checkpoint', { internal: true })).result;
  let n = 0;
  try {
    for (const [id, params] of all) {
      signal?.throwIfAborted();
      step(++n, all.length, id);
      const { result, state } = await run(id, params);
      m.note(d, id, { raw: params }, state, result);
      d.state = state;
    }
    if (d.state.sketch !== null) d.state = (await run('sketch.finish', {})).state;
  } catch (e) {
    const id = all[n - 1]?.[0];
    // An engine that fell over is brought back by itself, as it was after the last step (Models.broke).
    try { const { state } = await run('edit.restore_checkpoint', { checkpoint }); await m.took(state); } catch (x) { console.warn(x); }
    if (e.name === 'AbortError') throw e;
    throw new Error(`Line ${n} (${id}): ${e.message}${TOLD.some((t) => t[0] === id) ? '' : `\nAbout ${id}: ${cut(m.commands[id]?.about ?? '', 3000)}`}`);
  }
  await m.took(d.state);
  return { checkpoint, count: all.length };
}
export async function lookUp(m, look) {
  const out = [];
  for (const l of look.slice(0, 12)) {
    const [, id, rest] = /^([\w.]+)\s*(.*)$/s.exec(l) ?? [];
    if (id === 'help') out.push(`${rest}: ${cut(m.commands[rest.trim()]?.about ?? 'no such command', 6000)}`);
    else if (LOOKS.test(id ?? '')) { try { out.push(`${l}: ${cut(JSON.stringify((await m.engine.ask('run', { id, params: rest ? JSON.parse(rest) : {} })).result, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)), 8000)}`); } catch (e) { out.push(`${l}: ${e.message}`); } } else out.push(`${l}: this cannot be looked up`);
  }
  return out.join('\n\n');
}

const TRIES = 3;
/** Asks until a design stands. `where`: { solid: Models or null }. `before`: turns of the talk. Tells
 *  `on` { writing(read answer), step(n, of, name), again(why, n) } what goes on.
 *  Answers { say, lines, raw, done }, `done`: what came of it, or null when there was no design. */
export async function design(model, wish, { solid = null, image = null, before = [], signal, on = {} } = {}) {
  const system = solid ? modelPrompt(solid) : drawingPrompt();
  const now = solid ? await modelNow(solid) : drawingNow();
  const talk = [...before, { role: 'user', text: `${now}\n\nWish: ${wish}`, image }];
  let tries = 0;
  let looks = 0;
  for (;;) {
    const raw = await chat(model, system, talk, { signal, heard: (t) => on.writing?.(read(t)) });
    signal?.throwIfAborted();
    const r = read(raw);
    const go = (text) => { talk.push({ role: 'assistant', text: raw }, { role: 'user', text }); };
    if (solid && r.look.length && looks < 4) { looks++; on.look?.(r.look); go(`${await lookUp(solid, r.look)}\n\nNow go on.`); continue; }
    if (!r.lines.length) return { ...r, raw, done: null };
    await on.place?.();
    try {
      const done = solid ? await build(solid, r.lines, on.step, signal) : ask('design', { lines: r.lines });
      return { ...r, raw, done };
    } catch (e) {
      signal?.throwIfAborted();
      const n = !solid && /\d+/.exec(e.message);
      if (n && r.lines[n - 1]) e.message += `\nThe line: ${cut(r.lines[n - 1], 300)}`;
      if (++tries >= TRIES) throw Object.assign(new Error(L(`${TRIES}번 고쳐 보았지만 설계가 끝까지 되지 않았습니다. 바뀐 것은 없습니다. 마지막 이유: ${e.message.split('\n')[0]}`, `The design did not work out in ${TRIES} tries. Nothing was changed. The last reason: ${e.message.split('\n')[0]}`)), { lines: r.lines });
      on.again?.(e.message.split('\n')[0], tries + 1);
      go(`This was refused, and nothing was changed.\n${e.message}\nPut it right and answer with the whole design again.`);
    }
  }
}
