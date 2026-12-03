// package designfile — PDF with options (File › Export › PDF Options): one page per slide (the
// rendered slide as a picture), document outline bookmarks per slide and per section, document
// structure tags (a tagged Figure per page with the slide's text as its alternate text), XMP
// metadata and the PDF/A-1b identification with an sRGB output intent, comments as PDF notes.
// DOM-free (Node tests).

const enc = new TextEncoder();
/** PDF text string: ASCII literal when possible, else UTF-16BE hex with a BOM. */
export function pdfString(s) {
  s = String(s ?? '');
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (m) => `\\${m}`)})`;
  let hex = 'FEFF';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c > 0xffff) { const v = c - 0x10000; hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0'); } else hex += c.toString(16).padStart(4, '0');
  }
  return `<${hex.toUpperCase()}>`;
}
const pdfDate = (d) => { const p = (n) => String(n).padStart(2, '0'); return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`; };
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A small sRGB ICC profile (v2.1, gamma 2.2 curves, D50-adapted sRGB primaries). */
export function srgbIcc() {
  const tags = [];
  const s15 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, Math.round(v * 65536)); return b; };
  const xyz = (x, y, z) => { const b = new Uint8Array(20); b.set(enc.encode('XYZ '), 0); b.set(s15(x), 8); b.set(s15(y), 12); b.set(s15(z), 16); return b; };
  const curv = () => { const b = new Uint8Array(16); b.set(enc.encode('curv'), 0); new DataView(b.buffer).setUint32(8, 1); new DataView(b.buffer).setUint16(12, 0x0233); return b; };
  const desc = (txt) => { const a = enc.encode(txt); const b = new Uint8Array(12 + a.length + 1 + 4 + 4 + 2 + 1 + 67); b.set(enc.encode('desc'), 0); new DataView(b.buffer).setUint32(8, a.length + 1); b.set(a, 12); return b; };
  const text = (txt) => { const a = enc.encode(txt); const b = new Uint8Array(8 + a.length + 1); b.set(enc.encode('text'), 0); b.set(a, 8); return b; };
  tags.push(['desc', desc('sRGB IEC61966-2.1 (MySpeechMaster)')], ['cprt', text('No copyright, use freely')], ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['rXYZ', xyz(0.4361, 0.2225, 0.0139)], ['gXYZ', xyz(0.3851, 0.7169, 0.0971)], ['bXYZ', xyz(0.1431, 0.0606, 0.7141)],
    ['rTRC', curv()], ['gTRC', curv()], ['bTRC', curv()]);
  const pad = (n) => (n + 3) & ~3;
  let off = 128 + 4 + tags.length * 12;
  const placed = tags.map(([sig, data]) => { const p = { sig, data, off }; off = pad(off + data.length); return p; });
  const out = new Uint8Array(off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, off); dv.setUint32(8, 0x02100000);
  out.set(enc.encode('mntrRGB XYZ '), 12);
  dv.setUint16(24, 2026); dv.setUint16(26, 1); dv.setUint16(28, 1);
  out.set(enc.encode('acsp'), 36);
  out.set(s15(0.9642), 68); out.set(s15(1), 72); out.set(s15(0.8249), 76);
  dv.setUint32(128, tags.length);
  placed.forEach((p, i) => { out.set(enc.encode(p.sig), 132 + i * 12); dv.setUint32(136 + i * 12, p.off); dv.setUint32(140 + i * 12, p.data.length); out.set(p.data, p.off); });
  return out;
}

function xmp({ title, author, subject, keywords, created, producer, pdfa }) {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(title)}</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>${xmlEsc(author)}</rdf:li></rdf:Seq></dc:creator>${subject ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(subject)}</rdf:li></rdf:Alt></dc:description>` : ''}</rdf:Description>`
    + `<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreateDate>${created}</xmp:CreateDate><xmp:ModifyDate>${created}</xmp:ModifyDate><xmp:CreatorTool>MySpeechMaster 1.0.0</xmp:CreatorTool></rdf:Description>`
    + `<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>${xmlEsc(producer)}</pdf:Producer>${keywords ? `<pdf:Keywords>${xmlEsc(keywords)}</pdf:Keywords>` : ''}</rdf:Description>`
    + (pdfa ? '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>1</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>' : '')
    + '</rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>';
}

