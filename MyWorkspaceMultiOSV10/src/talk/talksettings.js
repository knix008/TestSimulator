// The chat window's own settings, kept on this computer and changed in its settings window
// (chat.html?tool=settings, a fixed-size window of its own). The chat window follows a change at once
// (the storage event). The theme and font come from the main program's settings.

export const TALK_SETTINGS_KEY = 'myworkspace-talk-settings';

export const TALK_DEFAULTS = Object.freeze({
  language: '', // '' = the same as the program; 'ko' | 'en'
  sendKey: 'enter', // 'enter' (Shift+Enter = new line) | 'ctrl-enter' (Enter = new line)
  fontSize: 'normal', // small | normal | large | xlarge
  showTime: true,
  picturePreview: true,
  zipFiles: true, // "Save all" puts the files and pictures in the ZIP too
});

const CHOICES = {
  language: ['', 'ko', 'en'],
  sendKey: ['enter', 'ctrl-enter'],
  fontSize: ['small', 'normal', 'large', 'xlarge'],
};
export const FONT_SCALE = { small: 0.92, normal: 1, large: 1.12, xlarge: 1.25 };

/** Any stored value made valid: unknown or missing values take their defaults. */
export function cleanTalkSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const out = { ...TALK_DEFAULTS };
  for (const [key, list] of Object.entries(CHOICES)) if (list.includes(value[key])) out[key] = value[key];
  for (const key of ['showTime', 'picturePreview', 'zipFiles']) if (typeof value[key] === 'boolean') out[key] = value[key];
  return out;
}

export function loadTalkSettings(storage = globalThis.localStorage) {
  try { return cleanTalkSettings(JSON.parse(storage?.getItem(TALK_SETTINGS_KEY) || '{}')); } catch { return { ...TALK_DEFAULTS }; }
}

export function saveTalkSettings(settings, storage = globalThis.localStorage) {
  const clean = cleanTalkSettings(settings);
  try { storage?.setItem(TALK_SETTINGS_KEY, JSON.stringify(clean)); } catch { /* storage is off: kept for this window only */ }
  return clean;
}

/** The language the chat window shows: its own choice, else the program's. */
export function talkLanguage(settings, programLanguage) {
  if (settings.language === 'ko' || settings.language === 'en') return settings.language;
  return programLanguage === 'en' ? 'en' : 'ko';
}

/** Whether a key press sends the message being written (the other Enter makes a new line). */
export function sendsMessage(settings, event) {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return false;
  if (settings.sendKey === 'ctrl-enter') return event.ctrlKey || event.metaKey;
  return !event.shiftKey && !event.ctrlKey && !event.metaKey;
}

const WORDS = {
  ko: {
    title: '대화방 설정',
    general: '일반',
    language: '언어',
    sameAsProgram: '프로그램과 같게',
    writing: '메시지 쓰기',
    sendKey: '보내기 키',
    enter: 'Enter로 보내기 (Shift+Enter는 줄 바꿈)',
    ctrlEnter: 'Ctrl+Enter로 보내기 (Enter는 줄 바꿈)',
    look: '보기',
    fontSize: '글자 크기',
    small: '작게', normal: '보통', large: '크게', xlarge: '아주 크게',
    showTime: '메시지 옆에 보낸 시각 보이기',
    picturePreview: '그림은 대화 안에 작게 보이기',
    saving: '대화 저장',
    saveHelp: '대화방 위쪽의 저장 단추: 대화는 텍스트 파일(.txt)로, 전체 저장은 대화와 파일·그림을 압축 파일(.zip) 하나로 내려받습니다. 파일과 그림은 대화 안의 내려받기 단추로 하나씩 저장합니다.',
    zipFiles: '전체 저장에 파일과 그림도 넣기',
    reset: '기본값으로',
    close: '닫기',
    saved: '바로 적용됩니다.',
  },
  en: {
    title: 'Chat settings',
    general: 'General',
    language: 'Language',
    sameAsProgram: 'Same as the program',
    writing: 'Writing messages',
    sendKey: 'Send with',
    enter: 'Enter sends (Shift+Enter: new line)',
    ctrlEnter: 'Ctrl+Enter sends (Enter: new line)',
    look: 'Display',
    fontSize: 'Text size',
    small: 'Small', normal: 'Normal', large: 'Large', xlarge: 'Extra large',
    showTime: 'Show the time beside each message',
    picturePreview: 'Show pictures small in the conversation',
    saving: 'Saving conversations',
    saveHelp: 'The save buttons above a conversation: the messages as a text file (.txt), or everything — messages, files and pictures — as one compressed file (.zip). Files and pictures also save one at a time with the download button beside them.',
    zipFiles: 'Put files and pictures in "Save all" too',
    reset: 'Restore defaults',
    close: 'Close',
    saved: 'Changes apply at once.',
  },
};

export const talkWords = (lang) => WORDS[lang === 'en' ? 'en' : 'ko'];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

/** The settings window's page. icon(name) draws an icon; every control carries data-talk-setting. */
export function talkSettingsHtml(settings, lang, icon) {
  const w = talkWords(lang);
  const select = (key, options) => `<select data-talk-setting="${key}">${options.map(([value, label]) => `<option value="${esc(value)}"${settings[key] === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  const check = (key) => `<label class="ts-check"><input type="checkbox" data-talk-setting="${key}"${settings[key] ? ' checked' : ''}><span>${esc(w[key])}</span></label>`;
  const row = (label, control) => `<div class="ts-row"><span class="ts-label">${esc(label)}</span>${control}</div>`;
  const section = (glyph, title, body) => `<section class="ts-section"><h2>${icon(glyph)}<span>${esc(title)}</span></h2>${body}</section>`;
  return `<div class="talk-settings">
    <header class="ts-head">${icon('settings')}<b>${esc(w.title)}</b></header>
    <div class="ts-body">
      ${section('globe', w.general, row(w.language, select('language', [['', w.sameAsProgram], ['ko', '한국어'], ['en', 'English']])))}
      ${section('pencil', w.writing, row(w.sendKey, select('sendKey', [['enter', w.enter], ['ctrl-enter', w.ctrlEnter]])))}
      ${section('eye', w.look, `${row(w.fontSize, select('fontSize', ['small', 'normal', 'large', 'xlarge'].map((size) => [size, w[size]])))}${check('showTime')}${check('picturePreview')}`)}
      ${section('download', w.saving, `<p class="ts-help">${esc(w.saveHelp)}</p>${check('zipFiles')}`)}
    </div>
    <footer class="ts-foot"><small>${esc(w.saved)}</small><span class="grow"></span><button type="button" data-ts-action="reset">${icon('undo')}<span>${esc(w.reset)}</span></button><button type="button" class="primary" data-ts-action="close">${icon('check')}<span>${esc(w.close)}</span></button></footer>
  </div>`;
}
