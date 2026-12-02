// Package extras — "Create Handouts in Microsoft Word" document writer (DOM-free, testable in Node).
// buildHandoutDocx(opts) → .docx bytes (WordprocessingML: document, styles, settings, numbering-free
// lists, relationships, core / app properties, slide pictures in word/media) written with the
// stored-ZIP helper io/zip.js. Layouts are PowerPoint's five:
//   notesNext   Notes next to slides         blankNext   Blank lines next to slides
//   notesBelow  Notes below slides           blankBelow  Blank lines below slides
//   outline     Outline only
// `link` (Paste link): every slide picture is followed by a hyperlink to the presentation file
// (its path as text) instead of being a free-standing copy.
import { zipStore } from '../io/zip.js';

export const HANDOUT_LAYOUTS = ['notesNext', 'blankNext', 'notesBelow', 'blankBelow', 'outline'];

const enc = new TextEncoder();
const x = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const EMU_IN = 914400, TW_IN = 1440;
const NS = 'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A local path → file:/// URI (spaces and # escaped). */
export function fileUri(path) {
  const p = String(path || '').replace(/\\/g, '/');
  const e = p.replace(/%/g, '%25').replace(/ /g, '%20').replace(/#/g, '%23');
  if (/^[a-z]:\//i.test(p)) return `file:///${e}`;
  if (p.startsWith('//')) return `file:${e}`;
  if (p.startsWith('/')) return `file://${e}`;
  return e;
}

/**
 * opts = { title, author, layout, link: { path } | null, slideSize: { w, h }, lang: 'ko'|'en',
 *          labels: { slide: 'Slide', notes?, linked? },
 *          slides: [{ number, title, notes, image: Uint8Array (PNG/JPEG) | null, mime, outline: [{ text, level }] }] }
 */
export function buildHandoutDocx(opts) {
  const layout = HANDOUT_LAYOUTS.includes(opts.layout) ? opts.layout : 'notesNext';
  const labels = { slide: 'Slide', linked: 'Linked to', ...(opts.labels || {}) };
  const rels = [
    { id: 'rId1', type: 'styles', target: 'styles.xml' },
    { id: 'rId2', type: 'settings', target: 'settings.xml' },
    { id: 'rId3', type: 'fontTable', target: 'fontTable.xml' },
  ];
  const media = [];
  let picN = 0;
  const ratio = (opts.slideSize?.h || 720) / (opts.slideSize?.w || 1280);
  const addImage = (s) => {
    if (!s.image) return null;
    const ext = s.mime === 'image/jpeg' ? 'jpeg' : 'png';
    const name = `image${media.length + 1}.${ext}`;
    media.push({ name: `word/media/${name}`, data: s.image });
    const id = `rId${rels.length + 1}`;
    rels.push({ id, type: 'image', target: `media/${name}` });
    return id;
  };
  let linkRid = null;
  if (opts.link?.path) { linkRid = `rId${rels.length + 1}`; rels.push({ id: linkRid, type: 'hyperlink', target: fileUri(opts.link.path), external: true }); }

  const para = (text, { style = null, align = null, bold = false, size = null, keepNext = false, pageBreakBefore = false, spacingAfter = null, ind = null, bottomBorder = false } = {}) => {
    const ppr = [style ? `<w:pStyle w:val="${style}"/>` : '', keepNext ? '<w:keepNext/>' : '', pageBreakBefore ? '<w:pageBreakBefore/>' : '',
      bottomBorder ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr>' : '',
      spacingAfter != null ? `<w:spacing w:after="${spacingAfter}"/>` : '', ind != null ? `<w:ind w:left="${ind}"/>` : '', align ? `<w:jc w:val="${align}"/>` : ''].join('');
    const rpr = [bold ? '<w:b/>' : '', size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''].join('');
    const runs = String(text ?? '').split('\n').map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(line)}</w:t></w:r>`).join('');
    return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${text === '' ? '' : runs}</w:p>`;
  };
  const drawing = (rid, wIn, name) => {
    picN++;
    const cx = Math.round(wIn * EMU_IN), cy = Math.round(wIn * ratio * EMU_IN);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${picN}" name="${x(name)}" descr="${x(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${picN}" name="${x(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="A6A6A6"/></a:solidFill></a:ln></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const picPara = (s, wIn, align = 'left') => {
    const rid = addImage(s);
    const name = `${labels.slide} ${s.number}`;
    const pic = rid ? drawing(rid, wIn, name) : `<w:r><w:t>[${x(name)}]</w:t></w:r>`;
    let out = `<w:p><w:pPr><w:keepNext/><w:spacing w:after="60"/><w:jc w:val="${align}"/></w:pPr>${pic}</w:p>`;
    if (linkRid) out += `<w:p><w:pPr><w:pStyle w:val="LinkSource"/><w:jc w:val="${align}"/></w:pPr><w:r><w:t xml:space="preserve">${x(labels.linked)} </w:t></w:r><w:hyperlink r:id="${linkRid}" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t xml:space="preserve">${x(opts.link.path)} — ${x(name)}</w:t></w:r></w:hyperlink></w:p>`;
    return out;
  };
  const lines = (n) => Array.from({ length: n }, () => para('', { bottomBorder: true, spacingAfter: 200 })).join('');
  const notesParas = (s) => (s.notes || '').split(/\r?\n/).map((l) => para(l, { style: 'Notes' })).join('') || para('', { style: 'Notes' });

  const contentW = 6.27;   // A4 portrait, 1 in margins
  let body = para(opts.title || '', { style: 'Title' });
  if (layout === 'outline') {
    for (const s of opts.slides) {
      body += para(`${s.number}. ${s.title || `${labels.slide} ${s.number}`}`, { style: 'Heading1' });
      for (const o of s.outline || []) body += para(o.text, { style: 'OutlineItem', ind: 360 + 360 * Math.min(8, o.level || 0) });
    }
  } else if (layout === 'notesNext' || layout === 'blankNext') {
    const c1 = Math.round(0.65 * TW_IN), c2 = Math.round(3.2 * TW_IN), c3 = Math.round(contentW * TW_IN) - c1 - c2;
    const grid = `<w:tblGrid><w:gridCol w:w="${c1}"/><w:gridCol w:w="${c2}"/><w:gridCol w:w="${c3}"/></w:tblGrid>`;
    const cell = (w, inner, vAlign = 'top') => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/><w:vAlign w:val="${vAlign}"/></w:tcPr>${inner}</w:tc>`;
    const rows = opts.slides.map((s) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(c1, para(`${labels.slide} ${s.number}`, { bold: true, style: 'SlideLabel' }))}${cell(c2, picPara(s, 3.0))}${cell(c3, layout === 'notesNext' ? notesParas(s) : lines(Math.max(4, Math.round(3.0 * ratio * 3.6))))}</w:tr>`).join('');
    body += `<w:tbl><w:tblPr><w:tblStyle w:val="HandoutTable"/><w:tblW w:w="${c1 + c2 + c3}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>${grid}${rows}</w:tbl>${para('')}`;
  } else {
    opts.slides.forEach((s, i) => {
      body += para(`${labels.slide} ${s.number}`, { style: 'SlideLabel', keepNext: true, pageBreakBefore: i > 0 });
      body += picPara(s, 5.6, 'center');
      body += layout === 'notesBelow' ? notesParas(s) : lines(8);
    });
  }
  body += '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>';
  const documentXml = `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`;

  const font = opts.lang === 'ko' ? 'Malgun Gothic' : 'Calibri';
  const style = (id, name, ppr = '', rpr = '', type = 'paragraph', extra = '') => `<w:style w:type="${type}" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id !== 'Normal' && type === 'paragraph' ? '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>' : ''}${extra}<w:qFormat/>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}</w:style>`;
  const stylesXml = `${HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="Malgun Gothic" w:cs="${font}"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="${opts.lang === 'ko' ? 'ko-KR' : 'en-US'}" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + style('Normal', 'Normal')
    + style('Title', 'Title', '<w:spacing w:after="240"/>', '<w:b/><w:color w:val="1F3864"/><w:sz w:val="40"/><w:szCs w:val="40"/>')
    + style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:color w:val="2F5496"/><w:sz w:val="28"/><w:szCs w:val="28"/>')
    + style('OutlineItem', 'Outline Item', '<w:spacing w:after="40"/>', '')
    + style('Notes', 'Speaker Notes', '<w:spacing w:after="60"/>', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
    + style('SlideLabel', 'Slide Label', '<w:keepNext/><w:spacing w:after="60"/>', '<w:b/><w:color w:val="404040"/>')
    + style('LinkSource', 'Link Source', '<w:spacing w:after="160"/>', '<w:i/><w:color w:val="595959"/><w:sz w:val="16"/><w:szCs w:val="16"/>')
    + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'
    + '<w:style w:type="table" w:styleId="HandoutTable"><w:name w:val="Handout Table"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/></w:tblBorders></w:tblPr></w:style>'
    + '</w:styles>';
  const settingsXml = `${HEAD}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  const fontTableXml = `${HEAD}<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="${font}"/><w:font w:name="Malgun Gothic"/></w:fonts>`;
  const docRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((r) => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}" Target="${x(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const coreXml = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(opts.title || '')}</dc:title><dc:creator>${x(opts.author || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>MySpeechMaster</Application><AppVersion>1.0000</AppVersion></Properties>`;
  const ct = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>`
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
  const rootRels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const files = [
    { name: '[Content_Types].xml', data: enc.encode(ct) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    { name: 'word/settings.xml', data: enc.encode(settingsXml) },
    { name: 'word/fontTable.xml', data: enc.encode(fontTableXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    { name: 'docProps/core.xml', data: enc.encode(coreXml) },
    { name: 'docProps/app.xml', data: enc.encode(appXml) },
    ...media,
  ];
  return zipStore(files);
}
