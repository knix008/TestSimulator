// Cursor, Claude and other AI programs draw in this window. They speak with src-tauri/src/mcp.rs,
// which hands what they ask to `answer`; here is what each of their tools does, and the tab of the
// settings in which they are let in.
import { ask } from '../engine.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, button, say } from '../ui.js';
import { desktop, invoke } from '../desktop.js';
import { toModel, toDrawing } from '../convert.js';
import { drawingPrompt, modelPrompt, drawingNow, modelNow, build, lookUp } from './design.js';

const no = (text) => { throw new Error(text); };
const list = (a) => (Array.isArray(a.lines) ? a.lines : String(a.lines ?? '').split('\n')).map((l) => String(l).trim()).filter(Boolean);

/** What is on show: a drawing or a model, not the start page. */
const work = (app) => { if (app.view === 'start') app.show(app.workView()); return app.view === 'model' ? app.solid : null; };
const drawingOnShow = (app) => { if (work(app)) no('A 3D model is on show. Call new with kind "drawing", or show with the id of a drawing.'); };
async function modelOnShow(app) {
  const m = work(app);
  if (!m?.now) no('A 2D drawing is on show. Call new with kind "model", or show with the id of a model.');
  if (m.sketch !== null) { m.stop(true); await m.act('sketch.finish', {}, true); }
  return m;
}
function documents(app) {
  const { solid, state } = app;
  const one = (id, kind, name, changed, file, shown) => ({ id, kind, name, unsaved_changes: Boolean(changed), has_file: Boolean(file), on_show: shown });
  return [...state.tabs.filter((t) => !t.block).map((t) => one(`d${t.id}`, 'drawing', app.title(t), t.changed, app.paths.get(t.id), app.view !== 'model' && t.id === state.tab)),
    ...solid.docs.map((d) => one(`m${d.id}`, 'model', solid.title(d), d.state?.changed, d.path, app.view === 'model' && d === solid.now))];
}
const now = async (app) => `Open: ${JSON.stringify(documents(app))}\n${app.view === 'model' ? await modelNow(app.solid) : drawingNow()}`;

/** The canvas on show as PNG, not wider than an AI looks at. */
function picture(app, all) {
  const solid = work(app);
  const v = solid ? solid.view : app.view2d;
  const from = solid ? { ...v.cam } : { ...v.at };
  if (all) v.fit();
  if (solid) v.paintNow(); else v.now();
  const k = Math.min(1, 1400 / v.canvas.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((solid ? v.canvas : v.g.canvas).width * k));
  c.height = Math.max(1, Math.round((solid ? v.canvas : v.g.canvas).height * k));
  c.getContext('2d').drawImage(solid ? v.canvas : v.g.canvas, 0, 0, c.width, c.height);
  // The user's own view comes back.
  if (all) { if (solid) Object.assign(v.cam, from); else v.at = from; v.draw(); }
  return c.toDataURL('image/png').split(',')[1];
}

