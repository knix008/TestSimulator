export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function attr(value) {
  return escapeHtml(value);
}

function safeUrl(href) {
  const url = String(href || '').trim();
  if (!/^(https?:|mailto:)/i.test(url)) return '';
  if (/[\s"'<>]/.test(url)) return '';
  return url;
}

function fileByRef(href, files) {
  const match = /^attachment:([A-Za-z0-9_-]+)$/.exec(String(href || '').trim());
  if (!match) return null;
  return (files || []).find((file) => file.id === match[1]) || null;
}

/** Where a picture sits: on its own line at the left, centre or right, or floating with the text around it. */
export const IMAGE_ALIGNS = ['left', 'center', 'right', 'float-left', 'float-right'];
const IMAGE_MAX = 2400;

/** "{width=320 align=center}" after a picture → { width: 320, align: 'center' } (unknown parts are dropped). */
export function imageOptions(text) {
  const out = {};
  for (const [, key, value] of String(text || '').matchAll(/(\w+)\s*=\s*([\w-]+)/g)) {
    if (key === 'width' && Number(value) > 0) out.width = Math.max(16, Math.min(IMAGE_MAX, Math.round(Number(value))));
    if (key === 'align' && IMAGE_ALIGNS.includes(value)) out.align = value;
  }
  return out;
}

/** The Markdown after a picture for its size and place; nothing for a picture as it came. */
export function imageSuffix(options = {}) {
  const parts = [];
  const width = Math.round(Number(options.width) || 0);
  if (width > 0) parts.push(`width=${Math.max(16, Math.min(IMAGE_MAX, width))}`);
  if (IMAGE_ALIGNS.includes(options.align) && options.align !== 'left') parts.push(`align=${options.align}`);
  return parts.length ? `{${parts.join(' ')}}` : '';
}

function imageTag(src, alt, file, options = {}) {
  const name = file?.name || alt || 'image';
  const id = file?.id ? ` data-file="${attr(file.id)}"` : '';
  const align = IMAGE_ALIGNS.includes(options.align) ? options.align : '';
  const place = align && align !== 'left' ? ` data-align="${align}"` : '';
  const size = options.width ? ` data-width="${options.width}" style="width:${options.width}px"` : '';
  return `<img class="md-image${align && align !== 'left' ? ` img-${align}` : ''}" src="${attr(src)}" alt="${attr(alt || name)}" data-name="${attr(name)}"${id}${place}${size}>`;
}

function fileLink(href, label, file) {
  const name = file?.name || label || 'file';
  const id = file?.id ? ` data-file="${attr(file.id)}"` : '';
  return `<a class="file-link" href="${attr(href)}" data-name="${attr(name)}"${id} download="${attr(name)}">${label || escapeHtml(name)}</a>`;
}

/** Colours of a status label ({status:green|Done}). */
export const STATUS_COLORS = ['grey', 'blue', 'green', 'yellow', 'red', 'purple'];
/** Kinds of panel (> [!INFO] text). */
export const PANEL_KINDS = ['info', 'note', 'tip', 'success', 'warning', 'error'];

function inline(source, files) {
  return source
    .replace(/\{status:(grey|blue|green|yellow|red|purple)\|([^}|]{1,40})\}/gi, (_match, color, label) => `<span class="lozenge lz-${color.toLowerCase()}" data-status="${color.toLowerCase()}">${label.trim()}</span>`)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}\n]*)\})?/g, (_match, alt, href, extra) => {
      const file = fileByRef(href, files);
      const options = imageOptions(extra);
      if (file && /^data:image\//i.test(file.data || '')) return imageTag(file.data, alt, file, options);
      if (file) return fileLink(file.data || '', alt || escapeHtml(file.name), file);
      if (/^data:image\//i.test(href)) return imageTag(href, alt, null, options);
      const url = safeUrl(href);
      if (url && /^https?:/i.test(url)) return imageTag(url, alt, null, options);
      return alt;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label, href) => {
      const file = fileByRef(href, files);
      if (file) return fileLink(file.data || '', label, file);
      if (/^data:(image|text|application)\//i.test(href)) return fileLink(href, label, null);
      const url = safeUrl(href);
      if (!url) return label;
      if (/^mailto:/i.test(url)) return `<a href="${attr(url)}">${label}</a>`;
      return `<a href="${attr(url)}" data-external="${attr(url)}">${label}</a>`;
    });
}

/** How the picture places look outside the program (exported HTML, Word, PDF). */
export const IMAGE_CSS = '.panel{margin:10px 0;padding:10px 12px;border:1px solid #4c8ef7;border-left-width:4px;border-radius:6px;background:#eef4fe}.panel-note{border-color:#8f7ee7;background:#f3f0fd}.panel-tip,.panel-success{border-color:#22a06b;background:#e9f7f0}.panel-warning{border-color:#e2a400;background:#fff7e0}.panel-error{border-color:#d93a3a;background:#fdeeee}.lozenge{padding:0 6px;border-radius:4px;font-size:.78em;font-weight:700;text-transform:uppercase;background:#dfe1e6}.lz-blue{background:#deebff}.lz-green{background:#e3fcef}.lz-yellow{background:#fff0b3}.lz-red{background:#ffebe6}.lz-purple{background:#eae6ff}li.task-item{list-style:none}img.md-image{display:block;height:auto;margin:8px 0}img.img-center{margin-left:auto;margin-right:auto}img.img-right{margin-left:auto}img.img-float-left{float:left;margin:4px 14px 8px 0}img.img-float-right{float:right;margin:4px 0 8px 14px}';

/** The Markdown with its n-th task (from 0, outside code) ticked or not. */
export function toggleTask(markdown, index, done) {
  let count = -1;
  let fence = false;
  return String(markdown || '').split('\n').map((line) => {
    if (/^\s*```/.test(line)) { fence = !fence; return line; }
    if (fence) return line;
    const match = /^(\s*[-*]\s+)\[( |x|X)\](\s+.*)$/.exec(line);
    if (!match) return line;
    count += 1;
    if (count !== index) return line;
    const next = done ?? match[2] === ' ';
    return `${match[1]}[${next ? 'x' : ' '}]${match[3]}`;
  }).join('\n');
}

/** Markdown label for a file that was just added to a page or a document. */
export function writingEmbed(file) {
  const name = String(file?.name || 'file').replace(/[[\]()\n\r]/g, ' ').trim().slice(0, 80) || 'file';
  const image = /^image\//i.test(file?.mime || '') || /^data:image\//i.test(file?.data || '');
  return image ? `![${name}](attachment:${file.id})` : `[${name}](attachment:${file.id})`;
}

function isRule(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function table(rows, files) {
  const split = rows.map((row) => row.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim()));
  const head = split.length > 1 && isRule(split[1]) ? split[0] : null;
  const body = head ? split.slice(2) : split;
  const header = head ? `<thead><tr>${head.map((cell) => `<th>${inline(cell, files)}</th>`).join('')}</tr></thead>` : '';
  const rendered = body.filter((row) => !isRule(row)).map((row) => `<tr>${row.map((cell) => `<td>${inline(cell, files)}</td>`).join('')}</tr>`).join('');
  return `<table>${header}<tbody>${rendered}</tbody></table>`;
}

/** A small Markdown subset for descriptions, comments and the guides: headings, lists, tables, quotes, code, links, images. */
// Container blocks, each marker on its own line:
//   [[toggle]] Title … [[/toggle]]                     a block that folds open (its body under the title)
//   [[columns]] … [[column]] … [[/columns]]            side-by-side columns
//   [[synced:ID]] … [[/synced]]                        a synced block: other pages show it by [[synced-ref:ID]]
const CONTAINER = /^\[\[(toggle|\/toggle|columns|column|\/columns|synced:([A-Za-z0-9_-]+)|\/synced)\]\]\s*(.*)$/;

/**
 * Markdown → HTML. `options.editing` draws toggles open (the editor shows what is inside them).
 */
export function renderMarkdown(source, files = [], options = {}) {
  const text = String(source ?? '').replace(/\r\n/g, '\n');
  if (!/^\s*\[\[(toggle|columns|synced:)/m.test(text)) return renderFlat(text, files);
  const root = { kind: 'root', items: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const target = () => (top().kind === 'columns' ? top().cols[top().cols.length - 1] : top().items);
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('```')) fenced = !fenced;
    const marker = fenced ? null : CONTAINER.exec(line.trim());
    if (marker) {
      const word = marker[1];
      if (word === 'toggle') { const node = { kind: 'toggle', title: marker[3], items: [] }; target().push(node); stack.push(node); continue; }
      if (word === 'columns') { const node = { kind: 'columns', cols: [[]] }; target().push(node); stack.push(node); continue; }
      if (word === 'column' && top().kind === 'columns') { top().cols.push([]); continue; }
      if (marker[2]) { const node = { kind: 'synced', id: marker[2], items: [] }; target().push(node); stack.push(node); continue; }
      const closes = { '/toggle': 'toggle', '/columns': 'columns', '/synced': 'synced' }[word];
      if (closes && stack.length > 1 && top().kind === closes) { stack.pop(); continue; }
    }
    const items = target();
    if (typeof items[items.length - 1] === 'string') items[items.length - 1] += `\n${line}`;
    else items.push(line);
  }
  const render = (items) => items.map((item) => (typeof item === 'string' ? renderFlat(item, files) : node(item))).join('');
  const node = (item) => {
    if (item.kind === 'toggle') {
      const body = render(item.items) || (options.editing ? '<p><br></p>' : '');
      return `<details class="toggle" data-toggle="1"${options.editing ? ' open' : ''}><summary>${inline(escapeHtml(item.title || ''), files) || (options.editing ? '<br>' : '')}</summary><div class="toggle-body">${body}</div></details>`;
    }
    if (item.kind === 'columns') return `<div class="columns" data-columns="${item.cols.length}">${item.cols.map((col) => `<div class="md-column" data-column="1">${render(col) || '<p><br></p>'}</div>`).join('')}</div>`;
    return `<div class="synced" data-synced="${escapeHtml(item.id)}">${render(item.items) || '<p><br></p>'}</div>`;
  };
  return render(root.items);
}

function renderFlat(source, files = []) {
  const lines = escapeHtml(source).replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let list = null;
  let paragraph = [];
  let code = null;
  let grid = null;
  let panel = null;
  const closePanel = () => {
    if (!panel) return;
    html += `<div class="panel panel-${panel.kind}" data-panel="${panel.kind}"><div class="panel-body">${panel.lines.map((line) => inline(line, files)).join('<br>')}</div></div>`;
    panel = null;
  };
  const flushParagraph = () => {
    if (!paragraph.length) return;
    html += `<p>${paragraph.map((line) => inline(line, files)).join('<br>')}</p>`;
    paragraph = [];
  };
  const closeList = () => {
    if (!list) return;
    // A numbered list that goes on after a picture or a paragraph keeps its numbers (2., 3. …).
    html += list.type === 'ol' ? `<ol${list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.join('')}</ol>` : `<ul>${list.items.join('')}</ul>`;
    list = null;
  };
  const closeTable = () => {
    if (!grid) return;
    html += table(grid, files);
    grid = null;
  };
  const flush = () => { flushParagraph(); closeList(); closeTable(); closePanel(); };
  for (const line of lines) {
    if (code) {
      if (line.trim() === '```') {
        html += `<pre><code>${code.join('\n')}</code></pre>`;
        code = null;
      } else code.push(line);
      continue;
    }
    if (line.trim().startsWith('```')) {
      flush();
      code = [];
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.trim().startsWith('|')) {
      flushParagraph();
      closeList();
      grid = grid || [];
      grid.push(line.trim());
      continue;
    }
    closeTable();
    // A panel: "> [!INFO] text", and the quoted lines right under it.
    const panelStart = /^&gt;\s?\[!(info|note|tip|success|warning|error)\]\s*(.*)$/i.exec(line);
    if (panelStart) {
      flush();
      panel = { kind: panelStart[1].toLowerCase(), lines: panelStart[2] ? [panelStart[2]] : [] };
      continue;
    }
    const panelMore = panel && /^&gt;\s?(.*)$/.exec(line);
    if (panelMore) { panel.lines.push(panelMore[1]); continue; }
    closePanel();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html += `<h${level}>${inline(heading[2], files)}</h${level}>`;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flush();
      html += '<hr>';
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list || list.type !== 'ul') { closeList(); list = { type: 'ul', items: [] }; }
      // A task: "- [ ] to do", "- [x] done".
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(bullet[1]);
      if (task) {
        const done = task[1] !== ' ';
        list.items.push(`<li class="task-item${done ? ' done' : ''}" data-task="${done ? 'done' : 'todo'}"><input type="checkbox" class="task-box"${done ? ' checked' : ''} aria-label="${done ? 'done' : 'to do'}">${inline(task[2], files)}</li>`);
        continue;
      }
      list.items.push(`<li>${inline(bullet[1], files)}</li>`);
      continue;
    }
    const numbered = /^(\d+)\.\s+(.*)$/.exec(line);
    if (numbered) {
      flushParagraph();
      if (!list || list.type !== 'ol') { closeList(); list = { type: 'ol', items: [], start: Number(numbered[1]) || 1 }; }
      list.items.push(`<li>${inline(numbered[2], files)}</li>`);
      continue;
    }
    const quote = /^&gt;\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      html += `<blockquote>${inline(quote[1], files)}</blockquote>`;
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  if (code) html += `<pre><code>${code.join('\n')}</code></pre>`;
  flush();
  return html;
}

/** HTML, Word, and Markdown for one page or document. Images stay inside the file. */
export function writingExport(title, body, files = []) {
  const safeTitle = escapeHtml(title || 'Page');
  const htmlBody = renderMarkdown(body || '', files);
  const style = `body{font-family:sans-serif;max-width:760px;margin:32px auto;line-height:1.5}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}${IMAGE_CSS}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>${style}</style></head><body><h1>${safeTitle}</h1>${htmlBody}</body></html>`;
  const markdown = String(body || '').replace(/\(attachment:([A-Za-z0-9_-]+)\)/g, (match, id) => {
    const file = (files || []).find((item) => item.id === id);
    return file?.data ? `(${file.data})` : match;
  });
  const filename = String(title || 'page').replace(/[^\w가-힣.-]+/g, '_').replace(/^_|_$/g, '') || 'page';
  return { html, markdown, filename };
}
