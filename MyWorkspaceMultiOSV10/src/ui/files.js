// The file list of one part of a project (an issue, a comment, a schedule task, a sprint, a release): each
// file opens or downloads, × removes it, "Add files" picks several at once, and files dropped on the box join
// it. The part is named by data-ref = "kind|projectId|id|issueId" (src/domain/attach.js).
import { filesOf, mayAttach } from '../domain/attach.js';
import { esc, icon, L } from './bits.js';

export const refText = (ref) => [ref.kind, ref.projectId, ref.id, ref.issueId || ''].join('|');

export function parseRef(text) {
  const [kind, projectId, id, issueId] = String(text || '').split('|');
  return { kind, projectId, id, issueId: issueId || '' };
}

export function fileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size >= 1_000_000) return `${(size / 1_000_000).toFixed(1)} MB`;
  if (size >= 1000) return `${Math.round(size / 1000)} KB`;
  return `${size} B`;
}

/** The pick button alone (for a header): paperclip, and the count when there are files. */
export function fileButton(ctx, ref, { label = true } = {}) {
  if (!mayAttach(ctx.ws, ref, ctx.user?.id)) return '';
  const text = L('파일 추가', 'Add files');
  return `<button type="button" class="small-button" data-action="pick-files" data-ref="${esc(refText(ref))}" title="${esc(text)}" aria-label="${esc(text)}">${icon('paperclip')}${label ? `<span>${text}</span>` : ''}</button>`;
}

/**
 * The files of `ref` as a box. `empty` is shown when there is none (pass '' to show nothing but the button);
 * `button: false` leaves the pick button out (when the caller puts it elsewhere).
 */
export function filesBox(ctx, ref, { empty = L('파일이 없습니다. 끌어 놓거나 "파일 추가"를 누르세요.', 'No files. Drop them here or press "Add files".'), button = true } = {}) {
  const files = filesOf(ctx.ws, ref);
  const may = mayAttach(ctx.ws, ref, ctx.user?.id);
  const rows = files.map((file) => `<div class="file-row">
      ${icon(/^image\//i.test(file.mime || '') ? 'image' : 'paperclip')}
      <a class="file-link" href="${esc(file.data || '')}" data-file="${esc(file.id)}" data-name="${esc(file.name)}" download="${esc(file.name)}" title="${esc(file.name)}">${esc(file.name)}</a>
      <small class="muted">${esc(fileSize(file.size))}</small>
      ${may ? `<button type="button" class="icon-button" data-action="remove-file" data-ref="${esc(refText(ref))}" data-file="${esc(file.id)}" title="${esc(L('파일 지우기', 'Remove the file'))}" aria-label="${esc(L('파일 지우기', 'Remove the file'))}">${icon('close')}</button>` : ''}
    </div>`).join('');
  if (!rows && !may) return '';
  const none = rows || (empty ? `<p class="muted file-none">${esc(empty)}</p>` : '');
  return `<div class="file-box"${may ? ` data-file-drop="${esc(refText(ref))}"` : ''}>${none}${button && may ? fileButton(ctx, ref) : ''}</div>`;
}
