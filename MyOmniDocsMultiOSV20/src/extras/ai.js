// The AI assistant: a model server the user connects in Settings → AI connection (a local model
// server with its own chat API, or any server with the common chat-completions API). On the desktop
// the request goes from the program (src-tauri/src/ai.rs), which keeps the key; in the browser the
// page asks the server itself (the server must allow it). The answer streams into the assistant panel
// as a preview; Insert / Replace puts it in the document as one undo step.
import { H, desktop, invoke, typeOf, core, uid } from './host.js';
import { tauriApi } from '../platform/tauriapi.js';
import { toBase64 } from '../platform/native.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { parseRange, cellName, rangeName } from '../sheet/refs.js';
import { plainText } from '../slide/render.js';
import { insertDrawing, pickedWords } from '../diagram/embed.js';
import { drawingOf } from '../diagram/makerdialog.js';
import { MAKERS, exampleText } from '../diagram/makers.js';
import { shapeRows } from '../diagram/files.js';

const KEY_STORE = 'myomnidocs.aiKey';

export function provider() {
  const s = H.settings();
  return { kind: s.aiKind === 'compatible' ? 'compatible' : 'local', url: String(s.aiUrl || '').trim(), model: String(s.aiModel || '').trim() };
}
export const configured = () => { const p = provider(); return Boolean(p.url && p.model); };

/** The browser keeps the key in this browser's storage; the desktop program keeps it in the credential store. */
export async function setKey(key) {
  if (desktop) await invoke('secret_set', { name: 'ai/key', secret: key ?? '' });
  else try { if (key) globalThis.localStorage?.setItem(KEY_STORE, key); else globalThis.localStorage?.removeItem(KEY_STORE); } catch { /* private mode */ }
}
export async function hasKey() {
  if (desktop) return invoke('secret_has', { name: 'ai/key' }).catch(() => false);
  return Boolean(globalThis.localStorage?.getItem(KEY_STORE));
}
const browserKey = () => globalThis.localStorage?.getItem(KEY_STORE) ?? '';

const base = (url) => String(url).trim().replace(/\/+$/, '').replace(/\/v1$/, '');

async function failure(response) {
  let detail = '';
  try { const v = await response.json(); detail = v?.error?.message ?? v?.error ?? ''; } catch { /* not JSON */ }
  return new Error(t('ai.serverError', { status: response.status, detail: detail || response.statusText }));
}

/** The models the server offers (a list of names). */
export async function listModels(p = provider()) {
  if (!p.url) throw new Error(t('ai.noServer'));
  if (desktop) return invoke('ai_models', { provider: { ...p, key: '' } });
  const headers = browserKey() ? { Authorization: `Bearer ${browserKey()}` } : {};
  let response;
  try { response = await fetch(`${base(p.url)}${p.kind === 'local' ? '/api/tags' : '/v1/models'}`, { headers }); } catch (error) { throw new Error(t('ai.unreachable', { message: String(error?.message ?? error) })); }
  if (!response.ok) throw await failure(response);
  const v = await response.json();
  const list = (p.kind === 'local' ? v.models : v.data) ?? [];
  return [...new Set(list.map((m) => m.name ?? m.id ?? m.model).filter(Boolean))].sort();
}

let chunkListener = null;
const streams = new Map();

