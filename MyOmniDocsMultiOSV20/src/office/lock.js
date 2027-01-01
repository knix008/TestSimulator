// Workbooks and presentations with a password: asked for when they open, written again with it when they are saved.
import * as native from '../platform/native.js';
import { formDialog } from '../ui/dialog.js';
import { t } from '../i18n.js';

/** The formats saved with a password, and those that may have one when they are opened. */
export const LOCKABLE = ['xlsx', 'xlsm', 'xltx', 'xlsb', 'pptx', 'pptm', 'ppsx', 'potx', 'ppsm', 'potm', 'ods', 'odp', 'ppt', 'pps', 'pot', 'xls'];
/** Formats whose own lock is weaker than that of the newer ones (the strongest they have is used). */
export const WEAK_LOCK = ['ppt', 'pps', 'pot', 'xls'];
export const OPENABLE = [...LOCKABLE, 'ots', 'otp'];

/** A file's package without its lock: { data, password } (null when the question was cancelled, or is not to be asked). */
export async function unlock(name, data, quiet = false) {
  // A locked package is a compound file, as the old binary formats are; OpenDocument locks the parts inside.
  if (!data.startsWith('0M8R4KGx') && !/\.(ods|odp|ots|otp)$/i.test(name)) return { data, password: '' };
  let password = '';
  for (;;) {
    try {
      return { data: await native.core('pkg.unlock', { data, password }), password };
    } catch (error) {
      const text = String(error?.message ?? error);
      if (!/PASSWORD_(REQUIRED|WRONG)/.test(text)) throw error;
      if (quiet) return null;
      const v = await formDialog({ title: t('encrypt.openTitle'), icon: 'fileLock', note: text.includes('WRONG') ? t('encrypt.wrong') : name, fields: [{ id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true }] });
      if (!v) return null;
      password = v.password;
    }
  }
}

export const lock = (data, password, format) => (password && LOCKABLE.includes(format) ? native.core('pkg.lock', { data, password }) : data);
