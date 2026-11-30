// E-mail: an .eml message (RFC 5322 + MIME) read into a page, and a page sent through the
// system's mail program (mailto:). MyConcept does not talk to mail servers itself.

const decoder = (charset) => { try { return new TextDecoder(charset || 'utf-8'); } catch { return new TextDecoder('utf-8'); } };

function bytesOf(binary) {
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i) & 0xff;
  return out;
}

export function decodeQuotedPrintable(text, charset = 'utf-8') {
  const binary = String(text).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
  return decoder(charset).decode(bytesOf(binary));
}

export function decodeBase64(text, charset = 'utf-8') {
  const clean = String(text).replace(/\s+/g, '');
  const binary = typeof atob === 'function' ? atob(clean) : Buffer.from(clean, 'base64').toString('binary');
  return decoder(charset).decode(bytesOf(binary));
}

/** =?UTF-8?B?…?= and =?UTF-8?Q?…?= words in headers. */
export function decodeWords(value) {
  return String(value ?? '').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=(\s+(?==\?))?/gi, (m, charset, kind, data) => (kind.toUpperCase() === 'B' ? decodeBase64(data, charset) : decodeQuotedPrintable(data.replace(/_/g, ' '), charset)));
}

function splitHeaders(raw) {
  const text = String(raw).replace(/\r\n/g, '\n');
  const at = text.indexOf('\n\n');
  const head = at < 0 ? text : text.slice(0, at);
  const body = at < 0 ? '' : text.slice(at + 2);
  const headers = {};
  for (const line of head.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { headers, body };
}

const param = (header, name) => new RegExp(`${name}="?([^";]+)"?`, 'i').exec(header ?? '')?.[1] ?? null;

/** The text and HTML parts of a MIME entity (nested multiparts walked). */
function parts(raw) {
  const { headers, body } = splitHeaders(raw);
  const type = (headers['content-type'] ?? 'text/plain').toLowerCase();
  if (type.startsWith('multipart/')) {
    const boundary = param(headers['content-type'], 'boundary');
    if (!boundary) return [];
    return body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith('--')).flatMap((p) => parts(p.replace(/^\n/, '')));
  }
  const charset = param(headers['content-type'], 'charset') ?? 'utf-8';
  const encoding = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  let text = body;
  if (encoding === 'base64') { if (!type.startsWith('text/')) return [{ type, name: decodeWords(param(headers['content-disposition'], 'filename') ?? param(headers['content-type'], 'name') ?? 'attachment'), base64: body.replace(/\s+/g, '') }]; text = decodeBase64(body, charset); }
  else if (encoding === 'quoted-printable') text = decodeQuotedPrintable(body, charset);
  // 8bit text read as bytes (one character per byte): decode it in its character set.
  else if (!/[^\x00-\xff]/.test(body) && /[\x80-\xff]/.test(body)) text = decoder(charset).decode(bytesOf(body));
  return [{ type, text }];
}

/** { subject, from, to, date, text, html, attachments } of an .eml message. */
export function parseEml(raw) {
  const { headers } = splitHeaders(raw);
  const all = parts(raw);
  return {
    subject: decodeWords(headers.subject ?? ''),
    from: decodeWords(headers.from ?? ''),
    to: decodeWords(headers.to ?? ''),
    date: headers.date ?? '',
    text: all.find((p) => p.type.startsWith('text/plain'))?.text ?? '',
    html: all.find((p) => p.type.startsWith('text/html'))?.text ?? '',
    attachments: all.filter((p) => p.base64).map((p) => ({ name: p.name, type: p.type, base64: p.base64 })),
  };
}

/** mailto: link for a page (most mail programs take about 2000 characters). */
export function mailtoUrl({ subject, body, to = '' }, limit = 1800) {
  const text = body.length > limit ? `${body.slice(0, limit)}\n…` : body;
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
