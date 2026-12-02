// Package exportdoc — Markdown writer (DOM-free). One heading per slide, paragraphs and nested lists with
// their levels, GFM tables, links (web, e-mail, other slides), inline / display equations as $LaTeX$ /
// $$LaTeX$$, speaker notes as block quotes and pictures:
//   images: 'embed'  — data: URIs inside the .md; embedStyle 'reference' (default) puts them as reference
//                      definitions at the end so the text stays readable, 'inline' writes ![alt](data:…)
//           'files'  — files in `<folder>/` next to the .md (returned in `files`)
//   slidesOnly: true — one picture per slide (with its notes) instead of the slide's content
// buildMarkdown(deck, opts) → { text, files: [{ name: '<folder>/slide-01-1.png', data }] }
import { pictureNames, slideAnchors, picturesOf } from './content.js';
import { bytesToBase64 } from '../core/util.js';

const esc = (s) => String(s).replace(/([\\`*_[\]<>|$~])/g, '\\$1');
/** Escapes what would start a block at the beginning of a line (heading, quote, list, rule). */
const escStart = (s) => s.replace(/^(\s*)([#>+\-=]|\d+[.)])(?=\s|$)/, (m, sp, x) => `${sp}${x.replace(/^([#>+\-=])/, '\\$1').replace(/^(\d+)([.)])/, '$1\\$2')}`);
const altText = (s) => String(s || '').replace(/[[\]\\\n\r]+/g, ' ').trim();
/** Markers go around the text, spaces stay outside (CommonMark emphasis must touch the text). */
const wrap = (s, a, b = a) => { const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); return m[2] ? `${m[1]}${a}${m[2]}${b}${m[3]}` : s; };
const dest = (url) => (/[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url);

export function runsMd(runs, anchors) {
  return runs.map((r) => {
    if (r.math != null) return `$${r.math.trim()}$`;
    let s = esc(r.text).replace(/\r?\n|\v/g, '<br>');
    if (r.sup) s = `<sup>${s}</sup>`;
    if (r.sub) s = `<sub>${s}</sub>`;
    if (r.u) s = wrap(s, '<u>', '</u>');
    if (r.s) s = wrap(s, '~~');
    if (r.i) s = wrap(s, '*');
    if (r.b) s = wrap(s, '**');
    const href = r.href || (r.slideRef && anchors?.get(r.slideRef) ? `#${anchors.get(r.slideRef)}` : null);
    if (href) s = `[${s}](${dest(href)})`;
    return s;
  }).join('');
}

const NUM = { '1.': '.', '1)': ')' };
/** Paragraphs → Markdown lines (lists nested by level; levels can only grow by one under a list item). */
export function parasMd(paras, anchors) {
  const out = [];
  let prevList = false;
  const indents = [];   // content indent of each open list level
  for (const p of paras) {
    const text = runsMd(p.runs, anchors);
    if (!p.list) {
      if (prevList) out.push('');
      out.push(escStart(text), '');
      prevList = false;
      indents.length = 0;
      continue;
    }
    const level = prevList ? Math.min(p.level, indents.length) : 0;
    indents.length = level;
    const pad = indents.reduce((a, b) => a + b, 0);
    const marker = p.list === 'ol' ? `${p.number || 1}${NUM[p.numStyle] || '.'}` : '-';
    indents.push(marker.length + 1);
    out.push(`${' '.repeat(pad)}${marker} ${text}`);
    prevList = true;
  }
  if (prevList) out.push('');
  return out;
}

const cellMd = (cell, anchors) => cell.paras.map((p) => runsMd(p.runs, anchors)).join('<br>');   // esc() already escapes |

/** A table as a GFM table (the first row is the header row; spans become empty cells). */
export function tableMd(tb, anchors) {
  const width = Math.max(1, ...tb.rows.map((r) => r.reduce((a, c) => a + c.colSpan, 0)));
  const rows = tb.rows.map((r) => {
    const cells = [];
    for (const c of r) {
      cells.push(c.t === 'cell' ? cellMd(c, anchors) : '');
      for (let k = 1; k < c.colSpan; k++) cells.push('');
    }
    while (cells.length < width) cells.push('');
    return `| ${cells.map((x) => x || ' ').join(' | ')} |`;
  });
  if (!rows.length) return [];
  return [rows[0], `|${' --- |'.repeat(width)}`, ...rows.slice(1), ''];
}

/**
 * opts: { images: 'embed'|'files', slidesOnly: false, embedStyle: 'reference'|'inline', folder: 'deck_images',
 *         notes: true, slideNumbers: true, frontMatter: true, labels: { notes: 'Notes', slide: 'Slide' } }
 */
export function buildMarkdown(deck, opts = {}) {
  const slidesOnly = !!opts.slidesOnly;
  const embed = opts.images !== 'files';
  const refStyle = embed && opts.embedStyle !== 'inline';
  const folder = opts.folder || 'images';
  const labels = { notes: 'Notes', ...(opts.labels || {}) };
  const anchors = slideAnchors(deck);
  const pics = pictureNames(deck, picturesOf(deck, { slidesOnly }).filter((p) => p.file));
  const files = [];
  const refs = [];
  const picMd = (p) => {
    if (!p.file) return `*[${esc(altText(p.alt) || 'picture')}]*`;
    const alt = altText(p.alt);
    if (embed) {
      const uri = `data:${p.file.mime};base64,${bytesToBase64(p.file.data)}`;
      if (refStyle) { const id = `img-${p.fileName.replace(/\.\w+$/, '')}`; refs.push(`[${id}]: ${uri}`); return `![${alt}][${id}]`; }
      return `![${alt}](${uri})`;
    }
    const name = `${folder}/${p.fileName}`;
    files.push({ name, data: p.file.data, mime: p.file.mime });
    return `![${alt}](${dest(name.split('/').map(encodeURIComponent).join('/').replace(/%20/g, ' '))})`;
  };

  const out = [];
  if (opts.frontMatter !== false) {
    const q = (s) => JSON.stringify(String(s || ''));
    out.push('---', `title: ${q(deck.title)}`, ...(deck.author ? [`author: ${q(deck.author)}`] : []), `date: ${deck.date}`, '---', '');
  }
  if (deck.title) out.push(`# ${esc(deck.title)}`, '');
  for (const s of deck.slides) {
    out.push(`<a id="${anchors.get(s.id)}"></a>`, '');
    const title = runsMd(s.titleRuns.length ? s.titleRuns.map((r) => ({ ...r, b: false })) : [{ text: s.title }], anchors).replace(/<br>/g, ' ') || esc(s.title);
    out.push(`## ${opts.slideNumbers !== false ? `${s.number}. ` : ''}${title}`, '');
    if (slidesOnly) out.push(picMd(s.slidePic), '');
    else {
      let run = [];
      const flush = () => { if (run.length) { out.push(...parasMd(run, anchors)); run = []; } };
      for (const b of s.blocks) {
        if (b.t === 'p') { run.push(b); continue; }
        flush();
        if (b.t === 'table') out.push(...tableMd(b, anchors));
        else if (b.t === 'math') out.push('$$', b.latex.trim(), '$$', '');
        else if (b.t === 'pic') out.push(picMd(b), '');
      }
      flush();
    }
    if (opts.notes !== false && s.notes.length) {
      const lines = parasMd(s.notes, anchors);
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      out.push(`> **${esc(labels.notes)}**`, '>', ...lines.map((l) => (l ? `> ${l}` : '>')), '');
    }
  }
  if (refs.length) out.push('<!-- pictures -->', '', ...refs, '');
  return { text: `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`, files };
}
