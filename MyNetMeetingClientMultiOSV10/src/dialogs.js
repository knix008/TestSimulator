// The popups of the main window: about, the preferences (also a window of its own), shortcuts, the
// welcome; and the meeting's: join, new meeting, schedule, invitation, security, poll editor, breakout
// rooms, meeting information, the certificate question, simple prompts. Each takes the app (state,
// session, notify, settings) and returns the popup's result promise where there is one.
import { languageFlag } from './flags.js';
import { AVATARS } from './meet/avatar.js';
import { getLanguage, t, formatBytes } from './i18n.js';
import { animationIcon, badgeIcon, icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { applyTheme, CUSTOM, CUSTOM_KEYS, customFrom, customTheme, DARK_THEMES, LIGHT_THEMES, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, ANIMATION_INTERVALS, CAPTION_ENGINES, CAPTION_LANGS, FONT_SIZE, LAYOUT_IDS, MOTION_SPEED, PAGE_SIZE_IDS, TRANSLATE_LANGS } from './settings.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_EASES, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { openPopup } from './ui/popups.js';
import { openWindow, readParams, refreshWindows, writeParams } from './helpwin.js';
import { BACKGROUNDS, FILTERS, Microphone, NOISE_LEVELS, listDevices, testSpeaker } from './meet/media.js';
import { BACKGROUND_FILE, VIDEO_BACKGROUNDS } from './meet/backdrops.js';
import { putFile } from './meet/blobs.js';
import { parseCode, parseLink } from './meet/link.js';
import { LAYOUT_ICONS } from './meet/stage.js';

const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
const FX_ICONS = { flip: 'flipH', flipUp: 'flipV', cube: 'container', cubeUp: 'bringForward', carousel: 'rotateRight', door: 'exit', swing: 'reverse', page: 'pageNext', fold: 'pageDuplicate', dive: 'magnifyIn', tilt: 'distributeV', spin: 'refresh', slide: 'arrowEnd', drop: 'drop', shuffle: 'fxShuffle', iris: 'fxIris', random: 'dice', none: 'close' };
const EASE_ICONS = { smooth: 'routeCurved', soft: 'rounding', snappy: 'routeOrtho', spring: 'lineJumps', linear: 'routeStraight' };
const SPEED_ICONS = { verySlow: 'hourglass', slow: 'timer', normal: 'clock', fast: 'speed', veryFast: 'stepForward' };
const FILTER_ICONS = { none: 'close', warm: 'sun', cool: 'moon', mono: 'opacity', sepia: 'picture', bright: 'bulb', contrast: 'quality', vivid: 'palette' };
const BG_ICONS = { none: 'close', focus: 'selfView', blur: 'blurBg', dim: 'moon', image: 'imageBg', video: 'film' };
const MOVING_ICONS = { aurora: 'sparkles', bokeh: 'bulb', sea: 'animWaves', file: 'film' };
const NOISE_ICONS = { off: 'speaker', low: 'noise', high: 'shield' };
const QUALITY_ICONS = { low: 'n:360', normal: 'n:720', high: 'n:1080' };
const REPEAT_ICONS = { none: 'calendar', daily: 'refresh', weekly: 'n:7d', monthly: 'n:30d', always: 'link' };
const secondsIcon = (n) => (n ? badgeIcon(n < 60 ? `${n}s` : `${n / 60}m`) : 'stop');
const optIcon = (glyph) => ` data-icon="${glyph}"`;

export const field = (glyph, labelKey, control, tipKey = '') => `<div class="row" ${tipKey ? `title="${h(t(tipKey))}"` : ''}><span class="row-label">${icon(glyph)}<span>${h(t(labelKey))}</span></span><span class="row-control">${control}</span></div>`;
export const sw = (attr, on, labelKey) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''} aria-label="${h(t(labelKey))}" /><span class="switch"></span></label>`;
const footButtons = (cancelKey, okKey, okGlyph = 'check', { danger = false, disabled = false } = {}) => `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t(cancelKey))}</span></button><button class="button primary ${danger ? 'danger' : ''}" data-ok ${disabled ? 'disabled' : ''}>${icon(okGlyph)}<span>${h(t(okKey))}</span></button>`;
const seg = (key, value, items, labelOf, iconOf) => `<div class="segmented" role="radiogroup">${items.map((v) => `<button type="button" class="segment ${String(value) === String(v) ? 'active' : ''}" data-seg-key="${h(key)}" data-seg-value="${h(v)}" role="radio" aria-checked="${String(value) === String(v)}">${iconOf ? icon(iconOf(v)) : ''}<span>${h(labelOf(v))}</span></button>`).join('')}</div>`;
const select = (attr, value, items, labelOf, iconOf, label = '') => `<select ${attr} data-icon="${iconOf ? iconOf(value) : 'list'}" aria-label="${h(label)}">${items.map((v) => `<option value="${h(v)}"${iconOf ? optIcon(iconOf(v)) : ''} ${String(value) === String(v) ? 'selected' : ''}>${h(labelOf(v))}</option>`).join('')}</select>`;

// ───────────────────────── about

function aboutContent(app) {
  const b = globalThis.__MYMEET_BUILD__ ?? {};
  const w = app.session?.welcome;
  return {
    title: t('about.title'),
    glyph: 'info',
    width: 640,
    body: `<div class="about">
      <div class="about-top"><img class="about-icon" src="${APP_ICON}" alt="" />
        <div class="about-text"><div class="about-name">MyNetMeetingClient <span class="about-version">v${h(app.version)}</span></div>
          <div class="about-tagline">${h(t('about.tagline'))}</div>
          <p class="about-description">${h(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${h(t('about.program'))}</span></div>
      <dl class="about-table">
        <dt>${icon('tag')}<span>${h(t('about.version'))}</span></dt><dd>${h(app.version)}</dd>
        <dt>${icon('calendar')}<span>${h(t('about.buildDate'))}</span></dt><dd>${h(b.date ?? '—')}</dd>
        <dt>${icon('link')}<span>${h(t('about.commit'))}</span></dt><dd class="mono">${h(b.commit ?? '—')}</dd>
        <dt>${icon('user')}<span>${h(t('about.author'))}</span></dt><dd>SHKWON (knix008@naver.com)</dd>
      </dl>
      <div class="about-section">${icon('serverList')}<span>${h(t('about.connection'))}</span></div>
      <dl class="about-table">
        <dt>${icon('server')}<span>${h(t('about.server'))}</span></dt><dd>${h(w ? `${w.server} (v${w.version})` : t('conn.off'))}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('about.encryption'))}</span></dt><dd>${h(t('about.encryptionValue'))}</dd>
        <dt>${icon('network')}<span>${h(t('about.media'))}</span></dt><dd>${h(t('about.mediaValue'))}</dd>
      </dl>
    </div>`,
    foot: `<span class="muted">© SHKWON</span><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.ok'))}</span></button>`,
  };
}