/**
 * pages: [{ jpeg, width, height (px of the picture), wPt, hPt, title, section, alt, comments: [{ x, y (pt from top-left), author, text }] }]
 * opts: { title, author, subject, keywords, lang, pdfa, bookmarks: 'slides'|'sections'|'none', tags, now }
 */
export function buildPdf(pages, opts = {}) {
  const now = opts.now || new Date();
  const parts = [];
  let length = 0;
  const offsets = [];
  const push = (c) => { const b = typeof c === 'string' ? enc.encode(c) : c; parts.push(b); length += b.length; };
  let next = 1;
  const alloc = () => next++;
  const bodies = new Map();
  const set = (n, body) => bodies.set(n, body);
  const CAT = alloc(), PAGES = alloc(), INFO = alloc(), META = alloc(), ICC = opts.pdfa ? alloc() : 0;
  const STRUCT = opts.tags ? alloc() : 0, DOCEL = opts.tags ? alloc() : 0, PTREE = opts.tags ? alloc() : 0;
  const pageRefs = [], figRefs = [];
  for (const pg of pages) {
    const P = alloc(), IM = alloc(), CT = alloc();
    pageRefs.push(P);
    const annots = [];
    for (const c of pg.comments || []) {
      const A = alloc(), AP = alloc();
      annots.push(A);
      const x = c.x, y = pg.hPt - c.y;
      const apc = '1 0.84 0.2 rg 0 0 18 18 re f 0.4 0.3 0 RG 1 w 1 1 16 16 re S';
      set(AP, `<< /Type /XObject /Subtype /Form /BBox [0 0 18 18] /Resources << >> /Length ${apc.length} >>\nstream\n${apc}\nendstream`);
      set(A, `<< /Type /Annot /Subtype /Text /Rect [${x.toFixed(2)} ${(y - 18).toFixed(2)} ${(x + 18).toFixed(2)} ${y.toFixed(2)}] /Contents ${pdfString(c.text)} /T ${pdfString(c.author || '')} /Name /Comment /F 28 /Open false /AP << /N ${AP} 0 R >> /P ${P} 0 R >>`);
    }
    const tagged = !!opts.tags;
    const draw = `q ${pg.wPt.toFixed(2)} 0 0 ${pg.hPt.toFixed(2)} 0 0 cm /Im0 Do Q`;
    const content = tagged ? `/Figure << /MCID 0 >> BDC\n${draw}\nEMC` : draw;
    set(P, `<< /Type /Page /Parent ${PAGES} 0 R /MediaBox [0 0 ${pg.wPt.toFixed(2)} ${pg.hPt.toFixed(2)}] /Resources << /XObject << /Im0 ${IM} 0 R >> >> /Contents ${CT} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''}${tagged ? ` /StructParents ${pageRefs.length - 1} /Tabs /S` : ''} >>`);
    set(IM, [`<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`, pg.jpeg, '\nendstream']);
    set(CT, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    if (tagged) { const F = alloc(); figRefs.push(F); set(F, `<< /Type /StructElem /S /Figure /P ${DOCEL} 0 R /Pg ${P} 0 R /K 0 /Alt ${pdfString(pg.alt || pg.title || '')}${pg.title ? ` /T ${pdfString(pg.title)}` : ''} >>`); }
  }
  // outline: sections (with their slides) or slides
  let OUT = 0;
  if (opts.bookmarks && opts.bookmarks !== 'none' && pages.length) {
    OUT = alloc();
    const items = [];
    const useSections = opts.bookmarks === 'sections' && pages.some((p) => p.section);
    if (useSections) {
      let cur = null;
      pages.forEach((p, i) => {
        if (!cur || (p.section || '') !== cur.title) { cur = { title: p.section || opts.title || 'Slides', page: i, kids: [] }; items.push(cur); }
        cur.kids.push({ title: p.title || `Slide ${i + 1}`, page: i, kids: [] });
      });
    } else pages.forEach((p, i) => items.push({ title: p.title || `Slide ${i + 1}`, page: i, kids: [] }));
    const write = (list, parent) => {
      const refs = list.map(() => alloc());
      list.forEach((it, i) => {
        const kids = it.kids.length ? write(it.kids, refs[i]) : null;
        set(refs[i], `<< /Title ${pdfString(it.title)} /Parent ${parent} 0 R${i ? ` /Prev ${refs[i - 1]} 0 R` : ''}${i < list.length - 1 ? ` /Next ${refs[i + 1]} 0 R` : ''}${kids ? ` /First ${kids[0]} 0 R /Last ${kids[kids.length - 1]} 0 R /Count ${-kids.length}` : ''} /Dest [${pageRefs[it.page]} 0 R /Fit] >>`);
      });
      return refs;
    };
    const top = write(items, OUT);
    set(OUT, `<< /Type /Outlines /First ${top[0]} 0 R /Last ${top[top.length - 1]} 0 R /Count ${top.length} >>`);
  }
  const created = now.toISOString().replace(/\.\d+Z$/, 'Z');
  const meta = xmp({ title: opts.title || '', author: opts.author || '', subject: opts.subject || '', keywords: opts.keywords || '', created, producer: 'MySpeechMaster', pdfa: !!opts.pdfa });
  const metaBytes = enc.encode(meta);
  set(META, [`<< /Type /Metadata /Subtype /XML /Length ${metaBytes.length} >>\nstream\n`, metaBytes, '\nendstream']);
  if (ICC) { const icc = srgbIcc(); set(ICC, [`<< /N 3 /Length ${icc.length} >>\nstream\n`, icc, '\nendstream']); }
  if (opts.tags) {
    set(STRUCT, `<< /Type /StructTreeRoot /K ${DOCEL} 0 R /ParentTree ${PTREE} 0 R /ParentTreeNextKey ${pages.length} >>`);
    set(DOCEL, `<< /Type /StructElem /S /Document /P ${STRUCT} 0 R /K [${figRefs.map((f) => `${f} 0 R`).join(' ')}]${opts.title ? ` /T ${pdfString(opts.title)}` : ''} >>`);
    set(PTREE, `<< /Nums [${figRefs.map((f, i) => `${i} [${f} 0 R]`).join(' ')}] >>`);
  }
  set(INFO, `<< /Title ${pdfString(opts.title || '')} /Author ${pdfString(opts.author || '')}${opts.subject ? ` /Subject ${pdfString(opts.subject)}` : ''}${opts.keywords ? ` /Keywords ${pdfString(opts.keywords)}` : ''} /Creator (MySpeechMaster 1.0.0) /Producer (MySpeechMaster) /CreationDate (${pdfDate(now)}) /ModDate (${pdfDate(now)}) >>`);
  set(PAGES, `<< /Type /Pages /Kids [${pageRefs.map((p) => `${p} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  set(CAT, `<< /Type /Catalog /Pages ${PAGES} 0 R /Metadata ${META} 0 R${OUT ? ` /Outlines ${OUT} 0 R /PageMode /UseOutlines` : ''}${ICC ? ` /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /Info (sRGB IEC61966-2.1) /DestOutputProfile ${ICC} 0 R >>]` : ''}${opts.tags ? ` /MarkInfo << /Marked true >> /StructTreeRoot ${STRUCT} 0 R` : ''} /Lang ${pdfString(opts.lang || 'en-US')} /ViewerPreferences << /DisplayDocTitle true >> >>`);
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  for (let n = 1; n < next; n++) {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    for (const b of [].concat(bodies.get(n) ?? 'null')) push(b);
    push('\nendobj\n');
  }
  const xref = length;
  let table = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let k = 1; k < next; k++) table += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  push(table);
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  push(`trailer\n<< /Size ${next} /Root ${CAT} 0 R /Info ${INFO} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}
