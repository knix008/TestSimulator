// The macro editor: the list of macros (the user's and the document's), the code with its colours,
// Run / Step / Continue / Stop, the line that runs or failed, and what the macro printed. On the
// desktop it is a window of its own (dialogwindow.js, kind "macroEditor") that asks the main window
// through bridge.js; in the browser it is a dialog that stays open beside the document.
// A document's VBA project is shown in the same editor, below the macros: its modules and procedures
// (vbaeditor.js), with breakpoints in the line numbers and the variables while a macro waits.
import { openDialog, confirmDialog, formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { call, on } from './bridge.js';
import { VbaModules, highlightVba, localsHtml, proceduresOf } from './vbaeditor.js';
import { FormDesigner, pictureForForm } from './vbadesign.js';
import * as native from '../platform/native.js';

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
  // The VBA project: `vba.at` ≥ 0 and `inVba` while one of its modules is shown.
  const vba = new VbaModules();
  vba.load(await call('vba.info').catch(() => null));
  let inVba = false;
  if (vba.open && (params.select?.startsWith?.('vba:') || !state.macros.length)) {
    const module = params.select?.slice(4).split('.')[0];
    vba.at = Math.max(0, vba.list.findIndex((m) => (module ? m.name === module : m.kind === 'module')));
    inVba = vba.list.length > 0;
  }
  const offs = [];

  const listHtml = () => state.macros.length
    ? state.macros.map((m) => `<li><button type="button" class="macro-item ${!inVba && m.id === draft.id ? 'active' : ''}" data-macro-id="${escapeHtml(m.id)}" title="${escapeHtml(`${m.name} — ${scopeLabel(m.scope)}`)}">${icon(m.scope === 'document' ? 'macroDocument' : 'macroEditor')}<span class="grow">${escapeHtml(m.name)}</span>${m.key ? `<kbd>${escapeHtml(m.key)}</kbd>` : ''}${m.disabled ? icon('macroShield') : ''}</button></li>`).join('')
    : `<li class="muted macro-empty">${escapeHtml(t('macro.none'))}</li>`;
  const statusText = () => {
    if (run.running) return run.paused ? t('macro.pausedAt', { line: run.line }) : run.vba ? t('macro.vba.running', { name: run.name }) : t('macro.runningAt', { line: run.line || 1 });
    if (result?.vba && !result.ok && !result.stopped && result.line) return t('macro.vba.errorAt', { module: result.module, line: result.line, message: result.error });
    if (result && !result.ok && !result.line && !result.stopped) return result.error;
    const bad = inVba && !result ? vba.info?.errors?.find((e) => e.module === vba.now?.name) ?? vba.info?.errors?.[0] : null;
    if (bad) return t('macro.vba.errorAt', bad);
    if (inVba && !result && vba.info?.signed) return t('macro.vba.signed');
    if (result) return result.ok ? t('macro.finished') : result.stopped ? t('macro.stopped') : t('macro.errorAt', { line: result.line || '?', message: result.error });
    return state.enabled ? '' : t('macro.docDisabled');
  };

  const body = `<div class="macro-editor">
    <div class="macro-side">
      <div class="macro-side-tools">
        <button type="button" class="small-button" data-me="new" title="${escapeHtml(t('macro.new'))}">${icon('macroNew')}<span>${escapeHtml(t('macro.new'))}</span></button>
        <button type="button" class="small-button" data-me="delete" title="${escapeHtml(t('macro.delete'))}">${icon('macroDelete')}<span>${escapeHtml(t('macro.delete'))}</span></button>
      </div>
      <ul class="macro-list" data-ml="macros"></ul>
      <div class="macro-side-head">${icon('macroVba')}<span class="grow">${escapeHtml(t('macro.vba.project'))}</span>
        <button type="button" class="icon-button small" data-me="vbaModule" title="${escapeHtml(t('macro.vba.newModule'))}" aria-label="${escapeHtml(t('macro.vba.newModule'))}">${icon('vbaModuleAdd')}</button>
        <button type="button" class="icon-button small" data-me="vbaClass" title="${escapeHtml(t('macro.vba.newClass'))}" aria-label="${escapeHtml(t('macro.vba.newClass'))}">${icon('vbaClassAdd')}</button>
        <button type="button" class="icon-button small" data-me="vbaForm" title="${escapeHtml(t('macro.vba.newForm'))}" aria-label="${escapeHtml(t('macro.vba.newForm'))}">${icon('vbaFormAdd')}</button>
        <button type="button" class="icon-button small" data-me="vbaDelete" title="${escapeHtml(t('macro.vba.deleteModule'))}" aria-label="${escapeHtml(t('macro.vba.deleteModule'))}">${icon('vbaModuleDelete')}</button>
      </div>
      <ul class="macro-list" data-ml="vba"></ul>
    </div>
    <div class="macro-main">
      <div class="macro-fields" data-for="vba" hidden>
        <label class="macro-field">${icon('tag')}<input type="text" data-vf="name" spellcheck="false" aria-label="${escapeHtml(t('macro.vba.moduleName'))}" placeholder="${escapeHtml(t('macro.vba.moduleName'))}"/></label>
        <label class="macro-field">${icon('vbaProcedure')}<select data-vf="proc" aria-label="${escapeHtml(t('macro.vba.procedure'))}"></select></label>
        <span class="macro-field macro-kind"></span>
      </div>
      <div class="macro-fields" data-for="macro">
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
        <button type="button" class="small-button" data-me="design" aria-pressed="false" title="${escapeHtml(t('macro.form.designTip'))} (F7)" hidden>${icon('vbaForm')}<span>${escapeHtml(t('macro.form.design'))}</span></button>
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
      <div class="vba-design" hidden></div>
      <div class="macro-below">
        <div class="macro-output" role="log" aria-label="${escapeHtml(t('macro.output'))}"></div>
        <div class="macro-locals" aria-label="${escapeHtml(t('macro.vba.variables'))}" hidden></div>
      </div>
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
        const here = (x) => (x.vba ? inVba && x.module?.toLowerCase() === vba.now?.name.toLowerCase() : !inVba);
        const marked = run.running ? (here(run) && (!run.vba || run.paused) ? run.line : 0) : result && !result.ok && !result.stopped ? (here(result) ? result.line : 0) : (inVba && !result && vba.errorsOf(vba.now?.name)[0]?.line) || 0;
        const breaks = inVba ? vba.breaks.get(vba.now?.name) : null;
        pre.innerHTML = `${(inVba ? highlightVba : highlight)(text.value)}<div class="ml"> </div>`;
        const lines = text.value.split('\n').length;
        gutter.innerHTML = Array.from({ length: lines }, (_, i) => `<div class="gl ${i + 1 === marked ? (run.running ? 'gl-run' : 'gl-error') : ''} ${breaks?.has(i + 1) ? 'gl-break' : ''}">${i + 1}</div>`).join('');
        const line = pre.querySelector(`.ml[data-l="${marked}"]`);
        if (line) line.classList.add(run.running ? 'ml-run' : 'ml-error');
        if (marked && marked !== paint.shown) text.scrollTop = Math.min(text.scrollTop, (marked - 1) * 20) + Math.max(0, marked * 20 + 12 - text.clientHeight - Math.min(text.scrollTop, (marked - 1) * 20));
        paint.shown = marked;
        pre.scrollTop = text.scrollTop; pre.scrollLeft = text.scrollLeft; gutter.scrollTop = text.scrollTop;
      };
      const procs = () => {
        const list = proceduresOf(vba.now?.code);
        $('[data-vf="proc"]').innerHTML = `<option value="0">${escapeHtml(t('macro.vba.declarations'))}</option>${list.map((p) => `<option value="${p.line}">${escapeHtml(p.name)}</option>`).join('')}`;
        const at = caretLine();
        $('[data-vf="proc"]').value = String(list.find((p) => at >= p.line && at <= p.end)?.line ?? 0);
      };
      const caretLine = () => text.value.slice(0, text.selectionStart).split('\n').length;
      const goTo = (line) => {
        const at = line <= 1 ? 0 : text.value.split('\n').slice(0, line - 1).join('\n').length + 1;
        text.focus();
        text.setSelectionRange(at, at);
        text.scrollTop = Math.max(0, (line - 3) * 20);
      };
      const fields = () => {
        $('[data-for="vba"]').hidden = !inVba;
        $('[data-for="macro"]').hidden = inVba;
        text.readOnly = inVba && Boolean(vba.now?.readOnly);
        if (inVba) {
          const m = vba.now;
          $('[data-vf="name"]').value = m.name;
          $('[data-vf="name"]').readOnly = !vba.removable;
          const form = vba.info?.forms?.[m.name];
          $('.macro-kind').textContent = form?.error ? t('macro.vba.formError', { message: form.error }) : form ? t('macro.vba.formControls', { n: Math.max(0, form.controls.length - 1) }) : t(`macro.vba.kind.${m.kind}`);
          $('.macro-kind').title = $('.macro-kind').textContent;
          text.value = m.code;
          text.setSelectionRange(0, 0);
          text.scrollTop = 0;
          procs();
          return;
        }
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
        $('[data-me="save"]').disabled = run.running;
        for (const id of ['vbaModule', 'vbaClass', 'vbaForm']) $(`[data-me="${id}"]`).disabled = run.running || !['word', 'sheet', 'slide'].includes(state.type) || (Boolean(vba.info) && !vba.open);
        $('[data-me="vbaDelete"]').disabled = run.running || !inVba || !vba.removable;
        const locals = run.running && run.paused ? run.locals ?? [] : [];
        $('.macro-locals').hidden = !locals.length;
        if (locals.length) $('.macro-locals').innerHTML = localsHtml(locals);
        $('.macro-output').innerHTML = (run.output ?? result?.output ?? []).map((l) => `<div>${escapeHtml(l)}</div>`).join('');
        box.dataset.running = run.running ? '1' : '';
        paint();
      };
      const drawList = () => {
        $('[data-ml="macros"]').innerHTML = listHtml();
        $('[data-ml="vba"]').innerHTML = vba.info ? vba.html(inVba) : `<li class="muted macro-empty">${escapeHtml(t('macro.vba.none'))}</li>`;
      };
      // ── the form designer takes the place of the code
      let designer = null;
      let designing = false;
      const kindsOf = async () => { designer ??= new FormDesigner($('.vba-design'), {
        kinds: await call('vba.formKinds'),
        draw: (name, design) => call('vba.formDraw', name, design),
        changed: (design) => { vba.now.design = structuredClone(design); vba.dirty = true; $('.macro-kind').textContent = t('macro.vba.formControls', { n: design.length - 1 }); result = null; $('.macro-status').textContent = statusText(); $('.macro-status').classList.remove('error'); },
        code: (control, event) => { const line = vba.handler(control, event); designing = false; fields(); drawList(); view(); goTo(line); },
        renamed: (was, name) => { vba.rename(was, name); text.value = vba.now.code; drawList(); },
        picture: async () => { const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['jpg', 'jpeg', 'gif', 'bmp', 'png', 'webp', 'svg'] }], { multiple: false }); return file ? pictureForForm(file.file ?? new File([native.fromBase64(await native.readBase64(file))], native.baseName(file.path), { type: native.pictureMime(native.baseName(file.path)) })) : null; },
        failed: (error) => failed(error),
      }); box.designer = designer; return designer; };
      /** Shows the form or its code. */
      const view = async () => {
        const design = inVba ? vba.design : null;
        $('[data-me="design"]').hidden = !design;
        $('[data-me="design"]').setAttribute('aria-pressed', String(Boolean(design) && designing));
        const on = Boolean(design) && designing;
        $('.vba-design').hidden = !on;
        $('.macro-code').hidden = on;
        if (!on) return;
        try { const d = await kindsOf(); await d.show(vba.now.name, design); d.canvas.focus({ preventScroll: true }); } catch (error) { designing = false; $('.vba-design').hidden = true; $('.macro-code').hidden = false; failed(error); }
      };
      drawList(); fields(); status(); view();

      const collect = () => ({ ...draft, name: $('[data-mf="name"]').value.trim() || t('macro.untitled'), scope: $('[data-mf="scope"]').value, key: normalizeKey($('[data-mf="key"]').value), qat: $('[data-mf="qat"]').checked, code: text.value });
      const failed = (error) => { result = { ok: false, error: String(error?.message ?? error) }; status(); };
      /** Every module goes into the project; → whether it did. */
      const saveVba = async () => {
        try {
          if (vba.dirty) { await call('vba.save', vba.edited()); vba.load(await call('vba.info')); }
          result = null;
          if (vba.at < 0) vba.at = 0;
          state = await call('macro.list');
          drawList(); fields(); status(); await view();
          return true;
        } catch (error) { failed(error); return false; }
      };
      const keepCaret = async (work) => { const at = [text.selectionStart, text.selectionEnd, text.scrollTop]; const r = await work(); text.setSelectionRange(at[0], at[1]); text.scrollTop = at[2]; paint(); return r; };
      /** Shows a module of the project. */
      const showModule = (i, line = 0) => {
        inVba = true; vba.at = i;
        designing = vba.now?.kind === 'form' && !line;
        drawList(); fields(); status(); view();
        if (line) goTo(line);
      };
      const addModule = async (kind) => {
        try {
          if (!vba.info) { await call('vba.create'); vba.load(await call('vba.info')); }
        } catch (error) { failed(error); return; }
        vba.add(kind);
        result = null;
        if (kind === 'form') vba.now.design = await call('vba.formNew', vba.now.name);
        showModule(vba.at);
        await saveVba();
        if (kind !== 'form') goTo(kind === 'class' ? 2 : 4);
      };
      const startVba = async (step) => {
        // A form is shown for a try.
        const name = vba.now?.kind === 'form' ? `${vba.now.name}.Show` : vba.target(caretLine());
        if (!name) { failed(t('macro.vba.noTarget')); return; }
        if (!(await keepCaret(saveVba))) return;
        result = null;
        call('vba.run', name, { step, breaks: vba.stops }).then((r) => {
          result = r; run = { running: false, output: r?.output ?? [] };
          // The place that failed is shown, in whichever module it is.
          const i = !r.ok && !r.stopped && r.line ? vba.list.findIndex((m) => m.name.toLowerCase() === String(r.module).toLowerCase()) : -1;
          if (i >= 0 && inVba && i !== vba.at) showModule(i); else status();
        }).catch(failed);
      };
      const save = async () => {
        if (inVba) { await keepCaret(saveVba); return null; }
        draft = await call('macro.save', collect());
        draft.scope = $('[data-mf="scope"]').value;
        dirty = false;
        state = await call('macro.list');
        drawList(); fields(); status();
        return draft;
      };
      const start = async (step) => {
        if (run.running && run.paused) { await call('macro.step'); return; }
        if (run.running) return;
        if (inVba) { await startVba(step); return; }
        result = null;
        const macro = collect();
        if (dirty || !macro.id) await save();
        const done = call('macro.run', { ...collect(), id: draft.id }, step);
        done.then((r) => { result = r; run = { running: false, output: r?.output ?? [] }; status(); }).catch((error) => { result = { ok: false, error: String(error?.message ?? error) }; status(); });
      };
      text.addEventListener('input', () => {
        if (inVba) { vba.now.code = text.value; vba.dirty = true; result = null; drawList(); procs(); } else dirty = true;
        paint();
      });
      for (const name of ['keyup', 'click']) text.addEventListener(name, () => { if (inVba) procs(); });
      $('[data-vf="name"]').addEventListener('change', (event) => { if (vba.now) { vba.now.name = event.target.value.trim() || vba.now.name; event.target.value = vba.now.name; if (vba.now.kind === 'form') vba.now.design = structuredClone(vba.design ?? vba.now.design); vba.dirty = true; drawList(); } });
      $('[data-vf="proc"]').addEventListener('change', (event) => goTo(Number(event.target.value) || 1));
      gutter.addEventListener('click', (event) => {
        const line = event.target.closest('.gl');
        if (!line || !inVba) return;
        vba.toggleBreak([...gutter.children].indexOf(line) + 1);
        call('vba.breaks', vba.stops).catch(() => {});
        paint();
      });
      text.addEventListener('scroll', () => { pre.scrollTop = text.scrollTop; pre.scrollLeft = text.scrollLeft; gutter.scrollTop = text.scrollTop; });
      text.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && !event.ctrlKey) { event.preventDefault(); document.execCommand('insertText', false, inVba ? '    ' : '  '); }
        // A new VBA line begins where the one before did.
        if (event.key === 'Enter' && inVba && !event.isComposing && !text.readOnly) { event.preventDefault(); document.execCommand('insertText', false, `\n${/^[ \t]*/.exec(text.value.slice(text.value.lastIndexOf('\n', text.selectionStart - 1) + 1))[0]}`); }
      });
      box.addEventListener('keydown', (event) => {
        if (event.key === 'F5' && !event.shiftKey) { event.preventDefault(); if (run.running && run.paused) call('macro.continue'); else start(false); }
        if (event.key === 'F5' && event.shiftKey) { event.preventDefault(); call('macro.stop'); }
        if (event.key === 'F7' && inVba && vba.design) { event.preventDefault(); $('[data-me="design"]').click(); }
        if (event.key === 'F10') { event.preventDefault(); start(true); }
        if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); }
      });
      for (const el of box.querySelectorAll('[data-mf]:not(textarea)')) el.addEventListener('change', () => { dirty = true; });
      box.addEventListener('click', async (event) => {
        const item = event.target.closest('[data-macro-id]');
        if (item) {
          if (dirty && (await confirmDialog({ title: t('macro.unsavedTitle'), message: t('macro.unsaved'), yes: t('macro.save'), no: t('confirm.dontSave'), icon: 'macroSave' })) === 'yes') await save();
          inVba = false;
          designing = false; view();
          draft = { ...(state.macros.find((m) => m.id === item.dataset.macroId) ?? draft) };
          dirty = false; result = null;
          drawList(); fields(); status();
          return;
        }
        const module = event.target.closest('[data-vba-module]');
        if (module) {
          if (!inVba && dirty && (await confirmDialog({ title: t('macro.unsavedTitle'), message: t('macro.unsaved'), yes: t('macro.save'), no: t('confirm.dontSave'), icon: 'macroSave' })) === 'yes') await save();
          dirty = false; result = null;
          showModule(Number(module.dataset.vbaModule));
          return;
        }
        const proc = event.target.closest('[data-vba-line]');
        if (proc) { if (designing) { designing = false; view(); } goTo(Number(proc.dataset.vbaLine)); procs(); return; }
        const act = event.target.closest('[data-me]')?.dataset.me;
        if (!act) return;
        if (act === 'vbaModule') { await addModule('module'); return; }
        if (act === 'vbaClass') { await addModule('class'); return; }
        if (act === 'vbaForm') { await addModule('form'); return; }
        if (act === 'design') { designing = !designing; view(); if (!designing) text.focus(); return; }
        if (act === 'vbaDelete') {
          if ((await confirmDialog({ title: t('macro.vba.deleteModule'), message: t('macro.vba.deleteConfirm', { name: vba.now.name }), yes: t('macro.delete'), danger: true, icon: 'vbaModuleDelete' })) !== 'yes') return;
          vba.remove();
          await saveVba();
          return;
        }
        if (act === 'vbaUnlock') {
          const v = await formDialog({ title: t('macro.vba.passwordTitle'), icon: 'lock', fields: [{ id: 'password', label: t('macro.vba.password'), icon: 'lock', type: 'password', value: '', autofocus: true }], note: t('macro.vba.passwordNote') });
          if (!v) return;
          if (!(await call('vba.unlock', v.password))) { failed(t('macro.vba.passwordWrong')); return; }
          vba.load(await call('vba.info'));
          if (vba.list.length) showModule(Math.max(0, vba.list.findIndex((m) => m.kind === 'module')));
          return;
        }
        if (act === 'new') { inVba = false; view(); draft = { id: '', name: t('macro.untitled'), code: `// ${t('macro.newComment')}\nawait app.msgBox(${JSON.stringify(t('macro.hello'))});\n`, scope: 'app', key: '', qat: false }; dirty = true; result = null; drawList(); fields(); status(); text.focus(); }
        if (act === 'delete' && inVba) { if (vba.removable) $('[data-me="vbaDelete"]').click(); return; }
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
      offs.push(on('macro-state', (s) => { run = s; if (s.result) { result = s.result; run = { running: false, output: s.result.output }; }
        // Where a VBA macro waits: its module is shown.
        const i = run.vba && run.paused ? vba.list.findIndex((m) => m.name.toLowerCase() === String(run.module).toLowerCase()) : -1;
        if (i >= 0 && (!inVba || i !== vba.at)) showModule(i); else status();
      }));
      offs.push(on('macros', async (s) => {
        const other = s.docId !== state.docId || s.hasVba !== state.hasVba;
        state = s;
        // Another document in front: its project.
        if (other) { vba.load(await call('vba.info').catch(() => null)); if (inVba && !vba.now) { inVba = false; fields(); } status(); }
        drawList();
      }));
      call('watch').catch(() => {});
      box.vba = vba;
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
