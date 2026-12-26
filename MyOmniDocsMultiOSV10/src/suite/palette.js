// Find a command (Alt+Q): a field over the page and, under it, the commands, settings, open and
// recent documents whose name holds the typed words — in Korean or in English, whatever the language.
import { H } from '../extras/host.js';
import ko from '../i18n/ko.js';
import en from '../i18n/en.js';
import { t, getLanguage } from '../i18n.js';
import { escapeHtml, keyLabel } from '../ui/dom.js';
import { icon } from '../icons.js';
import { baseName } from '../platform/native.js';
import { fileIcon } from '../ui/startpage.js';
import { SETTINGS_TABS, settingRows } from '../ui/appdialogs.js';
import { CONTRAST_THEMES, LIGHT_THEMES, DARK_THEMES, themeName } from '../themes.js';
import { closeMenu } from '../ui/menu.js';

let box = null;
const plain = (text) => String(text ?? '').toLowerCase().replace(/…$/, '').normalize('NFC');
const spaceless = (text) => plain(text).replace(/\s+/g, '');
let recentIds = [];
let byText = null;
/** A text of the window in both languages. */
function bothWords(text) {
  if (!byText) { byText = new Map(); for (const list of [ko, en]) for (const [key, value] of Object.entries(list)) if (!byText.has(value)) byText.set(value, key); }
  const key = byText.get(text);
  return key ? `${ko[key] ?? ''} ${en[key] ?? ''}` : text;
}

/** Everything that can be found now: { kind, id, label, words, icon, key, enabled, run }. */
export function entries() {
  const type = H.state.showStart ? null : H.activeDoc() ? (H.activeDoc().editor ? H.activeDoc().type : 'word') : null;
  const own = { sheet: 'sh.', slide: 'sl.', pdf: 'pdf.', diagram: 'dia.' };
  const out = [];
  const seen = new Set();
  for (const [id, c] of Object.entries(H.commands)) {
    if (id === 'app.search' || c.sameAs) continue;
    // The commands of another kind of document are not for this one.
    if (Object.entries(own).some(([kind, prefix]) => id.startsWith(prefix) && kind !== type)) continue;
    let enabled = true;
    try { enabled = c.enabled ? Boolean(c.enabled()) : true; } catch { enabled = false; }
    const label = t(c.label).replace(/…$/, '');
    const mark = `${label}|${c.icon}`;
    if (seen.has(mark) && !enabled) continue;
    seen.add(mark);
    out.push({ kind: 'command', id, label, words: `${ko[c.label] ?? ''} ${en[c.label] ?? ''} ${id}`, icon: c.icon, key: c.key, enabled, run: () => H.run(id) });
  }
  for (const [tab, glyph] of SETTINGS_TABS) out.push({ kind: 'setting', id: `settings:${tab}`, label: `${t('action.settings')}: ${t(`settings.tab.${tab}`)}`, words: `${ko[`settings.tab.${tab}`]} ${en[`settings.tab.${tab}`]} 설정 settings`, icon: glyph, enabled: true, run: () => H.openSettings(tab) });
  const glyphs = new Map(SETTINGS_TABS);
  for (const { tab, label } of settingRows(H.settings())) out.push({ kind: 'setting', id: `setting:${tab}:${label}`, label: `${t(`settings.tab.${tab}`)}: ${label}`, words: bothWords(label), icon: glyphs.get(tab), enabled: true, run: () => H.openSettings(tab) });
  for (const theme of [{ id: 'system', name: { ko: themeName('system', 'ko'), en: themeName('system', 'en') } }, ...CONTRAST_THEMES, ...DARK_THEMES, ...LIGHT_THEMES]) {
    const side = DARK_THEMES.includes(theme) ? '다크 어두운 dark' : LIGHT_THEMES.includes(theme) ? '라이트 밝은 light' : '';
    out.push({ kind: 'setting', id: `theme:${theme.id}`, label: `${t('settings.theme')}: ${theme.name[getLanguage()] ?? theme.name.en}`, words: `${theme.name.ko} ${theme.name.en} ${side} 테마 theme`, icon: 'palette', enabled: true, run: () => H.updateSettings({ theme: theme.id }) });
  }
  for (const doc of H.state.docs) out.push({ kind: 'open', id: `doc:${doc.id}`, label: doc.name, words: doc.path ?? '', icon: fileIcon(doc.path ?? doc.name), enabled: true, run: () => H.activate(doc) });
  for (const item of H.state.recent) out.push({ kind: 'recent', id: `recent:${item.path}`, label: baseName(item.path), words: item.path, icon: fileIcon(item.path), enabled: true, run: () => H.openRecent(item.path) });
  return out;
}

