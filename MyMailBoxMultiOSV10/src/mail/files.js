// Mail, calendar and contact files: saved to disk, and read from it.
import { api } from '../core.js';
import { ctx, folderOf } from '../context.js';
import { L } from '../i18n.js';
import { saveFile, pickFiles, readFile } from '../platform/native.js';
import { folderName, count } from '../format.js';

const MIME = { ics: 'text/calendar', vcf: 'text/vcard', csv: 'text/csv', mbox: 'application/mbox', eml: 'message/rfc822' };

export async function exportMessages(ids, format) {
  const f = await api('exportMessages', { ids, format });
  const saved = await saveFile(f.name, f.data, MIME[format]);
  if (saved) ctx.notify('success', L(`저장했습니다: ${saved}`, `Saved: ${saved}`));
}
export async function exportFolder(id) {
  const ids = await api('folderIds', { id });
  if (!ids.length) { ctx.notify('info', L('이 폴더는 비어 있습니다', 'This folder is empty')); return; }
  await exportMessages(ids, 'mbox');
}
export async function exportItems(format, { parent = '', id = null } = {}) {
  const f = await api('exportItems', { format, parent, id });
  const saved = await saveFile(f.name, f.data, MIME[format]);
  if (saved) ctx.notify('success', L(`저장했습니다: ${saved}`, `Saved: ${saved}`));
}

/** Takes files in: .eml .mbox (into a folder) · .ics (a calendar) · .vcf .csv (contacts). */
export async function importFiles({ files = null, accept = '.eml,.mbox,.ics,.vcf,.csv', folderId = 0, parent = '' } = {}) {
  const list = files ?? await Promise.all((await pickFiles(accept)).map(readFile));
  const total = {};
  for (const f of list) {
    const r = await api('importFile', { name: f.name, data: f.data, folderId, parent });
    total[r.kind] = (total[r.kind] ?? 0) + r.count;
  }
  if (!list.length) return null;
  const names = { messages: L('메일', 'messages'), events: L('일정', 'events'), contacts: L('연락처', 'contacts') };
  const target = folderId ? ` → ${folderName(folderOf(folderId) ?? {})}` : '';
  ctx.notify('success', `${L('가져왔습니다', 'Imported')}: ${Object.entries(total).map(([k, v]) => `${names[k] ?? k} ${count(v)}`).join(', ')}${target}`);
  return total;
}