/** Sends the conversation; `onText(piece)` as the answer arrives. Returns { promise, cancel }. */
export function chat(messages, onText) {
  const p = provider();
  if (!p.url || !p.model) return { promise: Promise.reject(new Error(t('ai.notConfigured'))), cancel: () => {} };
  const id = uid();
  if (desktop) {
    const promise = (async () => {
      chunkListener ??= tauriApi('event').then(({ listen }) => listen('ai-chunk', (event) => streams.get(event.payload?.id)?.(event.payload?.text ?? '')));
      await chunkListener;
      streams.set(id, onText);
      try { return await invoke('ai_chat', { id, provider: { ...p, key: '' }, messages }); } finally { streams.delete(id); }
    })();
    return { promise, cancel: () => invoke('ai_cancel', { id }).catch(() => {}) };
  }
  const controller = new AbortController();
  const promise = (async () => {
    const headers = { 'Content-Type': 'application/json', ...(browserKey() ? { Authorization: `Bearer ${browserKey()}` } : {}) };
    let response;
    try {
      response = await fetch(`${base(p.url)}${p.kind === 'local' ? '/api/chat' : '/v1/chat/completions'}`, { method: 'POST', headers, body: JSON.stringify({ model: p.model, messages, stream: true }), signal: controller.signal });
    } catch (error) {
      if (error?.name === 'AbortError') return '';
      throw new Error(t('ai.unreachable', { message: String(error?.message ?? error) }));
    }
    if (!response.ok) throw await failure(response);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';
    const take = (line) => {
      const text = line.trim();
      const data = p.kind === 'local' ? text : text.startsWith('data:') ? text.slice(5).trim() : '';
      if (!data || data === '[DONE]') return;
      let v;
      try { v = JSON.parse(data); } catch { return; }
      if (v.error) throw new Error(t('ai.serverError', { status: response.status, detail: v.error.message ?? v.error }));
      const piece = p.kind === 'local' ? v.message?.content : v.choices?.[0]?.delta?.content ?? v.choices?.[0]?.message?.content;
      if (piece) { answer += piece; onText(piece); }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) take(line);
      }
      if (buffer) take(buffer);
    } catch (error) {
      if (error?.name !== 'AbortError') throw error;
    }
    return answer;
  })();
  return { promise, cancel: () => controller.abort() };
}

// ───────────────────────── what the assistant can do

const SYSTEM = (task, extra = '') => ({ role: 'system', content: `[task:${task}] ${t('ai.system')} ${extra}`.trim() });
const user = (content) => ({ role: 'user', content });
const lang = () => (H.settings().language === 'en' ? 'English' : 'Korean');

/** The selected text in the word processor (or the paragraph at the caret). */
function wordSelection() {
  const v = H.view();
  if (!v) return { text: '', range: null };
  const sel = getSelection();
  let range = sel.rangeCount && v.body.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : H.lastRange?.()?.cloneRange?.() ?? null;
  if (range && !v.body.contains(range.startContainer)) range = null;
  return { text: range ? range.toString() : '', range };
}
function caretParagraph() {
  const { range } = wordSelection();
  const v = H.view();
  let node = range?.startContainer ?? null;
  while (node && node.parentElement !== v.body) node = node.parentElement ?? null;
  return node?.nodeType === 1 ? node : null;
}
const docText = (limit = 12000) => String(H.view()?.body.innerText ?? '').slice(0, limit);

function sheetRange(e) {
  const r = e.range ?? { r1: e.sel.active.r, c1: e.sel.active.c, r2: e.sel.active.r, c2: e.sel.active.c };
  const rows = [];
  for (let i = r.r1; i <= Math.min(r.r2, r.r1 + 199); i += 1) {
    const row = [];
    for (let j = r.c1; j <= Math.min(r.c2, r.c1 + 25); j += 1) { const c = e.cell(i, j); row.push(c?.v === undefined || c?.v === null ? '' : typeof c.v === 'object' ? c.v.e ?? '' : String(c.v)); }
    rows.push(row.join('\t'));
  }
  return { range: r, name: rangeName(r), text: rows.join('\n') };
}

function slideOutline(e) {
  return e.pres.slides.map((s, i) => `${i + 1}. ${s.elements.map((el) => (el.text ? plainText(el.text) : '')).filter(Boolean).join(' / ')}`).join('\n');
}

async function pdfPages(e) { return core('pdf.toText', { id: e.doc.id }); }

/** Pieces of the PDF's text, each with its page, best matches for the question first. */
export function chunksFor(pages, question, size = 1400, count = 4) {
  const chunks = [];
  pages.forEach((text, page) => { for (let at = 0; at < text.length; at += size) chunks.push({ page: page + 1, text: text.slice(at, at + size) }); });
  const words = String(question).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  for (const c of chunks) { const low = c.text.toLowerCase(); c.score = words.reduce((n, w) => n + (low.split(w).length - 1), 0); }
  return chunks.sort((a, b) => b.score - a.score || a.page - b.page).slice(0, count).sort((a, b) => a.page - b.page);
}

/** Markdown-ish answer → rows of cells (a table in pipes, tabs or commas). */
export function tableRows(answer) {
  const lines = String(answer).split('\n').map((l) => l.trim()).filter((l) => l && !/^\|?\s*:?-{2,}/.test(l));
  return lines.map((l) => (l.includes('|') ? l.replace(/^\||\|$/g, '').split('|') : l.includes('\t') ? l.split('\t') : l.split(',')).map((c) => c.trim()));
}

