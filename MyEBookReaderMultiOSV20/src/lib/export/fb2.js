// FictionBook 2.1. The format has its own small set of tags, so the book is
// written from its blocks (./blocks.js), with the pictures at the end.
import { bytesToBase64 } from '../pdf-write.js';
import { toBlocks, plainText } from './blocks.js';
import { pictureFor, EXT_OF } from './pictures.js';
import { escapeXml, idMapper, usedPictures } from './markup.js';
import { uuid } from './epub.js';
import { joinBytes } from './html.js';
import { checkCancelled, resourceIndex } from './model.js';

const ACCEPT = new Set(['image/jpeg', 'image/png']);
const MARKS = { b: 'strong', i: 'emphasis', s: 'strikethrough', code: 'code', sub: 'sub', sup: 'sup' };

/** "A B, C D" is two people; "Last, First" and a single name are one. */
function authors(text) {
  const all = String(text || '').split(/\s*[;,]\s*/).filter(Boolean);
  const people = all.length > 1 && all.every((p) => /\s/.test(p) || /[\uac00-\ud7a3\u4e00-\u9fff]/.test(p)) ? all : [text || ''];
  return people.map((p) => {
    const words = p.trim().split(/\s+/);
    const last = words.pop() || '';
    return `<author><first-name>${escapeXml(words.join(' '))}</first-name><last-name>${escapeXml(last)}</last-name></author>`;
  }).join('');
}

// FB2 has no line break: each line of a paragraph becomes a paragraph.
function splitLines(list) {
  const rows = [[]];
  for (const n of list) {
    if (n.t === 'br') rows.push([]);
    else if (n.c) {
      splitLines(n.c).forEach((c, i) => {
        if (i) rows.push([]);
        rows[rows.length - 1].push({ ...n, c });
      });
    } else rows[rows.length - 1].push(n);
  }
  return rows;
}

