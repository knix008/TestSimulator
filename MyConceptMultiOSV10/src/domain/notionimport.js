// Importing a Notion export (Markdown & CSV or HTML, as a ZIP, possibly with ZIPs inside):
// folders become sub-pages, "Name <32 hex>" ids are stripped, a CSV with its folder becomes a
// database whose rows keep their page content, column types are guessed, relations are resolved,
// pictures and attachments are stored in the workspace, links between pages point at the new pages,
// and Notion's HTML-flavoured Markdown (<aside> callouts, <details> toggles) is understood.
import { unzip } from '../export/unzip.js';
import { bytesToBase64 } from '../export/files.js';
import { createBlock, walk } from './blocks.js';
import { guessColumnTypes, htmlToBlocks, markdownToBlocks, parseCsv, rowFromCsv } from './markdown.js';
import { createDatabase, createProperty } from './database.js';
import { plainText } from './richtext.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', txt: 'text/plain', json: 'application/json', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
export const mimeOfName = (name) => MIME[String(name).split('.').pop().toLowerCase()] ?? 'application/octet-stream';

const HEX = /\s([0-9a-f]{32})$/i;
const DOC = /\.(md|markdown|csv|html?)$/i;
/** "Page 1a2b…(32 hex).md" → "Page". */
export const cleanName = (name) => String(name).replace(/\.[^./]+$/, '').replace(/_all$/, '').replace(HEX, '').trim();
const hashOf = (name) => HEX.exec(String(name).replace(/\.[^./]+$/, '').replace(/_all$/, ''))?.[1]?.toLowerCase() ?? null;
const base = (path) => path.replace(/\.[^./]+$/, '').replace(/_all$/, '');
const dirOf = (path) => path.split('/').slice(0, -1).join('/');

/** "../a%20b/c.md" relative to "x/y" → "x/a b/c.md" (null for web links). */
export function resolvePath(folder, href) {
  let target = String(href ?? '').trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0];
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  try { target = decodeURIComponent(target); } catch { /* keep */ }
  const parts = folder ? folder.split('/') : [];
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** Every file of the archive, ZIPs inside it unpacked in place. */
export function expandEntries(entries, prefix = '') {
  const out = [];
  for (const entry of entries) {
    if (/\.zip$/i.test(entry.name)) {
      try { out.push(...expandEntries(unzip(entry.data), prefix)); continue; } catch { /* stored as a file */ }
    }
    if (/(^|\/)(__MACOSX|\.DS_Store)/.test(entry.name)) continue;
    out.push({ name: `${prefix}${entry.name}`, data: entry.data });
  }
  return out;
}

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** Notion's dates ("November 30, 2026 9:00 AM", "2026년 11월 30일 오후 3:00", ranges with →) as "2026-11-30 09:00". */
export function notionDate(text) {
  const one = (value) => {
    const v = value.trim();
    let m = /^([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?(?:\s*\([^)]*\))?$/i.exec(v);
    let y; let mo; let d; let hh = null; let mm = null; let ampm = null;
    if (m && MONTHS[m[1].toLowerCase()]) { [, , d, y, hh, mm, ampm] = m; mo = MONTHS[m[1].toLowerCase()]; }
    else if ((m = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s*(오전|오후)?\s*(\d{1,2}):(\d{2}))?$/.exec(v))) { [, y, mo, d] = m; if (m[5]) { hh = m[5]; mm = m[6]; ampm = m[4] === '오후' ? 'PM' : m[4] === '오전' ? 'AM' : null; } }
    else if ((m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(v))) { [, y, mo, d, hh, mm] = m; }
    else return null;
    let hour = hh == null ? null : Number(hh);
    if (hour != null && ampm) { if (ampm.toUpperCase() === 'PM' && hour < 12) hour += 12; if (ampm.toUpperCase() === 'AM' && hour === 12) hour = 0; }
    return `${y}-${pad(mo)}-${pad(d)}${hour != null ? ` ${pad(hour)}:${mm}` : ''}`;
  };
  const parts = String(text ?? '').split(/\s*→\s*/);
  const a = one(parts[0] ?? '');
  if (!a) return null;
  const b = parts[1] ? one(parts[1]) ?? (/^\d{1,2}:\d{2}\s*(AM|PM)?$/i.test(parts[1].trim()) ? `${a.slice(0, 10)} ${one(`January 1, 2000 ${parts[1].trim()}`).slice(11)}` : null) : null;
  return b ? `${a} → ${b}` : a;
}

