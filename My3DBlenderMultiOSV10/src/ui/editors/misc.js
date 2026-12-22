// The smaller editors: UV, Image, Text, Console, Info, Spreadsheet.
import { newId } from '../../core/doc.js';
import { runConsoleLine, runScript } from '../../core/script.js';
import { createPythonConsole, pythonRuntime, runPython } from '../../core/python.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { select } from '../widgets.js';

export { createImageEditor } from './image.js';

// ─────────────── Text editor

const SAMPLE_SCRIPT = `# Runs inside the program. bpy.ops are the same operators as the menus.
import bpy

for i in range(5):
    bpy.ops.mesh.primitive_cube_add(size=0.5, location=(i * 0.8 - 1.6, 3, 0.25 + i * 0.5))

print("Objects:", len(bpy.data.objects))
`;
import { flatNav, flatWheel } from '../flatnav.js';
const SAMPLE_JS = `// JavaScript scripts get the same bpy, with props in one object.
bpy.ops.mesh.primitive_cube_add({ size: 0.5, location: [0, 3, 0.25] });
print('Objects:', bpy.data.objects.length);
`;

export function createTextEditor(app, el, area) {
  const state = area.state ??= { textId: null };
  const gutter = h('div', { className: 'text-gutter' });
  const editor = h('textarea', { className: 'text-area', spellcheck: false, wrap: 'off', dataset: { testid: 'text-area' } });
  const root = h('div', { className: 'text-editor', dataset: { testid: 'text-editor' } }, gutter, editor);
  el.append(root);
  const current = () => app.doc.texts.find((x) => x.id === state.textId) ?? null;
  const ensure = () => {
    if (!current()) {
      if (!app.doc.texts.length) app.doc.texts.push({ id: newId('txt'), name: 'script.py', body: SAMPLE_SCRIPT });
      state.textId = app.doc.texts[0].id;
    }
  };
  const numbers = () => { const n = editor.value.split('\n').length; gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); gutter.scrollTop = editor.scrollTop; };
  editor.addEventListener('input', () => { const c = current(); if (c) c.body = editor.value; numbers(); });
  editor.addEventListener('scroll', () => { gutter.scrollTop = editor.scrollTop; });
  editor.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = editor.selectionStart;
      editor.setRangeText('  ', s, editor.selectionEnd, 'end');
      editor.dispatchEvent(new Event('input'));
    }
    if ((e.ctrlKey || e.altKey) && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); run(); }
    if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); run(); }
  });
  const run = async () => {
    const c = current();
    if (!c) return;
    const python = /\.py$/i.test(c.name);
    // CPython installed on first use, and the packages a script imports loaded, before it runs.
    if (python && app.ctx.python?.pending(c.body)) {
      app.status(t('Getting CPython ready…', 'CPython을 준비하는 중…'));
      try { await app.ctx.python.prepare(c.body); } catch (error) { app.log(String(error?.message ?? error), 'error'); app.status(String(error?.message ?? error), true); return; }
    }
    const r = python ? runPython(app.ctx, c.body) : runScript(app.ctx, c.body);
    for (const line of r.output) app.log(line, 'info');
    if (r.ok) app.log(t(`Ran ${c.name}`, `${c.name} 실행 완료`), 'report');
    else { app.log(r.error, 'error'); app.status(r.error, true); }
    app.invalidate();
  };
  const load = () => { ensure(); const c = current(); if (editor.ownerDocument.activeElement !== editor) { editor.value = c?.body ?? ''; numbers(); } };
  load();
  let pick = null;
  const syncPick = () => {
    if (!pick) return;
    pick.replaceChildren(select({ value: state.textId, options: app.doc.texts.map((x) => [x.id, x.name]), testid: 'text-pick', onChange: (v) => { state.textId = v; editor.blur(); load(); } }));
  };
  return {
    update() { load(); syncPick(); },
    header(hdr) {
      pick = h('span', {});
      hdr.append(pick,
        h('button', { type: 'button', className: 'hdr-btn', title: t('New text', '새 텍스트'), dataset: { testid: 'text-new' }, onClick: () => { const n = { id: newId('txt'), name: `script${app.doc.texts.length + 1}.py`, body: '' }; app.doc.texts.push(n); state.textId = n.id; editor.blur(); load(); syncPick(); } }, icon('new', 13), 'Py'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('New JavaScript text', '새 JavaScript 텍스트'), dataset: { testid: 'text-new-js' }, onClick: () => { const n = { id: newId('txt'), name: `script${app.doc.texts.length + 1}.js`, body: SAMPLE_JS }; app.doc.texts.push(n); state.textId = n.id; editor.blur(); load(); syncPick(); } }, icon('new', 13), 'JS'),
        h('span', { className: 'hdr-fill' }),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Run script (Ctrl+Enter)', '스크립트 실행 (Ctrl+Enter)'), dataset: { testid: 'text-run' }, onClick: run }, icon('run', 13), t('Run', '실행')));
      syncPick();
    },
    dispose() { root.remove(); },
    api: { run, setText: (body, name) => { const c = current(); if (c) { c.body = body; if (name) c.name = name; } editor.value = body; numbers(); } },
  };
}

