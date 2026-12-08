// A file's own window inside the program: what the bottom panel and the Documents & files screen open on a
// double-click. Pictures are shown, text is read out, a PDF opens in its frame; anything else shows what it is
// and offers the download. The file stays where it is kept: this only looks at its data URL.
import { esc, formatWhen, icon, L, person } from './bits.js';

const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-yaml|yaml|csv|x-sh|sql))/i;
const TEXT_NAMES = /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|log|ini|cfg|conf|js|mjs|ts|css|html?|sql|sh|ps1|py|rs|c|h|cpp|java|go|rb)$/i;
const TEXT_LIMIT = 200 * 1024;

/** What kind of look a file gets: picture, text, pdf or other. */
export function fileLook(file) {
  const mime = String(file?.mime || '');
  const name = String(file?.name || '');
  const data = String(file?.data || '');
  if (!data.startsWith('data:')) return 'other';
  if (/^image\//i.test(mime) || /^data:image\//i.test(data)) return 'picture';
  if (/^application\/pdf/i.test(mime) || /\.pdf$/i.test(name)) return 'pdf';
  if (TEXT_TYPES.test(mime) || TEXT_NAMES.test(name)) return 'text';
  return 'other';
}

/** The text a data URL carries (UTF-8; a byte-order mark is dropped), cut at about 200 KB. */
export function dataUrlText(data) {
  const text = String(data || '');
  const comma = text.indexOf(',');
  if (comma < 0) return '';
  const head = text.slice(0, comma);
  const body = text.slice(comma + 1);
  let bytes;
  if (/;base64/i.test(head)) {
    const binary = atob(body.slice(0, Math.ceil((TEXT_LIMIT * 4) / 3 / 4) * 4));
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(body)).slice(0, TEXT_LIMIT);
  }
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
}

function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** The viewer dialog for one file ({ name, mime, size, data, by, created }). */
export function fileViewer(ctx, file) {
  if (!file) return '';
  const look = fileLook(file);
  let body = '';
  if (look === 'picture') body = `<img class="file-view-picture" alt="${esc(file.name)}" src="${esc(file.data)}">`;
  else if (look === 'pdf') body = `<iframe class="file-view-frame" title="${esc(file.name)}" src="${esc(file.data)}"></iframe>`;
  else if (look === 'text') {
    let text = '';
    try { text = dataUrlText(file.data); } catch { text = ''; }
    body = `<pre class="file-view-text">${esc(text)}</pre>`;
  } else {
    body = `<div class="file-view-none">${icon('paperclip')}<p>${esc(L('이 형식은 여기서 볼 수 없습니다. 내려받아 해당 프로그램으로 여세요.', 'This kind of file cannot be shown here. Download it and open it with its program.'))}</p></div>`;
  }
  const who = person(ctx.ws, file.by)?.name || '';
  const facts = [file.mime || '', sizeText(file.size), who, file.created ? formatWhen(file.created) : ''].filter(Boolean).map((text) => `<span>${esc(text)}</span>`).join('');
  return `<div class="modal-back"><div class="modal file-view" role="dialog" aria-label="${esc(file.name)}">
    <h2>${icon(look === 'picture' ? 'image' : 'paperclip')}<span class="grow">${esc(file.name)}</span><button type="button" class="icon-button" data-action="modal-cancel" title="${esc(L('닫기 (Esc)', 'Close (Esc)'))}" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></h2>
    <div class="file-view-facts muted">${facts}</div>
    <div class="file-view-body">${body}</div>
    <div class="modal-foot"><a class="button" href="${esc(file.data || '')}" download="${esc(file.name)}">${icon('download')}<span>${L('내려받기', 'Download')}</span></a><button type="button" class="button primary" data-action="modal-cancel">${icon('check')}<span>${L('닫기', 'Close')}</span></button></div>
  </div></div>`;
}