/** Notion's <aside> callouts as "> 💡 text" quotes the Markdown reader turns into callouts. */
export function asideToCallout(markdown) {
  return String(markdown).replace(/<aside>\s*\n?([\s\S]*?)\n?\s*<\/aside>/g, (m, inner) => {
    const lines = inner.replace(/^\s+|\s+$/g, '').split('\n');
    if (!/^\p{Extended_Pictographic}/u.test(lines[0] ?? '')) lines[0] = `💡 ${lines[0] ?? ''}`;
    return lines.map((line) => `> ${line}`).join('\n');
  });
}

/** Cells of the first <table class="collection-content"> of a Notion HTML export: { header, rows: [{ cells, href }] }. */
function htmlCollection(html) {
  const table = /<table class="collection-content">([\s\S]*?)<\/table>/i.exec(html);
  if (!table) return null;
  const text = (cell) => plainText(cell.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(span|a)>\s*<(span|a)/g, '</$1>, <$2')).replace(/\s+,/g, ',').trim();
  const header = [...(/<thead>([\s\S]*?)<\/thead>/i.exec(table[1])?.[1] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => text(m[1]));
  const rows = [...(/<tbody>([\s\S]*?)<\/tbody>/i.exec(table[1])?.[1] ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => {
    const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
    return { cells: cells.map(text), href: /href="([^"]+)"/.exec(cells[0] ?? '')?.[1] ?? null };
  });
  return { header, rows };
}

