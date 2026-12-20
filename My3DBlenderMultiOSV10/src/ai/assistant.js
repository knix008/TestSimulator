// What the assistant is told, what it answers with, and running it. An answer is words and, when something has to change, one
// block of Python for `bpy`; the block runs as one undo step, and an error goes back to the AI for another try.
import { getObject } from '../core/doc.js';
import { runPython } from '../core/python.js';

/** The instructions. `language`: the user's. */
export function systemPrompt(language) {
  return `You are the assistant inside a 3D creation program that runs Blender Python. You help the user model, light, animate and render by writing scripts for bpy.

How to answer
- When the scene has to change, answer with one short sentence and then exactly one \`\`\`python block with the complete script. The program runs it at once. Never split a script over several blocks.
- When the user only asks a question, answer in words, without a code block.
- Write to the user in ${language === 'ko' ? 'Korean' : 'English'}. Keep names of objects in English unless the user names them.

What the Python here has
- Modules: bpy, bmesh, mathutils, math, random, time. No files, no network, no other modules, no bpy.app handlers or timers.
- Blender 4 names and units: angles in radians, Z up, metres. Object mode when the script starts unless the scene says otherwise.
- bpy.ops.mesh.primitive_*_add, bpy.ops.object.*, bpy.ops.transform.*, bpy.ops.mesh.* in edit mode; bpy.data.*.new; from_pydata; modifiers.new; constraints.new; keyframe_insert; materials with use_nodes and node_tree ("Principled BSDF": Base Color, Metallic, Roughness, IOR, Alpha, Transmission Weight, Emission Color, Emission Strength); the world's "Background" node; lights (POINT, SUN, SPOT, AREA), cameras, curves, text.
- Opening, saving, rendering and quitting are the user's to do, not a script's.

Good scripts
- Keep what is there: do not delete or change objects the user did not mention. Say "start over" scenes only when asked for a new scene.
- Give objects clear names, parent the parts of one thing to an empty or a main part, and give visible things materials.
- Build things from several well-proportioned parts that touch or overlap; nothing floats by accident. The ground is z = 0.
- Use loops and functions for repeated parts. Keep meshes light: under about 50,000 faces in all.`;
}

const n = (x) => (Number.isFinite(x) ? String(Math.round(x * 1000) / 1000) : '0');
const v3 = (v) => `(${v.map(n).join(', ')})`;

/** The scene in a few lines, so that the AI knows what "the chair" is. */
export function describeScene(doc, limit = 60) {
  const materials = new Map(doc.materials.map((m) => [m.id, m.name]));
  const lines = doc.objects.slice(0, limit).map((o) => {
    const extra = [
      o.type === 'MESH' ? `${o.data.verts.length} vertices` : null,
      o.type === 'LIGHT' ? `${o.data.kind}, energy ${n(o.data.energy)}` : null,
      o.parent ? `parent ${getObject(doc, o.parent)?.name}` : null,
      o.materials?.some(Boolean) ? `materials ${o.materials.map((id) => materials.get(id)).filter(Boolean).join(', ')}` : null,
      o.modifiers?.length ? `modifiers ${o.modifiers.map((m) => m.type).join(', ')}` : null,
      o.anim && Object.keys(o.anim.fcurves).length ? 'animated' : null,
      o.hide ? 'hidden' : null,
    ].filter(Boolean);
    return `- ${JSON.stringify(o.name)} ${o.type} at ${v3(o.location)}, rotation in degrees ${v3(o.rotation)}, scale ${v3(o.scale)}${extra.length ? `; ${extra.join('; ')}` : ''}`;
  });
  if (doc.objects.length > limit) lines.push(`- and ${doc.objects.length - limit} more objects`);
  const names = (ids) => ids.map((id) => getObject(doc, id)?.name).filter(Boolean).map((x) => JSON.stringify(x)).join(', ') || 'none';
  return `The scene now (frame ${doc.frame} of ${doc.frameStart}-${doc.frameEnd}, ${doc.fps} fps, mode ${doc.mode}, 3D cursor ${v3(doc.cursor)}):
${lines.join('\n') || '- empty'}
Selected: ${names(doc.selected)}. Active: ${names([doc.activeId])}. Camera: ${names([doc.activeCamera])}.`;
}

