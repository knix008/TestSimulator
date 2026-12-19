// The VBA half of the macro editor (macroeditor.js): the modules of the document's project as a tree
// with their procedures, the colours of the language, and the modules as the user changes them until
// Save puts them all into the project at once.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const WORDS = new Set(('addressof alias and any as base binary boolean byref byte byval call case close compare const currency date decimal declare dim do double each else elseif empty end enum eqv erase error event exit explicit false for friend function get global gosub goto if imp implements in input integer is let lib like line lock long longlong longptr loop lset me mid mod name new next not nothing null object on open option optional or paramarray preserve print private property ptrsafe public put raiseevent randomize redim resume return rset seek select set single static step stop string sub text then to true type typeof unlock until variant wend while with withevents write xor').split(' '));
const MODEL = new Set('application workbook workbooks worksheet worksheets sheets range cells rows columns activecell activesheet activeworkbook thisworkbook selection activedocument documents thisdocument paragraphs tables bookmarks activepresentation presentations slides shapes charts names worksheetfunction debug err vba'.split(' '));

/** VBA as coloured HTML, one <div> a line (as macroeditor.js draws its own language). */
export function highlightVba(code) {
  const re = /('.*|\brem\b.*)|("(?:""|[^"])*"?)|(#[^#\s][^#]*#|&h[0-9a-f]+&?|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?[%&!#@]?)|([\p{L}_][\p{L}\p{N}_]*)|(\s+|[^\p{L}\p{N}_\s'"]|\S)/giu;
  return String(code).split('\n').map((line, i) => {
    let html = '';
    for (const m of line.matchAll(re)) {
      const cls = m[1] ? 'tk-comment' : m[2] ? 'tk-string' : m[3] ? 'tk-number' : m[4] ? (WORDS.has(m[4].toLowerCase()) ? 'tk-keyword' : MODEL.has(m[4].toLowerCase()) ? 'tk-model' : '') : '';
      html += cls ? `<span class="${cls}">${escapeHtml(m[0])}</span>` : escapeHtml(m[0]);
    }
    return `<div class="ml" data-l="${i + 1}">${html || ' '}</div>`;
  }).join('');
}

/** The procedures of a module's text: [{ name, kind, line, end, args }]. */
export function proceduresOf(code) {
  const out = [];
  let open = null;
  String(code).split('\n').forEach((line, i) => {
    const m = /^\s*(?:(?:public|private|friend|global)\s+)?(?:static\s+)?(sub|function|property\s+(?:get|let|set))\s+([\p{L}_][\p{L}\p{N}_]*)\s*[%&!#@$]?\s*(\(([^)]*))?/iu.exec(line);
    if (m && !open) { open = { name: m[2], kind: m[1].toLowerCase().split(/\s/)[0], line: i + 1, end: i + 1, args: Boolean(m[4]?.trim()), hidden: /^\s*private/i.test(line) }; out.push(open); }
    if (open) open.end = i + 1;
    if (open && /^\s*end\s+(sub|function|property)\b/i.test(line)) open = null;
  });
  return out;
}

export const KIND_ICONS = { module: 'vbaModule', class: 'vbaClass', document: 'macroDocument', form: 'vbaForm' };
/** A procedure that can be started by itself. */
const startable = (p) => p.kind === 'sub' && !p.args;

/** The project while it is edited. */
export class VbaModules {
  constructor() { this.info = null; this.list = []; this.at = -1; this.breaks = new Map(); }

  /** Takes the project from the document; the module shown stays the same one. */
  load(info) {
    const name = this.now?.name;
    this.info = info;
    this.list = (info?.modules ?? []).map((m) => ({ ...m, was: m.name, code: m.code.replace(/\r\n?/g, '\n').replace(/\n$/, '') }));
    this.at = name ? this.list.findIndex((m) => m.name === name) : -1;
    this.dirty = false;
  }
  get now() { return this.list[this.at] ?? null; }
  get open() { return Boolean(this.info?.open); }
  get macros() { return this.list.filter((m) => m.kind !== 'class' && m.kind !== 'form').flatMap((m) => proceduresOf(m.code).filter(startable).map((p) => ({ ...p, module: m.name }))); }

  /** A new module or class with a name that is free. */
  add(kind) {
    const base = kind === 'class' ? 'Class' : 'Module';
    let n = 1;
    while (this.list.some((m) => m.name.toLowerCase() === `${base}${n}`.toLowerCase())) n += 1;
    this.list.push({ name: `${base}${n}`, was: '', kind, code: kind === 'class' ? 'Option Explicit\n' : `Option Explicit\n\nSub Macro${n}()\n    MsgBox ${JSON.stringify(t('macro.hello'))}\nEnd Sub`, lines: 0 });
    this.at = this.list.length - 1;
    this.dirty = true;
  }
  /** Document modules and forms belong to the file. */
  get removable() { return ['module', 'class'].includes(this.now?.kind); }
  remove() { this.list.splice(this.at, 1); this.at = Math.min(this.at, this.list.length - 1); this.dirty = true; }
  edited() { return this.list.map(({ name, was, kind, code }) => ({ name, was, kind, code })); }

  toggleBreak(line) {
    const set = this.breaks.get(this.now.name) ?? new Set();
    if (!set.delete(line)) set.add(line);
    this.breaks.set(this.now.name, set);
  }
  get stops() { return this.list.flatMap((m) => [...(this.breaks.get(m.name) ?? [])].map((line) => ({ module: m.name, line }))); }
  errorsOf(name) { return (this.info?.errors ?? []).filter((e) => e.module === name); }

  /** What Run starts: the procedure the caret is in, else the module's first. → "Module1.Fill" or null */
  target(line) {
    const m = this.now;
    if (!m || m.kind === 'class' || m.kind === 'form') return null;
    const all = proceduresOf(m.code);
    const here = all.find((p) => line >= p.line && line <= p.end);
    const p = here ? (startable(here) ? here : null) : all.find(startable);
    return p ? `${m.name}.${p.name}` : null;
  }

  /** The tree on the left. */
  html(current) {
    if (!this.info) return '';
    if (!this.open) return `<li><button type="button" class="macro-item" data-me="vbaUnlock" title="${escapeHtml(t('macro.vba.passwordTitle'))}">${icon('lock')}<span class="grow">${escapeHtml(t('macro.vba.locked'))}</span></button></li>`;
    return this.list.map((m, i) => {
      const on = current && i === this.at;
      const bad = this.errorsOf(m.name).length;
      const row = `<li><button type="button" class="macro-item ${on ? 'active' : ''}" data-vba-module="${i}" title="${escapeHtml(`${m.name} — ${t(`macro.vba.kind.${m.kind}`)}`)}">${icon(KIND_ICONS[m.kind] ?? 'vbaModule')}<span class="grow">${escapeHtml(m.name)}</span>${bad ? icon('warning') : ''}</button></li>`;
      return row + (on ? proceduresOf(m.code).map((p) => `<li><button type="button" class="macro-item macro-proc" data-vba-line="${p.line}" title="${escapeHtml(`${p.name} — ${p.line}`)}">${icon('vbaProcedure')}<span class="grow">${escapeHtml(p.name)}</span></button></li>`).join('') : '');
    }).join('');
  }
}

/** The variables while a macro waits. */
export const localsHtml = (locals) => `<table><thead><tr><th>${escapeHtml(t('macro.vba.variable'))}</th><th>${escapeHtml(t('macro.vba.type'))}</th><th>${escapeHtml(t('macro.vba.value'))}</th></tr></thead><tbody>${locals.map(([name, type, value]) => `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(type)}</td><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>`;
