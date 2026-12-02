// Package exportdoc — DOCX document writer (DOM-free): a real .docx made from the slides' content.
// Heading 1 per slide (bookmarked; the optional table of contents links to them), body paragraphs with
// bullet / numbered lists and their levels (numbering.xml: one bullet definition, one numbered definition
// per number style, a w:num per list so every list restarts), tables as DOCX tables (header row repeated,
// gridSpan / vMerge spans), equations as OOXML equations (OMML), pictures and slide pictures embedded in
// word/media, hyperlinks (web, e-mail, files; links to other slides go to their bookmarks), speaker notes
// in a "Speaker Notes" style, page size / orientation / margins, core and app properties.
// buildDocx(deck, opts) → Uint8Array (stored ZIP, io/zip.js).
import { zipStore } from '../io/zip.js';
import { latexToOmml } from '../render/math.js';
import { picturesOf, slideAnchors } from './content.js';

const enc = new TextEncoder();
const x = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const EMU_PX = 9525, TW_PX = 15;   // 1 px = 9525 EMU = 15 twips (96 dpi)

export const PAPERS_TW = { a4: { w: 11906, h: 16838 }, letter: { w: 12240, h: 15840 }, a5: { w: 8391, h: 11906 }, legal: { w: 12240, h: 20160 } };
export const MARGINS_TW = { normal: 1440, narrow: 720, wide: 2160 };
const NUM_FMT = { '1.': ['decimal', '.'], '1)': ['decimal', ')'], 'a.': ['lowerLetter', '.'], 'A.': ['upperLetter', '.'], 'i.': ['lowerRoman', '.'], 'I.': ['upperRoman', '.'], 'a)': ['lowerLetter', ')'], 'A)': ['upperLetter', ')'] };
const BULLETS = ['•', '◦', '▪'];

/** OMML for inline use: the m:oMath of latexToOmml without its paragraph wrapper and namespace. */
const ommlInline = (latex) => latexToOmml(latex).replace(/^<m:oMathPara[^>]*>/, '').replace(/<\/m:oMathPara>$/, '');
const ommlBlock = (latex) => latexToOmml(latex).replace(/ xmlns:m="[^"]*"/, '');

/**
 * opts: { notes: true, toc: false, paper: 'a4'|'letter'|'a5'|'legal', orient: 'portrait'|'landscape',
 *         margins: 'normal'|'narrow'|'wide', slideNumbers: true, pageBreaks: false, slidesOnly: false,
 *         lang: 'ko'|'en', labels: { notes, contents, slide } }
 */
