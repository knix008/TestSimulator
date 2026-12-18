// The macro editor: the list of macros (the user's and the document's), the code with its colours,
// Run / Step / Continue / Stop, the line that runs or failed, and what the macro printed. On the
// desktop it is a window of its own (dialogwindow.js, kind "macroEditor") that asks the main window
// through bridge.js; in the browser it is a dialog that stays open beside the document.
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { call, on } from './bridge.js';

const KEYWORDS = new Set(['await', 'async', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'delete', 'do', 'else', 'false', 'finally', 'for', 'function', 'if', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while']);
const MODEL = new Set(['app', 'doc', 'selection', 'sheet', 'slides', 'pdf', 'print', 'console']);

/** The code as coloured HTML, one <div> per line (comments, strings, numbers, keywords, the object model). */
export function highlight(code) {
  const out = [];
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\.|[^`\\])*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\n)|([^\w\s'"`/]+|\/|\s+)/g;
  let line = '';
  const push = (cls, text) => {
    const parts = text.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) { out.push(line); line = ''; }
      if (part) line += cls ? `<span class="${cls}">${escapeHtml(part)}</span>` : escapeHtml(part);
    });
  };
  for (const m of String(code).matchAll(re)) {
    if (m[1]) push('tk-comment', m[1]);
    else if (m[2]) push('tk-string', m[2]);
    else if (m[3]) push('tk-number', m[3]);
    else if (m[4]) push(KEYWORDS.has(m[4]) ? 'tk-keyword' : MODEL.has(m[4]) ? 'tk-model' : '', m[4]);
    else if (m[5]) push('', '\n');
    else push('', m[6]);
  }
  out.push(line);
  return out.map((l, i) => `<div class="ml" data-l="${i + 1}">${l || ' '}</div>`).join('');
}

const scopeLabel = (scope) => t(scope === 'document' ? 'macro.scope.document' : 'macro.scope.app');