const TOOLS = {
  async help(app, { topic = '' }) {
    if (topic === 'drawing') return drawingPrompt(true);
    await app.solid.ready();
    if (topic === 'model') return modelPrompt(app.solid, true);
    return app.solid.commands[topic]?.about ?? no('There is no such topic: "drawing", "model" or the name of a 3D command.');
  },
  look: (app) => { work(app); return now(app); },
  picture: (app, { all = true }) => ({ image: picture(app, all) }),
  async new(app, { kind }) {
    if (kind === 'model') { if (!(await app.solid.fresh())) no('The model could not be made.'); } else if (kind === 'drawing') { ask('new', {}); app.opened(); } else no('kind is "drawing" or "model".');
    return now(app);
  },
  async show(app, { id }) {
    if (!documents(app).some((d) => d.id === id)) no(`There is no ${id}. Call look for what is open.`);
    if (id[0] === 'm') await app.solid.go(Number(id.slice(1))); else await app.run(`doc-${id.slice(1)}`);
    return now(app);
  },
  draw(app, a) {
    drawingOnShow(app);
    const lines = list(a);
    const empty = !app.state.count;
    let r;
    try { r = ask('design', { lines }); } catch (e) {
      const n = /\d+/.exec(e.message);
      no(`Nothing was changed. ${e.message}${n && lines[n - 1] ? `\nThe line: ${lines[n - 1].slice(0, 300)}` : ''}`);
    }
    app.refresh(true);
    if (empty || r.new.length > 3) app.view2d.fit();
    return `Done: ${r.new.length} new entities${r.new.length ? ` (${r.new.slice(0, 60).join(' ')}${r.new.length > 60 ? ' …' : ''})` : ''}, ${r.gone} deleted.`;
  },
  async model(app, a) {
    const m = await modelOnShow(app);
    const empty = !m.state.features.length;
    const had = new Set(m.state.features.map((f) => f.id));
    let r;
    try { r = await build(m, list(a)); } catch (e) { no(`Nothing was changed. ${e.message}`); }
    if (empty) { m.view.turn('home'); m.view.fit(); }
    return `Done: ${r.count} commands. New: ${m.state.features.filter((f) => !had.has(f.id)).map((f) => `${f.name} (${f.kind})`).join(', ') || 'nothing'}. Bodies: ${m.state.bodies.map((b) => b.name).join(', ') || 'none'}.`;
  },
  async measure(app, a) { return lookUp(await modelOnShow(app), list(a)); },
  async convert(app, a) {
    if (a.to === '3d') { drawingOnShow(app); if (!(await toModel(app, { how: a.how ?? (a.height || a.wall || a.angle || a.upright ? 'solid' : 'best'), high: a.height, wall: a.wall, angle: a.angle ?? 360, plane: a.upright ? 'XZ' : 'XY' }))) no(`No solid was made: ${app.log.at(-1)?.text ?? ''}`); } else if (a.to === '2d') { await modelOnShow(app); if (!(await toDrawing(app, { what: a.views ?? 'all', first: '', hidden: true, sizes: true, frame: true }))) no('There is nothing to draw.'); } else no('to is "3d" or "2d".');
    return now(app);
  },
  async undo(app) {
    const m = work(app);
    if (!(m ? m.state?.undo : app.state.undo)) no('There is nothing to take back.');
    if (m) await m.act('edit.undo', {}, true); else app.do(() => ask('undo'));
    return 'Taken back.';
  },
  async save(app) {
    const m = work(app);
    const path = m ? m.now?.path : app.paths.get(app.state.tab);
    // Which file is written is for the user to say, once.
    if (!path || !m && !/\.(mdc|dxf)$/i.test(path)) no('This has no file yet. Ask the user to save it once with Ctrl+S in MyDraftCAD.');
    if (!(await (m ? m.save() : app.keepFile()))) no('It could not be saved.');
    return 'Saved.';
  },
};
const SAID = { new: ['새로 엽니다', 'opens a new one'], draw: ['그렸습니다', 'has drawn'], model: ['모델을 바꿨습니다', 'has changed the model'], convert: ['변환했습니다', 'has converted'], undo: ['되돌렸습니다', 'has taken a step back'], save: ['저장했습니다', 'has saved'] };

/** One after another: a second question waits for the first. */
let last = Promise.resolve();
export function answer(app, tool, args) {
  const go = async () => {
    if (!Object.hasOwn(TOOLS, tool)) return { text: 'There is no such tool', bad: true };
    // A window that asks the user something must not have its ground taken away.
    if (document.querySelector('.dialog')) return { text: 'A dialog is open in MyDraftCAD. Ask the user to close it, then try again.', bad: true };
    try {
      const r = await TOOLS[tool](app, args ?? {});
      if (SAID[tool]) app.tell(L(`연결된 AI가 ${SAID[tool][0]}`, `The connected AI ${SAID[tool][1]}`));
      return typeof r === 'string' ? { text: r } : r;
    } catch (e) { return { text: String(e?.message ?? e), bad: true }; }
  };
  const mine = last.then(go);
  last = mine;
  return mine;
}

