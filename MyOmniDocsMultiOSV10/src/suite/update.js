// Help → Check for updates: asks the address set in Settings → Files, and only when the user starts
// it. The address answers with { version, url, notes }; nothing about this computer is sent, and
// nothing is downloaded or installed by itself.
import { H, desktop, invoke } from '../extras/host.js';
import { alertDialog, confirmDialog } from '../ui/dialog.js';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';

/** 1 when a is newer than b, -1 older, 0 the same ("1.10.0" is newer than "1.9.2"). */
export function compareVersions(a, b) {
  const parts = (v) => String(v).replace(/^v/i, '').split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return Math.sign(d); }
  return 0;
}

async function read(address) {
  if (desktop) return new TextDecoder().decode(native.fromBase64(await invoke('fetch_web_page', { url: address })));
  const answer = await fetch(address, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return answer.text();
}

export async function check() {
  const address = H.settings().updateUrl.trim();
  const now = H.version();
  if (!address) {
    if ((await confirmDialog({ title: t('cmd.app.checkUpdate'), message: t('update.noAddress', { version: now }), detail: t('update.noAddressDetail'), yes: t('update.setAddress'), no: t('action.close'), icon: 'updateCheck' })) === 'yes') H.openSettings('files');
    return null;
  }
  let info;
  try {
    info = JSON.parse(await H.busy(t('update.checking'), () => read(address)));
    if (!/^v?\d+(\.\d+)*/.test(info?.version ?? '')) throw new Error(t('update.badAnswer'));
  } catch (error) {
    await alertDialog({ title: t('cmd.app.checkUpdate'), message: t('update.failed'), detail: `${address}\n${String(error?.message ?? error).slice(0, 300)}`, icon: 'updateCheck' });
    return null;
  }
  if (compareVersions(info.version, now) <= 0) { await alertDialog({ title: t('cmd.app.checkUpdate'), message: t('update.latest', { version: now }), icon: 'updateCheck' }); return { newer: false, ...info }; }
  const safe = /^https?:\/\//i.test(info.url ?? '');
  const answer = await confirmDialog({ title: t('cmd.app.checkUpdate'), message: t('update.found', { version: info.version, now }), detail: String(info.notes ?? '').slice(0, 600), yes: safe ? t('update.open') : t('action.ok'), no: t('action.close'), icon: 'updateCheck' });
  if (answer === 'yes' && safe) await native.openExternal(info.url);
  return { newer: true, ...info };
}
