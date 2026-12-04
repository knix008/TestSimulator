// Export → DOCX: the rendered document (HTML) as a .docx file. Headings, paragraphs, bold, italic,
// underline, strikethrough, inline code, links, line breaks, bulleted / numbered / task lists (nested),
// quotes, code blocks, tables, rules and pictures (PNG, JPEG, GIF; others are drawn to PNG) become
// their DOCX counterparts with the standard named styles (Heading 1 …), so the document can be restyled.
// The file is a ZIP of XML parts (stored, not compressed: readers take either).

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMU_PER_PX = 9525;
const MAX_IMAGE_PX = 600; // about 16 cm: the text width of an A4 page with normal margins

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// ───────────────────────── ZIP (stored)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [[name, string | Uint8Array]] → the ZIP's bytes (no compression). */
export function zipStored(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? encoder.encode(content) : content;
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((sum, p) => sum + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

// ───────────────────────── HTML → WordprocessingML

const HEADINGS = { H1: 'Heading1', H2: 'Heading2', H3: 'Heading3', H4: 'Heading4', H5: 'Heading5', H6: 'Heading6' };
const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY']);

class Writer {
  constructor(loadImage) {
    this.loadImage = loadImage;
    this.links = []; // [id, url]
    this.media = []; // [id, name, bytes, ext]
    this.lists = []; // numbering instances: 'bullet' | 'decimal'
    this.pictures = 0;
  }

  rel() { return `rId${100 + this.links.length + this.media.length}`; }

  linkId(url) {
    const id = this.rel();
    this.links.push([id, url]);
    return id;
  }

  run(text, f) {
    if (!text) return '';
    const props = [
      f.code ? '<w:rStyle w:val="CodeChar"/>' : '',
      f.link ? '<w:rStyle w:val="Hyperlink"/>' : '',
      f.bold ? '<w:b/>' : '', f.italic ? '<w:i/>' : '', f.underline ? '<w:u w:val="single"/>' : '', f.strike ? '<w:strike/>' : '',
      f.mark ? '<w:highlight w:val="yellow"/>' : '',
      f.sup ? '<w:vertAlign w:val="superscript"/>' : f.sub ? '<w:vertAlign w:val="subscript"/>' : '',
    ].join('');
    return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  }

  async picture(img) {
    const loaded = await this.loadImage(img.getAttribute('src') ?? '').catch(() => null);
    if (!loaded) return img.getAttribute('alt') ? this.run(`[${img.getAttribute('alt')}]`, {}) : '';
    const { bytes, ext, width, height } = loaded;
    const scale = Math.min(1, MAX_IMAGE_PX / Math.max(1, width));
    const cx = Math.round(width * scale * EMU_PER_PX);
    const cy = Math.round(height * scale * EMU_PER_PX);
    const id = this.rel();
    this.pictures += 1;
    const n = this.pictures;
    this.media.push([id, `image${n}.${ext}`, bytes, ext]);
    const alt = xml(img.getAttribute('alt') ?? '');
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${ext}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  /** The runs of an element's inline content. */
  async inline(node, f = {}) {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out += this.run(f.pre ? child.textContent : child.textContent.replace(/\s+/g, ' '), f); continue; }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName;
      if (BLOCKS.has(tag)) continue; // handled by the block walk
      if (tag === 'BR') { out += '<w:r><w:br/></w:r>'; continue; }
      if (tag === 'IMG') { out += await this.picture(child); continue; }
      if (tag === 'INPUT' && child.type === 'checkbox') { out += this.run(child.checked ? '☒ ' : '☐ ', f); continue; }
      if (tag === 'SCRIPT' || tag === 'STYLE') continue;
      const next = { ...f };
      if (tag === 'B' || tag === 'STRONG') next.bold = true;
      if (tag === 'I' || tag === 'EM') next.italic = true;
      if (tag === 'U' || tag === 'INS') next.underline = true;
      if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') next.strike = true;
      if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') next.code = true;
      if (tag === 'MARK') next.mark = true;
      if (tag === 'SUP') next.sup = true;
      if (tag === 'SUB') next.sub = true;
      if (tag === 'A' && child.getAttribute('href') && !child.getAttribute('href').startsWith('#')) {
        out += `<w:hyperlink r:id="${this.linkId(child.getAttribute('href'))}" w:history="1">${await this.inline(child, { ...next, link: true })}</w:hyperlink>`;
        continue;
      }
      out += await this.inline(child, next);
    }
    return out;
  }

  paragraph(runs, { style, list, level = 0, border, shade, keepEmpty } = {}) {
    if (!runs && !keepEmpty) return '';
    const props = [
      style ? `<w:pStyle w:val="${style}"/>` : '',
      list !== undefined ? `<w:numPr><w:ilvl w:val="${Math.min(8, level)}"/><w:numId w:val="${list}"/></w:numPr>` : '',
      border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A0A0A0"/></w:pBdr>' : '',
      shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : '',
    ].join('');
    return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`;
  }

  /** The paragraphs (and tables) of a container's children; loose inline content becomes a paragraph. */
  async blocks(node, ctx = {}) {
    let out = '';
    let loose = [];
    const flush = async () => {
      if (!loose.length) return;
      const holder = node.ownerDocument.createElement('span');
      for (const n of loose) holder.appendChild(n.cloneNode(true));
      loose = [];
      const runs = await this.inline(holder, ctx.f ?? {});
      if (runs.replace(/<[^>]+>/g, '').trim() || runs.includes('<w:drawing>')) out += this.paragraph(runs, { style: ctx.style });
    };
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1 && BLOCKS.has(child.tagName)) { await flush(); out += await this.block(child, ctx); } else loose.push(child);
    }
    await flush();
    return out;
  }

  async block(el, ctx) {
    const tag = el.tagName;
    if (HEADINGS[tag]) return this.paragraph(await this.inline(el), { style: HEADINGS[tag] });
    if (tag === 'P' || tag === 'DT' || tag === 'SUMMARY' || tag === 'FIGCAPTION') return this.paragraph(await this.inline(el, ctx.f ?? {}), { style: ctx.style ?? (tag === 'FIGCAPTION' ? 'Caption' : undefined) });
    if (tag === 'HR') return this.paragraph('', { border: true, keepEmpty: true });
    if (tag === 'PRE') {
      const lines = el.textContent.replace(/\n$/, '').split('\n');
      return lines.map((line) => this.paragraph(this.run(line, { code: true, pre: true }) || '', { style: 'CodeBlock', keepEmpty: true })).join('');
    }
    if (tag === 'BLOCKQUOTE') return this.blocks(el, { ...ctx, style: 'Quote' });
    if (tag === 'UL' || tag === 'OL') {
      const level = (ctx.level ?? -1) + 1;
      const list = level === 0 || ctx.list === undefined ? this.newList(tag === 'OL' ? 'decimal' : 'bullet') : (ctx.kind === tag ? ctx.list : this.newList(tag === 'OL' ? 'decimal' : 'bullet'));
      let out = '';
      for (const li of el.children) if (li.tagName === 'LI') out += await this.listItem(li, { ...ctx, level, list, kind: tag });
      return out;
    }
    if (tag === 'LI') return this.listItem(el, ctx);
    if (tag === 'TABLE') return this.table(el);
    return this.blocks(el, ctx);
  }

  newList(kind) {
    this.lists.push(kind);
    return this.lists.length; // numId
  }

  async listItem(li, ctx) {
    // The item's own text (inline content and its first paragraph), then nested lists and other blocks.
    const own = li.ownerDocument.createElement('span');
    const rest = [];
    let tookParagraph = false;
    for (const child of li.childNodes) {
      if (child.nodeType === 1 && BLOCKS.has(child.tagName)) {
        if (child.tagName === 'P' && !tookParagraph && !own.textContent.trim()) { for (const n of child.childNodes) own.appendChild(n.cloneNode(true)); tookParagraph = true; } else rest.push(child);
      } else own.appendChild(child.cloneNode(true));
    }
    let out = this.paragraph(await this.inline(own), { style: 'ListParagraph', list: ctx.list, level: ctx.level, keepEmpty: true });
    for (const child of rest) out += await this.block(child, ctx);
    return out;
  }

  async table(el) {
    const rows = [...el.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr, :scope > tfoot > tr')];
    if (!rows.length) return '';
    const columns = Math.max(...rows.map((r) => [...r.children].reduce((n, c) => n + (Number(c.getAttribute('colspan')) || 1), 0)));
    const width = Math.floor(9000 / Math.max(1, columns));
    let body = '';
    for (const row of rows) {
      const header = row.parentElement?.tagName === 'THEAD' || [...row.children].every((c) => c.tagName === 'TH');
      let cells = '';
      for (const cell of row.children) {
        const span = Number(cell.getAttribute('colspan')) || 1;
        const align = cell.getAttribute('align') || cell.style?.textAlign || '';
        let content = await this.blocks(cell, { f: header ? { bold: true } : {} });
        if (!content) content = '<w:p/>';
        if (align === 'center' || align === 'right') content = content.replace(/<w:p>(<w:pPr>)?/g, (m, has) => (has ? `<w:p><w:pPr><w:jc w:val="${align}"/>` : `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr>`));
        cells += `<w:tc><w:tcPr><w:tcW w:w="${width * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${header ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF1F5"/>' : ''}</w:tcPr>${content}</w:tc>`;
      }
      body += `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
    }
    const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B8BEC8"/>`;
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${body}</w:tbl><w:p/>`;
  }
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Malgun Gothic" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[1, 2, 3, 4, 5, 6].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n <= 2 ? 320 : 200}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${n <= 2 ? '1F3864' : '2F5496'}"/><w:sz w:val="${[36, 30, 26, 24, 22, 22][n - 1]}"/></w:rPr></w:style>`).join('\n')}
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="C8CDD5"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="555B66"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="40"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="120" w:right="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="D2Coding" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:i/><w:color w:val="666666"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Inline Code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="D2Coding" w:cs="Consolas"/><w:color w:val="C7254E"/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0"/></w:pPr></w:style>
</w:styles>`;

function numbering(lists) {
  const level = (kind, i) => kind === 'bullet'
    ? `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${['•', '◦', '▪'][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (i + 1) + 360}" w:hanging="360"/></w:pPr></w:lvl>`
    : `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${['decimal', 'lowerLetter', 'lowerRoman'][i % 3]}"/><w:lvlText w:val="%${i + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (i + 1) + 360}" w:hanging="360"/></w:pPr></w:lvl>`;
  const abstract = (kind, id) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(kind, i)).join('')}</w:abstractNum>`;
  // One abstract list per kind; one numbering instance per list, so each numbered list starts at 1.
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${W_NS}">${abstract('bullet', 0)}${abstract('decimal', 1)}${lists.map((kind, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${kind === 'bullet' ? 0 : 1}"/>${kind === 'decimal' ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : ''}</w:num>`).join('')}</w:numbering>`;
}

/**
 * The .docx bytes of an HTML document. loadImage(src) → { bytes, ext ('png' | 'jpeg' | 'gif'), width, height }
 * (null: the picture is left out). Runs where there is a DOM (DOMParser).
 */
export async function htmlToDocx(html, { title = 'Document', lang = 'ko', loadImage = async () => null } = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, style, noscript, template')) el.remove();
  const writer = new Writer(loadImage);
  const root = doc.querySelector('article') ?? doc.body;
  const body = await writer.blocks(root);
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body || '<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${writer.links.map(([id, url]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(url)}" TargetMode="External"/>`).join('')}${writer.media.map(([id, name]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`).join('')}</Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:language>${xml(lang)}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  return zipStored([
    ['[Content_Types].xml', types],
    ['_rels/.rels', rootRels],
    ['docProps/core.xml', core],
    ['word/document.xml', document],
    ['word/styles.xml', STYLES],
    ['word/numbering.xml', numbering(writer.lists)],
    ['word/_rels/document.xml.rels', rels],
    ...writer.media.map(([, name, bytes]) => [`word/media/${name}`, bytes]),
  ]);
}

/** A loader for htmlToDocx in a browser: fetches the picture; PNG/JPEG/GIF as they are, anything else drawn to PNG. */
export async function browserImageLoader(src) {
  if (!src) return null;
  const response = await fetch(src);
  if (!response.ok) return null;
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  const type = blob.type.toLowerCase();
  const ext = type.includes('png') ? 'png' : type.includes('jpeg') || type.includes('jpg') ? 'jpeg' : type.includes('gif') ? 'gif' : null;
  if (ext) { bitmap.close?.(); return { bytes: new Uint8Array(await blob.arrayBuffer()), ext, width, height }; }
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const png = await canvas.convertToBlob({ type: 'image/png' });
  return { bytes: new Uint8Array(await png.arrayBuffer()), ext: 'png', width, height };
}