// ─────────────── Console

export function createConsole(app, el) {
  const log = h('div', { className: 'console-log', dataset: { testid: 'console-log' } });
  const input = h('input', { spellcheck: false, dataset: { testid: 'console-input' }, placeholder: 'bpy.data.objects.length' });
  const root = h('div', { className: 'console', dataset: { testid: 'console' } }, log, h('div', { className: 'console-input' }, h('span', { style: { color: 'var(--accent)' } }, '>>>'), input));
  el.append(root);
  const add = (text, kind) => { log.append(h('div', { className: `log-line ${kind}` }, text)); log.scrollTop = log.scrollHeight; };
  add(t('Python console. Try: bpy.ops.mesh.primitive_torus_add()', 'Python 콘솔입니다. 예: bpy.ops.mesh.primitive_torus_add()'), 'report');
  let python = null;
  let pythonFor = null;
  // Made again when another runtime takes over (CPython started, or was turned off).
  const pythonConsole = () => { if (!python || pythonFor !== pythonRuntime()) { python = createPythonConsole(app.ctx); pythonFor = pythonRuntime(); } return python; };
  let language = 'PYTHON';
  const history = [];
  let index = -1;
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      const line = input.value;
      if (!line.trim()) return;
      add(`>>> ${line}`, 'input');
      history.unshift(line);
      index = -1;
      input.value = '';
      const answer = () => {
        const r = language === 'PYTHON' ? pythonConsole().run(line) : runConsoleLine(app.ctx, line);
        for (const o of r.output) add(o, 'info');
        if (!r.ok) add(r.error, 'error');
        app.ctx.history?.push(app.doc, 'Console');
        app.invalidate();
      };
      if (language === 'PYTHON' && app.ctx.python?.pending(line)) {
        add(t('Getting CPython ready…', 'CPython을 준비하는 중…'), 'report');
        app.ctx.python.prepare(line).then(answer, (error) => add(String(error?.message ?? error), 'error'));
        return;
      }
      answer();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (index < history.length - 1) input.value = history[++index];
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      index = Math.max(-1, index - 1);
      input.value = index >= 0 ? history[index] : '';
    }
  });
  return {
    update() {},
    header(hdr) { hdr.append(select({ value: language, options: [['PYTHON', 'Python'], ['JAVASCRIPT', 'JavaScript']], testid: 'console-language', onChange: (v) => { language = v; } })); },
    dispose() { root.remove(); },
  };
}

// ─────────────── Info log

export function createInfo(app, el) {
  const root = h('div', { className: 'scroll-y', dataset: { testid: 'info-log' } });
  el.append(root);
  let shown = -1;
  const update = () => {
    if (app.logLines.length === shown) return;
    shown = app.logLines.length;
    root.replaceChildren(...app.logLines.slice(-500).map((l) => h('div', { className: `log-line ${l.kind}` }, l.text)));
    root.scrollTop = root.scrollHeight;
  };
  update();
  return { update, dispose() { root.remove(); } };
}