export async function aboutPopup(app) {
  const content = aboutContent(app);
  if (await openWindow('about', content, { title: content.title }).catch(() => false)) return;
  openPopup({ kind: 'about', ...content });
}

// ───────────────────────── preferences

/**
 * 설정: the tabs, their fields and their wiring, for the popup (browser) and for the window of its own
 * (desktop, ui/prefswin.js). `ctx`: settings(), update(patch), reset(), redraw(tab), desktop.
 */
export function preferencesView(ctx, tab = 'general') {
  const s = ctx.settings;
  const L = getLanguage();
  const themeRows = (list) => list.map((th) => `<button class="theme-row ${s().theme === th.id ? 'active' : ''}" data-theme="${th.id}" title="${h(themeName(th.id, L))}"><span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="theme-name">${h(themeName(th.id, L))}</span>${s().theme === th.id ? icon('check', 'icon check') : ''}</button>`).join('');
  const tabs = ['general', 'audio', 'video', 'meeting', 'appearance', 'start', 'effects'];
  const TAB_ICONS = { general: 'gear', audio: 'mic', video: 'camera', meeting: 'meetingInfo', appearance: 'palette', start: 'home', effects: 'sparkles' };
  let cleanup = () => {};
  const bodyOf = (which) => {
    if (which === 'general') {
      return `${field('globe', 'pref.language', `<div class="segmented" role="radiogroup">${['ko', 'en'].map((lang) => `<button class="segment ${s().language === lang ? 'active' : ''}" data-language="${lang}">${languageFlag(lang)}<span>${lang === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</div>`)}
        ${field('user', 'pref.name', `<input type="text" data-profile-name maxlength="60" value="${h(ctx.profileName?.() ?? '')}" placeholder="${h(t('pref.namePlaceholder'))}" aria-label="${h(t('pref.name'))}" />`)}
        ${field('font', 'pref.fontSize', stepperHtml({ key: 'fontSize', value: s().fontSize, min: FONT_SIZE.min, max: FONT_SIZE.max, unit: 'px', label: t('pref.fontSize') }))}
        ${field('clock', 'pref.statusClock', sw('data-pref="statusClock"', s().statusClock, 'pref.statusClock'))}
        ${field('leaveCall', 'pref.confirmLeave', sw('data-pref="confirmLeave"', s().confirmLeave, 'pref.confirmLeave'))}
        ${ctx.desktop ? field('tray', 'pref.minimizeToTray', sw('data-pref="minimizeToTray"', s().minimizeToTray, 'pref.minimizeToTray')) : ''}
        ${ctx.desktop ? `<p class="popup-hint">${icon('tray')}<span>${h(t('pref.trayNote'))}</span></p>` : ''}`;
    }
    if (which === 'audio') {
      return `${field('mic', 'pref.mic', `<select data-device="mic" data-icon="mic" aria-label="${h(t('pref.mic'))}"><option value="">${h(t('pref.defaultDevice'))}</option></select>`)}
        ${field('volumeTest', 'pref.micLevel', `<span class="level-meter" data-meter><i></i></span><button class="button small" data-mic-test>${icon('mic')}<span>${h(t('pref.micTest'))}</span></button>`, 'pref.micLevelTip')}
        ${field('speaker', 'pref.speaker', `<select data-device="speaker" data-icon="speaker" aria-label="${h(t('pref.speaker'))}"><option value="">${h(t('pref.defaultDevice'))}</option></select><button class="button small" data-speaker-test>${icon('play')}<span>${h(t('pref.speakerTest'))}</span></button>`)}
        ${field('music', 'pref.originalSound', sw('data-pref="originalSound"', s().originalSound, 'pref.originalSound'), 'pref.originalSoundTip')}
        ${s().originalSound ? field('sound', 'pref.stereo', sw('data-pref="stereo"', s().stereo, 'pref.stereo'), 'pref.stereoTip') : ''}
        ${field('noise', 'pref.noise', seg('noise', s().noise, NOISE_LEVELS, (v) => t(`pref.noise.${v}`), (v) => NOISE_ICONS[v]), 'pref.noiseTip')}
        ${field('refresh', 'pref.echoCancel', sw('data-pref="echoCancel"', s().echoCancel, 'pref.echoCancel'))}
        ${field('speed', 'pref.autoGain', sw('data-pref="autoGain"', s().autoGain, 'pref.autoGain'))}
        ${field('sound', 'pref.micVolume', stepperHtml({ key: 'micVolume', value: s().micVolume, min: 0, max: 200, step: 10, unit: '%', label: t('pref.micVolume') }))}
        ${field('keyboard', 'pref.pushToTalk', sw('data-pref="pushToTalk"', s().pushToTalk, 'pref.pushToTalk'), 'pref.pushToTalkTip')}`;
    }
    if (which === 'video') {
      return `<div class="pref-video"><div class="pref-preview"><video autoplay playsinline muted data-preview class="${s().mirror ? 'mirror' : ''}"></video><span class="muted" data-preview-note>${h(t('pref.previewOff'))}</span></div>
        <div class="pref-video-fields">
        ${field('camera', 'pref.camera', `<select data-device="camera" data-icon="camera" aria-label="${h(t('pref.camera'))}"><option value="">${h(t('pref.defaultDevice'))}</option></select>`)}
        ${field('hdVideo', 'pref.quality', seg('quality', s().quality, ['low', 'normal', 'high'], (v) => t(`pref.quality.${v}`), (v) => QUALITY_ICONS[v]))}
        ${field('mirror', 'pref.mirror', sw('data-pref="mirror"', s().mirror, 'pref.mirror'))}
        ${field('bulb', 'pref.light', stepperHtml({ key: 'light', value: s().light, min: 0, max: 100, step: 10, unit: '%', label: t('pref.light') }))}
        ${field('touchUp', 'pref.touchUp', stepperHtml({ key: 'touchUp', value: s().touchUp, min: 0, max: 100, step: 10, unit: '%', label: t('pref.touchUp') }), 'pref.touchUpTip')}
        ${field('hand', 'pref.gestures', sw('data-pref="gestures"', s().gestures, 'pref.gestures'), 'pref.gesturesTip')}
        </div></div>
        <div class="section-title">${icon('effects')}<span>${h(t('pref.filter'))}</span></div>
        <div class="anim-chips effect-chips">${FILTERS.map((f) => `<button class="anim-chip ${s().filter === f ? 'active on' : ''}" data-pref-chip="filter" data-value="${f}" title="${h(t(`filter.${f}`))}">${icon(FILTER_ICONS[f])}<span>${h(t(`filter.${f}`))}</span></button>`).join('')}</div>
        <div class="section-title">${icon('blurBg')}<span>${h(t('pref.background'))}</span></div>
        <div class="anim-chips effect-chips">${BACKGROUNDS.map((b) => `<button class="anim-chip ${s().background === b ? 'active on' : ''}" data-pref-chip="background" data-value="${b}" title="${h(t(`bgfx.${b}.tip`))}">${icon(BG_ICONS[b])}<span>${h(t(`bgfx.${b}`))}</span></button>`).join('')}
          <button class="anim-chip" data-bg-picture title="${h(t('pref.bgPictureTip'))}">${icon('pictureAdd')}<span>${h(t('pref.bgPicture'))}</span></button></div>
        ${s().background === 'video' ? `<div class="section-title">${icon('film')}<span>${h(t('pref.bgVideo'))}</span></div>
        <div class="anim-chips effect-chips" data-moving>${VIDEO_BACKGROUNDS.filter((v) => v !== 'file' || s().backgroundVideoToken).map((v) => `<button class="anim-chip ${s().backgroundVideo === v ? 'active on' : ''}" data-pref-chip="backgroundVideo" data-value="${v}" title="${h(t(`moving.${v}`))}">${icon(MOVING_ICONS[v])}<span>${h(t(`moving.${v}`))}</span></button>`).join('')}
          <button class="anim-chip" data-bg-video title="${h(t('pref.bgVideoTip'))}">${icon('folderOpen')}<span>${h(t('pref.bgVideoPick'))}</span></button></div>` : ''}
        <p class="popup-hint">${icon('info')}<span data-bg-note>${h(t('pref.backgroundNote'))}</span></p>
        <p class="popup-hint">${icon('hand')}<span>${h(t('pref.gesturesTip'))}. ${h(t('pref.gesturesNote'))}</span></p>
        <div class="section-title">${icon('avatar')}<span>${h(t('pref.avatar'))}</span></div>
        <div class="anim-chips effect-chips avatar-chips">${AVATARS.map((a) => `<button class="anim-chip ${s().avatar === a ? 'active on' : ''}" data-pref-chip="avatar" data-value="${a}" title="${h(t(`avatar.${a}`))}">${icon(a === 'none' ? 'close' : 'avatar')}<span>${h(t(`avatar.${a}`))}</span></button>`).join('')}</div>
        <p class="popup-hint">${icon('info')}<span>${h(t('pref.avatarNote'))}</span></p>`;
    }
    if (which === 'meeting') {
      return `${field('mic', 'pref.joinAudio', sw('data-pref="joinAudio"', s().joinAudio, 'pref.joinAudio'))}
        ${field('camera', 'pref.joinVideo', sw('data-pref="joinVideo"', s().joinVideo, 'pref.joinVideo'))}
        ${field('waitingRoom', 'pref.newWaitingRoom', sw('data-pref="newWaitingRoom"', s().newWaitingRoom !== false, 'pref.newWaitingRoom'), 'pref.newWaitingRoomTip')}
        ${field('invite', 'pref.inviteOnCreate', sw('data-pref="inviteOnCreate"', s().inviteOnCreate !== false, 'pref.inviteOnCreate'), 'pref.inviteOnCreateTip')}
        ${field('autoView', 'pref.layout', select('data-pref-select="layout"', s().layout, LAYOUT_IDS, (v) => t(`layout.${v}`), (v) => LAYOUT_ICONS[v], t('pref.layout')))}
        ${field('gallery', 'pref.pageSize', select('data-pref-select="pageSize"', s().pageSize, PAGE_SIZE_IDS, (v) => t('pref.tiles', { n: v }), (v) => badgeIcon(String(v)), t('pref.pageSize')))}
        ${field('hideSelf', 'pref.hideSelf', sw('data-pref="hideSelf"', s().hideSelf, 'pref.hideSelf'))}
        ${field('cameraOff', 'pref.hideNoVideo', sw('data-pref="hideNoVideo"', s().hideNoVideo, 'pref.hideNoVideo'))}
        ${field('captions', 'pref.showCaptions', sw('data-pref="showCaptions"', s().showCaptions, 'pref.showCaptions'))}
        ${field('globe', 'pref.captionLang', select('data-pref-select="captionLang"', s().captionLang, CAPTION_LANGS, (v) => t(`lang.${v}`), () => 'captions', t('pref.captionLang')))}
        ${field('serverList', 'pref.captionEngine', select('data-pref-select="captionEngine"', s().captionEngine, CAPTION_ENGINES, (v) => t(`pref.captionEngine.${v}`), (v) => (v === 'server' ? 'serverList' : v === 'browser' ? 'web' : 'sparkles'), t('pref.captionEngine')), 'pref.captionEngine.tip')}
        ${field('translate', 'pref.captionTranslate', select('data-pref-select="captionTranslate"', s().captionTranslate, ['', ...TRANSLATE_LANGS], (v) => (v ? t(`tlang.${v}`) : t('pref.translateOff')), () => 'translate', t('pref.captionTranslate')), 'pref.captionTranslateTip')}
        ${field('send', 'pref.chatEnterSends', sw('data-pref="chatEnterSends"', s().chatEnterSends, 'pref.chatEnterSends'))}
        ${field('screenShare', 'pref.screenFps', select('data-pref-select="screenFps"', s().screenFps, [5, 10, 15, 30], (v) => t('pref.fps', { n: v }), (v) => badgeIcon(String(v)), t('pref.screenFps')))}
        ${field('quality', 'pref.screenDetail', sw('data-pref="screenDetail"', s().screenDetail, 'pref.screenDetail'), 'pref.screenDetailTip')}
        ${field('speaker', 'pref.shareAudio', sw('data-pref="shareAudio"', s().shareAudio, 'pref.shareAudio'))}
        <div class="section-title">${icon('notify')}<span>${h(t('pref.sounds'))}</span></div>
        <div class="perm-grid">${['soundJoin', 'soundChat', 'soundHand', 'soundWaiting', 'soundRecord', 'soundReactions'].map((k) => `<label class="check-row"><input type="checkbox" data-pref="${k}" ${s()[k] ? 'checked' : ''} /><span>${h(t(`pref.${k}`))}</span></label>`).join('')}</div>`;
    }
    if (which === 'appearance') {
      // Themes on the left (system and custom first), the custom theme's colours on the right.
      const custom = customTheme(s().customTheme);
      const colorRows = CUSTOM_KEYS.map((key) => `<div class="row color-row"><span class="row-label"><span>${h(t(`custom.${key}`))}</span></span><input type="color" data-custom-color="${key}" value="${h(s().customTheme[key])}" aria-label="${h(t(`custom.${key}`))}" /></div>`).join('');
      return `<div class="settings-appearance"><div class="appearance-grid">
        <div class="appearance-themes">
          <div class="theme-section"><div class="section-title">${icon('design')}<span>${h(t('pref.theme'))}</span></div>
            <div class="theme-list four">${themeRows([{ id: SYSTEM, swatch: ['#eef2f8', '#15181e', '#3a6cf0'] }, custom])}</div></div>
          <div class="theme-section"><div class="section-title">${icon('moon')}<span>${h(t('pref.darkThemes'))}</span></div><div class="theme-list four">${themeRows(DARK_THEMES)}</div></div>
          <div class="theme-section"><div class="section-title">${icon('sun')}<span>${h(t('pref.lightThemes'))}</span></div><div class="theme-list four">${themeRows(LIGHT_THEMES)}</div></div>
        </div>
        <div class="appearance-custom" data-custom-editor>
          <div class="section-title custom-title">${icon('palette')}<span>${h(t('pref.customTheme'))}</span><span class="grow"></span><button class="button small ${s().theme === CUSTOM ? 'active' : ''}" data-custom-use>${icon('check')}<span>${h(t('pref.customUse'))}</span></button></div>
          <p class="custom-hint">${h(t('pref.customHint'))}</p>
          <div class="row custom-from"><span class="row-label">${icon('copy')}<span>${h(t('pref.customFrom'))}</span></span>
            <select data-custom-from data-icon="palette" aria-label="${h(t('pref.customFrom'))}"><option value="" selected>${h(t('pref.customPick'))}</option>${[...DARK_THEMES, ...LIGHT_THEMES].map((th) => `<option value="${th.id}" data-icon="${th.dark ? 'moon' : 'sun'}">${h(themeName(th.id, L))}</option>`).join('')}</select></div>
          <div class="row custom-dark"><span class="row-label">${icon('moon')}<span>${h(t('pref.customDark'))}</span></span>${sw('data-custom-dark', s().customTheme.dark, 'pref.customDark')}</div>
          <div class="color-grid">${colorRows}</div>
        </div>
      </div></div>`;
    }
    if (which === 'start') {
      return `${field('launcher', 'pref.showStartPage', sw('data-pref="showStartPage"', s().showStartPage, 'pref.showStartPage'))}
        ${field('tutorialDoc', 'pref.showWelcome', sw('data-pref="showWelcome"', s().showWelcome, 'pref.showWelcome'))}
        ${field('wallpaper', 'pref.backgroundAnim', `<select data-pref-select="animation" data-icon="wallpaper" aria-label="${h(t('pref.backgroundAnim'))}"><option value="none" data-icon="close" ${s().backgroundKind === 'none' ? 'selected' : ''}>${h(t('pref.noBackground'))}</option>${ANIMATIONS.map((k) => `<option value="${k}"${optIcon(animationIcon(k))} ${s().backgroundKind === 'animated' && s().animation === k ? 'selected' : ''}>${h(t(`animation.${k}`))}</option>`).join('')}</select>`)}
        ${field('dice', 'pref.animationRandom', sw('data-pref="animationRandom"', s().animationRandom, 'pref.animationRandom'))}
        ${field('recent', 'pref.animationInterval', `<select data-pref-select="animationInterval" data-icon="recent" aria-label="${h(t('pref.animationInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}"${optIcon(secondsIcon(n))} ${s().animationInterval === n ? 'selected' : ''}>${h(n ? (n < 60 ? t('start.everySeconds', { n }) : t('start.everyMinutes', { n: n / 60 })) : t('start.never'))}</option>`).join('')}</select>`)}
        ${field('play', 'pref.motionSpeed', stepperHtml({ key: 'motionSpeed', value: s().motionSpeed, min: MOTION_SPEED.min, max: MOTION_SPEED.max, step: 5, unit: '%', label: t('pref.motionSpeed') }))}
        ${field('layers', 'pref.backgroundOpacity', stepperHtml({ key: 'startBgOpacity', value: s().startBgOpacity, min: 10, max: 100, step: 5, unit: '%', label: t('pref.backgroundOpacity') }))}
        ${field('opacity', 'pref.cardOpacity', stepperHtml({ key: 'startCardOpacity', value: s().startCardOpacity, min: 30, max: 100, step: 5, unit: '%', label: t('pref.cardOpacity') }))}`;
    }
    return `${field('presentation', 'pref.screenFx', `<select data-pref-select="screenTransition" data-icon="presentation" aria-label="${h(t('pref.screenFx'))}">${TRANSITION_KINDS.map((k) => `<option value="${k}"${optIcon(FX_ICONS[k])} ${s().screenTransition === k ? 'selected' : ''}>${h(t(`fx.kind.${k}`))}</option>`).join('')}</select>`)}
      ${field('speed', 'pref.screenSpeed', `<select data-pref-select="screenTransitionMs" data-icon="speed" aria-label="${h(t('pref.screenSpeed'))}">${SCREEN_SPEEDS.map(([k, ms]) => `<option value="${ms}"${optIcon(SPEED_ICONS[k])} ${s().screenTransitionMs === ms ? 'selected' : ''}>${h(t(`fx.speed.${k}`))}</option>`).join('')}</select>`)}
      ${field('routeCurved', 'fx.ease', `<select data-pref-select="screenTransitionEase" data-icon="routeCurved" aria-label="${h(t('fx.ease'))}">${TRANSITION_EASES.map((k) => `<option value="${k}"${optIcon(EASE_ICONS[k])} ${s().screenTransitionEase === k ? 'selected' : ''}>${h(t(`fx.ease.${k}`))}</option>`).join('')}</select>`)}
      ${field('undo', 'fx.back', sw('data-pref="screenTransitionBack"', s().screenTransitionBack, 'fx.back'), 'fx.backTip')}
      ${field('bringFront', 'pref.popupFx', `<select data-pref-select="popupTransition" data-icon="bringFront" aria-label="${h(t('pref.popupFx'))}">${TRANSITION_KINDS.map((k) => `<option value="${k}"${optIcon(FX_ICONS[k])} ${s().popupTransition === k ? 'selected' : ''}>${h(t(`fx.kind.${k}`))}</option>`).join('')}</select>`)}
      ${field('hourglass', 'pref.popupSpeed', `<select data-pref-select="popupTransitionMs" data-icon="hourglass" aria-label="${h(t('pref.popupSpeed'))}">${POPUP_SPEEDS.map(([k, ms]) => `<option value="${ms}"${optIcon(SPEED_ICONS[k])} ${s().popupTransitionMs === ms ? 'selected' : ''}>${h(t(`fx.speed.${k}`))}</option>`).join('')}</select>`)}`;
  };

  /** Devices into the selects; the camera preview and the microphone meter while their tab shows. */
  const liveParts = async (el, which) => {
    cleanup();
    cleanup = () => {};
    if (which !== 'audio' && which !== 'video') return;
    let devices = await listDevices().catch(() => null);
    const fill = () => {
      for (const sel of el.querySelectorAll('[data-device]')) {
        const kind = { mic: 'audioinput', camera: 'videoinput', speaker: 'audiooutput' }[sel.dataset.device];
        const list = devices?.[kind] ?? [];
        sel.innerHTML = `<option value="" data-icon="${sel.dataset.icon}">${h(t('pref.defaultDevice'))}</option>${list.filter((d) => d.id && d.id !== 'default').map((d) => `<option value="${h(d.id)}" data-icon="${sel.dataset.icon}" ${s()[sel.dataset.device] === d.id ? 'selected' : ''}>${h(d.label)}</option>`).join('')}`;
      }
    };
    fill();
    let stopped = false;
    let stream = null;
    let mic = null;
    let timer = 0;
    if (which === 'video') {
      const video = el.querySelector('[data-preview]');
      const note = el.querySelector('[data-preview-note]');
      const { Camera } = await import('./meet/media.js');
      const cam = new Camera();
      const start = async () => {
        try {
          const track = await cam.open(s());
          if (stopped) { cam.close(); return; }
          stream = new MediaStream([track]);
          video.srcObject = stream;
          note.hidden = true;
          devices = await listDevices().catch(() => devices);
          fill();
        } catch { note.hidden = false; note.textContent = t('media.notFound'); }
      };
      await start();
      el.__reopen = async () => { cam.close(); await start(); };
      el.__restyle = async () => { if (cam.track) { const next = await cam.apply(s()); if (next) { stream = new MediaStream([next]); video.srcObject = stream; } } video.classList.toggle('mirror', s().mirror); };
      cleanup = () => { stopped = true; cam.close(); video.srcObject = null; };
    }
    if (which === 'audio') {
      const meter = el.querySelector('[data-meter] i');
      el.__micTest = async () => {
        if (mic) { mic.close(); mic = null; clearInterval(timer); meter.style.width = '0'; el.querySelector('[data-mic-test]')?.classList.remove('active'); return; }
        mic = new Microphone();
        try {
          await mic.open(s());
          mic.setMuted(false);
          devices = await listDevices().catch(() => devices);
          fill();
          el.querySelector('[data-mic-test]')?.classList.add('active');
          timer = setInterval(() => { meter.style.width = `${Math.round(mic.level() * 100)}%`; }, 60);
        } catch { mic = null; meter.parentElement.classList.add('failed'); }
      };
      cleanup = () => { stopped = true; clearInterval(timer); mic?.close(); mic = null; };
    }
  };

  let current = tab;
  return {
    title: t('pref.title'),
    tabs,
    bodyOf,
    get tab() { return current; },
    body: `<div class="tabs" role="tablist">${tabs.map((id) => `<button class="tab ${id === current ? 'active' : ''}" data-tab="${id}" role="tab">${icon(TAB_ICONS[id])}<span>${h(t(`pref.tab.${id}`))}</span></button>`).join('')}</div><div class="pref-body prefs-grid"></div>`,
    foot: `<button class="button" data-reset>${icon('refresh')}<span>${h(t('pref.reset'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    cleanup: () => cleanup(),
    bind(el) {
      const body = el.querySelector('.pref-body');
      const show = () => {
        body.innerHTML = bodyOf(current);
        for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('active', b.dataset.tab === current);
        liveParts(body, current);
      };
      /** The tab again (a choice brought or took fields), where it was scrolled. */
      const redraw = () => { const at = body.scrollTop; show(); body.scrollTop = at; };
      show();
      el.addEventListener('click', async (event) => {
        const tabButton = event.target.closest('[data-tab]');
        if (tabButton) { current = tabButton.dataset.tab; show(); return; }
        const lang = event.target.closest('[data-language]');
        if (lang) { cleanup(); ctx.update({ language: lang.dataset.language }); ctx.redraw(current); return; }
        const theme = event.target.closest('.theme-row[data-theme]');
        if (theme) { ctx.update({ theme: theme.dataset.theme }); show(); return; }
        if (event.target.closest('[data-custom-use]')) { ctx.update({ theme: CUSTOM }); show(); return; }
        const chip = event.target.closest('[data-pref-chip]');
        if (chip) {
          ctx.update({ [chip.dataset.prefChip]: chip.dataset.value });
          for (const c of el.querySelectorAll(`[data-pref-chip="${chip.dataset.prefChip}"]`)) c.classList.toggle('active', c === chip);
          if (chip.dataset.prefChip === 'background' && Boolean(body.querySelector('[data-moving]')) !== (chip.dataset.value === 'video')) redraw(); else body.__restyle?.();
          return;
        }
        if (event.target.closest('[data-bg-picture]')) {
          const url = await pickPicture();
          if (url) { ctx.update({ backgroundImage: url, background: 'image' }); show(); }
          return;
        }
        if (event.target.closest('[data-bg-video]')) {
          const file = await pickVideo();
          if (!file) return;
          try {
            await putFile(BACKGROUND_FILE, file);
            ctx.update({ background: 'video', backgroundVideo: 'file', backgroundVideoToken: String(Date.now()) });
            show();
          } catch { const note = body.querySelector('[data-bg-note]'); if (note) note.textContent = t('pref.bgVideoFailed'); }
          return;
        }
        if (event.target.closest('[data-speaker-test]')) { testSpeaker(s().speaker); return; }
        if (event.target.closest('[data-mic-test]')) { body.__micTest?.(); return; }
        if (event.target.closest('[data-reset]')) { cleanup(); ctx.reset(); ctx.redraw(current); }
      });
      bindSegments(el, (key, value) => { ctx.update({ [key]: value }); if (key === 'quality') body.__reopen?.(); });
      el.addEventListener('change', async (event) => {
        // The custom theme: a colour is kept when its picker closes (every window is drawn again then).
        const color = event.target.closest('[data-custom-color]');
        if (color) { ctx.update({ theme: CUSTOM, customTheme: { ...ctx.settings().customTheme, [color.dataset.customColor]: color.value } }); show(); return; }
        if (event.target.matches('[data-custom-dark]')) { ctx.update({ theme: CUSTOM, customTheme: { ...ctx.settings().customTheme, dark: event.target.checked } }); show(); return; }
        if (event.target.matches('[data-custom-from]')) {
          const from = [...DARK_THEMES, ...LIGHT_THEMES].find((th) => th.id === event.target.value);
          if (from) { ctx.update({ theme: CUSTOM, customTheme: customFrom(from) }); show(); }
          return;
        }
        const pref = event.target.closest('[data-pref]');
        if (pref) { ctx.update({ [pref.dataset.pref]: pref.checked }); if (pref.dataset.pref === 'mirror') body.__restyle?.(); if (pref.dataset.pref === 'originalSound') redraw(); return; }
        const device = event.target.closest('[data-device]');
        if (device) { ctx.update({ [device.dataset.device]: device.value }); if (device.dataset.device === 'camera') body.__reopen?.(); return; }
        const sel = event.target.closest('[data-pref-select]');
        if (sel) {
          const key = sel.dataset.prefSelect;
          if (key === 'animation') ctx.update(sel.value === 'none' ? { backgroundKind: 'none' } : { backgroundKind: 'animated', animation: sel.value });
          else ctx.update({ [key]: /^\d+$/.test(sel.value) ? Number(sel.value) : sel.value });
        }
      });
      // The name is kept (and told to the meeting) when the field is left, not at every key.
      el.addEventListener('change', (event) => {
        if (event.target.matches('[data-profile-name]') && event.target.value.trim()) ctx.setProfileName?.(event.target.value);
      });
      // While a colour is being picked, this window shows it at once; it is kept on `change`.
      el.addEventListener('input', (event) => {
        const color = event.target.closest('[data-custom-color]');
        if (!color) return;
        const draft = { ...ctx.settings().customTheme, [color.dataset.customColor]: color.value };
        if (ctx.settings().theme === CUSTOM || ctx.desktop) applyTheme(customTheme(draft), el.ownerDocument.documentElement);
      });
      bindSteppers(el, (key, value) => ctx.update({ [key]: value }));
    },
  };
}

/** Segmented choices: each button carries data-seg-key and data-seg-value. */
export function bindSegments(el, update) {
  el.addEventListener('click', (event) => {
    const b = event.target.closest('.segment[data-seg-key]');
    if (!b) return;
    update(b.dataset.segKey, b.dataset.segValue);
    for (const x of b.parentElement.children) { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', String(x === b)); }
  });
}

/** A picture for the camera's background, made small enough to keep in the settings. */
function pickPicture() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => resolve(null);
      img.src = URL.createObjectURL(file);
    });
    input.click();
  });
}

/** A video for the camera's background: only one this browser can play. */
function pickVideo() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'video/*' });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const video = document.createElement('video');
      const done = (v) => { URL.revokeObjectURL(video.src); resolve(v); };
      video.onloadeddata = () => done(file);
      video.onerror = () => done(null);
      video.muted = true;
      video.preload = 'auto';
      video.src = URL.createObjectURL(file);
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** 설정: a window of its own on the desktop (ui/prefswin.js), this popup in the browser. */
export async function preferencesPopup(app, tab = 'general') {
  if (await openWindow('preferences', { tab, ask: Date.now(), name: app.profileName() }, { title: t('pref.title') }).catch(() => false)) return;
  let popup = null;
  const view = preferencesView({
    desktop: app.windowed,
    settings: () => app.state.settings,
    update: (patch) => app.updateSettings(patch),
    reset: () => app.resetSettings(),
    redraw: (next) => { popup?.close(); preferencesPopup(app, next); },
    profileName: () => app.profileName(),
    setProfileName: (name) => app.setProfileName(name),
  }, tab);
  popup = openPopup({ kind: 'preferences', title: view.title, glyph: 'gear', width: 900, height: 640, className: 'prefs', body: view.body, foot: view.foot, onMount: (el) => view.bind(el), onClose: () => view.cleanup() });
}

export function refreshPreferences(app) {
  writeParams('preferences', { ...readParams('preferences'), name: app.profileName() });
  refreshWindows();
}

// ───────────────────────── documents, welcome, shortcuts

export async function docPopup(app, which) {
  const kind = which === 'Tutorial' ? 'tutorial' : 'guide';
  await openWindow(kind, {}, { title: t(`doc.${which}`) });
}

export function welcomePopup(app) {
  const steps = ['welcome.step1', 'welcome.step2', 'welcome.step3'];
  const popup = openPopup({
    kind: 'welcome',
    title: t('welcome.title'),
    glyph: 'tutorialDoc',
    width: 560,
    body: `<div class="welcome">
        <div class="welcome-top"><img class="welcome-icon" src="${APP_ICON}" alt="" /><p>${h(t('welcome.lead'))}</p></div>
        <ol class="welcome-steps">${steps.map((key, i) => `<li><span class="welcome-num">${i + 1}</span><span>${h(t(key))}</span></li>`).join('')}</ol>
        <label class="check-row welcome-show"><input type="checkbox" data-welcome-again ${app.state.settings.showWelcome ? 'checked' : ''} /><span>${h(t('pref.showWelcome'))}</span></label>
      </div>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('welcome.later'))}</span></button><button class="button" data-choice="guide">${icon('userGuide')}<span>${h(t('action.userGuide'))}</span></button><button class="button primary" data-choice="tutorial" autofocus>${icon('play')}<span>${h(t('welcome.startTutorial'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-welcome-again]').addEventListener('change', (event) => app.updateSettings({ showWelcome: event.target.checked }));
      for (const button of el.querySelectorAll('[data-choice]')) button.addEventListener('click', () => p.close(button.dataset.choice));
    },
  });
  return popup.result;
}

