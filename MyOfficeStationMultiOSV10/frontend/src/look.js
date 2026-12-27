// How the program looks: 20 light and 20 dark themes, one of the user's own, the language. What is
// chosen shows at once; Cancel brings back what was there when the page or window was opened.
import { L, lang } from './i18n.js';
import { icon } from './icons.js';
import { CUSTOM_KEYS, DARK_THEMES, LIGHT_THEMES, contrast, customFrom, normalizeCustom, resolveTheme, themeName } from './themes.js';
import { $, button, dialog, esc, say, showMenu } from './ui.js';

const dark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const NAMES = () => ({ bg: L('바탕', 'Background'), surface: L('카드', 'Cards'), panel: L('옆 메뉴', 'Side panel'), toolbar: L('도구 모음', 'Toolbar'), status: L('상태 줄', 'Status bar'), border: L('테두리', 'Borders'), text: L('글자', 'Text'), muted: L('흐린 글자', 'Faint text'), accent: L('강조', 'Accent'), accentText: L('강조 위 글자', 'Text on accent'), gridAlt: L('줄무늬', 'Stripes'), chart: L('차트 바탕', 'Charts') });

/** The first own theme begins as a copy of what is on the screen. */
const chosen = (look, t) => (t === 'custom' && !look.custom ? { theme: t, custom: customFrom(resolveTheme(look.theme, dark())) } : { theme: t });
const colorsOf = (look, id) => resolveTheme(id, dark(), id === 'custom' && !look.custom ? customFrom(resolveTheme(look.theme, dark())) : look.custom).colors;
/** The icon of a theme: a small window in its own colours. */
const dot = (c) => `<i class="swatch" aria-hidden="true"><svg viewBox="0 0 26 18"><path fill="${c.bg}" d="M0 0h26v18H0z"/><path fill="${c.accent}" d="M0 0h26v5H0z"/><path fill="${c.panel}" d="M0 5h7v13H0z"/><path fill="${c.muted}" d="M2 8h3v1.6H2zM2 11.5h3v1.6H2z"/><path fill="${c.text}" d="M10 8h12v1.7H10z"/><path fill="${c.accent}" d="M10 12h7v3h-7z"/></svg></i>`;
const shown = (look) => `${dot(colorsOf(look, look.theme))}<b>${esc(themeName(look.theme, lang()))}</b>${icon('down')}`;
/** A painter's palette: each press changes the theme by itself. */
export const themeButton = () => `<button type="button" class="btn palette" data-act="theme" title="${L('테마 자동으로 바꾸기', 'Change the theme by itself')}" aria-label="${L('테마 자동으로 바꾸기', 'Change the theme by itself')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#e2b27a" stroke="#a87437" stroke-width="1.1" stroke-linejoin="round" d="M12 2.6C6.4 2.6 2 6.7 2 12s4.4 9.4 9.6 9.4c1.7 0 2.5-1.2 2.1-2.6-.5-1.8.5-3 2.3-3H18.500c2.2 0 3.5-1.6 3.5-3.9 0-5.4-4.5-9.3-10-9.300z"/><circle cx="6.6" cy="12.3" r="1.9" fill="#e5383b"/><circle cx="8.7" cy="7.5" r="1.9" fill="#f9c80e"/><circle cx="13.7" cy="6.3" r="1.9" fill="#2fae5b"/><circle cx="17.8" cy="9.9" r="1.9" fill="#2f6fed"/><circle cx="9" cy="17" r="1.7" fill="#8b4fd0"/></svg></button>`;
/** Beside the button that changes the theme by itself: the present theme, with all others below it. */
export const themeNow = (look) => `<button type="button" class="btn pick theme-now" data-act="themes" title="${L('지금 테마, 눌러서 고르기', 'The present theme: press to choose')}" aria-haspopup="menu">${shown(look)}</button>`;
export const paintNow = (look) => { for (const b of document.querySelectorAll('.theme-now')) b.innerHTML = shown(look); };
/** All themes to pick from below a button: light ones at the left, dark ones at the right. `open` shows the window with the colours. */
export function themeMenu(at, look, set, open) {
  const item = (t) => ({ label: themeName(t.id, lang()), flag: dot(t.colors), checked: look.theme === t.id, run: () => set({ theme: t.id }) });
  showMenu([
    { flag: dot(colorsOf(look, 'system')), label: L('시스템 설정 따르기', 'Follow the system'), checked: look.theme === 'system', run: () => set({ theme: 'system' }) },
    { flag: dot(colorsOf(look, 'custom')), label: L('사용자 정의', 'My own'), checked: look.theme === 'custom', run: () => { const first = !look.custom; const before = { ...look }; set(chosen(look, 'custom')); if (first) open(before); } }, null,
    ...LIGHT_THEMES.flatMap((t, i) => [item(t), item(DARK_THEMES[i])]), null,
    { icon: 'gear', label: L('테마 설정…', 'Theme settings…'), run: () => open() },
  ], at, 'two');
}
/** `look`: { theme, custom, language }; `set(change)` applies and keeps. */
export function themes(at, { look, set, before, languages = null }) {
  const swatch = (t) => `<button type="button" data-theme-id="${t.id}">${dot(t.colors)}<span>${esc(themeName(t.id, lang()))}</span></button>`;
  const names = NAMES();
  at.innerHTML = `${languages ? `<div class="field"><span>${L('언어', 'Language')}</span>${languages}</div>` : ''}<div class="field"><span>${L('테마', 'Theme')}</span><span class="segment"><button type="button" class="btn" data-theme-id="system">${dot(colorsOf(look, 'system'))}<span>${L('시스템 설정 따르기', 'Follow the system')}</span></button><button type="button" class="btn" data-theme-id="custom">${dot(colorsOf(look, 'custom'))}<span>${L('사용자 정의', 'My own')}</span></button></span></div>
    <section class="own" hidden><div class="pair">${button('own-from', 'copy', L('다른 테마에서 시작', 'Begin with another theme'))}<select data-from aria-label="${L('다른 테마', 'Another theme')}">${[[L('밝은 테마', 'Light'), LIGHT_THEMES], [L('어두운 테마', 'Dark'), DARK_THEMES]].map(([g, all]) => `<optgroup label="${g}">${all.map((t) => `<option value="${t.id}">${esc(themeName(t.id, lang()))}</option>`).join('')}</optgroup>`).join('')}</select><label class="tick"><input type="checkbox" data-dark><span>${L('어두운 테마로 다루기', 'It is a dark theme')}</span></label></div>
      <div class="colours">${CUSTOM_KEYS.map((k) => `<label><input type="color" data-colour="${k}"><span>${names[k]}</span></label>`).join('')}</div><p class="hint warn" hidden>${icon('eye')}<span>${L('글자와 바탕의 색이 비슷해 읽기 어렵습니다.', 'Text and background are too alike to read easily.')}</span></p></section>
    <h3>${L('밝은 테마', 'Light')}</h3><div class="swatches">${LIGHT_THEMES.map(swatch).join('')}</div><h3>${L('어두운 테마', 'Dark')}</h3><div class="swatches">${DARK_THEMES.map(swatch).join('')}</div>`;
  const paint = () => {
    for (const b of at.querySelectorAll('[data-theme-id]')) { const on = b.dataset.themeId === look.theme; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    $('.own', at).hidden = look.theme !== 'custom';
    for (const k of ['system', 'custom']) $(`[data-theme-id=${k}] .swatch`, at).outerHTML = dot(colorsOf(look, k));
    const c = normalizeCustom(look.custom);
    for (const i of at.querySelectorAll('[data-colour]')) i.value = c[i.dataset.colour];
    $('[data-dark]', at).checked = c.dark;
    $('.warn', at).hidden = contrast(c.text, c.surface) >= 4.5 && contrast(c.text, c.bg) >= 4.5 && contrast(c.accentText, c.accent) >= 3;
  };
  const change = (v) => { set(v); paint(); };
  at.addEventListener('click', (e) => {
    const t = e.target.closest('[data-theme-id]')?.dataset.themeId;
    if (t) change(chosen(look, t));
    if (e.target.closest('[data-act=own-from]')) change({ theme: 'custom', custom: customFrom(resolveTheme($('[data-from]', at).value)) });
  });
  at.addEventListener('input', (e) => { const k = e.target.dataset.colour; if (k) change({ custom: { ...normalizeCustom(look.custom), [k]: e.target.value } }); if ('dark' in e.target.dataset) change({ custom: { ...normalizeCustom(look.custom), dark: e.target.checked } }); });
  paint();
  return {
    /** As it was when this was opened. */
    cancel: () => change({ theme: before.theme, custom: before.custom ?? null }),
    /** As it is after the installation. */
    reset: () => change({ theme: 'system', custom: null }),
  };
}
/** The same as a window, for the camera program and from every view. */
export function themeWindow(look, set, was = look) {
  const before = { theme: was.theme, custom: was.custom }; let own;
  return dialog({
    id: 'themes', icon: 'palette', title: L('테마', 'Theme'), width: 720, body: '<div class="looks"></div>',
    buttons: [['reset', 'back', L('기본값', 'Default')], ['cancel', 'close', L('취소', 'Cancel')], ['keep', 'check', L('확인', 'OK'), true]],
    mount: (box) => { own = themes($('.looks', box), { look, set, before }); },
    press: (b) => { if (b === 'reset') { own.reset(); say(L('기본 테마로 돌렸습니다.', 'Back to the default theme.')); return false; } if (b === 'cancel') own.cancel(); return true; },
  }).then((r) => { if (!r) own.cancel(); });
}
