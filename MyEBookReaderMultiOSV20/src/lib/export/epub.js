// EPUB 3, with the EPUB 2 contents file (NCX) beside it for older readers.
import { zipPacked } from '../ebook/zip-write.js';
import { pictureFor, EXT_OF } from './pictures.js';
import { writeMarkup, escapeXml, idMapper, usedPictures, BOOK_CSS } from './markup.js';
import { checkCancelled } from './model.js';

const ACCEPT = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml']);

// crypto.randomUUID needs a secure context, which a plain http page is not.
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const page = (lang, title, head, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}">
<head>
<meta charset="UTF-8"/>
<title>${escapeXml(title)}</title>
${head}</head>
<body>
${body}
</body>
</html>
`;

export async function writeEpub(model, { labels = {}, signal } = {}) {
  const { meta, language, chapters, toc } = model;
  const files = [];
  const manifest = [];
  const add = (path, data, id, mime, properties = '') => {
    files.push({ name: `OEBPS/${path}`, data });
    manifest.push(`<item id="${id}" href="${path}" media-type="${mime}"${properties ? ` properties="${properties}"` : ''}/>`);
  };

  // ── Pictures ──
  const wanted = usedPictures(model);
  if (model.cover >= 0) wanted.add(model.cover);
  const pictures = new Map();
  for (const n of wanted) {
    checkCancelled(signal);
    // eslint-disable-next-line no-await-in-loop
    const pic = await pictureFor(model.resources[n], ACCEPT);
    if (!pic) continue;
    const path = `images/img${String(n + 1).padStart(4, '0')}.${EXT_OF[pic.mime]}`;
    pictures.set(n, path);
    add(path, pic.bytes, `img${n + 1}`, pic.mime, n === model.cover ? 'cover-image' : '');
  }

  // ── Chapters ──
  const ids = chapters.map(() => idMapper());
  const file = (i) => `text/ch${String(i + 1).padStart(4, '0')}.xhtml`;
  const hrefOf = ({ chapter, anchor }) => file(chapter) + (anchor ? `#${encodeURIComponent(ids[chapter](anchor))}` : '');
  chapters.forEach((c, i) => {
    const body = writeMarkup(c.root, {
      id: ids[i],
      href: (section, anchor) => {
        const to = model.target(section, anchor);
        return to ? hrefOf(to).replace(/^text\//, '') : '';
      },
      src: (n) => (pictures.has(n) ? ` src="../${pictures.get(n)}"` : ''),
    }).join('');
    const size = model.fixed ? (c.size || { width: 1200, height: 1600 }) : null;
    const head = size
      ? `<meta name="viewport" content="width=${size.width}, height=${size.height}"/>\n<style>html, body, p { margin: 0; padding: 0; } img { display: block; width: 100%; height: auto; }</style>\n`
      : '<link rel="stylesheet" type="text/css" href="../style.css"/>\n';
    add(file(i), page(language, c.title || meta.title, head, body), `ch${i + 1}`, 'application/xhtml+xml');
  });
  if (!model.fixed) add('style.css', BOOK_CSS, 'css', 'text/css');

  // ── Contents ──
  const list = (entries, pad = '') => `${pad}<ol>\n${entries.map((e) => (
    `${pad}<li><a href="${escapeXml(hrefOf(e))}">${escapeXml(e.title)}</a>${e.children.length ? `\n${list(e.children, `${pad}  `)}${pad}` : ''}</li>`
  )).join('\n')}\n${pad}</ol>\n`;
  const contents = labels.contents || 'Contents';
  add('nav.xhtml', page(language, contents, '', `<nav epub:type="toc" id="toc">\n<h1>${escapeXml(contents)}</h1>\n${list(toc)}</nav>`), 'nav', 'application/xhtml+xml', 'nav');
  let order = 0;
  let depth = 1;
  const points = (entries, level) => entries.map((e) => {
    order += 1;
    depth = Math.max(depth, level);
    return `<navPoint id="np${order}" playOrder="${order}"><navLabel><text>${escapeXml(e.title)}</text></navLabel><content src="${escapeXml(hrefOf(e))}"/>${points(e.children, level + 1)}</navPoint>`;
  }).join('\n');
  const navMap = points(toc, 1);
  const bookId = `urn:uuid:${uuid()}`;
  add('toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${language}">
<head><meta name="dtb:uid" content="${bookId}"/><meta name="dtb:depth" content="${depth}"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${escapeXml(meta.title)}</text></docTitle>
<navMap>
${navMap}
</navMap>
</ncx>
`, 'ncx', 'application/x-dtbncx+xml');

  // ── Package ──
  const dc = (name, value) => (value ? `<dc:${name}>${escapeXml(value)}</dc:${name}>\n` : '');
  const date = /^\d{4}(-\d\d(-\d\d)?)?/.exec(meta.date)?.[0] || '';
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${language}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${bookId}</dc:identifier>
${dc('title', meta.title)}<dc:language>${language}</dc:language>
${dc('creator', meta.author)}${dc('publisher', meta.publisher)}${dc('description', meta.description)}${dc('subject', meta.subject)}${dc('date', date)}<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
${pictures.has(model.cover) ? `<meta name="cover" content="img${model.cover + 1}"/>\n` : ''}${model.fixed ? '<meta property="rendition:layout">pre-paginated</meta>\n' : ''}</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine toc="ncx">
${chapters.map((_, i) => `<itemref idref="ch${i + 1}"/>`).join('\n')}
</spine>
</package>
`;
  checkCancelled(signal);
  return zipPacked([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n' },
    { name: 'OEBPS/content.opf', data: opf },
    ...files,
  ]);
}
