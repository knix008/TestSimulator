// MyConcept AI in the editor: the "Ask AI" panel (selection, blocks, an empty line), writing actions
// (continue, summarize, translate, fix, shorter / longer, tone, simplify, explain, action items,
// brainstorm, outline), AI blocks that can be regenerated, questions about the whole workspace with
// cited pages, and the panel where the user enters their own Anthropic API key.
import { AI_ACTIONS, AI_LANGUAGES, AI_TONES, actionPrompt, aiConnectionLabel, askWorkspace, complete, hasAiKey, loadAiSettings } from '../domain/ai.js';
import { findBlock } from '../domain/blocks.js';
import { markdownToBlocks, pageToMarkdown } from '../domain/markdown.js';
import { escapeHtml, markdownInline, plainText, sanitizeInline } from '../domain/richtext.js';
import { icon } from '../icons.js';
import { pageIconHtml, renderBlocks } from './blocks-render.js';
import { closeAllPopovers, openPopover } from './popover.js';

const esc = escapeHtml;
const ACTION_ICONS = { continue: 'aiWrite', summarize: 'blkQuote', translate: 'translate', fix: 'check', shorter: 'shorter', longer: 'longer', tone: 'tone', simplify: 'blkText', explain: 'explain', brainstorm: 'brainstorm', actionItems: 'checklist', outline: 'outline' };
const ON_TEXT = ['continue', 'summarize', 'translate', 'fix', 'shorter', 'longer', 'tone', 'simplify', 'explain', 'actionItems'];
const ON_EMPTY = ['brainstorm', 'outline', 'continue', 'summarize', 'actionItems'];

export class AiController {
  constructor(app) {
    this.app = app;
    this.running = new Set();
    this.aborts = new Map();
  }

  get t() { return this.app.t; }
  get ws() { return this.app.ws; }

  /** app.aiComplete(prompt, { system, maxTokens }) → Promise<string> (used by database AI autofill). */
  complete(prompt, options = {}) {
    if (!hasAiKey()) { this.openSettings(null, { reason: 'noKey' }); return Promise.reject(Object.assign(new Error('noKey'), { code: 'noKey' })); }
    return complete(prompt, { ...options, maxTokens: options.maxTokens ?? 2048 });
  }

  errorText(error) {
    const code = error?.code ?? 'api';
    return this.t(`ai.error.${code}`, null, error?.message ?? code);
  }

  previewHtml(markdown, editor) {
    const blocks = markdownToBlocks(markdown).blocks;
    const ctx = { ws: this.ws, page: { id: editor?.hostPageId ?? '', comments: [], blocks, suggestions: [] }, t: this.t, lang: this.app.lang(), settings: this.app.settings, editable: false, selection: null };
    return renderBlocks(blocks, ctx);
  }

  // ───────────────────────── the Ask AI panel