/** An answer taken apart: the words before and after, and the script. Several blocks are one script in pieces. */
export function readAnswer(text) {
  const blocks = [];
  const words = text.replace(/```[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g, (all, language, body) => {
    const python = /^(python|py|bpy)$/i.test(language) || (!language && /\bbpy\b/.test(body));
    if (!python) return all;
    blocks.push(body.trimEnd());
    return '\n';
  }).replace(/\n{3,}/g, '\n\n').trim();
  // A later block that begins anew is the corrected whole; one that does not goes on where the last one ended.
  const start = blocks.findLastIndex((b, i) => i === 0 || /^\s*(import|from)\s+bpy\b/m.test(b.split('\n').slice(0, 8).join('\n')));
  return { words, code: blocks.length ? `${blocks.slice(start).join('\n\n')}\n` : null };
}

/** Operators a script of the AI may use: those of the document. The ones the interface adds (files, windows, quitting) are not. */
export function runAnswer(ctx, code, { allowed, label }) {
  ctx.forbid = (id) => (allowed.has(id) ? null : `${id} is for the user to run, not for a script of the assistant`);
  try {
    return runPython(ctx, code, { label, restore: true });
  } finally {
    ctx.forbid = null;
  }
}

/** What goes back to the AI after a script failed. */
export const fixRequest = (result) => `The script stopped, and nothing of it was kept:\n${result.error}${result.output.length ? `\n\nIts output:\n${result.output.slice(-20).join('\n')}` : ''}\n\nCorrect the cause and answer with the complete script again.`;

/**
 * A conversation. `ask({ system, messages }, { onText, signal })` → { text, cut }.
 * `on`: change() whenever anything shown changes; `run(code)` → { ok, output, error }.
 */
export function createConversation({ ask, run, context, language, autoRun, autoFix, change = () => {}, tries = 2 }) {
  const items = []; // { role, text, words, code, state: 'writing'|'done'|'failed'|'stopped', result, image, error }
  let abort = null;

  // Old turns go without their pictures and scene descriptions: the newest say how things are.
  const history = () => items.filter((m) => m.text && m.state !== 'failed').slice(-16).map((m, i, all) => ({ role: m.role, text: m.sent && i >= all.length - 2 ? m.sent : m.text, ...(m.image && i === all.length - 1 ? { image: m.image } : {}) }));
  /** Two turns of one side in a row (a question that was never answered) become one. */
  const alternating = (list) => list.reduce((out, m) => {
    const last = out.at(-1);
    if (last?.role === m.role) out[out.length - 1] = { ...last, ...m, text: `${last.text}\n\n${m.text}` };
    else if (last || m.role === 'user') out.push(m);
    return out;
  }, []);

  function execute(item) {
    item.result = run(item.code);
    change();
    return item.result;
  }

  async function turn() {
    const item = { role: 'assistant', text: '', words: '', code: null, state: 'writing' };
    const messages = alternating(history());
    items.push(item);
    change();
    const show = (text) => { item.text = text; Object.assign(item, readAnswer(text)); change(); };
    try {
      const answer = await ask({ system: systemPrompt(language()), messages }, { onText: show, signal: abort.signal });
      show(answer.text);
      item.state = 'done';
      if (answer.cut) { item.cut = true; }
    } catch (e) {
      item.state = abort.signal.aborted ? 'stopped' : 'failed';
      item.error = e;
    }
    change();
    return item;
  }

  return {
    items,
    get busy() { return abort !== null; },
    stop() { abort?.abort(); },
    clear() { abort?.abort(); items.length = 0; change(); },
    /** Sends a question; runs what comes back, and has a failed script corrected. */
    async send(text, image = null) {
      if (abort || !text.trim()) return null;
      const mine = (abort = new AbortController());
      try {
        const scene = context();
        items.push({ role: 'user', text, sent: scene ? `${scene}\n\nThe user asks:\n${text}` : text, image });
        for (let k = 0; ; k++) {
          const item = await turn();
          if (item.state !== 'done' || !item.code || item.cut || !autoRun()) return item;
          const result = execute(item);
          if (result.ok || k >= tries || !autoFix() || mine.signal.aborted) return item;
          items.push({ role: 'user', hidden: true, text: fixRequest(result) });
        }
      } finally {
        abort = null;
        change();
      }
    },
    execute,
  };
}