/** Lets them in, or no longer, as the settings say. */
export async function apply(app) {
  if (!desktop) return;
  try { await invoke('link_set', { on: Boolean(app.s.link) }); } catch (e) { say(L(`AI 프로그램의 연결을 열지 못했습니다: ${e.message ?? e}`, `Other AI programs cannot be let in: ${e.message ?? e}`), true); }
}
export async function start(app) {
  if (!desktop) return;
  await window.__TAURI__.event.listen('tool-asked', async ({ payload: { id, tool, args } }) => invoke('link_answer', { id, answer: await answer(app, tool, args) }));
  await apply(app);
}

// ───────────── the settings

/** `patch`: the settings being changed. */
export function links(patch, about = null) {
  let told = '';
  const NAMES = { cursor: 'Cursor', claude: 'Claude Desktop' };
  const html = () => {
    if (!desktop && !about) return `<p class="note">${icon('info')}<span>${L('설치한 데스크톱 프로그램에서만 연결할 수 있습니다.', 'Only the installed desktop program can be connected.')}</span></p>`;
    const line = (g, words, inside) => `<label class="set">${icon(g)}<span>${words}</span>${inside}</label>`;
    const entry = (k, g) => `<div class="set">${icon(g)}<span>${NAMES[k]} <small class="${about?.[k] ? 'good' : ''}">${about?.[k] ? L('등록됨', 'registered') : L('등록되지 않음', 'not registered')}</small></span>${about?.[k] ? button('', 'trash', L('등록 지우기', 'Remove'), { cls: `link-off-${k}` }) : button('', 'plus', L('등록하기', 'Register'), { cls: `link-on-${k}` })}</div>`;
    return `<div class="link-pane">${line('ai', L('Cursor와 Claude가 여기에서 그리게 하기', 'Let Cursor and Claude draw here'), `<input type="checkbox" class="switch" data-set="link" ${patch.link ? 'checked' : ''}>`)}
      ${entry('cursor', 'select')}${entry('claude', 'brain')}
      <div class="set">${icon('commandline')}<span>Claude Code</span>${button('', 'copy', L('명령 복사', 'Copy the command'), { cls: 'link-copy-code' })}</div>
      <pre>${esc(about?.code ?? '')}</pre>
      <div class="set">${icon('options')}<span>${L('다른 AI 프로그램 (MCP)', 'Other AI programs (MCP)')}</span>${button('', 'copy', L('설정 복사', 'Copy the entry'), { cls: 'link-copy-json' })}</div>
      <p class="result" role="status">${esc(told)}</p>
      <p class="note">${icon('info')}<span>${L('등록한 다음 그 프로그램을 다시 시작하세요. MyDraftCAD가 열려 있고 위의 스위치가 켜져 있을 때만, 이 컴퓨터 안에서만 연결됩니다. 연결된 AI는 열린 도면과 모델을 보고 바꿀 수 있지만, 파일을 열거나 새 위치에 저장하지는 못합니다.', 'After registering, start that program again. They connect only on this computer, and only while MyDraftCAD is open and the switch above is on. A connected AI sees and changes what is open; it cannot open files or save to new places.')}</span></p></div>`;
  };
  const load = async () => { if (desktop) about = await invoke('link_about'); };
  /** Answers true when the pane has to be drawn again. */
  const click = async (b) => {
    const [, what, which] = /link-(on|off|copy)-(\w+)/.exec(b.className) ?? [];
    if (!what) return false;
    try {
      if (what === 'copy') { await navigator.clipboard.writeText(about[which]); told = L('복사했습니다.', 'Copied.'); } else { await invoke('link_enter', { which, on: what === 'on' }); await load(); told = what === 'on' ? L(`${NAMES[which]}에 등록했습니다. ${NAMES[which]}를 다시 시작하세요.`, `Registered with ${NAMES[which]}. Start ${NAMES[which]} again.`) : L(`${NAMES[which]}에서 지웠습니다.`, `Removed from ${NAMES[which]}.`); }
    } catch (e) { told = L(`되지 않았습니다: ${e.message ?? e}`, `That did not work: ${e.message ?? e}`); }
    return true;
  };
  return { html, load, click };
}