export function buildDocx(deck, opts = {}) {
  const labels = { notes: 'Notes', contents: 'Contents', ...(opts.labels || {}) };
  const paper = PAPERS_TW[opts.paper] || PAPERS_TW.a4;
  const land = opts.orient === 'landscape';
  const pgW = land ? paper.h : paper.w, pgH = land ? paper.w : paper.h;
  const mar = MARGINS_TW[opts.margins] || MARGINS_TW.normal;
  const contentTw = pgW - 2 * mar;
  const anchors = slideAnchors(deck);
  const bm = (id) => anchors.get(id)?.replace('-', '_');

  const rels = [
    { id: 'rId1', type: 'styles', target: 'styles.xml' },
    { id: 'rId2', type: 'settings', target: 'settings.xml' },
    { id: 'rId3', type: 'fontTable', target: 'fontTable.xml' },
    { id: 'rId4', type: 'numbering', target: 'numbering.xml' },
  ];
  const relFor = new Map();
  const linkRel = (href) => {
    if (relFor.has(href)) return relFor.get(href);
    const id = `rId${rels.length + 1}`;
    rels.push({ id, type: 'hyperlink', target: href, external: true });
    relFor.set(href, id);
    return id;
  };
  const media = [];
  let docPr = 0;
  const imageRel = (file) => {
    const ext = file.mime === 'image/jpeg' ? 'jpeg' : file.mime === 'image/gif' ? 'gif' : 'png';
    const name = `image${media.length + 1}.${ext}`;
    media.push({ name: `word/media/${name}`, data: file.data });
    const id = `rId${rels.length + 1}`;
    rels.push({ id, type: 'image', target: `media/${name}` });
    return id;
  };

  // numbering: abstract 0 = bullets; one abstract per number style; nums: 1 = bullets, then one per ordered list
  const abstractFor = new Map();
  const nums = [{ id: 1, abs: 0, starts: null }];
  const absId = (style) => { if (!abstractFor.has(style)) abstractFor.set(style, abstractFor.size + 1); return abstractFor.get(style); };
  const newOrderedList = (style, starts) => { const id = nums.length + 1; nums.push({ id, abs: absId(style), starts }); return id; };

  const runXml = (r, style = '') => {
    if (r.math != null) return ommlInline(r.math);
    const rpr = [style ? `<w:rStyle w:val="${style}"/>` : '', r.b ? '<w:b/><w:bCs/>' : '', r.i ? '<w:i/><w:iCs/>' : '', r.s ? '<w:strike/>' : '', r.u ? '<w:u w:val="single"/>' : '', r.sup ? '<w:vertAlign w:val="superscript"/>' : r.sub ? '<w:vertAlign w:val="subscript"/>' : ''].join('');
    return String(r.text).split(/\r?\n|\v/).map((line, i) => `${i ? `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:br/></w:r>` : ''}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`).join('');
  };
  const runsXml = (runs) => runs.map((r) => {
    if (r.href) return `<w:hyperlink r:id="${linkRel(r.href)}" w:history="1">${runXml(r, 'Hyperlink')}</w:hyperlink>`;
    if (r.slideRef && bm(r.slideRef)) return `<w:hyperlink w:anchor="${bm(r.slideRef)}" w:history="1">${runXml(r, 'Hyperlink')}</w:hyperlink>`;
    return runXml(r);
  }).join('');
  const jc = (a) => (a === 'center' ? '<w:jc w:val="center"/>' : a === 'right' ? '<w:jc w:val="right"/>' : a === 'justify' ? '<w:jc w:val="both"/>' : '');

  /** Paragraph list (a text body) → w:p elements; a run of list paragraphs is one list. */
  const parasXml = (paras, { style = null } = {}) => {
    let out = '';
    let olNum = null;
    let prevList = false;
    paras.forEach((p, i) => {
      let numPr = '';
      if (p.list) {
        const lv = Math.min(8, p.level || 0);
        if (p.list === 'ol') {
          if (!prevList || olNum == null) {
            // starts of every level of this list (first paragraph seen at each level)
            const starts = {};
            for (let k = i; k < paras.length && paras[k].list; k++) if (paras[k].list === 'ol' && starts[paras[k].level] == null) starts[paras[k].level] = paras[k].start || 1;
            olNum = newOrderedList(p.numStyle || '1.', starts);
          }
          numPr = `<w:numPr><w:ilvl w:val="${lv}"/><w:numId w:val="${olNum}"/></w:numPr>`;
        } else numPr = `<w:numPr><w:ilvl w:val="${lv}"/><w:numId w:val="1"/></w:numPr>`;
        prevList = true;
      } else { prevList = false; olNum = null; }
      const st = style || (p.list ? 'ListParagraph' : null);
      const ppr = `${st ? `<w:pStyle w:val="${st}"/>` : ''}${numPr}${jc(p.align)}`;
      out += `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runsXml(p.runs)}</w:p>`;
    });
    return out;
  };

  const drawing = (rid, cx, cy, name) => {
    docPr++;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPr}" name="Picture ${docPr}" descr="${x(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPr}" name="Picture ${docPr}" descr="${x(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const picXml = (p, { border = false } = {}) => {
    if (!p.file) return p.alt ? `<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr>${runXml({ text: `[${p.alt}]` })}</w:p>` : '';
    const rid = imageRel(p.file);
    const ratio = (p.file.pxH && p.file.pxW) ? p.file.pxH / p.file.pxW : (p.h && p.w ? p.h / p.w : 0.5625);
    const wPx = Math.min(Math.max(16, p.w || p.file.pxW || 400), contentTw / TW_PX);
    const cx = Math.round(wPx * EMU_PX), cy = Math.round(wPx * ratio * EMU_PX);
    return `<w:p><w:pPr><w:pStyle w:val="${border ? 'SlidePicture' : 'Picture'}"/><w:jc w:val="center"/></w:pPr>${drawing(rid, cx, cy, p.alt || '')}</w:p>`;
  };

  const tableXml = (tb) => {
    const width = Math.max(1, ...tb.rows.map((r) => r.reduce((a, c) => a + c.colSpan, 0)));
    const colsPx = tb.cols.length === width ? tb.cols : new Array(width).fill(100);
    const total = colsPx.reduce((a, b) => a + b, 0) || 1;
    const tw = Math.min(contentTw, Math.round(total * TW_PX));
    const grid = colsPx.map((c) => Math.max(200, Math.round((c / total) * tw)));
    let col;
    const rows = tb.rows.map((r) => {
      col = 0;
      const header = r.some((c) => c.t === 'cell' && c.header);
      const cells = r.map((c) => {
        const w = grid.slice(col, col + c.colSpan).reduce((a, b) => a + b, 0);
        col += c.colSpan;
        const span = c.colSpan > 1 ? `<w:gridSpan w:val="${c.colSpan}"/>` : '';
        if (c.t === 'vcont') return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span}<w:vMerge/></w:tcPr><w:p/></w:tc>`;
        const vm = c.rowSpan > 1 ? '<w:vMerge w:val="restart"/>' : '';
        const shade = c.header ? '<w:shd w:val="clear" w:color="auto" w:fill="2F5496"/>' : '';
        const body = c.paras.length ? parasXml(c.header ? c.paras.map((p) => ({ ...p, runs: p.runs.map((q) => ({ ...q, b: true })) })) : c.paras, { style: c.header ? 'TableHeader' : 'TableText' }) : '<w:p><w:pPr><w:pStyle w:val="TableText"/></w:pPr></w:p>';
        return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span}${vm}${shade}</w:tcPr>${body}</w:tc>`;
      }).join('');
      return `<w:tr>${header ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${cells}</w:tr>`;
    }).join('');
    return `<w:tbl><w:tblPr><w:tblStyle w:val="ExportTable"/><w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${grid.map((g) => `<w:gridCol w:w="${g}"/>`).join('')}</w:tblGrid>${rows}</w:tbl><w:p><w:pPr><w:spacing w:after="60"/></w:pPr></w:p>`;
  };

  // ── body ──
  let body = '';
  if (deck.title) body += `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${runXml({ text: deck.title })}</w:p>`;
  const meta = [deck.author, deck.date].filter(Boolean).join(' · ');
  if (meta) body += `<w:p><w:pPr><w:pStyle w:val="Subtitle"/></w:pPr>${runXml({ text: meta })}</w:p>`;
  if (opts.toc && deck.slides.length) {
    body += `<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr>${runXml({ text: labels.contents })}</w:p>`;
    deck.slides.forEach((s, i) => {
      const begin = i === 0 ? '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-1" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' : '';
      const end = i === deck.slides.length - 1 ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : '';
      body += `<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${begin}<w:hyperlink w:anchor="${bm(s.id)}" w:history="1">${runXml({ text: `${opts.slideNumbers !== false ? `${s.number}. ` : ''}${s.title}` })}</w:hyperlink>${end}</w:p>`;
    });
  }
  let bmId = 0;
  deck.slides.forEach((s, i) => {
    const pb = opts.pageBreaks && (i > 0 || deck.title || opts.toc) ? '<w:pageBreakBefore/>' : '';
    const id = bmId++;
    const titleRuns = s.titleRuns.length ? s.titleRuns.map((r) => ({ ...r, b: false, href: null, slideRef: null })) : [{ text: s.title }];
    body += `<w:p><w:pPr><w:pStyle w:val="Heading1"/>${pb}</w:pPr><w:bookmarkStart w:id="${id}" w:name="${bm(s.id)}"/>${opts.slideNumbers !== false ? runXml({ text: `${s.number}. ` }) : ''}${runsXml(titleRuns)}<w:bookmarkEnd w:id="${id}"/></w:p>`;
    if (s.section) body += `<w:p><w:pPr><w:pStyle w:val="SectionName"/></w:pPr>${runXml({ text: s.section })}</w:p>`;
    if (opts.slidesOnly) body += picXml(s.slidePic, { border: true });
    else {
      let run = [];
      const flush = () => { if (run.length) { body += parasXml(run); run = []; } };
      for (const b of s.blocks) {
        if (b.t === 'p') { run.push(b); continue; }
        flush();
        if (b.t === 'table') body += tableXml(b);
        else if (b.t === 'math') body += `<w:p><w:pPr><w:pStyle w:val="Equation"/><w:jc w:val="center"/></w:pPr>${ommlBlock(b.latex)}</w:p>`;
        else if (b.t === 'pic') body += picXml(b);
      }
      flush();
    }
    if (opts.notes !== false && s.notes.length) {
      body += `<w:p><w:pPr><w:pStyle w:val="NotesHeading"/></w:pPr>${runXml({ text: labels.notes })}</w:p>`;
      body += parasXml(s.notes, { style: 'Notes' });
    }
  });
  body += `<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"${land ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${mar}" w:right="${mar}" w:bottom="${mar}" w:left="${mar}" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>`;
  const documentXml = `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`;

  // ── numbering.xml ──
  const ind = (lv) => `<w:pPr><w:ind w:left="${360 + 360 * lv}" w:hanging="360"/></w:pPr>`;
  const lvls = (fn) => Array.from({ length: 9 }, (_, lv) => fn(lv)).join('');
  let numbering = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls((lv) => `<w:lvl w:ilvl="${lv}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[lv % 3]}"/><w:lvlJc w:val="left"/>${ind(lv)}<w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:hint="default"/></w:rPr></w:lvl>`)}</w:abstractNum>`;
  for (const [style, id] of abstractFor) {
    const [fmt, suf] = NUM_FMT[style] || NUM_FMT['1.'];
    numbering += `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${lvls((lv) => `<w:lvl w:ilvl="${lv}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="%${lv + 1}${suf}"/><w:lvlJc w:val="left"/>${ind(lv)}</w:lvl>`)}</w:abstractNum>`;
  }
  for (const n of nums) numbering += `<w:num w:numId="${n.id}"><w:abstractNumId w:val="${n.abs}"/>${n.starts ? Object.entries(n.starts).map(([lv, st]) => `<w:lvlOverride w:ilvl="${lv}"><w:startOverride w:val="${st}"/></w:lvlOverride>`).join('') : ''}</w:num>`;
  const numberingXml = `${HEAD}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${numbering}</w:numbering>`;

  // ── styles.xml ──
  const fonts = deck.theme?.fonts || {};
  const bodyFont = fonts.body || (opts.lang === 'ko' ? 'Malgun Gothic' : 'Calibri');
  const headFont = fonts.heading || bodyFont;
  const style = (id, name, ppr = '', rpr = '', { type = 'paragraph', based = 'Normal', next = 'Normal', extra = '' } = {}) => `<w:style w:type="${type}" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id !== 'Normal' && type === 'paragraph' ? `<w:basedOn w:val="${based}"/><w:next w:val="${next}"/>` : ''}${extra}<w:qFormat/>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}</w:style>`;
  const hf = `<w:rFonts w:ascii="${x(headFont)}" w:hAnsi="${x(headFont)}" w:eastAsia="Malgun Gothic" w:cs="${x(headFont)}"/>`;
  const stylesXml = `${HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${x(bodyFont)}" w:hAnsi="${x(bodyFont)}" w:eastAsia="Malgun Gothic" w:cs="${x(bodyFont)}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${opts.lang === 'ko' ? 'ko-KR' : 'en-US'}" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + style('Normal', 'Normal')
    + style('Title', 'Title', '<w:spacing w:after="120"/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="2F5496"/></w:pBdr>', `${hf}<w:b/><w:color w:val="1F3864"/><w:sz w:val="48"/><w:szCs w:val="48"/>`)
    + style('Subtitle', 'Subtitle', '<w:spacing w:after="360"/>', '<w:color w:val="595959"/><w:sz w:val="22"/>')
    + style('Heading1', 'heading 1', '<w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>', `${hf}<w:b/><w:color w:val="2F5496"/><w:sz w:val="32"/><w:szCs w:val="32"/>`)
    + style('SectionName', 'Section Name', '<w:keepNext/><w:spacing w:after="60"/>', '<w:caps/><w:color w:val="C55A11"/><w:sz w:val="18"/>')
    + style('ListParagraph', 'List Paragraph', '<w:spacing w:after="40"/><w:contextualSpacing/>', '')
    + style('Picture', 'Picture', '<w:keepNext/><w:spacing w:before="120" w:after="120"/>', '')
    + style('SlidePicture', 'Slide Picture', '<w:spacing w:before="120" w:after="200"/><w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/></w:pBdr>', '')
    + style('Caption', 'caption', '<w:spacing w:after="120"/>', '<w:i/><w:color w:val="595959"/><w:sz w:val="18"/>')
    + style('Equation', 'Equation', '<w:spacing w:before="120" w:after="120"/>', '')
    + style('TableText', 'Table Text', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/>')
    + style('TableHeader', 'Table Header', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:b/><w:color w:val="FFFFFF"/><w:sz w:val="20"/>', { based: 'TableText' })
    + style('NotesHeading', 'Speaker Notes Heading', '<w:keepNext/><w:spacing w:before="160" w:after="40"/><w:ind w:left="144"/><w:pBdr><w:left w:val="single" w:sz="24" w:space="6" w:color="E8C66A"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FFF8E6"/>', '<w:b/><w:caps/><w:color w:val="7F6000"/><w:sz w:val="18"/>')
    + style('Notes', 'Speaker Notes', '<w:spacing w:after="40"/><w:ind w:left="144"/><w:pBdr><w:left w:val="single" w:sz="24" w:space="6" w:color="E8C66A"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FFF8E6"/>', '<w:i/><w:color w:val="404040"/><w:sz w:val="20"/>')
    + style('TOCHeading', 'TOC Heading', '<w:keepNext/><w:spacing w:before="240" w:after="120"/>', `${hf}<w:b/><w:color w:val="2F5496"/><w:sz w:val="28"/>`)
    + style('TOC1', 'toc 1', '<w:spacing w:after="60"/>', '', { extra: '<w:uiPriority w:val="39"/><w:unhideWhenUsed/>' })
    + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'
    + '<w:style w:type="table" w:styleId="ExportTable"><w:name w:val="Export Table"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/><w:left w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/><w:right w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/></w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '</w:styles>';
  const settingsXml = `${HEAD}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:zoom w:percent="100"/><w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/><m:mathPr><m:mathFont m:val="Cambria Math"/><m:dispDef/></m:mathPr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  const fontTableXml = `${HEAD}<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${[...new Set([bodyFont, headFont, 'Malgun Gothic', 'Cambria Math', 'Segoe UI Symbol'])].map((f) => `<w:font w:name="${x(f)}"/>`).join('')}</w:fonts>`;
  const docRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((r) => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}" Target="${x(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const coreXml = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(deck.title || '')}</dc:title><dc:creator>${x(deck.author || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>MySpeechMaster</Application><AppVersion>1.0000</AppVersion></Properties>`;
  const ct = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>`
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
  const rootRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(ct) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    { name: 'word/numbering.xml', data: enc.encode(numberingXml) },
    { name: 'word/settings.xml', data: enc.encode(settingsXml) },
    { name: 'word/fontTable.xml', data: enc.encode(fontTableXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    { name: 'docProps/core.xml', data: enc.encode(coreXml) },
    { name: 'docProps/app.xml', data: enc.encode(appXml) },
    ...media,
  ]);
}

export { picturesOf };