function shortcutsContent(list) {
  return {
    title: t('shortcuts.title'),
    glyph: 'keyboard',
    width: 560,
    body: `<dl class="about-table shortcuts">${list.map(([key, labelKey, glyph]) => `<dt>${icon(glyph)}<span>${h(t(labelKey))}</span></dt><dd><kbd>${h(key)}</kbd></dd>`).join('')}</dl>`,
    foot: `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
  };
}

export async function shortcutsPopup(app, list) {
  const content = shortcutsContent(list);
  if (await openWindow('shortcuts', content, { title: content.title }).catch(() => false)) return;
  openPopup({ kind: 'shortcuts', ...content });
}

export function refreshWindowContents(app, shortcutList) {
  writeParams('about', aboutContent(app));
  writeParams('shortcuts', shortcutsContent(shortcutList));
  refreshWindows();
}

// ───────────────────────── simple prompts

/** One line (or several) of text; resolves with it or null. */
/**
 * The server's own sign-in: an ID (or email) and a password. `signIn(login, password)` resolves with the
 * account or rejects with the reason (shown here, the form stays). Resolves with the account, or null.
 */
export function accountSignInPopup(app, { server = '', signIn, required = false, signUp = false, forgot = false }) {
  const popup = openPopup({
    kind: 'account-sign-in',
    title: t('account.signInTitle'),
    glyph: 'signIn',
    width: 480,
    body: `<p class="popup-hint">${icon(required ? 'shieldLock' : 'info')}<span>${h(t(required ? 'account.requiredHint' : 'account.hint', { server: server || '—' }))}</span></p>
      ${field('user', 'account.login', `<input type="text" data-f="login" maxlength="120" autocomplete="username" autofocus aria-label="${h(t('account.login'))}" />`)}
      ${field('password', 'account.password', `<input type="password" data-f="password" maxlength="256" autocomplete="current-password" aria-label="${h(t('account.password'))}" />`)}
      <div data-code-part hidden>${field('shieldLock', 'twoStep.code', `<input type="text" data-f="code" maxlength="24" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" placeholder="${h(t('twoStep.codeHint'))}" aria-label="${h(t('twoStep.code'))}" />`)}</div>
      <p class="popup-error" data-error hidden></p>
      ${signUp || forgot ? `<div class="account-more">${signUp ? `<button class="button small" data-go="signUp">${icon('userAdd')}<span>${h(t('account.signUp'))}</span></button>` : ''}${forgot ? `<button class="button small" data-go="forgot">${icon('key')}<span>${h(t('account.forgot'))}</span></button>` : ''}</div>` : ''}`,
    foot: footButtons(required ? 'account.later' : 'action.cancel', 'account.signIn', 'signIn'),
    onMount(el, p) {
      const f = (k) => el.querySelector(`[data-f="${k}"]`);
      const error = el.querySelector('[data-error]');
      const ok = el.querySelector('[data-ok]');
      const submit = async () => {
        error.hidden = true;
        if (!f('login').value.trim() || !f('password').value) { error.textContent = t('account.fillIn'); error.hidden = false; return; }
        ok.disabled = true;
        try {
          p.close(await signIn(f('login').value.trim(), f('password').value, f('code').value.trim()));
        } catch (e) {
          const code = String(e?.message ?? e);
          const known = t(`error.${code}`, null, '');
          // The password was right: the code of the authenticator app is asked too.
          if (code === 'account.codeNeeded') el.querySelector('[data-code-part]').hidden = false;
          error.textContent = known || code;
          error.hidden = false;
          f(/codeNeeded|wrongCode/.test(code) ? 'code' : 'password').select();
        } finally { ok.disabled = false; }
      };
      ok.addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.target.closest('button')) submit(); });
      el.addEventListener('click', (event) => { const go = event.target.closest('[data-go]'); if (go) p.close(go.dataset.go); });
    },
  });
  return popup.result;
}

/**
 * A short form about an account: `fields` are [key, glyph, label key, input type]. A field `again` must repeat
 * `password`. `send(values)` resolves (the popup closes with what it gave) or rejects (the reason shows here).
 */
export function accountFormPopup(app, { kind, title, glyph, hint, ok: okLabel, fields, values = {}, min = 0, send }) {
  const complete = { name: 'name', email: 'email', old: 'current-password', password: 'new-password', again: 'new-password', code: 'one-time-code' };
  return openPopup({
    kind,
    title,
    glyph,
    width: 480,
    body: `<p class="popup-hint">${icon('info')}<span>${h(hint)}</span></p>
      ${fields.map(([key, g, label, type], i) => field(g, label, `<input type="${type}" data-f="${key}" maxlength="256" value="${h(values[key] ?? '')}" autocomplete="${complete[key] ?? 'off'}" ${i === 0 ? 'autofocus' : ''} aria-label="${h(t(label))}" />`)).join('')}
      <p class="popup-error" data-error hidden></p>`,
    foot: `<span class="grow"></span><button class="button" data-cancel>${icon('close')}<span>${h(t('action.cancel'))}</span></button><button class="button primary" data-ok>${icon(glyph)}<span>${h(okLabel)}</span></button>`,
    onMount(el, p) {
      const error = el.querySelector('[data-error]');
      const ok = el.querySelector('[data-ok]');
      const fail = (text) => { error.textContent = text; error.hidden = false; };
      const submit = async () => {
        error.hidden = true;
        const v = Object.fromEntries(fields.map(([key]) => [key, el.querySelector(`[data-f="${key}"]`).value]));
        for (const key of ['name', 'email', 'code']) if (key in v) v[key] = v[key].trim();
        if (Object.values(v).some((x) => !x)) { fail(t('account.fillAll')); return; }
        if (min && v.password.length < min) { fail(t('account.short', { n: min })); return; }
        if ('again' in v && v.again !== v.password) { fail(t('account.notSame')); return; }
        ok.disabled = true;
        try { p.close((await send(v)) ?? true); } catch (e) {
          const code = String(e?.message ?? e);
          fail(t(`error.${code}`, null, '') || code);
        } finally { ok.disabled = false; }
      };
      ok.addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.target.closest('button')) submit(); });
    },
  }).result;
}

export function promptPopup({ title, label, value = '', glyph = 'edit', multiline = false, ok = t('action.ok'), placeholder = '', max = 500 }) {
  const popup = openPopup({
    kind: 'prompt',
    title,
    glyph,
    width: 480,
    body: `<label class="prompt-field"><span>${h(label)}</span>${multiline ? `<textarea data-value rows="4" maxlength="${max}" placeholder="${h(placeholder)}">${h(value)}</textarea>` : `<input type="text" data-value maxlength="${max}" value="${h(value)}" placeholder="${h(placeholder)}" />`}</label>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button><button class="button primary" data-ok>${icon('check')}<span>${h(ok)}</span></button>`,
    onMount(el, p) {
      const input = el.querySelector('[data-value]');
      input.focus();
      input.select?.();
      const done = () => p.close(input.value.trim() || null);
      el.querySelector('[data-ok]').addEventListener('click', done);
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (!multiline || event.ctrlKey)) { event.preventDefault(); done(); } });
    },
  });
  return popup.result;
}

/** A question with buttons: [{ id, label, glyph, primary, danger }]; resolves with the id or null. */
/** closeWhen(): checked while open; true closes it unanswered (the question no longer stands). */
export function choicePopup({ kind = 'choice', title, message, glyph = 'question', choices, closable = true, timeout = 0, closeWhen = null }) {
  const popup = openPopup({
    kind,
    title,
    glyph,
    width: 500,
    closable,
    body: `<div class="confirm-message">${icon(glyph, 'icon big')}<div><p>${h(message)}</p>${timeout ? '<div class="progress-bar"><i data-bar style="width:100%"></i></div>' : ''}</div></div>`,
    foot: `<span class="grow"></span>${choices.map((c) => `<button class="button ${c.primary ? 'primary' : ''} ${c.danger ? 'danger' : ''}" data-choice="${h(c.id)}">${icon(c.glyph ?? 'check')}<span>${h(c.label)}</span></button>`).join('')}`,
    onMount(el, p) {
      for (const b of el.querySelectorAll('[data-choice]')) b.addEventListener('click', () => p.close(b.dataset.choice));
      if (timeout) {
        const startAt = Date.now();
        const timer = setInterval(() => {
          const left = 1 - (Date.now() - startAt) / timeout;
          const bar = el.querySelector('[data-bar]');
          if (bar) bar.style.width = `${Math.max(0, left * 100)}%`;
          if (left <= 0) { clearInterval(timer); p.close(null); }
        }, 200);
        p.result.then(() => clearInterval(timer));
      }
      if (closeWhen) {
        const watch = setInterval(() => { if (closeWhen()) { clearInterval(watch); p.close(null); } }, 300);
        p.result.then(() => clearInterval(watch));
      }
    },
  });
  return popup.result;
}

export { formatBytes, parseCode, parseLink, footButtons, seg, select };
