// Sharing: a link to the document through a co-editing session, the document by e-mail as an
// attachment (the system's mail program where the system offers that, otherwise the file is saved and
// shown in its folder), and the document as a PDF by e-mail.
import { H, desktop, invoke, docBytes, extOf, typeOf } from './host.js';
import { S, startSession } from './collab.js';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';
import { alertDialog } from '../ui/dialog.js';

/** The session's link (a session is started first on the desktop). */
export async function shareLink() {
  if (!S.session) {
    if (!desktop) { await alertDialog({ title: t('cmd.share.link'), message: t('share.linkNeedsHost'), icon: 'shareLink' }); return null; }
    if (!(await startSession())) return null;
  }
  const s = S.session;
  // Tests leave the computer's clipboard alone.
  if (globalThis.__myomnidocsQuiet) return s.link;
  await native.clipboardWrite?.(s.link, '').catch(() => navigator.clipboard?.writeText(s.link).catch(() => {}));
  H.notify('success', t('share.linkCopied'));
  await alertDialog({ title: t('cmd.share.link'), message: t('share.linkNote'), detail: `${s.link}\n${t('collab.code')}: ${s.code}`, icon: 'shareLink' });
  return s.link;
}

/** A copy of the document (or its PDF) in a folder of its own, for attaching. */
async function tempFile(name, data) {
  const path = await invoke('share_temp_path', { name });
  await native.writeBase64({ path }, data, native.extOf(name));
  return path;
}

async function mail(name, data, subject) {
  if (!desktop) {
    native.download(name, native.fromBase64(data));
    H.notify('info', t('share.downloaded', { name }));
    return { via: 'download', name };
  }
  const path = await tempFile(name, data);
  const result = await invoke('share_email', { path, subject });
  H.notify(result.via === 'mail' ? 'success' : 'info', t(result.via === 'folder' ? 'share.revealed' : 'share.mailed', { name }));
  return result;
}

/** E-mail with the document attached (in its own format, as it is now). */
export async function shareEmail(doc = H.activeDoc()) {
  if (!doc) return null;
  const ext = extOf(doc);
  const stem = String(doc.name).replace(/\.[^.]+$/, '');
  return mail(`${stem}.${ext}`, await docBytes(doc, ext), stem);
}

/** E-mail with the document as a PDF. */
export async function sharePdf(doc = H.activeDoc()) {
  if (!doc) return null;
  const stem = String(doc.name).replace(/\.[^.]+$/, '');
  const name = `${stem}.pdf`;
  if (typeOf(doc) === 'pdf') return mail(name, await doc.editor.bytes('pdf'), stem);
  if (!desktop) {
    // The browser makes PDFs through its print dialog: Export as PDF.
    await H.runAwait('exportPdf');
    H.notify('info', t('share.pdfBrowser'));
    return { via: 'print' };
  }
  const path = await invoke('share_temp_path', { name });
  await H.printToPdf(doc, path);
  const result = await invoke('share_email', { path, subject: stem });
  H.notify(result.via === 'mail' ? 'success' : 'info', t(result.via === 'folder' ? 'share.revealed' : 'share.mailed', { name }));
  return result;
}
