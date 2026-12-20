// Messages made by the program (a mail merge, a macro): on the desktop they go through the mail server
// of the settings, or to the user's mail program as messages ready to send (src-tauri/src/mail.rs). The
// program shows how many there are and the first recipients, and sends nothing without the user's yes.
import { H, desktop, invoke } from './host.js';
import { t } from '../i18n.js';
import { alertDialog } from '../ui/dialog.js';

/** The program's side; the tests put their own in. */
export const post = {
  on: desktop,
  send: (args) => invoke('mail_send', args),
  test: (server) => invoke('mail_test', { server }),
  setPassword: (secret) => invoke('secret_set', { name: 'mail', secret }),
  hasPassword: () => invoke('secret_has', { name: 'mail' }).catch(() => false),
};

/** The mail server of the settings, or null: the user's mail program. */
export const serverOf = (s = H.settings()) => (s.mailVia === 'server' && s.mailHost ? { host: s.mailHost, port: Number(s.mailPort) || 0, security: s.mailSecurity, user: s.mailUser, from: s.mailFrom, fromName: s.mailFromName } : null);

/** messages: [{ to: [], cc, bcc, subject, text, html, attachments: [{ name, data }] }] → { via, sent, errors } or { refused }. */
export async function sendMessages(messages, { name = '', document: from = '' } = {}) {
  if (!post.on) throw new Error(t('mail.desktopOnly'));
  if (!messages.length) throw new Error(t('mail.none'));
  const r = await post.send({ messages, server: serverOf(), name, document: from });
  if (r.refused) return r;
  if (r.errors?.length) await alertDialog({ title: t('mail.title'), message: t('mail.someFailed', { sent: r.sent, n: messages.length }), detail: r.errors.slice(0, 20).join('\n'), error: true });
  else H.notify('success', t(r.via === 'server' ? 'mail.sent' : r.via === 'folder' ? 'mail.inFolder' : 'mail.inProgram', { n: r.sent, folder: r.folder ?? '' }));
  return r;
}