/** "# Title\n- point" → [{ title, points }] */
export function outlineSlides(answer) {
  const slides = [];
  for (const raw of String(answer).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,3}\s+(.*)$/.exec(line) ?? /^(?:slide\s*\d+[:.)]|\d+[.)])\s*(.*)$/i.exec(line);
    if (heading) slides.push({ title: heading[1].trim(), points: [] });
    else if (slides.length) slides[slides.length - 1].points.push(line.replace(/^[-*•]\s*/, ''));
    else slides.push({ title: line, points: [] });
  }
  return slides;
}

/** An answer as a diagram: "kind: org" on its first line, then the outline. */
export function answeredDiagram(answer) {
  const lines = answer.replace(/^```\w*\s*$/gm, '').split('\n').filter((l) => l.trim());
  const kind = /^\s*kind\s*[:：]\s*(\w+)/i.exec(lines[0] ?? '')?.[1]?.toLowerCase();
  if (kind) lines.shift();
  return drawingOf(MAKERS.some((m) => m.id === kind) ? kind : 'mind', lines.map((l) => l.replace(/^(\s*)[-*•]\s+/, '$1')).join('\n'));
}

function replaceWordSelection(range, text, label) {
  if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  return H.edit(label, () => H.fmt.insertText(text));
}

/** The actions: id → { editor, needs?, ask(input) → messages, apply(answer, input) } (apply is absent for answers only to read). */
export const ACTIONS = {
  // the word processor
  'ai.write': { editor: 'word', prompt: true, ask: (i) => [SYSTEM('write'), user(`${i.prompt || t('ai.continuePrompt')}\n\n---\n${i.before}`)], insert: 'insert' },
  'ai.rewrite': { editor: 'word', needs: 'selection', ask: (i) => [SYSTEM('rewrite'), user(`${t('ai.p.rewrite')}\n\n${i.text}`)], insert: 'replace' },
  'ai.shorten': { editor: 'word', needs: 'selection', ask: (i) => [SYSTEM('shorten'), user(`${t('ai.p.shorten')}\n\n${i.text}`)], insert: 'replace' },
  'ai.expand': { editor: 'word', needs: 'selection', ask: (i) => [SYSTEM('expand'), user(`${t('ai.p.expand')}\n\n${i.text}`)], insert: 'replace' },
  'ai.tone': { editor: 'word', needs: 'selection', choice: 'tone', ask: (i) => [SYSTEM('tone'), user(`${t('ai.p.tone', { tone: t(`ai.tone.${i.choice}`) })}\n\n${i.text}`)], insert: 'replace' },
  'ai.fixGrammar': { editor: 'word', needs: 'selection', ask: (i) => [SYSTEM('fixGrammar'), user(`${t('ai.p.fix')}\n\n${i.text}`)], insert: 'replace' },
  'ai.summarize': { editor: 'word', ask: (i) => [SYSTEM('summarize'), user(`${t('ai.p.summarize')}\n\n${i.text || docText()}`)], insert: 'insert' },
  'ai.translate': { editor: 'word', needs: 'selection', choice: 'language', ask: (i) => [SYSTEM('translate'), user(`${t('ai.p.translate', { language: t(`ai.lang.${i.choice}`) })}\n\n${i.text}`)], insert: 'replace' },
  'ai.tableFromText': { editor: 'word', needs: 'selection', ask: (i) => [SYSTEM('tableFromText'), user(`${t('ai.p.table')}\n\n${i.text}`)], insert: 'table' },
  'ai.generateDoc': { editor: 'any', prompt: true, ask: (i) => [SYSTEM('generateDoc', t('ai.markdownNote')), user(i.prompt || t('ai.defaultTopic'))], insert: 'newDocument' },
  // the spreadsheet
  'ai.explainFormula': { editor: 'sheet', ask: (i) => [SYSTEM('explainFormula'), user(`${t('ai.p.explainFormula', { lang: lang() })}\n\n${i.formula || t('ai.noFormula')}`)], insert: null },
  'ai.writeFormula': { editor: 'sheet', prompt: true, ask: (i) => [SYSTEM('writeFormula'), user(`${t('ai.p.writeFormula', { cell: i.cell })}\n${i.prompt}\n\n${t('ai.p.context')}\n${i.text}`)], insert: 'formula' },
  'ai.analyzeRange': { editor: 'sheet', ask: (i) => [SYSTEM('analyzeRange'), user(`${t('ai.p.analyze', { range: i.name })}\n\n${i.text}`)], insert: 'chart' },
  'ai.fillByExample': { editor: 'sheet', ask: (i) => [SYSTEM('fillByExample'), user(`${t('ai.p.fill', { n: i.missing })}\n\n${i.text}`)], insert: 'fill' },
  // the presentation
  'ai.slidesFromTopic': { editor: 'slide', prompt: true, ask: (i) => [SYSTEM('slides', t('ai.slidesNote')), user(i.prompt || t('ai.defaultTopic'))], insert: 'slides' },
  'ai.slidesFromDoc': { editor: 'slide', ask: (i) => [SYSTEM('slides', t('ai.slidesNote')), user(`${t('ai.p.slidesFromDoc')}\n\n${i.outline}`)], insert: 'slides' },
  'ai.rewriteSlide': { editor: 'slide', ask: (i) => [SYSTEM('rewriteSlide'), user(`${t('ai.p.rewrite')}\n\n${i.text}`)], insert: 'slideText' },
  'ai.speakerNotes': { editor: 'slide', ask: (i) => [SYSTEM('speakerNotes'), user(`${t('ai.p.notes')}\n\n${i.text}`)], insert: 'notes' },
  // diagrams (an outline becomes one, in every editor)
  'ai.diagramFromTopic': { editor: 'any', prompt: true, ask: (i) => [SYSTEM('diagram', `${t('ai.diagramNote')}\n\n${MAKERS.map((m) => `kind: ${m.id}\n${exampleText(m.id)}`).join('\n\n')}`), user(`${i.prompt || t('ai.p.diagram')}${i.text ? `\n\n---\n${i.text}` : ''}`)], insert: 'diagram' },
  'ai.explainDiagram': { editor: 'diagram', ask: (i) => [SYSTEM('explainDiagram'), user(`${t('ai.p.explainDiagram')}\n\n${i.text}`)], insert: 'document' },
  // PDF
  'ai.pdfSummarize': { editor: 'pdf', ask: (i) => [SYSTEM('summarize'), user(`${t('ai.p.summarize')}\n\n${i.text}`)], insert: 'document' },
  'ai.pdfAsk': { editor: 'pdf', prompt: true, ask: (i) => [SYSTEM('pdfAsk', t('ai.citeNote')), user(`${i.prompt}\n\n${i.chunks.map((c) => `[p. ${c.page}]\n${c.text}`).join('\n\n')}`)], insert: 'document' },
  'ai.pdfTranslate': { editor: 'pdf', choice: 'language', ask: (i) => [SYSTEM('translate'), user(`${t('ai.p.translate', { language: t(`ai.lang.${i.choice}`) })}\n\n${i.text}`)], insert: 'document' },
};

/** Whether an action for `editor` works in a document of `type`: a Markdown or LaTeX text takes those of the word processor. */
export const suits = (editor, type) => editor === 'any' || editor === type || (editor === 'word' && ['markdown', 'latex'].includes(type));

/** The questions of an action; one that changes a LaTeX text is told to stay in it. */
function inLatex(action, input) {
  const list = action.ask(input);
  if (!input.latex || !['insert', 'replace'].includes(action.insert)) return list;
  return list.map((m, i) => (i ? m : { ...m, content: `${m.content}\n\nThe document is LaTeX source. Answer with LaTeX body text only: no preamble, no code fences, no explanations. Keep every command, label, citation and formula as it is.` }));
}
/** What a model puts around LaTeX all the same. */
const bareLatex = (text) => /^\s*```[a-z]*\n([\s\S]*?)\n?```\s*$/i.exec(text)?.[1] ?? text;

/** What the action works on, read from the active editor now. */
async function inputFor(id, extra = {}) {
  const action = ACTIONS[id];
  const doc = H.activeDoc();
  const type = typeOf(doc);
  const input = { ...extra };
  if (action.editor === 'word' && ['markdown', 'latex'].includes(type)) {
    const e = H.activeEditorOf(type);
    let [a, b] = e.sel;
    input.latex = type === 'latex';
    // Without a selection: the paragraph the caret is in.
    if (a === b && action.needs === 'selection') { const from = e.text.lastIndexOf('\n\n', a - 1); const to = e.text.indexOf('\n\n', a); [a, b] = [from < 0 ? 0 : from + 2, to < 0 ? e.text.length : to]; }
    Object.assign(input, { range: [a, b], text: e.text.slice(a, b) || (action.needs === 'selection' ? '' : e.text.slice(0, 16000)), before: e.text.slice(0, a).slice(-4000) });
  } else if (action.editor === 'word') {
    const { text, range } = wordSelection();
    input.range = range;
    input.text = text || (action.needs === 'selection' ? caretParagraph()?.textContent ?? '' : '');
    if (!text && action.needs === 'selection') { const p = caretParagraph(); if (p) { const r = document.createRange(); r.selectNodeContents(p); input.range = r; } }
    input.before = (() => { if (!range) return docText(4000).slice(-4000); const r = document.createRange(); r.setStart(H.view().body, 0); r.setEnd(range.startContainer, range.startOffset); return r.toString().slice(-4000); })();
  }
  if (action.editor === 'sheet') {
    const e = H.activeEditorOf('sheet');
    const { range, name, text } = sheetRange(e);
    const cell = e.cell(e.sel.active.r, e.sel.active.c);
    Object.assign(input, { range, name, text, cell: cellName(e.sel.active.r, e.sel.active.c), formula: cell?.i ?? '' });
    if (id === 'ai.fillByExample') {
      let missing = 0;
      for (let r = range.r1; r <= range.r2; r += 1) { const c = e.cell(r, range.c2); if (c?.v === undefined || c?.v === null || c?.v === '') missing += 1; }
      input.missing = missing;
    }
  }
  if (action.editor === 'slide') {
    const e = H.activeEditorOf('slide');
    const selected = e.selected.filter((el) => el.text);
    input.elements = selected.length ? selected : e.slide.elements.filter((el) => el.text);
    input.text = input.elements.map((el) => plainText(el.text)).join('\n');
    if (id === 'ai.speakerNotes') input.text = e.slide.elements.map((el) => (el.text ? plainText(el.text) : '')).filter(Boolean).join('\n');
    if (id === 'ai.slidesFromDoc') {
      const word = H.state.docs.filter((d) => !d.editor).sort((a, b) => (b.shownAt ?? 0) - (a.shownAt ?? 0))[0];
      input.outline = word ? [...word.view.body.querySelectorAll('h1, h2, h3, p')].map((el) => `${/^H/.test(el.tagName) ? '#'.repeat(Number(el.tagName[1])) + ' ' : ''}${el.textContent}`).filter((l) => l.trim()).join('\n').slice(0, 8000) : slideOutline(e);
    }
  }
  if (id === 'ai.diagramFromTopic') input.text = pickedWords().slice(0, 6000);
  if (id === 'ai.explainDiagram') input.text = shapeRows(H.activeEditorOf('diagram').drawing).map((r) => r.join(' | ')).join('\n').slice(0, 12000);
  if (action.editor === 'pdf') {
    const e = H.activeEditorOf('pdf');
    const pages = await pdfPages(e);
    input.page = e.page ?? 0;
    if (id === 'ai.pdfTranslate') input.text = (pages[input.page] ?? '').slice(0, 12000);
    else if (id === 'ai.pdfAsk') input.chunks = chunksFor(pages, input.prompt ?? '');
    else {
      const all = pages.map((p, i) => `[p. ${i + 1}] ${p}`).join('\n\n');
      input.text = all.slice(0, 16000);
    }
  }
  input.type = type;
  return input;
}

// ───────────────────────── the assistant panel's state

export const ai = { busy: false, answer: '', action: null, input: null, error: '', cancel: null, prompt: '' };

/** Runs an action: the answer streams into the panel's preview. Resolves with the answer. */
export async function runAction(id, extra = {}) {
  const action = ACTIONS[id];
  H.openAssist('ai');
  if (!configured()) { ai.error = 'notConfigured'; ai.action = id; H.renderAssist(); return null; }
  if (ai.busy) ai.cancel?.();
  if (action.choice && !extra.choice) extra.choice = action.choice === 'tone' ? 'formal' : (H.settings().language === 'en' ? 'ko' : 'en');
  if (action.prompt && extra.prompt === undefined) extra.prompt = ai.prompt;
  const input = await inputFor(id, extra);
  Object.assign(ai, { busy: true, answer: '', action: id, input, error: '' });
  H.renderAssist();
  const { promise, cancel } = chat(inLatex(action, input), (piece) => { ai.answer += piece; H.renderAssist('answer'); });
  ai.cancel = cancel;
  try {
    const full = await promise;
    if (full && full.length > ai.answer.length) ai.answer = full;
  } catch (error) {
    ai.error = String(error?.message ?? error);
  }
  ai.busy = false;
  ai.cancel = null;
  H.renderAssist();
  return ai.answer;
}

export function stopAction() { ai.cancel?.(); ai.busy = false; H.renderAssist(); }
export function discard() { Object.assign(ai, { answer: '', action: null, input: null, error: '' }); H.renderAssist(); }

/** Puts the previewed answer where the action belongs (one undo step). */
export async function insertAnswer() {
  const id = ai.action;
  const action = ACTIONS[id];
  const answer = ai.answer.trim();
  const continued = ai.answer.replace(/\s+$/, '').replace(/^\n+/, '');
  const input = ai.input;
  if (!action || !answer) return false;
  const kind = action.insert;
  if (action.editor === 'word' && input.latex) {
    const e = H.activeEditorOf('latex');
    if (!e) return false;
    const [a, b] = input.range;
    if (kind === 'replace') e.putAt(a, b, bareLatex(answer)); else {
      e.putAt(b, b, '');
      if (kind === 'table') e.desk.putTable(tableRows(answer)); else if (id === 'ai.write') e.putAt(b, b, bareLatex(continued)); else await e.desk.bring(answer);
    }
    H.notify('success', t('ai.inserted'));
    discard();
    return true;
  }
  if (action.editor === 'word' && Array.isArray(input.range)) {
    const e = H.activeEditorOf('markdown');
    if (!e) return false;
    e.free();
    if (kind === 'table') { e.box.setSelectionRange(input.range[1], input.range[1]); e.putRows(tableRows(answer)); } else if (kind === 'replace') e.put_(...input.range, answer);
    else { const [, b] = input.range; e.box.setSelectionRange(b, b); if (id === 'ai.write') e.say(continued); else e.block(answer); }
    H.notify('success', t('ai.inserted'));
    discard();
    return true;
  }
  if (kind === 'insert') { const { range } = wordSelection(); if (range) { range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); } H.view().body.focus({ preventScroll: true }); H.edit('ai', () => H.fmt.insertText(continued)); }
  if (kind === 'replace') replaceWordSelection(input.range, answer, 'ai');
  if (kind === 'table') {
    const rows = tableRows(answer);
    const cols = Math.max(...rows.map((r) => r.length));
    const html = `<table><tbody>${rows.map((r, i) => `<tr>${Array.from({ length: cols }, (_, j) => `<${i === 0 ? 'th' : 'td'}>${escapeHtml(r[j] ?? '')}</${i === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('')}</tbody></table>`;
    if (input.range) { getSelection().removeAllRanges(); getSelection().addRange(input.range); }
    H.edit('ai', () => H.fmt.insertHtml(html));
  }
  if (kind === 'newDocument' && typeOf(H.activeDoc()) === 'markdown') await H.addOfficeDocument('markdown', { text: `${answer}\n` }, { name: t('ai.newDocName'), format: 'md' });
  else if (kind === 'newDocument' && typeOf(H.activeDoc()) === 'latex') await H.latexDesk().fromMarkdown(answer, t('ai.newDocName'));
  else if (kind === 'newDocument' || kind === 'document') {
    const name = `${t(kind === 'newDocument' ? 'ai.newDocName' : 'ai.answerDocName')}.md`;
    const model = await core('import', { name, data: toBase64(new TextEncoder().encode(answer)) });
    await H.newDocument(model, name.replace(/\.md$/, ''));
  }
  if (kind === 'formula') {
    const e = H.activeEditorOf('sheet');
    const formula = (/=[^\n`]+/.exec(answer)?.[0] ?? answer.split('\n')[0]).trim().replace(/`+$/, '');
    const r = parseRange(input.cell);
    await e.apply('ai', [{ op: 'set', sheet: e.sheetIndex, r: r.r1, c: r.c1, input: formula.startsWith('=') ? formula : `=${formula}` }]);
  }
  if (kind === 'fill') {
    const e = H.activeEditorOf('sheet');
    const values = answer.split('\n').map((l) => l.replace(/^[-*\d.)\s]+(?=\S)/, '').trim()).filter(Boolean);
    const ops = [];
    let k = 0;
    for (let r = input.range.r1; r <= input.range.r2 && k < values.length; r += 1) {
      const c = e.cell(r, input.range.c2);
      if (c?.v === undefined || c?.v === null || c?.v === '') ops.push({ op: 'set', sheet: e.sheetIndex, r, c: input.range.c2, input: values[k++] });
    }
    if (ops.length) await e.apply('ai', ops);
  }
  if (kind === 'diagram') {
    const drawing = answeredDiagram(answer);
    if (typeOf(H.activeDoc()) === 'diagram') H.addDrawing(H.activeEditorOf('diagram'), drawing); else await insertDrawing(drawing);
  }
  if (kind === 'chart') H.run('sh.chart');
  if (kind === 'slides') {
    const e = H.activeEditorOf('slide');
    for (const s of outlineSlides(answer)) {
      await e.addSlide('titleContent');
      const slide = e.slide;
      e.change('ai', () => {
        for (const el of slide.elements) {
          const like = el.text?.paragraphs?.[0] ?? {};
          const lines = el.placeholder === 'title' ? [s.title] : el.placeholder === 'body' || el.placeholder === 'content' || el.placeholder === 'obj' ? s.points : null;
          if (lines) el.text = { ...(el.text ?? {}), paragraphs: (lines.length ? lines : ['']).map((line) => ({ ...like, runs: [{ ...(like.runs?.[0] ?? {}), text: line }] })) };
        }
        if (!slide.elements.some((el) => el.placeholder === 'title')) slide.elements.push({ id: uid(), kind: 'shape', shape: 'rect', placeholder: 'title', x: 40, y: 24, w: e.pres.width - 80, h: 70, rot: 0, text: { paragraphs: [{ runs: [{ text: s.title }] }] } });
        if (s.points.length && !slide.elements.some((el) => ['body', 'content', 'obj'].includes(el.placeholder))) slide.elements.push({ id: uid(), kind: 'shape', shape: 'rect', placeholder: 'body', x: 40, y: 110, w: e.pres.width - 80, h: e.pres.height - 150, rot: 0, text: { paragraphs: s.points.map((p) => ({ runs: [{ text: p }] })) } });
      });
    }
  }
  if (kind === 'slideText') {
    const e = H.activeEditorOf('slide');
    const lines = answer.split('\n').filter((l) => l.trim());
    const targets = input.elements;
    e.change('ai', () => {
      if (targets.length === 1) { const el = targets[0]; const like = el.text?.paragraphs?.[0] ?? {}; el.text = { ...el.text, paragraphs: lines.map((line) => ({ ...like, runs: [{ ...(like.runs?.[0] ?? {}), text: line }] })) }; return; }
      targets.forEach((el, i) => { const like = el.text?.paragraphs?.[0] ?? {}; el.text = { ...el.text, paragraphs: [{ ...like, runs: [{ ...(like.runs?.[0] ?? {}), text: lines[i] ?? '' }] }] }; });
    });
  }
  if (kind === 'notes') { const e = H.activeEditorOf('slide'); const slide = e.slide; e.change('ai', () => { slide.notes = answer; }, { render: false }); H.renderAll(); }
  H.notify('success', t('ai.inserted'));
  discard();
  return true;
}

/** The panel's AI tab. */
export function aiTabHtml() {
  const type = typeOf(H.state.showStart ? null : H.activeDoc());
  const p = provider();
  if (!configured()) {
    return `<div class="assist-empty">${icon('aiPanel')}<p>${escapeHtml(t('ai.notConfigured'))}</p><button type="button" class="button" data-assist="ai-settings" title="${escapeHtml(t('ai.openSettings'))}">${icon('aiConnect')}<span>${escapeHtml(t('ai.openSettings'))}</span></button></div>`;
  }
  const ids = Object.entries(ACTIONS).filter(([, a]) => suits(a.editor, type)).map(([id]) => id);
  const action = ai.action ? ACTIONS[ai.action] : null;
  const choice = action?.choice ?? null;
  const preview = ai.error
    ? `<p class="assist-error">${icon('warning')}<span>${escapeHtml(ai.error === 'notConfigured' ? t('ai.notConfigured') : ai.error)}</span></p>`
    : ai.action ? `<div class="assist-answer" data-assist-answer>${(type === 'pdf' ? answerHtml(ai.answer) : escapeHtml(ai.answer)) || `<span class="muted">${escapeHtml(t('ai.waiting'))}</span>`}</div>` : '';
  const can = ai.action && !ai.busy && ai.answer && ACTIONS[ai.action].insert;
  const insertLabel = ai.action ? t(`ai.insert.${ACTIONS[ai.action].insert ?? 'none'}`) : '';
  return `<div class="assist-ai">
    <div class="assist-row"><span class="assist-server" title="${escapeHtml(p.url)}">${icon('aiConnect')}<span>${escapeHtml(`${p.model}`)}</span></span></div>
    <textarea class="assist-prompt" data-assist-prompt rows="3" placeholder="${escapeHtml(t('ai.promptPlaceholder'))}" aria-label="${escapeHtml(t('ai.prompt'))}">${escapeHtml(ai.prompt)}</textarea>
    <div class="assist-actions">${ids.map((id) => `<button type="button" class="small-button" data-ai-action="${id}" title="${escapeHtml(t(`cmd.${id}`))}">${icon(H.commands[id]?.icon ?? 'aiPanel')}<span>${escapeHtml(t(`cmd.${id}`))}</span></button>`).join('')}</div>
    ${choice ? `<div class="assist-row"><label class="assist-choice">${icon(choice === 'tone' ? 'aiTone' : 'aiTranslate')}<select data-ai-choice>${(choice === 'tone' ? ['formal', 'friendly', 'concise', 'confident'] : ['en', 'ko', 'ja', 'zh', 'es', 'fr', 'de']).map((v) => `<option value="${v}" ${ai.input?.choice === v ? 'selected' : ''}>${escapeHtml(t(choice === 'tone' ? `ai.tone.${v}` : `ai.lang.${v}`))}</option>`).join('')}</select></label><button type="button" class="small-button" data-assist="ai-again" title="${escapeHtml(t('ai.again'))}">${icon('refresh')}<span>${escapeHtml(t('ai.again'))}</span></button></div>` : ''}
    ${ai.action ? `<div class="assist-row assist-title">${icon(H.commands[ai.action]?.icon ?? 'aiPanel')}<span class="grow">${escapeHtml(t(`cmd.${ai.action}`))}</span>${ai.busy ? `<span class="assist-busy">${escapeHtml(t('ai.working'))}</span>` : ''}</div>` : ''}
    ${preview}
    ${ai.action ? `<div class="assist-buttons">
      ${ai.busy ? `<button type="button" class="small-button" data-assist="ai-stop" title="${escapeHtml(t('ai.stop'))}">${icon('macroStop')}<span>${escapeHtml(t('ai.stop'))}</span></button>` : ''}
      ${can ? `<button type="button" class="small-button primary" data-assist="ai-insert" title="${escapeHtml(insertLabel)}">${icon('aiInsert')}<span>${escapeHtml(insertLabel)}</span></button>` : ''}
      ${!ai.busy && ai.answer ? `<button type="button" class="small-button" data-assist="ai-copy" title="${escapeHtml(t('ai.copy'))}">${icon('copy')}<span>${escapeHtml(t('ai.copy'))}</span></button>` : ''}
      ${!ai.busy ? `<button type="button" class="small-button" data-assist="ai-discard" title="${escapeHtml(t('ai.discard'))}">${icon('trash')}<span>${escapeHtml(t('ai.discard'))}</span></button>` : ''}
    </div>` : ''}
  </div>`;
}

/** Page references "[p. 3]" in a PDF answer go to that page. */
export function answerHtml(text) {
  return escapeHtml(text).replace(/\[p\.\s*(\d+)\]/g, (m, n) => `<button type="button" class="link-button" data-ai-page="${Number(n) - 1}">${m}</button>`);
}