export async function writeFb2(model, { signal } = {}) {
  const { meta, language, chapters } = model;
  const pictures = new Map();
  const wanted = usedPictures(model);
  if (model.cover >= 0) wanted.add(model.cover);
  for (const n of wanted) {
    checkCancelled(signal);
    // eslint-disable-next-line no-await-in-loop
    const pic = await pictureFor(model.resources[n], ACCEPT);
    if (pic) pictures.set(n, { ...pic, id: `img${n + 1}.${EXT_OF[pic.mime]}` });
  }

  // Only ids a link leads to are written, on the block that carries them.
  const linked = new Set();
  const ids = chapters.map((_, i) => idMapper(`c${i + 1}-`));
  for (const c of chapters) {
    for (const a of c.root.querySelectorAll('a[data-section]')) {
      const to = model.target(Number(a.getAttribute('data-section')), a.getAttribute('data-anchor') || '');
      if (to?.anchor) linked.add(`${to.chapter}#${to.anchor}`);
    }
  }
  const placed = new Map();          // `${chapter}#${id}` → the id written
  const out = [];                    // strings, and { to } where a link's target goes
  const put = (...s) => out.push(...s);

  const inline = (list) => {
    for (const n of list || []) {
      if (n.t === 'text') put(escapeXml(n.s));
      else if (n.t === 'br') put(' ');
      else if (n.t === 'img') {
        const pic = pictures.get(resourceIndex(n.src));
        if (pic) put(`<image l:href="#${pic.id}"/>`);
      } else if (n.t === 'a') {
        const to = n.url ? null : model.target(n.section, n.anchor);
        if (n.url) put(`<a l:href="${escapeXml(n.url)}">`);
        else if (to) put('<a l:href="#', { to }, '">');
        inline(n.c);
        if (n.url || to) put('</a>');
      } else {
        put(`<${MARKS[n.t]}>`);
        inline(n.c);
        put(`</${MARKS[n.t]}>`);
      }
    }
  };
  const idOf = (chapter, b) => {
    const mine = (b.ids || []).filter((id) => linked.has(`${chapter}#${id}`));
    if (!mine.length) return '';
    const name = ids[chapter](mine[0]);
    mine.forEach((id) => placed.set(`${chapter}#${id}`, name));
    return ` id="${escapeXml(name)}"`;
  };
  const visible = (n) => n.t === 'img' || (n.t === 'text' && !!n.s.trim()) || !!n.c?.some(visible);
  const paragraphs = (list, idAttr = '', lead = '') => {
    let first = true;
    for (const c of splitLines(list)) {
      if (!c.some(visible)) continue;
      put(`<p${first ? idAttr : ''}>${first ? lead : ''}`);
      inline(c);
      put('</p>\n');
      first = false;
    }
  };

  // `cite`: inside a quote, where only paragraphs, subtitles and tables may go.
  const block = (chapter, b, cite, lead = '') => {
    const idAttr = idOf(chapter, b);
    if (b.type === 'h') {
      put(`<subtitle${idAttr}>${lead}`);
      inline(b.c);
      put('</subtitle>\n');
    } else if (b.type === 'p') paragraphs(b.c, idAttr, lead);
    else if (b.type === 'img') {
      const pic = pictures.get(resourceIndex(b.src));
      if (pic) put(cite ? `<p${idAttr}><image l:href="#${pic.id}"/></p>\n` : `<image${idAttr} l:href="#${pic.id}"/>\n`);
    } else if (b.type === 'pre') {
      b.text.split('\n').forEach((l, i) => {
        if (l.trim()) put(`<p${i ? '' : idAttr}><code>${escapeXml(l.replace(/^ +/, (s) => '\u00a0'.repeat(s.length)))}</code></p>\n`);
        else put('<empty-line/>\n');
      });
    } else if (b.type === 'hr') put('<subtitle>* * *</subtitle>\n');
    else if (b.type === 'blank') put('<empty-line/>\n');
    else if (b.type === 'list') {
      for (const it of b.items) {
        let mark = b.ordered ? `${it.value}. ` : '• ';
        for (const inner of it.blocks) {
          block(chapter, inner, cite, inner.type === 'p' || inner.type === 'h' ? mark : '');
          mark = '';
        }
      }
    } else if (b.type === 'quote') {
      if (cite) { b.blocks.forEach((inner) => block(chapter, inner, true)); return; }
      put(`<cite${idAttr}>\n`);
      b.blocks.forEach((inner) => block(chapter, inner, true));
      put('</cite>\n');
    } else if (b.type === 'table') {
      put(`<table${idAttr}>\n`);
      for (const row of b.rows) {
        put('<tr>');
        for (const cell of row) {
          const tag = cell.head ? 'th' : 'td';
          put(`<${tag}${cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ''}>`);
          inline(cell.c);
          put(`</${tag}>`);
        }
        put('</tr>\n');
      }
      put('</table>\n');
    }
  };

  const contents = new Map();
  const walkToc = (list) => list.forEach((e) => {
    if (!e.anchor && !contents.has(e.chapter)) contents.set(e.chapter, e.title);
    walkToc(e.children);
  });
  walkToc(model.toc);

  chapters.forEach((c, i) => {
    const blocks = toBlocks(c.root);
    put(`<section id="chapter-${i + 1}">\n`);
    if (blocks[0]?.type === 'h') {
      const head = blocks.shift();
      put('<title>');
      paragraphs(head.c, idOf(i, head));
      put('</title>\n');
    } else if (!model.fixed && contents.has(i) && chapters.length > 1 && !plainText(blocks[0]?.c).includes(contents.get(i))) {
      put(`<title><p>${escapeXml(contents.get(i))}</p></title>\n`);
    }
    const before = out.length;
    blocks.forEach((b) => block(i, b, false));
    if (out.length === before) put('<empty-line/>\n');
    put('</section>\n');
  });

  const cover = pictures.get(model.cover);
  const today = new Date().toISOString().slice(0, 10);
  const year = /\d{4}/.exec(meta.date)?.[0] || '';
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description>
<title-info>
<genre>unrecognised</genre>
${authors(meta.author)}
<book-title>${escapeXml(meta.title)}</book-title>
${meta.description ? `<annotation><p>${escapeXml(meta.description)}</p></annotation>\n` : ''}${year ? `<date>${year}</date>\n` : ''}${cover ? `<coverpage><image l:href="#${cover.id}"/></coverpage>\n` : ''}<lang>${language}</lang>
</title-info>
<document-info>
<author><nickname>MyEBookReader</nickname></author>
<program-used>MyEBookReader</program-used>
<date value="${today}">${today}</date>
<id>${uuid()}</id>
<version>1.0</version>
</document-info>
${meta.publisher || year ? `<publish-info>${meta.publisher ? `<publisher>${escapeXml(meta.publisher)}</publisher>` : ''}${year ? `<year>${year}</year>` : ''}</publish-info>\n` : ''}</description>
<body>
`;
  const encoder = new TextEncoder();
  const body = out.map((p) => (typeof p === 'string' ? p
    : escapeXml((p.to.anchor && placed.get(`${p.to.chapter}#${p.to.anchor}`)) || `chapter-${p.to.chapter + 1}`))).join('');
  const parts = [encoder.encode(`${head}${body}</body>\n`)];
  for (const pic of pictures.values()) {
    parts.push(encoder.encode(`<binary id="${pic.id}" content-type="${pic.mime}">${bytesToBase64(pic.bytes)}</binary>\n`));
  }
  parts.push(encoder.encode('</FictionBook>\n'));
  return joinBytes(parts);
}