  /**
   * Opens the panel. `text`: what the actions work on (may be empty); `context`: the page; `apply`:
   * { replace(markdown), insert(markdown) } — what the result buttons do.
   */
  openPanel({ anchor = null, text = '', context = '', editor = null, apply = {} } = {}) {
    const t = this.t;
    const panel = { phase: 'choose', action: null, ask: '', result: '', error: null, language: this.app.lang() === 'ko' ? 'English' : 'Korean', tone: 'professional', sub: null, abort: null, lastPrompt: null };
    const actions = (text ? ON_TEXT : ON_EMPTY).filter((a) => AI_ACTIONS.includes(a));
    const settings = loadAiSettings();
    const model = aiConnectionLabel(settings);
    const render = () => {
      if (!hasAiKey()) return `<div class="ai-panel"><div class="ai-panel-head">${icon('aiSparkle')}<b>${esc(t('ai.title'))}</b></div><p class="ai-note">${icon('key')}<span>${esc(t('ai.needKey'))}</span></p><div class="pop-actions"><span class="grow"></span><button class="button primary small" data-pop="settings">${icon('key')}<span>${esc(t('ai.settings'))}</span></button></div></div>`;
      const head = `<div class="ai-panel-head">${icon('aiSparkle')}<b>${esc(t('ai.title'))}</b><span class="grow"></span><button class="icon-button tiny" data-pop="settings" title="${esc(t('ai.settings'))}">${icon('gear')}</button><small class="muted">${esc(model)}</small></div>`;
      const input = `<div class="ai-input"><textarea name="ask" data-focus-key="ask" rows="2" placeholder="${esc(t(text ? 'ai.askAboutText' : 'ai.askPlaceholder'))}">${esc(panel.ask)}</textarea><button class="button primary small" data-pop="send" title="${esc(t('ai.send'))} (Enter)">${icon('send')}</button></div>`;
      if (panel.phase === 'choose') {
        const list = actions.map((a) => `<button class="pop-item ai-action" data-action="${a}">${icon(ACTION_ICONS[a])}<span class="pop-label">${esc(t(`ai.action.${a}`))}</span>${a === 'translate' || a === 'tone' ? icon('chevronRight') : ''}</button>`).join('');
        const sub = panel.sub === 'translate' ? AI_LANGUAGES.map((l) => `<button class="pop-item" data-lang="${l}"><span class="pop-label">${esc(t(`ai.lang.${l}`))}</span></button>`).join('')
          : panel.sub === 'tone' ? AI_TONES.map((x) => `<button class="pop-item" data-tone="${x}"><span class="pop-label">${esc(t(`ai.tone.${x}`))}</span></button>`).join('') : '';
        return `<div class="ai-panel">${head}${input}${text ? `<div class="ai-source">${esc(text.slice(0, 160))}${text.length > 160 ? '…' : ''}</div>` : ''}<div class="pop-section">${esc(t('ai.actions'))}</div><div class="pop-scroll ai-actions">${sub ? `<button class="pop-item" data-back="1">${icon('chevronLeft')}<span class="pop-label">${esc(t('common.back'))}</span></button>${sub}` : list}</div></div>`;
      }
      const body = panel.error
        ? `<p class="ai-error">${icon('warning')}<span>${esc(panel.error)}</span></p>`
        : `<div class="ai-result">${panel.result ? this.previewHtml(panel.result, editor) : `<span class="ai-wait">${icon('aiSparkle')}<span>${esc(t('ai.thinking'))}</span></span>`}</div>`;
      const buttons = panel.phase === 'running'
        ? `<button class="button small" data-pop="stop">${icon('stopCircle')}<span>${esc(t('ai.stop'))}</span></button>`
        : `${apply.replace && panel.result ? `<button class="button primary small" data-pop="replace">${icon('replaceText')}<span>${esc(t('ai.replace'))}</span></button>` : ''}
           ${apply.insert && panel.result ? `<button class="button small${apply.replace ? '' : ' primary'}" data-pop="insert">${icon('insertBelow')}<span>${esc(t('ai.insertBelow'))}</span></button>` : ''}
           ${panel.result ? `<button class="button small" data-pop="copy">${icon('copy')}<span>${esc(t('common.copy'))}</span></button>` : ''}
           <button class="button small" data-pop="retry">${icon('regenerate')}<span>${esc(t('ai.retry'))}</span></button>
           <span class="grow"></span><button class="button small" data-pop="discard">${icon('close')}<span>${esc(t('ai.discard'))}</span></button>`;
      return `<div class="ai-panel">${head}${body}<div class="pop-actions ai-buttons">${buttons}</div>${panel.phase === 'done' ? input : ''}<p class="ai-foot">${esc(t('ai.disclaimer'))}</p></div>`;
    };
    const run = async (prompt) => {
      panel.phase = 'running';
      panel.result = '';
      panel.error = null;
      panel.lastPrompt = prompt;
      panel.abort = new AbortController();
      pop.update(render());
      try {
        let frame = 0;
        panel.result = await complete(prompt, {
          signal: panel.abort.signal,
          think: panel.action === 'brainstorm' || panel.action === 'outline' || panel.action === 'ask',
          onText: (d, soFar) => { panel.result = soFar; if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (!pop.closed) pop.update(render()); }); },
        });
        panel.phase = 'done';
      } catch (error) {
        panel.phase = 'done';
        if (error?.code !== 'aborted') panel.error = this.errorText(error);
      }
      if (!pop.closed) pop.update(render());
    };
    const start = (action, extra = {}) => {
      panel.action = action;
      run(actionPrompt(action, { text, context, language: panel.language, tone: panel.tone, ask: panel.ask, ...extra }));
    };
    const send = () => {
      const ask = pop.el.querySelector('[name="ask"]')?.value.trim() ?? '';
      if (!ask) return;
      panel.ask = ask;
      if (panel.phase === 'done' && panel.result) {
        // A follow-up refines the last answer.
        panel.action = 'ask';
        run(`${ask}\n\nRewrite this text accordingly:\n<text>\n${panel.result}\n</text>`);
      } else { panel.action = 'ask'; run(actionPrompt('ask', { text, context, ask })); }
    };
    const pop = openPopover({
      anchor, className: 'ai-pop', width: 520, focus: 'textarea', html: render(), navigable: true,
      onKey: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && e.target.matches?.('textarea') && !e.isComposing) { e.preventDefault(); send(); return true; }
        return false;
      },
      onClose: () => panel.abort?.abort(),
      onClick: (target) => {
        if (target.dataset.action) {
          const action = target.dataset.action;
          if (action === 'translate' || action === 'tone') { panel.sub = action; pop.update(render()); return; }
          start(action);
          return;
        }
        if (target.dataset.back) { panel.sub = null; pop.update(render()); return; }
        if (target.dataset.lang) { panel.language = target.dataset.lang; panel.sub = null; start('translate'); return; }
        if (target.dataset.tone) { panel.tone = target.dataset.tone; panel.sub = null; start('tone'); return; }
        switch (target.dataset.pop) {
          case 'send': send(); break;
          case 'settings': this.openSettings(target, { nested: true, onSaved: () => pop.update(render()) }); break;
          case 'stop': panel.abort?.abort(); break;
          case 'retry': if (panel.lastPrompt) run(panel.lastPrompt); else start(panel.action ?? 'continue'); break;
          case 'copy': this.app.copyText(panel.result).then(() => this.app.notify('success', t('ai.copied'))); break;
          case 'discard': pop.close(); break;
          case 'replace': pop.close(); apply.replace?.(panel.result); break;
          case 'insert': pop.close(); apply.insert?.(panel.result); break;
          default: break;
        }
      },
    });
    return pop;
  }

  /** Selected text in a field: replace it, or insert the result as blocks below. */
  openForSelection(editor, field, range, text) {
    const blockId = field.closest('.block')?.dataset.id;
    const context = pageToMarkdown(this.ws, editor.page, { language: this.app.lang(), withTitle: true, withProps: false });
    return this.openPanel({
      anchor: range.getBoundingClientRect(), text, context, editor,
      apply: {
        replace: (markdown) => {
          const blocks = markdownToBlocks(markdown).blocks;
          if (blocks.length <= 1 && field.isConnected && editor.editable) {
            const html = sanitizeInline(blocks[0]?.text ?? markdownInline(markdown.trim()));
            const selection = document.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            range.deleteContents();
            const box = document.createElement('span');
            box.innerHTML = html;
            const frag = document.createDocumentFragment();
            for (const node of [...box.childNodes]) frag.append(node);
            range.insertNode(frag);
            editor.storeField(field);
          } else this.insertBlocks(editor, blockId, blocks, { replace: true });
        },
        insert: (markdown) => this.insertBlocks(editor, blockId, markdownToBlocks(markdown).blocks),
      },
    });
  }

  /** Selected blocks (block menu, Ctrl+J). */
  openForBlocks(editor, ids, anchor) {
    const blocks = ids.map((id) => editor.find(id)?.block).filter(Boolean);
    const text = pageToMarkdown(this.ws, { ...editor.page, blocks }, { language: this.app.lang(), withTitle: false, withProps: false });
    const context = pageToMarkdown(this.ws, editor.page, { language: this.app.lang(), withTitle: true, withProps: false });
    return this.openPanel({
      anchor, text, context, editor,
      apply: {
        replace: (markdown) => this.insertBlocks(editor, ids.at(-1), markdownToBlocks(markdown).blocks, { replaceIds: ids }),
        insert: (markdown) => this.insertBlocks(editor, ids.at(-1), markdownToBlocks(markdown).blocks),
      },
    });
  }

  /** An empty line (space at its start, "/AI", Ctrl+J): write something new there. */
  openAtBlock(editor, blockId, anchor) {
    const context = pageToMarkdown(this.ws, editor.page, { language: this.app.lang(), withTitle: true, withProps: false });
    return this.openPanel({
      anchor, text: '', context, editor,
      apply: { insert: (markdown) => this.insertBlocks(editor, blockId, markdownToBlocks(markdown).blocks, { replaceEmpty: true }) },
    });
  }

  insertBlocks(editor, refId, blocks, { replace = false, replaceIds = null, replaceEmpty = false } = {}) {
    if (!blocks.length || !editor.editable) return;
    editor.edit('op.ai', (page) => {
      const at = findBlock(page.blocks, refId);
      if (!at) { page.blocks.push(...blocks); return; }
      if (replaceIds) {
        const first = findBlock(page.blocks, replaceIds[0]);
        const list = first?.list ?? at.list;
        const index = first?.index ?? at.index;
        for (const id of replaceIds) { const x = findBlock(page.blocks, id); if (x) x.list.splice(x.index, 1); }
        list.splice(Math.min(index, list.length), 0, ...blocks);
        return;
      }
      const empty = replaceEmpty && at.block.type === 'text' && !plainText(at.block.text).trim() && !at.block.children?.length;
      at.list.splice(replace || empty ? at.index : at.index + 1, replace || empty ? 1 : 0, ...blocks);
    }, { blockId: blocks.at(-1).id, field: 'text', offset: 'end' });
  }

  // ───────────────────────── AI blocks

  editBlockPrompt(editor, id, anchor) {
    const block = editor.find(id)?.block;
    if (!block) return;
    const t = this.t;
    openPopover({
      anchor, className: 'ai-pop', width: 440, focus: 'textarea',
      html: `<div class="pop-pad"><label class="pop-field"><span>${icon('aiSparkle')}${esc(t('ai.block.prompt'))}</span><textarea name="prompt" rows="4" placeholder="${esc(t('ai.block.placeholder'))}">${esc(block.props.prompt ?? '')}</textarea></label>
        <label class="pop-check"><input type="checkbox" name="usePage" ${block.props.usePage !== false ? 'checked' : ''}><span>${esc(t('ai.block.usePage'))}</span></label>
        <div class="pop-actions"><span class="grow"></span><button class="button small" data-pop="save">${icon('check')}<span>${esc(t('common.save'))}</span></button><button class="button primary small" data-pop="run">${icon('aiSparkle')}<span>${esc(t('ai.block.generate'))}</span></button></div></div>`,
      onKey: (e, pop) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); pop.el.querySelector('[data-pop="run"]').click(); return true; } return false; },
      onClick: (target, e, pop) => {
        const act = target.dataset.pop;
        if (act !== 'save' && act !== 'run') return;
        const prompt = pop.el.querySelector('textarea').value.trim();
        const usePage = pop.el.querySelector('[name="usePage"]').checked;
        pop.close();
        editor.setProps(id, { prompt, usePage });
        if (act === 'run' && prompt) this.runBlock(editor, id);
      },
    });
  }

  /** Generates (or regenerates) an AI block's content; a second press stops it. */
  async runBlock(editor, id, anchor = null) {
    const block = editor.find(id)?.block;
    if (!block) return;
    if (this.running.has(id)) { this.aborts.get(id)?.abort(); return; }
    if (!block.props.prompt) { this.editBlockPrompt(editor, id, anchor ?? editor.host.querySelector(`.block[data-id="${CSS.escape(id)}"] .ai-prompt`)); return; }
    if (!hasAiKey()) { this.openSettings(anchor, { reason: 'noKey' }); return; }
    const pageId = editor.pageId;
    const page = this.ws.page(pageId);
    const context = block.props.usePage !== false ? pageToMarkdown(this.ws, { ...page, blocks: page.blocks.filter((b) => b.id !== id) }, { language: this.app.lang(), withTitle: true, withProps: false }) : '';
    const abort = new AbortController();
    this.running.add(id);
    this.aborts.set(id, abort);
    editor.render();
    const live = () => editor.host.querySelector(`.block[data-id="${CSS.escape(id)}"] > .block-row .block-children`);
    try {
      const text = await complete(actionPrompt('ask', { ask: block.props.prompt, context }), {
        signal: abort.signal,
        onText: (d, soFar) => { const el = live(); if (el) el.innerHTML = this.previewHtml(soFar, editor); },
      });
      const blocks = markdownToBlocks(text).blocks;
      this.ws.change('op.ai', () => {
        const p = this.ws.touch(pageId);
        const at = findBlock(p.blocks, id);
        if (at) { at.block.children = blocks; at.block.props.at = Date.now(); }
      });
    } catch (error) {
      if (error?.code !== 'aborted') this.app.notify('error', this.errorText(error));
    } finally {
      this.running.delete(id);
      this.aborts.delete(id);
      if (!editor.destroyed) editor.render();
    }
  }

  // ───────────────────────── questions about the workspace

  openAsk(anchor = null) {
    const t = this.t;
    const state = { question: '', answer: '', sources: [], phase: 'idle', error: null, abort: null };
    const linkify = (html) => html.replace(/\[(\d+)\]/g, (m, n) => { const s = state.sources.find((x) => x.n === Number(n)); return s ? `<button class="ai-cite" data-pop data-open-cite="${s.pageId}" title="${esc(s.title)}">${n}</button>` : m; });
    const render = () => `<div class="ai-panel ai-ask">
      <div class="ai-panel-head">${icon('aiAsk')}<b>${esc(t('ai.askWorkspace'))}</b><span class="grow"></span><button class="icon-button tiny" data-pop="settings" title="${esc(t('ai.settings'))}">${icon('gear')}</button></div>
      ${hasAiKey() ? '' : `<p class="ai-note">${icon('key')}<span>${esc(t('ai.needKey'))}</span></p>`}
      <div class="ai-input"><textarea name="q" data-focus-key="q" rows="2" placeholder="${esc(t('ai.askWorkspaceHint'))}">${esc(state.question)}</textarea><button class="button primary small" data-pop="ask" ${hasAiKey() ? '' : 'disabled'}>${icon(state.phase === 'running' ? 'stopCircle' : 'send')}</button></div>
      ${state.error ? `<p class="ai-error">${icon('warning')}<span>${esc(state.error)}</span></p>` : ''}
      ${state.answer || state.phase === 'running' ? `<div class="ai-result">${state.answer ? linkify(this.previewHtml(state.answer)) : `<span class="ai-wait">${icon('aiSparkle')}<span>${esc(t('ai.searching'))}</span></span>`}</div>` : `<p class="muted small">${esc(t('ai.askWorkspaceNote'))}</p>`}
      ${state.sources.length ? `<div class="pop-section">${esc(t('ai.sources'))}</div><div class="ai-sources">${state.sources.map((s) => `<button class="pop-item" data-open-cite="${s.pageId}"><span class="ai-cite">${s.n}</span>${pageIconHtml(this.ws.page(s.pageId), { ws: this.ws }, 'pop-page-icon')}<span class="pop-label">${esc(s.title)}</span></button>`).join('')}</div>` : ''}
      <p class="ai-foot">${esc(t('ai.disclaimer'))}</p></div>`;
    const ask = async () => {
      if (state.phase === 'running') { state.abort?.abort(); return; }
      state.question = pop.el.querySelector('[name="q"]').value.trim();
      if (!state.question) return;
      state.phase = 'running';
      state.answer = '';
      state.sources = [];
      state.error = null;
      state.abort = new AbortController();
      pop.update(render());
      try {
        const result = await askWorkspace(this.ws, state.question, { untitled: t('common.untitled'), signal: state.abort.signal, onText: (d, soFar) => { state.answer = soFar; if (!pop.closed) pop.update(render()); } });
        state.answer = result.answer;
        state.sources = result.sources;
      } catch (error) { if (error?.code !== 'aborted') state.error = this.errorText(error); }
      state.phase = 'idle';
      if (!pop.closed) pop.update(render());
    };
    const pop = openPopover({
      anchor, placement: anchor ? 'below' : 'center', className: 'ai-pop', width: 560, focus: 'textarea', html: render(),
      onKey: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches?.('textarea')) { e.preventDefault(); ask(); return true; } return false; },
      onClose: () => state.abort?.abort(),
      onClick: (target) => {
        if (target.dataset.openCite) { closeAllPopovers(); this.app.openPage(target.dataset.openCite); return; }
        if (target.dataset.pop === 'ask') ask();
        if (target.dataset.pop === 'settings') this.openSettings(target, { nested: true, onSaved: () => pop.update(render()) });
      },
    });
    return pop;
  }

  // ───────────────────────── settings: Settings › AI (the settings window)

  openSettings() {
    this.app.openSettings('ai');
    return null;
  }
}
