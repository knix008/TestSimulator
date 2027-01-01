// Settings → Typing, "Korean dictionary": the dictionary comes with the program; here it can be updated
// or put in again from where its makers publish it, taken from a file, or set back to the one of the
// program. What was installed is kept in this browser's store (the app's web view on the desktop) and
// used by ui/spell.js in place of the program's own. Nothing is fetched unless the button is pressed.
import { kv } from '../suite/store.js';
import * as native from '../platform/native.js';
import { confirmDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t, formatBytes } from '../i18n.js';

/** The version of public/spell/ko.* (a test compares it with the files). */
export const BUNDLED = '0.7.94';
const HOME = 'https://github.com/spellcheck-ko/hunspell-dict-ko';
const LATEST = 'https://api.github.com/repos/spellcheck-ko/hunspell-dict-ko/releases/latest';
const store = kv('spell');
const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** The installed dictionary { aff, dic, version }, or null: the program's own (also when that is newer by now). */
export async function installedKorean() {
  const own = await store.get('ko').catch(() => null);
  return own?.aff && own.dic && !newer(BUNDLED, own.version) ? own : null;
}

const ui = { own: null, read: false, busy: '', note: '', kind: '' };
const button = (act, glyph, key) => `<button type="button" class="small-button" data-dict-act="${act}" title="${escapeHtml(t(`${key}Tip`))}" ${ui.busy ? 'disabled' : ''}>${icon(glyph)}<span>${escapeHtml(t(key))}</span></button>`;

/** The control of the settings row. */
export function dictHtml() {
  if (!ui.read) { ui.read = true; installedKorean().then((own) => { ui.own = own; redraw(); }).catch(() => {}); }
  const state = ui.busy || ui.note || t(ui.own ? 'spellDict.installed' : 'spellDict.bundled', { version: ui.own?.version ?? BUNDLED });
  return `<span class="settings-inline dict-row" data-dict><span class="settings-status ${ui.busy ? '' : ui.kind}" data-dict-state title="${escapeHtml(state)}">${escapeHtml(state)}</span>${button('update', 'packDownload', 'spellDict.update')}${button('file', 'folderOpen', 'spellDict.file')}${ui.own ? button('restore', 'refresh', 'spellDict.restore') : ''}</span>`;
}
const redraw = () => { for (const el of document.querySelectorAll('[data-dict]')) el.outerHTML = dictHtml(); };
const say = (patch) => { Object.assign(ui, { busy: '', note: '', kind: '' }, patch); redraw(); };

/** Puts a dictionary to use: `own` (what spell.unpack answered), or null for the program's. */
async function use(own, app) {
  if (own) {
    await store.set('ko', { ...own, date: new Date().toISOString() });
    await native.core('spell.load', { lang: 'ko', aff: own.aff, dic: own.dic });
  } else {
    const files = await Promise.all(['ko.aff', 'ko.dic'].map(async (name) => {
      const answer = await fetch(new URL(`../../spell/${name}.gz`, import.meta.url), { cache: 'reload' });
      if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
      return native.toBase64(new Uint8Array(await answer.arrayBuffer()));
    }));
    await native.core('spell.load', { lang: 'ko', aff: files[0], dic: files[1] });
    await store.remove('ko').catch(() => {});
  }
  ui.own = own;
  // Every open document is looked through again.
  app.updateSettings({ spellDictionary: `${own?.version ?? BUNDLED} ${Date.now()}` }, { quiet: true });
}
/** Reads, checks and installs a ZIP file (base64) with the dictionary in it. */
export async function installZip(zip, app) {
  const own = await native.core('spell.unpack', { zip });
  await use(own, app);
  return own.version;
}

async function latest() {
  const read = globalThis.__myomnidocsDictionary?.latest ?? (async () => {
    if (native.desktop) return JSON.parse(new TextDecoder().decode(native.fromBase64(await native.invokeCommand('fetch_web_page', { url: LATEST }))));
    const answer = await fetch(LATEST, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return answer.json();
  });
  const info = await read();
  const file = info?.assets?.find((a) => /\.zip$/i.test(a.name ?? '') && String(a.browser_download_url).startsWith(`${HOME}/releases/download/`));
  const version = /\d+(\.\d+)+/.exec(info?.tag_name ?? '')?.[0];
  if (!file || !version) throw new Error(t('spellDict.noRelease'));
  return { version, size: file.size, url: file.browser_download_url };
}

async function update(app) {
  say({ busy: t('spellDict.looking') });
  let found = null;
  let problem = null;
  try { found = await latest(); } catch (error) { problem = error; }
  const now = ui.own?.version ?? BUNDLED;
  const title = t('spellDict.title');
  if (!found) {
    const yes = (await confirmDialog({ title, icon: 'packDownload', message: t('spellDict.offline'), detail: String(problem?.message ?? problem).slice(0, 300), yes: t('spellDict.useBundled'), no: t('action.cancel') })) === 'yes';
    if (!yes) { say({}); return; }
    say({ busy: t('spellDict.installing') });
    await use(null, app);
    say({ note: t('spellDict.done', { version: BUNDLED }), kind: 'ok' });
    return;
  }
  const fresh = newer(found.version, now);
  // A browser may not read the file from there: the same version comes from the program, a newer one by way of the page.
  const direct = native.desktop || globalThis.__myomnidocsDictionary?.zip;
  const detail = t('spellDict.detail', { size: formatBytes(found.size), source: HOME.replace('https://', '') }) + (fresh && !direct ? `\n${t('spellDict.byHand')}` : '');
  const answer = await confirmDialog({ title, icon: 'packDownload', message: t(fresh ? 'spellDict.newer' : 'spellDict.same', { version: found.version, now }), detail, yes: t(fresh ? (direct ? 'spellDict.doUpdate' : 'spellDict.openPage') : 'spellDict.again'), no: t('action.cancel') });
  if (answer !== 'yes') { say({}); return; }
  if (fresh && !direct) { await native.openExternal(`${HOME}/releases/latest`); say({}); return; }
  say({ busy: t('spellDict.installing') });
  let version = BUNDLED;
  if (direct) version = await installZip(await (globalThis.__myomnidocsDictionary?.zip?.(found.url) ?? native.invokeCommand('fetch_web_page', { url: found.url })), app);
  else await use(null, app);
  say({ note: t('spellDict.done', { version }), kind: 'ok' });
}

/** A click in the settings window: true when it was one of the row's buttons. */
export async function dictClick(event, app) {
  const act = event.target.closest('[data-dict-act]')?.dataset.dictAct;
  if (!act) return false;
  if (ui.busy) return true;
  try {
    if (act === 'update') await update(app);
    if (act === 'file') {
      const [file] = await native.chooseFiles([{ name: t('spellDict.title'), extensions: ['zip'] }], { multiple: false });
      if (file) {
        say({ busy: t('spellDict.installing') });
        const version = await installZip(await native.readBase64(file), app);
        say({ note: t('spellDict.done', { version }), kind: 'ok' });
      }
    }
    if (act === 'restore') { say({ busy: t('spellDict.installing') }); await use(null, app); say({ note: t('spellDict.done', { version: BUNDLED }), kind: 'ok' }); }
  } catch (error) {
    const text = String(error?.message ?? error);
    say({ note: /^dictionary:/.test(text) ? t('spellDict.bad') : t('spellDict.failed', { detail: text }), kind: 'error' });
  }
  return true;
}
