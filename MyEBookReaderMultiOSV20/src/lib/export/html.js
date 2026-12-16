// The whole book as one HTML file: contents at the top, pictures inside it.
import { bytesToBase64 } from '../pdf-write.js';
import { pictureFor } from './pictures.js';
import { writeMarkup, escapeXml, idMapper, usedPictures, BOOK_CSS } from './markup.js';
import { checkCancelled } from './model.js';

const ACCEPT = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml']);

export function joinBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function writeHtml(model, { labels = {}, signal } = {}) {
  const { meta, language, chapters, toc } = model;
  const encoder = new TextEncoder();
  // Encoded piece by piece: a comic can be longer than a string may be.
  const parts = [];
  const put = (s) => parts.push(encoder.encode(s));

  const pictures = new Map();
  for (const n of usedPictures(model)) {
    checkCancelled(signal);
    // eslint-disable-next-line no-await-in-loop
    const pic = await pictureFor(model.resources[n], ACCEPT);
    if (pic) pictures.set(n, pic);
  }
  const ids = chapters.map((_, i) => idMapper(`c${i + 1}-`));
  const hrefOf = ({ chapter, anchor }) => `#${anchor ? ids[chapter](anchor) : `chapter-${chapter + 1}`}`;
  const list = (entries) => `<ol>\n${entries.map((e) => (
    `<li><a href="${escapeXml(hrefOf(e))}">${escapeXml(e.title)}</a>${e.children.length ? `\n${list(e.children)}` : ''}</li>`
  )).join('\n')}\n</ol>\n`;

  put(`<!DOCTYPE html>
<html lang="${language}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeXml(meta.title)}</title>
${meta.author ? `<meta name="author" content="${escapeXml(meta.author)}">\n` : ''}${meta.description ? `<meta name="description" content="${escapeXml(meta.description)}">\n` : ''}<style>
${BOOK_CSS}body { max-width: 46em; margin: 0 auto; padding: 1.5em; }
section.chapter { margin: 0 0 3em; }
nav ol { padding-left: 1.4em; }
</style>
</head>
<body>
`);
  if (toc.length > 1) put(`<nav>\n<p><strong>${escapeXml(labels.contents || 'Contents')}</strong></p>\n${list(toc)}</nav>\n`);
  chapters.forEach((c, i) => {
    put(`<section class="chapter" id="chapter-${i + 1}">\n`);
    const markup = writeMarkup(c.root, {
      id: ids[i],
      href: (section, anchor) => {
        const to = model.target(section, anchor);
        return to ? hrefOf(to) : '';
      },
      src: (n) => {
        const pic = pictures.get(n);
        return pic ? ` src="data:${pic.mime};base64,${bytesToBase64(pic.bytes)}"` : '';
      },
    });
    for (const piece of markup) put(piece);
    put('\n</section>\n');
  });
  put('</body>\n</html>\n');
  return joinBytes(parts);
}