/** The page body of a Notion HTML export (title, cover/icon headers and the properties table left out). */
function htmlBody(html) {
  const title = /<h1 class="page-title">([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const icon = /<(?:div|span) class="page-header-icon[^"]*"><span class="icon">([^<]+)<\/span>/i.exec(html)?.[1] ?? null;
  let body = /<div class="page-body">([\s\S]*)<\/div>\s*<\/article>/i.exec(html)?.[1] ?? /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  body = body.replace(/<table class="collection-content">[\s\S]*?<\/table>/gi, '')
    // Callouts: <figure class="callout"><div><span class="icon">💡</span></div><div>text</div></figure>
    .replace(/<figure class="block-color-[\w-]+ callout"[^>]*>|<figure class="callout"[^>]*>/gi, '<blockquote data-callout>')
    .replace(/<blockquote data-callout>\s*<div[^>]*>\s*<span class="icon">([^<]*)<\/span>\s*<\/div>\s*<div[^>]*>([\s\S]*?)<\/div>\s*<\/figure>/gi, (m, ic, inner) => `<blockquote>${ic} ${inner}</blockquote>`)
    .replace(/<ul class="toggle">\s*<li>([\s\S]*?)<\/li>\s*<\/ul>/gi, '$1');
  return { title: title ? plainText(title).trim() : null, icon, body };
}

const QUOTE_EMOJI = /^(\p{Extended_Pictographic}(?:️)?)\s*/u;

/**
 * Imports the files of a Notion export under one new page (inside the caller's change).
 * `entries`: [{ name, data: Uint8Array }]. Returns the holder page.
 */
export function importNotionExport(ws, entries, { name = 'Notion', language = 'ko', parent = { type: 'workspace', section: 'private' } } = {}) {
  const all = expandEntries(entries);
  const decoder = new TextDecoder();
  // A single wrapping folder without a page of its own (Export-…/) is skipped.
  const roots = new Set(all.map((e) => e.name.split('/')[0]));
  let strip = '';
  if (roots.size === 1 && all.every((e) => e.name.includes('/'))) {
    const [root] = roots;
    if (!all.some((e) => base(e.name) === root && DOC.test(e.name))) strip = `${root}/`;
  }
  const list = all.map((e) => ({ name: e.name.slice(strip.length), data: e.data })).filter((e) => e.name && !e.name.endsWith('/'));
  const holder = ws.createPage({ parent, title: name, icon: '📦' });

  // Pictures and attachments.
  const files = new Map();
  for (const entry of list) {
    if (DOC.test(entry.name)) continue;
    const type = mimeOfName(entry.name);
    files.set(entry.name, { src: ws.addFile({ name: entry.name.split('/').pop(), type, size: entry.data.length, data: `data:${type};base64,${bytesToBase64(entry.data)}` }), name: entry.name.split('/').pop(), type });
  }

  // Documents: "X_all.csv" wins over "X.csv"; Markdown wins over HTML of the same page.
  const docs = new Map();
  for (const entry of list.filter((e) => DOC.test(e.name))) {
    const key = base(entry.name);
    const kind = /\.csv$/i.test(entry.name) ? 'csv' : /\.html?$/i.test(entry.name) ? 'html' : 'md';
    const prev = docs.get(`${kind === 'csv' ? 'csv:' : ''}${key}`);
    if (prev && (kind === 'csv' ? !/_all\.csv$/i.test(entry.name) : prev.kind === 'md')) continue;
    docs.set(`${kind === 'csv' ? 'csv:' : ''}${key}`, { path: entry.name, key, kind, text: decoder.decode(entry.data) });
  }
  const pages = new Map(); // key (path without extension) → page
  const byHash = new Map();
  const remember = (key, page) => { pages.set(key, page); const h = hashOf(key.split('/').pop()); if (h) byHash.set(h, page); };
  const parentFor = (key) => {
    const folder = dirOf(key);
    if (!folder) return holder;
    if (pages.has(folder)) return pages.get(folder);
    // A folder without a page of its own becomes a plain page.
    const page = ws.createPage({ parent: { type: 'page', id: parentFor(folder).id }, title: cleanName(folder.split('/').pop()) });
    remember(folder, page);
    return page;
  };
  const sorted = [...docs.values()].sort((a, b) => a.key.split('/').length - b.key.split('/').length || (a.kind === 'csv' ? -1 : 0) - (b.kind === 'csv' ? -1 : 0) || a.key.localeCompare(b.key));
  const relationCols = [];
  const rowDocs = new Set();

  // Pass 1: every page exists (so links between them can be resolved), databases get their rows.
  for (const doc of sorted) {
    if (pages.has(doc.key) && doc.kind !== 'csv') continue;
    if (rowDocs.has(doc.key)) continue;
    let table = null;
    if (doc.kind === 'csv') {
      const rows = parseCsv(doc.text.replace(/^﻿/, ''));
      if (rows.length) table = { header: rows[0], rows: rows.slice(1).map((cells) => ({ cells, href: null })) };
    } else if (doc.kind === 'html') table = htmlCollection(doc.text);
    const host = parentFor(doc.key);
    if (!table) {
      const page = pages.get(doc.key) ?? ws.createPage({ parent: { type: 'page', id: host.id }, title: cleanName(doc.key.split('/').pop()) });
      remember(doc.key, page);
      continue;
    }
    // A database: the CSV (or the HTML table) and the folder of row pages beside it.
    const { header, rows } = table;
    const cells = rows.map((r) => r.cells.map((c) => String(c ?? '')));
    const relationIdx = new Set();
    header.forEach((h, i) => {
      if (!i) return;
      const values = cells.map((r) => r[i]).filter((v) => v && v.trim());
      if (values.length && values.every((v) => /\([^()]*(\.(md|html?)|notion\.so\/[^()]*[0-9a-f]{32})\)/i.test(v))) relationIdx.add(i);
    });
    // Notion's dates read as dates.
    for (const row of cells) header.forEach((h, i) => { if (i && !relationIdx.has(i)) { const d = notionDate(row[i]); if (d) row[i] = d; } });
    const types = guessColumnTypes(header, cells).map((type, i) => (relationIdx.has(i) ? 'text' : type));
    header.forEach((h, i) => { if (/^(status|상태)$/i.test(h) && types[i] === 'select') types[i] = 'status'; });
    const database = createDatabase({ language, properties: [] });
    database.properties.title.name = header[0] || database.properties.title.name;
    const props = [database.properties.title];
    header.slice(1).forEach((h, j) => {
      const i = j + 1;
      const prop = createProperty(types[i], h || `${language === 'ko' ? '열' : 'Column'} ${i + 1}`, { language, ...(types[i] === 'status' ? { options: [] } : {}) });
      database.properties[prop.id] = prop;
      database.propertyOrder.push(prop.id);
      props.push(prop);
    });
    const dbPage = pages.get(doc.key) ?? ws.createPage({ parent: { type: 'page', id: host.id }, title: cleanName(doc.key.split('/').pop()), database, icon: null });
    if (!dbPage.database) { const p = ws.touch(dbPage.id); p.database = database; }
    remember(doc.key, dbPage);
    // Row pages live in the folder named like the database.
    const folderDocs = [...docs.values()].filter((d) => d.kind !== 'csv' && dirOf(d.key) === doc.key);
    const unused = new Set(folderDocs);
    rows.forEach((row, r) => {
      const values = rowFromCsv(ws, props, cells[r].map((c, i) => (relationIdx.has(i) ? '' : c)), language);
      const page = ws.createPage({ parent: { type: 'database', id: dbPage.id }, title: values.title, props: values.props });
      let match = row.href ? folderDocs.find((d) => d.key === base(resolvePath(dirOf(doc.path), row.href) ?? '')) : null;
      match ??= [...unused].find((d) => cleanName(d.key.split('/').pop()) === values.title.trim());
      if (match) { unused.delete(match); rowDocs.add(match.key); remember(match.key, page); match.row = { props, dbPage }; }
      for (const i of relationIdx) relationCols.push({ row: page, prop: props[i], value: cells[r][i], folders: [doc.key, dirOf(doc.path)] });
    });
    // Pages in the folder that are not rows (sub-pages of the database page) stay pages.
  }

  // Relations: "Name (Other%20DB/Name%20abc.md)" → the row made from that file.
  const relationTargets = new Map();
  for (const { row, prop, value, folders } of relationCols) {
    const ids = [];
    for (const m of String(value).matchAll(/\(([^()]+)\)/g)) {
      const href = m[1].trim();
      const hash = [...href.matchAll(/([0-9a-f]{32})/gi)].at(-1)?.[1]?.toLowerCase();
      const target = folders.map((f) => resolvePath(f, href)).map((path) => path && pages.get(base(path))).find(Boolean) ?? (hash ? byHash.get(hash) : null);
      if (target) ids.push(target.id);
    }
    if (!ids.length) continue;
    const p = ws.touch(row.id);
    p.props[prop.id] = ids;
    const target = ws.page(ids[0]);
    if (target?.parent?.type === 'database') relationTargets.set(prop, target.parent.id);
  }
  for (const [prop, dbId] of relationTargets) {
    // The property object lives in the database page that was just created; switch it to a relation.
    for (const db of ws.databases()) {
      const live = db.database.properties[prop.id];
      if (live) { ws.touch(db.id); Object.assign(live, createProperty('relation', live.name, { language, databaseId: dbId }), { id: live.id }); }
    }
  }

  // Pass 2: page content, with links, pictures and attachments pointed at the imported things.
  const tokens = [];
  const token = (value) => { tokens.push(value); return `MCTOKEN${tokens.length - 1}MCTOKEN`; };
  const linkTarget = (folder, href) => {
    const path = resolvePath(folder, href);
    const hash = [...String(href).matchAll(/([0-9a-f]{32})/gi)].at(-1)?.[1]?.toLowerCase();
    if (path && pages.has(base(path))) return { page: pages.get(base(path)) };
    if (path && files.has(path)) return { file: files.get(path) };
    if (hash && byHash.has(hash) && /notion\.so/i.test(href)) return { page: byHash.get(hash) };
    return null;
  };
  for (const doc of docs.values()) {
    if (doc.kind === 'csv') continue;
    const page = pages.get(doc.key);
    if (!page) continue;
    const folder = dirOf(doc.path);
    let blocks;
    let title = null;
    let icon = null;
    if (doc.kind === 'md') {
      let text = asideToCallout(doc.text.replace(/^﻿/, ''));
      // Pictures, whole-line attachment / sub-page links, inline links.
      text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, href) => { const t = linkTarget(folder, href); return t?.file ? `![${alt}](${t.file.src})` : m; });
      text = text.replace(/^([ \t]*)\[([^\]]+)\]\(([^)]+)\)[ \t]*$/gm, (m, lead, label, href) => {
        const t = linkTarget(folder, href);
        if (t?.file) return `${lead}${token({ file: t.file, label })}`;
        if (t?.page && t.page.parent?.type === 'page' && t.page.parent.id === page.id) return `${lead}${token({ page: t.page })}`;
        return m;
      });
      text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => { const t = linkTarget(folder, href); return t?.page ? `[${label}](page:${t.page.id})` : t?.file ? label : m; });
      const parsed = markdownToBlocks(text, { takeTitle: true });
      title = parsed.title;
      blocks = parsed.blocks;
      // A row page repeats its properties ("Status: Done") under the title.
      if (doc.row) {
        const names = new Set(doc.row.props.map((p) => p.name));
        while (blocks[0]?.type === 'text' && names.has(plainText(blocks[0].text).split(':')[0].trim())) blocks.shift();
      }
    } else {
      const parsed = htmlBody(doc.text);
      title = parsed.title;
      icon = parsed.icon;
      const html = parsed.body
        .replace(/<img([^>]*?)src="([^"]+)"/gi, (m, pre, src) => { const t = linkTarget(folder, src); return t?.file ? `<img${pre}src="${t.file.src}"` : m; })
        .replace(/<a([^>]*?)href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/gi, (m, pre, href, post, label) => {
          const t = linkTarget(folder, href);
          if (t?.page) return t.page.parent?.type === 'page' && t.page.parent.id === page.id && /class="[^"]*link-to-page/.test(m + pre) ? `<p>${token({ page: t.page })}</p>` : `<a href="page:${t.page.id}">${label}</a>`;
          if (t?.file) return /<img/i.test(label) ? label : `<p>${token({ file: t.file, label: plainText(label) })}</p>`;
          return m;
        });
      blocks = htmlToBlocks(html);
      if (blocks[0]?.type === 'h1' && title && plainText(blocks[0].text).trim() === title) blocks.shift();
    }
    // Tokens → file / sub-page blocks; quotes that start with an emoji → callouts.
    const fix = (list) => {
      for (let i = 0; i < list.length; i++) {
        const block = list[i];
        const m = /^MCTOKEN(\d+)MCTOKEN$/.exec(plainText(block.text ?? '').trim());
        if (m) {
          const t = tokens[Number(m[1])];
          list[i] = t.page ? createBlock('page', '', { pageId: t.page.id }) : t.file.type.startsWith('image/') ? createBlock('image', '', { src: t.file.src }) : t.file.type.startsWith('video/') ? createBlock('video', '', { src: t.file.src }) : t.file.type.startsWith('audio/') ? createBlock('audio', '', { src: t.file.src }) : createBlock('file', '', { src: t.file.src, name: t.file.name });
          continue;
        }
        if (block.type === 'quote') {
          const q = QUOTE_EMOJI.exec(plainText(block.text ?? ''));
          if (q) { block.type = 'callout'; block.props = { ...block.props, icon: q[1] }; block.text = String(block.text).replace(new RegExp(`^${q[1]}\\s*`, 'u'), ''); }
        }
        if (block.type === 'image' && block.props.src && !/^(file:|https?:|data:)/.test(block.props.src)) {
          const t = linkTarget(folder, block.props.src);
          if (t?.file) block.props.src = t.file.src;
        }
        if (block.children?.length) fix(block.children);
      }
    };
    fix(blocks);
    // Keep the sub-page blocks pass 1 put on the page (for sub-pages the content does not link).
    const live = ws.touch(page.id);
    const linked = new Set();
    walk(blocks, (b) => { if ((b.type === 'page' || b.type === 'database') && b.props.pageId) linked.add(b.props.pageId); });
    const kept = (live.blocks ?? []).filter((b) => (b.type === 'page' || b.type === 'database') && !linked.has(b.props.pageId));
    live.blocks = [...blocks, ...kept];
    if (title && !doc.row) live.title = title;
    if (icon && !live.icon) live.icon = icon;
  }
  // Database pages made from a CSV point at their folder's sub-pages too (already as blocks).
  return holder;
}

/** True when the archive looks like a Notion export (32-hex ids in the file names). */
export const looksLikeNotion = (entries) => entries.some((e) => HEX.test(base(e.name.split('/').pop())) || /\.zip$/i.test(e.name));