/** Draws the editor (in its window or over the page) and keeps it until closed. */
export async function renderMacroEditor(params = {}) {
  let state = await call('macro.list');
  let selected = state.macros.find((m) => m.id === params.select) ?? state.macros[0] ?? null;
  let draft = selected ? { ...selected } : { id: '', name: t('macro.untitled'), code: '', scope: 'app', key: '', qat: false };
  let run = await call('macro.state');
  let result = null;
  let dirty = false;
  const offs = [];

  const listHtml = () => state.macros.length
    ? state.macros.map((m) => `<li><button type="button" class="macro-item ${m.id === draft.id ? 'active' : ''}" data-macro-id="${escapeHtml(m.id)}" title="${escapeHtml(`${m.name} — ${scopeLabel(m.scope)}`)}">${icon(m.scope === 'document' ? 'macroDocument' : 'macroEditor')}<span class="grow">${escapeHtml(m.name)}</span>${m.key ? `<kbd>${escapeHtml(m.key)}</kbd>` : ''}${m.disabled ? icon('macroShield') : ''}</button></li>`).join('')
    : `<li class="muted macro-empty">${escapeHtml(t('macro.none'))}</li>`;
  const statusText = () => {
    if (run.running) return run.paused ? t('macro.pausedAt', { line: run.line }) : t('macro.runningAt', { line: run.line || 1 });
    if (result) return result.ok ? t('macro.finished') : result.stopped ? t('macro.stopped') : t('macro.errorAt', { line: result.line || '?', message: result.error });
    return state.enabled ? '' : t('macro.docDisabled');
  };

  const body = `<div class="macro-editor">
    <div class="macro-side">
      <div class="macro-side-tools">
        <button type="button" class="small-button" data-me="new" title="${escapeHtml(t('macro.new'))}">${icon('macroNew')}<span>${escapeHtml(t('macro.new'))}</span></button>
        <button type="button" class="small-button" data-me="delete" title="${escapeHtml(t('macro.delete'))}">${icon('macroDelete')}<span>${escapeHtml(t('macro.delete'))}</span></button>
      </div>
      <ul class="macro-list"></ul>
    </div>
    <div class="macro-main">
      <div class="macro-fields">
        <label class="macro-field">${icon('tag')}<input type="text" data-mf="name" aria-label="${escapeHtml(t('macro.name'))}" placeholder="${escapeHtml(t('macro.name'))}"/></label>
        <label class="macro-field">${icon('macroDocument')}<select data-mf="scope" aria-label="${escapeHtml(t('macro.keepIn'))}"><option value="app">${escapeHtml(t('macro.scope.app'))}</option><option value="document">${escapeHtml(t('macro.scope.document'))}</option></select></label>
        <label class="macro-field" title="${escapeHtml(t('macro.keyTip'))}">${icon('keyboard')}<input type="text" data-mf="key" aria-label="${escapeHtml(t('macro.key'))}" placeholder="${escapeHtml(t('macro.keyPlaceholder'))}"/></label>
        <label class="macro-field check-row" title="${escapeHtml(t('macro.qatTip'))}"><input type="checkbox" data-mf="qat"/><span>${escapeHtml(t('macro.qat'))}</span></label>
      </div>
      <div class="macro-toolbar">
        <button type="button" class="small-button" data-me="save" title="${escapeHtml(t('macro.save'))} (Ctrl+S)">${icon('macroSave')}<span>${escapeHtml(t('macro.save'))}</span></button>
        <button type="button" class="small-button" data-me="run" title="${escapeHtml(t('macro.runIt'))} (F5)">${icon('macroRun')}<span>${escapeHtml(t('macro.runIt'))}</span></button>
        <button type="button" class="small-button" data-me="step" title="${escapeHtml(t('macro.step'))} (F10)">${icon('macroStep')}<span>${escapeHtml(t('macro.step'))}</span></button>
        <button type="button" class="small-button" data-me="continue" title="${escapeHtml(t('macro.continue'))}">${icon('macroContinue')}<span>${escapeHtml(t('macro.continue'))}</span></button>
        <button type="button" class="small-button" data-me="stop" title="${escapeHtml(t('macro.stop'))} (Shift+F5)">${icon('macroStop')}<span>${escapeHtml(t('macro.stop'))}</span></button>
        <span class="grow"></span>
        <span class="macro-status" role="status"></span>
      </div>
      <div class="macro-code">
        <div class="macro-gutter" aria-hidden="true"></div>
        <div class="macro-area">
          <pre class="macro-highlight" aria-hidden="true"></pre>
          <textarea class="macro-text" data-mf="code" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('macro.code'))}"></textarea>
        </div>
      </div>
      <div class="macro-output" role="log" aria-label="${escapeHtml(t('macro.output'))}"></div>
    </div>
  </div>`;

  await openDialog({
    id: 'macroEditor', title: t('cmd.macro.editor'), icon: 'macroEditor', width: 980, height: 640, className: 'macro-editor-dialog', modeless: true, body,
    buttons: [{ id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const $ = (sel) => box.querySelector(sel);
      const text = $('.macro-text');
      const pre = $('.macro-highlight');
      const gutter = $('.macro-gutter');
      const paint = () => {
        const marked = run.running ? run.line : result && !result.ok && !result.stopped ? result.line : 0;
        pre.innerHTML = `${highlight(text.value)}<div class="ml"> </div>`;
        const lines = text.value.split('\n').length;
        gutter.innerHTML = Array.from({ length: lines }, (_, i) => `<div class="gl ${i + 1 === marked ? (run.running ? 'gl-run' : 'gl-error') : ''}">${i + 1}</div>`).join('');
        const line = pre.querySelector(`.ml[data-l="${marked}"]`);
        if (line) line.classList.add(run.running ? 'ml-run' : 'ml-error');
        pre.scrollTop = text.scrollTop; pre.scrollLeft = text.scrollLeft; gutter.scrollTop = text.scrollTop;
      };
      const fields = () => {
        $('[data-mf="name"]').value = draft.name ?? '';
        $('[data-mf="scope"]').value = draft.scope === 'document' ? 'document' : 'app';
        $('[data-mf="scope"] option[value="document"]').disabled = !state.docName;
        $('[data-mf="key"]').value = draft.key ?? '';
        $('[data-mf="qat"]').checked = Boolean(draft.qat);
        text.value = draft.code ?? '';
      };
      const status = () => {
        $('.macro-status').textContent = statusText();
        $('.macro-status').classList.toggle('error', Boolean(result && !result.ok && !result.stopped));
        $('[data-me="stop"]').disabled = !run.running;
        $('[data-me="continue"]').disabled = !run.running || !run.paused;
        $('[data-me="run"]').disabled = run.running;
        $('[data-me="step"]').disabled = run.running && !run.paused;
        $('.macro-output').innerHTML = (run.output ?? result?.output ?? []).map((l) => `<div>${escapeHtml(l)}</div>`).join('');
        box.dataset.running = run.running ? '1' : '';
        paint();
      };
      const drawList = () => { $('.macro-list').innerHTML = listHtml(); };
      drawList(); fields(); status();

      const collect = () => ({ ...draft, name: $('[data-mf="name"]').value.trim() || t('macro.untitled'), scope: $('[data-mf="scope"]').value, key: normalizeKey($('[data-mf="key"]').value), qat: $('[data-mf="qat"]').checked, code: text.value });
      const save = async () => {
        draft = await call('macro.save', collect());
        draft.scope = $('[data-mf="scope"]').value;
        dirty = false;
        state = await call('macro.list');
        drawList(); fields(); status();
        return draft;
      };
      const start = async (step) => {
        if (run.running && run.paused) { await call('macro.step'); return; }
        result = null;
        const macro = collect();
        if (dirty || !macro.id) await save();
        const done = call('macro.run', { ...collect(), id: draft.id }, step);
        done.then((r) => { result = r; run = { running: false, output: r?.output ?? [] }; status(); }).catch((error) => { result = { ok: false, error: String(error?.message ?? error) }; status(); });
      };
      text.addEventListener('input', () => { dirty = true; paint(); });
      text.addEventListener('scroll', () => { pre.scrollTop = text.scrollTop; pre.scrollLeft = text.scrollLeft; gutter.scrollTop = text.scrollTop; });
      text.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && !event.ctrlKey) { event.preventDefault(); document.execCommand('insertText', false, '  '); }
      });
      box.addEventListener('keydown', (event) => {
        if (event.key === 'F5' && !event.shiftKey) { event.preventDefault(); start(false); }
        if (event.key === 'F5' && event.shiftKey) { event.preventDefault(); call('macro.stop'); }
        if (event.key === 'F10') { event.preventDefault(); start(true); }
        if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); }
      });
      for (const el of box.querySelectorAll('[data-mf]:not(textarea)')) el.addEventListener('change', () => { dirty = true; });
      box.addEventListener('click', async (event) => {
        const item = event.target.closest('[data-macro-id]');
        if (item) {
          if (dirty && (await confirmDialog({ title: t('macro.unsavedTitle'), message: t('macro.unsaved'), yes: t('macro.save'), no: t('confirm.dontSave'), icon: 'macroSave' })) === 'yes') await save();
          draft = { ...(state.macros.find((m) => m.id === item.dataset.macroId) ?? draft) };
          dirty = false; result = null;
          drawList(); fields(); status();
          return;
        }
        const act = event.target.closest('[data-me]')?.dataset.me;
        if (!act) return;
        if (act === 'new') { draft = { id: '', name: t('macro.untitled'), code: `// ${t('macro.newComment')}\nawait app.msgBox(${JSON.stringify(t('macro.hello'))});\n`, scope: 'app', key: '', qat: false }; dirty = true; result = null; drawList(); fields(); status(); text.focus(); }
        if (act === 'delete' && draft.id) {
          if ((await confirmDialog({ title: t('macro.delete'), message: t('macro.deleteConfirm', { name: draft.name }), yes: t('macro.delete'), danger: true, icon: 'macroDelete' })) !== 'yes') return;
          await call('macro.remove', draft.id);
          state = await call('macro.list');
          draft = state.macros[0] ? { ...state.macros[0] } : { id: '', name: t('macro.untitled'), code: '', scope: 'app' };
          dirty = false; drawList(); fields(); status();
        }
        if (act === 'save') save();
        if (act === 'run') start(false);
        if (act === 'step') start(true);
        if (act === 'continue') call('macro.continue');
        if (act === 'stop') call('macro.stop');
      });
      offs.push(on('macro-state', (s) => { run = s; if (s.result) { result = s.result; run = { running: false, output: s.result.output }; } status(); }));
      offs.push(on('macros', (s) => { state = s; drawList(); }));
      call('watch').catch(() => {});
      requestAnimationFrame(() => text.focus());
    },
  });
  for (const off of offs) off();
  return 'close';
}

/** "ctrl+shift+m" → "Ctrl+Shift+M" (the app's key names). */
export function normalizeKey(text) {
  const parts = String(text ?? '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const mods = [];
  let key = '';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control' || l === 'cmd') mods.push('Ctrl');
    else if (l === 'shift') mods.push('Shift');
    else if (l === 'alt' || l === 'option') mods.push('Alt');
    else key = p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  }
  const order = ['Ctrl', 'Shift', 'Alt'].filter((m) => mods.includes(m));
  return key ? [...order, key].join('+') : '';
}