/** The best matches of `query` (every word of it somewhere in the name), the usable ones first. */
export function search(query, list = entries(), most = 40) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const whole = spaceless(query);
  const scored = [];
  for (const e of list) {
    const label = plain(e.label);
    const tight = spaceless(e.label);
    const all = `${label} ${tight} ${plain(e.words)} ${spaceless(e.words)} ${plain(e.key ?? '')}`;
    if (whole && !words.every((w) => all.includes(w)) && !all.includes(whole)) continue;
    let score = e.enabled ? 100 : 0;
    if (whole) score += tight === whole ? 60 : tight.startsWith(whole) ? 40 : tight.includes(whole) ? 25 : 5;
    else { const at = recentIds.indexOf(e.id); if (at < 0 && e.kind !== 'command') continue; score += at < 0 ? 0 : 50 - at; }
    if (e.kind === 'command') score += 3;
    scored.push([score - tight.length / 100, e]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, most).map(([, e]) => e);
}

const KIND_ICONS = { setting: 'gear', open: 'file', recent: 'recent' };

export function close() {
  if (!box) return;
  const { overlay, back } = box;
  box = null;
  overlay.remove();
  if (back?.isConnected) back.focus?.({ preventScroll: true });
}
export const isOpen = () => Boolean(box);

/** Opens the field; `text` is put in it. */
export function openSearch(text = '') {
  closeMenu();
  if (box) { close(); return null; }
  H.rememberRange();
  const overlay = document.createElement('div');
  overlay.className = 'cmd-search-layer';
  overlay.innerHTML = `<section class="cmd-search" role="dialog" aria-label="${escapeHtml(t('cmd.app.search'))}">
    <label class="cmd-search-field">${icon('search')}<input type="text" role="combobox" aria-expanded="true" aria-controls="cmd-search-list" aria-autocomplete="list" spellcheck="false" placeholder="${escapeHtml(t('search.placeholder'))}" aria-label="${escapeHtml(t('search.placeholder'))}" /><kbd>Esc</kbd></label>
    <ul id="cmd-search-list" class="cmd-search-list" role="listbox" aria-label="${escapeHtml(t('cmd.app.search'))}"></ul>
  </section>`;
  const back = document.activeElement;
  document.body.append(overlay);
  box = { overlay, back };
  const input = overlay.querySelector('input');
  const ul = overlay.querySelector('ul');
  const all = entries();
  let found = [];
  let at = 0;
  const mark = () => {
    for (const [i, li] of [...ul.children].entries()) { li.classList.toggle('active', i === at); li.setAttribute('aria-selected', String(i === at)); if (i === at) li.scrollIntoView({ block: 'nearest' }); }
    input.setAttribute('aria-activedescendant', found[at] ? `cmd-found-${at}` : '');
  };
  const draw = () => {
    found = search(input.value, all);
    at = 0;
    ul.innerHTML = found.length
      ? found.map((e, i) => `<li id="cmd-found-${i}" role="option" data-found="${i}" class="${e.enabled ? '' : 'off'}" aria-disabled="${!e.enabled}">${icon(e.icon)}<span class="cmd-search-name">${escapeHtml(e.label)}</span><span class="cmd-search-kind">${e.kind === 'command' ? (e.key ? `<kbd>${escapeHtml(keyLabel(e.key))}</kbd>` : '') : `${icon(KIND_ICONS[e.kind], 'icon tiny')}${escapeHtml(t(`search.kind.${e.kind}`))}`}</span></li>`).join('')
      : `<li class="cmd-search-none" role="option" aria-disabled="true">${icon('info')}<span class="cmd-search-name">${escapeHtml(t('search.none'))}</span></li>`;
    mark();
  };
  const choose = (i) => {
    const e = found[i];
    if (!e) return;
    if (!e.enabled) { H.notify('info', t('search.notNow', { name: e.label })); return; }
    recentIds = [e.id, ...recentIds.filter((x) => x !== e.id)].slice(0, 12);
    close();
    setTimeout(() => Promise.resolve(e.run()).catch(H.showError), 0);
  };
  input.value = text;
  input.addEventListener('input', draw);
  overlay.addEventListener('keydown', (event) => {
    event.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step && found.length) { event.preventDefault(); at = Math.abs(step) === 1 ? (at + step + found.length) % found.length : Math.max(0, Math.min(found.length - 1, at + step)); mark(); }
    else if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); choose(at); }
    else if (event.key === 'Escape' || event.key === 'Tab' || (event.altKey && event.code === 'KeyQ')) { event.preventDefault(); close(); }
  });
  overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) close(); });
  ul.addEventListener('click', (event) => { const li = event.target.closest('[data-found]'); if (li) choose(Number(li.dataset.found)); });
  draw();
  input.focus();
  input.setSelectionRange(text.length, text.length);
  return overlay;
}
