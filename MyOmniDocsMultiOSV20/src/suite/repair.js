// Damaged files: what can still be read is put together again (pkg.repair in the core) and opens as a
// new document; the file itself is never changed.
import { H, core } from '../extras/host.js';
import * as native from '../platform/native.js';
import { confirmDialog, alertDialog } from '../ui/dialog.js';
import { typeOfName } from '../office/common.js';
import { t } from '../i18n.js';

export const MENDABLE = ['odocx', 'mdoc', 'docx', 'docm', 'dotx', 'odt', 'ott', 'hwp', 'hwpx', 'doc', 'xls', 'ppt', 'epub', 'xlsx', 'xlsm', 'xltx', 'ods', 'pptx', 'pptm', 'ppsx', 'potx', 'odp', 'pdf'];

/** Opens what can be read of a file. → { doc, notes } */
export async function mend(name, data) {
  let fixed = { data, notes: [], changed: false };
  const ext = native.extOf(name);
  // The PDF core rebuilds a broken list of objects by itself when it opens the file.
  if (ext !== 'pdf') fixed = await core('pkg.repair', { data });
  const stem = name.replace(/\.[^.]+$/, '');
  const doc = await H.openOfficeBytes(`${t('repair.name', { name: stem })}.${ext}`, fixed.data);
  if (doc?.editor) { doc.editor.dirty = true; doc.format = null; } else if (doc) doc.savedSerial = -1;
  return { doc, notes: fixed.notes ?? [] };
}

async function mendFile(file) {
  const name = native.baseName(file.path ?? file.file?.name);
  let result;
  try {
    result = await H.busy(t('repair.working', { name }), async () => mend(name, await native.readBase64(file)));
    if (!result.doc) return null;
  } catch (error) {
    await alertDialog({ title: t('cmd.app.repair'), message: t('repair.failed', { name }), detail: String(error?.message ?? error).replace(/^REPAIR_NOTHING.*/, t('repair.nothing')), icon: 'repairFile' });
    return null;
  }
  const what = [...new Set(result.notes.map((n) => t(`repair.note.${n.code}`, { part: n.part ?? '' }, n.code)))];
  await alertDialog({ title: t('cmd.app.repair'), message: t('repair.done', { name }), detail: [...what, t('repair.saveAs')].join('\n'), icon: 'repairFile' });
  H.renderAll();
  return result.doc;
}

/** File → Repair a file: values { file } for the checks. */
export async function repairFile(values = null) {
  const file = values?.file ?? (await native.chooseFiles([{ name: t('filter.documents'), extensions: MENDABLE }], { multiple: false }))[0];
  return file ? mendFile(file) : null;
}

/** A file that did not open: offers to read what is left of it. → the document, null (no), undefined (not for this error) */
export async function offer(file, error) {
  const name = native.baseName(file?.path ?? file?.file?.name ?? '');
  const text = String(error?.message ?? error);
  if (!MENDABLE.includes(native.extOf(name)) || !typeOfName(name) || /PASSWORD|permission|denied|os error (2|3|5|32)\b|not found/i.test(text)) return undefined;
  const answer = await confirmDialog({ title: t('error.title'), message: t('repair.offer', { name }), detail: text.slice(0, 300), yes: t('repair.try'), no: t('action.close'), icon: 'repairFile' });
  return answer === 'yes' ? mendFile(file) : null;
}
